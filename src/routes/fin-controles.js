import { Router } from 'express';
import { guardaFin } from '../lib/fin-base.js';
import { obterBanco } from '../db/index.js';
import { inteiro, opcao, hojeISO, erro } from '../lib/http.js';
import { cent, reais, somarMeses } from '../lib/financeiro.js';
import { movimentos } from '../lib/fin-apuracao.js';

export const rotasFinControles = Router();
guardaFin(rotasFinControles);
const anoDe = (v) => inteiro(v || hojeISO().slice(0, 4), 'Ano', { min: 2000, max: 2100 });
const moeda = (v) => Number(reais(v));
const RESULTADO = ['CUSTO', 'DESPESA', 'DEDUCAO', 'IR', 'FINANCEIRA'];
const planoDe = async (db) => new Map((await db.query(`select k.*, exists (select 1 from fin_contas_bancarias b where b.conta_contabil_id = k.id) as bancaria from fin_contas k`)).rows.map((k) => [k.codigo, k]));
const somaMapa = (m, plano, filtro) => [...(m || [])].reduce((s, [codigo, v]) => {
  const k = plano.get(codigo);
  return !k || !filtro(k) ? s : s + (k.natureza === 'D' ? v.d - v.c : v.c - v.d);
}, 0);

rotasFinControles.get('/fin/controle-gastos', async (req, res) => {
  const db = await obterBanco(), ano = anoDe(req.query.ano);
  const regime = opcao(req.query.regime || 'caixa', ['caixa', 'competencia'], 'Regime');
  const mesFinal = inteiro(req.query.mes_final || (ano < Number(hojeISO().slice(0, 4)) ? 12 : Number(hojeISO().slice(5, 7))), 'Último mês realizado', { min: 1, max: 12 });
  const [plano, orcados, realizados] = await Promise.all([
    planoDe(db), db.query(`select o.mes, sum(o.valor) as valor from fin_orcamentos o join fin_contas k on k.id = o.conta_id
      where o.ano = $1 and k.natureza = 'D' and k.tipo = any($2) group by o.mes`, [ano, RESULTADO]),
    movimentos(db, { de: `${ano}-01-01`, ate: `${ano}-12-31`, chaveSql: "to_char(h.data, 'YYYY-MM-DD')", regime }),
  ]);
  const meses = Array.from({ length: 12 }, (_, i) => ({ mes: i + 1, planejado: 0, realizado: i < mesFinal ? 0 : null, semanas: Array(5).fill(i < mesFinal ? 0 : null), tem_lancamentos: false }));
  for (const o of orcados.rows) meses[o.mes - 1].planejado += cent(o.valor);
  for (const [data, m] of realizados) {
    const mes = meses[Number(data.slice(5, 7)) - 1];
    if (mes.mes > mesFinal) continue;
    const valor = somaMapa(m, plano, (k) => k.natureza === 'D' && RESULTADO.includes(k.tipo));
    mes.realizado += valor; mes.semanas[Math.min(4, Math.floor((Number(data.slice(8, 10)) - 1) / 7))] += valor;
    if (valor || [...m.keys()].some((codigo) => plano.get(codigo)?.natureza === 'D' && RESULTADO.includes(plano.get(codigo)?.tipo))) mes.tem_lancamentos = true;
  }
  const planejado = meses.reduce((s, m) => s + m.planejado, 0), realizado = meses.reduce((s, m) => s + (m.realizado ?? 0), 0);
  res.json({ ano, regime, mes_final: mesFinal,
    nota: 'Metas vêm do orçamento mensal por competência. Realizado segue o regime escolhido; na visão de caixa, considera despesas e custos pagos, com reversões. Bens materiais ficam no controle de recursos por projeto. Semanas: dias 1–7, 8–14, 15–21, 22–28 e 29–31. Meses após o limite ficam sem apuração.',
    meses: meses.map((m) => ({ ...m, planejado: moeda(m.planejado), realizado: m.realizado == null ? null : moeda(m.realizado),
      saldo: m.realizado == null ? null : moeda(m.planejado - m.realizado), semanas: m.semanas.map((v) => v == null ? null : moeda(v)) })),
    totais: { planejado: moeda(planejado), realizado: moeda(realizado), saldo_anual: moeda(planejado - realizado), media_planejada: moeda(Math.round(planejado / 12)) },
  });
});

rotasFinControles.get('/fin/despesas-fixas', async (req, res) => {
  const db = await obterBanco(), ano = anoDe(req.query.ano);
  const rows = (await db.query(`select r.*, k.codigo as conta_codigo, k.nome as conta_nome, f.nome as fornecedor_nome
    from fin_recorrencias r join fin_contas k on k.id = r.conta_id left join fin_pessoas f on f.id = r.fornecedor_id
    where r.tipo = 'PAGAR' and r.ativo order by r.descricao`)).rows;
  const linhas = rows.map((r) => {
    const meses = Array(12).fill(0);
    const distancia = (ano - Number(r.inicio.slice(0, 4))) * 12 - Number(r.inicio.slice(5, 7)) + 1;
    for (let n = Math.max(0, Math.floor(distancia / r.meses)); n < Math.max(0, Math.floor(distancia / r.meses)) + 14; n++) {
      const data = somarMeses(r.inicio, n * r.meses, r.dia);
      if (data > `${ano}-12-31` || r.fim && data > r.fim) break;
      if (data < `${ano}-01-01` || data < r.inicio) continue;
      meses[Number(data.slice(5, 7)) - 1] += cent(r.valor);
    }
    return { id: r.id, descricao: r.descricao, fornecedor: r.fornecedor_nome || '', conta: `${r.conta_codigo} ${r.conta_nome}`,
      meses: meses.map(moeda), total: moeda(meses.reduce((s, v) => s + v, 0)), observacao: `A cada ${r.meses} mês(es), dia ${r.dia}` };
  }).filter((r) => r.total > 0);
  const meses = Array.from({ length: 12 }, (_, i) => moeda(linhas.reduce((s, r) => s + cent(r.meses[i]), 0)));
  const total = linhas.reduce((s, r) => s + cent(r.total), 0);
  res.json({ ano, linhas, meses, total: moeda(total), media_mensal: moeda(Math.round(total / 12)),
    nota: 'Projeção das recorrências a pagar ativas, respeitando início, fim e frequência. Não cria títulos, despesas ou pagamentos. As contas efetivas continuam em Contas a pagar.' });
});

async function recursosPorProjeto(db, de, ate) {
  const [plano, mov] = await Promise.all([planoDe(db), movimentos(db, { de, ate, regime: 'caixa', chaveSql: "to_char(h.data, 'YYYY-MM') || '|' || coalesce(l.projeto_id::text, '0')" })]);
  return [...mov].map(([chave, valores]) => {
    const [mes, projeto] = chave.split('|');
    return { mes, projeto_id: Number(projeto) || null,
      recebido: somaMapa(valores, plano, (k) => k.tipo === 'RECEITA'),
      gasto: somaMapa(valores, plano, (k) => k.natureza === 'D' && (RESULTADO.includes(k.tipo) || k.tipo === 'ATIVO' && !k.bancaria)) };
  });
}
rotasFinControles.get('/fin/controle-projetos', async (req, res) => {
  const db = await obterBanco(), ano = anoDe(req.query.ano);
  const [dados, centros] = await Promise.all([recursosPorProjeto(db, '1900-01-01', `${ano}-12-31`), db.query("select id, nome from fin_centros where tipo = 'PROJETO' order by nome")]);
  const nomes = new Map(centros.rows.map((c) => [c.id, c.nome]));
  const ids = new Set([...nomes.keys(), ...dados.map((r) => r.projeto_id)]);
  const linhas = [...ids].map((id) => {
    const rows = dados.filter((r) => r.projeto_id === id), atuais = rows.filter((r) => r.mes.startsWith(`${ano}-`));
    const inicio = rows.filter((r) => r.mes < `${ano}-01`).reduce((s, r) => s + r.recebido - r.gasto, 0);
    const recebido = atuais.reduce((s, r) => s + r.recebido, 0), gasto = atuais.reduce((s, r) => s + r.gasto, 0);
    return { id, nome: nomes.get(id) || 'Sem projeto / administrativo', saldo_inicial: moeda(inicio), recebido: moeda(recebido),
      meses: Array.from({ length: 12 }, (_, i) => moeda(atuais.filter((r) => Number(r.mes.slice(5, 7)) === i + 1).reduce((s, r) => s + r.gasto, 0))),
      gasto: moeda(gasto), saldo_recursos: moeda(inicio + recebido - gasto) };
  });
  const total = (campo) => moeda(linhas.reduce((s, r) => s + cent(r[campo]), 0));
  res.json({ ano, linhas, totais: { saldo_inicial: total('saldo_inicial'), recebido: total('recebido'), gasto: total('gasto'), saldo_recursos: total('saldo_recursos') },
    nota: 'Controle por caixa de receitas operacionais e despesas, incluindo aquisições de ativos e reversões, atribuídas por rateio. Saldo de recursos = saldo atribuído anterior + recebido − gasto; não é o saldo de uma conta bancária segregada. Adiantamentos sem título ainda não estão atribuídos.' });
});

rotasFinControles.get('/fin/controle-receitas', async (req, res) => {
  const db = await obterBanco(), de = anoDe(req.query.de || Number(hojeISO().slice(0, 4)) - 2), ate = anoDe(req.query.ate);
  if (de > ate || ate - de > 10) throw erro(400, 'Escolha de um a onze anos, em ordem crescente.');
  const [dados, centros] = await Promise.all([recursosPorProjeto(db, `${de}-01-01`, `${ate}-12-31`), db.query("select id, nome from fin_centros where tipo = 'PROJETO' order by nome")]);
  const nomes = new Map(centros.rows.map((c) => [c.id, c.nome])), anos = Array.from({ length: ate - de + 1 }, (_, i) => de + i);
  const linhas = [...new Set(dados.filter((r) => r.recebido).map((r) => r.projeto_id))].map((id) => {
    const porAno = anos.map((ano) => moeda(dados.filter((r) => r.projeto_id === id && r.mes.startsWith(`${ano}-`)).reduce((s, r) => s + r.recebido, 0)));
    return { id, nome: nomes.get(id) || 'Sem projeto / administrativo', valores: Object.fromEntries(anos.map((ano, i) => [ano, porAno[i]])), total: moeda(porAno.reduce((s, v) => s + cent(v), 0)) };
  }).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  res.json({ de, ate, anos, linhas,
    totais: Object.fromEntries(anos.map((ano) => [ano, moeda(linhas.reduce((s, r) => s + cent(r.valores[ano]), 0))])), total: moeda(linhas.reduce((s, r) => s + cent(r.total), 0)),
    nota: 'Receitas operacionais recebidas por ano e projeto, conforme as baixas e seus rateios. Valores revertidos reduzem o período da reversão. Não inclui saldos iniciais ou transferências entre contas próprias.' });
});
