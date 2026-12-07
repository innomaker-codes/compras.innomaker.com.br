// Financeiro teste · Configurações, Aprovações, Clientes e fornecedores e a barra de perfil simulado.
import { h, cabecalho } from '../ui.js';

const emConstrucao = (titulo) => ({
  titulo, entidades: ['fin_teste'],
  async montar(el) { el.innerHTML = h`${cabecalho(titulo, 'Em construção.')}`.toString(); },
});
export const finConfig = emConstrucao('Configurações');
export const finAprovacoes = emConstrucao('Aprovações');
export const finPessoas = emConstrucao('Clientes e fornecedores');
export async function barraPerfil() { return ''; }
