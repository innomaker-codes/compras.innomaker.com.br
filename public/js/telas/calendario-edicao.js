// Feriados e eventos editados no Calendário (17/12/2026). O ADM e o RH pedem (novo, editar, excluir); nada muda
// até o Diretor da Diretoria aprovar (Aprovações › Calendário). Quem pediu não aprova: o pedido do próprio
// Diretor (ou sem Diretor na Diretoria) vai para o ADM.
import { api, h, avisar, formulario, confirmar, painel, dataBR, dataHora, hojeISO, opcoesPessoas, estado } from '../ui.js';

export const ABRANGENCIA = { NACIONAL: 'Nacional', ESTADUAL: 'Estadual (RJ)', MUNICIPAL: 'Municipal (Niterói)', EMPRESA: 'Da empresa' };
const periodo = (e) => `${dataBR(e.data)}${e.data_fim && e.data_fim !== e.data ? ` a ${dataBR(e.data_fim)}` : ''}`;
const aguardando = (r) => `Pedido enviado. Aguardando aprovação de ${r?.aprovador_nome || 'um ADM'}.`;

const pedir = (corpo, opId) => api('/api/calendario/mudancas', { metodo: 'POST', dados: corpo, opId });

// ---------------- Formulários ----------------

export async function formFeriado(f = null, dataInicial = '') {
  const r = await formulario({
    titulo: f ? `Editar feriado: ${f.nome}` : 'Novo feriado',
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

export async function formEvento(e = null, dataInicial = '') {
  const tipos = await api('/api/rh/tipos-evento');
  const ativos = tipos.filter((t) => t.ativo || (e && t.id === e.tipo_id));
  if (!ativos.length) { avisar('Nenhum tipo de evento ativo. Cadastre ou ative um em ADM › Configurações › Estrutura organizacional.', 'erro'); return null; }
  const pessoas = await opcoesPessoas();
  const r = await formulario({
    titulo: e ? `Editar evento: ${e.titulo}` : 'Novo evento',
    largo: true,
    campos: [
      { nome: 'titulo', rotulo: 'Título', obrigatorio: true, max: 140, largo: true },
      { nome: 'tipo_id', rotulo: 'Tipo', tipo: 'select', obrigatorio: true,
        opcoes: ativos.map((t) => ({ valor: t.id, rotulo: `${t.icone} ${t.nome}${t.abona ? ' · abona horas' : ''}${t.dobra ? ' · horas em dobro' : ''}` })) },
      { nome: 'usuario_id', rotulo: 'Só para uma pessoa', tipo: 'select', vazio: 'Todos os funcionários', opcoes: pessoas },
      { nome: 'data', rotulo: 'Data', tipo: 'data', obrigatorio: true },
      { nome: 'data_fim', rotulo: 'Data final', tipo: 'data' },
      { nome: 'hora_inicio', rotulo: 'Início', tipo: 'hora' },
      { nome: 'hora_fim', rotulo: 'Término', tipo: 'hora' },
      { nome: 'descricao', rotulo: 'Descrição', tipo: 'textarea', max: 1000 },
    ],
    valores: e || { data: dataInicial || hojeISO() },
    aoMontar: (_dlg, form) => {
      const mostrar = (nome, sim) => { form.elements[nome].closest('.campo').hidden = !sim; };
      const atualizar = () => {
        const modo = tipos.find((x) => String(x.id) === form.elements.tipo_id.value)?.modo || 'DIA';
        mostrar('data_fim', modo === 'PERIODO');
        mostrar('hora_inicio', modo === 'HORAS');
        mostrar('hora_fim', modo === 'HORAS');
        form.elements.data.closest('.campo').querySelector('span').textContent = modo === 'PERIODO' ? 'Data inicial *' : 'Data *';
      };
      form.elements.tipo_id.addEventListener('change', atualizar);
      atualizar();
    },
    botao: 'Pedir aprovação',
    aoEnviar: (d, opId) => pedir(e
      ? { entidade: 'EVENTO', acao: 'ALTERAR', alvo_id: e.id, versao: e.versao, dados: d }
      : { entidade: 'EVENTO', acao: 'CRIAR', dados: d }, opId),
  });
  if (r) avisar(aguardando(r));
  return r;
}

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

// Clique num feriado ou evento (ADM e RH): os dados e os botões Editar e Excluir.
export function abrirItem(ev, aoMudar) {
  const feriado = ev.feriado;
  const evento = ev.evento;
  const alvo = feriado || evento;
  const dlg = painel({
    titulo: feriado ? feriado.nome : evento.titulo,
    largo: false,
    corpo: h`<p><strong>${periodo(alvo)}</strong>${ev.sub ? h`<span class="sub">${ev.sub}</span>` : ''}</p>
      ${(feriado?.observacao || evento?.descricao) ? h`<p>${feriado?.observacao || evento?.descricao}</p>` : ''}
      <div class="acoes"><button type="button" class="btn btn-perigo" data-cal-item="excluir">Excluir</button><button type="button" class="btn btn-principal" data-cal-item="editar">Editar</button></div>`,
  });
  dlg.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-cal-item]');
    if (!b) return;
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
    ['data_fim', 'Data final', dataBR], ['hora_inicio', 'Início'], ['hora_fim', 'Término'], ['descricao', 'Descrição']],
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

// Faixa "Aguardando aprovação" no Calendário (só para quem pede: o ADM e o RH).
export function faixaPendentes(lista) {
  if (!lista.length) return '';
  const eu = estado.usuario;
  return h`<section class="cal-pendentes"><strong>Aguardando aprovação</strong><ul>${lista.map((m) => h`<li>
    <span>${m.resumo}<span class="sub">${m.solicitado_por_nome} · ${dataHora(m.criado_em)} · aprova ${m.aprovador_nome || 'um ADM'}</span></span>
    ${m.solicitado_por === eu.id || eu.adm ? h`<button type="button" class="btn btn-pequeno" data-cal="cancelar" data-id="${m.id}">Cancelar</button>` : ''}</li>`)}</ul></section>`;
}

export async function cancelarPedido(mid) {
  const r = await confirmar({ titulo: 'Cancelar o pedido?', descricao: 'Nada muda no calendário.', botao: 'Cancelar o pedido',
    aoEnviar: (_m, opId) => api(`/api/calendario/mudancas/${mid}/cancelar`, { metodo: 'POST', dados: {}, opId }) });
  if (r) avisar('Pedido cancelado.');
  return r;
}

// ---------------- Aprovações › Calendário ----------------

export async function aprovarCalendario(el) {
  let lista = [];
  const carregar = async () => {
    lista = (await api('/api/calendario/mudancas')).mudancas.filter((m) => m.decide);
    el.innerHTML = (lista.length ? h`${lista.map((m) => h`<section class="bloco"><h2>${m.resumo}</h2>
        <p class="sub">Pedido por ${m.solicitado_por_nome} em ${dataHora(m.criado_em)}</p>
        ${oQueMuda(m)}
        <div class="acoes"><button class="btn" data-cal="recusar" data-id="${m.id}">Recusar</button><button class="btn btn-principal" data-cal="aprovar" data-id="${m.id}">Aprovar</button></div></section>`)}`
      : h`<div class="bloco vazio-grande"><strong>Nenhuma mudança no calendário esperando por você.</strong></div>`).toString();
  };
  el.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-cal]');
    if (!b) return;
    const m = lista.find((x) => String(x.id) === b.dataset.id);
    if (!m) return;
    try {
      if (b.dataset.cal === 'aprovar') {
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
