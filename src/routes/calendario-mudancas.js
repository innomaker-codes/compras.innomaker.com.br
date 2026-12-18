// Calendário (17/12/2026): pedidos de mudança em feriados e eventos (ADM e RH pedem, o Diretor da Diretoria
// aprova) e a visão Agenda (feriados, eventos e aniversários dos funcionários ativos, mês a mês).
import { Router } from 'express';
import { obterBanco, comoSistema } from '../db/index.js';
import { mutacao } from '../lib/mutacao.js';
import { pode, idsComArea } from '../lib/auth.js';
import { erro, id, texto, bool, hojeISO } from '../lib/http.js';
import { feriadosEmDia } from '../lib/feriados.js';
import { aniversariantes } from '../lib/aniversarios.js';
import {
  DECIDE_CALENDARIO_SQL, podeProporCalendario, aprovadorCalendario, montarPedido, aplicarPedido,
} from '../lib/calendario-edicao.js';

export const rotasCalendarioMudancas = Router();

const LISTA_SQL = `select m.id, m.entidade, m.acao, m.alvo_id, m.alvo_versao, m.dados, m.antes, m.resumo, m.estado, m.criado_em, m.versao,
       m.solicitado_por, s.nome as solicitado_por_nome, m.aprovador_id, a.nome as aprovador_nome, ${DECIDE_CALENDARIO_SQL} as decide
  from calendario_mudancas m join usuarios s on s.id = m.solicitado_por left join usuarios a on a.id = m.aprovador_id`;

// Pedidos que esperam: quem pode pedir vê todos (para não pedir duas vezes); quem aprova, os seus.
rotasCalendarioMudancas.get('/calendario/mudancas', async (req, res) => {
  const db = await obterBanco();
  const u = req.user;
  const propoe = podeProporCalendario(u);
  const lista = (await db.query(
    `${LISTA_SQL} where m.estado = 'AGUARDANDO' and ($3 or ${DECIDE_CALENDARIO_SQL}) order by m.criado_em, m.id`, [u.id, u.adm, propoe],
  )).rows;
  const aprovador = propoe ? await aprovadorCalendario(db, u.id) : null;
  res.json({ pode_propor: propoe, aprovador: aprovador?.nome || null, aprovador_email: aprovador?.email || null, mudancas: lista });
});

async function avisarAprovadores(q, notificar, m) {
  const ids = m.aprovador_id ? [m.aprovador_id] : await idsComArea(q, 'adm');
  await notificar(ids.filter((x) => x !== m.solicitado_por), {
    titulo: 'Calendário: mudança para aprovar', texto: m.resumo, link: 'aprovacoes?tipo=calendario',
  });
}

rotasCalendarioMudancas.post('/calendario/mudancas', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  if (!podeProporCalendario(user)) throw erro(403, 'Só o ADM e o RH pedem mudanças no calendário.');
  const p = await montarPedido(q, req.body);
  const aprovador = await aprovadorCalendario(q, user.id);
  let m;
  try {
    m = (await q.query(
      `insert into calendario_mudancas (entidade, acao, alvo_id, alvo_versao, dados, antes, resumo, aprovador_id, solicitado_por)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning *`,
      [p.entidade, p.acao, p.alvo?.id ?? null, p.alvo?.versao ?? null, p.dados && JSON.stringify(p.dados), p.antes && JSON.stringify(p.antes),
        p.resumo, aprovador.id, user.id],
    )).rows[0];
  } catch (e) {
    if (e.code === '23505') throw erro(409, 'Já há uma mudança deste item aguardando aprovação.');
    throw e;
  }
  await auditar('calendario_mudanca', m.id, 'Pedido', null, { resumo: m.resumo, dados: p.dados });
  await avisarAprovadores(q, notificar, m);
  avisar('calendario_mudanca', m.id);
  return { status: 201, corpo: { id: m.id, resumo: m.resumo, aprovador_nome: aprovador.nome } };
}));

rotasCalendarioMudancas.post('/calendario/mudancas/:id/decidir', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const m = (await q.query(`${LISTA_SQL} where m.id = $3 for update of m`, [user.id, user.adm, id(req.params.id)])).rows[0];
  if (!m) throw erro(404, 'Pedido não encontrado.');
  if (m.estado !== 'AGUARDANDO') throw erro(409, 'Este pedido já foi decidido.');
  if (!m.decide) throw erro(403, m.solicitado_por === user.id ? 'Quem pediu não aprova a própria mudança.' : 'Este pedido espera outra pessoa.');
  const aprovar = bool(req.body.aprovar);
  const motivo = texto(req.body.motivo, 'Motivo', { max: 500, obrigatorio: !aprovar });
  let alvo = null;
  if (aprovar) alvo = await aplicarPedido(q, m, user, auditar);
  await q.query(
    `update calendario_mudancas set estado = $2, decidido_por = $3, decidido_em = now(), motivo = $4, versao = versao + 1 where id = $1`,
    [m.id, aprovar ? 'APROVADA' : 'RECUSADA', user.id, motivo || null],
  );
  await auditar('calendario_mudanca', m.id, aprovar ? 'Aprovado' : 'Recusado', { estado: 'AGUARDANDO' }, { estado: aprovar ? 'APROVADA' : 'RECUSADA' }, motivo);
  await notificar([m.solicitado_por], {
    titulo: aprovar ? 'Calendário: mudança aprovada' : 'Calendário: mudança recusada',
    texto: `${m.resumo}${motivo ? `\n${aprovar ? 'Observação' : 'Motivo'}: ${motivo}` : ''}`, link: 'calendario',
  });
  if (alvo) avisar(alvo.entidade, alvo.id);
  avisar('calendario_mudanca', m.id);
  return { corpo: { estado: aprovar ? 'APROVADA' : 'RECUSADA', alvo_id: alvo?.id ?? null } };
}));

// Quem pediu (ou o ADM) desiste antes da decisão.
rotasCalendarioMudancas.post('/calendario/mudancas/:id/cancelar', mutacao(async ({ q, user, auditar, avisar }, req) => {
  const m = (await q.query('select * from calendario_mudancas where id = $1 for update', [id(req.params.id)])).rows[0];
  if (!m) throw erro(404, 'Pedido não encontrado.');
  if (m.estado !== 'AGUARDANDO') throw erro(409, 'Este pedido já foi decidido.');
  if (m.solicitado_por !== user.id && !user.adm) throw erro(403, 'Só quem pediu (ou o ADM) cancela.');
  await q.query(`update calendario_mudancas set estado = 'CANCELADA', decidido_por = $2, decidido_em = now(), versao = versao + 1 where id = $1`, [m.id, user.id]);
  await auditar('calendario_mudanca', m.id, 'Cancelado', { estado: 'AGUARDANDO' }, { estado: 'CANCELADA' });
  avisar('calendario_mudanca', m.id);
  return { corpo: { estado: 'CANCELADA' } };
}));

// ---------------- Agenda ----------------

// 12 meses a partir do atual: feriados que contam, eventos (os de todos e os da pessoa; o RH e o ADM veem
// todos, como no Calendário) e aniversários dos funcionários ativos (só dia e mês, para todos).
rotasCalendarioMudancas.get('/calendario/agenda', async (req, res) => {
  const db = await obterBanco();
  const u = req.user;
  const hoje = hojeISO();
  const de = `${hoje.slice(0, 7)}-01`;
  const [a, mm] = de.split('-').map(Number);
  const ate = new Date(Date.UTC(a, mm - 1 + 12, 0)).toISOString().slice(0, 10);
  await db.tx((q) => feriadosEmDia(q));
  const feriados = (await db.query(
    `select id, data::text as data, nome, abrangencia, internacional, conferir, conta, observacao, (chave is not null) as padrao, versao
       from feriados where conta and data between $1 and $2 order by data, id`, [de, ate],
  )).rows;
  const todos = u.adm || pode(u, 'rh');
  const eventos = (await db.query(
    `select e.id, e.titulo, e.data::text as data, e.data_fim::text as data_fim, to_char(e.hora_inicio, 'HH24:MI') as hora_inicio,
            to_char(e.hora_fim, 'HH24:MI') as hora_fim, e.descricao,e.local,e.retorno::text as retorno, e.usuario_id, p.nome as pessoa_nome, e.versao,
            t.id as tipo_id, t.nome as tipo_nome, t.modo, t.abona, t.dobra, t.cor, t.icone
       from rh_eventos e join rh_tipos_evento t on t.id = e.tipo_id left join usuarios p on p.id = e.usuario_id
      where e.ativo and e.data <= $2 and e.data_fim >= $1 and ($3 or e.usuario_id is null or e.usuario_id = $4)
      order by e.data, e.hora_inicio nulls first, e.id`, [de, ate, todos, u.id],
  )).rows;
  // A ficha do RH é protegida no banco (só o RH lê). Decisão de 17/12/2026: o aniversário (dia e mês, sem o ano)
  // e a foto dos ativos aparecem para todos na Agenda; nada mais da ficha sai daqui.
  const aniversarios = await aniversariantes();
  res.json({ de, ate, hoje, pode_propor: podeProporCalendario(u), feriados, eventos, aniversarios });
});

// Foto da ficha para a Agenda (só de funcionário ativo). Vem guardada como data:image/...;base64.
rotasCalendarioMudancas.get('/calendario/aniversarios/:id/foto', async (req, res) => {
  const uid = id(req.params.id);
  const r = await comoSistema(async () => (await (await obterBanco()).query(
    `select x.foto from rh_fichas x join rh_funcionarios f on f.usuario_id = x.usuario_id join usuarios u on u.id = f.usuario_id
      where x.usuario_id = $1 and u.ativo and f.desligamento is null`, [uid],
  )).rows[0]);
  const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(r?.foto || '');
  if (!m) { res.status(404).end(); return; }
  res.set('Content-Type', m[1]).set('Cache-Control', 'private, max-age=3600').send(Buffer.from(m[2], 'base64'));
});
