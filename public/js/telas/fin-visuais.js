// Peças compartilhadas dos relatórios: filtros explícitos, exportação e gráficos
// calculados a partir da mesma resposta que alimenta as tabelas.
import { api, h, seguro, cabecalho, aoClicar, avisar, moeda, dataBR } from '../ui.js';
import { baixarCSV, imprimirPDF, filtrosLista } from './fin-comum.js';

export const percentual = (v) => v == null ? '—' : `${Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
// Zero vira traço: a tabela destaca só o que tem valor.
export const moedaOuTraco = (v) => (v == null || Number(v) === 0 ? '—' : moeda(v));
export const colunaMoeda = (campo, titulo) => ({ titulo, classe: 'num', valor: (r) => moedaOuTraco(r[campo]) });
// Grades mensais: número sem "R$" em cada célula (o cabeçalho e os totais já dizem a moeda).
export const valorGrade = (v) => (v == null || Number(v) === 0 ? '—'
  : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
export const campoFiltro = (nome, rotulo, tipo, valor, opcoes = []) => h`<label>${rotulo}${tipo === 'select'
  ? h`<select name="${nome}">${opcoes.map(([v, r]) => h`<option value="${v}" ${String(v) === String(valor) ? seguro('selected') : ''}>${r}</option>`)}</select>`
  : h`<input name="${nome}" type="${tipo}" value="${valor}" ${tipo === 'text' ? '' : seguro('required')}>`}</label>`;

// Explicação recolhida: quem precisa abre; não ocupa a tela nem sai na impressão.
export const ajuda = (conteudo, titulo = 'Como ler') => h`<details class="fin-ajuda"><summary>${titulo}</summary>${conteudo}</details>`;

// Saldo por período no mesmo desenho da régua da Visão geral: o nível em degraus (cada período vale
// até o fim dele), área verde acima do zero e vermelha abaixo, e o zero sempre à vista.
export function graficoSaldo(serie, titulo = 'Evolução do saldo') {
  if (!serie.length) return h`<p class="sub">Sem movimentação no período.</p>`;
  const valores = serie.map((p) => Number(p.saldo));
  const topo = Math.max(0, ...valores), fundo = Math.min(0, ...valores), amplitude = topo - fundo || 1;
  const E = 100, D = 744, C = 14, B = 184;
  const y = (v) => Number((C + ((topo - v) / amplitude) * (B - C)).toFixed(1));
  const x = (i) => (E + (i * (D - E)) / valores.length).toFixed(1);
  const degraus = valores.map((v, i) => `L${x(i)},${y(v)} L${x(i + 1)},${y(v)}`).join(' ');
  const zero = y(0);
  const area = `M${E},${zero} ${degraus} L${D},${zero} Z`;
  const linha = `M${E},${y(valores[0])} ${degraus}`;
  return h`<figure class="fin-grafico"><figcaption>${titulo}</figcaption>
    <svg viewBox="0 0 760 214" role="img" aria-label="${titulo}: de ${moeda(valores[0])} até ${moeda(valores.at(-1))}. Menor saldo: ${moeda(Math.min(...valores))}.">
      <defs>
        <clipPath id="fin-saldo-acima"><rect x="0" y="0" width="760" height="${zero}"/></clipPath>
        <clipPath id="fin-saldo-abaixo"><rect x="0" y="${zero}" width="760" height="${214 - zero}"/></clipPath>
      </defs>
      <path d="${area}" class="fin-regua-agua" clip-path="url(#fin-saldo-acima)"/>
      <path d="${area}" class="fin-regua-agua fin-regua-falta" clip-path="url(#fin-saldo-abaixo)"/>
      <line x1="${E}" x2="${D}" y1="${zero}" y2="${zero}" class="fin-regua-zero"/>
      <path d="${linha}" class="fin-regua-linha" clip-path="url(#fin-saldo-acima)"/>
      <path d="${linha}" class="fin-regua-linha fin-regua-falta" clip-path="url(#fin-saldo-abaixo)"/>
      ${topo > 0 ? h`<text x="${E - 10}" y="${C + 4}" text-anchor="end">${moeda(topo)}</text>` : ''}
      <text x="${E - 10}" y="${zero + 4}" text-anchor="end">R$ 0</text>
      ${fundo < 0 ? h`<text x="${E - 10}" y="${B + 4}" text-anchor="end" class="fin-grafico-negativo">${moeda(fundo)}</text>` : ''}
      <text x="${E}" y="208">${dataBR(serie[0].data)}</text><text x="${D}" y="208" text-anchor="end">${dataBR(serie.at(-1).data)}</text>
    </svg>
  </figure>`;
}

// O recarregamento não refaz os campos nem perde o foco. Respostas antigas não
// substituem um filtro mais recente; erros mantêm a navegação e os filtros úteis.
// avancados: nomes dos filtros que ficam em "Mais filtros" (fechado, com a contagem dos que estão em uso).
// Os filtros ficam num painel, como no Financeiro, com "Limpar filtros" (volta ao padrão da tela).
// lista: telas que são listas ganham a barra completa do Financeiro (busca, projeto, período, De/Até),
//   filtrando no navegador a resposta (um array): { busca, projeto: false para esconder, campos: { texto, centro, data } }.
//   O renderizar recebe as linhas filtradas e { filtrado } para trocar a mensagem de lista vazia.
export async function montarRelatorio(el, { titulo, descricao, filtros = [], avancados = [], valores, carregar, renderizar, linhasCSV, colunasCSV, acoes = '', aoAcao = {}, lista = null }) {
  let dados, parametrosEmitidos, requisicao = 0;
  const iniciais = { ...valores };
  const barra = lista ? await filtrosLista({ busca: lista.busca, projeto: lista.projeto !== false }) : null;
  const filtrar = (resposta) => (barra && Array.isArray(resposta) ? resposta.filter((x) => barra.passa(x, lista.campos)) : resposta);
  const desenharCorpo = (resposta) => renderizar(filtrar(resposta), { filtrado: Boolean(barra?.ativo()) }).toString();
  const extras = filtros.filter(([n]) => avancados.includes(n));
  const resumoExtras = () => { const n = extras.filter(([c]) => String(valores[c] ?? '') !== String(iniciais[c] ?? '')).length; return `Mais filtros${n ? ` (${n} em uso)` : ''}`; };
  const campo = ([n, r, t, ops]) => campoFiltro(n, r, t, valores[n], ops);
  el.innerHTML = h`${cabecalho(titulo, descricao, h`${acoes}<button class="btn" data-acao="exportarFin">Excel</button><button class="btn" data-acao="imprimirFin">PDF</button>`)}
    ${barra ? h`<div data-fin-lista-filtros></div>` : ''}
    ${filtros.length ? h`<form class="filtros filtros-barra fin-filtros" data-fin-filtros>${filtros.filter(([n]) => !avancados.includes(n)).map(campo)}
      <button type="button" class="btn btn-pequeno" data-limpar-filtros data-acao="limparFiltrosFin">Limpar filtros</button>
      ${extras.length ? h`<details class="fin-mais-filtros"><summary data-resumo-filtros>${resumoExtras()}</summary><div class="filtros">${extras.map(campo)}</div></details>` : ''}</form>` : ''}
    <div data-fin-relatorio aria-live="polite"></div>`.toString();
  const corpo = el.querySelector('[data-fin-relatorio]');
  const recarregar = async () => {
    const visita = ++requisicao;
    dados = null;
    corpo.setAttribute('aria-busy', 'true');
    corpo.innerHTML = '<p class="sub">Carregando relatório…</p>';
    try {
      const parametros = { ...valores };
      const resposta = await carregar(new URLSearchParams(parametros));
      if (visita !== requisicao) return;
      dados = resposta;
      parametrosEmitidos = parametros;
      corpo.innerHTML = desenharCorpo(resposta);
    } catch (e) {
      if (visita === requisicao) {
        dados = null;
        corpo.innerHTML = h`<p class="fin-alerta" role="alert">${e.message} Confira os filtros e tente novamente.</p>`.toString();
      }
    } finally {
      if (visita === requisicao) corpo.setAttribute('aria-busy', 'false');
    }
  };
  const form = el.querySelector('[data-fin-filtros]');
  let espera;
  const aplicar = () => {
    for (const [chave, valor] of new FormData(form)) valores[chave] = valor;
    const resumo = el.querySelector('[data-resumo-filtros]');
    if (resumo) resumo.textContent = resumoExtras();
    recarregar();
  };
  form?.addEventListener('submit', (ev) => { ev.preventDefault(); clearTimeout(espera); aplicar(); });
  // Espera um instante: datas digitadas disparam "change" a cada número.
  form?.addEventListener('change', () => { clearTimeout(espera); espera = setTimeout(aplicar, 350); });
  // A barra das listas só filtra o que já veio: redesenha sem buscar de novo.
  if (barra) barra.montar(el.querySelector('[data-fin-lista-filtros]'), () => { if (dados) corpo.innerHTML = desenharCorpo(dados); });
  aoClicar(el, {
    exportarFin: () => {
      if (!dados) return avisar('Aplique os filtros para carregar o relatório.', 'erro');
      const colunas = typeof colunasCSV === 'function' ? colunasCSV(dados) : colunasCSV;
      baixarCSV(titulo, linhasCSV(filtrar(dados)), [
        ...filtros.map(([n, rotulo, tipo, opcoes]) => ({ titulo: `Filtro: ${rotulo}`, valor: () => tipo === 'select' ? opcoes.find(([v]) => String(v) === String(parametrosEmitidos[n]))?.[1] ?? parametrosEmitidos[n] : parametrosEmitidos[n] })),
        ...colunas,
      ]);
    },
    imprimirFin: () => {
      if (!dados) return avisar('Carregue o relatório antes de emitir.', 'erro');
      const carimbo = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
      const filtrosTexto = filtros.map(([n, rotulo, tipo, opcoes]) => `${rotulo}: ${tipo === 'select' ? opcoes.find(([v]) => String(v) === String(parametrosEmitidos[n]))?.[1] ?? parametrosEmitidos[n] : parametrosEmitidos[n]}`).join(' · ');
      imprimirPDF({ innerHTML: h`<header class="fin-emissao"><h1>Innomaker · ${titulo}</h1><p>Financeiro teste · simulação</p><p>${filtrosTexto}</p><p>Emitido em ${carimbo} (horário de Brasília)</p></header>${seguro(corpo.innerHTML)}`.toString() }, titulo);
    },
    limparFiltrosFin: () => {
      for (const [n] of filtros) {
        valores[n] = iniciais[n];
        if (form.elements[n]) form.elements[n].value = iniciais[n] ?? '';
      }
      clearTimeout(espera);
      aplicar();
    },
    ...Object.fromEntries(Object.entries(aoAcao).map(([nome, fn]) => [nome, (...args) => fn({ dados, recarregar, valores }, ...args)])),
  });
  await recarregar();
  return { recarregar };
}

export const obterRelatorio = (caminho) => (params) => api(`/api/fin/${caminho}?${params}`);
