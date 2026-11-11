// Avisos para as pessoas: o sino dentro do site e o e-mail (que entra numa fila e é enviado depois).
// Tudo acontece dentro da mesma transação da gravação: se a gravação falhar, nenhum aviso sai.
import { config } from '../config.js';

export async function enfileirarEmail(q, para, assunto, texto) {
  if (!para) return;
  await q.query('insert into fila_emails (para, assunto, texto) values ($1, $2, $3)', [para, assunto.slice(0, 250), texto]);
}

// Cria a notificação no sino de cada pessoa e, se pedido, o e-mail com o link para a tela.
export async function notificar(q, usuarioIds, { titulo, texto = '', link = '', email = true, excetoId = null }) {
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

export async function emailsSuprimentos(q) {
  const cfg = (await q.query(`select valor from configuracoes where chave = 'email_suprimentos'`)).rows[0];
  return cfg?.valor || '';
}

export async function idsComArea(q, area) {
  return (await q.query(`select id from usuarios where ativo and $1 = any(permissoes)`, [area])).rows.map((r) => r.id);
}
