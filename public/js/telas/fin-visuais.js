// Peças compartilhadas dos relatórios: filtros explícitos, exportação e gráficos
// calculados a partir da mesma resposta que alimenta as tabelas.
import { api, h, seguro, cabecalho, aoClicar, avisar, moeda, dataBR } from '../ui.js';
import { baixarCSV, imprimirPDF } from './fin-comum.js';

export const percentual = (v) => v == null ? '—' : `${Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
export const colunaMoeda = (campo, titulo) => ({ titulo, classe: 'num', valor: (r) => moeda(r[campo]) });
export const campoFiltro = (nome, rotulo, tipo, valor, opcoes = []) => h`<label>${rotulo}${tipo === 'select'
  ? h`<select name="${nome}">${opcoes.map(([v, r]) => h`<option value="${v}" ${String(v) === String(valor) ? seguro('selected') : ''}>${r}</option>`)}</select>`
  : h`<input name="${nome}" type="${tipo}" value="${valor}" required>`}</label>`;

export function graficoSaldo(serie, titulo = 'Evolução do saldo') {
  if (!serie.length) return h`<p class="sub">Sem movimentação no período.</p>`;
  const valores = serie.map((p) => Number(p.saldo));
  const min = Math.min(0, ...valores), max = Math.max(0, ...valores);
  const amplitude = max - min || 1;
  const y = (v) => 28 + (max - v) / amplitude * 154;
  const x = (i) => 108 + i / Math.max(1, serie.length - 1) * 620;
  const pontos = valores.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  return h`<figure class="fin-grafico"><figcaption>${titulo}</figcaption>
    <svg viewBox="0 0 760 220" role="img" aria-label="${titulo}: de ${moeda(valores[0])} até ${moeda(valores.at(-1))}. Menor saldo: ${moeda(Math.min(...valores))}.">
      <line x1="108" x2="728" y1="${y(0)}" y2="${y(0)}" class="fin-grafico-zero"/>
      <text x="4" y="24">${moeda(max)}</text><text x="4" y="184">${moeda(min)}</text>
      <polyline points="${pontos}" class="fin-grafico-linha"/>
      <circle cx="${x(serie.length - 1)}" cy="${y(valores.at(-1))}" r="4" class="fin-grafico-ponto"/>
      <text x="108" y="212">${dataBR(serie[0].data)}</text><text x="728" y="212" text-anchor="end">${dataBR(serie.at(-1).data)}</text>
    </svg>
  </figure>`;
}

// O recarregamento não refaz os campos nem perde o foco. Respostas antigas não
// substituem um filtro mais recente; erros mantêm a navegação e os filtros úteis.
export async function montarRelatorio(el, { titulo, descricao, filtros = [], valores, carregar, renderizar, linhasCSV, colunasCSV, acoes = '', aoAcao = {} }) {
  let dados, requisicao = 0;
  el.innerHTML = h`${cabecalho(titulo, descricao, h`${acoes}<button class="btn" data-acao="exportarFin">Exportar CSV</button><button class="btn" data-acao="imprimirFin">Imprimir / PDF</button>`)}
    <form class="filtros fin-filtros" data-fin-filtros>${filtros.map(([n, r, t, ops]) => campoFiltro(n, r, t, valores[n], ops))}<button class="btn btn-principal" type="submit">Aplicar filtros</button></form>
    <div data-fin-relatorio aria-live="polite"></div>`.toString();
  const corpo = el.querySelector('[data-fin-relatorio]');
  const recarregar = async () => {
    const visita = ++requisicao;
    corpo.setAttribute('aria-busy', 'true');
    try {
      const resposta = await carregar(new URLSearchParams(valores));
      if (visita !== requisicao) return;
      dados = resposta;
      corpo.innerHTML = renderizar(resposta).toString();
    } catch (e) {
      if (visita === requisicao) corpo.innerHTML = h`<p class="fin-alerta" role="alert">${e.message} Confira os filtros e tente novamente.</p>`.toString();
    } finally {
      if (visita === requisicao) corpo.setAttribute('aria-busy', 'false');
    }
  };
  el.querySelector('[data-fin-filtros]').addEventListener('submit', (ev) => {
    ev.preventDefault();
    for (const [chave, valor] of new FormData(ev.currentTarget)) valores[chave] = valor;
    recarregar();
  });
  aoClicar(el, {
    exportarFin: () => {
      if (!dados) return avisar('Aplique os filtros para carregar o relatório.', 'erro');
      const colunas = typeof colunasCSV === 'function' ? colunasCSV(dados) : colunasCSV;
      baixarCSV(titulo, linhasCSV(dados), colunas);
    },
    imprimirFin: () => imprimirPDF(corpo, titulo),
    ...Object.fromEntries(Object.entries(aoAcao).map(([nome, fn]) => [nome, (...args) => fn({ dados, recarregar, valores }, ...args)])),
  });
  await recarregar();
  return { recarregar };
}

export const obterRelatorio = (caminho) => (params) => api(`/api/fin/${caminho}?${params}`);
