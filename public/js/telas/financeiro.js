import { estado, api, h, seguro, normal, aoDigitar, selecionados, acoes, avisar, formulario, dialogoEnvio, painel, tabela, aoClicar, cabecalho, abas, numeros, moeda, dataBR, dataHora, pode, gravaFin, hojeISO, confirmar, linkAnexo, codigoPequeno, opcoesLista, dataCurta, enviarArquivo, ICONE_LIXEIRA } from '../ui.js';
import { criarFiltros, ORIGENS_REEMBOLSO, origemReembolso } from '../filtros.js';

const FORMAS = [['PIX', 'Pix'], ['BOLETO', 'Boleto'], ['CARTAO', 'Cartão'], ['TRANSFERENCIA', 'Transferência'], ['DINHEIRO', 'Dinheiro']].map(([valor, rotulo]) => ({ valor, rotulo }));
const SIT = { AGUARDANDO_APROVACAO: 'Aguardando aprovação', APROVADO: 'A pagar', CORRECAO: 'Correção pedida', CORRIGIDO: 'Corrigido e reenviado', PAGO: 'Pago', RECUSADO: 'Recusado', CANCELADO: 'Cancelado' };
// Nomes das decisões no histórico do reembolso.
const DECISAO_REEMBOLSO = { ENVIADO: 'Enviado', APROVADO: 'Aprovado', RECUSADO: 'Recusado', PAGO: 'Pago', PAGO_PARCIAL: 'Pagamento parcial', ESTORNO_RECEBIDO: 'Estorno recebido', CANCELADO: 'Cancelado', CORRECAO: 'Correção pedida', CORRIGIDO: 'Corrigido e reenviado', FAVORECIDO_CORRIGIDO: 'Quem pagou corrigido por Suprimentos' };
// O que o Financeiro pode pedir para corrigir num reembolso.
const MOTIVOS_CORRECAO = [
  { valor: 'COMPROVANTE', rotulo: 'Comprovante errado ou ilegível' }, { valor: 'DUPLICADA', rotulo: 'Solicitação duplicada' },
  { valor: 'VALOR', rotulo: 'Valor diferente da nota fiscal' }, { valor: 'OUTRO', rotulo: 'Outro' },
];
const saldo = (r) => Math.max(0, Number(r.total ?? r.valor_total) - Number(r.devolvido || 0) - Number(r.pago || 0));

// Quem paga escolhe o banco, depois a forma (só as que o banco aceita; vem marcada a que quem comprou
// escolheu) e a linha da DRE (a categoria do item é de quem comprou e não decide a DRE). No reembolso,
// cada despesa tem a sua linha.
async function pagar(r, reembolso, aoConcluir) {
  const cfg = await api('/api/financeiro/contas-pagamento')
    .catch(() => ({ exige_banco: false, exige_linha: false, contas: [], linhas_dre: [], linha_projeto_id: null }));
  const bancos = cfg.contas || [];
  const formaCompra = FORMAS.some((f) => f.valor === r.forma_pagamento) ? r.forma_pagamento : 'PIX';
  const aceitam = bancos.filter((b) => (b.formas || []).includes(formaCompra));
  const linhas = (cfg.linhas_dre || []).map((k) => ({ valor: String(k.id), rotulo: `${k.codigo} ${k.nome}` }));
  const sugestao = (atual) => String(atual || (r.centro_tipo === 'PROJETO' && cfg.linha_projeto_id) || '');
  const despesas = reembolso ? (r.despesas || []) : [];
  const ajudaLinha = 'Onde entra na DRE. A categoria do item é de quem comprou.';
  const camposLinha = !linhas.length ? [] : reembolso
    ? despesas.map((d, i) => ({
      nome: `linha_${d.id}`, rotulo: despesas.length > 1 ? `Linha da DRE: ${d.descricao} (${moeda(d.valor)})` : 'Linha da DRE', tipo: 'select',
      vazio: 'Escolha a linha', opcoes: linhas, obrigatorio: cfg.exige_linha,
      ajuda: i ? '' : despesas.length > 1 ? `${ajudaLinha} Mudar a primeira muda as outras que estavam iguais.` : ajudaLinha,
    }))
    : [{ nome: 'linha_dre_id', rotulo: 'Linha da DRE', tipo: 'select', vazio: 'Escolha a linha', opcoes: linhas, obrigatorio: cfg.exige_linha, ajuda: ajudaLinha }];
  const valores = { valor: saldo(r), data: hojeISO(), forma: formaCompra, conta_bancaria_id: aceitam.length === 1 ? String(aceitam[0].id) : '', linha_dre_id: sugestao(r.linha_dre_id) };
  for (const d of despesas) valores[`linha_${d.id}`] = sugestao(d.linha_dre_id);
  await formulario({ titulo: reembolso ? `Pagar reembolso de ${r.favorecido_nome}` : `Registrar pagamento: ${r.nome}`, descricao: `${reembolso ? `${r.codigo}. ` : ''}Valor pendente: ${moeda(saldo(r))}. Anexe o comprovante do pagamento realizado.`,
    valores, botao: 'Registrar pagamento', largo: despesas.length > 1, campos: [
      { nome: 'valor', rotulo: 'Valor pago', tipo: 'moeda', obrigatorio: true }, { nome: 'data', rotulo: 'Data do pagamento', tipo: 'data', obrigatorio: true },
      ...(bancos.length ? [{ nome: 'conta_bancaria_id', rotulo: 'Banco', tipo: 'select', vazio: 'Escolha o banco', obrigatorio: cfg.exige_banco,
        ajuda: 'De onde saiu o dinheiro.', opcoes: bancos.map((b) => ({ valor: String(b.id), rotulo: b.nome })) }] : []),
      { nome: 'forma', rotulo: 'Forma de pagamento', tipo: 'select', vazio: false, opcoes: FORMAS, obrigatorio: true,
        ajuda: reembolso ? '' : `Quem comprou escolheu ${FORMAS.find((f) => f.valor === formaCompra).rotulo}. Pode trocar.` },
      ...camposLinha,
      { nome: 'comprovante_id', rotulo: 'Comprovante', tipo: 'arquivo', docTipo: 'COMPROVANTE', obrigatorio: true },
    ], aoMontar: (_dlg, form) => {
      // A forma mostra só o que o banco escolhido aceita.
      const banco = form.elements.conta_bancaria_id;
      const forma = form.elements.forma;
      const filtrar = () => {
        const b = bancos.find((x) => String(x.id) === banco.value);
        const pode = FORMAS.filter((f) => !b || (b.formas || []).includes(f.valor));
        const atual = forma.value;
        forma.replaceChildren(...pode.map((f) => new Option(f.rotulo, f.valor)));
        forma.value = pode.some((f) => f.valor === atual) ? atual : (pode[0]?.valor || '');
      };
      if (banco) { banco.addEventListener('change', filtrar); filtrar(); }
      if (despesas.length > 1) {
        const primeira = form.elements[`linha_${despesas[0].id}`];
        let antes = primeira.value;
        primeira.addEventListener('change', () => {
          for (const d of despesas.slice(1)) {
            const s = form.elements[`linha_${d.id}`];
            if (s.value === antes) s.value = primeira.value;
          }
          antes = primeira.value;
        });
      }
    }, aoEnviar: async (d, opId) => {
      const dados = { ...d, versao: r.versao };
      if (reembolso) {
        dados.linhas = Object.fromEntries(despesas.map((x) => [x.id, d[`linha_${x.id}`] || null]));
        for (const x of despesas) delete dados[`linha_${x.id}`];
      }
      const retorno = await api(`/api/${reembolso ? 'reembolsos' : 'compras'}/${r.id}/pagamentos`, { metodo: 'POST', dados, opId });
      avisar('Pagamento registrado.'); await aoConcluir(); return retorno;
    },
  });
}

function tabelaPagamentos(linhas) {
  return tabela({ linhas, vazio: 'Nenhum pagamento registrado.', classeLinha: (p) => p.anulado ? 'inativo' : '', colunas: [
    { titulo: 'Data', valor: (p) => dataBR(p.data) || 'Não informada' }, { titulo: 'Valor', classe: 'num', valor: (p) => moeda(p.valor) },
    { titulo: 'Forma', valor: (p) => FORMAS.find((f) => f.valor === p.forma)?.rotulo || p.forma },
    { titulo: 'Comprovante', valor: (p) => (p.comprovante_id ? linkAnexo({ id: p.comprovante_id, nome: 'Abrir comprovante' }) : p.legado_id && pode('financeiro') ? 'Não consta no histórico importado' : 'Só com o Financeiro e quem recebe') },
    { titulo: '', valor: (p) => p.anulado ? 'Anulado' : gravaFin() ? h`<button class="btn btn-pequeno" data-anular="${p.id}">Anular</button>` : '' },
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
    el.innerHTML = h`${cabecalho('Contas a pagar', 'Compras pagas pela empresa. Registre pagamentos totais ou parciais com comprovante; notas fiscais e boletos ficam vinculados à compra. Faltou a nota ou o boleto? Peça a Suprimentos.')}<div data-abas></div>
      <div data-filtros></div><div data-kpis></div><div data-acoes-lote></div><div data-lista></div>`.toString();
    // Documentos da compra: o que falta para pagar (nota sempre; boleto quando a forma é boleto) e o pedido em aberto.
    const tem = (r, t) => (r.documentos || []).some((d) => d.tipo === t);
    const faltam = (r) => [!tem(r, 'NFE') && 'NFE', r.forma_pagamento === 'BOLETO' && !tem(r, 'BOLETO') && 'BOLETO'].filter(Boolean);
    const NOME_DOC = { NFE: 'nota fiscal', BOLETO: 'boleto' };
    // Vencimento: quantos dias faltam (negativo = vencida).
    const dias = (r) => (r.vencimento ? Math.round((new Date(`${String(r.vencimento).slice(0, 10)}T12:00:00`) - new Date(`${hojeISO()}T12:00:00`)) / 86400000) : null);
    const seloVencimento = (r) => {
      const d = dias(r);
      if (d == null) return h`<span class="sub">sem vencimento</span>`;
      const quando = d < 0 ? `vencida há ${-d} ${d === -1 ? 'dia' : 'dias'}` : d === 0 ? 'vence hoje' : `em ${d} ${d === 1 ? 'dia' : 'dias'}`;
      return h`${dataBR(r.vencimento)}<span class="sub ${d <= 0 ? 'texto-perigo' : d <= 3 ? 'texto-alerta' : ''}">${quando}</span>`;
    };
    // Conferência: pedido × recebimento × nota fiscal (lida do XML).
    const conferencia = (r) => {
      const nf = (r.notas || [])[0];
      const esperado = Number(r.qtd_esperada || 0);
      const recebido = Number(r.qtd_recebida || 0);
      const partes = [];
      partes.push(nf ? (nf.divergencias.length ? h`<span class="selo perigo">NF ${nf.numero}: não bate</span><span class="sub texto-perigo">${nf.divergencias.join('; ')}</span>`
        : h`<span class="selo">NF ${nf.numero} confere</span>`) : h`<span class="sub">sem XML da nota</span>`);
      partes.push(esperado > 0 ? (recebido >= esperado - 0.0005 ? h`<span class="sub">recebido ${recebido} de ${esperado}</span>` : h`<span class="sub texto-alerta">recebido ${recebido} de ${esperado}</span>`) : '');
      return h`${partes}`;
    };
    // Previsão: o que vence, agrupado por semana.
    const desenharPrevisao = (linhas) => {
      const grupos = [['Vencidas', (d) => d != null && d < 0], ['Esta semana (até 7 dias)', (d) => d != null && d >= 0 && d <= 7], ['Próxima semana', (d) => d != null && d > 7 && d <= 14],
        ['Daqui a 15 a 30 dias', (d) => d != null && d > 14 && d <= 30], ['Depois de 30 dias', (d) => d != null && d > 30], ['Sem vencimento informado', (d) => d == null]];
      return h`${grupos.map(([nome, teste]) => {
        const ls = linhas.filter((r) => teste(dias(r)));
        if (!ls.length) return '';
        return h`<section class="bloco"><h2>${nome} <span class="sub">${ls.length} ${ls.length === 1 ? 'compra' : 'compras'} · ${moeda(ls.reduce((s, r) => s + saldo(r), 0))}</span></h2>
          ${tabela({ linhas: ls, colunas: [
            { titulo: 'Vencimento', valor: seloVencimento }, { titulo: 'Compra', valor: (r) => h`<strong>${r.nome}</strong><span class="sub">${r.fornecedor} · ${r.centro_nome}</span>` },
            { titulo: 'Forma', valor: (r) => r.forma_pagamento || '—' }, { titulo: 'A pagar', classe: 'num', valor: (r) => moeda(saldo(r)) },
          ] })}</section>`;
      })}`;
    };
    const desenhar = () => {
      el.querySelector('[data-abas]').innerHTML = abas([['a_pagar', 'A pagar'], ['previsao', 'Previsão por vencimento'], ['pagas', 'Pagas']], aba).toString();
      const linhas = dados.filter((r) => filtros.passa(r, {
        texto: (x) => `${x.nome} ${x.fornecedor} ${x.pedido_codigo} ${x.centro_codigo} ${x.centro_nome}`, centro: (x) => x.centro_id, data: (x) => x.data_compra,
      }));
      el.querySelector('[data-kpis]').innerHTML = numeros([['Compras', String(linhas.length)], ['Valor total', moeda(linhas.reduce((s, r) => s + Number(r.total ?? r.valor_total), 0))], ['Pendente', moeda(linhas.reduce((s, r) => s + saldo(r), 0))],
        aba !== 'pagas' && ['Vencidas ou em até 3 dias', String(linhas.filter((r) => dias(r) != null && dias(r) <= 3).length), moeda(linhas.filter((r) => dias(r) != null && dias(r) <= 3).reduce((s, r) => s + saldo(r), 0))],
        aba === 'a_pagar' && ['Sem nota fiscal', String(linhas.filter((r) => !tem(r, 'NFE')).length), `${linhas.filter((r) => r.docs_pedidos).length} já pedidas a Suprimentos`]]).toString();
      if (aba === 'previsao') {
        el.querySelector('[data-acoes-lote]').innerHTML = '';
        el.querySelector('[data-lista]').innerHTML = desenharPrevisao(linhas).toString() || h`<p class="vazio">Nada a pagar.</p>`.toString();
        return;
      }
      el.querySelector('[data-acoes-lote]').innerHTML = aba === 'a_pagar' && linhas.length && gravaFin() ? h`<div class="filtros"><span class="espaco"></span>
        <button class="btn" data-acao="pedirLote">Pedir NF ou boleto das marcadas</button></div>`.toString() : '';
      el.querySelector('[data-lista]').innerHTML = tabela({ linhas, vazio: 'Nenhuma compra nesta aba.', selecionar: aba === 'a_pagar' && gravaFin() ? {} : null, colunas: [
        { titulo: 'Compra', valor: (r) => h`<strong>${r.nome}</strong><span class="sub">${r.centro_nome}</span>${codigoPequeno(r.pedido_codigo, `#/pedido?id=${r.pedido_id}`)}` },
        { titulo: 'Fornecedor', valor: (r) => r.fornecedor }, { titulo: 'Total', classe: 'num', valor: (r) => h`${moeda(r.total ?? r.valor_total)}${Math.abs(Number(r.total ?? r.valor_total) - Number(r.valor_total)) > 0.009 ? h`<span class="sub">parte da Empresa · compra ${moeda(r.valor_total)}</span>` : ''}` },
        aba === 'a_pagar' && { titulo: 'Vencimento', ordem: (r) => r.vencimento || '9999', valor: seloVencimento },
        { titulo: 'Pago / Pendente', classe: 'num', valor: (r) => h`${moeda(r.pago)}<span class="sub">${moeda(saldo(r))} pendente</span>` },
        { titulo: 'Documentos', valor: (r) => h`${(r.documentos || []).map((d) => h`${linkAnexo(d)} `)}
          ${!r.pago_em && !r.pago_legado ? faltam(r).map((t) => h`<span class="selo alerta">Sem ${NOME_DOC[t]}</span> `) : ''}
          ${r.docs_pedidos ? h`<span class="sub">Pedido a Suprimentos em ${dataBR(r.docs_pedidos.em)}${r.docs_pedidos.por ? ` por ${r.docs_pedidos.por}` : ''}</span>` : ''}` },
        aba === 'a_pagar' && { titulo: 'Conferência', valor: conferencia },
        { titulo: '', valor: (r) => {
          // Perfis Aprovador e Consulta do Financeiro só olham os pagamentos.
          const aberta = !r.pago_em && !r.pago_legado && gravaFin();
          return acoes([aberta && { acao: 'pagar', id: r.id, rotulo: 'Registrar pagamento', principal: true }],
            [aberta && { acao: 'vencimento', id: r.id, rotulo: r.vencimento ? 'Alterar vencimento' : 'Informar vencimento' },
              aberta && { acao: 'pedirDocs', id: r.id, rotulo: r.docs_pedidos ? 'Pedir NF ou boleto de novo' : 'Pedir NF ou boleto a Suprimentos' },
              gravaFin() && { acao: 'anexar', id: r.id, rotulo: 'Anexar documento' }, { acao: 'historico', id: r.id, rotulo: 'Pagamentos' }]);
        } },
      ].filter(Boolean) }).toString();
    };
    const carregar = async () => { dados = await api(`/api/financeiro/compras?aba=${aba === 'previsao' ? 'a_pagar' : aba}`); desenhar(); };
    el.addEventListener('click', async (ev) => { const b = ev.target.closest('[data-acao="aba"]'); if (b) { aba = b.dataset.id; await carregar().catch((e) => avisar(e.message, 'erro')); } });
    filtros.montar(el.querySelector('[data-filtros]'), desenhar);
    // Pede a Suprimentos a nota fiscal e/ou o boleto de uma ou várias compras.
    const pedirDocs = (compras) => formulario({
      titulo: compras.length === 1 ? `Pedir documentos: ${compras[0].nome}` : `Pedir documentos de ${compras.length} compras`,
      descricao: 'Suprimentos recebe o pedido (no sino e por e-mail) e anexa os documentos à compra. Quando estiverem anexados, você é avisado.',
      campos: [
        { nome: 'tipos', rotulo: 'O que falta', tipo: 'checks', obrigatorio: true, opcoes: [{ valor: 'NFE', rotulo: 'Nota fiscal' }, { valor: 'BOLETO', rotulo: 'Boleto' }] },
        { nome: 'observacao', rotulo: 'Observação para Suprimentos', tipo: 'textarea', max: 500 },
      ],
      valores: { tipos: [...new Set(compras.flatMap((r) => faltam(r)))].length ? [...new Set(compras.flatMap((r) => faltam(r)))] : ['NFE'] },
      botao: 'Pedir a Suprimentos',
      aoEnviar: async (d, opId) => {
        if (!d.tipos.length) throw new Error('Marque o que falta: nota fiscal, boleto ou os dois.');
        const r = await api('/api/compras/solicitar-documentos', { metodo: 'POST', opId, dados: { compra_ids: compras.map((c) => c.id), tipos: d.tipos, observacao: d.observacao } });
        avisar(`Pedido enviado a Suprimentos (${r.pedidas} ${r.pedidas === 1 ? 'compra' : 'compras'}${r.ja_tinham ? `; ${r.ja_tinham} já ${r.ja_tinham === 1 ? 'tinha' : 'tinham'} os documentos` : ''}).`);
        await carregar(); return r;
      },
    });
    // O Financeiro também anexa, quando a nota ou o boleto chega direto para ele.
    const anexarDoc = (r) => formulario({
      titulo: `Anexar documento: ${r.nome}`,
      campos: [
        { nome: 'tipo', rotulo: 'Tipo', tipo: 'select', vazio: false, opcoes: [{ valor: 'NFE', rotulo: 'Nota fiscal (NFe)' }, { valor: 'BOLETO', rotulo: 'Boleto' }, { valor: 'OUTRO', rotulo: 'Outro' }] },
        { nome: 'arquivo', rotulo: 'Arquivo (PDF, imagem ou XML)', tipo: 'html', html: h`<input type="file" name="arquivo" accept=".pdf,.png,.jpg,.jpeg,.webp,.xml" required>` },
      ],
      botao: 'Anexar',
      aoEnviar: async (_d, opId) => {
        const form = [...document.querySelectorAll('dialog[open] form')].pop(); // a janela de cima
        const arq = form.elements.arquivo.files[0];
        if (!arq) throw new Error('Escolha o arquivo.');
        const doc = await enviarArquivo(arq, form.elements.tipo.value);
        const res = await api(`/api/compras/${r.id}/documentos`, { metodo: 'POST', opId, dados: { anexos: [doc.id] } });
        avisar('Documento anexado.'); await carregar(); return res;
      },
    });
    aoClicar(el, {
      vencimento: (id) => {
        const r = dados.find((x) => String(x.id) === id);
        return formulario({
          titulo: `Vencimento: ${r.nome}`,
          descricao: 'Data em que o pagamento vence (boleto, prazo combinado). Com o XML da nota anexado, o vencimento das duplicatas é preenchido sozinho.',
          campos: [{ nome: 'vencimento', rotulo: 'Vence em', tipo: 'data' }],
          valores: { vencimento: r.vencimento ? String(r.vencimento).slice(0, 10) : '' },
          aoEnviar: async (d, opId) => { const res = await api(`/api/compras/${r.id}/vencimento`, { metodo: 'PUT', opId, dados: d }); avisar('Vencimento salvo.'); await carregar(); return res; },
        });
      },
      pedirDocs: (id) => pedirDocs([dados.find((r) => String(r.id) === id)]),
      pedirLote: () => {
        const ids = selecionados(el);
        if (!ids.length) { avisar('Marque na lista as compras para pedir os documentos.', 'erro'); return null; }
        return pedirDocs(dados.filter((r) => ids.includes(String(r.id))));
      },
      anexar: (id) => anexarDoc(dados.find((r) => String(r.id) === id)),
      pagar: (id) => pagar(dados.find((r) => String(r.id) === id), false, carregar), historico: (id) => {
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
export const filtrosReembolso = (comSituacao = true, { inativos = false } = {}) => criarFiltros({
  inativos,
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
      ? ''
      : cabecalho(financeiro ? 'Reembolsos' : 'Meus reembolsos', financeiro ? 'Reembolsos aprovados pelo Gerente do centro: pagar e acompanhar.' : 'Reembolsos que você pediu ou que vai receber.', botaoNovo)}
      <div data-abas></div><div data-filtros></div><div data-kpis></div><div data-lista></div>`.toString();
    const carregar = async () => {
      dados = await api(`/api/reembolsos?aba=${aba}`); desenhar();
    };
    const desenhar = () => {
      el.querySelector('[data-abas]').innerHTML = financeiro ? abas([['a_pagar', 'A pagar', estado.pendencias?.reembolsos_pagar], ['correcao', 'Em correção'], ['estornos', 'Estornos a receber', estado.pendencias?.estornos], ['pagos', 'Pagos'], ['todos', 'Todos']], aba).toString() : '';
      const linhas = dados.filter((r) => filtros.passa(r, leituraReembolso));
      el.querySelector('[data-kpis]').innerHTML = numeros([['Reembolsos', String(linhas.length)], ['Valor solicitado', moeda(linhas.reduce((s, r) => s + Number(r.total), 0))], ['Pago', moeda(linhas.reduce((s, r) => s + Number(r.pago), 0))]]).toString();
      el.querySelector('[data-lista]').innerHTML = tabela({ linhas, vazio: filtros.ativo() ? 'Nenhum reembolso com esses filtros.' : financeiro ? 'Nenhum reembolso nesta aba.' : 'Nenhum reembolso pedido por você ou para você.', colunas: [
        { titulo: 'Reembolso', ordem: (r) => r.id, valor: (r) => h`<button class="link forte" data-acao="ver" data-id="${r.id}">${r.centro_nome}</button><span class="sub">${dataCurta(r.criado_em)}</span>${codigoPequeno(r.codigo)}` },
        { titulo: 'Favorecido', ordem: (r) => r.favorecido_nome, valor: (r) => h`${r.favorecido_nome}<span class="sub">Solicitado por ${r.solicitante_nome}</span>` },
        { titulo: 'Situação', ordem: (r) => r.estado, valor: (r) => h`<span class="selo ${['AGUARDANDO_APROVACAO', 'CORRECAO'].includes(r.estado) ? 'alerta' : ''}">${SIT[r.estado]}</span>${r.estado === 'AGUARDANDO_APROVACAO' ? h`<span class="sub">Com ${r.aprovador_nome || 'o Financeiro'}</span>` : r.estado === 'CORRECAO' ? h`<span class="sub">Com ${r.solicitante_nome}</span>` : ''}${r.estorno_pendente ? h` <span class="selo perigo">Estorno de ${moeda(r.estorno_valor)} a receber</span>` : ''}` },
        { titulo: 'Total', classe: 'num', ordem: (r) => Number(r.total), valor: (r) => moeda(r.total) }, { titulo: 'Pendente', classe: 'num', ordem: (r) => saldo(r), valor: (r) => moeda(saldo(r)) },
        { titulo: '', valor: (r) => h`<button class="btn btn-pequeno" data-acao="ver" data-id="${r.id}">Abrir</button>` },
      ] }).toString();
    };
    el.addEventListener('click', async (ev) => { const b = ev.target.closest('[data-acao="aba"]'); if (b && financeiro) { aba = b.dataset.id; await carregar().catch((e) => avisar(e.message, 'erro')); } });
    filtros.montar(el.querySelector('[data-filtros]'), desenhar);
    aoClicar(el, { novo: () => { location.hash = '#/reembolso'; }, ver: (id) => abrirReembolso(id, carregar) });
    await carregar(); if (params?.get('id')) await abrirReembolso(params.get('id'), carregar);
    return { recarregar: carregar };
  },
});
export const reembolsos = telaReembolsos(true);
export const meusReembolsos = telaReembolsos(false);

// Aprovar ou recusar um reembolso (usado no detalhe e na lista de Minhas › Aprovações).
export function decidirReembolso(r, resultado, aoConcluir) {
  return confirmar({ titulo: `${resultado === 'APROVADO' ? 'Aprovar' : 'Recusar'} reembolso de ${r.favorecido_nome}`, descricao: `${moeda(r.total)} · ${r.codigo}`, motivo: resultado === 'RECUSADO', perigo: resultado === 'RECUSADO', aoEnviar: async (motivo, opId) => {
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
  // Por enquanto o ADM registra o pagamento de reembolso dele mesmo (aprovar e pedir correção, não).
  const paga = gravaFin() && (!conflito || estado.usuario.adm);
  const pedeCorrecao = paga && !conflito;
  // Correção pedida pelo Financeiro: quem pediu (ou o ADM) corrige e reenvia.
  const corrige = r.estado === 'CORRECAO' && (r.solicitante_id === estado.usuario.id || estado.usuario.adm);
  const pedidoCorrecao = [...r.decisoes].reverse().find((d) => d.resultado === 'CORRECAO');
  const dlg = painel({ titulo: `Reembolso de ${r.favorecido_nome}`, descricao: `${r.centro_nome} · ${SIT[r.estado]} · ${r.codigo}`, corpo: h`
    <dl class="ficha"><dt>Favorecido</dt><dd>${r.favorecido_nome}${r.banco_favorecido ? h`<span class="sub">${r.banco_favorecido}</span>` : h`<span class="sub texto-perigo">Dados bancários não cadastrados</span>`}</dd>${r.departamento ? h`<dt>Departamento</dt><dd>${r.departamento}</dd>` : ""}${r.lote ? h`<dt>Envio</dt><dd>${r.lote}</dd>` : ""}<dt>Solicitante</dt><dd>${r.solicitante_nome}</dd><dt>Total</dt><dd>${moeda(r.total)}</dd><dt>Pendente</dt><dd>${moeda(saldo(r))}</dd>
      ${r.estado === 'AGUARDANDO_APROVACAO' ? h`<dt>Quem aprova</dt><dd>${r.aprovador_nome ? `${r.aprovador_nome} (${r.aprovador_id === r.gerente_id ? 'Gerente' : 'Diretor'} do centro)` : 'Financeiro (o centro não tem Gerente nem Diretor livre de conflito)'}</dd>` : ''}
      <dt>Observações</dt><dd>${r.observacoes || '—'}</dd></dl>
    ${r.compra_id ? h`<p class="nota">Reembolso vinculado à compra ${r.compra_id}${r.estado === 'CANCELADO' ? ', que foi cancelada' : ''}.</p>` : ''}
    ${r.estorno_pendente ? h`<p class="efeitos">A compra foi cancelada depois do pagamento: ${r.favorecido_nome} precisa devolver ${moeda(r.estorno_valor)} à empresa.</p>` : ''}
    ${r.estorno_recebido_em ? h`<p class="nota">Estorno de ${moeda(r.estorno_valor)} recebido em ${dataBR(r.estorno_recebido_em)}.</p>` : ''}
    ${conflito && pode('financeiro') ? h`<p class="nota">${estado.usuario.adm ? 'Este reembolso é seu: você pode registrar o pagamento, mas não aprovar nem pedir correção.' : 'Quem solicitou ou vai receber este reembolso não pode aprová-lo nem registrar seu pagamento.'}</p>` : ''}
    ${r.estado === 'CORRECAO' && pedidoCorrecao ? h`<div class="nota nota-alerta"><strong>${pedidoCorrecao.usuario_nome || 'O Financeiro'} pediu correção em ${dataHora(pedidoCorrecao.data)}.</strong><br>${pedidoCorrecao.motivo}${corrige ? h`<br>${pedidoCorrecao.destino === 'DUPLICADA' ? 'Se for mesmo repetido, cancele este reembolso. Senão, corrija e reenvie.' : 'Corrija o que foi apontado e reenvie: o reembolso volta para aprovação.'}` : ''}</div>` : ''}
    <div class="acoes">${r.pode_aprovar ? h`<button class="btn btn-principal" data-acao="aprovar">Aprovar</button><button class="btn btn-perigo" data-acao="recusar">Recusar</button>` : ''}
    ${paga && r.estado === 'APROVADO' ? h`<button class="btn btn-principal" data-acao="pagar">Registrar pagamento</button>` : ''}
    ${corrige ? h`<button class="btn btn-principal" data-acao="corrigir">Corrigir e reenviar</button>` : ''}
    ${pedeCorrecao && !r.compra_id && ['AGUARDANDO_APROVACAO', 'APROVADO'].includes(r.estado) && !r.pagamentos.some((p) => !p.anulado) ? h`<button class="btn" data-acao="pedirCorrecao">Pedir correção</button>` : ''}
    ${gravaFin() && r.estorno_pendente ? h`<button class="btn btn-principal" data-acao="estorno">Registrar estorno recebido</button>` : ''}
    ${!r.compra_id && ((['AGUARDANDO_APROVACAO', 'CORRECAO'].includes(r.estado) && r.solicitante_id === estado.usuario.id) || (estado.usuario.adm && ['AGUARDANDO_APROVACAO', 'APROVADO', 'CORRECAO'].includes(r.estado))) ? h`<button class="btn btn-perigo" data-acao="cancelar">Cancelar reembolso</button>` : ''}</div>
    <h3>Despesas</h3>${tabela({ linhas: r.despesas, colunas: [
      { titulo: 'Data', valor: (d) => dataBR(d.data) }, { titulo: 'Descrição', valor: (d) => h`${d.descricao}<span class="sub">${d.categoria}</span>` },
      { titulo: 'Valor', classe: 'num', valor: (d) => moeda(d.valor) }, { titulo: 'Documento', valor: (d) => (d.documento_id ? linkAnexo({ id: d.documento_id, nome: d.documento_nome }) : h`<span class="sub">Sem comprovante</span>`) },
    ] })}${(r.documentos_compra || []).length ? h`<h3>Documentos da compra</h3><p>${r.documentos_compra.map((d) => h`<span class="selo off">${({ NFE: 'Nota fiscal', BOLETO: 'Boleto', COMPROVANTE: 'Comprovante' })[d.tipo] || 'Documento'}</span> ${linkAnexo(d)} `)}</p>` : ''}<h3>Pagamentos</h3>${tabelaPagamentos(r.pagamentos)}
    <h3>Histórico de decisões</h3><ol class="linha-tempo">${r.decisoes.map((d) => h`<li><span class="quando">${dataHora(d.data)} · ${d.usuario_nome || 'Sistema'}</span><strong>${DECISAO_REEMBOLSO[d.resultado] || SIT[d.resultado] || d.resultado}</strong><span>${d.motivo}</span></li>`)}</ol>` });
  const concluir = async () => { dlg.close(); await aoConcluir(); };
  aoClicar(dlg, {
    estorno: () => formulario({
      titulo: `Estorno recebido: ${r.favorecido_nome}`, descricao: `${r.codigo}. ${r.favorecido_nome} devolveu ${moeda(r.estorno_valor)} à empresa.`,
      campos: [{ nome: 'data', rotulo: 'Data da devolução', tipo: 'data', obrigatorio: true }, { nome: 'motivo', rotulo: 'Observação', max: 500, largo: true }],
      valores: { data: hojeISO() }, botao: 'Registrar',
      aoEnviar: async (d, opId) => { const ret = await api(`/api/reembolsos/${r.id}/estorno`, { metodo: 'POST', opId, dados: { ...d, versao: r.versao } }); avisar('Estorno registrado.'); await concluir(); return ret; },
    }),
    pedirCorrecao: () => formulario({
      titulo: `Pedir correção: reembolso de ${r.favorecido_nome}`,
      descricao: `${r.codigo} · ${moeda(r.total)}. O reembolso volta para ${r.solicitante_nome} corrigir; depois de reenviado, passa de novo pela aprovação.`,
      campos: [
        { nome: 'tipo', rotulo: 'O que precisa corrigir', tipo: 'select', opcoes: MOTIVOS_CORRECAO, obrigatorio: true },
        { nome: 'motivo', rotulo: 'Explique o que está errado', tipo: 'textarea', obrigatorio: true, max: 500, largo: true },
      ],
      botao: 'Pedir correção',
      aoEnviar: async (d, opId) => { const ret = await api(`/api/reembolsos/${r.id}/correcao`, { metodo: 'POST', opId, dados: { ...d, versao: r.versao } }); avisar(`Correção pedida. ${r.solicitante_nome} foi avisado.`); await concluir(); return ret; },
    }),
    corrigir: () => corrigirReembolso(r, concluir),
    aprovar: () => decidirReembolso(r, 'APROVADO', concluir), recusar: () => decidirReembolso(r, 'RECUSADO', concluir), pagar: () => pagar(r, true, concluir),
    cancelar: () => confirmar({ titulo: `Cancelar reembolso de ${r.favorecido_nome}`, descricao: r.codigo, motivo: true, perigo: true, aoEnviar: async (motivo, opId) => { const ret = await api(`/api/reembolsos/${r.id}/cancelar`, { metodo: 'POST', opId, dados: { motivo, versao: r.versao } }); avisar('Reembolso cancelado.'); await concluir(); return ret; } }),
  }); ligarAnulacao(dlg, r.pagamentos, aoConcluir);
}

// Corrigir e reenviar: quem pediu ajusta as despesas (data, descrição, categoria, valor e comprovante),
// pode tirar uma despesa lançada em dobro ou incluir outra, e reenvia para aprovação.
async function corrigirReembolso(r, aoConcluir) {
  const categorias = await opcoesLista('CATEGORIA');
  const opcoesCat = (atual) => [...new Set([...categorias.map((c) => c.valor), atual].filter(Boolean))];
  const linha = (d) => h`<tr data-desp="${d.id || ''}">
    <td data-rotulo="Data"><input type="date" name="data" value="${String(d.data || '').slice(0, 10)}" max="${hojeISO()}" aria-label="Data"></td>
    <td data-rotulo="Descrição"><input name="descricao" maxlength="200" value="${d.descricao || ''}" aria-label="Descrição"></td>
    <td data-rotulo="Categoria"><select name="categoria" aria-label="Categoria"><option value="">Selecione</option>${opcoesCat(d.categoria).map((c) => h`<option ${c === d.categoria ? 'selected' : ''}>${c}</option>`)}</select></td>
    <td data-rotulo="Valor (R$)"><input name="valor" inputmode="decimal" value="${d.valor != null ? String(d.valor).replace('.', ',') : ''}" aria-label="Valor"></td>
    <td data-rotulo="Comprovante">${d.documento_id ? h`<span class="sub">Atual: ${linkAnexo({ id: d.documento_id, nome: d.documento_nome })}</span>` : ''}
      <input type="file" name="comprovante" accept=".pdf,.png,.jpg,.jpeg" aria-label="${d.documento_id ? 'Trocar comprovante' : 'Comprovante'}">${d.documento_id ? h`<small class="sub">Escolha um arquivo só se for trocar.</small>` : ''}</td>
    <td><button type="button" class="btn btn-icone" data-tirar title="Tirar esta despesa" aria-label="Tirar esta despesa">${ICONE_LIXEIRA}</button></td>
  </tr>`;
  const pedido = [...r.decisoes].reverse().find((d) => d.resultado === 'CORRECAO');
  return dialogoEnvio({
    titulo: `Corrigir reembolso de ${r.favorecido_nome}`,
    descricao: `${r.codigo}${pedido ? `. Pedido do Financeiro: ${pedido.motivo}` : ''}`,
    largo: true,
    botao: 'Reenviar para aprovação',
    corpo: h`<div class="tabela-caixa"><table class="correcao-despesas"><thead><tr><th>Data</th><th>Descrição</th><th>Categoria</th><th>Valor (R$)</th><th>Comprovante</th><th></th></tr></thead>
      <tbody data-linhas>${r.despesas.map(linha)}</tbody></table></div>
      <div class="acoes"><button type="button" class="btn btn-pequeno" data-nova-despesa>+ Nova despesa</button></div>
      <label class="campo largo"><span>Observação para quem aprova (o que foi corrigido)</span><textarea name="observacoes" maxlength="1000"></textarea></label>`,
    aoMontar: (dlg) => {
      dlg.addEventListener('click', (ev) => {
        if (ev.target.closest('[data-nova-despesa]')) dlg.querySelector('[data-linhas]').insertAdjacentHTML('beforeend', linha({ data: hojeISO() }).toString());
        const tirar = ev.target.closest('[data-tirar]');
        if (tirar) tirar.closest('tr').remove();
      });
    },
    validar: (form) => {
      const linhas = [...form.querySelectorAll('tr[data-desp]')];
      if (!linhas.length) return 'O reembolso precisa de ao menos uma despesa. Se ele não vale mais (ex.: duplicado), feche e use "Cancelar reembolso".';
      for (const [n, tr] of linhas.entries()) {
        const v = (k) => tr.querySelector(`[name="${k}"]`).value.trim();
        if (!v('data') || !v('descricao') || !v('categoria') || !v('valor')) return `Despesa ${n + 1}: preencha data, descrição, categoria e valor.`;
        if (!tr.dataset.desp && !tr.querySelector('[name="comprovante"]').files.length) return `Despesa ${n + 1}: anexe o comprovante.`;
      }
      return null;
    },
    aoEnviar: async (form, opId) => {
      const despesas = [];
      for (const tr of form.querySelectorAll('tr[data-desp]')) {
        const v = (k) => tr.querySelector(`[name="${k}"]`).value.trim();
        const arq = tr.querySelector('[name="comprovante"]').files[0];
        const documentoId = arq ? (await enviarArquivo(arq, 'COMPROVANTE')).id : undefined;
        despesas.push({
          id: tr.dataset.desp ? Number(tr.dataset.desp) : undefined,
          data: v('data'), descricao: v('descricao'), categoria: v('categoria'),
          valor: v('valor'), documento_id: documentoId,
        });
      }
      const ret = await api(`/api/reembolsos/${r.id}/corrigir`, { metodo: 'POST', opId, dados: { versao: r.versao, despesas, observacoes: form.elements.observacoes.value } });
      avisar('Reembolso corrigido e reenviado para aprovação.');
      await aoConcluir();
      document.dispatchEvent(new Event('pendencias'));
      return ret;
    },
  });
}

// Formulários do voucher, usados na tela de Vouchers (ADM) e em Financeiro › Centros de custo.
// O ADM altera direto; o Financeiro envia um pedido que o ADM aprova (o servidor decide pelo perfil).
const avisoVoucher = (r, salvo) => avisar(r?.pendente ? 'Pedido enviado ao ADM. A alteração vale depois que ele aprovar.' : salvo);
export const formVoucher = (r, aoConcluir) => formulario({
  titulo: r.inicio ? `Alterar voucher: ${r.nome}` : `Configurar voucher: ${r.nome}`,
  descricao: estado.usuario?.adm ? (r.inicio ? '' : 'Com voucher, o projeto deixa de ter lista de materiais: as compras são feitas direto por solicitação. O Gerente e o Diretor serão avisados.')
    : 'Vai como pedido para o ADM aprovar. A alteração só vale depois da aprovação.',
  valores: { ...r, inicio: r.inicio ? String(r.inicio).slice(0, 10) : `${hojeISO().slice(0, 7)}-01`, saldo_inicial: r.saldo_inicial || '0', credito_mensal: '0',
    acumulado: r.inicio ? String(Math.round((Number(r.saldo_inicial) + Number(r.creditos)) * 100) / 100) : '' },
  pedirMotivo: true,
  botao: estado.usuario?.adm ? 'Salvar' : 'Pedir ao ADM',
  campos: [
    { nome: 'saldo_inicial', rotulo: 'Saldo inicial', tipo: 'moeda', obrigatorio: true }, { nome: 'inicio', rotulo: 'Mês inicial (dia 1)', tipo: 'data', obrigatorio: true },
    ...(!r.inicio ? [{ nome: 'credito_mensal', rotulo: 'Crédito mensal', tipo: 'moeda', obrigatorio: true }] : []),
    { nome: 'acumulado', rotulo: 'Acumulado até hoje (saldo inicial + créditos)', tipo: 'moeda', largo: true,
      ajuda: 'Mude aqui para corrigir o total disponível: o saldo inicial é recalculado sozinho. Se mudar o saldo inicial, deixe este como está.' },
  ],
  aoEnviar: async (d, opId) => {
    // Acumulado alterado: vai ele (o servidor recalcula o saldo inicial). Senão, vai o saldo inicial.
    const original = r.inicio ? Math.round((Number(r.saldo_inicial) + Number(r.creditos)) * 100) / 100 : null;
    const num = (v) => Number(String(v || '').replace(/\./g, '').replace(',', '.'));
    const mudouAcumulado = String(d.acumulado || '').trim() !== '' && (original == null || Math.abs(num(d.acumulado) - original) > 0.009);
    const dados = { ...d, versao: r.versao };
    if (mudouAcumulado) delete dados.saldo_inicial; else delete dados.acumulado;
    const ret = await api(`/api/vouchers/${r.centro_id}`, { metodo: 'PUT', opId, dados });
    avisoVoucher(ret, 'Voucher salvo.'); await aoConcluir(); return ret;
  },
});
export const formVigencia = (r, aoConcluir) => formulario({
  titulo: `Novo crédito mensal: ${r.nome}`,
  descricao: `Válido a partir do mês informado, sem alterar meses anteriores.${estado.usuario?.adm ? '' : ' Vai como pedido para o ADM aprovar.'}`,
  pedirMotivo: true, valores: { inicio: `${hojeISO().slice(0, 7)}-01` },
  botao: estado.usuario?.adm ? 'Salvar' : 'Pedir ao ADM',
  campos: [{ nome: 'inicio', rotulo: 'A partir de (dia 1 do mês)', tipo: 'data', obrigatorio: true }, { nome: 'credito_mensal', rotulo: 'Crédito mensal', tipo: 'moeda', obrigatorio: true }],
  aoEnviar: async (d, opId) => { const ret = await api(`/api/vouchers/${r.centro_id}/vigencias`, { metodo: 'POST', opId, dados: d }); avisoVoucher(ret, 'Vigência salva.'); await aoConcluir(); return ret; },
});
const SIT_PEDIDO_VOUCHER = { PENDENTE: ['Aguardando o ADM', 'alerta'], APROVADA: ['Aprovado', ''], RECUSADA: ['Recusado', 'perigo'], CANCELADA: ['Cancelado', 'off'] };
const ACAO_PEDIDO_VOUCHER = { VOUCHER: 'Alteração do voucher', VIGENCIA: 'Novo crédito mensal' };
// Lista de pedidos de alteração de voucher (pendentes primeiro).
const tabelaPedidosVoucher = (pedidos, { adm }) => tabela({
  linhas: pedidos,
  vazio: 'Nenhum pedido de alteração de voucher nos últimos 90 dias.',
  colunas: [
    { titulo: 'Projeto', valor: (a) => h`<strong>${a.centro_nome}</strong>${codigoPequeno(a.centro_codigo)}` },
    { titulo: 'Pedido', valor: (a) => h`${ACAO_PEDIDO_VOUCHER[a.acao]}<span class="sub">${a.descricao}</span><span class="sub">Motivo: ${a.motivo}</span>` },
    { titulo: 'Quem pediu', valor: (a) => h`${a.solicitante_nome || '—'}<span class="sub">${dataHora(a.criado_em)}</span>` },
    { titulo: 'Situação', valor: (a) => h`<span class="selo ${SIT_PEDIDO_VOUCHER[a.estado][1]}">${SIT_PEDIDO_VOUCHER[a.estado][0]}</span>${a.decidido_por_nome ? h`<span class="sub">${a.decidido_por_nome}${a.motivo_decisao ? ` · ${a.motivo_decisao}` : ''}</span>` : ''}` },
    { titulo: '', valor: (a) => (a.estado !== 'PENDENTE' ? '' : adm
      ? acoes([{ acao: 'decidirVoucher', id: `${a.id}:APROVADO`, rotulo: 'Aprovar', principal: true }], [{ acao: 'decidirVoucher', id: `${a.id}:RECUSADO`, rotulo: 'Recusar', perigo: true }])
      : a.solicitante_id === estado.usuario?.id ? acoes([], [{ acao: 'cancelarPedidoVoucher', id: a.id, rotulo: 'Cancelar pedido', perigo: true }]) : '') },
  ],
});
const acoesPedidosVoucher = (pedidos, aoConcluir) => ({
  decidirVoucher: (v) => {
    const [aid, resultado] = v.split(':');
    const a = pedidos().find((x) => String(x.id) === aid);
    return formulario({
      titulo: `${resultado === 'APROVADO' ? 'Aprovar' : 'Recusar'}: ${ACAO_PEDIDO_VOUCHER[a.acao].toLowerCase()} de ${a.centro_nome}`,
      descricao: `${a.descricao}. Pedido de ${a.solicitante_nome}. Motivo: ${a.motivo}`,
      campos: [{ nome: 'motivo', rotulo: resultado === 'APROVADO' ? 'Comentário (opcional)' : 'Motivo da recusa', tipo: 'textarea', obrigatorio: resultado !== 'APROVADO', max: 500 }],
      botao: resultado === 'APROVADO' ? 'Aprovar e aplicar' : 'Recusar', perigo: resultado !== 'APROVADO',
      aoEnviar: async (d, opId) => {
        const r = await api(`/api/vouchers/alteracoes/${a.id}/decisao`, { metodo: 'POST', opId, dados: { resultado, motivo: d.motivo, versao: a.versao } });
        avisar(resultado === 'APROVADO' ? 'Pedido aprovado: o voucher foi alterado.' : 'Pedido recusado. O Financeiro foi avisado.');
        await aoConcluir(); return r;
      },
    });
  },
  cancelarPedidoVoucher: (aid) => confirmar({
    titulo: 'Cancelar pedido de alteração do voucher', botao: 'Cancelar pedido', perigo: true,
    aoEnviar: async (_m, opId) => { const r = await api(`/api/vouchers/alteracoes/${aid}/cancelar`, { metodo: 'POST', opId, dados: {} }); avisar('Pedido cancelado.'); await aoConcluir(); return r; },
  }),
});

export const vouchers = {
  titulo: 'Vouchers', ver: () => pode('financeiro'), entidades: ['voucher', 'compra', 'reembolso', 'estoque'],
  async montar(el) {
    let dados = [];
    let pedidos = [];
    const carregar = async () => {
      [dados, pedidos] = await Promise.all([api('/api/vouchers'), api('/api/vouchers/alteracoes')]);
      const pendentes = pedidos.filter((a) => a.estado === 'PENDENTE');
      el.innerHTML = h`${cabecalho('Vouchers por projeto', 'Saldo inicial + créditos mensais acumulados − custos do projeto. As vigências preservam o histórico. O Financeiro pede as alterações; o ADM aprova.')}
        <section class="bloco"><h2>Pedidos do Financeiro${pendentes.length ? h` <span class="selo alerta">${pendentes.length} aguardando</span>` : ''}</h2>
          ${tabelaPedidosVoucher(pedidos, { adm: estado.usuario?.adm })}</section>
        ${tabela({ linhas: dados, vazio: 'Cadastre um projeto para configurar seu voucher.', colunas: [
          { titulo: 'Projeto', valor: (r) => h`<a href="#/projeto?id=${r.centro_id}">${r.nome}</a><span class="sub">${r.codigo}</span>` }, { titulo: 'Crédito mensal', classe: 'num', valor: (r) => moeda(r.credito_atual) },
          { titulo: 'Acumulado', classe: 'num', valor: (r) => (r.inicio ? moeda(Number(r.saldo_inicial) + Number(r.creditos)) : '—') }, { titulo: 'Gasto', classe: 'num', valor: (r) => moeda(r.gasto) },
          { titulo: 'Saldo', classe: 'num', valor: (r) => h`<strong class="${Number(r.saldo) < 0 ? 'texto-perigo' : ''}">${moeda(r.saldo)}</strong>` },
          { titulo: '', valor: (r) => h`<div class="acoes">${gravaFin() ? h`<button class="btn btn-pequeno" data-acao="editar" data-id="${r.centro_id}">${r.inicio ? 'Editar' : 'Configurar'}</button>` : ''}${r.inicio ? h`${gravaFin() ? h`<button class="btn btn-pequeno" data-acao="vigencia" data-id="${r.centro_id}">Nova vigência</button>` : ''}<button class="btn btn-pequeno" data-acao="historico" data-id="${r.centro_id}">Vigências</button>` : ''}</div>` },
        ] })}`.toString();
    };
    const linha = (cid) => dados.find((x) => String(x.centro_id) === cid);
    aoClicar(el, {
      editar: (cid) => formVoucher(linha(cid), carregar),
      vigencia: (cid) => formVigencia(linha(cid), carregar),
      historico: (cid) => { const r = linha(cid); painel({ titulo: `Vigências: ${r.nome}`, corpo: tabela({ linhas: r.vigencias || [], colunas: [{ titulo: 'Início', valor: (v) => dataBR(v.inicio) }, { titulo: 'Crédito mensal', valor: (v) => moeda(v.credito_mensal) }] }) }); },
      ...acoesPedidosVoucher(() => pedidos, carregar),
    }); await carregar(); return { recarregar: carregar };
  },
};



// ---------------- Centros de custo: gasto x voucher x teto (Financeiro e ADM) ----------------
// Abas da área de centros de custo: o acompanhamento de gastos e o cadastro.
export const abasCentros = (atual) => h`<nav class="abas" aria-label="Centros de custo">
  <a href="#/centros-gastos" aria-current="${atual === 'gastos' ? 'page' : 'false'}">Gastos, vouchers e tetos</a>
  <a href="#/centros" aria-current="${atual === 'cadastro' ? 'page' : 'false'}">Cadastro</a></nav>`;

const FILTROS_GASTOS = [
  ['', 'Todos'], ['voucher', 'Com voucher'], ['teto', 'Com teto de gastos'],
  ['nenhum', 'Sem voucher nem teto'], ['atencao', 'Precisam de atenção'], ['pedido', 'Com pedido de voucher ao ADM'],
];

export const centrosGastos = {
  titulo: 'Centros de custo',
  ver: () => pode('financeiro') || estado.usuario?.adm,
  entidades: ['material', 'fechamento', 'compra', 'centro_custo', 'reembolso', 'estoque', 'voucher'],
  async montar(el) {
    let dados = [];
    let vouchersPorCentro = new Map();
    let pedidos = [];
    const f = { busca: '', tipo: '', centro: '' };
    el.innerHTML = h`${cabecalho('Centros de custo', 'Gasto de cada centro de custo ativo (projetos e áreas) comparado com o voucher e o teto de gastos. Clique no centro para abrir o dashboard dele. Alterações de voucher vão como pedido para o ADM aprovar.')}
      ${abasCentros('gastos')}
      <div data-kpis></div>
      <div data-pedidos></div>
      <div class="filtros">
        <label>Buscar<input type="search" data-filtro="busca" placeholder="Centro, código ou gerente"></label>
        <label>Tipo<select data-filtro="centro"><option value="">Projetos e áreas</option><option value="PROJETO">Projetos</option><option value="AREA">Áreas</option></select></label>
        <label>Mostrar<select data-filtro="tipo">${FILTROS_GASTOS.map(([v, r]) => h`<option value="${v}">${r}</option>`)}</select></label>
      </div>
      <div data-lista></div>`.toString();
    const pedidoAberto = (p) => pedidos.find((a) => a.centro_id === p.id && a.estado === 'PENDENTE');

    const passouTeto = (p) => p.teto != null && Number(p.realizado) > Number(p.teto) + 0.009;
    const voucherNegativo = (p) => p.voucher && Number(p.voucher.saldo) < -0.009;
    const atencao = (p) => passouTeto(p) || voucherNegativo(p);
    const planejado = (p) => (p.fechamento_estado === 'APROVADO' ? Number(p.orcado || 0) : Number(p.previsto || 0)) + Number(p.nao_previsto || 0);
    const passa = (p) => {
      const b = normal(f.busca);
      if (b && !normal(`${p.nome} ${p.codigo || ''} ${p.gerente_nome || ''}`).includes(b)) return false;
      if (f.centro && p.tipo !== f.centro) return false;
      if (f.tipo === 'pedido') return Boolean(pedidoAberto(p));
      if (f.tipo === 'voucher') return Boolean(p.voucher);
      if (f.tipo === 'teto') return p.teto != null;
      if (f.tipo === 'nenhum') return !p.voucher && p.teto == null;
      if (f.tipo === 'atencao') return atencao(p);
      return true;
    };

    const desenhar = () => {
      const comVoucher = dados.filter((p) => p.voucher);
      el.querySelector('[data-kpis]').innerHTML = numeros([
        ['Centros ativos', String(dados.length), `${dados.filter((p) => p.tipo === 'PROJETO').length} projetos · ${dados.filter((p) => p.tipo === 'AREA').length} áreas · ${moeda(dados.reduce((s, p) => s + Number(p.realizado || 0), 0))} gastos`],
        ['Com voucher', String(comVoucher.length), comVoucher.length ? `saldo somado ${moeda(comVoucher.reduce((s, p) => s + Number(p.voucher.saldo), 0))}` : 'nenhum projeto com voucher'],
        ['Com teto de gastos', String(dados.filter((p) => p.teto != null).length), `${dados.filter(passouTeto).length} passaram do teto`],
        ['Precisam de atenção', String(dados.filter(atencao).length), 'voucher negativo ou acima do teto'],
      ]).toString();
      el.querySelector('[data-lista]').innerHTML = tabela({
        linhas: dados.filter(passa),
        vazio: dados.length ? 'Nenhum centro de custo com esses filtros.' : 'Nenhum centro de custo ativo.',
        classeLinha: () => 'clicavel',
        colunas: [
          { titulo: 'Centro de custo', ordem: (p) => `${p.tipo}${p.nome}`, valor: (p) => h`<a href="#/dashboard?id=${p.id}&de=centros" class="forte">${p.nome}</a>
            <span class="sub">${p.tipo === 'AREA' ? 'Área · Gestor' : 'Projeto · Gerente'}: ${p.gerente_nome || '—'}</span>${p.codigo ? codigoPequeno(p.codigo) : ''}` },
          { titulo: 'Gasto (realizado)', classe: 'num', ordem: (p) => Number(p.realizado || 0), valor: (p) => h`<strong>${moeda(p.realizado)}</strong>
            ${p.voucher || p.tipo === 'AREA' ? '' : planejado(p) > 0 ? h`<span class="sub">de ${moeda(planejado(p))} planejados</span>` : h`<span class="sub">sem lista com valores</span>`}` },
          { titulo: 'Voucher', classe: 'num', ordem: (p) => (p.voucher ? Number(p.voucher.saldo) : -Infinity), valor: (p) => h`${p.voucher
            ? h`<strong class="${voucherNegativo(p) ? 'texto-perigo' : ''}">saldo ${moeda(p.voucher.saldo)}</strong>
              <span class="sub">disponível ${moeda(p.voucher.disponivel)} · gasto ${moeda(p.voucher.gasto)}</span>
              <span class="sub">crédito ${moeda(p.voucher.credito_atual)}/mês</span>`
            : h`<span class="sub">—</span>`}${pedidoAberto(p) ? h`<span class="selo alerta">Pedido ao ADM: ${pedidoAberto(p).descricao}</span>` : ''}` },
          { titulo: 'Teto de gastos', classe: 'num', ordem: (p) => (p.teto == null ? -Infinity : Number(p.realizado) / Number(p.teto)), valor: (p) => (p.teto == null
            ? h`<span class="sub">—</span>`
            : h`${moeda(p.teto)}<span class="sub ${passouTeto(p) ? 'texto-perigo' : ''}">${passouTeto(p) ? `passou ${moeda(Number(p.realizado) - Number(p.teto))}` : `${Math.round((Number(p.realizado) / Number(p.teto)) * 100)}% usado`}</span>`) },
          { titulo: 'Situação', valor: (p) => (atencao(p)
            ? h`${voucherNegativo(p) ? h`<span class="selo perigo">Voucher negativo</span> ` : ''}${passouTeto(p) ? h`<span class="selo perigo">Passou do teto</span>` : ''}`
            : h`<span class="selo">Em dia</span>`) },
          { titulo: '', valor: (p) => {
            const v = vouchersPorCentro.get(p.id);
            const pode = p.tipo === 'PROJETO' && v && !pedidoAberto(p) && gravaFin();
            return h`<div class="acoes"><a class="btn btn-pequeno" href="#/dashboard?id=${p.id}&de=centros">Dashboard</a>${pode ? acoes([], [
              { acao: 'voucher', id: p.id, rotulo: v.inicio ? (estado.usuario?.adm ? 'Alterar voucher' : 'Pedir alteração do voucher') : (estado.usuario?.adm ? 'Configurar voucher' : 'Pedir voucher para o projeto') },
              v.inicio && { acao: 'vigencia', id: p.id, rotulo: estado.usuario?.adm ? 'Novo crédito mensal' : 'Pedir novo crédito mensal' },
            ]) : ''}</div>`;
          } },
        ],
      }).toString();
    };

    aoDigitar(el, (c, v) => { f[c] = v; desenhar(); });
    // A linha inteira abre o dashboard do projeto.
    el.addEventListener('click', (ev) => {
      const tr = ev.target.closest?.('tr.clicavel');
      if (tr && !ev.target.closest('a,button,summary,details,input,select,label')) tr.querySelector('a')?.click();
    });
    const carregar = async () => {
      let vs;
      [dados, vs, pedidos] = await Promise.all([api('/api/dashboard/centros'), api('/api/vouchers'), api('/api/vouchers/alteracoes')]);
      vouchersPorCentro = new Map(vs.map((v) => [v.centro_id, v]));
      // Pedidos de voucher ao ADM: os que estão aguardando aparecem no topo.
      const pend = pedidos.filter((a) => a.estado === 'PENDENTE');
      el.querySelector('[data-pedidos]').innerHTML = pend.length || pedidos.length ? h`<details class="bloco" ${pend.length ? seguro('open') : ''}><summary><strong>Pedidos de voucher ao ADM</strong>${pend.length ? h` <span class="selo alerta">${pend.length} aguardando</span>` : ''}</summary>
        ${tabelaPedidosVoucher(pedidos, { adm: estado.usuario?.adm })}</details>`.toString() : '';
      desenhar();
    };
    aoClicar(el, {
      voucher: (cid) => formVoucher(vouchersPorCentro.get(Number(cid)), carregar),
      vigencia: (cid) => formVigencia(vouchersPorCentro.get(Number(cid)), carregar),
      ...acoesPedidosVoucher(() => pedidos, carregar),
    });
    await carregar();
    return { recarregar: carregar };
  },
};
