// Financeiro teste · Documentos simulados (compras, reembolsos, manutenção, estoque, lista prevista), NF-e,
// ativos e depreciação, importação da planilha.
import { Router } from 'express';
import { guardaFin } from '../lib/fin-base.js';
import { obterBanco } from '../db/index.js';
import { mutacao } from '../lib/mutacao.js';
import { id, idOpcional, texto, dataISO, decimal, inteiro, opcao, erro, hojeISO } from '../lib/http.js';
import { cent, reais, contaAnalitica, contaPorCodigo, lancar } from '../lib/financeiro.js';

export const rotasFinIntegracoes = Router();
guardaFin(rotasFinIntegracoes);
const mesValido = (v, campo) => {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(v || ''))) throw erro(400, `${campo}: use AAAA-MM.`);
  return dataISO(`${v}-01`, campo);
};

rotasFinIntegracoes.get('/fin/ativos', async (_req, res) => {
  res.json((await (await obterBanco()).query(`select a.*, k.codigo as conta_codigo, k.nome as conta_nome, p.nome as projeto_nome,
    coalesce((select sum(d.valor) from fin_ativo_depreciacoes d where d.ativo_id = a.id and d.estornada_em is null),0) as depreciado,
    a.valor_aquisicao - coalesce((select sum(d.valor) from fin_ativo_depreciacoes d where d.ativo_id = a.id and d.estornada_em is null),0) as valor_contabil
    from fin_ativos a join fin_contas k on k.id = a.conta_ativo_id left join fin_centros p on p.id = a.projeto_id order by a.id desc`)).rows);
});
// Bens = itens do Inventário marcados como Ativo / Bem permanente ou equipamento de manutenção (os mesmos
// do Painel de ativos). O Financeiro completa valor, data e vida útil dos que vão depreciar.
rotasFinIntegracoes.get('/fin/ativos/inventario', async (_req, res) => {
  res.json((await (await obterBanco()).query(`select e.id, e.codigo, e.nome, e.categoria, e.serie, e.unitario, e.prefixo, e.situacao,
      e.criado_em::date::text as entrada, l.caminho as local_nome,
      a.id as ativo_id, a.codigo as ativo_codigo, a.valor_aquisicao, a.valor_residual, a.vida_util_meses, a.inicio_depreciacao::text as inicio_depreciacao,
      coalesce((select sum(d.valor) from fin_ativo_depreciacoes d where d.ativo_id = a.id and d.estornada_em is null), 0) as depreciado
    from estoque_itens e left join locais l on l.id = e.local_id left join fin_ativos a on a.estoque_item_id = e.id
    where e.ativo and (e.prefixo = 'ATI' or e.manutencao) order by e.nome, e.codigo`)).rows);
});

async function itemDoInventario(q, itemId) {
  const e = (await q.query("select id, nome, codigo from estoque_itens where id = $1 and ativo and (prefixo = 'ATI' or manutencao)", [itemId])).rows[0];
  if (!e) throw erro(400, 'Escolha um bem do Inventário (Ativo / Bem permanente ou equipamento de manutenção).');
  const ja = (await q.query('select codigo from fin_ativos where estoque_item_id = $1', [e.id])).rows[0];
  if (ja) throw erro(409, `${e.codigo} ${e.nome} já tem os dados de depreciação (${ja.codigo}).`);
  return e;
}

// Bem cadastrado só no Financeiro (antes desta regra): liga ao item do Inventário correspondente.
rotasFinIntegracoes.post('/fin/ativos/:id/ligar', mutacao(async ({ q, avisar }, req) => {
  const a = (await q.query('select * from fin_ativos where id = $1 for update', [id(req.params.id)])).rows[0];
  if (!a) throw erro(404, 'Bem não encontrado.');
  if (a.estoque_item_id) throw erro(400, `${a.codigo} já está ligado a um item do Inventário.`);
  const e = await itemDoInventario(q, id(req.body.estoque_item_id, 'Item do Inventário'));
  const novo = (await q.query('update fin_ativos set estoque_item_id = $2, atualizado_em = now(), versao = versao + 1 where id = $1 returning *', [a.id, e.id])).rows[0];
  avisar('fin', a.id);
  return { corpo: novo };
}));

rotasFinIntegracoes.post('/fin/ativos', mutacao(async ({ q, user, avisar }, req) => {
  const b = req.body;
  const item = b.estoque_item_id ? await itemDoInventario(q, id(b.estoque_item_id, 'Item do Inventário')) : null;
  const ativo = await contaAnalitica(q, id(b.conta_ativo_id), ['ATIVO']);
  if (!/^1\.5(?:0)?\./.test(ativo.codigo) || ativo.natureza !== 'D') throw erro(400, 'Escolha uma conta de aquisição de imobilizado.');
  const despesa = await contaAnalitica(q, id(b.conta_despesa_id), ['DESPESA']);
  if (despesa.linha_dre !== 'DA' || despesa.natureza !== 'D') throw erro(400, 'A despesa deve estar classificada como depreciação (DA).');
  const acumulada = await contaAnalitica(q, id(b.conta_acumulada_id), ['ATIVO']);
  if (acumulada.natureza !== 'C') throw erro(400, 'Escolha a conta credora de depreciação acumulada.');
  const valor = cent(decimal(b.valor_aquisicao, 'Valor de aquisição', { min: 0.01 })), residual = cent(decimal(b.valor_residual || 0, 'Valor residual'));
  if (residual >= valor) throw erro(400, 'O valor residual deve ser menor que o valor de aquisição.');
  const data = dataISO(b.data_aquisicao, 'Data de aquisição'), inicio = mesValido(b.mes_inicio, 'Início da depreciação');
  if (inicio.slice(0, 7) < data.slice(0, 7)) throw erro(400, 'A depreciação não pode começar antes do mês da aquisição.');
  const origem = opcao(b.origem_aquisicao, ['TITULO', 'ABERTURA'], 'Origem');
  const tituloId = origem === 'TITULO' ? id(b.titulo_id, 'Título da aquisição') : null;
  if (tituloId) {
    const t = (await q.query('select * from fin_titulos where id = $1 for update', [tituloId])).rows[0];
    if (!t || t.previsto || t.cancelado_em || t.tipo !== 'PAGAR' || t.conta_id !== ativo.id) throw erro(400, 'O título precisa ser uma aquisição confirmada na mesma conta de imobilizado.');
    const usado = (await q.query('select coalesce(sum(valor_aquisicao),0) as valor from fin_ativos where titulo_id = $1', [tituloId])).rows[0].valor;
    if (cent(usado) + valor > cent(t.valor)) throw erro(400, 'O valor dos ativos excede o total da aquisição.');
  }
  const area = idOpcional(b.area_id), projeto = idOpcional(b.projeto_id);
  for (const [cid, tipo] of [[area, 'AREA'], [projeto, 'PROJETO']]) {
    if (cid && !(await q.query('select 1 from fin_centros where id = $1 and tipo = $2 and ativo', [cid, tipo])).rows[0]) throw erro(400, 'Área ou projeto inválido.');
  }
  const a = (await q.query(`insert into fin_ativos (codigo,nome,descricao,data_aquisicao,valor_aquisicao,valor_residual,vida_util_meses,inicio_depreciacao,
    conta_ativo_id,conta_despesa_id,conta_acumulada_id,area_id,projeto_id,origem_aquisicao,titulo_id,criado_por,estoque_item_id)
    values (gen_random_uuid()::text,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) returning *`,
  [item ? `${item.codigo} ${item.nome}`.slice(0, 200) : texto(b.nome, 'Nome do bem', { obrigatorio: true }), texto(b.descricao, 'Descrição', { max: 500 }), data, reais(valor), reais(residual),
    inteiro(b.vida_util_meses, 'Vida útil em meses', { min: 1, max: 600 }), inicio, ativo.id, despesa.id, acumulada.id, area, projeto, origem, tituloId, user.id, item?.id || null])).rows[0];
  a.codigo = `ATI-${String(a.id).padStart(5, '0')}`;
  await q.query('update fin_ativos set codigo = $2 where id = $1', [a.id, a.codigo]);
  if (origem === 'ABERTURA') {
    const pl = await contaPorCodigo(q, '2.9.01');
    await lancar(q, user, { data, evento: 'ATIVO_ABERTURA', origem: 'fin_ativos', origemId: a.id, chave: `ativo-abertura:${a.id}`, historico: `Bem existente: ${a.nome}`,
      linhas: [{ conta_id: ativo.id, debito: valor, area_id: area, projeto_id: projeto }, { conta_id: pl.id, credito: valor }] });
  }
  avisar('fin', a.id); return { status: 201, corpo: a };
}));
rotasFinIntegracoes.post('/fin/ativos/:id/depreciar', mutacao(async ({ q, user, avisar }, req) => {
  const a = (await q.query('select * from fin_ativos where id = $1 for update', [id(req.params.id)])).rows[0];
  if (!a) throw erro(404, 'Bem não encontrado.');
  const data = mesValido(req.body.mes, 'Mês da depreciação');
  if (data > hojeISO()) throw erro(400, 'Não lance depreciação futura.');
  const n = (Number(data.slice(0, 4)) - Number(a.inicio_depreciacao.slice(0, 4))) * 12 + Number(data.slice(5, 7)) - Number(a.inicio_depreciacao.slice(5, 7));
  if (n < 0 || n >= a.vida_util_meses) throw erro(400, 'Mês fora do período de vida útil cadastrado.');
  const anterior = (await q.query('select * from fin_ativo_depreciacoes where ativo_id = $1 and competencia = $2 and estornada_em is null', [a.id, data])).rows[0];
  if (anterior) return { corpo: anterior };
  const base = cent(a.valor_aquisicao) - cent(a.valor_residual);
  const valor = Math.floor(base / a.vida_util_meses) + (n < base % a.vida_util_meses ? 1 : 0);
  if (valor <= 0) throw erro(400, 'Este mês não tem parcela de depreciação em centavos.');
  const d = (await q.query(`insert into fin_ativo_depreciacoes (ativo_id,competencia,valor,chave,criado_por) values ($1,$2,$3,gen_random_uuid()::text,$4) returning *`, [a.id, data, reais(valor), user.id])).rows[0];
  await lancar(q, user, { data, evento: 'DEPRECIACAO', origem: 'fin_ativo_depreciacoes', origemId: d.id, chave: `depreciacao:${d.id}`, historico: `Depreciação: ${a.nome}`,
    linhas: [{ conta_id: a.conta_despesa_id, debito: valor, area_id: a.area_id, projeto_id: a.projeto_id },
      { conta_id: a.conta_acumulada_id, credito: valor, area_id: a.area_id, projeto_id: a.projeto_id }] });
  avisar('fin', a.id); return { status: 201, corpo: d };
}));
