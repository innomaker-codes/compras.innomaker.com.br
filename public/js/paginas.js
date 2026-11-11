// Telas da fase 1. Cada tela tem: título, quais registros ela mostra (para o tempo real)
// e uma função montar(el) que desenha a tela e devolve { recarregar }.
import {
  estado, api, h, seguro, avisar, formulario, painel, mudarSituacao, verHistorico, tabela,
  situacao, pode, nomeArea, dataHora, dataCurta, documentoFmt, mudancasHtml,
} from './ui.js';

const ENTIDADES = {
  centro_custo: 'Centro de custo', fornecedor: 'Fornecedor', local: 'Local', lista: 'Lista',
  usuario: 'Acesso', configuracao: 'Configuração',
};

// Liga cliques em botões com data-acao="nome" às funções informadas.
function aoClicar(el, acoes) {
  el.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-acao]');
    if (!b || !el.contains(b)) return;
    const fn = acoes[b.dataset.acao];
    if (fn) fn(b.dataset.id, b);
  });
}

const cabecalho = (titulo, texto, acoes = '') =>
  h`<div class="cabecalho"><div><h1>${titulo}</h1>${texto ? h`<p>${texto}</p>` : ''}</div>${acoes ? h`<div class="acoes">${acoes}</div>` : ''}</div>`;

const filtroSituacao = (valor) => h`<label>Situação
  <select data-filtro="situacao">
    <option value="ativos" ${valor === 'ativos' ? seguro('selected') : ''}>Ativos</option>
    <option value="inativos" ${valor === 'inativos' ? seguro('selected') : ''}>Desativados</option>
    <option value="todos" ${valor === 'todos' ? seguro('selected') : ''}>Todos</option>
  </select></label>`;

const passaSituacao = (ativo, f) => f === 'todos' || (f === 'ativos' ? ativo : !ativo);
const normal = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

async function pessoasAtivas() {
  const lista = await api('/api/usuarios/opcoes');
  return lista.map((p) => ({ valor: p.id, rotulo: `${p.nome} (${p.email})` }));
}

async function listaAtiva(tipo) {
  const lista = await api(`/api/listas?tipo=${tipo}`);
  return lista.filter((i) => i.ativo).map((i) => ({ valor: i.valor, rotulo: i.valor }));
}

// =====================================================================
const inicio = {
  titulo: 'Início',
  entidades: ['centro_custo', 'fornecedor', 'local'],
  async montar(el) {
    const desenhar = async () => {
      const [centros, fornecedores, locais] = await Promise.all([api('/api/centros'), api('/api/fornecedores'), api('/api/locais')]);
      const projetos = centros.filter((c) => c.ativo && c.tipo === 'PROJETO').length;
      const areas = centros.filter((c) => c.ativo && c.tipo === 'AREA').length;
      const nome = (estado.usuario.nome || '').split(' ')[0];
      const fases = [
        ['1', 'Base e cadastros', true],
        ['2', 'Lista de Materiais', false],
        ['3', 'Compras', false],
        ['4', 'Financeiro', false],
        ['5', 'Estoque, inspeção e etiquetas', false],
        ['6', 'Indicadores e lembretes', false],
        ['7', 'Migração e entrada no ar', false],
      ];
      el.innerHTML = h`
        ${cabecalho(`Olá, ${nome}`, 'Os cadastros base já podem ser testados. Os módulos de materiais, compras e estoque entram nas próximas fases.')}
        <div class="inicio-grade">
          <section class="bloco">
            <h2>Andamento do sistema</h2>
            <ol class="etapas">${fases.map(([n, t, pronta]) => h`<li class="${pronta ? 'pronta' : ''}"><span class="n">${n}</span><span>${t}</span>${pronta ? h`<span class="selo">Disponível</span>` : h`<span class="selo off">Em construção</span>`}</li>`)}</ol>
          </section>
          <div>
            <section class="bloco">
              <h2>Cadastros ativos</h2>
              <div class="numeros">
                <a href="#/centros"><strong>${projetos}</strong><span>projetos</span></a>
                <a href="#/centros"><strong>${areas}</strong><span>áreas</span></a>
                <a href="#/fornecedores"><strong>${fornecedores.filter((f) => f.ativo).length}</strong><span>fornecedores</span></a>
                <a href="#/locais"><strong>${locais.filter((l) => l.ativo).length}</strong><span>locais de estoque</span></a>
              </div>
            </section>
            <section class="bloco">
              <h2>Suas áreas</h2>
              <div class="chips">${estado.usuario.permissoes.map((p) => h`<span class="selo">${nomeArea(p)}</span>`)}</div>
            </section>
          </div>
        </div>`.toString();
    };
    await desenhar();
    return { recarregar: desenhar };
  },
};

// =====================================================================
const centros = {
  titulo: 'Centros de custo',
  entidades: ['centro_custo'],
  async montar(el) {
    const f = { tipo: '', situacao: 'ativos', busca: '' };
    let dados = [];
    const adm = estado.usuario.adm;

    el.innerHTML = h`
      ${cabecalho('Centros de custo', 'Projetos e áreas da empresa. Todo pedido, reembolso e baixa de estoque aponta para um deles; o Gerente e o Diretor cadastrados aqui são os aprovadores.',
        adm ? h`<button class="btn" data-acao="novaArea">Nova área</button><button class="btn btn-principal" data-acao="novoProjeto">Novo projeto</button>` : '')}
      <div class="filtros">
        <label>Buscar<input type="search" data-filtro="busca" placeholder="Nome, código ou pessoa"></label>
        <label>Tipo<select data-filtro="tipo"><option value="">Projetos e áreas</option><option value="PROJETO">Projetos</option><option value="AREA">Áreas</option></select></label>
        ${filtroSituacao(f.situacao)}
      </div>
      <div data-lista></div>`.toString();

    const lista = el.querySelector('[data-lista]');
    const desenhar = () => {
      const b = normal(f.busca);
      const linhas = dados.filter((c) => (!f.tipo || c.tipo === f.tipo) && passaSituacao(c.ativo, f.situacao)
        && (!b || normal(`${c.nome} ${c.codigo} ${c.gerente_nome} ${c.diretor_nome}`).includes(b)));
      lista.innerHTML = h`${tabela({
        linhas,
        vazio: 'Nenhum centro de custo com esses filtros.',
        classeLinha: (c) => (c.ativo ? '' : 'inativo'),
        colunas: [
          { titulo: 'Código', valor: (c) => h`<span class="codigo">${c.codigo || '—'}</span>` },
          { titulo: 'Nome', valor: (c) => h`${c.nome}<span class="sub">${c.tipo === 'PROJETO' ? 'Projeto' : 'Área'}</span>` },
          { titulo: 'Aprovadores', valor: (c) => h`${c.tipo === 'AREA' ? 'Gestor' : 'Gerente'}: ${c.gerente_nome || '—'}<span class="sub">Diretor: ${c.diretor_nome || '—'}</span>` },
          { titulo: 'Etiqueta', valor: (c) => (c.etiqueta_obrigatoria ? h`<span class="selo alerta">Obrigatória</span>` : '—') },
          { titulo: 'Situação', valor: (c) => situacao(c.ativo) },
          {
            titulo: '',
            valor: (c) => h`<div class="acoes">
              ${adm ? h`<button class="btn btn-pequeno" data-acao="editar" data-id="${c.id}">Editar</button>
                <button class="btn btn-pequeno ${c.ativo ? 'btn-perigo' : ''}" data-acao="situacao" data-id="${c.id}">${c.ativo ? 'Desativar' : 'Reativar'}</button>` : ''}
              <button class="btn btn-pequeno" data-acao="historico" data-id="${c.id}">Histórico</button></div>`,
          },
        ],
      })}<p class="contagem">${linhas.length} de ${dados.length}</p>`.toString();
    };
    const carregar = async () => { dados = await api('/api/centros'); desenhar(); };

    el.addEventListener('input', (ev) => {
      const campo = ev.target.dataset.filtro;
      if (campo) { f[campo] = ev.target.value; desenhar(); }
    });

    const campos = (pessoas, tipo, travado) => [
      ...(tipo === 'PROJETO' ? [{ nome: 'numero', rotulo: 'Número do projeto', obrigatorio: true, max: 3, desabilitado: travado,
        ajuda: travado ? 'Não pode mais mudar: já existem materiais com este número.' : 'De 1 a 999. Vira o código PRJ-023.' }] : []),
      { nome: 'nome', rotulo: 'Nome', obrigatorio: true, max: 120 },
      { nome: 'gerente_id', rotulo: tipo === 'PROJETO' ? 'Gerente' : 'Gestor da área', tipo: 'select', opcoes: pessoas, obrigatorio: true, ajuda: 'Aprova a necessidade e a cotação.' },
      { nome: 'diretor_id', rotulo: 'Diretor', tipo: 'select', opcoes: pessoas, obrigatorio: true, ajuda: 'Faz a aprovação final das compras.' },
      ...(tipo === 'PROJETO' ? [
        { nome: 'responsavel_id', rotulo: 'Responsável pela lista de materiais', tipo: 'select', opcoes: pessoas, vazio: 'Nenhum' },
        { nome: 'etiqueta_obrigatoria', rotulo: 'Exigir etiqueta com o nome do projeto na baixa de consumíveis', tipo: 'checkbox', largo: true },
      ] : []),
    ];

    const novo = async (tipo) => {
      const pessoas = await pessoasAtivas();
      await formulario({
        titulo: tipo === 'PROJETO' ? 'Novo projeto' : 'Nova área',
        campos: campos(pessoas, tipo, false),
        valores: { etiqueta_obrigatoria: tipo === 'PROJETO' },
        botao: 'Criar',
        aoEnviar: async (d, opId) => {
          const r = await api('/api/centros', { metodo: 'POST', dados: { ...d, tipo }, opId });
          avisar(`${r.codigo ? `${r.codigo} · ` : ''}${r.nome} criado.`);
          await carregar();
          return r;
        },
      });
    };

    aoClicar(el, {
      novoProjeto: () => novo('PROJETO'),
      novaArea: () => novo('AREA'),
      editar: async (id) => {
        const c = dados.find((x) => String(x.id) === id);
        const pessoas = await pessoasAtivas();
        await formulario({
          titulo: `Editar ${c.codigo || c.nome}`,
          campos: campos(pessoas, c.tipo, c.numero_travado),
          valores: c,
          pedirMotivo: true,
          aoEnviar: async (d, opId) => {
            const r = await api(`/api/centros/${c.id}`, { metodo: 'PUT', dados: { ...d, versao: c.versao }, opId });
            avisar('Alterações salvas.');
            await carregar();
            return r;
          },
        });
      },
      situacao: (id) => {
        const c = dados.find((x) => String(x.id) === id);
        mudarSituacao({ nome: c.codigo || c.nome, ativo: c.ativo, url: `/api/centros/${c.id}/situacao`, versao: c.versao, aoConcluir: carregar });
      },
      historico: (id) => {
        const c = dados.find((x) => String(x.id) === id);
        verHistorico('centro_custo', c.id, c.codigo ? `${c.codigo} ${c.nome}` : c.nome);
      },
    });

    await carregar();
    return { recarregar: carregar };
  },
};

// =====================================================================
const fornecedores = {
  titulo: 'Fornecedores',
  entidades: ['fornecedor'],
  async montar(el) {
    const f = { situacao: 'ativos', busca: '' };
    let dados = [];
    const edita = pode('suprimentos');

    el.innerHTML = h`
      ${cabecalho('Fornecedores', 'Empresas e pessoas de quem compramos, com os canais onde cada uma vende.',
        edita ? h`<button class="btn btn-principal" data-acao="novo">Novo fornecedor</button>` : '')}
      <div class="filtros">
        <label>Buscar<input type="search" data-filtro="busca" placeholder="Nome, razão social, CNPJ ou categoria"></label>
        ${filtroSituacao(f.situacao)}
      </div>
      <div data-lista></div>`.toString();
    const lista = el.querySelector('[data-lista]');

    const desenhar = () => {
      const b = normal(f.busca);
      const bDig = f.busca.replace(/\D/g, '');
      const linhas = dados.filter((x) => passaSituacao(x.ativo, f.situacao)
        && (!b || normal(`${x.nome} ${x.razao_social} ${x.categorias} ${x.contato}`).includes(b) || (bDig && x.documento.includes(bDig))));
      lista.innerHTML = h`${tabela({
        linhas,
        vazio: 'Nenhum fornecedor com esses filtros.',
        classeLinha: (x) => (x.ativo ? '' : 'inativo'),
        colunas: [
          { titulo: 'Fornecedor', valor: (x) => h`${x.nome}<span class="sub">${x.razao_social}</span>` },
          { titulo: 'CPF/CNPJ', valor: (x) => h`<span class="nowrap">${documentoFmt(x.documento) || '—'}</span>` },
          { titulo: 'Contato', valor: (x) => h`${x.contato || '—'}<span class="sub">${[x.email, x.telefone].filter(Boolean).join(' · ')}</span>` },
          { titulo: 'Categorias', valor: (x) => x.categorias || '—' },
          { titulo: 'Canais', valor: (x) => String(x.canais_ativos) },
          { titulo: 'Situação', valor: (x) => situacao(x.ativo) },
          {
            titulo: '',
            valor: (x) => h`<div class="acoes">
              ${edita ? h`<button class="btn btn-pequeno" data-acao="editar" data-id="${x.id}">Editar</button>` : ''}
              <button class="btn btn-pequeno" data-acao="canais" data-id="${x.id}">Canais</button>
              ${edita ? h`<button class="btn btn-pequeno ${x.ativo ? 'btn-perigo' : ''}" data-acao="situacao" data-id="${x.id}">${x.ativo ? 'Desativar' : 'Reativar'}</button>` : ''}
              <button class="btn btn-pequeno" data-acao="historico" data-id="${x.id}">Histórico</button></div>`,
          },
        ],
      })}<p class="contagem">${linhas.length} de ${dados.length}</p>`.toString();
    };
    const carregar = async () => { dados = await api('/api/fornecedores'); desenhar(); };
    el.addEventListener('input', (ev) => {
      const campo = ev.target.dataset.filtro;
      if (campo) { f[campo] = ev.target.value; desenhar(); }
    });

    const camposBase = [
      { nome: 'nome', rotulo: 'Nome', obrigatorio: true, max: 140, ajuda: 'Como o fornecedor é conhecido.' },
      { nome: 'razao_social', rotulo: 'Razão social', max: 180 },
      { nome: 'documento', rotulo: 'CPF ou CNPJ', max: 20, ajuda: 'Conferido pelos dígitos verificadores.' },
      { nome: 'contato', rotulo: 'Pessoa de contato', max: 120 },
      { nome: 'email', rotulo: 'E-mail', tipo: 'email', max: 254 },
      { nome: 'telefone', rotulo: 'Telefone', max: 40 },
      { nome: 'categorias', rotulo: 'Categorias fornecidas', max: 300, largo: true, placeholder: 'Ex.: Elétrica, Ferramentas' },
      { nome: 'observacoes', rotulo: 'Observações', tipo: 'textarea', max: 2000 },
    ];

    const camposCanal = (canais) => [
      { nome: 'canal', rotulo: 'Canal', tipo: 'select', opcoes: canais, obrigatorio: true },
      { nome: 'vendedor', rotulo: 'Nome na plataforma', max: 140, ajuda: 'Ex.: o nome da loja no Mercado Livre.' },
      { nome: 'url', rotulo: 'Link da loja', tipo: 'url', max: 1000, largo: true, placeholder: 'https://' },
    ];

    async function abrirCanais(fid) {
      const forn = await api(`/api/fornecedores/${fid}`);
      const dlg = painel({ titulo: `Canais de ${forn.nome}`, descricao: 'Onde este fornecedor vende. A cotação escolhe um destes canais.', corpo: '' });
      const corpo = dlg.querySelector('.dlg-corpo');
      const desenharCanais = (fx) => {
        corpo.innerHTML = h`
          ${edita && fx.ativo ? h`<div class="acoes"><button class="btn btn-principal btn-pequeno" data-acao="incluir">Incluir canal</button></div><br>` : ''}
          ${tabela({
            linhas: fx.canais,
            vazio: 'Nenhum canal cadastrado.',
            classeLinha: (c) => (c.ativo ? '' : 'inativo'),
            colunas: [
              { titulo: 'Canal', valor: (c) => c.canal },
              { titulo: 'Nome na plataforma', valor: (c) => c.vendedor || '—' },
              { titulo: 'Link', valor: (c) => (c.url ? h`<a href="${c.url}" target="_blank" rel="noopener noreferrer">Abrir</a>` : '—') },
              { titulo: 'Situação', valor: (c) => situacao(c.ativo) },
              { titulo: '', valor: (c) => (edita ? h`<div class="acoes"><button class="btn btn-pequeno" data-acao="editarCanal" data-id="${c.id}">Editar</button><button class="btn btn-pequeno ${c.ativo ? 'btn-perigo' : ''}" data-acao="situacaoCanal" data-id="${c.id}">${c.ativo ? 'Desativar' : 'Reativar'}</button></div>` : '') },
            ],
          })}`.toString();
      };
      const atualizar = async () => { const fx = await api(`/api/fornecedores/${fid}`); desenharCanais(fx); return fx; };
      let atual = forn;
      desenharCanais(forn);
      aoClicar(corpo, {
        incluir: async () => {
          await formulario({
            titulo: 'Incluir canal',
            campos: camposCanal(await listaAtiva('CANAL')),
            botao: 'Incluir',
            aoEnviar: async (d, opId) => {
              const r = await api(`/api/fornecedores/${fid}/canais`, { metodo: 'POST', dados: d, opId });
              avisar('Canal incluído.');
              return r;
            },
          });
          atual = await atualizar();
        },
        editarCanal: async (cid) => {
          const c = atual.canais.find((x) => String(x.id) === cid);
          await formulario({
            titulo: `Editar canal ${c.canal}`,
            campos: camposCanal(await listaAtiva('CANAL')),
            valores: c,
            pedirMotivo: true,
            aoEnviar: async (d, opId) => {
              const r = await api(`/api/fornecedores/${fid}/canais/${c.id}`, { metodo: 'PUT', dados: { ...d, versao: c.versao }, opId });
              avisar('Canal alterado.');
              return r;
            },
          });
          atual = await atualizar();
        },
        situacaoCanal: async (cid) => {
          const c = atual.canais.find((x) => String(x.id) === cid);
          await mudarSituacao({ nome: `o canal ${c.canal}`, ativo: c.ativo, url: `/api/fornecedores/${fid}/canais/${c.id}/situacao`, versao: c.versao });
          atual = await atualizar();
        },
      });
    }

    aoClicar(el, {
      novo: async () => {
        const canais = await listaAtiva('CANAL');
        await formulario({
          titulo: 'Novo fornecedor',
          descricao: 'Informe também o canal principal de compra. Outros canais podem ser incluídos depois.',
          largo: true,
          campos: [
            ...camposBase,
            { nome: 'canal_canal', rotulo: 'Canal principal', tipo: 'select', opcoes: canais, obrigatorio: true },
            { nome: 'canal_vendedor', rotulo: 'Nome na plataforma', max: 140, ajuda: 'Se ficar em branco, usa o nome do fornecedor.' },
            { nome: 'canal_url', rotulo: 'Link da loja', tipo: 'url', max: 1000, largo: true, placeholder: 'https://' },
          ],
          botao: 'Cadastrar',
          aoEnviar: async (d, opId) => {
            const dados2 = { ...d, canal_principal: { canal: d.canal_canal, vendedor: d.canal_vendedor, url: d.canal_url } };
            delete dados2.canal_canal; delete dados2.canal_vendedor; delete dados2.canal_url;
            const r = await api('/api/fornecedores', { metodo: 'POST', dados: dados2, opId });
            avisar(`${r.nome} cadastrado.`);
            await carregar();
            return r;
          },
        });
      },
      editar: async (id) => {
        const x = dados.find((y) => String(y.id) === id);
        await formulario({
          titulo: `Editar ${x.nome}`,
          largo: true,
          campos: camposBase,
          valores: { ...x, documento: documentoFmt(x.documento) },
          pedirMotivo: true,
          aoEnviar: async (d, opId) => {
            const r = await api(`/api/fornecedores/${x.id}`, { metodo: 'PUT', dados: { ...d, versao: x.versao }, opId });
            avisar('Alterações salvas.');
            await carregar();
            return r;
          },
        });
      },
      canais: (id) => abrirCanais(id).catch((e) => avisar(e.message, 'erro')),
      situacao: (id) => {
        const x = dados.find((y) => String(y.id) === id);
        mudarSituacao({ nome: x.nome, ativo: x.ativo, url: `/api/fornecedores/${x.id}/situacao`, versao: x.versao, aoConcluir: carregar });
      },
      historico: (id) => {
        const x = dados.find((y) => String(y.id) === id);
        verHistorico('fornecedor', x.id, x.nome);
      },
    });

    await carregar();
    return { recarregar: carregar };
  },
};

// =====================================================================
const locais = {
  titulo: 'Locais de estoque',
  entidades: ['local'],
  async montar(el) {
    let dados = [];
    let fSit = 'ativos';
    const edita = pode('estoque');
    el.innerHTML = h`
      ${cabecalho('Locais de estoque', 'Onde os materiais ficam guardados. Substitui a aba Local da planilha de Inventário.',
        edita ? h`<button class="btn btn-principal" data-acao="novo">Novo local</button>` : '')}
      <div class="filtros">${filtroSituacao(fSit)}</div>
      <div data-lista></div>`.toString();
    const lista = el.querySelector('[data-lista]');
    const desenhar = () => {
      const linhas = dados.filter((l) => passaSituacao(l.ativo, fSit));
      lista.innerHTML = tabela({
        linhas,
        vazio: 'Nenhum local com esse filtro.',
        classeLinha: (l) => (l.ativo ? '' : 'inativo'),
        colunas: [
          { titulo: 'Local', valor: (l) => l.nome },
          { titulo: 'Descrição', valor: (l) => l.descricao || '—' },
          { titulo: 'Situação', valor: (l) => situacao(l.ativo) },
          {
            titulo: '',
            valor: (l) => h`<div class="acoes">${edita ? h`<button class="btn btn-pequeno" data-acao="editar" data-id="${l.id}">Editar</button><button class="btn btn-pequeno ${l.ativo ? 'btn-perigo' : ''}" data-acao="situacao" data-id="${l.id}">${l.ativo ? 'Desativar' : 'Reativar'}</button>` : ''}<button class="btn btn-pequeno" data-acao="historico" data-id="${l.id}">Histórico</button></div>`,
          },
        ],
      }).toString();
    };
    const carregar = async () => { dados = await api('/api/locais'); desenhar(); };
    el.addEventListener('input', (ev) => { if (ev.target.dataset.filtro === 'situacao') { fSit = ev.target.value; desenhar(); } });
    const campos = [
      { nome: 'nome', rotulo: 'Nome do local', obrigatorio: true, max: 100 },
      { nome: 'descricao', rotulo: 'Descrição', max: 300 },
    ];
    aoClicar(el, {
      novo: () => formulario({
        titulo: 'Novo local', campos, botao: 'Criar',
        aoEnviar: async (d, opId) => { const r = await api('/api/locais', { metodo: 'POST', dados: d, opId }); avisar(`${r.nome} criado.`); await carregar(); return r; },
      }),
      editar: (id) => {
        const l = dados.find((x) => String(x.id) === id);
        formulario({
          titulo: `Editar ${l.nome}`, campos, valores: l, pedirMotivo: true,
          aoEnviar: async (d, opId) => { const r = await api(`/api/locais/${l.id}`, { metodo: 'PUT', dados: { ...d, versao: l.versao }, opId }); avisar('Alterações salvas.'); await carregar(); return r; },
        });
      },
      situacao: (id) => {
        const l = dados.find((x) => String(x.id) === id);
        mudarSituacao({ nome: l.nome, ativo: l.ativo, url: `/api/locais/${l.id}/situacao`, versao: l.versao, aoConcluir: carregar });
      },
      historico: (id) => { const l = dados.find((x) => String(x.id) === id); verHistorico('local', l.id, l.nome); },
    });
    await carregar();
    return { recarregar: carregar };
  },
};

// =====================================================================
const listas = {
  titulo: 'Listas',
  entidades: ['lista'],
  async montar(el) {
    const TIPOS = [
      ['CATEGORIA', 'Categorias', 'Categorias de material, usadas nos IDs, nos pedidos e nos indicadores.'],
      ['UNIDADE', 'Unidades', 'Unidades de medida dos materiais e pedidos.'],
      ['CANAL', 'Canais de compra', 'Onde se compra: site próprio, Mercado Livre, loja física…'],
    ];
    let tipo = 'CATEGORIA';
    let dados = [];
    const adm = estado.usuario.adm;
    el.innerHTML = h`
      ${cabecalho('Listas', 'Opções que aparecem nos formulários. Itens em uso não são apagados: são desativados.',
        adm ? h`<button class="btn btn-principal" data-acao="novo">Incluir item</button>` : '')}
      <div class="abas" role="tablist">${TIPOS.map(([t, r]) => h`<button role="tab" data-acao="aba" data-id="${t}" aria-selected="${t === tipo}">${r}</button>`)}</div>
      <p class="contagem" data-desc></p>
      <div data-lista></div>`.toString();
    const lista = el.querySelector('[data-lista]');
    const desenhar = () => {
      el.querySelectorAll('[role="tab"]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.id === tipo)));
      el.querySelector('[data-desc]').textContent = TIPOS.find((t) => t[0] === tipo)[2];
      lista.innerHTML = tabela({
        linhas: dados.filter((i) => i.tipo === tipo),
        classeLinha: (i) => (i.ativo ? '' : 'inativo'),
        colunas: [
          { titulo: 'Valor', valor: (i) => i.valor },
          { titulo: 'Ordem', valor: (i) => String(i.ordem) },
          { titulo: 'Situação', valor: (i) => situacao(i.ativo) },
          {
            titulo: '',
            valor: (i) => h`<div class="acoes">${adm ? h`<button class="btn btn-pequeno" data-acao="editar" data-id="${i.id}">Editar</button><button class="btn btn-pequeno ${i.ativo ? 'btn-perigo' : ''}" data-acao="situacao" data-id="${i.id}">${i.ativo ? 'Desativar' : 'Reativar'}</button>` : ''}<button class="btn btn-pequeno" data-acao="historico" data-id="${i.id}">Histórico</button></div>`,
          },
        ],
      }).toString();
    };
    const carregar = async () => { dados = await api('/api/listas'); desenhar(); };
    const campos = [
      { nome: 'valor', rotulo: 'Valor', obrigatorio: true, max: 60 },
      { nome: 'ordem', rotulo: 'Ordem na lista', tipo: 'numero', min: 0, maxNum: 9999 },
    ];
    aoClicar(el, {
      aba: (t) => { tipo = t; desenhar(); },
      novo: () => formulario({
        titulo: `Incluir em ${TIPOS.find((t) => t[0] === tipo)[1]}`, campos, botao: 'Incluir',
        valores: { ordem: dados.filter((i) => i.tipo === tipo).length + 1 },
        aoEnviar: async (d, opId) => { const r = await api('/api/listas', { metodo: 'POST', dados: { ...d, tipo }, opId }); avisar(`${r.valor} incluído.`); await carregar(); return r; },
      }),
      editar: (id) => {
        const i = dados.find((x) => String(x.id) === id);
        formulario({
          titulo: `Editar ${i.valor}`, campos, valores: i, pedirMotivo: true,
          aoEnviar: async (d, opId) => { const r = await api(`/api/listas/${i.id}`, { metodo: 'PUT', dados: { ...d, versao: i.versao }, opId }); avisar('Alterações salvas.'); await carregar(); return r; },
        });
      },
      situacao: (id) => {
        const i = dados.find((x) => String(x.id) === id);
        mudarSituacao({ nome: i.valor, ativo: i.ativo, url: `/api/listas/${i.id}/situacao`, versao: i.versao, aoConcluir: carregar });
      },
      historico: (id) => { const i = dados.find((x) => String(x.id) === id); verHistorico('lista', i.id, i.valor); },
    });
    await carregar();
    return { recarregar: carregar };
  },
};

// =====================================================================
const acessos = {
  titulo: 'Acessos',
  adm: true,
  entidades: ['usuario', 'centro_custo'],
  async montar(el) {
    let dados = [];
    const f = { situacao: 'ativos', busca: '' };
    const opcoesAreas = estado.areas.map((a) => ({ valor: a.id, rotulo: a.nome }));
    el.innerHTML = h`
      ${cabecalho('Acessos', 'Quem entra pelo Authelia aparece aqui no primeiro acesso, com Solicitação e Minhas solicitações. Senhas ficam no Authelia; aqui se define o que cada pessoa pode fazer.',
        h`<button class="btn btn-principal" data-acao="novo">Pré-cadastrar pessoa</button>`)}
      <div class="filtros">
        <label>Buscar<input type="search" data-filtro="busca" placeholder="Nome ou e-mail"></label>
        ${filtroSituacao(f.situacao)}
      </div>
      <div data-lista></div>`.toString();
    const lista = el.querySelector('[data-lista]');
    const desenhar = () => {
      const b = normal(f.busca);
      const linhas = dados.filter((u) => passaSituacao(u.ativo, f.situacao) && (!b || normal(`${u.nome} ${u.email}`).includes(b)));
      lista.innerHTML = h`${tabela({
        linhas,
        classeLinha: (u) => (u.ativo ? '' : 'inativo'),
        colunas: [
          { titulo: 'Pessoa', valor: (u) => h`${u.nome}<span class="sub">${u.email}</span>` },
          { titulo: 'Áreas', valor: (u) => h`<div class="chips">${u.permissoes.map((p) => h`<span class="selo ${p === 'adm' ? 'alerta' : ''}">${nomeArea(p)}</span>`)}</div>` },
          { titulo: 'Aprova em', valor: (u) => {
            if (!u.aprova_em) return '—';
            const itens = u.aprova_em.split(', ');
            return itens.length > 4 ? h`${itens.slice(0, 4).join(', ')}<span class="sub">e mais ${itens.length - 4}</span>` : u.aprova_em;
          } },
          { titulo: 'Último acesso', valor: (u) => (u.ultimo_acesso ? dataHora(u.ultimo_acesso) : 'Ainda não entrou') },
          { titulo: 'Situação', valor: (u) => situacao(u.ativo) },
          { titulo: '', valor: (u) => h`<div class="acoes"><button class="btn btn-pequeno" data-acao="editar" data-id="${u.id}">Editar</button><button class="btn btn-pequeno" data-acao="historico" data-id="${u.id}">Histórico</button></div>` },
        ],
      })}<p class="contagem">${linhas.length} de ${dados.length}</p>`.toString();
    };
    const carregar = async () => { dados = await api('/api/usuarios'); desenhar(); };
    el.addEventListener('input', (ev) => { const c = ev.target.dataset.filtro; if (c) { f[c] = ev.target.value; desenhar(); } });
    aoClicar(el, {
      novo: () => formulario({
        titulo: 'Pré-cadastrar pessoa',
        descricao: 'Use para escolher alguém como Gerente ou Diretor antes do primeiro acesso. O e-mail deve ser o mesmo da conta no Authelia.',
        campos: [
          { nome: 'email', rotulo: 'E-mail', tipo: 'email', obrigatorio: true, max: 254 },
          { nome: 'nome', rotulo: 'Nome', obrigatorio: true, max: 120 },
          { nome: 'permissoes', rotulo: 'Áreas', tipo: 'checks', opcoes: opcoesAreas },
        ],
        valores: { permissoes: ['solicitacao', 'minhas'] },
        botao: 'Cadastrar',
        aoEnviar: async (d, opId) => { const r = await api('/api/usuarios', { metodo: 'POST', dados: d, opId }); avisar(`${r.nome} cadastrado.`); await carregar(); return r; },
      }),
      editar: (id) => {
        const u = dados.find((x) => String(x.id) === id);
        formulario({
          titulo: `Acesso de ${u.nome}`,
          descricao: u.email,
          campos: [
            { nome: 'nome', rotulo: 'Nome', obrigatorio: true, max: 120, largo: true },
            { nome: 'permissoes', rotulo: 'Áreas', tipo: 'checks', opcoes: opcoesAreas, ajuda: 'ADM pode tudo, inclusive mudar acessos.' },
            { nome: 'ativo', rotulo: 'Acesso ativo', tipo: 'checkbox', largo: true },
          ],
          valores: u,
          pedirMotivo: true,
          aoEnviar: async (d, opId) => { const r = await api(`/api/usuarios/${u.id}`, { metodo: 'PUT', dados: { ...d, versao: u.versao }, opId }); avisar('Acesso atualizado.'); await carregar(); return r; },
        });
      },
      historico: (id) => { const u = dados.find((x) => String(x.id) === id); verHistorico('usuario', u.id, u.nome); },
    });
    await carregar();
    return { recarregar: carregar };
  },
};

// =====================================================================
const configuracoes = {
  titulo: 'Configurações',
  adm: true,
  entidades: ['configuracao'],
  async montar(el) {
    let dados = [];
    el.innerHTML = h`${cabecalho('Configurações', 'Regras gerais do sistema. Toda alteração pede motivo e fica na auditoria.')}<div data-lista></div>`.toString();
    const lista = el.querySelector('[data-lista]');
    const mostrar = (c) => {
      if (c.tipo === 'bool') return c.valor ? 'Ligado' : 'Desligado';
      if (c.tipo === 'categorias') return c.valor?.length ? c.valor.join(', ') : 'Nenhuma';
      if (c.tipo === 'email') return c.valor || 'Não informado';
      return String(c.valor ?? '');
    };
    const desenhar = () => {
      lista.innerHTML = tabela({
        linhas: dados,
        colunas: [
          { titulo: 'Configuração', valor: (c) => h`${c.rotulo}<span class="sub">${c.ajuda}</span>` },
          { titulo: 'Valor atual', valor: (c) => mostrar(c) },
          { titulo: 'Alterada', valor: (c) => (c.atualizado_por_nome ? h`${dataCurta(c.atualizado_em)}<span class="sub">${c.atualizado_por_nome}</span>` : 'Valor inicial') },
          { titulo: '', valor: (c) => h`<div class="acoes"><button class="btn btn-pequeno" data-acao="alterar" data-id="${c.chave}">Alterar</button><button class="btn btn-pequeno" data-acao="historico" data-id="${c.chave}">Histórico</button></div>` },
        ],
      }).toString();
    };
    const carregar = async () => { dados = await api('/api/configuracoes'); desenhar(); };
    aoClicar(el, {
      alterar: async (chave) => {
        const c = dados.find((x) => x.chave === chave);
        let campo;
        if (c.tipo === 'bool') campo = { nome: 'valor', rotulo: c.rotulo, tipo: 'checkbox', largo: true };
        else if (c.tipo === 'inteiro') campo = { nome: 'valor', rotulo: c.rotulo, tipo: 'numero', min: c.min, maxNum: c.max, obrigatorio: true, ajuda: `De ${c.min} a ${c.max}.` };
        else if (c.tipo === 'email') campo = { nome: 'valor', rotulo: c.rotulo, tipo: 'email', max: 254 };
        else campo = { nome: 'valor', rotulo: c.rotulo, tipo: 'checks', opcoes: await listaAtiva('CATEGORIA') };
        await formulario({
          titulo: c.rotulo, descricao: c.ajuda, campos: [campo], valores: { valor: c.valor }, pedirMotivo: true,
          aoEnviar: async (d, opId) => {
            const r = await api(`/api/configuracoes/${c.chave}`, { metodo: 'PUT', dados: d, opId });
            avisar('Configuração salva.');
            await carregar();
            return r;
          },
        });
      },
      historico: (chave) => { const c = dados.find((x) => x.chave === chave); verHistorico('configuracao', c.chave, c.rotulo); },
    });
    await carregar();
    return { recarregar: carregar };
  },
};

// =====================================================================
const auditoria = {
  titulo: 'Auditoria',
  adm: true,
  entidades: [],
  async montar(el) {
    let dados = [];
    let acabou = false;
    const f = { entidade: '', q: '' };
    el.innerHTML = h`
      ${cabecalho('Auditoria', 'Tudo o que foi gravado no sistema, por quem e com qual motivo. Registros de auditoria não podem ser alterados.')}
      <div class="filtros">
        <label>Registro<select data-filtro="entidade"><option value="">Todos</option>${Object.entries(ENTIDADES).map(([k, v]) => h`<option value="${k}">${v}</option>`)}</select></label>
        <label>Buscar<input type="search" data-filtro="q" placeholder="Pessoa, ação ou motivo"></label>
        <button class="btn" data-acao="buscar">Buscar</button>
      </div>
      <div data-lista></div>`.toString();
    const lista = el.querySelector('[data-lista]');
    const desenhar = () => {
      lista.innerHTML = h`${tabela({
        linhas: dados,
        vazio: 'Nenhum registro encontrado.',
        colunas: [
          { titulo: 'Quando', valor: (a) => dataHora(a.data) },
          { titulo: 'Pessoa', valor: (a) => h`${a.usuario_nome || 'Sistema'}<span class="sub">${a.usuario_email}</span>` },
          { titulo: 'Ação', valor: (a) => h`${a.acao}<span class="sub">${ENTIDADES[a.entidade] || a.entidade}: ${a.rotulo || a.entidade_id}</span>` },
          { titulo: 'Motivo', valor: (a) => a.motivo || '—' },
          { titulo: '', valor: (a) => h`<button class="btn btn-pequeno" data-acao="ver" data-id="${a.id}">Ver mudanças</button>` },
        ],
      })}${!acabou && dados.length ? h`<p><button class="btn" data-acao="mais">Carregar mais</button></p>` : ''}`.toString();
    };
    const buscar = async (continuar = false) => {
      const p = new URLSearchParams({ limite: '100' });
      if (f.entidade) p.set('entidade', f.entidade);
      if (f.q) p.set('q', f.q);
      if (continuar && dados.length) p.set('antes_de', String(dados.at(-1).id));
      const novos = await api(`/api/auditoria?${p}`);
      acabou = novos.length < 100;
      dados = continuar ? [...dados, ...novos] : novos;
      desenhar();
    };
    el.addEventListener('input', (ev) => { const c = ev.target.dataset.filtro; if (c) f[c] = ev.target.value; });
    el.addEventListener('change', (ev) => { if (ev.target.dataset.filtro === 'entidade') buscar(); });
    el.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target.dataset.filtro === 'q') buscar(); });
    aoClicar(el, {
      buscar: () => buscar(),
      mais: () => buscar(true),
      ver: (id) => {
        const a = dados.find((x) => String(x.id) === id);
        painel({
          titulo: a.acao,
          descricao: `${dataHora(a.data)} · ${a.usuario_nome || 'Sistema'} (${a.usuario_email})`,
          corpo: h`${a.motivo ? h`<p>Motivo: ${a.motivo}</p>` : ''}${mudancasHtml(a.antes, a.depois) || h`<p class="vazio">Sem detalhes de campos.</p>`}`,
        });
      },
    });
    await buscar();
    return { recarregar: () => buscar() };
  },
};

export const PAGINAS = { inicio, centros, fornecedores, locais, listas, acessos, configuracoes, auditoria };
