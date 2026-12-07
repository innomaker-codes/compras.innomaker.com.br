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

// Financeiro teste: simulação isolada do Financeiro novo (docs/financeiro-erp.md). Só o ADM e o grupo
// TesteFinanceiro. Tabelas próprias (fin_*), cadastros próprios; nada de fora entra, nada sai.
const veFinanceiroTeste = () => Boolean(estado.usuario?.adm || pode('teste_financeiro'));
const AVISO_SIMULACAO = h`<div class="faixa-financeiro-teste" role="note"><strong>Financeiro teste · simulação</strong> · tudo aqui é fictício e separado: nada vem do sistema e nada do que você gravar afeta compras, reembolsos ou pagamentos reais. Fornecedores, clientes, colaboradores, áreas e projetos são cadastrados em Cadastros. Para recomeçar do zero, use "Zerar simulação" no Painel.</div>`;
const financeiroTeste = (tela, rota, aviso = AVISO_SIMULACAO) => ({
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
  'fin-painel': financeiroTeste(fin.finPainel, 'fin-painel'),
  'fin-pagar': financeiroTeste(fin.finPagar, 'fin-pagar'),
  'fin-receber': financeiroTeste(fin.finReceber, 'fin-receber'),
  'fin-baixas': financeiroTeste(fin.finBaixas, 'fin-baixas'),
  'fin-bancos': financeiroTeste(fin.finBancos, 'fin-bancos'),
  'fin-cadastros': financeiroTeste(fin.finCadastros, 'fin-cadastros'),
  'fin-razao': financeiroTeste(fin.finRazao, 'fin-razao'),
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
