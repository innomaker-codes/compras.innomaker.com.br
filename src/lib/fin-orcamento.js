// Financeiro teste · orçamento e controle de orçamento (docs/financeiro-erp.md, item 5.8).
// Usado pelas rotas de Planejamento e pela aprovação de compras e reembolsos simulados (módulo de integrações).
//
// Regras (premissas registradas):
// - Orçamento-base: uma célula por (ano, mês, conta, área, projeto). Lista prevista de compras: uma linha por
//   item (chave do item), somada ao orçamento do projeto. Nunca gera título.
// - Só conta analítica de resultado recebe orçamento (receita, dedução, custo, despesa, financeira, IR).
// - Projeto sem área usa a área padrão do projeto, como no rateio dos títulos.
// - Controle (conferirOrcamento):
//   · com projeto: compara com o orçamento de custos do projeto inteiro (todas as contas de custo e despesa,
//     todos os anos), o realizado de custos do projeto e o comprometido do projeto;
//   · sem projeto: compara com o orçamento do ano da conta (na área, se houver orçamento da conta naquela área;
//     senão, da conta na empresa toda), sem as linhas de projeto;
//   · disponível = orçado − realizado − comprometido; excesso = valor − disponível (se positivo);
//   · sem orçamento cadastrado para o escopo não há o que conferir (ação IGNORAR), como no ERPNext;
//   · a ação vem do mais específico que tiver configuração: projeto, conta (ou a conta-mãe mais próxima),
//     área e, por fim, o padrão das Configurações (fin_cfg 'orcamento_acao_padrao').
import { erro, hojeISO } from './http.js';
import { cent, reais } from './financeiro.js';
import { cfg } from './fin-base.js';

export const TIPOS_RESULTADO = ['RECEITA', 'DEDUCAO', 'CUSTO', 'DESPESA', 'FINANCEIRA', 'IR'];
export const SQL_TIPOS_RESULTADO = `('RECEITA', 'DEDUCAO', 'CUSTO', 'DESPESA', 'FINANCEIRA', 'IR')`;
export const ACOES_ORCAMENTO = ['IGNORAR', 'AVISAR', 'BLOQUEAR'];
export const NOME_ACAO = { IGNORAR: 'Ignorar', AVISAR: 'Avisar', BLOQUEAR: 'Bloquear' };

// Valor realizado pela natureza da conta: devedora = débito − crédito; credora = crédito − débito.
export const SQL_REALIZADO = (l = 'l', k = 'k') => `(case when ${k}.natureza = 'D' then ${l}.debito - ${l}.credito else ${l}.credito - ${l}.debito end)`;

const real = (c) => Number(reais(c));
const brl = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export const chaveCelula = (ano, mes, contaId, areaId, projetoId) => `cel:${ano}:${mes}:${contaId}:${areaId || 0}:${projetoId || 0}`;

// Conta que pode receber orçamento: analítica e de resultado.
export async function contaOrcamento(q, contaId, campo = 'Conta') {
  const k = (await q.query('select id, codigo, nome, tipo, natureza, analitica, ativo from fin_contas where id = $1', [contaId])).rows[0];
  if (!k) throw erro(400, `${campo}: conta não encontrada no plano.`);
  if (!k.analitica) throw erro(400, `${k.codigo} ${k.nome} é um grupo: orce numa conta analítica dentro dele.`);
  if (!TIPOS_RESULTADO.includes(k.tipo)) throw erro(400, `${k.codigo} ${k.nome} não é conta de resultado: o orçamento é de receitas, custos e despesas.`);
  return k;
}

// Área ou projeto da simulação (tipo conferido).
export async function centroOrcamento(q, centroId, tipo, campo) {
  if (!centroId) return null;
  const c = (await q.query('select id, tipo, nome, area_padrao_id from fin_centros where id = $1', [centroId])).rows[0];
  if (!c || c.tipo !== tipo) throw erro(400, `${campo}: escolha ${tipo === 'AREA' ? 'uma área' : 'um projeto'} do cadastro do Financeiro.`);
  return c;
}

// Projeto sem área: usa a área padrão do projeto (mesma regra do rateio dos títulos).
export async function areaComPadrao(q, areaId, projetoId) {
  const area = await centroOrcamento(q, areaId, 'AREA', 'Área');
  const projeto = await centroOrcamento(q, projetoId, 'PROJETO', 'Projeto');
  return { areaId: area?.id || projeto?.area_padrao_id || null, projetoId: projeto?.id || null };
}

// Grava uma célula do orçamento-base (valor em centavos). Zero apaga a célula.
export async function gravarCelula(q, user, { ano, mes, contaId, areaId, projetoId, valor, origem = 'MANUAL' }) {
  const chave = chaveCelula(ano, mes, contaId, areaId, projetoId);
  const atual = (await q.query('select id, valor from fin_orcamentos where chave = $1', [chave])).rows[0];
  if (!valor) {
    if (!atual) return 'igual';
    await q.query('delete from fin_orcamentos where id = $1', [atual.id]);
    return 'apagada';
  }
  if (atual) {
    if (cent(atual.valor) === valor && origem === 'MANUAL') return 'igual';
    await q.query('update fin_orcamentos set valor = $2, origem = $3, atualizado_em = now(), versao = versao + 1 where id = $1', [atual.id, reais(valor), origem]);
    return 'gravada';
  }
  await q.query(
    `insert into fin_orcamentos (ano, mes, conta_id, area_id, projeto_id, valor, origem, chave, criado_por)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [ano, mes, contaId, areaId || null, projetoId || null, reais(valor), origem, chave, user?.id || null],
  );
  return 'gravada';
}

// Lista prevista de compras do projeto → orçamento do projeto (nunca gera título).
// lancarOrcamentoLista(q, { chave, ano, mes, conta_id, area_id, projeto_id, valor, descricao }) → linha do orçamento
// Idempotente pela chave (ex.: lista:{item_id}); reenviar com outro valor atualiza a mesma linha (valor 0 zera).
// Item estocável (conta de estoque, ATIVO) ou sem conta: orça em 4.0.01 Materiais aplicados, porque o custo
// só aparece no projeto quando o material sai do estoque para ele.
// Datas: ano e mês; se vierem vazios, usa dados.data (AAAA-MM-DD) ou hoje.
export async function lancarOrcamentoLista(q, dados) {
  const chave = String(dados?.chave || '').trim();
  if (!chave || chave.length > 120) throw erro(400, 'Lista prevista: informe a chave do item (até 120 caracteres).');
  if (chave.startsWith('cel:')) throw erro(400, 'Lista prevista: a chave "cel:" é do orçamento-base.');
  const data = String(dados.data || hojeISO()).slice(0, 10);
  const ano = Number(dados.ano || data.slice(0, 4));
  const mes = Number(dados.mes || data.slice(5, 7));
  if (!Number.isInteger(ano) || ano < 2000 || ano > 2100) throw erro(400, 'Lista prevista: ano inválido.');
  if (!Number.isInteger(mes) || mes < 1 || mes > 12) throw erro(400, 'Lista prevista: mês inválido.');
  const valor = cent(dados.valor);
  if (!Number.isFinite(valor) || valor < 0) throw erro(400, 'Lista prevista: valor inválido.');
  let conta = dados.conta_id ? (await q.query('select id, tipo from fin_contas where id = $1', [dados.conta_id])).rows[0] : null;
  if (!conta || conta.tipo === 'ATIVO') conta = (await q.query("select id, tipo from fin_contas where codigo = '4.10.01'")).rows[0];
  await contaOrcamento(q, conta.id, 'Lista prevista: conta');
  const { areaId, projetoId } = await areaComPadrao(q, dados.area_id || null, dados.projeto_id || null);
  const descricao = String(dados.descricao || '').slice(0, 200);
  return (await q.query(
    `insert into fin_orcamentos (ano, mes, conta_id, area_id, projeto_id, valor, origem, origem_id, chave, descricao, criado_por)
     values ($1, $2, $3, $4, $5, $6, 'LISTA_PREVISTA', $7, $8, $9, $10)
     on conflict (chave) do update set ano = excluded.ano, mes = excluded.mes, conta_id = excluded.conta_id, area_id = excluded.area_id,
       projeto_id = excluded.projeto_id, valor = excluded.valor, origem_id = excluded.origem_id, descricao = excluded.descricao,
       atualizado_em = now(), versao = fin_orcamentos.versao + 1
     where fin_orcamentos.origem = 'LISTA_PREVISTA'
     returning *`,
    [ano, mes, conta.id, areaId, projetoId, reais(valor), dados.origem_id || null, chave, descricao, dados.criado_por || null],
  )).rows[0] || null;
}

// Ação configurada na conta (ou na conta-mãe mais próxima).
async function acaoDaConta(q, contaId) {
  if (!contaId) return null;
  return (await q.query(`with recursive acima (id, pai_id, acao, nivel) as (
      select id, pai_id, orcamento_acao, 0 from fin_contas where id = $1
      union all
      select k.id, k.pai_id, k.orcamento_acao, a.nivel + 1 from fin_contas k join acima a on k.id = a.pai_id where a.nivel < 12)
    select acao from acima where acao is not null order by nivel limit 1`, [contaId])).rows[0]?.acao || null;
}

// Ação que vale para a combinação (o mais específico ganha). Devolve { acao, origem }.
export async function acaoConfigurada(q, { contaId = null, areaId = null, projetoId = null } = {}) {
  const centro = async (cid) => (cid ? (await q.query('select orcamento_acao from fin_centros where id = $1', [cid])).rows[0]?.orcamento_acao : null);
  const doProjeto = await centro(projetoId);
  if (doProjeto) return { acao: doProjeto, origem: 'projeto' };
  const daConta = await acaoDaConta(q, contaId);
  if (daConta) return { acao: daConta, origem: 'conta' };
  const daArea = await centro(areaId);
  if (daArea) return { acao: daArea, origem: 'area' };
  const padrao = await cfg(q, 'orcamento_acao_padrao', 'AVISAR');
  return { acao: ACOES_ORCAMENTO.includes(padrao) ? padrao : 'AVISAR', origem: 'padrao' };
}

// conferirOrcamento(q, { conta_id, area_id, projeto_id, data, valor })
//   → { acao: 'IGNORAR'|'AVISAR'|'BLOQUEAR', acao_configurada, orcado, realizado, comprometido, disponivel, excesso,
//       mensagem, escopo, sem_orcamento } (valores em reais)
// acao é o que fazer agora: IGNORAR (segue), AVISAR (segue com aviso) ou BLOQUEAR (recusa).
export async function conferirOrcamento(q, dados = {}) {
  const valor = cent(dados.valor);
  const data = String(dados.data || hojeISO()).slice(0, 10);
  const ano = Number(data.slice(0, 4));
  const contaId = dados.conta_id ? Number(dados.conta_id) : null;
  const projetoId = dados.projeto_id ? Number(dados.projeto_id) : null;
  let areaId = dados.area_id ? Number(dados.area_id) : null;
  const projeto = projetoId ? (await q.query("select id, nome, area_padrao_id from fin_centros where id = $1 and tipo = 'PROJETO'", [projetoId])).rows[0] : null;
  if (projetoId && !projeto) throw erro(400, 'Projeto não encontrado no cadastro do Financeiro.');
  if (!areaId && projeto?.area_padrao_id) areaId = projeto.area_padrao_id;
  const configurada = await acaoConfigurada(q, { contaId, areaId, projetoId });
  const um = async (sql, params) => cent((await q.query(sql, params)).rows[0]?.v || 0);

  let escopo;
  let orcado;
  let realizado;
  let comprometido;
  if (projeto) {
    escopo = `Projeto ${projeto.nome}`;
    orcado = await um(`select coalesce(sum(o.valor), 0) as v from fin_orcamentos o join fin_contas k on k.id = o.conta_id
      where o.projeto_id = $1 and k.natureza = 'D'`, [projeto.id]);
    realizado = await um(`select coalesce(sum(l.debito - l.credito), 0) as v from fin_lancamento_linhas l join fin_contas k on k.id = l.conta_id
      where l.projeto_id = $1 and k.natureza = 'D' and k.tipo in ${SQL_TIPOS_RESULTADO}`, [projeto.id]);
    comprometido = await um("select coalesce(sum(valor), 0) as v from fin_compromissos where status = 'ABERTO' and projeto_id = $1", [projeto.id]);
  } else {
    if (!contaId) {
      return {
        acao: 'IGNORAR', acao_configurada: configurada.acao, orcado: 0, realizado: 0, comprometido: 0, disponivel: 0, excesso: 0,
        mensagem: 'Sem conta nem projeto: nada a conferir no orçamento.', escopo: '', sem_orcamento: true,
      };
    }
    const conta = (await q.query('select id, codigo, nome from fin_contas where id = $1', [contaId])).rows[0];
    if (!conta) throw erro(400, 'Conta não encontrada no plano.');
    const de = `${ano}-01-01`;
    const ate = `${ano}-12-31`;
    // Na área, se houver orçamento da conta naquela área; senão, a conta na empresa toda.
    const naArea = areaId ? await um(`select coalesce(sum(valor), 0) as v from fin_orcamentos where ano = $1 and conta_id = $2
      and projeto_id is null and area_id = $3`, [ano, contaId, areaId]) : 0;
    const comArea = naArea > 0;
    const area = comArea ? (await q.query('select nome from fin_centros where id = $1', [areaId])).rows[0] : null;
    escopo = `${conta.codigo} ${conta.nome}${comArea ? ` · ${area.nome}` : ''} em ${ano}`;
    // Parâmetros: $1 conta, $2 início do ano, $3 fim do ano, $4 área (só quando a conta tem orçamento na área).
    const params = comArea ? [contaId, de, ate, areaId] : [contaId, de, ate];
    orcado = comArea ? naArea : await um(`select coalesce(sum(valor), 0) as v from fin_orcamentos where ano = $1 and conta_id = $2 and projeto_id is null`, [ano, contaId]);
    realizado = await um(`select coalesce(sum(${SQL_REALIZADO()}), 0) as v
      from fin_lancamento_linhas l join fin_lancamentos h on h.id = l.lancamento_id join fin_contas k on k.id = l.conta_id
      where l.conta_id = $1 and l.projeto_id is null and h.data between $2 and $3 ${comArea ? 'and l.area_id = $4' : ''}`, params);
    comprometido = await um(`select coalesce(sum(valor), 0) as v from fin_compromissos
      where status = 'ABERTO' and conta_id = $1 and projeto_id is null and data_prevista between $2 and $3 ${comArea ? 'and area_id = $4' : ''}`, params);
  }

  const base = { acao_configurada: configurada.acao, origem_acao: configurada.origem, orcado: real(orcado), realizado: real(realizado), comprometido: real(comprometido), escopo };
  if (!orcado) {
    return { ...base, acao: 'IGNORAR', disponivel: 0, excesso: 0, sem_orcamento: true, mensagem: `${escopo}: sem orçamento cadastrado, nada a conferir.` };
  }
  const disponivel = orcado - realizado - comprometido;
  const excesso = Math.max(0, valor - disponivel);
  const acao = excesso > 0 ? configurada.acao : 'IGNORAR';
  const mensagem = excesso > 0
    ? `${escopo}: orçado ${brl(orcado)}, realizado ${brl(realizado)}, comprometido ${brl(comprometido)}. Com ${brl(valor)} passa ${brl(excesso)} do orçado.`
    : `${escopo}: dentro do orçado (disponível ${brl(disponivel)}).`;
  return { ...base, acao, disponivel: real(disponivel), excesso: real(excesso), sem_orcamento: false, mensagem };
}
