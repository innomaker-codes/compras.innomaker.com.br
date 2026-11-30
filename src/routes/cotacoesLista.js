// Cotação da lista de materiais do projeto. Quem está no projeto pede, escolhendo os materiais (ou
// uma lista inteira); Suprimentos cota cada material e devolve; o Gerente usa os preços na lista.
// Pedido do Gerente, do Diretor ou do ADM vai direto para Suprimentos. Pedido do funcionário do
// projeto fica com o Gerente, que pode tirar materiais e mudar as observações antes de enviar (ou
// recusar). Um material que está sendo cotado (no Gerente ou com Suprimentos) não entra em outro
// pedido até este terminar. É só por aqui que Suprimentos vê a lista de um projeto.
import { Router } from 'express';
import { exigir, pode } from '../lib/auth.js';
import { mutacao, buscarOu404 } from '../lib/mutacao.js';
import { obterBanco } from '../db/index.js';
import { texto, textoLongo, id, inteiro, decimal, url, motivo, versao, opcao, erro } from '../lib/http.js';
import { idsComArea } from '../lib/avisos.js';
import { projetoOu404, veProjeto, situacaoLista, exigirAcessoProjeto, comSubstitutos } from '../lib/regras.js';

export const rotasCotacoesLista = Router();

const NOME_LISTA = { PREVISTA: 'lista prevista', NAO_PREVISTA: 'lista não prevista', TODAS: 'listas prevista e não prevista' };
const EM_ANDAMENTO = `('AGUARDANDO_GERENTE', 'ABERTA')`;

const SELECT = `
  select cl.*, c.nome as projeto_nome, c.codigo as projeto_codigo, c.gerente_id, c.diretor_id,
         s.nome as solicitado_por_nome, cp.nome as concluido_por_nome, dp.nome as decidido_por_nome,
         (select count(*)::int from cotacao_lista_materiais cm join materiais m on m.id = cm.material_id
           where cm.cotacao_lista_id = cl.id and m.ativo) as materiais,
         (select count(*)::int from cotacao_lista_itens x where x.cotacao_lista_id = cl.id and x.unitario > 0) as cotados
    from cotacoes_lista cl join centros_custo c on c.id = cl.centro_id
    join usuarios s on s.id = cl.solicitado_por left join usuarios cp on cp.id = cl.concluido_por
    left join usuarios dp on dp.id = cl.decidido_por`;

// Quem pode ver um pedido de cotação: Suprimentos (para cotar), o Gerente/Diretor do projeto (e ADM)
// e quem pediu.
function podeVer(user, cl) {
  return pode(user, 'suprimentos') || veProjeto(user, cl) || cl.solicitado_por === user.id;
}

// Lista do pedido, para o rótulo: prevista, não prevista ou as duas.
const listaDe = (mats) => { const s = new Set(mats.map((m) => m.lista)); return s.size > 1 ? 'TODAS' : [...s][0]; };
const codigos = (ms) => `${ms.slice(0, 5).map((m) => m.codigo).join(', ')}${ms.length > 5 ? ` e mais ${ms.length - 5}` : ''}`;
const plural = (n) => `${n} ${n > 1 ? 'materiais' : 'material'}`;

// Materiais que já estão num pedido de cotação em andamento (no Gerente ou com Suprimentos).
async function emCotacao(q, ids, excetoId = 0) {
  return (await q.query(
    `select m.id, m.codigo from cotacao_lista_materiais cm join cotacoes_lista cl on cl.id = cm.cotacao_lista_id
       join materiais m on m.id = cm.material_id
      where cm.material_id = any($1) and cl.estado in ${EM_ANDAMENTO} and cl.id <> $2`, [ids, excetoId],
  )).rows;
}

// Materiais do pedido: escolhidos um a um (body.materiais) ou a lista inteira (body.lista), sem os
// que já estão sendo cotados. Escolhido um a um que já está sendo cotado é erro.
async function lerMateriais(q, centro, body, excetoId = 0) {
  if (Array.isArray(body.materiais) && body.materiais.length) {
    if (body.materiais.length > 1000) throw erro(400, 'Materiais demais de uma vez.');
    const ids = [...new Set(body.materiais.map((x) => id(x, 'Material')))];
    const mats = (await q.query('select id, codigo, nome, lista, ativo, centro_id from materiais where id = any($1) order by codigo', [ids])).rows;
    if (mats.length !== ids.length || mats.some((m) => m.centro_id !== centro.id)) throw erro(400, 'Material não pertence a este projeto.');
    const cancelados = mats.filter((m) => !m.ativo);
    if (cancelados.length) throw erro(400, `Material cancelado: ${codigos(cancelados)}.`);
    const ocupados = await emCotacao(q, ids, excetoId);
    if (ocupados.length) throw erro(409, `Já está sendo cotado em outro pedido em andamento: ${codigos(ocupados)}. Espere terminar para pedir de novo.`);
    return mats;
  }
  const lista = opcao(body.lista || 'PREVISTA', ['PREVISTA', 'NAO_PREVISTA', 'TODAS'], 'Lista');
  const todos = (await q.query(
    `select id, codigo, nome, lista from materiais where centro_id = $1 and ativo and ($2 = 'TODAS' or lista = $2) order by codigo`, [centro.id, lista],
  )).rows;
  if (!todos.length) throw erro(400, `Não há materiais ativos na ${NOME_LISTA[lista]} para cotar.`);
  const ocupados = new Set((await emCotacao(q, todos.map((m) => m.id), excetoId)).map((m) => m.id));
  const mats = todos.filter((m) => !ocupados.has(m.id));
  if (!mats.length) throw erro(409, `Todos os materiais da ${NOME_LISTA[lista]} já estão sendo cotados. Espere terminar para pedir de novo.`);
  return mats;
}

async function gravarMateriais(q, clId, mats) {
  await q.query('delete from cotacao_lista_materiais where cotacao_lista_id = $1', [clId]);
  await q.query('insert into cotacao_lista_materiais (cotacao_lista_id, material_id) select $1, unnest($2::int[])', [clId, mats.map((m) => m.id)]);
}

async function avisarSuprimentos(q, notificar, centro, mats, quem, obs) {
  await notificar(await idsComArea(q, 'suprimentos'), {
    titulo: `${centro.nome}: cotar ${plural(mats.length)} da ${NOME_LISTA[listaDe(mats)]}`,
    texto: `Pedido de ${quem}.${obs ? ` ${obs}` : ''}`,
    link: 'cotacoes?aba=listas',
  });
}

// ---------------- Projeto (Gerente, Diretor, ADM e funcionário do projeto) ----------------
rotasCotacoesLista.post('/projetos/:id/cotacoes-lista', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const centro = await projetoOu404(q, id(req.params.id));
  if (!centro.ativo) throw erro(400, 'Projeto desativado.');
  exigirAcessoProjeto(user, centro);
  // Um pedido de cada vez por projeto, para a trava por material valer mesmo com dois pedidos juntos.
  await q.query('select pg_advisory_xact_lock(4217, $1)', [centro.id]);
  const mats = await lerMateriais(q, centro, req.body);
  const obs = textoLongo(req.body.observacoes, 'Observações para Suprimentos', { max: 1000 });
  const direto = veProjeto(user, centro);
  if (!direto && !centro.gerente_id) throw erro(400, `O projeto ${centro.nome} está sem Gerente. Peça ao ADM para cadastrar em Centros de custo.`);
  const lista = listaDe(mats);
  const cl = (await q.query(
    `insert into cotacoes_lista (centro_id, lista, observacoes, solicitado_por, estado, enviado_em)
     values ($1, $2, $3, $4, $5, $6) returning *`,
    [centro.id, lista, obs, user.id, direto ? 'ABERTA' : 'AGUARDANDO_GERENTE', direto ? new Date() : null],
  )).rows[0];
  await gravarMateriais(q, cl.id, mats);
  await auditar('centro_custo', centro.id, direto ? 'Cotação da lista pedida a Suprimentos' : 'Cotação da lista pedida (aguarda o Gerente)', null,
    { rotulo: centro.nome, lista: NOME_LISTA[lista], materiais: mats.length }, obs);
  if (direto) await avisarSuprimentos(q, notificar, centro, mats, user.nome, obs);
  else {
    await notificar(await comSubstitutos(q, [centro.gerente_id]), {
      titulo: `${centro.nome}: ${user.nome} pediu cotação de ${plural(mats.length)}`,
      texto: `Confira e envie para Suprimentos (você pode tirar materiais e mudar as observações) ou recuse.${obs ? ` Observações: ${obs}` : ''}`,
      link: `projeto?id=${centro.id}&aba=cotacoes`,
    });
  }
  avisar('cotacao_lista', cl.id);
  return { status: 201, corpo: cl };
}));

rotasCotacoesLista.get('/projetos/:id/cotacoes-lista', async (req, res) => {
  const db = await obterBanco();
  const centro = await projetoOu404(db, id(req.params.id));
  exigirAcessoProjeto(req.user, centro);
  // Gerente, Diretor e ADM veem todos os pedidos; o funcionário, só os que ele fez.
  const ve = veProjeto(req.user, centro);
  const pedidos = (await db.query(
    `${SELECT} where cl.centro_id = $1 and ($2 or cl.solicitado_por = $3) order by cl.id desc`, [centro.id, ve, req.user.id],
  )).rows;
  // Última cotação concluída de cada material (para a coluna "Cotação" da lista).
  const ultimas = (await db.query(
    `select distinct on (x.material_id) x.material_id, x.unitario, x.frete, x.fornecedor, x.link, x.prazo_dias, cl.concluido_em
       from cotacao_lista_itens x join cotacoes_lista cl on cl.id = x.cotacao_lista_id
      where cl.centro_id = $1 and cl.estado = 'CONCLUIDA' and x.unitario > 0
      order by x.material_id, cl.concluido_em desc`, [centro.id],
  )).rows;
  // Materiais que estão sendo cotados agora (não podem ser pedidos de novo).
  const emAndamento = (await db.query(
    `select cm.material_id, cl.estado from cotacao_lista_materiais cm join cotacoes_lista cl on cl.id = cm.cotacao_lista_id
      where cl.centro_id = $1 and cl.estado in ${EM_ANDAMENTO}`, [centro.id],
  )).rows;
  res.json({ pedidos, ultimas, em_cotacao: emAndamento });
});

// Cancelar: o Gerente/Diretor (ou ADM) cancela qualquer pedido em andamento; quem pediu cancela o seu.
rotasCotacoesLista.post('/cotacoes-lista/:id/cancelar', mutacao(async ({ q, user, auditar, avisar }, req) => {
  const cl = await buscarOu404(q, 'cotacoes_lista', id(req.params.id));
  const centro = await projetoOu404(q, cl.centro_id);
  if (!veProjeto(user, centro) && cl.solicitado_por !== user.id) throw erro(403, 'Só quem pediu, o Gerente e o Diretor do projeto cancelam o pedido de cotação.');
  if (!['AGUARDANDO_GERENTE', 'ABERTA'].includes(cl.estado)) throw erro(409, 'Este pedido de cotação já foi encerrado.');
  const m = motivo(req.body.motivo);
  const novo = (await q.query(
    `update cotacoes_lista set estado = 'CANCELADA', atualizado_em = now(), versao = versao + 1 where id = $1 returning *`, [cl.id],
  )).rows[0];
  await auditar('centro_custo', centro.id, 'Pedido de cotação da lista cancelado', { rotulo: centro.nome, estado: cl.estado }, { estado: 'CANCELADA' }, m);
  avisar('cotacao_lista', cl.id);
  return { corpo: novo };
}));

// Decisão do Gerente (ou Diretor, ou ADM) sobre o pedido do funcionário: envia para Suprimentos,
// podendo tirar materiais e mudar as observações, ou recusa.
rotasCotacoesLista.post('/cotacoes-lista/:id/decisao', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const cl = await buscarOu404(q, 'cotacoes_lista', id(req.params.id));
  const centro = await projetoOu404(q, cl.centro_id);
  if (!veProjeto(user, centro)) throw erro(403, 'Só o Gerente e o Diretor do projeto (ou o ADM) decidem o pedido de cotação.');
  if (cl.estado !== 'AGUARDANDO_GERENTE') throw erro(409, 'Este pedido de cotação não está aguardando o Gerente.');
  if (cl.versao !== versao(req.body.versao)) throw erro(409, 'O pedido mudou enquanto você conferia. A tela foi atualizada.');
  const resultado = opcao(req.body.resultado, ['APROVADO', 'RECUSADO'], 'Decisão');
  const quem = (await q.query('select nome from usuarios where id = $1', [cl.solicitado_por])).rows[0]?.nome || '';
  if (resultado === 'RECUSADO') {
    const m = motivo(req.body.motivo);
    const novo = (await q.query(
      `update cotacoes_lista set estado = 'RECUSADA', decidido_por = $2, decidido_em = now(), motivo_decisao = $3,
         atualizado_em = now(), versao = versao + 1 where id = $1 returning *`, [cl.id, user.id, m],
    )).rows[0];
    await auditar('centro_custo', centro.id, 'Pedido de cotação da lista recusado', { rotulo: centro.nome, estado: cl.estado }, { estado: 'RECUSADA' }, m);
    await notificar([cl.solicitado_por], {
      titulo: `${centro.nome}: seu pedido de cotação foi recusado`, texto: `Motivo: ${m}`, link: `projeto?id=${centro.id}&aba=cotacoes`,
    });
    avisar('cotacao_lista', cl.id);
    return { corpo: novo };
  }
  // Envio: o Gerente pode só tirar materiais do pedido (não incluir outros).
  const pedidos = Array.isArray(req.body.materiais) ? req.body.materiais.map((x) => id(x, 'Material')) : [];
  if (!pedidos.length) throw erro(400, 'Deixe ao menos um material no pedido (ou recuse o pedido).');
  const atuais = new Set((await q.query('select material_id from cotacao_lista_materiais where cotacao_lista_id = $1', [cl.id])).rows.map((r) => r.material_id));
  if (pedidos.some((x) => !atuais.has(x))) throw erro(400, 'Só dá para tirar materiais do pedido. Para cotar outros, faça um pedido novo.');
  await q.query('select pg_advisory_xact_lock(4217, $1)', [centro.id]);
  const mats = await lerMateriais(q, centro, { materiais: pedidos }, cl.id);
  const obs = req.body.observacoes === undefined ? cl.observacoes : textoLongo(req.body.observacoes, 'Observações para Suprimentos', { max: 1000 });
  const comentario = texto(req.body.motivo, 'Comentário', { max: 500 });
  await gravarMateriais(q, cl.id, mats);
  const novo = (await q.query(
    `update cotacoes_lista set estado = 'ABERTA', lista = $2, observacoes = $3, decidido_por = $4, decidido_em = now(), motivo_decisao = $5,
       enviado_em = now(), atualizado_em = now(), versao = versao + 1 where id = $1 returning *`,
    [cl.id, listaDe(mats), obs, user.id, comentario],
  )).rows[0];
  const tirados = atuais.size - mats.length;
  await auditar('centro_custo', centro.id, 'Pedido de cotação da lista enviado a Suprimentos pelo Gerente', { rotulo: centro.nome, estado: cl.estado, materiais: atuais.size },
    { estado: 'ABERTA', materiais: mats.length }, comentario);
  await avisarSuprimentos(q, notificar, centro, mats, quem, obs);
  await notificar([cl.solicitado_por], {
    titulo: `${centro.nome}: seu pedido de cotação foi enviado a Suprimentos`,
    texto: `${plural(mats.length)}${tirados ? ` (${tirados} ${tirados > 1 ? 'tirados' : 'tirado'} pelo Gerente)` : ''}.${comentario ? ` ${comentario}` : ''}`,
    link: `projeto?id=${centro.id}&aba=cotacoes`,
  });
  avisar('cotacao_lista', cl.id);
  return { corpo: novo };
}));

// Usa os preços da cotação concluída na lista do projeto, nos materiais que ainda podem mudar
// (lista prevista em edição; não prevista sempre) e que não estão em pedido.
rotasCotacoesLista.post('/cotacoes-lista/:id/aplicar', mutacao(async ({ q, user, auditar, avisar }, req) => {
  const cl = await buscarOu404(q, 'cotacoes_lista', id(req.params.id));
  const centro = await projetoOu404(q, cl.centro_id);
  if (!veProjeto(user, centro)) throw erro(403, 'Só o Gerente e o Diretor do projeto usam os preços da cotação.');
  if (cl.estado !== 'CONCLUIDA') throw erro(400, 'A cotação ainda não foi concluída por Suprimentos.');
  const { estado } = await situacaoLista(q, centro.id);
  const itens = (await q.query(
    `select x.*, m.lista, m.codigo, m.nome, m.preco, m.frete as frete_atual, m.link as link_atual, m.versao as m_versao,
            exists (select 1 from pedido_itens i where i.material_id = m.id and i.estado not in ('RECUSADO', 'CANCELADO')) as em_pedido
       from cotacao_lista_itens x join materiais m on m.id = x.material_id
      where x.cotacao_lista_id = $1 and x.unitario > 0 and m.ativo`, [cl.id],
  )).rows;
  let aplicados = 0;
  const pulados = [];
  for (const x of itens) {
    // Prevista: só enquanto está em edição. Não prevista: sempre.
    const editavel = x.lista === 'PREVISTA' ? estado === 'ABERTA' : true;
    if (!editavel || x.em_pedido) { pulados.push(x.codigo); continue; }
    await q.query(
      `update materiais set preco = $2, frete = $3, link = case when $4 <> '' then $4 else link end,
         atualizado_em = now(), versao = versao + 1 where id = $1`, [x.material_id, x.unitario, x.frete, x.link],
    );
    await auditar('material', x.material_id, 'Preço atualizado pela cotação de Suprimentos',
      { rotulo: `${x.codigo} ${x.nome}`, preco: Number(x.preco), frete: Number(x.frete_atual) },
      { preco: Number(x.unitario), frete: Number(x.frete), fornecedor: x.fornecedor });
    avisar('material', x.material_id);
    aplicados += 1;
  }
  return { corpo: { aplicados, pulados } };
}));

// ---------------- Suprimentos ----------------
// Só os pedidos que chegaram a Suprimentos (os que ficaram no Gerente não aparecem).
rotasCotacoesLista.get('/cotacoes-lista', exigir('suprimentos'), async (req, res) => {
  const db = await obterBanco();
  const estado = req.query.estado === 'concluidas' ? `cl.estado in ('CONCLUIDA', 'CANCELADA') and cl.enviado_em is not null` : `cl.estado = 'ABERTA'`;
  res.json((await db.query(`${SELECT} where ${estado} order by cl.solicitado_em desc limit 200`)).rows);
});

rotasCotacoesLista.get('/cotacoes-lista/:id', async (req, res) => {
  const db = await obterBanco();
  const cl = (await db.query(`${SELECT} where cl.id = $1`, [id(req.params.id)])).rows[0];
  if (!cl) throw erro(404, 'Pedido de cotação não encontrado.');
  if (!podeVer(req.user, cl)) throw erro(403, 'Você não tem acesso a este pedido de cotação.');
  // Materiais do pedido, sem os preços do orçamento do projeto, com o que Suprimentos já cotou.
  cl.itens = (await db.query(
    `select m.id as material_id, m.codigo, m.nome, m.descricao, m.categoria, m.subproduto, m.quantidade, m.unidade, m.lista,
            m.link as link_referencia, m.observacoes,
            x.unitario, x.frete, x.fornecedor, x.link, x.prazo_dias, x.observacao
       from cotacao_lista_materiais cm join materiais m on m.id = cm.material_id
       left join cotacao_lista_itens x on x.material_id = m.id and x.cotacao_lista_id = cm.cotacao_lista_id
      where cm.cotacao_lista_id = $1 and m.ativo
      order by m.lista, m.codigo`, [cl.id],
  )).rows;
  res.json(cl);
});

// Grava a cotação de vários materiais de uma vez (pode salvar aos poucos).
rotasCotacoesLista.put('/cotacoes-lista/:id/itens', exigir('suprimentos'), mutacao(async ({ q, user, auditar, avisar }, req) => {
  const cl = await buscarOu404(q, 'cotacoes_lista', id(req.params.id));
  if (cl.estado !== 'ABERTA') throw erro(409, 'Este pedido de cotação não está com Suprimentos.');
  const lista = Array.isArray(req.body.itens) ? req.body.itens : [];
  if (!lista.length) throw erro(400, 'Nenhum material informado.');
  if (lista.length > 500) throw erro(400, 'Materiais demais de uma vez.');
  let gravados = 0;
  for (const [n, b] of lista.entries()) {
    const rot = `Linha ${n + 1}`;
    const materialId = id(b.material_id, `${rot}: material`);
    const m = (await q.query(
      `select m.ativo, m.codigo from cotacao_lista_materiais cm join materiais m on m.id = cm.material_id
        where cm.cotacao_lista_id = $1 and cm.material_id = $2`, [cl.id, materialId],
    )).rows[0];
    if (!m || !m.ativo) throw erro(400, `${rot}: material fora do pedido de cotação.`);
    const d = {
      unitario: decimal(b.unitario ?? 0, `${m.codigo}: valor unitário`),
      frete: decimal(b.frete ?? 0, `${m.codigo}: frete`),
      fornecedor: texto(b.fornecedor, `${m.codigo}: fornecedor`, { max: 140 }),
      link: url(b.link, `${m.codigo}: link`),
      prazo_dias: inteiro(b.prazo_dias, `${m.codigo}: prazo (dias)`, { min: 0, max: 365, obrigatorio: false }),
      observacao: texto(b.observacao, `${m.codigo}: observação`, { max: 300 }),
    };
    await q.query(
      `insert into cotacao_lista_itens (cotacao_lista_id, material_id, unitario, frete, fornecedor, link, prazo_dias, observacao, atualizado_por)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       on conflict (cotacao_lista_id, material_id) do update set unitario = excluded.unitario, frete = excluded.frete,
         fornecedor = excluded.fornecedor, link = excluded.link, prazo_dias = excluded.prazo_dias, observacao = excluded.observacao,
         atualizado_por = excluded.atualizado_por, atualizado_em = now()`,
      [cl.id, materialId, d.unitario, d.frete, d.fornecedor, d.link, d.prazo_dias, d.observacao, user.id],
    );
    gravados += 1;
  }
  await q.query('update cotacoes_lista set atualizado_em = now(), versao = versao + 1 where id = $1', [cl.id]);
  await auditar('centro_custo', cl.centro_id, 'Cotação da lista salva por Suprimentos', null, { rotulo: `Cotação ${cl.id}`, materiais: gravados });
  avisar('cotacao_lista', cl.id);
  return { corpo: { gravados } };
}));

rotasCotacoesLista.post('/cotacoes-lista/:id/concluir', exigir('suprimentos'), mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const cl = (await q.query(`${SELECT} where cl.id = $1`, [id(req.params.id)])).rows[0];
  if (!cl) throw erro(404, 'Pedido de cotação não encontrado.');
  if (cl.estado !== 'ABERTA') throw erro(409, 'Este pedido de cotação não está com Suprimentos.');
  if (cl.versao !== versao(req.body.versao)) throw erro(409, 'O pedido mudou enquanto você cotava. A tela foi atualizada.');
  if (!cl.cotados) throw erro(400, 'Cote ao menos um material antes de concluir.');
  const novo = (await q.query(
    `update cotacoes_lista set estado = 'CONCLUIDA', concluido_por = $2, concluido_em = now(), atualizado_em = now(), versao = versao + 1
      where id = $1 returning *`, [cl.id, user.id],
  )).rows[0];
  const parcial = cl.cotados < cl.materiais;
  await auditar('centro_custo', cl.centro_id, 'Cotação da lista concluída por Suprimentos', { rotulo: cl.projeto_nome, estado: 'ABERTA' },
    { estado: 'CONCLUIDA', cotados: cl.cotados, materiais: cl.materiais });
  await notificar([cl.solicitado_por, cl.gerente_id], {
    titulo: `${cl.projeto_nome}: cotação da lista concluída por Suprimentos`,
    texto: `${cl.cotados} de ${cl.materiais} materiais cotados${parcial ? ' (parcial)' : ''}. Abra o projeto em Serviços para ver os preços.`,
    link: `projeto?id=${cl.centro_id}&aba=cotacoes`,
  });
  avisar('cotacao_lista', cl.id);
  return { corpo: novo };
}));
