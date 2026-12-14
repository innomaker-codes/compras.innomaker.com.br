// Avisos para as pessoas: o sino dentro do site e o e-mail (que entra numa fila e é enviado depois).
// Tudo acontece dentro da mesma transação da gravação: se a gravação falhar, nenhum aviso sai.
import { config } from '../config.js';

// anexos: [{ nome, tipo, conteudo: Buffer }]; convite: texto .ics, enviado como convite de calendário.
export async function enfileirarEmail(q, para, assunto, texto, { anexos = [], convite = '' } = {}) {
  if (!para) return;
  const guardados = anexos.map((a) => ({ nome: a.nome, tipo: a.tipo, conteudo: Buffer.from(a.conteudo).toString('base64') }));
  await q.query('insert into fila_emails (para, assunto, texto, anexos, convite) values ($1, $2, $3, $4, $5)',
    [para, assunto.slice(0, 250), texto, JSON.stringify(guardados), convite]);
}

// O código (PED-023-0001, REE-0012…) nunca é o destaque: "PED-023-0001: itens para cotar" vira
// "Itens para cotar · PED-023-0001".
export function codigoNoFim(titulo) {
  const m = String(titulo).match(/^([A-Z]{2,4}-[A-Z0-9]+(?:-[A-Z0-9]+)*):\s+(.+)$/s);
  return m ? `${m[2].charAt(0).toUpperCase()}${m[2].slice(1)} · ${m[1]}` : titulo;
}

// Cria a notificação no sino de cada pessoa e, se pedido, o e-mail com o link para a tela.
export async function notificar(q, usuarioIds, { titulo: tituloOriginal, texto = '', link = '', email = true, excetoId = null }) {
  const titulo = codigoNoFim(tituloOriginal);
  const ids = [...new Set((usuarioIds || []).filter(Boolean))].filter((i) => i !== excetoId);
  if (!ids.length) return [];
  const pessoas = (await q.query('select id, email, nome from usuarios where id = any($1) and ativo', [ids])).rows;
  for (const p of pessoas) {
    await q.query('insert into notificacoes (usuario_id, titulo, texto, link) values ($1, $2, $3, $4)', [p.id, titulo, texto, link]);
    if (email) {
      const url = link ? `${config.urlBase}/#/${link.replace(/^#?\/?/, '')}` : config.urlBase;
      await enfileirarEmail(q, p.email, `[Innomaker] ${titulo}`,
        `Olá, ${p.nome.split(' ')[0] || p.nome}.\n\n${titulo}\n${texto ? `\n${texto}\n` : ''}\nAbrir no sistema: ${url}\n\nEste aviso foi enviado pelo Sistema Integrado Innomaker.`);
    }
  }
  return pessoas.map((p) => p.id);
}

// Pessoas com a área (pelos grupos do Authelia ou como extra).
export { idsComArea } from './auth.js';
