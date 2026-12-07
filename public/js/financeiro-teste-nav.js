import { h } from './ui.js';

// Grupos do Financeiro teste. Grupo com uma tela só não abre a segunda linha de abas.
const GRUPOS = [
  ['Visão geral', [['fin-painel', 'Visão geral']]],
  ['Movimento', [
    ['fin-pagar', 'Contas a pagar'], ['fin-receber', 'Contas a receber'],
    ['fin-baixas', 'Pagamentos e recebimentos'], ['fin-transferencias', 'Transferências'],
    ['fin-aprovacoes', 'Aprovações'],
  ]],
  ['Bancos', [
    ['fin-bancos', 'Contas bancárias'], ['fin-extrato', 'Importar extrato'],
    ['fin-conciliacao', 'Conciliação'], ['fin-regras', 'Regras de identificação'],
    ['fin-comprovantes', 'Comprovantes'],
  ]],
  ['Planejamento', [
    ['fin-fluxo', 'Fluxo de caixa'], ['fin-orcamento', 'Orçamento'],
    ['fin-previsto', 'Previsto x realizado'], ['fin-projetos', 'Projetos'],
  ]],
  ['Controles', [
    ['fin-controle-gastos', 'Controle de gastos'], ['fin-despesas-fixas', 'Despesas fixas anuais'],
    ['fin-controle-projetos', 'Recursos por projeto'], ['fin-controle-receitas', 'Receitas entre anos'],
  ]],
  ['Relatórios', [
    ['fin-dre', 'DRE'], ['fin-aging', 'Atrasos e vencimentos'],
    ['fin-resultado', 'Resultado por projeto'], ['fin-razao', 'Balancete e razão'],
  ]],
  ['Cadastros', [
    ['fin-pessoas', 'Clientes e fornecedores'], ['fin-cadastros', 'Plano, áreas e recorrências'],
    ['fin-ativos', 'Ativos e depreciação'], ['fin-config', 'Configurações'],
  ]],
];

// Links mantêm os endereços e parâmetros próprios de cada tela, inclusive
// ao abrir favoritos, voltar no navegador ou seguir atalhos do dashboard.
export function navegacaoFinanceiroTeste(rota) {
  const atual = GRUPOS.find(([, telas]) => telas.some(([destino]) => destino === rota)) || GRUPOS[0];
  const unica = (grupo) => grupo[1].length === 1;
  return h`<div class="fin-teste-navegacao">
    <nav class="abas" aria-label="Abas de Financeiro teste">${GRUPOS.map((grupo) => h`<a href="#/${grupo[1][0][0]}" aria-current="${grupo !== atual ? 'false' : unica(grupo) ? 'page' : 'location'}">${grupo[0]}</a>`)}</nav>
    ${unica(atual) ? '' : h`<nav class="abas fin-teste-subabas" aria-label="Subabas de ${atual[0]}">${atual[1].map(([destino, nome]) => h`<a href="#/${destino}" aria-current="${destino === rota ? 'page' : 'false'}">${nome}</a>`)}</nav>`}
  </div>`;
}
