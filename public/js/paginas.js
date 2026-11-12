// Registro único das telas do Sistema Integrado Innomaker.
import * as cadastros from './telas/cadastros.js';
import { projetos, projeto } from './telas/materiais.js';
import { solicitar, aprovacoes, minhas, pedido, cotacoes, comprar, acompanhamento, calendario, inspecoes, consulta } from './telas/compras.js';
import { estoque, estoqueItem, etiquetas } from './telas/estoque.js';
import { pagamentos, reembolsos, vouchers } from './telas/financeiro.js';
import { inicio, indicadores, emails, manual } from './telas/painel.js';

export const PAGINAS = {
  inicio, projetos, projeto, solicitar, aprovacoes, minhas, pedido, cotacoes, comprar,
  acompanhamento, calendario, inspecoes, consulta, pagamentos, reembolsos, vouchers,
  estoque, 'estoque-item': estoqueItem, etiquetas, indicadores, emails, manual,
  centros: cadastros.centros, fornecedores: cadastros.fornecedores, locais: cadastros.locais,
  listas: cadastros.listas, acessos: cadastros.acessos, configuracoes: cadastros.configuracoes,
  auditoria: cadastros.auditoria,
};
