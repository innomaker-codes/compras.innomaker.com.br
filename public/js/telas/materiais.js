// Lista de Materiais: projetos e a página de cada projeto (previstos, não previstos, pedidos, revisões e resumo).
import {
  api, h, avisar, formulario, dialogoEnvio, painel, verHistorico, tabela, acoes, aoClicar, aoDigitar, cabecalho, abas,
  numeros, moeda, num, dataBR, dataHora, normal, selo, situacaoItem, selecionados, opcoesLista, mudarSituacao, confirmar,
  ESTADOS_ITEM, hojeISO, codigoPequeno, tituloPedido, seguro, estado, pode, abasProjeto,
} from '../ui.js';
import { barrasComparadas, barrasSimples, curvaS, curvaVoucher, ajustarBarras, mesBR } from '../graficos.js';
import { lerPlanilha } from '../planilha.js';

const SIT_LISTA = {
  ABERTA: ['Lista prevista em edição', 'off'],
  EM_APROVACAO: ['Lista prevista em aprovação', 'alerta'],
  APROVADA: ['Lista prevista aprovada', ''],
};
const SIT_FECH = {
  AGUARDANDO_GERENTE: ['Com o Gerente', 'alerta'], AGUARDANDO_DIRETOR: ['Com o Diretor', 'alerta'], APROVADO: ['Aprovada', ''],
  RECUSADO: ['Recusada', 'perigo'], CANCELADO: ['Cancelada', 'off'],
};
const sitLista = (estadoFech) => {
  if (!estadoFech) return 'ABERTA';
  return estadoFech === 'APROVADO' ? 'APROVADA' : 'EM_APROVACAO';
};
const PRIORIDADE = { ALTA: ['Alta', 'perigo'], MEDIA: ['Média', 'off'], BAIXA: ['Baixa', 'off'] };
const rev = (n) => `V${String(n).padStart(2, '0')}`;

// =====================================================================
// Engenharia › Projetos (decisão de 09/12/2026): entra pelo nome do projeto e, dentro dele, abre a Lista de
// compras ou o Cronograma. Junta os projetos da lista (grupo do projeto, Gerente, Diretor) e os dos
// cronogramas (também a Engenharia). Os endereços antigos (Serviços, Cronogramas) levam para cá.
export const projetos = {
  titulo: 'Projetos',
  entidades: ['material', 'fechamento', 'centro_custo', 'compra', 'reembolso', 'estoque', 'voucher', 'cronograma'],
  async montar(el) {
    const f = { busca: '', situacao: 'ativos' };
    let dados = [];
    el.innerHTML = h`
      ${cabecalho('Projetos', 'Clique no nome do projeto para abrir a Lista de compras e o Cronograma. Aparecem os projetos em que você está (grupo do projeto no login da Innomaker, Gerente ou Diretor); quem cuida do projeto vê também o orçado e o realizado.')}
      <div data-abas-servicos></div>
      <div data-kpis></div>
      <div class="filtros">
        <label>Buscar<input type="search" data-filtro="busca" placeholder="Código, nome ou pessoa"></label>
        <label>Situação<select data-filtro="situacao"><option value="ativos">Projetos ativos</option><option value="todos">Todos</option></select></label>
      </div>
      <div data-lista></div>`.toString();
    const desenhar = () => {
      const b = normal(f.busca);
      const linhas = dados.filter((p) => (f.situacao === 'todos' || p.ativo)
        && (!b || normal(`${p.codigo} ${p.nome} ${p.gerente_nome} ${p.diretor_nome}`).includes(b)));
      const ativos = dados.filter((p) => p.ativo);
      // Números só para quem pode ver (o servidor manda os valores vazios para os demais).
      const veNumeros = dados.some((p) => p.realizado != null);
      // Planejado = previsto (orçado aprovado ou, sem aprovação, a lista em edição) + não previsto.
      const planejado = (p) => (p.fechamento_estado === 'APROVADO' ? Number(p.orcado || 0) : Number(p.previsto || 0)) + Number(p.nao_previsto || 0);
      el.querySelector('[data-kpis]').innerHTML = numeros([
        ['Projetos ativos', String(ativos.length)],
        veNumeros && ['Previsto + não previsto', moeda(ativos.reduce((s, p) => s + planejado(p), 0)), 'orçado aprovado (ou lista em edição) + não previsto'],
        veNumeros && ['Realizado', moeda(ativos.reduce((s, p) => s + Number(p.realizado || 0), 0))],
        ['Listas em aprovação', String(ativos.filter((p) => !p.tem_voucher && sitLista(p.fechamento_estado) === 'EM_APROVACAO').length)],
      ]).toString();
      const colNumeros = (c) => (veNumeros ? c : null);
      el.querySelector('[data-lista]').innerHTML = tabela({
        linhas,
        vazio: 'Nenhum projeto com esses filtros.',
        classeLinha: (p) => (p.ativo ? 'clicavel' : 'inativo clicavel'),
        colunas: [
          { titulo: 'Projeto', ordem: (p) => p.codigo || p.nome, valor: (p) => h`<a href="#/${p.so_cronograma ? 'cronograma' : 'projeto'}?id=${p.id}" class="forte">${p.nome}</a><span class="sub">${[p.codigo, p.departamento_voucher ? 'Departamento com voucher' : p.so_cronograma ? '' : `${p.materiais} materiais`].filter(Boolean).join(' · ')}</span>` },
          { titulo: 'Pessoas', valor: (p) => h`Gerente: ${p.gerente_nome || '—'}<span class="sub">Diretor: ${p.diretor_nome || '—'}</span>` },
          { titulo: 'Lista prevista', ordem: (p) => (p.tem_voucher ? 'VOUCHER' : p.fechamento_estado || ''), valor: (p) => (p.so_cronograma ? '—' : p.tem_voucher ? h`<span class="selo azul">Voucher</span><span class="sub">sem lista prevista</span>` : h`${selo(SIT_LISTA, sitLista(p.fechamento_estado))}${p.revisao ? h`<span class="sub">${rev(p.revisao)}</span>` : ''}`) },
          { titulo: 'Cronograma', ordem: (p) => p.crono?.progresso ?? -1, valor: (p) => (!p.crono ? '—' : p.crono.tarefas
            ? h`<div class="barra-progresso" role="img" aria-label="${p.crono.progresso}% feito"><i style="width:${p.crono.progresso}%"></i></div><span class="sub">${p.crono.progresso}% · ${p.crono.feitas} de ${p.crono.tarefas} tarefas${p.crono.fim ? ` · fim ${dataBR(p.crono.fim)}` : ''}</span>${p.crono.atrasadas ? h`<span class="selo vermelho">${p.crono.atrasadas} atrasada${p.crono.atrasadas === 1 ? '' : 's'}</span>` : ''}`
            : h`<span class="sub">Sem cronograma ainda</span>`) },
          colNumeros({ titulo: 'Previsto', classe: 'num', ordem: (p) => Number(p.orcado || 0), valor: (p) => (p.realizado == null ? '—' : p.tem_voucher ? h`—<span class="sub">projeto com voucher</span>` : p.fechamento_estado === 'APROVADO' ? moeda(p.orcado) : h`${moeda(p.previsto)}<span class="sub">${p.fechamento_estado ? 'em aprovação' : 'em edição'}</span>`) }),
          colNumeros({ titulo: 'Não previsto', classe: 'num', ordem: (p) => Number(p.nao_previsto || 0), valor: (p) => (p.realizado == null ? '—' : moeda(p.nao_previsto)) }),
          colNumeros({ titulo: 'Realizado', classe: 'num', ordem: (p) => Number(p.realizado || 0), valor: (p) => {
            if (p.realizado == null) return '—';
            const pct = planejado(p) > 0 ? Math.round((Number(p.realizado) / planejado(p)) * 100) : null;
            return h`${moeda(p.realizado)}${pct != null ? h`<span class="sub ${pct > 100 ? 'texto-perigo' : ''}">${pct}% do previsto + não previsto</span>` : ''}${p.teto != null ? h`<span class="sub ${passouTeto(p.teto, p.realizado) ? 'texto-perigo' : ''}">teto ${moeda(p.teto)}${passouTeto(p.teto, p.realizado) ? ' · passou' : ''}</span>` : ''}`;
          } }),
        ].filter(Boolean),
      }).toString();
    };
    const carregar = async () => {
      // Lista de compras e cronogramas: um projeto só aparece uma vez; o que só tem cronograma abre direto nele.
      const [lista, cronos] = await Promise.all([api('/api/projetos'), api('/api/eng/projetos').catch(() => [])]);
      const porId = new Map(cronos.map((c) => [c.id, c]));
      dados = [
        ...lista.map((p) => ({ ...p, crono: porId.get(p.id) || null })),
        ...cronos.filter((c) => !lista.some((p) => p.id === c.id)).map((c) => ({ ...c, crono: c, so_cronograma: true, materiais: 0 })),
      ];
      el.querySelector('[data-abas-servicos]').innerHTML = podeDashboard(dados.some((p) => p.realizado != null)) ? abasServicos('projetos').toString() : '';
      desenhar();
    };
    aoDigitar(el, (c, v) => { f[c] = v; desenhar(); });
    // A linha inteira abre o projeto.
    el.addEventListener('click', (ev) => {
      const tr = ev.target.closest('tr.clicavel');
      if (tr && !ev.target.closest('a,button,summary,details,input,select,label')) tr.querySelector('a')?.click();
    });
    await carregar();
    return { recarregar: carregar };
  },
};

// ---------------- Teto de gastos ----------------
// Não bloqueia: passar do teto só gera alerta (Gerente, Diretor e ADM são avisados pelo servidor).
const passouTeto = (teto, realizado) => teto != null && realizado != null && Number(realizado) > Number(teto) + 0.009;
const avisoTeto = (teto, realizado) => (passouTeto(teto, realizado)
  ? h`<div class="nota nota-alerta"><strong>Os gastos passaram do teto de ${moeda(teto)} em ${moeda(Number(realizado) - Number(teto))}.</strong> O sistema não bloqueia novas compras; Gerente, Diretor e ADM foram avisados.</div>`
  : '');
const editarTeto = (p, aoConcluir) => formulario({
  titulo: `Teto de gastos: ${p.nome}`,
  descricao: 'Limite de gasto do projeto (compras, reembolsos e material do estoque). Não bloqueia nada: se o realizado passar do teto, Gerente, Diretor e ADM recebem um alerta. Deixe em branco para tirar o teto.',
  campos: [{ nome: 'valor', rotulo: 'Teto de gastos (R$)', tipo: 'moeda', max: 20 }],
  valores: { valor: p.teto ?? '' },
  pedirMotivo: true,
  botao: 'Salvar teto',
  aoEnviar: async (d, opId) => {
    const r = await api(`/api/projetos/${p.id}/teto`, { metodo: 'PUT', opId, dados: d });
    avisar(r.teto == null ? 'Teto de gastos retirado.' : `Teto de gastos: ${moeda(r.teto)}.`);
    await aoConcluir();
    return r;
  },
});

// =====================================================================
// ---------------- Análise e gráficos do projeto (aba do projeto e Dashboard de Serviços) ----------------
// Previsto = lista prevista (o orçado aprovado, se houver); não previsto = lista não prevista
// (valores estimados). Realizado = tudo o que foi gasto: compras (da lista e fora dela),
// reembolsos pagos e material do estoque. A diferença entre os dois é explicada item a item.
const pagoItem = (m) => (m.compra_situacao && m.compra_situacao !== 'CANCELADO' ? Number(m.compra_valor || 0) : 0);
function analisarProjeto(p, lista, resumo) {
  const pago = pagoItem;
  const ativos = lista.filter((m) => m.ativo);
  const soma = (l, fn) => l.reduce((s, m) => s + Number(fn(m) || 0), 0);
  const prev = ativos.filter((m) => m.lista === 'PREVISTA');
  const nao = ativos.filter((m) => m.lista === 'NAO_PREVISTA');
  const listaPrev = soma(prev, (m) => m.total);
  const aprovado = p.fechamento_vigente?.estado === 'APROVADO' ? Number(p.fechamento_vigente.total) : null;
  const previsto = aprovado ?? listaPrev;
  const naoPrev = soma(nao, (m) => m.total);
  const semPreco = ativos.filter((m) => !(Number(m.total) > 0) && pago(m) > 0);
  const acima = soma(ativos.filter((m) => Number(m.total) > 0), (m) => Math.max(0, pago(m) - Number(m.total)));
  const origem = (o) => Number(resumo?.por_origem.find((x) => x.origem === o)?.valor || 0);
  const fora = resumo ? {
    compras: Number(resumo.compras?.fora_da_lista || 0), itens: resumo.compras?.itens_fora_da_lista || 0,
    reembolsos: origem('REEMBOLSO'), estoque: origem('ESTOQUE'),
  } : null;
  const realizado = resumo ? resumo.por_origem.reduce((s, o) => s + Number(o.valor), 0) : null;
  return {
    ativos, prev, nao, listaPrev, aprovado, previsto, naoPrev, planejado: previsto + naoPrev,
    pagoPrev: soma(prev, pago), pagoNao: soma(nao, pago), totalPago: soma(ativos, pago),
    semPreco, pagoSemPreco: soma(semPreco, pago), acima, fora, realizado,
  };
}
// Por que o realizado passou do planejado (previsto + não previsto).
function motivosProjeto(a) {
  const l = [];
  if (!a.aprovado && !(a.listaPrev > 0)) l.push('a lista prevista está vazia ou sem preços (conta como R$ 0)');
  if (a.semPreco.length) l.push(`${a.semPreco.length} ${a.semPreco.length === 1 ? 'item foi comprado' : 'itens foram comprados'} sem preço estimado na lista: ${moeda(a.pagoSemPreco)} pagos que não estavam no planejado`);
  if (a.acima > 0.009) l.push(`${moeda(a.acima)} pagos acima do preço estimado nos itens da lista`);
  if (a.fora?.compras > 0.009) l.push(`${moeda(a.fora.compras)} em compras fora da lista (${a.fora.itens} ${a.fora.itens === 1 ? 'item' : 'itens'} pedidos sem material da lista)`);
  if (a.fora?.reembolsos > 0.009) l.push(`${moeda(a.fora.reembolsos)} em reembolsos pagos`);
  if (a.fora?.estoque > 0.009) l.push(`${moeda(a.fora.estoque)} em material tirado do estoque`);
  return l;
}
// Os quatro números do projeto e, se o realizado passou do planejado, o porquê.
function numerosProjeto(p, a, linkGeral = true) {
  const teto = p.teto != null ? ['Teto de gastos', moeda(p.teto), a.realizado == null ? '' : passouTeto(p.teto, a.realizado) ? `${moeda(a.realizado - p.teto)} acima do teto` : `${moeda(p.teto - a.realizado)} até o teto`] : null;
  const alertaTeto = avisoTeto(p.teto, a.realizado);
  // Projeto com voucher: sem lista prevista; o saldo que importa é o do voucher (bloco Voucher).
  if (p.tem_voucher) {
    return h`${alertaTeto}${numeros([
      ['Realizado', a.realizado == null ? '…' : moeda(a.realizado), a.fora ? `compras ${moeda(a.totalPago + a.fora.compras)} · reembolsos ${moeda(a.fora.reembolsos)} · estoque ${moeda(a.fora.estoque)}` : 'compras, reembolsos e estoque'],
      teto,
    ])}`;
  }
  const saldo = a.realizado == null ? null : a.planejado - a.realizado;
  return h`${alertaTeto}${numeros([
    ['Previsto', moeda(a.previsto), a.aprovado != null ? `orçado aprovado · ${rev(p.fechamento_vigente.revisao)}` : 'lista prevista em edição, sem aprovação'],
    ['Não previsto', moeda(a.naoPrev), `${a.nao.length} ${a.nao.length === 1 ? 'item' : 'itens'} · valor estimado`],
    ['Realizado', a.realizado == null ? '…' : moeda(a.realizado), a.fora ? `compras ${moeda(a.totalPago + a.fora.compras)} · reembolsos ${moeda(a.fora.reembolsos)} · estoque ${moeda(a.fora.estoque)}` : 'compras, reembolsos e estoque'],
    ['Saldo', saldo == null ? '—' : moeda(saldo), saldo != null && saldo < 0 ? 'acima do previsto + não previsto' : 'previsto + não previsto − realizado'],
    teto,
  ])}
  ${saldo != null && saldo < -0.009 ? h`<div class="nota nota-alerta"><strong>O realizado passou o planejado em ${moeda(-saldo)}.</strong> Por quê:
    <ul class="lista-simples">${motivosProjeto(a).map((m) => h`<li>${m}</li>`)}</ul>
    ${linkGeral ? h`Veja tudo na aba <button type="button" class="link" data-acao="aba" data-id="geral">Geral</button>.` : ''}</div>` : ''}`;
}

// Situação de cada material, em poucas etapas (para a aba Geral e o gráfico do Dashboard).
const etapaItem = (m) => {
  if (!m.item_id) return 'Não pedido';
  if (m.compra_situacao === 'ENTREGUE') return 'Entregue';
  if (m.compra_situacao && m.compra_situacao !== 'CANCELADO') return 'Comprado, a caminho';
  if (['RECUSADO', 'CANCELADO'].includes(m.item_estado)) return 'Recusado ou cancelado';
  if (m.item_estado === 'APROVADO') return 'Aprovado para compra';
  if (['NAO_ENVIADO', 'NOVA_COTACAO'].includes(m.item_estado)) return 'Em cotação';
  if (['RASCUNHO', 'CORRECAO_SOLICITACAO'].includes(m.item_estado)) return 'Com o solicitante';
  return 'Em aprovação';
};
const ETAPAS = ['Não pedido', 'Com o solicitante', 'Em aprovação', 'Em cotação', 'Aprovado para compra', 'Comprado, a caminho', 'Entregue', 'Recusado ou cancelado'];

// Gráficos do projeto. passa/filtrado/categoria: o filtro da página do projeto (os gastos fora da
// lista, a curva S e o realizado por origem são sempre do projeto inteiro).
function graficosProjeto({ p, mats, resumo, passa = () => true, filtrado = false, categoria = '' }) {
  const a = analisarProjeto(p, mats.filter(passa), resumo);
  const total = analisarProjeto(p, mats, resumo);
  const foraTotal = total.fora.compras + total.fora.reembolsos + total.fora.estoque;
  // Previsto (estimado) x realizado por categoria: o previsto vem das listas; o realizado, de tudo.
  const cats = new Map();
  for (const m of a.ativos) {
    const x = cats.get(m.categoria) || { rotulo: m.categoria || 'Sem categoria', orcado: 0, realizado: 0 };
    x.orcado += Number(m.total);
    cats.set(m.categoria, x);
  }
  resumo.por_categoria.filter((c) => !categoria || c.categoria === categoria).forEach((c) => {
    const x = cats.get(c.categoria) || { rotulo: c.categoria || 'Sem categoria', orcado: 0, realizado: 0 };
    x.realizado = Number(c.valor);
    cats.set(c.categoria, x);
  });
  const etapas = ETAPAS.map((e) => ({ rotulo: e, valor: a.ativos.filter((m) => etapaItem(m) === e).length })).filter((x) => x.valor);
  const maiores = a.ativos.filter((m) => pagoItem(m) > 0).sort((x, y) => pagoItem(y) - pagoItem(x)).slice(0, 10).map((m) => ({ rotulo: m.nome, valor: pagoItem(m) }));
  const ORIGENS = { PREVISTO: 'Itens previstos', PREVISTO_ACIMA: 'Previstos acima do aprovado', NAO_PREVISTO: 'Itens não previstos', AREA: 'Itens de área', REEMBOLSO: 'Reembolsos', ESTOQUE: 'Material do estoque' };
  return h`${filtrado ? h`<p class="nota">Filtro ativo: valem para os materiais filtrados os gráficos por lista, categoria, situação e maiores compras. A curva S e o realizado por origem são do projeto inteiro.</p>` : ''}
    <div class="grade-2">
      <section class="bloco"><h2>Previsto x realizado por lista</h2>${barrasComparadas([
        ...(p.tem_voucher && !a.prev.length ? [] : [{ rotulo: 'Lista prevista', orcado: a.listaPrev, realizado: a.pagoPrev }]),
        ...(p.tem_voucher && !a.nao.length ? [] : [{ rotulo: 'Lista não prevista', orcado: a.naoPrev, realizado: a.pagoNao }]),
        ...(filtrado ? [] : [{ rotulo: p.tem_voucher ? 'Compras por solicitação' : 'Fora da lista', orcado: 0, realizado: foraTotal }]),
      ], ['Previsto', 'Realizado'])}</section>
      <section class="bloco"><h2>Previsto x realizado por categoria</h2>${barrasComparadas([...cats.values()].sort((x, y) => (y.orcado + y.realizado) - (x.orcado + x.realizado)), ['Previsto', 'Realizado'])}</section>
      <section class="bloco"><h2>Curva S</h2>${resumo.voucher ? curvaS(resumo.por_mes, resumo.voucher.disponivel || null, 'Voucher disponível hoje') : curvaS(resumo.por_mes, total.planejado || null, 'Previsto + não previsto')}</section>
      <section class="bloco"><h2>Realizado por origem</h2>${barrasSimples(resumo.por_origem.map((o) => ({ rotulo: ORIGENS[o.origem] || o.origem || 'Sem origem', valor: Number(o.valor) })).sort((x, y) => y.valor - x.valor))}</section>
      <section class="bloco"><h2>Situação dos materiais</h2>${barrasSimples(etapas, (n) => `${n} ${n === 1 ? 'item' : 'itens'}`)}</section>
      <section class="bloco"><h2>Maiores compras</h2>${barrasSimples(maiores)}</section>
    </div>`;
}

// Abas de Serviços: Projetos e Dashboard. O Dashboard é do Gerente e do Diretor (dos seus projetos),
// do Financeiro e do ADM; o servidor confere o acesso de novo.
const podeDashboard = (veNumeros = false) => Boolean(estado.usuario?.adm || pode('financeiro') || veNumeros);
const abasServicos = (atual) => h`<nav class="abas" aria-label="Serviços">
  <a href="#/projetos" aria-current="${atual === 'projetos' ? 'page' : 'false'}">Projetos</a>
  <a href="#/dashboard" aria-current="${atual === 'dashboard' ? 'page' : 'false'}">Dashboard</a></nav>`;

// Dashboard (dentro de Serviços): um cartão por projeto; o cartão abre os números e os gráficos do projeto.
export const dashboard = {
  titulo: 'Dashboard',
  menu: 'projetos',
  entidades: ['material', 'fechamento', 'compra', 'centro_custo', 'reembolso', 'estoque', 'voucher'],
  async montar(el, params) {
    const id = params?.get('id');
    if (id) return montarDashboardProjeto(el, id, params.get('de'));
    let dados = [];
    const f = { busca: '', voucher: '' };
    el.innerHTML = h`${cabecalho('Serviços', 'Dashboard: escolha o projeto para ver os números e os gráficos.')}
      ${abasServicos('dashboard')}
      <div class="filtros"><label>Buscar<input type="search" data-filtro="busca" placeholder="Nome do projeto ou gerente"></label>
        <label data-filtro-voucher hidden>Voucher<select data-filtro="voucher"><option value="">Todos os projetos</option><option value="com">Só com voucher</option></select></label></div>
      <div data-cartoes></div>`.toString();
    const desenhar = () => {
      const b = normal(f.busca);
      el.querySelector('[data-filtro-voucher]').hidden = !dados.some((p) => p.voucher);
      const lista = dados.filter((p) => (!b || normal(`${p.nome} ${p.codigo} ${p.gerente_nome || ''}`).includes(b)) && (f.voucher !== 'com' || p.voucher));
      el.querySelector('[data-cartoes]').innerHTML = (lista.length ? h`<div class="cartoes-projeto">${lista.map((p) => {
        const previsto = p.orcado != null && p.fechamento_estado === 'APROVADO' ? Number(p.orcado) : Number(p.previsto || 0);
        const planejado = previsto + Number(p.nao_previsto || 0);
        const realizado = Number(p.realizado || 0);
        const pct = planejado > 0 ? Math.round((realizado / planejado) * 100) : null;
        const acima = realizado > planejado + 0.009;
        return h`<a class="cartao-projeto" href="#/dashboard?id=${p.id}">
          <strong>${p.nome}${p.voucher ? h` <span class="selo azul">Voucher</span>` : ''}${passouTeto(p.teto, p.realizado) ? h` <span class="selo perigo">Passou do teto</span>` : ''}</strong>
          <span class="sub">Gerente: ${p.gerente_nome || '—'}</span>
          ${p.voucher ? h`<span class="cartao-valores"><span>Realizado <b>${moeda(realizado)}</b></span><span>Voucher disponível <b>${moeda(p.voucher.disponivel)}</b></span></span>
          ${cartaoVoucher(p.voucher)}` : h`<span class="cartao-valores"><span>Realizado <b>${moeda(realizado)}</b></span><span>Planejado <b>${moeda(planejado)}</b></span></span>
          <span class="cartao-pista"><i class="${acima ? 'acima' : ''}" data-w="${Math.min(100, pct ?? (realizado > 0 ? 100 : 0))}"></i></span>
          <span class="sub ${acima ? 'texto-perigo' : ''}">${pct == null ? (realizado > 0 ? 'Gasto sem nada previsto nas listas' : 'Sem valores ainda') : `${pct}% do previsto + não previsto`}</span>`}
          ${p.teto != null ? h`<span class="sub ${passouTeto(p.teto, p.realizado) ? 'texto-perigo' : ''}">Teto de gastos ${moeda(p.teto)}${passouTeto(p.teto, p.realizado) ? ` · ${moeda(Number(p.realizado) - Number(p.teto))} acima` : ''}</span>` : ''}
          ${codigoPequeno(p.codigo)}
        </a>`;
      })}</div>` : h`<div class="vazio-grande">${dados.length ? 'Nenhum projeto com essa busca.' : 'Nenhum projeto para você aqui. O dashboard mostra os projetos ativos ao Gerente e ao Diretor de cada um, ao Financeiro e ao ADM.'}</div>`).toString();
      ajustarBarras(el);
    };
    aoDigitar(el, (c, v) => { f[c] = v; desenhar(); });
    const carregar = async () => { dados = await api('/api/dashboard/projetos'); desenhar(); };
    await carregar();
    return { recarregar: carregar };
  },
};

// ---------------- Voucher no Dashboard ----------------
// Saldo = saldo inicial + créditos mensais acumulados − gastos desde o início do voucher.
const cartaoVoucher = (v) => {
  const negativo = v.saldo < -0.009;
  const uso = v.disponivel > 0 ? Math.round((v.gasto / v.disponivel) * 100) : (v.gasto > 0 ? 100 : 0);
  return h`<span class="cartao-voucher">
    <span class="cartao-linha"><span>Saldo do voucher</span><b class="${negativo ? 'texto-perigo' : ''}">${moeda(v.saldo)}</b></span>
    <span class="cartao-pista voucher"><i class="${negativo ? 'acima' : ''}" data-w="${Math.min(100, uso)}"></i></span>
    <span class="sub ${negativo ? 'texto-perigo' : ''}">${uso}% de ${moeda(v.disponivel)} usado · crédito ${moeda(v.credito_atual)}/mês</span>
  </span>`;
};

const textoPrevisao = (v) => {
  const pv = v.previsao;
  const ritmo = pv.media != null ? ` Ritmo: ${moeda(pv.media)}/mês de gasto (média dos últimos ${pv.base === 1 ? 'mês fechado' : `${pv.base} meses fechados`}) contra ${moeda(v.credito_atual)}/mês de crédito.` : '';
  if (pv.tipo === 'NEGATIVO') return h`<div class="nota nota-alerta"><strong>O voucher está negativo em ${moeda(-v.saldo)}.</strong> Os gastos passaram o que entrou desde ${dataBR(v.inicio)}.</div>`;
  if (pv.tipo === 'SEM_HISTORICO') return h`<p class="nota">A previsão aparece depois do primeiro mês fechado do voucher.</p>`;
  if (pv.tipo === 'COBRE') return h`<p class="nota"><strong>O crédito mensal cobre o ritmo atual:</strong> o saldo não deve acabar.${ritmo}</p>`;
  return h`<div class="nota ${pv.meses <= 2 ? 'nota-alerta' : ''}"><strong>No ritmo atual, o saldo acaba em ${mesBR(pv.mes)}${pv.meses === 0 ? ' (ainda este mês)' : ` (em ${pv.meses} ${pv.meses === 1 ? 'mês' : 'meses'})`}.</strong>${ritmo}</div>`;
};

function blocoVoucher(v) {
  return h`<section class="bloco"><h2>Voucher</h2>
    <p class="sub">Desde ${dataBR(v.inicio)}: saldo inicial de ${moeda(v.saldo_inicial)} + créditos mensais − gastos do projeto a partir dessa data. Por isso o gasto aqui pode ser menor que o Realizado acima, que conta o projeto inteiro.</p>
    ${numeros([
      ['Disponível até hoje', moeda(v.disponivel), `saldo inicial ${moeda(v.saldo_inicial)} + créditos ${moeda(v.creditos)}`],
      ['Gasto', moeda(v.gasto), v.gasto_sem_data > 0.009 ? `inclui ${moeda(v.gasto_sem_data)} sem data (histórico)` : 'desde o início do voucher'],
      ['Saldo', moeda(v.saldo), v.saldo < -0.009 ? 'gastos acima do disponível' : 'disponível − gasto'],
      ['Crédito mensal', moeda(v.credito_atual), 'vigência atual'],
    ])}
    ${textoPrevisao(v)}
    ${curvaVoucher(v)}</section>`;
}

// Dashboard de um projeto: os quatro números (e o porquê, se o realizado passou o planejado) e os gráficos.
// Dashboard de uma área (centro de custo que não é projeto): não tem lista, voucher nem teto, só o gasto.
function dashboardArea(resumo) {
  const origem = (o) => Number(resumo.por_origem.find((x) => x.origem === o)?.valor || 0);
  const total = resumo.por_origem.reduce((s, o) => s + Number(o.valor), 0);
  const ORIGENS = { AREA: 'Compras', NAO_PREVISTO: 'Compras', PREVISTO: 'Compras', PREVISTO_ACIMA: 'Compras', REEMBOLSO: 'Reembolsos', ESTOQUE: 'Material do estoque' };
  const porOrigem = new Map();
  resumo.por_origem.forEach((o) => { const k = ORIGENS[o.origem] || o.origem || 'Sem origem'; porOrigem.set(k, (porOrigem.get(k) || 0) + Number(o.valor)); });
  return h`${numeros([
    ['Gasto (realizado)', moeda(total), 'compras, reembolsos e material do estoque'],
    ['Compras', moeda(total - origem('REEMBOLSO') - origem('ESTOQUE'))],
    ['Reembolsos', moeda(origem('REEMBOLSO'))],
    ['Material do estoque', moeda(origem('ESTOQUE'))],
  ])}
    <div class="grade-2">
      <section class="bloco"><h2>Gasto por categoria</h2>${barrasSimples(resumo.por_categoria.map((c) => ({ rotulo: c.categoria || 'Sem categoria', valor: Number(c.valor) })))}</section>
      <section class="bloco"><h2>Gasto por origem</h2>${barrasSimples([...porOrigem].map(([rotulo, valor]) => ({ rotulo, valor })).sort((x, y) => y.valor - x.valor))}</section>
      <section class="bloco"><h2>Gasto acumulado mês a mês</h2>${curvaS(resumo.por_mes, null)}</section>
    </div>`;
}

async function montarDashboardProjeto(el, id, de = '') {
  let p;
  const carregar = async () => {
    const r = await api(`/api/dashboard/projetos/${id}`);
    p = r.projeto;
    const { materiais, resumo, voucher } = r;
    document.title = `${p.nome} · Dashboard · Innomaker`;
    const a = analisarProjeto(p, materiais, resumo);
    const area = p.tipo === 'AREA';
    el.innerHTML = h`${de === 'centros' ? h`<a class="voltar" href="#/centros-gastos">Voltar aos centros de custo</a>` : h`<a class="voltar" href="#/dashboard">Voltar ao dashboard</a>`}
      ${cabecalho(p.nome, h`${area ? 'Área · Gestor' : 'Gerente'}: ${p.gerente_nome || '—'}${p.codigo ? codigoPequeno(p.codigo) : ''}`,
        h`${p.pode_teto ? h`<button class="btn" data-acao="teto">Teto de gastos</button>` : ''}${p.abre_projeto ? h`<a class="btn" href="#/projeto?id=${p.id}&aba=geral">Abrir o projeto</a>` : ''}`)}
      ${area ? dashboardArea(resumo) : h`${numerosProjeto(p, a, false)}
      ${voucher ? blocoVoucher(voucher) : ''}
      ${graficosProjeto({ p, mats: materiais, resumo })}`}`.toString();
    ajustarBarras(el);
  };
  aoClicar(el, { teto: () => editarTeto(p, carregar) });
  await carregar();
  return { recarregar: carregar };
}

export const projeto = {
  titulo: 'Projeto',
  menu: 'projetos',
  entidades: ['material', 'fechamento', 'pedido', 'compra', 'centro_custo', 'reembolso', 'estoque', 'cotacao_lista', 'voucher'],
  async montar(el, params) {
    const centroId = params.get('id');
    // Cotações da lista pedidas a Suprimentos (só Gerente, Diretor e ADM veem).
    let cotacoes = { pedidos: [], ultimas: [], em_cotacao: [] };
    const ultimaCotacao = (m) => cotacoes.ultimas.find((u) => u.material_id === m.id);
    let aba = params.get('aba') || 'PREVISTA';
    const f = { busca: '', categoria: '', subproduto: '' };
    let p;
    let mats = [];
    let pedidos = [];
    let resumo = null;
    let erroResumo = '';
    let destacado = false;

    const pago = pagoItem;
    const analisar = (lista = mats) => analisarProjeto(p, lista, resumo);

    const desenharTopo = () => {
      const sit = p.situacao_lista;
      el.querySelector('[data-topo]').innerHTML = h`
        ${cabecalho(p.nome, h`${p.tem_voucher ? h`<span class="selo azul">Projeto com voucher</span>` : selo(SIT_LISTA, sit)} Gerente: ${p.gerente_nome || '—'} · Diretor: ${p.diretor_nome || '—'}${codigoPequeno(p.codigo)}`,
          h`${p.ativo && !p.tem_voucher && mexeNaLista() ? h`<button class="btn" data-acao="pedirCotacao">${p.funcionario ? 'Pedir cotação' : 'Pedir cotação a Suprimentos'}</button>` : ''}
            ${p.pode_editar && p.ve_numeros && sit === 'ABERTA' && !p.tem_voucher ? h`<button class="btn" data-acao="fechar">Fechar lista prevista</button>` : ''}
            ${p.pode_teto ? h`<button class="btn" data-acao="teto">Teto de gastos</button>` : ''}
            ${p.aceita_compras === false ? h`<span class="selo off" title="O ADM marcou que este centro não recebe compras">Não recebe compras</span>`
              : p.tem_voucher && p.ativo && pode('solicitacao') ? h`<a class="btn btn-principal" href="#/solicitar?centro=${p.id}">Solicitar compra</a>`
              : mexeNaLista() ? h`<button class="btn btn-principal" data-acao="solicitar">Solicitar compra</button>` : ''}`)}
        ${abasProjeto(p.id, 'lista')}`.toString();
      // Os números do projeto (previsto, não previsto, realizado, saldo) ficam só na aba Dashboard.
    };

    // Prevista: edita enquanto está aberta. Não prevista: depois da aprovação da prevista
    // (projetos novos) ou sempre (projetos que já existiam antes da regra).
    const naoPrevistaLiberada = () => p.nao_prevista_livre || p.situacao_lista === 'APROVADA';
    // Gerente, Diretor e ADM (pode_editar) ou o funcionário do projeto: incluem, importam, pedem
    // compra e cotação. O funcionário altera só os materiais que ele incluiu; os pedidos dele passam pelo Gerente.
    const mexeNaLista = () => Boolean(p.pode_editar || p.funcionario);
    const mexeNoMaterial = (m) => p.pode_editar || (p.funcionario && m.criado_por === estado.usuario.id);
    const podeLista = (lista) => mexeNaLista() && !p.tem_voucher && (lista === 'PREVISTA' ? p.situacao_lista === 'ABERTA' : naoPrevistaLiberada());
    const emPedido = (m) => m.item_estado && !['RECUSADO', 'CANCELADO'].includes(m.item_estado);
    const podePedir = (m) => mexeNaLista() && !p.tem_voucher && m.ativo && !emPedido(m) && (m.lista === 'NAO_PREVISTA' || p.situacao_lista === 'APROVADA');
    // Material num pedido de cotação em andamento (no Gerente ou com Suprimentos): não entra em outro.
    const emCotacao = (m) => cotacoes.em_cotacao.find((x) => x.material_id === m.id);
    const podeMarcar = (m) => mexeNaLista() && !p.tem_voucher && m.ativo && !emPedido(m);
    // Link de compra: o que foi informado ao incluir (sugestão para quem cota) ou o da cotação de Suprimentos.
    const colunaLink = { titulo: 'Link', valor: (m) => (m.link
      ? h`<a class="btn btn-pequeno" href="${m.link}" target="_blank" rel="noopener noreferrer" title="${m.link}">Abrir ↗</a>`
      : h`<span class="sub">—</span>`) };

    // Filtro do cabeçalho do projeto: o mesmo para todas as abas (busca, categoria e subproduto).
    const passa = (m) => {
      const b = normal(f.busca);
      return (!b || normal(`${m.codigo} ${m.nome} ${m.descricao} ${m.categoria} ${m.subproduto || ''}`).includes(b))
        && (!f.categoria || m.categoria === f.categoria) && (!f.subproduto || m.subproduto === f.subproduto);
    };
    const filtroAtivo = () => Boolean(f.busca || f.categoria || f.subproduto);
    const desenharFiltros = () => {
      const categorias = [...new Set(mats.map((m) => m.categoria).filter(Boolean))].sort();
      const subprodutos = [...new Set(mats.map((m) => m.subproduto).filter(Boolean))].sort();
      el.querySelector('[data-filtros]').innerHTML = h`<div class="filtros filtros-projeto">
        <label>Buscar<input type="search" data-filtro="busca" value="${f.busca}" placeholder="ID, nome, descrição, categoria"></label>
        <label>Categoria<select data-filtro="categoria"><option value="">Todas</option>${categorias.map((c) => h`<option ${c === f.categoria ? seguro('selected') : ''}>${c}</option>`)}</select></label>
        <label>Subproduto<select data-filtro="subproduto"><option value="">Todos</option>${subprodutos.map((c) => h`<option ${c === f.subproduto ? seguro('selected') : ''}>${c}</option>`)}</select></label>
        ${filtroAtivo() ? h`<button type="button" class="btn" data-acao="limparFiltros">Limpar filtros</button>` : ''}
      </div>`.toString();
    };

    const desenharMateriais = (lista) => {
      const todos = mats.filter((m) => m.lista === lista);
      const linhas = todos.filter(passa);
      const total = linhas.filter((m) => m.ativo).reduce((s, m) => s + Number(m.total), 0);
      let aviso = '';
      if (lista === 'PREVISTA' && p.situacao_lista === 'EM_APROVACAO') aviso = 'A lista prevista está em aprovação: os itens ficam bloqueados até a decisão.';
      if (lista === 'PREVISTA' && p.situacao_lista === 'APROVADA') aviso = 'Lista prevista aprovada e protegida. Novos itens entram na lista não prevista.';
      if (p.tem_voucher) aviso = 'Projeto com voucher: não tem lista de materiais. Estes materiais são de antes do voucher e ficam só para consulta; as compras novas são feitas por "Solicitar compra".';
      if (lista === 'NAO_PREVISTA' && !naoPrevistaLiberada()) aviso = 'A lista não prevista é liberada depois que a lista prevista for aprovada.';
      return h`
        ${aviso ? h`<p class="nota">${aviso}</p>` : ''}
        <div class="filtros">
          <span class="espaco"></span>
          ${podeLista('PREVISTA') || podeLista('NAO_PREVISTA') ? h`<button class="btn" data-acao="importar">Importar planilha</button>` : ''}
          ${podeLista(lista) ? h`<button class="btn btn-principal" data-acao="novo" data-id="${lista}">Incluir material</button>` : ''}
          <a class="btn" href="/api/exportar/materiais?${new URLSearchParams({ centro_id: p.id, lista, ...(f.categoria ? { categoria: f.categoria } : {}), ...(f.subproduto ? { subproduto: f.subproduto } : {}) })}">Excel</a>
          <button class="btn" data-acao="imprimir">PDF</button>
        </div>
        ${tabela({
          linhas,
          vazio: todos.length ? 'Nenhum material com esses filtros.' : 'Nenhum material nesta lista ainda.',
          classeLinha: (m) => (m.ativo ? '' : 'inativo'),
          selecionar: mexeNaLista() ? { habilitado: podeMarcar } : null,
          colunas: [
            { titulo: 'Material', ordem: (m) => m.nome, valor: (m) => h`<strong>${m.nome}</strong>${m.ativo ? '' : h` <span class="selo off">Cancelado</span>`}<span class="sub">${[m.categoria, m.importacao === 'IMP' ? 'Importado' : '', m.subproduto, m.descricao].filter(Boolean).join(' · ')}</span>${codigoPequeno(m.codigo)}` },
            { titulo: 'Qtd.', classe: 'num', ordem: (m) => Number(m.quantidade), valor: (m) => h`${num(m.quantidade)} ${m.unidade}${m.aprovado_quantidade != null && Number(m.aprovado_quantidade) !== Number(m.quantidade) ? h`<span class="sub">aprovado ${num(m.aprovado_quantidade)}</span>` : ''}` },
            { titulo: 'Preço un.', classe: 'num', ordem: (m) => Number(m.preco), valor: (m) => moeda(m.preco) },
            { titulo: 'Frete', classe: 'num', ordem: (m) => Number(m.frete), valor: (m) => (Number(m.frete) ? moeda(m.frete) : h`<span class="sub">—</span>`) },
            { titulo: 'Total', classe: 'num', ordem: (m) => Number(m.total), valor: (m) => h`<strong>${moeda(m.total)}</strong>` },
            colunaLink,
            (cotacoes.ultimas.length || cotacoes.em_cotacao.length) && { titulo: 'Cotação Suprimentos', classe: 'num', valor: (m) => {
              const u = ultimaCotacao(m);
              const em = emCotacao(m);
              const andamento = em ? h`<span class="selo alerta">${em.estado === 'AGUARDANDO_GERENTE' ? 'Cotação com o Gerente' : 'Em cotação'}</span>` : '';
              return u ? h`${moeda(u.unitario)}<span class="sub">${[Number(u.frete) ? `+ frete ${moeda(u.frete)}` : '', u.fornecedor, u.prazo_dias != null ? `${u.prazo_dias} dias` : ''].filter(Boolean).join(' · ')}</span>${andamento}`
                : andamento || h`<span class="sub">—</span>`;
            } },
            { titulo: 'Prioridade', ordem: (m) => ({ ALTA: 1, MEDIA: 2, BAIXA: 3 }[m.prioridade]), valor: (m) => selo(PRIORIDADE, m.prioridade) },
            { titulo: 'Compra', ordem: (m) => m.item_estado || '', valor: (m) => (m.item_id
              ? h`${situacaoItem({ estado: m.item_estado, compra_situacao: m.compra_situacao, quem_paga: 'EMPRESA', pago_em: m.pago_em, pago_legado: m.pago_legado })}
                  <span class="sub"><a href="#/pedido?id=${m.pedido_id}">${m.pedido_codigo}</a>${m.fornecedor ? ` · ${m.fornecedor}` : ''}${m.compra_valor ? ` · ${moeda(m.compra_valor)}` : ''}</span>`
              : h`<span class="sub">Não pedido</span>`) },
            { titulo: '', valor: (m) => acoes(
              [podeLista(lista) && mexeNoMaterial(m) && m.ativo && !emPedido(m) && { acao: 'editar', id: m.id, rotulo: 'Editar' }],
              [podeLista(lista) && mexeNoMaterial(m) && !emPedido(m) && { acao: 'situacao', id: m.id, rotulo: m.ativo ? 'Cancelar material' : 'Reativar', perigo: m.ativo },
                { acao: 'historico', id: m.id, rotulo: 'Histórico' }],
            ) },
          ],
        })}
        <p class="contagem">${linhas.length} materiais · total ${moeda(total)}${mexeNaLista() ? ' · marque os materiais e use "Solicitar compra" ou "Pedir cotação"' : ''}</p>`;
    };

    const desenharPedidos = () => h`${p.tem_voucher ? h`<p class="nota">Projeto com voucher: não tem lista de materiais. As compras são feitas direto por "Solicitar compra" (ou Nova solicitação), e o gasto sai do saldo do voucher.</p>` : ''}${tabela({
      linhas: pedidos.filter((x) => !f.busca || normal(`${x.codigo} ${x.primeiro_item || ''} ${x.solicitante_nome || ''}`).includes(normal(f.busca))),
      vazio: pedidos.length ? 'Nenhum pedido com essa busca.' : 'Nenhum pedido deste projeto ainda.',
      colunas: [
        { titulo: 'Pedido', ordem: (x) => x.id, valor: (x) => h`<a href="#/pedido?id=${x.id}" class="forte">${tituloPedido(x.primeiro_item, x.itens)}</a><span class="sub">${dataHora(x.criado_em)}</span>${codigoPequeno(x.codigo)}` },
        { titulo: 'Solicitante', valor: (x) => x.solicitante_nome },
        { titulo: 'Itens', classe: 'num', valor: (x) => String(x.itens) },
        { titulo: 'Situação', valor: (x) => resumoEstados(x) },
        { titulo: 'Data desejada', ordem: (x) => x.data_desejada || '', valor: (x) => dataBR(x.data_desejada) || '—' },
      ],
    })}`;

    // Revisões: o filtro vale para os itens de cada revisão, ao abrir "Ver itens".
    const desenharRevisoes = () => h`${filtroAtivo() ? h`<p class="nota">Filtro ativo: ao abrir "Ver itens", a revisão mostra só os itens que passam no filtro.</p>` : ''}${tabela({
      linhas: p.fechamentos,
      vazio: 'A lista prevista ainda não foi enviada para aprovação.',
      colunas: [
        { titulo: 'Revisão', valor: (x) => h`<span class="codigo">${rev(x.revisao)}</span>` },
        { titulo: 'Enviada', valor: (x) => h`${dataHora(x.enviado_em)}<span class="sub">${x.enviado_por_nome || ''}</span>` },
        p.ve_numeros && { titulo: 'Total', classe: 'num', valor: (x) => moeda(x.total) },
        { titulo: 'Situação', valor: (x) => selo(SIT_FECH, x.estado) },
        { titulo: '', valor: (x) => acoes([{ acao: 'verFech', id: x.id, rotulo: 'Ver itens' }],
          [p.pode_editar && ['AGUARDANDO_GERENTE', 'AGUARDANDO_DIRETOR'].includes(x.estado) && { acao: 'cancelarFech', id: x.id, rotulo: 'Cancelar fechamento', perigo: true }]) },
      ],
    })}`;

    // Geral: as duas listas juntas (como a lista consolidada da planilha), com o previsto, o pago,
    // o fornecedor e as datas de cada material, e o que foi gasto fora da lista.
    const desenharGeral = () => {
      const linhas = mats.filter(passa);
      const a = analisar(linhas);
      const base = a.listaPrev + a.naoPrev;
      const pct = base > 0 ? (a.totalPago / base) * 100 : 0;
      const entregues = a.ativos.filter((m) => etapaItem(m) === 'Entregue').length;
      const status = !a.ativos.length ? 'Sem itens' : entregues === a.ativos.length ? 'Concluído'
        : a.ativos.some((m) => m.item_id) ? 'Em andamento' : 'Planejamento';
      const qs = new URLSearchParams({ centro_id: p.id, ...(f.categoria ? { categoria: f.categoria } : {}), ...(f.subproduto ? { subproduto: f.subproduto } : {}) });
      // Preços: todos que abrem o projeto. Teto, voucher e gasto fora da lista: só quem vê os números.
      const v = true;
      const numerosProjetoOk = p.ve_numeros;
      return h`<div class="filtros"><p class="sub">Lista prevista e não prevista juntas, com o que já foi comprado de cada material.</p><span class="espaco"></span>
          <a class="btn" href="/api/exportar/materiais?${qs}">Excel</a><button class="btn" data-acao="imprimir">PDF</button></div>
        ${v && !p.tem_voucher && !a.prev.length && a.nao.length ? h`<p class="nota">A lista prevista está vazia: todos os valores abaixo são dos itens <strong>não previstos</strong>.</p>` : ''}
        ${numerosProjetoOk && a.fora && (a.fora.compras + a.fora.reembolsos + a.fora.estoque) > 0.009 ? h`<p class="sub">Os valores abaixo são só dos materiais da lista. Reembolsos (${moeda(a.fora.reembolsos)}), material do estoque e compras fora da lista estão em "Gasto fora da lista", no fim da página.</p>` : ''}
        ${numerosProjetoOk ? avisoTeto(p.teto, a.realizado) : ''}
        ${numeros([
          ['Itens', String(a.ativos.length), `${a.prev.length} ${a.prev.length === 1 ? 'previsto' : 'previstos'} · ${a.nao.length} ${a.nao.length === 1 ? 'não previsto' : 'não previstos'}`],
          // "Estimado" = preço da lista (quantidade × preço + frete). Separado por lista para não confundir.
          v && ['Valor estimado', moeda(base), `previstos ${moeda(a.listaPrev)} · não previstos ${moeda(a.naoPrev)}`],
          v && ['Pago', moeda(a.totalPago), `previstos ${moeda(a.pagoPrev)} · não previstos ${moeda(a.pagoNao)}`],
          v && ['Falta pagar', moeda(Math.max(0, base - a.totalPago)), base - a.totalPago < -0.009 ? `pago ${moeda(a.totalPago - base)} acima do estimado` : 'estimado − pago'],
          v && ['% pago', base > 0 ? `${pct.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` : '—', base > 0 ? 'do valor estimado' : 'sem valor estimado'],
          ['Situação', status, `${entregues} de ${a.ativos.length} entregues`],
        ])}
        ${tabela({
          linhas,
          vazio: 'Nenhum material com esses filtros.',
          classeLinha: (m) => (m.ativo ? '' : 'inativo'),
          colunas: [
            { titulo: 'Lista', ordem: (m) => m.lista, valor: (m) => h`<span class="selo ${m.lista === 'PREVISTA' ? 'info' : 'alerta'}">${m.lista === 'PREVISTA' ? 'Prevista' : 'Não prevista'}</span>` },
            { titulo: 'Material', ordem: (m) => m.nome, valor: (m) => h`<strong>${m.nome}</strong>${m.ativo ? '' : h` <span class="selo off">Cancelado</span>`}<span class="sub">${[m.categoria, m.importacao === 'IMP' ? 'Importado' : '', m.descricao].filter(Boolean).join(' · ')}</span>${codigoPequeno(m.codigo)}` },
            { titulo: 'Qtd.', classe: 'num', ordem: (m) => Number(m.quantidade), valor: (m) => `${num(m.quantidade)} ${m.unidade}` },
            v && { titulo: 'Previsto', classe: 'num', ordem: (m) => Number(m.total), valor: (m) => h`${moeda(m.total)}<span class="sub">${moeda(m.preco)} un.</span>` },
            v && { titulo: 'Frete', classe: 'num', ordem: (m) => Number(m.frete), valor: (m) => (Number(m.frete) ? moeda(m.frete) : h`<span class="sub">—</span>`) },
            colunaLink,
            v && { titulo: 'Pago', classe: 'num', ordem: (m) => pago(m), valor: (m) => (pago(m) ? h`<strong>${moeda(pago(m))}</strong>${Number(m.total) > 0 && pago(m) > Number(m.total) + 0.009 ? h`<span class="sub texto-perigo">acima do previsto</span>` : !(Number(m.total) > 0) ? h`<span class="sub texto-perigo">sem preço previsto</span>` : ''}` : h`<span class="sub">—</span>`) },
            { titulo: 'Fornecedor', valor: (m) => m.fornecedor || h`<span class="sub">—</span>` },
            { titulo: 'Datas', ordem: (m) => m.data_compra || '', valor: (m) => (m.data_compra
              ? h`Compra ${dataBR(m.data_compra)}${m.previsao_entrega ? h`<span class="sub">Previsão ${dataBR(m.previsao_entrega)}</span>` : ''}${m.data_chegada ? h`<span class="sub">Chegada ${dataBR(m.data_chegada)}</span>` : ''}`
              : h`<span class="sub">—</span>`) },
            { titulo: 'Situação', ordem: (m) => ETAPAS.indexOf(etapaItem(m)), valor: (m) => h`${etapaItem(m)}${m.pedido_codigo ? h`<span class="sub"><a href="#/pedido?id=${m.pedido_id}">${m.pedido_codigo}</a></span>` : ''}` },
            { titulo: 'Prioridade', ordem: (m) => ({ ALTA: 1, MEDIA: 2, BAIXA: 3 }[m.prioridade]), valor: (m) => selo(PRIORIDADE, m.prioridade) },
          ],
        })}
        ${numerosProjetoOk && a.fora ? h`<section class="bloco"><h2>Gasto fora da lista</h2><p class="sub">Entra no realizado do projeto, mas não é de nenhum material da lista.</p>
          ${tabela({ linhas: [
            { id: 1, rotulo: 'Compras de itens pedidos sem material da lista', qtd: `${a.fora.itens} ${a.fora.itens === 1 ? 'item' : 'itens'}`, valor: a.fora.compras },
            { id: 2, rotulo: 'Reembolsos pagos', qtd: '', valor: a.fora.reembolsos },
            { id: 3, rotulo: 'Material tirado do estoque', qtd: '', valor: a.fora.estoque },
          ], colunas: [
            { titulo: 'Origem', valor: (x) => h`${x.rotulo}${x.qtd ? h`<span class="sub">${x.qtd}</span>` : ''}` },
            { titulo: 'Valor', classe: 'num', valor: (x) => moeda(x.valor) },
          ] })}</section>` : ''}`;
    };

    // Dashboard: os mesmos gráficos do Dashboard de Serviços, com o filtro do cabeçalho.
    const desenharDashboard = () => {
      if (erroResumo) return h`<div class="nota nota-alerta"><strong>Não foi possível montar o dashboard.</strong> ${erroResumo}</div>`;
      if (!resumo) return h`<p class="carregando">Carregando…</p>`;
      try {
        return h`${numerosProjeto(p, analisar())}${resumo.voucher ? blocoVoucher(resumo.voucher) : ''}${graficosProjeto({ p, mats, resumo, passa, filtrado: filtroAtivo(), categoria: f.categoria })}`;
      } catch (e) {
        console.error('[dashboard]', e);
        return h`<div class="nota nota-alerta"><strong>Não foi possível montar o dashboard.</strong> ${e.message}</div>`;
      }
    };

    const desenharCliente = () => {
      const itens = mats.filter((m) => m.ativo && passa(m));
      const qs = new URLSearchParams({ centro_id: p.id, visao: 'cliente', ...(f.categoria ? { categoria: f.categoria } : {}), ...(f.subproduto ? { subproduto: f.subproduto } : {}) });
      return h`<div class="filtros"><span class="espaco"></span><a class="btn" href="/api/exportar/materiais?${qs}">Excel</a><button class="btn" data-acao="imprimir">PDF</button></div>
        <section class="bloco"><h2>Materiais do projeto</h2>${tabela({ linhas: itens, vazio: 'Nenhum material com esses filtros.', colunas: [
          { titulo: 'Material', valor: (m) => h`<strong>${m.nome}</strong><span class="sub">${m.descricao}</span>` },
          { titulo: 'Categoria / Subproduto', valor: (m) => h`${m.categoria}<span class="sub">${m.subproduto || '—'}</span>` },
          { titulo: 'Quantidade', classe: 'num', valor: (m) => `${num(m.quantidade)} ${m.unidade}` },
          { titulo: 'Total previsto', classe: 'num', valor: (m) => moeda(m.total) },
        ] })}<p class="contagem">${itens.length} materiais · ${moeda(itens.reduce((s, m) => s + Number(m.total), 0))} previstos</p></section>`;
    };

    const desenharSubprodutos = () => {
      const grupos = new Map();
      for (const m of mats.filter((x) => x.ativo && passa(x))) {
        const nome = m.subproduto || 'Sem subproduto';
        const g = grupos.get(nome) || { nome, itens: 0, previsto: 0, naoPrevisto: 0, comprado: 0 };
        g.itens++; g[m.lista === 'PREVISTA' ? 'previsto' : 'naoPrevisto'] += Number(m.total);
        if (m.compra_situacao && m.compra_situacao !== 'CANCELADO') g.comprado += Number(m.compra_valor || 0);
        grupos.set(nome, g);
      }
      return h`<div class="filtros"><p class="sub">Valores das listas e das compras vinculadas aos materiais de cada subproduto.</p><span class="espaco"></span><button class="btn" data-acao="imprimir">PDF</button></div>${tabela({ linhas: [...grupos.values()], vazio: 'Nenhum material com esses filtros.', colunas: [
        { titulo: 'Subproduto', valor: (g) => g.nome }, { titulo: 'Materiais', classe: 'num', valor: (g) => String(g.itens) },
        { titulo: 'Previsto', classe: 'num', valor: (g) => moeda(g.previsto) }, { titulo: 'Não previsto', classe: 'num', valor: (g) => moeda(g.naoPrevisto) },
        { titulo: 'Comprado', classe: 'num', valor: (g) => moeda(g.comprado) },
      ] })}`;
    };

    const SIT_COT = {
      AGUARDANDO_GERENTE: ['Com o Gerente', 'alerta'], ABERTA: ['Com Suprimentos', 'alerta'], CONCLUIDA: ['Concluída', ''],
      CANCELADA: ['Cancelada', 'off'], RECUSADA: ['Recusada pelo Gerente', 'perigo'],
    };
    const NOME_LISTA_COT = { PREVISTA: 'Prevista', NAO_PREVISTA: 'Não prevista', TODAS: 'Prevista e não prevista' };
    const meuPedidoCot = (c) => c.solicitado_por === estado.usuario.id;
    const desenharCotacoes = () => h`<p class="nota">${p.ve_numeros
      ? 'Peça a Suprimentos para cotar os materiais quantas vezes precisar (o material que está sendo cotado não entra em outro pedido até terminar). Os pedidos dos funcionários do projeto chegam aqui "Com o Gerente": confira, tire materiais se quiser e envie para Suprimentos. Quando a cotação voltar, use os preços para atualizar a lista.'
      : 'Seus pedidos de cotação. Eles passam pelo Gerente do projeto, que envia para Suprimentos. Marque os materiais na lista e use "Pedir cotação".'}</p>
      ${tabela({
        linhas: cotacoes.pedidos,
        vazio: 'Nenhuma cotação pedida ainda. Marque os materiais na lista e use "Pedir cotação".',
        colunas: [
          { titulo: 'Pedido', valor: (c) => h`<strong>${c.materiais} ${c.materiais === 1 ? 'material' : 'materiais'}</strong><span class="sub">Lista ${NOME_LISTA_COT[c.lista].toLowerCase()} · ${dataHora(c.solicitado_em)} · ${c.solicitado_por_nome}</span>${c.observacoes ? h`<span class="sub">${c.observacoes}</span>` : ''}` },
          { titulo: 'Cotados', classe: 'num', valor: (c) => `${c.cotados} de ${c.materiais}` },
          { titulo: 'Situação', valor: (c) => h`${selo(SIT_COT, c.estado)}${c.decidido_em ? h`<span class="sub">${c.estado === 'RECUSADA' ? 'Recusado' : 'Enviado'} por ${c.decidido_por_nome || ''} em ${dataHora(c.decidido_em)}${c.motivo_decisao ? `: ${c.motivo_decisao}` : ''}</span>` : ''}${c.concluido_em ? h`<span class="sub">Concluída ${dataHora(c.concluido_em)} · ${c.concluido_por_nome || ''}</span>` : ''}` },
          { titulo: '', valor: (c) => acoes(
            [p.ve_numeros && c.estado === 'AGUARDANDO_GERENTE' ? { acao: 'decidirCotacao', id: c.id, rotulo: 'Conferir e enviar', principal: true } : { acao: 'verCotacao', id: c.id, rotulo: 'Ver cotação' },
              p.ve_numeros && c.estado === 'CONCLUIDA' && { acao: 'aplicarCotacao', id: c.id, rotulo: 'Usar preços na lista', principal: true }],
            [p.ve_numeros && c.estado === 'AGUARDANDO_GERENTE' && { acao: 'verCotacao', id: c.id, rotulo: 'Ver materiais' },
              p.ve_numeros && c.estado === 'AGUARDANDO_GERENTE' && { acao: 'recusarCotacao', id: c.id, rotulo: 'Recusar pedido', perigo: true },
              (p.ve_numeros || meuPedidoCot(c)) && ['AGUARDANDO_GERENTE', 'ABERTA'].includes(c.estado) && { acao: 'cancelarCotacao', id: c.id, rotulo: 'Cancelar pedido', perigo: true }],
          ) },
        ],
      })}`;

    // Projeto com voucher não tem lista de materiais: as abas das listas só aparecem se sobrou
    // material de antes do voucher (para consulta).
    const semPrevista = () => p.tem_voucher && !mats.some((m) => m.lista === 'PREVISTA');
    const semNaoPrevista = () => p.tem_voucher && !mats.some((m) => m.lista === 'NAO_PREVISTA');
    const semMateriais = () => p.tem_voucher && !mats.length;
    const desenharCorpo = () => {
      const nPrev = mats.filter((m) => m.lista === 'PREVISTA' && m.ativo).length;
      const nNao = mats.filter((m) => m.lista === 'NAO_PREVISTA' && m.ativo).length;
      el.querySelector('[data-abas]').innerHTML = abas([
        semMateriais() ? null : ['geral', 'Geral', nPrev + nNao], semPrevista() ? null : ['PREVISTA', 'Previstos', nPrev], semNaoPrevista() ? null : ['NAO_PREVISTA', 'Não previstos', nNao], ['pedidos', 'Pedidos', pedidos.length],
        // Revisões: só Gerente, Diretor e ADM. O funcionário vê a lista prevista atual.
        !p.ve_numeros || (semPrevista() && !p.fechamentos.length) ? null : ['revisoes', 'Revisões', p.fechamentos.length],
        !(p.tem_voucher && !cotacoes.pedidos.length) && ['cotacoes', 'Cotações', cotacoes.pedidos.filter((c) => ['AGUARDANDO_GERENTE', 'ABERTA'].includes(c.estado)).length], p.ve_numeros && ['dashboard', 'Dashboard'], p.ve_numeros && !semMateriais() && ['cliente', 'Visão do cliente'], !semMateriais() && ['subprodutos', 'Subprodutos'],
      ].filter(Boolean), aba).toString();
      const corpo = el.querySelector('[data-corpo]');
      if (aba === 'PREVISTA' || aba === 'NAO_PREVISTA') corpo.innerHTML = desenharMateriais(aba).toString();
      else if (aba === 'geral') corpo.innerHTML = desenharGeral().toString();
      else if (aba === 'pedidos') corpo.innerHTML = desenharPedidos().toString();
      else if (aba === 'revisoes') corpo.innerHTML = desenharRevisoes().toString();
      else if (aba === 'cliente') corpo.innerHTML = desenharCliente().toString();
      else if (aba === 'subprodutos') corpo.innerHTML = desenharSubprodutos().toString();
      else if (aba === 'cotacoes') corpo.innerHTML = desenharCotacoes().toString();
      else { corpo.innerHTML = desenharDashboard().toString(); ajustarBarras(corpo); }
    };

    const carregar = async () => {
      [p, mats, pedidos] = await Promise.all([
        api(`/api/projetos/${centroId}`), api(`/api/projetos/${centroId}/materiais`), api(`/api/pedidos?escopo=todos&centro_id=${centroId}`),
      ]);
      document.title = `${p.nome} · Innomaker`;
      if (aba === 'resumo') aba = 'dashboard'; // endereço antigo
      // Projeto com voucher: abre nos pedidos se a aba pedida não existe para ele.
      if (p.tem_voucher && ((aba === 'PREVISTA' && semPrevista()) || (aba === 'NAO_PREVISTA' && semNaoPrevista()) || (['geral', 'cliente', 'subprodutos'].includes(aba) && semMateriais()))) aba = 'pedidos';
      if (!p.ve_numeros && ['dashboard', 'cliente', 'revisoes'].includes(aba)) aba = 'PREVISTA';
      cotacoes = await api(`/api/projetos/${centroId}/cotacoes-lista`);
      desenharTopo();
      // Redesenha o filtro (as opções de categoria e subproduto mudam com a lista), sem tirar o foco de quem digita.
      if (!el.querySelector('[data-filtros]').contains(document.activeElement)) desenharFiltros();
      desenharCorpo();
      if (p.ve_numeros) {
        api(`/api/projetos/${centroId}/resumo`)
          .then((r) => { resumo = r; erroResumo = ''; })
          .catch((e) => { erroResumo = e.message; console.error('[resumo do projeto]', e); })
          .finally(() => { if (['geral', 'dashboard'].includes(aba)) desenharCorpo(); });
      }
      // Material vindo da busca: destaca só na primeira carga (as atualizações automáticas não mexem no filtro).
      const destaque = destacado ? null : params.get('material');
      if (destaque) {
        destacado = true;
        const m = mats.find((x) => String(x.id) === destaque);
        if (m && m.lista !== aba && ['PREVISTA', 'NAO_PREVISTA'].includes(aba)) { aba = m.lista; desenharCorpo(); }
        if (m) { f.busca = m.codigo; desenharFiltros(); desenharCorpo(); }
      }
    };

    el.innerHTML = '<div data-topo></div><div data-filtros></div><div data-abas></div><div data-corpo></div>';
    aoDigitar(el, (c, v) => {
      f[c] = v;
      desenharFiltros();
      desenharCorpo();
      const campo = el.querySelector(`[data-filtro="${c}"]`);
      campo?.focus();
      if (campo?.type === 'search') campo.setSelectionRange(campo.value.length, campo.value.length);
    });

    const camposMaterial = async () => {
      const [cats, unids] = await Promise.all([opcoesLista('CATEGORIA'), opcoesLista('UNIDADE')]);
      return [
        { nome: 'nome', rotulo: 'Nome', obrigatorio: true, max: 160, largo: true },
        { nome: 'categoria', rotulo: 'Categoria', tipo: 'select', opcoes: cats, obrigatorio: true },
        { nome: 'importacao', rotulo: 'Importação', tipo: 'select', vazio: false, opcoes: [{ valor: 'NAC', rotulo: 'Nacional' }, { valor: 'IMP', rotulo: 'Importado' }] },
        { nome: 'quantidade', rotulo: 'Quantidade', tipo: 'decimal', obrigatorio: true, max: 20 },
        { nome: 'unidade', rotulo: 'Unidade', tipo: 'select', opcoes: unids, obrigatorio: true },
        { nome: 'preco', rotulo: 'Preço unitário (R$)', tipo: 'moeda', max: 20 },
        { nome: 'frete', rotulo: 'Frete (R$)', tipo: 'moeda', max: 20 },
        { nome: 'prioridade', rotulo: 'Prioridade', tipo: 'select', vazio: false, opcoes: [{ valor: 'ALTA', rotulo: 'Alta' }, { valor: 'MEDIA', rotulo: 'Média' }, { valor: 'BAIXA', rotulo: 'Baixa' }] },
        { nome: 'subproduto', rotulo: 'Subproduto', max: 100, ajuda: 'Opcional. Permite a visão por subproduto.' },
        { nome: 'link', rotulo: 'Link de compra (sugestão)', tipo: 'url', max: 1000, largo: true, placeholder: 'https://', ajuda: 'Opcional. Vai como sugestão para Suprimentos na cotação e na solicitação de compra.' },
        { nome: 'descricao', rotulo: 'Descrição', tipo: 'textarea', max: 2000 },
        { nome: 'observacoes', rotulo: 'Observações', tipo: 'textarea', max: 2000 },
      ];
    };

    const cotacaoDe = (cid) => cotacoes.pedidos.find((c) => String(c.id) === cid);
    aoClicar(el, {
      aba: (a) => { aba = a; desenharCorpo(); },
      // Pedido de cotação: dos materiais marcados na lista ou, sem nenhum marcado, de uma lista inteira.
      // O do Gerente/Diretor/ADM vai direto para Suprimentos; o do funcionário passa pelo Gerente.
      // Material que já está sendo cotado não entra em outro pedido.
      pedirCotacao: () => {
        const ids = selecionados(el);
        const marcados = mats.filter((m) => ids.includes(String(m.id)));
        const escolhidos = marcados.filter((m) => !emCotacao(m));
        const pulados = marcados.length - escolhidos.length;
        if (marcados.length && !escolhidos.length) {
          avisar('Os materiais marcados já estão sendo cotados. Espere a cotação terminar para pedir de novo.', 'erro');
          return null;
        }
        const destino = p.funcionario
          ? 'O pedido vai primeiro para o Gerente do projeto, que confere (pode tirar materiais) e envia para Suprimentos.'
          : 'Suprimentos recebe os materiais (sem os preços do orçamento), cota cada um e devolve para você.';
        const enviar = async (dados, opId) => {
          const r = await api(`/api/projetos/${p.id}/cotacoes-lista`, { metodo: 'POST', opId, dados });
          avisar(p.funcionario ? 'Cotação pedida. O Gerente foi avisado.' : 'Cotação pedida. Suprimentos foi avisado.');
          aba = 'cotacoes'; await carregar(); return r;
        };
        if (escolhidos.length) {
          return dialogoEnvio({
            titulo: `${p.funcionario ? 'Pedir cotação' : 'Pedir cotação a Suprimentos'} · ${escolhidos.length} ${escolhidos.length === 1 ? 'material' : 'materiais'}`,
            descricao: `${destino}${pulados ? ` ${pulados} ${pulados === 1 ? 'material marcado já está' : 'materiais marcados já estão'} sendo cotados e ${pulados === 1 ? 'ficou' : 'ficaram'} de fora.` : ''}`,
            largo: true,
            botao: 'Pedir cotação',
            corpo: h`<div class="tabela-caixa"><table><thead><tr><th>Material</th><th>Quantidade</th><th>Link</th></tr></thead><tbody>${escolhidos.map((m) => h`<tr>
                <td data-rotulo="Material"><strong>${m.nome}</strong>${codigoPequeno(m.codigo)}</td>
                <td data-rotulo="Quantidade">${num(m.quantidade)} ${m.unidade}</td>
                <td data-rotulo="Link">${m.link ? h`<a href="${m.link}" target="_blank" rel="noopener noreferrer">Abrir ↗</a>` : '—'}</td></tr>`)}</tbody></table></div>
              <div class="campos"><label class="campo largo"><span>Observações para Suprimentos</span><textarea name="observacoes" maxlength="1000"></textarea></label></div>`,
            aoEnviar: (form, opId) => enviar({ materiais: escolhidos.map((m) => m.id), observacoes: form.elements.observacoes.value }, opId),
          });
        }
        return formulario({
          titulo: p.funcionario ? 'Pedir cotação' : 'Pedir cotação a Suprimentos',
          descricao: `Nenhum material marcado: o pedido leva a lista inteira, sem os materiais que já estão sendo cotados. Para escolher, marque os materiais na lista antes. ${destino}`,
          campos: [
            { nome: 'lista', rotulo: 'Qual lista', tipo: 'select', vazio: false, opcoes: [{ valor: 'PREVISTA', rotulo: 'Lista prevista' }, { valor: 'NAO_PREVISTA', rotulo: 'Lista não prevista' }, { valor: 'TODAS', rotulo: 'As duas listas' }] },
            { nome: 'observacoes', rotulo: 'Observações para Suprimentos', tipo: 'textarea', max: 1000 },
          ],
          valores: { lista: p.tem_voucher || p.situacao_lista === 'APROVADA' ? 'NAO_PREVISTA' : 'PREVISTA' },
          botao: 'Pedir cotação',
          aoEnviar: (d, opId) => enviar(d, opId),
        });
      },
      // Gerente (ou Diretor/ADM) confere o pedido do funcionário: tira materiais, ajusta as
      // observações e envia para Suprimentos.
      decidirCotacao: async (cid) => {
        const c = await api(`/api/cotacoes-lista/${cid}`);
        return dialogoEnvio({
          titulo: `Pedido de cotação de ${c.solicitado_por_nome}`,
          descricao: `Pedido em ${dataHora(c.solicitado_em)}. Desmarque os materiais que não devem ser cotados e ajuste as observações. Ao enviar, Suprimentos e ${c.solicitado_por_nome} são avisados. Para recusar o pedido inteiro, use "Recusar pedido" no menu da linha.`,
          largo: true,
          botao: 'Enviar para Suprimentos',
          corpo: h`<div class="tabela-caixa"><table><thead><tr><th class="col-sel"><input type="checkbox" data-cm-todos checked aria-label="Marcar todos"></th><th>Material</th><th>Quantidade</th><th>Link</th></tr></thead><tbody>${c.itens.map((i) => h`<tr>
              <td class="col-sel"><input type="checkbox" name="cm" value="${i.material_id}" checked aria-label="Cotar ${i.nome}"></td>
              <td data-rotulo="Material"><strong>${i.nome}</strong><span class="sub">${i.lista === 'PREVISTA' ? 'Prevista' : 'Não prevista'}${i.categoria ? ` · ${i.categoria}` : ''}</span>${codigoPequeno(i.codigo)}</td>
              <td data-rotulo="Quantidade">${num(i.quantidade)} ${i.unidade}</td>
              <td data-rotulo="Link">${i.link_referencia ? h`<a href="${i.link_referencia}" target="_blank" rel="noopener noreferrer">Abrir ↗</a>` : '—'}</td></tr>`)}</tbody></table></div>
            <div class="campos">
              <label class="campo largo"><span>Observações para Suprimentos</span><textarea name="observacoes" maxlength="1000">${c.observacoes || ''}</textarea></label>
              <label class="campo largo"><span>Comentário para ${c.solicitado_por_nome} (opcional)</span><input name="comentario" maxlength="500"></label>
            </div>`,
          aoMontar: (dlg) => {
            dlg.querySelector('[data-cm-todos]')?.addEventListener('change', (ev) => {
              dlg.querySelectorAll('input[name="cm"]').forEach((x) => { x.checked = ev.target.checked; });
            });
          },
          validar: (form) => (form.querySelector('input[name="cm"]:checked') ? null : 'Deixe ao menos um material marcado (ou recuse o pedido).'),
          aoEnviar: async (form, opId) => {
            const materiais = [...form.querySelectorAll('input[name="cm"]:checked')].map((x) => x.value);
            const r = await api(`/api/cotacoes-lista/${c.id}/decisao`, {
              metodo: 'POST', opId,
              dados: { resultado: 'APROVADO', materiais, observacoes: form.elements.observacoes.value, motivo: form.elements.comentario.value, versao: c.versao },
            });
            avisar('Pedido enviado para Suprimentos.');
            await carregar(); return r;
          },
        });
      },
      recusarCotacao: (cid) => {
        const c = cotacaoDe(cid);
        return confirmar({
          titulo: `Recusar o pedido de cotação de ${c.solicitado_por_nome}`,
          descricao: `${c.materiais} ${c.materiais === 1 ? 'material' : 'materiais'}, pedido em ${dataHora(c.solicitado_em)}. ${c.solicitado_por_nome} é avisado com o motivo.`,
          motivo: true, perigo: true, botao: 'Recusar pedido',
          aoEnviar: async (m, opId) => {
            const r = await api(`/api/cotacoes-lista/${cid}/decisao`, { metodo: 'POST', opId, dados: { resultado: 'RECUSADO', motivo: m, versao: c.versao } });
            avisar('Pedido de cotação recusado.'); await carregar(); return r;
          },
        });
      },
      verCotacao: async (cid) => {
        const c = await api(`/api/cotacoes-lista/${cid}`);
        painel({
          titulo: `Cotação da lista ${NOME_LISTA_COT[c.lista].toLowerCase()}`,
          descricao: `${c.cotados} de ${c.materiais} materiais cotados · ${SIT_COT[c.estado][0]}`,
          corpo: tabela({ linhas: c.itens, colunas: [
            { titulo: 'Material', valor: (i) => h`<strong>${i.nome}</strong><span class="sub">${num(i.quantidade)} ${i.unidade}</span>${codigoPequeno(i.codigo)}` },
            { titulo: 'Unitário', classe: 'num', valor: (i) => (Number(i.unitario) > 0 ? moeda(i.unitario) : h`<span class="sub">Não cotado</span>`) },
            { titulo: 'Frete', classe: 'num', valor: (i) => (Number(i.frete) ? moeda(i.frete) : '—') },
            { titulo: 'Total', classe: 'num', valor: (i) => (Number(i.unitario) > 0 ? h`<strong>${moeda(Number(i.unitario) * Number(i.quantidade) + Number(i.frete || 0))}</strong>` : '—') },
            { titulo: 'Fornecedor', valor: (i) => h`${i.fornecedor || '—'}${i.prazo_dias != null ? h`<span class="sub">${i.prazo_dias} dias</span>` : ''}${i.link ? h`<span class="sub"><a href="${i.link}" target="_blank" rel="noopener noreferrer">link</a></span>` : ''}` },
          ] }),
        });
      },
      aplicarCotacao: (cid) => confirmar({
        titulo: 'Usar os preços da cotação na lista',
        descricao: 'O preço, o frete e o link de cada material cotado passam para a lista. Materiais que já estão em pedido ou numa lista que não pode mudar agora ficam como estão.',
        botao: 'Usar preços',
        aoEnviar: async (_m, opId) => {
          const r = await api(`/api/cotacoes-lista/${cid}/aplicar`, { metodo: 'POST', opId, dados: {} });
          avisar(`${r.aplicados} ${r.aplicados === 1 ? 'material atualizado' : 'materiais atualizados'}${r.pulados.length ? `; ${r.pulados.length} ficaram como estavam` : ''}.`);
          await carregar(); return r;
        },
      }),
      cancelarCotacao: (cid) => confirmar({
        titulo: 'Cancelar pedido de cotação',
        descricao: `Lista ${NOME_LISTA_COT[cotacaoDe(cid).lista].toLowerCase()}, pedida em ${dataHora(cotacaoDe(cid).solicitado_em)}.`,
        motivo: true, perigo: true, botao: 'Cancelar pedido',
        aoEnviar: async (m, opId) => { const r = await api(`/api/cotacoes-lista/${cid}/cancelar`, { metodo: 'POST', opId, dados: { motivo: m } }); avisar('Pedido de cotação cancelado.'); await carregar(); return r; },
      }),

      teto: () => editarTeto(p, carregar),
      imprimir: () => window.print(),
      importar: () => escolherPlanilha({ p, podeLista, aoConcluir: carregar }),
      novo: async (lista) => formulario({
        titulo: `Incluir material ${lista === 'PREVISTA' ? 'previsto' : 'não previsto'}`,
        descricao: 'O ID (ex.: PRJ-023-ELE-NAC-001) é gerado ao salvar e não muda depois.',
        largo: true,
        campos: await camposMaterial(),
        valores: { importacao: 'NAC', prioridade: 'MEDIA', unidade: 'un' },
        botao: 'Incluir',
        aoEnviar: async (d, opId) => {
          const r = await api(`/api/projetos/${p.id}/materiais`, { metodo: 'POST', dados: { ...d, lista }, opId });
          avisar(`${r.nome} incluído.`);
          await carregar();
          return r;
        },
      }),
      editar: async (id) => {
        const m = mats.find((x) => String(x.id) === id);
        return formulario({
          titulo: `Editar ${m.nome}`,
          descricao: `ID ${m.codigo}. O ID não muda, mesmo se a categoria mudar.`,
          largo: true,
          campos: await camposMaterial(),
          valores: m,
          pedirMotivo: true,
          aoEnviar: async (d, opId) => {
            const r = await api(`/api/materiais/${m.id}`, { metodo: 'PUT', dados: { ...d, versao: m.versao }, opId });
            avisar('Material alterado.');
            await carregar();
            return r;
          },
        });
      },
      situacao: (id) => {
        const m = mats.find((x) => String(x.id) === id);
        return mudarSituacao({ nome: m.nome, ativo: m.ativo, url: `/api/materiais/${m.id}/situacao`, versao: m.versao, aoConcluir: carregar });
      },
      historico: (id) => { const m = mats.find((x) => String(x.id) === id); verHistorico('material', m.id, `${m.nome} (${m.codigo})`); },
      fechar: () => {
        const itens = mats.filter((m) => m.lista === 'PREVISTA' && m.ativo);
        const total = itens.reduce((s, m) => s + Number(m.total), 0);
        return confirmar({
          titulo: `Fechar lista prevista (${rev(p.fechamentos.length ? Math.max(...p.fechamentos.map((x) => x.revisao)) + 1 : 1)})`,
          descricao: `${itens.length} materiais, total de ${moeda(total)}. A lista vai para o Gerente e depois para o Diretor. Enquanto estiver em aprovação, os itens ficam bloqueados.`,
          botao: 'Enviar para aprovação',
          aoEnviar: async (_m, opId) => {
            const r = await api(`/api/projetos/${p.id}/fechamentos`, { metodo: 'POST', dados: {}, opId });
            avisar('Lista prevista enviada para aprovação.');
            await carregar();
            return r;
          },
        });
      },
      cancelarFech: (id) => {
        const x = p.fechamentos.find((y) => String(y.id) === id);
        return confirmar({
          titulo: `Cancelar fechamento ${rev(x.revisao)}`, descricao: 'A lista prevista volta a ficar livre para edição.', motivo: true, perigo: true, botao: 'Cancelar fechamento',
          aoEnviar: async (m, opId) => { await api(`/api/fechamentos/${x.id}/cancelar`, { metodo: 'POST', dados: { motivo: m, versao: x.versao }, opId }); avisar('Fechamento cancelado.'); await carregar(); return true; },
        });
      },
      verFech: async (id) => verFechamento(id, filtroAtivo() ? passa : null),
      limparFiltros: () => { f.busca = ''; f.categoria = ''; f.subproduto = ''; desenharFiltros(); desenharCorpo(); },
      solicitar: () => {
        const ids = selecionados(el);
        if (!ids.length) {
          avisar('Marque na lista os materiais que quer pedir.', 'erro');
          if (aba !== 'PREVISTA' && aba !== 'NAO_PREVISTA') { aba = p.situacao_lista === 'APROVADA' ? 'PREVISTA' : 'NAO_PREVISTA'; desenharCorpo(); }
          return null;
        }
        const marcados = mats.filter((m) => ids.includes(String(m.id)));
        const podem = marcados.filter(podePedir);
        if (!podem.length) {
          avisar('Os materiais marcados ainda não podem ser pedidos: os da lista prevista dependem da aprovação da lista.', 'erro');
          return null;
        }
        if (podem.length < marcados.length) avisar(`${marcados.length - podem.length} dos materiais marcados ficaram de fora: são da lista prevista, que ainda não foi aprovada.`, 'erro');
        return solicitarCompra(p, podem, carregar);
      },
    });

    await carregar();
    return { recarregar: carregar };
  },
};

// ---------------- Importar planilha de materiais ----------------
// Planilha da lista do projeto (CSV ou Excel). O cabeçalho é achado sozinho (a linha com NOME e
// QUANTIDADE; na planilha consolidada, a 7ª). Cada linha vai para a lista da coluna ORIGEM
// (prevista ou não prevista; vazia = prevista) e sempre vira um material novo, com ID novo.
const COLUNAS_PLANILHA = {
  origem: ['origem'], importacao: ['importacao'], categoria: ['categoria'], nome: ['nome', 'produto', 'material'],
  descricao: ['descricao'], observacoes: ['observacoes', 'observacao'], link: ['link'], quantidade: ['quantidade', 'qtd', 'qtde'],
  unidade: ['un', 'unidade', 'und'], preco: ['preco previsto', 'preco unitario', 'preco'], frete: ['frete previsto', 'frete'],
  total: ['valor total', 'total previsto', 'preco total', 'total'],
  prioridade: ['prioridade'], subproduto: ['subproduto'],
};
const chaveTexto = (s) => normal(String(s ?? '').trim()).replace(/[^a-z0-9]+/g, ' ').trim();
// Mesma regra do cadastro: sem acento, minúscula e cada palavra no singular.
const chaveCat = (v) => chaveTexto(v).split(' ').filter(Boolean).map((p) => {
  if (p.length <= 3) return p;
  if (/(oes|aes|aos)$/.test(p)) return `${p.slice(0, -3)}ao`;
  if (/eis$/.test(p)) return `${p.slice(0, -3)}el`;
  if (/ais$/.test(p)) return `${p.slice(0, -3)}al`;
  if (/ois$/.test(p)) return `${p.slice(0, -3)}ol`;
  if (/ns$/.test(p)) return `${p.slice(0, -2)}m`;
  if (/(res|zes)$/.test(p)) return p.slice(0, -2);
  if (/s$/.test(p) && !/ss$/.test(p)) return p.slice(0, -1);
  return p;
}).join(' ');
const numeroPlanilha = (v) => {
  let s = String(v ?? '').replace(/R\$|\s/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
};

function escolherPlanilha(ctx) {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = '.xlsx,.csv,.txt';
  inp.addEventListener('change', async () => {
    const arq = inp.files[0];
    if (!arq) return;
    try {
      await previaImportacao(ctx, arq.name, await lerPlanilha(arq));
    } catch (e) { avisar(e.message, 'erro'); }
  });
  inp.click();
}

// Campos que a importação lê, na ordem em que aparecem na janela "Qual coluna é o quê".
const CAMPOS_PLANILHA = [
  ['nome', 'Nome do material', true], ['quantidade', 'Quantidade', true], ['unidade', 'Unidade'], ['categoria', 'Categoria'],
  ['preco', 'Preço unitário'], ['total', 'Valor total (quantidade × preço + frete)'], ['frete', 'Frete'], ['descricao', 'Descrição'], ['observacoes', 'Observações'], ['link', 'Link'],
  ['prioridade', 'Prioridade'], ['subproduto', 'Subproduto'], ['origem', 'Origem (prevista ou não prevista)'], ['importacao', 'Importação (nacional ou importado)'],
];
const ROTULO_CAMPO = Object.fromEntries(CAMPOS_PLANILHA.map(([c, r]) => [c, r]));
// 0 -> A, 25 -> Z, 26 -> AA (como no Excel).
const letraColuna = (i) => { let s = ''; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
// A linha do cabeçalho é a que tem NOME e QUANTIDADE (na planilha consolidada, a 7ª).
const acharCabecalho = (linhas) => linhas.findIndex((l) => {
  const cs = (l || []).map(chaveTexto);
  return cs.includes('nome') && cs.some((c) => ['quantidade', 'qtd', 'qtde'].includes(c));
});
// Palpite de qual coluna é cada campo, pelos nomes no cabeçalho.
const adivinharColunas = (cabecalho) => {
  const cab = (cabecalho || []).map(chaveTexto);
  const col = {};
  for (const [campo, nomes] of Object.entries(COLUNAS_PLANILHA)) {
    for (const nome of nomes) { const i = cab.indexOf(nome); if (i >= 0 && col[campo] == null) col[campo] = i; }
  }
  return col;
};

// Janela "Qual coluna é o quê": a pessoa escolhe a linha do cabeçalho e a coluna de cada campo.
// Devolve { iCab, col } (iCab = -1: sem cabeçalho, os materiais começam na linha 1) ou null se cancelar.
function mapearColunas(linhas, atual, motivo = '') {
  const texto = (v) => String(v ?? '').trim();
  const candidatas = linhas.slice(0, 30).map((l, i) => ({ i, l: l || [] })).filter((x) => x.l.some((c) => texto(c)));
  const largura = Math.max(1, ...linhas.slice(0, 300).map((l) => (l || []).length));
  const iCab = atual?.iCab ?? (candidatas[0]?.i ?? -1);
  const inicial = atual?.col ?? adivinharColunas(linhas[iCab]);
  const resumoLinha = (l) => l.map(texto).filter(Boolean).join(' | ').slice(0, 90);
  const opcoes = (cab, sel) => h`<option value="">— não tem —</option>${Array.from({ length: largura }, (_, i) => {
    const nome = texto((cab || [])[i]);
    return h`<option value="${i}" ${sel === i ? seguro('selected') : ''}>Coluna ${letraColuna(i)}${nome ? ` · ${nome.slice(0, 40)}` : ''}</option>`;
  })}`;
  return dialogoEnvio({
    titulo: 'Qual coluna é o quê',
    descricao: `${motivo ? `${motivo} ` : ''}Escolha a linha do cabeçalho e diga em qual coluna está cada informação. Nome e Quantidade são obrigatórios; o resto é opcional.`,
    largo: true,
    botao: 'Continuar',
    corpo: h`<div class="campos">
      <label class="campo largo" for="map-cab"><span>Linha do cabeçalho</span><select name="cabecalho" id="map-cab">
        <option value="-1" ${iCab === -1 ? seguro('selected') : ''}>Sem cabeçalho: os materiais começam na linha 1</option>
        ${candidatas.map((x) => h`<option value="${x.i}" ${x.i === iCab ? seguro('selected') : ''}>Linha ${x.i + 1}: ${resumoLinha(x.l)}</option>`)}
      </select><small>Os materiais são lidos das linhas abaixo dela.</small></label>
      ${CAMPOS_PLANILHA.map(([campo, rotulo, obrig]) => h`<label class="campo" for="map-${campo}"><span>${rotulo}${obrig ? ' *' : ''}</span>
        <select name="col_${campo}" id="map-${campo}" data-campo="${campo}">${opcoes(linhas[iCab], inicial[campo])}</select></label>`)}
    </div>`,
    // Trocou a linha do cabeçalho: as colunas mostram os nomes dessa linha e o palpite é refeito.
    aoMontar: (_dlg, form) => form.elements.cabecalho.addEventListener('change', () => {
      const novo = Number(form.elements.cabecalho.value);
      const palpite = adivinharColunas(linhas[novo]);
      form.querySelectorAll('select[data-campo]').forEach((sel) => { sel.innerHTML = opcoes(linhas[novo], palpite[sel.dataset.campo]).toString(); });
    }),
    validar: (form) => {
      const falta = CAMPOS_PLANILHA.find(([campo, , obrig]) => obrig && form.elements[`col_${campo}`].value === '');
      if (falta) return `Escolha a coluna de "${falta[1]}".`;
      const usadas = CAMPOS_PLANILHA.map(([campo]) => form.elements[`col_${campo}`].value).filter((v) => v !== '');
      if (new Set(usadas).size !== usadas.length) return 'Cada coluna só pode ser usada para uma informação.';
      return null;
    },
    aoEnviar: async (form) => {
      const col = {};
      for (const [campo] of CAMPOS_PLANILHA) { const v = form.elements[`col_${campo}`].value; if (v !== '') col[campo] = Number(v); }
      return { iCab: Number(form.elements.cabecalho.value), col };
    },
  });
}

async function previaImportacao(ctx, nomeArquivo, linhas, mapa = null) {
  const { p, podeLista, aoConcluir } = ctx;
  let iCab;
  let col;
  if (mapa) ({ iCab, col } = mapa);
  else {
    iCab = acharCabecalho(linhas);
    if (iCab >= 0) col = adivinharColunas(linhas[iCab]);
    else {
      // Cabeçalho fora do padrão: a pessoa diz qual coluna é o quê.
      const m = await mapearColunas(linhas, null, 'Não achei as colunas NOME e QUANTIDADE no cabeçalho.');
      return m ? previaImportacao(ctx, nomeArquivo, linhas, m) : null;
    }
  }
  const [cats, unids] = await Promise.all([opcoesLista('CATEGORIA'), opcoesLista('UNIDADE')]);
  const porCat = new Map(cats.map((c) => [chaveCat(c.valor), c.valor]));
  const porUn = new Map(unids.map((u) => [chaveTexto(u.valor), u]));
  const UN = ['un', 'und', 'unid', 'unidade', 'unidades', 'pc', 'pca', 'peca', 'pecas', 'pcs'];
  const valor = (l, campo) => (col[campo] == null ? '' : String(l[col[campo]] ?? '').trim());

  // Cada linha vira um item com os dados lidos da planilha; o que faltar a pessoa completa na prévia.
  const itens = [];
  linhas.slice(iCab + 1).forEach((l, k) => {
    if (!l || !valor(l, 'nome')) return; // linha vazia
    const linha = iCab + 2 + k;
    const origem = chaveTexto(valor(l, 'origem'));
    let lista = origem.includes('nao prev') ? 'NAO_PREVISTA' : 'PREVISTA';
    // Só uma das listas aceita material agora: a linha vai para ela (a pessoa vê e pode trocar).
    if (!podeLista(lista) && podeLista(lista === 'PREVISTA' ? 'NAO_PREVISTA' : 'PREVISTA')) lista = lista === 'PREVISTA' ? 'NAO_PREVISTA' : 'PREVISTA';
    const catTxt = valor(l, 'categoria');
    const unTxt = valor(l, 'unidade');
    let unChave = chaveTexto(unTxt.replace(/^[0-9]+([.,][0-9]+)?\s*/, ''));
    if (!unChave || UN.includes(unChave)) unChave = 'un';
    const quantidade = numeroPlanilha(valor(l, 'quantidade'));
    const frete = numeroPlanilha(valor(l, 'frete')) ?? 0;
    // Preço unitário: da coluna de preço; sem ele, sai do valor total ((total − frete) ÷ quantidade).
    let preco = numeroPlanilha(valor(l, 'preco'));
    const totalPlanilha = numeroPlanilha(valor(l, 'total'));
    let notaTotal = '';
    if (preco == null && totalPlanilha != null) {
      if (Number.isNaN(totalPlanilha) || totalPlanilha < frete) preco = NaN;
      else if (quantidade > 0 && !Number.isNaN(frete)) {
        preco = Math.round(((totalPlanilha - frete) / quantidade) * 100) / 100;
        // O preço é guardado em centavos: se o total não fechar exato, o valor da planilha fica anotado.
        if (Math.abs(preco * quantidade + frete - totalPlanilha) > 0.009) notaTotal = `Valor total na planilha: ${moeda(totalPlanilha)} (preço unitário arredondado para centavos).`;
      }
    }
    let link = valor(l, 'link');
    let observacoes = [valor(l, 'observacoes'), notaTotal].filter(Boolean).join('\n');
    if (link && !/^https?:\/\/\S+$/i.test(link)) { observacoes = [observacoes, `Link: ${link}`].filter(Boolean).join('\n'); link = ''; }
    const prio = chaveTexto(valor(l, 'prioridade'));
    itens.push({
      linha,
      planilha: { categoria: catTxt, unidade: unTxt },
      dados: {
        linha, lista, nome: valor(l, 'nome'), categoria: porCat.get(chaveCat(catTxt)) || '',
        descricao: valor(l, 'descricao').slice(0, 2000), observacoes: observacoes.slice(0, 2000),
        link: link.slice(0, 1000), subproduto: valor(l, 'subproduto').slice(0, 100),
        quantidade, unidade: porUn.get(unChave)?.valor || '',
        preco: preco ?? 0, frete,
        importacao: chaveTexto(valor(l, 'importacao')).startsWith('imp') ? 'IMP' : 'NAC',
        prioridade: prio.startsWith('alt') ? 'ALTA' : prio.startsWith('bai') ? 'BAIXA' : 'MEDIA',
      },
    });
  });
  if (!itens.length) {
    const m = await mapearColunas(linhas, { iCab, col }, 'Nenhum material abaixo do cabeçalho com essas colunas.');
    return m ? previaImportacao(ctx, nomeArquivo, linhas, m) : null;
  }

  // Conferência de cada linha (refeita a cada alteração na prévia).
  const unDe = (v) => unids.find((u) => u.valor === v);
  const conferir = (i) => {
    const d = i.dados;
    const pr = [];
    if (!d.nome.trim()) pr.push('sem nome');
    else if (d.nome.length > 160) pr.push('nome com mais de 160 caracteres');
    if (!podeLista(d.lista)) pr.push(d.lista === 'PREVISTA' ? 'a lista prevista não está em edição' : 'a lista não prevista ainda não está liberada');
    if (!d.categoria) pr.push(i.planilha.categoria ? `categoria "${i.planilha.categoria}" não está no cadastro: escolha uma` : 'escolha a categoria');
    const un = unDe(d.unidade);
    if (!un) pr.push(i.planilha.unidade ? `unidade "${i.planilha.unidade}" não está no cadastro: escolha uma` : 'escolha a unidade');
    if (!(d.quantidade > 0)) pr.push('preencha a quantidade');
    else if (un && !un.fracionavel && !Number.isInteger(d.quantidade)) pr.push(`a unidade "${un.valor}" pede quantidade inteira`);
    if (!(d.preco >= 0)) pr.push('preço inválido');
    if (!(d.frete >= 0)) pr.push('frete inválido');
    i.problemas = pr;
    return i;
  };
  itens.forEach(conferir);

  const listasLivres = ['PREVISTA', 'NAO_PREVISTA'].filter(podeLista);
  const NOME_LISTA = { PREVISTA: 'Prevista', NAO_PREVISTA: 'Não prevista' };
  const numCampo = (v) => (Number.isFinite(v) ? String(v).replace('.', ',') : '');
  const opcoes = (lista, atual, vazio) => h`${vazio ? h`<option value="">${vazio}</option>` : ''}${lista.map((v) => h`<option value="${v}" ${v === atual ? seguro('selected') : ''}>${v}</option>`)}`;
  let soProblemas = itens.some((i) => i.problemas.length);
  const situacao = (i) => (i.problemas.length ? h`<span class="texto-perigo">${i.problemas.join('; ')}</span>` : h`<span class="selo">Pronto</span>`);
  const desenharTabela = () => tabela({
    linhas: soProblemas ? itens.filter((i) => i.problemas.length) : itens,
    chave: 'linha',
    vazio: 'Nenhuma linha com problema: tudo pronto para importar.',
    classeLinha: (i) => (i.problemas.length ? 'linha-problema' : ''),
    colunas: [
      { titulo: 'Linha', classe: 'num', valor: (i) => String(i.linha) },
      { titulo: 'Lista', valor: (i) => (listasLivres.length > 1
        ? h`<select data-linha="${i.linha}" data-campo="lista" aria-label="Lista da linha ${i.linha}">${listasLivres.map((v) => h`<option value="${v}" ${v === i.dados.lista ? seguro('selected') : ''}>${NOME_LISTA[v]}</option>`)}</select>`
        : NOME_LISTA[i.dados.lista]) },
      // A situação fica embaixo do nome: o que falta na linha aparece sem rolar a tabela para o lado.
      { titulo: 'Material e situação', valor: (i) => h`<input data-linha="${i.linha}" data-campo="nome" value="${i.dados.nome}" maxlength="160" aria-label="Nome da linha ${i.linha}">
        ${i.dados.descricao ? h`<span class="sub">${i.dados.descricao.slice(0, 120)}</span>` : ''}<span class="import-status" data-status="${i.linha}">${situacao(i)}</span>` },
      { titulo: 'Categoria', valor: (i) => h`<select data-linha="${i.linha}" data-campo="categoria" aria-label="Categoria da linha ${i.linha}">${opcoes(cats.map((c) => c.valor), i.dados.categoria, 'Escolha…')}</select>
        ${i.planilha.categoria && i.planilha.categoria !== i.dados.categoria ? h`<span class="sub">na planilha: ${i.planilha.categoria}</span>` : ''}` },
      { titulo: 'Qtd. e unidade', valor: (i) => h`<span class="import-qtd"><input data-linha="${i.linha}" data-campo="quantidade" value="${numCampo(i.dados.quantidade)}" inputmode="decimal" aria-label="Quantidade da linha ${i.linha}">
        <select data-linha="${i.linha}" data-campo="unidade" aria-label="Unidade da linha ${i.linha}">${opcoes(unids.map((u) => u.valor), i.dados.unidade, '—')}</select></span>
        ${i.planilha.unidade && i.planilha.unidade !== i.dados.unidade ? h`<span class="sub">na planilha: ${i.planilha.unidade}</span>` : ''}` },
      { titulo: 'Preço un. e frete', valor: (i) => h`<span class="import-qtd"><input data-linha="${i.linha}" data-campo="preco" value="${numCampo(i.dados.preco)}" inputmode="decimal" aria-label="Preço da linha ${i.linha}">
        <input data-linha="${i.linha}" data-campo="frete" value="${numCampo(i.dados.frete)}" inputmode="decimal" aria-label="Frete da linha ${i.linha}" placeholder="frete"></span>
        <span class="sub" data-total="${i.linha}">${Number(i.dados.quantidade) > 0 && i.dados.preco >= 0 ? `total ${moeda(i.dados.preco * i.dados.quantidade + (i.dados.frete || 0))}` : ''}</span>` },
    ],
  });
  const prontos = () => itens.filter((i) => !i.problemas.length);
  const textoContagem = () => {
    const ok = prontos();
    const nPrev = ok.filter((i) => i.dados.lista === 'PREVISTA').length;
    const falta = itens.length - ok.length;
    return `${ok.length} de ${itens.length} ${itens.length === 1 ? 'linha pronta' : 'linhas prontas'} (${nPrev} previstas, ${ok.length - nPrev} não previstas)${falta ? `. Faltam dados em ${falta}: complete abaixo (as que ficarem com problema não são importadas)` : ''}.`;
  };
  const textoBotao = () => { const n = prontos().length; return n ? `Importar ${n} ${n === 1 ? 'material' : 'materiais'}` : 'Nada para importar'; };

  let ajustar = false;
  const usadas = CAMPOS_PLANILHA.filter(([c]) => col[c] != null).map(([c]) => `${ROTULO_CAMPO[c]} = ${letraColuna(col[c])}`).join(' · ');
  const r = await dialogoEnvio({
    titulo: `Importar planilha · ${nomeArquivo}`,
    descricao: 'Confira as linhas e complete o que faltou na planilha. Cada linha vira um material novo, com ID gerado pelo sistema.',
    largo: true,
    botao: textoBotao(),
    corpo: h`<div class="filtros"><p class="sub">Colunas lidas: ${usadas}.</p><span class="espaco"></span>
        <button type="button" class="btn" data-ajustar>Ajustar colunas</button></div>
      <p class="nota" data-contagem>${textoContagem()}</p>
      <div class="filtros import-massa">
        <label>Categoria para as linhas sem categoria<select data-massa="categoria">${opcoes(cats.map((c) => c.valor), '', 'Escolha…')}</select></label>
        <button type="button" class="btn" data-aplicar="categoria">Aplicar</button>
        <label>Unidade para as linhas sem unidade<select data-massa="unidade">${opcoes(unids.map((u) => u.valor), '', 'Escolha…')}</select></label>
        <button type="button" class="btn" data-aplicar="unidade">Aplicar</button>
        <label class="check"><input type="checkbox" data-so-problemas ${soProblemas ? seguro('checked') : ''}> Só linhas com problema</label>
      </div>
      <div class="import-edit" data-tabela>${desenharTabela()}</div>`,
    validar: () => (prontos().length ? null : 'Nenhuma linha está pronta para importar. Complete os dados que faltam nas linhas ou use "Ajustar colunas".'),
    aoMontar: (dlg) => {
      const enviar = dlg.querySelector('button[type="submit"]');
      const atualizarTopo = () => {
        dlg.querySelector('[data-contagem]').textContent = textoContagem();
        if (!enviar.disabled) enviar.textContent = textoBotao();
      };
      const redesenhar = () => { dlg.querySelector('[data-tabela]').innerHTML = desenharTabela().toString(); atualizarTopo(); };
      dlg.querySelector('[data-ajustar]').addEventListener('click', () => { ajustar = true; dlg.close(); });
      dlg.querySelector('[data-so-problemas]').addEventListener('change', (ev) => { soProblemas = ev.target.checked; redesenhar(); });
      dlg.querySelectorAll('[data-aplicar]').forEach((b) => b.addEventListener('click', () => {
        const campo = b.dataset.aplicar;
        const v = dlg.querySelector(`[data-massa="${campo}"]`).value;
        if (!v) return;
        const ok = campo === 'categoria' ? (x) => Boolean(x) : (x) => Boolean(unDe(x));
        itens.filter((i) => !ok(i.dados[campo])).forEach((i) => { i.dados[campo] = v; conferir(i); });
        redesenhar();
      }));
      // Edição de uma célula: atualiza o item, confere a linha e o topo, sem redesenhar a tabela (não perde o foco).
      const editar = (ev) => {
        const { linha, campo } = ev.target.dataset;
        if (!linha || !campo) return;
        const i = itens.find((x) => String(x.linha) === linha);
        const v = ev.target.value;
        i.dados[campo] = ['quantidade', 'preco', 'frete'].includes(campo) ? (numeroPlanilha(v) ?? (campo === 'quantidade' ? null : 0)) : v;
        conferir(i);
        const tr = ev.target.closest('tr');
        tr?.classList.toggle('linha-problema', i.problemas.length > 0);
        const st = dlg.querySelector(`[data-status="${linha}"]`);
        if (st) st.innerHTML = situacao(i).toString();
        const tot = dlg.querySelector(`[data-total="${linha}"]`);
        if (tot) tot.textContent = Number(i.dados.quantidade) > 0 && i.dados.preco >= 0 ? `total ${moeda(i.dados.preco * i.dados.quantidade + (i.dados.frete || 0))}` : '';
        atualizarTopo();
      };
      dlg.querySelector('[data-tabela]').addEventListener('input', editar);
      dlg.querySelector('[data-tabela]').addEventListener('change', editar);
    },
    aoEnviar: async (_form, opId) => {
      const dados = prontos().map((i) => ({ ...i.dados, nome: i.dados.nome.trim(), preco: Math.round(i.dados.preco * 100) / 100, frete: Math.round((i.dados.frete || 0) * 100) / 100 }));
      const res = await api(`/api/projetos/${p.id}/materiais/importar`, { metodo: 'POST', opId, dados: { itens: dados } });
      avisar(`Importados: ${res.previstos} previstos e ${res.nao_previstos} não previstos.`);
      await aoConcluir();
      return res;
    },
  });
  if (!ajustar) return r;
  const m = await mapearColunas(linhas, { iCab, col });
  return m ? previaImportacao(ctx, nomeArquivo, linhas, m) : null;
}

export function resumoEstados(x) {
  if (x.cancelado) return h`<span class="selo off">Cancelado</span>`;
  const est = x.estados || [];
  if (x.entregues && x.entregues === x.itens) return h`<span class="selo">Entregue</span>`;
  if (est.length === 1) return selo(ESTADOS_ITEM, est[0]);
  return h`<span class="selo info">Parcial</span><span class="sub">${est.map((e) => ESTADOS_ITEM[e]?.[0] || e).join(', ')}</span>`;
}

// filtro: função opcional (o filtro da página do projeto) para mostrar só parte dos itens.
export async function verFechamento(id, filtro = null) {
  const f = await api(`/api/fechamentos/${id}`);
  const itens = filtro ? f.itens.filter(filtro) : f.itens;
  painel({
    titulo: `${f.projeto_nome}: lista prevista ${rev(f.revisao)}`,
    descricao: `${filtro ? `${itens.length} de ` : ''}${f.itens.length} itens · ${moeda(f.total)} · enviada por ${f.enviado_por_nome || '—'} em ${dataHora(f.enviado_em)}`,
    lateral: true,
    corpo: h`${tabela({
      linhas: itens,
      vazio: 'Nenhum item desta revisão passa no filtro.',
      colunas: [
        { titulo: 'Material', valor: (i) => h`<strong>${i.nome}</strong><span class="sub">${i.categoria}</span>${codigoPequeno(i.codigo)}` },
        { titulo: 'Qtd.', classe: 'num', valor: (i) => `${num(i.quantidade)} ${i.unidade}` },
        { titulo: 'Preço un.', classe: 'num', valor: (i) => moeda(i.preco) },
        { titulo: 'Frete', classe: 'num', valor: (i) => (Number(i.frete) ? moeda(i.frete) : '—') },
        { titulo: 'Total', classe: 'num', valor: (i) => moeda(i.total) },
      ],
    })}
    <h3>Decisões</h3>
    <ul class="historico">${f.decisoes.map((d) => h`<li><div class="quando">${dataHora(d.data)} · ${d.usuario_nome || ''}</div><strong>${d.etapa}: ${d.resultado}</strong>${d.motivo ? h`<div class="motivo">${d.motivo}</div>` : ''}</li>`)}</ul>`,
  });
}

// Cria o pedido a partir dos materiais marcados. Mostra antes o que vai direto para cotação e o que precisa de aprovação.
function solicitarCompra(p, materiais, aoConcluir) {
  // Funcionário do projeto: todo item passa pelo Gerente antes da cotação, mesmo previsto e já aprovado na lista.
  const viaGerente = Boolean(p.funcionario);
  const linha = (m) => {
    const aprovado = m.aprovado_quantidade != null && !viaGerente ? Number(m.aprovado_quantidade) : null;
    return h`<tr data-mat="${m.id}">
      <td data-rotulo="Material"><strong>${m.nome}</strong>${codigoPequeno(m.codigo)}</td>
      <td data-rotulo="Quantidade"><input class="qtd" name="q-${m.id}" inputmode="decimal" value="${String(m.quantidade).replace('.', ',')}" data-aprovado="${aprovado ?? ''}" aria-label="Quantidade de ${m.nome}"> ${m.unidade}</td>
      <td data-rotulo="Caminho" data-caminho>${viaGerente ? h`<span class="selo alerta">Gerente aprova antes da cotação</span>`
        : m.lista === 'NAO_PREVISTA' ? h`<span class="selo alerta">Gerente e Diretor aprovam</span>` : h`<span class="selo info">Direto para cotação</span>`}</td>
    </tr>`;
  };
  return dialogoEnvio({
    titulo: `Solicitar compra · ${p.nome}`,
    descricao: viaGerente
      ? 'Seu pedido vai primeiro para o Gerente do projeto (mesmo os itens previstos já aprovados). Depois da aprovação, segue para a cotação de Suprimentos.'
      : 'Itens previstos dentro do aprovado vão direto para cotação. Não previstos, ou previstos acima do aprovado, passam pelo Gerente e pelo Diretor.',
    largo: true,
    botao: 'Enviar pedido',
    corpo: h`<div class="tabela-caixa"><table><thead><tr><th>Material</th><th>Quantidade</th><th>Caminho</th></tr></thead><tbody>${materiais.map(linha)}</tbody></table></div>
      <div class="campos">
        <label class="campo"><span>Data desejada</span><input type="date" name="data_desejada" min="${hojeISO()}"></label>
        <label class="campo largo"><span>Observações para Suprimentos</span><textarea name="observacoes" maxlength="2000"></textarea></label>
      </div>`,
    aoMontar: (dlg) => {
      dlg.addEventListener('input', (ev) => {
        const inp = ev.target.closest('.qtd');
        if (!inp || inp.dataset.aprovado === '') return;
        const v = Number(String(inp.value).replace(/\./g, '').replace(',', '.'));
        const acima = v > Number(inp.dataset.aprovado);
        inp.closest('tr').querySelector('[data-caminho]').innerHTML = (acima
          ? h`<span class="selo alerta">Acima do aprovado (${num(inp.dataset.aprovado)}): Gerente e Diretor aprovam</span>`
          : h`<span class="selo info">Direto para cotação</span>`).toString();
      });
    },
    aoEnviar: async (form, opId) => {
      const r = await api('/api/pedidos', {
        metodo: 'POST',
        opId,
        dados: {
          centro_id: p.id,
          data_desejada: form.elements.data_desejada.value,
          observacoes: form.elements.observacoes.value,
          materiais: materiais.map((m) => ({ material_id: m.id, quantidade: form.elements[`q-${m.id}`].value })),
        },
      });
      avisar(`Pedido ${r.codigo} enviado.`);
      await aoConcluir();
      location.hash = `#/pedido?id=${r.id}`;
      return r;
    },
  });
}


// Para os testes.
export { letraColuna, acharCabecalho, adivinharColunas };
