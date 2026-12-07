// Financeiro teste · Receitas e cobrança: contratos, cobrança (régua, boleto/PIX, CNAB) e portal do cliente.
import { h, cabecalho } from '../ui.js';

const emConstrucao = (titulo) => ({
  titulo, entidades: ['fin_teste'],
  async montar(el) { el.innerHTML = h`${cabecalho(titulo, 'Em construção.')}`.toString(); },
});
export const finContratos = emConstrucao('Contratos');
export const finCobranca = emConstrucao('Cobrança');
export const finPortal = emConstrucao('Portal do cliente (simulação)');
