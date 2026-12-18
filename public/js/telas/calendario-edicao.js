import {formEvento} from './calendario-evento-form.js';
// Feriados e eventos editados no Calendário (17/12/2026). O ADM e o RH pedem (novo, editar, excluir); nada muda
// até o Diretor da Diretoria aprovar (Aprovações › Calendário). Quem pediu não aprova: o pedido do próprio
// Diretor (ou sem Diretor na Diretoria) vai para o ADM.
import { api, h, avisar, formulario, confirmar, painel, dataBR, dataHora, hojeISO, opcoesPessoas, estado } from '../ui.js';

export const ABRANGENCIA = { NACIONAL: 'Nacional', ESTADUAL: 'Estadual (RJ)', MUNICIPAL: 'Municipal (Niterói)', EMPRESA: 'Da empresa' };
const periodo = (e) => `${dataBR(e.data)}${e.data_fim && e.data_fim !== e.data ? ` a ${dataBR(e.data_fim)}` : ''}`;
const aguardando = (r) => `Pedido enviado. Aguardando aprovação de ${r?.aprovador_nome || 'um ADM'}. Acompanhe em Aprovações › Calendário.`;

const pedir = (corpo, opId) => api('/api/calendario/mudancas', { metodo: 'POST', dados: corpo, opId });

// ---------------- Formulários ----------------

export async function formFeriado(f = null, dataInicial = '') {
  if(!f)return formEvento(null,dataInicial);
  const r = await formulario({
    titulo: `Editar feriado: ${f.nome}`,
    campos: [
      { nome: 'data', rotulo: 'Data', tipo: 'data', obrigatorio: true, desabilitado: Boolean(f?.padrao) },
      { nome: 'nome', rotulo: 'Nome', obrigatorio: true, max: 120 },
      { nome: 'abrangencia', rotulo: 'Abrangência', tipo: 'select', vazio: false, opcoes: Object.entries(ABRANGENCIA).map(([valor, rotulo]) => ({ valor, rotulo })) },
      { nome: 'observacao', rotulo: 'Observação', largo: true, max: 300 },
    ],
    valores: f || { data: dataInicial || hojeISO(), abrangencia: 'EMPRESA' },
    botao: 'Pedir aprovação',
    aoEnviar: (d, opId) => pedir(f
      ? { entidade: 'FERIADO', acao: 'ALTERAR', alvo_id: f.id, versao: f.versao, dados: { ...f, ...d, data: f.padrao ? f.data : d.data } }
      : { entidade: 'FERIADO', acao: 'CRIAR', dados: { ...d, conta: true } }, opId),
  });
  if (r) avisar(aguardando(r));
  return r;
}

export {formEvento} from './calendario-evento-form.js';

export async function excluirItem(entidade, alvo) {
  const nome = entidade === 'FERIADO' ? alvo.nome : alvo.titulo;
  const r = await confirmar({
    titulo: entidade === 'FERIADO' ? 'Excluir feriado?' : 'Excluir evento?',
    descricao: `${nome} (${periodo(alvo)}) sai do calendário e do banco de horas depois da aprovação.`,
    botao: 'Pedir aprovação', perigo: true,
    aoEnviar: (_m, opId) => pedir({ entidade, acao: 'EXCLUIR', alvo_id: alvo.id, versao: alvo.versao }, opId),
  });
  if (r) avisar(aguardando(r));
  return r;
}

// Todo item abre em pop-up; ações de edição dependem dos dados autorizados pelo servidor.
export function abrirItem(ev, aoMudar) {
  const feriado = ev.feriado;
  const evento = ev.evento;
  const alvo = feriado || evento || {data:ev.inicio||ev.data,data_fim:ev.fim||ev.data,descricao:ev.descricao,local:ev.local,retorno:ev.retorno,hora_inicio:ev.hora_inicio,hora_fim:ev.hora_fim};
  const edita = Boolean(feriado || evento);
  const dlg = painel({
    titulo: feriado ? feriado.nome : evento?.titulo || ev.titulo,
    largo: false,
    corpo: h`<p><strong>${periodo(alvo)}</strong>${ev.sub ? h`<span class="sub">${ev.sub}</span>` : ''}</p>
      ${alvo.hora_inicio?h`<p>Horário: ${alvo.hora_inicio}${alvo.hora_fim?` a ${alvo.hora_fim}`:''}</p>`:''}
      ${(feriado?.observacao || alvo.descricao) ? h`<p>${feriado?.observacao || alvo.descricao}</p>` : ''}
      ${alvo.local?h`<p>Local: ${alvo.local}</p>`:''}${alvo.retorno?h`<p>Retorno: ${dataBR(alvo.retorno)}</p>`:''}
      ${edita?h`<div class="acoes"><button type="button" class="btn btn-perigo" data-cal-item="excluir">Excluir</button><button type="button" class="btn btn-principal" data-cal-item="editar">Editar</button></div>`:''}
      ${ev.link?h`<div class="acoes"><a class="btn" href="#/${ev.link}">Abrir detalhes</a></div>`:''}`,
  });
  dlg.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-cal-item]');
    if (!b || !edita) return;
    dlg.close();
    try {
      const entidade = feriado ? 'FERIADO' : 'EVENTO';
      const r = b.dataset.calItem === 'excluir' ? await excluirItem(entidade, alvo) : feriado ? await formFeriado(feriado) : await formEvento(evento);
      if (r) await aoMudar?.();
    } catch (err) { avisar(err.message, 'erro'); }
  });
}

// ---------------- O que muda (para quem pede e para quem aprova) ----------------

const CAMPOS = {
  FERIADO: [['data', 'Data', dataBR], ['nome', 'Nome'], ['abrangencia', 'Abrangência', (v) => ABRANGENCIA[v] || v], ['observacao', 'Observação']],
  EVENTO: [['titulo', 'Título'], ['tipo_nome', 'Tipo'], ['pessoa_nome', 'Para', (v) => v || 'Todos os funcionários'], ['data', 'Data', dataBR],
    ['data_fim', 'Data final', dataBR], ['hora_inicio', 'Início'], ['hora_fim', 'Término'], ['local','Local ou link'], ['retorno','Retorno',dataBR], ['descricao', 'Descrição']],
};

export function oQueMuda(m) {
  const linhas = CAMPOS[m.entidade].map(([k, rotulo, fmt = (v) => v ?? '']) => {
    const a = m.antes ? String(fmt(m.antes[k]) ?? '') : '';
    const d = m.dados ? String(fmt(m.dados[k]) ?? '') : '';
    if (m.acao === 'ALTERAR' && a === d) return null;
    if (!a && !d) return null;
    if (m.entidade === 'EVENTO' && k === 'data_fim' && (m.dados || m.antes).data_fim === (m.dados || m.antes).data) return null;
    return h`<dt>${rotulo}</dt><dd>${m.acao === 'ALTERAR' ? h`<del>${a || '—'}</del> → <ins>${d || '—'}</ins>` : (d || a)}</dd>`;
  }).filter(Boolean);
  return linhas.length ? h`<dl class="mudancas">${linhas}</dl>` : '';
}

async function cancelarPedido(mid) {
  const r = await confirmar({ titulo: 'Cancelar o pedido?', descricao: 'Nada muda no calendário.', botao: 'Cancelar o pedido',
    aoEnviar: (_m, opId) => api(`/api/calendario/mudancas/${mid}/cancelar`, { metodo: 'POST', dados: {}, opId }) });
  if (r) avisar('Pedido cancelado.');
  return r;
}

// ---------------- Aprovações › Calendário ----------------
// Para aprovar: os pedidos que a pessoa decide. Desde 18/12/2026 também os que aguardam outra pessoa (o ADM e o
// RH veem todos, para não pedir duas vezes), com Cancelar para quem pediu e para o ADM. Antes ficavam no Calendário.

export async function aprovarCalendario(el) {
  let todos = [];
  const carregar = async () => {
    todos = (await api('/api/calendario/mudancas')).mudancas;
    const decide = todos.filter((m) => m.decide);
    const esperando = todos.filter((m) => !m.decide);
    const eu = estado.usuario;
    el.innerHTML = h`${decide.length ? decide.map((m) => h`<section class="bloco"><h2>${m.resumo}</h2>
        <p class="sub">Pedido por ${m.solicitado_por_nome} em ${dataHora(m.criado_em)}</p>
        ${oQueMuda(m)}
        <div class="acoes"><button class="btn" data-cal="recusar" data-id="${m.id}">Recusar</button><button class="btn btn-principal" data-cal="aprovar" data-id="${m.id}">Aprovar</button></div></section>`)
      : h`<div class="bloco vazio-grande"><strong>Nenhuma mudança no calendário esperando por você.</strong></div>`}
      ${esperando.length ? h`<h2 class="cal-aguardando-titulo">Aguardando aprovação de outra pessoa</h2>${esperando.map((m) => h`<section class="bloco"><h2>${m.resumo}</h2>
        <p class="sub">Pedido por ${m.solicitado_por_nome} em ${dataHora(m.criado_em)} · aprova ${m.aprovador_nome || 'um ADM'}</p>
        ${oQueMuda(m)}
        ${m.solicitado_por === eu?.id || eu?.adm ? h`<div class="acoes"><button class="btn" data-cal="cancelar" data-id="${m.id}">Cancelar o pedido</button></div>` : ''}</section>`)}` : ''}`.toString();
  };
  el.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-cal]');
    if (!b) return;
    const m = todos.find((x) => String(x.id) === b.dataset.id);
    if (!m) return;
    try {
      if (b.dataset.cal === 'cancelar') {
        await cancelarPedido(m.id);
      } else if (b.dataset.cal === 'aprovar') {
        const r = await confirmar({ titulo: 'Aprovar a mudança?', descricao: m.resumo, botao: 'Aprovar',
          aoEnviar: (_m, opId) => api(`/api/calendario/mudancas/${m.id}/decidir`, { metodo: 'POST', dados: { aprovar: true }, opId }) });
        if (r) avisar('Aprovado. O calendário e o banco de horas já mudaram.');
      } else {
        const r = await formulario({ titulo: 'Recusar a mudança', descricao: m.resumo, botao: 'Recusar', perigo: true,
          campos: [{ nome: 'motivo', rotulo: 'Motivo', obrigatorio: true, largo: true, max: 500 }],
          aoEnviar: (d, opId) => api(`/api/calendario/mudancas/${m.id}/decidir`, { metodo: 'POST', dados: { aprovar: false, motivo: d.motivo }, opId }) });
        if (r) avisar(`Recusado. ${m.solicitado_por_nome} recebeu o motivo.`);
      }
    } catch (e) { avisar(e.message, 'erro'); }
    await carregar();
  });
  await carregar();
  return { recarregar: carregar };
}
