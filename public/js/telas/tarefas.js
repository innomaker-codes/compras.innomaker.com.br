// Tarefas (decisões de 09/12/2026): a aba de cada pessoa com as tarefas do cronograma dos projetos e as
// avulsas. Servidor em src/routes/tarefas.js; regras em src/lib/tarefas.js.
//  - Comigo: o que recebi. Começo, anoto (só eu e quem confere vemos), converso com quem confere e concluo.
//  - Para conferir: o que concluíram e espera a minha conferência (confiro ou devolvo com o motivo).
//  - Que passei: as avulsas que passei e as do cronograma que criei para outra pessoa.
//  - Concluídas: o histórico.
// Gerente, Gestor ou Diretor de alguma área ou projeto, e o ADM, passam tarefas avulsas ("Nova tarefa").
// Desde 15/12/2026 (estudo de quadros e calendários de código aberto):
//  - Tarefa pessoal: qualquer pessoa cria para si ("Nova tarefa" sem "Para quem", ou a linha rápida no
//    "A fazer"). Só a dona vê (nem o ADM); não tem conversa nem conferência.
//  - Filtros (busca, área ou projeto, prazo, pessoa), prazo por extenso, ponto de mensagem nova, modo
//    compacto, checklist com progresso no cartão e a visão "Semana" (atrasadas, hoje, amanhã…).
//  - Calendário com o EventCalendar (telas/calendario.js): clicar abre a tarefa, clicar no dia cria uma.
import {
  api, h, avisar, formulario, confirmar, painel, tabela, acoes, cabecalho, abas, dataBR, dataHora, opcoesPessoas, opcoesCentros, estado, pode,
  normal, hojeISO,
} from '../ui.js';
import { pedir, clicar } from './engenharia.js';
import { inspecionar } from './compras.js';
import { calendarioGeral } from './calendario.js';
import { planilhaHoras } from './planilha-horas.js';

const SITUACAO = { A_FAZER: ['A fazer', 'off'], FAZENDO: ['Fazendo', 'azul'], FEITO: ['Feita', ''], CANCELADA: ['Cancelada', 'off'] };
const CONFERENCIA = { PENDENTE: ['Esperando conferência', 'ambar'], CONFERIDA: ['Conferida', ''], DEVOLVIDA: ['Devolvida', 'vermelho'] };
const ESCOPOS = [['comigo', 'Comigo'], ['conferir', 'Para conferir'], ['passei', 'Que passei'], ['concluidas', 'Concluídas']];
const selo = (mapa, v) => (v && mapa[v] ? h`<span class="selo ${mapa[v][1]}">${mapa[v][0]}</span>` : '');
const situacaoDe = (t) => h`${t.conferencia && t.situacao !== 'CANCELADA' ? selo(CONFERENCIA, t.conferencia) : selo(SITUACAO, t.situacao)}${t.atrasada ? h` <span class="selo vermelho">Atrasada</span>` : ''}`;
const podePassar = () => Boolean(estado.usuario?.adm || (estado.usuario?.cuida || []).length);
const aberta = (x) => !['FEITO', 'CANCELADA'].includes(x.situacao);

// ---------------- Datas ----------------
const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const diaMais = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const diasEntre = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const diaSemana = (iso) => new Date(`${iso}T12:00:00Z`).getUTCDay();
const fimDaSemana = (hoje) => diaMais(hoje, (7 - diaSemana(hoje)) % 7); // domingo
const curta = (iso, hoje) => (iso.slice(0, 4) === hoje.slice(0, 4) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : dataBR(iso));

// Prazo por extenso: "Hoje", "Amanhã", "sexta, 18/12", "Atrasada há 3 dias".
export function prazoLegivel(prazo, hoje = hojeISO()) {
  if (!prazo) return '';
  const n = diasEntre(hoje, prazo);
  if (n < -1) return `Atrasada há ${-n} dias`;
  if (n === -1) return 'Venceu ontem';
  if (n === 0) return 'Hoje';
  if (n === 1) return 'Amanhã';
  if (n < 7) return `${DIAS[diaSemana(prazo)]}, ${curta(prazo, hoje)}`;
  return curta(prazo, hoje);
}

// Linha rápida: a última palavra pode ser o prazo (hoje, amanhã, sexta, 18/12, 18/12/2027),
// com "até", "para" ou "pra" antes. "Ligar para o fornecedor amanhã" → prazo amanhã.
const SEMANA = { dom: 0, domingo: 0, seg: 1, segunda: 1, ter: 2, terca: 2, qua: 3, quarta: 3, qui: 4, quinta: 4, sex: 5, sexta: 5, sab: 6, sabado: 6 };
export function lerLinhaRapida(texto, hoje = hojeISO()) {
  const palavras = String(texto || '').trim().split(/\s+/).filter(Boolean);
  const inteiro = { titulo: palavras.join(' '), prazo: null };
  if (palavras.length < 2) return inteiro;
  const ult = normal(palavras.at(-1)).replace(/[.,;]$/, '');
  let prazo = null;
  if (ult === 'hoje') prazo = hoje;
  else if (ult === 'amanha') prazo = diaMais(hoje, 1);
  else if (ult in SEMANA) prazo = diaMais(hoje, ((SEMANA[ult] - diaSemana(hoje) + 7) % 7) || 7);
  else {
    const m = ult.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/);
    if (m) {
      let ano = m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : Number(hoje.slice(0, 4));
      const montar = (a) => `${a}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
      let iso = montar(ano);
      if (!m[3] && iso < hoje) iso = montar(++ano);
      const d = new Date(`${iso}T12:00:00Z`);
      if (!Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso) prazo = iso;
    }
  }
  if (!prazo) return inteiro;
  let fim = palavras.length - 1;
  if (fim > 1 && ['ate', 'para', 'pra'].includes(normal(palavras[fim - 1]))) fim -= 1;
  return { titulo: palavras.slice(0, fim).join(' '), prazo };
}

// ---------------- Preferências no navegador ----------------
const lerLocal = (k, padrao) => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? padrao; } catch { return padrao; } };
const gravarLocal = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sem armazenamento */ } };

// Mensagem nova: a última mensagem de outra pessoa é mais nova que a última vez que abri a tarefa.
// "desde": a primeira vez que a tela abriu neste navegador (as conversas anteriores contam como lidas).
const CHAVE_VISTAS = 'tarefas-vistas';
function vistas() {
  const v = lerLocal(CHAVE_VISTAS, null);
  if (v?.desde && v.t) return v;
  const novo = { desde: new Date().toISOString(), t: {} };
  gravarLocal(CHAVE_VISTAS, novo);
  return novo;
}
const temNova = (x, v = vistas()) => Boolean(x.ultima_mensagem && String(x.ultima_mensagem) > (v.t[`${x.tipo}-${x.id}`] || v.desde));
function marcarVista(chave, ultima) {
  const v = vistas();
  const agora = new Date().toISOString();
  v.t[chave] = ultima && String(ultima) > agora ? String(ultima) : agora;
  const chaves = Object.keys(v.t);
  if (chaves.length > 300) chaves.sort((a, b) => v.t[a].localeCompare(v.t[b])).slice(0, chaves.length - 300).forEach((k) => delete v.t[k]);
  gravarLocal(CHAVE_VISTAS, v);
}

// ---------------- Formulário da tarefa avulsa (nova ou editar) ----------------
// Sem "Para quem": tarefa pessoal. Só quem passa tarefas vê o campo.
async function formTarefa(t = null, valores = {}) {
  const passa = podePassar();
  const pessoas = passa ? (await opcoesPessoas()).filter((p) => String(p.valor) !== String(estado.usuario.id)) : [];
  return {
    campos: [
      { nome: 'titulo', rotulo: 'O que fazer', obrigatorio: true, largo: true, max: 200 },
      ...(passa ? [{ nome: 'responsavel_id', rotulo: 'Para quem', tipo: 'select', opcoes: pessoas, vazio: 'Eu mesmo (tarefa pessoal)' }] : []),
      { nome: 'prazo', rotulo: 'Prazo', tipo: 'data' },
      { nome: 'centro_id', rotulo: 'Área ou projeto (opcional)', tipo: 'select', opcoes: await opcoesCentros(), vazio: 'Nenhum', largo: !passa },
      { nome: 'descricao', rotulo: 'Detalhes', tipo: 'textarea', max: 4000 },
    ],
    valores: t ? { titulo: t.titulo, responsavel_id: t.pessoal ? '' : t.responsavel_id, prazo: t.prazo, centro_id: t.centro_id, descricao: t.descricao } : valores,
  };
}

// Nova tarefa (botão, dia clicado no calendário). Devolve { id, pessoal } ou null.
async function novaTarefa(valores = {}) {
  const f = await formTarefa(null, valores);
  const r = await formulario({
    titulo: podePassar() ? 'Nova tarefa' : 'Nova tarefa pessoal',
    descricao: podePassar() ? 'Sem "Para quem", a tarefa é pessoal: só você vê. Passada a alguém, a pessoa é avisada e você confere quando ela concluir.' : 'Só você vê.',
    ...f, largo: true, botao: 'Criar tarefa',
    aoEnviar: (d, opId) => api('/api/tarefas', { metodo: 'POST', opId, dados: d }),
  });
  if (r) avisar(r.pessoal ? 'Tarefa pessoal criada.' : 'Tarefa passada. A pessoa foi avisada.');
  return r;
}

// ---------------- Arrastar (SortableJS, MIT, carregado só no navegador) ----------------
async function sortable() {
  if (typeof window === 'undefined' || !window.matchMedia) return null;
  try { return (await import('../vendor/sortable.esm.js')).default; } catch { return null; }
}

// ---------------- Painel da tarefa: dados, ações, checklist, anotações e conversa ----------------
async function abrirTarefa(chave, aoMudar) {
  const [tipo, tid] = String(chave).split('-');
  const dlg = painel({ titulo: 'Tarefa', corpo: h`<p class="carregando">Carregando…</p>`, lateral: true });
  const corpo = dlg.querySelector('.dlg-corpo');
  let t;
  const desenhar = async () => {
    t = await api(`/api/tarefas/${tipo}/${tid}`);
    const ultima = t.mensagens.filter((m) => !m.minha).at(-1)?.criado_em;
    marcarVista(chave, ultima);
    dlg.querySelector('.dlg-topo h2').textContent = t.titulo;
    const p = t.papeis;
    const emAberto = aberta(t);
    const feitos = t.itens.filter((i) => i.feito).length;
    const botoes = [
      p.anda && t.situacao === 'A_FAZER' && { acao: 'comecar', rotulo: 'Começar' },
      p.anda && p.responsavel && emAberto && { acao: 'concluir', rotulo: 'Concluir', principal: true },
      p.confere && t.conferencia === 'PENDENTE' && { acao: 'conferir', rotulo: 'Conferir: está certa', principal: true },
      p.confere && t.conferencia === 'PENDENTE' && { acao: 'devolver', rotulo: 'Devolver' },
    ].filter(Boolean);
    const extras = [
      t.projeto && { href: `#/cronograma?id=${t.projeto.id}&tarefa=${t.id}`, rotulo: 'Abrir no cronograma' },
      t.projeto && p.responsavel && { href: `#/meu-rh?aba=horas&tarefa=${t.id}`, rotulo: 'Lançar horas' },
    ].filter(Boolean);
    corpo.innerHTML = h`
      <div class="detalhe-topo">${t.pessoal ? h`<span class="selo info">Pessoal</span> ` : ''}${situacaoDe(t)}</div>
      ${t.descricao ? h`<p class="pre">${t.descricao}</p>` : ''}
      <dl class="ficha">
        ${t.projeto ? h`<dt>Projeto</dt><dd>${t.projeto.nome}</dd>` : t.centro ? h`<dt>${t.centro.tipo === 'PROJETO' ? 'Projeto' : 'Área'}</dt><dd>${t.centro.nome}</dd>` : ''}
        ${t.pessoal ? '' : h`<dt>Com</dt><dd>${t.responsavel_nome || '—'}</dd>`}
        ${t.criado_por_nome && !t.pessoal ? h`<dt>Passada por</dt><dd>${t.criado_por_nome}</dd>` : ''}
        <dt>Prazo</dt><dd>${t.prazo ? h`${dataBR(t.prazo)}${emAberto ? h` <span class="sub prazo-legivel${t.atrasada ? ' texto-perigo' : ''}">${prazoLegivel(t.prazo)}</span>` : ''}` : '—'}${t.inicio && t.fim ? h`<span class="sub">no cronograma: ${dataBR(t.inicio)} a ${dataBR(t.fim)}</span>` : ''}</dd>
        ${t.concluida_em ? h`<dt>Concluída</dt><dd>${dataHora(t.concluida_em)}</dd>` : ''}
        ${t.conferida_por_nome ? h`<dt>${t.conferencia === 'DEVOLVIDA' ? 'Devolvida por' : 'Conferida por'}</dt><dd>${t.conferida_por_nome} · ${dataHora(t.conferida_em)}</dd>` : ''}
        ${t.situacao === 'CANCELADA' && t.motivo ? h`<dt>Motivo do cancelamento</dt><dd>${t.motivo}</dd>` : ''}
      </dl>
      <div class="acoes">${botoes.map((b) => h`<button type="button" class="btn ${b.principal ? 'btn-principal' : ''}" data-tacao="${b.acao}">${b.rotulo}</button>`)}
        ${extras.map((x) => h`<a class="btn" href="${x.href}">${x.rotulo}</a>`)}
        ${p.edita && tipo === 'avulsa' ? h`<button type="button" class="btn" data-tacao="editar">Editar</button><button type="button" class="btn btn-perigo" data-tacao="cancelar">Cancelar tarefa</button>` : ''}</div>
      ${t.itens.length || p.itens ? h`<h3 class="check-titulo">Checklist ${t.itens.length ? h`<span class="sub">${feitos} de ${t.itens.length}</span>` : ''}</h3>
        ${t.itens.length ? h`<progress class="check-progresso" max="${t.itens.length}" value="${feitos}" aria-label="Checklist: ${feitos} de ${t.itens.length}"></progress>
        <ul class="checklist" data-checklist>${t.itens.map((i) => h`<li data-item="${i.id}" class="${i.feito ? 'feito' : ''}">
          ${p.itens && t.itens.length > 1 ? h`<span class="alca" title="Arraste para mudar a ordem" aria-hidden="true">⋮⋮</span>` : ''}
          <label><input type="checkbox" data-marcar="${i.id}" ${i.feito ? 'checked' : ''} ${p.itens ? '' : 'disabled'}><span>${i.texto}</span></label>
          ${p.itens ? h`<button type="button" class="link tirar-item" data-tirar-item="${i.id}" aria-label="Tirar ${i.texto}">×</button>` : ''}</li>`)}</ul>` : ''}
        ${p.itens ? h`<form class="linha-form check-novo" data-form="item"><input name="texto" maxlength="300" placeholder="Adicionar item" aria-label="Novo item do checklist" autocomplete="off" required><button class="btn btn-pequeno">Adicionar</button></form>` : ''}` : ''}
      ${t.ve_anotacoes ? h`<h3>Anotações</h3>
        ${t.pessoal ? '' : h`<p class="sub">${p.responsavel ? 'Suas anotações sobre a tarefa. Quem confere também vê.' : 'Anotações de quem recebeu a tarefa.'}</p>`}
        ${t.anotacoes.length ? h`<ul class="tarefa-notas">${t.anotacoes.map((a) => h`<li><p class="pre">${a.texto}</p><span class="sub">${dataHora(a.criado_em)}</span>${a.minha ? h` <button type="button" class="link" data-apagar-nota="${a.id}">apagar</button>` : ''}</li>`)}</ul>` : h`<p class="sub">Nenhuma anotação.</p>`}
        ${p.responsavel ? h`<form class="linha-form" data-form="nota"><textarea name="texto" rows="2" maxlength="4000" placeholder="Anote o que fez, o que falta, um lembrete…" aria-label="Anotação" required></textarea><button class="btn btn-pequeno">Anotar</button></form>` : ''}` : ''}
      ${t.pessoal ? '' : h`<h3>Conversa</h3>
      ${t.mensagens.length ? h`<ul class="tarefa-conversa">${t.mensagens.map((m) => h`<li class="${m.minha ? 'minha' : ''}"><span class="sub">${m.minha ? 'Você' : m.autor} · ${dataHora(m.criado_em)}</span><p class="pre">${m.texto}</p></li>`)}</ul>` : h`<p class="sub">Nenhuma mensagem ainda.</p>`}
      ${p.conversa ? h`<form class="linha-form" data-form="mensagem"><textarea name="texto" rows="2" maxlength="4000" placeholder="${p.responsavel ? 'Escreva para quem confere a tarefa' : 'Escreva para quem está com a tarefa'}" aria-label="Mensagem" required></textarea><button class="btn btn-pequeno btn-principal">Enviar</button></form>` : ''}`}`.toString();
    const conversa = corpo.querySelector('.tarefa-conversa');
    if (conversa) conversa.lastElementChild?.scrollIntoView({ block: 'nearest' });
    // Ordem do checklist: arrastar pela alça.
    const lista = corpo.querySelector('[data-checklist]');
    if (lista && p.itens && t.itens.length > 1) {
      const Sortable = await sortable();
      Sortable?.create(lista, {
        handle: '.alca', animation: 150, ghostClass: 'cartao-fantasma',
        onEnd: async () => {
          const ids = [...lista.querySelectorAll('[data-item]')].map((li) => Number(li.dataset.item));
          try { await api(`/api/tarefas/${tipo}/${tid}/itens/ordem`, { metodo: 'PUT', dados: { ids } }); } catch (e) { avisar(e.message, 'erro'); }
          await desenhar();
        },
      });
    }
  };
  const depois = async (msg) => { if (msg) avisar(msg); await desenhar(); await aoMudar(); };
  const acoesPainel = {
    comecar: async () => {
      await api(`/api/tarefas/${tipo}/${tid}/andamento`, { metodo: 'POST', dados: { acao: 'comecar', versao: t.versao } });
      await depois('Tarefa em andamento.');
    },
    concluir: async () => {
      // Pessoal: conclui direto (ninguém confere).
      if (t.pessoal) {
        await api(`/api/tarefas/${tipo}/${tid}/andamento`, { metodo: 'POST', dados: { acao: 'concluir', versao: t.versao } });
        await depois('Tarefa concluída.');
        return;
      }
      const r = await formulario({
        titulo: `Concluir: ${t.titulo}`, descricao: 'Quem confere é avisado e confere a tarefa (ou devolve, dizendo o que falta).',
        campos: [{ nome: 'comentario', rotulo: 'Comentário para quem confere (opcional)', tipo: 'textarea', max: 2000 }],
        botao: 'Concluir',
        aoEnviar: (d, opId) => api(`/api/tarefas/${tipo}/${tid}/andamento`, { metodo: 'POST', opId, dados: { acao: 'concluir', comentario: d.comentario, versao: t.versao } }),
      });
      if (r) await depois('Tarefa concluída. Quem confere foi avisado.');
    },
    conferir: async () => {
      const r = await formulario({
        titulo: `Conferir: ${t.titulo}`, descricao: `${t.responsavel_nome} concluiu. Confirme que está certa.`,
        campos: [{ nome: 'motivo', rotulo: 'Comentário (opcional)', tipo: 'textarea', max: 1000 }],
        botao: 'Conferir',
        aoEnviar: (d, opId) => api(`/api/tarefas/${tipo}/${tid}/conferir`, { metodo: 'POST', opId, dados: { aprovar: true, motivo: d.motivo, versao: t.versao } }),
      });
      if (r) await depois('Tarefa conferida.');
    },
    devolver: async () => {
      const r = await formulario({
        titulo: `Devolver: ${t.titulo}`, descricao: 'A tarefa volta para Fazendo, e a pessoa recebe o que falta.',
        campos: [{ nome: 'motivo', rotulo: 'O que falta', tipo: 'textarea', obrigatorio: true, max: 1000 }],
        botao: 'Devolver', perigo: true,
        aoEnviar: (d, opId) => api(`/api/tarefas/${tipo}/${tid}/conferir`, { metodo: 'POST', opId, dados: { aprovar: false, motivo: d.motivo, versao: t.versao } }),
      });
      if (r) await depois('Tarefa devolvida.');
    },
    editar: async () => {
      const f = await formTarefa(t);
      const r = await formulario({
        titulo: 'Editar tarefa', ...f, largo: true, botao: 'Salvar',
        aoEnviar: (d, opId) => api(`/api/tarefas/avulsa/${tid}`, { metodo: 'PUT', opId, dados: { ...d, versao: t.versao } }),
      });
      if (r) await depois('Tarefa alterada.');
    },
    cancelar: async () => {
      const r = await confirmar({
        titulo: `Cancelar a tarefa: ${t.titulo}`,
        descricao: t.pessoal ? 'Ela fica nas concluídas, como cancelada.' : 'A pessoa é avisada. A tarefa e a conversa ficam no histórico.',
        motivo: !t.pessoal, perigo: true, botao: 'Cancelar tarefa',
        aoEnviar: (m, opId) => api(`/api/tarefas/avulsa/${tid}/cancelar`, { metodo: 'POST', opId, dados: { motivo: m || '', versao: t.versao } }),
      });
      if (r) await depois('Tarefa cancelada.');
    },
  };
  corpo.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-tacao]');
    const nota = ev.target.closest('[data-apagar-nota]');
    const tirar = ev.target.closest('[data-tirar-item]');
    try {
      if (b) await acoesPainel[b.dataset.tacao]?.();
      if (nota) {
        await api(`/api/tarefas/anotacoes/${nota.dataset.apagarNota}`, { metodo: 'DELETE', dados: {} });
        await desenhar();
      }
      if (tirar) {
        await api(`/api/tarefas/itens/${tirar.dataset.tirarItem}`, { metodo: 'DELETE', dados: {} });
        await desenhar();
        await aoMudar();
      }
    } catch (e) { avisar(e.message, 'erro'); }
  });
  corpo.addEventListener('change', async (ev) => {
    const marca = ev.target.closest('[data-marcar]');
    if (!marca) return;
    try {
      await api(`/api/tarefas/itens/${marca.dataset.marcar}`, { metodo: 'PUT', dados: { feito: marca.checked } });
      await desenhar();
      await aoMudar();
    } catch (e) { marca.checked = !marca.checked; avisar(e.message, 'erro'); }
  });
  corpo.addEventListener('submit', async (ev) => {
    const form = ev.target.closest('[data-form]');
    if (!form) return;
    ev.preventDefault();
    const texto = form.elements.texto.value.trim();
    if (!texto) return;
    try {
      const tipoForm = form.dataset.form;
      const rota = { nota: 'anotacoes', mensagem: 'mensagens', item: 'itens' }[tipoForm];
      await api(`/api/tarefas/${tipo}/${tid}/${rota}`, { metodo: 'POST', dados: { texto } });
      await desenhar();
      if (tipoForm === 'item') corpo.querySelector('[data-form="item"] input')?.focus();
      if (tipoForm !== 'nota') await aoMudar();
    } catch (e) { avisar(e.message, 'erro'); }
  });
  try { await desenhar(); } catch (e) { corpo.textContent = e.message; }
  return dlg;
}

// ---------------- Quadro (kanban) ----------------
// Colunas: A fazer, Fazendo, Esperando conferência e Concluídas. Arrastar um cartão faz a mesma coisa que
// os botões do painel: começar, concluir, conferir ou devolver. As inspeções pendentes entram em "A fazer"
// (abrem a inspeção; não se arrastam).
const COLUNAS = [['A_FAZER', 'A fazer'], ['FAZENDO', 'Fazendo'], ['CONFERIR', 'Esperando conferência'], ['FEITO', 'Concluídas']];
const colunaDe = (x) => (x.situacao === 'CANCELADA' ? 'FEITO' : x.conferencia === 'PENDENTE' ? 'CONFERIR' : x.situacao === 'FEITO' ? 'FEITO' : x.situacao === 'FAZENDO' ? 'FAZENDO' : 'A_FAZER');
const VER = [['quadro', 'Quadro'], ['semana', 'Semana'], ['lista', 'Lista']];
const PRAZOS = [['', 'Qualquer prazo'], ['atrasadas', 'Atrasadas'], ['hoje', 'Até hoje'], ['semana', 'Até domingo'], ['sem', 'Sem prazo']];
const GRUPOS = [['atrasadas', 'Atrasadas'], ['hoje', 'Hoje'], ['amanha', 'Amanhã'], ['semana', 'Esta semana'], ['proxima', 'Próxima semana'], ['depois', 'Depois'], ['sem', 'Sem prazo']];
function grupoDe(data, hoje) {
  if (!data) return 'sem';
  if (data < hoje) return 'atrasadas';
  if (data === hoje) return 'hoje';
  if (data === diaMais(hoje, 1)) return 'amanha';
  const domingo = fimDaSemana(hoje);
  if (data <= domingo) return 'semana';
  if (data <= diaMais(domingo, 7)) return 'proxima';
  return 'depois';
}

async function ligarArrastar(el, aoSoltar) {
  const Sortable = await sortable();
  if (!Sortable) return; // sem arrastar: o painel da tarefa continua com os botões
  el.querySelectorAll('[data-lista]').forEach((lista) => Sortable.create(lista, {
    group: 'tarefas', animation: 150, draggable: '.cartao', delay: 150, delayOnTouchOnly: true, ghostClass: 'cartao-fantasma',
    onEnd: (ev) => { if (ev.from !== ev.to) aoSoltar(ev.item.dataset.chave, ev.from.dataset.lista, ev.to.dataset.lista); },
  }));
}

// Ações vindas do arrastar (as mesmas do painel da tarefa).
async function moverTarefa(x, de, para) {
  const [tipo, tid] = x.chave.split('-');
  const andamento = (acao, extra = {}) => api(`/api/tarefas/${tipo}/${tid}/andamento`, { metodo: 'POST', dados: { acao, versao: x.versao, ...extra } });
  if (de === 'A_FAZER' && para === 'FAZENDO') { await andamento('comecar'); return 'Tarefa em andamento.'; }
  if (['A_FAZER', 'FAZENDO'].includes(de) && ['CONFERIR', 'FEITO'].includes(para)) {
    if (x.pessoal) { await andamento('concluir'); return 'Tarefa concluída.'; }
    const r = await formulario({
      titulo: `Concluir: ${x.titulo}`, descricao: 'Quem confere é avisado e confere a tarefa (ou devolve, dizendo o que falta).',
      campos: [{ nome: 'comentario', rotulo: 'Comentário para quem confere (opcional)', tipo: 'textarea', max: 2000 }], botao: 'Concluir',
      aoEnviar: (d, opId) => api(`/api/tarefas/${tipo}/${tid}/andamento`, { metodo: 'POST', opId, dados: { acao: 'concluir', comentario: d.comentario, versao: x.versao } }),
    });
    return r ? 'Tarefa concluída. Quem confere foi avisado.' : null;
  }
  if (de === 'CONFERIR' && para === 'FEITO') {
    const r = await formulario({
      titulo: `Conferir: ${x.titulo}`, descricao: `${x.responsavel_nome || 'A pessoa'} concluiu. Confirme que está certa.`,
      campos: [{ nome: 'motivo', rotulo: 'Comentário (opcional)', tipo: 'textarea', max: 1000 }], botao: 'Conferir',
      aoEnviar: (d, opId) => api(`/api/tarefas/${tipo}/${tid}/conferir`, { metodo: 'POST', opId, dados: { aprovar: true, motivo: d.motivo, versao: x.versao } }),
    });
    return r ? 'Tarefa conferida.' : null;
  }
  if (de === 'CONFERIR' && ['FAZENDO', 'A_FAZER'].includes(para)) {
    const r = await formulario({
      titulo: `Devolver: ${x.titulo}`, descricao: 'A tarefa volta para Fazendo, e a pessoa recebe o que falta.',
      campos: [{ nome: 'motivo', rotulo: 'O que falta', tipo: 'textarea', obrigatorio: true, max: 1000 }], botao: 'Devolver', perigo: true,
      aoEnviar: (d, opId) => api(`/api/tarefas/${tipo}/${tid}/conferir`, { metodo: 'POST', opId, dados: { aprovar: false, motivo: d.motivo, versao: x.versao } }),
    });
    return r ? 'Tarefa devolvida.' : null;
  }
  throw new Error('Esse movimento não existe: uma tarefa começa, é concluída, conferida ou devolvida. Abra a tarefa para ver as ações.');
}

async function quadro(el, params) {
  const veTodasInsp = pode('suprimentos', 'estoque');
  const escopos = [...ESCOPOS, ...(veTodasInsp ? [['inspecoes', 'Inspeções de todos']] : [])];
  let escopo = escopos.some(([e]) => e === params?.get('escopo')) ? params.get('escopo') : 'comigo';
  let ver = VER.some(([v]) => v === lerLocal('tarefas-ver', '')) ? lerLocal('tarefas-ver', '') : 'quadro';
  let compacto = Boolean(lerLocal('tarefas-compacto', false));
  const filtros = { busca: '', area: '', prazo: '', pessoa: '', ...lerLocal('tarefas-filtros', {}) };
  filtros.busca = '';
  let dados = { itens: [], contagens: {}, hoje: hojeISO() };
  let inspecoes = [];
  let concluidas = [];
  let datasSemana = null; // Minhas datas, eventos e feriados até o fim da próxima semana (visão Semana)
  const eu = estado.usuario.id;

  const todos = () => [...dados.itens, ...concluidas].map((x) => ({ ...x, chave: `${x.tipo}-${x.id}` }));
  const outraPessoa = (x) => (x.responsavel_id === eu ? (x.criado_por !== eu ? x.criado_por_nome : '') : x.responsavel_nome) || '';
  const origem = (x) => (x.tipo === 'eng' ? `Cronograma · ${x.contexto}` : x.pessoal ? `Pessoal${x.contexto ? ` · ${x.contexto}` : ''}` : x.contexto ? `Avulsa · ${x.contexto}` : 'Avulsa');
  const passaFiltro = (x) => {
    const hoje = dados.hoje;
    if (filtros.busca && !normal(`${x.titulo} ${x.contexto || ''} ${x.responsavel_nome || ''} ${x.criado_por_nome || ''}`).includes(normal(filtros.busca))) return false;
    if (filtros.area && (filtros.area === '-' ? x.contexto : x.contexto !== filtros.area)) return false;
    if (filtros.pessoa && outraPessoa(x) !== filtros.pessoa) return false;
    if (filtros.prazo === 'sem') return !x.prazo;
    if (filtros.prazo && (!x.prazo || !aberta(x))) return false;
    if (filtros.prazo === 'atrasadas') return x.prazo < hoje;
    if (filtros.prazo === 'hoje') return x.prazo <= hoje;
    if (filtros.prazo === 'semana') return x.prazo <= fimDaSemana(hoje);
    return true;
  };
  const passaInsp = (x) => !filtros.busca || normal(`${x.nome} ${x.pedido_codigo} ${x.fornecedor || ''}`).includes(normal(filtros.busca));
  const filtrando = () => Boolean(filtros.busca || filtros.area || filtros.prazo || filtros.pessoa);

  const prazoHtml = (x) => (x.prazo ? h`<span class="prazo${x.atrasada ? ' atrasado' : aberta(x) && x.prazo === dados.hoje ? ' hoje' : ''}">📅 ${aberta(x) ? prazoLegivel(x.prazo, dados.hoje) : dataBR(x.prazo)}</span>` : '');
  const checkHtml = (x) => (x.itens_total ? h`<span class="check-cont${x.itens_feitos === x.itens_total ? ' completo' : ''}" title="Checklist">☑ ${x.itens_feitos}/${x.itens_total}</span>` : '');
  const conversaHtml = (x, nova) => (x.mensagens ? h`<span class="${nova ? 'msg-nova' : ''}" title="${nova ? 'Mensagem nova' : 'Mensagens'}">💬 ${x.mensagens}</span>` : '');
  const cartao = (x, v) => {
    const nova = temNova(x, v);
    const quem = outraPessoa(x);
    return h`<article class="cartao${x.atrasada ? ' atrasada' : ''}${x.conferencia === 'DEVOLVIDA' && x.situacao !== 'FEITO' ? ' devolvida' : ''}${x.pessoal ? ' pessoal' : ''}" data-chave="${x.chave}" data-acao="abrir" data-id="${x.chave}" tabindex="0">
      <strong>${nova ? h`<i class="ponto-novo" aria-label="Mensagem nova"></i>` : ''}${x.titulo}</strong><span class="sub">${origem(x)}</span>
      <span class="cartao-pe">${prazoHtml(x)}${quem ? h`<span class="quem">${x.responsavel_id === eu ? `de ${quem}` : `com ${quem}`}</span>` : ''}${checkHtml(x)}${conversaHtml(x, nova)}${x.conferencia === 'DEVOLVIDA' && x.situacao !== 'FEITO' ? h`<span class="selo vermelho">Devolvida</span>` : ''}${x.situacao === 'CANCELADA' ? h`<span class="selo off">Cancelada</span>` : ''}</span></article>`;
  };
  const cartaoInsp = (x) => h`<article class="cartao-insp" data-acao="inspecionar" data-id="${x.id}" tabindex="0">
      <span class="selo info">Inspeção</span><strong>${x.nome}</strong><span class="sub">${x.pedido_codigo} · ${x.fornecedor || '—'}</span>
      <span class="cartao-pe"><span>Chegou ${dataBR(x.data_chegada)}</span>${x.inspetor_id === eu ? '' : h`<span>${x.inspetor_nome || 'sem inspetor'}</span>`}</span></article>`;

  // Barra de cima (escopo, visão, compacto, nova tarefa) e filtros: redesenhadas ao carregar.
  const desenhar = () => {
    const itens = todos();
    const areas = [...new Set(itens.map((x) => x.contexto).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const pessoas = [...new Set(itens.map(outraPessoa).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    if (filtros.area && filtros.area !== '-' && !areas.includes(filtros.area)) filtros.area = '';
    if (filtros.pessoa && !pessoas.includes(filtros.pessoa)) filtros.pessoa = '';
    const opcao = (v, r, atual) => h`<option value="${v}" ${v === atual ? 'selected' : ''}>${r}</option>`;
    el.innerHTML = h`<div class="filtros tarefas-barra"><div class="segmentos"><div role="group" aria-label="Tarefas">${escopos.map(([v, r]) => h`<button type="button" class="segmento" data-acao="escopo" data-id="${v}" aria-pressed="${String(escopo === v)}">${r}${dados.contagens[v] ? ` (${dados.contagens[v]})` : ''}</button>`)}</div></div>
        <div class="segmentos"><div role="group" aria-label="Ver como">${VER.map(([v, r]) => h`<button type="button" class="segmento" data-acao="ver" data-id="${v}" aria-pressed="${String(ver === v)}">${r}</button>`)}</div></div>
        <span class="espaco"></span><button class="btn btn-principal" data-acao="nova">Nova tarefa</button></div>
      ${escopo === 'inspecoes' ? '' : h`<div class="filtros tarefas-filtros">
        <input type="search" data-filtro-tarefa="busca" value="${filtros.busca}" placeholder="Buscar tarefa, projeto ou pessoa" aria-label="Buscar">
        <select data-filtro-tarefa="area" aria-label="Área ou projeto">${opcao('', 'Todas as áreas e projetos', filtros.area)}${opcao('-', 'Sem área', filtros.area)}${areas.map((a) => opcao(a, a, filtros.area))}</select>
        <select data-filtro-tarefa="prazo" aria-label="Prazo">${PRAZOS.map(([v, r]) => opcao(v, r, filtros.prazo))}</select>
        ${pessoas.length ? h`<select data-filtro-tarefa="pessoa" aria-label="Pessoa">${opcao('', 'Todas as pessoas', filtros.pessoa)}${pessoas.map((p) => opcao(p, p, filtros.pessoa))}</select>` : ''}
        <button type="button" class="btn btn-pequeno" data-acao="limpar-filtros" ${filtrando() ? '' : 'hidden'}>Limpar filtros</button>
        <span class="espaco"></span>
        ${ver === 'quadro' ? h`<button type="button" class="btn btn-pequeno" data-acao="compacto" aria-pressed="${String(compacto)}">${compacto ? 'Cartões completos' : 'Compacto'}</button>` : ''}</div>`}
      ${escopo === 'inspecoes' ? h`<p class="nota">Inspeções pendentes de todos. Clique para inspecionar ou dar entrada; a tela completa (com as concluídas) é <a href="#/inspecoes?escopo=todas">Inspeções</a>.</p>` : ''}
      <div data-conteudo></div>`.toString();
    desenharConteudo();
  };

  const desenharConteudo = () => {
    const alvo = el.querySelector('[data-conteudo]');
    if (!alvo) return;
    const v = vistas();
    const itens = todos().filter(passaFiltro);
    const insp = inspecoes.filter(passaInsp);
    const limpar = el.querySelector('[data-acao="limpar-filtros"]');
    if (limpar) limpar.hidden = !filtrando();
    if (ver === 'quadro') {
      const por = Object.fromEntries(COLUNAS.map(([c]) => [c, []]));
      itens.forEach((x) => por[colunaDe(x)].push(x));
      alvo.innerHTML = h`<div class="quadro${compacto ? ' compacto' : ''}">${COLUNAS.map(([c, rotulo]) => {
        const lista = por[c];
        const ins = c === 'A_FAZER' ? insp : [];
        return h`<section class="coluna-quadro col-${c.toLowerCase()}"><h3>${rotulo} <span class="cont">${lista.length + ins.length}</span></h3>
          ${c === 'A_FAZER' && escopo === 'comigo' ? h`<form class="rapida" data-rapida><input name="texto" maxlength="200" placeholder="+ Tarefa pessoal (ex.: Ligar fornecedor amanhã)" aria-label="Nova tarefa pessoal" autocomplete="off"><span class="sub" data-rapida-prazo></span></form>` : ''}
          <div class="cartoes" data-lista="${c}">${ins.map(cartaoInsp)}${lista.map((x) => cartao(x, v))}</div></section>`;
      })}</div>`.toString();
      ligarArrastar(alvo, soltar);
      return;
    }
    if (ver === 'semana') { desenharSemana(alvo, itens, insp, v); return; }
    alvo.innerHTML = h`${tabela({
      linhas: itens.filter((x) => escopo !== 'comigo' || x.situacao !== 'FEITO' || x.conferencia === 'PENDENTE'),
      vazio: filtrando() ? 'Nenhuma tarefa com esses filtros.' : { comigo: 'Nenhuma tarefa com você agora.', conferir: 'Nenhuma tarefa esperando a sua conferência.', passei: 'Nenhuma tarefa que você passou está em aberto.', concluidas: 'Nenhuma tarefa concluída ainda.', inspecoes: 'Nenhuma tarefa.' }[escopo],
      classeLinha: (x) => (x.atrasada ? 'atrasada' : x.conferencia === 'DEVOLVIDA' && escopo === 'comigo' ? 'destaque' : ''),
      colunas: [
        { titulo: 'Tarefa', ordem: (x) => x.titulo, valor: (x) => h`<a href="#" class="forte" data-acao="abrir" data-id="${x.chave}">${temNova(x, v) ? h`<i class="ponto-novo" aria-label="Mensagem nova"></i>` : ''}${x.titulo}</a><span class="sub">${origem(x)}</span>` },
        { titulo: 'Prazo', ordem: (x) => x.prazo || '9999', valor: (x) => (x.prazo ? h`${dataBR(x.prazo)}${aberta(x) ? h`<span class="sub${x.atrasada ? ' texto-perigo' : ''}">${prazoLegivel(x.prazo, dados.hoje)}</span>` : ''}` : '—') },
        { titulo: 'Situação', valor: (x) => situacaoDe(x) },
        { titulo: escopo === 'comigo' ? 'De' : 'Com', valor: (x) => (escopo === 'comigo' ? (x.pessoal ? 'Pessoal' : x.criado_por_nome || '—') : x.responsavel_nome || '—') },
        { titulo: 'Checklist', classe: 'num', valor: (x) => (x.itens_total ? `${x.itens_feitos}/${x.itens_total}` : '—') },
        { titulo: 'Conversa', classe: 'num', valor: (x) => (x.mensagens ? h`${temNova(x, v) ? h`<i class="ponto-novo" aria-label="Mensagem nova"></i>` : ''}${String(x.mensagens)}` : '—') },
        { titulo: '', valor: (x) => acoes([{ acao: 'abrir', id: x.chave, rotulo: escopo === 'conferir' ? 'Conferir' : 'Abrir', principal: escopo === 'conferir' }]) },
      ],
    })}${insp.length ? h`<h3>Inspeções pendentes</h3>${tabela({
      linhas: insp,
      colunas: [
        { titulo: 'Item', valor: (x) => h`<strong>${x.nome}</strong><span class="sub">${x.pedido_codigo} · ${x.fornecedor || '—'}</span>` },
        { titulo: 'Chegou', valor: (x) => dataBR(x.data_chegada) },
        { titulo: 'Inspetor', valor: (x) => x.inspetor_nome || '—' },
        { titulo: '', valor: (x) => acoes([{ acao: 'inspecionar', id: x.id, rotulo: x.dispensada ? 'Dar entrada' : 'Inspecionar', principal: true }]) },
      ],
    })}` : ''}`.toString();
  };

  // Semana: o que está em aberto, por prazo. Em "Comigo" entram também as inspeções (hoje) e as minhas
  // datas, os eventos da empresa e os feriados do calendário até o fim da próxima semana.
  const desenharSemana = (alvo, itens, insp, v) => {
    const hoje = dados.hoje;
    const grupos = Object.fromEntries(GRUPOS.map(([g]) => [g, []]));
    itens.filter((x) => aberta(x) || (escopo === 'conferir' && x.conferencia === 'PENDENTE'))
      .forEach((x) => grupos[grupoDe(aberta(x) ? x.prazo : null, hoje)].push({ tipo: 'tarefa', data: x.prazo, x }));
    insp.forEach((x) => grupos.hoje.push({ tipo: 'insp', x }));
    if (escopo === 'comigo' && datasSemana) {
      datasSemana.filter((ev) => !ev.tarefa && (!filtros.busca || normal(ev.titulo).includes(normal(filtros.busca))))
        .forEach((ev) => grupos[grupoDe(ev.data, hoje)].push({ tipo: 'data', data: ev.data, ev }));
    }
    Object.values(grupos).forEach((g) => g.sort((a, b) => String(a.data || '').localeCompare(String(b.data || ''))));
    const linha = (it) => {
      if (it.tipo === 'insp') {
        return h`<li class="semana-item insp" data-acao="inspecionar" data-id="${it.x.id}" tabindex="0"><span class="semana-marca"></span>
          <span class="semana-texto"><strong>Inspeção: ${it.x.nome}</strong><span class="sub">${it.x.pedido_codigo} · chegou ${dataBR(it.x.data_chegada)}</span></span></li>`;
      }
      if (it.tipo === 'data') {
        const ev = it.ev;
        return h`<li class="semana-item data cam-${ev.camada.toLowerCase()}"><span class="semana-marca"></span>
          <span class="semana-texto">${ev.link ? h`<a href="#/${ev.link}"><strong>${ev.titulo}</strong></a>` : h`<strong>${ev.titulo}</strong>`}${ev.sub ? h`<span class="sub">${ev.sub}</span>` : ''}</span>
          <span class="semana-data">${prazoLegivel(ev.data, hoje)}</span></li>`;
      }
      const x = it.x;
      const nova = temNova(x, v);
      const quem = outraPessoa(x);
      return h`<li class="semana-item tarefa sit-${x.situacao.toLowerCase()}${x.atrasada ? ' atrasada' : ''}" data-acao="abrir" data-id="${x.chave}" tabindex="0"><span class="semana-marca"></span>
        <span class="semana-texto"><strong>${nova ? h`<i class="ponto-novo" aria-label="Mensagem nova"></i>` : ''}${x.titulo}</strong>
          <span class="sub">${origem(x)}${quem ? ` · ${x.responsavel_id === eu ? 'de' : 'com'} ${quem}` : ''}${x.situacao === 'FAZENDO' ? ' · fazendo' : ''}${x.conferencia === 'PENDENTE' ? ' · esperando conferência' : ''}</span></span>
        <span class="semana-extra">${checkHtml(x)}${conversaHtml(x, nova)}</span>
        <span class="semana-data${x.atrasada ? ' texto-perigo' : ''}">${x.prazo ? prazoLegivel(x.prazo, hoje) : ''}</span></li>`;
    };
    const cheios = GRUPOS.filter(([g]) => grupos[g].length);
    alvo.innerHTML = h`${cheios.length ? h`<div class="semana">${cheios.map(([g, rotulo]) => h`<section class="semana-grupo grupo-${g}"><h3>${rotulo} <span class="cont">${grupos[g].length}</span></h3>
        <ul>${grupos[g].map(linha)}</ul></section>`)}</div>` : h`<p class="vazio">${filtrando() ? 'Nenhuma tarefa com esses filtros.' : 'Nada em aberto.'}</p>`}`.toString();
  };

  const carregarDatas = async () => {
    if (ver !== 'semana' || escopo !== 'comigo' || datasSemana) return;
    const hoje = dados.hoje;
    try {
      const r = await api(`/api/calendario/geral?de=${hoje}&ate=${diaMais(fimDaSemana(hoje), 7)}`);
      datasSemana = r.eventos.filter((ev) => ['MINHAS', 'EVENTOS', 'FERIADOS'].includes(ev.camada));
    } catch { datasSemana = []; }
  };

  const carregar = async () => {
    const lista = escopo === 'inspecoes' ? 'comigo' : escopo;
    const [d, fim, insp] = await Promise.all([
      api(`/api/tarefas?escopo=${lista}`),
      ['comigo', 'passei'].includes(escopo) ? api('/api/tarefas?escopo=concluidas') : { itens: [] },
      escopo === 'comigo' ? api('/api/inspecoes?aba=pendentes&minhas=1') : escopo === 'inspecoes' ? api('/api/inspecoes?aba=pendentes') : [],
    ]);
    dados = escopo === 'inspecoes' ? { ...d, itens: [] } : d;
    dados.hoje ||= hojeISO();
    // Concluídas no quadro: as 20 mais recentes do lado da pessoa (as que fez, ou as que passou).
    concluidas = fim.itens.filter((x) => (escopo === 'comigo' ? x.responsavel_id === eu : x.criado_por === eu && x.responsavel_id !== eu)).slice(0, 20);
    inspecoes = insp;
    datasSemana = null;
    await carregarDatas();
    const busca = el.querySelector('[data-filtro-tarefa="busca"]');
    const comFoco = busca && document.activeElement === busca;
    desenhar();
    if (comFoco) { const b = el.querySelector('[data-filtro-tarefa="busca"]'); b?.focus(); b?.setSelectionRange(b.value.length, b.value.length); }
  };
  async function soltar(chave, de, para) {
    const x = todos().find((y) => y.chave === chave);
    try {
      const msg = x ? await moverTarefa(x, de, para) : null;
      if (msg) avisar(msg);
    } catch (e) { avisar(e.message, 'erro'); }
    await carregar();
  }
  const gravarFiltros = () => gravarLocal('tarefas-filtros', { area: filtros.area, prazo: filtros.prazo, pessoa: filtros.pessoa });
  clicar(el, {
    escopo: async (e) => { escopo = e; await carregar(); },
    ver: async (v) => { ver = v; gravarLocal('tarefas-ver', v); await carregarDatas(); desenhar(); },
    compacto: () => { compacto = !compacto; gravarLocal('tarefas-compacto', compacto); desenhar(); },
    'limpar-filtros': () => { Object.assign(filtros, { busca: '', area: '', prazo: '', pessoa: '' }); gravarFiltros(); desenhar(); },
    abrir: (chave) => abrirTarefa(chave, carregar).then(() => desenharConteudo()),
    inspecionar: async (iid) => { const x = inspecoes.find((y) => String(y.id) === iid); if (x) await inspecionar(x, carregar); },
    nova: async () => {
      const r = await novaTarefa();
      if (!r) return;
      escopo = r.pessoal ? 'comigo' : 'passei';
      await carregar();
    },
  });
  let espera;
  el.addEventListener('input', (ev) => {
    const campo = ev.target.closest('[data-filtro-tarefa]');
    if (campo) {
      filtros[campo.dataset.filtroTarefa] = campo.value;
      if (campo.tagName === 'SELECT') { gravarFiltros(); desenharConteudo(); } else { clearTimeout(espera); espera = setTimeout(desenharConteudo, 150); }
      return;
    }
    // Linha rápida: mostra o prazo que vai ser lido.
    const rapida = ev.target.closest('[data-rapida]');
    if (rapida) {
      const { prazo } = lerLinhaRapida(ev.target.value, dados.hoje);
      rapida.querySelector('[data-rapida-prazo]').textContent = prazo ? `Prazo: ${prazoLegivel(prazo, dados.hoje)}${prazoLegivel(prazo, dados.hoje).includes('/') ? '' : ` (${curta(prazo, dados.hoje)})`}` : '';
    }
  });
  el.addEventListener('submit', async (ev) => {
    const rapida = ev.target.closest('[data-rapida]');
    if (!rapida) return;
    ev.preventDefault();
    const entrada = rapida.elements.texto;
    const { titulo, prazo } = lerLinhaRapida(entrada.value, dados.hoje);
    if (!titulo) return;
    entrada.disabled = true;
    try {
      await api('/api/tarefas', { metodo: 'POST', dados: { titulo, prazo } });
      await carregar();
      el.querySelector('[data-rapida] input')?.focus();
    } catch (e) {
      avisar(e.message, 'erro');
      entrada.disabled = false;
    }
  });
  // Teclado: Enter num cartão (ou numa linha da Semana) abre a tarefa (ou a inspeção).
  el.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target.matches?.('.cartao, .cartao-insp, .semana-item[data-acao]')) ev.target.click(); });
  await carregar();
  return { recarregar: carregar };
}

// Abas (decisões de 09/12/2026): Quadro (tarefas e inspeções), Calendário (o calendário único, que saiu do
// menu) e Planilha de Horas (a jornada de cada pessoa, da Central de RH antiga).
const ABAS = [['quadro', 'Quadro'], ['calendario', 'Calendário'], ['planilha', 'Planilha de Horas']];

export const tarefas = {
  titulo: 'Tarefas',
  entidades: ['tarefa', 'cronograma', 'inspecao', 'compra', 'rh', 'rh_evento', 'rh_pedido', 'usuario', 'feriado', 'calendario_mudanca'],
  async montar(el, params) {
    let aba = ABAS.some(([a]) => a === params?.get('aba')) ? params.get('aba') : 'quadro';
    let filho = null;
    const recarregar = () => filho?.recarregar?.();
    const desenhar = async () => {
      filho?.sair?.();
      el.innerHTML = h`${cabecalho('Tarefas', {
        quadro: 'As tarefas que você recebeu (dos cronogramas e avulsas), as suas tarefas pessoais, as inspeções que esperam por você, as que esperam a sua conferência e as que você passou.',
        calendario: 'Calendário único: suas datas e tarefas, compras, manutenção, cronogramas, eventos da empresa, férias e folgas, feriados.',
        planilha: 'A jornada de cada pessoa em blocos de meia hora. O previsto do banco de horas segue a versão vigente.',
      }[aba])}${abas(ABAS, aba)}<div data-aba></div>`.toString();
      const alvo = el.querySelector('[data-aba]');
      if (aba === 'quadro') filho = await quadro(alvo, params);
      else if (aba === 'calendario') {
        filho = await calendarioGeral.montar(alvo, params, {
          abrirTarefa: (chave) => abrirTarefa(chave, recarregar),
          novaTarefa: async (prazo) => { try { if (await novaTarefa({ prazo })) await recarregar(); } catch (e) { avisar(e.message, 'erro'); } },
        });
      } else filho = await planilhaHoras(alvo, params);
    };
    clicar(el, { aba: async (a) => { if (a !== aba) { aba = a; await desenhar(); } } });
    await desenhar();
    // Aviso ou link direto: abre a tarefa (ver=eng-12 ou ver=avulsa-3).
    const ver = params?.get('ver');
    if (/^(eng|avulsa)-\d+$/.test(ver || '')) await abrirTarefa(ver, recarregar);
    return { recarregar };
  },
};
