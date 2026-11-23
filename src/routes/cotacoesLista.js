// Cotação da lista de materiais do projeto. O Gerente (ou Diretor) pede; Suprimentos cota cada
// material e devolve; o Gerente usa os preços na lista. Pode ser pedida várias vezes (uma aberta
// por projeto de cada vez). É só por aqui que Suprimentos vê a lista de um projeto.
import { Router } from 'express';
import { exigir, pode } from '../lib/auth.js';
import { mutacao, buscarOu404 } from '../lib/mutacao.js';
import { obterBanco } from '../db/index.js';
import { texto, textoLongo, id, inteiro, decimal, url, motivo, versao, opcao, erro } from '../lib/http.js';
import { idsComArea, enfileirarEmail, emailsSuprimentos } from '../lib/avisos.js';
import { projetoOu404, veProjeto, situacaoLista } from '../lib/regras.js';

export const rotasCotacoesLista = Router();

const NOME_LISTA = { PREVISTA: 'lista prevista', NAO_PREVISTA: 'lista não prevista', TODAS: 'listas prevista e não prevista' };

const SELECT = `
  select cl.*, c.nome as projeto_nome, c.codigo as projeto_codigo, c.gerente_id, c.diretor_id,
         s.nome as solicitado_por_nome, cp.nome as concluido_por_nome,
         (select count(*)::int from materiais m where m.centro_id = cl.centro_id and m.ativo
            and (cl.lista = 'TODAS' or m.lista = cl.lista)) as materiais,
         (select count(*)::int from cotacao_lista_itens x where x.cotacao_lista_id = cl.id and x.unitario > 0) as cotados
    from cotacoes_lista cl join centros_custo c on c.id = cl.centro_id
    join usuarios s on s.id = cl.solicitado_por left join usuarios cp on cp.id = cl.concluido_por`;

// Quem pode ver um pedido de cotação: Suprimentos (para cotar) e o Gerente/Diretor do projeto (e ADM).
function podeVer(user, cl) {
  return pode(user, 'suprimentos') || veProjeto(user, cl);
}

// ---------------- Gerente do projeto ----------------
rotasCotacoesLista.post('/projetos/:id/cotacoes-lista', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const centro = await projetoOu404(q, id(req.params.id));
  if (!centro.ativo) throw erro(400, 'Projeto desativado.');
  if (!veProjeto(user, centro)) throw erro(403, 'Só o Gerente e o Diretor do projeto pedem a cotação da lista.');
  const lista = opcao(req.body.lista || 'PREVISTA', ['PREVISTA', 'NAO_PREVISTA', 'TODAS'], 'Lista');
  const aberta = (await q.query(`select solicitado_em from cotacoes_lista where centro_id = $1 and estado = 'ABERTA'`, [centro.id])).rows[0];
  if (aberta) throw erro(409, 'Já existe um pedido de cotação aberto para este projeto. Espere Suprimentos concluir ou cancele o pedido para pedir de novo.');
  const n = (await q.query(
    `select count(*)::int as n from materiais where centro_id = $1 and ativo and ($2 = 'TODAS' or lista = $2)`, [centro.id, lista],
  )).rows[0].n;
  if (!n) throw erro(400, `Não há materiais ativos na ${NOME_LISTA[lista]} para cotar.`);
  const obs = textoLongo(req.body.observacoes, 'Observações para Suprimentos', { max: 1000 });
  const cl = (await q.query(
    `insert into cotacoes_lista (centro_id, lista, observacoes, solicitado_por) values ($1, $2, $3, $4) returning *`,
    [centro.id, lista, obs, user.id],
  )).rows[0];
  await auditar('centro_custo', centro.id, 'Cotação da lista pedida a Suprimentos', null, { rotulo: centro.nome, lista: NOME_LISTA[lista], materiais: n }, obs);
  const titulo = `${centro.nome}: cotar a ${NOME_LISTA[lista]} (${n} ${n > 1 ? 'materiais' : 'material'})`;
  await notificar(await idsComArea(q, 'suprimentos'), { titulo, texto: `Pedido de ${user.nome}.${obs ? ` ${obs}` : ''}`, link: 'cotacoes?aba=listas' });
  const caixa = await emailsSuprimentos(q);
  if (caixa) await enfileirarEmail(q, caixa, `[Innomaker] ${titulo}`, `${titulo}.\n\nPedido de ${user.nome}.${obs ? `\n${obs}` : ''}\n\nAbra o sistema em Cotações › Listas de projetos.`);
  avisar('cotacao_lista', cl.id);
  return { status: 201, corpo: cl };
}));

rotasCotacoesLista.get('/projetos/:id/cotacoes-lista', async (req, res) => {
  const db = await obterBanco();
  const centro = await projetoOu404(db, id(req.params.id));
  if (!veProjeto(req.user, centro)) throw erro(403, 'Só o Gerente e o Diretor do projeto veem as cotações da lista.');
  const pedidos = (await db.query(`${SELECT} where cl.centro_id = $1 order by cl.id desc`, [centro.id])).rows;
  // Última cotação concluída de cada material (para a coluna "Cotação" da lista).
  const ultimas = (await db.query(
    `select distinct on (x.material_id) x.material_id, x.unitario, x.frete, x.fornecedor, x.link, x.prazo_dias, cl.concluido_em
       from cotacao_lista_itens x join cotacoes_lista cl on cl.id = x.cotacao_lista_id
      where cl.centro_id = $1 and cl.estado = 'CONCLUIDA' and x.unitario > 0
      order by x.material_id, cl.concluido_em desc`, [centro.id],
  )).rows;
  res.json({ pedidos, ultimas });
});

rotasCotacoesLista.post('/cotacoes-lista/:id/cancelar', mutacao(async ({ q, user, auditar, avisar }, req) => {
  const cl = await buscarOu404(q, 'cotacoes_lista', id(req.params.id));
  const centro = await projetoOu404(q, cl.centro_id);
  if (!veProjeto(user, centro)) throw erro(403, 'Só o Gerente e o Diretor do projeto cancelam o pedido de cotação.');
  if (cl.estado !== 'ABERTA') throw erro(409, 'Este pedido de cotação já foi encerrado.');
  const m = motivo(req.body.motivo);
  const novo = (await q.query(
    `update cotacoes_lista set estado = 'CANCELADA', atualizado_em = now(), versao = versao + 1 where id = $1 returning *`, [cl.id],
  )).rows[0];
  await auditar('centro_custo', centro.id, 'Pedido de cotação da lista cancelado', { rotulo: centro.nome, estado: 'ABERTA' }, { estado: 'CANCELADA' }, m);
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
rotasCotacoesLista.get('/cotacoes-lista', exigir('suprimentos'), async (req, res) => {
  const db = await obterBanco();
  const estado = req.query.estado === 'concluidas' ? `cl.estado in ('CONCLUIDA', 'CANCELADA')` : `cl.estado = 'ABERTA'`;
  res.json((await db.query(`${SELECT} where ${estado} order by cl.solicitado_em desc limit 200`)).rows);
});

rotasCotacoesLista.get('/cotacoes-lista/:id', async (req, res) => {
  const db = await obterBanco();
  const cl = (await db.query(`${SELECT} where cl.id = $1`, [id(req.params.id)])).rows[0];
  if (!cl) throw erro(404, 'Pedido de cotação não encontrado.');
  if (!podeVer(req.user, cl)) throw erro(403, 'Você não tem acesso a este pedido de cotação.');
  // Materiais da lista pedida, sem os preços do orçamento do projeto, com o que Suprimentos já cotou.
  cl.itens = (await db.query(
    `select m.id as material_id, m.codigo, m.nome, m.descricao, m.categoria, m.subproduto, m.quantidade, m.unidade, m.lista,
            m.link as link_referencia, m.observacoes,
            x.unitario, x.frete, x.fornecedor, x.link, x.prazo_dias, x.observacao
       from materiais m left join cotacao_lista_itens x on x.material_id = m.id and x.cotacao_lista_id = $1
      where m.centro_id = $2 and m.ativo and ($3 = 'TODAS' or m.lista = $3)
      order by m.lista, m.codigo`, [cl.id, cl.centro_id, cl.lista],
  )).rows;
  res.json(cl);
});

// Grava a cotação de vários materiais de uma vez (pode salvar aos poucos).
rotasCotacoesLista.put('/cotacoes-lista/:id/itens', exigir('suprimentos'), mutacao(async ({ q, user, auditar, avisar }, req) => {
  const cl = await buscarOu404(q, 'cotacoes_lista', id(req.params.id));
  if (cl.estado !== 'ABERTA') throw erro(409, 'Este pedido de cotação já foi encerrado.');
  const lista = Array.isArray(req.body.itens) ? req.body.itens : [];
  if (!lista.length) throw erro(400, 'Nenhum material informado.');
  if (lista.length > 500) throw erro(400, 'Materiais demais de uma vez.');
  let gravados = 0;
  for (const [n, b] of lista.entries()) {
    const rot = `Linha ${n + 1}`;
    const materialId = id(b.material_id, `${rot}: material`);
    const m = (await q.query('select centro_id, lista, ativo, codigo from materiais where id = $1', [materialId])).rows[0];
    if (!m || m.centro_id !== cl.centro_id || !m.ativo || (cl.lista !== 'TODAS' && m.lista !== cl.lista)) {
      throw erro(400, `${rot}: material fora da lista pedida.`);
    }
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
  if (cl.estado !== 'ABERTA') throw erro(409, 'Este pedido de cotação já foi encerrado.');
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
    texto: `${cl.cotados} de ${cl.materiais} materiais cotados${parcial ? ' (parcial)' : ''}. Abra o projeto em Serviços para ver e usar os preços.`,
    link: `projeto?id=${cl.centro_id}&aba=cotacoes`,
  });
  avisar('cotacao_lista', cl.id);
  return { corpo: novo };
}));
