import { h } from './ui.js';

// A lateral contém os acessos rápidos; aqui ficam apenas opções da seção aberta.
// Endereços antigos, favoritos e filtros continuam funcionando.
const OUTRA = true;
const GRUPOS = [
  ['Início', 'financeiro', [['fin-painel', 'Visão geral']]],
  ['Contas a pagar', 'pagamentos', [['pagamentos', 'Contas a pagar']]],
  ['Reembolsos', 'reembolsos', [['reembolsos', 'Reembolsos']]],
  ['Acertos', 'fin-acertos', [['fin-acertos', 'Acertos']]],
  ['HH dos projetos', 'fin-hh', [['fin-hh', 'HH dos projetos']]],
  ['Contas a receber', 'fin-receber', [['fin-receber', 'Contas a receber'], ['fin-aging', 'Atrasos', OUTRA]]],
  ['Caixa', 'fin-fluxo', [
    ['fin-fluxo', 'Fluxo de caixa'], ['fin-bancos', 'Contas bancárias'], ['fin-extrato', 'Importar extrato'], ['fin-conciliacao', 'Conciliação'],
    ['fin-transferencias', 'Transferências', OUTRA], ['fin-regras', 'Regras do extrato', OUTRA],
  ]],
  ['Planejamento', 'fin-controle-gastos', [
    ['fin-controle-gastos', 'Gastos do mês'], ['fin-despesas-fixas', 'Despesas fixas'], ['fin-orcamento', 'Definir orçamento'],
    ['fin-previsto', 'Comparar orçamento e realizado', OUTRA], ['fin-projetos', 'Orçamento por projeto', OUTRA],
  ]],
  ['Relatórios', 'fin-dre', [
    ['fin-dre', 'DRE'], ['fin-resultado', 'Resultado por projeto'], ['fin-controle-projetos', 'Recursos por projeto'],
    ['fin-controle-receitas', 'Receitas entre anos', OUTRA], ['fin-razao', 'Balancete e razão', OUTRA],
  ]],
  ['Ajustes', 'fin-config', [
    ['fin-config', 'Ajustes'], ['fin-cadastros', 'Categorias e recorrências'], ['fin-ativos', 'Bens e depreciação', OUTRA],
  ]],
];

// Links mantêm os endereços e parâmetros próprios de cada tela, inclusive
// ao abrir favoritos, voltar no navegador ou seguir atalhos do dashboard.
function subabas([nome, , telas], rota) {
  const link = ([destino, rotulo]) => h`<a href="#/${destino}" aria-current="${destino === rota ? 'page' : 'false'}">${rotulo}</a>`;
  const visiveis = telas.filter(([destino, , outra]) => !outra || destino === rota);
  const outras = telas.filter(([destino, , outra]) => outra && destino !== rota);
  return h`<nav class="abas fin-subabas" aria-label="Opções de ${nome}">${visiveis.map(link)}
    ${outras.length ? h`<details class="fin-outras-telas"><summary>Mais opções</summary><div>${outras.map(link)}</div></details>` : ''}</nav>`;
}

const grupoDe = (rota) => GRUPOS.find(([, , telas]) => telas.some(([destino]) => destino === rota)) || GRUPOS[0];

export function atalhoFinanceiro(rota) {
  if (rota === 'fin-aprovacoes') return 'aprovacoes';
  if (rota === 'fin-pagar') return 'pagamentos';
  if (['fin-baixas', 'fin-comprovantes'].includes(rota)) return 'fin-fluxo';
  return rota === 'reembolsos' ? 'reembolsos' : grupoDe(rota)[1];
}

export function navegacaoFinanceiro(rota) {
  const atual = grupoDe(rota);
  return atual[2].length === 1 ? '' : h`<div class="fin-navegacao">${subabas(atual, rota)}</div>`;
}
