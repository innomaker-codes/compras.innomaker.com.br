// Envio dos e-mails da fila. O registro nunca é desfeito por falha de e-mail:
// se o envio falhar, a fila tenta de novo com intervalo crescente (1, 2, 4… até 6 horas), até 12 vezes
// (cerca de 20 horas). Depois disso fica como ERRO e o ADM pode reenviar em Configurações > E-mails.
// Sem SMTP configurado (teste no computador), o e-mail fica registrado como SIMULADO.
import { config } from '../config.js';
import { obterBanco, comoSistema } from '../db/index.js';

let transporte = null;
let rodando = false;
let pendenteDeNovo = false;

async function obterTransporte() {
  if (!config.smtp.host) return null;
  if (transporte) return transporte;
  const { default: nodemailer } = await import('nodemailer');
  transporte = nodemailer.createTransport({
    host: config.smtp.host,
    port: config.smtp.porta,
    secure: config.smtp.porta === 465,
    auth: { user: config.smtp.usuario, pass: config.smtp.senha },
  });
  return transporte;
}

export async function processarFilaEmails() {
  if (rodando) { pendenteDeNovo = true; return; }
  rodando = true;
  try {
    const db = await obterBanco();
    const t = await obterTransporte();
    const lote = (await db.query(
      `select * from fila_emails where estado = 'PENDENTE' and proxima_tentativa <= now() order by id limit 30`,
    )).rows;
    for (const m of lote) {
      if (!t) {
        await db.query(`update fila_emails set estado = 'SIMULADO', enviado_em = now() where id = $1`, [m.id]);
        continue;
      }
      try {
        const extra = {};
        if (m.anexos?.length) extra.attachments = m.anexos.map((a) => ({ filename: a.nome, contentType: a.tipo, content: Buffer.from(a.conteudo, 'base64') }));
        if (m.convite) extra.icalEvent = { method: /(?:^|\r?\n)METHOD:CANCEL(?:\r?\n|$)/.test(m.convite)?'CANCEL':'REQUEST', filename: 'convite.ics', content: m.convite };
        await t.sendMail({ from: config.smtp.remetente, to: m.para, subject: m.assunto, text: m.texto, ...extra });
        await db.query(`update fila_emails set estado = 'ENVIADO', enviado_em = now(), tentativas = tentativas + 1, erro = '' where id = $1`, [m.id]);
      } catch (e) {
        const tentativas = m.tentativas + 1;
        const minutos = Math.min(360, 2 ** (tentativas - 1));
        await db.query(
          `update fila_emails set tentativas = $2, erro = $3,
             estado = case when $2 >= 12 then 'ERRO' else 'PENDENTE' end,
             proxima_tentativa = now() + ($4 || ' minutes')::interval
           where id = $1`,
          [m.id, tentativas, String(e.message || e).slice(0, 500), String(minutos)],
        );
      }
    }
  } catch (e) {
    console.error('[e-mail]', e.message);
  } finally {
    rodando = false;
    if (pendenteDeNovo) { pendenteDeNovo = false; setTimeout(processarFilaEmails, 50); }
  }
}

// Chamado depois de uma gravação que gerou e-mails: tenta enviar na hora.
export function acordarFilaEmails() {
  if (!config.rotinas) return;
  comoSistema(() => setTimeout(() => processarFilaEmails(), 10));
}
