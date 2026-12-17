// Cadastros e administração: centros de custo, fornecedores, locais, listas, acessos, configurações e auditoria.
import {
  estado, api, h, seguro, avisar, formulario, painel, mudarSituacao, verHistorico, tabela, acoes, aoClicar, aoDigitar, gravaFin,
  cabecalho, abas, situacao, pode, nomeArea, dataHora, dataCurta, documentoFmt, mudancasHtml, normal, filtroSituacao,
  passaSituacao, opcoesPessoas, opcoesLista, limparCache, numeros, selo, confirmar, codigoPequeno,
} from '../ui.js';
import { PERFIS_TXT } from './fin-comum.js';
import { estruturaAdm } from './rh-central.js';

const ENTIDADES = {
  centro_custo: 'Centro de custo', fornecedor: 'Fornecedor', local: 'Local', lista: 'Lista', usuario: 'Acesso',
  configuracao: 'Configuração', material: 'Material', fechamento: 'Fechamento', pedido: 'Pedido', item: 'Item de pedido',
  compra: 'Compra', inspecao: 'Inspeção', estoque: 'Estoque', reembolso: 'Reembolso', voucher: 'Voucher', email: 'E-mail',
  rh_evento: 'Evento (calendário)', rh_tipo_evento: 'Tipo de evento', rh_estrutura: 'Estrutura organizacional', rh_planilha: 'Planilha de horas',
};
export { ENTIDADES };

// =====================================================================
// ADM › Centros de custo (decisão de 09/12/2026): o ADM define o Gerente (ou Gestor) e o Diretor de cada
// centro, se o centro recebe compras e qual centro aprova a folha do mês (Gerente 1º, Diretor 2º).
// O Financeiro acompanha gastos, vouchers e tetos em Financeiro › Centros de custo.
export const centros = {
  titulo: 'Centros de custo',
  entidades: ['centro_custo'],
  async montar(el) {
    const f = { tipo: '', situacao: 'ativos', busca: '' };
    let dados = [];
    let pedidos = [];
    const adm = estado.usuario.adm;
    // ADM altera direto; Financeiro altera, mas a mudança só vale depois da aprovação do ADM.
    const edita = adm || gravaFin();
    const pendente = (c) => pedidos.find((a) => a.estado === 'PENDENTE' && a.centro_id === c.id);

    el.innerHTML = h`
      ${cabecalho('Centros de custo', adm
        ? 'Projetos e áreas. Aqui você define o Gerente (ou Gestor) e o Diretor de cada centro (eles aprovam as compras), se o centro recebe compras e qual centro aprova a folha do mês: o Gerente dele aprova primeiro e o Diretor depois.'
        : 'Projetos e áreas. Quem define o Gerente (ou Gestor) e o Diretor de cada centro é o ADM. Você pode propor alterações aqui; elas só valem depois que o ADM aprovar.',
      edita ? h`<button class="btn" data-acao="novaArea">${adm ? 'Nova área' : 'Propor nova área'}</button><button class="btn btn-principal" data-acao="novoProjeto">${adm ? 'Novo projeto' : 'Propor novo projeto'}</button>` : '')}
      <div data-pedidos></div>
      <div class="filtros">
        <label>Buscar<input type="search" data-filtro="busca" placeholder="Nome, código ou pessoa"></label>
        <label>Tipo<select data-filtro="tipo"><option value="">Projetos e áreas</option><option value="PROJETO">Projetos</option><option value="AREA">Áreas</option></select></label>
        ${filtroSituacao(f.situacao)}
      </div>
      <div data-lista></div>`.toString();

    const ACAO = { CRIAR: 'Criar', ALTERAR: 'Alterar', SITUACAO: 'Ativar/desativar' };
    const SIT_PEDIDO = { PENDENTE: ['Aguardando ADM', 'alerta'], APROVADA: ['Aprovada', ''], RECUSADA: ['Recusada', 'perigo'], CANCELADA: ['Cancelada', 'off'] };
    const nomePessoa = async (idp) => (idp ? (await opcoesPessoas()).find((p) => String(p.valor) === String(idp))?.rotulo || `#${idp}` : '—');
    // Mostra o que muda: valor atual → valor pedido.
    const resumoPedido = async (a) => {
      const c = dados.find((x) => x.id === a.centro_id);
      if (a.acao === 'SITUACAO') return a.dados.ativo ? 'Reativar o centro de custo' : 'Desativar o centro de custo';
      const campos = [['numero', 'Número'], ['nome', 'Nome'], ['gerente_id', 'Gerente/Gestor'], ['diretor_id', 'Diretor'], ['etiqueta_obrigatoria', 'Etiqueta obrigatória'], ['aceita_compras', 'Recebe compras'], ['aprova_folha', 'Aprova a folha do mês'], ['departamento', 'Também é departamento'],['aprova_ponto_rh','Departamento responsável pelo ponto (RH)'], ['grupo_acesso', 'Grupo no login']];
      const linhas = [];
      for (const [k, rot] of campos) {
        if (a.dados[k] === undefined) continue;
        let novo = a.dados[k];
        let atual = c ? c[k] : undefined;
        if (k.endsWith('_id')) { novo = await nomePessoa(novo); atual = c ? await nomePessoa(atual) : undefined; }
        if (['etiqueta_obrigatoria', 'aceita_compras', 'aprova_folha', 'departamento','aprova_ponto_rh'].includes(k)) { novo = novo ? 'Sim' : 'Não'; atual = c ? (atual ? 'Sim' : 'Não') : undefined; }
        if (k === 'numero' && c && String(Number(novo)).padStart(3, '0') === c.numero) continue;
        if (c && String(atual ?? '') === String(novo ?? '')) continue;
        linhas.push(h`<li><strong>${rot}:</strong> ${c ? h`<del>${atual ?? '—'}</del> → ` : ''}<ins>${novo || '—'}</ins></li>`);
      }
      return linhas.length ? h`<ul class="lista-simples">${linhas}</ul>` : 'Sem diferença nos dados.';
    };

    const desenharPedidos = async () => {
      const caixa = el.querySelector('[data-pedidos]');
      const abertos = pedidos.filter((a) => a.estado === 'PENDENTE');
      const recentes = pedidos.filter((a) => a.estado !== 'PENDENTE').slice(0, 5);
      if (!abertos.length && !recentes.length) { caixa.innerHTML = ''; return; }
      const linhas = await Promise.all([...abertos, ...(adm ? [] : recentes)].map(async (a) => ({ ...a, resumo: await resumoPedido(a) })));
      caixa.innerHTML = h`<section class="bloco pedidos-centros">
        <h2>${adm ? `Alterações aguardando sua aprovação (${abertos.length})` : 'Seus pedidos de alteração'}</h2>
        ${tabela({
          linhas,
          vazio: 'Nenhum pedido pendente.',
          colunas: [
            { titulo: 'Centro de custo', valor: (a) => h`<strong>${a.centro_nome || a.dados.nome || 'Novo'}</strong><span class="sub">${ACAO[a.acao]}${a.acao === 'CRIAR' ? (a.dados.tipo === 'PROJETO' ? ' projeto' : ' área') : ''}</span>` },
            { titulo: 'O que muda', valor: (a) => a.resumo },
            { titulo: 'Pedido por', valor: (a) => h`${a.solicitante_nome}<span class="sub">${dataHora(a.criado_em)}</span>${a.motivo ? h`<span class="sub">Motivo: ${a.motivo}</span>` : ''}` },
            { titulo: 'Situação', valor: (a) => h`${selo(SIT_PEDIDO, a.estado)}${a.motivo_decisao ? h`<span class="sub">${a.motivo_decisao}</span>` : ''}` },
            { titulo: '', valor: (a) => (a.estado !== 'PENDENTE' ? '' : adm
              ? acoes([{ acao: 'aprovarPedido', id: a.id, rotulo: 'Aprovar', principal: true }], [{ acao: 'recusarPedido', id: a.id, rotulo: 'Recusar', perigo: true }])
              : (a.solicitante_id === estado.usuario.id ? acoes([], [{ acao: 'cancelarPedido', id: a.id, rotulo: 'Cancelar pedido', perigo: true }]) : '')) },
          ],
        })}</section>`.toString();
    };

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
                    { titulo: 'Nome', ordem: (c) => c.nome, valor: (c) => h`${c.tipo === 'PROJETO' ? h`<a href="#/projeto?id=${c.id}">${c.nome}</a>` : c.nome}<span class="sub">${c.tipo === 'PROJETO' ? 'Projeto' : 'Área'}</span>${c.codigo ? codigoPequeno(c.codigo) : ''}` },
          { titulo: 'Aprovadores', ordem: (c) => c.gerente_nome, valor: (c) => h`${c.tipo === 'AREA' ? 'Gestor' : 'Gerente'}: ${c.gerente_nome || '—'}<span class="sub">Diretor: ${c.diretor_nome || '—'}</span>` },
          { titulo: 'Compras', valor: (c) => h`${c.aceita_compras === false ? h`<span class="selo off" title="Não aparece em Solicitar compra">Não recebe compras</span>` : 'Recebe'}${c.etiqueta_obrigatoria ? h`<span class="sub">Etiqueta obrigatória</span>` : ''}${c.aprova_folha ? h`<span class="sub"><span class="selo info" title="O Gerente aprova a folha do mês primeiro; o Diretor depois">Aprova a folha do mês</span></span>` : ''}${c.departamento ? h`<span class="sub"><span class="selo info" title="Aparece na ficha do funcionário; o Gerente e o Diretor aprovam folgas e férias da equipe">Departamento</span></span>` : ''}` },
          { titulo: 'Situação', valor: (c) => h`${situacao(c.ativo)}${pendente(c) ? h` <span class="selo alerta">Alteração aguardando ADM</span>` : ''}` },
          {
            titulo: '',
            valor: (c) => acoes(
              [edita && !pendente(c) && { acao: 'editar', id: c.id, rotulo: adm ? 'Editar' : 'Propor alteração' }],
              [edita && !pendente(c) && { acao: 'situacao', id: c.id, rotulo: c.ativo ? 'Desativar' : 'Reativar', perigo: c.ativo }, { acao: 'historico', id: c.id, rotulo: 'Histórico' }],
            ),
          },
        ],
      })}<p class="contagem">${linhas.length} de ${dados.length}</p>`.toString();
    };
    const carregar = async () => {
      [dados, pedidos] = await Promise.all([api('/api/centros'), edita ? api('/api/centros/alteracoes') : []]);
      desenhar();
      await desenharPedidos();
    };
    aoDigitar(el, (campo, valor) => { f[campo] = valor; desenhar(); });

    // Resposta do servidor: 202 = ficou pendente para o ADM.
    const concluir = async (r, feito) => {
      avisar(r?.pendente ? 'Pedido enviado ao ADM. A alteração vale depois da aprovação.' : feito);
      limparCache();
      await carregar();
      return r;
    };

    const campos = (pessoas, tipo, travado) => [
      ...(tipo === 'PROJETO' ? [{ nome: 'numero', rotulo: 'Número do projeto', obrigatorio: true, max: 3, desabilitado: travado,
        ajuda: travado ? 'Não pode mais mudar: já existem materiais com este número.' : 'De 1 a 999. Vira o código PRJ-023.' }] : []),
      { nome: 'nome', rotulo: 'Nome', obrigatorio: true, max: 120 },
      { nome: 'gerente_id', rotulo: tipo === 'PROJETO' ? 'Gerente' : 'Gestor da área', tipo: 'select', opcoes: pessoas, obrigatorio: true, ajuda: 'Aprova a necessidade e a cotação.' },
      { nome: 'diretor_id', rotulo: 'Diretor', tipo: 'select', opcoes: pessoas, obrigatorio: true, ajuda: 'Faz a aprovação final das compras.' },
      { nome: 'aceita_compras', rotulo: 'Recebe compras', tipo: 'checkbox', largo: true,
        ajuda: 'Desmarcado, o centro some de Solicitar compra e das solicitações do projeto. Os pedidos que já existem continuam; o reembolso não muda.' },
      { nome: 'aprova_folha', rotulo: 'Aprova a folha do mês', tipo: 'checkbox', largo: true,
        ajuda: 'O Gerente (ou Gestor) deste centro aprova a folha gerada pelo RH e depois o Diretor. Só um centro aprova a folha: marcar este desmarca o outro. Sem centro marcado, o ADM aprova.' },
      {nome:'aprova_ponto_rh',rotulo:'Departamento responsável pelo ponto (RH)',tipo:'checkbox',largo:true,ajuda:'O gerente e o diretor deste departamento aprovam os ajustes de ponto. Ninguém aprova o próprio.'},
      { nome: 'departamento', rotulo: 'Também é departamento', tipo: 'checkbox', largo: true,
        ajuda: 'Aparece no campo Departamento da ficha do funcionário. O Gerente (ou Gestor) e o Diretor deste centro aprovam as folgas e as férias de quem está nele.' },
      ...(tipo === 'PROJETO' ? [
        { nome: 'grupo_acesso', rotulo: 'Grupo no login da Innomaker (lista prevista)', max: 120, largo: true, placeholder: 'Projeto_Nome do projeto',
          ajuda: 'Quem está neste grupo do Authelia pode pedir itens da lista prevista do projeto. Qualquer pessoa pode pedir itens avulsos (não previstos). Deixe vazio para usar "Projeto_" + o nome do projeto.' },
        { nome: 'etiqueta_obrigatoria', rotulo: 'Exigir etiqueta com o nome do projeto na baixa de consumíveis', tipo: 'checkbox', largo: true },
      ] : []),
    ];

    const novo = async (tipo) => {
      const pessoas = await opcoesPessoas();
      await formulario({
        titulo: tipo === 'PROJETO' ? 'Novo projeto' : 'Nova área',
        descricao: adm ? '' : 'O pedido vai para o ADM; o centro de custo só é criado depois da aprovação.',
        campos: [...campos(pessoas, tipo, false), ...(adm ? [] : [{ nome: 'motivo', rotulo: 'Motivo', max: 500, largo: true, ajuda: 'Ajuda o ADM a decidir.' }])],
        valores: { etiqueta_obrigatoria: tipo === 'PROJETO', aceita_compras: true },
        botao: adm ? 'Criar' : 'Enviar para o ADM',
        aoEnviar: async (d, opId) => concluir(await api('/api/centros', { metodo: 'POST', dados: { ...d, tipo }, opId }), `${d.nome} criado.`),
      });
    };

    const pedidoDe = (id) => pedidos.find((a) => String(a.id) === id);
    const decidir = (a, resultado) => formulario({
      titulo: `${resultado === 'APROVADO' ? 'Aprovar' : 'Recusar'} pedido de ${a.solicitante_nome}`,
      descricao: `${ACAO[a.acao]}: ${a.centro_nome || a.dados.nome}`,
      campos: [{ nome: 'motivo', rotulo: resultado === 'APROVADO' ? 'Comentário (opcional)' : 'Motivo da recusa', tipo: 'textarea', obrigatorio: resultado !== 'APROVADO', max: 500 }],
      botao: resultado === 'APROVADO' ? 'Aprovar e aplicar' : 'Recusar',
      perigo: resultado !== 'APROVADO',
      aoEnviar: async (d, opId) => concluir(
        await api(`/api/centros/alteracoes/${a.id}/decisao`, { metodo: 'POST', dados: { resultado, motivo: d.motivo, versao: a.versao }, opId }),
        resultado === 'APROVADO' ? 'Alteração aprovada e aplicada.' : 'Pedido recusado.',
      ),
    });

    aoClicar(el, {
      novoProjeto: () => novo('PROJETO'),
      novaArea: () => novo('AREA'),
      editar: async (id) => {
        const c = dados.find((x) => String(x.id) === id);
        const pessoas = await opcoesPessoas();
        await formulario({
          titulo: `Editar ${c.nome}`,
          descricao: adm ? '' : 'Isto é uma proposta: vai para o ADM e só vale depois que ele aprovar. Até lá, os aprovadores atuais continuam valendo.',
          campos: campos(pessoas, c.tipo, c.numero_travado),
          valores: c,
          pedirMotivo: true,
          botao: adm ? 'Salvar' : 'Enviar para o ADM',
          aoEnviar: async (d, opId) => concluir(await api(`/api/centros/${c.id}`, { metodo: 'PUT', dados: { ...d, versao: c.versao }, opId }), 'Alterações salvas.'),
        });
      },
      situacao: (id) => {
        const c = dados.find((x) => String(x.id) === id);
        return formulario({
          titulo: `${c.ativo ? 'Desativar' : 'Reativar'} ${c.nome}`,
          descricao: adm ? (c.ativo ? 'O centro deixa de aparecer nas escolhas, mas continua no histórico.' : 'O centro volta a aparecer nas escolhas.') : 'O pedido vai para o ADM e só vale depois da aprovação.',
          campos: [],
          pedirMotivo: true,
          perigo: c.ativo,
          botao: adm ? (c.ativo ? 'Desativar' : 'Reativar') : 'Enviar para o ADM',
          aoEnviar: async (d, opId) => concluir(
            await api(`/api/centros/${c.id}/situacao`, { metodo: 'POST', dados: { ativo: !c.ativo, versao: c.versao, motivo: d.motivo }, opId }),
            c.ativo ? `${c.nome} desativado.` : `${c.nome} reativado.`,
          ),
        });
      },
      historico: (id) => {
        const c = dados.find((x) => String(x.id) === id);
        verHistorico('centro_custo', c.id, c.nome);
      },
      aprovarPedido: (id) => decidir(pedidoDe(id), 'APROVADO'),
      recusarPedido: (id) => decidir(pedidoDe(id), 'RECUSADO'),
      cancelarPedido: (id) => {
        const a = pedidoDe(id);
        return confirmar({
          titulo: 'Cancelar pedido de alteração', descricao: `${ACAO[a.acao]}: ${a.centro_nome || a.dados.nome}`, perigo: true, botao: 'Cancelar pedido',
          aoEnviar: async (_m, opId) => concluir(await api(`/api/centros/alteracoes/${a.id}/cancelar`, { metodo: 'POST', dados: {}, opId }), 'Pedido cancelado.'),
        });
      },
    });

    await carregar();
    return { recarregar: carregar };
  },
};

// =====================================================================
// Sugestões para o campo Canal (pode digitar outro).
const CANAIS_SUGERIDOS = ['Site próprio', 'Mercado Livre', 'Amazon', 'Shopee', 'AliExpress', 'Magazine Luiza', 'WhatsApp', 'E-mail', 'Telefone', 'Loja física', 'Representante'];

export const fornecedores = {
  titulo: 'Fornecedores',
  entidades: ['fornecedor'],
  async montar(el, params) {
    const f = { situacao: 'ativos', busca: params.get('q') || '' };
    let dados = [];
    const edita = pode('suprimentos');

    el.innerHTML = h`
      ${cabecalho('Fornecedores', 'Empresas e pessoas de quem compramos, com o site e os canais onde cada uma vende.',
        edita ? h`<button class="btn btn-principal" data-acao="novo">Novo fornecedor</button>` : '')}
      <div class="filtros">
        <label>Buscar<input type="search" data-filtro="busca" value="${f.busca}" placeholder="Nome, razão social, CNPJ ou categoria"></label>
        ${filtroSituacao(f.situacao)}
      </div>
      <datalist id="sugestoes-canal">${CANAIS_SUGERIDOS.map((c) => h`<option value="${c}"></option>`)}</datalist>
      <div data-lista></div>`.toString();
    const lista = el.querySelector('[data-lista]');

    // Canais de compra do fornecedor, na própria linha: link, editar e desativar/reativar.
    const canaisHtml = (x) => h`<ul class="canais">${x.canais.map((c) => h`<li class="${c.ativo ? '' : 'inativo'}">
        ${c.url ? h`<a href="${c.url}" target="_blank" rel="noopener noreferrer">${c.canal}</a>` : h`<span>${c.canal}</span>`}${c.vendedor ? h`<span class="sub-inline"> · ${c.vendedor}</span>` : ''}${c.ativo ? '' : h` <span class="selo off">Desativado</span>`}
        ${edita ? h`<button type="button" class="link" data-acao="editarCanal" data-id="${x.id}:${c.id}" aria-label="Editar canal ${c.canal}">editar</button><button type="button" class="link" data-acao="situacaoCanal" data-id="${x.id}:${c.id}">${c.ativo ? 'desativar' : 'reativar'}</button>` : ''}
      </li>`)}</ul>${!x.canais.length ? h`<span class="sub">Nenhum canal</span>` : ''}
      ${edita && x.ativo ? h`<button type="button" class="btn btn-pequeno" data-acao="incluirCanal" data-id="${x.id}">+ Canal</button>` : ''}`;

    const desenhar = () => {
      const b = normal(f.busca);
      const bDig = f.busca.replace(/\D/g, '');
      const linhas = dados.filter((x) => passaSituacao(x.ativo, f.situacao)
        && (!b || normal(`${x.nome} ${x.razao_social} ${x.categorias} ${x.contato} ${x.canais.map((c) => `${c.canal} ${c.vendedor}`).join(' ')}`).includes(b) || (bDig && String(x.documento || '').includes(bDig))));
      lista.innerHTML = h`${tabela({
        linhas,
        vazio: 'Nenhum fornecedor com esses filtros.',
        classeLinha: (x) => (x.ativo ? '' : 'inativo'),
        colunas: [
          { titulo: 'Fornecedor', ordem: (x) => x.nome, valor: (x) => h`${x.nome}<span class="sub">${x.razao_social}</span>` },
          { titulo: 'CPF/CNPJ', valor: (x) => h`<span class="nowrap">${documentoFmt(x.documento) || '—'}</span>` },
          { titulo: 'Contato', valor: (x) => h`${x.contato || '—'}<span class="sub">${[x.email, x.telefone].filter(Boolean).join(' · ')}</span>` },
          { titulo: 'Categorias', valor: (x) => x.categorias || '—' },
          { titulo: 'Site', valor: (x) => (x.site ? h`<a href="${x.site}" target="_blank" rel="noopener noreferrer">Abrir</a>` : '—') },
          { titulo: 'Canais de compra', ordem: (x) => x.canais.filter((c) => c.ativo).length, valor: canaisHtml },
          { titulo: 'Compras', ordem: (x) => x.compras, valor: (x) => String(x.compras) },
          { titulo: 'Situação', valor: (x) => situacao(x.ativo) },
          {
            titulo: '',
            valor: (x) => acoes(
              [edita && { acao: 'editar', id: x.id, rotulo: 'Editar' }],
              [edita && { acao: 'situacao', id: x.id, rotulo: x.ativo ? 'Desativar' : 'Reativar', perigo: x.ativo }, { acao: 'historico', id: x.id, rotulo: 'Histórico' }],
            ),
          },
        ],
      })}<p class="contagem">${linhas.length} de ${dados.length}</p>`.toString();
    };
    const carregar = async () => { dados = await api('/api/fornecedores'); desenhar(); };
    aoDigitar(el, (campo, valor) => { f[campo] = valor; desenhar(); });

    const campos = [
      { nome: 'nome', rotulo: 'Nome', obrigatorio: true, max: 140, ajuda: 'Como o fornecedor é conhecido.' },
      { nome: 'razao_social', rotulo: 'Razão social', max: 180 },
      { nome: 'documento', rotulo: 'CPF ou CNPJ', max: 20, ajuda: 'Conferido pelos dígitos verificadores.' },
      { nome: 'contato', rotulo: 'Pessoa de contato', max: 120 },
      { nome: 'email', rotulo: 'E-mail', tipo: 'email', max: 254 },
      { nome: 'telefone', rotulo: 'Telefone', max: 40 },
      { nome: 'site', rotulo: 'Site ou loja on-line', tipo: 'url', max: 1000, placeholder: 'https://' },
      { nome: 'categorias', rotulo: 'Categorias fornecidas', max: 300, placeholder: 'Ex.: Elétrica, Ferramentas' },
      { nome: 'observacoes', rotulo: 'Observações', tipo: 'textarea', max: 2000 },
    ];
    const camposCanal = [
      { nome: 'canal', rotulo: 'Canal', obrigatorio: true, max: 60, lista: 'sugestoes-canal', placeholder: 'Ex.: Mercado Livre, WhatsApp, loja física' },
      { nome: 'vendedor', rotulo: 'Nome na plataforma', max: 140, ajuda: 'Ex.: o nome da loja no Mercado Livre ou do vendedor.' },
      { nome: 'url', rotulo: 'Link da loja', tipo: 'url', max: 1000, largo: true, placeholder: 'https://' },
    ];
    const canalDe = (v) => {
      const [fid, cid] = v.split(':');
      const x = dados.find((y) => String(y.id) === fid);
      return { x, c: x.canais.find((k) => String(k.id) === cid) };
    };

    aoClicar(el, {
      novo: () => formulario({
        titulo: 'Novo fornecedor',
        descricao: 'O canal de compra é opcional aqui; outros canais podem ser incluídos depois, na própria lista.',
        largo: true,
        campos: [...campos,
          { tipo: 'html', html: h`<strong class="subtitulo-form">Canal de compra (opcional)</strong>` },
          ...camposCanal.map((c) => ({ ...c, nome: `canal_${c.nome}`, obrigatorio: false }))],
        botao: 'Cadastrar',
        aoEnviar: async (d, opId) => {
          const canais = d.canal_canal ? [{ canal: d.canal_canal, vendedor: d.canal_vendedor, url: d.canal_url }] : [];
          delete d.canal_canal; delete d.canal_vendedor; delete d.canal_url;
          const r = await api('/api/fornecedores', { metodo: 'POST', dados: { ...d, canais }, opId });
          avisar(`${r.nome} cadastrado.`);
          limparCache();
          await carregar();
          return r;
        },
      }),
      editar: (id) => {
        const x = dados.find((y) => String(y.id) === id);
        return formulario({
          titulo: `Editar ${x.nome}`,
          largo: true,
          campos,
          valores: { ...x, documento: documentoFmt(x.documento) },
          pedirMotivo: true,
          aoEnviar: async (d, opId) => {
            const r = await api(`/api/fornecedores/${x.id}`, { metodo: 'PUT', dados: { ...d, versao: x.versao }, opId });
            avisar('Alterações salvas.');
            limparCache();
            await carregar();
            return r;
          },
        });
      },
      situacao: (id) => {
        const x = dados.find((y) => String(y.id) === id);
        mudarSituacao({ nome: x.nome, ativo: x.ativo, url: `/api/fornecedores/${x.id}/situacao`, versao: x.versao, aoConcluir: carregar });
      },
      historico: (id) => {
        const x = dados.find((y) => String(y.id) === id);
        verHistorico('fornecedor', x.id, x.nome);
      },
      incluirCanal: (id) => {
        const x = dados.find((y) => String(y.id) === id);
        return formulario({
          titulo: `Incluir canal de compra: ${x.nome}`,
          campos: camposCanal,
          botao: 'Incluir',
          aoEnviar: async (d, opId) => {
            const r = await api(`/api/fornecedores/${x.id}/canais`, { metodo: 'POST', dados: d, opId });
            avisar('Canal incluído.');
            limparCache();
            await carregar();
            return r;
          },
        });
      },
      editarCanal: (v) => {
        const { x, c } = canalDe(v);
        return formulario({
          titulo: `Editar canal ${c.canal} de ${x.nome}`,
          campos: camposCanal,
          valores: c,
          pedirMotivo: true,
          aoEnviar: async (d, opId) => {
            const r = await api(`/api/fornecedores/${x.id}/canais/${c.id}`, { metodo: 'PUT', dados: { ...d, versao: c.versao }, opId });
            avisar('Canal alterado.');
            limparCache();
            await carregar();
            return r;
          },
        });
      },
      situacaoCanal: (v) => {
        const { x, c } = canalDe(v);
        return mudarSituacao({
          nome: `o canal ${c.canal}`, ativo: c.ativo, url: `/api/fornecedores/${x.id}/canais/${c.id}/situacao`, versao: c.versao,
          aoConcluir: () => { limparCache(); return carregar(); },
        });
      },
    });

    await carregar();
    return { recarregar: carregar };
  },
};

// =====================================================================
export const locais = {
  titulo: 'Locais de estoque',
  // Item próprio no menu, no grupo Suprimentos (14/12/2026). O ADM também chega por Configurações e o Estoque pela aba Locais do Inventário.
  menu: 'locais',
  entidades: ['local'],
  // semCabecalho: quando aparece como aba dentro do Inventário.
  async montar(el, _params, { semCabecalho = false } = {}) {
    let dados = [];
    let fSit = 'ativos';
    // Estoque e Suprimentos gerenciam os locais (mesma regra do servidor, AREAS_GEREM_ESTOQUE).
    const edita = pode('estoque', 'suprimentos');
    const botaoNovo = edita ? h`<button class="btn btn-principal" data-acao="novo">Novo local</button>` : '';
    el.innerHTML = h`
      ${semCabecalho ? h`<div class="acoes barra-direita">${botaoNovo}</div>` : cabecalho('Locais de estoque', 'Onde os materiais ficam guardados. Um local pode ter sublocais, como os armários do LAVA.', botaoNovo)}
      <div class="filtros">${filtroSituacao(fSit)}</div>
      <div data-lista></div>`.toString();
    const lista = el.querySelector('[data-lista]');
    // Nível na árvore: quantos locais acima (pelo caminho "A › B › C").
    const nivel = (l) => (l.caminho || l.nome).split(' › ').length - 1;
    const desenhar = () => {
      const linhas = dados.filter((l) => passaSituacao(l.ativo, fSit));
      lista.innerHTML = tabela({
        linhas,
        vazio: 'Nenhum local com esse filtro.',
        classeLinha: (l) => (l.ativo ? '' : 'inativo'),
        colunas: [
          { titulo: 'Local', ordem: (l) => normal(l.caminho || l.nome), valor: (l) => h`<span class="local-arvore" style="--nivel:${nivel(l)}">${nivel(l) ? h`<span class="local-ramo" aria-hidden="true">└</span>` : ''}<strong>${l.nome}</strong>${l.lava ? h` <span class="selo">Empréstimos LAVA</span>` : ''}${nivel(l) ? h`<span class="sub">${l.caminho}</span>` : ''}</span>` },
          { titulo: 'Descrição', valor: (l) => l.descricao || '—' },
          { titulo: 'Itens', classe: 'num', ordem: (l) => l.itens, valor: (l) => h`${String(l.itens)}${l.sublocais ? h`<span class="sub">${l.sublocais} ${l.sublocais === 1 ? 'sublocal' : 'sublocais'}</span>` : ''}` },
          { titulo: 'Situação', valor: (l) => h`${situacao(l.ativo)}${l.na_lava && !l.lava ? h`<span class="sub">Itens entram no catálogo LAVA</span>` : ''}` },
          {
            titulo: '',
            valor: (l) => acoes(
              [edita && { acao: 'editar', id: l.id, rotulo: 'Editar' }, edita && l.ativo && { acao: 'sublocal', id: l.id, rotulo: 'Novo sublocal' }],
              [edita && { acao: 'situacao', id: l.id, rotulo: l.ativo ? 'Desativar' : 'Reativar', perigo: l.ativo }, { acao: 'historico', id: l.id, rotulo: 'Histórico' },
                edita && { acao: 'excluir', id: l.id, rotulo: 'Excluir local', perigo: true }],
            ),
          },
        ],
      }).toString();
    };
    const carregar = async () => { dados = await api('/api/locais'); desenhar(); };
    aoDigitar(el, (c, v) => { if (c === 'situacao') { fSit = v; desenhar(); } });
    // Locais que podem ficar "por cima": ativos, e nunca o próprio local nem um sublocal dele.
    const campos = (atual = null) => {
      const dentroDele = (l) => atual && ((l.caminho || '') === atual.caminho || (l.caminho || '').startsWith(`${atual.caminho} › `));
      return [
        { nome: 'nome', rotulo: 'Nome do local', obrigatorio: true, max: 100, placeholder: 'Ex.: Armário 2' },
        { nome: 'pai_id', rotulo: 'Fica dentro de', tipo: 'select', vazio: 'Nenhum (local principal)', opcoes: dados.filter((l) => l.ativo && !dentroDele(l)).map((l) => ({ valor: l.id, rotulo: l.caminho || l.nome })) },
        { nome: 'descricao', rotulo: 'Descrição', max: 300 },
        { nome: 'lava', rotulo: 'Local dos empréstimos LAVA: ativos e equipamentos técnicos guardados aqui ou nos sublocais entram sozinhos no catálogo de empréstimos', tipo: 'checkbox', largo: true },
      ];
    };
    const criar = (paiId = '') => formulario({
      titulo: paiId ? `Novo sublocal em ${dados.find((x) => String(x.id) === String(paiId)).caminho}` : 'Novo local', campos: campos(), valores: { pai_id: paiId }, botao: 'Criar',
      aoEnviar: async (d, opId) => { const r = await api('/api/locais', { metodo: 'POST', dados: d, opId }); avisar(`${r.caminho} criado.`); limparCache(); await carregar(); return r; },
    });
    aoClicar(el, {
      novo: () => criar(),
      sublocal: (id) => criar(id),
      editar: (id) => {
        const l = dados.find((x) => String(x.id) === id);
        return formulario({
          titulo: `Editar ${l.caminho || l.nome}`, campos: campos(l), valores: l, pedirMotivo: true,
          descricao: l.itens || l.sublocais ? 'Mudar "Fica dentro de" ou "Local dos empréstimos LAVA" muda junto os itens deste local e dos sublocais: entram ou saem do catálogo de empréstimos.' : '',
          aoEnviar: async (d, opId) => { const r = await api(`/api/locais/${l.id}`, { metodo: 'PUT', dados: { ...d, versao: l.versao }, opId }); avisar('Alterações salvas.'); limparCache(); await carregar(); return r; },
        });
      },
      situacao: (id) => {
        const l = dados.find((x) => String(x.id) === id);
        mudarSituacao({ nome: l.nome, ativo: l.ativo, url: `/api/locais/${l.id}/situacao`, versao: l.versao, aoConcluir: carregar });
      },
      historico: (id) => { const l = dados.find((x) => String(x.id) === id); verHistorico('local', l.id, l.nome); },
      excluir: (id) => {
        const l = dados.find((x) => String(x.id) === id);
        return confirmar({
          titulo: `Excluir ${l.nome}`, motivo: true, perigo: true, botao: 'Excluir',
          descricao: 'Só é possível excluir um local que nunca teve itens. Com itens, mova-os para outro local ou desative este.',
          aoEnviar: async (motivo, opId) => { const r = await api(`/api/locais/${l.id}`, { metodo: 'DELETE', dados: { motivo }, opId }); avisar(`${l.nome} excluído.`); limparCache(); await carregar(); return r; },
        });
      },
    });
    await carregar();
    return { recarregar: carregar };
  },
};

// =====================================================================
export const listas = {
  titulo: 'Categorias e unidades',
  menu: 'configuracoes',
  entidades: ['lista'],
  async montar(el) {
    const TIPOS = [
      ['CATEGORIA', 'Categorias', 'Categorias de material. A sigla de 3 letras entra no ID do material (PRJ-023-ELE-NAC-001).'],
      ['UNIDADE', 'Unidades', 'Unidades de medida. Unidades contáveis (un, caixa…) só aceitam quantidade inteira; m, kg e l aceitam fração.'],
    ];
    let tipo = 'CATEGORIA';
    let dados = [];
    const adm = estado.usuario.adm;
    el.innerHTML = h`
      ${cabecalho('Categorias e unidades', 'Opções que aparecem nos formulários. Itens em uso não são apagados: são desativados.',
        adm ? h`<button class="btn btn-principal" data-acao="novo">Incluir</button>` : '')}
      <div data-abas></div>
      <p class="contagem" data-desc></p>
      <div data-lista></div>`.toString();
    const lista = el.querySelector('[data-lista]');
    const desenhar = () => {
      el.querySelector('[data-abas]').innerHTML = abas(TIPOS.map(([t, r]) => [t, r]), tipo).toString();
      el.querySelector('[data-desc]').textContent = TIPOS.find((t) => t[0] === tipo)[2];
      lista.innerHTML = tabela({
        linhas: dados.filter((i) => i.tipo === tipo),
        classeLinha: (i) => (i.ativo ? '' : 'inativo'),
        colunas: [
          { titulo: 'Valor', ordem: (i) => i.valor, valor: (i) => i.valor },
          tipo === 'CATEGORIA'
            ? { titulo: 'Sigla', valor: (i) => h`<span class="codigo">${i.sigla || '—'}</span>` }
            : { titulo: 'Aceita fração', valor: (i) => (i.fracionavel ? 'Sim' : 'Não, só inteiro') },
          { titulo: 'Ordem', ordem: (i) => i.ordem, valor: (i) => String(i.ordem) },
          { titulo: 'Situação', valor: (i) => situacao(i.ativo) },
          {
            titulo: '',
            valor: (i) => acoes(
              [adm && { acao: 'editar', id: i.id, rotulo: 'Editar' }],
              [adm && { acao: 'situacao', id: i.id, rotulo: i.ativo ? 'Desativar' : 'Reativar', perigo: i.ativo }, { acao: 'historico', id: i.id, rotulo: 'Histórico' },
                adm && { acao: 'apagar', id: i.id, rotulo: 'Apagar', perigo: true }],
            ),
          },
        ],
      }).toString();
    };
    const carregar = async () => { dados = await api('/api/listas'); desenhar(); };
    const campos = () => [
      { nome: 'valor', rotulo: 'Valor', obrigatorio: true, max: 60 },
      tipo === 'CATEGORIA'
        ? { nome: 'sigla', rotulo: 'Sigla (3 letras)', obrigatorio: true, max: 3, ajuda: 'Entra no ID de novos materiais. IDs já gerados não mudam.' }
        : { nome: 'fracionavel', rotulo: 'Aceita quantidade com fração (ex.: 2,5 m)', tipo: 'checkbox', largo: true },
      { nome: 'ordem', rotulo: 'Ordem na lista', tipo: 'numero', min: 0, maxNum: 9999 },
    ];
    aoClicar(el, {
      aba: (t) => { tipo = t; desenhar(); },
      novo: () => formulario({
        titulo: `Incluir em ${TIPOS.find((t) => t[0] === tipo)[1]}`, campos: campos(), botao: 'Incluir',
        valores: { ordem: dados.filter((i) => i.tipo === tipo).length + 1 },
        aoEnviar: async (d, opId) => { const r = await api('/api/listas', { metodo: 'POST', dados: { ...d, tipo }, opId }); avisar(`${r.valor} incluído.`); limparCache(); await carregar(); return r; },
      }),
      editar: (id) => {
        const i = dados.find((x) => String(x.id) === id);
        return formulario({
          titulo: `Editar ${i.valor}`, campos: campos(), valores: i, pedirMotivo: true,
          aoEnviar: async (d, opId) => { const r = await api(`/api/listas/${i.id}`, { metodo: 'PUT', dados: { ...d, versao: i.versao }, opId }); avisar('Alterações salvas.'); limparCache(); await carregar(); return r; },
        });
      },
      situacao: (id) => {
        const i = dados.find((x) => String(x.id) === id);
        mudarSituacao({ nome: i.valor, ativo: i.ativo, url: `/api/listas/${i.id}/situacao`, versao: i.versao, aoConcluir: carregar });
      },
      historico: (id) => { const i = dados.find((x) => String(x.id) === id); verHistorico('lista', i.id, i.valor); },
      // Apagar: se algo usa o valor, escolhe-se outro da mesma lista para ficar no lugar.
      apagar: async (id) => {
        const i = dados.find((x) => String(x.id) === id);
        const { usos } = await api(`/api/listas/${i.id}/uso`);
        const nome = i.tipo === 'CATEGORIA' ? 'categoria' : 'unidade';
        const total = usos.reduce((s, u) => s + u.n, 0);
        const outras = dados.filter((x) => x.tipo === i.tipo && x.id !== i.id && x.ativo).map((x) => ({ valor: x.id, rotulo: x.valor }));
        return formulario({
          titulo: `Apagar ${nome} "${i.valor}"`,
          descricao: total ? `Em uso: ${usos.map((u) => `${u.n} ${u.rotulo}`).join(', ')}. Escolha a ${nome} que fica no lugar: todos passam para ela.`
            : `Nada usa esta ${nome}. Ela sai da lista.`,
          campos: total ? [{ nome: 'substituto_id', rotulo: `${nome[0].toUpperCase()}${nome.slice(1)} que fica no lugar`, tipo: 'select', opcoes: outras, obrigatorio: true, largo: true }] : [],
          pedirMotivo: true, perigo: true, botao: total ? `Trocar ${total} e apagar` : 'Apagar',
          aoEnviar: async (d, opId) => {
            const r = await api(`/api/listas/${i.id}/apagar`, { metodo: 'POST', opId, dados: d });
            avisar(r.substituto ? `"${r.apagado}" apagada; os registros passaram para "${r.substituto}".` : `"${r.apagado}" apagada.`);
            limparCache(); await carregar(); return r;
          },
        });
      },
    });
    await carregar();
    return { recarregar: carregar };
  },
};

// =====================================================================
export const acessos = {
  titulo: 'Acessos',
  adm: true,
  entidades: ['usuario', 'centro_custo'],
  async montar(el) {
    let dados = [];
    const f = { situacao: 'ativos', busca: '' };
    const { grupos: GRUPOS, perfisFin } = await api('/api/usuarios/grupos');
    // Perfil no Financeiro: só faz sentido para quem entra lá (área Financeiro ou ADM).
    const usaFinanceiro = (u) => u.efetivas.includes('financeiro') || u.efetivas.includes('adm');
    const nomePerfilFin = (v) => perfisFin.find((p) => p.valor === v)?.rotulo || v;
    const areasDoGrupo = (g) => GRUPOS.find((x) => x.grupo.toLowerCase() === String(g).toLowerCase())?.areas || [];
    const topo = h`
      ${cabecalho('Acessos', 'As áreas vêm dos grupos recebidos no login. Gerentes, diretores e substitutos de centros ativos também recebem Consulta automaticamente. Suprimentos inclui a gestão do estoque. Os grupos e as áreas são apenas consultados aqui.',
        h`<button class="btn btn-principal" data-acao="novo">Pré-cadastrar pessoa</button>`)}
      <section class="bloco"><h2>Grupos do Authelia</h2>${tabela({
        linhas: GRUPOS,
        colunas: [
          { titulo: 'Grupo', valor: (g) => h`<span class="codigo">${g.grupo}</span>${g.obrigatorio ? h`<span class="sub">Obrigatório para entrar</span>` : ''}` },
          { titulo: 'Libera', valor: (g) => h`<div class="chips">${g.areas.map((a) => h`<span class="selo">${nomeArea(a)}</span>`)}</div>` },
        ],
      })}</section>`;
    el.innerHTML = h`${topo}
      <div class="filtros">
        <label>Buscar<input type="search" data-filtro="busca" placeholder="Nome ou e-mail"></label>
        ${filtroSituacao(f.situacao)}
      </div>
      <div data-lista></div>`.toString();
    const lista = el.querySelector('[data-lista]');
    const desenhar = () => {
      const b = normal(f.busca);
      const linhas = dados.filter((u) => passaSituacao(u.ativo, f.situacao) && (!b || normal(`${u.nome} ${u.email} ${(u.grupos || []).join(' ')}`).includes(b)));
      lista.innerHTML = h`${tabela({
        linhas,
        classeLinha: (u) => (u.ativo ? '' : 'inativo'),
        colunas: [
          { titulo: 'Pessoa', ordem: (u) => u.nome, valor: (u) => h`${u.nome}<span class="sub">${u.email}</span>` },
          { titulo: 'Grupos do Authelia', valor: (u) => (u.grupos?.length
            ? h`<div class="chips">${u.grupos.map((g) => h`<span class="selo ${areasDoGrupo(g).length ? 'info' : 'off'}">${g}</span>`)}</div>`
            : h`<span class="selo perigo">Sem grupo: não entra</span>`) },
          { titulo: 'Áreas', valor: (u) => h`<div class="chips">${u.efetivas.map((p) => h`<span class="selo ${p === 'adm' ? 'alerta' : ''}" title="${p === 'consulta' && u.consulta_por_gestao ? 'Também concedida pelo papel de Gerente, Diretor ou substituto' : 'Pelo grupo do login'}">${nomeArea(p)}</span>`)}</div>` },
          { titulo: 'Aprova em', valor: (u) => {
            if (!u.aprova_em) return '—';
            const itens = u.aprova_em.split(', ');
            return itens.length > 4 ? h`${itens.slice(0, 4).join(', ')}<span class="sub">e mais ${itens.length - 4}</span>` : u.aprova_em;
          } },
          { titulo: 'Financeiro', valor: (u) => (usaFinanceiro(u) ? nomePerfilFin(u.fin_perfil) : '—') },
          { titulo: 'Último acesso', ordem: (u) => u.ultimo_acesso || '', valor: (u) => (u.ultimo_acesso ? dataHora(u.ultimo_acesso) : 'Ainda não entrou') },
          { titulo: 'Situação', valor: (u) => situacao(u.ativo) },
          { titulo: '', valor: (u) => acoes([{ acao: 'editar', id: u.id, rotulo: 'Editar' }], [
            { acao: 'banco', id: u.id, rotulo: u.banco || u.pix ? 'Dados bancários' : 'Cadastrar dados bancários' },
            { acao: 'historico', id: u.id, rotulo: 'Histórico' },
            u.id !== estado.usuario.id && { acao: 'excluir', id: u.id, rotulo: 'Excluir pessoa', perigo: true },
          ]) },
        ],
      })}<p class="contagem">${linhas.length} de ${dados.length}</p>`.toString();
    };
    const carregar = async () => { dados = await api('/api/usuarios'); desenhar(); };
    // Excluir: quem aprova em algum centro passa os centros (e as aprovações pendentes) para um substituto.
    const excluir = async (u) => {
      const centrosDela = u.aprova_em || '';
      const pessoas = centrosDela ? (await opcoesPessoas()).filter((p) => String(p.valor) !== String(u.id)) : [];
      return formulario({
        titulo: `Excluir ${u.nome}`,
        descricao: `${u.email}. Se a pessoa não tem nenhum registro no sistema, o cadastro é apagado. Se tem (pedidos, aprovações, compras), ela sai desta lista e perde o acesso, mas o histórico continua mostrando o nome. Para impedir que entre de novo, tire-a também do grupo "Grupo_Funcionarios" no Authelia.`,
        campos: centrosDela ? [
          { tipo: 'html', largo: true, html: h`<div class="efeitos"><strong>Esta pessoa aprova em:</strong> ${centrosDela}. Quem você escolher abaixo assume esses papéis, e as aprovações pendentes desses centros passam para ela.</div>` },
          { nome: 'substituto_id', rotulo: 'Quem assume no lugar', tipo: 'select', opcoes: pessoas, obrigatorio: true, largo: true },
        ] : [],
        pedirMotivo: true, perigo: true, botao: 'Excluir',
        aoEnviar: async (d, opId) => {
          const r = await api(`/api/usuarios/${u.id}`, { metodo: 'DELETE', dados: d, opId });
          avisar(`${r.apagado ? `${u.nome} excluído.` : `${u.nome} saiu da lista. O histórico foi mantido.`}${r.centros_transferidos ? ` ${r.centros_transferidos} centro(s) de custo passaram para o substituto.` : ''}`);
          limparCache(); await carregar(); return r;
        },
      });
    };
    aoDigitar(el, (c, v) => { f[c] = v; desenhar(); });
    aoClicar(el, {
      novo: () => formulario({
        titulo: 'Pré-cadastrar pessoa',
        descricao: 'Use para escolher alguém como Gerente ou Diretor antes do primeiro acesso. O e-mail deve ser o mesmo da conta no Authelia.',
        campos: [
          { nome: 'email', rotulo: 'E-mail', tipo: 'email', obrigatorio: true, max: 254 },
          { nome: 'nome', rotulo: 'Nome', obrigatorio: true, max: 120 },
        ],
        botao: 'Cadastrar',
        aoEnviar: async (d, opId) => { const r = await api('/api/usuarios', { metodo: 'POST', dados: d, opId }); avisar(`${r.nome} cadastrado.`); limparCache(); await carregar(); return r; },
      }),
      editar: (id) => {
        const u = dados.find((x) => String(x.id) === id);
        return formulario({
          titulo: `Acesso de ${u.nome}`,
          descricao: u.email,
          campos: [
            { nome: 'nome', rotulo: 'Nome', obrigatorio: true, max: 120, largo: true },
            { nome: 'fin_perfil', rotulo: 'Perfil no Financeiro', tipo: 'select', vazio: false, opcoes: perfisFin, largo: true,
              ajuda: 'Permissões no Financeiro oficial. Somente o ADM pode alterar o perfil.' },
            { tipo: 'html', largo: true, html: h`<details class="campos-recolhidos"><summary>O que cada perfil pode</summary>
              <ul class="perfis-fin">${perfisFin.map((p) => h`<li><strong>${p.rotulo}:</strong> ${PERFIS_TXT[p.valor]}</li>`)}</ul></details>` },
            { nome: 'ativo', rotulo: 'Acesso ativo', tipo: 'checkbox', largo: true },
          ],
          valores: { nome: u.nome, ativo: u.ativo, fin_perfil: u.fin_perfil },
          pedirMotivo: true,
          aoEnviar: async (d, opId) => { const r = await api(`/api/usuarios/${u.id}`, { metodo: 'PUT', dados: { ...d, versao: u.versao }, opId }); avisar('Acesso atualizado.'); limparCache(); await carregar(); return r; },
        });
      },
      historico: (id) => { const u = dados.find((x) => String(x.id) === id); verHistorico('usuario', u.id, u.nome); },
      excluir: (id) => excluir(dados.find((x) => String(x.id) === id)),
      banco: (id) => {
        const u = dados.find((x) => String(x.id) === id);
        return formulario({
          titulo: `Dados bancários de ${u.nome}`, descricao: 'Usados pelo Financeiro para pagar reembolsos. Só o ADM cadastra e altera; os outros veem só o banco e o final da chave PIX.',
          campos: [{ nome: 'banco', rotulo: 'Banco', max: 120, placeholder: 'Ex.: 260 - Nubank', largo: true }, { nome: 'pix', rotulo: 'Chave PIX', max: 140, largo: true }],
          valores: { banco: u.banco || '', pix: u.pix || '' },
          aoEnviar: async (d, opId) => { const r = await api(`/api/usuarios/${u.id}/dados-bancarios`, { metodo: 'PUT', opId, dados: d }); avisar('Dados bancários salvos.'); await carregar(); return r; },
        });
      },
    });
    await carregar();
    return { recarregar: carregar };
  },
};

// =====================================================================
// Abas (09/12/2026): Regras gerais | Estrutura organizacional (da Central de RH antiga). Os eventos saíram daqui em
// 17/12/2026: são criados e editados no Calendário (Tarefas › Calendário), com aprovação da Diretoria.
export const configuracoes = {
  titulo: 'Configurações',
  adm: true,
  entidades: ['configuracao', 'rh_estrutura'],
  async montar(el, params) {
    if (params?.get('aba') === 'eventos') { location.hash = '#/tarefas?aba=calendario'; return {}; }
    let aba = ['regras', 'estrutura'].includes(params?.get('aba')) ? params.get('aba') : 'regras';
    let filho = null;
    const desenhar = async () => {
      el.innerHTML = h`${cabecalho('Configurações', {
        regras: 'Regras gerais do sistema. Toda alteração pede motivo e fica na auditoria.',
        estrutura: 'Cargos, setores, departamentos e tipos de evento.',
      }[aba])}
        ${abas([['regras', 'Regras gerais'], ['estrutura', 'Estrutura organizacional']], aba)}<div data-aba></div>`.toString();
      const alvo = el.querySelector('[data-aba]');
      filho = await ({ regras: regrasGerais, estrutura: estruturaAdm })[aba](alvo);
    };
    aoClicar(el, { aba: async (a) => { if (a !== aba) { aba = a; await desenhar(); } } });
    await desenhar();
    return { recarregar: () => filho?.recarregar?.() };
  },
};

async function regrasGerais(el) {
  let dados = [];
  el.innerHTML = h`<div data-lista></div><section class="bloco atalhos-config"><h2>Outros cadastros e registros</h2><div class="atalhos">
      <a href="#/listas"><strong>Categorias e unidades</strong><span>Siglas das categorias e unidades de medida</span></a>
      <a href="#/locais"><strong>Locais de estoque</strong><span>Onde os materiais ficam guardados</span></a>
      <a href="#/emails"><strong>E-mails</strong><span>Fila de envio, erros e reenvio</span></a>
      <a href="#/auditoria"><strong>Auditoria</strong><span>Tudo o que foi gravado, por quem e por quê</span></a>
      <a href="#/manual"><strong>Como usar</strong><span>Orientações para cada etapa</span></a>
    </div></section>`.toString();
  const lista = el.querySelector('[data-lista]');
  const mostrar = (c) => {
    if (c.chave === 'lembrete_hora') return `${String(c.valor ?? 9).padStart(2, '0')}:00`;
    if (c.tipo === 'bool') return c.valor ? 'Ligado' : 'Desligado';
    if (c.tipo === 'categorias') return c.valor?.length ? c.valor.join(', ') : 'Nenhuma';
    if (c.tipo === 'email') return c.valor || 'Não informado';
    return String(c.valor ?? '');
  };
  const desenhar = () => {
    const chavesRotinas = ['lembrete_hora', 'lembrete_intervalo_dias', 'lembrete_maximo', 'pendencias_semanais'];
    const horario = dados.find((c) => c.chave === 'lembrete_hora');
    const hora = horario ? mostrar(horario) : '09:00';
    const semanal = dados.find((c) => c.chave === 'pendencias_semanais')?.valor !== false;
    lista.innerHTML = h`<section class="config-rotinas" aria-labelledby="titulo-rotinas">
      <div class="config-rotinas-cabecalho"><div><h2 id="titulo-rotinas">Lembretes e rotinas</h2><p>Todos os envios diários no mesmo horário, em lotes por pessoa.</p></div><button type="button" class="btn btn-principal" data-acao="alterar" data-id="lembrete_hora">Alterar horário</button></div>
      <div class="config-rotinas-horario"><div class="config-rotinas-relogio"><strong>${hora}</strong><span>Horário de Brasília</span></div><div><h3>Rotinas diárias</h3><p>Aprovações, Engenharia, manutenção preventiva, cobranças de empréstimos atrasados e limpeza diária.</p><p class="config-rotinas-semana">${semanal ? `Resumo semanal: segunda-feira, às ${hora}.` : 'Resumo semanal desativado.'}</p><span class="sub">Devoluções próximas do LAVA continuam sendo avisadas até 30 minutos antes do prazo.</span></div></div>
      <div class="config-rotinas-regras">${dados.filter((c) => chavesRotinas.includes(c.chave) && c.chave !== 'lembrete_hora').map((c) => h`<div><span>${c.rotulo}</span><strong>${c.chave === 'lembrete_intervalo_dias' ? `${c.valor} dias úteis` : c.chave === 'lembrete_maximo' ? `${c.valor} lembretes` : mostrar(c)}</strong><button type="button" class="btn btn-pequeno" data-acao="alterar" data-id="${c.chave}" aria-label="Alterar ${c.rotulo.toLowerCase()}">Alterar</button></div>`)}</div>
      <div class="config-rotinas-rodape"><span>Alterações ficam registradas com motivo e passam a valer nas próximas verificações.</span><button type="button" class="btn btn-pequeno" data-acao="historico" data-id="lembrete_hora">Histórico do horário</button></div>
    </section><h2 class="config-outras-regras">Outras regras do sistema</h2>${tabela({
      linhas: dados.filter((c) => !chavesRotinas.includes(c.chave)),
      colunas: [
        { titulo: 'Configuração', valor: (c) => h`${c.rotulo}<span class="sub">${c.ajuda}</span>` },
        { titulo: 'Valor atual', valor: (c) => h`<strong>${mostrar(c)}</strong>` },
        { titulo: 'Alterada', valor: (c) => (c.atualizado_por_nome ? h`${dataCurta(c.atualizado_em)}<span class="sub">${c.atualizado_por_nome}</span>` : 'Valor inicial') },
        { titulo: '', valor: (c) => acoes([{ acao: 'alterar', id: c.chave, rotulo: 'Alterar' }], [{ acao: 'historico', id: c.chave, rotulo: 'Histórico' }]) },
      ],
    })}`.toString();
  };
  const carregar = async () => { dados = await api('/api/configuracoes'); desenhar(); };
  aoClicar(el, {
    alterar: async (chave) => {
      const c = dados.find((x) => x.chave === chave);
      let campo;
      if (c.chave === 'lembrete_hora') campo = { nome: 'valor', rotulo: 'Todos os dias, a partir de', tipo: 'select', vazio: false, largo: true, opcoes: Array.from({ length: 24 }, (_, n) => ({ valor: n, rotulo: `${String(n).padStart(2, '0')}:00` })), ajuda: 'Horário de Brasília. Vale também para o resumo de segunda-feira. Rotinas já executadas hoje não são repetidas.' };
      else if (c.tipo === 'bool') campo = { nome: 'valor', rotulo: c.rotulo, tipo: 'checkbox', largo: true };
      else if (c.tipo === 'inteiro') campo = { nome: 'valor', rotulo: c.rotulo, tipo: 'numero', min: c.min, maxNum: c.max, obrigatorio: true, ajuda: `De ${c.min} a ${c.max}.` };
      else if (c.tipo === 'email') campo = { nome: 'valor', rotulo: c.rotulo, tipo: 'email', max: 254, largo: true };
      else if(c.tipo==='url')campo={nome:'valor',rotulo:c.rotulo,tipo:'url',max:500,largo:true};
        else if (c.tipo === 'texto') campo = { nome: 'valor', rotulo: c.rotulo, max: 160, obrigatorio: true, largo: true };
      else campo = { nome: 'valor', rotulo: c.rotulo, tipo: 'checks', opcoes: await opcoesLista('CATEGORIA') };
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
}

// =====================================================================
export const auditoria = {
  titulo: 'Auditoria',
  menu: 'configuracoes',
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
        <label>Buscar<input type="search" data-filtro="q" placeholder="Pessoa, ação, registro ou motivo"></label>
      </div>
      <div data-lista></div>`.toString();
    const lista = el.querySelector('[data-lista]');
    const desenhar = () => {
      lista.innerHTML = h`${tabela({
        linhas: dados,
        vazio: 'Nenhum registro encontrado.',
        colunas: [
          { titulo: 'Quando', valor: (a) => h`<span class="nowrap">${dataHora(a.data)}</span>` },
          { titulo: 'Pessoa', valor: (a) => h`${a.usuario_nome || 'Sistema'}<span class="sub">${a.usuario_email}</span>` },
          { titulo: 'Ação', valor: (a) => h`${a.acao}<span class="sub">${ENTIDADES[a.entidade] || a.entidade}: ${a.rotulo || a.entidade_id}</span>` },
          { titulo: 'Motivo', valor: (a) => a.motivo || '—' },
          { titulo: '', valor: (a) => h`<button class="btn btn-pequeno" data-acao="ver" data-id="${a.id}">Detalhes</button>` },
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
    aoDigitar(el, (c, v) => { f[c] = v; buscar(); }, 350);
    aoClicar(el, {
      mais: () => buscar(true),
      ver: (id) => {
        const a = dados.find((x) => String(x.id) === id);
        painel({
          titulo: a.acao,
          lateral: true,
          descricao: `${dataHora(a.data)} · ${a.usuario_nome || 'Sistema'}${a.usuario_email ? ` (${a.usuario_email})` : ''}`,
          corpo: h`<p><strong>${ENTIDADES[a.entidade] || a.entidade}:</strong> ${a.rotulo || a.entidade_id}</p>${a.motivo ? h`<p>Motivo: ${a.motivo}</p>` : ''}${mudancasHtml(a.antes, a.depois) || h`<p class="vazio">Sem detalhes de campos.</p>`}`,
        });
      },
    });
    await buscar();
    return { recarregar: () => buscar() };
  },
};

