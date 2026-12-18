// Calendário único em Minhas › Calendário, para todos: tudo o que é da pessoa ou de que ela
// cuida, em camadas (Minhas datas, Compras, Financeiro, Empréstimos LAVA, Manutenção, Engenharia, RH e Eventos, que
// junta eventos da empresa, aniversários e feriados). Desde 18/12/2026 as camadas são as mesmas para todos, mesmo
// vazias, e cada data fica numa só (src/routes/calendario.js). Cada camada liga e desliga; a escolha fica no navegador.
// Os calendários antigos do RH, Tarefas, Suprimentos e Manutenção levam a #/calendario.
//
// Desde 15/12/2026 desenhado com o EventCalendar (MIT, public/js/vendor/event-calendar.esm.js), carregado só
// no navegador: Mês, Semana e Lista. As tarefas de Engenharia aparecem do início ao fim. Clicar numa tarefa
// abre o painel da tarefa; clicar num dia cria uma tarefa com esse prazo (quando a tela de Tarefas passa
// abrirTarefa e novaTarefa). Arrastar muda o prazo das avulsas (quem passou e o ADM) e das pessoais (a dona);
// as do cronograma não arrastam (a data é do Gerente, no Cronograma).
//
// Desde 17/12/2026: a visão Agenda (feriados, eventos e aniversários, no modelo da agenda antiga) ao lado de
// Mês, Semana e Lista; e os feriados e eventos são criados, editados e excluídos aqui pelo ADM e pelo RH, por
// pedido que o Diretor da Diretoria aprova (até lá, nada muda). ADM › Feriados e a aba Eventos saíram.
//
// Desde 18/12/2026: clicar num dia deixa o ADM e o RH escolherem entre Novo evento e Nova tarefa, com a data do
// dia; os outros vão direto para Nova tarefa. Os pedidos que aguardam aprovação saíram daqui e ficam em
// Aprovações › Calendário.
import { api, h, avisar, painel, dataBR } from '../ui.js';
import { montarAgenda } from './agenda.js';
import { abrirItem, formEvento, formFeriado, excluirItem } from './calendario-edicao.js';

const CHAVE = 'calendario-camadas-ocultas';
const CHAVE_VISAO = 'calendario-visao';
const VISOES = { dayGridMonth: 'Mês', dayGridWeek: 'Semana', listMonth: 'Lista' };
const CAMADAS_EVENTOS = ['EVENTOS', 'ANIVERSARIOS', 'FERIADOS'];
const camadaDoFiltro = (ev) => CAMADAS_EVENTOS.includes(ev.camada) ? 'EVENTOS' : ev.camada;
const lerLocal = (k, padrao) => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? padrao; } catch { return padrao; } };
const gravarLocal = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sem armazenamento */ } };
const diaMais = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const isoLocal = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

let biblioteca = null;
const carregarBiblioteca = () => (biblioteca ||= import('../vendor/event-calendar.esm.js').then((m) => m.default));
let anterior = null; // um calendário por vez: o da tela anterior é desfeito ao abrir outro

// Evento do servidor → evento do EventCalendar.
function paraCalendario(ev, i) {
  const hora = ev.hora_inicio ? `${ev.data} ${ev.hora_inicio}` : null;
  const e = {
    id: String(i),
    allDay: !hora,
    start: hora || ev.inicio || ev.data,
    title: ev.titulo,
    startEditable: Boolean(ev.arrasta),
    durationEditable: false,
    classNames: [`cam-${(ev.camada_origem || ev.camada).toLowerCase()}`, ev.atrasado && 'atrasado', ev.finalizado && 'finalizado', ev.arrasta && 'arrasta'].filter(Boolean),
    extendedProps: { ev },
  };
  if (!hora) e.end = diaMais(eventoDeVariosDias(ev) ? ev.fim : ev.data, 1);
  else if (ev.hora_fim && ev.hora_fim > ev.hora_inicio) e.end = `${ev.data} ${ev.hora_fim}`;
  return e;
}

// Os eventos da empresa de vários dias chegam um por dia do período, com inicio e fim do evento inteiro (para o
// painel do evento). Aqui viram uma faixa só, do início ao fim: sem isso, cada cópia desenhava uma barra do início
// até o seu dia, e o evento aparecia em escada, repetido uma vez por dia (18/12/2026). Os de hora marcada seguem
// um por dia, cada um no seu horário.
const eventoDeVariosDias = (ev) => ev.tipo === 'EVENTO' && !ev.hora_inicio && ev.inicio && ev.fim && ev.fim > ev.inicio;
const juntarDias = (eventos) => {
  const vistos = new Set();
  return eventos.filter((ev) => {
    if (!eventoDeVariosDias(ev)) return true;
    const chave = [ev.evento?.id, ev.titulo, ev.sub, ev.inicio, ev.fim].join('|');
    if (vistos.has(chave)) return false;
    vistos.add(chave);
    return true;
  });
};

// Dia clicado, para quem pode criar eventos: o que criar nele. Devolve 'evento', 'tarefa' ou null.
function escolherNovo(dia, comTarefa) {
  return new Promise((resolve) => {
    let escolha = null;
    const dlg = painel({
      titulo: `Criar em ${dataBR(dia)}`,
      largo: false,
      corpo: h`<div class="cal-novo-opcoes">
        <button type="button" class="btn btn-principal" data-novo="evento">Novo evento<span class="sub">Publicado depois da aprovação da Diretoria</span></button>
        ${comTarefa ? h`<button type="button" class="btn" data-novo="tarefa">Nova tarefa<span class="sub">Com prazo neste dia</span></button>` : ''}</div>`,
    });
    dlg.addEventListener('click', (e) => {
      const b = e.target.closest('[data-novo]');
      if (!b) return;
      escolha = b.dataset.novo;
      dlg.close();
    });
    dlg.addEventListener('close', () => resolve(escolha));
  });
}

export const calendarioGeral = {
  titulo: 'Calendário', entidades: ['compra', 'pedido', 'manutencao', 'manutencao_plano', 'emprestimo', 'pagamento', 'rh_evento', 'rh_pedido', 'rh', 'usuario', 'tarefa', 'cronograma', 'feriado', 'calendario_mudanca'],
  async montar(el, _params, { abrirTarefa, novaTarefa, camadas: camadasVisiveis, chave = 'calendario' } = {}) {
    const chaveCamadas = chave === 'calendario' ? CHAVE : `${chave}-camadas-ocultas`;
    const chaveVisao = chave === 'calendario' ? CHAVE_VISAO : `${chave}-visao`;
    const chaveVersao = `${chaveCamadas}-versao`;
    const migrarEventos = lerLocal(chaveVersao, 0) < 1;
    const ocultas = new Set(lerLocal(chaveCamadas, []).filter((id) => !['ANIVERSARIOS', 'FERIADOS'].includes(id) && !(migrarEventos && id === 'EVENTOS')));
    // A preferência do antigo filtro Eventos da empresa não deve ocultar também aniversários e feriados.
    gravarLocal(chaveCamadas, [...ocultas]);
    gravarLocal(chaveVersao, 1);
    let dados = { camadas: [], eventos: [] };
    let periodo = null;
    let pedido = 0;
    el.innerHTML = h`<div class="cal-edicao" data-edicao hidden></div><div class="camadas cal-camadas" role="group" aria-label="Camadas" data-camadas></div><div class="nota" data-cal-ocultos hidden>Há registros neste período, mas os filtros estão ocultando todos. <button type="button" class="btn btn-pequeno" data-cal-mostrar>Mostrar tudo</button></div><div class="cal-ec" data-ec></div><div class="cal-agenda" data-agenda hidden></div>`.toString();
    const caixaEdicao = el.querySelector('[data-edicao]');
    const caixaCamadas = el.querySelector('[data-camadas]');
    const alvo = el.querySelector('[data-ec]');
    const caixaAgenda = el.querySelector('[data-agenda]');
    let ec = null;
    let agenda = null;
    let emAgenda = false;

    const desenharCamadas = () => {
      const conta = (id) => dados.eventos.filter((ev) => camadaDoFiltro(ev) === id).length;
      const camadas = dados.camadas.filter((c) => !['ANIVERSARIOS', 'FERIADOS'].includes(c.id))
        .map((c) => c.id === 'EVENTOS' ? { ...c, rotulo: 'Eventos' } : c);
      caixaCamadas.innerHTML = h`${camadas.map((c) => h`<button type="button" class="camada cam-${c.id.toLowerCase()}" data-camada="${c.id}" aria-pressed="${String(!ocultas.has(c.id))}"><i></i>${c.rotulo}<span class="cont">${conta(c.id)}</span></button>`)}`.toString();
    };
    const aplicar = () => {
      desenharCamadas();
      const visiveis = dados.eventos.filter((ev) => !ocultas.has(camadaDoFiltro(ev)));
      el.querySelector('[data-cal-ocultos]').hidden = emAgenda || !dados.eventos.length || Boolean(visiveis.length);
      ec?.setOption('events', juntarDias(visiveis).map(paraCalendario));
    };
    // Apenas ADM e RH: uma entrada única para todos os tipos de evento. Os pedidos que aguardam aprovação ficam
    // em Aprovações › Calendário.
    const desenharEdicao = () => {
      caixaEdicao.hidden = !dados.edita;
      if (dados.edita) caixaEdicao.innerHTML = h`<div class="cal-edicao-botoes"><button type="button" class="btn btn-principal" data-cal="novoEvento">Novo evento</button></div>`.toString();
    };
    // Clique num dia: o ADM e o RH escolhem entre evento e tarefa; os outros vão direto para a tarefa.
    const novoNoDia = async (dia) => {
      if (!dados.edita) { await novaTarefa?.(dia); return; }
      const escolha = await escolherNovo(dia, Boolean(novaTarefa));
      if (escolha === 'evento') await formEvento(null, dia);
      else if (escolha === 'tarefa') await novaTarefa(dia);
    };
    const carregar = async () => {
      if (!periodo) return;
      const n = ++pedido;
      const r = await api(`/api/calendario/geral?de=${periodo.de}&ate=${periodo.ate}`);
      if (n !== pedido) return;
      dados = r;
      if (camadasVisiveis) dados = { ...r, camadas: r.camadas.filter((c) => camadasVisiveis.includes(c.id)), eventos: r.eventos.filter((e) => camadasVisiveis.includes(e.camada)) };
      aplicar();
      await desenharEdicao();
    };
    const recarregarTudo = async () => { await carregar(); if (agenda && emAgenda) await agenda.recarregar(); };
    el.querySelector('[data-cal-mostrar]').addEventListener('click', () => {
      ocultas.clear();gravarLocal(chaveCamadas, []);aplicar();
    });
    caixaEdicao.addEventListener('click', async (ev) => {
      const b = ev.target.closest('[data-cal]');
      if (!b) return;
      try {
        if (b.dataset.cal === 'novoEvento') await formEvento();
      } catch (e) { avisar(e.message, 'erro'); }
    });
    caixaCamadas.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-camada]');
      if (!b) return;
      const id = b.dataset.camada;
      if (ocultas.has(id)) ocultas.delete(id); else ocultas.add(id);
      gravarLocal(chaveCamadas, [...ocultas]);
      aplicar();
    });

    let EventCalendar;
    try { EventCalendar = await carregarBiblioteca(); } catch {
      alvo.textContent = 'Não foi possível abrir o calendário. Recarregue a página.';
      return { recarregar: async () => {} };
    }
    if (anterior && !anterior.alvo.isConnected) { try { EventCalendar.destroy(anterior.ec); } catch { /* já desfeito */ } }
    const guardada = lerLocal(chaveVisao, '');
    const visao = VISOES[guardada] ? guardada : 'dayGridMonth';
    const botaoAgenda = (ativo) => ({ agenda: { text: 'Agenda', active: ativo, click: () => { entrarAgenda().catch((e) => avisar(e.message, 'erro')); } } });
    ec = EventCalendar.create(alvo, {
      view: visao,
      locale: 'pt-BR',
      firstDay: 1,
      height: 'auto',
      headerToolbar: { start: 'prev,next today', center: 'title', end: 'dayGridMonth,dayGridWeek,listMonth,agenda' },
      customButtons: botaoAgenda(false),
      buttonText: { today: 'Hoje', dayGridMonth: 'Mês', dayGridWeek: 'Semana', listMonth: 'Lista', close: 'Fechar' },
      allDayContent: 'Dia todo',
      noEventsContent: 'Nada marcado nas camadas ligadas.',
      moreLinkContent: (arg) => `+${arg.num} mais`,
      dayMaxEvents: true,
      editable: true,
      eventStartEditable: false,
      eventDurationEditable: false,
      eventTimeFormat: { hour: '2-digit', minute: '2-digit' },
      events: [],
      datesSet: (info) => {
        const de = String(info.startStr).slice(0, 10);
        const ate = diaMais(String(info.endStr).slice(0, 10), -1);
        if (!emAgenda) gravarLocal(chaveVisao, info.view?.type || visao);
        if (periodo?.de === de && periodo?.ate === ate) return;
        periodo = { de, ate };
        carregar().catch((e) => avisar(e.message, 'erro'));
      },
      eventContent: (info) => {
        const ev = info.event.extendedProps.ev;
        if (!String(info.view?.type).startsWith('list')) return undefined;
        return { html: h`${info.timeText && !info.event.allDay ? h`<span class="ec-event-time">${info.timeText}</span>` : ''}<span class="cal-titulo">${ev.titulo}</span>${ev.sub ? h`<span class="sub">${ev.sub}</span>` : ''}
          ${dados.edita && (ev.evento || ev.feriado) ? h`<span class="cal-lista-acoes"><button type="button" class="btn btn-pequeno" data-cal-item-acao="editar" aria-label="Editar ${ev.titulo}">Editar</button><button type="button" class="btn btn-pequeno btn-perigo" data-cal-item-acao="excluir" aria-label="Excluir ${ev.titulo}">Excluir</button></span>` : ''}`.toString() };
      },
      eventDidMount: (info) => {
        const ev = info.event.extendedProps.ev;
        info.el.title = `${ev.titulo}${ev.sub ? ` · ${ev.sub}` : ''}`;
        if (String(info.view?.type).startsWith('list') && dados.edita && (ev.evento || ev.feriado)) {
          info.el.setAttribute('role', 'group');
          info.el.setAttribute('aria-label', ev.titulo);
          info.el.removeAttribute('tabindex');
        }
        // Cor do tipo de evento (ADM › Configurações › Estrutura): a página não aceita estilo no HTML.
        if (/^#[0-9a-f]{6}$/i.test(ev.cor || '')) info.el.style.setProperty('--cam', ev.cor);
      },
      eventClick: async (info) => {
        info.jsEvent?.preventDefault?.();
        const ev = info.event.extendedProps.ev;
        const acao = info.jsEvent?.target?.closest?.('[data-cal-item-acao]')?.dataset.calItemAcao;
        if (acao && dados.edita && (ev.evento || ev.feriado)) {
          try {
            const r = acao === 'excluir' ? await excluirItem(ev.feriado ? 'FERIADO' : 'EVENTO', ev.feriado || ev.evento)
              : ev.feriado ? await formFeriado(ev.feriado) : await formEvento(ev.evento);
            if (r) await desenharEdicao();
          } catch (e) { avisar(e.message, 'erro'); }
          return;
        }
        if (ev.tarefa && abrirTarefa) {
          try { await abrirTarefa(ev.tarefa); } catch (e) { avisar(e.message, 'erro'); }
        } else abrirItem(ev, async () => { await desenharEdicao(); });
      },
      dateClick: (info) => { novoNoDia(isoLocal(info.date)).catch((e) => avisar(e.message, 'erro')); },
      eventDrop: async (info) => {
        const ev = info.event.extendedProps.ev;
        const prazo = isoLocal(info.event.start);
        try {
          await api(`/api/tarefas/avulsa/${ev.tarefa.split('-')[1]}/prazo`, { metodo: 'POST', dados: { prazo, versao: ev.versao } });
          avisar('Prazo alterado.');
        } catch (e) {
          info.revert();
          avisar(e.message, 'erro');
        }
        await carregar().catch(() => {});
      },
    });
    anterior = { ec, alvo };

    // Agenda: esconde o calendário (fica a barra com os botões) e mostra os meses em lista.
    async function entrarAgenda() {
      emAgenda = true;
      gravarLocal(chaveVisao, 'agenda');
      alvo.classList.add('em-agenda');
      caixaCamadas.hidden = true;
      el.querySelector('[data-cal-ocultos]').hidden = true;
      caixaAgenda.hidden = false;
      ec.setOption('customButtons', botaoAgenda(true));
      if (agenda) await agenda.recarregar();
      else agenda = await montarAgenda(caixaAgenda, { aoMudar: async () => { await desenharEdicao(); } });
    }
    function sairAgenda(vista) {
      emAgenda = false;
      gravarLocal(chaveVisao, vista);
      alvo.classList.remove('em-agenda');
      caixaCamadas.hidden = false;
      caixaAgenda.hidden = true;
      aplicar();
      ec.setOption('customButtons', botaoAgenda(false));
    }
    alvo.addEventListener('click', (ev) => {
      const vista = emAgenda && Object.keys(VISOES).find((v) => ev.target.closest(`.ec-toolbar .ec-${v}`));
      if (vista) sairAgenda(vista);
    }, true);
    if (guardada === 'agenda') await entrarAgenda().catch((e) => avisar(e.message, 'erro'));

    return {
      recarregar: recarregarTudo,
      sair: () => { try { EventCalendar.destroy(ec); } catch { /* já desfeito */ } if (anterior?.ec === ec) anterior = null; },
    };
  },
};
