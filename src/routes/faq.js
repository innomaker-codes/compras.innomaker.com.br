// FAQ do site inteiro (menu lateral, embaixo): perguntas por assunto, mantidas por quem cuida de cada
// assunto, e "Não achei: enviar pergunta" (vai para quem cuida; a resposta volta para quem perguntou
// e pode virar pergunta do FAQ). Regras de quem cuida em src/lib/faq.js; especificação em docs/faq.md.
import { Router } from 'express';
import { mutacao } from '../lib/mutacao.js';
import { obterBanco } from '../db/index.js';
import { texto, textoLongo, id, idOpcional, bool, versao, opcao, erro } from '../lib/http.js';
import { ASSUNTOS, RESPONSAVEIS, assuntosQueCuida, idsResponsaveis } from '../lib/faq.js';
import { equipamentoOu404 } from '../lib/manutencao.js';
import { vincularAnexos } from './manutencao.js';

export const rotasFaq = Router();

const LISTA_ASSUNTOS = Object.keys(ASSUNTOS);
const assuntoDe = (v) => opcao(v, LISTA_ASSUNTOS, 'Assunto');

rotasFaq.get('/faq/papel', async (req, res) => {
  const db = await obterBanco();
  res.json({
    assuntos: LISTA_ASSUNTOS.map((valor) => ({ valor, rotulo: ASSUNTOS[valor], responsaveis: RESPONSAVEIS[valor] })),
    cuida: await assuntosQueCuida(db, req.user),
  });
});

// Perguntas ativas. Com estoque_id: as do equipamento, do equipamento pai e da categoria dele.
rotasFaq.get('/faq', async (req, res) => {
  const db = await obterBanco();
  const valores = [];
  const filtros = ['f.ativo'];
  if (req.query.assunto) {
    valores.push(assuntoDe(req.query.assunto));
    filtros.push(`f.assunto = $${valores.length}`);
  }
  if (req.query.estoque_id) {
    valores.push(id(req.query.estoque_id, 'Equipamento'));
    filtros.push(`(f.estoque_id = $${valores.length} or f.estoque_id = (select pai_id from estoque_itens where id = $${valores.length})
      or (f.estoque_id is null and f.categoria <> '' and lower(f.categoria) = (select lower(categoria) from estoque_itens where id = $${valores.length})))`);
  }
  res.json((await db.query(
    `select f.*, e.nome as equipamento_nome, e.codigo as equipamento_codigo, u.nome as criado_por_nome, m.codigo as om_codigo,
            (select json_agg(json_build_object('id', d.id, 'nome', d.nome, 'mime', d.mime) order by d.id) from documentos d
              where d.entidade = 'faq' and d.entidade_id = f.id and d.ativo) as anexos
       from faq f left join estoque_itens e on e.id = f.estoque_id left join usuarios u on u.id = f.criado_por
       left join manutencoes m on m.id = f.manutencao_id
      where ${filtros.join(' and ')} order by f.atualizado_em desc limit 1000`, valores,
  )).rows);
});

// Cada assunto é mantido por quem cuida dele (o ADM, por todos). Quem atendeu uma OM finalizada
// também pode transformá-la em pergunta de Manutenção (só na inclusão, com a OM ligada).
async function exigirCuida(q, user, assunto, omId = null) {
  if ((await assuntosQueCuida(q, user)).includes(assunto)) return;
  if (assunto === 'MANUTENCAO' && omId) {
    const om = (await q.query('select tecnico_id, estado from manutencoes where id = $1', [omId])).rows[0];
    if (om && om.tecnico_id === user.id && om.estado === 'FINALIZADA') return;
  }
  throw erro(403, `As perguntas de ${ASSUNTOS[assunto]} são mantidas por ${RESPONSAVEIS[assunto]}.`);
}

// Equipamento e categoria só valem no assunto Manutenção.
async function lerFaq(q, b, assunto) {
  const man = assunto === 'MANUTENCAO';
  const d = {
    assunto,
    estoque_id: man ? idOpcional(b.estoque_id, 'Equipamento') : null,
    categoria: man ? texto(b.categoria, 'Categoria', { max: 60 }) : '',
    problema: texto(b.problema, 'Pergunta', { max: 300, obrigatorio: true }),
    causa: textoLongo(b.causa, 'Causa', { max: 2000 }),
    solucao: textoLongo(b.solucao, 'Resposta', { max: 4000, obrigatorio: true }),
  };
  if (d.estoque_id) await equipamentoOu404(q, d.estoque_id);
  return d;
}

async function incluirFaq({ q, user, auditar, avisar }, d, omId, anexos) {
  const f = (await q.query(
    `insert into faq (assunto, estoque_id, categoria, problema, causa, solucao, manutencao_id, criado_por)
     values ($1, $2, $3, $4, $5, $6, $7, $8) returning *`,
    [d.assunto, d.estoque_id, d.categoria, d.problema, d.causa, d.solucao, omId, user.id],
  )).rows[0];
  await vincularAnexos(q, user, anexos, 'faq', f.id);
  await auditar('faq', f.id, 'Pergunta incluída no FAQ', null, { rotulo: d.problema, ...d });
  avisar('faq', f.id);
  return f;
}

rotasFaq.post('/faq', mutacao(async (ctx, req) => {
  const { q, user } = ctx;
  const assunto = assuntoDe(req.body.assunto || 'MANUTENCAO');
  const omId = idOpcional(req.body.manutencao_id, 'OM');
  await exigirCuida(q, user, assunto, omId);
  const f = await incluirFaq(ctx, await lerFaq(q, req.body, assunto), omId, req.body.anexos);
  return { status: 201, corpo: f };
}));

rotasFaq.put('/faq/:id', mutacao(async ({ q, user, auditar, avisar }, req) => {
  const atual = (await q.query('select * from faq where id = $1 for update', [id(req.params.id)])).rows[0];
  if (!atual) throw erro(404, 'Pergunta não encontrada.');
  await exigirCuida(q, user, atual.assunto);
  if (atual.versao !== versao(req.body.versao)) throw erro(409, 'Outra pessoa alterou esta pergunta. A tela foi atualizada.');
  const ativo = req.body.ativo === undefined ? true : bool(req.body.ativo);
  let d = atual;
  if (ativo) {
    const assunto = assuntoDe(req.body.assunto || atual.assunto);
    if (assunto !== atual.assunto) await exigirCuida(q, user, assunto);
    d = await lerFaq(q, req.body, assunto);
  }
  const novo = (await q.query(
    `update faq set assunto = $2, estoque_id = $3, categoria = $4, problema = $5, causa = $6, solucao = $7, ativo = $8,
       atualizado_em = now(), versao = versao + 1 where id = $1 returning *`,
    [atual.id, d.assunto, d.estoque_id, d.categoria, d.problema, d.causa, d.solucao, ativo],
  )).rows[0];
  if (ativo) await vincularAnexos(q, user, req.body.anexos, 'faq', atual.id);
  await auditar('faq', atual.id, ativo ? 'Pergunta do FAQ alterada' : 'Pergunta retirada do FAQ', { ...atual, rotulo: atual.problema }, novo);
  avisar('faq', atual.id);
  return { corpo: novo };
}));

// ---------------- Perguntas enviadas ----------------
const SELECT_PERGUNTAS = `select p.*, a.nome as autor_nome, r.nome as respondida_por_nome
  from faq_perguntas p join usuarios a on a.id = p.autor_id left join usuarios r on r.id = p.respondida_por`;

// escopo=minhas: as que a pessoa enviou. escopo=responder: as dos assuntos de que ela cuida
// (abertas primeiro, depois as respondidas nos últimos 90 dias).
rotasFaq.get('/faq/perguntas', async (req, res) => {
  const db = await obterBanco();
  if (req.query.escopo === 'responder') {
    const cuida = await assuntosQueCuida(db, req.user);
    if (!cuida.length) return res.json([]);
    return res.json((await db.query(
      `${SELECT_PERGUNTAS} where p.assunto = any($1) and (p.estado = 'ABERTA' or p.respondida_em > now() - interval '90 days')
        order by (p.estado = 'ABERTA') desc, p.id desc limit 500`, [cuida],
    )).rows);
  }
  res.json((await db.query(`${SELECT_PERGUNTAS} where p.autor_id = $1 order by p.id desc limit 500`, [req.user.id])).rows);
});

rotasFaq.post('/faq/perguntas', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const assunto = assuntoDe(req.body.assunto);
  const pergunta = texto(req.body.pergunta, 'Pergunta', { max: 300, obrigatorio: true });
  const detalhe = textoLongo(req.body.detalhe, 'Detalhes', { max: 2000 });
  const p = (await q.query(
    'insert into faq_perguntas (assunto, pergunta, detalhe, autor_id) values ($1, $2, $3, $4) returning *',
    [assunto, pergunta, detalhe, user.id],
  )).rows[0];
  await auditar('faq_pergunta', p.id, 'Pergunta enviada', null, { rotulo: pergunta, assunto, detalhe });
  await notificar(await idsResponsaveis(q, assunto), {
    titulo: `Nova pergunta sobre ${ASSUNTOS[assunto]}`, texto: `${user.nome}: ${pergunta}`, link: 'faq?aba=responder',
  });
  avisar('faq_pergunta', p.id);
  return { status: 201, corpo: p };
}));

async function perguntaParaCuidar(q, user, perguntaId, versaoLida) {
  const p = (await q.query('select * from faq_perguntas where id = $1 for update', [perguntaId])).rows[0];
  if (!p) throw erro(404, 'Pergunta não encontrada.');
  await exigirCuida(q, user, p.assunto);
  if (p.estado !== 'ABERTA') throw erro(400, 'Esta pergunta já foi respondida.');
  if (versaoLida != null && p.versao !== versao(versaoLida)) throw erro(409, 'Outra pessoa mexeu nesta pergunta. A tela foi atualizada.');
  return p;
}

// Responde a quem perguntou. Opcional: publicar no FAQ (pergunta e resposta podem ser reescritas).
rotasFaq.post('/faq/perguntas/:id/responder', mutacao(async (ctx, req) => {
  const { q, user, auditar, avisar, notificar } = ctx;
  const b = req.body;
  const p = await perguntaParaCuidar(q, user, id(req.params.id), b.versao);
  const resposta = textoLongo(b.resposta, 'Resposta', { max: 4000, obrigatorio: true });
  let faq = null;
  if (bool(b.publicar)) {
    faq = await incluirFaq(ctx, await lerFaq(q, { ...b, problema: b.problema || p.pergunta, solucao: b.solucao || resposta }, p.assunto), null, b.anexos);
  }
  const novo = (await q.query(
    `update faq_perguntas set estado = 'RESPONDIDA', resposta = $2, respondida_por = $3, respondida_em = now(), faq_id = $4,
       atualizado_em = now(), versao = versao + 1 where id = $1 returning *`,
    [p.id, resposta, user.id, faq?.id || null],
  )).rows[0];
  await auditar('faq_pergunta', p.id, faq ? 'Pergunta respondida e publicada no FAQ' : 'Pergunta respondida', { ...p, rotulo: p.pergunta }, novo);
  await notificar([p.autor_id], {
    titulo: 'Sua pergunta foi respondida', texto: `${p.pergunta}\n\n${resposta}`, link: 'faq?aba=minhas',
  });
  avisar('faq_pergunta', p.id);
  return { corpo: { ...novo, faq } };
}));

// Mandou no assunto errado: quem cuida passa para o assunto certo (avisa os novos responsáveis).
rotasFaq.post('/faq/perguntas/:id/assunto', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const p = await perguntaParaCuidar(q, user, id(req.params.id), req.body.versao);
  const assunto = assuntoDe(req.body.assunto);
  if (assunto === p.assunto) throw erro(400, 'A pergunta já está nesse assunto.');
  const novo = (await q.query(
    'update faq_perguntas set assunto = $2, atualizado_em = now(), versao = versao + 1 where id = $1 returning *', [p.id, assunto],
  )).rows[0];
  await auditar('faq_pergunta', p.id, `Pergunta passada para ${ASSUNTOS[assunto]}`, { ...p, rotulo: p.pergunta }, novo);
  await notificar(await idsResponsaveis(q, assunto), {
    titulo: `Nova pergunta sobre ${ASSUNTOS[assunto]}`, texto: p.pergunta, link: 'faq?aba=responder',
  });
  avisar('faq_pergunta', p.id);
  return { corpo: novo };
}));
