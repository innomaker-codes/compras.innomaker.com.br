// Calendário › Agenda (17/12/2026), no modelo da "Innomaker Agenda" antiga: do mês atual em diante, por ano, cada
// mês com o calendário pequeno e a lista; o período letivo em faixa, as férias coletivas em cartão (início,
// término e retorno), pesquisa, categorias e "Adicionar ao Google Agenda". Feriados, eventos da empresa e
// aniversários dos funcionários ativos (dia e mês, com a foto da ficha). O ADM e o RH alteram por aqui também.
import { api, h, normal } from '../ui.js';
import { abrirItem } from './calendario-edicao.js';

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const SEMANA = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const DIAS = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
const somar = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const diaSemana = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay();
const dia = (iso) => iso.slice(8, 10);
const mesNome = (iso) => MESES[Number(iso.slice(5, 7)) - 1];
const longa = (iso) => `${SEMANA[diaSemana(iso)]}, ${Number(dia(iso))} de ${mesNome(iso)} de ${iso.slice(0, 4)}`;
const br = (iso) => iso.split('-').reverse().join('/');
const ehLetivo = (x) => normal(`${x.cat} ${x.titulo}`).includes('letivo');
const ehFerias = (x) => normal(x.cat).includes('ferias');

// Link do Google Agenda (dia inteiro: a data final é o dia seguinte, como o Google pede).
function linkGoogle(x) {
  const d = (iso) => iso.replaceAll('-', '');
  const datas = x.hora_inicio
    ? `${d(x.data)}T${x.hora_inicio.replace(':', '')}00/${d(x.data)}T${(x.hora_fim || x.hora_inicio).replace(':', '')}00`
    : `${d(x.data)}/${d(somar(x.fim, 1))}`;
  const detalhes = [x.desc, x.retorno ? `Retorno: ${longa(x.retorno)}` : ''].filter(Boolean).join('\n');
  const p = new URLSearchParams({ action: 'TEMPLATE', text: x.kind === 'aniversario' ? `Aniversário de ${x.titulo}` : x.titulo, dates: datas, details: detalhes, ctz: 'America/Sao_Paulo' });
  return `https://calendar.google.com/calendar/render?${p}`;
}
const botaoGoogle = (x) => h`<a class="ag-gcal" href="${linkGoogle(x)}" target="_blank" rel="noopener" title="Adicionar ao Google Agenda" aria-label="Adicionar ao Google Agenda">
  <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M12 13v5M9.5 15.5h5"/></svg></a>`;

// Itens da Agenda a partir do que o servidor manda.
function montarItens(d) {
  const itens = [];
  for (const f of d.feriados) itens.push({ kind: 'feriado', cat: 'Feriado', titulo: f.nome, data: f.data, fim: f.data, desc: f.observacao, feriado: f, abona: true });
  for (const e of d.eventos) {
    itens.push({
      kind: 'evento', cat: e.tipo_nome, titulo: e.titulo, data: e.data, fim: e.data_fim, hora_inicio: e.hora_inicio, hora_fim: e.hora_fim,
      desc: [e.descricao, e.pessoa_nome ? `só ${e.pessoa_nome}` : ''].filter(Boolean).join(' · '), abona: e.abona,local:e.local,retorno:e.retorno,
      evento: { id: e.id, titulo: e.titulo, tipo_id: e.tipo_id, usuario_id: e.usuario_id, data: e.data, data_fim: e.data_fim, hora_inicio: e.hora_inicio, hora_fim: e.hora_fim, descricao: e.descricao,local:e.local,retorno:e.retorno, versao: e.versao },
    });
  }
  // Aniversários: um por ano dentro do período (29/02 cai em 28/02 nos anos sem o dia).
  for (let ano = Number(d.de.slice(0, 4)); ano <= Number(d.ate.slice(0, 4)); ano++) {
    for (const a of d.aniversarios) {
      let data = `${ano}-${a.dia}`;
      if (a.dia === '02-29' && new Date(Date.UTC(ano, 1, 29)).getUTCMonth() !== 1) data = `${ano}-02-28`;
      if (data >= d.de && data <= d.ate) itens.push({ kind: 'aniversario', cat: 'Aniversário', titulo: a.nome, data, fim: data, usuario_id: a.usuario_id, foto: a.foto });
    }
  }
  // Retorno das férias coletivas: o próximo dia útil (sem sábado, domingo e feriado).
  const folgas = new Set(d.feriados.map((f) => f.data));
  for (const x of itens) {
    if (!ehFerias(x) || x.retorno) continue;
    let r = somar(x.fim, 1);
    while ([0, 6].includes(diaSemana(r)) || folgas.has(r)) r = somar(r, 1);
    x.retorno = r;
  }
  return itens.sort((a, b) => a.data.localeCompare(b.data) || (a.hora_inicio || '').localeCompare(b.hora_inicio || ''));
}

// Cor do dia no calendário pequeno: aniversário, trabalho, reunião ou evento (como na agenda antiga).
function classeDia(lista) {
  if (!lista.length) return '';
  const tem = (t) => lista.some((x) => normal(x.cat).includes(t));
  if (lista.some((x) => x.kind === 'aniversario') || tem('aniversario')) return 'ag-aniv';
  if (tem('trabalho')) return 'ag-trab';
  if (tem('reuniao')) return 'ag-reuniao';
  return 'ag-evento';
}

function miniCalendario(ano, mes, itens, hoje) {
  const primeiro = `${ano}-${String(mes).padStart(2, '0')}-01`;
  const ultimo = new Date(Date.UTC(ano, mes, 0)).toISOString().slice(0, 10);
  const vazios = diaSemana(primeiro);
  const dias = [];
  for (let d = primeiro; d <= ultimo; d = somar(d, 1)) dias.push(d);
  const fds = (i) => (i === 0 ? 'ag-dom' : i === 6 ? 'ag-sab' : '');
  return h`<div class="ag-mini" aria-hidden="true"><div class="ag-mini-topo">${MESES[mes - 1]}</div><div class="ag-mini-grade">
    ${DIAS.map((x, i) => h`<div class="ag-mini-sem ${fds(i)}">${x}</div>`)}
    ${Array.from({ length: vazios }, (_, i) => h`<div class="ag-mini-dia ${fds(i)}"></div>`)}
    ${dias.map((d) => h`<div class="ag-mini-dia ${classeDia(itens.filter((x) => x.data <= d && x.fim >= d))} ${fds(diaSemana(d))} ${d === hoje ? 'ag-hoje' : ''}"><span>${Number(dia(d))}</span></div>`)}
  </div></div>`;
}

function linha(x, editar) {
  const desc = x.desc ? h` <span class="ag-desc">(${x.desc})</span>` : '';
  const alterar = editar && x.kind !== 'aniversario' ? h`<button type="button" class="btn btn-pequeno ag-alterar" data-ag-item="${x.idx}">Alterar</button>` : '';
  if (x.kind === 'aniversario') {
    const foto = x.foto ? h`<img class="ag-foto" src="/api/calendario/aniversarios/${x.usuario_id}/foto" alt="" loading="lazy">` : h`<span class="ag-foto ag-bolo" aria-hidden="true">🎂</span>`;
    return h`<div class="ag-linha" data-ag-abrir="${x.idx}">${botaoGoogle(x)}${foto}<div role="button" tabindex="0" data-ag-item="${x.idx}"><strong>${Number(dia(x.data))} de ${mesNome(x.data)}, ${SEMANA[diaSemana(x.data)]}</strong> - Aniversário de <strong>${x.titulo}</strong></div></div>`;
  }
  const chip = h`<span class="ag-chip">${x.cat}</span>`;
  if (x.fim !== x.data) {
    const mesmoMes = x.data.slice(0, 7) === x.fim.slice(0, 7);
    const per = mesmoMes ? `${dia(x.data)} a ${dia(x.fim)} de ${mesNome(x.fim)}` : `${dia(x.data)} de ${mesNome(x.data)} a ${dia(x.fim)} de ${mesNome(x.fim)}`;
    const texto = normal(x.cat).includes('trabalho')
      ? h`<strong>${per}</strong> - <strong>${x.titulo}</strong>${desc}`
      : h`<strong>${x.titulo}</strong>: <strong>${per}</strong>${x.abona ? h` <strong>(dia de folga)</strong>` : ''}${desc}`;
    return h`<div class="ag-linha" data-ag-abrir="${x.idx}">${botaoGoogle(x)}<div role="button" tabindex="0" data-ag-item="${x.idx}">${texto} ${chip}</div>${alterar}</div>`;
  }
  const hora = x.hora_inicio ? ` (${x.hora_inicio}${x.hora_fim ? ` – ${x.hora_fim}` : ''})` : '';
  return h`<div class="ag-linha" data-ag-abrir="${x.idx}">${botaoGoogle(x)}<div role="button" tabindex="0" data-ag-item="${x.idx}"><strong>${Number(dia(x.data))} de ${mesNome(x.data)}, ${SEMANA[diaSemana(x.data)]}</strong> - <strong>${x.titulo}</strong>${hora}${desc} ${chip}</div>${alterar}</div>`;
}

const faixaLetivo = (x) => h`<div class="ag-letivo" data-ag-abrir="${x.idx}"><h4 role="button" tabindex="0" data-ag-item="${x.idx}">${x.titulo}</h4><p>${x.desc || 'Período letivo'}: ${br(x.data)} a ${br(x.fim)}</p></div>`;

const cartaoFerias = (x, editar) => h`<div class="ag-ferias" data-ag-abrir="${x.idx}"><div class="ag-ferias-topo"><h3 role="button" tabindex="0" data-ag-item="${x.idx}">☀️ ${x.titulo} ☀️</h3></div><div class="ag-ferias-corpo">
  <div class="ag-ferias-item"><strong>Início:</strong> ${longa(x.data)}</div>
  <div class="ag-ferias-item"><strong>Término:</strong> ${longa(x.fim)}</div>
  <div class="ag-ferias-item"><strong>Retorno:</strong> ${longa(x.retorno)}</div>
  <div class="ag-ferias-acoes"><a class="btn btn-principal" href="${linkGoogle(x)}" target="_blank" rel="noopener">Adicionar ao Google Agenda</a>
    ${editar ? h`<button type="button" class="btn" data-ag-item="${x.idx}">Alterar</button>` : ''}</div></div></div>`;

export async function montarAgenda(el, { aoMudar } = {}) {
  let dados = null;
  let itens = [];
  const f = { busca: '', cat: '' };
  el.innerHTML = h`<div class="ag"><aside class="ag-lado"><div class="ag-caixa">
      <label class="ag-rotulo" for="ag-busca">Pesquisar</label><input type="search" id="ag-busca" data-ag-busca placeholder="Título...">
      <span class="ag-rotulo">Categorias</span><div class="ag-cats" data-ag-cats></div>
      <button type="button" class="btn-link" data-ag-limpar>Limpar filtros</button></div></aside>
    <div class="ag-conteudo" data-ag-conteudo><p class="carregando">Carregando…</p></div></div>`.toString();
  const conteudo = el.querySelector('[data-ag-conteudo]');

  const desenhar = () => {
    const cats = [...new Set(itens.map((x) => x.cat))].sort((a, b) => (a === 'Feriado' ? -1 : b === 'Feriado' ? 1 : a === 'Aniversário' ? 1 : b === 'Aniversário' ? -1 : a.localeCompare(b, 'pt-BR')));
    el.querySelector('[data-ag-cats]').innerHTML = h`${cats.map((c) => h`<button type="button" class="ag-cat" data-ag-cat="${c}" aria-pressed="${String(f.cat === c)}">${c}</button>`)}`.toString();
    const b = normal(f.busca);
    const vis = itens.filter((x) => (!b || normal(x.titulo).includes(b)) && (!f.cat || x.cat === f.cat));
    if (!vis.length) {
      conteudo.innerHTML = h`<div class="ag-vazio"><strong>Nada na agenda</strong><p>Tente limpar os filtros.</p></div>`.toString();
      return;
    }
    const editar = dados.pode_propor;
    const blocos = [];
    const feriasMostradas = new Set();
    const periodosMostrados = new Set();
    let anoAtual = null;
    for (let m = dados.de.slice(0, 7); m <= dados.ate.slice(0, 7); m = somar(`${m}-28`, 7).slice(0, 7)) {
      const ini = `${m}-01`;
      const [ano, mes] = m.split('-').map(Number);
      const fim = new Date(Date.UTC(ano, mes, 0)).toISOString().slice(0, 10);
      const doMes = vis.filter((x) => x.data <= fim && x.fim >= ini);
      if (!doMes.length) continue;
      if (ano !== anoAtual) { anoAtual = ano; blocos.push(h`<div class="ag-ano"><h2>${ano}</h2></div>`); }
      const letivos = doMes.filter(ehLetivo);
      const ferias = doMes.filter((x) => ehFerias(x) && !ehLetivo(x) && !feriasMostradas.has(x));
      ferias.forEach((x) => feriasMostradas.add(x));
      // Período na lista: uma vez só, no primeiro mês mostrado em que ele aparece.
      const linhas = doMes.filter((x) => !ehLetivo(x) && !ehFerias(x) && (x.fim === x.data || !periodosMostrados.has(x)));
      linhas.forEach((x) => { if (x.fim !== x.data) periodosMostrados.add(x); });
      blocos.push(h`<section class="ag-mes">
        ${letivos.map(faixaLetivo)}
        <div class="ag-mes-linha">${miniCalendario(ano, mes, doMes.filter((x) => !ehLetivo(x)), dados.hoje)}
          <div class="ag-mes-lista"><h3 class="ag-mes-titulo">${MESES[mes - 1]}</h3>
            ${linhas.length ? linhas.map((x) => linha(x, editar)) : h`<div class="ag-linha ag-sem">Sem eventos detalhados neste mês.</div>`}</div></div>
        ${ferias.map((x) => cartaoFerias(x, editar))}
      </section>`);
    }
    conteudo.innerHTML = h`${blocos}`.toString();
  };

  const carregar = async () => {
    dados = await api('/api/calendario/agenda');
    itens = montarItens(dados).map((x, idx) => ({ ...x, idx }));
    desenhar();
  };

  el.addEventListener('input', (ev) => { if (ev.target.matches('[data-ag-busca]')) { f.busca = ev.target.value; desenhar(); } });
  el.addEventListener('click', (ev) => {
    const cat = ev.target.closest('[data-ag-cat]');
    if (cat) { f.cat = f.cat === cat.dataset.agCat ? '' : cat.dataset.agCat; desenhar(); return; }
    if (ev.target.closest('[data-ag-limpar]')) { f.busca = ''; f.cat = ''; el.querySelector('[data-ag-busca]').value = ''; desenhar(); return; }
    if (ev.target.closest('a')) return;
    const item = ev.target.closest('[data-ag-item],[data-ag-abrir]');
    if (item) {
      const x = itens[Number(item.dataset.agItem ?? item.dataset.agAbrir)];
      if (x) abrirItem({ titulo:x.titulo,data:x.data,inicio:x.data,fim:x.fim,descricao:x.desc,local:x.local,retorno:x.retorno,hora_inicio:x.hora_inicio,hora_fim:x.hora_fim,
        feriado: dados.pode_propor ? x.feriado || null : null, evento: dados.pode_propor ? x.evento || null : null, sub: x.cat }, aoMudar);
    }
  });
  el.addEventListener('keydown',ev=>{if(['Enter',' '].includes(ev.key)&&ev.target.matches('[role="button"][data-ag-item]')){ev.preventDefault();ev.target.click();}});
  await carregar();
  return { recarregar: carregar };
}

