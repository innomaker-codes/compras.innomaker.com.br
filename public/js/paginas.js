// Registro único das telas do Sistema Integrado Innomaker.
import * as cadastros from './telas/cadastros.js';
import { projetos, projeto, dashboard } from './telas/materiais.js';
import { solicitar, aprovacoes, minhas, pedido, cotacoes, comprar, acompanhamento, calendario, inspecoes, minhasInspecoes, inspecoesGeral, consulta } from './telas/compras.js';
import { calendarioGeral } from './telas/calendario.js';
import { estoque, estoqueItem, etiquetas } from './telas/estoque.js';
import { pagamentos, reembolsos, vouchers, centrosGastos } from './telas/financeiro.js';
import { inicio, indicadores, emails } from './telas/painel.js';
import { manual } from './telas/manual.js';
import { emprestimosLava } from './telas/emprestimos.js';
import { importacoes } from './telas/importacoes.js';
import { reembolso } from './telas/reembolso.js';
import * as manutencao from './telas/manutencao.js';
import * as fin from './telas/fin.js';
import { h, estado, pode } from './ui.js';

// Financeiro teste: cópias das telas do Financeiro (e, depois, as telas novas) para validar antes de irem
// para o Financeiro. Só o ADM e o grupo TesteFinanceiro. Os dados são os reais: o que se grava vale.
const veFinanceiroTeste = () => Boolean(estado.usuario?.adm || pode('teste_financeiro'));
const AVISO_TESTE = h`<div class="faixa-financeiro-teste" role="note"><strong>Financeiro teste</strong> · tela em validação. Os dados são os reais: o que você gravar aqui vale de verdade.</div>`;
// Módulo novo (Financeiro ERP, docs/financeiro-erp.md): grava nas tabelas próprias (laboratório até a virada).
const AVISO_ERP = h`<div class="faixa-financeiro-teste" role="note"><strong>Financeiro teste · módulo novo</strong> · em validação. Grava só no laboratório do módulo novo: não mexe em compras, reembolsos nem pagamentos reais.</div>`;
const financeiroTeste = (tela, rota, aviso = AVISO_TESTE) => ({
  ...tela, menu: rota, ver: veFinanceiroTeste,
  async montar(el, params) {
    el.innerHTML = `${aviso}<div data-tela-teste></div>`;
    return tela.montar(el.querySelector("[data-tela-teste]"), params);
  },
});
import { faq } from './telas/faq.js';

export const PAGINAS = {
  inicio, projetos, projeto, dashboard, solicitar, aprovacoes, minhas, pedido, cotacoes, comprar,
  acompanhamento, calendario, inspecoes, 'minhas-inspecoes': minhasInspecoes, consulta,
  // Telas únicas (juntam as repetidas). Por enquanto só para o ADM.
  'calendario-geral': calendarioGeral, 'inspecoes-geral': inspecoesGeral, pagamentos, reembolsos,
  // Meus reembolsos agora é a aba Reembolsos de Solicitações; o endereço antigo continua abrindo.
  'meus-reembolsos': minhas, vouchers, reembolso,
  estoque, 'estoque-item': estoqueItem, etiquetas, indicadores, emails, manual, faq,
  'emprestimos-lava': emprestimosLava,
  'teste-pagamentos': financeiroTeste(pagamentos, 'teste-pagamentos'),
  'teste-reembolsos': financeiroTeste(reembolsos, 'teste-reembolsos'),
  'teste-centros-gastos': financeiroTeste(centrosGastos, 'teste-centros-gastos'),
  'fin-painel': financeiroTeste(fin.finPainel, 'fin-painel', AVISO_ERP),
  'fin-pagar': financeiroTeste(fin.finPagar, 'fin-pagar', AVISO_ERP),
  'fin-receber': financeiroTeste(fin.finReceber, 'fin-receber', AVISO_ERP),
  'fin-baixas': financeiroTeste(fin.finBaixas, 'fin-baixas', AVISO_ERP),
  'fin-bancos': financeiroTeste(fin.finBancos, 'fin-bancos', AVISO_ERP),
  'fin-cadastros': financeiroTeste(fin.finCadastros, 'fin-cadastros', AVISO_ERP),
  'fin-razao': financeiroTeste(fin.finRazao, 'fin-razao', AVISO_ERP),
  centros: cadastros.centros, 'centros-gastos': centrosGastos, fornecedores: cadastros.fornecedores, locais: cadastros.locais,
  listas: cadastros.listas, acessos: cadastros.acessos, configuracoes: cadastros.configuracoes,
  auditoria: cadastros.auditoria,
  importacoes,
  // Manutenção
  'minhas-manutencoes': manutencao.minhasManutencoes, manutencao: manutencao.manutencaoOms, om: manutencao.om, equipamento: manutencao.equipamento,
  'manutencao-ativos': manutencao.manutencaoAtivos, 'manutencao-calendario': manutencao.manutencaoCalendario, 'manutencao-planos': manutencao.manutencaoPlanos,
  'manutencao-indicadores': manutencao.manutencaoIndicadores, 
  // FAQ e manual da manutenção viraram o FAQ e o Manual do site inteiro; os endereços antigos continuam abrindo.
  'manutencao-faq': faq, 'manutencao-manual': manual,
};
