import { api, h, avisar, formulario, dialogoEnvio, painel, verHistorico, tabela, aoClicar, aoDigitar, selecionados, cabecalho, abas, acoes, numeros, moeda, num, dataBR, dataCurta, normal, pode, hojeISO, opcoesLista, opcoesLocais, opcoesCentros, opcoesResponsaveis, campoHtml, confirmar, enviarArquivo } from '../ui.js';
import { imprimirEtiquetasQr } from '../qr.js';
import { locais as locaisTela } from './cadastros.js';
import { seloSituacao, solicitarManutencao } from './manutencao.js';

const CLASSES = { ATI: 'Ativo / Bem permanente', TEC: 'Componente / Equipamento técnico', CON: 'Consumível / Uso e consumo' };
const classes = Object.entries(CLASSES).map(([valor, rotulo]) => ({ valor, rotulo }));
// Todos veem o Inventário. Valor, alterações, etiquetas e histórico: só Estoque e Suprimentos (e o ADM).
const gere = () => pode('estoque', 'suprimentos');
const decimal = (s) => { const t = String(s ?? '').trim(); return Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t); };
const options = (lista) => lista.map((c) => h`<option value="${c.valor}">${c.rotulo}</option>`);
const camposInventario = (responsaveis) => [
  { nome: 'referencia', rotulo: 'Modelo / referência', max: 200 },
  { nome: 'responsavel', rotulo: 'Responsável pelo recebimento ou item', tipo: 'select', opcoes: responsaveis, vazio: 'Ninguém em especial' },
  { nome: 'manual', rotulo: 'Manual: link, referência ou localização', max: 1000, largo: true },
];

// ---------------------------------------------------------------------
// Foto e ficha do item ("Ver mais"), usadas no Inventário e no catálogo de empréstimos LAVA.
export const urlFoto = (imagemId) => `/api/documentos/${imagemId}`;
export const miniatura = (e) => (e.imagem_id
  ? h`<img class="miniatura" src="${urlFoto(e.imagem_id)}" alt="" loading="lazy">`
  : h`<span class="miniatura vazia" aria-hidden="true"></span>`);

// Escolhe um arquivo de imagem no computador ou celular (abre a câmera no celular).
function escolherImagem() {
  return new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/png,image/jpeg,image/webp'; inp.setAttribute('capture', 'environment');
    inp.addEventListener('change', () => resolve(inp.files[0] || null));
    inp.click();
  });
}

// Ficha completa do item: foto grande, dados e, para o Estoque, editar, trocar foto e dar baixa.
export async function verMaisItem(id, aoConcluir = async () => {}) {
  const e = await api(`/api/estoque/${id}`);
  // Editar os dados e a foto: Estoque e Suprimentos. Dar baixa: só o Estoque. Os demais só olham.
  const edita = gere();
  const baixa = pode('estoque');
  const dlg = painel({ titulo: e.nome, descricao: `${CLASSES[e.prefixo]} · ${e.categoria} · ${e.codigo}`, lateral: true, corpo: h`
    <figure class="ficha-foto">${e.imagem_id
      ? h`<a href="${urlFoto(e.imagem_id)}" target="_blank" rel="noopener"><img src="${urlFoto(e.imagem_id)}" alt="Foto de ${e.nome}"></a>`
      : h`<div class="sem-foto">Sem foto</div>`}</figure>
    ${edita ? h`<div class="acoes"><button class="btn btn-pequeno" data-foto>${e.imagem_id ? 'Trocar foto' : 'Adicionar foto'}</button>${e.imagem_id ? h`<button class="btn btn-pequeno btn-perigo" data-sem-foto>Remover foto</button>` : ''}</div>` : ''}
    ${numeros([['Disponível', `${num(e.saldo)} ${e.unidade}`], ['Local', e.local_nome || '—'], ['Destino', e.centro_nome || 'Uso geral']])}
    <dl class="ficha"><dt>ID</dt><dd>${e.codigo}${e.codigo_antigo ? ` (antigo: ${e.codigo_antigo})` : ''}</dd>
      <dt>Série</dt><dd>${e.serie || (e.manutencao ? 'Unidade sem número de série' : 'Não se aplica')}</dd>
      <dt>Modelo / referência</dt><dd>${e.referencia || '—'}</dd><dt>Responsável</dt><dd>${e.responsavel || '—'}</dd>
      <dt>Manual</dt><dd>${/^https?:\/\//i.test(e.manual) ? h`<a href="${e.manual}" target="_blank" rel="noopener noreferrer">Abrir manual</a>` : e.manual || '—'}</dd>
      <dt>Descrição</dt><dd>${e.descricao || '—'}</dd><dt>Observações</dt><dd>${e.observacoes || '—'}</dd>
      ${edita ? h`<dt>Valor unitário</dt><dd>${moeda(e.unitario)}</dd>` : ''}
      ${e.emprestavel_lava ? h`<dt>Empréstimos LAVA</dt><dd>${num(e.em_posse_lava)} em posse · ${num(e.em_manutencao_lava)} em manutenção</dd>` : ''}</dl>
    <div class="acoes">${edita ? h`<button class="btn btn-principal" data-editar>Editar</button>` : ''}${baixa && Number(e.saldo) > 0 ? h`<button class="btn" data-baixa>Dar baixa</button>` : ''}
      <a class="btn" href="#/estoque-item?id=${e.id}">${edita ? 'Movimentações e histórico' : 'Movimentações'}</a></div>` });
  const depois = async () => { dlg.close(); await aoConcluir(); };
  dlg.querySelector('[data-editar]')?.addEventListener('click', () => editarItem(e, depois).catch((x) => avisar(x.message, 'erro')));
  dlg.querySelector('[data-baixa]')?.addEventListener('click', () => baixar(e, depois).catch((x) => avisar(x.message, 'erro')));
  dlg.querySelector('[data-foto]')?.addEventListener('click', async () => {
    try {
      const arq = await escolherImagem();
      if (!arq) return;
      const doc = await enviarArquivo(arq, 'FOTO');
      await api(`/api/estoque/${e.id}/imagem`, { metodo: 'PUT', dados: { imagem_id: doc.id, versao: e.versao } });
      avisar('Foto salva.'); await depois(); await verMaisItem(e.id, aoConcluir);
    } catch (x) { avisar(x.message, 'erro'); }
  });
  dlg.querySelector('[data-sem-foto]')?.addEventListener('click', () => confirmar({ titulo: 'Remover a foto', descricao: e.nome, perigo: true, botao: 'Remover',
    aoEnviar: async (_m, opId) => { const r = await api(`/api/estoque/${e.id}/imagem`, { metodo: 'PUT', opId, dados: { imagem_id: null, versao: e.versao } }); avisar('Foto removida.'); await depois(); return r; } }));
}

// Editar o item: nome, categoria, valor, local, destino, série e dados do inventário.
// Estoque mínimo: o disponível chegou nele.
const abaixoMinimo = (e) => e.estoque_minimo != null && Number(e.saldo) <= Number(e.estoque_minimo);
// Reposição: abre a Nova solicitação já com o item (o dobro do mínimo menos o que tem, no mínimo 1).
const linkReposicao = (e) => `#/solicitar?${new URLSearchParams({
  nome: e.nome, categoria: e.categoria || '', unidade: e.unidade || '',
  quantidade: String(Math.max(1, Math.ceil(Number(e.estoque_minimo) * 2 - Number(e.saldo)))),
  descricao: `Reposição do estoque: ${e.codigo} (saldo ${Number(e.saldo)}, mínimo ${Number(e.estoque_minimo)}).`,
})}`;

async function editarItem(e, aoConcluir) {
  const [locais, centros, categorias, responsaveis] = await Promise.all([opcoesLocais(), opcoesCentros('PROJETO'), opcoesLista('CATEGORIA'), opcoesResponsaveis(e.responsavel)]);
  if (e.categoria && !categorias.some((c) => c.valor === e.categoria)) categorias.unshift({ valor: e.categoria, rotulo: e.categoria });
  await formulario({ titulo: `Editar ${e.nome}`, descricao: `ID ${e.codigo}. O ID do item não muda.`, largo: true, valores: e, pedirMotivo: true, campos: [
    { nome: 'nome', rotulo: 'Nome do produto', obrigatorio: true, max: 160, largo: true },
    { nome: 'categoria', rotulo: 'Categoria', tipo: 'select', opcoes: categorias, obrigatorio: true },
    { nome: 'unitario', rotulo: 'Valor unitário', tipo: 'moeda' },
    { nome: 'local_id', rotulo: 'Local', tipo: 'select', opcoes: locais, obrigatorio: true }, { nome: 'centro_id', rotulo: 'Projeto de destino', tipo: 'select', opcoes: centros, vazio: 'Uso geral' },
    { nome: 'estoque_minimo', rotulo: `Estoque mínimo (${e.unidade})`, tipo: 'decimal', max: 20, ajuda: 'Ao chegar nele, Estoque e Suprimentos são avisados para repor. Em branco: sem aviso.' },
    ...(e.manutencao ? [{ nome: 'serie', rotulo: 'Número de série', max: 80 }] : []), ...camposInventario(responsaveis), { nome: 'descricao', rotulo: 'Descrição', tipo: 'textarea' }, { nome: 'observacoes', rotulo: 'Observações', tipo: 'textarea', max: 1000 },
  ], aoEnviar: async (d, opId) => { const r = await api(`/api/estoque/${e.id}`, { metodo: 'PUT', dados: { ...d, versao: e.versao }, opId }); avisar('Item atualizado.'); await aoConcluir(); return r; } });
}

export const estoque = {
  titulo: 'Inventário', entidades: ['estoque', 'local', 'centro_custo'],
  async montar(el, params) {
    let dados = [];
    let aba = params.get('aba') === 'locais' && pode('estoque') ? 'locais' : 'itens';
    let telaLocais = null;
    const f = { busca: params.get('q') || '', prefixo: '', local: '', centro: '', saldo: 'disponivel' };
    const [locais, centros] = await Promise.all([opcoesLocais(), opcoesCentros()]);
    const edita = gere();
    el.innerHTML = h`${cabecalho('Inventário', edita ? 'Ativos, equipamentos e consumíveis em estoque, com histórico de entradas e baixas.'
      : 'O que há no estoque, onde está e para qual projeto vai. Aqui você só consulta: sem valores e sem alterações.',
    h`${edita ? h`<a class="btn" href="#/etiquetas">Etiquetas</a>` : ''}<a class="btn" href="/api/exportar/estoque">Excel</a>${edita ? h`<button class="btn btn-principal" data-acao="chegada">Registrar chegada</button>` : ''}`)}
      ${pode('estoque') ? h`<div data-abas-inv></div>` : ''}<div data-locais hidden></div><div data-itens>
      <div data-kpis></div><div class="filtros">
      <label>Buscar<input type="search" data-filtro="busca" value="${f.busca}" placeholder="ID, produto ou série"></label>
      <label>Classificação<select data-filtro="prefixo"><option value="">Todas</option>${options(classes)}</select></label>
      <label>Local<select data-filtro="local"><option value="">Todos</option>${options(locais)}</select></label>
      <label>Destino<select data-filtro="centro"><option value="">Todos</option><option value="geral">Uso geral</option>${options(centros)}</select></label>
      <label>Disponibilidade<select data-filtro="saldo"><option value="disponivel">Com saldo disponível</option><option value="zerado">Sem saldo disponível</option><option value="todos">Todos</option><option value="minimo">No estoque mínimo (repor)</option></select></label>
      </div>${edita ? h`<div class="filtros"><span class="espaco"></span><button class="btn" data-acao="etiquetasQr">Etiquetas com QR das marcadas</button></div>` : ''}<div data-lista></div></div>`.toString();
    // Abas Itens e Locais (gerir, editar e excluir os locais de estoque).
    const trocarAba = async () => {
      const caixa = el.querySelector('[data-abas-inv]');
      if (caixa) caixa.innerHTML = abas([['itens', 'Itens'], ['locais', 'Locais']], aba).toString();
      el.querySelector('[data-itens]').hidden = aba !== 'itens';
      el.querySelector('[data-locais]').hidden = aba !== 'locais';
      if (aba === 'locais' && !telaLocais) telaLocais = await locaisTela.montar(el.querySelector('[data-locais]'), null, { semCabecalho: true });
    };
    const desenhar = () => {
      const b = normal(f.busca);
      const linhas = dados.filter((e) => (!b || normal(`${e.codigo} ${e.codigo_antigo || ''} ${e.nome} ${e.serie} ${e.categoria} ${e.referencia} ${e.responsavel}`).includes(b)) && (!f.prefixo || e.prefixo === f.prefixo)
        && (!f.local || String(e.local_id) === f.local) && (!f.centro || (f.centro === 'geral' ? !e.centro_id : String(e.centro_id) === f.centro))
        && (f.saldo === 'todos' || (f.saldo === 'minimo' ? abaixoMinimo(e) : f.saldo === 'zerado' ? Number(e.saldo) <= 0 : Number(e.saldo) > 0)));
      el.querySelector('[data-kpis]').innerHTML = numeros([['Itens encontrados', String(linhas.length)],
        edita && ['Valor dos itens encontrados', moeda(linhas.reduce((s, e) => s + Number(e.saldo_total) * Number(e.unitario), 0))],
        ['Unidades sem série', String(linhas.filter((e) => e.manutencao && !e.serie && Number(e.saldo_total) > 0).length)]].filter(Boolean)).toString();
      el.querySelector('[data-lista]').innerHTML = tabela({ linhas, vazio: edita ? 'Nenhum item com esses filtros. Registre uma chegada para começar.' : 'Nenhum item com esses filtros.', selecionar: edita ? {} : undefined, colunas: [
        { titulo: '', valor: (e) => h`<button type="button" class="miniatura-botao" data-acao="vermais" data-id="${e.id}" aria-label="Ver mais de ${e.nome}">${miniatura(e)}</button>` },
        { titulo: 'Produto / ID', ordem: (e) => normal(e.nome), valor: (e) => h`<button type="button" class="link forte" data-acao="vermais" data-id="${e.id}">${e.nome}</button><span class="sub">${e.codigo}</span>` },
        { titulo: 'Classificação', valor: (e) => h`${CLASSES[e.prefixo]}<span class="sub">${e.categoria}</span>` },
        { titulo: 'Série', valor: (e) => e.serie || (e.manutencao ? h`<span class="selo alerta">Sem número de série</span>` : '—') },
        { titulo: 'Disponível', classe: 'num', ordem: (e) => Number(e.saldo), valor: (e) => h`<strong>${num(e.saldo)}</strong> ${e.unidade}${abaixoMinimo(e) ? h`<span class="sub"><span class="selo alerta">No mínimo (${num(e.estoque_minimo)})</span></span>` : ''}${e.emprestavel_lava ? h`<span class="sub">${num(e.em_posse_lava)} em posse · ${num(e.em_manutencao_lava)} em manutenção</span>` : ''}` },
        { titulo: 'Local / Destino', valor: (e) => h`${e.local_nome || '—'}<span class="sub">${e.centro_nome || 'Uso geral'}</span>` },
        edita && { titulo: 'Valor total', classe: 'num', valor: (e) => moeda(Number(e.saldo_total) * Number(e.unitario)) },
        { titulo: '', valor: (e) => acoes([{ acao: 'vermais', id: e.id, rotulo: 'Ver mais' }],
          [pode('estoque') && Number(e.saldo) > 0 && { acao: 'baixa', id: e.id, rotulo: 'Dar baixa' }]) },
      ].filter(Boolean) }).toString();
    };
    const carregar = async () => { dados = await api('/api/estoque'); desenhar(); };
    aoDigitar(el.querySelector('[data-itens]'), (c, v) => { f[c] = v; desenhar(); });
    aoClicar(el.querySelector('[data-itens]'), {
      etiquetasQr: () => {
        const ids = selecionados(el.querySelector('[data-itens]'));
        if (!ids.length) return avisar('Marque na lista os itens para imprimir as etiquetas.', 'erro');
        return imprimirEtiquetasQr(dados.filter((e) => ids.includes(String(e.id))));
      },
      baixa: (id) => baixar(dados.find((e) => String(e.id) === id), carregar),
      vermais: (id) => verMaisItem(id, carregar),
    });
    aoClicar(el.querySelector('.cabecalho'), { chegada: () => escolherChegada(carregar) });
    const caixaAbas = el.querySelector('[data-abas-inv]');
    if (caixaAbas) aoClicar(caixaAbas, { aba: async (a) => { aba = a; await trocarAba(); } });
    await carregar(); await trocarAba();
    return { recarregar: async () => { await carregar(); await telaLocais?.recarregar(); } };
  },
};

// Vinda de uma compra: o recebimento é registrado em Acompanhamento, que é de Suprimentos. Para quem não
// abre Acompanhamento (Estoque), a opção explica quem registra em vez de levar a uma tela fechada.
function escolherChegada(aoConcluir) {
  const abreAcompanhamento = pode('suprimentos');
  const dlg = painel({ titulo: 'Registrar chegada', descricao: 'Escolha a origem do material.', corpo: h`<div class="escolhas">
    ${abreAcompanhamento
      ? h`<button class="escolha" data-compra><strong>Vinda de uma compra</strong><span>Localize a compra em Acompanhamento e registre o recebimento. A inspeção libera a entrada no estoque.</span></button>`
      : h`<p class="explica"><strong>Vinda de uma compra:</strong> Suprimentos registra o recebimento em Acompanhamento; depois a inspeção libera a entrada no estoque (ela aparece em Inspeções).</p>`}
    <button class="escolha" data-avulsa><strong>Chegada avulsa</strong><span>Material antigo, doação ou sobra. Preencha os dados para dar entrada diretamente.</span></button></div>` });
  dlg.querySelector('[data-compra]')?.addEventListener('click', () => { dlg.close(); location.hash = '#/acompanhamento'; });
  dlg.querySelector('[data-avulsa]').addEventListener('click', () => { dlg.close(); chegadaAvulsa(aoConcluir).catch((e) => avisar(e.message, 'erro')); });
}

async function chegadaAvulsa(aoConcluir) {
  const [categorias, unidades, locais, centros, responsaveis] = await Promise.all([opcoesLista('CATEGORIA'), opcoesLista('UNIDADE'), opcoesLocais(), opcoesCentros('PROJETO'), opcoesResponsaveis()]);
  if (!locais.length) return avisar('Cadastre um local de estoque antes de registrar a chegada.', 'erro');
  const campos = [
    { nome: 'classificacao', rotulo: 'Classificação', tipo: 'select', vazio: false, opcoes: classes },
    { nome: 'nome', rotulo: 'Nome do produto', obrigatorio: true, max: 160 },
    { nome: 'categoria', rotulo: 'Categoria', tipo: 'select', opcoes: categorias, obrigatorio: true },
    { nome: 'unidade', rotulo: 'Unidade', tipo: 'select', opcoes: unidades, obrigatorio: true },
    { nome: 'quantidade', rotulo: 'Quantidade recebida', tipo: 'decimal', obrigatorio: true },
    { nome: 'unitario', rotulo: 'Valor unitário', tipo: 'moeda' },
    { nome: 'local_id', rotulo: 'Local de estoque', tipo: 'select', opcoes: locais, obrigatorio: true },
    { nome: 'centro_id', rotulo: 'Projeto de destino', tipo: 'select', opcoes: centros, vazio: 'Uso geral' },
    { nome: 'data', rotulo: 'Data da chegada', tipo: 'data', obrigatorio: true },
    ...camposInventario(responsaveis),
    { nome: 'descricao', rotulo: 'Descrição', tipo: 'textarea' },
    { nome: 'observacoes', rotulo: 'Observações / origem', tipo: 'textarea', max: 1000 },
  ];
  await dialogoEnvio({ titulo: 'Chegada avulsa', botao: 'Registrar entrada', largo: true,
    corpo: h`<div class="campos">${campos.map((c) => campoHtml(c, { classificacao: 'CON', quantidade: '1', unitario: '0', data: hojeISO() }[c.nome]))}
      ${campoHtml({ nome: 'foto', rotulo: 'Foto do produto (opcional)', tipo: 'arquivo', largo: true, ajuda: 'JPG, PNG ou WEBP. Aparece no inventário e no catálogo de empréstimos.' })}
      <div class="campo largo" data-manut hidden>${campoHtml({ nome: 'manutencao', rotulo: 'Passível de manutenção: controlar cada unidade e sua série', tipo: 'checkbox' })}</div><div class="campo largo" data-series hidden></div></div>`,
    aoMontar: (dlg, form) => {
      const atualizar = () => {
        const cls = form.elements.classificacao.value;
        dlg.querySelector('[data-manut]').hidden = cls !== 'ATI';
        const individual = cls === 'TEC' || (cls === 'ATI' && form.elements.manutencao.checked);
        const caixa = dlg.querySelector('[data-series]'); caixa.hidden = !individual;
        const qtd = decimal(form.elements.quantidade.value);
        const existentes = [...caixa.querySelectorAll('input')].map((i) => i.value);
        if (individual && Number.isInteger(qtd) && qtd > 0 && qtd <= 200 && existentes.length !== qtd) caixa.innerHTML = h`<span>Número de série por unidade</span><small>Equipamentos sem série podem ficar em branco e serão sinalizados.</small><div class="series">${Array.from({ length: qtd }, (_, i) => h`<input name="serie" value="${existentes[i] || ''}" maxlength="80" aria-label="Série da unidade ${i + 1}" placeholder="Unidade ${i + 1}">`)}</div>`.toString();
      };
      form.addEventListener('input', atualizar); form.addEventListener('change', atualizar); atualizar();
    },
    validar: (form) => {
      if (!form.reportValidity()) return 'Confira os campos obrigatórios.';
      const individual = form.elements.classificacao.value === 'TEC' || (form.elements.classificacao.value === 'ATI' && form.elements.manutencao.checked);
      const qtd = decimal(form.elements.quantidade.value);
      return individual && (!Number.isInteger(qtd) || qtd < 1 || qtd > 200) ? 'Itens com manutenção: informe de 1 a 200 unidades inteiras.' : null;
    },
    aoEnviar: async (form, opId) => {
      const d = Object.fromEntries(campos.map((c) => [c.nome, c.tipo === 'checkbox' ? form.elements[c.nome].checked : form.elements[c.nome].value]));
      const arqFoto = form.elements.foto.files[0];
      if (arqFoto && !arqFoto.type.startsWith('image/')) throw new Error('A foto precisa ser uma imagem (JPG, PNG ou WEBP).');
      const imagemId = arqFoto ? (await enviarArquivo(arqFoto, 'FOTO')).id : null;
      const r = await api('/api/estoque', { metodo: 'POST', opId, dados: { ...d, imagem_id: imagemId, unitario: d.unitario || '0', manutencao: form.elements.manutencao.checked, series: [...form.querySelectorAll('input[name="serie"]')].map((i) => i.value) } });
      avisar(`Entrada registrada: ${r.criados.slice(0, 3).map((e) => e.codigo).join(', ')}${r.criados.length > 3 ? '…' : ''}`);
      if (r.sem_serie) avisar(`${r.sem_serie} unidade(s) sem número de série.`);
      await aoConcluir();
      if (d.centro_id) { const texto = form.elements.centro_id.selectedOptions[0].textContent.replace(/^PRJ-\d{3} /, ''); location.hash = `#/etiquetas?texto=${encodeURIComponent(texto)}&qtd=${Math.min(100, Math.ceil(decimal(d.quantidade)))}`; }
      return r;
    },
  });
}

async function baixar(e, aoConcluir) {
  await formulario({ titulo: `Dar baixa: ${e.nome}`, descricao: `${e.codigo}. Saldo: ${num(e.saldo)} ${e.unidade}.`, campos: [
    { nome: 'quantidade', rotulo: 'Quantidade', tipo: 'decimal', obrigatorio: true, desabilitado: e.manutencao },
    { nome: 'centro_id', rotulo: 'Destino (centro de custo)', tipo: 'select', opcoes: await opcoesCentros(), obrigatorio: true },
    { nome: 'data', rotulo: 'Data da baixa', tipo: 'data', obrigatorio: true },
    { nome: 'etiquetado', rotulo: 'Confirmo que o material foi etiquetado', tipo: 'checkbox', largo: true },
    { nome: 'observacao', rotulo: 'Observação', tipo: 'textarea', max: 500 },
  ], valores: { quantidade: e.manutencao ? e.saldo : '', centro_id: e.centro_id, data: hojeISO() }, botao: 'Registrar baixa',
  aoEnviar: async (d, opId) => { const r = await api(`/api/estoque/${e.id}/baixas`, { metodo: 'POST', opId, dados: { ...d, quantidade: e.manutencao ? e.saldo : d.quantidade, versao: e.versao } }); avisar('Baixa registrada.'); await aoConcluir(); return r; } });
}

// O QR da etiqueta abre esta tela, para todos. Quem não é do Estoque nem de Suprimentos só consulta: sem
// valores, sem histórico (ele guarda o valor) e sem botões que alteram; equipamento tem Solicitar manutenção.
export const estoqueItem = {
  titulo: 'Item do inventário', menu: 'estoque', entidades: ['estoque', 'manutencao'],
  async montar(el, params) {
    const edita = gere();
    let e;
    let man = null;
    const carregar = async () => {
      e = await api(`/api/estoque/${params.get('id')}`);
      man = e.manutencao ? await api(`/api/manutencao/equipamentos/${e.id}`).catch(() => null) : null;
      // O QR serve para pedir manutenção: para quem só consulta, o botão fica no alto (no celular, a primeira coisa).
      const solicita = !edita && e.manutencao && man?.situacao !== 'DESCARTADO';
      el.innerHTML = h`<a class="voltar" href="#/estoque">Voltar ao estoque</a>${cabecalho(e.nome, e.codigo, edita ? h`<button class="btn" data-acao="etiqueta">Etiqueta com QR</button><button class="btn" data-acao="transferir">Transferir de local</button><button class="btn" data-acao="editar">Editar</button>${pode('estoque') && Number(e.saldo) > 0 ? h`<button class="btn btn-principal" data-acao="baixa">Dar baixa</button>` : ''}<button class="btn" data-acao="historico">Histórico</button>` : solicita ? h`<button class="btn btn-principal" data-acao="manutencao">Solicitar manutenção</button>` : '')}
        ${abaixoMinimo(e) ? h`<div class="nota nota-alerta"><strong>No estoque mínimo:</strong> ${num(e.saldo)} ${e.unidade} disponíveis (mínimo ${num(e.estoque_minimo)}). ${edita && pode('solicitacao') ? h`<a href="${linkReposicao(e)}">Pedir reposição</a>` : ''}</div>` : ''}
        ${numeros([['Disponível', `${num(e.saldo)} ${e.unidade}`, e.estoque_minimo != null ? `mínimo ${num(e.estoque_minimo)}` : ''], ['Em posse LAVA', num(e.em_posse_lava)], ['Em manutenção LAVA', num(e.em_manutencao_lava)], edita && ['Valor total do item', moeda(Number(e.saldo_total) * Number(e.unitario))], ['Local', e.local_nome || '—'], ['Destino', e.centro_nome || 'Uso geral']].filter(Boolean))}
        ${man ? h`<section class="bloco bloco-manutencao"><h2>Manutenção</h2>
          <p>${seloSituacao(man)} · ${man.oms.filter((x) => ['EM_ANALISE', 'EM_ANDAMENTO', 'AGUARDANDO_PECA', 'AGUARDANDO_TERCEIRO'].includes(x.estado)).length} abertas${man.proxima_preventiva ? ` · próxima preventiva ${dataBR(man.proxima_preventiva)}` : ''}${man.pai_nome ? ` · componente de ${man.pai_nome}` : ''}${man.filhos.length ? ` · ${man.filhos.length} componentes` : ''}</p>
          <div class="acoes"><a class="btn" href="#/equipamento?id=${e.id}">Ficha de manutenção</a>${edita && man.situacao !== 'DESCARTADO' ? h`<button class="btn btn-principal" data-acao="manutencao">Solicitar manutenção</button>` : ''}</div></section>` : ''}
        ${e.emprestavel_lava ? h`<p class="nota">Guardado em ${e.local_nome}, por isso está no <a href="#/emprestimos-lava">catálogo de empréstimos LAVA</a>. Quantidade total: ${num(e.saldo_total)} ${e.unidade}. Os equipamentos em posse ou manutenção ficam fora do disponível.</p>` : ['ATI', 'TEC'].includes(e.prefixo) ? h`<p class="nota">Para emprestar este equipamento no LAVA, transfira-o para um local do LAVA (por exemplo, um armário).</p>` : ''}
        <section class="bloco"><h2>Dados do item</h2>
        <button type="button" class="ficha-foto pequena" data-acao="foto" aria-label="Ver foto e dados">${e.imagem_id ? h`<img src="${urlFoto(e.imagem_id)}" alt="Foto de ${e.nome}">` : h`<span class="sem-foto">${edita ? 'Adicionar foto' : 'Sem foto'}</span>`}</button>
        <dl class="ficha"><dt>Classificação</dt><dd>${CLASSES[e.prefixo]}</dd>${e.codigo_antigo ? h`<dt>Código antigo</dt><dd>${e.codigo_antigo}</dd>` : ''}<dt>Categoria</dt><dd>${e.categoria}</dd><dt>Manutenção</dt><dd>${e.manutencao ? 'Controle individual por unidade' : 'Controle por quantidade'}</dd><dt>Série</dt><dd>${e.serie || (e.manutencao ? 'Unidade sem número de série' : 'Não se aplica')}</dd><dt>Descrição</dt><dd>${e.descricao || '—'}</dd><dt>Observações</dt><dd>${e.observacoes || '—'}</dd></dl>
        <dl class="ficha"><dt>Modelo / referência</dt><dd>${e.referencia || '—'}</dd><dt>Responsável</dt><dd>${e.responsavel || '—'}</dd><dt>Manual</dt><dd>${/^https?:\/\//i.test(e.manual) ? h`<a href="${e.manual}" target="_blank" rel="noopener noreferrer">Abrir manual</a>` : e.manual || '—'}</dd></dl>
        ${e.origem_compra ? h`<p>Origem: ${edita || pode('consulta', 'financeiro') ? h`<a href="#/pedido?id=${e.origem_compra.pedido_id}">${e.origem_compra.pedido_codigo}</a>` : e.origem_compra.pedido_codigo}, ${e.origem_compra.fornecedor}. Inspeção por ${e.origem_compra.inspetor_nome || '—'} em ${dataCurta(e.origem_compra.concluida_em)}.</p>` : h`<p class="sub">Origem: chegada avulsa.</p>`}</section>
        ${(e.transferencias || []).length ? h`<h2>Transferências de local</h2>${tabela({ linhas: e.transferencias, colunas: [
          { titulo: 'Data', valor: (t) => dataCurta(t.criado_em) }, { titulo: 'De', valor: (t) => t.de_local || '—' }, { titulo: 'Para', valor: (t) => t.para_local },
          { titulo: 'Quem / motivo', valor: (t) => h`${t.usuario_nome || '—'}<span class="sub">${t.motivo}</span>` },
        ] })}` : ''}
        <h2>Movimentações</h2>${tabela({ linhas: e.movimentos, colunas: [
          { titulo: 'Data', valor: (m) => dataBR(m.data) },
          { titulo: 'Movimento', valor: (m) => h`${{ ENTRADA: 'Entrada', BAIXA: 'Baixa', ESTORNO: 'Estorno' }[m.tipo]}${m.estornado_por ? h` <span class="selo off">Estornada</span>` : ''}` },
          { titulo: 'Quantidade', classe: 'num', valor: (m) => num(m.quantidade) }, { titulo: 'Destino', valor: (m) => m.centro_nome || '—' },
          { titulo: 'Responsável / Observação', valor: (m) => h`${m.usuario_nome || 'Sistema'}<span class="sub">${m.observacao}</span>` },
          { titulo: '', valor: (m) => pode('estoque') && m.tipo === 'BAIXA' && !m.estornado_por ? h`<button class="btn btn-pequeno" data-acao="estorno" data-id="${m.id}">Estornar</button>` : '' },
        ] })}`.toString();
    };
    aoClicar(el, {
      baixa: () => baixar(e, carregar), historico: () => verHistorico('estoque', e.id, `${e.nome} (${e.codigo})`),
      estorno: (id) => confirmar({ titulo: 'Estornar baixa', descricao: 'A quantidade volta ao estoque e a baixa original permanece no histórico.', motivo: true, aoEnviar: async (motivo, opId) => { const r = await api(`/api/estoque/movimentos/${id}/estorno`, { metodo: 'POST', dados: { motivo }, opId }); avisar('Baixa estornada.'); await carregar(); return r; } }),
      editar: () => editarItem(e, carregar),
      foto: () => verMaisItem(e.id, carregar),
      etiqueta: () => imprimirEtiquetasQr([e]),
      manutencao: () => solicitarManutencao({ estoqueId: e.id }),
      transferir: async () => formulario({
        titulo: `Transferir ${e.nome} de local`,
        descricao: `Hoje em ${e.local_nome || '—'}. A transferência fica no histórico do item.`,
        campos: [{ nome: 'local_id', rotulo: 'Novo local', tipo: 'select', opcoes: (await opcoesLocais()).filter((l) => String(l.valor) !== String(e.local_id)), obrigatorio: true, largo: true }],
        pedirMotivo: 'Motivo da transferência',
        botao: 'Transferir',
        aoEnviar: async (d, opId) => { const r = await api(`/api/estoque/${e.id}/transferir`, { metodo: 'POST', opId, dados: { ...d, versao: e.versao } }); avisar('Item transferido.'); await carregar(); return r; },
      }),
    });
    await carregar(); return { recarregar: carregar };
  },
};

export function gradeEtiquetas(qtd, texto) {
  let melhor;
  for (let colunas = 1; colunas <= 10; colunas++) {
    const linhas = Math.ceil(qtd / colunas);
    const fonte = Math.min(38, (277 / linhas) * 1.3, (190 / colunas) * 2.7 / Math.max(6, texto.length));
    if (!melhor || fonte > melhor.fonte) melhor = { colunas, linhas, fonte };
  }
  return melhor;
}

export const etiquetas = {
  titulo: 'Etiquetas', menu: 'estoque', ver: () => pode('estoque', 'suprimentos'), entidades: [],
  async montar(el, params) {
    const projetos = await opcoesCentros('PROJETO');
    el.innerHTML = h`${cabecalho('Etiquetas de projeto', 'Folha A4 com até 100 etiquetas. O texto impresso contém apenas o nome do projeto.')}
      <div class="filtros"><label>Projeto<select data-projeto><option value="">Selecione</option>${projetos.map((p) => h`<option>${p.rotulo.replace(/^PRJ-\d{3} /, '')}</option>`)}</select></label>
      <label>Nome na etiqueta<input data-texto maxlength="120" value="${params.get('texto') || ''}"></label><label>Quantidade<input data-qtd type="number" min="1" max="100" value="${Math.max(1, Math.min(100, Number(params.get('qtd')) || 1))}"></label>
      <button class="btn btn-principal" data-imprimir>Imprimir etiquetas</button></div><p class="nota">Use papel A4, escala 100% e desative os cabeçalhos e rodapés do navegador.</p><div class="etiquetas-preview" data-preview></div>`.toString();
    const texto = el.querySelector('[data-texto]'); const qtd = el.querySelector('[data-qtd]');
    const render = () => {
      const n = Number(qtd.value); const caixa = el.querySelector('[data-preview]');
      if (!texto.value.trim() || !Number.isInteger(n) || n < 1 || n > 100) { caixa.textContent = 'Escolha o projeto e uma quantidade de 1 a 100.'; return false; }
      const grade = gradeEtiquetas(n, texto.value.trim());
      caixa.innerHTML = h`<div class="folha-etiquetas">${Array.from({ length: n }, () => h`<div class="etiqueta">${texto.value.trim()}</div>`)}</div>`.toString();
      const folha = caixa.firstElementChild;
      folha.style.setProperty('--colunas', grade.colunas); folha.style.setProperty('--linhas', grade.linhas); folha.style.setProperty('--fonte-etiqueta', `${grade.fonte}pt`);
      return true;
    };
    el.querySelector('[data-projeto]').addEventListener('change', (ev) => { texto.value = ev.target.value; render(); });
    texto.addEventListener('input', render); qtd.addEventListener('input', render);
    el.querySelector('[data-imprimir]').addEventListener('click', () => {
      if (!render()) return avisar('Informe o nome do projeto e uma quantidade de 1 a 100.', 'erro');
      const destino = document.getElementById('impressao'); destino.replaceChildren(el.querySelector('.folha-etiquetas').cloneNode(true)); document.body.classList.add('imprimindo-etiquetas');
      window.addEventListener('afterprint', () => { document.body.classList.remove('imprimindo-etiquetas'); destino.replaceChildren(); }, { once: true }); window.print();
    }); render();
  },
};
