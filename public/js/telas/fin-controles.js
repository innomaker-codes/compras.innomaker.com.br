import { h, moeda, tabela, numeros, hojeISO } from '../ui.js';
import { montarRelatorio, obterRelatorio, colunaMoeda } from './fin-visuais.js';

const MESES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const ano = () => hojeISO().slice(0, 4);
const valor = (v) => v == null ? '—' : moeda(v);
const csvMeses = (campo = 'meses') => MESES.map((m, i) => ({ titulo: m, valor: (r) => r[campo][i] }));

export const finControleGastos = {
  titulo: 'Controle de gastos', entidades: ['fin_teste'],
  async montar(el) {
    return montarRelatorio(el, {
      titulo: 'Controle de gastos', descricao: 'Planejado, realizado e diferença por mês, com detalhamento semanal. Meses ainda não apurados ficam identificados.',
      valores: { ano: ano(), mes_final: hojeISO().slice(5, 7).replace(/^0/, ''), regime: 'caixa' },
      filtros: [['ano', 'Ano', 'number'], ['mes_final', 'Último mês apurado', 'select', MESES.map((m, i) => [i + 1, m])], ['regime', 'Realizado por', 'select', [['caixa', 'Caixa (pago)'], ['competencia', 'Competência']]]],
      acoes: h`<a class="btn" href="#/fin-orcamento">Editar planejamento</a>`, carregar: obterRelatorio('controle-gastos'),
      renderizar: (r) => h`<p class="fin-nota">${r.nota}</p>${numeros([['Planejado no ano', moeda(r.totais.planejado)], ['Média mensal planejada', moeda(r.totais.media_planejada)], ['Realizado até o limite', moeda(r.totais.realizado)], ['Saldo do orçamento anual', moeda(r.totais.saldo_anual)]])}
        ${tabela({ linhas: [
          { nome: 'Despesa planejada', valores: r.meses.map((m) => m.planejado), total: r.totais.planejado },
          { nome: `Despesa realizada (${r.regime})`, valores: r.meses.map((m) => m.realizado), total: r.totais.realizado },
          { nome: 'Diferença: planejado − realizado', valores: r.meses.map((m) => m.saldo), total: r.totais.saldo_anual },
        ], colunas: [{ titulo: `${r.ano}`, valor: (l) => l.nome }, ...MESES.map((m, i) => ({ titulo: m, classe: 'num', valor: (l) => h`<span class="${Number(l.valores[i]) < 0 ? 'texto-perigo' : ''}">${valor(l.valores[i])}</span>` })), colunaMoeda('total', 'Total')] })}
        <section class="bloco"><h2>Gastos semanais dentro de cada mês</h2>${tabela({ linhas: Array.from({ length: 5 }, (_, i) => i), colunas: [
          { titulo: 'Semana', valor: (i) => `${i + 1}ª · dias ${i * 7 + 1}–${i === 4 ? 31 : (i + 1) * 7}` },
          ...MESES.map((m, i) => ({ titulo: m, classe: 'num', valor: (semana) => valor(r.meses[i].semanas[semana]) })),
        ] })}</section>`,
      linhasCSV: (r) => r.meses,
      colunasCSV: [{ titulo: 'Mês', valor: (m) => MESES[m.mes - 1] }, { titulo: 'Planejado', valor: (m) => m.planejado }, { titulo: 'Realizado', valor: (m) => m.realizado },
        { titulo: 'Diferença', valor: (m) => m.saldo }, ...Array.from({ length: 5 }, (_, i) => ({ titulo: `Semana ${i + 1}`, valor: (m) => m.semanas[i] }))],
    });
  },
};

export const finDespesasFixas = {
  titulo: 'Despesas fixas anuais', entidades: ['fin_teste'],
  async montar(el) {
    return montarRelatorio(el, {
      titulo: 'Despesas fixas anuais', descricao: 'Calcule os custos recorrentes do ano a partir das frequências e datas cadastradas.', valores: { ano: ano() }, filtros: [['ano', 'Ano', 'number']],
      acoes: h`<a class="btn btn-principal" href="#/fin-cadastros?aba=recorrencias">Cadastrar ou ajustar recorrências</a>`, carregar: obterRelatorio('despesas-fixas'),
      renderizar: (r) => h`<p class="fin-nota">${r.nota}</p>${numeros([['Total anual projetado', moeda(r.total)], ['Média mensal do ano', moeda(r.media_mensal)]])}
        ${tabela({ linhas: r.linhas, vazio: 'Cadastre recorrências a pagar para montar a projeção anual.', colunas: [
          { titulo: 'Despesa / observação', valor: (l) => h`<strong>${l.descricao}</strong><span class="sub">${l.conta} · ${l.fornecedor}</span><span class="sub">${l.observacao}</span>` },
          ...MESES.map((m, i) => ({ titulo: m, classe: 'num', valor: (l) => moeda(l.meses[i]) })), colunaMoeda('total', 'Anual'),
        ] })}`,
      linhasCSV: (r) => r.linhas, colunasCSV: [{ titulo: 'Despesa', valor: (l) => l.descricao }, { titulo: 'Observação', valor: (l) => l.observacao }, ...csvMeses(), { titulo: 'Total anual', valor: (l) => l.total }],
    });
  },
};

export const finControleProjetos = {
  titulo: 'Recursos e gastos por projeto', entidades: ['fin_teste'],
  async montar(el) {
    return montarRelatorio(el, {
      titulo: 'Recursos e gastos por projeto', descricao: 'Recurso recebido, gastos mensais e saldo atribuído ao projeto. A apuração considera pagamentos, recebimentos e reversões.', valores: { ano: ano() }, filtros: [['ano', 'Ano', 'number']],
      acoes: h`<a class="btn" href="#/fin-cadastros?aba=centros">Cadastrar projetos</a>`, carregar: obterRelatorio('controle-projetos'),
      renderizar: (r) => h`<p class="fin-nota">${r.nota}</p>${numeros([['Saldo atribuído anterior', moeda(r.totais.saldo_inicial)], ['Recurso recebido no ano', moeda(r.totais.recebido)], ['Gasto no ano', moeda(r.totais.gasto)], ['Saldo atribuído final', moeda(r.totais.saldo_recursos)]])}
        ${tabela({ linhas: r.linhas, vazio: 'Cadastre projetos e rateie seus títulos para acompanhar os recursos.', colunas: [
          { titulo: 'Projeto', valor: (p) => p.nome }, colunaMoeda('saldo_inicial', 'Saldo anterior'), colunaMoeda('recebido', 'Recurso recebido'),
          ...MESES.map((m, i) => ({ titulo: m, classe: 'num', valor: (p) => moeda(p.meses[i]) })), colunaMoeda('gasto', 'Gasto total'),
          { titulo: 'Saldo de recursos', classe: 'num', valor: (p) => h`<strong class="${Number(p.saldo_recursos) < 0 ? 'texto-perigo' : ''}">${moeda(p.saldo_recursos)}</strong>` },
        ] })}`,
      linhasCSV: (r) => r.linhas, colunasCSV: [{ titulo: 'Projeto', valor: (l) => l.nome }, { titulo: 'Saldo anterior', valor: (l) => l.saldo_inicial }, { titulo: 'Recurso recebido', valor: (l) => l.recebido },
        ...csvMeses(), { titulo: 'Gasto total', valor: (l) => l.gasto }, { titulo: 'Saldo de recursos', valor: (l) => l.saldo_recursos }],
    });
  },
};

export const finControleReceitas = {
  titulo: 'Receitas entre anos', entidades: ['fin_teste'],
  async montar(el) {
    return montarRelatorio(el, {
      titulo: 'Receitas entre anos', descricao: 'Compare os recursos operacionais recebidos por projeto, entre diferentes exercícios.',
      valores: { de: Number(ano()) - 2, ate: ano() }, filtros: [['de', 'Ano inicial', 'number'], ['ate', 'Ano final', 'number']], carregar: obterRelatorio('controle-receitas'),
      renderizar: (r) => h`<p class="fin-nota">${r.nota}</p>${numeros([['Total recebido nos anos selecionados', moeda(r.total)]])}
        ${tabela({ linhas: [...r.linhas, { nome: 'Total por ano', valores: r.totais, total: r.total, totalizador: true }], classeLinha: (l) => l.totalizador ? 'fin-linha-total' : '', colunas: [
          { titulo: 'Projeto', valor: (p) => p.nome }, ...r.anos.map((a) => ({ titulo: String(a), classe: 'num', valor: (p) => moeda(p.valores[a]) })), colunaMoeda('total', 'Total'),
        ] })}`,
      linhasCSV: (r) => r.linhas, colunasCSV: (r) => [{ titulo: 'Projeto', valor: (l) => l.nome }, ...r.anos.map((a) => ({ titulo: String(a), valor: (l) => l.valores[a] })), { titulo: 'Total', valor: (l) => l.total }],
    });
  },
};
