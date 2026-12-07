// Financeiro ERP, fase 2A (docs/financeiro-erp.md): telas na seção Financeiro teste.
// Painel, Contas a pagar e a receber (títulos, baixas em lote, cancelar, renegociar), Baixas e
// adiantamentos, Contas bancárias (movimentos, avulsos, transferências), Cadastros (plano de contas,
// pessoas, áreas e projetos, recorrências) e Razão (balancete e lançamentos).
// Simulação isolada: os cadastros (fornecedores, clientes, colaboradores, áreas, projetos) são próprios
// da simulação, vindos de /api/fin/pessoas e /api/fin/centros. Nada do sistema real aparece aqui.
import {
  api, h, avisar, formulario, dialogoEnvio, tabela, acoes, aoClicar, aoDigitar, cabecalho, abas, numeros, moeda, dataBR, normal,
  selo, confirmar, campoHtml, selecionados, hojeISO,
} from '../ui.js';

const STATUS = {
  PREVISTO: ['Previsto', 'off'], EM_ABERTO: ['Em aberto', 'info'], PARCIAL: ['Parcial', 'alerta'], LIQUIDADO: ['Liquidado', 'ok'],
  VENCIDO: ['Vencido', 'perigo'], CANCELADO: ['Cancelado', 'off'], EXCEDENTE: ['Excedente – revisar', 'perigo'],
};
const FORMAS = [['', '—'], ['BOLETO', 'Boleto'], ['PIX', 'PIX'], ['TED', 'TED'], ['CARTAO', 'Cartão'], ['DEBITO_AUTOMATICO', 'Débito automático'], ['DINHEIRO', 'Dinheiro']];
const TIPOS_CONTA = { CORRENTE: 'Conta corrente', POUPANCA: 'Poupança', APLICACAO: 'Aplicação', CAIXA: 'Caixa', CARTAO: 'Cartão' };
const opcoesDe = (lista) => lista.map(([valor, rotulo]) => ({ valor, rotulo }));
const somaMeses = (iso, n) => {
  const [a, m, d] = iso.split('-').map(Number);
  const alvo = new Date(Date.UTC(a, m - 1 + n, 1));
  const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
  alvo.setUTCDate(Math.min(d, ultimo));
  return alvo.toISOString().slice(0, 10);
};
const centavos = (v) => {
  const t = String(v ?? '').trim().replace(/\s|R\$/g, '');
  return Math.round(Number((t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t) || 0) * 100);
};

const contasPlano = () => api('/api/fin/contas');
const centrosSim = async (tipo) => (await api(`/api/fin/centros?tipo=${tipo}`)).filter((c) => c.ativo).map((c) => ({ valor: c.id, rotulo: c.nome }));
const pessoasSim = async (tipo) => (await api(`/api/fin/pessoas?tipo=${tipo}`)).filter((p) => p.ativo).map((p) => ({ valor: p.id, rotulo: p.nome }));
const TIPOS_PESSOA = [['FORNECEDOR', 'Fornecedores'], ['CLIENTE', 'Clientes'], ['COLABORADOR', 'Colaboradores']];
const NOME_PESSOA = { FORNECEDOR: 'fornecedor', CLIENTE: 'cliente', COLABORADOR: 'colaborador' };
const contasBancarias = () => api('/api/fin/contas-bancarias');
const analiticas = (lista, tipos) => lista.filter((k) => k.analitica && k.ativo && !k.bancaria && (!tipos || tipos.includes(k.tipo)))
  .map((k) => ({ valor: k.id, rotulo: `${k.codigo} ${k.nome}` }));

// ---------------- Painel ----------------
export const finPainel = {
  titulo: 'Painel financeiro', entidades: ['fin_teste'],
  async montar(el) {
    const desenhar = async () => {
      const r = await api('/api/fin/resumo');
      el.innerHTML = h`${cabecalho('Painel financeiro', 'Saldos das contas e o que está em aberto. Tudo calculado a partir das baixas e dos movimentos.')}
        <div class="acoes-lista"><button class="btn btn-perigo" data-acao="zerar">Zerar simulação</button></div>
        ${numeros([['Caixa (todas as contas)', moeda(r.caixa), '', 'fin-bancos'], ['A pagar em aberto', moeda(r.a_pagar), r.vencidos_pagar ? `${r.vencidos_pagar} vencido(s)` : '', 'fin-pagar'],
          ['A receber em aberto', moeda(r.a_receber), r.vencidos_receber ? `${r.vencidos_receber} vencido(s)` : '', 'fin-receber']])}
        <section class="bloco"><h2>Saldo por conta</h2>${tabela({ linhas: r.contas, vazio: 'Cadastre a primeira conta bancária em Contas bancárias.', colunas: [
          { titulo: 'Conta', valor: (c) => h`<a href="#/fin-bancos?id=${c.id}">${c.nome}</a>` },
          { titulo: 'Saldo', classe: 'num', valor: (c) => moeda(c.saldo) },
        ] })}</section>`.toString();
    };
    aoClicar(el, {
      zerar: () => formulario({
        titulo: 'Zerar simulação',
        descricao: 'Apaga tudo o que foi cadastrado e lançado no Financeiro teste (contas bancárias, pessoas, áreas, projetos, títulos, baixas, razão) e volta ao plano de contas inicial. Não mexe em nada do sistema de verdade.',
        campos: [{ nome: 'confirmacao', rotulo: 'Digite ZERAR para confirmar', obrigatorio: true, max: 10 }],
        botao: 'Zerar',
        aoEnviar: async (d, opId) => { const r = await api('/api/fin/zerar', { metodo: 'POST', opId, dados: d }); avisar('Simulação zerada.'); await desenhar(); return r; },
      }),
    });
    await desenhar();
    return { recarregar: desenhar };
  },
};

// ---------------- Títulos ----------------
async function novoTitulo(tipo, aoConcluir) {
  const pagar = tipo === 'PAGAR';
  const [plano, areas, projetos, fornecedores, clientes, colaboradores] = await Promise.all([
    contasPlano(), centrosSim('AREA'), centrosSim('PROJETO'), pagar ? pessoasSim('FORNECEDOR') : [], pagar ? [] : pessoasSim('CLIENTE'), pagar ? pessoasSim('COLABORADOR') : [],
  ]);
  const favorecidos = pagar
    ? [...fornecedores.map((p) => ({ valor: `f:${p.valor}`, rotulo: p.rotulo })), ...colaboradores.map((p) => ({ valor: `u:${p.valor}`, rotulo: `Colaborador: ${p.rotulo}` }))]
    : clientes.map((p) => ({ valor: `c:${p.valor}`, rotulo: p.rotulo }));
  return formulario({
    titulo: pagar ? 'Nova conta a pagar' : 'Nova conta a receber',
    descricao: 'Lança por competência. O pagamento ou recebimento é a baixa, que move o caixa.',
    largo: true,
    campos: [
      { nome: 'favorecido', rotulo: pagar ? 'Fornecedor ou colaborador' : 'Cliente', tipo: 'select', vazio: 'Nenhum', opcoes: favorecidos, largo: true,
        ajuda: 'Da simulação: cadastre em Cadastros › Pessoas.' },
      { nome: 'descricao', rotulo: 'Descrição', obrigatorio: true, max: 200, largo: true },
      { nome: 'conta_id', rotulo: pagar ? 'Conta de despesa ou custo' : 'Conta de receita', tipo: 'select', obrigatorio: true, largo: true,
        opcoes: analiticas(plano, pagar ? ['DESPESA', 'CUSTO', 'DEDUCAO', 'FINANCEIRA', 'IR', 'ATIVO'] : ['RECEITA', 'FINANCEIRA']) },
      { nome: 'valor', rotulo: 'Valor total', tipo: 'moeda', obrigatorio: true },
      { nome: 'documento', rotulo: 'Documento / NF', max: 60 },
      { nome: 'emissao', rotulo: 'Emissão', tipo: 'data', obrigatorio: true },
      { nome: 'competencia', rotulo: 'Competência', tipo: 'data', obrigatorio: true, ajuda: 'Mês em que entra na DRE.' },
      { nome: 'vencimento', rotulo: 'Vencimento (1ª parcela)', tipo: 'data', obrigatorio: true },
      { nome: 'parcelas', rotulo: 'Parcelas mensais', tipo: 'numero', min: 1, ajuda: 'Divide o valor em parcelas iguais, uma por mês.' },
      { nome: 'area_id', rotulo: 'Área (centro de custo)', tipo: 'select', vazio: 'Nenhuma', opcoes: areas },
      { nome: 'projeto_id', rotulo: 'Projeto', tipo: 'select', vazio: 'Nenhum', opcoes: projetos },
      { nome: 'forma', rotulo: 'Forma de pagamento', tipo: 'select', vazio: false, opcoes: opcoesDe(FORMAS) },
      { nome: 'previsto', rotulo: 'Só previsto (ainda não confirmado: não lança nem entra no em aberto)', tipo: 'checkbox', largo: true },
      { nome: 'observacoes', rotulo: 'Observações', tipo: 'textarea', max: 2000 },
    ],
    valores: { emissao: hojeISO(), competencia: hojeISO(), vencimento: hojeISO(), parcelas: 1 },
    botao: 'Lançar',
    aoEnviar: async (d, opId) => {
      const [k, fid] = String(d.favorecido || ':').split(':');
      const n = Math.max(1, Number(d.parcelas || 1));
      const total = centavos(d.valor);
      const base = Math.floor(total / n);
      const parcelas = n > 1 ? Array.from({ length: n }, (_, i) => ({ vencimento: somaMeses(d.vencimento, i), valor: ((i === n - 1 ? total - base * (n - 1) : base) / 100).toFixed(2) })) : undefined;
      const r = await api('/api/fin/titulos', {
        metodo: 'POST', opId,
        dados: {
          tipo, fornecedor_id: k === 'f' ? fid : '', colaborador_id: k === 'u' ? fid : '', cliente_id: k === 'c' ? fid : '', descricao: d.descricao, documento: d.documento,
          conta_id: d.conta_id, valor: d.valor, emissao: d.emissao, competencia: d.competencia, vencimento: d.vencimento, parcelas,
          area_id: d.area_id, projeto_id: d.projeto_id, forma: d.forma, previsto: d.previsto, observacoes: d.observacoes,
        },
      });
      avisar(r.length > 1 ? `${r.length} parcelas lançadas (${r[0].codigo}…).` : `${r[0].codigo} lançado.`);
      await aoConcluir?.(); return r;
    },
  });
}

// Baixa de um ou vários títulos do mesmo lado. Valor acima do saldo vira adiantamento.
async function baixar(titulos, tipo, aoConcluir) {
  const contas = (await contasBancarias()).filter((c) => c.ativo);
  if (!contas.length) return avisar('Cadastre uma conta bancária antes (Contas bancárias).', 'erro');
  const pagar = tipo === 'PAGAR';
  const um = titulos.length === 1;
  return dialogoEnvio({
    titulo: pagar ? `Registrar pagamento${um ? `: ${titulos[0].codigo}` : ` de ${titulos.length} títulos`}` : `Registrar recebimento${um ? `: ${titulos[0].codigo}` : ` de ${titulos.length} títulos`}`,
    descricao: 'O caixa da conta muda junto. Valor acima do saldo vira adiantamento do mesmo favorecido.',
    largo: true, botao: 'Registrar',
    corpo: h`<div class="campos">
      ${campoHtml({ nome: 'conta_bancaria_id', rotulo: 'Conta', tipo: 'select', vazio: false, opcoes: contas.map((c) => ({ valor: c.id, rotulo: `${c.nome} · saldo ${moeda(c.saldo)}` })) })}
      ${campoHtml({ nome: 'data', rotulo: 'Data', tipo: 'data', obrigatorio: true }, hojeISO())}
      </div>
      ${tabela({ linhas: titulos, colunas: [
        { titulo: 'Título', valor: (t) => h`<strong>${t.codigo}</strong><span class="sub">${t.descricao} · ${t.favorecido_nome || '—'}</span>` },
        { titulo: 'Saldo', classe: 'num', valor: (t) => moeda(t.saldo) },
        { titulo: 'Valor', valor: (t) => h`<input name="principal_${t.id}" inputmode="decimal" value="${String(Number(t.saldo).toFixed(2)).replace('.', ',')}" aria-label="Valor">` },
        { titulo: 'Juros + multa', valor: (t) => h`<input name="juros_${t.id}" inputmode="decimal" value="" aria-label="Juros">` },
        { titulo: 'Desconto', valor: (t) => h`<input name="desconto_${t.id}" inputmode="decimal" value="" aria-label="Desconto">` },
        { titulo: 'Tarifa', valor: (t) => h`<input name="tarifa_${t.id}" inputmode="decimal" value="" aria-label="Tarifa">` },
      ] })}
      <div class="campos">${campoHtml({ nome: 'observacao', rotulo: 'Observação', tipo: 'textarea', max: 1000 })}</div>`,
    aoEnviar: async (form, opId) => {
      const v = (n) => form.elements[n]?.value || '';
      const r = await api('/api/fin/baixas', {
        metodo: 'POST', opId,
        dados: {
          sentido: pagar ? 'PAGAMENTO' : 'RECEBIMENTO', conta_bancaria_id: v('conta_bancaria_id'), data: v('data'), observacao: v('observacao'),
          itens: titulos.map((t) => ({ titulo_id: t.id, principal: v(`principal_${t.id}`), juros: v(`juros_${t.id}`) || 0, desconto: v(`desconto_${t.id}`) || 0, tarifa: v(`tarifa_${t.id}`) || 0 })),
        },
      });
      avisar(`${r.codigo} registrada: ${moeda(r.valor)}.`);
      await aoConcluir?.(); return r;
    },
  });
}

async function detalheTitulo(t, aoConcluir) {
  const d = await api(`/api/fin/titulos/${t.id}`);
  return dialogoEnvio({
    titulo: `${d.codigo}: ${d.descricao}`, largo: true, botao: 'Fechar',
    corpo: h`<dl class="ficha">
        <div><dt>Favorecido</dt><dd>${d.favorecido_nome || '—'}</dd></div><div><dt>Conta</dt><dd>${d.conta_codigo} ${d.conta_nome}</dd></div>
        <div><dt>Valor</dt><dd>${moeda(d.valor)}</dd></div><div><dt>Liquidado</dt><dd>${moeda(d.liquidado)}</dd></div><div><dt>Saldo</dt><dd>${moeda(d.saldo)}</dd></div>
        <div><dt>Situação</dt><dd>${selo(STATUS, d.status)}</dd></div>
        <div><dt>Emissão · competência · vencimento</dt><dd>${dataBR(d.emissao)} · ${dataBR(d.competencia)} · ${dataBR(d.vencimento)}</dd></div>
        <div><dt>Origem</dt><dd>${d.origem}${d.parcelas > 1 ? ` · parcela ${d.parcela}/${d.parcelas}` : ''}</dd></div>
        ${d.cancelado_em ? h`<div><dt>Cancelado</dt><dd>${d.motivo_cancelamento}</dd></div>` : ''}
      </dl>
      <h3>Rateio</h3>${tabela({ linhas: (d.rateio || []).map((r, i) => ({ ...r, id: i })), colunas: [
        { titulo: 'Área', valor: (r) => r.area || '—' }, { titulo: 'Projeto', valor: (r) => r.projeto || '—' }, { titulo: 'Valor', classe: 'num', valor: (r) => moeda(r.valor) }] })}
      <h3>Baixas</h3>${tabela({ linhas: d.baixas, vazio: 'Nenhuma baixa.', colunas: [
        { titulo: 'Baixa', valor: (b) => h`${b.codigo}${b.estornada_em ? h`<span class="sub texto-perigo">estornada</span>` : ''}` },
        { titulo: 'Data', valor: (b) => dataBR(b.data) }, { titulo: 'Conta', valor: (b) => b.conta_nome },
        { titulo: 'Principal', classe: 'num', valor: (b) => moeda(b.principal) },
        { titulo: 'Juros / desc. / tarifa', classe: 'num', valor: (b) => `${moeda(Number(b.juros) + Number(b.multa))} / ${moeda(b.desconto)} / ${moeda(b.tarifa)}` }] })}`,
    aoEnviar: async () => { await aoConcluir?.(); return true; },
  });
}

const telaTitulos = (tipo) => ({
  titulo: tipo === 'PAGAR' ? 'Contas a pagar' : 'Contas a receber', entidades: ['fin_teste'],
  async montar(el) {
    const pagar = tipo === 'PAGAR';
    let dados = [];
    let filtro = 'abertos';
    let busca = '';
    const abertos = (t) => ['EM_ABERTO', 'PARCIAL', 'VENCIDO', 'EXCEDENTE'].includes(t.status);
    const desenhar = () => {
      const t = normal(busca);
      const linhas = dados.filter((x) => (filtro === 'todos' || (filtro === 'abertos' ? abertos(x) : x.status === filtro))
        && (!t || normal(`${x.codigo} ${x.descricao} ${x.favorecido_nome} ${x.documento} ${x.conta_nome}`).includes(t)));
      const somaAberto = dados.filter(abertos).reduce((s, x) => s + Number(x.saldo), 0);
      const hoje = hojeISO();
      const faixa = (de, ate) => dados.filter(abertos).filter((x) => { const dias = (Date.parse(x.vencimento) - Date.parse(hoje)) / 86400000; return dias >= de && dias <= ate; })
        .reduce((s, x) => s + Number(x.saldo), 0);
      el.querySelector('[data-corpo]').innerHTML = h`
        ${numeros([['Em aberto', moeda(somaAberto)], ['Vencido', moeda(faixa(-99999, -1))], ['Próximos 7 dias', moeda(faixa(0, 7))], ['8 a 30 dias', moeda(faixa(8, 30))]])}
        <div class="segmentos"><div role="group" aria-label="Situação">${[['abertos', 'Em aberto'], ['VENCIDO', 'Vencidos'], ['PREVISTO', 'Previstos'], ['LIQUIDADO', 'Liquidados'], ['CANCELADO', 'Cancelados'], ['todos', 'Todos']]
          .map(([v, r]) => h`<button type="button" class="segmento" data-acao="filtro" data-id="${v}" aria-pressed="${String(filtro === v)}">${r}</button>`)}</div></div>
        ${tabela({
          linhas, vazio: 'Nada aqui.', selecionar: { habilitado: abertos },
          colunas: [
            { titulo: 'Título', valor: (x) => h`<button type="button" class="link" data-acao="ver" data-id="${x.id}"><strong>${x.codigo}</strong></button><span class="sub">${x.descricao}${x.parcelas > 1 ? ` · ${x.parcela}/${x.parcelas}` : ''}</span>` },
            { titulo: pagar ? 'Favorecido' : 'Cliente', valor: (x) => x.favorecido_nome || '—' },
            { titulo: 'Conta', valor: (x) => h`<span class="sub">${x.conta_codigo} ${x.conta_nome}</span>` },
            { titulo: 'Vencimento', valor: (x) => dataBR(x.vencimento) },
            { titulo: 'Valor', classe: 'num', valor: (x) => moeda(x.valor) },
            { titulo: 'Saldo', classe: 'num', valor: (x) => moeda(x.saldo) },
            { titulo: 'Situação', valor: (x) => selo(STATUS, x.status) },
            { titulo: '', valor: (x) => acoes(
              [abertos(x) && { acao: 'baixar', id: x.id, rotulo: pagar ? 'Pagar' : 'Receber', principal: true }, x.status === 'PREVISTO' && { acao: 'confirmar', id: x.id, rotulo: 'Confirmar' }],
              [{ acao: 'ver', id: x.id, rotulo: 'Detalhes e baixas' }, x.status !== 'CANCELADO' && { acao: 'renegociar', id: x.id, rotulo: 'Renegociar' },
                x.status !== 'CANCELADO' && { acao: 'cancelar', id: x.id, rotulo: 'Cancelar', perigo: true }],
            ) },
          ],
        })}`.toString();
    };
    el.innerHTML = h`${cabecalho(pagar ? 'Contas a pagar' : 'Contas a receber', 'Status e saldos calculados pelas baixas. Marque vários para baixar em lote.',
      h`<button class="btn" data-acao="lote">${pagar ? 'Pagar selecionados' : 'Receber selecionados'}</button><button class="btn btn-principal" data-acao="novo">Novo título</button>`)}
      <div class="filtros"><label class="busca-grande">Buscar<input type="search" data-filtro="busca" placeholder="Código, descrição, favorecido, documento"></label></div>
      <div data-corpo></div>`.toString();
    const carregar = async () => { dados = await api(`/api/fin/titulos?tipo=${tipo}`); desenhar(); };
    const titulo = (idT) => dados.find((x) => String(x.id) === idT);
    aoDigitar(el, (_c, v) => { busca = v; desenhar(); });
    aoClicar(el, {
      filtro: (f) => { filtro = f; desenhar(); },
      novo: () => novoTitulo(tipo, carregar),
      ver: (idT) => detalheTitulo(titulo(idT), carregar),
      baixar: (idT) => baixar([titulo(idT)], tipo, carregar),
      lote: () => {
        const lista = selecionados(el).map(titulo).filter(Boolean);
        if (!lista.length) return avisar('Marque os títulos na lista.', 'erro');
        return baixar(lista, tipo, carregar);
      },
      confirmar: (idT) => { const x = titulo(idT); return confirmar({ titulo: `Confirmar ${x.codigo}`, descricao: 'O título passa a valer: lança por competência e entra no em aberto.', aoEnviar: async (_m, opId) => { const r = await api(`/api/fin/titulos/${x.id}/confirmar`, { metodo: 'POST', opId, dados: { versao: x.versao } }); await carregar(); return r; } }); },
      cancelar: (idT) => { const x = titulo(idT); return confirmar({ titulo: `Cancelar ${x.codigo}`, descricao: 'Só sem baixa. O lançamento é estornado (nada é apagado).', perigo: true, motivo: true, botao: 'Cancelar título', aoEnviar: async (m, opId) => { const r = await api(`/api/fin/titulos/${x.id}/cancelar`, { metodo: 'POST', opId, dados: { motivo: m, versao: x.versao } }); avisar('Título cancelado.'); await carregar(); return r; } }); },
      renegociar: (idT) => {
        const x = titulo(idT);
        return formulario({
          titulo: `Renegociar ${x.codigo}`, descricao: 'Cancela este título (sem baixa) e cria o novo, ligado a ele.', pedirMotivo: 'Motivo da renegociação',
          campos: [{ nome: 'valor', rotulo: 'Novo valor', tipo: 'moeda', obrigatorio: true }, { nome: 'vencimento', rotulo: 'Novo vencimento', tipo: 'data', obrigatorio: true }],
          valores: { valor: x.valor, vencimento: x.vencimento },
          aoEnviar: async (d, opId) => { const r = await api(`/api/fin/titulos/${x.id}/renegociar`, { metodo: 'POST', opId, dados: { motivo: d.motivo, versao: x.versao, novo: { valor: d.valor, vencimento: d.vencimento } } }); avisar(`Renegociado: ${r.map((n) => n.codigo).join(', ')}.`); await carregar(); return r; },
        });
      },
    });
    await carregar();
    return { recarregar: carregar };
  },
});
export const finPagar = telaTitulos('PAGAR');
export const finReceber = telaTitulos('RECEBER');

// ---------------- Baixas e adiantamentos ----------------
export const finBaixas = {
  titulo: 'Baixas', entidades: ['fin_teste'],
  async montar(el) {
    let aba = 'baixas';
    const desenhar = async () => {
      const [baixas, adiant] = await Promise.all([api('/api/fin/baixas'), api('/api/fin/adiantamentos')]);
      el.innerHTML = h`${cabecalho('Baixas', 'Pagamentos e recebimentos registrados. O estorno devolve o caixa e reabre os títulos; nada é apagado.')}
        ${abas([['baixas', 'Baixas'], ['adiantamentos', 'Adiantamentos em aberto', adiant.length]], aba)}
        ${aba === 'baixas' ? tabela({ linhas: baixas, vazio: 'Nenhuma baixa ainda.', colunas: [
          { titulo: 'Baixa', valor: (b) => h`<strong>${b.codigo}</strong>${b.estornada_em ? h`<span class="sub texto-perigo">estornada: ${b.motivo_estorno}</span>` : ''}` },
          { titulo: 'Data', valor: (b) => dataBR(b.data) },
          { titulo: 'Conta', valor: (b) => b.conta_nome },
          { titulo: 'Títulos', valor: (b) => h`${(b.itens || []).map((i) => h`<span class="sub">${i.titulo || 'Adiantamento'} · ${i.favorecido || ''} · ${moeda(i.principal)}</span>`)}` },
          { titulo: 'No banco', classe: 'num', valor: (b) => h`${b.sentido === 'PAGAMENTO' ? '−' : '+'}${moeda(b.valor)}` },
          { titulo: '', valor: (b) => (b.estornada_em ? '' : acoes([], [{ acao: 'estornar', id: b.id, rotulo: 'Estornar', perigo: true }])) },
        ] }) : tabela({ linhas: adiant, vazio: 'Nenhum adiantamento com saldo.', colunas: [
          { titulo: 'Origem', valor: (a) => h`${a.codigo}<span class="sub">${dataBR(a.data)} · ${a.sentido === 'PAGAMENTO' ? 'pago a' : 'recebido de'} ${a.favorecido_nome}</span>` },
          { titulo: 'Saldo', classe: 'num', valor: (a) => moeda(a.saldo) },
          { titulo: '', valor: (a) => acoes([{ acao: 'alocar', id: a.id, rotulo: 'Usar num título', principal: true }]) },
        ] })}`.toString();
      el._dados = { baixas, adiant };
    };
    aoClicar(el, {
      aba: async (a) => { aba = a; await desenhar(); },
      estornar: (idB) => {
        const b = el._dados.baixas.find((x) => String(x.id) === idB);
        return confirmar({ titulo: `Estornar ${b.codigo}`, descricao: `Devolve ${moeda(b.valor)} ao caixa e reabre os títulos.`, perigo: true, motivo: true, botao: 'Estornar',
          aoEnviar: async (m, opId) => { const r = await api(`/api/fin/baixas/${b.id}/estornar`, { metodo: 'POST', opId, dados: { motivo: m } }); avisar('Baixa estornada.'); await desenhar(); return r; } });
      },
      alocar: async (idA) => {
        const a = el._dados.adiant.find((x) => String(x.id) === idA);
        const tipo = a.sentido === 'PAGAMENTO' ? 'PAGAR' : 'RECEBER';
        const titulos = (await api(`/api/fin/titulos?tipo=${tipo}`)).filter((t) => ['EM_ABERTO', 'PARCIAL', 'VENCIDO'].includes(t.status)
          && (t.fornecedor_id || null) === (a.fornecedor_id || null) && (t.cliente_id || null) === (a.cliente_id || null) && (t.colaborador_id || null) === (a.colaborador_id || null));
        if (!titulos.length) return avisar(`Nenhum título em aberto de ${a.favorecido_nome}.`, 'erro');
        return formulario({
          titulo: `Usar adiantamento de ${a.favorecido_nome}`, descricao: `Disponível: ${moeda(a.saldo)}. Não mexe no caixa: só abate o título.`,
          campos: [
            { nome: 'titulo_id', rotulo: 'Título', tipo: 'select', obrigatorio: true, largo: true, opcoes: titulos.map((t) => ({ valor: t.id, rotulo: `${t.codigo} ${t.descricao} · saldo ${moeda(t.saldo)}` })) },
            { nome: 'valor', rotulo: 'Valor (em branco: o máximo possível)', tipo: 'moeda' },
          ],
          aoEnviar: async (d, opId) => { const r = await api('/api/fin/alocacoes', { metodo: 'POST', opId, dados: { adiantamento_id: a.id, titulo_id: d.titulo_id, valor: d.valor } }); avisar('Adiantamento usado.'); await desenhar(); return r; },
        });
      },
    });
    await desenhar();
    return { recarregar: desenhar };
  },
};

// ---------------- Contas bancárias e movimentos ----------------
export const finBancos = {
  titulo: 'Contas bancárias', entidades: ['fin_teste'],
  async montar(el, params) {
    let contaId = params?.get('id') || '';
    let contas = [];
    let movs = [];
    const desenhar = async () => {
      contas = await contasBancarias();
      if (!contaId && contas.length) contaId = String(contas[0].id);
      movs = contaId ? await api(`/api/fin/movimentos?conta_bancaria_id=${contaId}`) : [];
      const c = contas.find((x) => String(x.id) === contaId);
      el.innerHTML = h`${cabecalho('Contas bancárias', 'Saldo = saldo inicial + entradas − saídas. Transferência entre contas próprias não é receita nem despesa.',
        h`<button class="btn" data-acao="transferir">Transferência</button><button class="btn" data-acao="avulso">Lançamento avulso</button><button class="btn btn-principal" data-acao="nova">Nova conta</button>`)}
        ${tabela({ linhas: contas, vazio: 'Nenhuma conta ainda.', classeLinha: (x) => (String(x.id) === contaId ? 'selecionada' : ''), colunas: [
          { titulo: 'Conta', valor: (x) => h`<button type="button" class="link" data-acao="abrir" data-id="${x.id}"><strong>${x.nome}</strong></button><span class="sub">${TIPOS_CONTA[x.tipo]} · ${x.conta_codigo}${x.banco ? ` · ${x.banco} ${x.agencia} ${x.numero}` : ''}${x.ativo ? '' : ' · desativada'}</span>` },
          { titulo: 'Saldo inicial', classe: 'num', valor: (x) => h`${moeda(x.saldo_inicial)}<span class="sub">${dataBR(x.abertura_data)}</span>` },
          { titulo: 'Saldo atual', classe: 'num', valor: (x) => moeda(x.saldo) },
          { titulo: '', valor: (x) => acoes([], [{ acao: 'editar', id: x.id, rotulo: 'Editar / corrigir saldo inicial' }]) },
        ] })}
        ${c ? h`<section class="bloco"><h2>Movimentos: ${c.nome}</h2>${tabela({ linhas: movs, vazio: 'Sem movimentos.', colunas: [
          { titulo: 'Data', valor: (m) => dataBR(m.data) },
          { titulo: 'Descrição', valor: (m) => h`${m.descricao}<span class="sub">${{ ABERTURA: 'Saldo inicial', BAIXA: 'Baixa', AVULSO: `Avulso · ${m.conta_codigo} ${m.conta_nome}`, TRANSFERENCIA: 'Transferência', ESTORNO: 'Estorno' }[m.tipo]}${m.estornado ? ' · estornado' : ''}</span>` },
          { titulo: 'Valor', classe: 'num', valor: (m) => h`<span class="${Number(m.valor) < 0 ? 'texto-perigo' : ''}">${moeda(m.valor)}</span>` },
          { titulo: 'Saldo', classe: 'num', valor: (m) => moeda(m.saldo) },
          { titulo: '', valor: (m) => (m.tipo === 'AVULSO' && !m.estornado ? acoes([], [{ acao: 'estornarMov', id: m.id, rotulo: 'Estornar', perigo: true }]) : '') },
        ] })}</section>` : ''}`.toString();
    };
    const opcoesContas = () => contas.filter((x) => x.ativo).map((x) => ({ valor: x.id, rotulo: x.nome }));
    aoClicar(el, {
      abrir: async (idC) => { contaId = idC; await desenhar(); },
      nova: () => formulario({
        titulo: 'Nova conta bancária ou caixa', descricao: 'O saldo inicial entra uma vez, na data de abertura no sistema, e não é receita.',
        campos: [
          { nome: 'nome', rotulo: 'Nome', obrigatorio: true, max: 120, largo: true }, { nome: 'tipo', rotulo: 'Tipo', tipo: 'select', vazio: false, opcoes: opcoesDe(Object.entries(TIPOS_CONTA)) },
          { nome: 'banco', rotulo: 'Banco', max: 80 }, { nome: 'agencia', rotulo: 'Agência', max: 20 }, { nome: 'numero', rotulo: 'Conta', max: 30 },
          { nome: 'abertura_data', rotulo: 'Data de abertura no sistema', tipo: 'data', obrigatorio: true }, { nome: 'saldo_inicial', rotulo: 'Saldo inicial nessa data', tipo: 'moeda' },
        ],
        valores: { abertura_data: hojeISO(), tipo: 'CORRENTE' },
        aoEnviar: async (d, opId) => { const r = await api('/api/fin/contas-bancarias', { metodo: 'POST', opId, dados: { ...d, saldo_inicial: d.saldo_inicial || 0 } }); contaId = String(r.id); avisar('Conta criada.'); await desenhar(); return r; },
      }),
      editar: (idC) => {
        const x = contas.find((c) => String(c.id) === idC);
        return formulario({
          titulo: `Editar ${x.nome}`, descricao: 'Mudar o saldo inicial ou a data estorna a abertura anterior e lança a nova (pede motivo).',
          campos: [
            { nome: 'nome', rotulo: 'Nome', obrigatorio: true, max: 120, largo: true }, { nome: 'banco', rotulo: 'Banco', max: 80 }, { nome: 'agencia', rotulo: 'Agência', max: 20 }, { nome: 'numero', rotulo: 'Conta', max: 30 },
            { nome: 'abertura_data', rotulo: 'Data de abertura', tipo: 'data', obrigatorio: true }, { nome: 'saldo_inicial', rotulo: 'Saldo inicial', tipo: 'moeda' },
            { nome: 'ativo', rotulo: 'Conta ativa', tipo: 'checkbox' }, { nome: 'motivo', rotulo: 'Motivo (obrigatório se mudar saldo ou data)', max: 500, largo: true },
          ],
          valores: x,
          aoEnviar: async (d, opId) => { const r = await api(`/api/fin/contas-bancarias/${x.id}`, { metodo: 'PUT', opId, dados: { ...d, saldo_inicial: d.saldo_inicial || 0, versao: x.versao } }); avisar('Conta alterada.'); await desenhar(); return r; },
        });
      },
      avulso: async () => {
        const [plano, areas, projetos] = await Promise.all([contasPlano(), centrosSim('AREA'), centrosSim('PROJETO')]);
        return formulario({
          titulo: 'Lançamento avulso', descricao: 'Tarifa, rendimento, IOF… que não têm título. Sai ou entra no caixa e vai para a conta escolhida.',
          campos: [
            { nome: 'conta_bancaria_id', rotulo: 'Conta bancária', tipo: 'select', vazio: false, opcoes: opcoesContas() },
            { nome: 'sentido', rotulo: 'Sentido', tipo: 'select', vazio: false, opcoes: opcoesDe([['SAIDA', 'Saída'], ['ENTRADA', 'Entrada']]) },
            { nome: 'data', rotulo: 'Data', tipo: 'data', obrigatorio: true }, { nome: 'valor', rotulo: 'Valor', tipo: 'moeda', obrigatorio: true },
            { nome: 'conta_id', rotulo: 'Conta do plano', tipo: 'select', obrigatorio: true, largo: true, opcoes: analiticas(plano) },
            { nome: 'area_id', rotulo: 'Área', tipo: 'select', vazio: 'Nenhuma', opcoes: areas }, { nome: 'projeto_id', rotulo: 'Projeto', tipo: 'select', vazio: 'Nenhum', opcoes: projetos },
            { nome: 'descricao', rotulo: 'Descrição', obrigatorio: true, max: 200, largo: true },
          ],
          valores: { conta_bancaria_id: contaId, data: hojeISO() },
          aoEnviar: async (d, opId) => { const r = await api('/api/fin/movimentos', { metodo: 'POST', opId, dados: d }); avisar('Lançado.'); await desenhar(); return r; },
        });
      },
      transferir: () => formulario({
        titulo: 'Transferência entre contas próprias', descricao: 'Sai de uma conta e entra na outra. Não é receita nem despesa.',
        campos: [
          { nome: 'origem_id', rotulo: 'De', tipo: 'select', vazio: false, opcoes: opcoesContas() }, { nome: 'destino_id', rotulo: 'Para', tipo: 'select', vazio: false, opcoes: opcoesContas() },
          { nome: 'data', rotulo: 'Data', tipo: 'data', obrigatorio: true }, { nome: 'valor', rotulo: 'Valor', tipo: 'moeda', obrigatorio: true }, { nome: 'descricao', rotulo: 'Descrição', max: 200, largo: true },
        ],
        valores: { origem_id: contaId, data: hojeISO() },
        aoEnviar: async (d, opId) => { const r = await api('/api/fin/transferencias', { metodo: 'POST', opId, dados: d }); avisar('Transferência registrada.'); await desenhar(); return r; },
      }),
      estornarMov: (idM) => confirmar({ titulo: 'Estornar movimento', descricao: 'Lança o movimento inverso; o original fica no histórico.', perigo: true, motivo: true, botao: 'Estornar',
        aoEnviar: async (m, opId) => { const r = await api(`/api/fin/movimentos/${idM}/estornar`, { metodo: 'POST', opId, dados: { motivo: m } }); avisar('Estornado.'); await desenhar(); return r; } }),
    });
    await desenhar();
    return { recarregar: desenhar };
  },
};

// ---------------- Cadastros: plano de contas, pessoas, áreas e projetos, recorrências ----------------
export const finCadastros = {
  titulo: 'Cadastros financeiros', entidades: ['fin_teste'],
  async montar(el, params) {
    let aba = params?.get('aba') || 'plano';
    let dados = {};
    let tipoPessoa = 'FORNECEDOR';
    const desenhar = async () => {
      if (aba === 'plano') dados.plano = await contasPlano();
      if (aba === 'pessoas') dados.pessoas = await api(`/api/fin/pessoas?tipo=${tipoPessoa}`);
      if (aba === 'centros') dados.centros = await api('/api/fin/centros');
      if (aba === 'recorrencias') dados.rec = await api('/api/fin/recorrencias');
      const nivel = (k) => k.codigo.split('.').length - 1;
      el.innerHTML = h`${cabecalho('Cadastros financeiros', 'Plano de contas hierárquico (só conta analítica recebe lançamento), pessoas, áreas e projetos da simulação e recorrências.')}
        ${abas([['plano', 'Plano de contas'], ['pessoas', 'Pessoas'], ['centros', 'Áreas e projetos'], ['recorrencias', 'Recorrências e contratos']], aba)}
        ${aba === 'plano' ? tabela({ linhas: dados.plano, colunas: [
          { titulo: 'Conta', valor: (k) => h`<span style="padding-left:${nivel(k) * 16}px" class="${k.analitica ? '' : 'forte'}">${k.codigo} ${k.nome}</span>${k.ativo ? '' : h`<span class="sub">desativada</span>`}` },
          { titulo: 'Tipo', valor: (k) => `${k.tipo}${k.analitica ? '' : ' · grupo'}` },
          { titulo: 'DRE', valor: (k) => k.linha_dre || '—' },
          { titulo: '', valor: (k) => acoes([], [!k.analitica && { acao: 'novaConta', id: k.id, rotulo: 'Nova conta dentro' }, !k.bancaria && { acao: 'editarConta', id: k.id, rotulo: 'Renomear / desativar' }]) },
        ] }) : ''}
        ${aba === 'pessoas' ? h`<div class="filtros">${TIPOS_PESSOA.map(([v, r]) => h`<button class="btn ${v === tipoPessoa ? 'btn-principal' : ''}" data-acao="tipoPessoa" data-id="${v}">${r}</button>`)}</div>
          <div class="acoes-lista"><button class="btn btn-principal" data-acao="novaPessoa">Novo ${NOME_PESSOA[tipoPessoa]}</button></div>${tabela({ linhas: dados.pessoas, vazio: `Nenhum ${NOME_PESSOA[tipoPessoa]} na simulação.`, colunas: [
          { titulo: 'Nome', valor: (c) => h`<strong>${c.nome}</strong>${c.ativo ? '' : h`<span class="sub">inativo</span>`}` },
          { titulo: 'CPF/CNPJ', valor: (c) => c.documento || '—' }, { titulo: 'Contato', valor: (c) => [c.email, c.telefone].filter(Boolean).join(' · ') || '—' },
          { titulo: '', valor: (c) => acoes([{ acao: 'editarPessoa', id: c.id, rotulo: 'Editar' }]) },
        ] })}` : ''}
        ${aba === 'centros' ? h`<div class="acoes-lista"><button class="btn" data-acao="novoCentro" data-id="PROJETO">Novo projeto</button><button class="btn btn-principal" data-acao="novoCentro" data-id="AREA">Nova área</button></div>${tabela({ linhas: dados.centros, vazio: 'Nenhuma área ou projeto na simulação.', colunas: [
          { titulo: 'Nome', valor: (c) => h`<strong>${c.nome}</strong>${c.ativo ? '' : h`<span class="sub">inativo</span>`}` },
          { titulo: 'Tipo', valor: (c) => (c.tipo === 'AREA' ? 'Área (centro de custo)' : 'Projeto') },
          { titulo: '', valor: (c) => acoes([{ acao: 'editarCentro', id: c.id, rotulo: 'Editar' }]) },
        ] })}` : ''}
        ${aba === 'recorrencias' ? h`<div class="acoes-lista"><button class="btn" data-acao="gerar">Gerar títulos previstos até…</button><button class="btn btn-principal" data-acao="novaRec">Nova recorrência</button></div>${tabela({ linhas: dados.rec, vazio: 'Nenhuma recorrência.', colunas: [
          { titulo: 'Descrição', valor: (r) => h`<strong>${r.descricao}</strong><span class="sub">${r.tipo === 'PAGAR' ? 'A pagar' : 'A receber (contrato)'} · ${r.favorecido_nome || '—'}</span>` },
          { titulo: 'Valor', classe: 'num', valor: (r) => moeda(r.valor) },
          { titulo: 'Quando', valor: (r) => `Dia ${r.dia}, a cada ${r.meses} mês(es)${r.fim ? ` até ${dataBR(r.fim)}` : ''}` },
          { titulo: 'Última gerada', valor: (r) => dataBR(r.ultima) || '—' },
          { titulo: '', valor: (r) => acoes([{ acao: 'editarRec', id: r.id, rotulo: r.ativo ? 'Editar' : 'Inativa · editar' }]) },
        ] })}` : ''}`.toString();
    };
    const pessoa = (c = { tipo: tipoPessoa }) => formulario({
      titulo: c.id ? `Editar ${c.nome}` : `Novo ${NOME_PESSOA[c.tipo]}`,
      campos: [
        { nome: 'nome', rotulo: 'Nome', obrigatorio: true, max: 160, largo: true }, { nome: 'documento', rotulo: 'CPF ou CNPJ', max: 20 },
        { nome: 'email', rotulo: 'E-mail', max: 160 }, { nome: 'telefone', rotulo: 'Telefone', max: 40 }, { nome: 'pix', rotulo: 'PIX', max: 120 },
        { nome: 'endereco', rotulo: 'Endereço', max: 300, largo: true }, { nome: 'observacoes', rotulo: 'Observações', tipo: 'textarea', max: 2000 },
        ...(c.id ? [{ nome: 'ativo', rotulo: 'Ativo', tipo: 'checkbox' }] : []),
      ],
      valores: c,
      aoEnviar: async (d, opId) => { const r = await api(c.id ? `/api/fin/pessoas/${c.id}` : '/api/fin/pessoas', { metodo: c.id ? 'PUT' : 'POST', opId, dados: { ...d, tipo: c.tipo, versao: c.versao } }); avisar('Cadastro salvo.'); await desenhar(); return r; },
    });
    const centro = (c) => formulario({
      titulo: c.id ? `Editar ${c.nome}` : (c.tipo === 'AREA' ? 'Nova área' : 'Novo projeto'),
      campos: [{ nome: 'nome', rotulo: 'Nome', obrigatorio: true, max: 120, largo: true }, ...(c.id ? [{ nome: 'ativo', rotulo: 'Ativo', tipo: 'checkbox' }] : [])],
      valores: c,
      aoEnviar: async (d, opId) => { const r = await api(c.id ? `/api/fin/centros/${c.id}` : '/api/fin/centros', { metodo: c.id ? 'PUT' : 'POST', opId, dados: { ...d, tipo: c.tipo, versao: c.versao } }); avisar('Salvo.'); await desenhar(); return r; },
    });
    aoClicar(el, {
      aba: async (a) => { aba = a; await desenhar(); },
      novaConta: (idK) => { const pai = dados.plano.find((k) => String(k.id) === idK); return formulario({
        titulo: `Nova conta em ${pai.codigo} ${pai.nome}`, descricao: 'Herda o tipo e a linha da DRE do grupo.',
        campos: [{ nome: 'nome', rotulo: 'Nome', obrigatorio: true, max: 120, largo: true }, { nome: 'grupo', rotulo: 'É um grupo (terá contas dentro)', tipo: 'checkbox' }],
        aoEnviar: async (d, opId) => { const r = await api('/api/fin/contas', { metodo: 'POST', opId, dados: { ...d, pai_id: pai.id } }); avisar(`${r.codigo} criada.`); await desenhar(); return r; },
      }); },
      editarConta: (idK) => { const k = dados.plano.find((x) => String(x.id) === idK); return formulario({
        titulo: `${k.codigo} ${k.nome}`, campos: [{ nome: 'nome', rotulo: 'Nome', obrigatorio: true, max: 120, largo: true }, { nome: 'ativo', rotulo: 'Ativa', tipo: 'checkbox' }],
        valores: k, aoEnviar: async (d, opId) => { const r = await api(`/api/fin/contas/${k.id}`, { metodo: 'PUT', opId, dados: { ...d, versao: k.versao } }); await desenhar(); return r; },
      }); },
      tipoPessoa: async (t) => { tipoPessoa = t; await desenhar(); },
      novaPessoa: () => pessoa(),
      editarPessoa: (idC) => pessoa(dados.pessoas.find((c) => String(c.id) === idC)),
      novoCentro: (t) => centro({ tipo: t }),
      editarCentro: (idC) => centro(dados.centros.find((c) => String(c.id) === idC)),
      novaRec: async () => {
        const [plano, areas, projetos, fornecedores, clientes] = await Promise.all([contasPlano(), centrosSim('AREA'), centrosSim('PROJETO'), pessoasSim('FORNECEDOR'), pessoasSim('CLIENTE')]);
        return formulario({
          titulo: 'Nova recorrência', descricao: 'Aluguel, internet, licenças (a pagar) ou contratos de licenciamento e suporte (a receber). Gera títulos previstos, que você confirma.',
          largo: true,
          campos: [
            { nome: 'tipo', rotulo: 'Tipo', tipo: 'select', vazio: false, opcoes: opcoesDe([['PAGAR', 'A pagar'], ['RECEBER', 'A receber (contrato)']]) },
            { nome: 'favorecido', rotulo: 'Fornecedor ou cliente', tipo: 'select', vazio: 'Nenhum', largo: true,
              opcoes: [...fornecedores.map((f) => ({ valor: `f:${f.valor}`, rotulo: `Fornecedor: ${f.rotulo}` })), ...clientes.map((c) => ({ valor: `c:${c.valor}`, rotulo: `Cliente: ${c.rotulo}` }))] },
            { nome: 'descricao', rotulo: 'Descrição', obrigatorio: true, max: 200, largo: true }, { nome: 'valor', rotulo: 'Valor', tipo: 'moeda', obrigatorio: true },
            { nome: 'conta_id', rotulo: 'Conta', tipo: 'select', obrigatorio: true, largo: true, opcoes: analiticas(plano, ['DESPESA', 'CUSTO', 'RECEITA', 'FINANCEIRA']) },
            { nome: 'dia', rotulo: 'Dia do vencimento', tipo: 'numero', obrigatorio: true, min: 1, maxNum: 31 }, { nome: 'meses', rotulo: 'A cada quantos meses', tipo: 'numero', min: 1, maxNum: 12 },
            { nome: 'inicio', rotulo: 'Início', tipo: 'data', obrigatorio: true }, { nome: 'fim', rotulo: 'Fim (opcional)', tipo: 'data' },
            { nome: 'area_id', rotulo: 'Área', tipo: 'select', vazio: 'Nenhuma', opcoes: areas }, { nome: 'projeto_id', rotulo: 'Projeto', tipo: 'select', vazio: 'Nenhum', opcoes: projetos },
          ],
          valores: { tipo: 'PAGAR', meses: 1, inicio: hojeISO() },
          aoEnviar: async (d, opId) => {
            const [k, fid] = String(d.favorecido || ':').split(':');
            const r = await api('/api/fin/recorrencias', { metodo: 'POST', opId, dados: { ...d, fornecedor_id: k === 'f' ? fid : '', cliente_id: k === 'c' ? fid : '' } });
            avisar('Recorrência criada.'); await desenhar(); return r;
          },
        });
      },
      editarRec: (idR) => { const r = dados.rec.find((x) => String(x.id) === idR); return formulario({
        titulo: r.descricao, descricao: 'O novo valor vale para os próximos títulos gerados.',
        campos: [{ nome: 'valor', rotulo: 'Valor', tipo: 'moeda', obrigatorio: true }, { nome: 'fim', rotulo: 'Fim', tipo: 'data' }, { nome: 'ativo', rotulo: 'Ativa', tipo: 'checkbox' }],
        valores: r, aoEnviar: async (d, opId) => { const x = await api(`/api/fin/recorrencias/${r.id}`, { metodo: 'PUT', opId, dados: { ...d, versao: r.versao } }); await desenhar(); return x; },
      }); },
      gerar: () => formulario({
        titulo: 'Gerar títulos previstos', descricao: 'Cria os títulos das recorrências até a data, como previstos. Não duplica os que já existem.',
        campos: [{ nome: 'ate', rotulo: 'Até', tipo: 'data', obrigatorio: true }], valores: { ate: hojeISO().slice(0, 8) + '28' },
        aoEnviar: async (d, opId) => { const r = await api('/api/fin/recorrencias/gerar', { metodo: 'POST', opId, dados: d }); avisar(r.criados ? `${r.criados} título(s) previsto(s) criado(s).` : 'Nada novo para gerar.'); await desenhar(); return r; },
      }),
    });
    await desenhar();
    return { recarregar: desenhar };
  },
};

// ---------------- Razão e balancete ----------------
export const finRazao = {
  titulo: 'Razão e balancete', entidades: ['fin_teste'],
  async montar(el) {
    const f = { de: `${hojeISO().slice(0, 7)}-01`, ate: hojeISO() };
    let aba = 'balancete';
    const desenhar = async () => {
      const [bal, razao] = await Promise.all([api(`/api/fin/balancete?de=${f.de}&ate=${f.ate}`), aba === 'razao' ? api(`/api/fin/razao?de=${f.de}&ate=${f.ate}`) : []]);
      el.innerHTML = h`${cabecalho('Razão e balancete', 'Partidas dobradas por baixo: cada evento lança débito e crédito que se igualam. Nada é apagado; correção só por estorno.')}
        <div class="filtros"><label>De<input type="date" data-filtro="de" value="${f.de}"></label><label>Até<input type="date" data-filtro="ate" value="${f.ate}"></label></div>
        <p>${bal.fecha ? h`<span class="selo ok">Fecha</span>` : h`<span class="selo perigo">Não fecha</span>`} Débitos ${moeda(bal.total_debito)} · Créditos ${moeda(bal.total_credito)}</p>
        ${abas([['balancete', 'Balancete'], ['razao', 'Lançamentos']], aba)}
        ${aba === 'balancete' ? tabela({ linhas: bal.contas, vazio: 'Nada lançado no período.', colunas: [
          { titulo: 'Conta', valor: (k) => h`<span style="padding-left:${(k.codigo.split('.').length - 1) * 16}px" class="${k.analitica ? '' : 'forte'}">${k.codigo} ${k.nome}</span>` },
          { titulo: 'Débito', classe: 'num', valor: (k) => moeda(k.debito) }, { titulo: 'Crédito', classe: 'num', valor: (k) => moeda(k.credito) },
          { titulo: 'Saldo', classe: 'num', valor: (k) => moeda(k.saldo) },
        ] }) : tabela({ linhas: razao, vazio: 'Nada lançado no período.', colunas: [
          { titulo: 'Data', valor: (l) => dataBR(l.data) },
          { titulo: 'Histórico', valor: (l) => h`${l.historico}<span class="sub">${l.evento}${l.estorno_de ? ' · estorno' : ''}</span>` },
          { titulo: 'Conta', valor: (l) => h`${l.codigo} ${l.conta_nome}${l.area_nome || l.projeto_nome ? h`<span class="sub">${[l.area_nome, l.projeto_nome].filter(Boolean).join(' · ')}</span>` : ''}` },
          { titulo: 'Débito', classe: 'num', valor: (l) => (Number(l.debito) ? moeda(l.debito) : '') }, { titulo: 'Crédito', classe: 'num', valor: (l) => (Number(l.credito) ? moeda(l.credito) : '') },
        ] })}`.toString();
    };
    aoDigitar(el, async (campo, v) => { if (v) { f[campo] = v; await desenhar(); } });
    aoClicar(el, { aba: async (a) => { aba = a; await desenhar(); } });
    await desenhar();
    return { recarregar: desenhar };
  },
};
