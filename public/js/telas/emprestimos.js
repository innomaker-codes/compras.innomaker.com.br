import { estado, api, h, avisar, formulario, dialogoEnvio, painel, tabela, aoClicar, aoDigitar, cabecalho, abas, numeros, num, dataHora, normal, pode, campoHtml, selecionados, confirmar, codigoPequeno, opcoesLocais, emCache } from '../ui.js';
import { verMaisItem, miniatura } from './estoque.js';

const CONDICOES = { NORMAL: 'Em boas condições', DANIFICADO: 'Danificado', INCOMPLETO: 'Incompleto', MANUTENCAO: 'Precisa de manutenção' };
const gerente = () => pode('estoque', 'suprimentos');
const situacao = (em) => em.devolvido_em ? h`<span class="selo">Devolvido</span>` : em.atrasado ? h`<span class="selo perigo">Atrasado</span>` : h`<span class="selo alerta">Em posse</span>`;

export const emprestimosLava = {
  titulo: 'Empréstimos LAVA', ver: () => pode('solicitacao', 'estoque', 'suprimentos'),
  entidades: ['estoque', 'emprestimo_lava', 'emprestimo_kit', 'configuracao'],
  async montar(el, params) {
    const permitidas = ['catalogo', 'meus', ...(gerente() ? ['armarios', 'todos', 'manutencoes'] : [])];
    let aba = permitidas.includes(params.get('aba')) ? params.get('aba') : 'catalogo';
    let busca = ''; let armario = ''; let catalogo; let emprestimos = []; let manutencoes = [];
    // Equipamentos de um kit, com o que há disponível de cada um no catálogo.
    const itensDoKit = (k) => k.itens.map((ki) => ({ ...(catalogo.itens.find((e) => e.id === ki.estoque_id) || { id: ki.estoque_id, nome: 'Equipamento fora do catálogo', disponivel: 0, unidade: '' }), qtdKit: Number(ki.quantidade) }));
    const kitDisponivel = (k) => itensDoKit(k).every((i) => Number(i.disponivel) >= i.qtdKit);
    const cartaoKit = (k) => {
      const itens = itensDoKit(k);
      const ok = kitDisponivel(k);
      return h`<article class="kit">
        <header><h3>${k.nome}</h3><span class="selo ${ok ? '' : 'alerta'}">${ok ? 'Disponível' : 'Falta item'}</span></header>
        ${k.descricao ? h`<p class="sub">${k.descricao}</p>` : ''}
        <ul class="kit-itens">${itens.map((i) => h`<li class="${Number(i.disponivel) >= i.qtdKit ? '' : 'falta'}">${miniatura(i)}<span>${num(i.qtdKit)} ${i.unidade} · ${i.nome}${Number(i.disponivel) < i.qtdKit ? h` <em>(${num(i.disponivel)} disponível)</em>` : ''}</span></li>`)}</ul>
        <div class="acoes">${pode('solicitacao') ? h`<button class="btn btn-principal btn-pequeno" data-acao="solicitarKit" data-id="${k.id}" ${!ok || catalogo.bloqueado ? 'disabled' : ''}>Solicitar este kit</button>` : ''}
          ${gerente() ? h`<button class="btn btn-pequeno" data-acao="editarKit" data-id="${k.id}">Editar</button><button class="btn btn-pequeno btn-perigo" data-acao="excluirKit" data-id="${k.id}">Excluir</button>` : ''}</div>
      </article>`;
    };
    el.innerHTML = h`${cabecalho('Empréstimos de equipamentos LAVA', 'Retire equipamentos com prazo de devolução e acompanhe o que está em sua posse.')}
      <div data-abas></div><div class="filtros"><label>Buscar<input type="search" data-filtro="busca" placeholder="Equipamento, série, armário ou empréstimo"></label><span class="filtro-extra" data-armarios></span></div><div data-alerta></div><div data-kpis></div><div data-corpo></div>`.toString();
    const desenhar = () => {
      el.querySelector('[data-abas]').innerHTML = abas([['catalogo', 'Equipamentos'], ['meus', 'Meus empréstimos'], ...(gerente() ? [['armarios', 'Armários'], ['todos', 'Todos os empréstimos'], ['manutencoes', 'Devoluções com problema']] : [])], aba).toString();
      el.querySelector('[data-alerta]').innerHTML = catalogo.bloqueado ? h`<p class="nota">Você tem empréstimo atrasado (${catalogo.atrasados.map((e) => e.codigo).join(', ')}). Devolva os itens para liberar novas retiradas.</p>`.toString() : '';
      const b = normal(busca);
      const corpo = el.querySelector('[data-corpo]');
      const armarios = [...new Map(catalogo.itens.map((e) => [String(e.local_id ?? ''), e.local_nome || 'Sem local'])).entries()].sort((x, y) => x[1].localeCompare(y[1], 'pt-BR'));
      el.querySelector('[data-armarios]').innerHTML = ['catalogo', 'armarios'].includes(aba) && armarios.length > 1
        ? h`<label>Armário<select data-filtro="armario"><option value="">Todos</option>${armarios.map(([v, r]) => (v === armario ? h`<option value="${v}" selected>${r}</option>` : h`<option value="${v}">${r}</option>`))}</select></label>`.toString() : '';
      const doArmario = (e) => !armario || String(e.local_id ?? '') === armario;
      if (aba === 'armarios') {
        const itens = catalogo.itens.filter((e) => doArmario(e) && normal(`${e.nome} ${e.codigo} ${e.serie} ${e.local_nome} ${(e.posse || []).map((p) => p.usuario_nome).join(' ')}`).includes(b));
        const grupos = armarios.map(([v, r]) => [r, itens.filter((e) => String(e.local_id ?? '') === v)]).filter(([, l]) => l.length);
        el.querySelector('[data-kpis]').innerHTML = numeros([['Armários', String(armarios.length)], ['Equipamentos', String(catalogo.itens.length)], ['Emprestados agora', String(catalogo.itens.filter((e) => (e.posse || []).length).length)], ['Com empréstimo atrasado', String(catalogo.itens.filter((e) => (e.posse || []).some((p) => p.atrasado)).length)]]).toString();
        corpo.innerHTML = (grupos.length ? h`${grupos.map(([nome, l]) => h`<section class="bloco armario">
            <header><h2>${nome.split(' › ').pop()}</h2><span class="sub">${nome.includes(' › ') ? `${nome}. ` : ''}${l.length} ${l.length === 1 ? 'equipamento' : 'equipamentos'}, ${l.filter((e) => (e.posse || []).length).length} emprestado(s) agora</span></header>
            ${tabela({ linhas: l, colunas: [
              { titulo: '', valor: (e) => h`<button type="button" class="miniatura-botao" data-acao="vermais" data-id="${e.id}" aria-label="Ver mais de ${e.nome}">${miniatura(e)}</button>` },
              { titulo: 'Equipamento', ordem: (e) => e.nome, valor: (e) => h`<button type="button" class="link forte" data-acao="vermais" data-id="${e.id}">${e.nome}</button><span class="sub">${e.codigo}${e.serie ? ` · Série ${e.serie}` : ''}</span>` },
              { titulo: 'No armário', classe: 'num', valor: (e) => (e.bloqueio_manutencao ? h`<span class="selo perigo" title="${e.bloqueio_manutencao}">Indisponível</span>` : h`<strong>${num(e.disponivel)}</strong> ${e.unidade}`) },
              { titulo: 'Com quem está', valor: (e) => ((e.posse || []).length ? h`${e.posse.map((p) => h`<button type="button" class="link posse ${p.atrasado ? 'atrasado' : ''}" data-acao="ver" data-id="${p.emprestimo_id}">${p.usuario_nome}: ${num(p.quantidade)} ${e.unidade}, ${p.atrasado ? 'atrasado desde' : 'até'} ${dataHora(p.prazo_em)}</button>`)}` : h`<span class="sub">Ninguém</span>`) },
              { titulo: 'Manutenção', classe: 'num', valor: (e) => num(e.em_manutencao) },
            ] })}</section>`)}` : h`<p class="vazio">Nenhum equipamento com esses filtros.</p>`).toString();
        return;
      }
      if (aba === 'catalogo') {
        const linhas = catalogo.itens.filter((e) => doArmario(e) && normal(`${e.nome} ${e.codigo} ${e.serie} ${e.referencia} ${e.local_nome}`).includes(b));
        el.querySelector('[data-kpis]').innerHTML = numeros([['Equipamentos no catálogo', String(catalogo.itens.length)], ['Com disponibilidade', String(catalogo.itens.filter((e) => Number(e.disponivel) > 0).length)], ['Em posse', num(catalogo.itens.reduce((s, e) => s + Number(e.em_posse), 0))], ['Separados para manutenção', num(catalogo.itens.reduce((s, e) => s + Number(e.em_manutencao), 0))]]).toString();
        const kits = catalogo.kits.filter((k) => !b || normal(`${k.nome} ${k.descricao} ${itensDoKit(k).map((i) => i.nome).join(' ')}`).includes(b));
        corpo.innerHTML = h`<div class="acoes emprestimos-acoes">${pode('solicitacao') ? h`<button class="btn btn-principal" data-acao="solicitar" ${catalogo.bloqueado ? 'disabled' : ''}>Solicitar empréstimo</button>` : ''}${gerente() ? h`<button class="btn" data-acao="novoKit">Montar kit</button>` : ''}${pode('estoque') ? h`<button class="btn" data-acao="disponibilizar">Guardar equipamento no LAVA</button><a class="btn" href="#/estoque">Abrir inventário</a>` : ''}</div>
          ${kits.length ? h`<h2 class="titulo-secao">Kits prontos</h2><div class="kits">${kits.map((k) => cartaoKit(k))}</div><h2 class="titulo-secao">Equipamentos</h2>` : ''}
          ${tabela({ linhas, vazio: catalogo.itens.length ? 'Nenhum equipamento com essa busca.' : 'O catálogo LAVA ainda não tem equipamentos. O Estoque pode disponibilizar ativos e equipamentos técnicos do inventário.', selecionar: pode('solicitacao') && !catalogo.bloqueado ? { habilitado: (e) => Number(e.disponivel) > 0 } : null, colunas: [
            { titulo: '', valor: (e) => h`<button type="button" class="miniatura-botao" data-acao="vermais" data-id="${e.id}" aria-label="Ver mais de ${e.nome}">${miniatura(e)}</button>` },
            { titulo: 'Equipamento', ordem: (e) => e.nome, valor: (e) => h`<button type="button" class="link forte" data-acao="vermais" data-id="${e.id}">${e.nome}</button><span class="sub">${e.codigo}${e.serie ? ` · Série ${e.serie}` : ''}</span><span class="sub">${e.referencia || e.descricao}</span>` },
            { titulo: 'Armário', ordem: (e) => e.local_nome || '', valor: (e) => (e.local_nome ? h`<strong>${e.armario}</strong>${e.local_nome !== e.armario ? h`<span class="sub">${e.local_nome}</span>` : ''}` : '—') },
            { titulo: 'Disponível', classe: 'num', valor: (e) => (e.bloqueio_manutencao ? h`<span class="selo perigo" title="${e.bloqueio_manutencao}">Indisponível</span><span class="sub">${e.bloqueio_manutencao}</span>` : h`<strong>${num(e.disponivel)}</strong> ${e.unidade}`) },
            { titulo: 'Em posse', classe: 'num', valor: (e) => num(e.em_posse) },
            { titulo: 'Manutenção', classe: 'num', valor: (e) => num(e.em_manutencao) },
            { titulo: 'Manual', valor: (e) => /^https?:\/\//i.test(e.manual) ? h`<a href="${e.manual}" target="_blank" rel="noopener noreferrer">Abrir manual</a>` : e.manual || '—' },
            { titulo: '', valor: (e) => h`<button type="button" class="btn btn-pequeno" data-acao="vermais" data-id="${e.id}">Ver mais</button>` },
          ] })}<p class="contagem">Marque os equipamentos e use Solicitar empréstimo, ou escolha um kit pronto. O prazo começa ao confirmar a retirada.</p>`.toString();
      } else if (aba === 'manutencoes') {
        const linhas = manutencoes.filter((m) => normal(`${m.codigo} ${m.nome} ${m.serie} ${m.descricao} ${m.emprestimo_codigo}`).includes(b));
        el.querySelector('[data-kpis]').innerHTML = numeros([['Pendências abertas', String(manutencoes.filter((m) => !m.concluida_em).length)], ['Concluídas', String(manutencoes.filter((m) => m.concluida_em).length)]]).toString();
        corpo.innerHTML = h`<p class="nota">As unidades com problema ficam separadas do saldo disponível até a liberação após reparo ou reposição.</p>${tabela({ linhas, vazio: 'Nenhuma devolução com problema registrada.', colunas: [
          { titulo: 'Equipamento', valor: (m) => h`${m.nome}<span class="sub">${m.codigo}${m.serie ? ` · ${m.serie}` : ''}</span>` },
          { titulo: 'Quantidade', classe: 'num', valor: (m) => `${num(m.quantidade)} ${m.unidade}` },
          { titulo: 'Origem / Problema', valor: (m) => h`${m.usuario_nome}<span class="sub">${m.descricao}</span>${codigoPequeno(m.emprestimo_codigo)}` },
          { titulo: 'Situação', valor: (m) => m.concluida_em ? h`<span class="selo">Liberado</span><span class="sub">${dataHora(m.concluida_em)} · ${m.solucao}</span>` : h`<span class="selo alerta">Separado para manutenção</span>` },
          { titulo: '', valor: (m) => !m.concluida_em ? h`<button class="btn btn-pequeno" data-acao="liberar" data-id="${m.id}">Liberar equipamento</button>` : '' },
        ] })}`.toString();
      } else {
        const linhas = emprestimos.filter((em) => normal(`${em.codigo} ${em.usuario_nome} ${(em.itens || []).map((i) => `${i.nome} ${i.codigo} ${i.serie}`).join(' ')}`).includes(b));
        el.querySelector('[data-kpis]').innerHTML = numeros([['Em posse', String(emprestimos.filter((em) => !em.devolvido_em).length)], ['Atrasados', String(emprestimos.filter((em) => em.atrasado).length)], ['Devolvidos', String(emprestimos.filter((em) => em.devolvido_em).length)]]).toString();
        corpo.innerHTML = tabela({ linhas, vazio: 'Nenhum empréstimo registrado.', colunas: [
          { titulo: 'Empréstimo', ordem: (em) => em.codigo, valor: (em) => h`<button class="link forte" data-acao="ver" data-id="${em.id}">${em.usuario_nome}</button><span class="sub">${dataHora(em.criado_em)}${em.kit_nome ? ` · Kit ${em.kit_nome}` : ""}</span>${codigoPequeno(em.codigo)}` },
          { titulo: 'Equipamentos', valor: (em) => h`${(em.itens || []).map((i) => h`<span class="sub">${i.nome} · ${num(i.pendente)} ${i.unidade} pendente(s)</span>`)}` },
          { titulo: 'Devolver até', ordem: (em) => em.prazo_em, valor: (em) => dataHora(em.prazo_em) },
          { titulo: 'Situação', valor: situacao },
          { titulo: '', valor: (em) => h`<button class="btn btn-pequeno" data-acao="ver" data-id="${em.id}">${em.devolvido_em ? 'Histórico' : 'Abrir / Devolver'}</button>` },
        ] }).toString();
      }
    };
    const carregar = async () => {
      catalogo = await api('/api/emprestimos-lava/catalogo');
      // Equipamento em manutenção, inoperante ou com componente parado: aparece, mas não pode ser escolhido.
      catalogo.itens = catalogo.itens.map((e) => (e.bloqueio_manutencao ? { ...e, disponivel: 0 } : e));
      if (aba === 'manutencoes') manutencoes = await api('/api/emprestimos-lava/manutencoes');
      else if (aba !== 'catalogo') emprestimos = await api(`/api/emprestimos-lava?escopo=${aba === 'todos' ? 'todos' : 'meus'}`);
      desenhar();
    };
    aoDigitar(el, (c, v) => { if (c === 'armario') armario = v; else busca = v; desenhar(); });
    aoClicar(el, {
      aba: async (a) => { aba = a; await carregar(); },
      ver: (id) => abrirEmprestimo(id, carregar),
      vermais: (id) => verMaisItem(id, carregar),
      disponibilizar: () => disponibilizar(carregar),
      novoKit: () => editarKit(null, catalogo.itens, carregar),
      editarKit: (id) => editarKit(catalogo.kits.find((k) => String(k.id) === id), catalogo.itens, carregar),
      excluirKit: (id) => {
        const k = catalogo.kits.find((x) => String(x.id) === id);
        return confirmar({ titulo: `Excluir o kit ${k.nome}`, descricao: 'O kit sai do catálogo. Os equipamentos continuam disponíveis um a um, e os empréstimos já feitos com ele não mudam.', perigo: true, botao: 'Excluir',
          aoEnviar: async (_m, opId) => { const r = await api(`/api/emprestimos-lava/kits/${k.id}`, { metodo: 'DELETE', dados: {}, opId }); avisar('Kit excluído.'); await carregar(); return r; } });
      },
      solicitarKit: async (id) => {
        const k = catalogo.kits.find((x) => String(x.id) === id);
        await retirar(itensDoKit(k), catalogo.prazos, async () => { aba = 'meus'; await carregar(); }, k);
      },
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

// Disponibilizar = guardar no LAVA: o equipamento é transferido para um armário (local) do LAVA e
// entra sozinho no catálogo. A transferência fica no histórico do item.
async function disponibilizar(aoConcluir) {
  const estoque = (await api('/api/estoque')).filter((e) => ['ATI', 'TEC'].includes(e.prefixo) && !e.emprestavel_lava && e.ativo !== false);
  const locaisLava = (await emCache('/api/locais')).filter((l) => l.ativo && l.na_lava);
  if (!locaisLava.length) return avisar('Nenhum local do LAVA cadastrado. Em Locais de estoque, marque o local LAVA e crie os armários dentro dele.', 'erro');
  if (!estoque.length) return avisar('Nenhum equipamento fora do LAVA para disponibilizar. Cadastre um ativo ou equipamento técnico no inventário.', 'erro');
  const opcoes = (await opcoesLocais()).filter((o) => locaisLava.some((l) => l.id === o.valor));
  await formulario({ titulo: 'Guardar equipamento no LAVA', descricao: 'O equipamento é transferido para o armário escolhido e passa a aparecer no catálogo de empréstimos. O ID e o histórico do inventário continuam os mesmos.', pedirMotivo: true, campos: [
    { nome: 'estoque_id', rotulo: 'Equipamento do inventário', tipo: 'select', opcoes: estoque.map((e) => ({ valor: e.id, rotulo: `${e.nome} · ${e.codigo}${e.serie ? ` · ${e.serie}` : ''} · hoje em ${e.local_nome || 'sem local'}` })), obrigatorio: true, largo: true },
    { nome: 'local_id', rotulo: 'Armário do LAVA', tipo: 'select', opcoes, obrigatorio: true, largo: true },
  ], aoEnviar: async (d, opId) => {
    const e = estoque.find((x) => String(x.id) === d.estoque_id);
    const r = await api(`/api/estoque/${e.id}/transferir`, { metodo: 'POST', opId, dados: { local_id: d.local_id, motivo: d.motivo, versao: e.versao } });
    avisar(`${e.nome} guardado no LAVA e disponível para empréstimo.`); await aoConcluir(); return r;
  } });
}

// Montar ou editar um kit: marque os equipamentos do catálogo e a quantidade de cada um.
async function editarKit(kit, catalogo, aoConcluir) {
  const noKit = new Map((kit?.itens || []).map((i) => [i.estoque_id, Number(i.quantidade)]));
  await dialogoEnvio({ titulo: kit ? `Editar o kit ${kit.nome}` : 'Montar kit de empréstimo', descricao: 'Quem for retirar escolhe o kit pronto e leva todos os equipamentos de uma vez.', largo: true, botao: kit ? 'Salvar kit' : 'Criar kit',
    corpo: h`<div class="campos">${campoHtml({ nome: 'nome', rotulo: 'Nome do kit', obrigatorio: true, max: 100, placeholder: 'Ex.: Kit de solda, Kit de medição' }, kit?.nome)}
      ${campoHtml({ nome: 'descricao', rotulo: 'Descrição (opcional)', tipo: 'textarea', max: 500 }, kit?.descricao)}</div>
      <h3>Equipamentos do kit</h3><div class="kit-escolha">${catalogo.map((e) => h`<label class="kit-escolha-linha">
        <input type="checkbox" name="usa-${e.id}" ${noKit.has(e.id) ? 'checked' : ''}>${miniatura(e)}
        <span><strong>${e.nome}</strong><span class="sub">${e.codigo}${e.serie ? ` · Série ${e.serie}` : ''} · ${num(e.disponivel)} ${e.unidade} disponível(is)</span></span>
        <input type="text" inputmode="decimal" name="qtd-${e.id}" value="${String(noKit.get(e.id) ?? 1).replace('.', ',')}" aria-label="Quantidade de ${e.nome}" ${e.manutencao ? 'readonly' : ''}>
      </label>`)}</div>`,
    validar: (form) => (!form.reportValidity() ? 'Confira os campos obrigatórios.'
      : !catalogo.some((e) => form.elements[`usa-${e.id}`].checked) ? 'Marque ao menos um equipamento.' : null),
    aoEnviar: async (form, opId) => {
      const dados = { nome: form.elements.nome.value, descricao: form.elements.descricao.value,
        itens: catalogo.filter((e) => form.elements[`usa-${e.id}`].checked).map((e) => ({ estoque_id: e.id, quantidade: form.elements[`qtd-${e.id}`].value })) };
      const r = kit
        ? await api(`/api/emprestimos-lava/kits/${kit.id}`, { metodo: 'PUT', opId, dados: { ...dados, versao: kit.versao } })
        : await api('/api/emprestimos-lava/kits', { metodo: 'POST', opId, dados });
      avisar(kit ? 'Kit salvo.' : 'Kit criado.'); await aoConcluir(); return r;
    },
  });
}

async function retirar(itens, prazos, aoConcluir, kit = null) {
  await dialogoEnvio({ titulo: kit ? `Solicitar o kit ${kit.nome}` : 'Solicitar empréstimo LAVA', descricao: 'Ao confirmar, a retirada é registrada e os equipamentos ficam em sua posse até a devolução.', largo: true, botao: 'Confirmar retirada',
    corpo: h`<div class="campos">${campoHtml({ nome: 'prazo_horas', rotulo: 'Prazo para devolução', tipo: 'select', obrigatorio: true, opcoes: prazos.map((p) => ({ valor: p.horas, rotulo: p.nome })) }, 24)}
      ${campoHtml({ nome: 'observacao', rotulo: 'Finalidade / observação', tipo: 'textarea', max: 1000 })}</div><h3>Equipamentos selecionados</h3>
      ${itens.map((e) => h`<div class="emprestimo-linha">${miniatura(e)}<div><strong>${e.nome}</strong><span class="sub">${e.codigo}${e.serie ? ` · Série ${e.serie}` : ''}</span><span class="onde">Retirar de <strong>${e.local_nome || 'sem local cadastrado'}</strong></span></div>${campoHtml({ nome: `qtd-${e.id}`, rotulo: `Quantidade (${e.unidade})`, tipo: 'decimal', obrigatorio: true, ajuda: `${num(e.disponivel)} disponível(is)` }, e.qtdKit ?? 1)}</div>`)}`,
    validar: (form) => !form.reportValidity() ? 'Confira os campos obrigatórios.' : null,
    aoEnviar: async (form, opId) => {
      const r = await api('/api/emprestimos-lava', { metodo: 'POST', opId, dados: { prazo_horas: form.elements.prazo_horas.value, observacao: form.elements.observacao.value, kit_id: kit?.id ?? null,
        itens: itens.map((e) => ({ estoque_id: e.id, quantidade: form.elements[`qtd-${e.id}`].value })) } });
      avisar(`${r.codigo}: retirada registrada. Prazo: ${dataHora(r.prazo_em)}.`); await aoConcluir(); return r;
    },
  });
}

async function abrirEmprestimo(id, aoConcluir) {
  const em = await api(`/api/emprestimos-lava/${id}`);
  const dlg = painel({ titulo: `Empréstimo de ${em.usuario_nome}`, descricao: `Retirado em ${dataHora(em.criado_em)} · ${em.codigo}`, lateral: true, corpo: h`${situacao(em)}
    <dl class="ficha"><dt>Devolver até</dt><dd>${dataHora(em.prazo_em)}</dd><dt>Finalidade / observação</dt><dd>${em.observacao || '—'}</dd>${em.devolvido_em ? h`<dt>Devolvido em</dt><dd>${dataHora(em.devolvido_em)}</dd>` : ''}</dl>
    ${!em.devolvido_em && (em.usuario_id === estado.usuario.id || gerente()) ? h`<p><button class="btn btn-principal" data-devolver>Registrar devolução</button></p>` : ''}
    ${tabela({ linhas: em.itens, colunas: [
      { titulo: 'Equipamento', valor: (i) => h`${i.nome}<span class="sub">${i.codigo}${i.serie ? ` · ${i.serie}` : ''}</span><span class="sub">Armário: ${i.local_nome || '—'}</span>` },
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
  await dialogoEnvio({ titulo: `Devolver equipamentos de ${em.usuario_nome}`, descricao: 'Informe 0 nos itens que continuarão em sua posse. Quantidades com problema ficam separadas do saldo disponível.', largo: true, botao: 'Confirmar devolução',
    corpo: h`${itens.map((i) => h`<fieldset class="despesa"><legend>${i.nome} · ${i.codigo}</legend><p class="sub">Pendente: ${num(i.pendente)} ${i.unidade}${i.serie ? ` · Série ${i.serie}` : ''}</p><p class="onde">Guardar em <strong>${i.local_nome || 'sem local cadastrado'}</strong></p><div class="campos">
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
