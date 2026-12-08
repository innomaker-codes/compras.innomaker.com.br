// Financeiro teste · Configurações, Aprovações, Clientes e fornecedores e a barra de perfil simulado.
// Simulação isolada: nada daqui mexe no Financeiro de verdade; integrações nunca chamam serviços de fora.
import {
  api, h, avisar, formulario, tabela, acoes, aoClicar, cabecalho, abas, moeda, dataBR, dataHora,
} from '../ui.js';
import {
  STATUS, TIPOS_PESSOA, NOME_PESSOA, contasPlano, centrosSim, analiticas, opcoesDe, filtrosLista,
} from './fin-comum.js';

const PERFIS_TXT = {
  ADMINISTRADOR: 'Faz tudo, inclusive configurações e lançar em período fechado para operadores.',
  FINANCEIRO: 'Lança e paga contas, cuida das contas bancárias e da conciliação. Não aprova pagamentos nem muda configurações.',
  APROVADOR: 'Vê tudo e decide aprovações (pagamentos, compras e reembolsos).',
  SOLICITANTE: 'Vê tudo e só registra documentos simulados (compras, reembolsos, manutenção).',
  CONSULTA: 'Só vê.',
};
const SIT_APROV = { PENDENTE: ['Aguardando', 'alerta'], APROVADO: ['Aprovado', 'ok'], RECUSADO: ['Recusado', 'perigo'] };
const TIPO_APROV = { PAGAMENTO: 'Pagamento', COMPRA: 'Compra', REEMBOLSO: 'Reembolso' };
const seloDe = (mapa, k) => (mapa[k] ? h`<span class="selo ${mapa[k][1]}">${mapa[k][0]}</span>` : '');

// ---------------- Barra "agindo como" (todas as telas do Financeiro teste) ----------------
export async function barraPerfil(el) {
  if (!el) return;
  try {
    const p = await api('/api/fin/perfil');
    el.innerHTML = h`<label class="barra-perfil-fin">Agindo como <select data-perfil title="${PERFIS_TXT[p.perfil]}">${p.perfis.map((x) => h`<option value="${x.valor}" ${x.valor === p.perfil ? h`selected` : ''}>${x.rotulo}</option>`)}</select></label>
      ${p.perfil === 'ADMINISTRADOR' ? '' : h`<span class="sub">${PERFIS_TXT[p.perfil]}</span>`}`.toString();
    el.querySelector('[data-perfil]').addEventListener('change', async (ev) => {
      try {
        await api('/api/fin/perfil', { metodo: 'POST', dados: { perfil: ev.target.value } });
        avisar('Perfil trocado.');
        window.dispatchEvent(new HashChangeEvent('hashchange'));
      } catch (e) { avisar(e.message, 'erro'); }
    });
  } catch { el.innerHTML = ''; }
}

// ---------------- Aprovações ----------------
export const finAprovacoes = {
  titulo: 'Aprovações', entidades: ['fin_teste'],
  async montar(el) {
    let filtro = 'PENDENTE';
    let lista = [];
    // Busca, projeto (do título) e período pela data do pedido, no horário de Brasília.
    const barra = await filtrosLista({ busca: 'Descrição, conta ou quem pediu' });
    const campos = { texto: (a) => `${TIPO_APROV[a.tipo] || ''} ${a.descricao} ${a.titulo_codigo || ''} ${a.solicitado_por_nome || ''}`,
      centro: (a) => a.projetos || [], data: (a) => new Date(a.criado_em).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }) };
    el.innerHTML = h`${cabecalho('Aprovações', 'Pagamentos, compras e reembolsos acima da alçada.')}
      <div data-abas></div><div data-filtros></div><div data-corpo></div>`.toString();
    const pintar = () => {
      el.querySelector('[data-abas]').innerHTML = h`${abas([['PENDENTE', 'Aguardando'], ['APROVADO', 'Aprovadas'], ['RECUSADO', 'Recusadas'], ['', 'Todas']], filtro)}`.toString();
      el.querySelector('[data-corpo]').innerHTML = h`
        ${tabela({ linhas: lista.filter((a) => barra.passa(a, campos)), vazio: barra.ativo() ? 'Nenhuma aprovação com estes filtros.' : filtro === 'PENDENTE' ? 'Nada aguardando aprovação.' : 'Nenhuma aprovação.', colunas: [
          { titulo: 'O quê', valor: (a) => h`<strong>${TIPO_APROV[a.tipo]}</strong> · ${a.descricao}${a.titulo_vencimento ? h`<span class="sub">Vence ${dataBR(a.titulo_vencimento)}</span>` : ''}${a.aviso ? h`<span class="sub alerta">${a.aviso}</span>` : ''}` },
          { titulo: 'Valor', classe: 'num', valor: (a) => moeda(a.valor) },
          { titulo: 'Pedido', valor: (a) => h`${dataHora(a.criado_em)}<span class="sub">${a.solicitado_por_nome || '—'}</span>` },
          { titulo: 'Situação', valor: (a) => h`${seloDe(SIT_APROV, a.status)}${a.decidido_por_nome ? h`<span class="sub">${a.decidido_por_nome} · ${dataHora(a.decidido_em)}</span>` : ''}${a.justificativa ? h`<span class="sub">${a.justificativa}</span>` : ''}` },
          { titulo: '', valor: (a) => (a.status === 'PENDENTE' ? acoes([{ acao: 'aprovar', id: a.id, rotulo: 'Aprovar', classe: 'btn-principal' }], [{ acao: 'recusar', id: a.id, rotulo: 'Recusar' }]) : '') },
        ] })}`.toString();
    };
    const desenhar = async () => {
      lista = await api(`/api/fin/aprovacoes${filtro ? `?status=${filtro}` : ''}`);
      pintar();
    };
    barra.montar(el.querySelector('[data-filtros]'), pintar);
    const decidir = (idA, decisao) => {
      const a = lista.find((x) => String(x.id) === idA);
      return formulario({
        titulo: `${decisao === 'APROVAR' ? 'Aprovar' : 'Recusar'}: ${a.descricao}`, descricao: `${TIPO_APROV[a.tipo]} de ${moeda(a.valor)}.${a.aviso ? ` Atenção: ${a.aviso}` : ''}`,
        campos: [{ nome: 'justificativa', rotulo: decisao === 'APROVAR' ? 'Observação (opcional)' : 'Justificativa', tipo: 'textarea', obrigatorio: decisao === 'RECUSAR', max: 1000 }],
        botao: decisao === 'APROVAR' ? 'Aprovar' : 'Recusar', perigo: decisao === 'RECUSAR',
        aoEnviar: async (d, opId) => { const r = await api(`/api/fin/aprovacoes/${a.id}/decidir`, { metodo: 'POST', opId, dados: { ...d, decisao } }); avisar(decisao === 'APROVAR' ? 'Aprovado.' : 'Recusado.'); await desenhar(); return r; },
      });
    };
    aoClicar(el, {
      aba: async (f) => { filtro = f; await desenhar(); },
      aprovar: (i) => decidir(i, 'APROVAR'),
      recusar: (i) => decidir(i, 'RECUSAR'),
    });
    await desenhar();
    return { recarregar: desenhar };
  },
};

// ---------------- Clientes e fornecedores ----------------
const camposPessoa = (condicoes, plano, areas, projetos, ativo) => [
  { nome: 'nome', rotulo: 'Nome / razão social', obrigatorio: true, max: 160, largo: true }, { nome: 'documento', rotulo: 'CPF ou CNPJ', max: 20 },
  { nome: 'email', rotulo: 'E-mail', max: 160 }, { nome: 'telefone', rotulo: 'Telefone', max: 40 },
  { nome: 'endereco', rotulo: 'Endereço', max: 300, largo: true },
  { nome: 'banco', rotulo: 'Banco', max: 60 }, { nome: 'agencia', rotulo: 'Agência', max: 20 }, { nome: 'conta', rotulo: 'Conta', max: 30 }, { nome: 'pix', rotulo: 'PIX', max: 120 },
  { nome: 'condicao_id', rotulo: 'Condição de pagamento padrão', tipo: 'select', vazio: 'Nenhuma', opcoes: condicoes.filter((c) => c.ativo).map((c) => ({ valor: c.id, rotulo: c.nome })) },
  { nome: 'conta_padrao_id', rotulo: 'Categoria padrão na DRE', tipo: 'select', vazio: 'Nenhuma', largo: true, opcoes: analiticas(plano, ['DESPESA', 'CUSTO', 'RECEITA', 'ATIVO', 'DEDUCAO', 'FINANCEIRA']) },
  { nome: 'centro_padrao_id', rotulo: 'Área padrão', tipo: 'select', vazio: 'Nenhuma', opcoes: areas },
  { nome: 'projeto_padrao_id', rotulo: 'Projeto padrão', tipo: 'select', vazio: 'Nenhum', opcoes: projetos },
  { nome: 'observacoes', rotulo: 'Observações', tipo: 'textarea', max: 2000 },
  ...(ativo ? [{ nome: 'ativo', rotulo: 'Ativo', tipo: 'checkbox' }] : []),
];

async function formPessoa(p, aoConcluir) {
  const [condicoes, plano, areas, projetos] = await Promise.all([api('/api/fin/condicoes'), contasPlano(), centrosSim('AREA'), centrosSim('PROJETO')]);
  return formulario({
    titulo: p.id ? `Editar ${p.nome}` : `Novo ${NOME_PESSOA[p.tipo]}`, largo: true,
    campos: camposPessoa(condicoes, plano, areas, projetos, Boolean(p.id)), valores: p,
    aoEnviar: async (d, opId) => {
      const r = await api(p.id ? `/api/fin/pessoas/${p.id}` : '/api/fin/pessoas', { metodo: p.id ? 'PUT' : 'POST', opId, dados: { ...d, tipo: p.tipo, versao: p.versao } });
      avisar('Cadastro salvo.'); await aoConcluir?.(r); return r;
    },
  });
}

const ACOES_AUD = { INSERT: 'Criado', UPDATE: 'Alterado', DELETE: 'Apagado' };
// Diferenças entre antes e depois de uma linha da auditoria, em texto curto.
function mudancas(a) {
  if (a.acao !== 'UPDATE') return '';
  const ignorar = new Set(['atualizado_em', 'versao']);
  return Object.keys(a.depois || {}).filter((k) => !ignorar.has(k) && JSON.stringify(a.antes?.[k]) !== JSON.stringify(a.depois[k]))
    .map((k) => `${k}: ${a.antes?.[k] ?? '—'} → ${a.depois[k] ?? '—'}`).join(' · ');
}
export const tabelaHistorico = (linhas) => tabela({ linhas, vazio: 'Sem histórico.', colunas: [
  { titulo: 'Quando', valor: (a) => dataHora(a.em) }, { titulo: 'Quem', valor: (a) => a.usuario_nome || '—' },
  { titulo: 'O quê', valor: (a) => h`${ACOES_AUD[a.acao]} · ${a.tabela}${a.registro_id ? ` #${a.registro_id}` : ''}<span class="sub">${mudancas(a)}</span>` },
] });

export const finPessoas = {
  titulo: 'Clientes e fornecedores', entidades: ['fin_teste'],
  async montar(el, params) {
    let tipo = params?.get('tipo') || 'CLIENTE';
    let selecionado = params?.get('id') || '';
    let aba = 'dados';
    let lista = [];
    let det = {};
    const desenhar = async () => {
      lista = await api(`/api/fin/pessoas?tipo=${tipo}`);
      const p = selecionado ? (await api('/api/fin/pessoas')).find((x) => String(x.id) === String(selecionado)) : null;
      if (p) {
        tipo = p.tipo;
        const campoFav = { FORNECEDOR: 'fornecedor_id', CLIENTE: 'cliente_id', COLABORADOR: 'colaborador_id' }[p.tipo];
        if (aba === 'titulos') {
          const todos = await api(`/api/fin/titulos?tipo=${p.tipo === 'CLIENTE' ? 'RECEBER' : 'PAGAR'}`);
          det.titulos = todos.filter((t) => String(t[campoFav]) === String(p.id));
        }
        if (aba === 'adiantamentos') det.adiant = (await api('/api/fin/adiantamentos')).filter((a) => String(a[campoFav]) === String(p.id));
        if (aba === 'cobrancas') det.envios = await api(`/api/fin/cobranca/envios?cliente_id=${p.id}`).catch(() => []);
        if (aba === 'historico') det.hist = await api(`/api/fin/auditoria?tabela=fin_pessoas&registro_id=${p.id}`);
      }
      el.innerHTML = h`${cabecalho('Clientes e fornecedores', 'Cadastros próprios da simulação.')}
        ${p ? h`<p><button class="btn" data-acao="voltar">← Voltar à lista</button></p>
          <section class="bloco"><h2>${p.nome} <span class="sub">${NOME_PESSOA[p.tipo]}${p.ativo ? '' : ' · inativo'}</span></h2>
          ${abas([['dados', 'Dados'], ['titulos', 'Contas'], ['adiantamentos', 'Adiantamentos'], ...(p.tipo === 'CLIENTE' ? [['cobrancas', 'Cobranças enviadas']] : []), ['historico', 'Histórico']], aba)}
          ${aba === 'dados' ? h`<dl class="dados">
              <dt>CPF/CNPJ</dt><dd>${p.documento || '—'}</dd><dt>Contato</dt><dd>${[p.email, p.telefone].filter(Boolean).join(' · ') || '—'}</dd>
              <dt>Endereço</dt><dd>${p.endereco || '—'}</dd><dt>Banco</dt><dd>${[p.banco, p.agencia && `ag. ${p.agencia}`, p.conta && `c/c ${p.conta}`].filter(Boolean).join(' · ') || '—'}</dd>
              <dt>PIX</dt><dd>${p.pix || '—'}</dd><dt>Observações</dt><dd>${p.observacoes || '—'}</dd></dl>
              <div class="acoes-lista"><button class="btn btn-principal" data-acao="editar" data-id="${p.id}">Editar</button></div>` : ''}
          ${aba === 'titulos' ? tabela({ linhas: det.titulos, vazio: 'Nenhuma conta.', colunas: [
            { titulo: 'Conta', valor: (t) => h`<strong>${t.codigo}</strong> ${t.descricao}` }, { titulo: 'Vencimento', valor: (t) => dataBR(t.vencimento) },
            { titulo: 'Valor', classe: 'num', valor: (t) => moeda(t.valor) }, { titulo: 'Saldo', classe: 'num', valor: (t) => moeda(t.saldo) },
            { titulo: 'Situação', valor: (t) => seloDe(STATUS, t.status) },
          ] }) : ''}
          ${aba === 'adiantamentos' ? tabela({ linhas: det.adiant, vazio: 'Nenhum adiantamento em aberto.', colunas: [
            { titulo: 'Código', valor: (a) => h`${a.codigo}<span class="sub">${dataBR(a.data)}</span>` }, { titulo: 'Valor', classe: 'num', valor: (a) => moeda(a.principal) },
            { titulo: 'Saldo', classe: 'num', valor: (a) => moeda(a.saldo) },
          ] }) : ''}
          ${aba === 'cobrancas' ? tabela({ linhas: det.envios, vazio: 'Nenhuma cobrança enviada.', colunas: [
            { titulo: 'Quando', valor: (e) => dataHora(e.enviado_em || e.criado_em || e.data) }, { titulo: 'Canal', valor: (e) => e.canal || '—' },
            { titulo: 'Conta', valor: (e) => e.titulo_codigo || e.titulo_id || '—' }, { titulo: 'Etapa', valor: (e) => e.etapa || e.etapa_nome || '—' },
          ] }) : ''}
          ${aba === 'historico' ? tabelaHistorico(det.hist) : ''}</section>`
    : h`<div class="fin-barra-lista"><div class="segmentos"><div role="group" aria-label="Tipo de cadastro">${TIPOS_PESSOA.map(([v, r]) => h`<button type="button" class="segmento" data-acao="tipo" data-id="${v}" aria-pressed="${String(v === tipo)}">${r}</button>`)}</div></div>
          <button class="btn btn-principal" data-acao="novo">Novo ${NOME_PESSOA[tipo]}</button></div>
          ${tabela({ linhas: lista, vazio: `Nenhum ${NOME_PESSOA[tipo]} na simulação.`, colunas: [
            { titulo: 'Nome', valor: (c) => h`<a href="#/fin-pessoas?id=${c.id}" data-acao="abrir" data-id="${c.id}"><strong>${c.nome}</strong></a>${c.ativo ? '' : h`<span class="sub">inativo</span>`}` },
            { titulo: 'CPF/CNPJ', valor: (c) => c.documento || '—' }, { titulo: 'Contato', valor: (c) => [c.email, c.telefone].filter(Boolean).join(' · ') || '—' },
          ] })}`}`.toString();
    };
    aoClicar(el, {
      tipo: async (t) => { tipo = t; await desenhar(); },
      abrir: async (i) => { selecionado = i; aba = 'dados'; await desenhar(); },
      voltar: async () => { selecionado = ''; await desenhar(); },
      aba: async (a) => { aba = a; await desenhar(); },
      novo: () => formPessoa({ tipo }, desenhar),
      editar: async (i) => formPessoa((await api('/api/fin/pessoas')).find((x) => String(x.id) === i), desenhar),
    });
    await desenhar();
    return { recarregar: desenhar };
  },
};

// ---------------- Configurações ----------------
const ABAS_CFG = [['geral', 'Geral'], ['usuarios', 'Usuários'], ['alcadas', 'Alçadas'], ['pagamento', 'Formas e condições'],
  ['dimensoes', 'Dimensões'], ['fiscal', 'Fiscal'], ['integracoes', 'Integrações'], ['historico', 'Histórico']];

export const finConfig = {
  titulo: 'Configurações', entidades: ['fin_teste'],
  async montar(el, params) {
    let aba = params?.get('aba') || 'geral';
    let d = {};
    const desenhar = async () => {
      if (aba === 'geral') d.cfg = await api('/api/fin/config');
      if (aba === 'usuarios') [d.usuarios, d.perfil] = await Promise.all([api('/api/fin/perfis-usuarios'), api('/api/fin/perfil')]);
      if (aba === 'alcadas') d.alcadas = await api('/api/fin/alcadas');
      if (aba === 'pagamento') [d.formas, d.condicoes] = await Promise.all([api('/api/fin/formas'), api('/api/fin/condicoes')]);
      if (aba === 'dimensoes') d.dims = await api('/api/fin/dimensoes');
      if (aba === 'fiscal') d.trib = await api('/api/fin/tributos-param');
      if (aba === 'integracoes') d.integ = await api('/api/fin/integracoes');
      if (aba === 'historico') d.hist = await api('/api/fin/auditoria');
      const c = d.cfg || {};
      el.innerHTML = h`${cabecalho('Configurações', 'Parâmetros da simulação.')}
        ${abas(ABAS_CFG, aba)}
        ${aba === 'geral' ? h`<section class="bloco"><h2>Fechamento de período</h2>
            <p class="sub">Até a 1ª data, só o Administrador lança; até a 2ª, ninguém. Depois do fechamento, corrija por estorno com data posterior.</p>
            <dl class="dados"><dt>Bloqueio para operadores</dt><dd>${c.bloqueio_operador ? dataBR(c.bloqueio_operador) : 'Aberto'}</dd>
              <dt>Bloqueio para todos</dt><dd>${c.bloqueio_todos ? dataBR(c.bloqueio_todos) : 'Aberto'}</dd>
              <dt>Tolerância da conciliação</dt><dd>${c.conciliacao_tolerancia_dias} dia(s)</dd>
              <dt>Destaque no previsto x realizado</dt><dd>acima de ${c.variacao_limite_pct}%</dd>
              <dt>Orçamento estourado (padrão)</dt><dd>${{ IGNORAR: 'Ignorar', AVISAR: 'Avisar', BLOQUEAR: 'Bloquear' }[c.orcamento_acao_padrao]}</dd>
              <dt>Alerta de saldo abaixo de</dt><dd>${moeda(c.saldo_minimo_alerta)}</dd></dl>
            <div class="acoes-lista"><button class="btn btn-principal" data-acao="editarGeral">Alterar</button></div></section>
          <section class="bloco"><h2>Recomeçar a simulação</h2><p class="sub">Apaga os dados da simulação e volta ao plano de contas inicial. As configurações ficam.</p>
            <button class="btn btn-perigo" data-acao="zerar">Zerar simulação</button></section>` : ''}
        ${aba === 'usuarios' ? h`<p>Na simulação, cada pessoa escolhe com que perfil age (na barra do topo) para testar o que cada um pode. O Administrador também pode definir o perfil de cada pessoa aqui.</p>
          ${tabela({ linhas: d.perfil.perfis, colunas: [{ titulo: 'Perfil', valor: (p) => h`<strong>${p.rotulo}</strong>` }, { titulo: 'Pode', valor: (p) => PERFIS_TXT[p.valor] }] })}
          <h2>Pessoas</h2>${tabela({ linhas: d.usuarios, vazio: 'Ninguém do grupo TesteFinanceiro ainda.', colunas: [
            { titulo: 'Pessoa', valor: (u) => h`<strong>${u.nome}</strong><span class="sub">${u.email}</span>` },
            { titulo: 'Perfil na simulação', valor: (u) => d.perfil.perfis.find((p) => p.valor === u.perfil)?.rotulo },
            { titulo: '', valor: (u) => acoes([{ acao: 'perfilDe', id: u.id, rotulo: 'Trocar perfil' }]) },
          ] })}` : ''}
        ${aba === 'alcadas' ? h`<p>Pagamentos, compras e reembolsos a partir do valor exigem aprovação (Aprovador ou Administrador) antes de seguir. Alçada de uma conta vale antes da geral.</p>
          <div class="acoes-lista"><button class="btn btn-principal" data-acao="novaAlcada">Nova alçada</button></div>
          ${tabela({ linhas: d.alcadas, vazio: 'Nenhuma alçada: nada precisa de aprovação.', colunas: [
            { titulo: 'Tipo', valor: (a) => TIPO_APROV[a.tipo] }, { titulo: 'Conta', valor: (a) => (a.conta_codigo ? `${a.conta_codigo} ${a.conta_nome}` : 'Qualquer conta') },
            { titulo: 'A partir de', classe: 'num', valor: (a) => moeda(a.valor_min) }, { titulo: 'Situação', valor: (a) => (a.ativo ? 'Ativa' : 'Inativa') },
            { titulo: '', valor: (a) => acoes([{ acao: 'editarAlcada', id: a.id, rotulo: 'Editar' }]) },
          ] })}` : ''}
        ${aba === 'pagamento' ? h`<section class="bloco"><h2>Formas de pagamento</h2>${tabela({ linhas: d.formas, colunas: [
            { titulo: 'Forma', valor: (f) => h`<strong>${f.nome}</strong>` }, { titulo: 'Situação', valor: (f) => (f.ativo ? 'Ativa' : 'Inativa') },
            { titulo: '', valor: (f) => acoes([{ acao: 'alternarForma', id: f.codigo, rotulo: f.ativo ? 'Desativar' : 'Ativar' }]) },
          ] })}</section>
          <section class="bloco"><h2>Condições de pagamento</h2><div class="acoes-lista"><button class="btn btn-principal" data-acao="novaCondicao">Nova condição</button></div>
          ${tabela({ linhas: d.condicoes, colunas: [
            { titulo: 'Condição', valor: (x) => h`<strong>${x.nome}</strong>${x.ativo ? '' : h`<span class="sub">inativa</span>`}` },
            { titulo: 'Parcelas (dias após a emissão)', valor: (x) => x.dias.join(' / ') },
            { titulo: '', valor: (x) => acoes([{ acao: 'editarCondicao', id: x.id, rotulo: 'Editar' }]) },
          ] })}</section>` : ''}
        ${aba === 'dimensoes' ? h`<p>Área e projeto são fixos. Aqui você cria outras dimensões (ex.: contrato, unidade de negócio) sem mudar o banco; elas aparecem no rateio das contas e no razão.</p>
          <div class="acoes-lista"><button class="btn btn-principal" data-acao="novaDimensao">Nova dimensão</button></div>
          ${tabela({ linhas: d.dims, vazio: 'Nenhuma dimensão extra.', colunas: [
            { titulo: 'Dimensão', valor: (x) => h`<strong>${x.nome}</strong><span class="sub">${x.codigo}${x.ativo ? '' : ' · inativa'}</span>` },
            { titulo: 'Valores', valor: (x) => x.valores.map((v) => v.nome + (v.ativo ? '' : ' (inativo)')).join(', ') || '—' },
            { titulo: '', valor: (x) => acoes([{ acao: 'novoValor', id: x.id, rotulo: 'Novo valor' }], [{ acao: 'editarDimensao', id: x.id, rotulo: x.ativo ? 'Desativar' : 'Ativar' }]) },
          ] })}` : ''}
        ${aba === 'fiscal' ? h`<section class="bloco"><h2>Parâmetros fiscais ${d.trib.ativo ? h`<span class="selo ok">Ligados</span>` : h`<span class="selo off">Desligados</span>`}</h2>
            <p>Nenhum tributo é estimado com valor fixo. Esta estrutura fica desligada até ser configurada com o contador; até lá, lance o tributo apurado manualmente (Simulador de documentos › Tributo apurado).</p>
            <dl class="dados"><dt>Regime</dt><dd>${d.trib.regime || '—'}</dd><dt>Município</dt><dd>${d.trib.municipio || '—'}</dd>
              <dt>Alíquotas</dt><dd>${Object.entries(d.trib.aliquotas || {}).map(([k, v]) => `${k} ${v}%`).join(' · ') || '—'}</dd>
              <dt>Retenções</dt><dd>${Object.entries(d.trib.retencoes || {}).map(([k, v]) => `${k} ${v}%`).join(' · ') || '—'}</dd>
              <dt>Observações</dt><dd>${d.trib.observacoes || '—'}</dd></dl>
            <div class="acoes-lista"><button class="btn btn-principal" data-acao="editarFiscal">Alterar</button></div></section>` : ''}
        ${aba === 'integracoes' ? h`<p><strong>Simulação:</strong> mesmo ativas, as integrações não chamam bancos, WhatsApp, e-mail ou Open Finance de verdade; os envios ficam registrados como simulados. As credenciais nunca voltam para a tela.</p>
          ${tabela({ linhas: d.integ, colunas: [
            { titulo: 'Integração', valor: (i) => h`<strong>${i.nome}</strong><span class="sub">${i.observacoes || ''}</span>` },
            { titulo: 'Situação', valor: (i) => (i.ativo ? h`<span class="selo ok">Ativa (simulada)</span>` : h`<span class="selo off">Desligada</span>`) },
            { titulo: 'Credenciais', valor: (i) => Object.keys(i.credenciais || {}).join(', ') || '—' },
            { titulo: '', valor: (i) => acoes([{ acao: 'editarIntegracao', id: i.codigo, rotulo: 'Configurar' }]) },
          ] })}` : ''}
        ${aba === 'historico' ? h`<p>Trilha imutável de tudo o que muda nas tabelas do Financeiro teste: quem, quando, valor anterior e novo (últimas 500).</p>${tabelaHistorico(d.hist)}` : ''}`.toString();
    };
    const recarregar = async (r) => { await desenhar(); return r; };
    aoClicar(el, {
      aba: async (a) => { aba = a; await desenhar(); },
      editarGeral: () => formulario({
        titulo: 'Parâmetros gerais', largo: true,
        campos: [
          { nome: 'bloqueio_operador', rotulo: 'Bloqueio para operadores (até)', tipo: 'data', ajuda: 'Vazio = aberto.' },
          { nome: 'bloqueio_todos', rotulo: 'Bloqueio para todos (até)', tipo: 'data', ajuda: 'Vazio = aberto. Não pode ser depois do bloqueio para operadores.' },
          { nome: 'conciliacao_tolerancia_dias', rotulo: 'Tolerância da conciliação (dias)', tipo: 'numero', min: 0, maxNum: 30 },
          { nome: 'variacao_limite_pct', rotulo: 'Destacar variação acima de (%)', tipo: 'decimal' },
          { nome: 'orcamento_acao_padrao', rotulo: 'Quando estourar o orçamento', tipo: 'select', vazio: false, opcoes: opcoesDe([['IGNORAR', 'Ignorar'], ['AVISAR', 'Avisar'], ['BLOQUEAR', 'Bloquear']]) },
          { nome: 'saldo_minimo_alerta', rotulo: 'Alertar saldo projetado abaixo de', tipo: 'moeda' },
        ],
        valores: d.cfg,
        aoEnviar: async (x, opId) => recarregar(await api('/api/fin/config', { metodo: 'PUT', opId, dados: x })),
      }),
      zerar: () => formulario({
        titulo: 'Zerar simulação', perigo: true,
        descricao: 'Apaga tudo o que foi cadastrado e lançado no Financeiro teste (contas bancárias, pessoas, áreas, projetos, contas a pagar e a receber, pagamentos, razão, extratos, contratos, orçamento, documentos simulados) e volta ao plano de contas inicial. Não mexe em nada do sistema de verdade.',
        campos: [{ nome: 'confirmacao', rotulo: 'Digite ZERAR para confirmar', obrigatorio: true, max: 10 }],
        botao: 'Zerar',
        aoEnviar: async (x, opId) => { const r = await api('/api/fin/zerar', { metodo: 'POST', opId, dados: x }); avisar('Simulação zerada.'); return recarregar(r); },
      }),
      perfilDe: (idU) => { const u = d.usuarios.find((x) => String(x.id) === idU); return formulario({
        titulo: `Perfil de ${u.nome}`, campos: [{ nome: 'perfil', rotulo: 'Perfil', tipo: 'select', vazio: false, opcoes: d.perfil.perfis }], valores: u,
        aoEnviar: async (x, opId) => recarregar(await api(`/api/fin/perfis-usuarios/${u.id}`, { metodo: 'PUT', opId, dados: x })),
      }); },
      novaAlcada: async () => formAlcada({}, await contasPlano(), recarregar),
      editarAlcada: async (i) => formAlcada(d.alcadas.find((a) => String(a.id) === i), await contasPlano(), recarregar),
      alternarForma: async (cod) => { const f = d.formas.find((x) => x.codigo === cod); await api(`/api/fin/formas/${cod}`, { metodo: 'PUT', dados: { ativo: !f.ativo } }); await desenhar(); },
      novaCondicao: () => formCondicao({}, recarregar),
      editarCondicao: (i) => formCondicao(d.condicoes.find((x) => String(x.id) === i), recarregar),
      novaDimensao: () => formulario({
        titulo: 'Nova dimensão', campos: [{ nome: 'nome', rotulo: 'Nome', obrigatorio: true, max: 60, placeholder: 'Ex.: Contrato' }],
        aoEnviar: async (x, opId) => recarregar(await api('/api/fin/dimensoes', { metodo: 'POST', opId, dados: x })),
      }),
      editarDimensao: async (i) => { const x = d.dims.find((y) => String(y.id) === i); await api(`/api/fin/dimensoes/${x.id}`, { metodo: 'PUT', dados: { ativo: !x.ativo, versao: x.versao } }); await desenhar(); },
      novoValor: (i) => { const x = d.dims.find((y) => String(y.id) === i); return formulario({
        titulo: `Novo valor de ${x.nome}`, campos: [{ nome: 'nome', rotulo: 'Nome', obrigatorio: true, max: 120 }],
        aoEnviar: async (v, opId) => recarregar(await api(`/api/fin/dimensoes/${x.id}/valores`, { metodo: 'POST', opId, dados: v })),
      }); },
      editarFiscal: () => formulario({
        titulo: 'Parâmetros fiscais', largo: true, descricao: 'Valide com o contador antes de ligar. Alíquotas e retenções em %, uma por linha, no formato NOME=valor (ex.: ISS=5).',
        campos: [
          { nome: 'ativo', rotulo: 'Ligado', tipo: 'checkbox' },
          { nome: 'regime', rotulo: 'Regime', tipo: 'select', vazio: 'Não definido', opcoes: opcoesDe([['SIMPLES', 'Simples Nacional'], ['PRESUMIDO', 'Lucro presumido'], ['REAL', 'Lucro real'], ['MEI', 'MEI']]) },
          { nome: 'municipio', rotulo: 'Município', max: 120 },
          { nome: 'aliquotas', rotulo: 'Alíquotas', tipo: 'textarea', max: 1000 }, { nome: 'retencoes', rotulo: 'Retenções', tipo: 'textarea', max: 1000 },
          { nome: 'observacoes', rotulo: 'Observações', tipo: 'textarea', max: 2000 },
        ],
        valores: { ...d.trib, aliquotas: paraLinhas(d.trib.aliquotas), retencoes: paraLinhas(d.trib.retencoes) },
        aoEnviar: async (x, opId) => recarregar(await api('/api/fin/tributos-param', { metodo: 'PUT', opId, dados: { ...x, aliquotas: deLinhas(x.aliquotas), retencoes: deLinhas(x.retencoes), versao: d.trib.versao } })),
      }),
      editarIntegracao: (cod) => { const i = d.integ.find((x) => x.codigo === cod); return formulario({
        titulo: i.nome, largo: true,
        descricao: 'Na simulação nada é enviado para fora. Credenciais: uma por linha, NOME=valor. Deixe uma credencial existente fora da lista para mantê-la; escreva NOME= (vazio) para apagar.',
        campos: [{ nome: 'ativo', rotulo: 'Ativa', tipo: 'checkbox' }, { nome: 'credenciais', rotulo: 'Credenciais novas ou trocadas', tipo: 'textarea', max: 4000 },
          { nome: 'observacoes', rotulo: 'Observações', tipo: 'textarea', max: 1000 }],
        valores: { ativo: i.ativo, observacoes: i.observacoes, credenciais: '' },
        aoEnviar: async (x, opId) => {
          const cred = {};
          for (const l of String(x.credenciais || '').split('\n')) {
            const k = l.indexOf('=');
            if (k > 0) cred[l.slice(0, k).trim()] = l.slice(k + 1).trim() === '' ? null : l.slice(k + 1).trim();
          }
          return recarregar(await api(`/api/fin/integracoes/${cod}`, { metodo: 'PUT', opId, dados: { ativo: x.ativo, observacoes: x.observacoes, credenciais: cred } }));
        },
      }); },
    });
    await desenhar();
    return { recarregar: desenhar };
  },
};

const paraLinhas = (obj) => Object.entries(obj || {}).map(([k, v]) => `${k}=${String(v).replace('.', ',')}`).join('\n');
const deLinhas = (txt) => Object.fromEntries(String(txt || '').split('\n').map((l) => l.split('=')).filter((p) => p.length === 2 && p[0].trim())
  .map(([k, v]) => [k.trim(), v.trim().replace(',', '.')]));

const formAlcada = (a, plano, aoConcluir) => formulario({
  titulo: a.id ? 'Editar alçada' : 'Nova alçada',
  campos: [
    { nome: 'tipo', rotulo: 'Tipo', tipo: 'select', vazio: false, opcoes: opcoesDe(Object.entries(TIPO_APROV)) },
    { nome: 'conta_id', rotulo: 'Conta (opcional)', tipo: 'select', vazio: 'Qualquer conta', largo: true, opcoes: analiticas(plano) },
    { nome: 'valor_min', rotulo: 'Exige aprovação a partir de', tipo: 'moeda', obrigatorio: true },
    ...(a.id ? [{ nome: 'ativo', rotulo: 'Ativa', tipo: 'checkbox' }] : []),
  ],
  valores: { tipo: 'PAGAMENTO', ...a },
  aoEnviar: async (x, opId) => aoConcluir(await api(a.id ? `/api/fin/alcadas/${a.id}` : '/api/fin/alcadas', { metodo: a.id ? 'PUT' : 'POST', opId, dados: { ...x, versao: a.versao } })),
});

const formCondicao = (c, aoConcluir) => formulario({
  titulo: c.id ? `Editar ${c.nome}` : 'Nova condição de pagamento',
  campos: [
    { nome: 'nome', rotulo: 'Nome', obrigatorio: true, max: 60, placeholder: 'Ex.: 28/56' },
    { nome: 'dias', rotulo: 'Dias de cada parcela, após a emissão', obrigatorio: true, max: 120, placeholder: 'Ex.: 30/60/90 (0 = à vista)' },
    ...(c.id ? [{ nome: 'ativo', rotulo: 'Ativa', tipo: 'checkbox' }] : []),
  ],
  valores: { ...c, dias: (c.dias || []).join('/') },
  aoEnviar: async (x, opId) => aoConcluir(await api(c.id ? `/api/fin/condicoes/${c.id}` : '/api/fin/condicoes', { metodo: c.id ? 'PUT' : 'POST', opId, dados: { ...x, versao: c.versao } })),
});


