// Financeiro de verdade (docs/financeiro-erp.md, "Como ligar o Financeiro de verdade").
// Liga o que acontece no resto do sistema ao razão do Financeiro, a partir da data de início (fin_real):
//  - compra paga pela Empresa → conta a pagar ao fornecedor (chave compra:ID);
//  - reembolso aprovado → conta a pagar ao colaborador, uma por despesa (chave reembolso:ID:dDESPESA);
//  - pagamento registrado em Contas a pagar ou Reembolsos → baixa no banco escolhido por quem pagou
//    (chave pagamento:ID; trocar o banco depois estorna a baixa e lança outra, pagamento:ID:N). Pagamento
//    sem banco (histórico) não entra no caixa: aparece em Financeiro › Acertos para escolher o banco;
//  - linha da DRE: a que quem paga escolheu (fin_classificacoes); sem escolha, projeto vai para Custos de
//    projetos e área fica "a classificar" (Financeiro › Acertos);
//  - pagamento anulado → estorno da baixa; devolução do fornecedor depois de pago e estorno de reembolso
//    recebido → entrada no banco que desfaz a despesa.
// Fornecedores, colaboradores, áreas e projetos ganham um cadastro ligado (fin_pessoas e fin_centros com
// *_ref) na primeira vez em que são usados; nome e situação continuam vindo do cadastro real.
//
// Os gatilhos da migração 049 anotam em fin_sync_pendentes o que mudou; toda gravação (mutacao.js)
// chama sincronizarPendentes no fim da mesma transação. Erro de um pagamento da própria gravação
// impede a gravação; qualquer outro erro vira pendência, mostrada em Financeiro › Acertos, com "Tentar de novo".
import { erro, hojeISO } from './http.js';
import {
  cent, reais, contaPorCodigo, lancar, lancarTitulo, estornarLancamento, chaveTitulo, codificar, dividir,
  registrarBaixa, estornarBaixa, LIQUIDADO_SQL, lancarAbertura,
} from './financeiro.js';
import { valorEmpresaSql } from './despesas.js';

export const CONTA_PROJETO = '4.10.01';
export const CONTA_A_CLASSIFICAR = '4.99.01';
// Custo de HH (Engenharia): o fechamento mensal lança nelas (src/lib/engenharia-hh.js); ninguém escolhe à mão.
export const CONTA_HH_CUSTO = { codigo: '4.10.04', nome: 'Mão de obra de projetos (HH)' };
export const CONTA_HH_REDUTORA = { codigo: '4.21.10', nome: '(-) Mão de obra apropriada a projetos (HH)' };
// Formas de pagamento das telas Contas a pagar e Reembolsos (LEGADO = pagamentos importados do histórico).
export const FORMAS_REAIS = ['PIX', 'BOLETO', 'TRANSFERENCIA', 'CARTAO', 'DINHEIRO', 'LEGADO'];
export const NOME_FORMA = { PIX: 'Pix', BOLETO: 'Boleto', TRANSFERENCIA: 'Transferência', CARTAO: 'Cartão', DINHEIRO: 'Dinheiro', LEGADO: 'Histórico importado' };
// Formas que uma conta bancária pode aceitar (fin_contas_bancarias.formas).
export const FORMAS_BANCO = ['PIX', 'BOLETO', 'TRANSFERENCIA', 'CARTAO', 'DINHEIRO'];
// Início do Financeiro real enquanto ele não foi ligado (Acertos já lista os pagamentos sem banco desde aí).
export const INICIO_PADRAO = '2026-01-01';
// Linhas que quem paga pode escolher para uma compra ou despesa de reembolso: despesas, custos e bens
// (imobilizado), menos a própria "a classificar".
export const LINHAS_DRE_SQL = `k.analitica and k.ativo and k.codigo not in ('${CONTA_A_CLASSIFICAR}', '${CONTA_HH_CUSTO.codigo}', '${CONTA_HH_REDUTORA.codigo}') and (k.tipo in ('DESPESA', 'CUSTO') or k.codigo like '1.50.%')`;

export async function linhaDreValida(q, contaId, rotulo = 'Linha da DRE') {
  const k = (await q.query(`select k.id, k.codigo, k.nome from fin_contas k where k.id = $1 and ${LINHAS_DRE_SQL}`, [contaId])).rows[0];
  if (!k) throw erro(400, `${rotulo}: escolha uma despesa, um custo ou um bem ativo do plano de contas.`);
  return k;
}

// Guarda a linha da DRE escolhida por quem paga (origem 'compra' ou 'despesa'). O gatilho refaz a conta a pagar.
export async function classificar(q, user, origem, origemId, contaId) {
  await q.query(`insert into fin_classificacoes (origem, origem_id, conta_id, definido_por) values ($1, $2, $3, $4)
    on conflict (origem, origem_id) do update set conta_id = excluded.conta_id, definido_por = excluded.definido_por, definido_em = now()
    where fin_classificacoes.conta_id <> excluded.conta_id`, [origem, origemId, contaId, user?.id || null]);
}

// Banco do pagamento: obrigatório quando o Financeiro tem contas bancárias ativas; precisa aceitar a forma.
export async function bancoDoPagamento(q, contaId, forma) {
  if (!contaId) {
    if ((await q.query('select 1 from fin_contas_bancarias where ativo limit 1')).rows[0]) throw erro(400, 'Escolha o banco de onde saiu o dinheiro.');
    return null;
  }
  const b = (await q.query('select nome, ativo, formas from fin_contas_bancarias where id = $1', [contaId])).rows[0];
  if (!b) throw erro(400, 'Banco não encontrado.');
  if (!b.ativo) throw erro(400, `${b.nome} está desativado: escolha outro banco.`);
  if (forma !== 'LEGADO' && !(b.formas || []).includes(forma)) {
    throw erro(400, `${b.nome} não aceita ${NOME_FORMA[forma] || forma}. Escolha outro banco ou outra forma (as formas de cada banco ficam em Financeiro › Caixa e bancos).`);
  }
  return contaId;
}

export async function finReal(q) {
  return (await q.query('select inicio::text as inicio, ativado_em from fin_real')).rows[0] || null;
}

const iso = (d) => (d ? String(d instanceof Date ? d.toISOString() : d).slice(0, 10) : null);
const digitos = (s) => { const d = String(s || '').replace(/\D/g, ''); return d.length === 11 || d.length === 14 ? d : ''; };

// Dentro de uma requisição o banco roda com as áreas da pessoa (RLS). A sincronização grava nas tabelas
// do Financeiro mesmo quando quem gravou é de Suprimentos: só durante ela, a área financeiro é somada.
async function comAreaFinanceiro(q, fn) {
  const atual = (await q.query("select current_setting('app.areas', true) as a")).rows[0].a;
  if (!atual && atual !== '') return fn(); // fora de requisição: acesso do sistema
  await q.query("select set_config('app.areas', $1, true)", [[...new Set([...atual.split(',').filter(Boolean), 'financeiro'])].join(',')]);
  try {
    return await fn();
  } finally {
    await q.query("select set_config('app.areas', $1, true)", [atual]).catch(() => {});
  }
}

// ---------------- Cadastros ligados ----------------
const nomeCentro = (c) => (c.codigo ? `${c.codigo} ${c.nome}` : c.nome).slice(0, 120);

async function nomeLivreCentro(q, tipo, nome, refId, excetoId = null) {
  const usado = (await q.query('select 1 from fin_centros where tipo = $1 and lower(nome) = lower($2) and id is distinct from $3', [tipo, nome, excetoId])).rows[0];
  return usado ? `${nome.slice(0, 110)} (${refId})` : nome;
}

export async function centroLigado(q, centroId) {
  const ja = (await q.query('select * from fin_centros where centro_ref = $1', [centroId])).rows[0];
  if (ja) return ja;
  const c = (await q.query('select * from centros_custo where id = $1', [centroId])).rows[0];
  if (!c) throw erro(400, `Centro de custo ${centroId} não encontrado.`);
  const tipo = c.tipo === 'PROJETO' ? 'PROJETO' : 'AREA';
  // Área ou projeto já cadastrado no Financeiro com o mesmo nome: passa a ser este (nada é duplicado).
  const mesmo = (await q.query(`select * from fin_centros where centro_ref is null and tipo = $1 and lower(nome) in (lower($2), lower($3))
    order by (lower(nome) = lower($2)) desc, id limit 1`, [tipo, nomeCentro(c), c.nome])).rows[0];
  if (mesmo) return (await q.query('update fin_centros set centro_ref = $2, atualizado_em = now(), versao = versao + 1 where id = $1 returning *', [mesmo.id, c.id])).rows[0];
  return (await q.query('insert into fin_centros (tipo, nome, ativo, centro_ref) values ($1, $2, $3, $4) returning *',
    [tipo, await nomeLivreCentro(q, tipo, nomeCentro(c), c.id), c.ativo, c.id])).rows[0];
}

async function atualizarCentro(q, centroId) {
  const ja = (await q.query('select * from fin_centros where centro_ref = $1', [centroId])).rows[0];
  const c = (await q.query('select * from centros_custo where id = $1', [centroId])).rows[0];
  if (!ja || !c) return;
  const nome = await nomeLivreCentro(q, ja.tipo, nomeCentro(c), c.id, ja.id);
  if (nome !== ja.nome || c.ativo !== ja.ativo) {
    await q.query('update fin_centros set nome = $2, ativo = $3, atualizado_em = now(), versao = versao + 1 where id = $1', [ja.id, nome, c.ativo]);
  }
}

export async function fornecedorLigado(q, fornecedorId) {
  const ja = (await q.query('select id from fin_pessoas where fornecedor_ref = $1', [fornecedorId])).rows[0];
  if (ja) return ja.id;
  const f = (await q.query('select * from fornecedores where id = $1', [fornecedorId])).rows[0];
  if (!f) throw erro(400, `Fornecedor ${fornecedorId} não encontrado.`);
  // Já cadastrado no Financeiro (mesmo CNPJ/CPF ou, sem documento, mesmo nome): passa a ser este.
  const doc = digitos(f.documento);
  const mesmo = (await q.query(`select id from fin_pessoas where tipo = 'FORNECEDOR' and fornecedor_ref is null and usuario_ref is null
      and (($1 <> '' and documento = $1) or (($1 = '' or documento = '') and lower(nome) = lower($2)))
    order by ($1 <> '' and documento = $1) desc, id limit 1`, [doc, f.nome])).rows[0];
  if (mesmo) {
    await q.query('update fin_pessoas set fornecedor_ref = $2, atualizado_em = now(), versao = versao + 1 where id = $1', [mesmo.id, f.id]);
    return mesmo.id;
  }
  return (await q.query(`insert into fin_pessoas (tipo, nome, documento, email, telefone, fornecedor_ref)
    values ('FORNECEDOR', $1, $2, $3, $4, $5) returning id`, [f.nome.slice(0, 160), digitos(f.documento), f.email.slice(0, 160), f.telefone.slice(0, 40), f.id])).rows[0].id;
}

// Compra sem fornecedor cadastrado (só o nome): usa o cadastro de mesmo nome, se houver.
async function fornecedorDaCompra(q, co) {
  if (co.fornecedor_id) return fornecedorLigado(q, co.fornecedor_id);
  const nome = String(co.fornecedor_nome || '').trim().slice(0, 160) || 'Fornecedor não informado';
  const real = (await q.query('select id from fornecedores where lower(nome) = lower($1)', [nome])).rows[0];
  if (real) return fornecedorLigado(q, real.id);
  const ja = (await q.query(`select id from fin_pessoas where tipo = 'FORNECEDOR' and fornecedor_ref is null and lower(nome) = lower($1) order by id limit 1`, [nome])).rows[0];
  if (ja) return ja.id;
  return (await q.query(`insert into fin_pessoas (tipo, nome) values ('FORNECEDOR', $1) returning id`, [nome])).rows[0].id;
}

async function atualizarFornecedor(q, fornecedorId) {
  const ja = (await q.query('select id from fin_pessoas where fornecedor_ref = $1', [fornecedorId])).rows[0];
  const f = (await q.query('select * from fornecedores where id = $1', [fornecedorId])).rows[0];
  if (!ja || !f) return;
  await q.query(`update fin_pessoas set nome = $2, documento = $3, email = $4, telefone = $5, atualizado_em = now(), versao = versao + 1
    where id = $1 and (nome, documento, email, telefone) is distinct from ($2, $3, $4, $5)`,
  [ja.id, f.nome.slice(0, 160), digitos(f.documento), f.email.slice(0, 160), f.telefone.slice(0, 40)]);
}

export async function colaboradorLigado(q, usuarioId) {
  const ja = (await q.query('select id from fin_pessoas where usuario_ref = $1', [usuarioId])).rows[0];
  if (ja) return ja.id;
  const u = (await q.query('select nome, email from usuarios where id = $1', [usuarioId])).rows[0];
  if (!u) throw erro(400, `Usuário ${usuarioId} não encontrado.`);
  // Já cadastrado no Financeiro como colaborador (mesmo e-mail ou mesmo nome): passa a ser este.
  const mesmo = (await q.query(`select id from fin_pessoas where tipo = 'COLABORADOR' and usuario_ref is null and fornecedor_ref is null
      and ((email <> '' and lower(email) = lower($1)) or lower(nome) = lower($2)) order by (lower(email) = lower($1)) desc, id limit 1`, [u.email, u.nome])).rows[0];
  if (mesmo) {
    await q.query('update fin_pessoas set usuario_ref = $2, atualizado_em = now(), versao = versao + 1 where id = $1', [mesmo.id, usuarioId]);
    return mesmo.id;
  }
  const b = (await q.query('select banco, pix from dados_bancarios where usuario_id = $1', [usuarioId])).rows[0] || {};
  return (await q.query(`insert into fin_pessoas (tipo, nome, email, banco, pix, usuario_ref) values ('COLABORADOR', $1, $2, $3, $4, $5) returning id`,
    [u.nome.slice(0, 160), u.email.slice(0, 160), String(b.banco || '').slice(0, 60), String(b.pix || '').slice(0, 120), usuarioId])).rows[0].id;
}

async function atualizarColaborador(q, usuarioId) {
  const ja = (await q.query('select * from fin_pessoas where usuario_ref = $1', [usuarioId])).rows[0];
  const u = (await q.query('select nome, email from usuarios where id = $1', [usuarioId])).rows[0];
  if (!ja || !u) return;
  const b = (await q.query('select banco, pix from dados_bancarios where usuario_id = $1', [usuarioId])).rows[0] || {};
  await q.query(`update fin_pessoas set nome = $2, email = $3, banco = $4, pix = $5, atualizado_em = now(), versao = versao + 1
    where id = $1 and (nome, email, banco, pix) is distinct from ($2, $3, $4, $5)`,
  [ja.id, u.nome.slice(0, 160), u.email.slice(0, 160), String(b.banco || ja.banco).slice(0, 60), String(b.pix || ja.pix).slice(0, 120)]);
}

// ---------------- Linha da DRE (conta do plano) ----------------
// A que quem paga escolheu (fin_classificacoes). Sem escolha: projeto vai para Custos de projetos;
// área fica "a classificar" (aparece em Acertos e na DRE até alguém escolher).
async function contaClassificada(ctx, origem, origemId, centroTipo) {
  const { q } = ctx;
  const k = (await q.query(`select k.* from fin_classificacoes c join fin_contas k on k.id = c.conta_id
    where c.origem = $1 and c.origem_id = $2 and k.ativo and k.analitica`, [origem, origemId])).rows[0];
  if (k) return k;
  return contaPorCodigo(q, centroTipo === 'PROJETO' ? CONTA_PROJETO : CONTA_A_CLASSIFICAR);
}

// ---------------- Títulos ----------------
const liquidadoDe = async (q, tituloId) => cent((await q.query(`select ${LIQUIDADO_SQL('t')} as v from fin_titulos t where t.id = $1`, [tituloId])).rows[0].v);
const contarLancamentos = async (q, tituloId) => (await q.query(`select count(*)::int as n from fin_lancamentos where origem = 'fin_titulos' and origem_id = $1
  and evento = 'TITULO_PAGAR'`, [tituloId])).rows[0].n;

async function gravarRateio(q, tituloId, valor, a) {
  await q.query('delete from fin_titulo_rateios where titulo_id = $1', [tituloId]);
  await q.query('insert into fin_titulo_rateios (titulo_id, area_id, projeto_id, valor) values ($1, $2, $3, $4)', [tituloId, a.area_id, a.projeto_id, reais(valor)]);
}

// Deixa o título da chave como a origem manda. a: { chave, origem, origemId, fornecedor_id | colaborador_id,
// descricao, documento, competencia, vencimento, valor (centavos; ≤ 0 = não deve existir), conta, area_id,
// projeto_id, motivo }. O valor nunca fica abaixo do que já foi pago (o excedente é tratado por quem chama).
async function garantirTitulo(ctx, a) {
  const { q, user } = ctx;
  const t = (await q.query('select * from fin_titulos where chave = $1 for update', [a.chave])).rows[0];
  if (!t) {
    if (a.valor <= 0) return null;
    const novo = (await q.query(
      `insert into fin_titulos (codigo, tipo, fornecedor_id, colaborador_id, descricao, documento, emissao, competencia, vencimento, valor,
         conta_id, conta_origem_id, origem, origem_id, chave, criado_por)
       values ('?', 'PAGAR', $1, $2, $3, $4, $5, $5, $6, $7, $8, $8, $9, $10, $11, $12) returning *`,
      [a.fornecedor_id || null, a.colaborador_id || null, a.descricao.slice(0, 200), (a.documento || '').slice(0, 60), a.competencia, a.vencimento,
        reais(a.valor), a.conta.id, a.origem, a.origemId, a.chave, user?.id || null],
    )).rows[0];
    novo.codigo = await codificar(q, 'fin_titulos', novo.id, 'PAG');
    await gravarRateio(q, novo.id, a.valor, a);
    await lancarTitulo(q, user, novo);
    return novo;
  }
  const liquidado = await liquidadoDe(q, t.id);
  const valor = Math.max(a.valor, liquidado);
  if (valor <= 0) {
    if (!t.cancelado_em) {
      await q.query(`update fin_titulos set cancelado_em = now(), motivo_cancelamento = $2, atualizado_em = now(), versao = versao + 1 where id = $1`, [t.id, a.motivo]);
      await estornarLancamento(q, user, await chaveTitulo(q, t.id), { historico: `Cancelamento do ${t.codigo}: ${a.motivo}` });
    }
    return null;
  }
  // A linha vem sempre da escolha de quem paga (Reclassificar também grava em fin_classificacoes).
  const conta = a.conta.id;
  // Depois de pago, o favorecido do título não muda (o pagamento já saiu para ele).
  const fav = liquidado > 0 ? { fornecedor_id: t.fornecedor_id, colaborador_id: t.colaborador_id } : { fornecedor_id: a.fornecedor_id || null, colaborador_id: a.colaborador_id || null };
  const rateio = (await q.query('select area_id, projeto_id, valor from fin_titulo_rateios where titulo_id = $1', [t.id])).rows;
  const mudouRateio = rateio.length !== 1 || rateio[0].area_id !== (a.area_id || null) || rateio[0].projeto_id !== (a.projeto_id || null);
  const reabrir = Boolean(t.cancelado_em);
  const relancar = reabrir || mudouRateio || cent(t.valor) !== valor || t.conta_id !== conta || iso(t.competencia) !== a.competencia
    || (t.fornecedor_id || null) !== fav.fornecedor_id || (t.colaborador_id || null) !== fav.colaborador_id;
  const simples = t.descricao !== a.descricao.slice(0, 200) || iso(t.vencimento) !== a.vencimento || t.conta_origem_id !== a.conta.id;
  if (!relancar && !simples) return t;
  if (relancar && !reabrir) {
    await estornarLancamento(q, user, await chaveTitulo(q, t.id), { data: iso(t.competencia), historico: `Atualização do ${t.codigo} pela origem` });
  }
  const novo = (await q.query(
    `update fin_titulos set fornecedor_id = $2, colaborador_id = $3, descricao = $4, competencia = $5, emissao = least(emissao, $5::date), vencimento = $6,
       valor = $7, conta_id = $8, conta_origem_id = $9, cancelado_em = null, motivo_cancelamento = '', atualizado_em = now(), versao = versao + 1
     where id = $1 returning *`,
    [t.id, fav.fornecedor_id, fav.colaborador_id, a.descricao.slice(0, 200), a.competencia, a.vencimento, reais(valor), conta, a.conta.id],
  )).rows[0];
  if (relancar) {
    await gravarRateio(q, t.id, valor, a);
    await lancarTitulo(q, user, novo, `titulo:${t.id}:r${await contarLancamentos(q, t.id)}`);
  }
  return novo;
}

// Banco da última baixa válida dos títulos (para onde volta o dinheiro de uma devolução ou estorno).
async function bancoDosTitulos(q, ids) {
  return (await q.query(`select b.conta_bancaria_id from fin_baixas b join fin_baixa_itens bi on bi.baixa_id = b.id
    where bi.titulo_id = any($1::int[]) and b.estornada_em is null order by b.data desc, b.id desc limit 1`, [ids])).rows[0]?.conta_bancaria_id || null;
}

// Entrada no banco que desfaz uma despesa já paga (devolução do fornecedor, estorno de reembolso).
// Mantém um movimento só por prefixo, com o valor pedido: se o valor muda, estorna e lança de novo.
// creditos: [{ conta_id, area_id, projeto_id, peso }].
async function ajustarEntrada(ctx, { prefixo, valor, data, banco, creditos, descricao }) {
  const { q, user } = ctx;
  const ativo = (await q.query(`select m.* from fin_movimentos m where m.chave like $1 || ':%'
    and not exists (select 1 from fin_movimentos e where e.estorno_de = m.id) order by m.id desc limit 1`, [prefixo])).rows[0];
  if (ativo && cent(ativo.valor) === valor && iso(ativo.data) === data) return;
  if (!ativo && valor <= 0) return;
  if (ativo) {
    await q.query(`insert into fin_movimentos (conta_bancaria_id, data, valor, tipo, descricao, conta_id, estorno_de, criado_por) values ($1, $2, $3, 'ESTORNO', $4, $5, $6, $7)`,
      [ativo.conta_bancaria_id, iso(ativo.data), reais(-cent(ativo.valor)), `Estorno: ${ativo.descricao}`.slice(0, 300), ativo.conta_id, ativo.id, user?.id || null]);
    await estornarLancamento(q, user, `movimento:${ativo.id}`, { data: iso(ativo.data), historico: `Estorno: ${ativo.descricao}` });
  }
  if (valor <= 0) return;
  if (!banco) throw erro(400, `${descricao}: não achei a conta bancária do pagamento para registrar a entrada.`);
  const b = (await q.query('select * from fin_contas_bancarias where id = $1', [banco])).rows[0];
  const n = (await q.query('select count(*)::int as n from fin_movimentos where chave like $1 || \':%\'', [prefixo])).rows[0].n + 1;
  const m = (await q.query(`insert into fin_movimentos (conta_bancaria_id, data, valor, tipo, descricao, conta_id, area_id, projeto_id, chave, criado_por)
    values ($1, $2, $3, 'AVULSO', $4, $5, $6, $7, $8, $9) returning *`,
  [b.id, data, reais(valor), descricao.slice(0, 300), creditos[0].conta_id, creditos[0].area_id || null, creditos[0].projeto_id || null, `${prefixo}:${n}`, user?.id || null])).rows[0];
  const partes = dividir(valor, creditos.map((c) => c.peso || 1));
  await lancar(q, user, {
    data, evento: 'AVULSO', origem: 'fin_movimentos', origemId: m.id, chave: `movimento:${m.id}`, historico: descricao.slice(0, 300),
    linhas: [{ conta_id: b.conta_contabil_id, conta_bancaria_id: b.id, debito: valor },
      ...creditos.map((c, i) => ({ conta_id: c.conta_id, area_id: c.area_id, projeto_id: c.projeto_id, credito: partes[i] }))],
  });
}

const rateioDe = async (q, tituloId) => (await q.query('select area_id, projeto_id from fin_titulo_rateios where titulo_id = $1 order by id limit 1', [tituloId])).rows[0] || {};

// Pagamentos de antes do início (ou sem data, do histórico) não entram no caixa: descontam o valor em aberto.
async function pagosAntes(ctx, campo, origemId) {
  return cent((await ctx.q.query(`select coalesce(sum(valor), 0) as v from pagamentos where ${campo} = $1 and not anulado and (data is null or data < $2)`,
    [origemId, ctx.real.inicio])).rows[0].v);
}

// ---------------- Compra ----------------
export async function sincronizarCompra(ctx, compraId) {
  const { q } = ctx;
  const co = (await q.query(`select co.*, i.nome as item_nome, i.categoria, i.centro_id, p.codigo as pedido_codigo, c.tipo as centro_tipo,
      ${valorEmpresaSql('co')} as empresa, co.criado_em::date::text as criado_dia,
      (select coalesce(sum(d.valor), 0) from devolucoes_fornecedor d where d.compra_id = co.id) as devolvido,
      (select max(d.data)::text from devolucoes_fornecedor d where d.compra_id = co.id) as devolvido_em
    from compras co join pedido_itens i on i.id = co.item_id join pedidos p on p.id = i.pedido_id join centros_custo c on c.id = i.centro_id
    where co.id = $1`, [compraId])).rows[0];
  if (!co) return;
  const chave = `compra:${co.id}`;
  const existe = (await q.query('select id from fin_titulos where chave = $1', [chave])).rows[0];
  const competencia = iso(co.data_compra) || co.criado_dia;
  const devolvido = co.quem_paga === 'EMPRESA' ? cent(co.devolvido) : 0;
  const cancelada = co.situacao === 'CANCELADO';
  const alvo = (cancelada ? 0 : cent(co.empresa)) - devolvido - await pagosAntes(ctx, 'compra_id', co.id);
  if (!existe && alvo <= 0) return;
  const centro = await centroLigado(q, co.centro_id);
  const t = await garantirTitulo(ctx, {
    chave, origem: 'COMPRA', origemId: co.id, fornecedor_id: await fornecedorDaCompra(q, co),
    descricao: `${co.pedido_codigo} ${co.item_nome}`, documento: co.pedido_codigo, competencia, vencimento: iso(co.vencimento) || competencia,
    valor: alvo, conta: await contaClassificada(ctx, 'compra', co.id, co.centro_tipo),
    area_id: centro.tipo === 'AREA' ? centro.id : null, projeto_id: centro.tipo === 'PROJETO' ? centro.id : null,
    motivo: cancelada ? 'Compra cancelada' : 'Nada a pagar pela Empresa',
  });
  // Devolução do fornecedor depois de pago: o dinheiro volta para o banco e desfaz parte da despesa.
  if (!t) return;
  const liquidado = await liquidadoDe(q, t.id);
  const excesso = Math.min(devolvido, Math.max(0, liquidado - Math.max(alvo, 0)));
  const r = await rateioDe(q, t.id);
  await ajustarEntrada(ctx, {
    prefixo: `devolucao-compra:${co.id}`, valor: excesso, data: co.devolvido_em || hojeISO(), banco: await bancoDosTitulos(q, [t.id]),
    creditos: [{ conta_id: t.conta_id, area_id: r.area_id, projeto_id: r.projeto_id }], descricao: `Devolução do fornecedor: ${t.codigo} ${t.descricao}`,
  });
}

// ---------------- Reembolso ----------------
export async function sincronizarReembolso(ctx, reembolsoId) {
  const { q } = ctx;
  const r = (await q.query(`select r.*, c.tipo as centro_tipo, u.nome as favorecido_nome, r.criado_em::date::text as criado_dia,
      (select max(d.data)::date::text from decisoes d where d.entidade = 'reembolso' and d.entidade_id = r.id and d.resultado = 'APROVADO') as aprovado_em,
      case when r.compra_id is not null and not r.despesa_extra
        then (select coalesce(sum(d.valor), 0) from devolucoes_fornecedor d where d.compra_id = r.compra_id) else 0 end as devolvido
    from reembolsos r join centros_custo c on c.id = r.centro_id join usuarios u on u.id = r.favorecido_id where r.id = $1`, [reembolsoId])).rows[0];
  if (!r) return;
  const existentes = (await q.query("select * from fin_titulos where chave like $1 order by id", [`reembolso:${r.id}:%`])).rows;
  const elegivel = ['APROVADO', 'PAGO'].includes(r.estado);
  // Uma conta a pagar por despesa: cada uma tem a sua linha da DRE, escolhida por quem paga.
  const lista = (await q.query('select id, data::text as data, descricao, valor from reembolso_despesas where reembolso_id = $1 order by id', [r.id])).rows
    .map((d) => ({ id: d.id, chave: `d${d.id}`, descricao: d.descricao, total: cent(d.valor), competencia: d.data }));
  const total = lista.reduce((s, g) => s + g.total, 0);
  const alvo = elegivel ? total - cent(r.devolvido) - await pagosAntes(ctx, 'reembolso_id', r.id) : 0;
  if (!existentes.length && alvo <= 0) return;
  const partes = alvo > 0 && total > 0 ? dividir(alvo, lista.map((g) => g.total)) : lista.map(() => 0);
  const centro = await centroLigado(q, r.centro_id);
  const colaborador = await colaboradorLigado(q, r.favorecido_id);
  const motivo = { CANCELADO: 'Reembolso cancelado', RECUSADO: 'Reembolso recusado', CORRECAO: 'Reembolso voltou para correção', AGUARDANDO_APROVACAO: 'Reembolso voltou para aprovação' }[r.estado] || 'Nada a pagar';
  const base = {
    origem: 'REEMBOLSO', origemId: r.id, colaborador_id: colaborador, documento: r.codigo, motivo,
    area_id: centro.tipo === 'AREA' ? centro.id : null, projeto_id: centro.tipo === 'PROJETO' ? centro.id : null,
  };
  const titulos = [];
  const usadas = new Set();
  for (const [i, g] of lista.entries()) {
    const chave = `reembolso:${r.id}:${g.chave}`;
    usadas.add(chave);
    const competencia = g.competencia || r.criado_dia;
    const t = await garantirTitulo(ctx, {
      ...base, chave, valor: partes[i], competencia, vencimento: r.aprovado_em || competencia,
      descricao: `${r.codigo} Reembolso a ${r.favorecido_nome}${lista.length > 1 ? `: ${g.descricao}` : ''}`,
      conta: await contaClassificada(ctx, 'despesa', g.id, r.centro_tipo),
    });
    if (t) titulos.push(t);
  }
  // Despesa que saiu do reembolso: a conta dela fica só com o que já foi pago (ou é cancelada).
  for (const t of existentes.filter((x) => !usadas.has(x.chave))) {
    const k = (await q.query('select * from fin_contas where id = $1', [t.conta_id])).rows[0];
    const x = await garantirTitulo(ctx, { ...base, chave: t.chave, valor: 0, competencia: iso(t.competencia), vencimento: iso(t.vencimento), descricao: t.descricao, conta: k });
    if (x) titulos.push(x);
  }
  // Estorno recebido (reembolso pago e depois cancelado): o dinheiro volta e desfaz a despesa.
  if (!titulos.length) return;
  const pesos = [];
  for (const t of titulos) pesos.push({ t, liq: await liquidadoDe(q, t.id), r: await rateioDe(q, t.id) });
  const comPeso = pesos.filter((p) => p.liq > 0);
  const recebido = r.estorno_recebido_em && iso(r.estorno_recebido_em) >= ctx.real.inicio ? cent(r.estorno_valor) : 0;
  await ajustarEntrada(ctx, {
    prefixo: `estorno-reembolso:${r.id}`, valor: comPeso.length ? recebido : 0, data: iso(r.estorno_recebido_em) || hojeISO(),
    banco: await bancoDosTitulos(q, titulos.map((t) => t.id)),
    creditos: comPeso.map((p) => ({ conta_id: p.t.conta_id, area_id: p.r.area_id, projeto_id: p.r.projeto_id, peso: p.liq })),
    descricao: `Estorno do reembolso ${r.codigo} devolvido por ${r.favorecido_nome}`,
  });
}

// ---------------- Pagamento ----------------
const titulosDaOrigem = async (q, pg) => (await q.query(
  'select * from fin_titulos where cancelado_em is null and (chave = $1 or chave like $2) order by id',
  [pg.compra_id ? `compra:${pg.compra_id}` : '-', pg.reembolso_id ? `reembolso:${pg.reembolso_id}:%` : '-'],
)).rows;

async function sincronizarOrigem(ctx, pg) {
  if (pg.compra_id) await sincronizarCompra(ctx, pg.compra_id);
  else if (pg.reembolso_id) await sincronizarReembolso(ctx, pg.reembolso_id);
}

export async function sincronizarPagamento(ctx, pagamentoId) {
  const { q, user } = ctx;
  const pg = (await q.query('select *, data::text as dia from pagamentos where id = $1', [pagamentoId])).rows[0];
  if (!pg) return;
  const baixas = (await q.query('select * from fin_baixas where chave = $1 or chave like $2 order by id', [`pagamento:${pg.id}`, `pagamento:${pg.id}:%`])).rows;
  const vigente = baixas.find((b) => !b.estornada_em);
  if (pg.anulado) {
    if (vigente) {
      const hoje = hojeISO();
      await estornarBaixa(q, user, vigente.id, { motivo: `Pagamento anulado${pg.motivo_anulacao ? `: ${pg.motivo_anulacao}` : ''}`.slice(0, 500), data: hoje > iso(vigente.data) ? hoje : iso(vigente.data) });
      await sincronizarOrigem(ctx, pg);
    }
    return;
  }
  if (!pg.dia || pg.dia < ctx.real.inicio) return;
  if (vigente && vigente.conta_bancaria_id === pg.conta_bancaria_id && iso(vigente.data) === pg.dia && cent(vigente.valor) === cent(pg.valor)) return;
  // Banco, data ou valor corrigidos: a baixa anterior é estornada na data dela e outra é lançada.
  if (vigente) await estornarBaixa(q, user, vigente.id, { motivo: 'Pagamento corrigido (banco, data ou valor).', data: iso(vigente.data) });
  // Sem banco (histórico de antes da virada): espera em Financeiro › Acertos.
  if (!pg.conta_bancaria_id) return;
  await sincronizarOrigem(ctx, pg);
  const titulos = await titulosDaOrigem(q, pg);
  const origem = pg.compra_id ? 'compra' : 'reembolso';
  if (!titulos.length) {
    const pend = (await q.query('select erro from fin_sync_pendentes where entidade = $1 and registro_id = $2', [origem, pg.compra_id || pg.reembolso_id])).rows[0];
    throw erro(400, `O pagamento não entrou no Financeiro: ${origem === 'compra' ? 'a compra' : 'o reembolso'} não tem conta a pagar lá${pend?.erro ? ` (${pend.erro})` : ''}.`);
  }
  const conta = pg.conta_bancaria_id;
  let resta = cent(pg.valor);
  const itens = [];
  for (const t of titulos) {
    const saldo = cent(t.valor) - await liquidadoDe(q, t.id);
    const parte = Math.min(saldo, resta);
    if (parte > 0) { itens.push({ titulo_id: t.id, principal: reais(parte) }); resta -= parte; }
  }
  if (resta > 0) throw erro(400, `O pagamento (${reais(cent(pg.valor))}) passa do que está em aberto no Financeiro para ${origem === 'compra' ? 'esta compra' : 'este reembolso'}.`);
  await registrarBaixa({ q, user, avisar: ctx.avisar }, {
    sentido: 'PAGAMENTO', conta_bancaria_id: conta, data: pg.dia, itens,
    observacao: `Pagamento registrado em ${origem === 'compra' ? 'Contas a pagar' : 'Reembolsos'} (${NOME_FORMA[pg.forma] || pg.forma}).`,
  }, { real: true, chave: baixas.length ? `pagamento:${pg.id}:${baixas.length + 1}` : `pagamento:${pg.id}`, comprovanteLegadoId: pg.comprovante_id, descricao: titulos[0].descricao });
}

// ---------------- Fila ----------------
const ORDEM = { centro: 1, fornecedor: 1, usuario: 1, item: 2, compra: 3, reembolso: 4, pagamento: 5 };

async function processar(ctx, p) {
  const { q } = ctx;
  switch (p.entidade) {
    case 'centro': return atualizarCentro(q, p.registro_id);
    case 'fornecedor': return atualizarFornecedor(q, p.registro_id);
    case 'usuario': return atualizarColaborador(q, p.registro_id);
    case 'item':
      for (const c of (await q.query('select id from compras where item_id = $1', [p.registro_id])).rows) await sincronizarCompra(ctx, c.id);
      return null;
    case 'compra':
      await sincronizarCompra(ctx, p.registro_id);
      for (const r of (await q.query('select id from reembolsos where compra_id = $1', [p.registro_id])).rows) await sincronizarReembolso(ctx, r.id);
      return null;
    case 'reembolso': return sincronizarReembolso(ctx, p.registro_id);
    case 'pagamento': return sincronizarPagamento(ctx, p.registro_id);
    default: return null;
  }
}

// Processa a fila. bloquear: erro de pagamento anotado nesta mesma transação é relançado (a gravação
// não acontece); os demais erros ficam como pendência. Devolve { feitos, erros }.
export async function sincronizarPendentes({ q, user = null, avisar = () => {} }, { bloquear = true } = {}) {
  const real = await finReal(q);
  if (!real) return { feitos: 0, erros: 0 };
  const tx = String((await q.query('select txid_current()::text as t')).rows[0].t);
  return comAreaFinanceiro(q, async () => {
    const ctx = { q, user, avisar, real };
    let feitos = 0;
    let erros = 0;
    for (let volta = 0; volta < 1000; volta++) {
      const fila = (await q.query(`select * from fin_sync_pendentes where erro = '' for update skip locked limit 500`)).rows
        .sort((a, b) => ORDEM[a.entidade] - ORDEM[b.entidade] || a.registro_id - b.registro_id);
      if (!fila.length) break;
      for (const p of fila) {
        await q.query('savepoint fin_sync');
        try {
          await processar(ctx, p);
          await q.query('release savepoint fin_sync');
          await q.query('delete from fin_sync_pendentes where entidade = $1 and registro_id = $2', [p.entidade, p.registro_id]);
          feitos++;
        } catch (e) {
          await q.query('rollback to savepoint fin_sync');
          if (bloquear && p.entidade === 'pagamento' && String(p.criado_tx) === tx) throw e;
          erros++;
          await q.query('update fin_sync_pendentes set erro = $3, tentativas = tentativas + 1 where entidade = $1 and registro_id = $2',
            [p.entidade, p.registro_id, String(e?.message || 'Erro sem mensagem').slice(0, 500)]);
        }
      }
    }
    if (feitos) avisar('fin', 0);
    return { feitos, erros };
  });
}

// ---------------- Ligar (script deploy/importacao/financeiro-real.sh) ----------------
// Coloca na fila tudo o que tem valor a partir do início e processa. Roda como sistema, numa transação.
export async function enfileirarTudo(q, inicio) {
  await q.query(`insert into fin_sync_pendentes (entidade, registro_id)
    select 'compra', co.id from compras co
     where co.situacao <> 'CANCELADO' or exists (select 1 from pagamentos p where p.compra_id = co.id and not p.anulado and p.data >= $1)
    union all select 'reembolso', r.id from reembolsos r where r.estado in ('APROVADO', 'PAGO', 'CANCELADO')
    union all select 'pagamento', p.id from pagamentos p where p.data >= $1
    on conflict (entidade, registro_id) do update set erro = '', tentativas = 0`, [inicio]);
}

export async function ligarFinanceiroReal(q, inicio) {
  if (await finReal(q)) throw new Error('O Financeiro já está ligado aos registros reais.');
  await q.query('insert into fin_real (inicio) values ($1)', [inicio]);
  await enfileirarTudo(q, inicio);
  return sincronizarPendentes({ q }, { bloquear: false });
}

// Pendências para a tela (Configurações › Compras e reembolsos) e para o script.
export async function pendencias(q) {
  return (await q.query(`select f.entidade, f.registro_id, f.erro, f.tentativas, f.criado_em,
      case f.entidade
        when 'compra' then (select p.codigo || ' ' || i.nome from compras co join pedido_itens i on i.id = co.item_id join pedidos p on p.id = i.pedido_id where co.id = f.registro_id)
        when 'reembolso' then (select r.codigo from reembolsos r where r.id = f.registro_id)
        when 'pagamento' then (select 'Pagamento de R$ ' || replace(pg.valor::text, '.', ',') || coalesce(' em ' || to_char(pg.data, 'DD/MM/YYYY'), '') || ' (' || pg.forma || ')'
          || coalesce(', ' || (select p.codigo || ' ' || i.nome from compras co join pedido_itens i on i.id = co.item_id join pedidos p on p.id = i.pedido_id where co.id = pg.compra_id), '')
          || coalesce(', ' || (select r.codigo from reembolsos r where r.id = pg.reembolso_id), '')
          from pagamentos pg where pg.id = f.registro_id)
        else f.entidade || ' ' || f.registro_id end as rotulo,
      case f.entidade
        when 'compra' then 'pagamentos'
        when 'reembolso' then 'reembolsos?id=' || f.registro_id
        when 'pagamento' then (select case when pg.compra_id is not null then 'pagamentos' else 'reembolsos?id=' || pg.reembolso_id end from pagamentos pg where pg.id = f.registro_id)
        else '' end as link
    from fin_sync_pendentes f order by (f.erro = ''), f.criado_em, f.entidade, f.registro_id`)).rows;
}


// ---------------- Limpeza dos lançamentos de teste (antes de ligar) ----------------
// Nada de cadastro ou configuração é apagado: plano de contas (todas as contas, inclusive as criadas),
// contas bancárias, clientes e fornecedores, áreas e projetos, recorrências, orçamentos, regras do extrato,
// bens, arquivos e comprovantes enviados, configurações e a trilha de auditoria ficam.
// Saem só os lançamentos feitos durante os testes (contas, pagamentos, movimentos, razão, extratos,
// conciliações, transferências, aprovações, depreciações e documentos simulados). O script salva antes
// um backup completo do banco e uma cópia de todas as tabelas do Financeiro (deploy/importacao/financeiro-real.sh).
export const TABELAS_MANTIDAS = ['fin_contas', 'fin_contas_bancarias', 'fin_pessoas', 'fin_centros', 'fin_recorrencias', 'fin_orcamentos',
  'fin_regras', 'fin_ativos', 'fin_arquivos', 'fin_comprovantes', 'fin_classificacoes', 'fin_auditoria'];
export const TABELAS_LANCAMENTOS = ['fin_conciliacoes', 'fin_conciliacao_fechamentos', 'fin_checkpoints', 'fin_extrato_itens', 'fin_extratos',
  'fin_alocacoes', 'fin_baixa_itens', 'fin_movimentos', 'fin_baixas', 'fin_titulo_rateios', 'fin_sim_tributos', 'fin_titulos', 'fin_transferencias',
  'fin_aprovacoes', 'fin_compromissos', 'fin_ativo_depreciacoes', 'fin_lancamento_linhas', 'fin_lancamentos', 'fin_sim_os_pecas',
  'fin_sim_estoque_movimentos', 'fin_sim_os', 'fin_sim_compra_itens', 'fin_sim_compras', 'fin_sim_lista_prevista', 'fin_sim_produtos',
  'fin_sim_reembolso_despesas', 'fin_sim_reembolsos', 'fin_sim_nfe', 'fin_sim_importacao_itens', 'fin_sim_importacoes', 'fin_sync_pendentes'];

export async function contarTabelas(q, tabelas) {
  const saida = {};
  for (const t of tabelas) saida[t] = (await q.query(`select count(*)::int as n from ${t}`)).rows[0].n;
  return saida;
}

export async function limparLancamentosDeTeste(q) {
  if (await finReal(q)) throw new Error('O Financeiro já está ligado aos registros reais: não existe limpeza depois disso.');
  const antes = await contarTabelas(q, [...TABELAS_LANCAMENTOS, ...TABELAS_MANTIDAS, 'fin_cfg']);
  await q.query("select set_config('fin.zerando', 'on', true)");
  // O que fica e apontava para um lançamento de teste perde só o vínculo.
  await q.query("update fin_comprovantes set titulo_id = null, movimento_id = null, status = 'PENDENTE', vinculado_por = null, vinculado_em = null where titulo_id is not null or movimento_id is not null");
  await q.query('update fin_ativos set titulo_id = null where titulo_id is not null');
  let faltam = [...TABELAS_LANCAMENTOS];
  for (let volta = 0; faltam.length && volta < 20; volta++) {
    const ainda = [];
    for (const t of faltam) {
      await q.query('savepoint limpar');
      try {
        await q.query(`delete from ${t}`);
        await q.query('release savepoint limpar');
      } catch {
        await q.query('rollback to savepoint limpar');
        ainda.push(t);
      }
    }
    faltam = ainda;
  }
  if (faltam.length) throw new Error(`Não consegui limpar: ${faltam.join(', ')}. Nada foi alterado.`);
  await q.query("select set_config('fin.zerando', 'off', true)");
  // Contas bancárias continuam, com o saldo inicial lançado de novo (corrija-o para 31/12/2025 na tela).
  for (const b of (await q.query('select * from fin_contas_bancarias order by id')).rows) {
    await lancarAbertura(q, null, { ...b, abertura_data: iso(b.abertura_data) }, `v${b.versao}`);
  }
  const depois = await contarTabelas(q, [...TABELAS_MANTIDAS, 'fin_cfg']);
  for (const t of [...TABELAS_MANTIDAS, 'fin_cfg']) {
    if (depois[t] < antes[t]) throw new Error(`${t} perderia registros (${antes[t]} → ${depois[t]}). Nada foi alterado.`);
  }
  return { antes, depois };
}

// Folha do mês aprovada pelo Diretor (src/routes/rh.js): um título a pagar por pessoa, na conta de salários
// (estagiário: bolsa de estágio). Grava no Financeiro mesmo quando quem aprova não é do Financeiro.
// Remuneração com várias fontes (14/12/2026): uma conta por fonte; parte = 1, 2, ... muda a chave.
// Fonte única continua com a chave de sempre (folha:F:U), então folhas antigas não duplicam.
export async function garantirTituloFolha(ctx, { folhaId, mes, usuarioId, nome, vinculo, salario, vencimento, fonte = '', parte = null }) {
  const { q } = ctx;
  return comAreaFinanceiro(q, async () => {
    const conta = await contaPorCodigo(q, vinculo === 'ESTAGIO' ? '4.21.02' : '4.21.01');
    const [a, m] = mes.split('-').map(Number);
    const competencia = new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
    const rotulo = `${String(m).padStart(2, '0')}/${a}`;
    return garantirTitulo(ctx, {
      chave: `folha:${folhaId}:${usuarioId}${parte ? `:${parte}` : ''}`, origem: 'FOLHA', origemId: folhaId,
      colaborador_id: await colaboradorLigado(q, usuarioId),
      descricao: `${vinculo === 'ESTAGIO' ? 'Bolsa de estágio' : 'Salário'} ${rotulo} · ${nome}${fonte ? ` · ${fonte}` : ''}`, documento: `FOLHA ${rotulo}`,
      competencia, vencimento, valor: cent(salario), conta, area_id: null, projeto_id: null, motivo: 'Folha recusada',
    });
  });
}
