import { estado, api, h, avisar, formulario, dialogoEnvio, painel, tabela, aoClicar, cabecalho, abas, numeros, moeda, dataBR, dataHora, pode, hojeISO, opcoesPessoas, opcoesLista, campoHtml, confirmar, linkAnexo, enviarArquivo } from '../ui.js';
import { criarFiltros, ORIGENS_REEMBOLSO, origemReembolso } from '../filtros.js';

const FORMAS = [['PIX', 'Pix'], ['BOLETO', 'Boleto'], ['CARTAO', 'Cartão'], ['TRANSFERENCIA', 'Transferência'], ['DINHEIRO', 'Dinheiro']].map(([valor, rotulo]) => ({ valor, rotulo }));
const SIT = { AGUARDANDO_APROVACAO: 'Aguardando aprovação', APROVADO: 'A pagar', PAGO: 'Pago', RECUSADO: 'Recusado', CANCELADO: 'Cancelado' };
const saldo = (r) => Math.max(0, Number(r.total ?? r.valor_total) - Number(r.devolvido || 0) - Number(r.pago || 0));

async function pagar(r, reembolso, aoConcluir) {
  await formulario({ titulo: reembolso ? `Pagar ${r.codigo}` : `Registrar pagamento: ${r.nome}`, descricao: `Valor pendente: ${moeda(saldo(r))}. Anexe o comprovante do pagamento realizado.`,
    valores: { valor: saldo(r), data: hojeISO(), forma: r.forma_pagamento || 'PIX' }, botao: 'Registrar pagamento', campos: [
      { nome: 'valor', rotulo: 'Valor pago', tipo: 'moeda', obrigatorio: true }, { nome: 'data', rotulo: 'Data do pagamento', tipo: 'data', obrigatorio: true },
      { nome: 'forma', rotulo: 'Forma de pagamento', tipo: 'select', opcoes: FORMAS, obrigatorio: true },
      { nome: 'comprovante_id', rotulo: 'Comprovante', tipo: 'arquivo', docTipo: 'COMPROVANTE', obrigatorio: true },
    ], aoEnviar: async (d, opId) => {
      const retorno = await api(`/api/${reembolso ? 'reembolsos' : 'compras'}/${r.id}/pagamentos`, { metodo: 'POST', dados: { ...d, versao: r.versao }, opId });
      avisar('Pagamento registrado.'); await aoConcluir(); return retorno;
    },
  });
}

function tabelaPagamentos(linhas) {
  return tabela({ linhas, vazio: 'Nenhum pagamento registrado.', classeLinha: (p) => p.anulado ? 'inativo' : '', colunas: [
    { titulo: 'Data', valor: (p) => dataBR(p.data) || 'Não informada' }, { titulo: 'Valor', classe: 'num', valor: (p) => moeda(p.valor) },
    { titulo: 'Forma', valor: (p) => FORMAS.find((f) => f.valor === p.forma)?.rotulo || p.forma },
    { titulo: 'Comprovante', valor: (p) => (p.comprovante_id ? linkAnexo({ id: p.comprovante_id, nome: 'Abrir comprovante' }) : p.legado_id && pode('financeiro') ? 'Não consta no histórico importado' : 'Só com o Financeiro e quem recebe') },
    { titulo: '', valor: (p) => p.anulado ? 'Anulado' : pode('financeiro') ? h`<button class="btn btn-pequeno" data-anular="${p.id}">Anular</button>` : '' },
  ] });
}

function ligarAnulacao(dlg, pagamentos, aoConcluir) {
  dlg.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-anular]'); if (!b) return;
    const pg = pagamentos.find((p) => String(p.id) === b.dataset.anular);
    await confirmar({ titulo: 'Anular pagamento', descricao: 'O comprovante e o histórico serão preservados. O valor voltará a ficar pendente.', motivo: true, perigo: true,
      aoEnviar: async (motivo, opId) => { const r = await api(`/api/pagamentos/${pg.id}/anular`, { metodo: 'POST', opId, dados: { motivo, versao: pg.versao } }); avisar('Pagamento anulado.'); dlg.close(); await aoConcluir(); return r; } });
  });
}

export const pagamentos = {
  titulo: 'Contas a pagar', ver: () => pode('financeiro'), entidades: ['compra', 'pagamento'],
  async montar(el) {
    let aba = 'a_pagar'; let dados = [];
    const filtros = await criarFiltros({ busca: 'Produto, fornecedor, pedido ou centro de custo' });
    el.innerHTML = h`${cabecalho('Contas a pagar', 'Compras pagas pela empresa. Registre pagamentos totais ou parciais com comprovante; notas fiscais e boletos ficam vinculados à compra.')}<div data-abas></div>
      <div data-filtros></div><div data-kpis></div><div data-lista></div>`.toString();
    const desenhar = () => {
      el.querySelector('[data-abas]').innerHTML = abas([['a_pagar', 'A pagar'], ['pagas', 'Pagas']], aba).toString();
      const linhas = dados.filter((r) => filtros.passa(r, {
        texto: (x) => `${x.nome} ${x.fornecedor} ${x.pedido_codigo} ${x.centro_codigo} ${x.centro_nome}`, centro: (x) => x.centro_id, data: (x) => x.data_compra,
      }));
      el.querySelector('[data-kpis]').innerHTML = numeros([['Compras', String(linhas.length)], ['Valor total', moeda(linhas.reduce((s, r) => s + Number(r.valor_total), 0))], ['Pendente', moeda(linhas.reduce((s, r) => s + saldo(r), 0))]]).toString();
      el.querySelector('[data-lista]').innerHTML = tabela({ linhas, vazio: 'Nenhuma compra nesta aba.', colunas: [
        { titulo: 'Compra', valor: (r) => h`<strong>${r.nome}</strong><span class="sub"><a href="#/pedido?id=${r.pedido_id}">${r.pedido_codigo}</a> · ${r.centro_nome}</span>` },
        { titulo: 'Fornecedor', valor: (r) => r.fornecedor }, { titulo: 'Total', classe: 'num', valor: (r) => moeda(r.valor_total) },
        { titulo: 'Pago / Pendente', classe: 'num', valor: (r) => h`${moeda(r.pago)}<span class="sub">${moeda(saldo(r))} pendente</span>` },
        { titulo: 'Documentos', valor: (r) => h`${(r.documentos || []).map((d) => h`${linkAnexo(d)} `)}` },
        { titulo: '', valor: (r) => h`<div class="acoes">${!r.pago_em && !r.pago_legado ? h`<button class="btn btn-principal btn-pequeno" data-acao="pagar" data-id="${r.id}">Registrar pagamento</button>` : ''}<button class="btn btn-pequeno" data-acao="historico" data-id="${r.id}">Pagamentos</button></div>` },
      ] }).toString();
    };
    const carregar = async () => { dados = await api(`/api/financeiro/compras?aba=${aba}`); desenhar(); };
    el.addEventListener('click', async (ev) => { const b = ev.target.closest('[data-acao="aba"]'); if (b) { aba = b.dataset.id; await carregar().catch((e) => avisar(e.message, 'erro')); } });
    filtros.montar(el.querySelector('[data-filtros]'), desenhar);
    aoClicar(el, { pagar: (id) => pagar(dados.find((r) => String(r.id) === id), false, carregar), historico: (id) => {
      const r = dados.find((x) => String(x.id) === id); const pg = r.pagamentos || [];
      const dlg = painel({ titulo: `Pagamentos: ${r.nome}`, corpo: tabelaPagamentos(pg) }); ligarAnulacao(dlg, pg, carregar);
    } });
    await carregar(); return { recarregar: carregar };
  },
};

// Situações de reembolso para o filtro.
export const SITUACOES_REEMBOLSO = Object.entries(SIT);
export { SIT as SIT_REEMBOLSO, saldo as saldoReembolso };

// Filtros de reembolso usados em todas as telas de reembolso.
export const filtrosReembolso = (comSituacao = true) => criarFiltros({
  busca: 'Reembolso, favorecido, solicitante, despesa ou centro',
  extras: [
    comSituacao && { nome: 'situacao', rotulo: 'Situação', opcoes: SITUACOES_REEMBOLSO, todos: 'Todas' },
    { nome: 'origem', rotulo: 'Origem', opcoes: ORIGENS_REEMBOLSO, todos: 'Todas' },
  ].filter(Boolean),
});
export const leituraReembolso = {
  texto: (r) => `${r.codigo} ${r.favorecido_nome} ${r.solicitante_nome} ${r.centro_codigo || ''} ${r.centro_nome} ${r.observacoes || ''}`,
  centro: (r) => r.centro_id, data: (r) => r.criado_em, situacao: (r) => r.estado, origem: origemReembolso,
};

// Duas telas com o mesmo conteúdo: a do Financeiro (pagar e acompanhar todos os reembolsos)
// e a de cada pessoa (os reembolsos que ela pediu ou vai receber; fica em Minhas › Solicitações).
// A aprovação é do Gerente do centro, em Minhas › Aprovações › Reembolsos.
const telaReembolsos = (financeiro) => ({
  titulo: financeiro ? 'Reembolsos' : 'Meus reembolsos',
  ...(financeiro ? { ver: () => pode('financeiro') } : {}),
  entidades: ['reembolso', 'pagamento'],
  async montar(el, params, { semCabecalho = false } = {}) {
    let aba = financeiro ? 'a_pagar' : 'meus'; let dados = [];
    const [opcoes, filtros] = await Promise.all([api('/api/reembolsos/opcoes'), filtrosReembolso()]);
    const botaoNovo = opcoes.centros.length ? h`<button class="btn btn-principal" data-acao="novo">Solicitar reembolso</button>` : '';
    el.innerHTML = h`${semCabecalho
      ? (botaoNovo ? h`<div class="acoes barra-direita">${botaoNovo}</div>` : '')
      : cabecalho(financeiro ? 'Reembolsos' : 'Meus reembolsos', financeiro ? 'Reembolsos aprovados pelo Gerente do centro: pagar e acompanhar.' : 'Reembolsos que você pediu ou que vai receber.', botaoNovo)}
      <div data-abas></div><div data-filtros></div><div data-kpis></div><div data-lista></div>`.toString();
    const carregar = async () => {
      dados = await api(`/api/reembolsos?aba=${aba}`); desenhar();
    };
    const desenhar = () => {
      el.querySelector('[data-abas]').innerHTML = financeiro ? abas([['a_pagar', 'A pagar', estado.pendencias?.reembolsos_pagar], ['estornos', 'Estornos a receber', estado.pendencias?.estornos], ['pagos', 'Pagos'], ['todos', 'Todos']], aba).toString() : '';
      const linhas = dados.filter((r) => filtros.passa(r, leituraReembolso));
      el.querySelector('[data-kpis]').innerHTML = numeros([['Reembolsos', String(linhas.length)], ['Valor solicitado', moeda(linhas.reduce((s, r) => s + Number(r.total), 0))], ['Pago', moeda(linhas.reduce((s, r) => s + Number(r.pago), 0))]]).toString();
      el.querySelector('[data-lista]').innerHTML = tabela({ linhas, vazio: filtros.ativo() ? 'Nenhum reembolso com esses filtros.' : financeiro ? 'Nenhum reembolso nesta aba.' : 'Nenhum reembolso pedido por você ou para você.', colunas: [
        { titulo: 'Reembolso', ordem: (r) => r.id, valor: (r) => h`<button class="link" data-acao="ver" data-id="${r.id}">${r.codigo}</button><span class="sub">${r.centro_nome} · ${dataBR(String(r.criado_em).slice(0, 10))}</span>` },
        { titulo: 'Favorecido', ordem: (r) => r.favorecido_nome, valor: (r) => h`${r.favorecido_nome}<span class="sub">Solicitado por ${r.solicitante_nome}</span>` },
        { titulo: 'Situação', ordem: (r) => r.estado, valor: (r) => h`<span class="selo ${r.estado === 'AGUARDANDO_APROVACAO' ? 'alerta' : ''}">${SIT[r.estado]}</span>${r.estado === 'AGUARDANDO_APROVACAO' ? h`<span class="sub">Com ${r.aprovador_nome || 'o Financeiro'}</span>` : ''}${r.estorno_pendente ? h` <span class="selo perigo">Estorno de ${moeda(r.estorno_valor)} a receber</span>` : ''}` },
        { titulo: 'Total', classe: 'num', ordem: (r) => Number(r.total), valor: (r) => moeda(r.total) }, { titulo: 'Pendente', classe: 'num', ordem: (r) => saldo(r), valor: (r) => moeda(saldo(r)) },
        { titulo: '', valor: (r) => h`<button class="btn btn-pequeno" data-acao="ver" data-id="${r.id}">Abrir</button>` },
      ] }).toString();
    };
    el.addEventListener('click', async (ev) => { const b = ev.target.closest('[data-acao="aba"]'); if (b && financeiro) { aba = b.dataset.id; await carregar().catch((e) => avisar(e.message, 'erro')); } });
    filtros.montar(el.querySelector('[data-filtros]'), desenhar);
    aoClicar(el, { novo: () => novoReembolso(opcoes.centros, carregar), ver: (id) => abrirReembolso(id, carregar) });
    await carregar(); if (params?.get('id')) await abrirReembolso(params.get('id'), carregar);
    return { recarregar: carregar };
  },
});
export const reembolsos = telaReembolsos(true);
export const meusReembolsos = telaReembolsos(false);

// Aprovar ou recusar um reembolso (usado no detalhe e na lista de Minhas › Aprovações).
export function decidirReembolso(r, resultado, aoConcluir) {
  return confirmar({ titulo: `${resultado === 'APROVADO' ? 'Aprovar' : 'Recusar'} ${r.codigo}`, descricao: `${r.favorecido_nome} · ${moeda(r.total)}`, motivo: resultado === 'RECUSADO', perigo: resultado === 'RECUSADO', aoEnviar: async (motivo, opId) => {
    const ret = await api(`/api/reembolsos/${r.id}/decisao`, { metodo: 'POST', opId, dados: { versao: r.versao, resultado, motivo } });
    avisar(resultado === 'APROVADO' ? 'Reembolso aprovado. O Financeiro foi avisado para pagar.' : 'Reembolso recusado.');
    await aoConcluir();
    document.dispatchEvent(new Event('pendencias'));
    return ret;
  } });
}

export async function abrirReembolso(id, aoConcluir) {
  const r = await api(`/api/reembolsos/${id}`);
  const conflito = [r.solicitante_id, r.favorecido_id].includes(estado.usuario.id);
  const paga = pode('financeiro') && !conflito;
  const dlg = painel({ titulo: r.codigo, descricao: `${r.centro_nome} · ${SIT[r.estado]}`, corpo: h`
    <dl class="ficha"><dt>Favorecido</dt><dd>${r.favorecido_nome}</dd><dt>Solicitante</dt><dd>${r.solicitante_nome}</dd><dt>Total</dt><dd>${moeda(r.total)}</dd><dt>Pendente</dt><dd>${moeda(saldo(r))}</dd>
      ${r.estado === 'AGUARDANDO_APROVACAO' ? h`<dt>Quem aprova</dt><dd>${r.aprovador_nome ? `${r.aprovador_nome} (${r.aprovador_id === r.gerente_id ? 'Gerente' : 'Diretor'} do centro)` : 'Financeiro (o centro não tem Gerente nem Diretor livre de conflito)'}</dd>` : ''}
      <dt>Observações</dt><dd>${r.observacoes || '—'}</dd></dl>
    ${r.compra_id ? h`<p class="nota">Reembolso vinculado à compra ${r.compra_id}${r.estado === 'CANCELADO' ? ', que foi cancelada' : ''}.</p>` : ''}
    ${r.estorno_pendente ? h`<p class="efeitos">A compra foi cancelada depois do pagamento: ${r.favorecido_nome} precisa devolver ${moeda(r.estorno_valor)} à empresa.</p>` : ''}
    ${r.estorno_recebido_em ? h`<p class="nota">Estorno de ${moeda(r.estorno_valor)} recebido em ${dataBR(r.estorno_recebido_em)}.</p>` : ''}
    ${conflito && pode('financeiro') ? h`<p class="nota">Quem solicitou ou vai receber este reembolso não pode aprová-lo nem registrar seu pagamento.</p>` : ''}
    <div class="acoes">${r.pode_aprovar ? h`<button class="btn btn-principal" data-acao="aprovar">Aprovar</button><button class="btn btn-perigo" data-acao="recusar">Recusar</button>` : ''}
    ${paga && r.estado === 'APROVADO' ? h`<button class="btn btn-principal" data-acao="pagar">Registrar pagamento</button>` : ''}
    ${pode('financeiro') && r.estorno_pendente ? h`<button class="btn btn-principal" data-acao="estorno">Registrar estorno recebido</button>` : ''}
    ${r.estado === 'AGUARDANDO_APROVACAO' && !r.compra_id && (r.solicitante_id === estado.usuario.id || estado.usuario.adm) ? h`<button class="btn btn-perigo" data-acao="cancelar">Cancelar reembolso</button>` : ''}</div>
    <h3>Despesas</h3>${tabela({ linhas: r.despesas, colunas: [
      { titulo: 'Data', valor: (d) => dataBR(d.data) }, { titulo: 'Descrição', valor: (d) => h`${d.descricao}<span class="sub">${d.categoria}</span>` },
      { titulo: 'Valor', classe: 'num', valor: (d) => moeda(d.valor) }, { titulo: 'Documento', valor: (d) => linkAnexo({ id: d.documento_id, nome: d.documento_nome }) },
    ] })}<h3>Pagamentos</h3>${tabelaPagamentos(r.pagamentos)}
    <h3>Histórico de decisões</h3><ol class="linha-tempo">${r.decisoes.map((d) => h`<li><span class="quando">${dataHora(d.data)} · ${d.usuario_nome || 'Sistema'}</span><strong>${SIT[d.resultado] || d.resultado}</strong><span>${d.motivo}</span></li>`)}</ol>` });
  const concluir = async () => { dlg.close(); await aoConcluir(); };
  aoClicar(dlg, {
    estorno: () => formulario({
      titulo: `Estorno recebido: ${r.codigo}`, descricao: `${r.favorecido_nome} devolveu ${moeda(r.estorno_valor)} à empresa.`,
      campos: [{ nome: 'data', rotulo: 'Data da devolução', tipo: 'data', obrigatorio: true }, { nome: 'motivo', rotulo: 'Observação', max: 500, largo: true }],
      valores: { data: hojeISO() }, botao: 'Registrar',
      aoEnviar: async (d, opId) => { const ret = await api(`/api/reembolsos/${r.id}/estorno`, { metodo: 'POST', opId, dados: { ...d, versao: r.versao } }); avisar('Estorno registrado.'); await concluir(); return ret; },
    }),
    aprovar: () => decidirReembolso(r, 'APROVADO', concluir), recusar: () => decidirReembolso(r, 'RECUSADO', concluir), pagar: () => pagar(r, true, concluir),
    cancelar: () => confirmar({ titulo: `Cancelar ${r.codigo}`, motivo: true, perigo: true, aoEnviar: async (motivo, opId) => { const ret = await api(`/api/reembolsos/${r.id}/cancelar`, { metodo: 'POST', opId, dados: { motivo, versao: r.versao } }); avisar('Reembolso cancelado.'); await concluir(); return ret; } }),
  }); ligarAnulacao(dlg, r.pagamentos, aoConcluir);
}

async function novoReembolso(centros, aoConcluir) {
  const [pessoas, categorias] = await Promise.all([opcoesPessoas(), opcoesLista('CATEGORIA')]);
  let seq = 0;
  const linha = () => {
    const n = seq++;
    return h`<fieldset class="despesa"><legend>Despesa ${n + 1}</legend><div class="campos">
      ${campoHtml({ nome: `data-${n}`, rotulo: 'Data', tipo: 'data', obrigatorio: true }, hojeISO())}
      ${campoHtml({ nome: `descricao-${n}`, rotulo: 'Descrição', obrigatorio: true, max: 200 })}
      ${campoHtml({ nome: `categoria-${n}`, rotulo: 'Categoria', tipo: 'select', opcoes: categorias, obrigatorio: true })}
      ${campoHtml({ nome: `valor-${n}`, rotulo: 'Valor', tipo: 'moeda', obrigatorio: true })}
      ${campoHtml({ nome: `documento-${n}`, rotulo: 'Comprovante da despesa', tipo: 'arquivo', obrigatorio: true })}
      <button type="button" class="btn btn-pequeno" data-remover>Remover despesa</button></div></fieldset>`;
  };
  await dialogoEnvio({ titulo: 'Solicitar reembolso', descricao: 'Um pedido por centro de custo, com um comprovante para cada despesa.', largo: true, botao: 'Enviar reembolso',
    corpo: h`<div class="campos">${campoHtml({ nome: 'centro_id', rotulo: 'Centro de custo', tipo: 'select', obrigatorio: true, opcoes: centros.map((c) => ({ valor: c.id, rotulo: c.nome })) })}
      ${campoHtml({ nome: 'favorecido_id', rotulo: 'Favorecido', tipo: 'select', obrigatorio: true, opcoes: pessoas }, estado.usuario.id)}
      ${campoHtml({ nome: 'observacoes', rotulo: 'Observações', tipo: 'textarea', max: 1000 })}</div><div data-despesas>${linha()}</div><button type="button" class="btn" data-adicionar>Adicionar despesa</button>`,
    aoMontar: (dlg) => {
      dlg.querySelector('[data-adicionar]').addEventListener('click', () => { if (dlg.querySelectorAll('.despesa').length < 50) dlg.querySelector('[data-despesas]').insertAdjacentHTML('beforeend', linha().toString()); });
      dlg.addEventListener('click', (ev) => { if (ev.target.closest('[data-remover]')) ev.target.closest('.despesa').remove(); });
    }, validar: (form) => !form.querySelector('.despesa') ? 'Inclua ao menos uma despesa.' : !form.reportValidity() ? 'Preencha os campos obrigatórios.' : null,
    aoEnviar: async (form, opId) => {
      const despesas = [];
      for (const linhaDespesa of form.querySelectorAll('.despesa')) {
        const valor = (prefixo) => linhaDespesa.querySelector(`[name^="${prefixo}-"]`).value;
        const arquivo = linhaDespesa.querySelector('input[type="file"]').files[0];
        const doc = await enviarArquivo(arquivo, 'COMPROVANTE');
        despesas.push({ data: valor('data'), descricao: valor('descricao'), categoria: valor('categoria'), valor: valor('valor'), documento_id: doc.id });
      }
      const r = await api('/api/reembolsos', { metodo: 'POST', opId, dados: { centro_id: form.elements.centro_id.value, favorecido_id: form.elements.favorecido_id.value, observacoes: form.elements.observacoes.value, despesas } });
      avisar(`${r.codigo} enviado.`); await aoConcluir(); return r;
    },
  });
}

export const vouchers = {
  titulo: 'Vouchers', ver: () => pode('financeiro'), entidades: ['voucher', 'compra', 'reembolso', 'estoque'],
  async montar(el) {
    let dados = [];
    const carregar = async () => {
      dados = await api('/api/vouchers');
      el.innerHTML = h`${cabecalho('Vouchers por projeto', 'Saldo inicial + créditos mensais acumulados − custos do projeto. As vigências preservam o histórico.')}
        ${tabela({ linhas: dados, vazio: 'Cadastre um projeto para configurar seu voucher.', colunas: [
          { titulo: 'Projeto', valor: (r) => h`<a href="#/projeto?id=${r.centro_id}">${r.nome}</a><span class="sub">${r.codigo}</span>` }, { titulo: 'Crédito mensal', classe: 'num', valor: (r) => moeda(r.credito_atual) },
          { titulo: 'Acumulado', classe: 'num', valor: (r) => r.inicio ? moeda(Number(r.saldo_inicial) + Number(r.creditos)) : '—' }, { titulo: 'Gasto', classe: 'num', valor: (r) => moeda(r.gasto) },
          { titulo: 'Saldo', classe: 'num', valor: (r) => h`<strong class="${Number(r.saldo) < 0 ? 'texto-perigo' : ''}">${moeda(r.saldo)}</strong>` },
          { titulo: '', valor: (r) => h`<div class="acoes"><button class="btn btn-pequeno" data-acao="editar" data-id="${r.centro_id}">${r.inicio ? 'Editar' : 'Configurar'}</button>${r.inicio ? h`<button class="btn btn-pequeno" data-acao="vigencia" data-id="${r.centro_id}">Nova vigência</button><button class="btn btn-pequeno" data-acao="historico" data-id="${r.centro_id}">Vigências</button>` : ''}</div>` },
        ] })}`.toString();
    };
    aoClicar(el, {
      editar: (id) => {
        const r = dados.find((x) => String(x.centro_id) === id);
        return formulario({ titulo: `Voucher: ${r.codigo}`, valores: { ...r, inicio: r.inicio ? String(r.inicio).slice(0, 10) : `${hojeISO().slice(0, 7)}-01`, saldo_inicial: r.saldo_inicial || '0', credito_mensal: '0' }, pedirMotivo: true, campos: [
          { nome: 'saldo_inicial', rotulo: 'Saldo inicial', tipo: 'moeda', obrigatorio: true }, { nome: 'inicio', rotulo: 'Mês inicial (dia 1)', tipo: 'data', obrigatorio: true },
          ...(!r.inicio ? [{ nome: 'credito_mensal', rotulo: 'Crédito mensal', tipo: 'moeda', obrigatorio: true }] : []),
        ], aoEnviar: async (d, opId) => { const ret = await api(`/api/vouchers/${id}`, { metodo: 'PUT', opId, dados: { ...d, versao: r.versao } }); avisar('Voucher salvo.'); await carregar(); return ret; } });
      },
      vigencia: (id) => formulario({ titulo: 'Nova vigência de crédito mensal', descricao: 'Válida a partir do mês informado, sem alterar meses anteriores.', pedirMotivo: true, valores: { inicio: `${hojeISO().slice(0, 7)}-01` }, campos: [
        { nome: 'inicio', rotulo: 'A partir de (dia 1 do mês)', tipo: 'data', obrigatorio: true }, { nome: 'credito_mensal', rotulo: 'Crédito mensal', tipo: 'moeda', obrigatorio: true },
      ], aoEnviar: async (d, opId) => { const ret = await api(`/api/vouchers/${id}/vigencias`, { metodo: 'POST', opId, dados: d }); avisar('Vigência salva.'); await carregar(); return ret; } }),
      historico: (id) => { const r = dados.find((x) => String(x.centro_id) === id); painel({ titulo: `Vigências: ${r.codigo}`, corpo: tabela({ linhas: r.vigencias || [], colunas: [{ titulo: 'Início', valor: (v) => dataBR(v.inicio) }, { titulo: 'Crédito mensal', valor: (v) => moeda(v.credito_mensal) }] }) }); },
    }); await carregar(); return { recarregar: carregar };
  },
};


