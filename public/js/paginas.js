// Registro único das telas do Sistema Integrado Innomaker.
import * as cadastros from './telas/cadastros.js';
import { projetos, projeto, dashboard } from './telas/materiais.js';
import { solicitar, aprovacoes, minhas, pedido, cotacoes, comprar, acompanhamento, calendario, inspecoes, minhasInspecoes, consulta } from './telas/compras.js';
import { estoque, estoqueItem, etiquetas } from './telas/estoque.js';
import { pagamentos, reembolsos, vouchers, centrosGastos } from './telas/financeiro.js';
import { inicio, indicadores, emails } from './telas/painel.js';
import { manual } from './telas/manual.js';
import { emprestimosLava } from './telas/emprestimos.js';
import { importacoes } from './telas/importacoes.js';
import { reembolso } from './telas/reembolso.js';
import * as manutencao from './telas/manutencao.js';
import { faq } from './telas/faq.js';

export const PAGINAS = {
  inicio, projetos, projeto, dashboard, solicitar, aprovacoes, minhas, pedido, cotacoes, comprar,
  acompanhamento, calendario, inspecoes, 'minhas-inspecoes': minhasInspecoes, consulta, pagamentos, reembolsos,
  // Meus reembolsos agora é a aba Reembolsos de Solicitações; o endereço antigo continua abrindo.
  'meus-reembolsos': minhas, vouchers, reembolso,
  estoque, 'estoque-item': estoqueItem, etiquetas, indicadores, emails, manual, faq,
  'emprestimos-lava': emprestimosLava,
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
