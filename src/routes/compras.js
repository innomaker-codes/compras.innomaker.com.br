// Execução das compras: comprar, acompanhar, cancelar ou recotar, devoluções do fornecedor,
// recebimento e inspeção (que leva o item aprovado ao estoque).
import { Router } from 'express';
import { exigir, pode } from '../lib/auth.js';
import { gravaFinanceiro } from '../lib/fin-base.js';
import { mutacao, atualizarComVersao, buscarOu404 } from '../lib/mutacao.js';
import { obterBanco } from '../db/index.js';
import {
  texto, textoLongo, id, idOpcional, bool, motivo, versao, opcao, decimal, dataISO, erro, hojeISO,
} from '../lib/http.js';
import { proximo, pad } from '../lib/codigos.js';
import { idsComArea } from '../lib/avisos.js';
import {
  centroOu404, registrarDecisao, conferirQuantidade, ehServico, comSubstitutos, comoSubstituto, podeAprovarPor,
} from '../lib/regras.js';
import { aprovadorDaMudanca, nomeEtapaMudanca } from '../lib/compra-quantidade.js';
import { criarItensEstoque, manutencaoDe } from '../lib/estoque.js';
import { SELECT_ITENS, avisarItens, anexar } from './pedidos.js';
import { quemAprovaReembolso } from './financeiro.js';
import { cancelarCompra, efeitosCancelarCompra } from '../lib/cascata.js';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { lerNfe, conferirNfe } from '../lib/nfe.js';
import { valorEmpresaSql, valorDespesasSql } from '../lib/despesas.js';
import { pecaEntregue, papelManutencao } from '../lib/manutencao.js';

export const rotasCompras = Router();

const fmt = (v) => `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const FORMAS = ['PIX', 'BOLETO', 'CARTAO', 'TRANSFERENCIA', 'DINHEIRO'];

const SELECT_COMPRAS = `
  select co.*, i.nome, i.categoria, i.unidade, i.pedido_id, i.quantidade as item_quantidade, i.centro_id, i.tipo, i.estado as item_estado,
         p.codigo as pedido_codigo, p.data_desejada, p.solicitante_id, p.manutencao_id, s.nome as solicitante_nome,
         c.codigo as centro_codigo, c.nome as centro_nome, coalesce(f.nome, co.fornecedor_nome) as fornecedor,
         fu.nome as funcionario_nome,
         (select coalesce(sum(r.quantidade), 0) from recebimentos r where r.compra_id = co.id) as recebido,
         (select coalesce(sum(r.a_mais), 0) from recebimentos r where r.compra_id = co.id) as a_mais,
         (select coalesce(sum(ins.reprovada), 0) from inspecoes ins join recebimentos r on r.id = ins.recebimento_id
           where r.compra_id = co.id and ins.estado = 'CONCLUIDA') as reprovado,
         (select coalesce(sum(valor), 0) from pagamentos pg where pg.compra_id = co.id and not pg.anulado) as pago,
         (select coalesce(sum(valor), 0) from devolucoes_fornecedor d where d.compra_id = co.id) as devolvido,
         ${valorEmpresaSql('co')} as valor_empresa,
         (select json_agg(json_build_object('id', cd.id, 'tipo', cd.tipo, 'descricao', cd.descricao, 'valor', cd.valor, 'data', cd.data,
                  'quem_paga', cd.quem_paga, 'funcionario_nome', uf.nome, 'comprovante_id', cd.comprovante_id,
                  'funcionario_id', cd.funcionario_id, 'reembolso_id', cd.reembolso_id, 'reembolso_codigo', rd.codigo, 'reembolso_estado', rd.estado,
                  'reembolso_pago', exists (select 1 from pagamentos pr where pr.reembolso_id = rd.id and not pr.anulado)) order by cd.id)
            from compra_despesas cd left join usuarios uf on uf.id = cd.funcionario_id left join reembolsos rd on rd.id = cd.reembolso_id
           where cd.compra_id = co.id) as despesas,
         -- Reembolso do valor principal (compra paga por funcionário): para corrigir quem pagou.
         (select json_build_object('id', r.id, 'codigo', r.codigo, 'estado', r.estado,
                  'pago', exists (select 1 from pagamentos pr where pr.reembolso_id = r.id and not pr.anulado))
            from reembolsos r where r.compra_id = co.id and not r.despesa_extra) as reembolso,
         (select array_agg(distinct d.tipo) from documentos d where d.entidade = 'compra' and d.entidade_id = co.id and d.ativo) as documentos,
         (select json_build_object('tipos', sd.tipos, 'em', sd.solicitado_em, 'observacao', sd.observacao, 'por', us.nome)
              from solicitacoes_documento sd left join usuarios us on us.id = sd.solicitado_por
             where sd.compra_id = co.id and sd.atendido_em is null order by sd.id desc limit 1) as docs_pedidos
    from compras co
    join pedido_itens i on i.id = co.item_id
    join pedidos p on p.id = i.pedido_id
    join usuarios s on s.id = p.solicitante_id
    join centros_custo c on c.id = i.centro_id
    left join fornecedores f on f.id = co.fornecedor_id
    left join usuarios fu on fu.id = co.funcionario_id`;

// ---------------- Comprar ----------------
rotasCompras.get('/comprar', exigir('suprimentos'), async (_req, res) => {
  const db = await obterBanco();
  const r = await db.query(`${SELECT_ITENS} where i.estado = 'APROVADO' and co.id is null order by p.data_desejada nulls last, i.pedido_id, i.seq`);
  res.json(r.rows);
});

rotasCompras.get('/compras', exigir('suprimentos', 'consulta', 'financeiro'), async (req, res) => {
  const db = await obterBanco();
  const aba = req.query.aba || 'andamento';
  const filtros = {
    andamento: `co.situacao not in ('ENTREGUE', 'CANCELADO')`,
    entregues: `co.situacao = 'ENTREGUE'`,
    canceladas: `co.situacao = 'CANCELADO'`,
    todas: 'true',
  };
  if (!filtros[aba]) throw erro(400, 'Aba inválida.');
  const ordem = aba === 'andamento' ? 'co.previsao_entrega nulls last, co.id desc' : 'co.id desc';
  const r = await db.query(`${SELECT_COMPRAS} where ${filtros[aba]} order by ${ordem} limit 500`);
  res.json(r.rows);
});

rotasCompras.get('/calendario', exigir('suprimentos', 'consulta'), async (req, res) => {
  const db = await obterBanco();
  const mes = /^\d{4}-\d{2}$/.test(req.query.mes || '') ? req.query.mes : hojeISO().slice(0, 7);
  const r = await db.query(`
    select 'ENTREGA' as tipo, co.previsao_entrega as data, i.nome, p.codigo as pedido_codigo, p.id as pedido_id, co.situacao,
           coalesce(f.nome, co.fornecedor_nome) as fornecedor
      from compras co join pedido_itens i on i.id = co.item_id join pedidos p on p.id = i.pedido_id
      left join fornecedores f on f.id = co.fornecedor_id
     where co.situacao not in ('CANCELADO') and to_char(co.previsao_entrega, 'YYYY-MM') = $1
    union all
    select 'DESEJADA', p.data_desejada, i.nome, p.codigo, p.id, i.estado, ''
      from pedido_itens i join pedidos p on p.id = i.pedido_id
     where i.estado not in ('RECUSADO', 'CANCELADO') and to_char(p.data_desejada, 'YYYY-MM') = $1
       and not exists (select 1 from compras co where co.item_id = i.id and co.situacao = 'ENTREGUE')
     order by 2, 1`, [mes]);
  res.json({ mes, eventos: r.rows });
});

rotasCompras.post('/compras', exigir('suprimentos'), mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const it = await buscarOu404(q, 'pedido_itens', id(req.body.item_id, 'Item'));
  // Compra só de item aprovado pelo Diretor, com uma única cotação escolhida.
  if (it.estado !== 'APROVADO') throw erro(400, 'Só itens aprovados pelo Diretor podem ser comprados.');
  if ((await q.query(`select 1 from compras where item_id = $1 and situacao <> 'CANCELADO'`, [it.id])).rows[0]) {
    throw erro(409, 'Este item já tem uma compra registrada.');
  }
  const cot = (await q.query('select * from cotacoes where item_id = $1 and escolhida and ativo', [it.id])).rows[0];
  if (!cot) throw erro(400, 'O item não tem proposta escolhida.');
  // Item da planilha antiga sem quantidade: quem compra informa a quantidade, que passa para o item.
  let quantidade = Number(it.quantidade);
  if (!(quantidade > 0)) {
    if (req.body.quantidade == null || String(req.body.quantidade).trim() === '') {
      throw erro(400, 'Este item veio da planilha antiga sem quantidade: informe a quantidade comprada.');
    }
    quantidade = decimal(req.body.quantidade, 'Quantidade comprada', { min: 0.001, casas: 3 });
    await q.query('update pedido_itens set quantidade = $2, atualizado_em = now(), versao = versao + 1 where id = $1', [it.id, quantidade]);
  }
  const valorAprovado = Math.round((Number(cot.unitario) * quantidade + Number(cot.frete) - Number(cot.desconto)) * 100) / 100;
  const quemPaga = opcao(req.body.quem_paga, ['EMPRESA', 'FUNCIONARIO'], 'Quem paga');
  const funcionarioId = quemPaga === 'FUNCIONARIO' ? id(req.body.funcionario_id, 'Funcionário que pagou') : null;
  if (funcionarioId) {
    const fu = (await q.query('select ativo from usuarios where id = $1', [funcionarioId])).rows[0];
    if (!fu?.ativo) throw erro(400, 'Funcionário não encontrado ou desativado.');
  }
  // Despesas à parte (frete etc.), cada uma com quem pagou e comprovante. O valor informado em
  // "valor_total" é o principal; o total da compra soma as despesas.
  const despesas = await lerDespesas(q, req.body.despesas, user.id);
  const d = {
    valor_total: decimal(req.body.valor_total, 'Valor total pago'),
    forma_pagamento: opcao(req.body.forma_pagamento, FORMAS, 'Forma de pagamento'),
    numero_pedido_fornecedor: texto(req.body.numero_pedido_fornecedor, 'Nº do pedido no fornecedor', { max: 80 }),
    data_compra: dataISO(req.body.data_compra || hojeISO(), 'Data da compra'),
    previsao_entrega: dataISO(req.body.previsao_entrega, 'Previsão de entrega', { obrigatorio: false }),
    vencimento: dataISO(req.body.vencimento, 'Vencimento do pagamento', { obrigatorio: false }),
    observacoes: textoLongo(req.body.observacoes, 'Observações', { max: 1000 }),
  };
  const valorPrincipal = d.valor_total;
  d.valor_total = Math.round((valorPrincipal + despesas.reduce((s, x) => s + x.valor, 0)) * 100) / 100;
  if (d.valor_total > valorAprovado + 0.009) {
    throw erro(409, `O total da compra (${fmt(d.valor_total)}), incluindo despesas, ultrapassa o aprovado (${fmt(valorAprovado)}). Atualize a cotação e obtenha nova aprovação antes de registrar a compra.`);
  }
  const comprovanteId = idOpcional(req.body.comprovante_id, 'Comprovante');
  const co = (await q.query(
    `insert into compras (item_id, cotacao_id, fornecedor_id, fornecedor_nome, quem_paga, funcionario_id, quantidade, valor_total,
       valor_aprovado, forma_pagamento, numero_pedido_fornecedor, data_compra, previsao_entrega, observacoes, criado_por, vencimento)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) returning *`,
    [it.id, cot.id, cot.fornecedor_id, cot.fornecedor_nome, quemPaga, funcionarioId, quantidade, d.valor_total, valorAprovado,
      d.forma_pagamento, d.numero_pedido_fornecedor, d.data_compra, d.previsao_entrega, d.observacoes, user.id, d.vencimento],
  )).rows[0];
  await anexar(q, [...(req.body.anexos || []), ...(comprovanteId ? [comprovanteId] : [])], 'compra', co.id, user.id);
  const centro = await centroOu404(q, it.centro_id);
  const pedido = await buscarOu404(q, 'pedidos', it.pedido_id);
  await registrarDecisao(q, { entidade: 'item', entidadeId: it.id, etapa: 'COMPRA', resultado: 'COMPRADO', usuarioId: user.id });
  await q.query('update pedido_itens set reaprovacao = null where id = $1 and reaprovacao is not null', [it.id]);
  await auditar('compra', co.id, 'Compra registrada', null, {
    rotulo: `${pedido.codigo} ${it.nome}`, fornecedor: cot.fornecedor_nome, valor: d.valor_total, quem_paga: quemPaga,
  });

  // Atraso: previsão depois da data desejada.
  // Cada item tem a sua data desejada; a do pedido (a mais próxima) só vale para itens antigos sem data.
  const desejada = it.data_desejada || pedido.data_desejada;
  if (desejada && d.previsao_entrega && d.previsao_entrega > desejada) {
    await notificar([pedido.solicitante_id], {
      titulo: `${pedido.codigo}: entrega prevista depois da data desejada`,
      texto: `${it.nome}: previsão ${d.previsao_entrega.split('-').reverse().join('/')}.`,
      link: `pedido?id=${pedido.id}`,
    });
  } else {
    await notificar([pedido.solicitante_id], { titulo: `${pedido.codigo}: item comprado`, texto: it.nome, link: `pedido?id=${pedido.id}`, email: false });
  }
  // Compra paga por funcionário gera o reembolso vinculado, uma única vez.
  if (quemPaga === 'FUNCIONARIO') {
    const codigo = `REE-${pad(await proximo(q, 'ree'), 4)}`;
    const r = (await q.query(
      `insert into reembolsos (codigo, centro_id, solicitante_id, favorecido_id, compra_id, estado, observacoes)
       values ($1, $2, $3, $4, $5, 'AGUARDANDO_APROVACAO', $6) returning *`,
      [codigo, it.centro_id, user.id, funcionarioId, co.id, `Gerado pela compra de ${it.nome} (${pedido.codigo}).`],
    )).rows[0];
    await q.query(
      'insert into reembolso_despesas (reembolso_id, data, descricao, categoria, valor, documento_id) values ($1, $2, $3, $4, $5, $6)',
      [r.id, d.data_compra, `${it.nome} (${pedido.codigo})`, it.categoria, valorPrincipal, comprovanteId],
    );
    await auditar('reembolso', r.id, 'Reembolso gerado pela compra', null, { rotulo: codigo, valor: valorPrincipal });
    const avisoReembolso = { titulo: `${codigo}: reembolso de compra paga por funcionário`, texto: `${it.nome}, ${fmt(valorPrincipal)}.` };
    await notificar(await quemAprovaReembolso(q, r), { ...avisoReembolso, link: 'aprovacoes?tipo=reembolsos' });
    await notificar([funcionarioId], { ...avisoReembolso, link: `meus-reembolsos?id=${r.id}` });
    avisar('reembolso', r.id);
  }
  for (const x of despesas) await gravarDespesa({ q, user, auditar, avisar, notificar }, co, it, pedido, x);
  // XML de nota já anexado no registro: confere com a compra e preenche o vencimento.
  for (const docId of req.body.anexos || []) await lerNotaAnexada({ q, auditar, notificar }, co, Number(docId));
  avisar('compra', co.id);
  avisar('pedido', pedido.id);
  return { status: 201, corpo: co };
}));

rotasCompras.put('/compras/:id/acompanhamento', exigir('suprimentos'), mutacao(async ({ q, auditar, avisar, notificar }, req) => {
  const co = await buscarOu404(q, 'compras', id(req.params.id));
  if (['CANCELADO', 'ENTREGUE'].includes(co.situacao)) throw erro(400, 'Compra encerrada.');
  const dados = {
    previsao_entrega: dataISO(req.body.previsao_entrega, 'Previsão de entrega', { obrigatorio: false }),
    rastreio: texto(req.body.rastreio, 'Código de rastreio', { max: 120 }),
    transportadora: texto(req.body.transportadora, 'Transporte', { max: 120 }),
    numero_pedido_fornecedor: texto(req.body.numero_pedido_fornecedor, 'Nº do pedido no fornecedor', { max: 80 }),
    observacoes: textoLongo(req.body.observacoes, 'Observações', { max: 1000 }),
  };
  if (co.situacao === 'COMPRADO' && bool(req.body.em_transporte)) dados.situacao = 'EM_TRANSPORTE';
  const novo = await atualizarComVersao(q, 'compras', co.id, versao(req.body.versao), dados);
  const it = await buscarOu404(q, 'pedido_itens', co.item_id);
  const pedido = await buscarOu404(q, 'pedidos', it.pedido_id);
  await auditar('compra', co.id, 'Acompanhamento atualizado', { ...co, rotulo: `${pedido.codigo} ${it.nome}` }, novo);
  const desejada = it.data_desejada || pedido.data_desejada;
  if (dados.previsao_entrega && dados.previsao_entrega !== co.previsao_entrega && desejada && dados.previsao_entrega > desejada) {
    await notificar([pedido.solicitante_id], {
      titulo: `${pedido.codigo}: entrega prevista depois da data desejada`,
      texto: `${it.nome}: nova previsão ${dados.previsao_entrega.split('-').reverse().join('/')}.`,
      link: `pedido?id=${pedido.id}`,
    });
  }
  avisar('compra', co.id);
  avisar('pedido', pedido.id);
  return { corpo: novo };
}));

// Compra importada da planilha sem quantidade: Suprimentos informa a quantidade comprada.
// Só vale quando ela está vazia (uma quantidade já registrada não muda por aqui).
rotasCompras.post('/compras/:id/quantidade', exigir('suprimentos'), mutacao(async ({ q, auditar, avisar }, req) => {
  const co = await buscarOu404(q, 'compras', id(req.params.id));
  if (co.situacao === 'CANCELADO') throw erro(400, 'Compra cancelada.');
  if (Number(co.quantidade) > 0) throw erro(409, 'Esta compra já tem quantidade registrada.');
  if (co.versao !== versao(req.body.versao)) throw erro(409, 'Outra pessoa alterou esta compra. A tela foi atualizada.');
  const it = await buscarOu404(q, 'pedido_itens', co.item_id);
  const quantidade = decimal(req.body.quantidade, 'Quantidade comprada', { min: 0.001, casas: 3 });
  await conferirQuantidade(q, it.unidade, quantidade);
  const novo = (await q.query(
    'update compras set quantidade = $2, atualizado_em = now(), versao = versao + 1 where id = $1 returning *', [co.id, quantidade],
  )).rows[0];
  const situacao = await atualizarSituacaoCompra(q, co.id);
  await auditar('compra', co.id, 'Quantidade da compra informada', { quantidade: null, rotulo: it.nome }, { quantidade, situacao });
  avisar('compra', co.id);
  avisar('pedido', it.pedido_id);
  return { corpo: { ...novo, situacao } };
}));

// ---------------- Mudar a quantidade comprada (decisão de 14/12/2026) ----------------
// Regras em src/lib/compra-quantidade.js. Só compra paga pela Empresa: na paga por funcionário, o valor é o
// do reembolso dele, e mudar o reembolso não foi decidido.
const qtdTxt = (v) => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const centavos = (v) => Math.round(Number(v) * 100) / 100;

async function aceitosDaCompra(q, compraId) {
  return Number((await q.query(
    `select (select coalesce(sum(quantidade), 0) from recebimentos where compra_id = $1)
          - (select coalesce(sum(ins.reprovada), 0) from inspecoes ins join recebimentos re on re.id = ins.recebimento_id
              where re.compra_id = $1 and ins.estado = 'CONCLUIDA') as n`, [compraId],
  )).rows[0].n);
}

// A quantidade nunca fica abaixo do que já foi aceito (somando o que foi cancelado da compra).
async function conferirAceitos(q, co, it, quantidade) {
  const aceitos = await aceitosDaCompra(q, co.id);
  if (quantidade - Number(co.quantidade_cancelada) < aceitos - 0.0005) {
    throw erro(400, `Já foram aceitos ${qtdTxt(aceitos)} ${it.unidade}: a quantidade não pode ficar abaixo disso.`);
  }
}

// Aplica a nova quantidade: total = valor do produto + despesas à parte (frete etc.) lançadas até agora.
// novoAprovado: o total passa a ser o valor aprovado (mudança aprovada); null mantém o aprovado.
async function aplicarQuantidade(q, co, { quantidade, valorProduto, novoAprovado }) {
  const despesas = Number((await q.query(`select ${valorDespesasSql('co')} as v from compras co where co.id = $1`, [co.id])).rows[0].v);
  const total = centavos(valorProduto + despesas);
  const novo = (await q.query(
    `update compras set quantidade = $2, valor_total = $3, valor_aprovado = case when $4 then $3 else valor_aprovado end,
       alteracao_quantidade = null, atualizado_em = now(), versao = versao + 1 where id = $1 returning *`,
    [co.id, quantidade, total, Boolean(novoAprovado)],
  )).rows[0];
  const situacao = await atualizarSituacaoCompra(q, co.id);
  return { ...novo, situacao };
}

// Compra paga por funcionário (decisão de 14/12/2026): a nova quantidade vale na hora e o valor do produto
// no reembolso muda junto (a diferença vai na linha do produto, a primeira). Se o valor sobe, o reembolso
// já aprovado volta para aprovação; o Financeiro só paga o valor novo.
async function mudarComReembolso({ q, user, auditar, avisar, notificar }, { co, it, ree, pedido, centro, quantidade, valorProduto, despesas, m, mudancaTxt }) {
  const produtoAntes = centavos(Number(co.valor_total) - despesas);
  const linha = (await q.query('select id, valor from reembolso_despesas where reembolso_id = $1 order by id limit 1 for update', [ree.id])).rows[0];
  if (!linha) throw erro(400, `O ${ree.codigo} não tem despesa lançada: a quantidade não muda por aqui.`);
  const valorLinha = centavos(Number(linha.valor) + valorProduto - produtoAntes);
  if (!(valorLinha > 0)) throw erro(400, `Com esse valor, o ${ree.codigo} ficaria sem valor a reembolsar. Confira o novo valor do produto.`);
  const totalAntes = Number((await q.query('select coalesce(sum(valor), 0) as t from reembolso_despesas where reembolso_id = $1', [ree.id])).rows[0].t);
  const totalRee = centavos(totalAntes - Number(linha.valor) + valorLinha);
  const novo = await aplicarQuantidade(q, co, { quantidade, valorProduto, novoAprovado: false });
  if (Math.abs(valorLinha - Number(linha.valor)) >= 0.005) await q.query('update reembolso_despesas set valor = $2 where id = $1', [linha.id, valorLinha]);
  const sobe = valorProduto > produtoAntes + 0.009;
  const estado = sobe && ree.estado === 'APROVADO' ? 'AGUARDANDO_APROVACAO' : ree.estado;
  await q.query('update reembolsos set estado = $2, atualizado_em = now(), versao = versao + 1 where id = $1', [ree.id, estado]);
  const reeTxt = `${ree.codigo}: ${fmt(totalAntes)} → ${fmt(totalRee)}${estado !== ree.estado ? ', volta para aprovação' : ''}`;
  await registrarDecisao(q, { entidade: 'compra', entidadeId: co.id, etapa: 'QUANTIDADE', resultado: 'REEMBOLSO_ATUALIZADO',
    motivo: `${mudancaTxt}. Paga por funcionário: ${reeTxt}. Motivo: ${m}`, usuarioId: user.id });
  await registrarDecisao(q, { entidade: 'reembolso', entidadeId: ree.id, etapa: 'QUANTIDADE', resultado: 'VALOR_ATUALIZADO',
    motivo: `Suprimentos mudou a quantidade comprada de ${it.nome}: ${mudancaTxt}. ${m}`, usuarioId: user.id });
  await auditar('compra', co.id, 'Quantidade da compra mudada (reembolso atualizado)',
    { rotulo: `${pedido.codigo} ${it.nome}`, quantidade: Number(co.quantidade), valor_total: Number(co.valor_total) },
    { quantidade, valor_total: novo.valor_total, situacao: novo.situacao }, m);
  await auditar('reembolso', ree.id, 'Valor do reembolso atualizado pela quantidade da compra',
    { rotulo: ree.codigo, total: totalAntes, estado: ree.estado }, { total: totalRee, estado }, m);
  const aviso = { titulo: `${ree.codigo}: valor do reembolso mudou`, texto: `Suprimentos mudou a quantidade comprada de ${it.nome} (${pedido.codigo}): ${mudancaTxt}. Reembolso ${fmt(totalAntes)} → ${fmt(totalRee)}. Motivo: ${m}` };
  // Mesmo valor (só a quantidade estava errada): quem recebe o reembolso não precisa de aviso.
  if (Math.abs(totalRee - totalAntes) >= 0.005) await notificar([ree.favorecido_id].filter((x) => x !== user.id), { ...aviso, link: `meus-reembolsos?id=${ree.id}` });
  if (estado === 'AGUARDANDO_APROVACAO') {
    await notificar((await quemAprovaReembolso(q, ree)).filter((x) => x !== user.id), {
      titulo: `${ree.codigo}: reembolso aguardando aprovação`,
      texto: `${aviso.texto}${estado !== ree.estado ? '\nO valor subiu: o reembolso voltou para aprovação.' : ''}`, link: 'aprovacoes?tipo=reembolsos',
    });
  }
  await notificar([pedido.solicitante_id, centro.gerente_id].filter((x) => x && x !== user.id && x !== ree.favorecido_id), {
    titulo: `${pedido.codigo}: quantidade comprada de ${it.nome} mudou`, texto: `${mudancaTxt}. ${reeTxt}. Motivo: ${m}`, link: `pedido?id=${pedido.id}`, email: false,
  });
  avisar('reembolso', ree.id);
  avisar('compra', co.id);
  avisar('pedido', it.pedido_id);
  return { corpo: { ...novo, aprovacao: false, reembolso: { codigo: ree.codigo, total: totalRee, estado } } };
}

rotasCompras.post('/compras/:id/alterar-quantidade', exigir('suprimentos'), mutacao(async (ctx, req) => {
  const co = await buscarOu404(ctx.q, 'compras', id(req.params.id));
  if (co.versao !== versao(req.body.versao)) throw erro(409, 'Outra pessoa alterou esta compra. A tela foi atualizada.');
  return { corpo: await mudarQuantidade(ctx, co, req.body) };
}));

// Mudança da quantidade de uma compra (decisão de 14/12/2026), pela tela "Mudar quantidade comprada" ou na
// chegada, quando a quantidade da compra estava errada (decisão de 15/12/2026). dados: { quantidade, valor, motivo }.
// Devolve a compra com aprovacao: true (espera o Gerente e o Diretor) ou false (valeu na hora).
async function mudarQuantidade({ q, user, auditar, avisar, notificar }, co, dados) {
  if (co.situacao === 'CANCELADO') throw erro(400, 'Compra cancelada.');
  if (!(Number(co.quantidade) > 0)) throw erro(400, 'Esta compra veio da planilha antiga sem quantidade: use "Informar quantidade".');
  if (co.alteracao_quantidade) throw erro(409, 'Esta compra já tem uma mudança de quantidade esperando aprovação.');
  // Paga por funcionário: o valor do produto está no reembolso dele, que muda junto enquanto não foi pago.
  // Já paga (decisão de 15/12/2026): só corrige a quantidade se o valor não mudar (o erro sai mais abaixo).
  let ree = null;
  let erroPago = null;
  if (co.quem_paga !== 'EMPRESA') {
    ree = (await q.query('select * from reembolsos where compra_id = $1 and not despesa_extra for update', [co.id])).rows[0];
    if (!ree) throw erro(400, 'Compra paga por funcionário sem reembolso no sistema (veio do histórico): a quantidade não muda por aqui.');
    const pagos = Number((await q.query('select count(*)::int as n from pagamentos where reembolso_id = $1 and not anulado', [ree.id])).rows[0].n);
    if (pagos > 0 || ree.estado === 'PAGO') erroPago = `O Financeiro já pagou o ${ree.codigo} a quem comprou: só dá para corrigir a quantidade sem mudar o valor.`;
    if (['CANCELADO', 'RECUSADO'].includes(ree.estado)) {
      throw erro(400, `O ${ree.codigo} está ${ree.estado === 'CANCELADO' ? 'cancelado' : 'recusado'}: a quantidade não muda por aqui.`);
    }
  } else {
    const pago = Number((await q.query('select coalesce(sum(valor), 0) as v from pagamentos where compra_id = $1 and not anulado', [co.id])).rows[0].v);
    if (co.pago_em || co.pago_legado || pago > 0) {
      erroPago = 'O Financeiro já registrou pagamento desta compra: só dá para corrigir a quantidade sem mudar o valor. Se o fornecedor devolveu valor, use "Registrar devolução de valor".';
    }
  }
  const it = await buscarOu404(q, 'pedido_itens', co.item_id);
  if (ehServico(it)) throw erro(400, 'É um serviço: a quantidade não muda depois da compra.');
  const quantidade = decimal(dados.quantidade, 'Nova quantidade', { min: 0.001, casas: 3 });
  await conferirQuantidade(q, it.unidade, quantidade);
  const regularizacao = Number(co.valor_aprovado) > 0 && Number(co.valor_total) > Number(co.valor_aprovado) + 0.009;
  if (Math.abs(quantidade - Number(co.quantidade)) < 0.0005 && !regularizacao) throw erro(400, 'A quantidade é a mesma: informe outra.');
  await conferirAceitos(q, co, it, quantidade);
  const valorProduto = decimal(dados.valor, 'Novo valor do produto', { min: 0.01 });
  const despesas = Number((await q.query(`select ${valorDespesasSql('co')} as v from compras co where co.id = $1`, [co.id])).rows[0].v);
  // Mesmo valor: só a quantidade estava errada. Não muda o que se paga, então não pede aprovação.
  const mesmoValor = Math.abs(valorProduto - centavos(Number(co.valor_total) - despesas)) < 0.005;
  if (erroPago && (!mesmoValor || regularizacao)) throw erro(400, erroPago);
  const m = motivo(dados.motivo);
  const total = centavos(valorProduto + despesas);
  // Compra antiga sem valor aprovado: a referência é o valor atual.
  const referencia = Number(co.valor_aprovado) > 0 ? Number(co.valor_aprovado) : Number(co.valor_total);
  const pedido = (await q.query('select id, codigo, solicitante_id from pedidos where id = $1', [it.pedido_id])).rows[0];
  const centro = await centroOu404(q, it.centro_id);
  const mudancaTxt = `${qtdTxt(co.quantidade)} → ${qtdTxt(quantidade)} ${it.unidade}; total ${fmt(co.valor_total)} → ${fmt(total)}`;

  if (ree) return (await mudarComReembolso({ q, user, auditar, avisar, notificar }, { co, it, ree, pedido, centro, quantidade, valorProduto, despesas, m, mudancaTxt })).corpo;

  if (total <= referencia + 0.009 || (mesmoValor && !regularizacao)) {
    const novo = await aplicarQuantidade(q, co, { quantidade, valorProduto, novoAprovado: false });
    await registrarDecisao(q, { entidade: 'compra', entidadeId: co.id, etapa: 'QUANTIDADE', resultado: 'SEM_APROVACAO',
      motivo: `${mudancaTxt}. ${mesmoValor ? 'Mesmo valor: só a quantidade foi corrigida' : `Até o aprovado (${fmt(referencia)}): vale sem nova aprovação`}. Motivo: ${m}`, usuarioId: user.id });
    await auditar('compra', co.id, 'Quantidade da compra mudada (sem nova aprovação)',
      { rotulo: `${pedido.codigo} ${it.nome}`, quantidade: Number(co.quantidade), valor_total: Number(co.valor_total) },
      { quantidade, valor_total: novo.valor_total, situacao: novo.situacao }, m);
    await notificar([pedido.solicitante_id, centro.gerente_id].filter((x) => x && x !== user.id), {
      titulo: `${pedido.codigo}: quantidade comprada de ${it.nome} mudou`,
      texto: `${mudancaTxt}. Motivo: ${m}`, link: `pedido?id=${pedido.id}`, email: false,
    });
    avisar('compra', co.id);
    avisar('pedido', it.pedido_id);
    return { ...novo, aprovacao: false };
  }

  // Acima do aprovado: espera o Gerente (e depois o Diretor). A compra segue como estava até a decisão.
  const mudanca = {
    estado: 'AGUARDANDO_GESTOR', quantidade_antes: Number(co.quantidade), quantidade, valor_antes: Number(co.valor_total),
    valor_produto: valorProduto, total, referencia, motivo: m, pedido_por: user.id, pedido_por_nome: user.nome, em: new Date().toISOString(),
  };
  const novo = (await q.query(
    'update compras set alteracao_quantidade = $2, atualizado_em = now(), versao = versao + 1 where id = $1 returning *', [co.id, JSON.stringify(mudanca)],
  )).rows[0];
  const ap = aprovadorDaMudanca(centro, mudanca);
  const etapa = nomeEtapaMudanca(centro, mudanca);
  await registrarDecisao(q, { entidade: 'compra', entidadeId: co.id, etapa: 'QUANTIDADE', resultado: 'ENVIADO',
    motivo: `${mudancaTxt}, acima do aprovado (${fmt(referencia)}): espera o ${etapa}. Motivo: ${m}`, usuarioId: user.id });
  await auditar('compra', co.id, 'Mudança de quantidade pedida (acima do aprovado, espera aprovação)',
    { rotulo: `${pedido.codigo} ${it.nome}`, quantidade: Number(co.quantidade), valor_total: Number(co.valor_total) },
    { quantidade, valor_total: total, aprovacao: etapa }, m);
  const quem = ap.papel === 'adm' ? (await idsComArea(q, 'adm')).filter((x) => x !== user.id) : await comSubstitutos(q, [ap.id]);
  await notificar(quem, {
    titulo: `${pedido.codigo}: nova quantidade de ${it.nome} para aprovar`,
    texto: `${user.nome}, de Suprimentos, mudou a compra: ${mudancaTxt} (aprovado ${fmt(referencia)}). Motivo: ${m}\nAté a sua decisão, a compra segue como estava e o Financeiro não registra o pagamento.`,
    link: 'aprovacoes',
  });
  avisar('compra', co.id);
  avisar('pedido', it.pedido_id);
  return { ...novo, aprovacao: true, etapa };
}

rotasCompras.post('/compras/:id/quantidade-decisao', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const co = await buscarOu404(q, 'compras', id(req.params.id));
  const m = co.alteracao_quantidade;
  if (!m || co.situacao === 'CANCELADO') throw erro(409, 'Esta mudança de quantidade não está mais esperando decisão. A tela foi atualizada.');
  if (co.versao !== versao(req.body.versao)) throw erro(409, 'Outra pessoa alterou esta compra. A tela foi atualizada.');
  const it = await buscarOu404(q, 'pedido_itens', co.item_id);
  const centro = await centroOu404(q, it.centro_id);
  if (m.pedido_por === user.id) throw erro(403, 'Quem pediu a mudança não a aprova.');
  const ap = aprovadorDaMudanca(centro, m);
  if (ap.papel === 'adm' ? !user.adm : !(await podeAprovarPor(q, ap.id, user.id))) {
    throw erro(403, ap.papel === 'adm' ? 'Quem decide esta mudança é o ADM.'
      : `Você não é o ${ap.papel === 'gerente' ? 'Gerente' : 'Diretor'} de ${centro.nome} (nem o substituto dele) para esta mudança.`);
  }
  const resultado = opcao(req.body.resultado, ['APROVADO', 'RECUSADO'], 'Decisão');
  const obs = resultado === 'APROVADO' ? texto(req.body.motivo, 'Comentário', { max: 500 }) : motivo(req.body.motivo);
  const etapa = m.estado === 'AGUARDANDO_DIRETOR' ? 'QUANTIDADE_DIRETOR' : 'QUANTIDADE_GERENTE';
  const nomeEtapa = nomeEtapaMudanca(centro, m);
  const prefixo = `${await comoSubstituto(q, ap.id, user.id)}`;
  const pedido = (await q.query('select id, codigo, solicitante_id from pedidos where id = $1', [it.pedido_id])).rows[0];
  const mudancaTxt = `${qtdTxt(m.quantidade_antes)} → ${qtdTxt(m.quantidade)} ${it.unidade}; total ${fmt(m.valor_antes)} → ${fmt(m.total)}`;

  if (resultado === 'RECUSADO') {
    const novo = (await q.query('update compras set alteracao_quantidade = null, atualizado_em = now(), versao = versao + 1 where id = $1 returning *', [co.id])).rows[0];
    await registrarDecisao(q, { entidade: 'compra', entidadeId: co.id, etapa, resultado, motivo: `${prefixo}${mudancaTxt}. ${obs}`, usuarioId: user.id });
    await auditar('compra', co.id, 'Mudança de quantidade recusada', { rotulo: `${pedido.codigo} ${it.nome}`, quantidade: m.quantidade, valor_total: m.total },
      { quantidade: Number(co.quantidade), valor_total: Number(co.valor_total) }, obs);
    await notificar([m.pedido_por], {
      titulo: `${pedido.codigo}: nova quantidade de ${it.nome} recusada`,
      texto: `${user.nome} (${nomeEtapa}) recusou: ${mudancaTxt}. Motivo: ${obs}\nA compra continua como estava.`, link: 'acompanhamento',
    });
    avisar('compra', co.id);
    avisar('pedido', it.pedido_id);
    return { corpo: novo };
  }

  // Aprovado pelo Gerente: até a alçada (ou quando a etapa já subiu para o Diretor ou o ADM), vale; senão, vai ao Diretor.
  let final = m.estado === 'AGUARDANDO_DIRETOR' || ap.pulaGerente || ap.papel !== 'gerente';
  let dispensa = '';
  if (!final) {
    const alcada = Number((await q.query(`select valor from configuracoes where chave = 'alcada_diretor_valor'`)).rows[0]?.valor || 0);
    if (alcada > 0 && m.total <= alcada) {
      final = true;
      dispensa = `Até ${fmt(alcada)} (alçada), o Gerente aprova sozinho.`;
    }
  }
  await registrarDecisao(q, { entidade: 'compra', entidadeId: co.id, etapa, resultado, motivo: `${prefixo}${mudancaTxt}. ${obs}`.trim(), usuarioId: user.id });
  if (!final) {
    const proxima = { ...m, estado: 'AGUARDANDO_DIRETOR' };
    const novo = (await q.query('update compras set alteracao_quantidade = $2, atualizado_em = now(), versao = versao + 1 where id = $1 returning *',
      [co.id, JSON.stringify(proxima)])).rows[0];
    const apD = aprovadorDaMudanca(centro, proxima);
    await auditar('compra', co.id, `Mudança de quantidade aprovada pelo ${nomeEtapa} (vai ao Diretor)`, { rotulo: `${pedido.codigo} ${it.nome}` }, { aprovacao: nomeEtapaMudanca(centro, proxima) }, obs);
    const quem = apD.papel === 'adm' ? (await idsComArea(q, 'adm')).filter((x) => x !== m.pedido_por) : await comSubstitutos(q, [apD.id]);
    await notificar(quem, {
      titulo: `${pedido.codigo}: nova quantidade de ${it.nome} para aprovar`,
      texto: `${m.pedido_por_nome} (Suprimentos) mudou a compra: ${mudancaTxt} (aprovado ${fmt(m.referencia)}). ${user.nome} já aprovou como ${nomeEtapa}. Motivo: ${m.motivo}`,
      link: 'aprovacoes',
    });
    avisar('compra', co.id);
    avisar('pedido', it.pedido_id);
    return { corpo: novo };
  }
  // Entre o pedido e a decisão pode ter chegado mais material: a regra dos aceitos vale de novo.
  await conferirAceitos(q, co, it, m.quantidade);
  if (dispensa) await registrarDecisao(q, { entidade: 'compra', entidadeId: co.id, etapa: 'QUANTIDADE_DIRETOR', resultado: 'DISPENSADA', motivo: dispensa, usuarioId: user.id });
  const novo = await aplicarQuantidade(q, co, { quantidade: m.quantidade, valorProduto: m.valor_produto, novoAprovado: true });
  await auditar('compra', co.id, 'Mudança de quantidade aprovada',
    { rotulo: `${pedido.codigo} ${it.nome}`, quantidade: Number(co.quantidade), valor_total: Number(co.valor_total) },
    { quantidade: m.quantidade, valor_total: novo.valor_total, situacao: novo.situacao }, obs);
  await notificar([m.pedido_por, pedido.solicitante_id].filter((x) => x && x !== user.id), {
    titulo: `${pedido.codigo}: nova quantidade de ${it.nome} aprovada`,
    texto: `${user.nome} (${nomeEtapa}) aprovou: ${mudancaTxt}.${obs ? ` ${obs}` : ''}`, link: `pedido?id=${pedido.id}`, email: false,
  });
  avisar('compra', co.id);
  avisar('pedido', it.pedido_id);
  return { corpo: novo };
}));

// Antes de cancelar, a tela mostra tudo o que muda junto (reembolso, contas a pagar, entrega).
rotasCompras.get('/compras/:id/efeitos-cancelamento', exigir('suprimentos'), async (req, res) => {
  const db = await obterBanco();
  const co = await buscarOu404(db, 'compras', id(req.params.id));
  res.json({ efeitos: await efeitosCancelarCompra(db, co) });
});

rotasCompras.post('/compras/:id/cancelar', exigir('suprimentos'), mutacao(async (ctx, req) => {
  const co = await buscarOu404(ctx.q, 'compras', id(req.params.id));
  if (co.versao !== versao(req.body.versao)) throw erro(409, 'Outra pessoa alterou esta compra. A tela foi atualizada.');
  const m = motivo(req.body.motivo);
  const { novo, it, reembolso } = await cancelarCompra(ctx, co, m, 'CANCELADA');
  // O item continua aprovado e pode ser comprado de novo. Quem pediu fica sabendo, com o motivo.
  const pedido = (await ctx.q.query('select id, codigo, solicitante_id from pedidos where id = $1', [it.pedido_id])).rows[0];
  if (pedido && pedido.solicitante_id !== ctx.user.id) {
    await ctx.notificar([pedido.solicitante_id], {
      titulo: `${pedido.codigo}: compra cancelada por ${ctx.user.nome}`, texto: `${it.nome}. Motivo: ${m}`, link: `pedido?id=${pedido.id}`,
    });
  }
  if (reembolso) ctx.avisar('reembolso', reembolso.id);
  ctx.avisar('compra', co.id);
  ctx.avisar('pedido', it.pedido_id);
  return { corpo: novo };
}));

// Compra em outro fornecedor: cancela esta compra e devolve o item para nova cotação, que passa de novo pela aprovação comercial.
rotasCompras.post('/compras/:id/recotar', exigir('suprimentos'), mutacao(async (ctx, req) => {
  const co = await buscarOu404(ctx.q, 'compras', id(req.params.id));
  if (co.versao !== versao(req.body.versao)) throw erro(409, 'Outra pessoa alterou esta compra. A tela foi atualizada.');
  const m = motivo(req.body.motivo);
  const { novo, it, reembolso } = await cancelarCompra(ctx, co, m, 'RECOTACAO');
  if (reembolso) ctx.avisar('reembolso', reembolso.id);
  await ctx.q.query('update cotacoes set escolhida = false, atualizado_em = now() where item_id = $1 and escolhida', [it.id]);
  const itemNovo = (await ctx.q.query(
    `update pedido_itens set estado = 'NOVA_COTACAO', aguardando_desde = now(), lembretes = 0, atualizado_em = now(), versao = versao + 1
      where id = $1 returning *`, [it.id],
  )).rows[0];
  await avisarItens(ctx, [itemNovo]);
  ctx.avisar('compra', co.id);
  ctx.avisar('pedido', it.pedido_id);
  return { corpo: novo };
}));

// Devolução de valor pelo fornecedor: reduz o valor devido (e o custo do projeto).
rotasCompras.post('/compras/:id/devolucoes', gravaFinanceiro('suprimentos'), mutacao(async ({ q, user, auditar, avisar }, req) => {
  const co = await buscarOu404(q, 'compras', id(req.params.id));
  const valor = decimal(req.body.valor, 'Valor devolvido', { min: 0.01 });
  const ja = (await q.query('select coalesce(sum(valor), 0) as v from devolucoes_fornecedor where compra_id = $1', [co.id])).rows[0].v;
  if (valor + Number(ja) > Number(co.valor_total) + 0.009) throw erro(400, `A devolução passa do valor da compra (${fmt(co.valor_total)}).`);
  const m = motivo(req.body.motivo);
  const data = dataISO(req.body.data || hojeISO(), 'Data');
  const dv = (await q.query(
    'insert into devolucoes_fornecedor (compra_id, valor, data, motivo, registrado_por) values ($1, $2, $3, $4, $5) returning *',
    [co.id, valor, data, m, user.id],
  )).rows[0];
  await auditar('compra', co.id, 'Devolução do fornecedor registrada', null, { rotulo: `Compra ${co.id}`, valor, data }, m);
  avisar('compra', co.id);
  return { status: 201, corpo: dv };
}));

// ---------------- Despesas à parte (frete etc.) ----------------
// Cada despesa tem quem pagou e o comprovante. Paga por funcionário: gera um reembolso só dela
// (com o comprovante). Paga pela Empresa: soma na parte da Empresa em Contas a pagar.
const TIPOS_DESPESA = ['PRODUTO', 'FRETE', 'OUTRO'];
const NOME_DESPESA = { PRODUTO: 'Parte do produto', FRETE: 'Frete', OUTRO: 'Despesa' };

async function lerDespesas(q, lista, userId) {
  if (lista == null || lista === '') return [];
  if (!Array.isArray(lista)) throw erro(400, 'Despesas inválidas.');
  if (lista.length > 10) throw erro(400, 'No máximo 10 despesas à parte por vez.');
  const saida = [];
  for (const [n, x] of lista.entries()) {
    const ref = lista.length > 1 ? ` (despesa ${n + 1})` : '';
    const quemPaga = opcao(x.quem_paga, ['EMPRESA', 'FUNCIONARIO'], `Quem pagou${ref}`);
    const funcionarioId = quemPaga === 'FUNCIONARIO' ? id(x.funcionario_id, `Funcionário que pagou${ref}`) : null;
    if (funcionarioId) {
      const fu = (await q.query('select ativo from usuarios where id = $1', [funcionarioId])).rows[0];
      if (!fu?.ativo) throw erro(400, `Funcionário não encontrado ou desativado${ref}.`);
    }
    const comprovanteId = idOpcional(x.comprovante_id, `Comprovante${ref}`);
    if (quemPaga === 'FUNCIONARIO' && !comprovanteId) throw erro(400, `Anexe o comprovante de quem pagou${ref}: ele vai no reembolso.`);
    if (comprovanteId) {
      const doc = (await q.query('select id from documentos where id = $1 and enviado_por = $2 and entidade is null', [comprovanteId, userId])).rows[0];
      if (!doc) throw erro(400, `Comprovante inválido ou já usado${ref}. Envie o arquivo de novo.`);
    }
    saida.push({
      tipo: opcao(x.tipo || 'FRETE', TIPOS_DESPESA, `Tipo${ref}`),
      descricao: texto(x.descricao, `Descrição${ref}`, { max: 200 }),
      valor: decimal(x.valor, `Valor${ref}`, { min: 0.01 }),
      data: dataISO(x.data || hojeISO(), `Data do pagamento${ref}`),
      quem_paga: quemPaga, funcionario_id: funcionarioId, comprovante_id: comprovanteId,
    });
  }
  return saida;
}

async function gravarDespesa({ q, user, auditar, avisar, notificar }, co, it, pedido, x) {
  if (x.comprovante_id) await anexar(q, [x.comprovante_id], 'compra', co.id, user.id);
  const nome = `${NOME_DESPESA[x.tipo]}${x.descricao ? `: ${x.descricao}` : ''}`;
  const desp = (await q.query(
    `insert into compra_despesas (compra_id, tipo, descricao, valor, data, quem_paga, funcionario_id, comprovante_id, criado_por)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning *`,
    [co.id, x.tipo, x.descricao, x.valor, x.data, x.quem_paga, x.funcionario_id, x.comprovante_id, user.id],
  )).rows[0];
  await auditar('compra', co.id, 'Despesa à parte lançada', null, {
    rotulo: `${pedido.codigo} ${it.nome}`, despesa: nome, valor: x.valor, quem_paga: x.quem_paga,
  });
  if (x.quem_paga !== 'FUNCIONARIO') return desp;
  const codigo = `REE-${pad(await proximo(q, 'ree'), 4)}`;
  const r = (await q.query(
    `insert into reembolsos (codigo, centro_id, solicitante_id, favorecido_id, compra_id, estado, observacoes, despesa_extra)
     values ($1, $2, $3, $4, $5, 'AGUARDANDO_APROVACAO', $6, true) returning *`,
    [codigo, it.centro_id, user.id, x.funcionario_id, co.id, `${nome} da compra de ${it.nome} (${pedido.codigo}).`],
  )).rows[0];
  await q.query(
    'insert into reembolso_despesas (reembolso_id, data, descricao, categoria, valor, documento_id) values ($1, $2, $3, $4, $5, $6)',
    [r.id, x.data, `${nome} · ${it.nome} (${pedido.codigo})`, x.tipo === 'FRETE' ? 'Frete' : it.categoria, x.valor, x.comprovante_id],
  );
  await q.query('update compra_despesas set reembolso_id = $2 where id = $1', [desp.id, r.id]);
  await auditar('reembolso', r.id, 'Reembolso gerado por despesa da compra', null, { rotulo: codigo, valor: x.valor });
  const aviso = { titulo: `${codigo}: reembolso de ${nome.toLowerCase()} pago por funcionário`, texto: `${it.nome} (${pedido.codigo}), ${fmt(x.valor)}.` };
  await notificar(await quemAprovaReembolso(q, r), { ...aviso, link: 'aprovacoes?tipo=reembolsos' });
  await notificar([x.funcionario_id], { ...aviso, link: `meus-reembolsos?id=${r.id}` });
  avisar('reembolso', r.id);
  return { ...desp, reembolso_id: r.id };
}

// Despesa lançada depois da compra (ex.: frete pago por quem foi buscar).
// ---------------- Corrigir quem pagou ----------------
// Suprimentos (quem registra a compra) corrige o funcionário que pagou, no valor da compra ou numa
// despesa à parte, enquanto o reembolso dele não tem pagamento registrado pelo Financeiro. O reembolso
// passa para a pessoa certa, com o motivo no histórico. Se já estava aprovado por quem agora vai
// receber, volta para aprovação (ninguém aprova o próprio reembolso).
rotasCompras.post('/compras/:id/quem-pagou', exigir('suprimentos'), mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const co = (await q.query('select * from compras where id = $1 for update', [id(req.params.id)])).rows[0];
  if (!co) throw erro(404, 'Compra não encontrada.');
  if (req.body.versao != null && co.versao !== versao(req.body.versao)) throw erro(409, 'Esta compra foi alterada por outra pessoa. A tela foi atualizada.');
  if (co.situacao === 'CANCELADO') throw erro(400, 'Compra cancelada.');
  const despesaId = idOpcional(req.body.despesa_id, 'Despesa');
  let despesa = null;
  let atualId;
  let reembolsoId;
  if (despesaId) {
    despesa = (await q.query('select * from compra_despesas where id = $1 and compra_id = $2 for update', [despesaId, co.id])).rows[0];
    if (!despesa) throw erro(404, 'Despesa não encontrada nesta compra.');
    if (despesa.quem_paga !== 'FUNCIONARIO') throw erro(400, 'Esta despesa foi paga pela Empresa: não há reembolso.');
    atualId = despesa.funcionario_id;
    reembolsoId = despesa.reembolso_id;
  } else {
    if (co.quem_paga !== 'FUNCIONARIO') throw erro(400, 'O valor desta compra foi pago pela Empresa: não há reembolso.');
    atualId = co.funcionario_id;
    reembolsoId = (await q.query('select id from reembolsos where compra_id = $1 and not despesa_extra', [co.id])).rows[0]?.id || null;
  }
  const novoId = id(req.body.funcionario_id, 'Funcionário que pagou');
  if (novoId === atualId) throw erro(400, 'Essa já é a pessoa registrada.');
  const novo = (await q.query('select id, nome, ativo from usuarios where id = $1', [novoId])).rows[0];
  if (!novo?.ativo) throw erro(400, 'Funcionário não encontrado ou desativado.');
  const antigo = atualId ? (await q.query('select id, nome from usuarios where id = $1', [atualId])).rows[0] : null;
  const m = motivo(req.body.motivo);

  let r = null;
  if (reembolsoId) {
    r = (await q.query('select * from reembolsos where id = $1 for update', [reembolsoId])).rows[0];
    const pagos = Number((await q.query('select count(*)::int as n from pagamentos where reembolso_id = $1 and not anulado', [r.id])).rows[0].n);
    if (pagos > 0 || r.estado === 'PAGO') {
      throw erro(409, `O ${r.codigo} já tem pagamento registrado pelo Financeiro. Para corrigir, o Financeiro precisa anular o pagamento antes.`);
    }
    if (['CANCELADO', 'RECUSADO'].includes(r.estado)) throw erro(400, `O ${r.codigo} está ${r.estado === 'CANCELADO' ? 'cancelado' : 'recusado'}.`);
  }

  if (despesa) await q.query('update compra_despesas set funcionario_id = $2 where id = $1', [despesa.id, novoId]);
  else await q.query('update compras set funcionario_id = $2, atualizado_em = now(), versao = versao + 1 where id = $1', [co.id, novoId]);
  const it = await buscarOu404(q, 'pedido_itens', co.item_id);
  const pedido = await buscarOu404(q, 'pedidos', it.pedido_id);
  const oque = despesa ? `${despesa.descricao || { FRETE: 'Frete', PRODUTO: 'Produto', OUTRO: 'Despesa' }[despesa.tipo]} da compra` : 'Valor da compra';
  await auditar('compra', co.id, 'Quem pagou corrigido', { rotulo: `${pedido.codigo} ${it.nome}`, pago_por: antigo?.nome || null, parte: oque },
    { pago_por: novo.nome, parte: oque }, m);

  if (r) {
    let estado = r.estado;
    // Aprovado por quem agora vai receber: volta para aprovação.
    if (r.estado === 'APROVADO') {
      const aprovou = (await q.query(
        `select usuario_id from decisoes where entidade = 'reembolso' and entidade_id = $1 and resultado = 'APROVADO' order by id desc limit 1`, [r.id],
      )).rows[0];
      if (aprovou?.usuario_id === novoId) estado = 'AGUARDANDO_APROVACAO';
    }
    await q.query('update reembolsos set favorecido_id = $2, estado = $3, atualizado_em = now(), versao = versao + 1 where id = $1', [r.id, novoId, estado]);
    await registrarDecisao(q, {
      entidade: 'reembolso', entidadeId: r.id, etapa: 'FAVORECIDO', resultado: 'FAVORECIDO_CORRIGIDO',
      motivo: `${antigo?.nome || 'Ninguém'} → ${novo.nome}. ${m}`, usuarioId: user.id,
    });
    await auditar('reembolso', r.id, 'Favorecido corrigido', { rotulo: r.codigo, favorecido: antigo?.nome || null, estado: r.estado },
      { favorecido: novo.nome, estado }, m);
    if (antigo) {
      await notificar([antigo.id], { titulo: `${r.codigo}: o reembolso não é seu`, texto: `Suprimentos corrigiu quem pagou a compra de ${it.nome}: o reembolso passou para ${novo.nome}. Motivo: ${m}`, link: 'meus-reembolsos' });
    }
    await notificar([novo.id], { titulo: `${r.codigo}: reembolso de compra paga por você`, texto: `${it.nome} (${pedido.codigo}). Suprimentos corrigiu quem pagou: ${m}`, link: `meus-reembolsos?id=${r.id}` });
    if (estado === 'AGUARDANDO_APROVACAO') {
      await notificar(await quemAprovaReembolso(q, { ...r, favorecido_id: novoId }), {
        titulo: `${r.codigo}: reembolso aguardando aprovação`, texto: `Agora para ${novo.nome}.${r.estado === 'APROVADO' ? ' Voltou para aprovação: quem aprovou é quem vai receber.' : ''}`,
        link: 'aprovacoes?tipo=reembolsos',
      });
    }
    avisar('reembolso', r.id);
  }
  avisar('compra', co.id);
  avisar('pedido', pedido.id);
  return { corpo: { ok: true, reembolso: r ? r.codigo : null } };
}));

rotasCompras.post('/compras/:id/despesas', exigir('suprimentos'), mutacao(async (ctx, req) => {
  const { q, user, avisar, notificar } = ctx;
  const co = await buscarOu404(q, 'compras', id(req.params.id));
  if (co.situacao === 'CANCELADO') throw erro(400, 'Compra cancelada.');
  if (req.body.versao != null && co.versao !== versao(req.body.versao)) throw erro(409, 'Outra pessoa alterou esta compra. A tela foi atualizada.');
  const [x] = await lerDespesas(q, [req.body], user.id);
  if (Number(co.valor_aprovado) > 0 && Number(co.valor_total) + x.valor > Number(co.valor_aprovado) + 0.009) {
    throw erro(409, 'Esta despesa faria o total ultrapassar o valor aprovado. Regularize a compra com nova aprovação antes de incluir a despesa.');
  }
  if (x.quem_paga === 'EMPRESA' && co.pago_legado) {
    throw erro(400, 'Compra paga no histórico antigo: a Empresa não tem como pagar uma despesa nova por ela. Lance a despesa como paga por funcionário ou numa compra nova.');
  }
  const it = await buscarOu404(q, 'pedido_itens', co.item_id);
  const pedido = await buscarOu404(q, 'pedidos', it.pedido_id);
  // A Empresa passa a dever mais: a compra volta para Contas a pagar.
  const novo = (await q.query(
    `update compras set valor_total = valor_total + $2, pago_em = case when $3 then null else pago_em end,
       atualizado_em = now(), versao = versao + 1 where id = $1 returning *`,
    [co.id, x.valor, x.quem_paga === 'EMPRESA'],
  )).rows[0];
  const desp = await gravarDespesa(ctx, co, it, pedido, x);
  if (Number(novo.valor_total) > Number(co.valor_aprovado) + 0.009 && Number(co.valor_aprovado) > 0) {
    const centro = await centroOu404(q, it.centro_id);
    await notificar([centro.gerente_id, centro.diretor_id], {
      titulo: `${pedido.codigo}: compra acima do valor aprovado`,
      texto: `${it.nome}: aprovado ${fmt(co.valor_aprovado)}, com ${NOME_DESPESA[x.tipo].toLowerCase()} de ${fmt(x.valor)} o total vai a ${fmt(novo.valor_total)}.`,
      link: `pedido?id=${pedido.id}`,
    });
  }
  avisar('compra', co.id);
  avisar('pedido', pedido.id);
  return { status: 201, corpo: desp };
}));

rotasCompras.post('/compras/:id/documentos', gravaFinanceiro('suprimentos'), mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const co = await buscarOu404(q, 'compras', id(req.params.id));
  await anexar(q, req.body.anexos, 'compra', co.id, user.id);
  await auditar('compra', co.id, 'Documento anexado à compra', null, { rotulo: `Compra ${co.id}`, anexos: (req.body.anexos || []).length });
  for (const docId of req.body.anexos || []) await lerNotaAnexada({ q, auditar, notificar }, co, Number(docId));
  // Pedido do Financeiro atendido (todos os documentos pedidos já anexados): fecha e avisa quem pediu.
  const tem = (await q.query(`select distinct tipo from documentos where entidade = 'compra' and entidade_id = $1 and ativo`, [co.id])).rows.map((d) => d.tipo);
  const abertos = (await q.query('select * from solicitacoes_documento where compra_id = $1 and atendido_em is null', [co.id])).rows;
  for (const s of abertos.filter((x) => x.tipos.every((t) => tem.includes(t)))) {
    await q.query('update solicitacoes_documento set atendido_em = now(), atendido_por = $2 where id = $1', [s.id, user.id]);
    const info = (await q.query('select i.nome, p.codigo from pedido_itens i join pedidos p on p.id = i.pedido_id where i.id = $1', [co.item_id])).rows[0];
    await notificar([s.solicitado_por], {
      titulo: `${info.codigo}: documentos anexados`,
      texto: `${info.nome}: ${s.tipos.map((t) => ({ NFE: 'nota fiscal', BOLETO: 'boleto' }[t])).join(' e ')} ${s.tipos.length > 1 ? 'anexados' : 'anexado(a)'}. A compra já pode ser paga.`,
      link: 'pagamentos',
    });
  }
  avisar('compra', co.id);
  return { corpo: { ok: true } };
}));

// Nota fiscal em XML anexada à compra: lê chave, emitente, valor e vencimentos; confere com a compra
// (CNPJ do fornecedor e valor) e preenche o vencimento, se ainda não houver. O que não bate avisa o Financeiro.
async function lerNotaAnexada({ q, auditar, notificar }, co, docId) {
  const doc = (await q.query('select * from documentos where id = $1', [docId])).rows[0];
  if (!doc || doc.mime !== 'application/xml') return;
  let nota;
  try {
    nota = lerNfe(fs.readFileSync(path.resolve(config.pastaAnexos, doc.caminho), 'utf8'));
  } catch {
    return; // arquivo ilegível: fica só como anexo
  }
  if (!nota) return;
  const compra = (await q.query(
    `select co.*, f.documento as fornecedor_documento,
            (select coalesce(sum(valor), 0) from devolucoes_fornecedor d where d.compra_id = co.id) as devolvido,
            ${valorDespesasSql('co')} as despesas
       from compras co left join fornecedores f on f.id = co.fornecedor_id where co.id = $1`, [co.id],
  )).rows[0];
  const divergencias = conferirNfe(nota, compra);
  await q.query(
    `insert into notas_fiscais (compra_id, documento_id, chave, numero, serie, emissao, cnpj_emitente, nome_emitente, valor, vencimentos, divergencias)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [co.id, doc.id, nota.chave, nota.numero, nota.serie, nota.emissao, nota.cnpj_emitente, nota.nome_emitente, nota.valor,
      JSON.stringify(nota.vencimentos), JSON.stringify(divergencias)],
  );
  if (nota.vencimentos.length && !compra.vencimento) {
    await q.query('update compras set vencimento = $2, atualizado_em = now(), versao = versao + 1 where id = $1', [co.id, nota.vencimentos[0].data]);
  }
  await auditar('compra', co.id, 'Nota fiscal lida do XML', null,
    { rotulo: `NF ${nota.numero}`, chave: nota.chave, emitente: nota.nome_emitente, valor: nota.valor, divergencias: divergencias.join('; ') || 'nenhuma' });
  if (divergencias.length) {
    const info = (await q.query('select i.nome, p.codigo from pedido_itens i join pedidos p on p.id = i.pedido_id where i.id = $1', [co.item_id])).rows[0];
    await notificar([...await idsComArea(q, 'financeiro'), ...await idsComArea(q, 'suprimentos')], {
      titulo: `${info.codigo}: a nota fiscal não bate com a compra`,
      texto: `${info.nome}, NF ${nota.numero}: ${divergencias.join('; ')}.`,
      link: 'pagamentos',
    });
  }
}

// Vencimento do pagamento: Financeiro ou Suprimentos informam ou corrigem.
rotasCompras.put('/compras/:id/vencimento', gravaFinanceiro('suprimentos'), mutacao(async ({ q, auditar, avisar }, req) => {
  const co = await buscarOu404(q, 'compras', id(req.params.id));
  const vencimento = dataISO(req.body.vencimento, 'Vencimento', { obrigatorio: false });
  await q.query('update compras set vencimento = $2, atualizado_em = now(), versao = versao + 1 where id = $1', [co.id, vencimento]);
  await auditar('compra', co.id, 'Vencimento do pagamento informado', { vencimento: co.vencimento, rotulo: `Compra ${co.id}` }, { vencimento }, '');
  avisar('compra', co.id);
  return { corpo: { vencimento } };
}));

// ---------------- Recebimento ----------------
export async function atualizarSituacaoCompra(q, compraId) {
  const r = (await q.query(
    `select co.situacao, co.quantidade - co.quantidade_cancelada as esperado,
            (select coalesce(sum(quantidade), 0) from recebimentos where compra_id = co.id) as recebido,
            (select coalesce(sum(ins.reprovada), 0) from inspecoes ins join recebimentos re on re.id = ins.recebimento_id
              where re.compra_id = co.id and ins.estado = 'CONCLUIDA') as reprovado,
            (select count(*)::int from inspecoes ins join recebimentos re on re.id = ins.recebimento_id
              where re.compra_id = co.id and ins.estado = 'PENDENTE') as pendentes
       from compras co where co.id = $1`, [compraId],
  )).rows[0];
  if (r.situacao === 'CANCELADO') return r.situacao;
  let situacao = r.situacao;
  const aceitos = Number(r.recebido) - Number(r.reprovado);
  if (r.pendentes > 0) situacao = 'AGUARDANDO_INSPECAO';
  // Tudo devolvido ao fornecedor (nada aceito e nada mais esperado) não é entrega: fica PARCIAL.
  else if (Number(r.esperado) <= 0.0005 && aceitos <= 0.0005) situacao = Number(r.recebido) > 0 ? 'PARCIAL' : situacao;
  else if (aceitos >= Number(r.esperado) - 0.0005) situacao = 'ENTREGUE';
  else if (Number(r.recebido) > 0) situacao = 'PARCIAL';
  if (situacao !== r.situacao) {
    await q.query('update compras set situacao = $2, atualizado_em = now(), versao = versao + 1 where id = $1', [compraId, situacao]);
  }
  return situacao;
}

rotasCompras.post('/compras/:id/recebimentos', exigir('suprimentos', 'estoque'), mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const co=(await q.query('select * from compras where id=$1 for update',[id(req.params.id)])).rows[0];
  if(!co)throw erro(404,'Compra não encontrada.');
  if (co.situacao === 'CANCELADO') throw erro(400, 'Compra cancelada.');
  const it = await buscarOu404(q, 'pedido_itens', co.item_id);
  if (ehServico(it)) throw erro(400, 'É um serviço: não tem chegada nem entra no estoque. Quem pediu (ou o técnico da OM) confirma que o serviço foi prestado.');
  // Primeiro a nota fiscal, depois a chegada (decisão de 09/12/2026): compra sem NF anexada não registra chegada.
  const temNota = (await q.query(`select 1 from documentos where entidade = 'compra' and entidade_id = $1 and tipo = 'NFE' and ativo limit 1`, [co.id])).rows[0];
  if (!temNota) throw erro(400, 'Anexe a nota fiscal antes de registrar a chegada (Acompanhamento › Anexar NFe ou boleto).');
  const quantidade = decimal(req.body.quantidade, 'Quantidade recebida', { min: 0.001, casas: 3 });
  await conferirQuantidade(q, it.unidade, quantidade);
  const r = (await q.query(
    `select co.quantidade - co.quantidade_cancelada
            - ((select coalesce(sum(quantidade), 0) from recebimentos where compra_id = co.id)
               - (select coalesce(sum(ins.reprovada), 0) from inspecoes ins join recebimentos re on re.id = ins.recebimento_id
                   where re.compra_id = co.id and ins.estado = 'CONCLUIDA')) as saldo
       from compras co where co.id = $1`, [co.id],
  )).rows[0];
  // Chegou mais do que falta receber (decisão de 09/12/2026): aceita, com o motivo nas observações
  // (bonificação, envio a mais). O que veio a mais fica registrado e entra no estoque com o mesmo valor
  // unitário da compra; quem pediu e Suprimentos são avisados.
  const observacoes = textoLongo(req.body.observacoes, 'Observações', { max: 1000 });
  let aMais = Math.max(0, Math.round((quantidade - Math.max(Number(r.saldo), 0)) * 1000) / 1000);
  // Ou a quantidade da compra estava errada (decisão de 15/12/2026): só Suprimentos corrige, junto com a
  // chegada, dizendo se o valor mudou. Vale a regra de "Mudar quantidade comprada": até o aprovado, na hora;
  // acima, espera o Gerente e o Diretor (o pagamento e a entrada no estoque esperam); paga, não muda mais.
  const erroDeQuantidade = aMais > 0.0005 && req.body.motivo_a_mais === 'QUANTIDADE_ERRADA';
  let correcao = null;
  if (erroDeQuantidade) {
    if (!pode(user, 'suprimentos')) throw erro(403, 'Só Suprimentos corrige a quantidade da compra. Registre o que veio a mais e explique nas observações: Suprimentos é avisado.');
    const valorMudou = bool(req.body.valor_mudou);
    const despesas = Number((await q.query(`select ${valorDespesasSql('co')} as v from compras co where co.id = $1`, [co.id])).rows[0].v);
    correcao = await mudarQuantidade({ q, user, auditar, avisar, notificar }, co, {
      quantidade: Math.round((Number(co.quantidade) + aMais) * 1000) / 1000,
      valor: valorMudou ? req.body.valor : centavos(Number(co.valor_total) - despesas),
      motivo: `Corrigida na chegada: a quantidade da compra estava errada${valorMudou ? '' : ' (o valor não mudou)'}.${observacoes ? ` ${observacoes}` : ''}`.slice(0, 500),
    });
    aMais = 0;
  } else if (aMais > 0.0005 && observacoes.trim().length < 5) {
    throw erro(400, `Chegou ${aMais} ${it.unidade} a mais do que falta receber (${Math.max(Number(r.saldo), 0)}). Explique nas observações: bonificação, envio a mais do fornecedor...`);
  }
  // Precisa de inspeção? Quem registra a chegada decide; sem resposta, vale a regra das categorias
  // (Configurações › Categorias sem inspeção). Com inspeção, a pessoa escolhida é avisada.
  const dispensa = (await q.query(`select valor from configuracoes where chave = 'inspecao_dispensa_categorias'`)).rows[0]?.valor || [];
  const precisa = req.body.precisa_inspecao == null || req.body.precisa_inspecao === '' ? !dispensa.includes(it.categoria) : bool(req.body.precisa_inspecao);
  const dispensada = !precisa;
  if (precisa && req.body.precisa_inspecao != null && req.body.precisa_inspecao !== '' && !req.body.inspetor_id) {
    throw erro(400, 'Escolha quem vai inspecionar.');
  }
  // Sem inspeção, quem registrou a chegada dá a entrada no estoque.
  const inspetorId = (precisa && idOpcional(req.body.inspetor_id, 'Inspetor')) || user.id;
  const insp = (await q.query('select nome, ativo from usuarios where id = $1', [inspetorId])).rows[0];
  if (!insp?.ativo) throw erro(400, 'Inspetor não encontrado ou desativado.');
  const rec = (await q.query(
    'insert into recebimentos (compra_id, quantidade, data, observacoes, registrado_por, a_mais) values ($1, $2, $3, $4, $5, $6) returning *',
    [co.id, quantidade, dataISO(req.body.data || hojeISO(), 'Data da chegada'), observacoes, user.id, aMais > 0.0005 ? aMais : 0],
  )).rows[0];
  const ins = (await q.query(
    'insert into inspecoes (recebimento_id, inspetor_id, dispensada) values ($1, $2, $3) returning *', [rec.id, inspetorId, dispensada],
  )).rows[0];
  const situacao = await atualizarSituacaoCompra(q, co.id);
  const pedido = await buscarOu404(q, 'pedidos', it.pedido_id);
  await auditar('compra', co.id, 'Chegada registrada', { situacao: co.situacao, rotulo: `${pedido.codigo} ${it.nome}` },
    { situacao, quantidade, inspetor: insp.nome, dispensada, ...(rec.a_mais > 0 ? { a_mais: Number(rec.a_mais) } : {}) }, rec.a_mais > 0 ? observacoes : '');
  if (inspetorId !== user.id) {
    await notificar([inspetorId], { titulo: `Inspeção atribuída: ${it.nome}`, texto: `${pedido.codigo}, ${quantidade} ${it.unidade}.`, link: 'inspecoes?escopo=minhas' });
  }
  const textoAMais = Number(rec.a_mais) > 0 ? ` Veio ${Number(rec.a_mais)} ${it.unidade} a mais do que foi comprado: ${observacoes}` : '';
  await notificar([pedido.solicitante_id], { titulo: `${pedido.codigo}: chegada registrada`, texto: `${it.nome}, ${quantidade} ${it.unidade}.${textoAMais}`, link: `pedido?id=${pedido.id}`, email: false });
  if (textoAMais) {
    const sup = (await idsComArea(q, 'suprimentos')).filter((x) => x !== user.id);
    await notificar(sup, { titulo: `${pedido.codigo}: chegou ${Number(rec.a_mais)} ${it.unidade} a mais de ${it.nome}`, texto: textoAMais.trim(), link: 'acompanhamento' });
  }
  avisar('compra', co.id);
  avisar('inspecao', ins.id);
  avisar('pedido', pedido.id);
  return { status: 201, corpo: { recebimento: rec, inspecao: ins, correcao: correcao && { aprovacao: correcao.aprovacao, etapa: correcao.etapa || null } } };
}));

// ---------------- Serviço prestado ----------------
// Serviço (somente pela categoria) não tem chegada nem inspeção e não entra no estoque.
// Quem confirma que foi prestado: o técnico da OM (ou o gestor de manutenção), quando o pedido é de
// uma OM; senão, quem fez o pedido. O ADM sempre pode. A compra fica Entregue.
rotasCompras.post('/compras/:id/servico-prestado', mutacao(async (ctx, req) => {
  const { q, user, auditar, avisar, notificar } = ctx;
  const co = (await q.query('select * from compras where id = $1 for update', [id(req.params.id)])).rows[0];
  if (!co) throw erro(404, 'Compra não encontrada.');
  if (req.body.versao != null && co.versao !== versao(req.body.versao)) throw erro(409, 'Esta compra foi alterada por outra pessoa. A tela foi atualizada.');
  if (co.situacao === 'CANCELADO') throw erro(400, 'Compra cancelada.');
  if (co.situacao === 'ENTREGUE') throw erro(400, 'O serviço já foi confirmado.');
  const it = await buscarOu404(q, 'pedido_itens', co.item_id);
  if (!ehServico(it)) throw erro(400, 'Esta compra é de material: a chegada é registrada por Suprimentos em Acompanhamento.');
  const pedido = await buscarOu404(q, 'pedidos', it.pedido_id);
  let om = null;
  if (pedido.manutencao_id) {
    om = (await q.query('select m.*, e.nome as equipamento_nome from manutencoes m join estoque_itens e on e.id = m.estoque_id where m.id = $1', [pedido.manutencao_id])).rows[0];
    const papel = await papelManutencao(q, user);
    if (!user.adm && !papel.gestor && om?.tecnico_id !== user.id) throw erro(403, `Quem confirma o serviço é o técnico da ${om?.codigo || 'OM'}.`);
  } else if (!user.adm && pedido.solicitante_id !== user.id) {
    throw erro(403, 'Quem confirma o serviço é quem fez o pedido.');
  }
  const data = dataISO(req.body.data || hojeISO(), 'Data em que o serviço terminou');
  const descricao = textoLongo(req.body.descricao, 'O que foi feito', { max: 2000, obrigatorio: true });
  const garantia = texto(req.body.garantia, 'Garantia', { max: 300 });
  const r = (await q.query(
    `select co.quantidade - co.quantidade_cancelada
            - ((select coalesce(sum(quantidade), 0) from recebimentos where compra_id = co.id)
               - (select coalesce(sum(ins.reprovada), 0) from inspecoes ins join recebimentos re on re.id = ins.recebimento_id
                   where re.compra_id = co.id and ins.estado = 'CONCLUIDA')) as saldo
       from compras co where co.id = $1`, [co.id],
  )).rows[0];
  const saldo = Number(r.saldo);
  if (!(saldo > 0)) throw erro(400, 'Esta compra está sem quantidade a receber. Peça a Suprimentos para conferir a quantidade comprada.');
  const rec = (await q.query(
    `insert into recebimentos (compra_id, quantidade, data, observacoes, registrado_por, servico, garantia)
     values ($1, $2, $3, $4, $5, true, $6) returning *`, [co.id, saldo, data, descricao, user.id, garantia],
  )).rows[0];
  // A "inspeção" do serviço já nasce concluída: tudo aceito, nada entra no estoque.
  await q.query(
    `insert into inspecoes (recebimento_id, inspetor_id, dispensada, estado, aprovada, reprovada, observacoes, concluida_por, concluida_em)
     values ($1, $2, true, 'CONCLUIDA', $3, 0, 'Serviço confirmado (não entra no estoque).', $2, now())`, [rec.id, user.id, saldo],
  );
  const situacao = await atualizarSituacaoCompra(q, co.id);
  const fornecedor = co.fornecedor_id
    ? (await q.query('select nome from fornecedores where id = $1', [co.fornecedor_id])).rows[0]?.nome : co.fornecedor_nome;
  await auditar('compra', co.id, 'Serviço prestado confirmado', { situacao: co.situacao, rotulo: `${pedido.codigo} ${it.nome}` },
    { situacao, data, garantia, fornecedor }, descricao);
  // Na OM, o serviço do terceiro entra como um registro de serviço (conta para finalizar).
  if (om) {
    await q.query(
      `insert into manutencao_registros (manutencao_id, tecnico_id, auxiliares, data, horas, servico, referencia, criado_por)
       values ($1, $2, $3, $4, 0, $5, $6, $7)`,
      [om.id, om.tecnico_id || user.id, fornecedor ? `Terceiro: ${fornecedor}` : 'Terceiro contratado', data,
        `Serviço contratado (${it.nome}, pedido ${pedido.codigo}): ${descricao}`, garantia ? `Garantia: ${garantia}` : '', user.id],
    );
    await q.query('update manutencoes set atualizado_em = now(), versao = versao + 1 where id = $1', [om.id]);
    await auditar('manutencao', om.id, 'Serviço do terceiro confirmado', null, { rotulo: `${om.codigo} ${om.equipamento_nome}`, fornecedor, data }, descricao);
  }
  if (pedido.solicitante_id !== user.id) {
    await notificar([pedido.solicitante_id], { titulo: `${pedido.codigo}: serviço confirmado`, texto: `${it.nome}. ${descricao.slice(0, 200)}`, link: `pedido?id=${pedido.id}` });
  }
  await notificar(await idsComArea(q, 'suprimentos'), {
    titulo: `${pedido.codigo}: serviço prestado confirmado por ${user.nome}`, texto: `${it.nome}${fornecedor ? ` · ${fornecedor}` : ''}.`, link: 'acompanhamento', email: false,
  });
  if (situacao === 'ENTREGUE') await pecaEntregue(ctx, pedido.id);
  avisar('compra', co.id);
  avisar('pedido', pedido.id);
  if (om) avisar('manutencao', om.id);
  return { status: 201, corpo: { recebimento: rec, situacao } };
}));

// ---------------- Inspeção ----------------
rotasCompras.get('/inspecoes', async (req, res) => {
  const db = await obterBanco();
  const todas = pode(req.user, 'suprimentos', 'estoque');
  const params = [req.query.aba === 'concluidas' ? 'CONCLUIDA' : 'PENDENTE'];
  let filtro = '';
  if (!todas || req.query.minhas === '1') {
    params.push(req.user.id);
    filtro = `and ins.inspetor_id = $${params.length}`;
  }
  const r = await db.query(`
    select ins.*, r.quantidade, r.data as data_chegada, r.compra_id, i.nome, i.categoria, i.unidade, i.descricao, i.centro_id,
           p.codigo as pedido_codigo, p.id as pedido_id, c.codigo as centro_codigo, c.nome as centro_nome, c.tipo as centro_tipo,
           u.nome as inspetor_nome, coalesce(f.nome, co.fornecedor_nome) as fornecedor,
           (select count(*)::int from estoque_itens e where e.inspecao_id = ins.id) as itens_estoque
      from inspecoes ins join recebimentos r on r.id = ins.recebimento_id join compras co on co.id = r.compra_id
      join pedido_itens i on i.id = co.item_id join pedidos p on p.id = i.pedido_id join centros_custo c on c.id = i.centro_id
      left join usuarios u on u.id = ins.inspetor_id left join fornecedores f on f.id = co.fornecedor_id
     where ins.estado = $1 ${filtro}
     order by ins.id desc limit 300`, params);
  res.json(r.rows);
});

rotasCompras.post('/inspecoes/:id/concluir', mutacao(async (ctx, req) => {
  const { q, user, auditar, avisar, notificar } = ctx;
  const ins = await buscarOu404(q, 'inspecoes', id(req.params.id));
  if (ins.estado !== 'PENDENTE') throw erro(409, 'Esta inspeção já foi concluída.');
  if (ins.inspetor_id !== user.id && !pode(user, 'suprimentos', 'estoque')) throw erro(403, 'Esta inspeção está atribuída a outra pessoa.');
  if (ins.versao !== versao(req.body.versao)) throw erro(409, 'Outra pessoa alterou esta inspeção. A tela foi atualizada.');
  const rec = await buscarOu404(q, 'recebimentos', ins.recebimento_id);
  const co = await buscarOu404(q, 'compras', rec.compra_id);
  const it = await buscarOu404(q, 'pedido_itens', co.item_id);
  const pedido = await buscarOu404(q, 'pedidos', it.pedido_id);
  const aprovada = decimal(req.body.aprovada, 'Quantidade aprovada', { min: 0, casas: 3 });
  const reprovada = Math.round((Number(rec.quantidade) - aprovada) * 1000) / 1000;
  if (reprovada < 0) throw erro(400, `A quantidade aprovada passa do que chegou (${Number(rec.quantidade)}).`);
  // Mudança de quantidade esperando o Gerente e o Diretor (decisão de 15/12/2026): o valor unitário ainda
  // pode mudar, então a entrada no estoque espera a decisão.
  if (aprovada > 0 && co.alteracao_quantidade) {
    throw erro(409, 'A compra tem uma mudança de quantidade esperando aprovação: a entrada no estoque espera a decisão, para o material entrar com o valor certo.');
  }
  await conferirQuantidade(q, it.unidade, aprovada);
  if (ins.dispensada && reprovada > 0) throw erro(400, 'Categoria dispensada de inspeção: dê entrada em toda a quantidade.');
  const tratativa = reprovada > 0 ? opcao(req.body.tratativa, ['TROCA', 'DEVOLUCAO', 'RECOTACAO'], 'Tratativa das unidades com defeito') : null;
  const observacoes = textoLongo(req.body.observacoes, 'Observações', { max: 1000 });
  if (reprovada > 0 && observacoes.length < 5) throw erro(400, 'Descreva o defeito nas observações.');

  let criados = [];
  let semSerie = 0;
  // Baixa direta: o material aprovado já vai ser usado (ex.: adesivo). Entra no estoque e sai na
  // mesma hora para o centro de custo, com o registro completo (entrada e baixa).
  const baixaDireta = bool(req.body.baixa_direta) && aprovada > 0;
  let destinoBaixa = null;
  let prefixo = null;
  if (aprovada > 0) {
    prefixo = opcao(req.body.classificacao, ['ATI', 'TEC', 'CON'], 'Classificação');
    // Na baixa direta o local é opcional: o material não fica guardado.
    const localId = baixaDireta ? idOpcional(req.body.local_id, 'Local de estoque') : id(req.body.local_id, 'Local de estoque');
    if (localId) {
      const local = (await q.query('select ativo from locais where id = $1', [localId])).rows[0];
      if (!local?.ativo) throw erro(400, 'Local de estoque inválido ou desativado.');
    }
    let centroDestino = idOpcional(req.body.centro_destino_id, 'Projeto de destino');
    if (centroDestino) await centroOu404(q, centroDestino);
    if (baixaDireta) {
      destinoBaixa = await centroOu404(q, idOpcional(req.body.baixa_centro_id, 'Centro de custo da baixa') || it.centro_id);
      if (!destinoBaixa.ativo) throw erro(400, `O centro de custo ${destinoBaixa.nome} está desativado. Escolha outro para a baixa.`);
      if (prefixo === 'CON' && destinoBaixa.etiqueta_obrigatoria && !bool(req.body.etiquetado)) {
        throw erro(400, `${destinoBaixa.nome} exige etiqueta: marque "Confirmo que o material foi etiquetado".`);
      }
      centroDestino = destinoBaixa.id;
    }
    ({ criados, semSerie } = await criarItensEstoque(q, {
      prefixo,
      manutencao: manutencaoDe(prefixo, bool(req.body.manutencao)),
      nome: texto(req.body.nome_estoque || it.nome, 'Nome no estoque', { max: 160, obrigatorio: true }),
      descricao: it.descricao,
      categoria: it.categoria,
      unidade: it.unidade,
      quantidade: aprovada,
      series: req.body.series,
      local_id: localId,
      centro_id: centroDestino,
      centro_origem_id: it.centro_id,
      inspecao_id: ins.id,
      unitario: Number(co.quantidade) > 0 ? Math.round((Number(co.valor_total) / Number(co.quantidade)) * 1e6) / 1e6 : 0,
      origem: 'COMPRA',
      referencia: texto(req.body.referencia, 'Modelo / referência', { max: 200 }),
      responsavel: texto(req.body.responsavel, 'Responsável', { max: 160 }),
      manual: texto(req.body.manual, 'Manual', { max: 1000 }),
      data: hojeISO(),
      usuarioId: user.id,
    }));
  }
  const novo = (await q.query(
    `update inspecoes set estado = 'CONCLUIDA', aprovada = $2, reprovada = $3, tratativa = $4, observacoes = $5,
       concluida_por = $6, concluida_em = now(), atualizado_em = now(), versao = versao + 1
      where id = $1 and estado = 'PENDENTE' and versao = $7 returning *`,
    [ins.id, aprovada, reprovada, tratativa, observacoes, user.id, ins.versao],
  )).rows[0];
  if (!novo) throw erro(409, 'Outra pessoa concluiu esta inspeção ao mesmo tempo. A tela foi atualizada.');

  if (baixaDireta) {
    const etiquetado = prefixo === 'CON' && destinoBaixa.etiqueta_obrigatoria;
    const obs = `${etiquetado ? `ETIQUETADO PARA O PROJETO: ${destinoBaixa.nome}. ` : ''}Baixa direta na inspeção: material usado logo na chegada.`;
    for (const e of criados) {
      const qtd = e.manutencao ? 1 : aprovada;
      await q.query(
        `insert into estoque_movimentos (item_id, tipo, quantidade, centro_id, data, etiquetado, observacao, usuario_id)
         values ($1, 'BAIXA', $2, $3, $4, $5, $6, $7)`,
        [e.id, qtd, destinoBaixa.id, hojeISO(), etiquetado, obs, user.id],
      );
      await auditar('estoque', e.id, 'Baixa direta na inspeção', { rotulo: `${e.codigo} ${e.nome}`, saldo: qtd }, { saldo: 0, destino: destinoBaixa.nome, quantidade: qtd }, obs);
    }
  }

  // Tratativa das unidades com defeito.
  if (tratativa === 'DEVOLUCAO' || tratativa === 'RECOTACAO') {
    await q.query('update compras set quantidade_cancelada = quantidade_cancelada + $2, atualizado_em = now(), versao = versao + 1 where id = $1', [co.id, reprovada]);
  }
  if (tratativa === 'RECOTACAO') {
    const seq = (await q.query('select coalesce(max(seq), 0) + 1 as n from pedido_itens where pedido_id = $1', [pedido.id])).rows[0].n;
    const clone = (await q.query(
      `insert into pedido_itens (pedido_id, seq, item_origem_id, centro_id, tipo, motivo_acima, categoria, nome, descricao, unidade,
         quantidade, preco_estimado, link_referencia, estado)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'NOVA_COTACAO') returning *`,
      [pedido.id, seq, it.id, it.centro_id, it.tipo, it.motivo_acima, it.categoria, it.nome,
        `Reposição de ${reprovada} ${it.unidade} reprovada(s) na inspeção. ${it.descricao}`.trim(), it.unidade, reprovada, it.preco_estimado, it.link_referencia],
    )).rows[0];
    await registrarDecisao(q, { entidade: 'item', entidadeId: clone.id, etapa: 'INSPECAO', resultado: 'RECOTACAO', motivo: observacoes, usuarioId: user.id });
    await avisarItens(ctx, [clone]);
  }
  const situacao = await atualizarSituacaoCompra(q, co.id);
  await auditar('inspecao', ins.id, 'Inspeção concluída', { estado: 'PENDENTE', rotulo: `${pedido.codigo} ${it.nome}` },
    { estado: 'CONCLUIDA', aprovada, reprovada, tratativa, estoque: criados.map((c) => c.codigo), ...(baixaDireta ? { baixa_direta: destinoBaixa.nome } : {}) }, observacoes);
  if (reprovada > 0) {
    await notificar([...await idsComArea(q, 'suprimentos'), pedido.solicitante_id], {
      titulo: `${pedido.codigo}: ${reprovada} ${it.unidade} reprovada(s) na inspeção`,
      texto: `${it.nome}. Tratativa: ${{ TROCA: 'troca', DEVOLUCAO: 'devolução', RECOTACAO: 'nova cotação' }[tratativa]}. ${observacoes}`,
      link: `pedido?id=${pedido.id}`,
    });
  }
  if (situacao === 'ENTREGUE') {
    await notificar([pedido.solicitante_id], { titulo: `${pedido.codigo}: item entregue`, texto: it.nome, link: `pedido?id=${pedido.id}` });
    // Peça de uma OM: sem mais peça a caminho, a OM volta para Em andamento.
    await pecaEntregue(ctx, pedido.id);
  }
  avisar('inspecao', ins.id);
  avisar('compra', co.id);
  avisar('estoque', 0);
  avisar('pedido', pedido.id);
  return { corpo: { inspecao: novo, estoque: criados, sem_serie: semSerie, baixa_direta: destinoBaixa?.nome || null } };
}));
