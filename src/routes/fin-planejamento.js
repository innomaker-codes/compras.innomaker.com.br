// Financeiro teste · Planejamento (docs/financeiro-erp.md, itens 5.6 e 5.8):
// - Fluxo de caixa: realizado (movimentos) e projetado (títulos em aberto, recorrências ainda não geradas e
//   compras aprovadas não faturadas = comprometido), horizontes 7/15/30/60/90, visões diária/semanal/mensal,
//   por conta e consolidado, cenários e alerta de saldo projetado abaixo do mínimo.
// - Orçamento: grade conta × área × mês e por projeto, cópia do ano anterior e importação de CSV.
// - Previsto x Realizado: orçado contra o razão por competência, com variação e destaque.
// - Controle de orçamento (Ignorar, Avisar ou Bloquear) e Projetos (orçado, realizado, receita, margem, situação).
// Tudo dentro da simulação (tabelas fin_*). Nada é calculado a partir do sistema real.
import { Router } from 'express';
import { guardaFin, exigirPerfil, cfg, gravarCfg } from '../lib/fin-base.js';
import { mutacao, buscarOu404 } from '../lib/mutacao.js';
import { obterBanco } from '../db/index.js';
import { id, idOpcional, opcao, decimal, dataISO, erro, hojeISO, bool, inteiro, versao } from '../lib/http.js';
import { cent, reais, LIQUIDADO_SQL, STATUS_SQL, somarMeses } from '../lib/financeiro.js';
import {
  SQL_TIPOS_RESULTADO, SQL_REALIZADO, ACOES_ORCAMENTO, chaveCelula, contaOrcamento, areaComPadrao, gravarCelula, conferirOrcamento,
} from '../lib/fin-orcamento.js';

export const rotasFinPlanejamento = Router();
guardaFin(rotasFinPlanejamento);

const real = (c) => Number(reais(c));
const SITUACOES_PROJETO = ['PLANEJADO', 'EM_ANDAMENTO', 'SUSPENSO', 'CONCLUIDO', 'CANCELADO'];

// ---------------- Datas (texto AAAA-MM-DD, sem fuso) ----------------
const somaDias = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const difDias = (a, b) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000);
const segunda = (iso) => somaDias(iso, -((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7));
const fimDoMes = (iso) => {
  const [a, m] = iso.split('-').map(Number);
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
};
const maior = (a, b) => (a > b ? a : b);

// =====================================================================================================
// Fluxo de caixa
// =====================================================================================================
// Cenários (premissas registradas no docs/financeiro-erp.md):
// - otimista: todo título entra ou sai no vencimento; os vencidos, hoje.
// - realista: recebimentos atrasam o atraso médio de cada cliente (média ponderada pelo valor das baixas já
//   feitas; sem histórico, a média geral; atraso negativo conta como zero). Pagamentos no vencimento.
// - pessimista: recebimentos atrasam o atraso médio do cliente + 30 dias, e os a receber vencidos há mais de
//   90 dias ficam fora (risco de inadimplência). Pagamentos no vencimento.
// Sempre: o que venceu e não foi pago entra hoje; comprometido (compra aprovada não faturada) sai na data
// prevista; ocorrências de recorrências ainda não geradas entram como "previsto"; título previsto (não
// confirmado) aparece separado mas entra no saldo projetado.
const CENARIOS = ['otimista', 'realista', 'pessimista'];
const ATRASO_PESSIMISTA = 30;
const RISCO_DIAS = 90;

// Atraso médio (dias) por cliente, ponderado pelo valor recebido.
async function atrasosPorCliente(db) {
  const r = (await db.query(`select t.cliente_id, p.nome,
      sum(bi.principal * (b.data - t.vencimento)) / nullif(sum(bi.principal), 0) as atraso, count(distinct t.id)::int as titulos
    from fin_baixa_itens bi join fin_baixas b on b.id = bi.baixa_id join fin_titulos t on t.id = bi.titulo_id
    left join fin_pessoas p on p.id = t.cliente_id
    where t.tipo = 'RECEBER' and b.estornada_em is null and bi.principal > 0
    group by t.cliente_id, p.nome order by p.nome`)).rows;
  const geral = (await db.query(`select sum(bi.principal * (b.data - t.vencimento)) / nullif(sum(bi.principal), 0) as atraso
    from fin_baixa_itens bi join fin_baixas b on b.id = bi.baixa_id join fin_titulos t on t.id = bi.titulo_id
    where t.tipo = 'RECEBER' and b.estornada_em is null and bi.principal > 0`)).rows[0]?.atraso;
  return {
    clientes: r.map((x) => ({ cliente_id: x.cliente_id, nome: x.nome || '—', atraso: Math.round(Number(x.atraso || 0) * 10) / 10, titulos: x.titulos })),
    geral: geral == null ? null : Math.round(Number(geral) * 10) / 10,
  };
}

// Conta que recebe a projeção na visão por conta: a configurada (se existir e estiver ativa) ou a primeira
// conta corrente ativa (senão, a primeira ativa).
async function contaPadraoFluxo(db) {
  const cfgId = await cfg(db, 'fluxo_conta_padrao');
  if (cfgId) {
    const c = (await db.query('select id, nome from fin_contas_bancarias where id = $1 and ativo', [Number(cfgId)])).rows[0];
    if (c) return c;
  }
  return (await db.query("select id, nome from fin_contas_bancarias where ativo order by (tipo = 'CORRENTE') desc, id limit 1")).rows[0] || null;
}

// Itens projetados de hoje em diante (centavos). Cada item: { data, data_original, tipo, categoria, valor, ... }.
async function itensProjetados(db, { hoje, fim, cenario, atrasos }) {
  const porCliente = new Map(atrasos.clientes.map((c) => [c.cliente_id, c.atraso]));
  const atrasoDe = (clienteId) => {
    if (cenario === 'otimista') return 0;
    const base = Math.max(0, Math.round(porCliente.get(clienteId) ?? atrasos.geral ?? 0));
    return cenario === 'pessimista' ? base + ATRASO_PESSIMISTA : base;
  };
  const itens = [];
  const fora = { risco: 0, apos: { receber: 0, pagar: 0 } };
  const incluir = (item) => {
    if (item.data > fim) {
      fora.apos[item.tipo === 'RECEBER' ? 'receber' : 'pagar'] += item.valor;
      return;
    }
    itens.push(item);
  };

  // Títulos com saldo (confirmados e previstos).
  const titulos = (await db.query(`select * from (select t.id, t.codigo, t.tipo, t.descricao, t.vencimento, t.previsto, t.cliente_id, t.origem,
      coalesce(f.nome, cl.nome, u.nome, '') as favorecido, t.valor - ${LIQUIDADO_SQL('t')} as saldo
    from fin_titulos t left join fin_pessoas f on f.id = t.fornecedor_id left join fin_pessoas cl on cl.id = t.cliente_id
    left join fin_pessoas u on u.id = t.colaborador_id
    where t.cancelado_em is null) x where x.saldo > 0.005`)).rows;
  for (const t of titulos) {
    const valor = cent(t.saldo);
    const receber = t.tipo === 'RECEBER';
    if (receber && cenario === 'pessimista' && t.vencimento < somaDias(hoje, -RISCO_DIAS)) {
      fora.risco += valor;
      continue;
    }
    const atraso = receber ? atrasoDe(t.cliente_id) : 0;
    incluir({
      data: maior(somaDias(t.vencimento, atraso), hoje), data_original: t.vencimento, tipo: t.tipo, categoria: t.previsto ? 'PREVISTO' : 'TITULO',
      valor, descricao: t.descricao, favorecido: t.favorecido, codigo: t.codigo, titulo_id: t.id, atraso,
    });
  }

  // Ocorrências futuras de recorrências que ainda não viraram título (chave rec:{id}:{data}, como na geração).
  const recorrencias = (await db.query(`select r.*, coalesce(f.nome, c.nome, '') as favorecido from fin_recorrencias r
    left join fin_pessoas f on f.id = r.fornecedor_id left join fin_pessoas c on c.id = r.cliente_id where r.ativo`)).rows;
  const geradas = new Set((await db.query("select chave from fin_titulos where chave like 'rec:%'")).rows.map((x) => x.chave));
  for (const r of recorrencias) {
    const inicio = String(r.inicio).slice(0, 10);
    const ate = r.fim ? String(r.fim).slice(0, 10) : null;
    for (let n = 0, d = somarMeses(inicio, 0, r.dia); n < 240 && d <= fim && (!ate || d <= ate); n++, d = somarMeses(inicio, n * r.meses, r.dia)) {
      if (d < inicio || d < hoje || geradas.has(`rec:${r.id}:${d}`)) continue;
      const receber = r.tipo === 'RECEBER';
      const atraso = receber ? atrasoDe(r.cliente_id) : 0;
      incluir({
        data: maior(somaDias(d, atraso), hoje), data_original: d, tipo: r.tipo, categoria: 'RECORRENCIA', valor: cent(r.valor),
        descricao: r.descricao, favorecido: r.favorecido, codigo: 'Recorrência', recorrencia_id: r.id, atraso,
      });
    }
  }

  // Comprometido: compras aprovadas ainda não faturadas.
  for (const c of (await db.query(`select cp.*, f.nome as favorecido from fin_compromissos cp left join fin_pessoas f on f.id = cp.fornecedor_id
    where cp.status = 'ABERTO'`)).rows) {
    incluir({
      data: maior(c.data_prevista, hoje), data_original: c.data_prevista, tipo: 'PAGAR', categoria: 'COMPROMETIDO', valor: cent(c.valor),
      descricao: c.descricao || `${c.origem} ${c.origem_id}`, favorecido: c.favorecido || '', codigo: `${c.origem} ${c.origem_id}`, compromisso_id: c.id, atraso: 0,
    });
  }
  itens.sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : a.tipo.localeCompare(b.tipo)));
  return { itens, fora };
}

function montarPeriodos(inicio, fim, visao, hoje) {
  const lista = [];
  if (visao === 'diaria') {
    for (let d = inicio; d <= fim; d = somaDias(d, 1)) lista.push({ inicio: d, fim: d });
  } else if (visao === 'semanal') {
    for (let s = segunda(inicio); s <= fim; s = somaDias(s, 7)) {
      const f = somaDias(s, 6);
      lista.push({ inicio: maior(s, inicio), fim: f > fim ? fim : f });
    }
  } else {
    for (let m = `${inicio.slice(0, 7)}-01`; m <= fim; m = somaDias(fimDoMes(m), 1)) {
      const f = fimDoMes(m);
      lista.push({ inicio: maior(m, inicio), fim: f > fim ? fim : f });
    }
  }
  return lista.map((p) => ({
    ...p, fase: p.fim < hoje ? 'REALIZADO' : p.inicio > hoje ? 'PROJETADO' : 'HOJE',
    abertura: 0, entradas: 0, saidas: 0, transferencias: 0, receber: 0, pagar: 0, previsto_receber: 0, previsto_pagar: 0, comprometido: 0, saldo_final: 0,
  }));
}

rotasFinPlanejamento.get('/fin/fluxo', async (req, res) => {
  const db = await obterBanco();
  const hoje = hojeISO();
  const horizonte = Number(opcao(String(req.query.horizonte || '30'), ['7', '15', '30', '60', '90'], 'Horizonte'));
  const visao = opcao(req.query.visao || 'diaria', ['diaria', 'semanal', 'mensal'], 'Visão');
  const cenario = opcao(req.query.cenario || 'realista', CENARIOS, 'Cenário');
  const contaId = idOpcional(req.query.conta_bancaria_id, 'Conta bancária');
  const inicio = dataISO(req.query.de || somaDias(hoje, -horizonte), 'De');
  const fim = dataISO(req.query.ate || somaDias(hoje, horizonte), 'Até');
  if (inicio > fim) throw erro(400, 'A data inicial é depois da final.');
  if (difDias(fim, inicio) > 730) throw erro(400, 'Selecione um período de até dois anos.');

  const contas = (await db.query(`select b.id, b.nome, b.tipo, b.ativo,
      coalesce((select sum(m.valor) from fin_movimentos m where m.conta_bancaria_id = b.id and m.data <= $1), 0) as saldo
    from fin_contas_bancarias b order by b.ativo desc, b.nome`, [hoje])).rows;
  if (contaId && !contas.some((c) => c.id === contaId)) throw erro(404, 'Conta bancária não encontrada.');
  const padrao = await contaPadraoFluxo(db);
  const projetar = !contaId || contaId === padrao?.id;

  const filtroConta = contaId ? 'and m.conta_bancaria_id = $3' : '';
  const params = contaId ? [inicio, fim, contaId] : [inicio, fim];
  let antes = cent((await db.query(`select coalesce(sum(m.valor), 0) as v from fin_movimentos m where m.data < $1 ${contaId ? 'and m.conta_bancaria_id = $2' : ''}`,
    contaId ? [inicio, contaId] : [inicio])).rows[0].v);
  const movimentos = (await db.query(`select m.data, m.valor, m.transferencia_id is not null as transferencia,
      (m.tipo = 'ABERTURA' or (m.tipo = 'ESTORNO' and exists (select 1 from fin_movimentos o where o.id = m.estorno_de and o.tipo = 'ABERTURA'))) as abertura
    from fin_movimentos m where m.data between $1 and $2 ${filtroConta}`, params)).rows;

  const periodos = montarPeriodos(inicio, fim, visao, hoje);
  const indice = new Map();
  periodos.forEach((p, i) => { for (let d = p.inicio; d <= p.fim; d = somaDias(d, 1)) indice.set(d, i); });
  const liquidoDia = new Map();
  const somarDia = (d, v) => liquidoDia.set(d, (liquidoDia.get(d) || 0) + v);

  for (const m of movimentos) {
    const p = periodos[indice.get(m.data)];
    const v = cent(m.valor);
    if (m.abertura) p.abertura += v;
    else if (m.transferencia && !contaId) p.transferencias += v; // consolidado: as duas pernas se anulam
    else if (v > 0) p.entradas += v;
    else p.saidas += -v;
    somarDia(m.data, v);
  }

  const atrasos = await atrasosPorCliente(db);
  const { itens, fora } = projetar ? await itensProjetados(db, { hoje, fim, cenario, atrasos }) : { itens: [], fora: { risco: 0, apos: { receber: 0, pagar: 0 } } };
  for (const it of itens) {
    if (it.data < inicio) { antes += it.tipo === 'RECEBER' ? it.valor : -it.valor; continue; }
    const p = periodos[indice.get(it.data)];
    const receber = it.tipo === 'RECEBER';
    if (it.categoria === 'COMPROMETIDO') p.comprometido += it.valor;
    else if (it.categoria === 'TITULO') p[receber ? 'receber' : 'pagar'] += it.valor;
    else p[receber ? 'previsto_receber' : 'previsto_pagar'] += it.valor;
    somarDia(it.data, receber ? it.valor : -it.valor);
  }

  let saldo = antes;
  for (const p of periodos) {
    p.saldo_inicial = saldo;
    saldo += p.abertura + p.entradas - p.saidas + p.transferencias + p.receber - p.pagar + p.previsto_receber - p.previsto_pagar - p.comprometido;
    p.saldo_final = saldo;
  }

  // Alerta: primeiro dia (de hoje em diante) com saldo projetado abaixo do mínimo configurado (padrão: negativo).
  const limite = cent(await cfg(db, 'saldo_minimo_alerta', 0));
  let corrente = antes;
  let alerta = null;
  let minimo = null;
  let saldoHoje = antes;
  for (let d = inicio; d <= fim; d = somaDias(d, 1)) {
    corrente += liquidoDia.get(d) || 0;
    if (d < hoje) continue;
    if (d === hoje) saldoHoje = corrente;
    if (!minimo || corrente < minimo.saldo) minimo = { data: d, saldo: corrente };
    if (!alerta && corrente < limite) alerta = { data: d, saldo: corrente, dias: difDias(d, hoje) };
  }
  // Saldo atual = só o realizado até hoje (sem o projetado que vence hoje).
  const realizadoAteHoje = cent((await db.query(`select coalesce(sum(m.valor), 0) as v from fin_movimentos m where m.data <= $1 ${contaId ? 'and m.conta_bancaria_id = $2' : ''}`,
    contaId ? [hoje, contaId] : [hoje])).rows[0].v);

  const soma = (campo, filtro = () => true) => periodos.filter(filtro).reduce((s, p) => s + p[campo], 0);
  const emReais = (p) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, typeof v === 'number' && !['dias'].includes(k) ? real(v) : v]));
  res.json({
    hoje, horizonte, visao, cenario, inicio, fim, conta_bancaria_id: contaId || null,
    conta_padrao: padrao, projecao_na_conta: projetar,
    contas: contas.map((c) => ({ ...c, saldo: Number(c.saldo) })),
    saldo_inicio: real(antes), saldo_atual: real(realizadoAteHoje), saldo_hoje_projetado: real(saldoHoje), saldo_final: real(saldo),
    limite_alerta: real(limite),
    alerta: alerta ? { ...alerta, saldo: real(alerta.saldo) } : null,
    minimo: minimo ? { ...minimo, saldo: real(minimo.saldo) } : null,
    totais: {
      entradas: real(soma('entradas')), saidas: real(soma('saidas')),
      receber: real(soma('receber')), pagar: real(soma('pagar')),
      previsto_receber: real(soma('previsto_receber')), previsto_pagar: real(soma('previsto_pagar')), comprometido: real(soma('comprometido')),
      fora_risco: real(fora.risco), apos_horizonte_receber: real(fora.apos.receber), apos_horizonte_pagar: real(fora.apos.pagar),
    },
    periodos: periodos.map(emReais),
    itens: itens.filter((it) => it.data >= inicio).slice(0, 1000).map((it) => ({ ...it, valor: real(it.valor) })),
    atrasos,
  });
});

// =====================================================================================================
// Orçamento
// =====================================================================================================
const lerAno = (v, campo = 'Ano') => inteiro(v, campo, { min: 2000, max: 2100 });

// Ordem do plano de contas (1.10 depois de 1.9).
const ordemCodigo = (a, b) => {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] ?? -1) !== (y[i] ?? -1)) return (x[i] ?? -1) - (y[i] ?? -1);
  }
  return 0;
};

// Filtro de projeto: '' = todos, 'nenhum' = sem projeto, id = aquele projeto.
function filtroProjeto(valor) {
  if (valor === undefined || valor === null || valor === '') return { tipo: 'todos' };
  if (valor === 'nenhum') return { tipo: 'nenhum' };
  return { tipo: 'um', id: id(valor, 'Projeto') };
}

rotasFinPlanejamento.get('/fin/orcamento', async (req, res) => {
  const db = await obterBanco();
  const ano = lerAno(req.query.ano || hojeISO().slice(0, 4));
  const areaId = idOpcional(req.query.area_id, 'Área');
  const proj = filtroProjeto(req.query.projeto_id);
  const cond = ['o.ano = $1'];
  const params = [ano];
  if (areaId) { params.push(areaId); cond.push(`o.area_id = $${params.length}`); }
  if (proj.tipo === 'nenhum') cond.push('o.projeto_id is null');
  if (proj.tipo === 'um') { params.push(proj.id); cond.push(`o.projeto_id = $${params.length}`); }
  const linhasBanco = (await db.query(`select o.conta_id, o.area_id, o.projeto_id, (o.origem = 'LISTA_PREVISTA') as lista, o.mes,
      sum(o.valor) as valor, count(*)::int as n, max(o.origem) filter (where o.origem <> 'LISTA_PREVISTA') as origem,
      k.codigo, k.nome as conta_nome, k.natureza, k.tipo, a.nome as area_nome, p.nome as projeto_nome
    from fin_orcamentos o join fin_contas k on k.id = o.conta_id
    left join fin_centros a on a.id = o.area_id left join fin_centros p on p.id = o.projeto_id
    where ${cond.join(' and ')}
    group by o.conta_id, o.area_id, o.projeto_id, (o.origem = 'LISTA_PREVISTA'), o.mes, k.codigo, k.nome, k.natureza, k.tipo, a.nome, p.nome`, params)).rows;
  const porLinha = new Map();
  for (const r of linhasBanco) {
    const chave = `${r.conta_id}|${r.area_id || 0}|${r.projeto_id || 0}|${r.lista ? 'L' : 'B'}`;
    if (!porLinha.has(chave)) {
      porLinha.set(chave, {
        chave, conta_id: r.conta_id, codigo: r.codigo, conta_nome: r.conta_nome, natureza: r.natureza, tipo: r.tipo,
        area_id: r.area_id, area_nome: r.area_nome, projeto_id: r.projeto_id, projeto_nome: r.projeto_nome, lista: r.lista,
        meses: Array(12).fill(0), origens: new Set(), itens: 0,
      });
    }
    const l = porLinha.get(chave);
    l.meses[r.mes - 1] += cent(r.valor);
    if (r.origem) l.origens.add(r.origem);
    l.itens += r.n;
  }
  const linhas = [...porLinha.values()]
    .sort((a, b) => ordemCodigo(a.codigo, b.codigo) || String(a.area_nome || '').localeCompare(String(b.area_nome || ''), 'pt-BR')
      || String(a.projeto_nome || '').localeCompare(String(b.projeto_nome || ''), 'pt-BR') || Number(a.lista) - Number(b.lista))
    .map((l) => ({ ...l, origens: [...l.origens], total: real(l.meses.reduce((s, v) => s + v, 0)), meses: l.meses.map(real) }));
  const totalMeses = Array(12).fill(0);
  let receitas = 0;
  let despesas = 0;
  for (const l of linhas) {
    l.meses.forEach((v, i) => { totalMeses[i] += cent(v); });
    if (l.natureza === 'C') receitas += cent(l.total); else despesas += cent(l.total);
  }
  const anos = (await db.query('select distinct ano from fin_orcamentos order by ano')).rows.map((r) => r.ano);
  res.json({
    ano, linhas, anos,
    totais: { meses: totalMeses.map(real), total: real(totalMeses.reduce((s, v) => s + v, 0)), receitas: real(receitas), despesas: real(despesas), resultado: real(receitas - despesas) },
  });
});

// Linhas da Lista prevista (somente leitura: vêm dos itens planejados dos projetos).
rotasFinPlanejamento.get('/fin/orcamento/lista', async (req, res) => {
  const db = await obterBanco();
  const params = [];
  const cond = ["o.origem = 'LISTA_PREVISTA'"];
  if (req.query.ano) { params.push(lerAno(req.query.ano)); cond.push(`o.ano = $${params.length}`); }
  if (req.query.projeto_id) { params.push(id(req.query.projeto_id, 'Projeto')); cond.push(`o.projeto_id = $${params.length}`); }
  res.json((await db.query(`select o.*, k.codigo, k.nome as conta_nome, a.nome as area_nome, p.nome as projeto_nome
    from fin_orcamentos o join fin_contas k on k.id = o.conta_id left join fin_centros a on a.id = o.area_id left join fin_centros p on p.id = o.projeto_id
    where ${cond.join(' and ')} order by o.ano, o.mes, k.codigo, o.id`, params)).rows);
});

// Grava células do orçamento-base: [{ conta_id, area_id, projeto_id, mes, valor }]. Valor 0 apaga a célula.
rotasFinPlanejamento.put('/fin/orcamento/celulas', mutacao(async ({ q, user, avisar }, req) => {
  const ano = lerAno(req.body.ano);
  const itens = Array.isArray(req.body.itens) ? req.body.itens : [];
  if (!itens.length) throw erro(400, 'Nada para gravar.');
  if (itens.length > 3000) throw erro(400, 'Grave no máximo 3.000 células por vez.');
  const contas = new Map();
  const centros = new Map();
  const r = { gravadas: 0, apagadas: 0, iguais: 0 };
  for (const [i, x] of itens.entries()) {
    const n = `Célula ${i + 1}`;
    const contaId = id(x.conta_id, `${n}: conta`);
    if (!contas.has(contaId)) contas.set(contaId, await contaOrcamento(q, contaId, `${n}: conta`));
    const chaveCentro = `${x.area_id || ''}|${x.projeto_id || ''}`;
    if (!centros.has(chaveCentro)) centros.set(chaveCentro, await areaComPadrao(q, idOpcional(x.area_id, `${n}: área`), idOpcional(x.projeto_id, `${n}: projeto`)));
    const { areaId, projetoId } = centros.get(chaveCentro);
    const mes = inteiro(x.mes, `${n}: mês`, { min: 1, max: 12 });
    const valor = cent(decimal(x.valor === '' || x.valor == null ? 0 : x.valor, `${n}: valor`, { min: 0 }));
    const feito = await gravarCelula(q, user, { ano, mes, contaId, areaId, projetoId, valor, origem: 'MANUAL' });
    r[feito === 'gravada' ? 'gravadas' : feito === 'apagada' ? 'apagadas' : 'iguais']++;
  }
  avisar('fin_teste', 0);
  return { corpo: r };
}));

// Copia o orçamento-base de um ano para outro (com reajuste). Projetos só se pedido: o orçamento de projeto
// é do projeto, não do ano, e a Lista prevista nunca é copiada (vem dos itens planejados).
rotasFinPlanejamento.post('/fin/orcamento/copiar', mutacao(async ({ q, user, avisar }, req) => {
  const de = lerAno(req.body.de, 'Copiar de');
  const para = lerAno(req.body.para, 'Copiar para');
  if (de === para) throw erro(400, 'Escolha anos diferentes.');
  const reajuste = decimal(req.body.reajuste_pct ?? 0, 'Reajuste (%)', { min: -100, max: 1000 });
  const sobrescrever = bool(req.body.sobrescrever);
  const comProjetos = bool(req.body.incluir_projetos);
  const origem = (await q.query(`select * from fin_orcamentos where ano = $1 and origem <> 'LISTA_PREVISTA' ${comProjetos ? '' : 'and projeto_id is null'} order by id`, [de])).rows;
  if (!origem.length) throw erro(400, `${de} não tem orçamento-base${comProjetos ? '' : ' (fora de projetos)'} para copiar.`);
  let copiadas = 0;
  let ignoradas = 0;
  for (const o of origem) {
    const chave = chaveCelula(para, o.mes, o.conta_id, o.area_id, o.projeto_id);
    const valor = Math.round((cent(o.valor) * (100 + reajuste)) / 100);
    const existe = (await q.query('select id from fin_orcamentos where chave = $1', [chave])).rows[0];
    if (existe && !sobrescrever) { ignoradas++; continue; }
    if (existe) {
      await q.query("update fin_orcamentos set valor = $2, origem = 'COPIA', atualizado_em = now(), versao = versao + 1 where id = $1", [existe.id, reais(valor)]);
    } else if (valor > 0) {
      await q.query(`insert into fin_orcamentos (ano, mes, conta_id, area_id, projeto_id, valor, origem, chave, criado_por)
        values ($1, $2, $3, $4, $5, $6, 'COPIA', $7, $8)`, [para, o.mes, o.conta_id, o.area_id, o.projeto_id, reais(valor), chave, user.id]);
    }
    copiadas++;
  }
  avisar('fin_teste', 0);
  return { corpo: { copiadas, ignoradas } };
}));

// ---------------- Importar CSV ----------------
// Formato: conta;area;projeto;jan;fev;mar;abr;mai;jun;jul;ago;set;out;nov;dez (ou uma coluna "anual", dividida
// por 12). Conta pelo código (ex.: 4.2.01, pode vir seguido do nome); área e projeto pelo nome cadastrado na
// simulação. Valores no formato brasileiro (1.234,56). Mês vazio não muda a célula; 0 apaga.
// Tudo ou nada: com qualquer linha errada, nada é gravado e a resposta lista os erros.
const normal = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const MESES_CSV = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

function lerCSV(texto) {
  const primeira = texto.split(/\r?\n/, 1)[0] || '';
  const sep = [';', '\t', ','].map((s) => [s, primeira.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const linhas = [];
  let campo = '';
  let linha = [];
  let aspas = false;
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i];
    if (aspas) {
      if (ch === '"') {
        if (texto[i + 1] === '"') { campo += '"'; i++; } else aspas = false;
      } else campo += ch;
    } else if (ch === '"') aspas = true;
    else if (ch === sep) { linha.push(campo); campo = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && texto[i + 1] === '\n') i++;
      linha.push(campo); linhas.push(linha); linha = []; campo = '';
    } else campo += ch;
  }
  if (campo !== '' || linha.length) { linha.push(campo); linhas.push(linha); }
  return linhas.filter((l) => l.some((c) => String(c).trim() !== ''));
}

function textoDoArquivo(b) {
  if (b.texto != null && b.texto !== '') return String(b.texto);
  const buf = Buffer.from(String(b.conteudo || ''), 'base64');
  if (!buf.length) throw erro(400, 'Arquivo vazio.');
  if (buf.length > 2 * 1024 * 1024) throw erro(413, 'Arquivo maior que 2 MB.');
  let t = buf.toString('utf8');
  if (t.includes('�')) t = buf.toString('latin1'); // planilha salva no Excel em Windows-1252
  return t.replace(/^﻿/, '');
}

rotasFinPlanejamento.post('/fin/orcamento/importar', mutacao(async ({ q, user, avisar }, req) => {
  const ano = lerAno(req.body.ano);
  const linhas = lerCSV(textoDoArquivo(req.body));
  if (linhas.length < 2) throw erro(400, 'O arquivo precisa de um cabeçalho e ao menos uma linha.');
  const cab = linhas[0].map(normal);
  const col = { conta: cab.findIndex((c) => c.startsWith('conta') || c.startsWith('codigo')), area: cab.findIndex((c) => c === 'area' || c.startsWith('centro')),
    projeto: cab.findIndex((c) => c.startsWith('projeto')), anual: cab.findIndex((c) => ['anual', 'total', 'valor anual', 'ano'].includes(c)) };
  const meses = cab.map((c) => {
    const n = /^(\d{1,2})$/.exec(c);
    if (n && Number(n[1]) >= 1 && Number(n[1]) <= 12) return Number(n[1]);
    const i = MESES_CSV.findIndex((m) => c.startsWith(m));
    return i >= 0 && c !== 'conta' ? i + 1 : null;
  });
  if (col.conta < 0) throw erro(400, 'Falta a coluna "conta" no cabeçalho.');
  if (!meses.some(Boolean) && col.anual < 0) throw erro(400, 'Falta o valor: colunas dos meses (jan a dez) ou a coluna "anual".');
  const contas = new Map((await q.query('select id, codigo, nome, tipo, analitica from fin_contas')).rows.map((k) => [k.codigo, k]));
  const centros = (await q.query('select id, tipo, nome, area_padrao_id from fin_centros')).rows;
  const centroPorNome = (tipo, nome) => centros.find((c) => c.tipo === tipo && normal(c.nome) === normal(nome));
  const erros = [];
  const celulas = [];
  for (const [i, l] of linhas.slice(1).entries()) {
    const n = `Linha ${i + 2}`;
    const codigo = String(l[col.conta] || '').trim().split(/\s+/)[0];
    const conta = contas.get(codigo);
    if (!conta) { erros.push(`${n}: conta "${codigo}" não existe no plano.`); continue; }
    if (!conta.analitica || !['RECEITA', 'DEDUCAO', 'CUSTO', 'DESPESA', 'FINANCEIRA', 'IR'].includes(conta.tipo)) {
      erros.push(`${n}: ${conta.codigo} ${conta.nome} não recebe orçamento (só conta analítica de resultado).`); continue;
    }
    const nomeArea = col.area >= 0 ? String(l[col.area] || '').trim() : '';
    const nomeProjeto = col.projeto >= 0 ? String(l[col.projeto] || '').trim() : '';
    const area = nomeArea ? centroPorNome('AREA', nomeArea) : null;
    const projeto = nomeProjeto ? centroPorNome('PROJETO', nomeProjeto) : null;
    if (nomeArea && !area) { erros.push(`${n}: área "${nomeArea}" não está cadastrada na simulação.`); continue; }
    if (nomeProjeto && !projeto) { erros.push(`${n}: projeto "${nomeProjeto}" não está cadastrado na simulação.`); continue; }
    const areaId = area?.id || projeto?.area_padrao_id || null;
    const valores = [];
    try {
      if (meses.some(Boolean)) {
        meses.forEach((m, j) => {
          if (!m) return;
          const bruto = String(l[j] ?? '').trim();
          if (bruto === '') return;
          valores.push([m, cent(decimal(bruto, `${MESES_CSV[m - 1]}`, { min: 0 }))]);
        });
      } else {
        const bruto = String(l[col.anual] ?? '').trim();
        if (bruto !== '') {
          const total = cent(decimal(bruto, 'anual', { min: 0 }));
          const base = Math.floor(total / 12);
          for (let m = 1; m <= 12; m++) valores.push([m, m === 12 ? total - base * 11 : base]);
        }
      }
    } catch (e) {
      erros.push(`${n}: ${e.message}`);
      continue;
    }
    for (const [mes, valor] of valores) celulas.push({ mes, contaId: conta.id, areaId, projetoId: projeto?.id || null, valor });
  }
  if (erros.length) {
    throw erro(400, `Nada foi importado. ${erros.slice(0, 8).join(' ')}${erros.length > 8 ? ` (e mais ${erros.length - 8} linha(s) com erro)` : ''}`);
  }
  if (!celulas.length) throw erro(400, 'Nenhum valor para importar.');
  for (const c of celulas) await gravarCelula(q, user, { ano, ...c, origem: 'IMPORTACAO' });
  avisar('fin_teste', 0);
  return { corpo: { linhas: linhas.length - 1, celulas: celulas.length } };
}));

// Simula o controle de orçamento para uma despesa (o que a aprovação de compra ou reembolso faria).
rotasFinPlanejamento.get('/fin/orcamento/conferir', async (req, res) => {
  const db = await obterBanco();
  res.json(await conferirOrcamento(db, {
    conta_id: idOpcional(req.query.conta_id, 'Conta'), area_id: idOpcional(req.query.area_id, 'Área'), projeto_id: idOpcional(req.query.projeto_id, 'Projeto'),
    data: dataISO(req.query.data || hojeISO(), 'Data'), valor: decimal(req.query.valor, 'Valor', { min: 0 }),
  }));
});

// ---------------- Parâmetros do planejamento e ações por conta, área e projeto ----------------
async function lerConfig(db) {
  const [padrao, limite, minimo, conta] = await Promise.all([
    cfg(db, 'orcamento_acao_padrao', 'AVISAR'), cfg(db, 'variacao_limite_pct', 10), cfg(db, 'saldo_minimo_alerta', 0), cfg(db, 'fluxo_conta_padrao'),
  ]);
  return {
    orcamento_acao_padrao: padrao, variacao_limite_pct: Number(limite), saldo_minimo_alerta: Number(minimo), fluxo_conta_padrao: conta ? Number(conta) : null,
    contas_com_acao: (await db.query('select id, codigo, nome, orcamento_acao from fin_contas where orcamento_acao is not null')).rows
      .sort((a, b) => ordemCodigo(a.codigo, b.codigo)),
    centros_com_acao: (await db.query('select id, tipo, nome, orcamento_acao from fin_centros where orcamento_acao is not null order by tipo, nome')).rows,
  };
}

rotasFinPlanejamento.get('/fin/orcamento/config', async (_req, res) => {
  res.json(await lerConfig(await obterBanco()));
});

rotasFinPlanejamento.put('/fin/orcamento/config', exigirPerfil('ADMINISTRADOR'), mutacao(async ({ q, avisar }, req) => {
  const b = req.body;
  if (b.orcamento_acao_padrao !== undefined) await gravarCfg(q, 'orcamento_acao_padrao', opcao(b.orcamento_acao_padrao, ACOES_ORCAMENTO, 'Ação padrão'));
  if (b.variacao_limite_pct !== undefined) await gravarCfg(q, 'variacao_limite_pct', decimal(b.variacao_limite_pct, 'Limite de variação (%)', { min: 0, max: 1000 }));
  if (b.saldo_minimo_alerta !== undefined) await gravarCfg(q, 'saldo_minimo_alerta', decimal(b.saldo_minimo_alerta, 'Saldo mínimo do alerta', { min: -999999999 }));
  if (b.fluxo_conta_padrao !== undefined) {
    const contaId = idOpcional(b.fluxo_conta_padrao, 'Conta do fluxo');
    if (contaId) await buscarOu404(q, 'fin_contas_bancarias', contaId);
    await gravarCfg(q, 'fluxo_conta_padrao', contaId || null);
  }
  avisar('fin_teste', 0);
  return { corpo: await lerConfig(q) };
}));

// Ação do controle numa conta do plano (vale para as contas dentro dela), numa área ou num projeto. '' = herdar.
rotasFinPlanejamento.put('/fin/orcamento/acoes', exigirPerfil('ADMINISTRADOR'), mutacao(async ({ q, avisar }, req) => {
  const acao = req.body.acao ? opcao(req.body.acao, ACOES_ORCAMENTO, 'Ação') : null;
  const contaId = idOpcional(req.body.conta_id, 'Conta');
  const centroId = idOpcional(req.body.centro_id, 'Área ou projeto');
  if (Boolean(contaId) === Boolean(centroId)) throw erro(400, 'Escolha uma conta ou uma área/projeto.');
  if (contaId) {
    await buscarOu404(q, 'fin_contas', contaId);
    await q.query('update fin_contas set orcamento_acao = $2, atualizado_em = now() where id = $1', [contaId, acao]);
  } else {
    await buscarOu404(q, 'fin_centros', centroId);
    await q.query('update fin_centros set orcamento_acao = $2, atualizado_em = now() where id = $1', [centroId, acao]);
  }
  avisar('fin_teste', 0);
  return { corpo: await lerConfig(q) };
}));

// =====================================================================================================
// Previsto x Realizado
// =====================================================================================================
// Realizado = razão por competência nas contas de resultado (natureza devedora: débito − crédito; credora:
// crédito − débito). Variação = realizado − orçado. Destaque quando |variação %| passa do limite configurado
// (fin_cfg 'variacao_limite_pct') ou quando há realizado sem orçamento. Desfavorável: despesa acima do orçado
// ou receita abaixo.
rotasFinPlanejamento.get('/fin/previsto-realizado', async (req, res) => {
  const db = await obterBanco();
  const ano = lerAno(req.query.ano || hojeISO().slice(0, 4));
  const de = inteiro(req.query.de || 1, 'Mês inicial', { min: 1, max: 12 });
  const ate = inteiro(req.query.ate || 12, 'Mês final', { min: 1, max: 12 });
  if (de > ate) throw erro(400, 'O mês inicial vem antes do final.');
  const agrupar = opcao(req.query.agrupar || 'conta', ['conta', 'area', 'projeto'], 'Agrupar por');
  const areaId = idOpcional(req.query.area_id, 'Área');
  const proj = filtroProjeto(req.query.projeto_id);
  const limite = Number(await cfg(db, 'variacao_limite_pct', 10));

  const filtros = (alias, params) => {
    const c = [];
    if (areaId) { params.push(areaId); c.push(`${alias}.area_id = $${params.length}`); }
    if (proj.tipo === 'nenhum') c.push(`${alias}.projeto_id is null`);
    if (proj.tipo === 'um') { params.push(proj.id); c.push(`${alias}.projeto_id = $${params.length}`); }
    return c.length ? ` and ${c.join(' and ')}` : '';
  };
  const pO = [ano, de, ate];
  const orcado = (await db.query(`select o.conta_id, o.area_id, o.projeto_id, k.natureza, o.mes, sum(o.valor) as v
    from fin_orcamentos o join fin_contas k on k.id = o.conta_id
    where o.ano = $1 and o.mes between $2 and $3${filtros('o', pO)}
    group by o.conta_id, o.area_id, o.projeto_id, k.natureza, o.mes`, pO)).rows;
  const pR = [`${ano}-${String(de).padStart(2, '0')}-01`, fimDoMes(`${ano}-${String(ate).padStart(2, '0')}-01`)];
  const realizado = (await db.query(`select l.conta_id, l.area_id, l.projeto_id, k.natureza, extract(month from h.data)::int as mes, sum(${SQL_REALIZADO()}) as v
    from fin_lancamento_linhas l join fin_lancamentos h on h.id = l.lancamento_id join fin_contas k on k.id = l.conta_id
    where h.data between $1 and $2 and k.tipo in ${SQL_TIPOS_RESULTADO}${filtros('l', pR)}
    group by l.conta_id, l.area_id, l.projeto_id, k.natureza, extract(month from h.data)`, pR)).rows;

  const idsContas = [...new Set([...orcado, ...realizado].map((r) => r.conta_id))];
  const contas = new Map(idsContas.length ? (await db.query('select id, codigo, nome, tipo, natureza from fin_contas where id = any($1::int[])', [idsContas])).rows.map((k) => [k.id, k]) : []);
  const idsCentros = [...new Set([...orcado, ...realizado].flatMap((r) => [r.area_id, r.projeto_id]).filter(Boolean))];
  const centros = new Map(idsCentros.length ? (await db.query('select id, nome from fin_centros where id = any($1::int[])', [idsCentros])).rows.map((c) => [c.id, c.nome]) : []);

  const linhas = new Map();
  const meses = new Map();
  for (let m = de; m <= ate; m++) meses.set(m, { mes: m, orcado_receitas: 0, realizado_receitas: 0, orcado_despesas: 0, realizado_despesas: 0 });
  const somar = (r, campo) => {
    const v = cent(r.v);
    let chave;
    let rotulo;
    let sub;
    if (agrupar === 'conta') {
      const k = contas.get(r.conta_id);
      chave = `c${r.conta_id}`; rotulo = `${k.codigo} ${k.nome}`; sub = k.tipo;
    } else {
      const cid = agrupar === 'area' ? r.area_id : r.projeto_id;
      chave = `${cid || 0}|${r.natureza}`;
      rotulo = cid ? centros.get(cid) : (agrupar === 'area' ? 'Sem área' : 'Sem projeto');
      sub = r.natureza === 'C' ? 'Receitas' : 'Custos e despesas';
    }
    if (!linhas.has(chave)) linhas.set(chave, { chave, rotulo, sub, natureza: r.natureza, codigo: agrupar === 'conta' ? contas.get(r.conta_id).codigo : '', orcado: 0, realizado: 0 });
    linhas.get(chave)[campo] += v;
    const mm = meses.get(r.mes);
    if (mm) mm[`${campo}_${r.natureza === 'C' ? 'receitas' : 'despesas'}`] += v;
  };
  orcado.forEach((r) => somar(r, 'orcado'));
  realizado.forEach((r) => somar(r, 'realizado'));

  const lista = [...linhas.values()]
    .filter((l) => l.orcado || l.realizado)
    .sort((a, b) => (agrupar === 'conta' ? ordemCodigo(a.codigo, b.codigo)
      : String(a.rotulo).localeCompare(String(b.rotulo), 'pt-BR') || (a.natureza === 'C' ? -1 : 1)))
    .map((l) => {
      const variacao = l.realizado - l.orcado;
      const pct = l.orcado ? (variacao / l.orcado) * 100 : null;
      const semOrcamento = !l.orcado && Boolean(l.realizado);
      const desfavoravel = l.natureza === 'C' ? variacao < 0 : variacao > 0;
      return {
        ...l, orcado: real(l.orcado), realizado: real(l.realizado), variacao: real(variacao), variacao_pct: pct == null ? null : Math.round(pct * 10) / 10,
        sem_orcamento: semOrcamento, desfavoravel, destaque: semOrcamento || (pct != null && Math.abs(pct) > limite),
      };
    });
  const tot = { receitas: { orcado: 0, realizado: 0 }, despesas: { orcado: 0, realizado: 0 } };
  for (const l of lista) {
    const g = l.natureza === 'C' ? tot.receitas : tot.despesas;
    g.orcado += cent(l.orcado); g.realizado += cent(l.realizado);
  }
  const fechar = (g) => ({ orcado: real(g.orcado), realizado: real(g.realizado), variacao: real(g.realizado - g.orcado),
    variacao_pct: g.orcado ? Math.round(((g.realizado - g.orcado) / g.orcado) * 1000) / 10 : null });
  res.json({
    ano, de, ate, agrupar, limite_pct: limite, linhas: lista,
    totais: {
      receitas: fechar(tot.receitas), despesas: fechar(tot.despesas),
      resultado: fechar({ orcado: tot.receitas.orcado - tot.despesas.orcado, realizado: tot.receitas.realizado - tot.despesas.realizado }),
    },
    meses: [...meses.values()].map((m) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, k === 'mes' ? v : real(v)]))),
  });
});

// =====================================================================================================
// Projetos
// =====================================================================================================
// Orçado = orçamento de custos do projeto (contas de natureza devedora); receita orçada = contas credoras.
// Realizado e receita vêm do razão (linhas com o projeto). Resultado = receita − custos; margem = resultado ÷ receita.
const NUMEROS_PROJETO = (c) => `
  coalesce((select sum(o.valor) from fin_orcamentos o join fin_contas k on k.id = o.conta_id where o.projeto_id = ${c}.id and k.natureza = 'D'), 0) as orcado,
  coalesce((select sum(o.valor) from fin_orcamentos o join fin_contas k on k.id = o.conta_id where o.projeto_id = ${c}.id and k.natureza = 'C'), 0) as receita_orcada,
  coalesce((select sum(l.debito - l.credito) from fin_lancamento_linhas l join fin_contas k on k.id = l.conta_id
     where l.projeto_id = ${c}.id and k.natureza = 'D' and k.tipo in ${SQL_TIPOS_RESULTADO}), 0) as realizado,
  coalesce((select sum(l.credito - l.debito) from fin_lancamento_linhas l join fin_contas k on k.id = l.conta_id
     where l.projeto_id = ${c}.id and k.natureza = 'C' and k.tipo in ${SQL_TIPOS_RESULTADO}), 0) as receita,
  coalesce((select sum(cp.valor) from fin_compromissos cp where cp.projeto_id = ${c}.id and cp.status = 'ABERTO'), 0) as comprometido`;

function completarProjeto(p) {
  const orcado = cent(p.orcado);
  const realizado = cent(p.realizado);
  const receita = cent(p.receita);
  const comprometido = cent(p.comprometido);
  const resultado = receita - realizado;
  const disponivel = orcado - realizado - comprometido;
  return {
    ...p, situacao: p.situacao || 'EM_ANDAMENTO',
    orcado: real(orcado), receita_orcada: Number(p.receita_orcada), realizado: real(realizado), receita: real(receita), comprometido: real(comprometido),
    resultado: real(resultado), disponivel: real(disponivel),
    margem_pct: receita ? Math.round((resultado / receita) * 1000) / 10 : null,
    consumo_pct: orcado ? Math.round(((realizado + comprometido) / orcado) * 1000) / 10 : null,
    estourado: orcado > 0 && disponivel < 0,
  };
}

rotasFinPlanejamento.get('/fin/projetos', async (_req, res) => {
  const db = await obterBanco();
  const lista = (await db.query(`select c.id, c.nome, c.ativo, c.situacao, c.orcamento_acao, c.area_padrao_id, c.versao, a.nome as area_padrao_nome, ${NUMEROS_PROJETO('c')}
    from fin_centros c left join fin_centros a on a.id = c.area_padrao_id where c.tipo = 'PROJETO' order by c.ativo desc, c.nome`)).rows;
  res.json(lista.map(completarProjeto));
});

rotasFinPlanejamento.get('/fin/projetos/:id', async (req, res) => {
  const db = await obterBanco();
  const pid = id(req.params.id);
  const p = (await db.query(`select c.*, a.nome as area_padrao_nome, ${NUMEROS_PROJETO('c')}
    from fin_centros c left join fin_centros a on a.id = c.area_padrao_id where c.id = $1 and c.tipo = 'PROJETO'`, [pid])).rows[0];
  if (!p) throw erro(404, 'Projeto não encontrado na simulação.');
  const [orcamento, compromissos, compras, custos, receitas, aReceber, dre, mensal, orcMensal] = await Promise.all([
    db.query(`select o.*, k.codigo, k.nome as conta_nome, k.natureza, a.nome as area_nome from fin_orcamentos o join fin_contas k on k.id = o.conta_id
      left join fin_centros a on a.id = o.area_id where o.projeto_id = $1 order by o.ano, o.mes, k.codigo, o.id`, [pid]),
    db.query(`select cp.*, f.nome as fornecedor_nome, k.codigo, k.nome as conta_nome from fin_compromissos cp left join fin_pessoas f on f.id = cp.fornecedor_id
      left join fin_contas k on k.id = cp.conta_id where cp.projeto_id = $1 order by cp.data_prevista desc, cp.id desc`, [pid]),
    db.query(`select t.id, t.codigo, t.descricao, t.vencimento, t.competencia, t.origem, t.previsto, ${STATUS_SQL('t')} as status, t.valor, r.valor as valor_projeto,
        round(r.valor / t.valor * (t.valor - ${LIQUIDADO_SQL('t')}), 2) as saldo_projeto, f.nome as fornecedor_nome, k.codigo as conta_codigo, k.nome as conta_nome
      from fin_titulo_rateios r join fin_titulos t on t.id = r.titulo_id left join fin_pessoas f on f.id = t.fornecedor_id join fin_contas k on k.id = t.conta_id
      where r.projeto_id = $1 and t.tipo = 'PAGAR' and t.origem in ('COMPRA', 'NFE') order by t.vencimento desc, t.id desc`, [pid]),
    db.query(`select l.id, h.data, h.historico, h.evento, k.codigo, k.nome as conta_nome, a.nome as area_nome, (l.debito - l.credito) as valor
      from fin_lancamento_linhas l join fin_lancamentos h on h.id = l.lancamento_id join fin_contas k on k.id = l.conta_id left join fin_centros a on a.id = l.area_id
      where l.projeto_id = $1 and k.natureza = 'D' and k.tipo in ${SQL_TIPOS_RESULTADO} order by h.data desc, l.id desc limit 1000`, [pid]),
    db.query(`select l.id, h.data, h.historico, h.evento, k.codigo, k.nome as conta_nome, a.nome as area_nome, (l.credito - l.debito) as valor
      from fin_lancamento_linhas l join fin_lancamentos h on h.id = l.lancamento_id join fin_contas k on k.id = l.conta_id left join fin_centros a on a.id = l.area_id
      where l.projeto_id = $1 and k.natureza = 'C' and k.tipo in ${SQL_TIPOS_RESULTADO} order by h.data desc, l.id desc limit 1000`, [pid]),
    db.query(`select * from (select t.id, t.codigo, t.descricao, t.vencimento, t.previsto, ${STATUS_SQL('t')} as status, r.valor as valor_projeto,
        round(r.valor / t.valor * (t.valor - ${LIQUIDADO_SQL('t')}), 2) as saldo_projeto, c.nome as cliente_nome
      from fin_titulo_rateios r join fin_titulos t on t.id = r.titulo_id left join fin_pessoas c on c.id = t.cliente_id
      where r.projeto_id = $1 and t.tipo = 'RECEBER' and t.cancelado_em is null) x order by x.vencimento`, [pid]),
    db.query(`select k.linha_dre, k.natureza, sum(l.debito) as debito, sum(l.credito) as credito
      from fin_lancamento_linhas l join fin_contas k on k.id = l.conta_id
      where l.projeto_id = $1 and k.tipo in ${SQL_TIPOS_RESULTADO} group by k.linha_dre, k.natureza`, [pid]),
    db.query(`select to_char(h.data, 'YYYY-MM') as mes,
        sum(case when k.natureza = 'D' then l.debito - l.credito else 0 end) as custos,
        sum(case when k.natureza = 'C' then l.credito - l.debito else 0 end) as receitas
      from fin_lancamento_linhas l join fin_lancamentos h on h.id = l.lancamento_id join fin_contas k on k.id = l.conta_id
      where l.projeto_id = $1 and k.tipo in ${SQL_TIPOS_RESULTADO} group by 1 order by 1`, [pid]),
    db.query(`select o.ano || '-' || lpad(o.mes::text, 2, '0') as mes,
        sum(case when k.natureza = 'D' then o.valor else 0 end) as custos, sum(case when k.natureza = 'C' then o.valor else 0 end) as receitas
      from fin_orcamentos o join fin_contas k on k.id = o.conta_id where o.projeto_id = $1 group by 1 order by 1`, [pid]),
  ]);

  // Resultado do projeto pela estrutura da DRE (linhas do plano de contas).
  const linha = (cod) => dre.rows.filter((r) => r.linha_dre === cod)
    .reduce((s, r) => s + (r.natureza === 'C' ? cent(r.credito) - cent(r.debito) : cent(r.debito) - cent(r.credito)), 0);
  const rf = dre.rows.filter((r) => r.linha_dre === 'RF').reduce((s, r) => s + cent(r.credito) - cent(r.debito), 0);
  const rb = linha('RB');
  const ded = linha('DED');
  const cd = linha('CD');
  const doper = linha('DO');
  const da = linha('DA');
  const ir = linha('IR');
  const semLinha = dre.rows.filter((r) => !['RB', 'DED', 'CD', 'DO', 'DA', 'RF', 'IR'].includes(r.linha_dre))
    .reduce((s, r) => s + (r.natureza === 'C' ? cent(r.credito) - cent(r.debito) : -(cent(r.debito) - cent(r.credito))), 0);
  const rl = rb - ded;
  const mc = rl - cd;
  const ebitda = mc - doper;
  const antesIr = ebitda - da + rf + semLinha;
  const resultado = [
    ['Receita bruta', rb], ['(−) Deduções e tributos sobre a receita', -ded], ['= Receita líquida', rl, true], ['(−) Custos diretos', -cd],
    ['= Margem de contribuição', mc, true], ['(−) Despesas operacionais', -doper], ['= EBITDA', ebitda, true], ['(−) Depreciação e amortização', -da],
    ['(+/−) Resultado financeiro', rf], ...(semLinha ? [['(+/−) Outras contas sem linha da DRE', semLinha]] : []),
    ['= Resultado antes de IR/CSLL', antesIr, true], ['(−) IR/CSLL', -ir], ['= Resultado líquido do projeto', antesIr - ir, true],
  ].map(([rotulo, v, total]) => ({ rotulo, valor: real(v), total: Boolean(total) }));

  const porMes = new Map();
  for (const r of orcMensal.rows) porMes.set(r.mes, { mes: r.mes, orcado_custos: Number(r.custos), orcado_receitas: Number(r.receitas), custos: 0, receitas: 0 });
  for (const r of mensal.rows) {
    const x = porMes.get(r.mes) || { mes: r.mes, orcado_custos: 0, orcado_receitas: 0, custos: 0, receitas: 0 };
    x.custos = Number(r.custos); x.receitas = Number(r.receitas);
    porMes.set(r.mes, x);
  }
  res.json({
    ...completarProjeto(p),
    orcamento: orcamento.rows, compromissos: compromissos.rows, compras: compras.rows, custos: custos.rows, receitas: receitas.rows,
    a_receber: aReceber.rows, resultado, meses: [...porMes.values()].sort((a, b) => a.mes.localeCompare(b.mes)),
  });
});

rotasFinPlanejamento.put('/fin/projetos/:id/situacao', mutacao(async ({ q, avisar }, req) => {
  const p = await buscarOu404(q, 'fin_centros', id(req.params.id));
  if (p.tipo !== 'PROJETO') throw erro(400, 'Situação é só de projeto.');
  if (req.body.versao !== undefined && p.versao !== versao(req.body.versao)) throw erro(409, 'Outra pessoa alterou este projeto. A tela foi atualizada.');
  const situacao = opcao(req.body.situacao, SITUACOES_PROJETO, 'Situação');
  const novo = (await q.query('update fin_centros set situacao = $2, atualizado_em = now(), versao = versao + 1 where id = $1 returning *', [p.id, situacao])).rows[0];
  avisar('fin_teste', p.id);
  return { corpo: novo };
}));
