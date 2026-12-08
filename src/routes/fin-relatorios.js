// Financeiro teste · Início e Relatórios: dashboard, DRE gerencial configurável, balanço patrimonial
// gerencial, aging, prazos médios, resultado por projeto e por área e top despesas.
// Tudo sai do razão (fin_lancamentos e fin_lancamento_linhas) e dos títulos e baixas: nada é digitado.
// DRE por competência: o título lança na data de competência; a baixa lança juros, multas, descontos
// e tarifas na data da liquidação. É gerencial: não substitui a escrituração contábil.
import { Router } from 'express';
import { guardaFin, exigirPerfil, cfg } from '../lib/fin-base.js';
import { mutacao, buscarOu404 } from '../lib/mutacao.js';
import { obterBanco } from '../db/index.js';
import { texto, id, idOpcional, inteiro, bool, versao, opcao, dataISO, erro, hojeISO } from '../lib/http.js';
import { cent, reais, LIQUIDADO_SQL } from '../lib/financeiro.js';
import { linhasInnomaker, GRUPOS_INNOMAKER } from '../lib/fin-innomaker.js';
import { movimentos } from '../lib/fin-apuracao.js';

export const rotasFinRelatorios = Router();
guardaFin(rotasFinRelatorios);

export const AVISO_DRE = 'DRE gerencial: serve para a gestão e não substitui a escrituração contábil nem as demonstrações feitas pelo contador.';

// Estrutura mínima do item 5.7 do escopo (igual à carga da migração 042; o teste confere).
export const DRE_PADRAO = [
  { ordem: 10, codigo: 'RB', nome: 'Receita bruta (serviços e licenciamento)', formula: 'M(RB)', sentido: 'C', tipo: 'LINHA', formato: 'MOEDA', destaque: false },
  { ordem: 20, codigo: 'DED', nome: '(−) Deduções e tributos sobre a receita', formula: 'M(DED)', sentido: 'D', tipo: 'LINHA', formato: 'MOEDA', destaque: false },
  { ordem: 30, codigo: 'RL', nome: '= Receita líquida', formula: 'L(RB) - L(DED)', sentido: 'C', tipo: 'LINHA', formato: 'MOEDA', destaque: true },
  { ordem: 40, codigo: 'CD', nome: '(−) Custos diretos dos projetos', formula: 'M(CD)', sentido: 'D', tipo: 'LINHA', formato: 'MOEDA', destaque: false },
  { ordem: 50, codigo: 'MB', nome: '= Lucro bruto', formula: 'L(RL) - L(CD)', sentido: 'C', tipo: 'LINHA', formato: 'MOEDA', destaque: true },
  { ordem: 60, codigo: 'DO', nome: '(−) Despesas operacionais', formula: 'M(DO)', sentido: 'D', tipo: 'LINHA', formato: 'MOEDA', destaque: false },
  { ordem: 70, codigo: 'EBITDA', nome: '= EBITDA', formula: 'L(MB) - L(DO)', sentido: 'C', tipo: 'LINHA', formato: 'MOEDA', destaque: true },
  { ordem: 80, codigo: 'DA', nome: '(−) Depreciação e amortização', formula: 'M(DA)', sentido: 'D', tipo: 'LINHA', formato: 'MOEDA', destaque: false },
  { ordem: 85, codigo: 'EBIT', nome: '= Resultado operacional antes do financeiro', formula: 'L(EBITDA) - L(DA)', sentido: 'C', tipo: 'LINHA', formato: 'MOEDA', destaque: true },
  { ordem: 90, codigo: 'RF', nome: '(+/−) Resultado financeiro', formula: 'M(RF)', sentido: 'C', tipo: 'LINHA', formato: 'MOEDA', destaque: false },
  { ordem: 100, codigo: 'LAIR', nome: '= Resultado antes de IR/CSLL', formula: 'L(EBITDA) - L(DA) + L(RF)', sentido: 'C', tipo: 'LINHA', formato: 'MOEDA', destaque: true },
  { ordem: 110, codigo: 'IR', nome: '(−) IR/CSLL', formula: 'M(IR)', sentido: 'D', tipo: 'LINHA', formato: 'MOEDA', destaque: false },
  { ordem: 120, codigo: 'RLQ', nome: '= Resultado líquido', formula: 'L(LAIR) - L(IR)', sentido: 'C', tipo: 'LINHA', formato: 'MOEDA', destaque: true },
  { ordem: 200, codigo: 'MBP', nome: 'Margem bruta', formula: 'L(MB) / L(RL) * 100', sentido: 'C', tipo: 'INDICADOR', formato: 'PERCENTUAL', destaque: false },
  { ordem: 210, codigo: 'EBP', nome: 'Margem EBITDA', formula: 'L(EBITDA) / L(RL) * 100', sentido: 'C', tipo: 'INDICADOR', formato: 'PERCENTUAL', destaque: false },
  { ordem: 220, codigo: 'MLP', nome: 'Margem líquida', formula: 'L(RLQ) / L(RL) * 100', sentido: 'C', tipo: 'INDICADOR', formato: 'PERCENTUAL', destaque: false },
];

// ---------------- Datas e números ----------------
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
function mesValido(v, campo = 'Mês') {
  const s = String(v ?? '').trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(s)) throw erro(400, `"${campo}" deve ser um mês no formato AAAA-MM.`);
  return s;
}
const ultimoDia = (mes) => { const [a, m] = mes.split('-').map(Number); return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10); };
const somarDias = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const diasEntre = (de, ate) => Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86400000);
const rotuloMes = (mes) => `${MESES[Number(mes.slice(5, 7)) - 1]}/${mes.slice(0, 4)}`;
function mesesEntre(mesDe, mesAte) {
  const out = [];
  let [a, m] = mesDe.split('-').map(Number);
  const [a2, m2] = mesAte.split('-').map(Number);
  while (a < a2 || (a === a2 && m <= m2)) {
    out.push(`${a}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) { m = 1; a += 1; }
  }
  return out;
}
// Ordem do plano de contas: 4.10 depois de 4.9.
export function compararCodigos(a, b) {
  const x = String(a).split('.');
  const y = String(b).split('.');
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] === undefined) return -1;
    if (y[i] === undefined) return 1;
    const d = Number(x[i]) - Number(y[i]);
    if (d) return d;
    if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  }
  return 0;
}
const arred = (v) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);
const fmt = (v) => (v == null || !Number.isFinite(v) ? null : arred(v).toFixed(2));
const pctDe = (parte, todo) => (todo ? arred((parte / todo) * 100) : null);

// ---------------- Fórmulas (padrão mis_builder, sem eval) ----------------
// S(3.1) saldo no sentido natural da conta 3.1 · C(p) créditos − débitos · D(p) débitos − créditos
// M(X) contas mapeadas para a linha X da DRE, no sentido da linha X · L(X) valor da linha X.
// Números, + − * / e parênteses. Divisão por zero dá "—".
const FUNCOES = { S: 'conta', C: 'conta', D: 'conta', M: 'linha', L: 'linha' };
class ErroFormula extends Error {}
const falha = (msg) => new ErroFormula(msg);
export const normalizarFormula = (f) => String(f ?? '').replace(/[−–—]/g, '-').replace(/[×·]/g, '*').replace(/÷/g, '/').trim();

export function analisarFormula(formula) {
  const s = normalizarFormula(formula);
  if (!s) throw falha('A fórmula está vazia.');
  if (s.length > 500) throw falha('A fórmula aceita até 500 caracteres.');
  const toks = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) { i += 1; continue; }
    if ('+-*/()'.includes(ch)) { toks.push({ t: ch, pos: i }); i += 1; continue; }
    if (/\d/.test(ch)) {
      const m = /^\d+(?:[.,]\d+)?/.exec(s.slice(i));
      toks.push({ t: 'num', v: Number(m[0].replace(',', '.')), pos: i, txt: m[0] });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z]/.test(ch)) {
      const m = /^[A-Za-z_]+/.exec(s.slice(i));
      const nome = m[0].toUpperCase();
      if (!FUNCOES[nome]) throw falha(`"${m[0]}" não é uma função. Use S, C, D (contas), M (contas mapeadas para uma linha) ou L (outra linha).`);
      let j = i + m[0].length;
      while (j < s.length && /\s/.test(s[j])) j += 1;
      const exemplo = FUNCOES[nome] === 'conta' ? '3.1' : 'RB';
      if (s[j] !== '(') throw falha(`Depois de ${nome} vem o argumento entre parênteses, por exemplo ${nome}(${exemplo}).`);
      const fim = s.indexOf(')', j);
      if (fim < 0) throw falha(`Faltou fechar o parêntese de ${nome}(…).`);
      const arg = s.slice(j + 1, fim).trim();
      if (FUNCOES[nome] === 'conta' && !/^\d+(\.\d+)*$/.test(arg)) throw falha(`${nome}(${arg}): informe o código de uma conta do plano, como 3.1 ou 4.2.01.`);
      if (FUNCOES[nome] === 'linha' && !/^[A-Za-z][A-Za-z0-9_]{0,15}$/.test(arg)) throw falha(`${nome}(${arg}): informe o código de uma linha da DRE, como RB ou RL.`);
      toks.push({ t: 'fn', f: nome, arg: FUNCOES[nome] === 'conta' ? arg : arg.toUpperCase(), pos: i, txt: `${nome}(${arg})` });
      i = fim + 1;
      continue;
    }
    throw falha(`Caractere "${ch}" não é aceito (posição ${i + 1}). Use números, + − * /, parênteses e as funções S, C, D, M e L.`);
  }
  let p = 0;
  const atual = () => toks[p];
  const rotulo = (k) => (k.txt || k.t);
  const primario = () => {
    const k = toks[p];
    p += 1;
    if (!k) throw falha('A fórmula termina antes da hora: falta um valor depois do último operador.');
    if (k.t === 'num') return { t: 'num', v: k.v };
    if (k.t === 'fn') return { t: 'fn', f: k.f, arg: k.arg };
    if (k.t === '(') {
      // eslint-disable-next-line no-use-before-define
      const a = expressao();
      const f = toks[p];
      p += 1;
      if (!f || f.t !== ')') throw falha('Faltou fechar um parêntese.');
      return a;
    }
    throw falha(`"${rotulo(k)}" fora do lugar (posição ${k.pos + 1}).`);
  };
  const unario = () => {
    const k = atual();
    if (k && (k.t === '-' || k.t === '+')) {
      p += 1;
      const a = unario();
      return k.t === '-' ? { t: 'neg', a } : a;
    }
    return primario();
  };
  const termo = () => {
    let a = unario();
    while (atual() && (atual().t === '*' || atual().t === '/')) {
      const op = atual().t;
      p += 1;
      a = { t: 'bin', op, a, b: unario() };
    }
    return a;
  };
  const expressao = () => {
    let a = termo();
    while (atual() && (atual().t === '+' || atual().t === '-')) {
      const op = atual().t;
      p += 1;
      a = { t: 'bin', op, a, b: termo() };
    }
    return a;
  };
  const arvore = expressao();
  if (p < toks.length) {
    const k = toks[p];
    if (k.t === ')') throw falha(`Há um ")" sem "(" correspondente (posição ${k.pos + 1}).`);
    throw falha(`"${rotulo(k)}" fora do lugar (posição ${k.pos + 1}): falta um operador (+ − * /) antes.`);
  }
  return arvore;
}

function referencias(n, out = []) {
  if (!n) return out;
  if (n.t === 'fn') out.push(n);
  if (n.t === 'neg') referencias(n.a, out);
  if (n.t === 'bin') { referencias(n.a, out); referencias(n.b, out); }
  return out;
}

function conferirReferencia(l, r, porCodigo, plano) {
  if (r.f === 'L') {
    if (r.arg === l.codigo) throw falha(`L(${r.arg}): a linha não pode usar o próprio valor.`);
    const x = porCodigo.get(r.arg);
    if (!x) throw falha(`L(${r.arg}): não existe a linha ${r.arg}.`);
    if (!x.ativo) throw falha(`L(${r.arg}): a linha ${r.arg} está desativada.`);
  } else if (r.f === 'M') {
    // M() aceita uma linha do modelo ou um dos códigos de mapeamento do plano (RB, DED, CD, DO, DA, RF, IR).
    if (!porCodigo.get(r.arg) && !SENTIDOS_MAPEAMENTO.some(([c]) => c === r.arg)) throw falha(`M(${r.arg}): não existe a linha ${r.arg}. M() soma as contas que o plano de contas mapeia para uma linha da DRE.`);
  } else if (!plano.porCodigo.has(r.arg)) {
    throw falha(`${r.f}(${r.arg}): não existe a conta ${r.arg} no plano de contas.`);
  }
}

// Confere e prepara as linhas ativas. estrito: o primeiro problema vira erro 400 (ao salvar);
// sem estrito (relatório), a linha com problema sai com o erro e valor "—".
export function prepararLinhas(linhas, plano, { estrito = true } = {}) {
  const porCodigo = new Map(linhas.map((l) => [l.codigo, l]));
  const prontas = [];
  for (const l of [...linhas].sort((a, b) => a.ordem - b.ordem || (a.id || 0) - (b.id || 0))) {
    if (!l.ativo) continue;
    try {
      const arvore = analisarFormula(l.formula);
      for (const r of referencias(arvore)) conferirReferencia(l, r, porCodigo, plano);
      prontas.push({ ...l, arvore });
    } catch (e) {
      if (!(e instanceof ErroFormula)) throw e;
      if (estrito) throw erro(400, `Linha ${l.codigo}: ${e.message}`);
      prontas.push({ ...l, arvore: null, erro: `Linha ${l.codigo}: ${e.message}` });
    }
  }
  if (estrito) {
    const ativas = new Map(prontas.map((l) => [l.codigo, l]));
    const marca = new Map();
    const visitar = (cod, caminho) => {
      if (marca.get(cod) === 2) return;
      if (marca.get(cod) === 1) {
        const ciclo = [...caminho.slice(caminho.indexOf(cod)), cod];
        throw erro(400, `Referência circular entre linhas: ${ciclo.join(' → ')}. Uma linha não pode depender dela mesma.`);
      }
      marca.set(cod, 1);
      for (const r of referencias(ativas.get(cod)?.arvore)) if (r.f === 'L') visitar(r.arg, [...caminho, cod]);
      marca.set(cod, 2);
    };
    for (const l of prontas) visitar(l.codigo, []);
  }
  return prontas;
}

// Sentido natural de cada código de mapeamento (linha_dre das contas): vale para M(...) mesmo quando
// o modelo não tem uma linha com esse código (a DRE Innomaker soma DED e IR numa linha só).
const SENTIDOS_MAPEAMENTO = [['RB', 'C'], ['DED', 'D'], ['CD', 'D'], ['DO', 'D'], ['DA', 'D'], ['RF', 'C'], ['IR', 'D']];
const sentidosDe = (linhas) => new Map([...SENTIDOS_MAPEAMENTO, ...linhas.map((l) => [l.codigo, l.sentido || 'C'])]);
const sinal = (sentido, s) => (sentido === 'C' ? s.c - s.d : s.d - s.c);

// Avalia as linhas para um conjunto de movimentos (Map código da conta → { d, c } em centavos).
// Devolve Map código da linha → valor (reais, 2 casas) ou null.
function avaliarColuna(prontas, plano, sentidos, mov = new Map()) {
  const porCodigo = new Map(prontas.map((l) => [l.codigo, l]));
  const memo = new Map();
  const pilha = new Set();
  const soma = (filtro) => {
    const t = { d: 0, c: 0 };
    for (const [cod, s] of mov) if (filtro(cod)) { t.d += s.d; t.c += s.c; }
    return t;
  };
  const doPrefixo = (p) => (cod) => cod === p || cod.startsWith(`${p}.`);
  const contas = (f, arg) => {
    if (f === 'M') return sinal(sentidos.get(arg) || 'C', soma((cod) => plano.porCodigo.get(cod)?.linha_dre === arg)) / 100;
    const t = soma(doPrefixo(arg));
    if (f === 'C') return sinal('C', t) / 100;
    if (f === 'D') return sinal('D', t) / 100;
    return sinal(plano.porCodigo.get(arg)?.natureza === 'C' ? 'C' : 'D', t) / 100;
  };
  // eslint-disable-next-line no-use-before-define
  const calc = (n) => {
    if (n.t === 'num') return n.v;
    if (n.t === 'neg') { const a = calc(n.a); return a == null ? null : -a; }
    if (n.t === 'fn') return n.f === 'L' ? valor(n.arg) : contas(n.f, n.arg);
    const a = calc(n.a);
    const b = calc(n.b);
    if (a == null || b == null) return null;
    if (n.op === '+') return a + b;
    if (n.op === '-') return a - b;
    if (n.op === '*') return a * b;
    return Math.abs(b) < 1e-9 ? null : a / b;
  };
  const valor = (cod) => {
    if (memo.has(cod)) return memo.get(cod);
    const l = porCodigo.get(cod);
    if (!l || !l.arvore || pilha.has(cod)) return null;
    pilha.add(cod);
    const v = arred(calc(l.arvore));
    pilha.delete(cod);
    memo.set(cod, v);
    return v;
  };
  for (const l of prontas) valor(l.codigo);
  return memo;
}

// Termos lineares da fórmula (para abrir a linha por grupo de contas): [{ f, arg, coef }] ou null
// quando a fórmula usa outras linhas, constantes somadas ou produto entre contas.
function termos(n, coef = 1) {
  if (n.t === 'fn') return n.f === 'L' ? null : [{ f: n.f, arg: n.arg, coef }];
  if (n.t === 'neg') return termos(n.a, -coef);
  if (n.t !== 'bin') return null;
  if (n.op === '+' || n.op === '-') {
    const a = termos(n.a, coef);
    const b = termos(n.b, n.op === '+' ? coef : -coef);
    return a && b ? [...a, ...b] : null;
  }
  if (n.op === '*') {
    if (n.a.t === 'num') return termos(n.b, coef * n.a.v);
    if (n.b.t === 'num') return termos(n.a, coef * n.b.v);
    return null;
  }
  if (n.op === '/' && n.b.t === 'num' && n.b.v !== 0) return termos(n.a, coef / n.b.v);
  return null;
}

// Abre uma linha de contas (M, S, C, D) pelos grupos do plano (o pai de cada conta analítica).
function detalharLinha(l, plano, sentidos, movPorColuna, colunas) {
  if (!l.arvore || l.tipo !== 'LINHA' || l.formato !== 'MOEDA') return [];
  const ts = termos(l.arvore);
  if (!ts) return [];
  const grupos = new Map();
  for (const col of colunas) {
    for (const [cod, s] of movPorColuna.get(col.chave) || []) {
      const conta = plano.porCodigo.get(cod);
      let v = 0;
      for (const t of ts) {
        if (t.f === 'M') {
          if (conta?.linha_dre === t.arg) v += t.coef * sinal(sentidos.get(t.arg) || 'C', s);
        } else if (cod === t.arg || cod.startsWith(`${t.arg}.`)) {
          const sentido = t.f === 'C' || t.f === 'D' ? t.f : (plano.porCodigo.get(t.arg)?.natureza === 'C' ? 'C' : 'D');
          v += t.coef * sinal(sentido, s);
        }
      }
      if (!v) continue;
      const g = (conta?.pai_id && plano.porId.get(conta.pai_id)) || conta || { codigo: cod, nome: cod };
      if (!grupos.has(g.codigo)) grupos.set(g.codigo, { codigo: g.codigo, nome: g.nome, valores: {} });
      const x = grupos.get(g.codigo).valores;
      x[col.chave] = (x[col.chave] || 0) + v;
    }
  }
  return [...grupos.values()].sort((a, b) => compararCodigos(a.codigo, b.codigo))
    .map((g) => ({ codigo: g.codigo, nome: g.nome, valores: Object.fromEntries(colunas.map((c) => [c.chave, fmt((g.valores[c.chave] || 0) / 100)])) }));
}

// ---------------- Leitura do razão ----------------
async function carregarPlano(db) {
  const contas = (await db.query('select id, codigo, nome, tipo, natureza, analitica, linha_dre, pai_id, ativo from fin_contas')).rows;
  return { contas, porCodigo: new Map(contas.map((k) => [k.codigo, k])), porId: new Map(contas.map((k) => [k.id, k])) };
}
const carregarLinhas = async (db) => (await db.query('select * from fin_cfg_dre_linhas order by ordem, id')).rows;

const SEM_FILTROS = { area_id: null, projeto_id: null, dimensao: null, dimensao_valor: null };
async function lerFiltros(db, query) {
  const f = { ...SEM_FILTROS, area_id: idOpcional(query.area_id, 'Área'), projeto_id: idOpcional(query.projeto_id, 'Projeto') };
  if (query.dimensao) {
    const d = (await db.query('select id, codigo, nome from fin_cfg_dimensoes where codigo = $1', [String(query.dimensao)])).rows[0];
    if (!d) throw erro(400, 'Dimensão não encontrada.');
    f.dimensao = d;
    if (query.dimensao_valor) f.dimensao_valor = String(id(query.dimensao_valor, 'Valor da dimensão'));
  }
  return f;
}
function juntar(mapas) {
  const out = new Map();
  for (const m of mapas) {
    for (const [cod, s] of m || []) {
      const x = out.get(cod) || { d: 0, c: 0 };
      x.d += s.d;
      x.c += s.c;
      out.set(cod, x);
    }
  }
  return out;
}

// ---------------- DRE ----------------
const VISOES = ['mensal', 'acumulado', 'comparativo', 'trimestral', 'semestral', 'anual', 'area', 'projeto', 'dimensao', 'periodo'];

export async function montarDre(db, query = {}) {
  const visao = opcao(String(query.visao || 'mensal'), VISOES, 'Visão');
  const mes = query.mes ? mesValido(query.mes) : hojeISO().slice(0, 7);
  const ano = mes.slice(0, 4);
  const filtros = await lerFiltros(db, query);
  const modelo = opcao(query.modelo || 'padrao', ['padrao', 'innomaker'], 'Modelo');
  const regime = opcao(query.regime || 'competencia', ['competencia', 'caixa'], 'Regime');
  const [plano, configuradas] = await Promise.all([carregarPlano(db), carregarLinhas(db)]);
  const linhas = modelo === 'innomaker' ? linhasInnomaker() : configuradas;
  const prontas = prepararLinhas(linhas, plano, { estrito: false });
  const sentidos = sentidosDe(linhas);
  const movPorColuna = new Map();
  let colunas;
  let de;
  let ate = ultimoDia(mes);
  if (visao === 'periodo') {
    de = dataISO(query.de || `${ano}-01-01`, 'De');
    ate = dataISO(query.ate || ultimoDia(mes), 'Até');
    if (de > ate) throw erro(400, 'A data inicial é depois da final.');
    if (diasEntre(de, ate) > 3660) throw erro(400, 'Selecione um período de até dez anos.');
    colunas = [{ chave: 'periodo', rotulo: `${de.split('-').reverse().join('/')} a ${ate.split('-').reverse().join('/')}` }];
    const mov = await movimentos(db, { de, ate, filtros, regime });
    movPorColuna.set('periodo', juntar([...mov.values()]));
  } else if (['mensal', 'acumulado', 'comparativo', 'trimestral', 'semestral', 'anual'].includes(visao)) {
    const meses = visao === 'mensal' ? [mes] : visao === 'acumulado' ? mesesEntre(`${ano}-01`, mes) : mesesEntre(`${ano}-01`, `${ano}-12`);
    de = `${meses[0]}-01`;
    ate = ultimoDia(meses.at(-1));
    const porMes = await movimentos(db, { de, ate, chaveSql: "to_char(h.data, 'YYYY-MM')", filtros, regime });
    if (visao === 'mensal') colunas = [{ chave: mes, rotulo: rotuloMes(mes), meses: [mes] }];
    else if (visao === 'acumulado') colunas = [{ chave: 'mes', rotulo: rotuloMes(mes), meses: [mes] }, { chave: 'ano', rotulo: `Acumulado jan a ${rotuloMes(mes)}`, meses }];
    else {
      const intervalo = { comparativo: 1, trimestral: 3, semestral: 6, anual: 12 }[visao];
      colunas = [];
      for (let i = 0; i < 12; i += intervalo) colunas.push({ chave: intervalo === 1 ? meses[i] : `p${i / intervalo + 1}`,
        rotulo: intervalo === 1 ? rotuloMes(meses[i]) : intervalo === 3 ? `${i / 3 + 1}º trimestre` : intervalo === 6 ? `${i / 6 + 1}º semestre` : `Ano ${ano}`,
        meses: meses.slice(i, i + intervalo) });
      if (visao !== 'anual') colunas.push({ chave: 'total', rotulo: `Total ${ano}`, meses, resumo: true });
      const mesesMedia = inteiro(query.meses_media || Number(mes.slice(5, 7)), 'Meses da média', { min: 1, max: 12 });
      colunas.push({ chave: 'media', rotulo: `Média mensal jan–${MESES[mesesMedia - 1]}`, meses: meses.slice(0, mesesMedia), divisor: mesesMedia, resumo: true });
    }
    for (const c of colunas) movPorColuna.set(c.chave, juntar(c.meses.map((m) => porMes.get(m))));
  } else {
    const periodo = query.periodo === 'ano' ? 'ano' : 'mes';
    de = periodo === 'ano' ? `${ano}-01-01` : `${mes}-01`;
    let chaveSql;
    let chaveParam = null;
    let nomes;
    let semNome;
    if (visao === 'dimensao') {
      if (!filtros.dimensao) throw erro(400, 'Escolha a dimensão para abrir a DRE por dimensão.');
      chaveSql = "coalesce(l.dimensoes ->> $3, '')";
      chaveParam = filtros.dimensao.codigo;
      nomes = (await db.query('select id::text as id, nome from fin_cfg_dimensao_valores where dimensao_id = $1', [filtros.dimensao.id])).rows;
      semNome = `Sem ${filtros.dimensao.nome.toLowerCase()}`;
    } else {
      chaveSql = visao === 'area' ? "coalesce(l.area_id::text, '')" : "coalesce(l.projeto_id::text, '')";
      nomes = (await db.query('select id::text as id, nome from fin_centros where tipo = $1', [visao === 'area' ? 'AREA' : 'PROJETO'])).rows;
      semNome = visao === 'area' ? 'Sem área' : 'Sem projeto';
    }
    const porDim = await movimentos(db, { de, ate, chaveSql, chaveParam, filtros, regime });
    const nome = new Map(nomes.map((n) => [n.id, n.nome]));
    const chaves = [...porDim.keys()].filter((k) => k !== '').sort((a, b) => String(nome.get(a) || a).localeCompare(String(nome.get(b) || b), 'pt-BR'));
    if (porDim.has('')) chaves.push('');
    colunas = [...chaves.map((k) => ({ chave: k || 'sem', rotulo: k ? (nome.get(k) || `#${k}`) : semNome, mapa: porDim.get(k) })),
      { chave: 'total', rotulo: periodo === 'ano' ? `Total jan a ${rotuloMes(mes)}` : `Total ${rotuloMes(mes)}`, mapa: juntar([...porDim.values()]) }];
    for (const c of colunas) movPorColuna.set(c.chave, c.mapa);
  }
  const valores = new Map(colunas.map((c) => [c.chave, avaliarColuna(prontas, plano, sentidos, movPorColuna.get(c.chave))]));
  let anteriorMensal;
  if (visao === 'mensal') {
    const anterior = somarDias(de, -1).slice(0, 7);
    const m = await movimentos(db, { de: `${anterior}-01`, ate: ultimoDia(anterior), filtros, regime });
    anteriorMensal = avaliarColuna(prontas, plano, sentidos, juntar([...m.values()]));
  }
  // Média mensal usa o mesmo denominador para todas as linhas, incluindo zeros
  // e resultados negativos. Indicadores são razões dos totais, não médias de margens.
  for (const c of colunas.filter((c) => c.divisor)) for (const l of prontas) {
    const v = valores.get(c.chave).get(l.codigo);
    if (l.formato === 'MOEDA' && v != null) valores.get(c.chave).set(l.codigo, v / c.divisor);
  }
  // AV: sobre a receita líquida; na DRE Innomaker (sem receita líquida), sobre as receitas operacionais.
  const baseVertical = modelo === 'innomaker' ? 'RB' : 'RL';
  const movimentoTotal = juntar([...movPorColuna.values()]);
  // Classificada: a conta cujo mapeamento é uma linha do modelo ou é somado por M() em alguma linha.
  const codigosDre = new Set([...linhas.filter((l) => l.ativo).map((l) => l.codigo),
    ...prontas.flatMap((l) => referencias(l.arvore).filter((x) => x.f === 'M').map((x) => x.arg))]);
  const semMapeamento = plano.contas.filter((c) => ['RECEITA', 'DEDUCAO', 'CUSTO', 'DESPESA', 'FINANCEIRA', 'IR'].includes(c.tipo)
    && !codigosDre.has(c.linha_dre) && movimentoTotal.has(c.codigo)
    && (movimentoTotal.get(c.codigo).d !== movimentoTotal.get(c.codigo).c));
  // Contas que saíram do plano (ex.: plano genérico, migração 048) mas têm valor no período: reclassificar.
  const foraDoPlano = plano.contas.filter((c) => !c.ativo && c.analitica && movimentoTotal.has(c.codigo)
    && movimentoTotal.get(c.codigo).d !== movimentoTotal.get(c.codigo).c)
    .map((c) => ({ codigo: c.codigo, nome: c.nome, valor: (Math.abs(movimentoTotal.get(c.codigo).d - movimentoTotal.get(c.codigo).c) / 100).toFixed(2) }));
  return {
    visao, mes, de, ate, modelo, regime, ocultar_zeradas: query.zeradas === 'ocultar', contas_fora_do_plano: foraDoPlano, detalhamento: query.detalhamento === 'completo' ? 'completo' : 'resumo',
    analise: opcao(query.analise || 'nenhuma', ['nenhuma', 'vertical', 'horizontal', 'ambas'], 'Análise'),
    aviso: `${AVISO_DRE}${regime === 'caixa' ? ' Visão de caixa: principal baixado e adiantamentos classificados pela data financeira; juros, tarifas e avulsos pelo movimento. Adiantamentos ainda não classificados não entram nas categorias.' : ''}`,
    responsavel: texto(query.responsavel || '', 'Responsável', { max: 120 }),
    media_regra: 'Média de janeiro até o mês de referência, incluindo meses zerados e negativos. Não usa apenas os meses positivos.',
    cadastro_avisos: modelo !== 'innomaker' ? [] : GRUPOS_INNOMAKER.flatMap(([codigo, nome, tipo, natureza, mapeamento, filhos]) => [
      { codigo, nome, analitica: false }, ...filhos.map((nome, i) => ({ codigo: `${codigo}.${String(i + 1).padStart(2, '0')}`, nome, analitica: true })),
    ].filter((esperada) => {
      const c = plano.porCodigo.get(esperada.codigo);
      return !c || c.nome !== esperada.nome || c.tipo !== tipo || c.natureza !== natureza || c.analitica !== esperada.analitica || c.linha_dre !== mapeamento;
    }).map((c) => `Confira a conta ${c.codigo} (${c.nome}): o cadastro diverge da estrutura Innomaker.`)),
    contas_sem_mapeamento: semMapeamento.map((c) => ({ codigo: c.codigo, nome: c.nome })),
    filtros: { area_id: filtros.area_id, projeto_id: filtros.projeto_id, dimensao: filtros.dimensao?.codigo || null, dimensao_valor: filtros.dimensao_valor },
    colunas: colunas.map(({ chave, rotulo, resumo }) => ({ chave, rotulo, resumo: !!resumo })),
    linhas: prontas.map((l) => ({
      codigo: l.codigo, nome: l.nome, tipo: l.tipo, formato: l.formato, destaque: l.destaque, nivel: l.nivel || 0, erro: l.erro || null,
      valores: Object.fromEntries(colunas.map((c) => [c.chave, fmt(valores.get(c.chave).get(l.codigo) ?? null)])),
      analise_vertical: Object.fromEntries(colunas.map((c) => {
        const base = valores.get(c.chave).get(baseVertical), v = valores.get(c.chave).get(l.codigo);
        return [c.chave, l.formato !== 'MOEDA' || v == null || !base ? null : arred(v / Math.abs(base) * 100)];
      })),
      analise_horizontal: Object.fromEntries(colunas.map((c, i) => {
        const ant = colunas[i - 1];
        const base = ant && !c.resumo && !ant.resumo ? valores.get(ant.chave).get(l.codigo) : i === 0 && anteriorMensal ? anteriorMensal.get(l.codigo) : null, v = valores.get(c.chave).get(l.codigo);
        return [c.chave, l.formato !== 'MOEDA' || !base || v == null ? null : arred((v - base) / Math.abs(base) * 100)];
      })),
      detalhe: detalharLinha(l, plano, sentidos, movPorColuna, colunas).map((d) => ({ ...d, valores: Object.fromEntries(colunas.map((c) => [c.chave, c.divisor ? fmt(Number(d.valores[c.chave]) / c.divisor) : d.valores[c.chave]])) })),
    })),
  };
}

rotasFinRelatorios.get('/fin/dre', async (req, res) => {
  res.json(await montarDre(await obterBanco(), req.query));
});

// Filtros da tela: áreas, projetos e dimensões extras da simulação.
rotasFinRelatorios.get('/fin/dre/opcoes', async (_req, res) => {
  const db = await obterBanco();
  const [centros, dims, valores] = await Promise.all([
    db.query('select id, tipo, nome, ativo from fin_centros order by ativo desc, nome'),
    db.query('select id, codigo, nome from fin_cfg_dimensoes where ativo order by nome'),
    db.query('select id, dimensao_id, nome from fin_cfg_dimensao_valores where ativo order by nome'),
  ]);
  res.json({
    areas: centros.rows.filter((c) => c.tipo === 'AREA'),
    projetos: centros.rows.filter((c) => c.tipo === 'PROJETO'),
    dimensoes: dims.rows.map((d) => ({ ...d, valores: valores.rows.filter((v) => v.dimensao_id === d.id) })),
  });
});

// ---------------- Configuração das linhas da DRE (Administrador) ----------------
rotasFinRelatorios.get('/fin/dre/linhas', async (_req, res) => {
  res.json(await carregarLinhas(await obterBanco()));
});

function lerLinha(b, atual = {}) {
  const codigo = atual.codigo || texto(b.codigo, 'Código', { max: 16, obrigatorio: true }).toUpperCase();
  if (!/^[A-Z][A-Z0-9_]{0,15}$/.test(codigo)) throw erro(400, 'Código: use letras maiúsculas, números e _ (começando por letra), até 16 caracteres. Ex.: RB, EBITDA, DESP_ADM.');
  return {
    codigo,
    nome: texto(b.nome ?? atual.nome, 'Nome', { max: 120, obrigatorio: true }),
    formula: texto(normalizarFormula(b.formula ?? atual.formula), 'Fórmula', { max: 500, obrigatorio: true }),
    ordem: inteiro(b.ordem === '' || b.ordem == null ? (atual.ordem ?? 0) : b.ordem, 'Ordem', { min: 0, max: 100000 }),
    sentido: opcao(b.sentido || atual.sentido || 'C', ['C', 'D'], 'Sentido'),
    tipo: opcao(b.tipo || atual.tipo || 'LINHA', ['LINHA', 'INDICADOR'], 'Tipo'),
    formato: opcao(b.formato || atual.formato || 'MOEDA', ['MOEDA', 'PERCENTUAL'], 'Formato'),
    destaque: b.destaque === undefined ? Boolean(atual.destaque) : bool(b.destaque),
    ativo: b.ativo === undefined ? (atual.ativo ?? true) : bool(b.ativo),
  };
}

rotasFinRelatorios.post('/fin/dre/linhas', exigirPerfil('ADMINISTRADOR'), mutacao(async ({ q, avisar }, req) => {
  const d = lerLinha(req.body);
  const linhas = await carregarLinhas(q);
  if (linhas.some((l) => l.codigo === d.codigo)) throw erro(409, `Já existe a linha ${d.codigo}.`);
  prepararLinhas([...linhas, { ...d, id: 0 }], await carregarPlano(q));
  const nova = (await q.query(
    `insert into fin_cfg_dre_linhas (ordem, codigo, nome, formula, sentido, tipo, formato, destaque, ativo)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning *`,
    [d.ordem, d.codigo, d.nome, d.formula, d.sentido, d.tipo, d.formato, d.destaque, d.ativo],
  )).rows[0];
  avisar('fin_teste', nova.id);
  return { status: 201, corpo: nova };
}));

rotasFinRelatorios.put('/fin/dre/linhas/:id', exigirPerfil('ADMINISTRADOR'), mutacao(async ({ q, avisar }, req) => {
  const atual = await buscarOu404(q, 'fin_cfg_dre_linhas', id(req.params.id));
  if (atual.versao !== versao(req.body.versao)) throw erro(409, 'Outra pessoa alterou esta linha da DRE. A tela foi atualizada.');
  const d = lerLinha(req.body, atual);
  const linhas = (await carregarLinhas(q)).map((l) => (l.id === atual.id ? { ...l, ...d } : l));
  prepararLinhas(linhas, await carregarPlano(q));
  const nova = (await q.query(
    `update fin_cfg_dre_linhas set ordem = $2, nome = $3, formula = $4, sentido = $5, tipo = $6, formato = $7, destaque = $8, ativo = $9,
       atualizado_em = now(), versao = versao + 1 where id = $1 returning *`,
    [atual.id, d.ordem, d.nome, d.formula, d.sentido, d.tipo, d.formato, d.destaque, d.ativo],
  )).rows[0];
  avisar('fin_teste', nova.id);
  return { corpo: nova };
}));

// Volta às linhas da estrutura mínima (apaga as linhas criadas e desfaz as edições).
rotasFinRelatorios.post('/fin/dre/restaurar', exigirPerfil('ADMINISTRADOR'), mutacao(async ({ q, avisar }) => {
  await q.query('delete from fin_cfg_dre_linhas');
  for (const l of DRE_PADRAO) {
    await q.query(
      `insert into fin_cfg_dre_linhas (ordem, codigo, nome, formula, sentido, tipo, formato, destaque) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [l.ordem, l.codigo, l.nome, l.formula, l.sentido, l.tipo, l.formato, l.destaque],
    );
  }
  avisar('fin_teste', 0);
  return { corpo: { ok: true, linhas: DRE_PADRAO.length } };
}));

// Testa uma fórmula antes de salvar: confere e mostra o valor no mês (padrão: o mês atual).
// codigo: a linha que vai receber a fórmula (para conferir referências circulares).
rotasFinRelatorios.get('/fin/dre/validar', async (req, res) => {
  const db = await obterBanco();
  const formula = normalizarFormula(req.query.formula);
  const codigo = String(req.query.codigo || '').trim().toUpperCase();
  const mes = req.query.mes ? mesValido(req.query.mes) : hojeISO().slice(0, 7);
  const [plano, linhas] = await Promise.all([carregarPlano(db), carregarLinhas(db)]);
  const existe = linhas.find((l) => l.codigo === codigo);
  const alvo = existe ? codigo : codigo || '_TESTE';
  const teste = existe
    ? linhas.map((l) => (l === existe ? { ...l, formula, ativo: true } : l))
    : [...linhas, { id: 0, codigo: alvo, nome: 'Teste', formula, sentido: 'C', tipo: 'LINHA', formato: 'MOEDA', destaque: false, ativo: true, ordem: 99999 }];
  const prontas = prepararLinhas(teste, plano);
  const mov = juntar([...(await movimentos(db, { de: `${mes}-01`, ate: ultimoDia(mes) })).values()]);
  const valores = avaliarColuna(prontas, plano, sentidosDe(teste), mov);
  res.json({ ok: true, mes, rotulo: rotuloMes(mes), valor: fmt(valores.get(alvo) ?? null), formato: existe?.formato || 'MOEDA' });
});

// ---------------- Balanço patrimonial gerencial ----------------
const SECAO = (tipo) => ({ ATIVO: 'ativo', PASSIVO: 'passivo', PL: 'pl' }[tipo] || 'resultado');

rotasFinRelatorios.get('/fin/balanco', async (req, res) => {
  const db = await obterBanco();
  const data = dataISO(req.query.data || hojeISO(), 'Data');
  const inicioAno = `${data.slice(0, 4)}-01-01`;
  const contas = (await db.query(`select k.id, k.codigo, k.nome, k.tipo, k.natureza, k.analitica, k.pai_id,
      coalesce(sum(x.debito), 0) as d, coalesce(sum(x.credito), 0) as c,
      coalesce(sum(x.debito) filter (where x.data >= $2), 0) as d_ano, coalesce(sum(x.credito) filter (where x.data >= $2), 0) as c_ano
    from fin_contas k left join (select l.conta_id, l.debito, l.credito, h.data from fin_lancamento_linhas l
        join fin_lancamentos h on h.id = l.lancamento_id where h.data <= $1) x on x.conta_id = k.id
    group by k.id`, [data, inicioAno])).rows;
  const porId = new Map(contas.map((k) => [k.id, { ...k, secao: SECAO(k.tipo), saldo: 0 }]));
  const totais = { ativo: 0, passivo: 0, pl: 0, resultado: 0, exercicio: 0 };
  for (const k of porId.values()) {
    if (!k.analitica) continue;
    const d = cent(k.d);
    const c = cent(k.c);
    const v = k.secao === 'ativo' ? d - c : c - d;
    totais[k.secao] += v;
    if (k.secao === 'resultado') totais.exercicio += cent(k.c_ano) - cent(k.d_ano);
    k.saldo += v;
    // Soma nos grupos da mesma seção (o grupo raiz, que mistura seções, fica de fora).
    for (let p = porId.get(k.pai_id); p && p.secao === k.secao && p.codigo.includes('.'); p = porId.get(p.pai_id)) p.saldo += v;
  }
  const secao = (nome) => ({
    total: reais(totais[nome]),
    contas: [...porId.values()].filter((k) => k.secao === nome && k.codigo.includes('.') && k.saldo)
      .sort((a, b) => compararCodigos(a.codigo, b.codigo))
      .map((k) => ({ id: k.id, codigo: k.codigo, nome: k.nome, analitica: k.analitica, nivel: k.codigo.split('.').length - 2, saldo: reais(k.saldo) })),
  });
  const passivoPl = totais.passivo + totais.pl + totais.resultado;
  res.json({
    data,
    ativo: secao('ativo'), passivo: secao('passivo'), pl: secao('pl'),
    resultado: { exercicio: reais(totais.exercicio), anteriores: reais(totais.resultado - totais.exercicio), total: reais(totais.resultado) },
    total_ativo: reais(totais.ativo), total_passivo_pl: reais(passivoPl),
    fecha: totais.ativo === passivoPl, diferenca: reais(totais.ativo - passivoPl),
  });
});

// ---------------- Aging e prazos médios ----------------
export const FAIXAS_AGING = [
  ['a_vencer', 'A vencer'], ['d1_30', '1 a 30 dias'], ['d31_60', '31 a 60 dias'], ['d61_90', '61 a 90 dias'], ['d90', 'Mais de 90 dias'],
];
const faixaDe = (dias) => (dias <= 0 ? 'a_vencer' : dias <= 30 ? 'd1_30' : dias <= 60 ? 'd31_60' : dias <= 90 ? 'd61_90' : 'd90');

// Saldo de cada título na data: só contam as baixas e alocações até a data (estornadas não contam).
const SALDO_NA_DATA = (t, data) => `${t}.valor
  - coalesce((select sum(bi.principal) from fin_baixa_itens bi join fin_baixas b on b.id = bi.baixa_id
       where bi.titulo_id = ${t}.id and b.estornada_em is null and b.data <= ${data}), 0)
  - coalesce((select sum(a.valor) from fin_alocacoes a where a.titulo_id = ${t}.id and a.estornada_em is null and a.data <= ${data}), 0)`;

rotasFinRelatorios.get('/fin/aging', async (req, res) => {
  const db = await obterBanco();
  const tipo = opcao(String(req.query.tipo || 'RECEBER'), ['PAGAR', 'RECEBER'], 'Tipo');
  const data = dataISO(req.query.data || hojeISO(), 'Data');
  const titulos = (await db.query(`select * from (select t.id, t.codigo, t.descricao, t.documento, t.emissao, t.competencia, t.vencimento, t.valor,
        t.fornecedor_id, t.cliente_id, t.colaborador_id, coalesce(f.nome, cl.nome, u.nome, '') as favorecido_nome, ${SALDO_NA_DATA('t', '$2')} as saldo
      from fin_titulos t left join fin_pessoas f on f.id = t.fornecedor_id left join fin_pessoas cl on cl.id = t.cliente_id
      left join fin_pessoas u on u.id = t.colaborador_id
     where t.tipo = $1 and t.cancelado_em is null and not t.previsto and t.emissao <= $2) x
    where x.saldo > 0 order by x.vencimento, x.id`, [tipo, data])).rows
    .map((t) => { const dias = diasEntre(t.vencimento, data); return { ...t, saldo: reais(cent(t.saldo)), dias, faixa: faixaDe(dias) }; });
  const faixas = FAIXAS_AGING.map(([chave, rotulo]) => {
    const da = titulos.filter((t) => t.faixa === chave);
    return { chave, rotulo, quantidade: da.length, valor: reais(da.reduce((s, t) => s + cent(t.saldo), 0)) };
  });
  const total = titulos.reduce((s, t) => s + cent(t.saldo), 0);
  const grupos = new Map();
  for (const t of titulos) {
    const nome = t.favorecido_nome || 'Sem favorecido';
    if (!grupos.has(nome)) grupos.set(nome, { nome, total: 0, ...Object.fromEntries(FAIXAS_AGING.map(([k]) => [k, 0])) });
    const g = grupos.get(nome);
    g[t.faixa] += cent(t.saldo);
    g.total += cent(t.saldo);
  }
  const porFavorecido = [...grupos.values()].sort((a, b) => b.total - a.total)
    .map((g) => ({ ...g, total: reais(g.total), ...Object.fromEntries(FAIXAS_AGING.map(([k]) => [k, reais(g[k])])) }));
  res.json({
    tipo, data, total: reais(total), vencido: reais(total - cent(faixas[0].valor)),
    percentual_vencido: pctDe(total - cent(faixas[0].valor), total), faixas, por_favorecido: porFavorecido, titulos,
  });
});

// Prazo médio (dias entre a emissão e o pagamento ou recebimento) e atraso médio (dias entre o
// vencimento e a baixa), ponderados pelo valor baixado no período. Estornos não contam.
rotasFinRelatorios.get('/fin/prazos', async (req, res) => {
  const db = await obterBanco();
  const ate = dataISO(req.query.ate || hojeISO(), 'Até');
  const de = dataISO(req.query.de || `${ate.slice(0, 4)}-01-01`, 'De');
  const rows = (await db.query(`select t.tipo, coalesce(sum(bi.principal), 0) as base,
      coalesce(sum(bi.principal * (b.data - t.emissao)), 0) as prazo, coalesce(sum(bi.principal * (b.data - t.vencimento)), 0) as atraso,
      count(distinct t.id)::int as titulos
    from fin_baixa_itens bi join fin_baixas b on b.id = bi.baixa_id join fin_titulos t on t.id = bi.titulo_id
    where b.estornada_em is null and b.data between $1 and $2 and bi.principal > 0
    group by t.tipo`, [de, ate])).rows;
  const de1 = (tipo) => {
    const r = rows.find((x) => x.tipo === tipo);
    if (!r || !Number(r.base)) return { prazo_medio: null, atraso_medio: null, base: '0.00', titulos: 0 };
    return {
      prazo_medio: Math.round((Number(r.prazo) / Number(r.base)) * 10) / 10,
      atraso_medio: Math.round((Number(r.atraso) / Number(r.base)) * 10) / 10,
      base: reais(cent(r.base)), titulos: r.titulos,
    };
  };
  res.json({ de, ate, receber: de1('RECEBER'), pagar: de1('PAGAR') });
});

// ---------------- Resultado por projeto e por área; top despesas ----------------
const TIPOS_RESULTADO = ['RECEITA', 'DEDUCAO', 'CUSTO', 'DESPESA', 'FINANCEIRA', 'IR'];
const ehDespesa = (k) => ['CUSTO', 'DESPESA'].includes(k.tipo) || (k.tipo === 'FINANCEIRA' && k.natureza === 'D');

function periodo(query) {
  const ate = dataISO(query.ate || hojeISO(), 'Até');
  const de = dataISO(query.de || `${ate.slice(0, 4)}-01-01`, 'De');
  if (de > ate) throw erro(400, 'A data inicial é depois da final.');
  return { de, ate };
}

rotasFinRelatorios.get('/fin/resultado', async (req, res) => {
  const db = await obterBanco();
  const dimensao = opcao(String(req.query.dimensao || 'projeto'), ['projeto', 'area'], 'Dimensão');
  const { de, ate } = periodo(req.query);
  const col = dimensao === 'area' ? 'l.area_id' : 'l.projeto_id';
  const rows = (await db.query(`select ${col} as dim, k.tipo, sum(l.debito) as d, sum(l.credito) as c
      from fin_lancamento_linhas l join fin_lancamentos h on h.id = l.lancamento_id join fin_contas k on k.id = l.conta_id
     where h.data between $1 and $2 and k.tipo = any($3) group by 1, 2`, [de, ate, TIPOS_RESULTADO])).rows;
  const centros = (await db.query('select id, nome, ativo from fin_centros where tipo = $1 order by nome', [dimensao === 'area' ? 'AREA' : 'PROJETO'])).rows;
  const vazio = () => ({ receita: 0, deducoes: 0, custos: 0, despesas: 0, financeiro: 0, ir: 0 });
  const porDim = new Map();
  for (const r of rows) {
    const k = r.dim ?? null;
    if (!porDim.has(k)) porDim.set(k, vazio());
    const v = porDim.get(k);
    const s = { d: cent(r.d), c: cent(r.c) };
    if (r.tipo === 'RECEITA') v.receita += sinal('C', s);
    else if (r.tipo === 'DEDUCAO') v.deducoes += sinal('D', s);
    else if (r.tipo === 'CUSTO') v.custos += sinal('D', s);
    else if (r.tipo === 'DESPESA') v.despesas += sinal('D', s);
    else if (r.tipo === 'FINANCEIRA') v.financeiro += sinal('C', s);
    else v.ir += sinal('D', s);
  }
  const linha = (idC, nome, v, extra = {}) => {
    const liquida = v.receita - v.deducoes;
    const contribuicao = liquida - v.custos;
    const resultado = contribuicao - v.despesas + v.financeiro - v.ir;
    return {
      id: idC, nome, ...extra,
      receita: reais(v.receita), deducoes: reais(v.deducoes), receita_liquida: reais(liquida), custos: reais(v.custos),
      margem_contribuicao: reais(contribuicao), despesas: reais(v.despesas), financeiro: reais(v.financeiro), ir: reais(v.ir),
      resultado: reais(resultado), margem_contribuicao_pct: pctDe(contribuicao, liquida), margem_pct: pctDe(resultado, liquida),
    };
  };
  const linhas = centros.filter((c) => c.ativo || porDim.has(c.id)).map((c) => linha(c.id, c.nome, porDim.get(c.id) || vazio(), { ativo: c.ativo }));
  if (porDim.has(null)) linhas.push(linha(null, dimensao === 'area' ? 'Sem área' : 'Sem projeto', porDim.get(null)));
  const total = vazio();
  for (const v of porDim.values()) for (const k of Object.keys(total)) total[k] += v[k];
  res.json({ dimensao, de, ate, linhas, total: linha(null, 'Total', total) });
});

rotasFinRelatorios.get('/fin/top-despesas', async (req, res) => {
  const db = await obterBanco();
  const { de, ate } = periodo(req.query);
  const limite = inteiro(req.query.limite || 10, 'Limite', { min: 1, max: 100 });
  const rows = (await db.query(`select k.id, k.codigo, k.nome, k.tipo, k.natureza, l.area_id, l.projeto_id, sum(l.debito) as d, sum(l.credito) as c
      from fin_lancamento_linhas l join fin_lancamentos h on h.id = l.lancamento_id join fin_contas k on k.id = l.conta_id
     where h.data between $1 and $2 and k.tipo in ('CUSTO', 'DESPESA', 'FINANCEIRA') group by 1, 2, 3, 4, 5, 6, 7`, [de, ate])).rows
    .filter(ehDespesa);
  const centros = new Map((await db.query('select id, nome from fin_centros')).rows.map((c) => [c.id, c.nome]));
  const agrupar = (chave, nome) => {
    const m = new Map();
    for (const r of rows) {
      const k = chave(r);
      const x = m.get(k) || { ...nome(r), valor: 0 };
      x.valor += cent(r.d) - cent(r.c);
      m.set(k, x);
    }
    return [...m.values()].filter((x) => x.valor > 0).sort((a, b) => b.valor - a.valor);
  };
  const porConta = agrupar((r) => r.id, (r) => ({ id: r.id, codigo: r.codigo, nome: r.nome }));
  const total = porConta.reduce((s, x) => s + x.valor, 0);
  const saida = (lista) => lista.slice(0, limite).map((x) => ({ ...x, valor: reais(x.valor), percentual: pctDe(x.valor, total) }));
  res.json({
    de, ate, total: reais(total),
    por_conta: saida(porConta),
    por_area: saida(agrupar((r) => r.area_id ?? 0, (r) => ({ id: r.area_id, nome: r.area_id ? centros.get(r.area_id) : 'Sem área' }))),
    por_projeto: saida(agrupar((r) => r.projeto_id ?? 0, (r) => ({ id: r.projeto_id, nome: r.projeto_id ? centros.get(r.projeto_id) : 'Sem projeto' }))),
  });
});

// ---------------- Dashboard ----------------
// Previsto x realizado do mês, se o módulo Planejamento tiver orçamento. A tabela é do outro módulo:
// a consulta descobre as colunas e, se o formato não for reconhecido, o cartão simplesmente não aparece.
async function resumoOrcamento(db, mes, plano) {
  try {
    const cols = (await db.query(`select table_name as t, column_name as c from information_schema.columns
      where table_schema = current_schema() and table_name in ('fin_orcamentos', 'fin_orcamento', 'fin_orcamento_linhas', 'fin_orcamento_itens')`)).rows;
    const tabelas = new Map();
    for (const r of cols) { if (!tabelas.has(r.t)) tabelas.set(r.t, new Set()); tabelas.get(r.t).add(r.c); }
    let sql = null;
    for (const [t, c] of tabelas) {
      if (!c.has('conta_id') || !c.has('valor')) continue;
      if (c.has('ano') && c.has('mes')) sql = `select conta_id, sum(valor) as v from ${t} where ano = $1 and mes = $2${c.has('ativo') ? ' and ativo' : ''} group by conta_id`;
      else if (c.has('competencia')) sql = `select conta_id, sum(valor) as v from ${t} where to_char(competencia, 'YYYY-MM') = $3${c.has('ativo') ? ' and ativo' : ''} group by conta_id`;
      if (sql) { sql = { texto: sql, tabela: t }; break; }
    }
    if (!sql) return null;
    const orcado = (await db.query(sql.texto, [Number(mes.slice(0, 4)), Number(mes.slice(5, 7)), mes].slice(0, sql.texto.includes('$3') ? 3 : 2))).rows;
    if (!orcado.length) return null;
    const mov = juntar([...(await movimentos(db, { de: `${mes}-01`, ate: ultimoDia(mes) })).values()]);
    const t = { orc_rec: 0, orc_desp: 0, real_rec: 0, real_desp: 0 };
    for (const o of orcado) {
      const k = plano.porId.get(o.conta_id);
      if (!k) continue;
      if (k.tipo === 'RECEITA') t.orc_rec += cent(o.v);
      else if (ehDespesa(k) || k.tipo === 'DEDUCAO') t.orc_desp += cent(o.v);
    }
    for (const [cod, s] of mov) {
      const k = plano.porCodigo.get(cod);
      if (!k) continue;
      if (k.tipo === 'RECEITA') t.real_rec += sinal('C', s);
      else if (ehDespesa(k) || k.tipo === 'DEDUCAO') t.real_desp += sinal('D', s);
    }
    return {
      mes, rotulo: rotuloMes(mes),
      receitas: { orcado: reais(t.orc_rec), realizado: reais(t.real_rec), variacao_pct: t.orc_rec ? pctDe(t.real_rec - t.orc_rec, t.orc_rec) : null },
      despesas: { orcado: reais(t.orc_desp), realizado: reais(t.real_desp), variacao_pct: t.orc_desp ? pctDe(t.real_desp - t.orc_desp, t.orc_desp) : null },
    };
  } catch {
    return null;
  }
}

rotasFinRelatorios.get('/fin/dashboard', async (req, res) => {
  const db = await obterBanco();
  const data = dataISO(req.query.data || hojeISO(), 'Data');
  const limite30 = somarDias(data, 30);
  const [contas, abertos, compromissos, futuros, baseInad, aprovacoes, plano, foraDoPlano] = await Promise.all([
    db.query(`select b.id, b.nome, b.tipo, coalesce((select sum(m.valor) from fin_movimentos m where m.conta_bancaria_id = b.id and m.data <= $1), 0) as saldo
      from fin_contas_bancarias b where b.ativo order by b.nome`, [data]),
    db.query(`select * from (select t.id, t.codigo, t.tipo, t.descricao, t.vencimento, coalesce(f.nome, cl.nome, u.nome, '') as favorecido_nome,
        t.valor - ${LIQUIDADO_SQL('t')} as saldo
      from fin_titulos t left join fin_pessoas f on f.id = t.fornecedor_id left join fin_pessoas cl on cl.id = t.cliente_id
      left join fin_pessoas u on u.id = t.colaborador_id where t.cancelado_em is null and not t.previsto) x where x.saldo > 0 order by x.vencimento, x.id`),
    db.query(`select data_prevista as data, valor from fin_compromissos where status = 'ABERTO' and data_prevista <= $1`, [limite30]),
    db.query('select data, sum(valor) as valor from fin_movimentos where data > $1 and data <= $2 group by data', [data, limite30]),
    db.query(`select coalesce(sum(t.valor), 0) as base from fin_titulos t
      where t.tipo = 'RECEBER' and t.cancelado_em is null and not t.previsto and t.vencimento < $1`, [data]),
    db.query(`select id, tipo, entidade, entidade_id, descricao, valor, aviso, criado_em, count(*) over ()::int as total
      from fin_aprovacoes where status = 'PENDENTE' order by criado_em, id limit 5`),
    carregarPlano(db),
    // Títulos em categoria que saiu do plano: precisam ser reclassificados para a DRE fechar.
    db.query(`select t.tipo, count(*)::int as n from fin_titulos t join fin_contas k on k.id = t.conta_id
      where not k.ativo and t.cancelado_em is null group by t.tipo`),
  ]);
  const titulos = abertos.rows.map((t) => ({ ...t, s: cent(t.saldo) }));
  const caixa = contas.rows.reduce((s, c) => s + cent(c.saldo), 0);
  const janela = (tipo) => {
    const lista = titulos.filter((t) => t.tipo === tipo);
    const ate = (n) => lista.filter((t) => t.vencimento >= data && t.vencimento <= somarDias(data, n)).reduce((s, t) => s + t.s, 0);
    const vencido = lista.filter((t) => t.vencimento < data).reduce((s, t) => s + t.s, 0);
    return {
      vencido: reais(vencido), d7: reais(ate(7)), d15: reais(ate(15)), d30: reais(ate(30)),
      aberto: reais(lista.reduce((s, t) => s + t.s, 0)), vencidos: lista.filter((t) => t.vencimento < data).length,
    };
  };
  // Saldo projetado dia a dia nos próximos 30 dias: o vencido entra hoje; depois, cada título no vencimento,
  // os compromissos (compras aprovadas ainda não faturadas) na data prevista e os movimentos já lançados com data futura.
  const fluxo = new Map(), entradas = new Map(), saidas = new Map();
  const somar = (dia, v) => {
    fluxo.set(dia, (fluxo.get(dia) || 0) + v);
    const lado = v >= 0 ? entradas : saidas;
    lado.set(dia, (lado.get(dia) || 0) + Math.abs(v));
  };
  for (const t of titulos) if (t.vencimento <= limite30) somar(t.vencimento < data ? data : t.vencimento, t.tipo === 'RECEBER' ? t.s : -t.s);
  for (const c of compromissos.rows) somar(c.data < data ? data : c.data, -cent(c.valor));
  for (const m of futuros.rows) somar(m.data, cent(m.valor));
  let saldo = caixa;
  let minimo = { data, saldo: caixa };
  const serie = [];
  for (let i = 0; i <= 30; i++) {
    const dia = somarDias(data, i);
    saldo += fluxo.get(dia) || 0;
    serie.push({ data: dia, saldo: reais(saldo), entrada: reais(entradas.get(dia) || 0), saida: reais(saidas.get(dia) || 0) });
    if (saldo < minimo.saldo) minimo = { data: dia, saldo };
  }
  const saldoMinimo = cent(Number(await cfg(db, 'saldo_minimo_alerta', 0)) || 0);
  const alertas = [];
  for (const c of contas.rows) {
    if (cent(c.saldo) < 0) alertas.push({ tipo: 'CONTA_NEGATIVA', mensagem: `${c.nome} está com saldo negativo (${reais(cent(c.saldo)).replace('.', ',')}).`, valor: reais(cent(c.saldo)) });
  }
  const primeiroAbaixo = serie.find((p) => cent(Number(p.saldo)) < saldoMinimo);
  if (primeiroAbaixo) {
    alertas.push({
      tipo: 'SALDO_PROJETADO', data: primeiroAbaixo.data, valor: primeiroAbaixo.saldo,
      mensagem: `O saldo projetado fica ${saldoMinimo ? 'abaixo do mínimo configurado' : 'negativo'} em ${primeiroAbaixo.data.split('-').reverse().join('/')} (${primeiroAbaixo.saldo.replace('.', ',')}).`,
    });
  }
  // Inadimplência: do que já venceu a receber, quanto ainda não foi recebido.
  const vencidoReceber = titulos.filter((t) => t.tipo === 'RECEBER' && t.vencimento < data).reduce((s, t) => s + t.s, 0);
  const base = cent(baseInad.rows[0].base);
  const dre = await montarDre(db, { visao: 'mensal', mes: data.slice(0, 7) });
  const linhaDre = (cod) => dre.linhas.find((l) => l.codigo === cod)?.valores[data.slice(0, 7)] ?? null;
  const rl = linhaDre('RL');
  const rlq = linhaDre('RLQ');
  res.json({
    data,
    contas: contas.rows.map((c) => ({ id: c.id, nome: c.nome, tipo: c.tipo, saldo: reais(cent(c.saldo)) })),
    caixa: reais(caixa),
    receber: janela('RECEBER'), pagar: janela('PAGAR'),
    projecao: { saldo_30: reais(saldo), minimo: { data: minimo.data, saldo: reais(minimo.saldo) }, serie },
    inadimplencia: { valor: reais(vencidoReceber), base: reais(base), percentual: pctDe(vencidoReceber, base) },
    resultado_mes: {
      mes: data.slice(0, 7), rotulo: rotuloMes(data.slice(0, 7)), receita_liquida: rl, resultado: rlq,
      margem: rl != null && rlq != null && Number(rl) ? arred((Number(rlq) / Number(rl)) * 100) : null,
    },
    orcamento: await resumoOrcamento(db, data.slice(0, 7), plano),
    vencimentos_hoje: titulos.filter((t) => t.vencimento === data).map(({ s, ...t }) => ({ ...t, saldo: reais(s) })),
    aprovacoes: { pendentes: aprovacoes.rows[0]?.total || 0, lista: aprovacoes.rows.map(({ total, ...a }) => a) },
    fora_do_plano: Object.fromEntries(['PAGAR', 'RECEBER'].map((tipo) => [tipo, foraDoPlano.rows.find((x) => x.tipo === tipo)?.n || 0])),
    alertas,
  });
});
