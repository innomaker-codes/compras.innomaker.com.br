// Tarefas (decisões de 09/12/2026): a aba de cada pessoa com as tarefas do cronograma dos projetos e as
// avulsas. Servidor em src/routes/tarefas.js; regras em src/lib/tarefas.js.
//  - Comigo: o que recebi. Começo, anoto (só eu e quem confere vemos), converso com quem confere e concluo.
//  - Para conferir: o que concluíram e espera a minha conferência (confiro ou devolvo com o motivo).
//  - Que passei: as avulsas que passei e as do cronograma que criei para outra pessoa.
//  - Concluídas: o histórico.
// Gerente, Gestor ou Diretor de alguma área ou projeto, e o ADM, passam tarefas avulsas ("Nova tarefa").
import {
  api, h, avisar, formulario, confirmar, painel, tabela, acoes, cabecalho, abas, dataBR, dataHora, opcoesPessoas, opcoesCentros, estado, pode,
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

// Formulário da tarefa avulsa (nova ou editar).
async function formTarefa(t = null) {
  const pessoas = (await opcoesPessoas()).filter((p) => String(p.valor) !== String(estado.usuario.id));
  return {
    campos: [
      { nome: 'titulo', rotulo: 'O que fazer', obrigatorio: true, largo: true, max: 200 },
      { nome: 'responsavel_id', rotulo: 'Para quem', tipo: 'select', opcoes: pessoas, obrigatorio: true },
      { nome: 'prazo', rotulo: 'Prazo', tipo: 'data' },
      { nome: 'centro_id', rotulo: 'Área ou projeto (opcional)', tipo: 'select', opcoes: await opcoesCentros(), vazio: 'Nenhum', largo: true },
      { nome: 'descricao', rotulo: 'Detalhes', tipo: 'textarea', max: 4000 },
    ],
    valores: t ? { titulo: t.titulo, responsavel_id: t.responsavel_id, prazo: t.prazo, centro_id: t.centro_id, descricao: t.descricao } : {},
  };
}

// Painel da tarefa: dados, ações, anotações e a conversa com quem confere.
async function abrirTarefa(chave, aoMudar) {
  const [tipo, tid] = String(chave).split('-');
  const dlg = painel({ titulo: 'Tarefa', corpo: h`<p class="carregando">Carregando…</p>`, lateral: true });
  const corpo = dlg.querySelector('.dlg-corpo');
  let t;
  const desenhar = async () => {
    t = await api(`/api/tarefas/${tipo}/${tid}`);
    dlg.querySelector('.dlg-topo h2').textContent = t.titulo;
    const p = t.papeis;
    const aberta = !['FEITO', 'CANCELADA'].includes(t.situacao);
    const botoes = [
      p.anda && t.situacao === 'A_FAZER' && { acao: 'comecar', rotulo: 'Começar' },
      p.anda && p.responsavel && aberta && { acao: 'concluir', rotulo: 'Concluir', principal: true },
      p.confere && t.conferencia === 'PENDENTE' && { acao: 'conferir', rotulo: 'Conferir: está certa', principal: true },
      p.confere && t.conferencia === 'PENDENTE' && { acao: 'devolver', rotulo: 'Devolver' },
    ].filter(Boolean);
    const extras = [
      t.projeto && { href: `#/cronograma?id=${t.projeto.id}&tarefa=${t.id}`, rotulo: 'Abrir no cronograma' },
      t.projeto && p.responsavel && { href: `#/meu-rh?aba=horas&tarefa=${t.id}`, rotulo: 'Lançar horas' },
    ].filter(Boolean);
    corpo.innerHTML = h`
      <div class="detalhe-topo">${situacaoDe(t)}</div>
      ${t.descricao ? h`<p class="pre">${t.descricao}</p>` : ''}
      <dl class="ficha">
        ${t.projeto ? h`<dt>Projeto</dt><dd>${t.projeto.nome}</dd>` : t.centro ? h`<dt>${t.centro.tipo === 'PROJETO' ? 'Projeto' : 'Área'}</dt><dd>${t.centro.nome}</dd>` : ''}
        <dt>Com</dt><dd>${t.responsavel_nome || '—'}</dd>
        ${t.criado_por_nome ? h`<dt>Passada por</dt><dd>${t.criado_por_nome}</dd>` : ''}
        <dt>Prazo</dt><dd>${t.prazo ? dataBR(t.prazo) : '—'}${t.inicio && t.fim ? h`<span class="sub">no cronograma: ${dataBR(t.inicio)} a ${dataBR(t.fim)}</span>` : ''}</dd>
        ${t.concluida_em ? h`<dt>Concluída</dt><dd>${dataHora(t.concluida_em)}</dd>` : ''}
        ${t.conferida_por_nome ? h`<dt>${t.conferencia === 'DEVOLVIDA' ? 'Devolvida por' : 'Conferida por'}</dt><dd>${t.conferida_por_nome} · ${dataHora(t.conferida_em)}</dd>` : ''}
        ${t.situacao === 'CANCELADA' && t.motivo ? h`<dt>Motivo do cancelamento</dt><dd>${t.motivo}</dd>` : ''}
      </dl>
      <div class="acoes">${botoes.map((b) => h`<button type="button" class="btn ${b.principal ? 'btn-principal' : ''}" data-tacao="${b.acao}">${b.rotulo}</button>`)}
        ${extras.map((x) => h`<a class="btn" href="${x.href}">${x.rotulo}</a>`)}
        ${p.edita && tipo === 'avulsa' ? h`<button type="button" class="btn" data-tacao="editar">Editar</button><button type="button" class="btn btn-perigo" data-tacao="cancelar">Cancelar tarefa</button>` : ''}</div>
      ${t.ve_anotacoes ? h`<h3>Anotações</h3>
        <p class="sub">${p.responsavel ? 'Suas anotações sobre a tarefa. Quem confere também vê.' : 'Anotações de quem recebeu a tarefa.'}</p>
        ${t.anotacoes.length ? h`<ul class="tarefa-notas">${t.anotacoes.map((a) => h`<li><p class="pre">${a.texto}</p><span class="sub">${dataHora(a.criado_em)}</span>${a.minha ? h` <button type="button" class="link" data-apagar-nota="${a.id}">apagar</button>` : ''}</li>`)}</ul>` : h`<p class="sub">Nenhuma anotação.</p>`}
        ${p.responsavel ? h`<form class="linha-form" data-form="nota"><textarea name="texto" rows="2" maxlength="4000" placeholder="Anote o que fez, o que falta, um lembrete…" aria-label="Anotação" required></textarea><button class="btn btn-pequeno">Anotar</button></form>` : ''}` : ''}
      <h3>Conversa</h3>
      ${t.mensagens.length ? h`<ul class="tarefa-conversa">${t.mensagens.map((m) => h`<li class="${m.minha ? 'minha' : ''}"><span class="sub">${m.minha ? 'Você' : m.autor} · ${dataHora(m.criado_em)}</span><p class="pre">${m.texto}</p></li>`)}</ul>` : h`<p class="sub">Nenhuma mensagem ainda.</p>`}
      ${p.conversa ? h`<form class="linha-form" data-form="mensagem"><textarea name="texto" rows="2" maxlength="4000" placeholder="${p.responsavel ? 'Escreva para quem confere a tarefa' : 'Escreva para quem está com a tarefa'}" aria-label="Mensagem" required></textarea><button class="btn btn-pequeno btn-principal">Enviar</button></form>` : ''}`.toString();
    const conversa = corpo.querySelector('.tarefa-conversa');
    if (conversa) conversa.lastElementChild?.scrollIntoView({ block: 'nearest' });
  };
  const depois = async (msg) => { if (msg) avisar(msg); await desenhar(); await aoMudar(); };
  const acoesPainel = {
    comecar: async () => {
      await api(`/api/tarefas/${tipo}/${tid}/andamento`, { metodo: 'POST', dados: { acao: 'comecar', versao: t.versao } });
      await depois('Tarefa em andamento.');
    },
    concluir: async () => {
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
        titulo: `Cancelar a tarefa: ${t.titulo}`, descricao: 'A pessoa é avisada. A tarefa e a conversa ficam no histórico.', motivo: true, perigo: true, botao: 'Cancelar tarefa',
        aoEnviar: (m, opId) => api(`/api/tarefas/avulsa/${tid}/cancelar`, { metodo: 'POST', opId, dados: { motivo: m, versao: t.versao } }),
      });
      if (r) await depois('Tarefa cancelada.');
    },
  };
  corpo.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-tacao]');
    const nota = ev.target.closest('[data-apagar-nota]');
    try {
      if (b) await acoesPainel[b.dataset.tacao]?.();
      if (nota) {
        await api(`/api/tarefas/anotacoes/${nota.dataset.apagarNota}`, { metodo: 'DELETE', dados: {} });
        await desenhar();
      }
    } catch (e) { avisar(e.message, 'erro'); }
  });
  corpo.addEventListener('submit', async (ev) => {
    const form = ev.target.closest('[data-form]');
    if (!form) return;
    ev.preventDefault();
    const texto = form.elements.texto.value.trim();
    if (!texto) return;
    try {
      const nota = form.dataset.form === 'nota';
      await api(`/api/tarefas/${tipo}/${tid}/${nota ? 'anotacoes' : 'mensagens'}`, { metodo: 'POST', dados: { texto } });
      await desenhar();
      if (!nota) await aoMudar();
    } catch (e) { avisar(e.message, 'erro'); }
  });
  try { await desenhar(); } catch (e) { corpo.textContent = e.message; }
  return dlg;
}

// ---------------- Quadro (kanban) ----------------
// Colunas: A fazer, Fazendo, Esperando conferência e Concluídas. Arrastar um cartão faz a mesma coisa que
// os botões do painel: começar, concluir, conferir ou devolver. As inspeções pendentes entram em "A fazer"
// (abrem a inspeção; não se arrastam). Arrastar usa o SortableJS (MIT), carregado só no navegador.
const COLUNAS = [['A_FAZER', 'A fazer'], ['FAZENDO', 'Fazendo'], ['CONFERIR', 'Esperando conferência'], ['FEITO', 'Concluídas']];
const colunaDe = (x) => (x.situacao === 'CANCELADA' ? 'FEITO' : x.conferencia === 'PENDENTE' ? 'CONFERIR' : x.situacao === 'FEITO' ? 'FEITO' : x.situacao === 'FAZENDO' ? 'FAZENDO' : 'A_FAZER');

async function ligarArrastar(el, aoSoltar) {
  if (typeof window === 'undefined' || !window.matchMedia) return;
  try {
    const { default: Sortable } = await import('../vendor/sortable.esm.js');
    el.querySelectorAll('[data-lista]').forEach((lista) => Sortable.create(lista, {
      group: 'tarefas', animation: 150, draggable: '.cartao', delay: 150, delayOnTouchOnly: true, ghostClass: 'cartao-fantasma',
      onEnd: (ev) => { if (ev.from !== ev.to) aoSoltar(ev.item.dataset.chave, ev.from.dataset.lista, ev.to.dataset.lista); },
    }));
  } catch { /* sem arrastar: o painel da tarefa continua com os botões */ }
}

// Ações vindas do arrastar (as mesmas do painel da tarefa).
async function moverTarefa(x, de, para) {
  const [tipo, tid] = x.chave.split('-');
  const andamento = (acao, extra = {}) => api(`/api/tarefas/${tipo}/${tid}/andamento`, { metodo: 'POST', dados: { acao, versao: x.versao, ...extra } });
  if (de === 'A_FAZER' && para === 'FAZENDO') { await andamento('comecar'); return 'Tarefa em andamento.'; }
  if (['A_FAZER', 'FAZENDO'].includes(de) && ['CONFERIR', 'FEITO'].includes(para)) {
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

async function quadro(el, params, { aoNova } = {}) {
  const veTodasInsp = pode('suprimentos', 'estoque');
  const escopos = [...ESCOPOS, ...(veTodasInsp ? [['inspecoes', 'Inspeções de todos']] : [])];
  let escopo = escopos.some(([e]) => e === params?.get('escopo')) ? params.get('escopo') : 'comigo';
  let ver = 'quadro';
  let dados = { itens: [], contagens: {} };
  let inspecoes = [];
  let concluidas = [];
  const eu = estado.usuario.id;
  const cartao = (x) => h`<article class="cartao${x.atrasada ? ' atrasada' : ''}${x.conferencia === 'DEVOLVIDA' && x.situacao !== 'FEITO' ? ' devolvida' : ''}" data-chave="${x.chave}" data-acao="abrir" data-id="${x.chave}" tabindex="0">
      <strong>${x.titulo}</strong><span class="sub">${x.tipo === 'eng' ? `Cronograma · ${x.contexto}` : x.contexto ? `Avulsa · ${x.contexto}` : 'Avulsa'}</span>
      <span class="cartao-pe">${x.prazo ? h`<span class="${x.atrasada ? 'texto-perigo' : ''}">📅 ${dataBR(x.prazo)}</span>` : ''}
        <span>${x.responsavel_id === eu ? (x.criado_por_nome ? `de ${x.criado_por_nome}` : '') : x.responsavel_nome ? `com ${x.responsavel_nome}` : ''}</span>
        ${x.mensagens ? h`<span>💬 ${x.mensagens}</span>` : ''}${x.conferencia === 'DEVOLVIDA' && x.situacao !== 'FEITO' ? h`<span class="selo vermelho">Devolvida</span>` : ''}${x.situacao === 'CANCELADA' ? h`<span class="selo off">Cancelada</span>` : ''}</span></article>`;
  const cartaoInsp = (x) => h`<article class="cartao-insp" data-acao="inspecionar" data-id="${x.id}" tabindex="0">
      <span class="selo info">Inspeção</span><strong>${x.nome}</strong><span class="sub">${x.pedido_codigo} · ${x.fornecedor || '—'}</span>
      <span class="cartao-pe"><span>Chegou ${dataBR(x.data_chegada)}</span>${x.inspetor_id === eu ? '' : h`<span>${x.inspetor_nome || 'sem inspetor'}</span>`}</span></article>`;
  const desenhar = () => {
    const itens = [...dados.itens, ...concluidas].map((x) => ({ ...x, chave: `${x.tipo}-${x.id}` }));
    const por = Object.fromEntries(COLUNAS.map(([c]) => [c, []]));
    itens.forEach((x) => por[colunaDe(x)].push(x));
    el.innerHTML = h`<div class="filtros"><div class="segmentos"><div role="group" aria-label="Tarefas">${escopos.map(([v, r]) => h`<button type="button" class="segmento" data-acao="escopo" data-id="${v}" aria-pressed="${String(escopo === v)}">${r}${dados.contagens[v] ? ` (${dados.contagens[v]})` : ''}</button>`)}</div></div>
        <div class="segmentos"><div role="group" aria-label="Ver como">${[['quadro', 'Quadro'], ['lista', 'Lista']].map(([v, r]) => h`<button type="button" class="segmento" data-acao="ver" data-id="${v}" aria-pressed="${String(ver === v)}">${r}</button>`)}</div></div>
        <span class="espaco"></span>${dados.pode_criar ? h`<button class="btn btn-principal" data-acao="nova">Nova tarefa</button>` : ''}</div>
      ${escopo === 'inspecoes' ? h`<p class="nota">Inspeções pendentes de todos. Clique para inspecionar ou dar entrada; a tela completa (com as concluídas) é <a href="#/inspecoes?escopo=todas">Inspeções</a>.</p>` : ''}
      ${ver === 'quadro' ? h`<div class="quadro">${COLUNAS.map(([c, rotulo]) => {
        const lista = por[c];
        const insp = c === 'A_FAZER' ? inspecoes : [];
        return h`<section class="coluna-quadro col-${c.toLowerCase()}"><h3>${rotulo} <span class="cont">${lista.length + insp.length}</span></h3>
          <div class="cartoes" data-lista="${c}">${insp.map(cartaoInsp)}${lista.map(cartao)}</div></section>`;
      })}</div>
      <p class="sub">Arraste um cartão para começar, concluir, conferir ou devolver. Clique para abrir a tarefa (anotações, conversa e todas as ações).</p>` : h`${tabela({
        linhas: itens.filter((x) => escopo !== 'comigo' || x.situacao !== 'FEITO' || x.conferencia === 'PENDENTE'),
        vazio: { comigo: 'Nenhuma tarefa com você agora.', conferir: 'Nenhuma tarefa esperando a sua conferência.', passei: 'Nenhuma tarefa que você passou está em aberto.', concluidas: 'Nenhuma tarefa concluída ainda.', inspecoes: 'Nenhuma tarefa.' }[escopo],
        classeLinha: (x) => (x.atrasada ? 'atrasada' : x.conferencia === 'DEVOLVIDA' && escopo === 'comigo' ? 'destaque' : ''),
        colunas: [
          { titulo: 'Tarefa', ordem: (x) => x.titulo, valor: (x) => h`<a href="#" class="forte" data-acao="abrir" data-id="${x.chave}">${x.titulo}</a><span class="sub">${x.tipo === 'eng' ? `Cronograma · ${x.contexto}` : x.contexto ? `Avulsa · ${x.contexto}` : 'Avulsa'}</span>` },
          { titulo: 'Prazo', ordem: (x) => x.prazo || '9999', valor: (x) => (x.prazo ? dataBR(x.prazo) : '—') },
          { titulo: 'Situação', valor: (x) => situacaoDe(x) },
          { titulo: escopo === 'comigo' ? 'De' : 'Com', valor: (x) => (escopo === 'comigo' ? x.criado_por_nome || '—' : x.responsavel_nome || '—') },
          { titulo: 'Conversa', classe: 'num', valor: (x) => (x.mensagens ? String(x.mensagens) : '—') },
          { titulo: '', valor: (x) => acoes([{ acao: 'abrir', id: x.chave, rotulo: escopo === 'conferir' ? 'Conferir' : 'Abrir', principal: escopo === 'conferir' }]) },
        ],
      })}${inspecoes.length ? h`<h3>Inspeções pendentes</h3>${tabela({
        linhas: inspecoes,
        colunas: [
          { titulo: 'Item', valor: (x) => h`<strong>${x.nome}</strong><span class="sub">${x.pedido_codigo} · ${x.fornecedor || '—'}</span>` },
          { titulo: 'Chegou', valor: (x) => dataBR(x.data_chegada) },
          { titulo: 'Inspetor', valor: (x) => x.inspetor_nome || '—' },
          { titulo: '', valor: (x) => acoes([{ acao: 'inspecionar', id: x.id, rotulo: x.dispensada ? 'Dar entrada' : 'Inspecionar', principal: true }]) },
        ],
      })}` : ''}`}`.toString();
    if (ver === 'quadro') ligarArrastar(el, soltar);
  };
  const carregar = async () => {
    const lista = escopo === 'inspecoes' ? 'comigo' : escopo;
    const [d, fim, insp] = await Promise.all([
      api(`/api/tarefas?escopo=${lista}`),
      ['comigo', 'passei'].includes(escopo) ? api('/api/tarefas?escopo=concluidas') : { itens: [] },
      escopo === 'comigo' ? api('/api/inspecoes?aba=pendentes&minhas=1') : escopo === 'inspecoes' ? api('/api/inspecoes?aba=pendentes') : [],
    ]);
    dados = escopo === 'inspecoes' ? { ...d, itens: [] } : d;
    // Concluídas no quadro: as 20 mais recentes do lado da pessoa (as que fez, ou as que passou).
    concluidas = fim.itens.filter((x) => (escopo === 'comigo' ? x.responsavel_id === eu : x.criado_por === eu && x.responsavel_id !== eu)).slice(0, 20);
    inspecoes = insp;
    desenhar();
  };
  async function soltar(chave, de, para) {
    const x = [...dados.itens, ...concluidas].map((y) => ({ ...y, chave: `${y.tipo}-${y.id}` })).find((y) => y.chave === chave);
    try {
      const msg = x ? await moverTarefa(x, de, para) : null;
      if (msg) avisar(msg);
    } catch (e) { avisar(e.message, 'erro'); }
    await carregar();
  }
  clicar(el, {
    escopo: async (e) => { escopo = e; await carregar(); },
    ver: (v) => { ver = v; desenhar(); },
    abrir: (chave) => abrirTarefa(chave, carregar),
    inspecionar: async (iid) => { const x = inspecoes.find((y) => String(y.id) === iid); if (x) await inspecionar(x, carregar); },
    nova: async () => {
      const f = await formTarefa();
      await pedir(formulario, {
        titulo: 'Nova tarefa', descricao: 'A pessoa recebe um aviso e a tarefa aparece na aba Tarefas dela. Quando ela concluir, você é avisado para conferir.',
        ...f, largo: true, botao: 'Passar a tarefa',
        aoEnviar: (d, opId) => api('/api/tarefas', { metodo: 'POST', opId, dados: d }),
      });
      avisar('Tarefa passada. A pessoa foi avisada.');
      escopo = 'passei';
      await carregar();
      aoNova?.();
    },
  });
  // Teclado: Enter num cartão abre a tarefa (ou a inspeção).
  el.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target.matches?.('.cartao, .cartao-insp')) ev.target.click(); });
  await carregar();
  return { recarregar: carregar };
}

// Abas (decisões de 09/12/2026): Quadro (tarefas e inspeções), Calendário (o calendário único, que saiu do
// menu) e Planilha de Horas (a jornada de cada pessoa, da Central de RH antiga).
const ABAS = [['quadro', 'Quadro'], ['calendario', 'Calendário'], ['planilha', 'Planilha de Horas']];

export const tarefas = {
  titulo: 'Tarefas',
  entidades: ['tarefa', 'cronograma', 'inspecao', 'compra', 'rh', 'rh_evento', 'rh_pedido'],
  async montar(el, params) {
    let aba = ABAS.some(([a]) => a === params?.get('aba')) ? params.get('aba') : 'quadro';
    let filho = null;
    const desenhar = async () => {
      el.innerHTML = h`${cabecalho('Tarefas', {
        quadro: 'As tarefas que você recebeu (dos cronogramas e avulsas), as inspeções que esperam por você, as que esperam a sua conferência e as que você passou.',
        calendario: 'Calendário único: suas datas, compras, manutenção, cronogramas, eventos da empresa, férias e folgas, feriados.',
        planilha: 'A jornada de cada pessoa em blocos de meia hora. O previsto do banco de horas segue a versão vigente.',
      }[aba])}${abas(ABAS, aba)}<div data-aba></div>`.toString();
      const alvo = el.querySelector('[data-aba]');
      if (aba === 'quadro') filho = await quadro(alvo, params);
      else if (aba === 'calendario') filho = await calendarioGeral.montar(alvo, params, { embutida: true });
      else filho = await planilhaHoras(alvo, params);
    };
    clicar(el, { aba: async (a) => { if (a !== aba) { aba = a; await desenhar(); } } });
    await desenhar();
    // Aviso ou link direto: abre a tarefa (ver=eng-12 ou ver=avulsa-3).
    const ver = params?.get('ver');
    if (aba === 'quadro' && /^(eng|avulsa)-\d+$/.test(ver || '')) await abrirTarefa(ver, () => filho?.recarregar?.());
    return { recarregar: () => filho?.recarregar?.() };
  },
};
