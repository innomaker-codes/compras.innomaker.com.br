// Financeiro teste · Simulador de documentos (Compras, Reembolsos, Manutenção, Estoque, Lista prevista, NF-e),
// ativos e depreciação, importação da planilha atual.
import { h, cabecalho } from '../ui.js';

const emConstrucao = (titulo) => ({
  titulo, entidades: ['fin_teste'],
  async montar(el) { el.innerHTML = h`${cabecalho(titulo, 'Em construção.')}`.toString(); },
});
export const finSimulador = emConstrucao('Simulador de documentos');
export const finAtivos = emConstrucao('Ativos e depreciação');
export const finImportar = emConstrucao('Importar planilha');
