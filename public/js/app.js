// Início da aplicação: carrega quem está logado, monta o menu, navega entre telas,
// mantém a conexão de tempo real, a busca única e o sino de avisos.
import { estado, api, h, esc, avisar, nomeArea, pode, dataHora, limparCache } from './ui.js';
import { PAGINAS } from './paginas.js';

// ver(): quem vê o item. n: chave da contagem de pendências mostrada ao lado.
const MENU = [
  { rota: 'inicio', rotulo: 'Início' },
  { grupo: 'Lista de Materiais' },
  { rota: 'projetos', rotulo: 'Projetos' },
  { grupo: 'Compras' },
  { rota: 'solicitar', rotulo: 'Nova solicitação', ver: () => pode('solicitacao') },
  { rota: 'aprovacoes', rotulo: 'Aprovações', ver: () => estado.papeis.aprova, n: ['aprovacoes'] },
  { rota: 'minhas', rotulo: 'Minhas solicitações', ver: () => pode('minhas', 'solicitacao'), n: ['correcoes'] },
  { rota: 'inspecoes', rotulo: 'Inspeções', ver: () => pode('suprimentos', 'estoque') || estado.pendencias.inspecoes > 0, n: ['inspecoes'] },
  { rota: 'cotacoes', rotulo: 'Cotações', ver: () => pode('suprimentos'), n: ['para_cotar'] },
  { rota: 'comprar', rotulo: 'Comprar', ver: () => pode('suprimentos'), n: ['comprar'] },
  { rota: 'acompanhamento', rotulo: 'Acompanhamento', ver: () => pode('suprimentos', 'consulta'), n: ['atrasadas'], alerta: true },
  { rota: 'calendario', rotulo: 'Calendário', ver: () => pode('suprimentos', 'consulta') },
  { rota: 'consulta', rotulo: 'Consulta', ver: () => pode('consulta', 'suprimentos', 'financeiro') },
  { grupo: 'Financeiro' },
  { rota: 'pagamentos', rotulo: 'Pagamentos', ver: () => pode('financeiro'), n: ['a_pagar'] },
  { rota: 'reembolsos', rotulo: 'Reembolsos', n: ['reembolsos_aprovar', 'reembolsos_pagar'] },
  { rota: 'vouchers', rotulo: 'Vouchers', ver: () => pode('financeiro') },
  { grupo: 'Estoque' },
  { rota: 'estoque', rotulo: 'Itens em estoque', ver: () => pode('estoque', 'suprimentos', 'consulta') },
  { rota: 'etiquetas', rotulo: 'Etiquetas', ver: () => pode('estoque') },
  { grupo: 'Cadastros' },
  { rota: 'centros', rotulo: 'Centros de custo' },
  { rota: 'fornecedores', rotulo: 'Fornecedores' },
  { rota: 'locais', rotulo: 'Locais de estoque' },
  { rota: 'listas', rotulo: 'Categorias e unidades' },
  { grupo: 'Administração', ver: () => estado.usuario.adm },
  { rota: 'indicadores', rotulo: 'Indicadores', ver: () => estado.usuario.adm },
  { rota: 'acessos', rotulo: 'Acessos', ver: () => estado.usuario.adm },
  { rota: 'configuracoes', rotulo: 'Configurações', ver: () => estado.usuario.adm },
  { rota: 'emails', rotulo: 'E-mails', ver: () => estado.usuario.adm, n: ['emails_erro'], alerta: true },
  { rota: 'auditoria', rotulo: 'Auditoria', ver: () => estado.usuario.adm },
  { grupo: 'Ajuda' },
  { rota: 'manual', rotulo: 'Como usar' },
];

let paginaAtual = null;
let recarregarPendente = false;

function montarMenu() {
  const nav = document.getElementById('nav');
  const p = estado.pendencias || {};
  // Esconde grupos sem nenhum item visível.
  const visiveis = MENU.filter((m) => !m.ver || m.ver());
  const html = [];
  visiveis.forEach((m, i) => {
    if (m.grupo) {
      const prox = visiveis[i + 1];
      if (!prox || prox.grupo) return;
      html.push(h`<div class="nav-grupo">${m.grupo}</div>`);
      return;
    }
    const n = (m.n || []).reduce((s, k) => s + (Number(p[k]) || 0), 0);
    html.push(h`<a href="#/${m.rota}" data-rota="${m.rota}">${m.rotulo}${n ? h`<span class="cont ${m.alerta ? 'alerta' : ''}">${n}</span>` : ''}</a>`);
  });
  nav.innerHTML = html.join('');
  marcarAtual();
}

function marcarAtual() {
  const rota = rotaAtual();
  const pai = PAGINAS[rota]?.menu || rota;
  document.querySelectorAll('#nav a').forEach((a) => {
    if (a.dataset.rota === pai) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}

function rotaAtual() {
  const r = location.hash.replace(/^#\/?/, '').split('?')[0];
  return PAGINAS[r] ? r : 'inicio';
}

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
  } catch { /* tenta de novo no próximo aviso */ }
}

let tPend;
const atualizarPendenciasLogo = () => { clearTimeout(tPend); tPend = setTimeout(atualizarPendencias, 400); };

async function navegar() {
  const rota = rotaAtual();
  const pagina = PAGINAS[rota];
  marcarAtual();
  fecharMenu();
  document.getElementById('resultados-busca').hidden = true;

  const main = document.getElementById('conteudo');
  if ((pagina.adm && !estado.usuario.adm) || (pagina.ver && !pagina.ver())) {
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
  if (estado.dialogosAbertos > 0) {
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
  socket.on('connect', () => { sinal.classList.add('ok'); sinal.title = 'Atualização em tempo real ligada'; });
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
  document.getElementById('pessoa').innerHTML = h`<strong>${me.usuario.nome}</strong><span>${me.usuario.email}</span>`.toString();
  if (me.modoTeste) montarModoTeste().catch((e) => avisar(e.message, 'erro'));
  montarBusca();
  montarSino();
  montarTema();
  await atualizarPendencias();
  window.addEventListener('hashchange', navegar);
  await navegar();
  conectarTempoReal();
}

iniciar();
