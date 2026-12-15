// Módulo Compras: pedidos, aprovação item a item (necessidade e comercial) e cotações.
// Cada item segue sozinho do rascunho ao estoque; o pedido só agrupa.
import { Router } from 'express';
import { exigir, pode } from '../lib/auth.js';
import { mutacao, atualizarComVersao, buscarOu404 } from '../lib/mutacao.js';
import { obterBanco } from '../db/index.js';
import {
  texto, textoLongo, id, idOpcional, inteiro, url, motivo, versao, opcao, decimal, dataISO, erro, hojeISO,
} from '../lib/http.js';
import { codigoPedido, pad } from '../lib/codigos.js';
import { idsComArea } from '../lib/avisos.js';
import {
  ETAPAS_ITEM, ESTADOS_ITEM, ESTADOS_FINAIS, centroOu404, editaLista, registrarDecisao, podeAprovarPor, comSubstitutos, comoSubstituto,
  conferirQuantidade, conferirCategoria, podePedirNoCentro, podeUsarListaPrevista, APROVADOR_REEMBOLSO_SQL,
  aprovadorItem, ITEM_AGUARDA_SQL, QUEM_APROVA_ITEM_SQL, APROVADOR_ITEM_SQL, ESTADOS_APROVACAO_SQL,
  AREAS_VEEM_PEDIDOS, PEDIDO_VISIVEL_SQL, cuidaDoCentro,ehServico,
} from '../lib/regras.js';
import { SELECT_REEMBOLSOS } from './financeiro.js';
import { cancelarCompra, conferirCancelavel, efeitosCancelarCompra } from '../lib/cascata.js';
import { CUSTOS_SQL } from '../lib/regras.js';
import { vouchersDosProjetos, voucherCurto } from '../lib/voucher.js';
import { valorEmpresaSql } from '../lib/despesas.js';
import { mudancasQueAguardam } from '../lib/compra-quantidade.js';
import { omParaPecas, ligarPedidoNaOm, compraDaOmEncerrada, pedidoDaOmEnviado } from '../lib/manutencao.js';

export const rotasPedidos = Router();

const fmt = (v) => `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const TOTAL_COT = '(ct.unitario * i.quantidade + ct.frete - ct.desconto)';

// ---------------- Consultas ----------------
export const SELECT_ITENS = `
  select i.*, p.codigo as pedido_codigo, p.solicitante_id, coalesce(i.data_desejada, p.data_desejada) as data_desejada, p.origem, p.criado_em as pedido_criado_em,
         s.nome as solicitante_nome, c.codigo as centro_codigo, c.nome as centro_nome, c.tipo as centro_tipo,
         c.gerente_id, c.diretor_id, m.codigo as material_codigo, exists (select 1 from vouchers vv where vv.centro_id = i.centro_id) as centro_voucher,
         ct.id as cotacao_id, coalesce(fc.nome, ct.fornecedor_nome) as cotacao_fornecedor,
         (select cc.canal || case when cc.vendedor <> '' then ' · ' || cc.vendedor else '' end from fornecedor_canais cc where cc.id = ct.canal_id) as cotacao_canal,
         ${TOTAL_COT} as cotacao_total, ct.prazo_dias as cotacao_prazo,
         co.id as compra_id, co.situacao as compra_situacao, co.valor_total as compra_valor, co.data_compra,
         co.previsao_entrega, co.pago_em, co.pago_legado, co.quem_paga, co.forma_pagamento, coalesce(fo.nome, co.fornecedor_nome) as compra_fornecedor
    from pedido_itens i
    join pedidos p on p.id = i.pedido_id
    join usuarios s on s.id = p.solicitante_id
    join centros_custo c on c.id = i.centro_id
    left join materiais m on m.id = i.material_id
    left join cotacoes ct on ct.item_id = i.id and ct.escolhida and ct.ativo
    left join fornecedores fc on fc.id = ct.fornecedor_id
    left join compras co on co.item_id = i.id and co.situacao <> 'CANCELADO'
    left join fornecedores fo on fo.id = co.fornecedor_id`;

// Quem vê o pedido: Suprimentos, Consulta, Financeiro, Estoque e ADM (todos); quem pediu; e quem cuida
// de algum centro do pedido (Gerente, Diretor ou o substituto deles). A lista e a busca seguem a mesma regra.
function podeVerPedido(user, pedido, centros) {
  if (pode(user, ...AREAS_VEEM_PEDIDOS)) return true;
  if (pedido.solicitante_id === user.id) return true;
  return centros.some((c) => [c.gerente_id, c.diretor_id].includes(user.id) || cuidaDoCentro(user, c.id));
}

rotasPedidos.get('/pedidos', async (req, res) => {
  const db = await obterBanco();
  const params = [];
  const where = [];
  const escopo = req.query.escopo || 'minhas';
  if (escopo === 'minhas') {
    params.push(req.user.id);
    where.push(`p.solicitante_id = $${params.length}`);
  } else if (!pode(req.user, ...AREAS_VEEM_PEDIDOS)) {
    params.push(req.user.id, req.user.cuida || []);
    where.push(PEDIDO_VISIVEL_SQL('p', `$${params.length - 1}`, `$${params.length}`));
  }
  if (req.query.centro_id) {
    params.push(id(req.query.centro_id, 'Centro'));
    where.push(`p.centro_id = $${params.length}`);
  }
  const r = await db.query(`
    select p.*, c.codigo as centro_codigo, c.nome as centro_nome, s.nome as solicitante_nome,
           (select count(*)::int from pedido_itens i where i.pedido_id = p.id) as itens,
           (select i.nome from pedido_itens i where i.pedido_id = p.id order by i.seq limit 1) as primeiro_item,
           (select array_agg(distinct i.estado) from pedido_itens i where i.pedido_id = p.id) as estados,
           (select count(*)::int from compras co join pedido_itens i on i.id = co.item_id where i.pedido_id = p.id and co.situacao <> 'CANCELADO') as compras,
           (select count(*)::int from compras co join pedido_itens i on i.id = co.item_id where i.pedido_id = p.id and co.situacao = 'ENTREGUE') as entregues
      from pedidos p join centros_custo c on c.id = p.centro_id join usuarios s on s.id = p.solicitante_id
     ${where.length ? `where ${where.join(' and ')}` : ''}
     order by p.id desc limit 3000`, params);
  res.json(r.rows);
});

rotasPedidos.get('/pedidos/:id', async (req, res) => {
  const db = await obterBanco();
  const pedido = (await db.query(
    `select p.*, c.codigo as centro_codigo, c.nome as centro_nome, s.nome as solicitante_nome, s.email as solicitante_email
       from pedidos p join centros_custo c on c.id = p.centro_id join usuarios s on s.id = p.solicitante_id where p.id = $1`,
    [id(req.params.id)],
  )).rows[0];
  if (!pedido) throw erro(404, 'Pedido não encontrado.');
  pedido.itens = (await db.query(`${SELECT_ITENS} where i.pedido_id = $1 order by i.seq`, [pedido.id])).rows;
  // Quem cancelou ou recusou cada item, e o motivo (aparece para o solicitante na tela do pedido).
  const encerramentos = (await db.query(
    `select distinct on (d.entidade_id) d.entidade_id, d.resultado, d.motivo, d.data, u.nome as usuario_nome
       from decisoes d left join usuarios u on u.id = d.usuario_id
      where d.entidade = 'item' and d.entidade_id = any($1) and d.resultado in ('CANCELADO', 'RECUSADO')
      order by d.entidade_id, d.id desc`, [pedido.itens.map((i) => i.id)],
  )).rows;
  for (const i of pedido.itens) i.encerramento = encerramentos.find((e) => e.entidade_id === i.id) || null;
  // Item devolvido para correção: o último pedido de alteração (de quem aprova ou de Suprimentos na cotação).
  const devolvidos = pedido.itens.filter((i) => i.estado === 'CORRECAO_SOLICITACAO').map((i) => i.id);
  const perguntas = devolvidos.length ? (await db.query(
    `select distinct on (d.entidade_id) d.entidade_id, d.etapa, d.motivo, d.data, u.nome as usuario_nome
       from decisoes d left join usuarios u on u.id = d.usuario_id
      where d.entidade = 'item' and d.entidade_id = any($1) and d.resultado = 'ALTERACAO'
      order by d.entidade_id, d.id desc`, [devolvidos],
  )).rows : [];
  for (const i of pedido.itens) i.alteracao = perguntas.find((e) => e.entidade_id === i.id) || null;
  const centros = (await db.query('select * from centros_custo where id = any($1)', [[pedido.centro_id, ...pedido.itens.map((i) => i.centro_id)]])).rows;
  if (!podeVerPedido(req.user, pedido, centros)) throw erro(403, 'Você não tem acesso a este pedido.');
  res.json(pedido);
});

// Detalhe do item, com a rastreabilidade completa: material → item → cotações → compra → recebimento → estoque.
rotasPedidos.get('/itens/:id', async (req, res) => {
  const db = await obterBanco();
  const item = (await db.query(`${SELECT_ITENS} where i.id = $1`, [id(req.params.id)])).rows[0];
  if (!item) throw erro(404, 'Item não encontrado.');
  const centros = (await db.query('select * from centros_custo where id = any($1)', [[item.centro_id]])).rows;
  if (!podeVerPedido(req.user, item, centros)) throw erro(403, 'Você não tem acesso a este item.');
  const [cotacoes, decisoes, compras, recebimentos, estoque] = await Promise.all([
    db.query(`select ct.*, coalesce(f.nome, ct.fornecedor_nome) as fornecedor, (ct.unitario * $2 + ct.frete - ct.desconto) as total,
                (select cc.canal || case when cc.vendedor <> '' then ' · ' || cc.vendedor else '' end from fornecedor_canais cc where cc.id = ct.canal_id) as canal_nome,
                (select json_agg(json_build_object('id', d.id, 'nome', d.nome)) from documentos d where d.entidade = 'cotacao' and d.entidade_id = ct.id and d.ativo) as anexos
                from cotacoes ct left join fornecedores f on f.id = ct.fornecedor_id where ct.item_id = $1 order by ct.ativo desc, ct.id`, [item.id, item.quantidade]),
    db.query(`select d.*, u.nome as usuario_nome from decisoes d left join usuarios u on u.id = d.usuario_id
               where d.entidade = 'item' and d.entidade_id = $1 order by d.id`, [item.id]),
    db.query(`select co.*, coalesce(f.nome, co.fornecedor_nome) as fornecedor, fu.nome as funcionario_nome,
                (select coalesce(sum(valor), 0) from devolucoes_fornecedor d where d.compra_id = co.id) as devolvido,
                (select coalesce(sum(valor), 0) from pagamentos pg where pg.compra_id = co.id and not pg.anulado) as pago,
                ${valorEmpresaSql('co')} as valor_empresa,
                (select json_agg(json_build_object('tipo', cd.tipo, 'descricao', cd.descricao, 'valor', cd.valor, 'data', cd.data, 'quem_paga', cd.quem_paga,
                         'funcionario_nome', uf.nome, 'comprovante_id', cd.comprovante_id, 'reembolso_codigo', rd.codigo, 'reembolso_estado', rd.estado) order by cd.id)
                   from compra_despesas cd left join usuarios uf on uf.id = cd.funcionario_id left join reembolsos rd on rd.id = cd.reembolso_id
                  where cd.compra_id = co.id) as despesas,
                (select json_agg(json_build_object('id', d.id, 'nome', d.nome, 'tipo', d.tipo)) from documentos d where d.entidade = 'compra' and d.entidade_id = co.id and d.ativo) as anexos
                from compras co left join fornecedores f on f.id = co.fornecedor_id left join usuarios fu on fu.id = co.funcionario_id
               where co.item_id = $1 order by co.id`, [item.id]),
    db.query(`select r.*, ins.id as inspecao_id, ins.estado as inspecao_estado, ins.aprovada, ins.reprovada, ins.tratativa,
                ins.dispensada, u.nome as inspetor_nome
                from recebimentos r join compras co on co.id = r.compra_id left join inspecoes ins on ins.recebimento_id = r.id
                left join usuarios u on u.id = ins.inspetor_id where co.item_id = $1 order by r.id`, [item.id]),
    db.query(`select e.id, e.codigo, e.nome, e.serie from estoque_itens e
                join inspecoes ins on ins.id = e.inspecao_id join recebimentos r on r.id = ins.recebimento_id
                join compras co on co.id = r.compra_id where co.item_id = $1 order by e.codigo`, [item.id]),
  ]);
  res.json({
    ...item,
    estado_nome: ESTADOS_ITEM[item.estado],
    cotacoes: cotacoes.rows,
    decisoes: decisoes.rows,
    compras: compras.rows,
    recebimentos: recebimentos.rows,
    estoque: estoque.rows,
  });
});

// ---------------- Criação e envio ----------------
// Tipo do item vindo da lista de materiais: previsto igual ao fechamento, previsto acima ou não previsto.
async function classificarMaterial(q, material, quantidade) {
  if (material.lista === 'NAO_PREVISTA') return { tipo: 'NAO_PREVISTO', motivoAcima: '' };
  const fi = (await q.query(
    `select fi.* from fechamento_itens fi join fechamentos f on f.id = fi.fechamento_id
      where f.estado = 'APROVADO' and fi.material_id = $1`, [material.id],
  )).rows[0];
  if (!fi) throw erro(400, `O material ${material.codigo} não está na lista prevista aprovada. Aprove a lista antes de pedir.`);
  const total = Math.round((quantidade * Number(material.preco) + Number(material.frete)) * 100) / 100;
  if (quantidade > Number(fi.quantidade)) {
    return { tipo: 'PREVISTO_ACIMA', motivoAcima: `Quantidade pedida (${quantidade}) acima da aprovada no fechamento (${Number(fi.quantidade)}).` };
  }
  if (total > Number(fi.total)) {
    return { tipo: 'PREVISTO_ACIMA', motivoAcima: `Total previsto (${fmt(total)}) acima do aprovado no fechamento (${fmt(fi.total)}).` };
  }
  return { tipo: 'PREVISTO', motivoAcima: '' };
}

// Previsto dentro do aprovado vai direto para a cotação só quando quem pede cuida do projeto
// (Gerente, Diretor ou ADM). Pedido do funcionário do projeto sempre passa pelo Gerente antes.
const estadoAoEnviar = (tipo, cuida) => (tipo === 'PREVISTO' && cuida ? 'NAO_ENVIADO' : 'AGUARDANDO_NECESSIDADE');

// Aprovação da necessidade (antes da cotação) é só do Gerente (ou Gestor). Se quem pediu é o próprio
// Gerente do centro, ela é dispensada e o item vai para a cotação. Depois da cotação, Gerente e
// Diretor aprovam normalmente.
export async function dispensarNecessidadePropria(q, it, solicitanteId) {
  if (it.estado !== 'AGUARDANDO_NECESSIDADE') return it;
  const centro = await centroOu404(q, it.centro_id);
  if (centro.gerente_id !== solicitanteId) return it;
  const estado = 'NAO_ENVIADO';
  await registrarDecisao(q, {
    entidade: 'item', entidadeId: it.id, etapa: 'NECESSIDADE_GERENTE', resultado: 'DISPENSADA',
    motivo: 'Quem pediu é o Gerente do centro de custo; a aprovação antes da cotação não precisa ser dele mesmo.', usuarioId: solicitanteId,
  });
  return (await q.query(
    `update pedido_itens set estado = $2, aguardando_desde = now(), lembretes = 0, atualizado_em = now(), versao = versao + 1
      where id = $1 returning *`, [it.id, estado],
  )).rows[0];
}

// Avisa quem precisa agir, agrupando por pessoa e etapa (um aviso por pedido, não por item).
export async function avisarItens(ctx, itens) {
  const { q, notificar } = ctx;
  const grupos = new Map();
  for (const it of itens) {
    const centro = await centroOu404(q, it.centro_id);
    const pedido = (await q.query('select codigo, solicitante_id from pedidos where id = $1', [it.pedido_id])).rows[0];
    let alvos = [];
    let titulo = '';
    let link = 'aprovacoes';
    const etapa = ETAPAS_ITEM[it.estado];
    if (etapa) {
      const ap = aprovadorItem(centro, it.estado, pedido.solicitante_id);
      const aprovadorId = ap.id;
      const ativo = aprovadorId && (await q.query('select ativo from usuarios where id = $1', [aprovadorId])).rows[0]?.ativo;
      if (ap.papel === 'adm') {
        // Quem pediu é o Diretor (ou o Gerente e Diretor) do centro: o ADM aprova.
        alvos = (await idsComArea(q, 'adm')).filter((x) => x !== pedido.solicitante_id);
        titulo = `${pedido.codigo}: itens aguardam a aprovação do ADM (quem pediu é o Diretor do centro)`;
      } else if (ativo) {
        alvos = (await comSubstitutos(q, [aprovadorId])).filter((x) => x !== pedido.solicitante_id);
        titulo = `${pedido.codigo}: itens aguardam sua aprovação ${etapa.comercial ? 'comercial' : 'de necessidade'}`;
      } else {
        // Sem Gerente/Diretor no centro, ou a pessoa está desativada: ninguém receberia o aviso e o
        // item ficaria parado. O ADM é avisado para corrigir o cadastro do centro de custo.
        const papel = ap.papel === 'diretor' ? 'Diretor' : centro.tipo === 'AREA' ? 'Gestor' : 'Gerente';
        alvos = await idsComArea(q, 'adm');
        titulo = `${pedido.codigo}: itens parados, ${centro.nome} está sem ${papel} ${aprovadorId ? 'ativo' : 'cadastrado'}`;
        link = 'centros';
      }
    } else if (['NAO_ENVIADO', 'NOVA_COTACAO'].includes(it.estado)) {
      alvos = await idsComArea(q, 'suprimentos');
      titulo = it.motivo_aviso && it.estado === 'NOVA_COTACAO' ? `${pedido.codigo}: itens recusados e devolvidos para nova cotação` : `${pedido.codigo}: itens para cotar`;
      link = 'cotacoes';
    } else if (it.estado === 'APROVADO') {
      alvos = [...await idsComArea(q, 'suprimentos'), pedido.solicitante_id];
      titulo = `${pedido.codigo}: itens aprovados para compra`;
      link = `pedido?id=${it.pedido_id}`;
    } else if (['CORRECAO_SOLICITACAO', 'RECUSADO'].includes(it.estado)) {
      alvos = [pedido.solicitante_id];
      titulo = `${pedido.codigo}: ${it.estado === 'RECUSADO' ? 'itens recusados' : 'itens devolvidos para correção'}`;
      link = `pedido?id=${it.pedido_id}`;
    }
    for (const a of alvos) {
      if (!a) continue;
      const chave = `${a}|${titulo}`;
      if (!grupos.has(chave)) grupos.set(chave, { alvo: a, titulo, link, nomes: [] });
      // Observação de quem recusou ou devolveu: vai junto no aviso.
      grupos.get(chave).nomes.push(it.motivo_aviso ? `${it.nome} (${it.motivo_aviso.length > 140 ? `${it.motivo_aviso.slice(0, 140)}…` : it.motivo_aviso})` : it.nome);
    }
  }
  for (const g of grupos.values()) {
    await notificar([g.alvo], { titulo: g.titulo, texto: g.nomes.slice(0, 10).join(', ') + (g.nomes.length > 10 ? '…' : ''), link: g.link });
  }
}

async function criarCotacaoReferencia(q, itemId, { preco, frete = 0, link }, usuarioId) {
  if (!(Number(preco) > 0) && !link) return;
  await q.query(
    `insert into cotacoes (item_id, fornecedor_nome, origem, unitario, frete, link, criado_por)
     values ($1, 'Referência do solicitante', 'SOLICITANTE', $2, $3, $4, $5)`,
    [itemId, Number(preco) || 0, Number(frete) || 0, link || '', usuarioId],
  );
}

export const PRIORIDADES = ['BAIXA', 'MEDIA', 'ALTA', 'URGENTE'];
const vazio = (v) => v === undefined || v === null || String(v).trim() === '';

// Item digitado na solicitação. Obrigatórios: produto, descrição, categoria, quantidade, unidade,
// data desejada e prioridade. Valor unitário é opcional; se vier, o frete (0 se não houver) passa a
// ser obrigatório. O link de compra é sempre opcional (a compra pode ser presencial).
function lerItemAvulso(b, n = '') {
  const rot = (campo) => (n ? `${campo} (item ${n})` : campo);
  const preco = vazio(b.preco_estimado) ? 0 : decimal(b.preco_estimado, rot('Valor unitário'));
  const d = {
    nome: texto(b.nome, rot('Produto'), { max: 160, obrigatorio: true }),
    descricao: textoLongo(b.descricao, rot('Descrição'), { max: 2000, obrigatorio: true }),
    categoria: texto(b.categoria, rot('Categoria'), { max: 60, obrigatorio: true }),
    quantidade: decimal(b.quantidade, rot('Quantidade'), { min: 0.001, casas: 3 }),
    unidade: texto(b.unidade, rot('Unidade'), { max: 30, obrigatorio: true }),
    preco_estimado: preco,
    frete: 0,
    link_referencia: url(b.link_referencia, rot('Link de compra')),
    data_desejada: dataISO(b.data_desejada, rot('Data desejada'), { obrigatorio: true }),
    prioridade: opcao(b.prioridade, PRIORIDADES, rot('Prioridade')),
  };
  if (preco > 0) {
    if (vazio(b.frete)) throw erro(400, `Informe o frete ${n ? `do item ${n} ` : ''}(use 0 se não houver), porque o valor unitário foi preenchido.`);
    d.frete = decimal(b.frete, rot('Frete'));
    // O link de compra é opcional: a compra pode ser presencial.
  }
  return d;
}

// Centros de custo para a tela de solicitação: todas as áreas e todos os projetos ativos, para
// qualquer pessoa. usa_lista: a pessoa pode puxar itens da lista prevista (grupo do projeto,
// Gerente, Diretor ou ADM).
rotasPedidos.get('/solicitacao/centros', async (req, res) => {
  const db = await obterBanco();
  // Centro marcado pelo ADM como "não aceita compras" não aparece (decisão de 09/12/2026).
  const r = await db.query(`select id, tipo, codigo, nome, ativo, gerente_id, diretor_id, grupo_acesso
                              from centros_custo where ativo and aceita_compras order by tipo desc, nome`);
  res.json(r.rows.filter((c) => podePedirNoCentro(req.user, c)).map((c) => ({
    id: c.id, tipo: c.tipo, codigo: c.codigo, nome: c.nome, usa_lista: podeUsarListaPrevista(req.user, c),
  })));
});

// Materiais que a pessoa pode pedir pela lista do projeto (prevista e não prevista), com os preços.
// Só os que não estão em outro pedido em andamento. O pedido do funcionário passa pelo Gerente.
rotasPedidos.get('/solicitacao/centros/:id/lista', async (req, res) => {
  const db = await obterBanco();
  const c = await centroOu404(db, id(req.params.id));
  if (!podeUsarListaPrevista(req.user, c)) {
    throw erro(403, `A lista prevista de ${c.nome} é pedida pela equipe do projeto (ou pelo grupo do projeto no login), pelo Gerente, Diretor ou ADM.`);
  }
  const r = await db.query(
    `select m.id, m.codigo, m.nome, m.descricao, m.categoria, m.quantidade, m.unidade, m.lista, m.link, m.prioridade, m.preco, m.frete
       from materiais m
      where m.centro_id = $1 and m.ativo
        and not exists (select 1 from pedido_itens i where i.material_id = m.id and i.estado not in ('RECUSADO', 'CANCELADO'))
      order by m.lista, m.codigo`, [c.id],
  );
  res.json(r.rows);
});

// Lê e confere os itens enviados (da lista de materiais e digitados), do jeito que entram no pedido.
async function lerLinhas(q, user, centro, body) {
  const linhas = [];
  const mats = Array.isArray(body.materiais) ? body.materiais : [];
  const avulsos = Array.isArray(body.itens) ? body.itens : [];
  if (!mats.length && !avulsos.length) throw erro(400, 'Inclua ao menos um item.');
  if (avulsos.length > 100) throw erro(400, 'Itens demais num pedido só.');
  if (mats.length && centro.tipo !== 'PROJETO') throw erro(400, 'Lista de materiais existe só para projetos.');
  if (mats.length) {
    // Itens da lista do projeto: a lista prevista para o grupo do projeto; os não previstos já
    // cadastrados só para Gerente, Diretor e ADM.
    if (!podeUsarListaPrevista(user, centro)) {
      throw erro(403, 'Itens da lista prevista são pedidos pela equipe do projeto (ou pelo grupo do projeto no login), pelo Gerente, Diretor ou ADM.');
    }
    if (mats.length > 200) throw erro(400, 'Materiais demais num pedido só.');
    const vistos = new Set();
    for (const sel of mats) {
      const materialId = id(sel.material_id, 'Material');
      if (vistos.has(materialId)) continue;
      vistos.add(materialId);
      const m = (await q.query('select * from materiais where id = $1', [materialId])).rows[0];
      if (!m || m.centro_id !== centro.id) throw erro(400, 'Material não pertence a este projeto.');
      if (!m.ativo) throw erro(400, `O material ${m.codigo} está cancelado.`);
      const quantidade = decimal(sel.quantidade ?? m.quantidade, `Quantidade de ${m.codigo}`, { min: 0.001, casas: 3 });
      await conferirQuantidade(q, m.unidade, quantidade);
      const em = (await q.query(
        `select p.codigo from pedido_itens i join pedidos p on p.id = i.pedido_id
          where i.material_id = $1 and i.estado not in ('RECUSADO', 'CANCELADO')`, [m.id],
      )).rows[0];
      if (em) throw erro(400, `O material ${m.codigo} já está no pedido ${em.codigo}, ainda em andamento.`);
      const { tipo, motivoAcima } = await classificarMaterial(q, m, quantidade);
      linhas.push({
        material: m, tipo, motivoAcima, categoria: m.categoria, nome: m.nome, descricao: m.descricao, unidade: m.unidade,
        quantidade, preco_estimado: m.preco, link_referencia: m.link, frete: m.frete,
        data_desejada: dataISO(sel.data_desejada, `Data desejada de ${m.codigo}`, { obrigatorio: false }),
        prioridade: sel.prioridade ? opcao(sel.prioridade, PRIORIDADES, `Prioridade de ${m.codigo}`) : m.prioridade,
      });
    }
  }
  // Itens digitados: na área, seguem o fluxo da área; no projeto, entram como não previstos
  // (passam pela aprovação de necessidade antes da cotação).
  let n = 0;
  for (const b of avulsos) {
    n += 1;
    const d = lerItemAvulso(b || {}, avulsos.length > 1 ? n : '');
    await conferirCategoria(q, d.categoria);
    await conferirQuantidade(q, d.unidade, d.quantidade);
    linhas.push({ ...d, tipo: centro.tipo === 'PROJETO' ? 'NAO_PREVISTO' : 'AREA', motivoAcima: '' });
  }
  return linhas;
}

// Grava os itens no pedido, a partir da sequência informada. Enviados já seguem para a primeira etapa.
async function inserirItens(q, { pedido, centro, linhas, enviar, seqInicial, dataPadrao, etapa = 'ENVIO', usuarioId, cuida }) {
  const criados = [];
  let seq = seqInicial;
  for (const l of linhas) {
    seq += 1;
    const estado = enviar ? estadoAoEnviar(l.tipo, cuida) : 'RASCUNHO';
    let it = (await q.query(
      `insert into pedido_itens (pedido_id, seq, material_id, centro_id, tipo, motivo_acima, categoria, nome, descricao,
         unidade, quantidade, preco_estimado, link_referencia, estado, frete, prioridade, data_desejada)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17) returning *`,
      [pedido.id, seq, l.material?.id || null, centro.id, l.tipo, l.motivoAcima, l.categoria, l.nome, l.descricao,
        l.unidade, l.quantidade, l.preco_estimado, l.link_referencia, estado, Number(l.frete) || 0,
        l.prioridade || (l.material?.prioridade) || 'MEDIA', l.data_desejada || dataPadrao],
    )).rows[0];
    // A referência informada pelo solicitante vira a proposta inicial.
    await criarCotacaoReferencia(q, it.id, { preco: l.preco_estimado, frete: l.frete, link: l.link_referencia }, usuarioId);
    if (etapa === 'ADICAO') {
      await registrarDecisao(q, { entidade: 'item', entidadeId: it.id, etapa: 'ADICAO', resultado: 'ADICIONADO', usuarioId });
    }
    if (enviar) {
      await registrarDecisao(q, { entidade: 'item', entidadeId: it.id, etapa: 'ENVIO', resultado: 'ENVIADO', usuarioId });
      it = await dispensarNecessidadePropria(q, it, pedido.solicitante_id);
    }
    criados.push(it);
  }
  return criados;
}

// O ADM pode marcar que um centro não recebe compras (ADM › Centros de custo). Os pedidos que já
// existem continuam; só não entram pedidos ou itens novos. Reembolso não muda.
function exigirAceitaCompras(centro) {
  if (centro.aceita_compras === false) throw erro(400, `${centro.nome} não recebe compras. Escolha outro centro de custo ou fale com o ADM.`);
}

rotasPedidos.post('/pedidos', mutacao(async (ctx, req) => {
  const { q, user, auditar, avisar } = ctx;
  const centro = await centroOu404(q, id(req.body.centro_id, 'Centro de custo'));
  if (!centro.ativo || !podePedirNoCentro(user, centro)) throw erro(400, 'Centro de custo desativado.');
  exigirAceitaCompras(centro);
  const enviar = req.body.enviar !== false;
  const dataDesejada = dataISO(req.body.data_desejada, 'Data desejada', { obrigatorio: false });
  const observacoes = textoLongo(req.body.observacoes, 'Observações', { max: 2000 });
  const linhas = await lerLinhas(q, user, centro, req.body);
  // Peças de uma ordem de manutenção (OM): o pedido fica ligado a ela.
  const om = await omParaPecas(q, user, req.body.manutencao_id, centro);
  // Data desejada do pedido: a mais próxima entre os itens (usada nos avisos de atraso).
  const datasItens = linhas.map((l) => l.data_desejada).filter(Boolean).sort();
  const dataDoPedido = dataDesejada || datasItens[0] || null;

  const codigo = await codigoPedido(q, centro);
  const pedido = (await q.query(
    `insert into pedidos (codigo, centro_id, origem, solicitante_id, observacoes, data_desejada)
     values ($1, $2, $3, $4, $5, $6) returning *`,
    [codigo, centro.id, centro.tipo === 'PROJETO' ? 'PROJETO' : 'AREA', user.id, observacoes, dataDoPedido],
  )).rows[0];
  const criados = await inserirItens(q, { pedido, centro, linhas, enviar, seqInicial: 0, dataPadrao: dataDoPedido, usuarioId: user.id, cuida: editaLista(user, centro) });
  await auditar('pedido', pedido.id, enviar ? 'Pedido enviado' : 'Pedido salvo como rascunho', null,
    { rotulo: `${codigo} ${centro.nome}`, itens: criados.map((i) => `${i.nome} (${i.quantidade} ${i.unidade})`) });
  await ligarPedidoNaOm(ctx, om, pedido, enviar, criados);
  if (enviar) await avisarItens(ctx, criados);
  avisar('pedido', pedido.id);
  return { status: 201, corpo: { ...pedido, manutencao_id: om?.id || null, itens: criados } };
}));

// Adicionar itens a um pedido já feito: quem fez o pedido (ou o ADM), enquanto ele não foi cancelado.
// Os itens novos seguem o mesmo fluxo (rascunho, se o pedido ainda é rascunho). O Gestor do centro
// de custo é avisado de que houve adição de itens.
rotasPedidos.post('/pedidos/:id/itens', mutacao(async (ctx, req) => {
  const { q, user, auditar, avisar, notificar } = ctx;
  const pedido = await buscarOu404(q, 'pedidos', id(req.params.id));
  if (pedido.solicitante_id !== user.id && !user.adm) throw erro(403, 'Só quem fez o pedido pode adicionar itens.');
  if (pedido.cancelado) throw erro(400, 'O pedido foi cancelado. Faça uma nova solicitação.');
  const centro = await centroOu404(q, pedido.centro_id);
  if (!centro.ativo) throw erro(400, 'Centro de custo desativado. Faça uma nova solicitação em outro centro.');
  exigirAceitaCompras(centro);
  const linhas = await lerLinhas(q, user, centro, req.body);
  const info = (await q.query(
    `select coalesce(max(seq), 0) as seq, bool_or(estado <> 'RASCUNHO') as enviado from pedido_itens where pedido_id = $1`, [pedido.id],
  )).rows[0];
  // Pedido ainda todo em rascunho: os itens novos também ficam em rascunho, para enviar tudo junto.
  const enviar = Boolean(info.enviado);
  const criados = await inserirItens(q, {
    pedido, centro, linhas, enviar, seqInicial: Number(info.seq), dataPadrao: pedido.data_desejada, etapa: 'ADICAO', usuarioId: user.id,
    cuida: editaLista(user, centro),
  });
  // A data desejada do pedido acompanha o item mais urgente.
  const maisCedo = criados.map((i) => i.data_desejada).filter(Boolean).map((d) => String(d instanceof Date ? d.toISOString() : d).slice(0, 10)).sort()[0];
  if (maisCedo && (!pedido.data_desejada || maisCedo < String(pedido.data_desejada).slice(0, 10))) {
    await q.query('update pedidos set data_desejada = $2, atualizado_em = now(), versao = versao + 1 where id = $1', [pedido.id, maisCedo]);
  }
  const nomes = criados.map((i) => `${i.nome} (${Number(i.quantidade)} ${i.unidade})`);
  await auditar('pedido', pedido.id, `${criados.length} ${criados.length > 1 ? 'itens adicionados' : 'item adicionado'} ao pedido`, null,
    { rotulo: `${pedido.codigo} ${centro.nome}`, itens: nomes });
  if (enviar) await avisarItens(ctx, criados);
  // Aviso ao Gestor (Gerente do centro): houve adição de itens.
  if (enviar) {
    await notificar([centro.gerente_id], {
      titulo: `${pedido.codigo}: ${criados.length > 1 ? `${criados.length} itens foram adicionados` : '1 item foi adicionado'} ao pedido`,
      texto: `${user.nome} adicionou: ${nomes.slice(0, 10).join(', ')}${nomes.length > 10 ? '…' : ''}.`,
      link: `pedido?id=${pedido.id}`,
    });
    await pedidoDaOmEnviado(ctx, pedido, criados);
  }
  avisar('pedido', pedido.id);
  return { status: 201, corpo: { pedido_id: pedido.id, itens: criados } };
}));

rotasPedidos.post('/pedidos/:id/enviar', mutacao(async (ctx, req) => {
  const { q, user, auditar, avisar } = ctx;
  const pedido = await buscarOu404(q, 'pedidos', id(req.params.id));
  if (pedido.solicitante_id !== user.id) throw erro(403, 'Só quem criou o pedido pode enviá-lo.');
  const itens = (await q.query(`select * from pedido_itens where pedido_id = $1 and estado = 'RASCUNHO'`, [pedido.id])).rows;
  if (!itens.length) throw erro(400, 'Não há itens em rascunho neste pedido.');
  const enviados = [];
  const cuida = editaLista(user, await centroOu404(q, pedido.centro_id));
  for (const it of itens) {
    let { tipo, motivo_acima: motivoAcima } = it;
    if (it.material_id) {
      const m = (await q.query('select * from materiais where id = $1', [it.material_id])).rows[0];
      ({ tipo, motivoAcima } = await classificarMaterial(q, m, Number(it.quantidade)));
    }
    let novo = (await q.query(
      `update pedido_itens set estado = $2, tipo = $3, motivo_acima = $4, aguardando_desde = now(), lembretes = 0,
         atualizado_em = now(), versao = versao + 1 where id = $1 returning *`,
      [it.id, estadoAoEnviar(tipo, cuida), tipo, motivoAcima],
    )).rows[0];
    await registrarDecisao(q, { entidade: 'item', entidadeId: it.id, etapa: 'ENVIO', resultado: 'ENVIADO', usuarioId: user.id });
    novo = await dispensarNecessidadePropria(q, novo, user.id);
    enviados.push(novo);
  }
  await auditar('pedido', pedido.id, 'Pedido enviado', null, { rotulo: pedido.codigo, itens: enviados.length });
  await avisarItens(ctx, enviados);
  await pedidoDaOmEnviado(ctx, pedido, enviados);
  avisar('pedido', pedido.id);
  return { corpo: { enviados: enviados.length } };
}));

// Cancelamento de pedido: Suprimentos, com motivo, enquanto nada foi recebido nem pago ao fornecedor.
// Cancela junto as compras (e os reembolsos delas), as cotações e as aprovações pendentes dos itens.
async function comprasAbertasDoPedido(q, pedidoId) {
  return (await q.query(
    `select co.*, i.nome from compras co join pedido_itens i on i.id = co.item_id
      where i.pedido_id = $1 and co.situacao <> 'CANCELADO' order by i.seq`, [pedidoId],
  )).rows;
}

// Compras do pedido que o cancelamento não desfaz: já chegou material ou a empresa já pagou o
// fornecedor. Elas ficam registradas (o material está no estoque, o dinheiro já saiu).
async function separarCompras(q, compras) {
  const cancelaveis = [];
  const mantidas = [];
  for (const co of compras) {
    try {
      await conferirCancelavel(q, co);
      cancelaveis.push(co);
    } catch (e) {
      mantidas.push({ ...co, porque: e.message.startsWith('Já houve recebimento') ? 'o material já chegou' : 'a empresa já pagou o fornecedor' });
    }
  }
  return { cancelaveis, mantidas };
}

rotasPedidos.get('/pedidos/:id/efeitos-cancelamento', async (req, res) => {
  const db = await obterBanco();
  const pedido = await buscarOu404(db, 'pedidos', id(req.params.id));
  if (pedido.solicitante_id !== req.user.id && !pode(req.user, 'suprimentos')) throw erro(403, 'Você não tem permissão para esta ação.');
  const efeitos = [];
  const { cancelaveis, mantidas } = await separarCompras(db, await comprasAbertasDoPedido(db, pedido.id));
  const comMantida = new Set(mantidas.map((c) => c.item_id));
  const abertos = (await db.query(
    `select id from pedido_itens where pedido_id = $1 and estado not in ('RECUSADO', 'CANCELADO')`, [pedido.id],
  )).rows.filter((i) => !comMantida.has(i.id));
  if (abertos.length) efeitos.push(`Cancela ${abertos.length} ${abertos.length > 1 ? 'itens' : 'item'} (cotações e aprovações pendentes saem das filas; quem estava com eles é avisado).`);
  for (const co of cancelaveis) {
    const lista = await efeitosCancelarCompra(db, co);
    efeitos.push(`Cancela a compra de ${co.nome}.`, ...lista.filter((e) => e.startsWith('Cancela o reembolso') || e.startsWith('Tira a compra de Contas')));
  }
  for (const co of mantidas) {
    efeitos.push(req.user.adm
      ? `Mantém a compra de ${co.nome}: ${co.porque}. Ela continua registrada (trate em Acompanhamento ou na inspeção).`
      : `Não dá para cancelar a compra de ${co.nome}: ${co.porque}. Enquanto isso, cancele só os itens que ainda não foram comprados.`);
  }
  res.json({ efeitos });
});

// Avisa quem estava com os itens cancelados (o aprovador da etapa ou Suprimentos) que não precisa
// mais agir, e o solicitante, quando quem cancelou foi outra pessoa (Suprimentos ou ADM), com o motivo.
async function avisarCancelamento(ctx, pedido, itensAntes, m) {
  const { q, user, notificar } = ctx;
  const quem = new Map(); // usuário -> nomes dos itens
  const juntar = (uid, nome) => { if (uid && uid !== user.id) quem.set(uid, [...(quem.get(uid) || []), nome]); };
  for (const it of itensAntes) {
    const etapa = ETAPAS_ITEM[it.estado];
    if (etapa) {
      const ap = aprovadorItem(await centroOu404(q, it.centro_id), it.estado, pedido.solicitante_id);
      for (const uid of ap.papel === 'adm' ? await idsComArea(q, 'adm') : await comSubstitutos(q, [ap.id])) juntar(uid, it.nome);
    } else if (['NAO_ENVIADO', 'NOVA_COTACAO', 'APROVADO'].includes(it.estado)) for (const s of await idsComArea(q, 'suprimentos')) juntar(s, it.nome);
  }
  const lista = (nomes) => nomes.slice(0, 10).join(', ') + (nomes.length > 10 ? '…' : '');
  for (const [uid, nomes] of quem) {
    if (uid === pedido.solicitante_id) continue;
    await notificar([uid], {
      titulo: `${pedido.codigo}: ${nomes.length > 1 ? 'itens cancelados' : 'item cancelado'} por ${user.nome}, não precisa mais agir`,
      texto: `${lista(nomes)}. Motivo: ${m}`, link: `pedido?id=${pedido.id}`,
    });
  }
  if (pedido.solicitante_id !== user.id && itensAntes.length) {
    await notificar([pedido.solicitante_id], {
      titulo: `${pedido.codigo}: ${itensAntes.length > 1 ? 'itens cancelados' : 'item cancelado'} por ${user.nome}`,
      texto: `${lista(itensAntes.map((i) => i.nome))}. Motivo: ${m}`, link: `pedido?id=${pedido.id}`,
    });
  }
}

// Cancelar o pedido inteiro. Quem fez o pedido: enquanto nada foi comprado. Suprimentos: com as
// compras junto, enquanto nenhuma chegou nem foi paga. ADM: em qualquer etapa; compras que já
// chegaram ou já foram pagas ficam registradas e o resto é cancelado.
rotasPedidos.post('/pedidos/:id/cancelar', mutacao(async (ctx, req) => {
  const { q, user, auditar, avisar } = ctx;
  const pedido = await buscarOu404(q, 'pedidos', id(req.params.id));
  if (pedido.cancelado) throw erro(400, 'Pedido já cancelado.');
  const doSolicitante = pedido.solicitante_id === user.id;
  if (!doSolicitante && !pode(user, 'suprimentos')) throw erro(403, 'Só quem fez o pedido, Suprimentos ou o ADM cancelam o pedido.');
  const m = motivo(req.body.motivo);
  const compras = await comprasAbertasDoPedido(q, pedido.id);
  if (compras.length && !pode(user, 'suprimentos')) {
    throw erro(400, 'Já há item comprado neste pedido. Para cancelar, fale com Suprimentos (a compra precisa ser cancelada junto).');
  }
  const { cancelaveis, mantidas } = await separarCompras(q, compras);
  if (mantidas.length && !user.adm) {
    throw erro(400, `${mantidas[0].nome}: não dá para cancelar a compra, ${mantidas[0].porque}. Enquanto isso, cancele só os itens que ainda não foram comprados.`);
  }
  const comMantida = mantidas.map((c) => c.item_id);
  const itensAntes = (await q.query(
    `select id, nome, estado, centro_id from pedido_itens where pedido_id = $1 and estado not in ('RECUSADO', 'CANCELADO') and not (id = any($2)) order by seq`,
    [pedido.id, comMantida],
  )).rows;
  for (const co of cancelaveis) {
    const { reembolso } = await cancelarCompra(ctx, co, m, 'CANCELADA');
    if (reembolso) avisar('reembolso', reembolso.id);
    avisar('compra', co.id);
  }
  const itens = (await q.query(
    `update pedido_itens set estado = 'CANCELADO', atualizado_em = now(), versao = versao + 1
      where pedido_id = $1 and estado not in ('RECUSADO', 'CANCELADO') and not (id = any($2)) returning id`, [pedido.id, comMantida],
  )).rows;
  for (const it of itens) {
    await registrarDecisao(q, { entidade: 'item', entidadeId: it.id, etapa: 'CANCELAMENTO', resultado: 'CANCELADO', motivo: m, usuarioId: user.id });
  }
  // Com compra mantida, o pedido continua aberto só com ela; sem nenhuma, fica cancelado.
  const inteiro = !mantidas.length;
  if (inteiro) await q.query('update pedidos set cancelado = true, atualizado_em = now(), versao = versao + 1 where id = $1', [pedido.id]);
  await auditar('pedido', pedido.id, inteiro ? 'Pedido cancelado' : 'Pedido cancelado pelo ADM (compras já recebidas ou pagas mantidas)',
    { rotulo: pedido.codigo, cancelado: false },
    { cancelado: inteiro, itens_cancelados: itens.length, compras_canceladas: cancelaveis.length, compras_mantidas: mantidas.map((c) => `${c.nome}: ${c.porque}`) }, m);
  await avisarCancelamento(ctx, pedido, itensAntes, m);
  if (pedido.manutencao_id && itens.length) await compraDaOmEncerrada(ctx, pedido.id, { nomes: itensAntes.map((x) => x.nome), motivo: m });
  avisar('pedido', pedido.id);
  return { corpo: { cancelados: itens.length, compras: cancelaveis.length, mantidas: mantidas.map((c) => ({ nome: c.nome, porque: c.porque })) } };
}));

// Categoria corrigida pelo ADM, inclusive depois da compra. Mantém aprovações e valores.
rotasPedidos.put('/itens/:id/categoria',exigir('adm'),mutacao(async({q,auditar,avisar},req)=>{
  const itemId=id(req.params.id);
  // Mesma ordem de bloqueio do recebimento: compra antes do item.
  const compras=(await q.query('select id from compras where item_id=$1 order by id for update',[itemId])).rows;
  const it=(await q.query('select * from pedido_itens where id=$1 for update',[itemId])).rows[0];
  if(!it)throw erro(404,'Item não encontrado.');
  const categoria=texto(req.body.categoria,'Categoria',{obrigatorio:true,max:60}),m=motivo(req.body.motivo);
  await conferirCategoria(q,categoria);
  if(ehServico(it)!==ehServico({categoria})&&(await q.query('select 1 from recebimentos r join compras co on co.id=r.compra_id where co.item_id=$1 limit 1',[itemId])).rows.length){
    throw erro(409,'Já há recebimento ou confirmação de serviço neste item. Regularize esse recebimento antes de trocar entre material e serviço.');
  }
  const novo=await atualizarComVersao(q,'pedido_itens',itemId,versao(req.body.versao),{categoria});
  const pedido=await buscarOu404(q,'pedidos',it.pedido_id);
  await auditar('item',itemId,'Categoria corrigida pelo ADM',{rotulo:`${pedido.codigo} ${it.nome}`,categoria:it.categoria,servico:ehServico(it)},{categoria,servico:ehServico(novo)},m);
  avisar('pedido',it.pedido_id);avisar('item',itemId);
  for(const co of compras)avisar('compra',co.id);
  return {corpo:{...novo,servico:ehServico(novo)}};
}));

// ---------------- Correção pelo solicitante ----------------
rotasPedidos.put('/itens/:id', mutacao(async ({ q, user, auditar, avisar }, req) => {
  const it = await buscarOu404(q, 'pedido_itens', id(req.params.id));
  const pedido = await buscarOu404(q, 'pedidos', it.pedido_id);
  if (pedido.solicitante_id !== user.id) throw erro(403, 'Só quem pediu pode corrigir o item.');
  if (pedido.cancelado) throw erro(400, 'Este pedido está cancelado.');
  if (!['RASCUNHO', 'CORRECAO_SOLICITACAO', 'RECUSADO'].includes(it.estado)) throw erro(400, 'Este item não está aberto para correção.');
  let dados;
  if (it.material_id) {
    // Item de material: muda só quantidade e observação; o resto vem da lista do projeto.
    const quantidade = decimal(req.body.quantidade, 'Quantidade', { min: 0.001, casas: 3 });
    await conferirQuantidade(q, it.unidade, quantidade);
    dados = { quantidade, descricao: textoLongo(req.body.descricao, 'Descrição', { max: 2000 }) };
  } else {
    dados = lerItemAvulso(req.body);
    await conferirCategoria(q, dados.categoria);
    await conferirQuantidade(q, dados.unidade, dados.quantidade);
  }
  const novo = await atualizarComVersao(q, 'pedido_itens', it.id, versao(req.body.versao), dados);
  await auditar('item', it.id, 'Item corrigido pelo solicitante', { ...it, rotulo: `${pedido.codigo} ${it.nome}` }, novo, texto(req.body.motivo, 'Motivo', { max: 500 }));
  avisar('pedido', pedido.id);
  return { corpo: novo };
}));

rotasPedidos.post('/itens/:id/reenviar', mutacao(async (ctx, req) => {
  const { q, user, auditar, avisar } = ctx;
  const it = await buscarOu404(q, 'pedido_itens', id(req.params.id));
  const pedido = await buscarOu404(q, 'pedidos', it.pedido_id);
  const recusado = it.estado === 'RECUSADO';
  if (recusado && !pode(user, 'suprimentos')) throw erro(403, 'Só Suprimentos ou ADM podem reiniciar a aprovação de um item recusado.');
  if (!recusado && pedido.solicitante_id !== user.id) throw erro(403, 'Só quem pediu pode reenviar um item devolvido para correção.');
  if (pedido.cancelado) throw erro(400, 'Este pedido está cancelado e não pode ser reenviado.');
  if (!['CORRECAO_SOLICITACAO', 'RECUSADO'].includes(it.estado)) throw erro(400, 'Só itens recusados ou devolvidos para correção podem ser reenviados.');
  const centro = await centroOu404(q, it.centro_id);
  if (!centro.ativo) throw erro(400, 'O centro de custo está desativado.');
  if ((await q.query("select 1 from compras where item_id = $1 and situacao <> 'CANCELADO'", [it.id])).rows[0]) throw erro(409, 'Este item já tem uma compra em andamento.');
  // Devolvido por Suprimentos na cotação (pedido de alteração ou de detalhes): quem pediu corrige ou só
  // responde, e o item volta direto para a cotação, sem repetir a aprovação da necessidade.
  const pedidoDeSuprimentos = recusado ? null : (await q.query(
    `select etapa, usuario_id from decisoes where entidade = 'item' and entidade_id = $1 and resultado = 'ALTERACAO' order by id desc limit 1`, [it.id],
  )).rows[0];
  if (pedidoDeSuprimentos?.etapa === 'DETALHES_SUPRIMENTOS') return { corpo: await responderSuprimentos(ctx, it, pedido, pedidoDeSuprimentos.usuario_id, req.body) };
  const justificativa = recusado ? motivo(req.body.motivo) : texto(req.body.motivo, 'Motivo', { max: 500 });
  let { tipo, motivo_acima: motivoAcima } = it;
  if (it.material_id) {
    const m = (await q.query('select * from materiais where id = $1', [it.material_id])).rows[0];
    if (!m?.ativo) throw erro(400, 'O material está cancelado ou não existe mais.');
    const outro = (await q.query(`select p.codigo from pedido_itens i join pedidos p on p.id = i.pedido_id
      where i.material_id = $1 and i.id <> $2 and i.estado not in ('RECUSADO', 'CANCELADO') limit 1`, [m.id, it.id])).rows[0];
    if (outro) throw erro(409, `Este material já está no pedido ${outro.codigo}, ainda em andamento.`);
    ({ tipo, motivoAcima } = await classificarMaterial(q, m, Number(it.quantidade)));
  }
  // Volta para o início do fluxo do seu tipo, com nova revisão (R01, R02…).
  await q.query('update cotacoes set escolhida = false, atualizado_em = now() where item_id = $1 and escolhida', [it.id]);
  let novo = await atualizarComVersao(q, 'pedido_itens', it.id, versao(req.body.versao), {
    estado: recusado ? 'AGUARDANDO_NECESSIDADE' : estadoAoEnviar(tipo, editaLista(user, centro)), tipo, motivo_acima: motivoAcima, revisao: it.revisao + 1, aguardando_desde: new Date(), lembretes: 0,
  });
  await registrarDecisao(q, { entidade: 'item', entidadeId: it.id, etapa: 'REENVIO', resultado: `R${pad(novo.revisao, 2)}`, motivo: justificativa, usuarioId: user.id });
  novo = await dispensarNecessidadePropria(q, novo, pedido.solicitante_id);
  await auditar('item', it.id, `Item reenviado (R${pad(novo.revisao, 2)})`, { estado: it.estado, rotulo: `${pedido.codigo} ${it.nome}` }, { estado: novo.estado }, justificativa);
  await avisarItens(ctx, [novo]);
  await pedidoDaOmEnviado(ctx, pedido, [novo]);
  avisar('pedido', pedido.id);
  return { corpo: novo };
}));

// Cotações › ⋯ › Pedir alteração ou detalhes: Suprimentos pergunta a quem pediu. O item sai de "Para cotar"
// e vai para quem pediu, com a pergunta; as propostas já incluídas continuam lá.
rotasPedidos.post('/itens/:id/pedir-detalhes', exigir('suprimentos'), mutacao(async (ctx, req) => {
  const { q, user, auditar, avisar, notificar } = ctx;
  const it = await buscarOu404(q, 'pedido_itens', id(req.params.id));
  const pedido = await buscarOu404(q, 'pedidos', it.pedido_id);
  if (pedido.cancelado) throw erro(400, 'Este pedido está cancelado.');
  if (!COTAVEL.includes(it.estado)) throw erro(409, `"${it.nome}" não está mais em cotação. A tela foi atualizada.`);
  const pergunta = motivo(req.body.motivo);
  await q.query('update cotacoes set escolhida = false, atualizado_em = now() where item_id = $1 and escolhida', [it.id]);
  const novo = await atualizarComVersao(q, 'pedido_itens', it.id, versao(req.body.versao), { estado: 'CORRECAO_SOLICITACAO', aguardando_desde: new Date(), lembretes: 0 });
  await registrarDecisao(q, { entidade: 'item', entidadeId: it.id, etapa: 'DETALHES_SUPRIMENTOS', resultado: 'ALTERACAO', motivo: pergunta, destino: 'SOLICITANTE', usuarioId: user.id });
  await auditar('item', it.id, 'Suprimentos pediu alteração ou detalhes', { estado: it.estado, rotulo: `${pedido.codigo} ${it.nome}` }, { estado: novo.estado }, pergunta);
  await notificar([pedido.solicitante_id], {
    titulo: `${pedido.codigo}: Suprimentos pediu alteração ou detalhes de ${it.nome}`,
    texto: `${user.nome}: ${pergunta} Abra o pedido, corrija o item ou só responda: ele volta direto para a cotação.`,
    link: `pedido?id=${pedido.id}`,
  });
  avisar('pedido', pedido.id);
  return { corpo: novo };
}));

// Resposta de quem pediu ao pedido de Suprimentos: o item volta para "Para cotar" (nova revisão), sem passar
// de novo pela aprovação da necessidade. Quem perguntou e Suprimentos são avisados com a resposta.
async function responderSuprimentos(ctx, it, pedido, perguntouId, body) {
  const { q, user, auditar, avisar, notificar } = ctx;
  if (pedido.solicitante_id !== user.id) throw erro(403, 'Só quem pediu responde a Suprimentos.');
  const resposta = texto(body.motivo, 'Resposta', { max: 500 });
  if (resposta.length < 2) throw erro(400, 'Escreva a resposta para Suprimentos (o que mudou ou os detalhes pedidos).');
  const novo = await atualizarComVersao(q, 'pedido_itens', it.id, versao(body.versao), {
    estado: 'NAO_ENVIADO', revisao: it.revisao + 1, aguardando_desde: new Date(), lembretes: 0,
  });
  await registrarDecisao(q, { entidade: 'item', entidadeId: it.id, etapa: 'REENVIO', resultado: `R${pad(novo.revisao, 2)}`, motivo: `Resposta a Suprimentos: ${resposta}`, usuarioId: user.id });
  await auditar('item', it.id, `Resposta a Suprimentos (R${pad(novo.revisao, 2)}): volta para a cotação`, { estado: it.estado, rotulo: `${pedido.codigo} ${it.nome}` }, { estado: novo.estado }, resposta);
  const alvos = [...new Set([perguntouId, ...await idsComArea(q, 'suprimentos')])].filter((x) => x && x !== user.id);
  await notificar(alvos, {
    titulo: `${pedido.codigo}: ${user.nome} respondeu sobre ${it.nome}`,
    texto: `${resposta} O item voltou para Cotações › Para cotar.`,
    link: 'cotacoes',
  });
  avisar('pedido', pedido.id);
  return novo;
}

rotasPedidos.post('/itens/:id/cancelar', mutacao(async (ctx, req) => {
  const { q, user, auditar, avisar } = ctx;
  const it = await buscarOu404(q, 'pedido_itens', id(req.params.id));
  const pedido = await buscarOu404(q, 'pedidos', it.pedido_id);
  const m = motivo(req.body.motivo);
  if (ESTADOS_FINAIS.includes(it.estado)) throw erro(400, 'Item já encerrado.');
  const doSolicitante = pedido.solicitante_id === user.id
    && ['RASCUNHO', 'CORRECAO_SOLICITACAO', 'AGUARDANDO_NECESSIDADE', 'AGUARDANDO_DIRETOR_NECESSIDADE', 'NAO_ENVIADO'].includes(it.estado);
  if (!doSolicitante && !pode(user, 'suprimentos')) throw erro(403, 'Neste ponto, só Suprimentos pode cancelar o item.');
  const compra = (await q.query(`select * from compras where item_id = $1 and situacao <> 'CANCELADO'`, [it.id])).rows[0];
  if (compra && !user.adm) throw erro(400, 'O item já foi comprado. Cancele a compra em Acompanhamento.');
  if (compra) {
    // ADM: cancela a compra junto, se ela ainda não chegou nem foi paga.
    try {
      await conferirCancelavel(q, compra);
    } catch (e) {
      throw erro(400, `Não dá para cancelar este item: ${e.message}`);
    }
    const { reembolso } = await cancelarCompra(ctx, compra, m, 'CANCELADA');
    if (reembolso) avisar('reembolso', reembolso.id);
    avisar('compra', compra.id);
  }
  const novo = await atualizarComVersao(q, 'pedido_itens', it.id, versao(req.body.versao), { estado: 'CANCELADO' });
  await registrarDecisao(q, { entidade: 'item', entidadeId: it.id, etapa: 'CANCELAMENTO', resultado: 'CANCELADO', motivo: m, usuarioId: user.id });
  await auditar('item', it.id, 'Item cancelado', { estado: it.estado, rotulo: `${pedido.codigo} ${it.nome}` }, { estado: 'CANCELADO' }, m);
  await avisarCancelamento(ctx, pedido, [it], m);
  if (pedido.manutencao_id) await compraDaOmEncerrada(ctx, pedido.id, { nomes: [it.nome], motivo: m });
  avisar('pedido', pedido.id);
  return { corpo: novo };
}));

// ---------------- Substituto nas férias ----------------
// A própria pessoa (Gerente, Gestor ou Diretor) ou o ADM cadastra quem aprova por ela num período.
rotasPedidos.get('/substitutos', async (req, res) => {
  const db = await obterBanco();
  const r = await db.query(`
    select d.*, t.nome as titular_nome, s.nome as substituto_nome, cp.nome as criado_por_nome,
           (d.ativo and current_date between d.inicio and d.fim) as vigente
      from delegacoes d join usuarios t on t.id = d.usuario_id join usuarios s on s.id = d.substituto_id
      left join usuarios cp on cp.id = d.criado_por
     where $2 or d.usuario_id = $1 or d.substituto_id = $1
     order by d.ativo desc, d.fim desc, d.id desc limit 300`, [req.user.id, Boolean(req.user.adm)]);
  res.json(r.rows);
});

rotasPedidos.post('/substitutos', mutacao(async ({ q, user, auditar, notificar }, req) => {
  const titular = req.body.usuario_id ? id(req.body.usuario_id, 'Titular') : user.id;
  if (titular !== user.id && !user.adm) throw erro(403, 'Só o ADM cadastra substituto para outra pessoa.');
  const aprova = (await q.query('select 1 from centros_custo where ativo and (gerente_id = $1 or diretor_id = $1) limit 1', [titular])).rows[0];
  if (!aprova) throw erro(400, 'Só Gerente, Gestor ou Diretor de algum centro de custo precisa de substituto.');
  const substituto = id(req.body.substituto_id, 'Substituto');
  if (substituto === titular) throw erro(400, 'O substituto precisa ser outra pessoa.');
  const s = (await q.query('select nome, ativo from usuarios where id = $1', [substituto])).rows[0];
  if (!s?.ativo) throw erro(400, 'Substituto não encontrado ou desativado.');
  const inicio = dataISO(req.body.inicio, 'Início');
  const fim = dataISO(req.body.fim, 'Fim');
  if (fim < inicio) throw erro(400, 'O fim precisa ser depois do início.');
  if (fim < hojeISO()) throw erro(400, 'O período já terminou.');
  const m = texto(req.body.motivo, 'Motivo', { max: 300 });
  const d = (await q.query(
    'insert into delegacoes (usuario_id, substituto_id, inicio, fim, motivo, criado_por) values ($1, $2, $3, $4, $5, $6) returning *',
    [titular, substituto, inicio, fim, m, user.id],
  )).rows[0];
  const nomeTitular = (await q.query('select nome from usuarios where id = $1', [titular])).rows[0].nome;
  await auditar('usuario', titular, 'Substituto cadastrado', null, { rotulo: nomeTitular, substituto: s.nome, inicio, fim }, m);
  const periodo = `de ${inicio.split('-').reverse().join('/')} a ${fim.split('-').reverse().join('/')}`;
  await notificar([substituto], {
    titulo: `Você aprova por ${nomeTitular} ${periodo}`,
    texto: `Compras, listas previstas e reembolsos que esperam ${nomeTitular} aparecem também em Minhas › Aprovações.${m ? ` Motivo: ${m}` : ''}`,
    link: 'aprovacoes',
  });
  if (titular !== user.id) await notificar([titular], { titulo: `Substituto cadastrado: ${s.nome} aprova por você ${periodo}`, link: 'aprovacoes' });
  return { status: 201, corpo: d };
}));

rotasPedidos.post('/substitutos/:id/encerrar', mutacao(async ({ q, user, auditar }, req) => {
  const d = (await q.query('select * from delegacoes where id = $1', [id(req.params.id)])).rows[0];
  if (!d) throw erro(404, 'Substituição não encontrada.');
  if (d.usuario_id !== user.id && !user.adm) throw erro(403, 'Só o titular ou o ADM encerra a substituição.');
  if (!d.ativo) throw erro(409, 'Esta substituição já foi encerrada.');
  const novo = (await q.query('update delegacoes set ativo = false where id = $1 returning *', [d.id])).rows[0];
  await auditar('usuario', d.usuario_id, 'Substituição encerrada', { ativo: true }, { ativo: false }, '');
  return { corpo: novo };
}));

// ---------------- Aprovações ----------------
rotasPedidos.get('/aprovacoes', async (req, res) => {
  const db = await obterBanco();
  const u = req.user.id;
  const [itens, fechamentos, decididos, reembolsos, reembolsosDecididos] = await Promise.all([
    db.query(`${SELECT_ITENS}
      where ${ITEM_AGUARDA_SQL('$1', '$2')} and not p.cancelado
      order by i.aguardando_desde, i.pedido_id, i.seq`, [u, req.user.adm]),
    db.query(`select f.*, c.codigo, c.nome as projeto_nome, us.nome as enviado_por_nome,
                (select count(*)::int from fechamento_itens fi where fi.fechamento_id = f.id) as itens
                from fechamentos f join centros_custo c on c.id = f.centro_id left join usuarios us on us.id = f.enviado_por
               where (f.estado = 'AGUARDANDO_GERENTE' and pode_aprovar_por(c.gerente_id, $1)) or (f.estado = 'AGUARDANDO_DIRETOR' and pode_aprovar_por(c.diretor_id, $1))
               order by f.aguardando_desde`, [u]),
    db.query(`select d.*, i.nome, i.quantidade, i.unidade, i.estado, i.pedido_id, i.centro_id, i.tipo, i.item_origem_id, i.legado_id,
                     i.categoria, p.codigo as pedido_codigo, s.nome as solicitante_nome, c.codigo as centro_codigo, c.nome as centro_nome
                from decisoes d join pedido_itens i on i.id = d.entidade_id join pedidos p on p.id = i.pedido_id
                join usuarios s on s.id = p.solicitante_id join centros_custo c on c.id = i.centro_id
               where d.entidade = 'item' and d.usuario_id = $1 and d.resultado in ('APROVADO', 'RECUSADO', 'ALTERACAO')
                 and d.etapa <> 'DETALHES_SUPRIMENTOS'
               order by d.id desc limit 1000`, [u]),
    // Reembolsos: aprova o Gerente do centro (ou o Diretor, ou o Financeiro sem ninguém livre de conflito).
    db.query(`${SELECT_REEMBOLSOS} where r.estado = 'AGUARDANDO_APROVACAO'
                and $1 not in (r.solicitante_id, r.favorecido_id)
                and (pode_aprovar_por(${APROVADOR_REEMBOLSO_SQL}, $1) or (${APROVADOR_REEMBOLSO_SQL} is null and $2))
              order by r.id`, [u, pode(req.user, 'financeiro')]),
    db.query(`select d.id as decisao_id, d.data, d.resultado as decisao, d.motivo, d.etapa, x.*
                from decisoes d join lateral (${SELECT_REEMBOLSOS} where r.id = d.entidade_id) x on true
               where d.entidade = 'reembolso' and d.usuario_id = $1 and d.resultado in ('APROVADO', 'RECUSADO')
                 and d.etapa in ('GERENTE', 'DIRETOR', 'FINANCEIRO')
               order by d.id desc limit 1000`, [u]),
  ]);
  res.json({
    itens: itens.rows, fechamentos: fechamentos.rows, decididos: decididos.rows,
    // Compras já feitas cuja quantidade Suprimentos mudou acima do aprovado (src/lib/compra-quantidade.js).
    mudancas: await mudancasQueAguardam(db, req.user),
    reembolsos: reembolsos.rows, reembolsos_decididos: reembolsosDecididos.rows,
    saldos: await saldosDosCentros(db, [...itens.rows, ...reembolsos.rows].map((x) => x.centro_id)),
  });
});

// Situação de cada centro na hora de aprovar: gasto até agora, teto (se houver) e saldo do voucher (se houver).
async function saldosDosCentros(db, ids) {
  const unicos = [...new Set(ids.filter(Boolean))];
  if (!unicos.length) return {};
  const r = (await db.query(`
    with custos as (${CUSTOS_SQL})
    select c.id, c.tipo, c.nome, (select coalesce(sum(valor), 0) from custos where custos.centro_id = c.id) as realizado,
           (select valor from tetos_gastos t where t.centro_id = c.id) as teto
      from centros_custo c where c.id = any($1::int[])`, [unicos])).rows;
  const vouchers = new Map((await vouchersDosProjetos(db, unicos)).map((v) => [v.centro_id, voucherCurto(v)]));
  return Object.fromEntries(r.map((c) => [c.id, {
    tipo: c.tipo, realizado: Number(c.realizado), teto: c.teto == null ? null : Number(c.teto), voucher: vouchers.get(c.id) || null,
  }]));
}

// Alçada do Diretor na cotação: até este valor, o Gerente (ou Gestor) aprova sozinho. 0 = o Diretor aprova tudo.
async function alcadaDiretor(q) {
  return Number((await q.query(`select valor from configuracoes where chave = 'alcada_diretor_valor'`)).rows[0]?.valor || 0);
}

// Decide vários itens de uma vez (cada um com sua versão; um conflito recusa o lote inteiro).
rotasPedidos.post('/itens/decisoes', mutacao(async (ctx, req) => {
  const { q, user, auditar, avisar } = ctx;
  const lista = req.body.decisoes;
  if (!Array.isArray(lista) || !lista.length) throw erro(400, 'Nenhuma decisão enviada.');
  if (lista.length > 200) throw erro(400, 'Decisões demais de uma vez.');
  const mudados = [];
  const recusados = [];
  const pedidos = new Set();
  for (const d of lista) {
    const it = await buscarOu404(q, 'pedido_itens', id(d.item_id, 'Item'));
    const etapa = ETAPAS_ITEM[it.estado];
    if (!etapa) throw erro(409, `O item "${it.nome}" não está mais aguardando aprovação. A tela foi atualizada.`);
    const centro = await centroOu404(q, it.centro_id);
    // Quem pediu nunca aprova o próprio pedido (nem como substituto); a etapa sobe um nível.
    const { solicitante_id: solicitanteId } = (await q.query('select solicitante_id from pedidos where id = $1', [it.pedido_id])).rows[0];
    if (solicitanteId === user.id) throw erro(403, `"${it.nome}": quem pediu não aprova o próprio pedido.`);
    const ap = aprovadorItem(centro, it.estado, solicitanteId);
    if (ap.papel === 'adm' ? !user.adm : !(await podeAprovarPor(q, ap.id, user.id))) {
      throw erro(403, ap.papel === 'adm'
        ? `"${it.nome}" foi pedido pelo Diretor de ${centro.nome}: quem aprova é o ADM.`
        : `Você não é o ${ap.papel === 'gerente' ? 'Gerente' : 'Diretor'} de ${centro.nome} (nem o substituto dele) para o item "${it.nome}".`);
    }
    const titular = ap.id;
    const subiu = ap.pulaGerente ? `Quem pediu é o Gerente do centro: aprova o ${ap.papel === 'adm' ? 'ADM' : 'Diretor'}. `
      : ap.papel === 'adm' ? 'Quem pediu é o Diretor do centro: aprova o ADM. ' : '';
    const substituto = `${subiu}${await comoSubstituto(q, titular, user.id)}`;
    const resultado = opcao(d.resultado, ['APROVADO', 'RECUSADO', 'ALTERACAO'], 'Decisão');
    const m = resultado === 'APROVADO' ? texto(d.motivo, 'Comentário', { max: 500 }) : motivo(d.motivo);
    let estado;
    let destino = '';
    let dispensaDiretor = '';
    if (resultado === 'APROVADO') {
      // Necessidade aprovada pelo Gerente: vai para a cotação (o Diretor só aprova depois, na cotação).
      if (etapa.etapa === 'NECESSIDADE_GERENTE') estado = 'NAO_ENVIADO';
      else estado = etapa.proximo;
      // Etapa do Gerente que pediu: quem aprovou no lugar dele (Diretor ou ADM) vale pelas duas etapas.
      if (ap.pulaGerente && etapa.etapa === 'COMERCIAL_GERENTE') {
        estado = 'APROVADO';
        dispensaDiretor = `Quem pediu é o Gerente do centro: a aprovação do ${ap.papel === 'adm' ? 'ADM' : 'Diretor'} vale pelas duas etapas.`;
      }
      // Cotação até a alçada: o Gerente aprova sozinho e o item já fica aprovado para compra
      // (não vale quando quem pediu é o próprio Gerente).
      if (etapa.etapa === 'COMERCIAL_GERENTE' && ap.papel === 'gerente') {
        const alcada = await alcadaDiretor(q);
        const total = Number((await q.query(
          'select coalesce(sum(ct.unitario * i.quantidade + ct.frete - ct.desconto), 0) as t from cotacoes ct join pedido_itens i on i.id = ct.item_id where ct.item_id = $1 and ct.escolhida and ct.ativo',
          [it.id],
        )).rows[0].t);
        if (alcada > 0 && total <= alcada) {
          estado = 'APROVADO';
          dispensaDiretor = `Até ${fmt(alcada)} (alçada), o Gerente aprova sozinho: cotação de ${fmt(total)}.`;
        }
      }
    } else if (resultado === 'RECUSADO') {
      estado = 'RECUSADO';
    } else if (etapa.comercial) {
      // Na comercial, o aprovador escolhe para onde o item volta.
      destino = opcao(d.destino, ['SUPRIMENTOS', 'SOLICITANTE'], 'Devolver para');
      estado = destino === 'SUPRIMENTOS' ? 'NOVA_COTACAO' : 'CORRECAO_SOLICITACAO';
    } else {
      destino = 'SOLICITANTE';
      estado = 'CORRECAO_SOLICITACAO';
    }
    if (estado === 'NOVA_COTACAO' || estado === 'CORRECAO_SOLICITACAO') {
      await q.query('update cotacoes set escolhida = false, atualizado_em = now() where item_id = $1 and escolhida', [it.id]);
    }
    let novo = await atualizarComVersao(q, 'pedido_itens', it.id, versao(d.versao), { estado, aguardando_desde: new Date(), lembretes: 0 });
    await registrarDecisao(q, { entidade: 'item', entidadeId: it.id, etapa: etapa.etapa, resultado, motivo: `${substituto}${m}`.trim(), destino, usuarioId: user.id });
    if (dispensaDiretor) await registrarDecisao(q, { entidade: 'item', entidadeId: it.id, etapa: 'COMERCIAL_DIRETOR', resultado: 'DISPENSADA', motivo: dispensaDiretor, usuarioId: user.id });
    await auditar('item', it.id, `Decisão: ${{ APROVADO: 'aprovado', RECUSADO: 'recusado', ALTERACAO: 'alteração pedida' }[resultado]}`,
      { estado: it.estado, rotulo: it.nome }, { estado }, m);
    mudados.push(resultado === 'APROVADO' ? novo : { ...novo, motivo_aviso: m });
    pedidos.add(it.pedido_id);
    if (resultado === 'RECUSADO') recusados.push({ pedidoId: it.pedido_id, nome: it.nome, motivo: m });
  }
  await avisarItens(ctx, mudados);
  // Compra de uma OM recusada: a OM é avisada (e volta para o técnico se nada mais estiver a caminho).
  for (const r of recusados) await compraDaOmEncerrada(ctx, r.pedidoId, { nomes: [r.nome], recusado: true, motivo: r.motivo });
  pedidos.forEach((p) => avisar('pedido', p));
  return { corpo: { decididos: mudados.length } };
}));

// Na aprovação de necessidade, o Gerente pode trocar o centro de custo antes da cotação.
// O Gerente (ou Gestor) que vai aprovar troca o centro de custo, antes ou depois da cotação. O item passa
// para o aprovador do novo centro (mesmo que seja outra pessoa), na mesma etapa; o solicitante é avisado.
// Em Cotações (item ainda sendo cotado, antes da aprovação comercial), só o ADM troca o centro; a cotação
// passa a ser aprovada pelo Gerente e pelo Diretor do novo centro.
const TROCA_CENTRO_ESTADOS = ['AGUARDANDO_NECESSIDADE', 'AGUARDANDO_GESTOR'];
async function trocarCentro(ctx, it, novoCentro, m, versaoLida) {
  const { q, user, auditar } = ctx;
  const naCotacao = COTAVEL.includes(it.estado);
  if (naCotacao && !user.adm) throw erro(403, `"${it.nome}": em Cotações, só o ADM troca o centro de custo.`);
  if (!naCotacao && !TROCA_CENTRO_ESTADOS.includes(it.estado)) throw erro(400, `"${it.nome}": o centro de custo só muda enquanto o item espera a aprovação do Gerente ou está em cotação (ADM).`);
  if (it.material_id) throw erro(400, `"${it.nome}" é da lista de materiais e fica no projeto da lista.`);
  const atual = await centroOu404(q, it.centro_id);
  // O Gerente/Gestor (ou o substituto dele hoje) que vai aprovar troca o centro.
  if (!user.adm && !(await podeAprovarPor(q, atual.gerente_id, user.id))) throw erro(403, `"${it.nome}": só o Gerente/Gestor do centro de custo atual (${atual.nome}) ou o substituto dele pode trocá-lo.`);
  if (novoCentro.id === atual.id) throw erro(400, `"${it.nome}" já está em ${novoCentro.nome}.`);
  // O tipo segue o centro: em projeto é não previsto; em área, item de área.
  let novo = await atualizarComVersao(q, 'pedido_itens', it.id, versaoLida, {
    centro_id: novoCentro.id, tipo: novoCentro.tipo === 'PROJETO' ? 'NAO_PREVISTO' : 'AREA', aguardando_desde: new Date(), lembretes: 0,
  });
  await registrarDecisao(q, { entidade: 'item', entidadeId: it.id, etapa: 'TROCA_CENTRO', resultado: novoCentro.nome, motivo: `De ${atual.nome} para ${novoCentro.nome}. ${m}`, usuarioId: user.id });
  // No centro novo, quem pediu pode ser o Gerente: a etapa da necessidade é dispensada.
  const { solicitante_id: solicitanteId } = (await q.query('select solicitante_id from pedidos where id = $1', [it.pedido_id])).rows[0];
  novo = await dispensarNecessidadePropria(q, novo, solicitanteId);
  await auditar('item', it.id, 'Centro de custo do item trocado', { centro: atual.nome, rotulo: it.nome }, { centro: novoCentro.nome }, m);
  return { novo, atual, solicitanteId };
}

async function trocarCentroItens(ctx, itens, novoCentroId, motivoTxt) {
  const { q, avisar, notificar } = ctx;
  const novoCentro = await centroOu404(q, id(novoCentroId, 'Centro de custo'));
  if (!novoCentro.ativo) throw erro(400, 'Centro de custo desativado.');
  exigirAceitaCompras(novoCentro);
  const m = motivo(motivoTxt);
  const mudados = [];
  for (const { item_id: itemId, versao: v } of itens) {
    const it = await buscarOu404(q, 'pedido_itens', id(itemId, 'Item'));
    mudados.push({ ...(await trocarCentro(ctx, it, novoCentro, m, versao(v))), it });
  }
  // Item em cotação continua com Suprimentos: não precisa de novo aviso de "itens para cotar".
  await avisarItens(ctx, mudados.map((x) => x.novo).filter((x) => !COTAVEL.includes(x.estado)));
  // Quem pediu fica sabendo que o centro de custo mudou.
  const porPedido = new Map();
  for (const x of mudados) porPedido.set(x.it.pedido_id, [...(porPedido.get(x.it.pedido_id) || []), x]);
  for (const [pedidoId, lista] of porPedido) {
    const { codigo } = (await q.query('select codigo from pedidos where id = $1', [pedidoId])).rows[0];
    await notificar([lista[0].solicitanteId], {
      titulo: `${codigo}: centro de custo trocado`,
      texto: `${lista.map((x) => x.it.nome).join(', ')}: de ${lista[0].atual.nome} para ${novoCentro.nome}. Motivo: ${m}`,
      link: `pedido?id=${pedidoId}`,
    });
    avisar('pedido', pedidoId);
  }
  return mudados.map((x) => x.novo);
}

rotasPedidos.post('/itens/:id/centro', mutacao(async (ctx, req) => {
  const [novo] = await trocarCentroItens(ctx, [{ item_id: req.params.id, versao: req.body.versao }], req.body.centro_id, req.body.motivo);
  return { corpo: novo };
}));

// Vários itens de uma vez (marcados na fila ou o pedido inteiro).
rotasPedidos.post('/itens/centro', mutacao(async (ctx, req) => {
  const itens = Array.isArray(req.body.itens) ? req.body.itens : [];
  if (!itens.length) throw erro(400, 'Marque ao menos um item.');
  if (itens.length > 200) throw erro(400, 'Itens demais de uma vez.');
  const novos = await trocarCentroItens(ctx, itens, req.body.centro_id, req.body.motivo);
  return { corpo: { trocados: novos.length } };
}));

// ---------------- Cotações (Suprimentos) ----------------
// Quem precisa decidir o item agora (Gerente/Gestor ou Diretor do centro), e o último reenvio do pedido de aprovação.
// Quem pediu nunca aprova: a etapa sobe para o Diretor ou para o ADM (regras.js, aprovadorItem).
const PAPEL_ATUAL = `case when i.estado not in ${ESTADOS_APROVACAO_SQL} then null
  when ${QUEM_APROVA_ITEM_SQL} = 'G' then (case when c.tipo = 'AREA' then 'Gestor' else 'Gerente' end)
  when ${QUEM_APROVA_ITEM_SQL} = 'D' then 'Diretor' else 'ADM' end`;
const ID_ATUAL = `case when i.estado in ${ESTADOS_APROVACAO_SQL} then ${APROVADOR_ITEM_SQL} end`;
const APROVADOR_ATUAL_SQL = `${PAPEL_ATUAL} as aprovador_papel,
    (select ua.nome from usuarios ua where ua.id = ${ID_ATUAL}) as aprovador_nome,
    (select ua.email from usuarios ua where ua.id = ${ID_ATUAL}) as aprovador_email,
    (select ua.ativo from usuarios ua where ua.id = ${ID_ATUAL}) as aprovador_ativo,
    (select max(dl.data) from decisoes dl where dl.entidade = 'item' and dl.entidade_id = i.id and dl.etapa = 'LEMBRETE') as ultimo_lembrete,`;

// Reenvia o pedido de aprovação só para quem está na etapa atual de cada item (se está com o
// Diretor, vai só para o Diretor). Cada item pode ser reenviado uma vez a cada 24 horas.
rotasPedidos.post('/itens/reenviar-aprovacao', exigir('suprimentos'), mutacao(async ({ q, user, auditar, notificar }, req) => {
  const ids = Array.isArray(req.body.item_ids) ? req.body.item_ids.map((x) => id(x, 'Item')) : [];
  if (!ids.length) throw erro(400, 'Nenhum item informado.');
  if (ids.length > 100) throw erro(400, 'Itens demais de uma vez.');
  const itens = (await q.query(`select i.*, p.codigo as pedido_codigo, c.tipo as centro_tipo, c.nome as centro_nome,
      ${ID_ATUAL} as aprovador_id, ${PAPEL_ATUAL} as aprovador_papel,
      (select ua.ativo from usuarios ua where ua.id = ${ID_ATUAL}) as aprovador_ativo,
      (select max(dl.data) from decisoes dl where dl.entidade = 'item' and dl.entidade_id = i.id and dl.etapa = 'LEMBRETE') as ultimo_lembrete,
      p.solicitante_id from pedido_itens i join pedidos p on p.id = i.pedido_id join centros_custo c on c.id = i.centro_id where i.id = any($1)`, [ids])).rows;
  const emAprovacao = itens.filter((i) => ETAPAS_ITEM[i.estado]);
  if (!emAprovacao.length) throw erro(409, 'Nenhum destes itens está aguardando aprovação. A tela foi atualizada.');
  // Etapa que subiu para o ADM (quem pediu é o Diretor): o lembrete vai para o ADM.
  const doAdm = (i) => i.aprovador_papel === 'ADM';
  const semAprovador = emAprovacao.filter((i) => !doAdm(i) && (!i.aprovador_id || !i.aprovador_ativo));
  if (semAprovador.length === emAprovacao.length) {
    throw erro(400, `O centro de custo ${semAprovador[0].centro_nome} não tem ${semAprovador[0].aprovador_papel} ${semAprovador[0].aprovador_id ? 'ativo' : 'cadastrado'}. Peça ao ADM para corrigir em Centros de custo.`);
  }
  const limite = Date.now() - 24 * 3600 * 1000;
  const liberados = emAprovacao.filter((i) => (doAdm(i) || (i.aprovador_id && i.aprovador_ativo)) && (!i.ultimo_lembrete || new Date(i.ultimo_lembrete).getTime() < limite));
  if (!liberados.length) {
    const ultimo = emAprovacao.map((i) => new Date(i.ultimo_lembrete)).filter((d) => !Number.isNaN(d.getTime())).sort((a, b) => a - b).pop();
    const quando = new Date(ultimo).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
    throw erro(429, `O pedido de aprovação já foi reenviado em ${quando}. Dá para reenviar de novo 24 horas depois.`);
  }
  // Um aviso por pessoa, com a lista dos itens.
  const porPessoa = new Map();
  const adms = await idsComArea(q, 'adm');
  for (const i of liberados) {
    for (const pessoa of doAdm(i) ? adms.filter((a) => a !== i.solicitante_id) : [i.aprovador_id]) {
      if (!porPessoa.has(pessoa)) porPessoa.set(pessoa, []);
      porPessoa.get(pessoa).push(i);
    }
  }
  const enviados = [];
  for (const [pessoa, lista] of porPessoa) {
    const pedidosTxt = [...new Set(lista.map((i) => i.pedido_codigo))].join(', ');
    const comercial = lista.some((i) => ETAPAS_ITEM[i.estado].comercial);
    await notificar([pessoa], {
      titulo: `Lembrete: ${pedidosTxt} aguarda sua aprovação${comercial ? ' comercial' : ''}`,
      texto: `${user.nome}, de Suprimentos, pediu sua decisão sobre: ${lista.map((i) => i.nome).slice(0, 10).join(', ')}${lista.length > 10 ? '…' : ''}.`,
      link: 'aprovacoes',
    });
    const u = (await q.query('select nome, email from usuarios where id = $1', [pessoa])).rows[0];
    enviados.push({ nome: u.nome, email: u.email, papel: lista[0].aprovador_papel, itens: lista.length });
    for (const i of lista) {
      await registrarDecisao(q, { entidade: 'item', entidadeId: i.id, etapa: 'LEMBRETE', resultado: 'ENVIADO', motivo: `Pedido de aprovação reenviado para ${u.nome}.`, usuarioId: user.id });
      await auditar('item', i.id, 'Pedido de aprovação reenviado', null, { rotulo: `${i.pedido_codigo} ${i.nome}`, para: `${u.nome} (${u.email})` });
    }
  }
  return { corpo: { enviados, ignorados: emAprovacao.length - liberados.length } };
}));
// Item que o Gerente/Gestor ou o Diretor recusou e devolveu para Suprimentos: a observação dele, enquanto não
// houver uma nova cotação enviada (15/12/2026).
const DEVOLUCAO_SQL = `case when i.estado = 'NOVA_COTACAO' then (
    select json_build_object('motivo', d.motivo, 'data', d.data, 'quem', u.nome, 'etapa', d.etapa)
      from decisoes d left join usuarios u on u.id = d.usuario_id
     where d.entidade = 'item' and d.entidade_id = i.id and d.resultado = 'ALTERACAO' and d.destino = 'SUPRIMENTOS'
       and d.id > coalesce((select max(c.id) from decisoes c where c.entidade = 'item' and c.entidade_id = i.id and c.etapa = 'COTACAO'), 0)
     order by d.id desc limit 1) end as devolucao,`;
rotasPedidos.get('/cotacoes', exigir('suprimentos', 'consulta'), async (req, res) => {
  const db = await obterBanco();
  const aba = req.query.aba || 'para_cotar';
  const filtros = {
    para_cotar: `i.estado in ('NAO_ENVIADO', 'NOVA_COTACAO')`,
    em_aprovacao: `i.estado in ('AGUARDANDO_GESTOR', 'AGUARDANDO_DIRETOR')`,
    concluidos: `i.estado = 'APROVADO'`,
  };
  const where = filtros[aba];
  if (!where) throw erro(400, 'Aba inválida.');
  // Propostas ativas de cada item vêm junto: a tela mostra os itens agrupados por pedido,
  // cada um com suas propostas à vista.
  // data_item: a data desejada do próprio item (o SELECT_ITENS devolve a do pedido em data_desejada).
  const sel = SELECT_ITENS.replace('select i.*,', `select i.*, coalesce(i.data_desejada, p.data_desejada) as data_item,
    ${APROVADOR_ATUAL_SQL} (select count(*)::int from cotacoes x where x.item_id = i.id and x.ativo) as propostas,
    (select coalesce(json_agg(json_build_object(
        'id', x.id, 'fornecedor', coalesce(fx.nome, x.fornecedor_nome),
        'canal', (select cc.canal || case when cc.vendedor <> '' then ' · ' || cc.vendedor else '' end from fornecedor_canais cc where cc.id = x.canal_id),
        'unitario', x.unitario, 'frete', x.frete, 'desconto', x.desconto,
        'total', x.unitario * i.quantidade + x.frete - x.desconto,
        'prazo_dias', x.prazo_dias, 'pagamento', x.pagamento, 'validade', x.validade, 'link', x.link,
        'origem', x.origem, 'escolhida', x.escolhida) order by x.id), '[]'::json)
       from cotacoes x left join fornecedores fx on fx.id = x.fornecedor_id
      where x.item_id = i.id and x.ativo) as lista_propostas,
    ${DEVOLUCAO_SQL}`);
  const r = await db.query(`${sel} where ${where} order by i.aguardando_desde, i.pedido_id, i.seq limit 500`);
  res.json(r.rows);
});

async function lerCotacao(q, b) {
  const fornecedorId = idOpcional(b.fornecedor_id, 'Fornecedor');
  let fornecedorNome = texto(b.fornecedor_nome, 'Fornecedor', { max: 140 });
  if (fornecedorId) {
    const f = (await q.query('select nome, ativo from fornecedores where id = $1', [fornecedorId])).rows[0];
    if (!f) throw erro(400, 'Fornecedor não encontrado.');
    if (!f.ativo) throw erro(400, `O fornecedor ${f.nome} está desativado.`);
    fornecedorNome = f.nome;
  }
  if (!fornecedorNome) throw erro(400, 'Escolha o fornecedor da proposta.');
  // Canal de compra: precisa ser um canal ativo do mesmo fornecedor.
  const canalId = idOpcional(b.canal_id, 'Canal de compra');
  if (canalId) {
    const c = (await q.query('select fornecedor_id, ativo from fornecedor_canais where id = $1', [canalId])).rows[0];
    if (!c || c.fornecedor_id !== fornecedorId) throw erro(400, 'O canal escolhido não é deste fornecedor.');
    if (!c.ativo) throw erro(400, 'O canal escolhido está desativado.');
  }
  return {
    fornecedor_id: fornecedorId,
    canal_id: canalId,
    fornecedor_nome: fornecedorNome,
    unitario: decimal(b.unitario, 'Valor unitário'),
    frete: vazio(b.frete) ? 0 : decimal(b.frete, 'Frete'), // em branco = sem frete
    desconto: vazio(b.desconto) ? 0 : decimal(b.desconto, 'Desconto'),
    prazo_dias: inteiro(b.prazo_dias, 'Prazo de entrega (dias)', { min: 0, max: 365, obrigatorio: false }),
    pagamento: texto(b.pagamento, 'Condição de pagamento', { max: 120 }),
    validade: dataISO(b.validade, 'Validade da proposta', { obrigatorio: false }),
    link: url(b.link, 'Link'),
    observacoes: textoLongo(b.observacoes, 'Observações', { max: 1000 }),
  };
}

const COTAVEL = ['NAO_ENVIADO', 'NOVA_COTACAO'];

async function anexar(q, documentoIds, entidade, entidadeId, userId) {
  for (const docId of documentoIds || []) {
    const r = await q.query(
      `update documentos set entidade = $2, entidade_id = $3 where id = $1 and enviado_por = $4 and entidade is null returning id`,
      [id(docId, 'Anexo'), entidade, entidadeId, userId],
    );
    if (!r.rows[0]) throw erro(400, 'Anexo inválido ou já usado. Envie o arquivo de novo.');
  }
}
export { anexar };

rotasPedidos.post('/itens/:id/cotacoes', exigir('suprimentos'), mutacao(async ({ q, user, auditar, avisar }, req) => {
  const it = await buscarOu404(q, 'pedido_itens', id(req.params.id));
  if (!COTAVEL.includes(it.estado)) throw erro(400, 'Este item não está em cotação.');
  const d = await lerCotacao(q, req.body);
  const c = (await q.query(
    `insert into cotacoes (item_id, fornecedor_id, canal_id, fornecedor_nome, unitario, frete, desconto, prazo_dias, pagamento, validade, link, observacoes, criado_por)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) returning *`,
    [it.id, d.fornecedor_id, d.canal_id, d.fornecedor_nome, d.unitario, d.frete, d.desconto, d.prazo_dias, d.pagamento, d.validade, d.link, d.observacoes, user.id],
  )).rows[0];
  await anexar(q, req.body.anexos, 'cotacao', c.id, user.id);
  await auditar('item', it.id, 'Proposta incluída', null, { rotulo: it.nome, fornecedor: d.fornecedor_nome, unitario: d.unitario, frete: d.frete });
  avisar('pedido', it.pedido_id);
  return { status: 201, corpo: c };
}));

rotasPedidos.put('/cotacoes/:id', exigir('suprimentos'), mutacao(async ({ q, auditar, avisar }, req) => {
  const c = await buscarOu404(q, 'cotacoes', id(req.params.id));
  const it = await buscarOu404(q, 'pedido_itens', c.item_id);
  if (!COTAVEL.includes(it.estado)) throw erro(400, 'O item não está mais em cotação.');
  const d = await lerCotacao(q, req.body);
  const novo = await atualizarComVersao(q, 'cotacoes', c.id, versao(req.body.versao), d);
  await auditar('item', it.id, 'Proposta alterada', { ...c, rotulo: it.nome }, novo, texto(req.body.motivo, 'Motivo', { max: 500 }));
  avisar('pedido', it.pedido_id);
  return { corpo: novo };
}));

rotasPedidos.post('/cotacoes/:id/situacao', exigir('suprimentos'), mutacao(async ({ q, auditar, avisar }, req) => {
  const c = await buscarOu404(q, 'cotacoes', id(req.params.id));
  const it = await buscarOu404(q, 'pedido_itens', c.item_id);
  if (!COTAVEL.includes(it.estado)) throw erro(400, 'O item não está mais em cotação.');
  const ativo = req.body.ativo === true;
  const m = motivo(req.body.motivo);
  const novo = await atualizarComVersao(q, 'cotacoes', c.id, versao(req.body.versao), { ativo, escolhida: ativo ? c.escolhida : false });
  await auditar('item', it.id, ativo ? 'Proposta reativada' : 'Proposta descartada', { rotulo: it.nome, fornecedor: c.fornecedor_nome }, null, m);
  avisar('pedido', it.pedido_id);
  return { corpo: novo };
}));

// ---------------- Reaprovação: fornecedor e/ou valor alterado depois de aprovado ----------------
// Antes de comprar, Suprimentos pode trocar o fornecedor ou pedir reajuste do valor.
//  - Total novo acima do aprovado: o item volta para a aprovação comercial (Gerente e depois Diretor), e o
//    aprovador vê o que já estava aprovado e o que mudou.
//  - Total novo igual ou menor (decisão de 09/12/2026): segue aprovado, direto para a compra. O Gerente e o
//    Diretor do centro de custo só recebem o aviso do que mudou.
export function textoReaprovacao(r) {
  if (!r) return '';
  const base = `A compra já tinha sido aprovada com ${r.antes.fornecedor} por ${fmt(r.antes.total)}.`;
  const dif = r.depois.total - r.antes.total;
  const varia = `${dif >= 0 ? '+' : '−'}${fmt(Math.abs(dif))}${r.antes.total > 0 ? `, ${dif >= 0 ? '+' : '−'}${Math.abs((dif / r.antes.total) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` : ''}`;
  if (r.tipo === 'FORNECEDOR') return `${base} Só o fornecedor foi alterado: agora ${r.depois.fornecedor}, pelo mesmo valor.`;
  if (r.tipo === 'REAJUSTE') return `Pedido de reajuste. ${base} Mesmo fornecedor, novo valor ${fmt(r.depois.total)} (${varia}).`;
  return `${base} Fornecedor e valor alterados: agora ${r.depois.fornecedor} por ${fmt(r.depois.total)} (${varia}).`;
}

rotasPedidos.post('/itens/:id/reaprovar', exigir('suprimentos'), mutacao(async (ctx, req) => {
  const { q, user, auditar, avisar } = ctx;
  const it = await buscarOu404(q, 'pedido_itens', id(req.params.id));
  if (it.estado !== 'APROVADO') throw erro(400, 'Só um item aprovado para compra pode ter o fornecedor ou o valor alterado.');
  if ((await q.query(`select 1 from compras where item_id = $1 and situacao <> 'CANCELADO'`, [it.id])).rows[0]) {
    throw erro(400, 'O item já foi comprado. Para trocar de fornecedor, use "Comprar em outro fornecedor" em Acompanhamento.');
  }
  const atual = (await q.query('select * from cotacoes where item_id = $1 and escolhida and ativo', [it.id])).rows[0];
  if (!atual) throw erro(400, 'O item não tem proposta aprovada.');
  const d = await lerCotacao(q, req.body);
  const m = motivo(req.body.motivo);
  const qtd = Number(it.quantidade || 0);
  const total = (c) => Math.round((Number(c.unitario) * qtd + Number(c.frete) - Number(c.desconto)) * 100) / 100;
  const antes = { fornecedor: atual.fornecedor_nome, unitario: Number(atual.unitario), total: total(atual) };
  const depois = { fornecedor: d.fornecedor_nome, unitario: Number(d.unitario), total: total(d) };
  const chave = (s) => String(s || '').trim().toLowerCase();
  const trocouFornecedor = atual.fornecedor_id && d.fornecedor_id ? atual.fornecedor_id !== d.fornecedor_id : chave(atual.fornecedor_nome) !== chave(d.fornecedor_nome);
  const mudouValor = Math.abs(depois.total - antes.total) > 0.009;
  if (!trocouFornecedor && !mudouValor) throw erro(400, 'Nada mudou: informe outro fornecedor ou outro valor.');
  const tipo = trocouFornecedor && mudouValor ? 'FORNECEDOR_E_VALOR' : trocouFornecedor ? 'FORNECEDOR' : 'REAJUSTE';
  await q.query('update cotacoes set escolhida = false, atualizado_em = now(), versao = versao + 1 where id = $1', [atual.id]);
  const nova = (await q.query(
    `insert into cotacoes (item_id, fornecedor_id, canal_id, fornecedor_nome, unitario, frete, desconto, prazo_dias, pagamento, validade, link, observacoes,
       criado_por, escolhida, justificativa)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, true, $14) returning *`,
    [it.id, d.fornecedor_id, d.canal_id, d.fornecedor_nome, d.unitario, d.frete, d.desconto, d.prazo_dias, d.pagamento, d.validade, d.link, d.observacoes, user.id, m],
  )).rows[0];
  await anexar(q, req.body.anexos, 'cotacao', nova.id, user.id);
  const reaprovacao = { tipo, antes, depois, motivo: m, por: user.nome, em: new Date().toISOString() };
  if (depois.total <= antes.total + 0.009) {
    const novo = await atualizarComVersao(q, 'pedido_itens', it.id, versao(req.body.versao), { reaprovacao: null });
    const texto = `${textoReaprovacao(reaprovacao)} Valor igual ou menor que o aprovado: segue para a compra sem nova aprovação.`;
    await registrarDecisao(q, { entidade: 'item', entidadeId: it.id, etapa: 'REAPROVACAO', resultado: 'SEM_APROVACAO', motivo: `${texto} Motivo: ${m}`, usuarioId: user.id });
    await auditar('item', it.id, tipo === 'REAJUSTE' ? 'Valor menor (segue sem nova aprovação)' : 'Fornecedor alterado (segue sem nova aprovação)',
      { rotulo: it.nome, fornecedor: antes.fornecedor, total: antes.total }, { fornecedor: depois.fornecedor, total: depois.total }, m);
    const centro = await centroOu404(q, it.centro_id);
    const pedido = (await q.query('select codigo from pedidos where id = $1', [it.pedido_id])).rows[0];
    await ctx.notificar([centro.gerente_id, centro.diretor_id].filter((x) => x && x !== user.id), {
      titulo: `${pedido?.codigo || 'Pedido'}: ${it.nome} com ${tipo === 'REAJUSTE' ? 'valor menor' : 'outro fornecedor'}, sem nova aprovação`,
      texto: `${texto} Motivo: ${m}`, link: `pedido?id=${it.pedido_id}`, email: false,
    });
    avisar('pedido', it.pedido_id);
    return { corpo: { ...novo, sem_aprovacao: true } };
  }
  const novo = await atualizarComVersao(q, 'pedido_itens', it.id, versao(req.body.versao), {
    estado: 'AGUARDANDO_GESTOR', aguardando_desde: new Date(), lembretes: 0, reaprovacao: JSON.stringify(reaprovacao),
  });
  await registrarDecisao(q, { entidade: 'item', entidadeId: it.id, etapa: 'REAPROVACAO', resultado: 'ENVIADO', motivo: `${textoReaprovacao(reaprovacao)} Motivo: ${m}`, usuarioId: user.id });
  await auditar('item', it.id, tipo === 'REAJUSTE' ? 'Reajuste pedido (volta para aprovação)' : 'Fornecedor alterado depois de aprovado (volta para aprovação)',
    { estado: it.estado, rotulo: it.nome, fornecedor: antes.fornecedor, total: antes.total }, { estado: novo.estado, fornecedor: depois.fornecedor, total: depois.total }, m);
  await avisarItens(ctx, [novo]);
  avisar('pedido', it.pedido_id);
  return { corpo: novo };
}));

// Escolhe a proposta (com justificativa) e envia o item para a aprovação comercial.
rotasPedidos.post('/itens/:id/enviar-aprovacao', exigir('suprimentos'), mutacao(async (ctx, req) => {
  const { q, user, auditar, avisar } = ctx;
  const it = await buscarOu404(q, 'pedido_itens', id(req.params.id));
  if (!COTAVEL.includes(it.estado)) throw erro(400, 'O item não está em cotação.');
  const cot = await buscarOu404(q, 'cotacoes', id(req.body.cotacao_id, 'Proposta'));
  if (cot.item_id !== it.id || !cot.ativo) throw erro(400, 'Proposta inválida para este item.');
  const outras = (await q.query('select count(*)::int as n from cotacoes where item_id = $1 and ativo and id <> $2', [it.id, cot.id])).rows[0].n;
  const justificativa = texto(req.body.justificativa, 'Justificativa da escolha', { max: 500, obrigatorio: outras > 0 });
  if (cot.validade && cot.validade < hojeISO()) throw erro(400, 'A validade desta proposta já passou. Atualize a proposta.');
  await q.query('update cotacoes set escolhida = false, atualizado_em = now() where item_id = $1 and escolhida', [it.id]);
  await q.query('update cotacoes set escolhida = true, justificativa = $2, atualizado_em = now(), versao = versao + 1 where id = $1', [cot.id, justificativa]);
  const novo = await atualizarComVersao(q, 'pedido_itens', it.id, versao(req.body.versao), {
    estado: 'AGUARDANDO_GESTOR', aguardando_desde: new Date(), lembretes: 0, reaprovacao: null,
  });
  await registrarDecisao(q, { entidade: 'item', entidadeId: it.id, etapa: 'COTACAO', resultado: 'ENVIADO', motivo: justificativa, usuarioId: user.id });
  await auditar('item', it.id, 'Cotação enviada para aprovação', { estado: it.estado, rotulo: it.nome },
    { estado: novo.estado, fornecedor: cot.fornecedor_nome, total: Number(cot.unitario) * Number(it.quantidade) + Number(cot.frete) - Number(cot.desconto) }, justificativa);
  await avisarItens(ctx, [novo]);
  avisar('pedido', it.pedido_id);
  return { corpo: novo };
}));
