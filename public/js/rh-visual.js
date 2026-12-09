// Componentes visuais da referência HTML.RH. Os dados e as permissões continuam no servidor.
import { h } from './ui.js';

export function visualRh(el) {
  // setAttribute também permite usar os renderizadores nas verificações sem navegador.
  el.setAttribute('data-rh-visual', '');
}

export function cabecalhoRh(titulo, texto, acoes = '') {
  return h`<section class="hero"><div><h1>${titulo}</h1><p>${texto}</p>${acoes ? h`<div class="hero-actions">${acoes}</div>` : ''}</div></section>`;
}
