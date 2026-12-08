import { h } from './ui.js';

// Grupos do Financeiro teste, pelas tarefas do dia a dia: lançar e pagar contas, ver o caixa, controlar
// os gastos do mês e ver o resultado. Grupo com uma tela só não abre a segunda linha de abas.
// Telas marcadas com OUTRA são pouco usadas: ficam recolhidas em "Outras telas" e só viram aba quando abertas.
const OUTRA = true;
const GRUPOS = [
  ['Início', [['fin-painel', 'Início']]],
  ['Contas', [['pagamentos', 'Compras a pagar'], ['reembolsos', 'Reembolsos'], ['fin-pagar', 'Todos os títulos'], ['fin-receber', 'A receber'], ['fin-baixas', 'Pagamentos e recebimentos']]],
  ['Caixa', [['fin-bancos', 'Contas bancárias'], ['fin-fluxo', 'Fluxo de caixa'], ['fin-extrato', 'Importar extrato'], ['fin-conciliacao', 'Conciliação']]],
  ['Controle do mês', [['fin-controle-gastos', 'Controle de gastos'], ['fin-despesas-fixas', 'Despesas fixas'], ['fin-orcamento', 'Orçamento']]],
  ['Resultado', [['fin-dre', 'DRE'], ['fin-resultado', 'Resultado por projeto'], ['fin-controle-projetos', 'Recursos por projeto']]],
  ['Ajustes', [
    ['fin-cadastros', 'Categorias, projetos e recorrências'], ['fin-config', 'Configurações'],
    ['fin-transferencias', 'Transferências', OUTRA], ['fin-aprovacoes', 'Aprovações', OUTRA], ['fin-aging', 'Atrasos', OUTRA],
    ['fin-projetos', 'Orçado x gasto por projeto', OUTRA], ['fin-previsto', 'Previsto x realizado', OUTRA],
    ['fin-controle-receitas', 'Receitas entre anos', OUTRA], ['fin-regras', 'Regras do extrato', OUTRA],
    ['fin-comprovantes', 'Comprovantes', OUTRA], ['fin-ativos', 'Bens e depreciação', OUTRA], ['fin-razao', 'Balancete e razão', OUTRA],
  ]],
];

// Links mantêm os endereços e parâmetros próprios de cada tela, inclusive
// ao abrir favoritos, voltar no navegador ou seguir atalhos do dashboard.
function subabas([nome, telas], rota) {
  const link = ([destino, rotulo]) => h`<a href="#/${destino}" aria-current="${destino === rota ? 'page' : 'false'}">${rotulo}</a>`;
  const visiveis = telas.filter(([destino, , outra]) => !outra || destino === rota);
  const outras = telas.filter(([destino, , outra]) => outra && destino !== rota);
  return h`<nav class="abas fin-teste-subabas" aria-label="Subabas de ${nome}">${visiveis.map(link)}
    ${outras.length ? h`<details class="fin-outras-telas"><summary>Outras telas</summary><div>${outras.map(link)}</div></details>` : ''}</nav>`;
}

export function navegacaoFinanceiroTeste(rota) {
  const atual = GRUPOS.find(([, telas]) => telas.some(([destino]) => destino === rota)) || GRUPOS[0];
  const unica = (grupo) => grupo[1].length === 1;
  return h`<div class="fin-teste-navegacao">
    <nav class="abas" aria-label="Abas de Financeiro">${GRUPOS.map((grupo) => h`<a href="#/${grupo[1][0][0]}" aria-current="${grupo !== atual ? 'false' : unica(grupo) ? 'page' : 'location'}">${grupo[0]}</a>`)}</nav>
    ${unica(atual) ? '' : subabas(atual, rota)}
  </div>`;
}
