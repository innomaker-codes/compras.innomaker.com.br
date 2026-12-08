import { h } from '../ui.js';
import { pagamentos } from './financeiro.js';
import { finPagar, finBaixas } from './fin.js';
import { finBancos, finComprovantes } from './fin-bancos.js';

// Uma página por tarefa; as visões reutilizam comandos e registros existentes.
function paginaComVisoes(titulo, rota, parametro, visoes, padrao) {
  return {
    titulo, entidades: ['fin', 'compra', 'pagamento'],
    async montar(el, params = new URLSearchParams()) {
      const valor = visoes.some(([v]) => v === params.get(parametro)) ? params.get(parametro) : padrao;
      const tela = visoes.find(([v]) => v === valor)[2];
      el.innerHTML = h`<div class="filtros"><label>Visualizar<select data-visao-fin aria-label="Visualizar em ${titulo}">${visoes.map(([v, nome]) => h`<option value="${v}" ${v === valor ? h`selected` : ''}>${nome}</option>`)}</select></label></div><div data-conteudo-fin></div>`.toString();
      el.querySelector('[data-visao-fin]').addEventListener('change', (ev) => {
        const novos = new URLSearchParams();
        novos.set(parametro, ev.target.value);
        window.location.hash = `#/${rota}?${novos}`;
      });
      return tela.montar(el.querySelector('[data-conteudo-fin]'), params);
    },
  };
}

export const contasPagar = paginaComVisoes('Contas a pagar', 'pagamentos', 'origem', [
  ['compras', 'Compras', pagamentos], ['avulsas', 'Contas avulsas e recorrentes', finPagar], ['todas', 'Todas as contas vinculadas ao Financeiro', finPagar],
], 'compras');

export const caixaBancos = paginaComVisoes('Caixa e bancos', 'fin-bancos', 'visao', [
  ['contas', 'Contas bancárias e movimentos', finBancos], ['liquidacoes', 'Histórico de pagamentos e recebimentos', finBaixas],
  ['arquivos', 'Arquivos de pagamentos e recebimentos', finComprovantes],
], 'contas');

export const visaoAntiga = (tela, parametro, valor) => ({
  ...tela,
  montar(el, params = new URLSearchParams()) {
    const novos = new URLSearchParams(params);
    novos.set(parametro, valor);
    return tela.montar(el, novos);
  },
});
