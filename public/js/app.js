// Início da aplicação: carrega quem está logado, monta o menu, navega entre telas,
// mantém a conexão de tempo real, a busca única e o sino de avisos.
import { estado, api, h, seguro, esc, avisar, nomeArea, pode, dataHora, limparCache, destinoDaVolta } from './ui.js';
import { PAGINAS } from './paginas.js';
import { tocar, somLigado, ligarSom } from './som.js';
import { iniciarOrdenacaoDeTabelas } from './ordenacao-tabelas.js';
import { instalarRetomada, temEdicaoPendente } from './retomada.js';

iniciarOrdenacaoDeTabelas();

// Ícones do menu (traço simples, herdam a cor do texto).
const ICONES = {
  solicitacoes: '<path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/>',
  aprovacoes: '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="M22 4 12 14.01l-3-3"/>',
  busca: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>',
  servicos: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/>',
  pacote: '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><path d="M3.27 6.96 12 12.01l8.73-5.05M12 22.08V12"/>',
  chave: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
  etiqueta: '<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><circle cx="7" cy="7" r="1"/>',
  carrinho: '<circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/>',
  caminhao: '<rect x="1" y="3" width="15" height="13"/><path d="M16 8h4l3 3v5h-7V8z"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/>',
  calendario: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  arquivo: '<path d="M21 8v13H3V8M1 3h22v5H1zM10 12h4"/>',
  pessoas: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  cartao: '<rect x="1" y="4" width="22" height="16" rx="2"/><path d="M1 10h22"/>',
  dinheiro: '<path d="M12 1v22M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
  pizza: '<path d="M21.21 15.89A10 10 0 1 1 8 2.83"/><path d="M22 12A10 10 0 0 0 12 2v10z"/>',
  barras: '<path d="M12 20V10M18 20V4M6 20v-4"/>',
  presente: '<path d="M20 12v10H4V12M2 7h20v5H2zM12 22V7M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7zM12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"/>',
  acesso: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  enviar: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
  ajustes: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  grade: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/>',
  repetir: '<path d="M17 1l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>',
  ajuda: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3M12 17h.01"/>',
  livro: '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2zM22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>',
  lista: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  local: '<path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>',
};
const icone = (nome) => (ICONES[nome] ? seguro(`<svg class="nav-icone" viewBox="0 0 24 24" aria-hidden="true">${ICONES[nome]}</svg>`) : '');
const equipeManutencao = () => Boolean(estado.papeis?.manutencao?.ve_tudo);
const gestaoManutencao = () => Boolean(estado.papeis?.manutencao?.gestao);

// ver(): quem vê o item. n: chave da contagem de pendências mostrada ao lado.
const verFinanceiro = () => estado.usuario.adm || pode('financeiro');
const MENU = [
  { grupo: 'Minhas' },
  // Reembolso é uma solicitação: fica dentro de Solicitações (aba Reembolsos).
  // Manutenção e Férias e folgas também são abas de Solicitações (decisão de 09/12/2026).
  { rota: 'minhas', rotulo: 'Solicitações', icone: 'solicitacoes', n: ['correcoes', 'rascunhos', 'meus_reembolsos', 'om_atendo'] },
  // Aprovações tem duas abas: Compras e Reembolsos (o Gerente do centro aprova os reembolsos).
  { rota: 'aprovacoes', rotulo: 'Aprovações', icone: 'aprovacoes', n: ['aprovacoes'] },
  // Tarefas (decisões de 09/12/2026): quadro com as tarefas (cronograma e avulsas) e as inspeções, o Calendário
  // único e a Planilha de Horas, em abas. Os endereços antigos (Calendário, Inspeções, Suprimentos › Calendário,
  // Calendário de manutenção, Minhas inspeções...) levam para cá.
  { rota: 'tarefas', rotulo: 'Tarefas', icone: 'lista', n: ['tarefas_novas', 'tarefas_devolvidas', 'tarefas_conferir', 'inspecoes_geral'] },
  { rota: 'banco-horas', rotulo: 'Banco de Horas', icone: 'pessoas' },
  // Serviços: todos os projetos, para qualquer pessoa (os números só para quem pode ver).
  // Inventário: todos consultam (sem valores e sem alterar); Estoque e Suprimentos gerenciam.
  { rota: 'estoque', rotulo: 'Inventário', icone: 'arquivo' },
  { rota: 'emprestimos-lava', rotulo: 'Empréstimos LAVA', icone: 'pacote', ver: () => pode('solicitacao', 'estoque', 'suprimentos'), n: ['emprestimos_atrasados'], alerta: true },
  // Manutenção: Grupo_Manutencao dá gestão; qualquer funcionário pode atender suas OMs.
  { grupo: 'Engenharia' },
  // Projetos (decisão de 09/12/2026): entra pelo nome do projeto e abre a Lista de compras e o Cronograma.
  // Os endereços antigos (Serviços, Cronogramas) levam para cá.
  { rota: 'projetos', rotulo: 'Projetos', icone: 'servicos', n: ['ausencias_cronograma'] },
  // Disponibilidade (da Central de RH antiga): quem está na jornada em cada meia hora da semana. Para os
  // Gerentes e Diretores dos centros, o RH e o ADM.
  { rota: 'disponibilidade', rotulo: 'Disponibilidade', icone: 'grade', ver: () => estado.usuario.adm || pode('rh') || Boolean(estado.papeis?.disponibilidade) },
  { grupo: 'RH', ver: () => pode('rh') },
  {rota:'rh-painel',rotulo:'Painel do RH',icone:'grade',ver:()=>pode('rh')},
  {rota:'rh-pedidos',rotulo:'Folgas e férias',icone:'calendario',ver:()=>pode('rh')},
  {rota:'rh-creditos',rotulo:'Créditos de horas',icone:'lista',ver:()=>pode('rh')},
  { rota: 'funcionarios', rotulo: 'Funcionários', icone: 'pessoas', ver: () => pode('rh') },
  { rota: 'planilha-horarios', rotulo: 'Planilha de horários', icone: 'grade', ver: () => pode('rh') },
  { grupo: 'Manutenção', ver: equipeManutencao },
  { rota: 'manutencao-ativos', rotulo: 'Painel de ativos', icone: 'grade', ver: equipeManutencao },
  { rota: 'manutencao', rotulo: 'Ordens de manutenção', icone: 'lista', ver: equipeManutencao, n: ['om_triagem'], alerta: true },
  { rota: 'manutencao-planos', rotulo: 'Planos preventivos', icone: 'repetir', ver: gestaoManutencao },
  { rota: 'manutencao-indicadores', rotulo: 'Indicadores', icone: 'barras', ver: gestaoManutencao },
  { grupo: 'Suprimentos', ver: () => pode('suprimentos') },
  { rota: 'cotacoes', rotulo: 'Cotações', icone: 'etiqueta', ver: () => pode('suprimentos'), n: ['para_cotar', 'listas_cotar'] },
  { rota: 'comprar', rotulo: 'Comprar', icone: 'carrinho', ver: () => pode('suprimentos'), n: ['comprar'] },
  { rota: 'acompanhamento', rotulo: 'Acompanhamento', icone: 'caminhao', ver: () => pode('suprimentos'), n: ['atrasadas', 'documentos_pedidos'], alerta: true },
  { rota: 'fornecedores', rotulo: 'Fornecedores', icone: 'pessoas', ver: () => pode('suprimentos') },
  // Locais de estoque (14/12/2026): Suprimentos cria, edita, desativa e exclui; o Estoque continua pela aba
  // Locais do Inventário e o ADM também por Configurações.
  { rota: 'locais', rotulo: 'Locais de estoque', icone: 'local', ver: () => pode('suprimentos') },
  { grupo: 'Financeiro', ver: () => pode('financeiro') },
  { rota: 'financeiro', rotulo: 'Visão geral', icone: 'barras', ver: verFinanceiro },
  { rota: 'pagamentos', rotulo: 'Contas a pagar', icone: 'cartao', ver: () => pode('financeiro'), n: ['a_pagar'] },
  { rota: 'reembolsos', rotulo: 'Reembolsos', icone: 'dinheiro', ver: () => pode('financeiro'), n: ['reembolsos_pagar', 'estornos'] },
  { rota: 'fin-acertos', rotulo: 'Acertos', icone: 'lista', ver: verFinanceiro, n: ['fin_acertos'] },
  { rota: 'fin-receber', rotulo: 'Contas a receber', icone: 'dinheiro', ver: verFinanceiro },
  { rota: 'fin-fluxo', rotulo: 'Caixa e bancos', icone: 'cartao', ver: verFinanceiro },
  { rota: 'fin-controle-gastos', rotulo: 'Planejamento', icone: 'calendario', ver: verFinanceiro },
  { rota: 'fin-dre', rotulo: 'DRE e relatórios', icone: 'barras', ver: verFinanceiro },
  { rota: 'fin-config', rotulo: 'Ajustes', icone: 'ajustes', ver: verFinanceiro },
  { rota: 'fin-hh', rotulo: 'HH dos projetos', icone: 'pessoas', ver: verFinanceiro },
  // Centros de custo no Financeiro: só gastos, vouchers e tetos. O cadastro (Gerente, Diretor, se recebe
  // compras e se aprova a folha do mês) fica em ADM › Centros de custo (decisão de 09/12/2026).
  { rota: 'centros-gastos', rotulo: 'Centros de custo', icone: 'pizza', ver: verFinanceiro },
  { grupo: 'ADM', ver: () => estado.usuario.adm },
  { rota: 'indicadores', rotulo: 'Indicadores', icone: 'barras', ver: () => estado.usuario.adm },
  { rota: 'acessos', rotulo: 'Acessos', icone: 'acesso', ver: () => estado.usuario.adm },
  { rota: 'centros', rotulo: 'Centros de custo', icone: 'pizza', ver: () => estado.usuario.adm, n: ['centros_pendentes'], alerta: true },
  // Cadastros financeiros: só o ADM cadastra e altera.
  { rota: 'clientes', rotulo: 'Clientes', icone: 'pessoas', ver: () => estado.usuario.adm },
  { rota: 'importacoes', rotulo: 'Importações', icone: 'enviar', ver: () => estado.usuario.adm },
  { rota: 'configuracoes', rotulo: 'Configurações', icone: 'ajustes', ver: () => estado.usuario.adm, n: ['emails_erro'], alerta: true },
  // Consulta é um link direto, sem grupo. Quem cuida de centros de custo vê só os itens desses centros.
  { rota: 'consulta', rotulo: 'Consulta', icone: 'busca', topo: true, ver: () => pode('consulta', 'suprimentos', 'financeiro') || Boolean(estado.papeis?.aprova) },
  // Pé do menu (para todos): Manual e, logo abaixo, FAQ. O número do FAQ = perguntas enviadas ainda sem
  // resposta nos assuntos de que a pessoa cuida.
  { rota: 'manual', rotulo: 'Manual', icone: 'livro', pe: true },
  { rota: 'faq', rotulo: 'FAQ', icone: 'ajuda', pe: true, n: ['faq_perguntas'], alerta: true },
];

let paginaAtual = null;
let recarregarPendente = false;

// Grupos do menu em lista suspensa (abre e fecha). Os grupos abertos ficam guardados neste navegador.
const CHAVE_MENU = 'menu-aberto';
function gruposAbertos() {
  try { return new Set(JSON.parse(localStorage.getItem(CHAVE_MENU) || '["Minhas"]')); } catch { return new Set(['Minhas']); }
}
function guardarAbertos(set) {
  try { localStorage.setItem(CHAVE_MENU, JSON.stringify([...set])); } catch { /* sem armazenamento */ }
}

function montarMenu() {
  const nav = document.getElementById('nav');
  const p = estado.pendencias || {};
  const contagem = (m) => (m.n || []).reduce((s, k) => s + (Number(p[k]) || 0), 0);
  const link = (m) => {
    const n = contagem(m);
    return h`<a href="#/${m.rota}" data-rota="${m.rota}" class="${m.topo ? 'nav-topo' : ''}">${icone(m.icone)}<span class="nav-rotulo">${m.rotulo}</span>${n ? h`<span class="cont ${m.alerta ? 'alerta' : ''}">${n}</span>` : ''}</a>`;
  };
  // Monta as seções: cada grupo com seus itens visíveis; grupos sem itens visíveis somem.
  const secoes = [];
  let atual = null;
  for (const m of MENU) {
    if (m.pe) continue;
    if (m.grupo) { atual = { grupo: m.grupo, ver: m.ver, itens: [] }; secoes.push(atual); continue; }
    if (m.topo) { atual = null; secoes.push({ topo: m }); continue; }
    if (atual) atual.itens.push(m);
  }
  const abertos = gruposAbertos();
  const html = secoes.map((s) => {
    if (s.topo) return (!s.topo.ver || s.topo.ver()) ? link(s.topo) : '';
    if (s.ver && !s.ver()) return '';
    const itens = s.itens.filter((m) => !m.ver || m.ver());
    if (!itens.length) return '';
    const aberto = abertos.has(s.grupo);
    const total = itens.reduce((t, m) => t + contagem(m), 0);
    const idg = `grupo-${normalId(s.grupo)}`;
    return h`<div class="nav-secao">
      <button type="button" class="nav-grupo" data-grupo="${s.grupo}" aria-expanded="${String(aberto)}" aria-controls="${idg}">
        <span>${s.grupo}</span>${total && !aberto ? h`<span class="cont">${total}</span>` : ''}<span class="seta" aria-hidden="true"></span>
      </button>
      <div class="nav-itens" id="${idg}" ${aberto ? '' : seguro('hidden')}>${itens.map(link)}</div>
    </div>`;
  });
  const pe = MENU.filter((m) => m.pe && (!m.ver || m.ver()));
  nav.innerHTML = html.join('') + h`<div class="nav-pe">${pe.map(link)}</div>`;
  marcarAtual();
}
const normalId = (s) => String(s).normalize('NFD').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();

// Clique no nome do grupo abre ou fecha a lista.
document.getElementById('nav').addEventListener('click', (ev) => {
  const bt = ev.target.closest('[data-grupo]');
  if (!bt) return;
  const abertos = gruposAbertos();
  if (abertos.has(bt.dataset.grupo)) abertos.delete(bt.dataset.grupo); else abertos.add(bt.dataset.grupo);
  guardarAbertos(abertos);
  montarMenu();
});

function marcarAtual() {
  const rota = rotaAtual();
  const pai = PAGINAS[rota]?.menu || rota;
  let fechado = null;
  document.querySelectorAll('#nav a').forEach((el) => {
    if (el.dataset.rota === pai) {
      el.setAttribute('aria-current', 'page');
      // A tela aberta sempre mostra o seu grupo aberto.
      const lista = el.closest('.nav-itens');
      if (lista?.hidden) fechado = el.closest('.nav-secao').querySelector('[data-grupo]').dataset.grupo;
    } else el.removeAttribute('aria-current');
  });
  if (fechado) {
    const abertos = gruposAbertos();
    abertos.add(fechado);
    guardarAbertos(abertos);
    montarMenu();
  }
}

// O menu manda: a tela que tem item no menu só abre para quem vê o item. Telas sem item no menu
// (detalhes como pedido, projeto, OM) seguem a regra da própria tela e a do servidor.
function podeAbrir(rota) {
  const pagina = PAGINAS[rota];
  if (!pagina) return false;
  if (pagina.redireciona) return podeAbrir(pagina.redireciona);
  if ((pagina.adm && !estado.usuario.adm) || (pagina.ver && !pagina.ver())) return false;
  const itens = MENU.filter((m) => m.rota && m.rota === (pagina.menu || rota));
  // Um destino pode aparecer em grupos distintos conforme o perfil (ex.: Banco de Horas).
  return !itens.length || itens.some((item) => !item.ver || Boolean(item.ver()));
}

function rotaAtual() {
  const r = location.hash.replace(/^#\/?/, '').split('?')[0];
  return PAGINAS[r] ? r : 'inicio';
}

// Último aviso já visto nesta aba: um aviso novo toca o sino (ou o alarme, se for emergência) e balança o ícone.
let ultimoAvisoVisto = null;
async function atualizarPendencias() {
  try {
    const r = await api('/api/painel');
    estado.pendencias = r.pendencias;
    estado.papeis = r.papeis;
    montarMenu();
    const n = r.pendencias.notificacoes || 0;
    const bol = document.getElementById('sino-n');
    bol.hidden = !n;
    bol.textContent = n > 99 ? '99+' : String(n);
    const ultimo = r.ultimo_aviso;
    if (ultimo && ultimoAvisoVisto !== null && ultimo.id > ultimoAvisoVisto) {
      tocar(/EMERGENCIAL|🚨/.test(ultimo.titulo) ? 'alerta' : 'aviso');
      const sino = document.getElementById('sino');
      sino.classList.remove('balanca');
      void sino.offsetWidth; // reinicia a animação
      sino.classList.add('balanca');
    }
    if (ultimo) ultimoAvisoVisto = Math.max(ultimoAvisoVisto || 0, ultimo.id);
    else if (ultimoAvisoVisto === null) ultimoAvisoVisto = 0;
  } catch { /* tenta de novo no próximo aviso */ }
}

// Números dos cartões (KPIs) "contam" até o valor quando a tela abre. Só anima o que mudou.
const valoresVistos = new Map();
const semMovimento = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function animarNumeros(raiz) {
  if (semMovimento()) return;
  raiz.querySelectorAll('.kpi strong:not([data-contado])').forEach((el) => {
    el.dataset.contado = '1';
    if (el.children.length) return;
    const texto = el.textContent.trim();
    const m = texto.match(/^([^\d-]*)(-?[\d.]+(?:,\d+)?)(.*)$/);
    if (!m) return;
    const chave = `${rotaAtual()}|${el.parentElement.querySelector('span')?.textContent}`;
    if (valoresVistos.get(chave) === texto) return;
    valoresVistos.set(chave, texto);
    const casas = (m[2].split(',')[1] || '').length;
    const alvo = Number(m[2].replace(/\./g, '').replace(',', '.'));
    if (!Number.isFinite(alvo) || alvo === 0) return;
    const ini = performance.now();
    const dur = Math.min(900, 350 + Math.log10(Math.abs(alvo) + 1) * 120);
    const passo = (t) => {
      const k = Math.min(1, (t - ini) / dur);
      const v = alvo * (1 - (1 - k) ** 3);
      el.textContent = `${m[1]}${v.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas })}${m[3]}`;
      if (k < 1) requestAnimationFrame(passo); else el.textContent = texto;
    };
    requestAnimationFrame(passo);
  });
}
new MutationObserver(() => animarNumeros(document.getElementById('conteudo'))).observe(document.getElementById('conteudo'), { childList: true, subtree: true });

// Botão de som (🔊/🔇) no topo: a escolha fica neste navegador.
function montarSom() {
  const bt = document.getElementById('som');
  const atualizar = () => {
    const ligado = somLigado();
    bt.textContent = ligado ? '🔊' : '🔇';
    bt.title = ligado ? 'Sons ligados: clique para desligar' : 'Sons desligados: clique para ligar';
    bt.setAttribute('aria-pressed', String(ligado));
  };
  bt.addEventListener('click', () => { ligarSom(!somLigado()); atualizar(); tocar('ok'); });
  atualizar();
}

let tPend;
const atualizarPendenciasLogo = () => { clearTimeout(tPend); tPend = setTimeout(atualizarPendencias, 400); };

async function navegar() {
  const rota = rotaAtual();
  const pagina = PAGINAS[rota];
  marcarAtual();
  fecharMenu();
  document.getElementById('resultados-busca').hidden = true;

  // Endereço antigo de uma tela que foi juntada a outra: vai para a tela única (mantém os parâmetros).
  if (pagina.redireciona) {
    const q = new URLSearchParams(location.hash.split('?')[1] || '');
    new URLSearchParams(pagina.parametros || '').forEach((v, k) => { if (!q.has(k)) q.set(k, v); });
    location.replace(`#/${pagina.redireciona}${q.toString() ? `?${q}` : ''}`);
    return;
  }
  const main = document.getElementById('conteudo');
  if (!podeAbrir(rota)) {
    main.innerHTML = h`<div class="cabecalho"><div><h1>Sem acesso</h1><p>Esta tela não está liberada para você. Se precisar dela, fale com o administrador.</p></div></div>`.toString();
    paginaAtual = null;
    return;
  }
  const caixa = document.createElement('div');
  caixa.className = 'pagina';
  main.replaceChildren(caixa);
  caixa.innerHTML = '<div class="esqueleto"><span></span><span></span><span></span></div>';
  document.title = `${pagina.titulo} · Innomaker`;
  const visita = { rota, entidades: pagina.entidades || [], recarregar: null };
  paginaAtual = visita;
  try {
    const ctl = await pagina.montar(caixa, new URLSearchParams(location.hash.split('?')[1] || ''));
    if (paginaAtual === visita) paginaAtual.recarregar = ctl?.recarregar || null;
  } catch (e) {
    caixa.innerHTML = h`<div class="cabecalho"><div><h1>${pagina.titulo}</h1><p>${e.message}</p></div></div>`.toString();
  }
  if (paginaAtual === visita) {
    const titulo = caixa.querySelector('h1');
    titulo?.setAttribute('tabindex', '-1');
    titulo?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
}

function recarregarSePossivel() {
  if (!paginaAtual?.recarregar) return;
  if (estado.dialogosAbertos > 0 || temEdicaoPendente(document.getElementById('conteudo'))) {
    recarregarPendente = true;
    return;
  }
  recarregarPendente = false;
  Promise.resolve(paginaAtual.recarregar()).catch(() => {});
}

function conectarTempoReal() {
  if (typeof window.io !== 'function') return;
  const sinal = document.getElementById('conexao');
  const socket = window.io({ transports: ['websocket', 'polling'] });
  let tRec;
  let conectou = false;
  socket.on('connect', () => {
    sinal.classList.add('ok'); sinal.title = 'Atualização em tempo real ligada';
    if (conectou) { limparCache(); atualizarPendenciasLogo(); recarregarSePossivel(); }
    conectou = true;
  });
  socket.on('disconnect', () => { sinal.classList.remove('ok'); sinal.title = 'Reconectando…'; });
  socket.on('mudou', (ev) => {
    limparCache();
    atualizarPendenciasLogo();
    if (paginaAtual?.entidades.includes(ev.entidade)) {
      clearTimeout(tRec);
      tRec = setTimeout(recarregarSePossivel, 250);
    }
  });
  socket.on('notificacao', atualizarPendenciasLogo);
}

// ---------- Menu no celular ----------
function fecharMenu() {
  document.getElementById('lateral').classList.remove('aberta');
  document.getElementById('cortina').hidden = true;
  document.getElementById('abrir-menu').setAttribute('aria-expanded', 'false');
}

// ---------- Busca única ----------
function montarBusca() {
  const campo = document.getElementById('busca-global');
  const caixa = document.getElementById('resultados-busca');
  let t;
  let ultimo = '';
  campo.addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(async () => {
      const q = campo.value.trim();
      ultimo = q;
      if (q.length < 2) { caixa.hidden = true; return; }
      try {
        const r = await api(`/api/busca?q=${encodeURIComponent(q)}`);
        if (q !== ultimo) return;
        caixa.innerHTML = (r.length
          ? h`${r.map((x) => h`<a href="#/${x.link}"><span class="tipo">${x.tipo}</span><strong>${x.titulo}</strong><span class="sub">${x.sub}</span></a>`)}`
          : h`<p class="vazio">Nada encontrado para “${q}”.</p>`).toString();
        caixa.hidden = false;
      } catch (e) { avisar(e.message, 'erro'); }
    }, 220);
  });
  campo.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') { caixa.hidden = true; campo.blur(); }
    if (ev.key === 'Enter') caixa.querySelector('a')?.click();
  });
  caixa.addEventListener('click', () => { caixa.hidden = true; campo.value = ''; });
  document.addEventListener('click', (ev) => { if (!ev.target.closest('.busca-global')) caixa.hidden = true; });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) { ev.preventDefault(); campo.focus(); }
  });
}

// ---------- Sino ----------
function montarSino() {
  const bt = document.getElementById('sino');
  const lista = document.getElementById('avisos-lista');
  bt.addEventListener('click', async () => {
    if (!lista.hidden) { lista.hidden = true; bt.setAttribute('aria-expanded', 'false'); return; }
    lista.innerHTML = '<p class="carregando">Carregando…</p>';
    lista.hidden = false;
    bt.setAttribute('aria-expanded', 'true');
    try {
      const itens = await api('/api/notificacoes');
      lista.innerHTML = (itens.length
        ? h`<div class="avisos-topo"><strong>Avisos</strong></div>${itens.map((n) => h`<a href="#/${n.link || 'inicio'}" class="${n.lida ? '' : 'nova'}">
            <strong>${n.titulo}</strong>${n.texto ? h`<span>${n.texto}</span>` : ''}<small>${dataHora(n.criado_em)}</small></a>`)}`
        : h`<p class="vazio">Nenhum aviso.</p>`).toString();
      if (itens.some((n) => !n.lida)) {
        await api('/api/notificacoes/lidas', { metodo: 'POST', dados: {} });
        atualizarPendenciasLogo();
      }
    } catch (e) { lista.textContent = e.message; }
  });
  lista.addEventListener('click', (ev) => { if (ev.target.closest('a')) { lista.hidden = true; bt.setAttribute('aria-expanded', 'false'); } });
  document.addEventListener('click', (ev) => {
    if (!ev.target.closest('.sino-caixa')) { lista.hidden = true; bt.setAttribute('aria-expanded', 'false'); }
  });
}

// ---------- Tema ----------
function montarTema() {
  document.getElementById('tema').addEventListener('click', () => {
    const escuroAgora = document.documentElement.dataset.theme
      ? document.documentElement.dataset.theme === 'dark'
      : matchMedia('(prefers-color-scheme: dark)').matches;
    const novo = escuroAgora ? 'light' : 'dark';
    document.documentElement.dataset.theme = novo;
    window.aplicarIcone?.();
    try { localStorage.setItem('tema', novo === 'light' ? 'claro' : 'escuro'); } catch { /* sem armazenamento */ }
  });
}

async function montarModoTeste() {
  const faixa = document.getElementById('faixa-teste');
  const sel = document.getElementById('pessoa-teste');
  faixa.hidden = false;
  const pessoas = await api('/api/dev/pessoas');
  sel.innerHTML = pessoas.map((p) => h`<option value="${p.email}" ${p.email === estado.usuario?.email ? 'selected' : ''}>${p.nome} — ${p.permissoes.map(nomeArea).join(', ') || 'sem áreas'}${p.ativo ? '' : ' (desativado)'}</option>`).join('');
  sel.addEventListener('change', async () => {
    await api('/api/dev/entrar', { metodo: 'POST', dados: { email: sel.value } });
    location.reload();
  });
}

async function iniciar() {
  document.getElementById('abrir-menu').addEventListener('click', (e) => {
    const lat = document.getElementById('lateral');
    lat.classList.toggle('aberta');
    document.getElementById('cortina').hidden = !lat.classList.contains('aberta');
    e.currentTarget.setAttribute('aria-expanded', String(lat.classList.contains('aberta')));
  });
  document.getElementById('cortina').addEventListener('click', fecharMenu);
  document.addEventListener('dialogo-fechado', () => { if (recarregarPendente) recarregarSePossivel(); });
  document.addEventListener('recarregar-pagina', () => { recarregarPendente = true; });
  document.addEventListener('pendencias', atualizarPendenciasLogo);
  // Volta do login (ex.: QR do item lido no celular): abre a tela que a pessoa tinha aberto.
  const volta = destinoDaVolta(location.search);
  if (volta) history.replaceState(null, '', `${location.pathname}#${volta}`);

  let me;
  try {
    me = await api('/api/me');
  } catch (e) {
    // Em modo de teste, pode faltar escolher a pessoa.
    try {
      const pessoas = await api('/api/dev/pessoas');
      if (pessoas.length) {
        await api('/api/dev/entrar', { metodo: 'POST', dados: { email: pessoas[0].email } });
        location.reload();
        return;
      }
    } catch { /* não é modo de teste */ }
    document.getElementById('conteudo').innerHTML = `<div class="cabecalho"><div><h1>Não foi possível entrar</h1><p>${esc(e.message)}</p></div></div>`;
    return;
  }
  estado.usuario = me.usuario;
  estado.areas = me.areas;
  estado.modoTeste = me.modoTeste;
  estado.urlBase = me.urlBase;
  estado.podeAbrir = podeAbrir;
  document.getElementById('pessoa').innerHTML = h`<strong>${me.usuario.nome}</strong><span>${me.usuario.email}</span>`.toString();
  if (me.modoTeste) montarModoTeste().catch((e) => avisar(e.message, 'erro'));
  montarBusca();
  montarSino();
  montarTema();
  montarSom();
  await atualizarPendencias();
  window.addEventListener('hashchange', navegar);
  await navegar();
  conectarTempoReal();
  instalarRetomada({ janela: window, documento: document, atualizar: async () => {
    limparCache();
    await atualizarPendencias();
    recarregarSePossivel();
  } });
}

iniciar();
