import { h, pode } from '../ui.js';
import { visualRh, cabecalhoRh } from '../rh-visual.js';
import { calendarioGeral } from './calendario.js';

// Os mesmos eventos e o mesmo fluxo de aprovação do calendário compartilhado.
export const calendarioRh = {
  ...calendarioGeral,
  titulo: 'Calendário do RH',
  ver: () => pode('rh'),
  async montar(el, params) {
    visualRh(el);
    el.innerHTML = h`${cabecalhoRh('Calendário do RH', 'Eventos, feriados e aniversariantes. Use Lista para editar ou excluir eventos.')}
      <div data-calendario-rh></div>`.toString();
    return calendarioGeral.montar(el.querySelector('[data-calendario-rh]'), params, {
      camadas: ['EVENTOS', 'FERIADOS', 'ANIVERSARIOS'], chave: 'rh-calendario',
    });
  },
};
