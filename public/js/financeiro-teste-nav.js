import { h } from './ui.js';

const GRUPOS = [
  ['Início', [['fin-painel', 'Visão geral']]],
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
    ['fin-fluxo', 'Fluxo de caixa'], ['fin-projetos', 'Projetos'],
    ['fin-orcamento', 'Orçamento'], ['fin-previsto', 'Previsto x realizado'],
    ['fin-controle-gastos', 'Controle de gastos'], ['fin-despesas-fixas', 'Despesas fixas anuais'],
    ['fin-controle-projetos', 'Recursos por projeto'],
  ]],
  ['Receitas e cobrança', [
    ['fin-controle-receitas', 'Receitas entre anos'],
    ['fin-contratos', 'Contratos'], ['fin-cobranca', 'Cobrança'], ['fin-portal', 'Portal do cliente'],
  ]],
  ['Relatórios', [
    ['fin-dre', 'DRE'], ['fin-aging', 'Atrasos e vencimentos'],
    ['fin-resultado', 'Resultado por projeto e centro'], ['fin-razao', 'Balancete e razão'],
  ]],
  ['Cadastros', [
    ['fin-pessoas', 'Clientes e fornecedores'], ['fin-simulador', 'Simulador de documentos'],
    ['fin-ativos', 'Ativos e depreciação'], ['fin-importar', 'Importar planilha'],
  ]],
  ['Configurações', [
    ['fin-config', 'Configurações'], ['fin-cadastros', 'Plano, áreas e recorrências'],
  ]],
];

// Links mantêm os endereços e parâmetros próprios de cada tela, inclusive
// ao abrir favoritos, voltar no navegador ou seguir atalhos do dashboard.
export function navegacaoFinanceiroTeste(rota) {
  const atual = GRUPOS.find(([, telas]) => telas.some(([destino]) => destino === rota)) || GRUPOS[0];
  return h`<div class="fin-teste-navegacao">
    <nav class="abas" aria-label="Abas de Financeiro teste">${GRUPOS.map((grupo) => h`<a href="#/${grupo[1][0][0]}" aria-current="${grupo === atual ? 'location' : 'false'}">${grupo[0]}</a>`)}</nav>
    <nav class="abas fin-teste-subabas" aria-label="Subabas de ${atual[0]}">${atual[1].map(([destino, nome]) => h`<a href="#/${destino}" aria-current="${destino === rota ? 'page' : 'false'}">${nome}</a>`)}</nav>
  </div>`;
}
