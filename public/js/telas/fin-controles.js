import { h, moeda, tabela, numeros, hojeISO } from '../ui.js';
import { montarRelatorio, obterRelatorio, colunaMoeda, ajuda, valorGrade, moedaOuTraco } from './fin-visuais.js';

const MESES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const MESES_NOME = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const ano = () => hojeISO().slice(0, 4);
// Grades mensais: traço no zero e no mês sem apuração; número sem "R$" repetido.
const valor = valorGrade;
const nota = (texto) => (texto ? ajuda(texto, 'Como é calculado') : '');
const csvMeses = (campo = 'meses') => MESES.map((m, i) => ({ titulo: m, valor: (r) => r[campo][i] }));

// Quadro da planilha: linhas com previsto e valor real, e a linha de total no fim.
function quadro(titulo, [coluna, previsto], b, rotuloTotal, vazio) {
  return h`<section class="bloco"><h2>${titulo}</h2>${b.linhas.length ? tabela({
    linhas: [...b.linhas, { nome: rotuloTotal, ...b.total, total: true }], classeLinha: (l) => (l.total ? 'fin-linha-total' : ''),
    colunas: [
      { titulo: coluna, valor: (l) => h`${l.nome}${l.sub ? h`<span class="sub">${l.sub}</span>` : ''}` },
      { titulo: previsto, classe: 'num', valor: (l) => moedaOuTraco(l.previsto) },
      { titulo: 'Valor real', classe: 'num', valor: (l) => moedaOuTraco(l.real) },
    ] }) : h`<p class="sub">${vazio}</p>`}</section>`;
}

export const finControleGastos = {
  titulo: 'Controle de gastos', entidades: ['fin_teste'],
  async montar(el) {
    return montarRelatorio(el, {
      titulo: 'Controle de gastos', descricao: 'Previsto e valor real do mês.',
      valores: { mes: hojeISO().slice(5, 7).replace(/^0/, ''), ano: ano() },
      filtros: [['mes', 'Mês', 'select', MESES_NOME.map((m, i) => [i + 1, m])], ['ano', 'Ano', 'number']],
      acoes: h`<a class="btn" href="#/fin-orcamento">Orçamento</a><a class="btn" href="#/fin-cadastros?aba=recorrencias">Recorrências</a>`,
      carregar: obterRelatorio('controle-gastos'),
      renderizar: (r) => h`<div class="fin-duas-colunas fin-planilha">
        <div class="fin-pilha">
          ${quadro('Renda', ['Conta', 'Previsto'], r.renda, 'Renda total')}
          ${quadro('Despesas fixas', ['Despesa', 'Gasto previsto'], r.fixas, 'Gasto total', 'Nenhuma recorrência a pagar neste mês.')}
          ${quadro('Despesas esperadas', ['Conta', 'Gasto previsto'], r.esperadas, 'Gasto total', 'Nenhuma meta de despesa no Orçamento deste mês.')}
        </div>
        <div class="fin-pilha">
          <section class="bloco"><h2>Resumo da receita</h2>${tabela({ linhas: r.resumo, classeLinha: (l) => (l.nome === 'Renda geral' ? 'fin-linha-total' : ''), colunas: [
            { titulo: '', classe: 'fin-col-nome', valor: (l) => l.nome },
            { titulo: 'Previsto', classe: 'num', valor: (l) => moeda(l.previsto) },
            { titulo: 'Valor real', classe: 'num', valor: (l) => h`<span class="${l.nome === 'Renda geral' && Number(l.real) < 0 ? 'texto-perigo' : ''}">${moeda(l.real)}</span>` },
            { titulo: 'Diferença', classe: 'num', valor: (l) => moedaOuTraco(l.diferenca) },
          ] })}</section>
          <section class="bloco"><h2>Gasto não planejado</h2>${r.nao_planejado.itens.length ? tabela({
            linhas: [...r.nao_planejado.itens, { descricao: 'Total não planejado', valor: r.nao_planejado.total, total: true }],
            classeLinha: (l) => (l.total ? 'fin-linha-total' : ''), colunas: [
              { titulo: 'Data', valor: (l) => (l.total ? '' : l.data.split('-').reverse().join('/')) },
              { titulo: 'Descrição', valor: (l) => h`${l.descricao}${l.titulo ? h`<span class="sub">${l.titulo}</span>` : ''}` },
              { titulo: 'Valor', classe: 'num', valor: (l) => moeda(l.valor) },
            ] }) : h`<p class="sub">Nenhum pagamento fora do previsto neste mês.</p>`}</section>
        </div>
      </div>${nota(r.nota)}`,
      linhasCSV: (r) => [
        ...[['Renda', r.renda], ['Despesas fixas', r.fixas], ['Despesas esperadas', r.esperadas]].flatMap(([bloco, b]) => b.linhas.map((l) => ({ bloco, nome: l.nome, previsto: l.previsto, real: l.real }))),
        ...r.resumo.map((l) => ({ bloco: 'Resumo da receita', ...l })),
        ...r.nao_planejado.itens.map((l) => ({ bloco: 'Gasto não planejado', data: l.data, nome: l.descricao, real: l.valor })),
      ],
      colunasCSV: [{ titulo: 'Bloco', valor: (l) => l.bloco }, { titulo: 'Data', valor: (l) => l.data || '' }, { titulo: 'Descrição', valor: (l) => l.nome },
        { titulo: 'Previsto', valor: (l) => l.previsto ?? '' }, { titulo: 'Valor real', valor: (l) => l.real }, { titulo: 'Diferença', valor: (l) => l.diferenca ?? '' }],
    });
  },
};

export const finDespesasFixas = {
  titulo: 'Despesas fixas anuais', entidades: ['fin_teste'],
  async montar(el) {
    return montarRelatorio(el, {
      titulo: 'Despesas fixas anuais', descricao: 'Custos recorrentes do ano.', valores: { ano: ano() }, filtros: [['ano', 'Ano', 'number']],
      acoes: h`<a class="btn btn-principal" href="#/fin-cadastros?aba=recorrencias">Ajustar recorrências</a>`, carregar: obterRelatorio('despesas-fixas'),
      renderizar: (r) => h`${numeros([['Total anual projetado', moeda(r.total)], ['Média mensal do ano', moeda(r.media_mensal)]])}
        ${tabela({ linhas: r.linhas, vazio: 'Cadastre recorrências a pagar para montar a projeção anual.', colunas: [
          { titulo: 'Despesa / observação', valor: (l) => h`<strong>${l.descricao}</strong><span class="sub">${l.conta} · ${l.fornecedor}</span><span class="sub">${l.observacao}</span>` },
          ...MESES.map((m, i) => ({ titulo: m, classe: 'num fin-mes', valor: (l) => valor(l.meses[i]) })), colunaMoeda('total', 'Anual'),
        ] })}${nota(r.nota)}`,
      linhasCSV: (r) => r.linhas, colunasCSV: [{ titulo: 'Despesa', valor: (l) => l.descricao }, { titulo: 'Observação', valor: (l) => l.observacao }, ...csvMeses(), { titulo: 'Total anual', valor: (l) => l.total }],
    });
  },
};

export const finControleProjetos = {
  titulo: 'Recursos por projeto', entidades: ['fin_teste'],
  async montar(el) {
    return montarRelatorio(el, {
      titulo: 'Recursos por projeto', descricao: 'Recurso recebido, gastos e saldo de cada projeto.', valores: { ano: ano() }, filtros: [['ano', 'Ano', 'number']],
      acoes: h`<a class="btn" href="#/fin-cadastros?aba=centros">Cadastrar projetos</a>`, carregar: obterRelatorio('controle-projetos'),
      renderizar: (r) => h`${numeros([['Saldo atribuído anterior', moeda(r.totais.saldo_inicial)], ['Recurso recebido no ano', moeda(r.totais.recebido)], ['Gasto no ano', moeda(r.totais.gasto)], ['Saldo atribuído final', moeda(r.totais.saldo_recursos)]])}
        ${tabela({ linhas: r.linhas, vazio: 'Cadastre projetos e divida as contas entre eles (rateio) para acompanhar os recursos.', colunas: [
          { titulo: 'Projeto', classe: 'fin-col-nome', valor: (p) => p.nome }, colunaMoeda('saldo_inicial', 'Saldo anterior'), colunaMoeda('recebido', 'Recurso recebido'),
          colunaMoeda('planejado_total', 'Planejado no ano'), colunaMoeda('gasto', 'Gasto no ano'),
          { titulo: 'Saldo de recursos', classe: 'num', valor: (p) => h`<strong class="${Number(p.saldo_recursos) < 0 ? 'texto-perigo' : ''}">${moeda(p.saldo_recursos)}</strong>` },
        ] })}
        <div class="fin-pilha">${r.linhas.filter((p) => p.planejado).map((p) => h`<details class="bloco fin-recolhe"><summary>${p.nome}: planejado × realizado</summary>${tabela({ linhas: [
          { nome: 'Despesa planejada', valores: p.planejado, total: p.planejado_total },
          { nome: 'Despesa realizada (caixa)', valores: p.meses, total: p.gasto },
          { nome: 'Diferença: planejado − realizado', valores: p.diferenca, total: p.diferenca_total },
        ], colunas: [{ titulo: `${r.ano}`, classe: 'fin-col-nome', valor: (l) => l.nome },
          ...MESES.map((m, i) => ({ titulo: m, classe: 'num fin-mes', valor: (l) => h`<span class="${Number(l.valores[i]) < 0 ? 'texto-perigo' : ''}">${valor(l.valores[i])}</span>` })),
          colunaMoeda('total', 'Total')] })}</details>`)}</div>${nota(r.nota)}`,
      linhasCSV: (r) => r.linhas, colunasCSV: [{ titulo: 'Projeto', valor: (l) => l.nome }, { titulo: 'Saldo anterior', valor: (l) => l.saldo_inicial }, { titulo: 'Recurso recebido', valor: (l) => l.recebido },
        { titulo: 'Planejado no ano', valor: (l) => l.planejado_total ?? '' }, ...csvMeses(), { titulo: 'Gasto total', valor: (l) => l.gasto }, { titulo: 'Saldo de recursos', valor: (l) => l.saldo_recursos }],
    });
  },
};

export const finControleReceitas = {
  titulo: 'Receitas entre anos', entidades: ['fin_teste'],
  async montar(el) {
    return montarRelatorio(el, {
      titulo: 'Receitas entre anos', descricao: 'Receitas por projeto, ano a ano.',
      valores: { de: Number(ano()) - 2, ate: ano() }, filtros: [['de', 'Ano inicial', 'number'], ['ate', 'Ano final', 'number']], carregar: obterRelatorio('controle-receitas'),
      renderizar: (r) => h`${numeros([['Total recebido nos anos selecionados', moeda(r.total)]])}
        ${tabela({ linhas: [...r.linhas, { nome: 'Total por ano', valores: r.totais, total: r.total, totalizador: true }], classeLinha: (l) => l.totalizador ? 'fin-linha-total' : '', colunas: [
          { titulo: 'Projeto', valor: (p) => p.nome }, ...r.anos.map((a) => ({ titulo: String(a), classe: 'num', valor: (p) => valor(p.valores[a]) })), colunaMoeda('total', 'Total'),
        ] })}${nota(r.nota)}`,
      linhasCSV: (r) => r.linhas, colunasCSV: (r) => [{ titulo: 'Projeto', valor: (l) => l.nome }, ...r.anos.map((a) => ({ titulo: String(a), valor: (l) => l.valores[a] })), { titulo: 'Total', valor: (l) => l.total }],
    });
  },
};
