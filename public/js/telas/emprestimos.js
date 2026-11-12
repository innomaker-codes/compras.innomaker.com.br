import { estado, api, h, avisar, formulario, dialogoEnvio, painel, tabela, aoClicar, aoDigitar, cabecalho, abas, numeros, num, dataHora, normal, pode, campoHtml, selecionados } from '../ui.js';

const CONDICOES = { NORMAL: 'Em boas condições', DANIFICADO: 'Danificado', INCOMPLETO: 'Incompleto', MANUTENCAO: 'Precisa de manutenção' };
const gerente = () => pode('estoque', 'suprimentos');
const situacao = (em) => em.devolvido_em ? h`<span class="selo">Devolvido</span>` : em.atrasado ? h`<span class="selo perigo">Atrasado</span>` : h`<span class="selo alerta">Em posse</span>`;

export const emprestimosLava = {
  titulo: 'Empréstimos LAVA', ver: () => pode('solicitacao', 'estoque', 'suprimentos'),
  entidades: ['estoque', 'emprestimo_lava', 'configuracao'],
  async montar(el, params) {
    const permitidas = ['catalogo', 'meus', ...(gerente() ? ['todos', 'manutencoes'] : [])];
    let aba = permitidas.includes(params.get('aba')) ? params.get('aba') : 'catalogo';
    let busca = ''; let catalogo; let emprestimos = []; let manutencoes = [];
    el.innerHTML = h`${cabecalho('Empréstimos de equipamentos LAVA', 'Retire equipamentos com prazo de devolução e acompanhe o que está em sua posse.')}
      <div data-abas></div><div class="filtros"><label>Buscar<input type="search" data-filtro="busca" placeholder="Equipamento, série ou empréstimo"></label></div><div data-alerta></div><div data-kpis></div><div data-corpo></div>`.toString();
    const desenhar = () => {
      el.querySelector('[data-abas]').innerHTML = abas([['catalogo', 'Equipamentos'], ['meus', 'Meus empréstimos'], ...(gerente() ? [['todos', 'Todos os empréstimos'], ['manutencoes', 'Devoluções com problema']] : [])], aba).toString();
      el.querySelector('[data-alerta]').innerHTML = catalogo.bloqueado ? h`<p class="nota">Você tem empréstimo atrasado (${catalogo.atrasados.map((e) => e.codigo).join(', ')}). Devolva os itens para liberar novas retiradas.</p>`.toString() : '';
      const b = normal(busca);
      const corpo = el.querySelector('[data-corpo]');
      if (aba === 'catalogo') {
        const linhas = catalogo.itens.filter((e) => normal(`${e.nome} ${e.codigo} ${e.serie} ${e.referencia} ${e.local_nome}`).includes(b));
        el.querySelector('[data-kpis]').innerHTML = numeros([['Equipamentos no catálogo', String(catalogo.itens.length)], ['Com disponibilidade', String(catalogo.itens.filter((e) => Number(e.disponivel) > 0).length)], ['Em posse', num(catalogo.itens.reduce((s, e) => s + Number(e.em_posse), 0))], ['Separados para manutenção', num(catalogo.itens.reduce((s, e) => s + Number(e.em_manutencao), 0))]]).toString();
        corpo.innerHTML = h`<div class="acoes emprestimos-acoes">${pode('solicitacao') ? h`<button class="btn btn-principal" data-acao="solicitar" ${catalogo.bloqueado ? 'disabled' : ''}>Solicitar empréstimo</button>` : ''}${pode('estoque') ? h`<button class="btn" data-acao="disponibilizar">Disponibilizar equipamento</button><a class="btn" href="#/estoque">Abrir inventário</a>` : ''}</div>
          ${tabela({ linhas, vazio: catalogo.itens.length ? 'Nenhum equipamento com essa busca.' : 'O catálogo LAVA ainda não tem equipamentos. O Estoque pode disponibilizar ativos e equipamentos técnicos do inventário.', selecionar: pode('solicitacao') && !catalogo.bloqueado ? { habilitado: (e) => Number(e.disponivel) > 0 } : null, colunas: [
            { titulo: 'Equipamento', ordem: (e) => e.nome, valor: (e) => h`<strong>${e.nome}</strong><span class="sub">${e.codigo}${e.serie ? ` · Série ${e.serie}` : ''}</span><span class="sub">${e.referencia || e.descricao}</span>` },
            { titulo: 'Local', valor: (e) => e.local_nome || '—' },
            { titulo: 'Disponível', classe: 'num', valor: (e) => h`<strong>${num(e.disponivel)}</strong> ${e.unidade}` },
            { titulo: 'Em posse', classe: 'num', valor: (e) => num(e.em_posse) },
            { titulo: 'Manutenção', classe: 'num', valor: (e) => num(e.em_manutencao) },
            { titulo: 'Manual', valor: (e) => /^https?:\/\//i.test(e.manual) ? h`<a href="${e.manual}" target="_blank" rel="noopener noreferrer">Abrir manual</a>` : e.manual || '—' },
          ] })}<p class="contagem">Marque os equipamentos e use Solicitar empréstimo. O prazo começa ao confirmar a retirada.</p>`.toString();
      } else if (aba === 'manutencoes') {
        const linhas = manutencoes.filter((m) => normal(`${m.codigo} ${m.nome} ${m.serie} ${m.descricao} ${m.emprestimo_codigo}`).includes(b));
        el.querySelector('[data-kpis]').innerHTML = numeros([['Pendências abertas', String(manutencoes.filter((m) => !m.concluida_em).length)], ['Concluídas', String(manutencoes.filter((m) => m.concluida_em).length)]]).toString();
        corpo.innerHTML = h`<p class="nota">As unidades com problema ficam separadas do saldo disponível até a liberação após reparo ou reposição.</p>${tabela({ linhas, vazio: 'Nenhuma devolução com problema registrada.', colunas: [
          { titulo: 'Equipamento', valor: (m) => h`${m.nome}<span class="sub">${m.codigo}${m.serie ? ` · ${m.serie}` : ''}</span>` },
          { titulo: 'Quantidade', classe: 'num', valor: (m) => `${num(m.quantidade)} ${m.unidade}` },
          { titulo: 'Origem / Problema', valor: (m) => h`${m.emprestimo_codigo} · ${m.usuario_nome}<span class="sub">${m.descricao}</span>` },
          { titulo: 'Situação', valor: (m) => m.concluida_em ? h`<span class="selo">Liberado</span><span class="sub">${dataHora(m.concluida_em)} · ${m.solucao}</span>` : h`<span class="selo alerta">Separado para manutenção</span>` },
          { titulo: '', valor: (m) => !m.concluida_em ? h`<button class="btn btn-pequeno" data-acao="liberar" data-id="${m.id}">Liberar equipamento</button>` : '' },
        ] })}`.toString();
      } else {
        const linhas = emprestimos.filter((em) => normal(`${em.codigo} ${em.usuario_nome} ${(em.itens || []).map((i) => `${i.nome} ${i.codigo} ${i.serie}`).join(' ')}`).includes(b));
        el.querySelector('[data-kpis]').innerHTML = numeros([['Em posse', String(emprestimos.filter((em) => !em.devolvido_em).length)], ['Atrasados', String(emprestimos.filter((em) => em.atrasado).length)], ['Devolvidos', String(emprestimos.filter((em) => em.devolvido_em).length)]]).toString();
        corpo.innerHTML = tabela({ linhas, vazio: 'Nenhum empréstimo registrado.', colunas: [
          { titulo: 'Empréstimo', ordem: (em) => em.codigo, valor: (em) => h`<button class="link forte" data-acao="ver" data-id="${em.id}">${em.codigo}</button><span class="sub">${em.usuario_nome} · ${dataHora(em.criado_em)}</span>` },
          { titulo: 'Equipamentos', valor: (em) => h`${(em.itens || []).map((i) => h`<span class="sub">${i.nome} · ${num(i.pendente)} ${i.unidade} pendente(s)</span>`)}` },
          { titulo: 'Devolver até', ordem: (em) => em.prazo_em, valor: (em) => dataHora(em.prazo_em) },
          { titulo: 'Situação', valor: situacao },
          { titulo: '', valor: (em) => h`<button class="btn btn-pequeno" data-acao="ver" data-id="${em.id}">${em.devolvido_em ? 'Histórico' : 'Abrir / Devolver'}</button>` },
        ] }).toString();
      }
    };
    const carregar = async () => {
      catalogo = await api('/api/emprestimos-lava/catalogo');
      if (aba === 'manutencoes') manutencoes = await api('/api/emprestimos-lava/manutencoes');
      else if (aba !== 'catalogo') emprestimos = await api(`/api/emprestimos-lava?escopo=${aba === 'todos' ? 'todos' : 'meus'}`);
      desenhar();
    };
    aoDigitar(el, (_, v) => { busca = v; desenhar(); });
    aoClicar(el, {
      aba: async (a) => { aba = a; await carregar(); },
      ver: (id) => abrirEmprestimo(id, carregar),
      disponibilizar: () => disponibilizar(carregar),
      solicitar: async () => {
        const ids = new Set(selecionados(el));
        const itens = catalogo.itens.filter((e) => ids.has(String(e.id)));
        if (!itens.length) return avisar('Marque os equipamentos que deseja retirar.', 'erro');
        await retirar(itens, catalogo.prazos, async () => { aba = 'meus'; await carregar(); });
      },
      liberar: (id) => {
        const m = manutencoes.find((x) => String(x.id) === id);
        return formulario({ titulo: `Liberar ${m.nome}`, descricao: `${num(m.quantidade)} ${m.unidade} voltará(ão) ao saldo disponível. Confira o reparo ou a reposição antes de liberar.`, campos: [{ nome: 'solucao', rotulo: 'Solução / justificativa da liberação', tipo: 'textarea', max: 500, obrigatorio: true }], botao: 'Liberar equipamento',
          aoEnviar: async (d, opId) => { const r = await api(`/api/emprestimos-lava/manutencoes/${m.id}/concluir`, { metodo: 'POST', opId, dados: { ...d, versao: m.versao } }); avisar('Equipamento liberado.'); await carregar(); return r; } });
      },
    });
    await carregar(); if (params.get('id')) await abrirEmprestimo(params.get('id'), carregar);
    return { recarregar: carregar };
  },
};

async function disponibilizar(aoConcluir) {
  const estoque = (await api('/api/estoque')).filter((e) => ['ATI', 'TEC'].includes(e.prefixo) && !e.emprestavel_lava);
  if (!estoque.length) return avisar('Nenhum equipamento novo para disponibilizar. Cadastre um ativo ou equipamento técnico no inventário.', 'erro');
  await formulario({ titulo: 'Disponibilizar equipamento no LAVA', descricao: 'O equipamento passa a aparecer no catálogo de empréstimos. Seu ID e histórico do inventário são preservados.', pedirMotivo: true, campos: [
    { nome: 'estoque_id', rotulo: 'Equipamento do inventário', tipo: 'select', opcoes: estoque.map((e) => ({ valor: e.id, rotulo: `${e.codigo} · ${e.nome}${e.serie ? ` · ${e.serie}` : ''}` })), obrigatorio: true, largo: true },
  ], aoEnviar: async (d, opId) => {
    const e = estoque.find((x) => String(x.id) === d.estoque_id);
    const r = await api(`/api/estoque/${e.id}`, { metodo: 'PUT', opId, dados: { ...e, emprestavel_lava: true, motivo: d.motivo } });
    avisar('Equipamento disponibilizado no LAVA.'); await aoConcluir(); return r;
  } });
}

async function retirar(itens, prazos, aoConcluir) {
  await dialogoEnvio({ titulo: 'Solicitar empréstimo LAVA', descricao: 'Ao confirmar, a retirada é registrada e os equipamentos ficam em sua posse até a devolução.', largo: true, botao: 'Confirmar retirada',
    corpo: h`<div class="campos">${campoHtml({ nome: 'prazo_horas', rotulo: 'Prazo para devolução', tipo: 'select', obrigatorio: true, opcoes: prazos.map((p) => ({ valor: p.horas, rotulo: p.nome })) }, 24)}
      ${campoHtml({ nome: 'observacao', rotulo: 'Finalidade / observação', tipo: 'textarea', max: 1000 })}</div><h3>Equipamentos selecionados</h3>
      ${itens.map((e) => h`<div class="emprestimo-linha"><div><strong>${e.nome}</strong><span class="sub">${e.codigo}${e.serie ? ` · Série ${e.serie}` : ''} · ${e.local_nome || 'Sem local'}</span></div>${campoHtml({ nome: `qtd-${e.id}`, rotulo: `Quantidade (${e.unidade})`, tipo: 'decimal', obrigatorio: true, ajuda: `${num(e.disponivel)} disponível(is)` }, 1)}</div>`)}`,
    validar: (form) => !form.reportValidity() ? 'Confira os campos obrigatórios.' : null,
    aoEnviar: async (form, opId) => {
      const r = await api('/api/emprestimos-lava', { metodo: 'POST', opId, dados: { prazo_horas: form.elements.prazo_horas.value, observacao: form.elements.observacao.value,
        itens: itens.map((e) => ({ estoque_id: e.id, quantidade: form.elements[`qtd-${e.id}`].value })) } });
      avisar(`${r.codigo}: retirada registrada. Prazo: ${dataHora(r.prazo_em)}.`); await aoConcluir(); return r;
    },
  });
}

async function abrirEmprestimo(id, aoConcluir) {
  const em = await api(`/api/emprestimos-lava/${id}`);
  const dlg = painel({ titulo: em.codigo, descricao: `${em.usuario_nome} · retirado em ${dataHora(em.criado_em)}`, lateral: true, corpo: h`${situacao(em)}
    <dl class="ficha"><dt>Devolver até</dt><dd>${dataHora(em.prazo_em)}</dd><dt>Finalidade / observação</dt><dd>${em.observacao || '—'}</dd>${em.devolvido_em ? h`<dt>Devolvido em</dt><dd>${dataHora(em.devolvido_em)}</dd>` : ''}</dl>
    ${!em.devolvido_em && (em.usuario_id === estado.usuario.id || gerente()) ? h`<p><button class="btn btn-principal" data-devolver>Registrar devolução</button></p>` : ''}
    ${tabela({ linhas: em.itens, colunas: [
      { titulo: 'Equipamento', valor: (i) => h`${i.nome}<span class="sub">${i.codigo}${i.serie ? ` · ${i.serie}` : ''} · ${i.local_nome || '—'}</span>` },
      { titulo: 'Retirado', classe: 'num', valor: (i) => `${num(i.quantidade)} ${i.unidade}` }, { titulo: 'Devolvido', classe: 'num', valor: (i) => num(i.devolvida) }, { titulo: 'Pendente', classe: 'num', valor: (i) => num(i.pendente) },
    ] })}<h3>Devoluções registradas</h3>${tabela({ linhas: em.devolucoes, vazio: 'Nenhuma devolução registrada.', colunas: [
      { titulo: 'Data / Equipamento', valor: (d) => h`${dataHora(d.criado_em)}<span class="sub">${d.nome} · ${d.registrado_por}</span>` },
      { titulo: 'Quantidade', classe: 'num', valor: (d) => `${num(d.quantidade)} ${d.unidade}` },
      { titulo: 'Condição', valor: (d) => h`${CONDICOES[d.condicao]}<span class="sub">${d.descricao}${d.quantidade_problema ? ` · ${num(d.quantidade_problema)} com problema` : ''}</span>${d.manutencao_id ? h`<span class="selo ${d.manutencao_concluida_em ? '' : 'alerta'}">${d.manutencao_concluida_em ? 'Liberado após manutenção' : 'Separado para manutenção'}</span>` : ''}` },
    ] })}` });
  dlg.querySelector('[data-devolver]')?.addEventListener('click', () => devolver(em, async () => { dlg.close(); await aoConcluir(); }).catch((e) => avisar(e.message, 'erro')));
}

async function devolver(em, aoConcluir) {
  const itens = em.itens.filter((i) => Number(i.pendente) > 0);
  const condicoes = Object.entries(CONDICOES).map(([valor, rotulo]) => ({ valor, rotulo }));
  await dialogoEnvio({ titulo: `Devolver ${em.codigo}`, descricao: 'Informe 0 nos itens que continuarão em sua posse. Quantidades com problema ficam separadas do saldo disponível.', largo: true, botao: 'Confirmar devolução',
    corpo: h`${itens.map((i) => h`<fieldset class="despesa"><legend>${i.nome} · ${i.codigo}</legend><p class="sub">Pendente: ${num(i.pendente)} ${i.unidade}${i.serie ? ` · Série ${i.serie}` : ''}</p><div class="campos">
      ${campoHtml({ nome: `qtd-${i.id}`, rotulo: 'Quantidade devolvida', tipo: 'decimal', obrigatorio: true }, i.pendente)}
      ${campoHtml({ nome: `condicao-${i.id}`, rotulo: 'Condição do equipamento', tipo: 'select', opcoes: condicoes, vazio: false }, 'NORMAL')}
      ${campoHtml({ nome: `problema-${i.id}`, rotulo: 'Quantidade com problema', tipo: 'decimal' }, 0)}
      ${campoHtml({ nome: `descricao-${i.id}`, rotulo: 'Descrição do problema', tipo: 'textarea', max: 1000 })}</div></fieldset>`)}`,
    validar: (form) => !form.reportValidity() ? 'Confira os campos obrigatórios.' : null,
    aoEnviar: async (form, opId) => {
      const dados = itens.map((i) => ({ item_id: i.id, quantidade: form.elements[`qtd-${i.id}`].value, condicao: form.elements[`condicao-${i.id}`].value, quantidade_problema: form.elements[`problema-${i.id}`].value, descricao: form.elements[`descricao-${i.id}`].value }))
        .filter((i) => Number(String(i.quantidade).replace(/\./g, '').replace(',', '.')) !== 0);
      if (!dados.length) throw new Error('Informe uma quantidade para devolver.');
      const r = await api(`/api/emprestimos-lava/${em.id}/devolucoes`, { metodo: 'POST', opId, dados: { versao: em.versao, itens: dados } });
      avisar('Devolução registrada.'); await aoConcluir(); return r;
    },
  });
}
