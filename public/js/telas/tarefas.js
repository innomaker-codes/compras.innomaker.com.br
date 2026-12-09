// Tarefas (decisões de 09/12/2026): a aba de cada pessoa com as tarefas do cronograma dos projetos e as
// avulsas. Servidor em src/routes/tarefas.js; regras em src/lib/tarefas.js.
//  - Comigo: o que recebi. Começo, anoto (só eu e quem confere vemos), converso com quem confere e concluo.
//  - Para conferir: o que concluíram e espera a minha conferência (confiro ou devolvo com o motivo).
//  - Que passei: as avulsas que passei e as do cronograma que criei para outra pessoa.
//  - Concluídas: o histórico.
// Gerente, Gestor ou Diretor de alguma área ou projeto, e o ADM, passam tarefas avulsas ("Nova tarefa").
import {
  api, h, avisar, formulario, confirmar, painel, tabela, acoes, cabecalho, dataBR, dataHora, opcoesPessoas, opcoesCentros, estado,
} from '../ui.js';
import { pedir, clicar } from './engenharia.js';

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

export const tarefas = {
  titulo: 'Tarefas',
  entidades: ['tarefa', 'cronograma'],
  async montar(el, params) {
    let escopo = ESCOPOS.some(([e]) => e === params?.get('escopo')) ? params.get('escopo') : 'comigo';
    let dados = { itens: [], contagens: {} };
    const carregar = async () => {
      dados = await api(`/api/tarefas?escopo=${escopo}`);
      const pessoa = { comigo: 'De', conferir: 'Com', passei: 'Com', concluidas: 'Com' }[escopo];
      el.innerHTML = h`${cabecalho('Tarefas', 'As tarefas que você recebeu (dos cronogramas e avulsas), as que esperam a sua conferência e as que você passou.',
        dados.pode_criar ? h`<button class="btn btn-principal" data-acao="nova">Nova tarefa</button>` : '')}
        <div class="filtros"><div class="segmentos"><div role="group" aria-label="Tarefas">${ESCOPOS.map(([v, r]) => h`<button type="button" class="segmento" data-acao="escopo" data-id="${v}" aria-pressed="${String(escopo === v)}">${r}${dados.contagens[v] ? ` (${dados.contagens[v]})` : ''}</button>`)}</div></div></div>
        ${tabela({
          linhas: dados.itens.map((x) => ({ ...x, chave: `${x.tipo}-${x.id}` })),
          vazio: { comigo: 'Nenhuma tarefa com você agora.', conferir: 'Nenhuma tarefa esperando a sua conferência.', passei: 'Nenhuma tarefa que você passou está em aberto.', concluidas: 'Nenhuma tarefa concluída ainda.' }[escopo],
          classeLinha: (x) => (x.atrasada ? 'atrasada' : x.conferencia === 'DEVOLVIDA' && escopo === 'comigo' ? 'destaque' : ''),
          colunas: [
            { titulo: 'Tarefa', ordem: (x) => x.titulo, valor: (x) => h`<a href="#" class="forte" data-acao="abrir" data-id="${x.chave}">${x.titulo}</a><span class="sub">${x.tipo === 'eng' ? `Cronograma · ${x.contexto}` : x.contexto ? `Avulsa · ${x.contexto}` : 'Avulsa'}</span>` },
            { titulo: 'Prazo', ordem: (x) => x.prazo || '9999', valor: (x) => (x.prazo ? dataBR(x.prazo) : '—') },
            { titulo: 'Situação', valor: (x) => situacaoDe(x) },
            { titulo: pessoa, valor: (x) => (escopo === 'comigo' ? x.criado_por_nome || '—' : x.responsavel_nome || '—') },
            { titulo: 'Conversa', classe: 'num', valor: (x) => (x.mensagens ? String(x.mensagens) : '—') },
            { titulo: '', valor: (x) => acoes([{ acao: 'abrir', id: x.chave, rotulo: escopo === 'conferir' ? 'Conferir' : 'Abrir', principal: escopo === 'conferir' }]) },
          ],
        })}`.toString();
    };
    clicar(el, {
      escopo: async (e) => { escopo = e; await carregar(); },
      abrir: (chave) => abrirTarefa(chave, carregar),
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
      },
    });
    await carregar();
    // Aviso ou link direto: abre a tarefa (ver=eng-12 ou ver=avulsa-3).
    const ver = params?.get('ver');
    if (/^(eng|avulsa)-\d+$/.test(ver || '')) await abrirTarefa(ver, carregar);
    return { recarregar: carregar };
  },
};
