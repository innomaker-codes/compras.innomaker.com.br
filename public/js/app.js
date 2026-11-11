// Início da aplicação: carrega quem está logado, monta o menu, navega entre telas
// e mantém a conexão de tempo real.
import { estado, api, h, esc, avisar, nomeArea } from './ui.js';
import { PAGINAS } from './paginas.js';

const MENU = [
  { tipo: 'link', rota: 'inicio', rotulo: 'Início' },
  { tipo: 'grupo', rotulo: 'Módulos' },
  { tipo: 'futuro', rotulo: 'Lista de Materiais', fase: 'Fase 2' },
  { tipo: 'futuro', rotulo: 'Compras', fase: 'Fase 3' },
  { tipo: 'futuro', rotulo: 'Financeiro', fase: 'Fase 4' },
  { tipo: 'futuro', rotulo: 'Estoque', fase: 'Fase 5' },
  { tipo: 'grupo', rotulo: 'Cadastros' },
  { tipo: 'link', rota: 'centros', rotulo: 'Centros de custo' },
  { tipo: 'link', rota: 'fornecedores', rotulo: 'Fornecedores' },
  { tipo: 'link', rota: 'locais', rotulo: 'Locais de estoque' },
  { tipo: 'link', rota: 'listas', rotulo: 'Listas' },
  { tipo: 'grupo', rotulo: 'Administração', adm: true },
  { tipo: 'link', rota: 'acessos', rotulo: 'Acessos', adm: true },
  { tipo: 'link', rota: 'configuracoes', rotulo: 'Configurações', adm: true },
  { tipo: 'link', rota: 'auditoria', rotulo: 'Auditoria', adm: true },
];

let paginaAtual = null;
let recarregarPendente = false;

function montarMenu() {
  const nav = document.getElementById('nav');
  const adm = estado.usuario.adm;
  nav.innerHTML = MENU.filter((m) => !m.adm || adm).map((m) => {
    if (m.tipo === 'grupo') return h`<div class="nav-grupo">${m.rotulo}</div>`;
    if (m.tipo === 'futuro') return h`<span class="nav-futuro" title="Em construção">${m.rotulo}<span class="fase">${m.fase}</span></span>`;
    return h`<a href="#/${m.rota}" data-rota="${m.rota}">${m.rotulo}</a>`;
  }).join('');
}

function rotaAtual() {
  const r = location.hash.replace(/^#\/?/, '').split('?')[0];
  return PAGINAS[r] ? r : 'inicio';
}

async function navegar() {
  const rota = rotaAtual();
  const pagina = PAGINAS[rota];
  document.querySelectorAll('#nav a').forEach((a) => {
    if (a.dataset.rota === rota) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  document.getElementById('lateral').classList.remove('aberta');
  document.getElementById('abrir-menu').setAttribute('aria-expanded', 'false');

  const main = document.getElementById('conteudo');
  if (pagina.adm && !estado.usuario.adm) {
    main.innerHTML = h`<div class="cabecalho"><div><h1>Sem acesso</h1><p>Esta tela é só para administradores.</p></div></div>`.toString();
    paginaAtual = null;
    return;
  }
  const caixa = document.createElement('div');
  main.replaceChildren(caixa);
  document.title = `${pagina.titulo} · Innomaker`;
  paginaAtual = { rota, entidades: pagina.entidades || [], recarregar: null };
  try {
    const ctl = await pagina.montar(caixa);
    if (paginaAtual?.rota === rota) paginaAtual.recarregar = ctl?.recarregar || null;
  } catch (e) {
    caixa.innerHTML = h`<div class="cabecalho"><div><h1>${pagina.titulo}</h1><p>${e.message}</p></div></div>`.toString();
  }
  caixa.querySelector('h1')?.setAttribute('tabindex', '-1');
}

function recarregarSePossivel() {
  if (!paginaAtual?.recarregar) return;
  if (estado.dialogosAbertos > 0) {
    recarregarPendente = true;
    return;
  }
  recarregarPendente = false;
  paginaAtual.recarregar();
}

function conectarTempoReal() {
  if (typeof window.io !== 'function') return;
  const sinal = document.getElementById('conexao');
  const socket = window.io({ transports: ['websocket', 'polling'] });
  socket.on('connect', () => { sinal.classList.add('ok'); sinal.title = 'Atualização em tempo real ligada'; });
  socket.on('disconnect', () => { sinal.classList.remove('ok'); sinal.title = 'Reconectando…'; });
  socket.on('mudou', (ev) => {
    if (paginaAtual?.entidades.includes(ev.entidade)) recarregarSePossivel();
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
    e.currentTarget.setAttribute('aria-expanded', String(lat.classList.contains('aberta')));
  });
  document.addEventListener('dialogo-fechado', () => { if (recarregarPendente) recarregarSePossivel(); });
  document.addEventListener('recarregar-pagina', () => { recarregarPendente = true; });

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
  montarMenu();
  window.addEventListener('hashchange', navegar);
  await navegar();
  conectarTempoReal();
}

iniciar();
