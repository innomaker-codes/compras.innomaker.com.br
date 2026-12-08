// Financeiro ERP, fase 2A (docs/financeiro-erp.md): telas na seção Financeiro teste.
// Painel, Contas a pagar e a receber (títulos, baixas em lote, cancelar, renegociar), Baixas e
// adiantamentos, Contas bancárias (movimentos, avulsos, transferências), Cadastros (plano de contas,
// pessoas, áreas e projetos, recorrências) e Razão (balancete e lançamentos).
// Simulação isolada: os cadastros (fornecedores, clientes, colaboradores, áreas, projetos) são próprios
// da simulação, vindos de /api/fin/pessoas e /api/fin/centros. Nada do sistema real aparece aqui.
import {
  api, h, avisar, formulario, dialogoEnvio, tabela, acoes, aoClicar, cabecalho, abas, numeros, moeda, dataBR,
  selo, confirmar, campoHtml, selecionados, hojeISO,
} from '../ui.js';
import { TIPO_CONTA_NOME, nivelConta, STATUS, FORMAS, TIPOS_CONTA, opcoesDe, somaMeses, centavos, contasPlano, centrosSim, pessoasSim, TIPOS_PESSOA, NOME_PESSOA, contasBancarias, analiticas, TIPOS_COM_PROJETO } from './fin-comum.js';
import { lerArquivo, linkArquivo, filtrosLista, projetosDoRateio } from './fin-comum.js';
import { tabelaHistorico } from './fin-config.js';

// ---------------- Títulos ----------------
async function novoTitulo(tipo, aoConcluir) {
  const pagar = tipo === 'PAGAR';
  const [plano, areas, projetos, fornecedores, clientes, colaboradores, condicoes, formas, dims, pessoasTodas, bancos] = await Promise.all([
    contasPlano(), centrosSim('AREA'), centrosSim('PROJETO'), pagar ? pessoasSim('FORNECEDOR') : [], pagar ? [] : pessoasSim('CLIENTE'), pagar ? pessoasSim('COLABORADOR') : [],
    api('/api/fin/condicoes'), api('/api/fin/formas'), api('/api/fin/dimensoes'), api('/api/fin/pessoas'), contasBancarias(),
  ]);
  const dimsAtivas = dims.filter((x) => x.ativo && x.valores.some((v) => v.ativo));
  const categorias = analiticas(plano, pagar ? ['DESPESA', 'CUSTO', 'DEDUCAO', 'FINANCEIRA', 'IR', 'ATIVO'] : ['RECEITA', 'FINANCEIRA']);
  const favorecidos = pagar
    ? [...fornecedores.map((p) => ({ valor: `f:${p.valor}`, rotulo: p.rotulo })), ...colaboradores.map((p) => ({ valor: `u:${p.valor}`, rotulo: `Colaborador: ${p.rotulo}` }))]
    : clientes.map((p) => ({ valor: `c:${p.valor}`, rotulo: p.rotulo }));
  const contasAtivas = bancos.filter((c) => c.ativo).map((c) => ({ valor: c.id, rotulo: `${c.nome} · saldo ${moeda(c.saldo)}` }));
  // Seis campos à vista; "Já está pago" lança e paga de uma vez; o resto fica em "Mais detalhes".
  return formulario({
    titulo: pagar ? 'Nova conta a pagar' : 'Nova conta a receber',
    descricao: pagar ? 'Se já pagou, marque "Já está pago" e escolha a conta de onde saiu o dinheiro.' : 'Se já recebeu, marque "Já foi recebido" e escolha a conta onde o dinheiro entrou.',
    largo: true,
    campos: [
      { nome: 'favorecido', rotulo: pagar ? 'Fornecedor ou colaborador' : 'Cliente', tipo: 'select', vazio: 'Nenhum', opcoes: favorecidos, largo: true,
        ajuda: 'Não está na lista? Cadastre em Ajustes › Clientes e fornecedores.' },
      { nome: 'descricao', rotulo: 'Descrição', obrigatorio: true, max: 200, largo: true },
      { nome: 'valor', rotulo: 'Valor', tipo: 'moeda', obrigatorio: true },
      { nome: 'vencimento', rotulo: 'Vencimento', tipo: 'data', obrigatorio: true },
      { nome: 'conta_id', rotulo: 'Categoria', tipo: 'select', obrigatorio: true, vazio: 'Escolha a categoria',
        opcoes: categorias, ajuda: 'Onde a conta entra no resultado (DRE). Ao escolher o fornecedor ou cliente, vem a categoria de costume.' },
      { nome: 'projeto_id', rotulo: 'Projeto', tipo: 'select', vazio: 'Nenhum', opcoes: projetos, ajuda: 'Obrigatório em receitas e custos de projeto.' },
      ...(contasAtivas.length ? [
        { nome: 'pago', rotulo: pagar ? 'Já está pago' : 'Já foi recebido', tipo: 'checkbox', largo: true },
        { nome: 'conta_bancaria_id', rotulo: pagar ? 'Pago pela conta' : 'Recebido na conta', tipo: 'select', vazio: false, opcoes: contasAtivas },
        { nome: 'data_pagamento', rotulo: pagar ? 'Data do pagamento' : 'Data do recebimento', tipo: 'data' },
      ] : []),
      { tipo: 'recolhido', rotulo: 'Mais detalhes', campos: [
        { nome: 'salvar_padrao', rotulo: `Usar esta categoria sempre para este ${pagar ? 'fornecedor' : 'cliente'}`, tipo: 'checkbox', largo: true },
        { nome: 'documento', rotulo: 'Nota fiscal ou documento', max: 60 },
        { nome: 'emissao', rotulo: 'Data do documento', tipo: 'data', obrigatorio: true },
        { nome: 'competencia', rotulo: pagar ? 'Mês da despesa' : 'Mês da receita', tipo: 'data', obrigatorio: true, ajuda: 'Mês em que entra no resultado (DRE). Normalmente a data do documento.' },
        { nome: 'condicao_id', rotulo: 'Condição de pagamento', tipo: 'select', vazio: 'Parcelas mensais (abaixo)', opcoes: condicoes.filter((c) => c.ativo).map((c) => ({ valor: c.id, rotulo: `${c.nome} (${c.dias.join('/')} dias)` })),
          ajuda: 'Com condição, as parcelas vencem nos dias dela, contados da data do documento.' },
        { nome: 'parcelas', rotulo: 'Parcelas mensais', tipo: 'numero', min: 1, ajuda: 'Divide em parcelas iguais, uma por mês, a partir do vencimento.' },
        { nome: 'area_id', rotulo: 'Área', tipo: 'select', vazio: 'Nenhuma', opcoes: areas },
        ...dimsAtivas.map((x) => ({ nome: `dim_${x.codigo}`, rotulo: x.nome, tipo: 'select', vazio: 'Nenhum', opcoes: x.valores.filter((v) => v.ativo).map((v) => ({ valor: v.id, rotulo: v.nome })) })),
        { nome: 'forma', rotulo: 'Forma de pagamento', tipo: 'select', vazio: '—', opcoes: formas.filter((x) => x.ativo).map((x) => ({ valor: x.codigo, rotulo: x.nome })) },
        { nome: 'previsto', rotulo: 'Só previsto (ainda não confirmado: não entra no em aberto nem no resultado)', tipo: 'checkbox', largo: true },
        { nome: 'observacoes', rotulo: 'Observações', tipo: 'textarea', max: 2000 },
      ] },
    ],
    valores: { emissao: hojeISO(), competencia: hojeISO(), vencimento: hojeISO(), parcelas: 1, data_pagamento: hojeISO() },
    botao: 'Lançar',
    // Ao escolher o favorecido, puxa a categoria (padrão do cadastro ou a última usada), área, projeto e
    // condição. Categoria de receita operacional ou custo de projeto torna o projeto obrigatório.
    aoMontar: (_dlg, form) => {
      const disponivel = (idConta) => categorias.some((c) => String(c.valor) === String(idConta));
      const exigirProjeto = () => {
        const cat = categorias.find((c) => String(c.valor) === String(form.elements.conta_id.value));
        if (form.elements.projeto_id) form.elements.projeto_id.required = !!cat && TIPOS_COM_PROJETO.includes(cat.tipo);
      };
      form.elements.conta_id?.addEventListener('change', exigirProjeto);
      // Conta e data do pagamento só aparecem com "Já está pago" marcado.
      const mostrarPago = () => {
        for (const nome of ['conta_bancaria_id', 'data_pagamento']) {
          const campo = form.elements[nome]?.closest('.campo');
          if (campo) campo.hidden = !form.elements.pago.checked;
        }
      };
      form.elements.pago?.addEventListener('change', mostrarPago);
      if (form.elements.pago) mostrarPago();
      form.elements.favorecido?.addEventListener('change', () => {
        const [, fid] = String(form.elements.favorecido.value || ':').split(':');
        const p = pessoasTodas.find((x) => String(x.id) === fid);
        if (!p) return;
        const categoria = [p.conta_padrao_id, p.ultima_conta_id].find((c) => c && disponivel(c));
        for (const [campo, valor] of [['conta_id', categoria], ['area_id', p.centro_padrao_id], ['projeto_id', p.projeto_padrao_id], ['condicao_id', p.condicao_id]]) {
          if (valor && form.elements[campo] && !form.elements[campo].value) form.elements[campo].value = String(valor);
        }
        exigirProjeto();
      });
    },
    aoEnviar: async (d, opId) => {
      const [k, fid] = String(d.favorecido || ':').split(':');
      const dimensoes = Object.fromEntries(dimsAtivas.map((x) => [x.codigo, d[`dim_${x.codigo}`]]).filter(([, v]) => v));
      const n = d.condicao_id ? 1 : Math.max(1, Number(d.parcelas || 1));
      const total = centavos(d.valor);
      const base = Math.floor(total / n);
      const parcelas = n > 1 ? Array.from({ length: n }, (_, i) => ({ vencimento: somaMeses(d.vencimento, i), valor: ((i === n - 1 ? total - base * (n - 1) : base) / 100).toFixed(2) })) : undefined;
      const r = await api('/api/fin/titulos', {
        metodo: 'POST', opId,
        dados: {
          tipo, fornecedor_id: k === 'f' ? fid : '', colaborador_id: k === 'u' ? fid : '', cliente_id: k === 'c' ? fid : '', descricao: d.descricao, documento: d.documento,
          conta_id: d.conta_id, valor: d.valor, emissao: d.emissao, competencia: d.competencia, vencimento: d.vencimento, parcelas,
          area_id: d.area_id, projeto_id: d.projeto_id, forma: d.forma, previsto: d.previsto, observacoes: d.observacoes, condicao_id: d.condicao_id, dimensoes, salvar_padrao: d.salvar_padrao,
          pago: d.pago ? { conta_bancaria_id: d.conta_bancaria_id, data: d.data_pagamento || d.vencimento } : undefined,
        },
      });
      avisar(r.length > 1 ? `${r.length} parcelas lançadas (${r[0].codigo}…).`
        : d.pago ? `${r[0].codigo} lançada e ${pagar ? 'paga' : 'recebida'}.` : `${r[0].codigo} lançada.`);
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
    titulo: pagar ? `Registrar pagamento${um ? `: ${titulos[0].codigo}` : ` de ${titulos.length} contas`}` : `Registrar recebimento${um ? `: ${titulos[0].codigo}` : ` de ${titulos.length} contas`}`,
    descricao: `O saldo da conta bancária muda junto. Se o valor passar do que falta, a diferença fica como adiantamento ${pagar ? 'ao fornecedor' : 'do cliente'}.`,
    largo: true, botao: 'Registrar',
    corpo: h`<div class="campos">
      ${campoHtml({ nome: 'conta_bancaria_id', rotulo: pagar ? 'Pago pela conta' : 'Recebido na conta', tipo: 'select', vazio: false, opcoes: contas.map((c) => ({ valor: c.id, rotulo: `${c.nome} · saldo ${moeda(c.saldo)}` })) })}
      ${campoHtml({ nome: 'data', rotulo: 'Data', tipo: 'data', obrigatorio: true }, hojeISO())}
      </div>
      ${tabela({ linhas: titulos, colunas: [
        { titulo: pagar ? 'Conta a pagar' : 'Conta a receber', valor: (t) => h`<strong>${t.codigo}</strong><span class="sub">${t.descricao} · ${t.favorecido_nome || '—'}</span>` },
        { titulo: pagar ? 'Falta pagar' : 'Falta receber', classe: 'num', valor: (t) => moeda(t.saldo) },
        { titulo: 'Valor', valor: (t) => h`<input name="principal_${t.id}" inputmode="decimal" value="${String(Number(t.saldo).toFixed(2)).replace('.', ',')}" aria-label="Valor">` },
        { titulo: 'Juros + multa', valor: (t) => h`<input name="juros_${t.id}" inputmode="decimal" value="" aria-label="Juros">` },
        { titulo: 'Desconto', valor: (t) => h`<input name="desconto_${t.id}" inputmode="decimal" value="" aria-label="Desconto">` },
        { titulo: 'Tarifa', valor: (t) => h`<input name="tarifa_${t.id}" inputmode="decimal" value="" aria-label="Tarifa">` },
      ] })}
      <div class="campos">${campoHtml({ nome: 'observacao', rotulo: 'Observação', tipo: 'textarea', max: 1000 })}
        <label class="campo largo"><span>Comprovante (opcional)</span><input type="file" name="comprovante" accept=".pdf,.png,.jpg,.jpeg,.webp"></label></div>`,
    aoEnviar: async (form, opId) => {
      const v = (n) => form.elements[n]?.value || '';
      const arq = form.elements.comprovante?.files?.[0];
      const comprovante = arq ? await api('/api/fin/arquivos', { metodo: 'POST', dados: { ...(await lerArquivo(arq)), entidade: 'fin_baixas' } }) : null;
      const r = await api('/api/fin/baixas', {
        metodo: 'POST', opId,
        dados: {
          sentido: pagar ? 'PAGAMENTO' : 'RECEBIMENTO', conta_bancaria_id: v('conta_bancaria_id'), data: v('data'), observacao: v('observacao'), comprovante_id: comprovante?.id || '',
          itens: titulos.map((t) => ({ titulo_id: t.id, principal: v(`principal_${t.id}`), juros: v(`juros_${t.id}`) || 0, desconto: v(`desconto_${t.id}`) || 0, tarifa: v(`tarifa_${t.id}`) || 0 })),
        },
      });
      if (comprovante) await api(`/api/fin/arquivos/${comprovante.id}/vincular`, { metodo: 'POST', dados: { entidade: 'fin_baixas', entidade_id: r.id } });
      avisar(`${r.codigo} registrada: ${moeda(r.valor)}.`);
      await aoConcluir?.(); return r;
    },
  });
}

const ORIGENS = { MANUAL: 'Lançada aqui', COMPRA: 'Compra', REEMBOLSO: 'Reembolso', MANUTENCAO: 'Manutenção', RECORRENCIA: 'Recorrência', CONTRATO: 'Contrato', IMPORTACAO: 'Importação', NFE: 'Nota fiscal eletrônica' };
const SIT_APROV = { PENDENTE: ['Aguardando aprovação', 'alerta'], APROVADO: ['Aprovado', 'ok'], RECUSADO: ['Pagamento recusado', 'perigo'] };
// Detalhe da conta: sub-abas Dados · Parcelas · Pagamentos (ou Recebimentos) · Rateio · Anexos · Histórico.
async function detalheTitulo(t, aoConcluir) {
  const d = await api(`/api/fin/titulos/${t.id}`);
  const pagar = d.tipo === 'PAGAR';
  const SUB_ABAS = [['dados', 'Dados'], ['parcelas', 'Parcelas'], ['baixas', pagar ? 'Pagamentos' : 'Recebimentos'], ['rateio', 'Rateio'], ['anexos', 'Anexos'], ['historico', 'Histórico']];
  const ap = d.aprovacao_detalhe;
  const secoes = {
    dados: h`<dl class="ficha">
        <div><dt>${pagar ? 'Fornecedor' : 'Cliente'}</dt><dd>${d.favorecido_nome || '—'}</dd></div><div><dt>Categoria</dt><dd>${d.conta_codigo} ${d.conta_nome}</dd></div>
        <div><dt>Valor</dt><dd>${moeda(d.valor)}</dd></div><div><dt>${pagar ? 'Já pago' : 'Já recebido'}</dt><dd>${moeda(d.liquidado)}</dd></div><div><dt>${pagar ? 'Falta pagar' : 'Falta receber'}</dt><dd>${moeda(d.saldo)}</dd></div>
        <div><dt>Situação</dt><dd>${selo(STATUS, d.status)}${ap ? h` ${selo(SIT_APROV, ap.status)}` : ''}</dd></div>
        <div><dt>Vencimento</dt><dd>${dataBR(d.vencimento)}</dd></div>
        <div><dt>${pagar ? 'Mês da despesa' : 'Mês da receita'}</dt><dd>${dataBR(d.competencia).slice(3)}</dd></div>
        <div><dt>Nota fiscal ou documento</dt><dd>${d.documento || 'Sem número'}${d.emissao ? ` · ${dataBR(d.emissao)}` : ''}</dd></div>
        <div><dt>Forma de pagamento</dt><dd>${FORMAS.find(([v]) => v === d.forma)?.[1] || d.forma || '—'}</dd></div>
        <div><dt>Origem</dt><dd>${ORIGENS[d.origem] || d.origem}${d.origem_id ? ` #${d.origem_id}` : ''}${d.origem !== 'MANUAL' && d.origem !== 'RECORRENCIA' ? ' (valor só muda pelo documento de origem)' : ''}</dd></div>
        ${ap ? h`<div><dt>Aprovação</dt><dd>${ap.status === 'PENDENTE' ? 'Acima da alçada: aguardando o aprovador.' : `${ap.decidido_por_nome || ''} em ${dataBR(String(ap.decidido_em).slice(0, 10))}${ap.justificativa ? ` · ${ap.justificativa}` : ''}`}</dd></div>` : ''}
        ${d.renegociado_de ? h`<div><dt>Renegociação de</dt><dd>conta #${d.renegociado_de}</dd></div>` : ''}
        ${d.cancelado_em ? h`<div><dt>Cancelado</dt><dd>${d.motivo_cancelamento}</dd></div>` : ''}
        ${d.observacoes ? h`<div><dt>Observações</dt><dd>${d.observacoes}</dd></div>` : ''}
      </dl>`,
    parcelas: d.parcelas.length ? tabela({ linhas: d.parcelas, colunas: [
      { titulo: 'Parcela', valor: (p) => h`${p.parcela}/${p.parcelas} · <strong>${p.codigo}</strong>` }, { titulo: 'Vencimento', valor: (p) => dataBR(p.vencimento) },
      { titulo: 'Valor', classe: 'num', valor: (p) => moeda(p.valor) }, { titulo: 'Saldo', classe: 'num', valor: (p) => moeda(p.saldo) }, { titulo: 'Situação', valor: (p) => selo(STATUS, p.status) }] })
      : h`<p class="sub">Parcela única.</p>`,
    baixas: h`${tabela({ linhas: d.baixas, vazio: pagar ? 'Nenhum pagamento.' : 'Nenhum recebimento.', colunas: [
        { titulo: pagar ? 'Pagamento' : 'Recebimento', valor: (b) => h`${b.codigo}${b.estornada_em ? h`<span class="sub texto-perigo">estornada</span>` : ''}` },
        { titulo: 'Data', valor: (b) => dataBR(b.data) }, { titulo: 'Conta bancária', valor: (b) => b.conta_nome },
        { titulo: 'Valor', classe: 'num', valor: (b) => moeda(b.principal) },
        { titulo: 'Juros / desc. / tarifa', classe: 'num', valor: (b) => `${moeda(Number(b.juros) + Number(b.multa))} / ${moeda(b.desconto)} / ${moeda(b.tarifa)}` }] })}
      ${d.alocacoes.length ? h`<h3>Adiantamentos usados</h3>${tabela({ linhas: d.alocacoes, colunas: [{ titulo: 'Data', valor: (a) => dataBR(a.data) }, { titulo: 'Valor', classe: 'num', valor: (a) => moeda(a.valor) }, { titulo: '', valor: (a) => (a.estornada_em ? 'estornada' : '') }] })}` : ''}`,
    rateio: tabela({ linhas: (d.rateio || []).map((r, i) => ({ ...r, id: i })), colunas: [
      { titulo: 'Área', valor: (r) => r.area || '—' }, { titulo: 'Projeto', valor: (r) => r.projeto || '—' }, { titulo: 'Valor', classe: 'num', valor: (r) => moeda(r.valor) },
      { titulo: '%', classe: 'num', valor: (r) => `${((Number(r.valor) / Number(d.valor)) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%` }] }),
    anexos: h`${d.anexos.length ? h`<ul>${d.anexos.map((a) => h`<li>${linkArquivo(a.id, a.nome)} <span class="sub">${Math.ceil(a.tamanho / 1024)} KB</span></li>`)}</ul>` : h`<p class="sub">Nenhum anexo.</p>`}
      <label class="campo largo"><span>Anexar (nota, boleto, contrato)</span><input type="file" data-anexo accept=".pdf,.png,.jpg,.jpeg,.webp,.xml"></label>`,
    historico: tabelaHistorico(d.historico),
  };
  const promessa = dialogoEnvio({
    titulo: `${d.codigo}: ${d.descricao}`, largo: true, botao: 'Fechar',
    corpo: h`<div data-sub-abas>${abas(SUB_ABAS.filter(([k]) => k !== 'parcelas' || d.parcelas.length), 'dados')}
      ${SUB_ABAS.map(([k]) => h`<div data-sub="${k}" ${k === 'dados' ? '' : h`hidden`}>${secoes[k]}</div>`)}</div>`,
    aoEnviar: async () => { await aoConcluir?.(); return true; },
    aoMontar: (dlg) => montarSubAbas(dlg),
  });
  function montarSubAbas(dlg) {
    const raiz = dlg.querySelector('[data-sub-abas]');
    if (!raiz) return;
    raiz.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-acao="aba"]');
      if (!b) return;
      ev.preventDefault();
      raiz.querySelectorAll('[data-acao="aba"]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
      raiz.querySelectorAll('[data-sub]').forEach((x) => { x.hidden = x.dataset.sub !== b.dataset.id; });
    });
    raiz.querySelector('[data-anexo]')?.addEventListener('change', async (ev) => {
      const arq = ev.target.files[0];
      if (!arq) return;
      try {
        await api('/api/fin/arquivos', { metodo: 'POST', dados: { ...(await lerArquivo(arq)), entidade: 'fin_titulos', entidade_id: d.id } });
        avisar('Anexado. Abra a conta de novo para ver o arquivo na lista.');
      } catch (e) { avisar(e.message, 'erro'); }
    });
  }
  return promessa;
}

const telaTitulos = (tipo) => ({
  titulo: tipo === 'PAGAR' ? 'Contas a pagar' : 'Contas a receber', entidades: ['fin_teste'],
  async montar(el, params) {
    const pagar = tipo === 'PAGAR';
    let dados = [];
    let filtro = 'abertos';
    // Busca, projeto (do rateio) e período pelo vencimento; os totais do topo seguem os mesmos filtros.
    const barra = await filtrosLista({ busca: pagar ? 'Código, fornecedor ou descrição' : 'Código, cliente ou descrição' });
    const campos = { texto: (x) => `${x.codigo} ${x.descricao} ${x.favorecido_nome} ${x.documento} ${x.conta_nome}`, centro: projetosDoRateio, data: (x) => x.vencimento };
    const abertos = (t) => ['EM_ABERTO', 'PARCIAL', 'VENCIDO', 'EXCEDENTE'].includes(t.status);
    const desenhar = () => {
      const base = dados.filter((x) => barra.passa(x, campos));
      const linhas = base.filter((x) => filtro === 'todos' || (filtro === 'abertos' ? abertos(x) : x.status === filtro));
      const somaAberto = base.filter(abertos).reduce((s, x) => s + Number(x.saldo), 0);
      const hoje = hojeISO();
      const faixa = (de, ate) => base.filter(abertos).filter((x) => { const dias = (Date.parse(x.vencimento) - Date.parse(hoje)) / 86400000; return dias >= de && dias <= ate; })
        .reduce((s, x) => s + Number(x.saldo), 0);
      el.querySelector('[data-corpo]').innerHTML = h`
        ${numeros([['Em aberto', moeda(somaAberto)], ['Vencido', moeda(faixa(-99999, -1))], ['Próximos 7 dias', moeda(faixa(0, 7))], ['8 a 30 dias', moeda(faixa(8, 30))]])}
        <div class="segmentos"><div role="group" aria-label="Situação">${[['abertos', 'Em aberto'], ['VENCIDO', 'Vencidos'], ['PREVISTO', 'Previstos'], ['LIQUIDADO', 'Quitados'], ['CANCELADO', 'Cancelados'], ['todos', 'Todos']]
          .map(([v, r]) => h`<button type="button" class="segmento" data-acao="filtro" data-id="${v}" aria-pressed="${String(filtro === v)}">${r}</button>`)}</div></div>
        ${tabela({
          linhas, vazio: barra.ativo() ? 'Nenhuma conta com estes filtros.' : 'Nenhuma conta aqui.', selecionar: { habilitado: abertos },
          colunas: [
            { titulo: 'Descrição', valor: (x) => h`<button type="button" class="link" data-acao="ver" data-id="${x.id}"><strong>${x.codigo}</strong></button><span class="sub">${x.descricao}${x.parcelas > 1 ? ` · ${x.parcela}/${x.parcelas}` : ''}</span>` },
            { titulo: pagar ? 'Fornecedor' : 'Cliente', valor: (x) => x.favorecido_nome || '—' },
            { titulo: 'Categoria', valor: (x) => h`<span class="sub">${x.conta_nome}</span>` },
            { titulo: 'Vencimento', valor: (x) => dataBR(x.vencimento) },
            { titulo: 'Valor', classe: 'num', valor: (x) => moeda(x.valor) },
            { titulo: pagar ? 'Falta pagar' : 'Falta receber', classe: 'num', valor: (x) => moeda(x.saldo) },
            { titulo: 'Situação', valor: (x) => h`${selo(STATUS, x.status)}${x.aprovacao && x.aprovacao !== 'APROVADO' ? h` ${selo(SIT_APROV, x.aprovacao)}` : ''}` },
            { titulo: '', valor: (x) => acoes(
              [abertos(x) && !['PENDENTE', 'RECUSADO'].includes(x.aprovacao) && { acao: 'baixar', id: x.id, rotulo: pagar ? 'Pagar' : 'Receber', principal: true }, x.status === 'PREVISTO' && { acao: 'confirmar', id: x.id, rotulo: 'Confirmar' }],
              [{ acao: 'ver', id: x.id, rotulo: pagar ? 'Detalhes e pagamentos' : 'Detalhes e recebimentos' }, x.status !== 'CANCELADO' && { acao: 'reclassificar', id: x.id, rotulo: 'Trocar categoria' },
                x.status !== 'CANCELADO' && { acao: 'renegociar', id: x.id, rotulo: 'Renegociar' },
                x.status !== 'CANCELADO' && { acao: 'cancelar', id: x.id, rotulo: 'Cancelar', perigo: true }],
            ) },
          ],
        })}`.toString();
    };
    el.innerHTML = h`${cabecalho(pagar ? 'Contas a pagar' : 'Contas a receber', pagar ? 'Para pagar várias de uma vez, marque as contas e use "Pagar selecionados".' : 'Para receber várias de uma vez, marque as contas e use "Receber selecionados".',
      h`<button class="btn" data-acao="lote">${pagar ? 'Pagar selecionados' : 'Receber selecionados'}</button><button class="btn btn-principal" data-acao="novo">${pagar ? 'Lançar conta a pagar' : 'Lançar conta a receber'}</button>`)}
      <div data-filtros></div>
      <div data-corpo></div>`.toString();
    barra.montar(el.querySelector('[data-filtros]'), () => desenhar());
    const carregar = async () => { dados = await api(`/api/fin/titulos?tipo=${tipo}`); desenhar(); };
    const titulo = (idT) => dados.find((x) => String(x.id) === idT);
    aoClicar(el, {
      filtro: (f) => { filtro = f; desenhar(); },
      novo: () => novoTitulo(tipo, carregar),
      ver: (idT) => detalheTitulo(titulo(idT), carregar),
      baixar: (idT) => baixar([titulo(idT)], tipo, carregar),
      lote: () => {
        const lista = selecionados(el).map(titulo).filter(Boolean);
        if (!lista.length) return avisar('Marque as contas na lista.', 'erro');
        const presos = lista.filter((x) => ['PENDENTE', 'RECUSADO'].includes(x.aprovacao));
        if (presos.length) return avisar(`Aguardando aprovação: ${presos.map((x) => x.codigo).join(', ')}.`, 'erro');
        return baixar(lista, tipo, carregar);
      },
      confirmar: (idT) => { const x = titulo(idT); return confirmar({ titulo: `Confirmar ${x.codigo}`, descricao: `Deixa de ser só prevista: a conta entra no em aberto e no resultado do ${pagar ? 'mês da despesa' : 'mês da receita'}.`, aoEnviar: async (_m, opId) => { const r = await api(`/api/fin/titulos/${x.id}/confirmar`, { metodo: 'POST', opId, dados: { versao: x.versao } }); await carregar(); return r; } }); },
      cancelar: (idT) => { const x = titulo(idT); return confirmar({ titulo: `Cancelar ${x.codigo}`, descricao: `Só para conta sem ${pagar ? 'pagamento' : 'recebimento'} registrado. Nada é apagado: a conta fica como cancelada.`, perigo: true, motivo: true, botao: 'Cancelar conta', aoEnviar: async (m, opId) => { const r = await api(`/api/fin/titulos/${x.id}/cancelar`, { metodo: 'POST', opId, dados: { motivo: m, versao: x.versao } }); avisar('Conta cancelada.'); await carregar(); return r; } }); },
      reclassificar: async (idT) => {
        const x = titulo(idT);
        const [plano, projetos] = await Promise.all([contasPlano(), centrosSim('PROJETO')]);
        const categorias = analiticas(plano, pagar ? ['DESPESA', 'CUSTO', 'DEDUCAO', 'FINANCEIRA', 'IR', 'ATIVO'] : ['RECEITA', 'FINANCEIRA']);
        return formulario({
          titulo: `Trocar a categoria de ${x.codigo}`, largo: true,
          descricao: `Hoje em ${x.conta_nome}. A DRE passa a mostrar a conta na categoria nova, no mesmo mês. Nada é apagado: o lançamento antigo fica estornado no histórico.`,
          campos: [
            { nome: 'conta_id', rotulo: 'Nova categoria na DRE', tipo: 'select', obrigatorio: true, largo: true, vazio: 'Escolha a categoria', opcoes: categorias },
            { nome: 'projeto_id', rotulo: 'Projeto (se a conta ainda não tem)', tipo: 'select', vazio: 'Manter', opcoes: projetos, ajuda: 'Obrigatório em receitas operacionais e custos de projeto.' },
            { nome: 'motivo', rotulo: 'Observação (opcional)', max: 300, largo: true },
          ],
          botao: 'Trocar categoria',
          aoEnviar: async (d, opId) => {
            const r = await api(`/api/fin/titulos/${x.id}/reclassificar`, { metodo: 'POST', opId, dados: { ...d, versao: x.versao } });
            avisar(`Categoria de ${x.codigo} trocada.`); await carregar(); return r;
          },
        });
      },
      renegociar: (idT) => {
        const x = titulo(idT);
        return formulario({
          titulo: `Renegociar ${x.codigo}`, descricao: `Cancela esta conta (sem ${pagar ? 'pagamento' : 'recebimento'}) e cria uma nova no lugar, ligada a ela.`, pedirMotivo: 'Motivo da renegociação',
          campos: [{ nome: 'valor', rotulo: 'Novo valor', tipo: 'moeda', obrigatorio: true }, { nome: 'vencimento', rotulo: 'Novo vencimento', tipo: 'data', obrigatorio: true }],
          valores: { valor: x.valor, vencimento: x.vencimento },
          aoEnviar: async (d, opId) => { const r = await api(`/api/fin/titulos/${x.id}/renegociar`, { metodo: 'POST', opId, dados: { motivo: d.motivo, versao: x.versao, novo: { valor: d.valor, vencimento: d.vencimento } } }); avisar(`Renegociado: ${r.map((n) => n.codigo).join(', ')}.`); await carregar(); return r; },
        });
      },
    });
    await carregar();
    const idAbrir = params?.get('id');
    if (idAbrir) {
      const t = titulo(idAbrir);
      if (t) detalheTitulo(t, carregar);
      else avisar('Conta não encontrada nesta lista.', 'erro');
    } else if (params?.get('novo') === '1') novoTitulo(tipo, carregar);
    return { recarregar: carregar };
  },
});
export const finPagar = telaTitulos('PAGAR');
export const finReceber = telaTitulos('RECEBER');

// ---------------- Baixas e adiantamentos ----------------
export const finBaixas = {
  titulo: 'Pagamentos e recebimentos', entidades: ['fin_teste'],
  async montar(el) {
    let aba = 'baixas';
    let dados = { baixas: [], adiant: [] };
    // Busca, projeto (dos títulos baixados) e período pela data do pagamento ou recebimento.
    const barra = await filtrosLista({ busca: 'Código, conta bancária, descrição, fornecedor ou cliente' });
    const campos = {
      baixas: { texto: (b) => `${b.codigo} ${b.conta_nome} ${(b.itens || []).map((i) => `${i.titulo || ''} ${i.descricao || ''} ${i.favorecido || ''}`).join(' ')}`,
        centro: (b) => b.projetos || [], data: (b) => b.data },
      adiant: { texto: (a) => `${a.codigo} ${a.favorecido_nome}`, centro: () => [], data: (a) => a.data },
    };
    el.innerHTML = h`${cabecalho('Pagamentos e recebimentos', 'O que já saiu e entrou nas contas bancárias. Estornar desfaz o registro e a conta volta a ficar em aberto.')}
      <div data-abas></div><div data-filtros></div><div data-corpo></div>`.toString();
    const pintar = () => {
      const baixas = dados.baixas.filter((b) => barra.passa(b, campos.baixas));
      const adiant = dados.adiant.filter((a) => barra.passa(a, campos.adiant));
      el.querySelector('[data-abas]').innerHTML = h`${abas([['baixas', 'Registrados'], ['adiantamentos', 'Adiantamentos em aberto', dados.adiant.length]], aba)}`.toString();
      el.querySelector('[data-corpo]').innerHTML = h`
        ${aba === 'baixas' ? tabela({ linhas: baixas, vazio: barra.ativo() ? 'Nenhum pagamento ou recebimento com estes filtros.' : 'Nenhum pagamento ou recebimento ainda.', colunas: [
          { titulo: 'Código', valor: (b) => h`<strong>${b.codigo}</strong>${b.estornada_em ? h`<span class="sub texto-perigo">estornada: ${b.motivo_estorno}</span>` : ''}` },
          { titulo: 'Data', valor: (b) => dataBR(b.data) },
          { titulo: 'Conta bancária', valor: (b) => b.conta_nome },
          { titulo: 'Contas', valor: (b) => h`${(b.itens || []).map((i) => h`<span class="sub">${i.titulo || 'Adiantamento'} · ${i.favorecido || ''} · ${moeda(i.principal)}</span>`)}` },
          { titulo: 'No banco', classe: 'num', valor: (b) => h`${b.sentido === 'PAGAMENTO' ? '−' : '+'}${moeda(b.valor)}` },
          { titulo: '', valor: (b) => (b.estornada_em ? '' : acoes([], [{ acao: 'estornar', id: b.id, rotulo: 'Estornar', perigo: true }])) },
        ] }) : tabela({ linhas: adiant, vazio: barra.ativo() ? 'Nenhum adiantamento com estes filtros.' : 'Nenhum adiantamento com saldo.', colunas: [
          { titulo: 'Origem', valor: (a) => h`${a.codigo}<span class="sub">${dataBR(a.data)} · ${a.sentido === 'PAGAMENTO' ? 'pago a' : 'recebido de'} ${a.favorecido_nome}</span>` },
          { titulo: 'Saldo', classe: 'num', valor: (a) => moeda(a.saldo) },
          { titulo: '', valor: (a) => acoes([{ acao: 'alocar', id: a.id, rotulo: 'Usar numa conta', principal: true }]) },
        ] })}`.toString();
    };
    const desenhar = async () => {
      const [baixas, adiant] = await Promise.all([api('/api/fin/baixas'), api('/api/fin/adiantamentos')]);
      dados = { baixas, adiant };
      pintar();
    };
    barra.montar(el.querySelector('[data-filtros]'), pintar);
    aoClicar(el, {
      aba: (a) => { aba = a; pintar(); },
      estornar: (idB) => {
        const b = dados.baixas.find((x) => String(x.id) === idB);
        return confirmar({ titulo: `Estornar ${b.codigo}`, descricao: `Desfaz o registro: ${moeda(b.valor)} volta para a conta bancária e as contas ficam em aberto de novo.`, perigo: true, motivo: true, botao: 'Estornar',
          aoEnviar: async (m, opId) => { const r = await api(`/api/fin/baixas/${b.id}/estornar`, { metodo: 'POST', opId, dados: { motivo: m } }); avisar(`${b.codigo} estornado.`); await desenhar(); return r; } });
      },
      alocar: async (idA) => {
        const a = dados.adiant.find((x) => String(x.id) === idA);
        const tipo = a.sentido === 'PAGAMENTO' ? 'PAGAR' : 'RECEBER';
        const titulos = (await api(`/api/fin/titulos?tipo=${tipo}`)).filter((t) => ['EM_ABERTO', 'PARCIAL', 'VENCIDO'].includes(t.status)
          && (t.fornecedor_id || null) === (a.fornecedor_id || null) && (t.cliente_id || null) === (a.cliente_id || null) && (t.colaborador_id || null) === (a.colaborador_id || null));
        if (!titulos.length) return avisar(`Nenhuma conta em aberto de ${a.favorecido_nome}.`, 'erro');
        return formulario({
          titulo: `Usar adiantamento de ${a.favorecido_nome}`, descricao: `Disponível: ${moeda(a.saldo)}. Não mexe no saldo do banco: só abate a conta.`,
          campos: [
            { nome: 'titulo_id', rotulo: 'Conta', tipo: 'select', obrigatorio: true, largo: true, opcoes: titulos.map((t) => ({ valor: t.id, rotulo: `${t.codigo} ${t.descricao} · saldo ${moeda(t.saldo)}` })) },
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

// ---------------- Cadastros: plano de contas, pessoas, áreas e projetos, recorrências ----------------
export const finCadastros = {
  titulo: 'Plano, áreas e recorrências', entidades: ['fin_teste'],
  async montar(el, params) {
    let aba = params?.get('aba') || 'plano';
    let dados = {};
    let tipoPessoa = 'FORNECEDOR';
    let grupoPlano = null;
    const desenhar = async () => {
      if (aba === 'plano') dados.plano = await contasPlano();
      const raizes = (dados.plano || []).filter((k) => nivelConta(k.codigo) === 0);
      if (!raizes.some((k) => k.codigo === grupoPlano)) grupoPlano = raizes[0]?.codigo || null;
      if (aba === 'pessoas') dados.pessoas = await api(`/api/fin/pessoas?tipo=${tipoPessoa}`);
      if (aba === 'centros') dados.centros = await api('/api/fin/centros');
      if (aba === 'recorrencias') dados.rec = await api('/api/fin/recorrencias');
      el.innerHTML = h`${cabecalho('Plano, áreas e recorrências', 'Plano de contas, áreas, projetos e recorrências da simulação.')}
        ${abas([['plano', 'Plano de contas'], ['centros', 'Áreas e projetos'], ['recorrencias', 'Recorrências a pagar e a receber']], aba)}
        ${aba === 'plano' ? h`<div class="segmentos"><div role="group" aria-label="Grupo do plano">${raizes.map((k) => h`<button type="button" class="segmento" data-acao="grupoPlano" data-id="${k.codigo}" aria-pressed="${String(k.codigo === grupoPlano)}">${k.nome}</button>`)}</div></div>
        ${tabela({ linhas: dados.plano.filter((k) => grupoPlano && (k.codigo === grupoPlano || k.codigo.startsWith(`${grupoPlano}.`))), colunas: [
          { titulo: 'Conta', valor: (k) => h`<span class="fin-nivel-${nivelConta(k.codigo)} ${k.analitica ? '' : 'forte'}">${k.codigo} ${k.nome}</span>${k.ativo ? '' : h`<span class="sub">desativada</span>`}` },
          { titulo: 'Tipo', valor: (k) => `${TIPO_CONTA_NOME[k.tipo] || k.tipo}${k.analitica ? '' : ' · grupo'}` },
          { titulo: 'DRE', valor: (k) => k.linha_dre || '—' },
          { titulo: '', valor: (k) => acoes([], [!k.analitica && { acao: 'novaConta', id: k.id, rotulo: 'Nova conta dentro' }, !k.bancaria && { acao: 'editarConta', id: k.id, rotulo: 'Renomear / desativar' }]) },
        ] })}` : ''}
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
        ${aba === 'recorrencias' ? h`<div class="acoes-lista"><button class="btn" data-acao="gerar">Gerar contas previstas até…</button><button class="btn btn-principal" data-acao="novaRec">Nova recorrência</button></div>${tabela({ linhas: dados.rec, vazio: 'Nenhuma recorrência.', colunas: [
          { titulo: 'Descrição', valor: (r) => h`<strong>${r.descricao}</strong><span class="sub">${r.tipo === 'PAGAR' ? 'A pagar' : 'A receber (contrato)'} · ${r.favorecido_nome || '—'}</span>` },
          { titulo: 'Categoria', valor: (r) => (r.conta_ativa ? r.conta_nome : h`<span class="texto-perigo">${r.conta_nome} · fora do plano: edite</span>`) },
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
    const centro = async (c) => formulario({
      titulo: c.id ? `Editar ${c.nome}` : (c.tipo === 'AREA' ? 'Nova área' : 'Novo projeto'),
      campos: [{ nome: 'nome', rotulo: 'Nome', obrigatorio: true, max: 120, largo: true },
        ...(c.tipo === 'PROJETO' ? [{ nome: 'area_padrao_id', rotulo: 'Área padrão', tipo: 'select', vazio: 'Nenhuma', opcoes: await centrosSim('AREA'),
          ajuda: 'Lançamento neste projeto sem área usa esta.' }] : []),
        ...(c.id ? [{ nome: 'ativo', rotulo: 'Ativo', tipo: 'checkbox' }] : [])],
      valores: c,
      aoEnviar: async (d, opId) => { const r = await api(c.id ? `/api/fin/centros/${c.id}` : '/api/fin/centros', { metodo: c.id ? 'PUT' : 'POST', opId, dados: { ...d, tipo: c.tipo, versao: c.versao } }); avisar('Salvo.'); await desenhar(); return r; },
    });
    aoClicar(el, {
      aba: async (a) => { aba = a; await desenhar(); },
      grupoPlano: async (g) => { grupoPlano = g; await desenhar(); },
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
          titulo: 'Nova recorrência', descricao: 'Aluguel, internet, licenças (a pagar) ou contratos de licenciamento e suporte (a receber). Gera contas previstas, que você confirma.',
          largo: true,
          campos: [
            { nome: 'tipo', rotulo: 'Tipo', tipo: 'select', vazio: false, opcoes: opcoesDe([['PAGAR', 'A pagar'], ['RECEBER', 'A receber (contrato)']]) },
            { nome: 'favorecido', rotulo: 'Fornecedor ou cliente', tipo: 'select', vazio: 'Nenhum', largo: true,
              opcoes: [...fornecedores.map((f) => ({ valor: `f:${f.valor}`, rotulo: `Fornecedor: ${f.rotulo}` })), ...clientes.map((c) => ({ valor: `c:${c.valor}`, rotulo: `Cliente: ${c.rotulo}` }))] },
            { nome: 'descricao', rotulo: 'Descrição', obrigatorio: true, max: 200, largo: true }, { nome: 'valor', rotulo: 'Valor', tipo: 'moeda', obrigatorio: true },
            { nome: 'conta_id', rotulo: 'Categoria na DRE', tipo: 'select', obrigatorio: true, largo: true, vazio: 'Escolha a categoria', opcoes: analiticas(plano, ['DESPESA', 'CUSTO', 'RECEITA', 'FINANCEIRA']),
              ajuda: 'Receitas operacionais e custos de projeto exigem o projeto.' },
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
      editarRec: async (idR) => {
        const r = dados.rec.find((x) => String(x.id) === idR);
        const [plano, projetos] = await Promise.all([contasPlano(), centrosSim('PROJETO')]);
        return formulario({
        titulo: r.descricao, descricao: 'Valor, categoria e projeto valem para as próximas contas geradas.', largo: true,
        campos: [{ nome: 'valor', rotulo: 'Valor', tipo: 'moeda', obrigatorio: true }, { nome: 'fim', rotulo: 'Fim', tipo: 'data' },
          { nome: 'conta_id', rotulo: 'Categoria na DRE', tipo: 'select', obrigatorio: true, largo: true, vazio: 'Escolha a categoria',
            opcoes: analiticas(plano, r.tipo === 'PAGAR' ? ['DESPESA', 'CUSTO', 'DEDUCAO', 'FINANCEIRA', 'IR', 'ATIVO'] : ['RECEITA', 'FINANCEIRA']) },
          { nome: 'projeto_id', rotulo: 'Projeto', tipo: 'select', vazio: 'Nenhum', opcoes: projetos }, { nome: 'ativo', rotulo: 'Ativa', tipo: 'checkbox' }],
        valores: { ...r, conta_id: r.conta_ativa ? r.conta_id : '' }, aoEnviar: async (d, opId) => { const x = await api(`/api/fin/recorrencias/${r.id}`, { metodo: 'PUT', opId, dados: { ...d, versao: r.versao } }); await desenhar(); return x; },
      }); },
      gerar: () => formulario({
        titulo: 'Gerar contas previstas', descricao: 'Cria as contas das recorrências até a data, como previstas. Não duplica as que já existem.',
        campos: [{ nome: 'ate', rotulo: 'Até', tipo: 'data', obrigatorio: true }], valores: { ate: hojeISO().slice(0, 8) + '28' },
        aoEnviar: async (d, opId) => {
          const r = await api('/api/fin/recorrencias/gerar', { metodo: 'POST', opId, dados: d });
          avisar(r.criados ? `${r.criados} conta(s) prevista(s) criada(s).` : 'Nada novo para gerar.');
          if (r.pendentes?.length) avisar(`Sem gerar (categoria fora do plano ou sem projeto): ${r.pendentes.join(', ')}. Ajuste em Editar.`, 'erro');
          await desenhar(); return r;
        },
      }),
    });
    await desenhar();
    return { recarregar: desenhar };
  },
};
