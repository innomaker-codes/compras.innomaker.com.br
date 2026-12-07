// Módulo Manutenção (docs/manutencao.md): Minhas › Manutenção, ordens de manutenção (OMs), ficha do
// equipamento (aberta pelo QR), painel de ativos, calendário, planos preventivos, indicadores, FAQ e manual.
import {
  api, h, avisar, formulario, dialogoEnvio, verHistorico, tabela, acoes, aoClicar, aoDigitar, cabecalho, abas,
  numeros, moeda, num, dataBR, dataHora, dataCurta, normal, selo, confirmar, enviarArquivo, emCache, estado, pode, hojeISO, mesISO,
  codigoPequeno, opcoesLista, campoHtml,
} from '../ui.js';
import { barrasSimples, ajustarBarras, mesBR } from '../graficos.js';
import { tocar } from '../som.js';

// ---------------- Rótulos e selos ----------------
export const TIPOS = {
  PREVENTIVA: ['Preventiva', 'ok'], CORRETIVA_EMERGENCIAL: ['Corretiva emergencial', 'perigo'], CORRETIVA_PROGRAMADA: ['Corretiva programada', 'alerta'],
  PREDITIVA: ['Preditiva / inspeção', 'info'], PROATIVA: ['Pró-ativa', 'info'],
};
const PRIORIDADES = { BAIXA: ['Baixa', 'off'], MEDIA: ['Média', ''], ALTA: ['Alta', 'alerta'], CRITICA: ['Crítica', 'perigo pulsa'] };
export const ESTADOS_OM = {
  EM_ANALISE: ['Em análise', 'alerta'], EM_ANDAMENTO: ['Em andamento', 'info'], AGUARDANDO_PECA: ['Aguardando peça', 'alerta'],
  AGUARDANDO_TERCEIRO: ['Aguardando terceiro', 'alerta'], FINALIZADA: ['Finalizada', 'ok'], CANCELADA: ['Cancelada', 'off'],
};
// OM aberta (inclusive em triagem) e em execução (depois da triagem, inclusive esperando peça ou terceiro).
export const ABERTAS_OM = ['EM_ANALISE', 'EM_ANDAMENTO', 'AGUARDANDO_PECA', 'AGUARDANDO_TERCEIRO'];
const EXECUCAO_OM = ['EM_ANDAMENTO', 'AGUARDANDO_PECA', 'AGUARDANDO_TERCEIRO'];
// Os três caminhos do diagnóstico: [rótulo curto, cor, explicação].
export const CAMINHOS = {
  INTERNO: ['Resolve sem comprar', 'ok', 'Resolvo com o que temos: registro o serviço (posso usar peça do estoque) e finalizo.'],
  COMPRA: ['Precisa comprar', 'info', 'Resolvo, mas preciso comprar peça ou material. Abre um pedido no centro Manutenção, ligado à OM; a OM espera a compra chegar.'],
  TERCEIRO: ['Contratar terceiro', 'alerta', 'Não dá para resolver aqui: precisa contratar alguém. Abre um pedido de serviço no centro Manutenção; Suprimentos cota e o gestor aprova, como qualquer compra.'],
};
export const SITUACOES = {
  OPERACIONAL: ['Operacional', 'ok'], RESTRICAO: ['Operacional com restrição', 'alerta'], EM_MANUTENCAO: ['Em manutenção', 'info'],
  INOPERANTE: ['Inoperante', 'perigo'], DESCARTADO: ['Descartado', 'off'],
};
const IDENTIFICACOES = {
  INSPECAO: 'Inspeção', USO: 'No uso do equipamento', FALHA: 'Falha', PREVENTIVA_PROGRAMADA: 'Preventiva programada', EMPRESTIMO: 'Devolução de empréstimo', OUTRO: 'Outro',
};
const STATUS_PLANO = { EM_DIA: ['Em dia', 'ok'], VENCE: ['Vence em breve', 'alerta'], ATRASADA: ['Atrasada', 'perigo'], INATIVO: ['Desativado', 'off'], SEM: ['Sem data', 'off'] };
const UNIDADES = { DIAS: ['dia', 'dias'], SEMANAS: ['semana', 'semanas'], MESES: ['mês', 'meses'] };
const opcoes = (mapa, filtro = () => true) => Object.entries(mapa).filter(([k]) => filtro(k)).map(([valor, r]) => ({ valor, rotulo: Array.isArray(r) ? r[0] : r }));
const periodicidade = (p) => `A cada ${p.periodicidade} ${UNIDADES[p.unidade][p.periodicidade === 1 ? 0 : 1]}`;

// Situação do equipamento; se um componente o impede, mostra "Indisponível" com o motivo.
export const seloSituacao = (e) => (e.bloqueio && !['EM_MANUTENCAO', 'INOPERANTE', 'DESCARTADO'].includes(e.situacao)
  ? h`<span class="selo perigo" title="${e.bloqueio}">Indisponível</span><span class="sub">${e.bloqueio}</span>`
  : selo(SITUACOES, e.situacao));

const papel = () => emCache('/api/manutencao/papel', 30000);
const equipeManutencao = () => Boolean(estado.papeis?.manutencao?.ve_tudo);
const gestaoManutencao = () => Boolean(estado.papeis?.manutencao?.gestao);
const fotoUrl = (idDoc) => `/api/documentos/${idDoc}`;
const linkOm = (o) => h`<a href="#/om?id=${o.id}" class="forte">${o.equipamento_nome}</a>${codigoPequeno(o.codigo)}`;
const diasDesde = (d) => Math.max(0, Math.floor((Date.now() - new Date(d).getTime()) / 86400000));

// Envia as imagens/arquivos escolhidos e devolve os ids.
async function enviarAnexos(input) {
  const ids = [];
  for (const arq of [...(input?.files || [])].slice(0, 10)) ids.push((await enviarArquivo(arq, arq.type.startsWith('image/') ? 'FOTO' : 'OUTRO')).id);
  return ids;
}
const campoFotos = (rotulo = 'Fotos ou arquivos (opcional)') => h`<label class="campo largo"><span>${rotulo}</span>
  <input type="file" name="anexos" multiple accept=".pdf,.png,.jpg,.jpeg,.webp"><small>Até 10 arquivos, 10 MB cada. No celular, abre a câmera.</small></label>`;

// ---------------- Solicitar manutenção ----------------
// Formulário único, usado em Solicitações, Minhas › Manutenção, OMs e na ficha do equipamento (QR).
export async function solicitarManutencao({ estoqueId = null } = {}) {
  const equipamentos = await api('/api/manutencao/equipamentos');
  if (!equipamentos.length) return avisar('Nenhum equipamento passível de manutenção no inventário.', 'erro');
  const fixo = estoqueId ? equipamentos.find((e) => String(e.id) === String(estoqueId)) : null;
  // Ordem: cada principal seguido dos seus componentes.
  const principais = equipamentos.filter((e) => !e.pai_id || !equipamentos.some((p) => p.id === e.pai_id));
  const ordenados = principais.flatMap((p) => [p, ...equipamentos.filter((f) => f.pai_id === p.id)]);
  const rotuloEq = (e) => `${e.pai_id ? '↳ ' : ''}${e.nome} · ${e.codigo}${e.serie ? ` · série ${e.serie}` : ''}${e.local_nome ? ` · ${e.local_nome}` : ''}${e.situacao !== 'OPERACIONAL' ? ` · ${SITUACOES[e.situacao][0].toLowerCase()}` : e.bloqueio ? ' · indisponível' : ''}`;
  const opcaoEq = (e) => h`<option value="${e.id}" data-texto="${normal(`${e.nome} ${e.codigo} ${e.serie} ${e.pai_nome || ''} ${e.local_nome || ''}`)}">${rotuloEq(e)}</option>`;
  return dialogoEnvio({
    titulo: 'Solicitar manutenção',
    descricao: 'Conte o que aconteceu. O gestor de manutenção faz a triagem e escolhe o técnico; você acompanha em Minhas › Manutenção.',
    largo: true,
    botao: 'Enviar solicitação',
    corpo: h`<div class="campos">
      ${fixo
        ? h`<div class="campo largo"><span>Equipamento</span><div class="eq-fixo"><strong>${fixo.nome}</strong> ${codigoPequeno(fixo.codigo)} ${seloSituacao(fixo)}</div><input type="hidden" name="estoque_id" value="${fixo.id}"></div>`
        : h`<label class="campo largo"><span>Buscar equipamento</span><input type="search" data-busca-eq placeholder="Nome, ID, série ou local"></label>
           <label class="campo largo"><span>Equipamento *</span><select name="estoque_id" size="7" required>${ordenados.map(opcaoEq)}</select>
           <small>↳ são componentes do equipamento acima deles (ex.: a bateria de um drone).</small></label>`}
      <div data-abertas class="campo largo" hidden></div>
      ${campoHtml({ nome: 'tipo', rotulo: 'Tipo de manutenção', tipo: 'select', opcoes: opcoes(TIPOS), obrigatorio: true }, 'CORRETIVA_PROGRAMADA')}
      ${campoHtml({ nome: 'prioridade', rotulo: 'Prioridade', tipo: 'select', vazio: false, opcoes: opcoes(PRIORIDADES) }, 'MEDIA')}
      ${campoHtml({ nome: 'identificacao', rotulo: 'Como foi identificado', tipo: 'select', vazio: false, opcoes: opcoes(IDENTIFICACOES, (k) => k !== 'EMPRESTIMO') }, 'USO')}
      ${campoHtml({ nome: 'situacao_informada', rotulo: 'Como o equipamento está agora', tipo: 'select', vazio: false, opcoes: opcoes(SITUACOES, (k) => ['OPERACIONAL', 'RESTRICAO', 'INOPERANTE'].includes(k)), ajuda: 'Inoperante: ninguém deve usar. Com restrição: dá para usar com cuidado.' }, 'RESTRICAO')}
      ${campoHtml({ nome: 'data_prevista', rotulo: 'Para quando precisa (opcional)', tipo: 'data' })}
      ${campoHtml({ nome: 'descricao', rotulo: 'Descrição do problema', tipo: 'textarea', obrigatorio: true, max: 4000 })}
      ${campoHtml({ nome: 'pecas_sugeridas', rotulo: 'Peças que podem ser necessárias (se souber)', tipo: 'textarea', max: 2000 })}
      ${campoHtml({ nome: 'observacoes', rotulo: 'Observações', tipo: 'textarea', max: 2000 })}
      ${campoFotos()}
    </div>`,
    aoMontar: (dlg, form) => {
      const busca = dlg.querySelector('[data-busca-eq]');
      const sel = form.elements.estoque_id;
      // Emergencial puxa a prioridade para Alta e o equipamento para Inoperante.
      form.elements.tipo.addEventListener('change', () => {
        if (form.elements.tipo.value === 'CORRETIVA_EMERGENCIAL') { form.elements.prioridade.value = 'ALTA'; form.elements.situacao_informada.value = 'INOPERANTE'; }
        if (form.elements.tipo.value === 'PREVENTIVA') { form.elements.situacao_informada.value = 'OPERACIONAL'; form.elements.identificacao.value = 'PREVENTIVA_PROGRAMADA'; }
      });
      const mostrarAbertas = async () => {
        const caixa = dlg.querySelector('[data-abertas]');
        const eq = equipamentos.find((e) => String(e.id) === String(sel.value));
        if (!eq || !eq.oms_abertas) { caixa.hidden = true; return; }
        caixa.hidden = false;
        caixa.innerHTML = h`<div class="nota nota-alerta">${eq.nome} já tem ${eq.oms_abertas} ${eq.oms_abertas > 1 ? 'manutenções abertas' : 'manutenção aberta'}. Se for o mesmo problema, não precisa pedir de novo: veja na <a href="#/equipamento?id=${eq.id}" data-fechar-dlg>ficha do equipamento</a>.</div>`.toString();
      };
      if (sel.tagName === 'SELECT') sel.addEventListener('change', mostrarAbertas);
      dlg.addEventListener('click', (ev) => { if (ev.target.closest('[data-fechar-dlg]')) dlg.close(); });
      mostrarAbertas();
      busca?.addEventListener('input', () => {
        const t = normal(busca.value);
        let primeiro = null;
        [...sel.options].forEach((o) => { o.hidden = Boolean(t) && !o.dataset.texto.includes(t); if (!o.hidden && !primeiro) primeiro = o; });
        if (primeiro && (!sel.selectedOptions[0] || sel.selectedOptions[0].hidden)) { sel.value = primeiro.value; mostrarAbertas(); }
      });
    },
    validar: (form) => {
      if (!form.elements.estoque_id.value) return 'Escolha o equipamento.';
      if (!form.elements.descricao.value.trim()) { form.elements.descricao.focus(); return 'Descreva o problema.'; }
      return null;
    },
    aoEnviar: async (form, opId) => {
      const anexos = await enviarAnexos(form.elements.anexos);
      const v = (n) => form.elements[n].value;
      const om = await api('/api/manutencao/oms', {
        metodo: 'POST', opId,
        dados: {
          estoque_id: v('estoque_id'), tipo: v('tipo'), prioridade: v('prioridade'), identificacao: v('identificacao'), situacao_informada: v('situacao_informada'),
          data_prevista: v('data_prevista'), descricao: v('descricao'), pecas_sugeridas: v('pecas_sugeridas'), observacoes: v('observacoes'), anexos,
        },
      });
      avisar(`Solicitação ${om.codigo} enviada. O gestor de manutenção foi avisado.`);
      location.hash = `#/om?id=${om.id}`;
      return om;
    },
  });
}

// ---------------- Tabela de OMs ----------------
function tabelaOms(linhas, { vazio, mostrarSolicitante = true, mostrarTecnico = true } = {}) {
  return tabela({
    linhas,
    vazio,
    classeLinha: (o) => (o.prioridade === 'CRITICA' && ABERTAS_OM.includes(o.estado) ? 'linha-critica' : ''),
    colunas: [
      { titulo: 'Equipamento', ordem: (o) => normal(o.equipamento_nome), valor: (o) => h`${linkOm(o)}${o.pai_nome ? h`<span class="sub">componente de ${o.pai_nome}</span>` : ''}` },
      { titulo: 'Tipo / prioridade', ordem: (o) => ({ CRITICA: 0, ALTA: 1, MEDIA: 2, BAIXA: 3 }[o.prioridade]), valor: (o) => h`${selo(TIPOS, o.tipo)} ${selo(PRIORIDADES, o.prioridade)}` },
      { titulo: 'Situação', ordem: (o) => o.estado, valor: (o) => h`${selo(ESTADOS_OM, o.estado)}${o.caminho ? h`<span class="sub">${CAMINHOS[o.caminho][0]}</span>` : EXECUCAO_OM.includes(o.estado) ? h`<span class="sub">aguardando diagnóstico</span>` : ''}` },
      mostrarSolicitante && { titulo: 'Pedida por', valor: (o) => h`${o.solicitante_nome}<span class="sub">${dataHora(o.criado_em)}</span>` },
      mostrarTecnico && { titulo: 'Técnico', valor: (o) => o.tecnico_nome || h`<span class="sub">a definir</span>` },
      { titulo: 'Prevista', ordem: (o) => o.data_prevista || '', valor: (o) => (o.data_prevista ? dataBR(o.data_prevista) : h`<span class="sub">—</span>`) },
      { titulo: 'Aberta há', classe: 'num', ordem: (o) => -new Date(o.criado_em).getTime(), valor: (o) => (['FINALIZADA', 'CANCELADA'].includes(o.estado) ? h`<span class="sub">${dataCurta(o.finalizada_em)}</span>` : `${diasDesde(o.criado_em)} d`) },
    ],
  });
}

// ---------------- Minhas › Manutenção ----------------
export const minhasManutencoes = {
  titulo: 'Manutenção', entidades: ['manutencao'],
  async montar(el, params) {
    const p = await papel();
    // Qualquer funcionário pode receber uma OM: quem tem OM em execução abre direto em "Que atendo".
    let aba = params.get('aba') || (p.tecnico || estado.pendencias?.om_atendo ? 'atendo' : 'minhas');
    let filtro = 'abertas';
    const desenhar = async () => {
      const [minhas, atendo] = await Promise.all([
        api(`/api/manutencao/oms?escopo=minhas&estado=${filtro === 'todas' ? '' : filtro}`),
        api(`/api/manutencao/oms?escopo=atendo&estado=${filtro === 'todas' ? '' : filtro}`),
      ]);
      const mostraAtendo = p.tecnico || p.gestor || atendo.length > 0;
      if (!mostraAtendo) aba = 'minhas';
      el.innerHTML = h`${cabecalho('Manutenção', 'Peça manutenção de um equipamento e acompanhe. Quem atende manutenções vê aqui as que estão com você.',
        h`<a class="btn" href="#/manutencao-faq">FAQ</a><a class="btn" href="#/manutencao-manual">Como funciona</a><button class="btn btn-principal" data-acao="solicitar">Solicitar manutenção</button>`)}
        ${abas([['minhas', 'Que pedi', minhas.filter((o) => o.estado !== 'FINALIZADA' && o.estado !== 'CANCELADA').length], mostraAtendo && ['atendo', 'Que atendo', atendo.filter((o) => EXECUCAO_OM.includes(o.estado)).length]].filter(Boolean), aba)}
        <div class="segmentos"><div role="group" aria-label="Situação">${[['abertas', 'Abertas'], ['encerradas', 'Encerradas'], ['todas', 'Todas']].map(([v, r]) => h`<button type="button" class="segmento" data-acao="filtro" data-id="${v}" aria-pressed="${String(filtro === v)}">${r}</button>`)}</div></div>
        ${aba === 'minhas'
          ? tabelaOms(minhas, { vazio: filtro === 'abertas' ? 'Nenhuma manutenção aberta pedida por você. Use "Solicitar manutenção".' : 'Nada por aqui.', mostrarSolicitante: false })
          : tabelaOms(atendo, { vazio: 'Nenhuma manutenção com você agora. O gestor distribui as OMs na triagem.' })}`.toString();
    };
    aoClicar(el, {
      solicitar: () => solicitarManutencao(),
      aba: async (a) => { aba = a; await desenhar(); },
      filtro: async (f) => { filtro = f; await desenhar(); },
    });
    await desenhar();
    return { recarregar: desenhar };
  },
};

// ---------------- Ordens de manutenção (equipe) ----------------
export const manutencaoOms = {
  titulo: 'Ordens de manutenção', ver: equipeManutencao, entidades: ['manutencao'],
  async montar(el) {
    const p = await papel();
    const f = { busca: '', estado: 'abertas', tipo: '', tecnico: '', prioridade: '' };
    let dados = [];
    el.innerHTML = h`${cabecalho('Ordens de manutenção', p.gestor ? 'Faça a triagem das novas (Em análise): confirme a prioridade e escolha o técnico.' : 'Todas as manutenções. A triagem é do gestor de manutenção.',
      h`<a class="btn" href="/api/manutencao/exportar">Excel</a><button class="btn btn-principal" data-acao="solicitar">Solicitar manutenção</button>`)}
      <div data-kpis></div>
      <div class="filtros">
        <label>Buscar<input type="search" data-filtro="busca" placeholder="OM, equipamento, quem pediu"></label>
        <label>Situação<select data-filtro="estado"><option value="abertas">Abertas</option><option value="EM_ANALISE">Em análise (triagem)</option><option value="EM_ANDAMENTO">Em andamento</option><option value="AGUARDANDO_PECA">Aguardando peça</option><option value="AGUARDANDO_TERCEIRO">Aguardando terceiro</option><option value="encerradas">Encerradas</option><option value="">Todas</option></select></label>
        <label>Tipo<select data-filtro="tipo"><option value="">Todos</option>${opcoes(TIPOS).map((o) => h`<option value="${o.valor}">${o.rotulo}</option>`)}</select></label>
        <label>Prioridade<select data-filtro="prioridade"><option value="">Todas</option>${opcoes(PRIORIDADES).map((o) => h`<option value="${o.valor}">${o.rotulo}</option>`)}</select></label>
        <label>Técnico<select data-filtro="tecnico"><option value="">Todos</option><option value="sem">Sem técnico</option>${p.tecnicos.map((t) => h`<option value="${t.id}">${t.nome}</option>`)}</select></label>
      </div><div data-lista></div>`.toString();
    const passa = (o) => {
      const aberta = ABERTAS_OM.includes(o.estado);
      if (f.estado === 'abertas' && !aberta) return false;
      if (f.estado === 'encerradas' && aberta) return false;
      if (f.estado && !['abertas', 'encerradas'].includes(f.estado) && o.estado !== f.estado) return false;
      if (f.tipo && o.tipo !== f.tipo) return false;
      if (f.prioridade && o.prioridade !== f.prioridade) return false;
      if (f.tecnico === 'sem' ? o.tecnico_id : f.tecnico && String(o.tecnico_id) !== f.tecnico) return false;
      return !f.busca || normal(`${o.codigo} ${o.equipamento_nome} ${o.equipamento_codigo} ${o.pai_nome || ''} ${o.solicitante_nome} ${o.tecnico_nome || ''}`).includes(normal(f.busca));
    };
    const desenhar = () => {
      const abertas = dados.filter((o) => ABERTAS_OM.includes(o.estado));
      el.querySelector('[data-kpis]').innerHTML = numeros([
        ['Para triagem', String(abertas.filter((o) => o.estado === 'EM_ANALISE').length), 'em análise'],
        ['Em andamento', String(abertas.filter((o) => o.estado === 'EM_ANDAMENTO').length)],
        ['Aguardando compra', String(abertas.filter((o) => ['AGUARDANDO_PECA', 'AGUARDANDO_TERCEIRO'].includes(o.estado)).length),
          `${abertas.filter((o) => o.estado === 'AGUARDANDO_TERCEIRO').length} com terceiro`],
        ['Críticas abertas', String(abertas.filter((o) => o.prioridade === 'CRITICA').length)],
      ]).toString();
      el.querySelector('[data-lista]').innerHTML = tabelaOms(dados.filter(passa), { vazio: 'Nenhuma manutenção com esses filtros.' }).toString();
    };
    const carregar = async () => { dados = await api('/api/manutencao/oms?escopo=todas'); desenhar(); };
    aoDigitar(el, (c, v) => { f[c] = v; desenhar(); });
    el.addEventListener('change', (ev) => { if (ev.target.dataset.filtro) { f[ev.target.dataset.filtro] = ev.target.value; desenhar(); } });
    aoClicar(el, { solicitar: () => solicitarManutencao() });
    await carregar();
    return { recarregar: carregar };
  },
};

// ---------------- Detalhe da OM ----------------
export const om = {
  titulo: 'Ordem de manutenção', menu: 'minhas-manutencoes', entidades: ['manutencao', 'pedido', 'compra', 'estoque'],
  async montar(el, params) {
    let o;
    const p = await papel();
    const carregar = async () => {
      o = await api(`/api/manutencao/oms/${params.get('id')}`);
      document.title = `${o.codigo} · Innomaker`;
      const pd = o.pode;
      const aberta = ABERTAS_OM.includes(o.estado);
      const aCaminho = o.pecas_compra.filter((x) => !['RECUSADO', 'CANCELADO', 'RASCUNHO'].includes(x.estado) && x.compra_situacao !== 'ENTREGUE');
      const pecasAbertas = aCaminho.filter((x) => !x.servico);
      const servicosAbertos = aCaminho.filter((x) => x.servico);
      const etapas = ['EM_ANALISE', 'EM_ANDAMENTO', 'FINALIZADA'];
      const etapaAtual = EXECUCAO_OM.includes(o.estado) ? 1 : etapas.indexOf(o.estado);
      const semDiagnostico = pd.caminho && !o.caminho;
      el.innerHTML = h`<a class="voltar" href="#/${equipeManutencao() ? 'manutencao' : 'minhas-manutencoes'}">Voltar</a>
        ${cabecalho(h`${o.equipamento_nome}`, h`${o.codigo} · ${selo(TIPOS, o.tipo)} ${selo(PRIORIDADES, o.prioridade)} ${selo(ESTADOS_OM, o.estado)}`,
          h`${pd.triagem ? h`<button class="btn ${o.estado === 'EM_ANALISE' ? 'btn-principal' : ''}" data-acao="triagem">${o.estado === 'EM_ANALISE' ? 'Fazer triagem' : 'Trocar técnico / prioridade'}</button>` : ''}
            ${semDiagnostico ? h`<button class="btn btn-principal" data-acao="caminho">Fazer diagnóstico</button>` : ''}
            ${pd.iniciar ? h`<button class="btn ${semDiagnostico ? '' : 'btn-principal'}" data-acao="iniciar">Iniciar serviço</button>` : ''}
            ${pd.registrar ? h`<button class="btn ${pd.iniciar ? '' : 'btn-principal'}" data-acao="registrar">Registrar serviço</button>` : ''}
            ${pd.pecas ? h`<button class="btn" data-acao="pecaEstoque">Peça do estoque</button>` : ''}
            ${pd.comprar ? h`<a class="btn" href="#/solicitar?om=${o.id}&centro=${o.centro_id || ''}">Comprar peça</a>` : ''}
            ${pd.comprar && o.caminho === 'TERCEIRO' ? h`<a class="btn" href="#/solicitar?om=${o.id}&centro=${o.centro_id || ''}&servico=1">Contratar serviço</a>` : ''}
            ${pd.caminho && o.caminho ? h`<button class="btn" data-acao="caminho">Trocar caminho</button>` : ''}
            ${pd.aguardar ? h`<button class="btn" data-acao="estado" data-id="AGUARDANDO_PECA">Aguardando peça</button>` : ''}
            ${pd.retomar ? h`<button class="btn" data-acao="estado" data-id="EM_ANDAMENTO">Retomar</button>` : ''}
            ${pd.finalizar ? h`<button class="btn btn-ok" data-acao="finalizar">Finalizar</button>` : ''}
            ${pd.faq ? h`<button class="btn" data-acao="faq">Transformar em FAQ</button>` : ''}
            <button class="btn" data-acao="historico">Histórico</button>
            ${pd.cancelar ? h`<button class="btn btn-perigo" data-acao="cancelar">Cancelar</button>` : ''}`)}
        ${o.estado !== 'CANCELADA' ? h`<ol class="etapas-om">${['Triagem', 'Execução', 'Finalizada'].map((t, i) => h`<li class="${i < etapaAtual || o.estado === 'FINALIZADA' ? 'feita' : i === etapaAtual ? 'atual' : ''}">${t}${i === 1 && o.estado === 'AGUARDANDO_PECA' ? h`<small>aguardando peça</small>` : i === 1 && o.estado === 'AGUARDANDO_TERCEIRO' ? h`<small>aguardando terceiro</small>` : ''}</li>`)}</ol>` : ''}
        ${o.estado === 'EM_ANALISE' ? h`<div class="nota">${p.gestor ? 'Esta solicitação espera a sua triagem: confirme o tipo e a prioridade e escolha o técnico.' : 'Esta solicitação espera a triagem do gestor de manutenção.'}</div>` : ''}
        ${o.estado === 'AGUARDANDO_PECA' && pecasAbertas.length ? h`<div class="nota nota-alerta">Aguardando ${pecasAbertas.length} ${pecasAbertas.length > 1 ? 'peças' : 'peça'} da compra. Quando tudo for entregue, a OM volta sozinha para Em andamento.</div>` : ''}
        ${o.estado === 'AGUARDANDO_TERCEIRO' && servicosAbertos.length ? h`<div class="nota nota-alerta">Aguardando o serviço de terceiro (${servicosAbertos.map((x) => x.nome).join(', ')}). ${servicosAbertos.some((x) => x.compra_id) ? 'Quando o terceiro terminar, o técnico confirma em "Confirmar serviço prestado", na lista de compras abaixo.' : 'O pedido de serviço ainda está em aprovação ou cotação.'}</div>` : ''}
        ${blocoCaminho(o, pd)}
        ${numeros([
          ['Equipamento', h`${selo(SITUACOES, o.equipamento_situacao)}`, o.pai_nome ? `componente de ${o.pai_nome}` : o.equipamento_codigo, `equipamento?id=${o.estoque_id}`],
          ['Técnico', h`<span class="kpi-texto">${o.tecnico_nome || 'A definir na triagem'}</span>`, o.iniciada_em ? `iniciou ${dataHora(o.iniciada_em)}` : aberta ? 'serviço não iniciado' : ''],
          ['Horas de serviço', num(o.horas), `${o.registros.length} ${o.registros.length === 1 ? 'registro' : 'registros'}`],
          ['Custo', moeda(o.custo), 'compras (peças e serviços) e estoque'],
        ])}
        <div class="duas-colunas">
          <section class="bloco"><h2>Solicitação</h2>
            <dl class="ficha"><dt>Pedida por</dt><dd>${o.solicitante_nome} · ${dataHora(o.criado_em)}</dd>
              <dt>Como foi identificado</dt><dd>${IDENTIFICACOES[o.identificacao] || o.identificacao}</dd>
              <dt>Equipamento estava</dt><dd>${SITUACOES[o.situacao_informada]?.[0] || o.situacao_informada}</dd>
              ${o.data_prevista ? h`<dt>Para quando</dt><dd>${dataBR(o.data_prevista)}</dd>` : ''}
              ${o.plano ? h`<dt>Plano preventivo</dt><dd>${o.plano.atividade} · ${periodicidade(o.plano)}</dd>` : ''}
              ${o.local_nome ? h`<dt>Local</dt><dd>${o.local_nome}</dd>` : ''}</dl>
            <p class="texto-livre">${o.descricao}</p>
            ${o.pecas_sugeridas ? h`<p><strong>Peças sugeridas:</strong> ${o.pecas_sugeridas}</p>` : ''}
            ${o.observacoes ? h`<p class="sub">${o.observacoes}</p>` : ''}
            ${o.estado === 'FINALIZADA' ? h`<div class="nota nota-ok"><strong>Finalizada em ${dataHora(o.finalizada_em)}.</strong> Equipamento ${(SITUACOES[o.situacao_final]?.[0] || '').toLowerCase()}.${o.conclusao ? ` ${o.conclusao}` : ''}</div>` : ''}
            ${o.estado === 'CANCELADA' ? h`<div class="nota">Cancelada: ${o.motivo_cancelamento}</div>` : ''}
          </section>
          <section class="bloco"><h2>Fotos e anexos</h2>
            ${o.anexos.length ? h`<div class="galeria">${o.anexos.map((d) => (d.mime.startsWith('image/')
              ? h`<a href="${fotoUrl(d.id)}" target="_blank" rel="noopener"><img src="${fotoUrl(d.id)}" alt="${d.nome}" loading="lazy"></a>`
              : h`<a class="anexo-arq" href="${fotoUrl(d.id)}" target="_blank" rel="noopener">${d.nome}</a>`))}</div>` : h`<p class="sub">Nenhum anexo.</p>`}
            ${pd.anexar ? h`<button class="btn btn-pequeno" data-acao="anexar">Adicionar fotos ou arquivos</button>` : ''}
          </section>
        </div>
        <section class="bloco"><h2>Serviço realizado</h2>${tabela({ linhas: o.registros, vazio: o.estado === 'EM_ANALISE' ? 'O serviço começa depois da triagem.' : 'Nenhum registro de serviço ainda.', colunas: [
          { titulo: 'Data', valor: (r) => h`${dataBR(r.data)}${r.inicio ? h`<span class="sub">${String(r.inicio).slice(0, 5)}–${String(r.fim || '').slice(0, 5)}</span>` : ''}` },
          { titulo: 'Técnico', valor: (r) => h`${r.tecnico_nome}${r.auxiliares ? h`<span class="sub">com ${r.auxiliares}</span>` : ''}` },
          { titulo: 'Causa e serviço', valor: (r) => h`${r.causa ? h`<span class="sub">Causa: ${r.causa}</span>` : ''}<span class="texto-livre">${r.servico}</span>${r.componentes ? h`<span class="sub">Trocado: ${r.componentes}</span>` : ''}${r.referencia ? h`<span class="sub">Ref.: ${r.referencia}</span>` : ''}` },
          { titulo: 'Horas', classe: 'num', valor: (r) => num(r.horas) },
        ] })}</section>
        <section class="bloco"><h2>Peças e serviços</h2>
          ${o.pecas_compra.length || o.pecas_estoque.length ? '' : h`<p class="sub">Nenhuma peça ou serviço. ${pd.pecas ? 'Use "Peça do estoque"' : ''}${pd.comprar ? ', "Comprar peça" ou "Contratar serviço".' : pd.pecas ? '.' : ''}</p>`}
          ${o.pecas_compra.length ? h`<h3>Compras</h3>${tabela({ linhas: o.pecas_compra, colunas: [
            { titulo: 'Item', valor: (x) => h`<a href="#/pedido?id=${x.pedido_id}">${x.nome}</a>${x.servico ? h` <span class="selo alerta">Serviço</span>` : ''}${x.fornecedor ? h`<span class="sub">${x.fornecedor}</span>` : ''}${codigoPequeno(x.pedido_codigo)}` },
            { titulo: 'Qtd.', classe: 'num', valor: (x) => `${num(x.quantidade)} ${x.unidade}` },
            { titulo: 'Situação', valor: (x) => (x.compra_situacao ? h`${x.compra_situacao === 'ENTREGUE' ? selo({ E: [x.servico ? 'Serviço prestado' : 'Entregue', 'ok'] }, 'E') : selo({ C: [x.servico ? 'Contratado' : 'A caminho', 'info'] }, 'C')}${x.previsao_entrega ? h`<span class="sub">previsão ${dataBR(x.previsao_entrega)}</span>` : ''}` : h`<span class="selo alerta">${({ AGUARDANDO_NECESSIDADE: 'Aprovação do gestor', NAO_ENVIADO: 'Em cotação', NOVA_COTACAO: 'Em cotação', AGUARDANDO_GESTOR: 'Aprovação da cotação', AGUARDANDO_DIRETOR: 'Aprovação do Diretor', APROVADO: 'Aprovado para compra', RASCUNHO: 'Rascunho', RECUSADO: 'Recusado', CANCELADO: 'Cancelado', CORRECAO_SOLICITACAO: 'Devolvido para correção' })[x.estado] || x.estado}</span>`) },
            { titulo: 'Valor', classe: 'num', valor: (x) => (x.compra_valor ? moeda(x.compra_valor) : '—') },
            { titulo: '', valor: (x) => (pd.confirmar_servico && x.servico && x.compra_id && !['ENTREGUE', 'CANCELADO'].includes(x.compra_situacao)
              ? h`<button class="btn btn-pequeno btn-principal" data-acao="servicoPrestado" data-id="${x.compra_id}">Confirmar serviço prestado</button>` : '') },
          ] })}` : ''}
          ${o.pecas_estoque.length ? h`<h3>Do estoque</h3>${tabela({ linhas: o.pecas_estoque, colunas: [
            { titulo: 'Peça', valor: (x) => h`${x.nome}${codigoPequeno(x.codigo)}${x.estornado ? h` <span class="selo off">Estornada</span>` : ''}` },
            { titulo: 'Qtd.', classe: 'num', valor: (x) => `${num(x.quantidade)} ${x.unidade}` },
            { titulo: 'Quem / quando', valor: (x) => h`${x.usuario_nome || '—'}<span class="sub">${dataBR(x.data)}</span>` },
            { titulo: 'Valor', classe: 'num', valor: (x) => moeda(Number(x.quantidade) * Number(x.unitario)) },
          ] })}` : ''}
        </section>
        ${o.faq.length ? h`<section class="bloco"><h2>FAQ deste equipamento</h2>${faqLista(o.faq)}</section>` : ''}
        <section class="bloco"><h2>Linha do tempo</h2><ul class="linha-tempo">${o.decisoes.map((d) => h`<li><span class="quando">${dataHora(d.data)} · ${d.usuario_nome || 'Sistema'}</span><strong>${ROTULO_ETAPA[d.etapa]?.(d) || d.etapa}</strong>${d.motivo ? h`<span class="sub">${d.motivo}</span>` : ''}</li>`)}</ul></section>`.toString();
      ajustarBarras(el);
    };

    const recarregar = async () => { await carregar(); };
    aoClicar(el, {
      historico: () => verHistorico('manutencao', o.id, o.codigo),
      caminho: (k) => escolherCaminho(o, recarregar, k),
      servicoPrestado: (compraId) => confirmarServicoPrestado(o.pecas_compra.find((x) => String(x.compra_id) === String(compraId)), o, recarregar),
      triagem: () => formulario({
        titulo: `Triagem: ${o.codigo}`,
        descricao: `${o.equipamento_nome}. O técnico escolhido é avisado e a OM passa para Em andamento.`,
        campos: [
          { nome: 'tecnico_id', rotulo: 'Técnico', tipo: 'select', obrigatorio: true, opcoes: p.tecnicos.map((t) => ({ valor: t.id, rotulo: t.nome })), ajuda: 'Qualquer funcionário pode atender. A pessoa recebe o aviso e trabalha na OM por Minhas › Manutenção.' },
          { nome: 'tipo', rotulo: 'Tipo de manutenção', tipo: 'select', vazio: false, opcoes: opcoes(TIPOS) },
          { nome: 'prioridade', rotulo: 'Prioridade', tipo: 'select', vazio: false, opcoes: opcoes(PRIORIDADES) },
          { nome: 'data_prevista', rotulo: 'Data prevista', tipo: 'data' },
          { nome: 'comentario', rotulo: 'Comentário para o técnico', max: 500, largo: true },
        ],
        valores: { tecnico_id: o.tecnico_id, tipo: o.tipo, prioridade: o.prioridade, data_prevista: o.data_prevista },
        botao: o.estado === 'EM_ANALISE' ? 'Distribuir' : 'Salvar',
        aoEnviar: async (d, opId) => { const r = await api(`/api/manutencao/oms/${o.id}/triagem`, { metodo: 'POST', opId, dados: { ...d, versao: o.versao } }); avisar('Técnico avisado.'); await recarregar(); return r; },
      }),
      iniciar: () => confirmar({
        titulo: `Iniciar o serviço da ${o.codigo}`, descricao: `${o.equipamento_nome} fica Em manutenção (indisponível para uso e empréstimo) até você finalizar.`, botao: 'Iniciar',
        aoEnviar: async (_m, opId) => { const r = await api(`/api/manutencao/oms/${o.id}/iniciar`, { metodo: 'POST', opId, dados: { versao: o.versao } }); avisar('Serviço iniciado.'); await recarregar(); return r; },
      }),
      registrar: () => dialogoEnvio({
        titulo: `Registrar serviço · ${o.codigo}`, descricao: 'Cada ida ao equipamento é um registro. As horas são calculadas pelo início e fim.', largo: true, botao: 'Registrar',
        corpo: h`<div class="campos">
          ${campoHtml({ nome: 'data', rotulo: 'Data', tipo: 'data', obrigatorio: true }, hojeISO())}
          <label class="campo"><span>Início</span><input type="time" name="inicio"></label><label class="campo"><span>Término</span><input type="time" name="fim"></label>
          ${campoHtml({ nome: 'auxiliares', rotulo: 'Auxiliares', max: 300 })}
          ${campoHtml({ nome: 'causa', rotulo: 'Causa do problema', tipo: 'textarea', max: 2000 })}
          ${campoHtml({ nome: 'servico', rotulo: 'Serviço realizado', tipo: 'textarea', obrigatorio: true, max: 4000 })}
          ${campoHtml({ nome: 'componentes', rotulo: 'Componentes trocados', tipo: 'textarea', max: 2000 })}
          ${campoHtml({ nome: 'referencia', rotulo: 'Referência técnica (manual, norma, página)', max: 500, largo: true })}
          ${campoFotos()}</div>`,
        validar: (form) => (form.elements.servico.value.trim() ? null : 'Descreva o serviço realizado.'),
        aoEnviar: async (form, opId) => {
          const anexos = await enviarAnexos(form.elements.anexos);
          const v = (n) => form.elements[n].value;
          const r = await api(`/api/manutencao/oms/${o.id}/registros`, { metodo: 'POST', opId, dados: { data: v('data'), inicio: v('inicio'), fim: v('fim'), auxiliares: v('auxiliares'), causa: v('causa'), servico: v('servico'), componentes: v('componentes'), referencia: v('referencia'), anexos } });
          avisar('Serviço registrado.'); await recarregar(); return r;
        },
      }),
      pecaEstoque: async () => {
        const itens = await api('/api/manutencao/pecas-estoque');
        if (!itens.length) return avisar('Nenhum item com saldo no estoque.', 'erro');
        return dialogoEnvio({
          titulo: `Peça do estoque · ${o.codigo}`, descricao: 'A peça sai do inventário (baixa) e o valor entra no custo da OM, no centro Manutenção.', botao: 'Usar peça',
          corpo: h`<div class="campos"><label class="campo largo"><span>Buscar</span><input type="search" data-busca-peca placeholder="Nome, ID ou série"></label>
            <label class="campo largo"><span>Peça *</span><select name="estoque_id" size="8" required>${itens.filter((x) => x.id !== o.estoque_id).map((x) => h`<option value="${x.id}" data-texto="${normal(`${x.nome} ${x.codigo} ${x.serie}`)}" data-unidade="${x.unidade}" data-un="${x.manutencao ? '1' : ''}">${x.nome} · ${x.codigo} · ${num(x.saldo)} ${x.unidade}${x.local_nome ? ` · ${x.local_nome}` : ''}</option>`)}</select></label>
            <label class="campo"><span>Quantidade *</span><input name="quantidade" inputmode="decimal" value="1"></label>
            ${campoHtml({ nome: 'observacao', rotulo: 'Observação', max: 300 })}</div>`,
          aoMontar: (dlg, form) => {
            const b = dlg.querySelector('[data-busca-peca]');
            b.addEventListener('input', () => { const t = normal(b.value); [...form.elements.estoque_id.options].forEach((x) => { x.hidden = Boolean(t) && !x.dataset.texto.includes(t); }); });
            form.elements.estoque_id.addEventListener('change', () => { const op = form.elements.estoque_id.selectedOptions[0]; form.elements.quantidade.disabled = Boolean(op?.dataset.un); if (op?.dataset.un) form.elements.quantidade.value = '1'; });
          },
          validar: (form) => (form.elements.estoque_id.value ? null : 'Escolha a peça.'),
          aoEnviar: async (form, opId) => {
            const r = await api(`/api/manutencao/oms/${o.id}/pecas-estoque`, { metodo: 'POST', opId, dados: { estoque_id: form.elements.estoque_id.value, quantidade: String(form.elements.quantidade.value).replace(',', '.'), observacao: form.elements.observacao.value } });
            avisar('Peça baixada do estoque.'); await recarregar(); return r;
          },
        });
      },
      estado: (novo) => formulario({
        titulo: novo === 'AGUARDANDO_PECA' ? 'Aguardando peça' : 'Retomar o serviço',
        descricao: novo === 'AGUARDANDO_PECA' ? 'Use quando o serviço parou esperando uma peça (a compra pela OM já faz isso sozinha).' : 'A peça chegou, o terceiro terminou ou o serviço pode continuar.',
        campos: [{ nome: 'motivo', rotulo: 'Comentário', max: 500, largo: true }],
        botao: 'Confirmar',
        aoEnviar: async (d, opId) => { const r = await api(`/api/manutencao/oms/${o.id}/estado`, { metodo: 'POST', opId, dados: { estado: novo, motivo: d.motivo, versao: o.versao } }); await recarregar(); return r; },
      }),
      finalizar: () => formulario({
        titulo: `Finalizar ${o.codigo}`,
        descricao: `Como ${o.equipamento_nome} fica depois da manutenção? Quem pediu e o gestor são avisados.${o.pecas_compra.some((x) => !['RECUSADO', 'CANCELADO', 'RASCUNHO'].includes(x.estado) && x.compra_situacao !== 'ENTREGUE') ? ' Atenção: ainda há compra (peça ou serviço) a caminho.' : ''}`,
        campos: [
          { nome: 'situacao_final', rotulo: 'Situação do equipamento', tipo: 'select', vazio: false, opcoes: opcoes(SITUACOES, (k) => k !== 'EM_MANUTENCAO') },
          { nome: 'conclusao', rotulo: 'Conclusão', tipo: 'textarea', max: 2000 },
        ],
        valores: { situacao_final: 'OPERACIONAL' },
        botao: 'Finalizar',
        aoEnviar: async (d, opId) => {
          const r = await api(`/api/manutencao/oms/${o.id}/finalizar`, { metodo: 'POST', opId, dados: { ...d, versao: o.versao } });
          avisar(r.plano ? `OM finalizada. Próxima preventiva: ${dataBR(r.plano.proxima)}.` : 'OM finalizada.');
          tocar('festa');
          await recarregar(); return r;
        },
      }),
      cancelar: () => confirmar({
        titulo: `Cancelar ${o.codigo}`, descricao: 'O equipamento volta à situação de antes desta OM (se não houver outra aberta).', motivo: true, perigo: true, botao: 'Cancelar OM',
        aoEnviar: async (m, opId) => { const r = await api(`/api/manutencao/oms/${o.id}/cancelar`, { metodo: 'POST', opId, dados: { motivo: m, versao: o.versao } }); avisar('OM cancelada.'); await recarregar(); return r; },
      }),
      anexar: () => dialogoEnvio({
        titulo: 'Adicionar fotos ou arquivos', corpo: h`<div class="campos">${campoFotos('Arquivos')}</div>`, botao: 'Enviar',
        validar: (form) => (form.elements.anexos.files.length ? null : 'Escolha ao menos um arquivo.'),
        aoEnviar: async (form, opId) => { const anexos = await enviarAnexos(form.elements.anexos); const r = await api(`/api/manutencao/oms/${o.id}/anexos`, { metodo: 'POST', opId, dados: { anexos } }); avisar('Anexos incluídos.'); await recarregar(); return r; },
      }),
      faq: () => editarFaq({
        estoque_id: o.estoque_id, problema: o.descricao.split('\n')[0].slice(0, 300),
        causa: o.registros.map((r) => r.causa).filter(Boolean).join('\n'), solucao: [...o.registros.map((r) => r.servico), o.conclusao].filter(Boolean).join('\n'),
        manutencao_id: o.id,
      }, recarregar),
    });
    await carregar();
    return { recarregar };
  },
};

const ROTULO_ETAPA = {
  ABERTURA: () => 'Solicitação aberta',
  TRIAGEM: (d) => (d.resultado === 'TECNICO_TROCADO' ? 'Técnico trocado' : 'Triagem: técnico definido'),
  INICIO: () => 'Serviço iniciado',
  CAMINHO: (d) => `Caminho: ${CAMINHOS[d.resultado]?.[0].toLowerCase() || d.resultado}`,
  SITUACAO: (d) => (d.resultado === 'AGUARDANDO_PECA' ? 'Aguardando peça' : 'Serviço retomado'),
  PECAS: (d) => ({ AGUARDANDO_PECA: 'Aguardando a compra de peças', AGUARDANDO_TERCEIRO: 'Aguardando o serviço do terceiro', EM_ANDAMENTO: 'Compras entregues: serviço continua' })[d.resultado] || 'Compras',
  COMPRA_ENCERRADA: (d) => (d.resultado === 'EM_ANDAMENTO' ? 'Compra recusada ou cancelada: OM volta para o técnico' : 'Compra recusada ou cancelada'),
  FINALIZACAO: () => 'Finalizada',
  CANCELAMENTO: () => 'Cancelada',
};

// ---------------- Diagnóstico e caminho ----------------
// Bloco da OM: sem diagnóstico, mostra os três caminhos; com diagnóstico, o caminho e o próximo passo.
function blocoCaminho(o, pd) {
  if (!EXECUCAO_OM.includes(o.estado) && !o.caminho) return '';
  if (!o.caminho) {
    return pd.caminho
      ? h`<section class="bloco bloco-caminho"><h2>Diagnóstico</h2><p>Antes de começar, diga o que encontrou e escolha o caminho desta manutenção:</p>
          <div class="escolhas escolhas-3">${Object.entries(CAMINHOS).map(([k, [r, , txt]]) => h`<button class="escolha" data-acao="caminho" data-id="${k}"><strong>${r}</strong><span>${txt}</span></button>`)}</div></section>`
      : h`<div class="nota">O técnico ainda não fez o diagnóstico desta OM.</div>`;
  }
  const proximo = {
    INTERNO: 'Registre o serviço e finalize. Se precisar, use peça do estoque.',
    COMPRA: 'Peça o que falta em "Comprar peça". O gestor aprova, Suprimentos cota e compra; quando tudo for entregue, a OM volta para Em andamento.',
    TERCEIRO: 'Peça o serviço em "Contratar serviço" (descreva o que o terceiro deve fazer). O gestor aprova, Suprimentos cota e contrata. Quando o terceiro terminar, use "Confirmar serviço prestado" e finalize.',
  }[o.caminho];
  return h`<section class="bloco bloco-caminho"><h2>Diagnóstico e caminho ${selo(CAMINHOS, o.caminho)}</h2>
    ${o.diagnostico ? h`<p class="texto-livre">${o.diagnostico}</p>` : ''}
    ${EXECUCAO_OM.includes(o.estado) ? h`<p class="sub">${proximo}</p>` : ''}</section>`;
}

// Diagnóstico (primeira vez) ou troca de caminho (com motivo). Peça e serviço seguem para a Nova solicitação.
function escolherCaminho(o, aoConcluir, sugerido = '') {
  const troca = Boolean(o.caminho);
  const inicial = typeof sugerido === 'string' && CAMINHOS[sugerido] ? sugerido : o.caminho || '';
  return dialogoEnvio({
    titulo: troca ? `Trocar o caminho · ${o.codigo}` : `Diagnóstico · ${o.codigo}`,
    descricao: troca
      ? 'A troca fica na linha do tempo, com o motivo. Compras já pedidas continuam: se não forem mais necessárias, cancele-as no pedido.'
      : `${o.equipamento_nome}. Diga o que encontrou e como a manutenção vai ser resolvida.`,
    largo: true,
    botao: troca ? 'Trocar caminho' : 'Salvar diagnóstico',
    corpo: h`<div class="campos">
      ${campoHtml({ nome: 'diagnostico', rotulo: troca ? 'Diagnóstico (atualize se mudou)' : 'O que você encontrou', tipo: 'textarea', obrigatorio: !troca, max: 4000, largo: true }, o.diagnostico || '')}
      <fieldset class="campo largo"><legend>Caminho *</legend><div class="escolhas escolhas-3">
        ${Object.entries(CAMINHOS).map(([k, [r, , txt]]) => h`<label class="escolha escolha-radio"><input type="radio" name="caminho" value="${k}" ${k === inicial ? 'checked' : ''}><strong>${r}</strong><span>${txt}</span></label>`)}
      </div></fieldset>
      ${troca ? campoHtml({ nome: 'motivo', rotulo: 'Por que trocar?', obrigatorio: true, max: 500, largo: true }) : ''}</div>`,
    validar: (form) => {
      if (!troca && !form.elements.diagnostico.value.trim()) return 'Descreva o que você encontrou.';
      const c = form.elements.caminho.value;
      if (!c) return 'Escolha o caminho.';
      if (troca && c === o.caminho) return 'Escolha um caminho diferente do atual.';
      if (troca && !form.elements.motivo.value.trim()) return 'Diga por que trocar o caminho.';
      return null;
    },
    aoEnviar: async (form, opId) => {
      const caminho = form.elements.caminho.value;
      const r = await api(`/api/manutencao/oms/${o.id}/caminho`, { metodo: 'POST', opId, dados: { caminho, diagnostico: form.elements.diagnostico.value, motivo: form.elements.motivo?.value || '', versao: o.versao } });
      if (caminho === 'COMPRA' || caminho === 'TERCEIRO') {
        avisar(caminho === 'COMPRA' ? 'Caminho salvo. Agora peça o que precisa comprar.' : 'Caminho salvo. Agora descreva o serviço a contratar.');
        location.hash = `#/solicitar?om=${o.id}&centro=${o.centro_id || ''}${caminho === 'TERCEIRO' ? '&servico=1' : ''}`;
      } else {
        avisar('Diagnóstico salvo.');
        await aoConcluir();
      }
      return r;
    },
  });
}

// O terceiro terminou: o técnico confirma. A compra fica Entregue (sem estoque) e vira um registro de serviço.
function confirmarServicoPrestado(x, o, aoConcluir) {
  if (!x) return null;
  return formulario({
    titulo: `Confirmar serviço prestado · ${x.nome}`,
    descricao: `${x.fornecedor ? `${x.fornecedor}. ` : ''}Confirme só depois que o serviço foi feito. O serviço entra nos registros da ${o.codigo} e a compra fica como entregue (serviço não entra no estoque). A nota fiscal é anexada por Suprimentos na compra; fotos e laudos, em "Adicionar fotos ou arquivos".`,
    campos: [
      { nome: 'data', rotulo: 'Data em que o serviço terminou', tipo: 'data', obrigatorio: true },
      { nome: 'descricao', rotulo: 'O que o terceiro fez', tipo: 'textarea', obrigatorio: true, max: 2000 },
      { nome: 'garantia', rotulo: 'Garantia (prazo e condições)', max: 300, largo: true, placeholder: 'Ex.: 90 dias para mão de obra' },
    ],
    valores: { data: hojeISO() },
    botao: 'Confirmar serviço',
    aoEnviar: async (d, opId) => {
      const r = await api(`/api/compras/${x.compra_id}/servico-prestado`, { metodo: 'POST', opId, dados: { ...d, versao: x.compra_versao } });
      avisar('Serviço confirmado.'); await aoConcluir(); return r;
    },
  });
}

// ---------------- Ficha do equipamento (QR) ----------------
export const equipamento = {
  titulo: 'Equipamento', menu: 'minhas-manutencoes', entidades: ['manutencao', 'estoque', 'manutencao_plano', 'manutencao_faq'],
  async montar(el, params) {
    let e;
    const carregar = async () => {
      e = await api(`/api/manutencao/equipamentos/${params.get('id')}`);
      document.title = `${e.nome} · Innomaker`;
      const abertas = e.oms.filter((x) => ABERTAS_OM.includes(x.estado));
      el.innerHTML = h`${cabecalho(e.nome, h`${e.codigo}${e.serie ? ` · série ${e.serie}` : ''} ${seloSituacao(e)}`,
        h`${e.situacao !== 'DESCARTADO' ? h`<button class="btn btn-principal" data-acao="solicitar">Solicitar manutenção</button>` : ''}
          ${e.pode_editar ? h`<button class="btn" data-acao="ligar">Equipamento principal</button>` : ''}
          ${e.papel.gestor ? h`<button class="btn" data-acao="plano">Novo plano preventivo</button>` : ''}
          ${pode('estoque', 'suprimentos', 'consulta') ? h`<a class="btn" href="#/estoque-item?id=${e.id}">Ficha do inventário</a>` : ''}`)}
        ${e.bloqueio ? h`<div class="nota nota-alerta"><strong>Indisponível para uso e empréstimo:</strong> ${e.bloqueio}.</div>` : ''}
        <div class="ficha-equipamento">
          ${e.imagem_id ? h`<a class="ficha-foto pequena" href="${fotoUrl(e.imagem_id)}" target="_blank" rel="noopener"><img src="${fotoUrl(e.imagem_id)}" alt="Foto de ${e.nome}"></a>` : ''}
          ${numeros([
            ['Situação', h`${selo(SITUACOES, e.situacao)}`, e.local_nome || ''],
            ['Manutenções abertas', String(abertas.length), abertas[0] ? abertas[0].codigo : ''],
            ['Última manutenção', e.ultima_manutencao ? dataCurta(e.ultima_manutencao) : '—'],
            ['Próxima preventiva', e.proxima_preventiva ? dataBR(e.proxima_preventiva) : '—', e.planos.find((p) => p.ativo)?.status ? STATUS_PLANO[e.planos.find((p) => p.ativo).status][0] : 'sem plano'],
          ])}
        </div>
        <section class="bloco"><h2>Dados</h2><dl class="ficha">
          <dt>Categoria</dt><dd>${e.categoria || '—'}</dd><dt>Modelo / referência</dt><dd>${e.referencia || '—'}</dd>
          <dt>Manual</dt><dd>${/^https?:\/\//i.test(e.manual || '') ? h`<a href="${e.manual}" target="_blank" rel="noopener noreferrer">Abrir manual do fabricante</a>` : e.manual || '—'}</dd>
          ${e.pai_id ? h`<dt>Equipamento principal</dt><dd><a href="#/equipamento?id=${e.pai_id}">${e.pai_nome}</a> ${codigoPequeno(e.pai_codigo)}${e.impede_pai ? h` <span class="selo alerta">impede o uso do principal quando parado</span>` : ''}</dd>` : ''}
          ${e.descricao ? h`<dt>Descrição</dt><dd>${e.descricao}</dd>` : ''}</dl></section>
        ${e.filhos.length ? h`<section class="bloco"><h2>Componentes</h2><div class="cartoes-mini">${e.filhos.map((f) => h`<a class="cartao-mini situacao-${f.situacao.toLowerCase()}" href="#/equipamento?id=${f.id}">
          <strong>${f.nome}</strong><span class="sub">${f.codigo}${f.serie ? ` · ${f.serie}` : ''}</span>${selo(SITUACOES, f.situacao)}${f.impede_pai ? h`<small>impede o uso de ${e.nome}</small>` : ''}</a>`)}</div></section>` : ''}
        <section class="bloco"><h2>Manutenções</h2>${tabelaOms(e.oms, { vazio: 'Nenhuma manutenção registrada.', mostrarSolicitante: true })}</section>
        ${e.planos.length ? h`<section class="bloco"><h2>Planos preventivos</h2>${tabela({ linhas: e.planos, colunas: [
          { titulo: 'Atividade', valor: (p) => h`<strong>${p.atividade}</strong><span class="sub">${periodicidade(p)}</span>` },
          { titulo: 'Próxima', valor: (p) => h`${dataBR(p.proxima)} ${selo(STATUS_PLANO, p.status)}` },
          { titulo: 'Responsável', valor: (p) => p.responsavel_nome || '—' },
        ] })}</section>` : ''}
        <section class="bloco"><h2>FAQ: problemas comuns</h2>${e.faq.length ? faqLista(e.faq) : h`<p class="sub">Nenhuma pergunta para este equipamento ainda.</p>`}</section>`.toString();
    };
    aoClicar(el, {
      solicitar: () => solicitarManutencao({ estoqueId: e.id }),
      plano: () => editarPlano({ estoque_id: e.id }, carregar),
      ligar: async () => {
        const lista = (await api('/api/manutencao/equipamentos')).filter((x) => x.id !== e.id);
        const inv = await api(`/api/manutencao/equipamentos/${e.id}`);
        const ver = pode('estoque', 'suprimentos', 'consulta') ? await api(`/api/estoque/${e.id}`).catch(() => null) : null;
        return formulario({
          titulo: `Equipamento principal de ${e.nome}`,
          descricao: 'Ex.: a bateria pertence ao drone. Se ela "impede o uso", o drone fica indisponível enquanto a bateria estiver em manutenção ou inoperante.',
          campos: [
            { nome: 'pai_id', rotulo: 'Equipamento principal', tipo: 'select', vazio: 'Nenhum (é um equipamento principal)', opcoes: lista.map((x) => ({ valor: x.id, rotulo: `${x.nome} · ${x.codigo}` })) },
            { nome: 'impede_pai', rotulo: 'Quando este componente para, o principal não pode ser usado', tipo: 'checkbox', largo: true },
            ...(e.papel.gestor ? [{ nome: 'situacao', rotulo: 'Situação (à mão)', tipo: 'select', vazio: false, opcoes: opcoes(SITUACOES), ajuda: 'Normalmente muda sozinha com as OMs. Use para descartar ou corrigir.' }] : []),
          ],
          valores: { pai_id: inv.pai_id, impede_pai: inv.impede_pai, situacao: inv.situacao },
          pedirMotivo: true,
          aoEnviar: async (d, opId) => {
            const r = await api(`/api/manutencao/equipamentos/${e.id}`, { metodo: 'PUT', opId, dados: { ...d, versao: ver?.versao ?? inv.versao } });
            avisar('Equipamento atualizado.'); await carregar(); return r;
          },
        });
      },
    });
    await carregar();
    return { recarregar: carregar };
  },
};

// ---------------- Painel de ativos ----------------
// Três faixas por urgência: parados, que pedem atenção e operando. No topo, o mapa da frota
// (um quadrado por equipamento principal) mostra o estado de tudo de uma vez.
const FAIXAS = {
  parado: ['Parados', 'Fora de uso agora: em manutenção, inoperantes ou travados por um componente.'],
  atencao: ['Pedem atenção', 'Funcionam, mas têm OM aberta, restrição, componente com problema, preventiva vencendo ou empréstimo atrasado.'],
  operando: ['Operando', 'Tudo em ordem.'],
  descartado: ['Descartados', 'Fora da frota.'],
};
const PREVENTIVA_FILTRO = { ATRASADA: 'Atrasada', VENCE: 'Vence em 7 dias', EM_DIA: 'Em dia', SEM: 'Sem plano' };
const ORDEM_PRIORIDADE = ['CRITICA', 'ALTA', 'MEDIA', 'BAIXA'];
const diasAte = (iso) => Math.round((new Date(`${String(iso).slice(0, 10)}T12:00:00`).getTime() - new Date(`${hojeISO()}T12:00:00`).getTime()) / 86400000);
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const iniciais = (nome) => String(nome || '?').split(/\s+/).filter((p) => p.length > 2 || /^[A-Z0-9]/.test(p)).slice(0, 2).map((p) => p[0]).join('').toUpperCase();

function textoPreventiva(x) {
  if (x.preventiva_status === 'SEM' || !x.proxima_preventiva) return h`<span class="sub">Sem preventiva</span>`;
  const d = diasAte(x.proxima_preventiva);
  if (x.preventiva_status === 'ATRASADA') return h`<span class="aviso-perigo">Preventiva atrasada há ${plural(-d, 'dia', 'dias')}</span>`;
  if (x.preventiva_status === 'VENCE') return h`<span class="aviso-alerta">Preventiva ${d === 0 ? 'vence hoje' : `em ${plural(d, 'dia', 'dias')}`}</span>`;
  return h`<span>Preventiva em ${dataBR(x.proxima_preventiva)}</span>`;
}

function textoLava(x) {
  if (!x.lava_em_posse) return '';
  const atrasado = x.lava_prazo_em && new Date(x.lava_prazo_em) < new Date();
  return h`<span class="${atrasado ? 'aviso-perigo' : ''}">Emprestado no LAVA para ${x.lava_usuario_nome}${x.lava_prazo_em ? `, ${atrasado ? 'atrasado desde' : 'até'} ${dataHora(x.lava_prazo_em)}` : ''}</span>`;
}

export const manutencaoAtivos = {
  titulo: 'Painel de ativos', ver: equipeManutencao, entidades: ['manutencao', 'estoque', 'manutencao_plano'],
  async montar(el) {
    let dados = [];
    const f = { busca: '', situacao: '', local: '', categoria: '', preventiva: '', om: '', lava: '', faixa: '' };
    const temFiltro = () => Object.values(f).some(Boolean);
    el.innerHTML = h`${cabecalho('Painel de ativos', 'O que está parado, o que pede atenção e o que está operando, com a OM, a preventiva e o empréstimo de cada equipamento.',
      h`<button class="btn btn-principal" data-acao="solicitar">Solicitar manutenção</button>`)}
      <section class="frota" data-frota aria-label="Mapa da frota"></section>
      <div class="filtros" data-filtros></div>
      <div data-lista></div>`.toString();

    const filhosDe = (id) => dados.filter((x) => x.pai_id === id && x.situacao !== 'DESCARTADO');
    const familia = (x) => [x, ...filhosDe(x.id)];
    const lavaAtrasado = (y) => y.lava_em_posse > 0 && y.lava_prazo_em && new Date(y.lava_prazo_em) < new Date();
    const faixaDe = (x) => {
      if (x.situacao === 'DESCARTADO') return 'descartado';
      if (x.bloqueio) return 'parado';
      const fam = familia(x);
      if (x.situacao === 'RESTRICAO' || fam.some((y) => y.om_id || lavaAtrasado(y) || ['ATRASADA', 'VENCE'].includes(y.preventiva_status))
        || fam.slice(1).some((y) => y.situacao !== 'OPERACIONAL')) return 'atencao';
      return 'operando';
    };
    // OMs abertas da família (o equipamento e os componentes), a mais urgente primeiro.
    const omsDe = (x) => familia(x).filter((y) => y.om_id).sort((a, b) => ORDEM_PRIORIDADE.indexOf(a.om_prioridade) - ORDEM_PRIORIDADE.indexOf(b.om_prioridade));

    const passa = (x) => {
      const fam = familia(x);
      if (f.busca && !fam.some((y) => normal(`${y.nome} ${y.codigo} ${y.serie || ''} ${y.local_nome || ''} ${y.om_codigo || ''} ${y.om_tecnico_nome || ''}`).includes(normal(f.busca)))) return false;
      if ((f.situacao === 'DESCARTADO') !== (x.situacao === 'DESCARTADO')) return false;
      if (f.situacao === 'indisponivel' && !x.bloqueio) return false;
      if (f.situacao && !['indisponivel', 'DESCARTADO'].includes(f.situacao) && !fam.some((y) => y.situacao === f.situacao)) return false;
      if (f.local && x.local_nome !== f.local) return false;
      if (f.categoria && x.categoria !== f.categoria) return false;
      if (f.preventiva && !fam.some((y) => y.preventiva_status === f.preventiva)) return false;
      if (f.om === 'com' && !fam.some((y) => y.om_id)) return false;
      if (f.om === 'sem' && fam.some((y) => y.om_id)) return false;
      if (f.lava === 'emprestado' && !fam.some((y) => y.lava_em_posse > 0)) return false;
      if (f.lava === 'atrasado' && !fam.some(lavaAtrasado)) return false;
      if (f.faixa && faixaDe(x) !== f.faixa) return false;
      return true;
    };

    const linha = (x) => {
      const faixa = faixaDe(x);
      const filhos = filhosDe(x.id);
      const oms = omsDe(x);
      const om = oms[0];
      const motivo = x.bloqueio && !['EM_MANUTENCAO', 'INOPERANTE'].includes(x.situacao) ? x.bloqueio : '';
      return h`<article class="ativo faixa-${faixa}" id="ativo-${x.id}" tabindex="-1">
        <a class="ativo-foto" href="#/equipamento?id=${x.id}" aria-hidden="true" tabindex="-1">${x.imagem_id ? h`<img src="${fotoUrl(x.imagem_id)}" alt="" loading="lazy">` : h`<span>${iniciais(x.nome)}</span>`}</a>
        <div class="ativo-nome">
          <span><a href="#/equipamento?id=${x.id}" class="forte">${x.nome}</a> ${codigoPequeno(x.codigo)}</span>
          <span class="sub">${[x.local_nome || 'Sem local', x.categoria].filter(Boolean).join(', ')}</span>
          ${filhos.length ? h`<ul class="ativo-comp" aria-label="Componentes">${filhos.map((c) => h`<li class="comp-${c.situacao.toLowerCase()}" title="${c.nome} (${c.codigo}): ${SITUACOES[c.situacao][0]}${c.om_codigo ? `, ${c.om_codigo}` : ''}"><a href="#/equipamento?id=${c.id}">${c.nome}</a></li>`)}</ul>` : ''}
        </div>
        <div class="ativo-estado">${motivo ? h`<span class="selo perigo">Indisponível</span><span class="aviso-perigo">${motivo}</span>` : selo(SITUACOES, x.situacao)}</div>
        <div class="ativo-om">${om
          ? h`<span><a href="#/om?id=${om.om_id}" class="forte">${om.om_codigo}</a> ${selo(PRIORIDADES, om.om_prioridade)} ${selo(ESTADOS_OM, om.om_estado)}</span>
             <span class="sub">${om.id !== x.id ? `${om.nome}: ` : ''}${om.om_tecnico_nome || 'técnico a definir'}, ${diasDesde(om.om_criado_em) ? `aberta há ${plural(diasDesde(om.om_criado_em), 'dia', 'dias')}` : 'aberta hoje'}${oms.length > 1 ? ` (mais ${oms.length - 1})` : ''}</span>`
          : h`<span class="sub">Sem OM aberta</span>`}</div>
        <div class="ativo-agenda">${textoPreventiva(x)}${x.ultima_manutencao ? h`<span class="sub">Última manutenção em ${dataCurta(x.ultima_manutencao)}</span>` : ''}${textoLava(x)}</div>
        <div class="ativo-acoes">${om
          ? h`<a class="btn btn-pequeno" href="#/om?id=${om.om_id}">Abrir OM</a>`
          : h`<button class="btn btn-pequeno" data-acao="solicitar" data-id="${x.id}">Solicitar manutenção</button>`}</div>
      </article>`;
    };

    const desenharFiltros = () => {
      const unicos = (campo) => [...new Set(dados.map((x) => x[campo]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
      const sel = (campo, rotulo, ops) => h`<label>${rotulo}<select data-filtro="${campo}"><option value="">Todos</option>${ops.map(([v, r]) => (f[campo] === v ? h`<option value="${v}" selected>${r}</option>` : h`<option value="${v}">${r}</option>`))}</select></label>`;
      el.querySelector('[data-filtros]').innerHTML = h`<label>Buscar<input type="search" data-filtro="busca" value="${f.busca}" placeholder="Nome, ID, série, local, OM ou técnico"></label>
        ${sel('situacao', 'Situação', [['indisponivel', 'Indisponível (parado)'], ...Object.entries(SITUACOES).map(([v, [r]]) => [v, r])])}
        ${sel('local', 'Local', unicos('local_nome').map((v) => [v, v]))}
        ${sel('categoria', 'Categoria', unicos('categoria').map((v) => [v, v]))}
        ${sel('preventiva', 'Preventiva', Object.entries(PREVENTIVA_FILTRO))}
        ${sel('om', 'OM', [['com', 'Com OM aberta'], ['sem', 'Sem OM aberta']])}
        ${sel('lava', 'LAVA', [['emprestado', 'Emprestado agora'], ['atrasado', 'Empréstimo atrasado']])}
        <button class="btn" type="button" data-acao="limpar" hidden>Limpar filtros</button>`.toString();
    };

    const desenhar = () => {
      const principais = dados.filter((x) => !x.pai_id || !dados.some((p) => p.id === x.pai_id));
      const frota = principais.filter((x) => x.situacao !== 'DESCARTADO');
      const ordem = { parado: 0, atencao: 1, operando: 2 };
      const conta = { parado: 0, atencao: 0, operando: 0 };
      frota.forEach((x) => { conta[faixaDe(x)] += 1; });
      const disponiveis = frota.length ? Math.round(((frota.length - conta.parado) / frota.length) * 100) : 0;
      el.querySelector('[data-frota]').innerHTML = (frota.length ? h`
        <div class="frota-mapa">${[...frota].sort((a, b) => ordem[faixaDe(a)] - ordem[faixaDe(b)] || a.nome.localeCompare(b.nome, 'pt-BR')).map((x) => h`<button type="button" class="frota-q faixa-${faixaDe(x)}" data-acao="ir" data-id="${x.id}" title="${x.nome} (${x.codigo})" aria-label="${x.nome} (${x.codigo}): ${FAIXAS[faixaDe(x)][0].toLowerCase()}"></button>`)}</div>
        <div class="frota-legenda">${['parado', 'atencao', 'operando'].map((k) => h`<button type="button" class="frota-leg faixa-${k}" data-acao="faixa" data-id="${k}" aria-pressed="${String(f.faixa === k)}"><strong>${String(conta[k])}</strong> ${FAIXAS[k][0].toLowerCase()}</button>`)}
          <span class="frota-total">${disponiveis}% da frota disponível (${plural(frota.length, 'equipamento principal', 'equipamentos principais')})</span></div>` : '').toString();

      const visiveis = principais.filter(passa);
      const grupos = ['parado', 'atencao', 'operando', 'descartado'].map((k) => [k, visiveis.filter((x) => faixaDe(x) === k)])
        .filter(([k, l]) => l.length || (k === 'parado' && !temFiltro() && frota.length));
      el.querySelector('[data-lista]').innerHTML = (dados.length
        ? (grupos.length ? h`${grupos.map(([k, l]) => h`<section class="faixa faixa-${k}">
            <header><h2>${FAIXAS[k][0]} <span class="faixa-n">${String(l.length)}</span></h2><p>${FAIXAS[k][1]}</p></header>
            ${l.length ? l.map(linha) : h`<p class="vazio">Nenhum equipamento parado agora.</p>`}
          </section>`)}` : h`<p class="vazio">Nenhum equipamento com esses filtros.</p>`)
        : h`<p class="vazio">Nenhum equipamento ainda. No Inventário, marque os equipamentos como "passível de manutenção" para eles aparecerem aqui.</p>`).toString();
      const limpar = el.querySelector('[data-acao="limpar"]');
      if (limpar) limpar.hidden = !temFiltro();
    };

    const limparFiltros = () => { Object.keys(f).forEach((k) => { f[k] = ''; }); desenharFiltros(); desenhar(); };
    const carregar = async () => { dados = await api('/api/manutencao/painel-ativos'); desenharFiltros(); desenhar(); };
    aoDigitar(el, (c, v) => { f[c] = v; desenhar(); });
    el.addEventListener('change', (ev) => { if (ev.target.tagName === 'SELECT' && ev.target.dataset.filtro) { f[ev.target.dataset.filtro] = ev.target.value; desenhar(); } });
    aoClicar(el, {
      solicitar: (idEq) => solicitarManutencao({ estoqueId: idEq || null }),
      faixa: (k) => { f.faixa = f.faixa === k ? '' : k; desenhar(); },
      limpar: limparFiltros,
      ir: (idEq) => {
        if (!el.querySelector(`#ativo-${idEq}`)) limparFiltros();
        const alvo = el.querySelector(`#ativo-${idEq}`);
        if (!alvo) return;
        alvo.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        alvo.focus({ preventScroll: true });
        alvo.classList.remove('destaque'); void alvo.offsetWidth; alvo.classList.add('destaque');
      },
    });
    await carregar();
    return { recarregar: carregar };
  },
};

// ---------------- Calendário das manutenções ----------------
export const manutencaoCalendario = {
  titulo: 'Calendário de manutenção', ver: gestaoManutencao, entidades: ['manutencao', 'manutencao_plano'],
  async montar(el) {
    let mes = mesISO();
    const classe = (ev) => ({ PREVENTIVA: ev.status === 'ATRASADA' ? 'ev-atrasada' : 'ev-preventiva', CORRETIVA: 'ev-corretiva', OM: 'ev-om', FINALIZADA: 'ev-finalizada' }[ev.tipo]);
    const desenhar = async () => {
      const { eventos } = await api(`/api/manutencao/calendario?mes=${mes}`);
      const [a, m] = mes.split('-').map(Number);
      const dias = new Date(Date.UTC(a, m, 0)).getUTCDate();
      const inicio = (new Date(Date.UTC(a, m - 1, 1)).getUTCDay() + 6) % 7;
      const porDia = {};
      eventos.forEach((ev) => { (porDia[ev.data] ||= []).push(ev); });
      const link = (ev) => (ev.om_id ? `#/om?id=${ev.om_id}` : `#/equipamento?id=${ev.estoque_id}`);
      const celulas = [];
      for (let i = 0; i < inicio; i++) celulas.push(h`<div class="dia vazio-dia"></div>`);
      for (let d = 1; d <= dias; d++) {
        const iso = `${mes}-${String(d).padStart(2, '0')}`;
        celulas.push(h`<div class="dia ${iso === hojeISO() ? 'hoje' : ''}"><span class="n">${d}</span>
          ${(porDia[iso] || []).map((ev) => h`<a href="${link(ev)}" class="evento ${classe(ev)}" title="${ev.titulo}">${ev.titulo}</a>`)}</div>`);
      }
      el.innerHTML = h`${cabecalho('Calendário de manutenção', 'Preventivas programadas (com as próximas repetições de cada plano) e as ordens de manutenção do mês.',
        h`<button class="btn" data-acao="mes" data-id="-1">Anterior</button><strong class="mes-atual">${mesBR(mes)}</strong><button class="btn" data-acao="mes" data-id="1">Próximo</button><button class="btn" data-acao="hoje">Hoje</button>`)}
        <div class="legenda"><span><i class="ev-preventiva"></i>Preventiva</span><span><i class="ev-atrasada"></i>Preventiva atrasada</span><span><i class="ev-corretiva"></i>Corretiva</span><span><i class="ev-om"></i>Outra OM</span><span><i class="ev-finalizada"></i>Finalizada</span></div>
        <div class="calendario">${['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'].map((d) => h`<div class="dia-semana">${d}</div>`)}${celulas}</div>
        <section class="bloco"><h2>No mês</h2>${tabela({ linhas: eventos.map((ev, i) => ({ ...ev, id: i })), vazio: 'Nada programado neste mês.', colunas: [
          { titulo: 'Data', valor: (ev) => dataBR(ev.data) },
          { titulo: 'O quê', valor: (ev) => h`<a href="${link(ev)}">${ev.titulo}</a>` },
          { titulo: 'Tipo', valor: (ev) => ({ PREVENTIVA: ev.status === 'PROJETADA' ? 'Preventiva (próxima repetição)' : `Preventiva · ${STATUS_PLANO[ev.status]?.[0] || ''}`, CORRETIVA: 'Corretiva', OM: 'OM', FINALIZADA: 'Finalizada' }[ev.tipo]) },
        ] })}</section>`.toString();
    };
    aoClicar(el, {
      mes: async (passo) => { const [a, m] = mes.split('-').map(Number); mes = new Date(Date.UTC(a, m - 1 + Number(passo), 1)).toISOString().slice(0, 7); await desenhar(); },
      hoje: async () => { mes = mesISO(); await desenhar(); },
    });
    await desenhar();
    return { recarregar: desenhar };
  },
};

// ---------------- Planos preventivos ----------------
async function editarPlano(plano, aoConcluir) {
  const p = await papel();
  const equipamentos = await api('/api/manutencao/equipamentos');
  const novo = !plano.id;
  return formulario({
    titulo: novo ? 'Novo plano preventivo' : `Editar plano: ${plano.atividade}`,
    descricao: '7 dias antes da próxima data o sistema abre a OM preventiva e avisa você. Ao finalizar a OM, a próxima data é recalculada.',
    largo: true,
    campos: [
      ...(novo && !plano.estoque_id ? [{ nome: 'estoque_id', rotulo: 'Equipamento', tipo: 'select', obrigatorio: true, opcoes: equipamentos.map((x) => ({ valor: x.id, rotulo: `${x.nome} · ${x.codigo}` })) }] : []),
      { nome: 'atividade', rotulo: 'Atividade', obrigatorio: true, max: 200, largo: true },
      { nome: 'periodicidade', rotulo: 'A cada', tipo: 'numero', obrigatorio: true, min: 1 },
      { nome: 'unidade', rotulo: 'Unidade', tipo: 'select', vazio: false, opcoes: [{ valor: 'DIAS', rotulo: 'Dias' }, { valor: 'SEMANAS', rotulo: 'Semanas' }, { valor: 'MESES', rotulo: 'Meses' }] },
      { nome: 'ultima', rotulo: 'Última manutenção', tipo: 'data' },
      { nome: 'proxima', rotulo: 'Próxima manutenção', tipo: 'data', ajuda: 'Em branco: calculada pela última + a periodicidade.' },
      { nome: 'responsavel_id', rotulo: 'Responsável padrão', tipo: 'select', vazio: 'Definir na triagem', opcoes: p.tecnicos.map((t) => ({ valor: t.id, rotulo: t.nome })) },
      { nome: 'tempo_estimado', rotulo: 'Tempo estimado (h)', tipo: 'decimal' },
      { nome: 'checklist', rotulo: 'Checklist (um item por linha)', tipo: 'textarea', max: 4000 },
      { nome: 'observacoes', rotulo: 'Observações', tipo: 'textarea', max: 2000 },
      ...(novo ? [] : [{ nome: 'ativo', rotulo: 'Plano ativo', tipo: 'checkbox', largo: true }]),
    ],
    valores: { unidade: 'MESES', periodicidade: 1, ...plano },
    pedirMotivo: !novo,
    aoEnviar: async (d, opId) => {
      const dados = { ...plano, ...d, tempo_estimado: d.tempo_estimado ? String(d.tempo_estimado).replace(',', '.') : '' };
      const r = await api(novo ? '/api/manutencao/planos' : `/api/manutencao/planos/${plano.id}`, { metodo: novo ? 'POST' : 'PUT', opId, dados });
      avisar(novo ? `Plano criado. Próxima: ${dataBR(r.proxima)}.` : 'Plano alterado.');
      await aoConcluir?.(); return r;
    },
  });
}

export const manutencaoPlanos = {
  titulo: 'Planos preventivos', ver: gestaoManutencao, entidades: ['manutencao_plano', 'manutencao'],
  async montar(el) {
    const p = await papel();
    let dados = [];
    let busca = '';
    const desenhar = () => {
      const linhas = dados.filter((x) => !busca || normal(`${x.equipamento_nome} ${x.equipamento_codigo} ${x.atividade}`).includes(normal(busca)));
      el.querySelector('[data-kpis]').innerHTML = numeros([
        ['Planos ativos', String(dados.filter((x) => x.ativo).length)],
        ['Em dia', String(dados.filter((x) => x.status === 'EM_DIA').length)],
        ['Vencem em 7 dias', String(dados.filter((x) => x.status === 'VENCE').length)],
        ['Atrasados', String(dados.filter((x) => x.status === 'ATRASADA').length)],
      ]).toString();
      el.querySelector('[data-lista]').innerHTML = tabela({ linhas, vazio: 'Nenhum plano preventivo ainda.', classeLinha: (x) => (x.ativo ? '' : 'inativo'), colunas: [
        { titulo: 'Equipamento', ordem: (x) => normal(x.equipamento_nome), valor: (x) => h`<a href="#/equipamento?id=${x.estoque_id}" class="forte">${x.equipamento_nome}</a>${codigoPequeno(x.equipamento_codigo)}` },
        { titulo: 'Atividade', valor: (x) => h`${x.atividade}<span class="sub">${periodicidade(x)}${x.tempo_estimado ? ` · ${num(x.tempo_estimado)} h` : ''}</span>` },
        { titulo: 'Última', valor: (x) => dataBR(x.ultima) || '—' },
        { titulo: 'Próxima', ordem: (x) => x.proxima, valor: (x) => h`${dataBR(x.proxima)} ${selo(STATUS_PLANO, x.status)}` },
        { titulo: 'OM', valor: (x) => (x.om_aberta_id ? h`<a href="#/om?id=${x.om_aberta_id}">${x.om_aberta_codigo}</a>` : h`<span class="sub">abre 7 dias antes</span>`) },
        { titulo: 'Responsável', valor: (x) => x.responsavel_nome || '—' },
        { titulo: '', valor: (x) => (p.gestor ? acoes([{ acao: 'editar', id: x.id, rotulo: 'Editar' }], [{ acao: 'historico', id: x.id, rotulo: 'Histórico' }]) : '') },
      ] }).toString();
    };
    el.innerHTML = h`${cabecalho('Planos preventivos', 'Manutenção por tempo (dias, semanas ou meses). A OM abre sozinha 7 dias antes de vencer, e o gestor é avisado.',
      p.gestor ? h`<button class="btn btn-principal" data-acao="novo">Novo plano</button>` : '')}
      <div data-kpis></div><div class="filtros"><label>Buscar<input type="search" data-filtro="busca" placeholder="Equipamento ou atividade"></label></div><div data-lista></div>`.toString();
    const carregar = async () => { dados = await api('/api/manutencao/planos'); desenhar(); };
    aoDigitar(el, (_c, v) => { busca = v; desenhar(); });
    aoClicar(el, {
      novo: () => editarPlano({}, carregar),
      editar: (idP) => editarPlano(dados.find((x) => String(x.id) === idP), carregar),
      historico: (idP) => verHistorico('manutencao_plano', idP, dados.find((x) => String(x.id) === idP).atividade),
    });
    await carregar();
    return { recarregar: carregar };
  },
};

// ---------------- Indicadores ----------------
export const manutencaoIndicadores = {
  titulo: 'Indicadores de manutenção', ver: gestaoManutencao, entidades: ['manutencao'],
  async montar(el) {
    const hoje = hojeISO();
    const f = { de: `${Number(hoje.slice(0, 4)) - 1}${hoje.slice(4)}`, ate: hoje };
    const desenhar = async () => {
      const d = await api(`/api/manutencao/indicadores?de=${f.de}&ate=${f.ate}`);
      const v = (x, suf = '') => (x == null ? '—' : `${num(x)}${suf}`);
      el.innerHTML = h`${cabecalho('Indicadores de manutenção', 'Disponibilidade dos equipamentos, tempos, custos e o que mais quebra.',
        h`<a class="btn" href="/api/manutencao/exportar">Excel</a><button class="btn" data-acao="imprimir">PDF</button>`)}
        <div class="filtros"><label>De<input type="date" data-filtro="de" value="${f.de}"></label><label>Até<input type="date" data-filtro="ate" value="${f.ate}"></label></div>
        ${numeros([
          ['Disponibilidade', d.disponibilidade == null ? '—' : `${num(d.disponibilidade)}%`, `${d.disponiveis} de ${d.equipamentos} equipamentos liberados agora`],
          ['MTTR', v(d.mttr_horas, ' h'), 'tempo médio para reparar (corretivas)'],
          ['MTBF', v(d.mtbf_dias, ' dias'), 'tempo médio entre falhas'],
          ['Lead time', v(d.lead_time_dias, ' dias'), 'da solicitação à finalização'],
          ['OMs no período', String(d.oms), `${d.finalizadas} finalizadas`],
          ['Custo no período', moeda(d.custo), 'compras (peças e serviços) e estoque'],
          ['Com terceiros', moeda(d.custo_terceiros), 'serviços contratados pelas OMs'],
          ['Preventiva × corretiva', `${d.preventivas} × ${d.corretivas}`, d.preventivas + d.corretivas ? `${Math.round((d.preventivas / (d.preventivas + d.corretivas)) * 100)}% preventivas` : ''],
          ['Planos preventivos', `${d.planos.EM_DIA} em dia`, `${d.planos.VENCE} vencem em 7 dias · ${d.planos.ATRASADA} atrasados`],
        ])}
        <div class="duas-colunas">
          <section class="bloco"><h2>Por tipo</h2>${barrasSimples(d.por_tipo, (x) => String(x))}</section>
          <section class="bloco"><h2>Abertas agora</h2>${barrasSimples(d.abertas_por_estado, (x) => String(x))}</section>
          <section class="bloco"><h2>Custo por equipamento</h2>${barrasSimples(d.custo_por_equipamento)}</section>
          <section class="bloco"><h2>Os que mais falham (corretivas)</h2>${barrasSimples(d.mais_falham, (x) => `${x} ${x === 1 ? 'falha' : 'falhas'}`)}</section>
        </div>
        <section class="bloco"><h2>Por caminho</h2>${tabela({
          linhas: d.por_caminho,
          vazio: 'Nenhuma OM no período.',
          colunas: [
            { titulo: 'Caminho', valor: (x) => (CAMINHOS[x.caminho] ? selo(CAMINHOS, x.caminho) : h`<span class="selo off">${x.rotulo}</span>`) },
            { titulo: 'OMs', classe: 'num', valor: (x) => h`${x.oms}<span class="sub">${d.oms ? `${Math.round((x.oms / d.oms) * 100)}%` : ''}</span>` },
            { titulo: 'Finalizadas', classe: 'num', valor: (x) => String(x.finalizadas) },
            { titulo: 'Tempo médio', classe: 'num', valor: (x) => v(x.lead_time_dias, ' dias') },
            { titulo: 'Custo', classe: 'num', valor: (x) => moeda(x.custo) },
          ],
        })}</section>
        ${d.terceiros_por_equipamento.length ? h`<section class="bloco"><h2>Gasto com terceiros por equipamento</h2>${barrasSimples(d.terceiros_por_equipamento)}</section>` : ''}`.toString();
      ajustarBarras(el);
    };
    el.addEventListener('change', async (ev) => { if (ev.target.dataset.filtro && ev.target.value) { f[ev.target.dataset.filtro] = ev.target.value; await desenhar(); } });
    aoClicar(el, { imprimir: () => window.print() });
    await desenhar();
    return { recarregar: desenhar };
  },
};

// ---------------- FAQ ----------------
function faqLista(lista, { editar = false } = {}) {
  return h`<div class="faq">${lista.map((f) => h`<details class="faq-item">
    <summary><strong>${f.problema}</strong><span class="sub">${f.equipamento_nome ? `${f.equipamento_nome}${f.equipamento_codigo ? ` · ${f.equipamento_codigo}` : ''}` : f.categoria ? `Categoria ${f.categoria}` : ''}</span></summary>
    ${f.causa ? h`<p><strong>Causa:</strong> ${f.causa}</p>` : ''}
    <p class="texto-livre"><strong>Solução:</strong> ${f.solucao}</p>
    ${(f.anexos || []).length ? h`<div class="galeria">${f.anexos.map((d) => (d.mime.startsWith('image/') ? h`<a href="${fotoUrl(d.id)}" target="_blank" rel="noopener"><img src="${fotoUrl(d.id)}" alt="${d.nome}" loading="lazy"></a>` : h`<a class="anexo-arq" href="${fotoUrl(d.id)}" target="_blank" rel="noopener">${d.nome}</a>`))}</div>` : ''}
    <p class="sub">${f.criado_por_nome ? `Por ${f.criado_por_nome} · ` : ''}${dataCurta(f.atualizado_em)}${f.om_codigo ? ` · a partir da ${f.om_codigo}` : ''}</p>
    ${editar ? acoes([{ acao: 'editar', id: f.id, rotulo: 'Editar' }], [{ acao: 'retirar', id: f.id, rotulo: 'Retirar do FAQ', perigo: true }]) : ''}
  </details>`)}</div>`;
}

async function editarFaq(faq, aoConcluir) {
  const [equipamentos, categorias] = await Promise.all([api('/api/manutencao/equipamentos'), opcoesLista('CATEGORIA')]);
  const novo = !faq.id;
  return dialogoEnvio({
    titulo: novo ? 'Nova pergunta no FAQ' : 'Editar pergunta do FAQ',
    descricao: 'Vale para um equipamento (e os componentes dele) ou para todos de uma categoria.',
    largo: true, botao: 'Salvar',
    corpo: h`<div class="campos">
      ${campoHtml({ nome: 'estoque_id', rotulo: 'Equipamento', tipo: 'select', vazio: 'Todos da categoria', opcoes: equipamentos.map((x) => ({ valor: x.id, rotulo: `${x.nome} · ${x.codigo}` })) }, faq.estoque_id)}
      ${campoHtml({ nome: 'categoria', rotulo: 'Categoria', tipo: 'select', vazio: 'Nenhuma', opcoes: categorias }, faq.categoria)}
      ${campoHtml({ nome: 'problema', rotulo: 'Problema (como as pessoas descrevem)', obrigatorio: true, max: 300, largo: true }, faq.problema)}
      ${campoHtml({ nome: 'causa', rotulo: 'Causa provável', tipo: 'textarea', max: 2000 }, faq.causa)}
      ${campoHtml({ nome: 'solucao', rotulo: 'Solução / o que fazer', tipo: 'textarea', obrigatorio: true, max: 4000 }, faq.solucao)}
      ${campoFotos('Fotos ou arquivos (opcional)')}</div>`,
    validar: (form) => {
      if (!form.elements.estoque_id.value && !form.elements.categoria.value) return 'Escolha o equipamento ou a categoria.';
      if (!form.elements.problema.value.trim() || !form.elements.solucao.value.trim()) return 'Preencha o problema e a solução.';
      return null;
    },
    aoEnviar: async (form, opId) => {
      const anexos = await enviarAnexos(form.elements.anexos);
      const v = (n) => form.elements[n].value;
      const dados = { estoque_id: v('estoque_id'), categoria: v('categoria'), problema: v('problema'), causa: v('causa'), solucao: v('solucao'), anexos, manutencao_id: faq.manutencao_id, versao: faq.versao };
      const r = await api(novo ? '/api/manutencao/faq' : `/api/manutencao/faq/${faq.id}`, { metodo: novo ? 'POST' : 'PUT', opId, dados });
      avisar(novo ? 'Pergunta incluída no FAQ.' : 'Pergunta alterada.');
      await aoConcluir?.(); return r;
    },
  });
}

export const manutencaoFaq = {
  titulo: 'FAQ de manutenção', menu: 'manutencao-faq', entidades: ['manutencao_faq'],
  async montar(el) {
    const p = await papel();
    const edita = p.gestor || p.tecnico;
    let dados = [];
    let busca = '';
    el.innerHTML = h`${cabecalho('FAQ de manutenção', 'Problemas comuns e como resolver. Antes de pedir manutenção, veja se a resposta está aqui.',
      h`${edita ? h`<button class="btn btn-principal" data-acao="novo">Nova pergunta</button>` : ''}<button class="btn" data-acao="solicitar">Solicitar manutenção</button>`)}
      <div class="filtros"><label class="busca-grande">Buscar<input type="search" data-filtro="busca" placeholder="Ex.: bateria não carrega, drone, hélice"></label></div><div data-lista></div>`.toString();
    const desenhar = () => {
      const t = normal(busca);
      const linhas = dados.filter((f) => !t || normal(`${f.problema} ${f.causa} ${f.solucao} ${f.equipamento_nome || ''} ${f.categoria}`).includes(t));
      el.querySelector('[data-lista]').innerHTML = (linhas.length ? faqLista(linhas, { editar: edita }) : h`<p class="vazio">${dados.length ? 'Nada encontrado com essa busca.' : 'O FAQ ainda está vazio. Os técnicos podem transformar uma OM finalizada em pergunta.'}</p>`).toString();
    };
    const carregar = async () => { dados = await api('/api/manutencao/faq'); desenhar(); };
    aoDigitar(el, (_c, v) => { busca = v; desenhar(); });
    aoClicar(el, {
      novo: () => editarFaq({}, carregar),
      solicitar: () => solicitarManutencao(),
      editar: (idF) => editarFaq(dados.find((x) => String(x.id) === idF), carregar),
      retirar: (idF) => {
        const f = dados.find((x) => String(x.id) === idF);
        return confirmar({ titulo: 'Retirar do FAQ', descricao: f.problema, perigo: true, botao: 'Retirar', aoEnviar: async (_m, opId) => { const r = await api(`/api/manutencao/faq/${f.id}`, { metodo: 'PUT', opId, dados: { versao: f.versao, ativo: false } }); avisar('Pergunta retirada.'); await carregar(); return r; } });
      },
    });
    await carregar();
    return { recarregar: carregar };
  },
};

// ---------------- Manual ----------------
export const GUIAS_MANUTENCAO = [
  ['quem', 'Quem faz o quê', [
    'Qualquer funcionário solicita manutenção e acompanha em Minhas › Manutenção.',
    'O gestor de manutenção é o Gerente do centro de custo Manutenção (ou o substituto dele): faz a triagem, escolhe o técnico, cria os planos preventivos e aprova as compras de peças.',
    'Qualquer funcionário pode ser escolhido como técnico de uma OM: atende por Minhas › Manutenção › Que atendo (inicia o serviço, registra o que fez, usa peças do estoque, pede peças para compra, finaliza e pode transformar a OM em FAQ).',
    'Quem está no grupo de técnicos (Compras_Manutencao) vê também, no menu Manutenção, o Painel de ativos, as Ordens de manutenção, o FAQ e este Manual. Calendário, Planos preventivos e Indicadores são do gestor, do Diretor e do ADM.',
    'O Diretor do centro Manutenção vê todas as telas e faz a aprovação comercial das compras de peças, como em qualquer compra.',
  ]],
  ['equipamentos', 'Equipamentos, principal e componentes', [
    'Todo equipamento está no Inventário, marcado como "passível de manutenção". Cada unidade tem o seu QR.',
    'Um componente pode ser ligado ao equipamento principal (ex.: as baterias do drone), na ficha do equipamento › "Equipamento principal". Quem faz isso: o gestor e o Estoque.',
    'Se o componente "impede o uso do principal" e fica em manutenção ou inoperante, o principal aparece como Indisponível, com o motivo. Quando o componente volta, o principal volta sozinho.',
    'Equipamento em manutenção, inoperante ou indisponível não pode ser emprestado no LAVA.',
  ]],
  ['solicitar', 'Como solicitar', [
    'Em Minhas › Solicitações, Minhas › Manutenção ou lendo o QR do equipamento com o celular, use "Solicitar manutenção".',
    'Escolha o equipamento (ou o componente), o tipo, a prioridade, como o problema foi percebido e como o equipamento está agora. Descreva o problema e, se puder, mande fotos.',
    'Emergencial: o gestor recebe o aviso com destaque e um som de alerta.',
    'Antes de pedir, veja o FAQ do equipamento: talvez a solução já esteja lá.',
  ]],
  ['triagem', 'Triagem (gestor)', [
    'Toda solicitação nasce Em análise e aparece em Manutenção › Ordens de manutenção, com o número no menu.',
    'Abra a OM, use "Fazer triagem": confirme o tipo e a prioridade, informe a data prevista e escolha o técnico. A OM passa para Em andamento e o técnico é avisado.',
    'Dá para trocar o técnico ou a prioridade depois, pelo mesmo botão.',
  ]],
  ['execucao', 'Execução (técnico)', [
    'Primeiro passo: "Fazer diagnóstico". Diga o que encontrou e escolha o caminho: resolve sem comprar, resolve mas precisa comprar, ou precisa contratar um terceiro. Dá para trocar o caminho depois ("Trocar caminho"), com o motivo; a troca fica na linha do tempo.',
    '"Iniciar serviço": o equipamento fica Em manutenção até a finalização.',
    '"Registrar serviço": data, horário, causa, o que foi feito e o que foi trocado. Pode haver vários registros (cada ida ao equipamento).',
    '"Peça do estoque": baixa a peça no inventário e lança o valor no custo da OM (centro Manutenção).',
    '"Comprar peça" (caminho "precisa comprar"): abre a Nova solicitação de compra já no centro Manutenção e ligada à OM. A compra segue o fluxo normal (gestor, cotação, gestor, diretor) e a OM fica Aguardando peça. Quando a peça é entregue (depois da inspeção), a OM volta sozinha para Em andamento.',
    '"Contratar serviço" (caminho "contratar terceiro"): abre a Nova solicitação já como serviço, no centro Manutenção. É uma compra como outra qualquer: o gestor aprova (é a concordância com o caminho), Suprimentos cota com os prestadores e contrata. A OM fica Aguardando terceiro.',
    'Quando o terceiro terminar, o técnico usa "Confirmar serviço prestado" na lista de compras da OM: data, o que foi feito e a garantia. O serviço entra nos registros da OM, a compra fica entregue (serviço não entra no estoque) e a OM volta para Em andamento para finalizar.',
    'Se o gestor recusar a compra (ou ela for cancelada), o técnico é avisado e, se nada mais estiver a caminho, a OM volta para Em andamento para ele escolher outro caminho.',
    '"Finalizar": informe como o equipamento ficou (operacional, com restrição, inoperante ou descartado). Quem pediu e o gestor são avisados.',
    'Depois de finalizar, "Transformar em FAQ" guarda a causa e a solução para a próxima vez.',
  ]],
  ['preventivas', 'Preventivas e calendário', [
    'Em Planos preventivos o gestor cria a atividade, a periodicidade (dias, semanas ou meses), o checklist e o responsável.',
    '7 dias antes da próxima data, o sistema abre a OM preventiva sozinho e avisa o gestor (que faz a triagem como de costume).',
    'Ao finalizar a OM preventiva, a próxima data é calculada a partir da data do serviço.',
    'O Calendário mostra as preventivas (com as próximas repetições), as corretivas e as finalizadas do mês.',
  ]],
  ['indicadores', 'Indicadores', [
    'Disponibilidade: equipamentos liberados agora sobre o total.',
    'MTTR: horas médias de serviço nas corretivas finalizadas. MTBF: dias médios entre corretivas do mesmo equipamento. Lead time: dias da solicitação à finalização.',
    'Custo: compras ligadas à OM (peças e serviços de terceiros) e peças tiradas do estoque. "Com terceiros" soma só os serviços contratados.',
    'Por caminho: quantas OMs foram resolvidas sem compra, com compra e com terceiro, o tempo médio até finalizar e o custo de cada caminho.',
    'Exporte para Excel ou imprima em PDF.',
  ]],
];

export const manutencaoManual = {
  titulo: 'Manual da manutenção', menu: 'manutencao-manual', entidades: [],
  async montar(el) {
    el.innerHTML = h`${cabecalho('Manual da manutenção', 'Como pedir, distribuir, executar e acompanhar as manutenções.', h`<a class="btn" href="#/manual">Manual do sistema inteiro</a><button class="btn" data-imprimir>Imprimir</button>`)}
      <div class="filtros"><label>Buscar no manual<input type="search" data-busca placeholder="Ex.: peça, preventiva, triagem"></label></div>
      <div class="manual-indice">${GUIAS_MANUTENCAO.map(([idG, t]) => h`<a href="#manual-${idG}" data-secao="${idG}">${t}</a>`)}</div>
      <div class="fluxo-manutencao" aria-label="Fluxo da manutenção">${['Solicitação', 'Triagem do gestor', 'Diagnóstico e caminho', 'Execução, compra ou terceiro', 'Finalizada', 'FAQ'].map((t, i) => h`<span style="--i:${i}">${t}</span>`)}</div>
      <div class="manual">${GUIAS_MANUTENCAO.map(([idG, t, textos]) => h`<section class="bloco" id="manual-${idG}"><h2>${t}</h2><ol>${textos.map((x) => h`<li>${x}</li>`)}</ol></section>`)}</div>
      <p data-vazio hidden>Nenhum tópico encontrado.</p>`.toString();
    el.querySelector('[data-busca]').addEventListener('input', (ev) => {
      let n = 0; el.querySelectorAll('.manual section').forEach((s) => { s.hidden = !normal(s.textContent).includes(normal(ev.target.value)); if (!s.hidden) n++; });
      el.querySelector('[data-vazio]').hidden = n > 0;
    });
    el.querySelector('[data-imprimir]').addEventListener('click', () => window.print());
    el.querySelector('.manual-indice').addEventListener('click', (ev) => { const a = ev.target.closest('[data-secao]'); if (a) { ev.preventDefault(); const s = el.querySelector(`#manual-${a.dataset.secao}`); s.hidden = false; s.scrollIntoView({ block: 'start', behavior: 'smooth' }); } });
  },
};

