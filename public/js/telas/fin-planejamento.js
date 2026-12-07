// Financeiro teste · Planejamento: fluxo de caixa, projetos, orçamento, previsto x realizado.
import { h, cabecalho } from '../ui.js';

const emConstrucao = (titulo) => ({
  titulo, entidades: ['fin_teste'],
  async montar(el) { el.innerHTML = h`${cabecalho(titulo, 'Em construção.')}`.toString(); },
});
export const finFluxo = emConstrucao('Fluxo de caixa');
export const finProjetos = emConstrucao('Projetos');
export const finOrcamento = emConstrucao('Orçamento');
export const finPrevisto = emConstrucao('Previsto x realizado');
