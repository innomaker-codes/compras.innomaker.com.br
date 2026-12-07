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

const RENDA = (k) => k.tipo === 'RECEITA' || k.tipo === 'FINANCEIRA' && k.natureza === 'C';
const DESPESA = (k) => k.natureza === 'D' && RESULTADO.includes(k.tipo);
const somar = (linhas, campo) => linhas.reduce((s, l) => s + l[campo], 0);
const ultimoDia = (ano, mes) => new Date(Date.UTC(ano, mes, 0)).toISOString().slice(0, 10);

// Recorrência a pagar: valor previsto em cada mês do ano (centavos), respeitando início, fim e frequência.
function mesesDaRecorrencia(r, ano) {
  const meses = Array(12).fill(0);
  const distancia = (ano - Number(r.inicio.slice(0, 4))) * 12 - Number(r.inicio.slice(5, 7)) + 1;
  for (let n = Math.max(0, Math.floor(distancia / r.meses)); n < Math.max(0, Math.floor(distancia / r.meses)) + 14; n++) {
    const data = somarMeses(r.inicio, n * r.meses, r.dia);
    if (data > `${ano}-12-31` || r.fim && data > r.fim) break;
    if (data < `${ano}-01-01` || data < r.inicio) continue;
    meses[Number(data.slice(5, 7)) - 1] += cent(r.valor);
  }
  return meses;
}

// Planilha de controle do mês: renda, despesas fixas, despesas esperadas e gastos não planejados,
// cada um com previsto e valor real (caixa).
rotasFinControles.get('/fin/controle-gastos', async (req, res) => {
  const db = await obterBanco(), ano = anoDe(req.query.ano);
  const mes = inteiro(req.query.mes || Number(hojeISO().slice(5, 7)), 'Mês', { min: 1, max: 12 });
  const de = `${ano}-${String(mes).padStart(2, '0')}-01`, ate = ultimoDia(ano, mes);
  const [plano, orcados, recorrencias, mov] = await Promise.all([
    planoDe(db),
    db.query(`select k.codigo, sum(o.valor) as valor from fin_orcamentos o join fin_contas k on k.id = o.conta_id
      where o.ano = $1 and o.mes = $2 group by k.codigo`, [ano, mes]),
    db.query(`select r.*, f.nome as fornecedor_nome from fin_recorrencias r left join fin_pessoas f on f.id = r.fornecedor_id
      where r.tipo = 'PAGAR' order by r.descricao`),
    movimentos(db, { de, ate, regime: 'caixa', chaveSql: "json_build_array(to_char(h.data, 'YYYY-MM-DD'), l.titulo_id, l.lancamento_id, l.historico)::text" }),
  ]);
  const origens = [...mov.keys()].map((chave) => [chave, JSON.parse(chave)]);
  const ids = [...new Set(origens.map(([, o]) => o[1]).filter(Boolean))];
  const titulos = new Map(ids.length ? (await db.query(`select t.id, t.codigo, t.descricao, t.recorrencia_id,
      coalesce(f.nome, c.nome, p.nome, '') as favorecido from fin_titulos t left join fin_pessoas f on f.id = t.fornecedor_id
      left join fin_pessoas c on c.id = t.cliente_id left join fin_pessoas p on p.id = t.colaborador_id where t.id = any($1)`, [ids])).rows.map((x) => [x.id, x]) : []);
  const porRecorrencia = new Map(recorrencias.rows.map((r) => [r.id, r]));

  const renda = new Map(), esperadas = new Map(), fixas = new Map(), soltos = new Map();
  let inesperado = 0;
  const linha = (mapa, chave, base) => { if (!mapa.has(chave)) mapa.set(chave, { ...base, previsto: 0, real: 0 }); return mapa.get(chave); };
  const conta = (k) => ({ codigo: k.codigo, nome: k.nome });
  const fixa = (r) => ({ nome: r.descricao, sub: r.fornecedor_nome || '' });
  for (const o of orcados.rows) {
    const k = plano.get(o.codigo), v = cent(o.valor);
    if (!k || !v) continue;
    if (RENDA(k)) linha(renda, k.codigo, conta(k)).previsto += v;
    else if (DESPESA(k)) linha(esperadas, k.codigo, conta(k)).previsto += v;
  }
  for (const r of recorrencias.rows) {
    const v = r.ativo ? mesesDaRecorrencia(r, ano)[mes - 1] : 0;
    if (v) linha(fixas, r.id, fixa(r)).previsto += v;
  }
  for (const [chave, [data, tituloId, , historico]] of origens) {
    const t = titulos.get(tituloId), rec = porRecorrencia.get(t?.recorrencia_id);
    for (const [codigo, m] of mov.get(chave)) {
      const k = plano.get(codigo);
      if (!k) continue;
      if (RENDA(k)) {
        if (renda.has(codigo)) renda.get(codigo).real += m.c - m.d; else inesperado += m.c - m.d;
      } else if (DESPESA(k)) {
        const v = m.d - m.c;
        if (rec) linha(fixas, rec.id, fixa(rec)).real += v;
        else if (esperadas.has(codigo)) esperadas.get(codigo).real += v;
        else {
          if (!soltos.has(chave)) soltos.set(chave, { data, valor: 0, titulo: t?.codigo || '',
            descricao: t ? [t.descricao, t.favorecido].filter(Boolean).join(' · ') : historico || 'Lançamento avulso' });
          soltos.get(chave).valor += v;
        }
      }
    }
  }
  const ordenar = (a, b) => (a.codigo || a.nome).localeCompare(b.codigo || b.nome, 'pt-BR', { numeric: true });
  const lista = (mapa) => [...mapa.values()].filter((l) => l.previsto || l.real).sort(ordenar);
  const linhasRenda = [...lista(renda), { nome: 'Dinheiro inesperado', previsto: 0, real: inesperado, inesperado: true }];
  const linhasFixas = lista(fixas), linhasEsperadas = lista(esperadas);
  const naoPlanejado = [...soltos.values()].filter((s) => s.valor).sort((a, b) => a.data.localeCompare(b.data));
  const totalNao = somar(naoPlanejado, 'valor');
  const rendaP = somar(linhasRenda, 'previsto'), rendaR = somar(linhasRenda, 'real');
  const despP = somar(linhasFixas, 'previsto') + somar(linhasEsperadas, 'previsto');
  const despR = somar(linhasFixas, 'real') + somar(linhasEsperadas, 'real') + totalNao;
  const bloco = (linhas) => ({ linhas: linhas.map((l) => ({ ...l, previsto: moeda(l.previsto), real: moeda(l.real) })),
    total: { previsto: moeda(somar(linhas, 'previsto')), real: moeda(somar(linhas, 'real')) } });
  const resumo = (nome, previsto, real) => ({ nome, previsto: moeda(previsto), real: moeda(real), diferenca: moeda(real - previsto) });
  res.json({ ano, mes, de, ate,
    renda: bloco(linhasRenda), fixas: bloco(linhasFixas), esperadas: bloco(linhasEsperadas),
    nao_planejado: { itens: naoPlanejado.map((s) => ({ ...s, valor: moeda(s.valor) })), total: moeda(totalNao) },
    resumo: [resumo('Renda total', rendaP, rendaR), resumo('Despesas totais', despP, despR), resumo('Renda geral', rendaP - despP, rendaR - despR)],
    nota: 'Previsto: metas do Orçamento do mês (Renda e Despesas esperadas) e recorrências a pagar ativas (Despesas fixas). Valor real: o que foi recebido ou pago no mês, pelas baixas e lançamentos avulsos, com estornos. Recebimento em conta sem meta entra em Dinheiro inesperado; pagamento em conta sem meta e fora das recorrências entra em Gasto não planejado. Aquisições de bens ficam em Recursos por projeto. Para não contar duas vezes, não orce uma despesa que já é recorrência. Diferença = valor real − previsto.' });
});

rotasFinControles.get('/fin/despesas-fixas', async (req, res) => {
  const db = await obterBanco(), ano = anoDe(req.query.ano);
  const rows = (await db.query(`select r.*, k.codigo as conta_codigo, k.nome as conta_nome, f.nome as fornecedor_nome
    from fin_recorrencias r join fin_contas k on k.id = r.conta_id left join fin_pessoas f on f.id = r.fornecedor_id
    where r.tipo = 'PAGAR' and r.ativo order by r.descricao`)).rows;
  const linhas = rows.map((r) => {
    const meses = mesesDaRecorrencia(r, ano);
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
  const [dados, centros, orcados] = await Promise.all([recursosPorProjeto(db, '1900-01-01', `${ano}-12-31`), db.query("select id, nome from fin_centros where tipo = 'PROJETO' order by nome"),
    db.query(`select o.projeto_id, o.mes, sum(o.valor) as valor from fin_orcamentos o join fin_contas k on k.id = o.conta_id
      where o.ano = $1 and o.projeto_id is not null and k.natureza = 'D' and (k.tipo = any($2) or k.tipo = 'ATIVO') group by 1, 2`, [ano, RESULTADO])]);
  const nomes = new Map(centros.rows.map((c) => [c.id, c.nome]));
  const ids = new Set([...nomes.keys(), ...dados.map((r) => r.projeto_id)]);
  const planejadoDe = (id) => Array.from({ length: 12 }, (_, i) => orcados.rows.filter((o) => o.projeto_id === id && o.mes === i + 1).reduce((s, o) => s + cent(o.valor), 0));
  const linhas = [...ids].map((id) => {
    const rows = dados.filter((r) => r.projeto_id === id), atuais = rows.filter((r) => r.mes.startsWith(`${ano}-`));
    const inicio = rows.filter((r) => r.mes < `${ano}-01`).reduce((s, r) => s + r.recebido - r.gasto, 0);
    const recebido = atuais.reduce((s, r) => s + r.recebido, 0), gasto = atuais.reduce((s, r) => s + r.gasto, 0);
    const meses = Array.from({ length: 12 }, (_, i) => atuais.filter((r) => Number(r.mes.slice(5, 7)) === i + 1).reduce((s, r) => s + r.gasto, 0));
    // Planejado x realizado só existe para projetos: a linha sem projeto fica sem planejado.
    const planejado = id ? planejadoDe(id) : null;
    return { id, nome: nomes.get(id) || 'Sem projeto / administrativo', saldo_inicial: moeda(inicio), recebido: moeda(recebido),
      meses: meses.map(moeda), gasto: moeda(gasto), saldo_recursos: moeda(inicio + recebido - gasto),
      planejado: planejado && planejado.map(moeda), planejado_total: planejado && moeda(planejado.reduce((s, v) => s + v, 0)),
      diferenca: planejado && planejado.map((v, i) => moeda(v - meses[i])), diferenca_total: planejado && moeda(planejado.reduce((s, v) => s + v, 0) - gasto) };
  });
  const total = (campo) => moeda(linhas.reduce((s, r) => s + cent(r[campo]), 0));
  res.json({ ano, linhas, totais: { saldo_inicial: total('saldo_inicial'), recebido: total('recebido'), gasto: total('gasto'), saldo_recursos: total('saldo_recursos'), planejado: total('planejado_total') },
    nota: 'Controle por caixa de receitas operacionais e despesas, incluindo aquisições de ativos e reversões, atribuídas por rateio. Saldo de recursos = saldo atribuído anterior + recebido − gasto; não é o saldo de uma conta bancária segregada. Adiantamentos sem título ainda não estão atribuídos. Planejado = metas do Orçamento com o projeto (despesas e aquisições); diferença = planejado − realizado.' });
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
