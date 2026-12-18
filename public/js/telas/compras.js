// Módulo Compras: solicitação, aprovações, minhas solicitações, pedido, cotações, comprar,
// acompanhamento, calendário, inspeções e consulta.
import {
  estado, api, h, seguro, avisar, formulario, dialogoEnvio, painel, verHistorico, tabela, acoes, aoClicar, aoDigitar, gravaFin,
  cabecalho, abas, numeros, moeda, num, dataBR, dataHora, normal, selo, situacaoItem, selecionados, opcoesLista,
  opcoesCentros, opcoesPessoas, opcoesResponsaveis, opcoesLocais, opcoesFornecedores, confirmar, pode, hojeISO, enviarArquivo,
  linkAnexo, dataCurta, ESTADOS_ITEM, COMPRA, TIPOS_ITEM, campoHtml, codigoPequeno, tituloPedido, ICONE_COPIAR, ICONE_LIXEIRA,
  ehServico, CATEGORIA_SERVICO, UNIDADE_SERVICO,
} from '../ui.js';
import { resumoEstados } from './materiais.js';
import { abrirFluxoCompra } from '../fluxo.js';
import { criarFiltros, ORIGENS_ITEM, ROTULO_ORIGEM_ITEM, origemItem, ORIGENS_REEMBOLSO, origemReembolso } from '../filtros.js';
import {
  filtrosReembolso, leituraReembolso, abrirReembolso, decidirReembolso, meusReembolsos, SIT_REEMBOLSO,
} from './financeiro.js';
import { solicitarManutencao, minhasManutencoes } from './manutencao.js';
import { feriasEFolgas, solicitarFeriasFolga, meusAjustesPonto } from './rh.js';

const ETAPA = {
  AGUARDANDO_NECESSIDADE: 'Necessidade', AGUARDANDO_DIRETOR_NECESSIDADE: 'Necessidade',
  AGUARDANDO_GESTOR: 'Comercial', AGUARDANDO_DIRETOR: 'Comercial',
};
const COMERCIAL = ['AGUARDANDO_GESTOR', 'AGUARDANDO_DIRETOR'];
const FORMAS = [['PIX', 'Pix'], ['BOLETO', 'Boleto'], ['CARTAO', 'Cartão'], ['TRANSFERENCIA', 'Transferência'], ['DINHEIRO', 'Dinheiro']]
  .map(([valor, rotulo]) => ({ valor, rotulo }));
const NOME_DESPESA = { FRETE: 'Frete', PRODUTO: 'Parte do produto', OUTRO: 'Outra despesa' };
const QUEM_PAGA = [{ valor: 'EMPRESA', rotulo: 'Empresa (o Financeiro paga, sem reembolso)' }, { valor: 'FUNCIONARIO', rotulo: 'Funcionário (gera reembolso para ele)' }];

// Quem pagou cada parte da compra: o valor principal e cada despesa à parte (frete etc.).
const linhasPagamento = (c) => {
  const despesas = c.despesas || [];
  const principal = Number(c.valor_total) - despesas.reduce((s, x) => s + Number(x.valor), 0);
  const linha = (rotulo, valor, quem, extra) => h`<span class="sub">${rotulo}: ${moeda(valor)} · ${quem}${extra || ''}</span>`;
  return h`${linha('Produto', principal, c.quem_paga === 'FUNCIONARIO' ? `pago por ${c.funcionario_nome || 'funcionário'}` : 'Empresa')}
    ${despesas.map((x) => linha(`${NOME_DESPESA[x.tipo] || 'Despesa'}${x.descricao ? ` (${x.descricao})` : ''}`, x.valor,
      x.quem_paga === 'FUNCIONARIO' ? `pago por ${x.funcionario_nome}` : 'Empresa',
      h`${x.reembolso_codigo ? ` · reembolso ${x.reembolso_codigo}` : ''}${x.comprovante_id ? h` · ${linkAnexo({ id: x.comprovante_id, nome: 'comprovante' })}` : ''}`))}`;
};

// Registro da compra: "Como foi pago" decide o que o formulário pede.
//  Empresa: valor, forma, vencimento e notas/boletos (sem comprovante: o Financeiro paga e anexa o dele).
//  Funcionário: quem pagou, quanto e o comprovante de cada um (gera reembolso); notas/boletos opcionais.
//  Misto: a parte da Empresa e os pagamentos de funcionário, com tudo anexado.
const COMO_PAGO = [
  { valor: 'EMPRESA', rotulo: 'Empresa (o Financeiro paga o fornecedor)' },
  { valor: 'FUNCIONARIO', rotulo: 'Funcionário (pagou do próprio bolso: gera reembolso)' },
  { valor: 'MISTO', rotulo: 'Misto (uma parte a Empresa, outra parte funcionário)' },
];
const O_QUE_PAGO = [{ valor: 'PRODUTO', rotulo: 'Produto' }, { valor: 'FRETE', rotulo: 'Frete' }, { valor: 'OUTRO', rotulo: 'Outra despesa' }];
const valorBR = (s) => { const t = String(s ?? '').trim(); return Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t) || 0; };
function linhaPagamentoFuncionario(pessoas, tipo = 'PRODUTO') {
  return h`<fieldset class="despesa-linha">
    <label class="campo"><span>Funcionário que pagou *</span><select name="pf_funcionario_id"><option value="">Selecione</option>${pessoas.map((o) => h`<option value="${o.valor}">${o.rotulo}</option>`)}</select></label>
    <label class="campo"><span>Valor pago (R$) *</span><input name="pf_valor" inputmode="decimal" maxlength="20"></label>
    <label class="campo"><span>O que pagou</span><select name="pf_tipo">${O_QUE_PAGO.map((o) => h`<option value="${o.valor}" ${o.valor === tipo ? seguro('selected') : ''}>${o.rotulo}</option>`)}</select></label>
    <label class="campo"><span>Comprovante de pagamento *</span><input type="file" name="pf_comprovante" accept=".pdf,.png,.jpg,.jpeg,.webp"></label>
    <p class="largo"><button type="button" class="btn btn-pequeno" data-pf-remover>Remover</button></p>
  </fieldset>`;
}
function ligarComoPago(form, pessoas) {
  const caixa = form.querySelector('[data-pf]');
  const linhas = caixa.querySelector('[data-pf-linhas]');
  const rotulo = (nome) => form.querySelector(`label[for="c-${nome}"]`);
  const atualizar = () => {
    const modo = form.elements.como_pago.value;
    const temEmpresa = modo !== 'FUNCIONARIO';
    const temFunc = modo !== 'EMPRESA';
    // Valor da Empresa e vencimento só quando a Empresa paga alguma parte.
    rotulo('valor_total').hidden = !temEmpresa;
    rotulo('valor_total').querySelector('span').textContent = modo === 'MISTO' ? 'Parte paga pela Empresa (R$) *' : 'Valor pago (R$) *';
    rotulo('vencimento').hidden = !temEmpresa;
    caixa.hidden = !temFunc;
    if (temFunc && !linhas.children.length) linhas.insertAdjacentHTML('beforeend', linhaPagamentoFuncionario(pessoas).toString());
    linhas.querySelectorAll('[data-pf-remover]').forEach((b) => { b.hidden = linhas.children.length < 2; });
    const func = [...linhas.querySelectorAll('[name="pf_valor"]')].reduce((t, i) => t + valorBR(i.value), 0);
    const empresa = temEmpresa ? valorBR(form.elements.valor_total.value) : 0;
    caixa.querySelector('[data-pf-total]').textContent = temFunc
      ? (modo === 'MISTO' ? `Total da compra: ${moeda(empresa + func)} (Empresa ${moeda(empresa)} + funcionários ${moeda(func)})` : `Total da compra: ${moeda(func)}`) : '';
    form.querySelector('[data-docs-ajuda]').textContent = modo === 'FUNCIONARIO'
      ? 'Opcional. Tudo o que for anexado aqui vai junto para o Financeiro no reembolso.'
      : 'Pode anexar mais de um arquivo de cada. Se ainda não tiver, anexe depois em Acompanhamento.';
  };
  caixa.querySelector('[data-pf-mais]').addEventListener('click', () => { linhas.insertAdjacentHTML('beforeend', linhaPagamentoFuncionario(pessoas, 'FRETE').toString()); atualizar(); });
  linhas.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-pf-remover]');
    if (b) { b.closest('.despesa-linha').remove(); atualizar(); }
  });
  form.addEventListener('input', atualizar);
  form.addEventListener('change', atualizar);
  atualizar();
}
// Confere tudo antes de enviar qualquer arquivo; depois envia os comprovantes e monta o que vai ao servidor.
async function lerComoPago(form) {
  const modo = form.elements.como_pago.value;
  if (modo === 'EMPRESA') return { quem_paga: 'EMPRESA', despesas: [] };
  const linhas = [...form.querySelectorAll('[data-pf-linhas] .despesa-linha')];
  if (!linhas.length) throw new Error('Informe quem pagou.');
  if (modo === 'MISTO' && !(valorBR(form.elements.valor_total.value) > 0)) throw new Error('Informe a parte paga pela Empresa.');
  linhas.forEach((l, n) => {
    const ref = linhas.length > 1 ? ` (pagamento ${n + 1})` : '';
    if (!l.querySelector('[name="pf_funcionario_id"]').value) throw new Error(`Escolha o funcionário que pagou${ref}.`);
    if (!(valorBR(l.querySelector('[name="pf_valor"]').value) > 0)) throw new Error(`Informe o valor pago${ref}.`);
    if (!l.querySelector('[name="pf_comprovante"]').files.length) throw new Error(`Anexe o comprovante de pagamento${ref}.`);
  });
  const pagos = [];
  for (const l of linhas) {
    pagos.push({
      tipo: l.querySelector('[name="pf_tipo"]').value,
      valor: l.querySelector('[name="pf_valor"]').value,
      quem_paga: 'FUNCIONARIO',
      funcionario_id: l.querySelector('[name="pf_funcionario_id"]').value,
      comprovante_id: (await enviarArquivo(l.querySelector('[name="pf_comprovante"]').files[0], 'COMPROVANTE')).id,
    });
  }
  // Misto: a Empresa fica com o valor principal; cada funcionário vira um pagamento com reembolso próprio.
  if (modo === 'MISTO') return { quem_paga: 'EMPRESA', despesas: pagos };
  // Funcionário: o primeiro é o pagamento principal; os demais (outra pessoa, frete) têm reembolso próprio.
  const [primeiro, ...resto] = pagos;
  return { quem_paga: 'FUNCIONARIO', funcionario_id: primeiro.funcionario_id, valor_total: primeiro.valor, comprovante_id: primeiro.comprovante_id, despesas: resto };
}
async function enviarVarios(form, nome, tipo) {
  const ids = [];
  for (const arq of form.querySelector(`[name="${nome}"]`).files) ids.push((await enviarArquivo(arq, tipo)).id);
  return ids;
}

// Frete ou outra despesa paga à parte, com quem pagou e o comprovante.
// Paga por funcionário: gera um reembolso só dela. Paga pela Empresa: vai para Contas a pagar.
async function lancarDespesa(c, aoConcluir) {
  const pessoas = await opcoesPessoas();
  return formulario({
    titulo: `Lançar frete ou outra despesa: ${c.nome}`,
    descricao: 'Use quando uma parte da compra foi paga separadamente, por outra pessoa ou com outro comprovante (ex.: o frete pago por quem foi buscar).',
    largo: true,
    campos: [
      { nome: 'tipo', rotulo: 'O que foi pago', tipo: 'select', vazio: false, opcoes: Object.entries(NOME_DESPESA).map(([valor, rotulo]) => ({ valor, rotulo })) },
      { nome: 'descricao', rotulo: 'Descrição', max: 200, placeholder: 'Ex.: retirada na loja, motoboy' },
      { nome: 'valor', rotulo: 'Valor (R$)', tipo: 'moeda', obrigatorio: true },
      { nome: 'data', rotulo: 'Data do pagamento', tipo: 'data', obrigatorio: true },
      { nome: 'quem_paga', rotulo: 'Quem pagou', tipo: 'select', vazio: false, opcoes: QUEM_PAGA },
      { nome: 'funcionario_id', rotulo: 'Funcionário que pagou', tipo: 'select', opcoes: pessoas, ajuda: 'Recebe o reembolso deste valor.' },
      { nome: 'comprovante_id', rotulo: 'Comprovante do pagamento', tipo: 'arquivo', docTipo: 'COMPROVANTE', largo: true, ajuda: 'Obrigatório quando o funcionário pagou: vai junto no reembolso.' },
    ],
    valores: { tipo: 'FRETE', data: hojeISO(), quem_paga: 'FUNCIONARIO' },
    botao: 'Lançar',
    aoMontar: (_dlg, form) => {
      const campo = form.querySelector('label[for="c-funcionario_id"]');
      const mostrar = () => { campo.hidden = form.elements.quem_paga.value !== 'FUNCIONARIO'; };
      form.elements.quem_paga.addEventListener('change', mostrar);
      mostrar();
    },
    aoEnviar: async (d, opId) => {
      if (d.quem_paga === 'FUNCIONARIO' && !d.funcionario_id) throw new Error('Escolha o funcionário que pagou.');
      if (d.quem_paga === 'FUNCIONARIO' && !d.comprovante_id) throw new Error('Anexe o comprovante: ele vai no reembolso.');
      if (d.quem_paga !== 'FUNCIONARIO') delete d.funcionario_id;
      const r = await api(`/api/compras/${c.id}/despesas`, { metodo: 'POST', opId, dados: d });
      avisar(d.quem_paga === 'FUNCIONARIO' ? 'Despesa lançada e reembolso gerado para quem pagou.' : 'Despesa lançada. A parte da Empresa vai para Contas a pagar.');
      await aoConcluir?.();
      return r;
    },
  });
}

const NOME_ETAPA = {
  ENVIO: 'Enviado', REENVIO: 'Reenviado', NECESSIDADE_GERENTE: 'Necessidade (Gerente)', NECESSIDADE_DIRETOR: 'Necessidade (Diretor)',
  COTACAO: 'Cotação enviada', COMERCIAL_GERENTE: 'Comercial (Gerente)', COMERCIAL_DIRETOR: 'Comercial (Diretor)', COMPRA: 'Compra',
  REAPROVACAO: 'Fornecedor ou valor alterado', DETALHES_SUPRIMENTOS: 'Suprimentos',
  CANCELAMENTO: 'Cancelamento', LEMBRETE: 'Pedido de aprovação reenviado', ADICAO: 'Item adicionado ao pedido', TROCA_CENTRO: 'Centro de custo trocado', INSPECAO: 'Inspeção',
};
// Resultado que depende da etapa (ex.: a reaprovação enviada volta para aprovação; a mais barata segue).
const RESULTADO_ETAPA = { 'REAPROVACAO:ENVIADO': 'volta para aprovação', 'REAPROVACAO:SEM_APROVACAO': 'segue sem nova aprovação (igual ou mais barato)', 'DETALHES_SUPRIMENTOS:ALTERACAO': 'pediu alteração ou mais detalhes a quem pediu' };
const RESULTADO = { DISPENSADA: 'dispensada (quem pediu é o Gerente)', APROVADO: 'aprovado', RECUSADO: 'recusado', ALTERACAO: 'alteração pedida', ENVIADO: '', CANCELADO: 'cancelado', COMPRADO: 'comprado', CANCELADA: 'compra cancelada', RECOTACAO: 'nova cotação', ADICIONADO: '' };
// Recusa com devolução (decisão "alteração" com destino): diz para onde o item voltou.
const DEVOLVIDO = { SUPRIMENTOS: 'recusado, volta para Suprimentos refazer a cotação', SOLICITANTE: 'recusado, volta para o solicitante corrigir' };
const rotuloResultado = (d) => (d.resultado === 'ALTERACAO' && DEVOLVIDO[d.destino] ? DEVOLVIDO[d.destino] : RESULTADO[d.resultado]);
const tipoSelo = (t) => h`<span class="selo ${t === 'PREVISTO' ? 'off' : 'alerta'}">${TIPOS_ITEM[t] || t}</span>`;
const diasDesde = (d) => Math.max(0, Math.floor((Date.now() - new Date(d).getTime()) / 86400000));
const desde = (d) => {
  const dias = diasDesde(d);
  return dias <= 0 ? 'hoje' : dias === 1 ? 'há 1 dia' : `há ${dias} dias`;
};
// Quem decide o item agora, com nome, e-mail e há quantos dias está parado (cor a partir de 3 dias).
const aprovadorAtual = (i) => {
  if (!i.aprovador_papel) return '';
  const dias = diasDesde(i.aguardando_desde);
  const parado = h`<span class="selo ${dias >= 3 ? 'perigo' : dias >= 1 ? 'alerta' : 'info'}">Parado ${desde(i.aguardando_desde)}</span>`;
  if (!i.aprovador_nome) return h`<p class="aprovador-atual"><span class="selo perigo">Sem ${i.aprovador_papel} cadastrado no centro de custo</span> ${parado}</p>`;
  return h`<p class="aprovador-atual"><span>Com o <strong>${i.aprovador_papel}</strong>: ${i.aprovador_nome}</span>
    <a href="mailto:${i.aprovador_email}">${i.aprovador_email}</a>${i.aprovador_ativo === false ? h` <span class="selo perigo">Acesso desativado</span>` : ''}
    ${parado}${i.ultimo_lembrete ? h`<span class="sub">Último reenvio: ${dataHora(i.ultimo_lembrete)}</span>` : ''}</p>`;
};

// ---------------------------------------------------------------------
// Detalhe do item: rastreabilidade completa (material → pedido → cotações → compra → chegada → estoque).
export async function detalheItem(id) {
  const dlg = painel({ titulo: 'Item', corpo: h`<p class="carregando">Carregando…</p>`, lateral: true });
  try {
    const i = await api(`/api/itens/${id}`);
    dlg.querySelector('.dlg-topo h2').textContent = i.nome;
    // Suprimentos e Financeiro anexam NFe ou boleto mesmo com a compra já entregue.
    const podeAnexar = (c) => c.situacao !== 'CANCELADO' && (pode('suprimentos') || gravaFin());
    const passos = [
      ...i.decisoes.map((d) => ({ data: d.data, titulo: `${NOME_ETAPA[d.etapa] || d.etapa}${RESULTADO_ETAPA[`${d.etapa}:${d.resultado}`] ? `: ${RESULTADO_ETAPA[`${d.etapa}:${d.resultado}`]}` : rotuloResultado(d) ? `: ${rotuloResultado(d)}` : d.resultado && !RESULTADO[d.resultado] && d.resultado !== 'ENVIADO' ? `: ${d.resultado}` : ''}`, quem: d.usuario_nome, texto: d.motivo })),
      ...i.recebimentos.map((r) => ({ data: r.criado_em, titulo: Number(r.quantidade) > 0 ? `Chegada de ${num(r.quantidade)} ${i.unidade}${Number(r.a_mais) > 0 ? ` (${num(r.a_mais)} a mais do que o comprado)` : ''}` : "Chegada registrada (quantidade não informada na planilha)", quem: '', texto: r.inspecao_estado === 'CONCLUIDA' ? `Inspeção: ${num(r.aprovada)} aprovada(s)${Number(r.reprovada) ? `, ${num(r.reprovada)} reprovada(s) (${r.tratativa?.toLowerCase()})` : ''}` : `Inspeção pendente com ${r.inspetor_nome || '—'}` })),
    ].sort((a, b) => new Date(a.data) - new Date(b.data));
    dlg.querySelector('.dlg-corpo').innerHTML = h`
      <div class="detalhe-topo">${situacaoItem(i)} ${tipoSelo(i.tipo)} ${i.revisao ? h`<span class="selo off">R${String(i.revisao).padStart(2, '0')}</span>` : ''}</div>
      <dl class="ficha">
        <dt>Pedido</dt><dd><a href="#/pedido?id=${i.pedido_id}">${i.pedido_codigo}</a> · ${i.solicitante_nome}</dd>
        <dt>Centro de custo</dt><dd>${i.centro_nome}</dd>
        ${i.material_codigo ? h`<dt>Material</dt><dd><a href="#/projeto?id=${i.centro_id}&material=${i.material_id}">${i.material_codigo}</a></dd>` : ''}
        <dt>Quantidade</dt><dd>${num(i.quantidade)} ${i.unidade} · ${i.categoria}</dd>
        ${i.descricao ? h`<dt>Descrição</dt><dd>${i.descricao}</dd>` : ''}
        ${i.motivo_acima ? h`<dt>Acima do aprovado</dt><dd>${i.motivo_acima}</dd>` : ''}
        ${i.reaprovacao ? h`<dt>Reaprovação</dt><dd>${textoReaprovacao(i.reaprovacao)}<span class="sub">Motivo: ${i.reaprovacao.motivo}</span></dd>` : ''}
        ${i.data_desejada ? h`<dt>Data desejada</dt><dd>${dataBR(i.data_desejada)}</dd>` : ''}
      </dl>
      <h3>Propostas</h3>
      ${i.cotacoes.length ? tabela({ linhas: i.cotacoes, classeLinha: (c) => (c.ativo ? (c.escolhida ? 'destaque' : '') : 'inativo'), colunas: [
        { titulo: 'Fornecedor', valor: (c) => h`${c.fornecedor}${c.escolhida ? h` <span class="selo">Escolhida</span>` : ''}<span class="sub">${c.origem === 'SOLICITANTE' ? 'Referência do solicitante' : (c.canal_nome ? `Canal: ${c.canal_nome}` : '')}${c.justificativa ? ` · Justificativa: ${c.justificativa}` : ''}</span>` },
        { titulo: 'Total', classe: 'num', valor: (c) => h`${moeda(c.total)}<span class="sub">${moeda(c.unitario)} un.${Number(c.frete) ? ` + ${moeda(c.frete)} frete` : ''}</span>` },
        { titulo: 'Prazo', valor: (c) => (c.prazo_dias != null ? `${c.prazo_dias} dias` : '—') },
        { titulo: 'Link', valor: (c) => h`${c.link ? h`<a href="${c.link}" target="_blank" rel="noopener noreferrer">Abrir</a>` : ''} ${(c.anexos || []).map(linkAnexo)}` },
      ] }) : h`<p class="vazio">Sem propostas.</p>`}
      ${i.compras.length ? h`<h3>Compra</h3>${i.compras.map((c) => h`<dl class="ficha ${c.situacao === 'CANCELADO' ? 'inativo' : ''}">
        <dt>Situação</dt><dd>${selo(COMPRA, c.situacao)} ${c.quem_paga === 'FUNCIONARIO' ? h`<span class="selo off">Pago por ${c.funcionario_nome}</span>` : (c.pago_em ? h`<span class="selo">Pago em ${dataBR(c.pago_em)}</span>` : c.pago_legado ? h`<span class="selo">Pago no histórico · data não informada</span>` : h`<span class="selo alerta">Aguardando pagamento</span>`)}</dd>
        <dt>Fornecedor</dt><dd>${c.fornecedor}${c.numero_pedido_fornecedor ? ` · pedido ${c.numero_pedido_fornecedor}` : ''}</dd>
        <dt>Valor</dt><dd>${moeda(c.valor_total)}${Number(c.valor_total) > Number(c.valor_aprovado) + 0.009 ? h` <span class="selo alerta">acima do aprovado (${moeda(c.valor_aprovado)})</span>` : ''}${Number(c.devolvido) ? ` · devolvido ${moeda(c.devolvido)}` : ''}</dd>
        ${(c.despesas || []).length ? h`<dt>Pagamentos</dt><dd>${linhasPagamento(c)}</dd>` : ''}
        <dt>Datas</dt><dd>Compra ${dataBR(c.data_compra)}${c.previsao_entrega ? ` · previsão ${dataBR(c.previsao_entrega)}` : ''}</dd>
        ${c.rastreio || c.transportadora ? h`<dt>Transporte</dt><dd>${[c.transportadora, c.rastreio].filter(Boolean).join(' · ')}</dd>` : ''}
        ${(c.anexos || []).length || podeAnexar(c) ? h`<dt>Documentos</dt><dd>${(c.anexos || []).map((d) => h`${linkAnexo(d)} `)}${podeAnexar(c) ? h`<button type="button" class="btn btn-pequeno" data-anexar-compra="${c.id}">Anexar NFe ou boleto</button>` : ''}</dd>` : ''}
      </dl>`)}` : ''}
      ${i.estoque.length ? h`<h3>No estoque</h3><div class="chips">${i.estoque.map((e) => h`<a class="selo" href="#/estoque-item?id=${e.id}">${e.codigo}${e.serie ? ` · ${e.serie}` : ''}</a>`)}</div>` : ''}
      <h3>Linha do tempo</h3>
      <ol class="linha-tempo">${passos.map((s) => h`<li><span class="quando">${dataHora(s.data)}${s.quem ? ` · ${s.quem}` : ''}</span><strong>${s.titulo}</strong>${s.texto ? h`<span class="motivo">${s.texto}</span>` : ''}</li>`)}</ol>
      <p><button class="btn btn-pequeno" data-hist>Ver histórico completo</button> ${estado.usuario.adm ? h`<button class="btn btn-pequeno" data-categoria-item>Corrigir categoria (ADM)</button>` : ''}</p>`.toString();
    dlg.querySelector('[data-hist]').addEventListener('click', () => verHistorico('item', i.id, i.nome));
    dlg.querySelector('[data-categoria-item]')?.addEventListener('click',()=>corrigirCategoriaItem(i.id,()=>{dlg.close();return detalheItem(i.id);}).catch(e=>avisar(e.message,'erro')));
    dlg.querySelectorAll('[data-anexar-compra]').forEach((b) => b.addEventListener('click', () => {
      const c = i.compras.find((x) => String(x.id) === b.dataset.anexarCompra);
      anexarDocumentoCompra({ ...c, nome: i.nome }, () => { dlg.close?.(); return detalheItem(id); });
    }));
  } catch (e) {
    dlg.querySelector('.dlg-corpo').textContent = e.message;
  }
}

async function corrigirCategoriaItem(itemId,depois) {
  const item=await api(`/api/itens/${itemId}`);
  const salvo=await formulario({titulo:`Corrigir categoria: ${item.nome}`,descricao:'A categoria define se o item é material ou serviço. A unidade comercial não define esse fluxo.',
    campos:[{nome:'categoria',rotulo:'Categoria',tipo:'select',obrigatorio:true,opcoes:await opcoesLista('CATEGORIA')}],
    valores:{categoria:item.categoria},pedirMotivo:true,botao:'Salvar categoria',
    aoEnviar:(dados,opId)=>api(`/api/itens/${item.id}/categoria`,{metodo:'PUT',dados:{...dados,versao:item.versao},opId})});
  if(!salvo)return false;
  avisar('Categoria corrigida.');await depois?.();return true;
}

// Anexa NFe, boleto ou outro documento a uma compra, em qualquer situação (inclusive já entregue).
const documentosFaltantesCompra = c => (c.docs_pedidos?.tipos || []).filter(t => !(c.documentos || []).includes(t));
function anexarDocumentoCompra(c, depois) {
  return formulario({
    titulo: `Anexar documento: ${c.nome}`,
    valores: { tipo: (c.documentos || []).includes('NFE') && documentosFaltantesCompra(c).includes('BOLETO') ? 'BOLETO' : 'NFE' },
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
      const r = await api(`/api/compras/${c.id}/documentos`, { metodo: 'POST', opId, dados: { anexos: [doc.id] } });
      avisar('Documento anexado.');
      if (depois) await depois();
      return r;
    },
  });
}

// Abre o detalhe ao clicar em qualquer elemento com data-item.
function ligarDetalhe(el) {
  el.addEventListener('click', (ev) => {
    const a = ev.target.closest('[data-item]');
    if (a) { ev.preventDefault(); detalheItem(a.dataset.item); }
  });
}
const nomeItem = (i) => h`<a href="#" data-item="${i.id}" class="forte">${i.nome}</a>`;

// =====================================================================
// Nova solicitação de compra: itens digitados para qualquer área ou projeto do qual a pessoa
// (todos os ativos, para qualquer pessoa) e, para quem cuida do projeto, itens da lista de materiais.
// O formulário fica guardado no navegador enquanto é preenchido.
export const OPCOES_PRIORIDADE = [
  { valor: 'BAIXA', rotulo: 'Baixa' }, { valor: 'MEDIA', rotulo: 'Média' },
  { valor: 'ALTA', rotulo: 'Alta' }, { valor: 'URGENTE', rotulo: 'Urgente' },
];
const itemVazio = () => ({ id: crypto.randomUUID(), nome: '', descricao: '', categoria: '', quantidade: '1', unidade: '', preco: '', frete: '', data: '', prioridade: '', link: '' });
// Aceita "1.234,56", "1234,56" e "1234.56".
const numero = (v) => {
  if (v === '' || v == null) return null;
  let s = String(v).replace(/\s|R\$/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};
const totalItem = (it) => {
  const q = numero(it.quantidade);
  const p = numero(it.preco);
  if (q == null || p == null || p <= 0) return null;
  return q * p + (numero(it.frete) || 0);
};

export const solicitar = {
  titulo: 'Nova solicitação',
  menu: 'minhas',
  ver: () => pode('solicitacao'),
  entidades: [],
  async montar(el, params) {
    // ?pedido=ID: adicionar itens a um pedido já feito (o centro de custo é o do pedido).
    const pedidoId = params?.get('pedido') || '';
    // ?om=ID: peças de uma ordem de manutenção. O pedido fica no centro Manutenção e ligado à OM.
    const omId = params?.get('om') || '';
    const omAtual = omId ? await api(`/api/manutencao/oms/${omId}`) : null;
    const [centros, cats, unids, pedidoAtual] = await Promise.all([api('/api/solicitacao/centros'), opcoesLista('CATEGORIA'), opcoesLista('UNIDADE'),
      pedidoId ? api(`/api/pedidos/${pedidoId}`) : null]);
    const adicionando = Boolean(pedidoAtual);
    // ?om=ID&servico=1: contratar um terceiro para a OM (o item já vem como serviço).
    const servicoOm = Boolean(omAtual) && params?.get('servico') === '1';
    const chave = adicionando ? `solicitacao:${estado.usuario.id}:pedido:${pedidoAtual.id}` : omAtual ? `solicitacao:${estado.usuario.id}:om:${omAtual.id}${servicoOm ? ':servico' : ''}` : `solicitacao:${estado.usuario.id}`;
    const ler = () => { try { return JSON.parse(localStorage.getItem(chave) || 'null'); } catch { return null; } };
    const esquecer = () => { try { localStorage.removeItem(chave); } catch { /* sem armazenamento */ } };
    const salvo = ler();
    let f = salvo && Array.isArray(salvo.itens) && salvo.itens.length ? salvo : { centro_id: '', observacoes: '', itens: [itemVazio()] };
    const guardar = () => { try { localStorage.setItem(chave, JSON.stringify(f)); } catch { /* sem armazenamento */ } };
    f.itens.forEach((it) => { if (!it.id) it.id = crypto.randomUUID(); });
    if (adicionando) f.centro_id = String(pedidoAtual.centro_id);
    // ?centro=ID: vindo do botão "Solicitar compra" de um projeto (ex.: projeto com voucher).
    else if (omAtual) f.centro_id = String(omAtual.centro_id || '');
    else if (params?.get('centro')) f.centro_id = params.get('centro');
    if (f.centro_id && !centros.some((c) => String(c.id) === String(f.centro_id))) f.centro_id = '';
    if (servicoOm && f.itens.length === 1 && !f.itens[0].nome) {
      const temCat = cats.some((c) => c.valor === CATEGORIA_SERVICO);
      const temUn = unids.some((u) => u.valor === UNIDADE_SERVICO);
      f.itens = [{ ...itemVazio(), nome: `Serviço de manutenção: ${omAtual.equipamento_nome}`.slice(0, 160), descricao: omAtual.diagnostico ? omAtual.diagnostico.slice(0, 2000) : '',
        categoria: temCat ? CATEGORIA_SERVICO : '', unidade: temUn ? UNIDADE_SERVICO : '', quantidade: '1' }];
    }
    // ?nome=…&quantidade=…: item já preenchido (ex.: "Pedir reposição" no inventário). Entra como mais um item.
    if (!adicionando && params?.get('nome')) {
      const novo = { ...itemVazio(), nome: params.get('nome'), categoria: params.get('categoria') || '', unidade: params.get('unidade') || '',
        quantidade: params.get('quantidade') || '1', descricao: params.get('descricao') || '' };
      const vazio = f.itens.length === 1 && !f.itens[0].nome;
      f.itens = vazio ? [novo] : [...f.itens, novo];
    }
    let opId = crypto.randomUUID();

    const projetos = centros.filter((c) => c.tipo === 'PROJETO');
    const areasCC = centros.filter((c) => c.tipo !== 'PROJETO');
    const centroAtual = () => centros.find((c) => String(c.id) === String(f.centro_id));
    const sel = (nome, opcoes, valor, rotulo) => h`<select name="${nome}" aria-label="${rotulo}"><option value="">Selecione…</option>${opcoes.map((o) => h`<option value="${o.valor}" ${String(o.valor) === String(valor) ? 'selected' : ''}>${o.rotulo}</option>`)}</select>`;
    const so = (cond) => (cond ? seguro(' readonly') : '');

    const linha = (it, i) => {
      const doMaterial = Boolean(it.material_id);
      const total = totalItem(it);
      const n = i + 1;
      return h`<tr data-id="${it.id}" class="${doMaterial ? 'linha-material' : ''}">
        <td data-rotulo="Produto *" class="c-produto"><input name="nome" value="${it.nome}" maxlength="160" aria-label="Produto do item ${n}"${so(doMaterial)}>${doMaterial ? h`<span class="sub">${it.codigo}, da lista de materiais</span>` : ''}</td>
        <td data-rotulo="Descrição *" class="c-descricao"><input name="descricao" value="${it.descricao}" maxlength="2000" aria-label="Descrição do item ${n}"${so(doMaterial)}></td>
        <td data-rotulo="Categoria *" class="c-categoria">${doMaterial ? h`<input value="${it.categoria}" readonly aria-label="Categoria do item ${n}">` : sel('categoria', cats, it.categoria, `Categoria do item ${n}`)}</td>
        <td data-rotulo="Qtd. *" class="c-qtd"><input name="quantidade" inputmode="decimal" value="${it.quantidade}" aria-label="Quantidade do item ${n}"></td>
        <td data-rotulo="Unidade *" class="c-unidade">${doMaterial ? h`<input value="${it.unidade}" readonly aria-label="Unidade do item ${n}">` : sel('unidade', unids, it.unidade, `Unidade do item ${n}`)}</td>
        <td data-rotulo="Valor unit." class="c-preco"><input name="preco" inputmode="decimal" value="${it.preco}" placeholder="opcional" aria-label="Valor unitário do item ${n}"${so(doMaterial)}></td>
        <td data-rotulo="Frete" class="c-frete"><input name="frete" inputmode="decimal" value="${it.frete}" placeholder="${numero(it.preco) > 0 ? '0 se não houver' : ''}" aria-label="Frete do item ${n}"${so(doMaterial)}></td>
        <td data-rotulo="Total previsto" class="num c-total"><strong data-total>${total == null ? '—' : moeda(total)}</strong></td>
        <td data-rotulo="Data desejada *" class="c-data"><input name="data" type="date" value="${it.data}" min="${hojeISO()}" aria-label="Data desejada do item ${n}"></td>
        <td data-rotulo="Prioridade *" class="c-prioridade">${sel('prioridade', OPCOES_PRIORIDADE, it.prioridade, `Prioridade do item ${n}`)}</td>
        <td data-rotulo="Link" class="c-link"><input name="link" type="url" value="${it.link}" placeholder="https://" aria-label="Link de compra do item ${n}"${so(doMaterial)}></td>
        <td class="c-acoes"><div class="acoes">
          ${doMaterial ? '' : h`<button type="button" class="btn btn-icone" data-duplicar="${it.id}" aria-label="Duplicar item ${n}" title="Duplicar">${ICONE_COPIAR}</button>`}
          <button type="button" class="btn btn-icone" data-excluir="${it.id}" aria-label="Excluir item ${n}" title="Excluir" ${f.itens.length === 1 ? seguro('disabled') : ''}>${ICONE_LIXEIRA}</button>
        </div></td>
      </tr>`;
    };

    const resumo = () => {
      const comValor = f.itens.filter((it) => totalItem(it) != null);
      const soma = comValor.reduce((s, it) => s + totalItem(it), 0);
      el.querySelectorAll('[data-soma]').forEach((x) => { x.textContent = moeda(soma); });
      el.querySelector('[data-contagem]').textContent = `${comValor.length} de ${f.itens.length} ${f.itens.length === 1 ? 'item' : 'itens'} com estimativa`;
    };

    const desenharItens = () => {
      el.querySelector('tbody').innerHTML = f.itens.map(linha).join('');
      const c = centroAtual();
      el.querySelector('[data-lista]').hidden = !(c && c.usa_lista);
      el.querySelector('[data-aviso-projeto]').hidden = !(c && c.tipo === 'PROJETO');
      resumo();
    };

    el.innerHTML = h`
      ${adicionando
        ? cabecalho(`Adicionar itens ao pedido de ${pedidoAtual.centro_nome}`, h`Pedido ${pedidoAtual.codigo}. Os itens novos entram no mesmo pedido e seguem o fluxo normal. O Gestor de ${pedidoAtual.centro_nome} é avisado de que houve adição de itens. <a href="#/pedido?id=${pedidoAtual.id}">Voltar ao pedido</a>`)
        : omAtual
          ? (servicoOm
            ? cabecalho(`Contratar serviço para a ${omAtual.codigo}`, h`${omAtual.equipamento_nome}. Descreva o que o terceiro deve fazer (categoria Serviços, unidade Serviço). O pedido fica no centro Manutenção e ligado à OM, que passa para Aguardando terceiro. É uma compra como outra qualquer: o gestor aprova, Suprimentos cota com os prestadores e contrata. Quando o serviço terminar, o técnico confirma na OM. <a href="#/om?id=${omAtual.id}">Voltar à OM</a>`)
            : cabecalho(`Comprar peças para a ${omAtual.codigo}`, h`${omAtual.equipamento_nome}. O pedido fica no centro de custo Manutenção e ligado à OM, que passa para Aguardando peça. Segue o fluxo normal: o gestor aprova, Suprimentos cota e o Diretor aprova a compra. <a href="#/om?id=${omAtual.id}">Voltar à OM</a>`))
          : cabecalho('Nova solicitação de compra', 'Preencha os itens e envie. O Gestor do centro de custo aprova a necessidade, Suprimentos faz a cotação e você acompanha tudo em Minhas solicitações.')}
      <form class="solicitacao" novalidate>
        <div class="erro-dlg" hidden role="alert"></div>
        <section class="bloco sol-cabeca">
          <div class="sol-campos">
            <label class="campo"><span>Solicitante</span><input value="${estado.usuario.nome}" readonly></label>
            <label class="campo"><span>E-mail</span><input value="${estado.usuario.email}" readonly></label>
            <label class="campo sol-centro"><span>Projeto ou centro de custo *</span>
              <select name="centro_id" ${adicionando || omAtual ? seguro('disabled') : ''}>
                <option value="">Selecione…</option>
                ${projetos.length ? h`<optgroup label="Projetos">${projetos.map((c) => h`<option value="${c.id}" ${String(c.id) === String(f.centro_id) ? 'selected' : ''}>${c.nome}</option>`)}</optgroup>` : ''}
                <optgroup label="Áreas">${areasCC.map((c) => h`<option value="${c.id}" ${String(c.id) === String(f.centro_id) ? 'selected' : ''}>${c.nome}</option>`)}</optgroup>
              </select>
            </label>
          </div>
          <div class="sol-total" aria-live="polite">
            <span>Total previsto informado</span>
            <strong data-soma>R$ 0,00</strong>
            <small data-contagem></small>
          </div>
        </section>

        <section class="bloco sol-itens">
          <div class="sol-itens-topo">
            <h2>Itens da solicitação</h2>
            <button type="button" class="btn" data-lista hidden>Adicionar da lista de materiais</button>
          </div>
          <div class="nota">
            <strong>Obrigatórios:</strong> produto, descrição, categoria, quantidade, unidade, data desejada e prioridade.<br>
            <strong>Valor unitário é opcional.</strong> Se informar o valor, o frete (0 se não houver) passa a ser obrigatório. O link de compra é opcional (pode ser compra presencial). O total é calculado.<br>
            <strong>Unidade comercial:</strong> para uma caixa com 5 unidades, use quantidade 1, unidade Caixa e descrição "Caixa com 5 unidades".
          </div>
          <p class="nota nota-alerta" data-aviso-projeto hidden>Itens digitados para um projeto entram como <strong>não previstos</strong> e passam pela aprovação antes da cotação.</p>
          <div class="sol-tabela">
            <table>
              <thead><tr>
                <th>Produto *</th><th>Descrição *</th><th>Categoria *</th><th>Qtd. *</th><th>Unidade *</th>
                <th>Valor unit.</th><th>Frete</th><th class="num">Total previsto</th><th>Data desejada *</th><th>Prioridade *</th><th>Link</th><th><span class="sr-only">Ações</span></th>
              </tr></thead>
              <tbody></tbody>
            </table>
          </div>
          <div class="sol-acoes-itens">
            <button type="button" class="btn" data-mais>+ Adicionar item</button>
            <button type="button" class="btn" data-limpar>Limpar formulário</button>
          </div>
          <label class="campo sol-obs"><span>Observações para Suprimentos (opcional)</span><textarea name="observacoes" maxlength="2000" rows="2">${f.observacoes || ''}</textarea></label>
          <div class="sol-rodape">
            <span class="sol-total-mini">Total previsto <strong data-soma>R$ 0,00</strong></span>
            ${adicionando ? '' : h`<button type="button" class="btn" data-rascunho>Salvar rascunho</button>`}
            <button type="submit" class="btn btn-principal">${adicionando ? 'Adicionar ao pedido' : 'Enviar ao Gestor'}</button>
          </div>
        </section>
      </form>`.toString();

    const form = el.querySelector('form');
    const caixaErro = form.querySelector('.erro-dlg');
    desenharItens();

    const itemDe = (alvo) => f.itens.find((x) => x.id === alvo.closest('tr')?.dataset.id);
    const atualizar = (ev) => {
      const t = ev.target;
      if (!t.name || t.name === 'centro_id') return;
      if (t.name === 'observacoes') { f.observacoes = t.value; guardar(); return; }
      const it = itemDe(t);
      if (!it) return;
      it[t.name] = t.value;
      t.removeAttribute('aria-invalid');
      if (['quantidade', 'preco', 'frete'].includes(t.name)) {
        const total = totalItem(it);
        const tr = t.closest('tr');
        tr.querySelector('[data-total]').textContent = total == null ? '—' : moeda(total);
        tr.querySelector('[name="frete"]').placeholder = numero(it.preco) > 0 ? '0 se não houver' : '';
        resumo();
      }
      guardar();
    };
    form.addEventListener('input', atualizar);
    form.addEventListener('change', (ev) => {
      if (ev.target.name !== 'centro_id') { atualizar(ev); return; }
      const antes = centroAtual();
      f.centro_id = ev.target.value;
      ev.target.removeAttribute('aria-invalid');
      // Itens da lista de materiais pertencem a um projeto: ao trocar o centro, saem.
      if (antes && String(antes.id) !== String(f.centro_id) && f.itens.some((x) => x.material_id)) {
        f.itens = f.itens.filter((x) => !x.material_id);
        if (!f.itens.length) f.itens = [itemVazio()];
        avisar('Os itens da lista de materiais foram retirados, porque o centro de custo mudou.');
      }
      guardar();
      desenharItens();
    });
    form.addEventListener('click', (ev) => {
      const dup = ev.target.closest('[data-duplicar]');
      const exc = ev.target.closest('[data-excluir]');
      if (dup) {
        const i = f.itens.findIndex((x) => x.id === dup.dataset.duplicar);
        f.itens.splice(i + 1, 0, { ...f.itens[i], id: crypto.randomUUID() });
        guardar(); desenharItens();
        form.querySelectorAll('tbody tr')[i + 1]?.querySelector('input')?.focus();
      }
      if (exc && f.itens.length > 1) {
        f.itens = f.itens.filter((x) => x.id !== exc.dataset.excluir);
        guardar(); desenharItens();
      }
    });
    form.querySelector('[data-mais]').addEventListener('click', () => {
      const ultimo = f.itens.at(-1);
      // O novo item já vem com a data e a prioridade do anterior, que costumam se repetir.
      f.itens.push({ ...itemVazio(), data: ultimo?.data || '', prioridade: ultimo?.prioridade || '' });
      guardar(); desenharItens();
      form.querySelector('tbody tr:last-child [name="nome"]')?.focus();
    });
    form.querySelector('[data-limpar]').addEventListener('click', () => confirmar({
      titulo: 'Limpar formulário',
      descricao: 'Os itens preenchidos serão apagados deste formulário. Rascunhos já salvos no sistema não mudam.',
      botao: 'Limpar',
      perigo: true,
      aoEnviar: async () => {
        f = { centro_id: f.centro_id, observacoes: '', itens: [itemVazio()] };
        esquecer();
        form.elements.observacoes.value = '';
        desenharItens();
        return {};
      },
    }));
    form.querySelector('[data-lista]').addEventListener('click', () => escolherDaLista());

    async function escolherDaLista() {
      const c = centroAtual();
      // Só os materiais que a pessoa pode pedir e que não estão em outro pedido em andamento.
      const mats = (await api(`/api/solicitacao/centros/${c.id}/lista`)).filter((m) => !f.itens.some((x) => x.material_id === m.id));
      const dlg = painel({
        titulo: `Lista de materiais de ${c.nome}`,
        descricao: 'Marque os materiais que quer pedir. Os que já estão em outro pedido não aparecem.',
        corpo: mats.length
          ? h`<div class="marcas-lista">${mats.map((m) => h`<label><input type="checkbox" value="${m.id}"><span><strong>${m.nome}</strong><span class="sub">${m.codigo} · ${num(m.quantidade)} ${m.unidade}, lista ${m.lista === 'PREVISTA' ? 'prevista' : 'não prevista'}${Number(m.preco) ? `, ${moeda(m.preco)} cada` : ''}</span></span></label>`)}</div>
            <div class="acoes sol-incluir"><button type="button" class="btn btn-principal" data-incluir>Incluir marcados</button></div>`
          : h`<p class="vazio">Nenhum material disponível para pedir neste projeto.</p>`,
      });
      dlg.querySelector('[data-incluir]')?.addEventListener('click', () => {
        const ids = [...dlg.querySelectorAll('input:checked')].map((x) => Number(x.value));
        const novos = mats.filter((m) => ids.includes(m.id)).map((m) => ({
          ...itemVazio(), material_id: m.id, codigo: m.codigo, nome: m.nome, descricao: m.descricao || '', categoria: m.categoria,
          quantidade: String(m.quantidade), unidade: m.unidade, preco: Number(m.preco) ? String(m.preco) : '', frete: Number(m.preco) ? String(m.frete || 0) : '',
          link: m.link || '', prioridade: m.prioridade || '', data: f.itens.at(-1)?.data || '',
        }));
        // Linhas ainda vazias dão lugar aos materiais escolhidos.
        f.itens = [...f.itens.filter((x) => x.material_id || x.nome || x.descricao), ...novos];
        if (!f.itens.length) f.itens = [itemVazio()];
        guardar(); desenharItens(); dlg.close();
      });
    }

    // Conferência antes de enviar (o servidor confere de novo).
    const conferir = () => {
      const erros = [];
      form.querySelectorAll('[aria-invalid]').forEach((x) => x.removeAttribute('aria-invalid'));
      const marcar = (i, campo) => form.querySelectorAll('tbody tr')[i]?.querySelector(`[name="${campo}"]`)?.setAttribute('aria-invalid', 'true');
      if (!f.centro_id) { erros.push('Escolha o projeto ou centro de custo.'); form.elements.centro_id.setAttribute('aria-invalid', 'true'); }
      f.itens.forEach((it, i) => {
        const n = f.itens.length > 1 ? ` no item ${i + 1}` : '';
        const faltam = [];
        const exige = (campo, rotulo) => { if (!String(it[campo] ?? '').trim()) { faltam.push(rotulo); marcar(i, campo); } };
        if (!it.material_id) { exige('nome', 'produto'); exige('descricao', 'descrição'); exige('categoria', 'categoria'); exige('unidade', 'unidade'); }
        if (!(numero(it.quantidade) > 0)) { faltam.push('quantidade'); marcar(i, 'quantidade'); }
        exige('data', 'data desejada');
        exige('prioridade', 'prioridade');
        if (faltam.length) erros.push(`Preencha ${faltam.join(', ')}${n}.`);
        if (!it.material_id && numero(it.preco) > 0) {
          if (String(it.frete ?? '').trim() === '' || numero(it.frete) == null) { erros.push(`Informe o frete${n}; use 0 se não houver.`); marcar(i, 'frete'); }
          // Link de compra opcional: a compra pode ser presencial.
        }
      });
      return erros;
    };

    const enviar = async (enviarAgora) => {
      caixaErro.hidden = true;
      const erros = conferir();
      if (erros.length) {
        caixaErro.innerHTML = h`<strong>Confira antes de ${enviarAgora ? 'enviar' : 'salvar'}:</strong><ul>${erros.map((e) => h`<li>${e}</li>`)}</ul>`.toString();
        caixaErro.hidden = false;
        caixaErro.scrollIntoView({ block: 'center', behavior: 'smooth' });
        return;
      }
      const botoes = form.querySelectorAll('button');
      botoes.forEach((b) => { b.disabled = true; });
      try {
        const r = await api(adicionando ? `/api/pedidos/${pedidoAtual.id}/itens` : '/api/pedidos', {
          metodo: 'POST',
          opId,
          dados: {
            centro_id: f.centro_id,
            observacoes: f.observacoes || '',
            enviar: enviarAgora,
            ...(omAtual ? { manutencao_id: omAtual.id } : {}),
            itens: f.itens.filter((it) => !it.material_id).map((it) => ({
              nome: it.nome, descricao: it.descricao, categoria: it.categoria, quantidade: numero(it.quantidade), unidade: it.unidade,
              preco_estimado: numero(it.preco), frete: numero(it.frete), link_referencia: it.link, data_desejada: it.data, prioridade: it.prioridade,
            })),
            materiais: f.itens.filter((it) => it.material_id).map((it) => ({
              material_id: it.material_id, quantidade: numero(it.quantidade), data_desejada: it.data || null, prioridade: it.prioridade || null,
            })),
          },
        });
        esquecer();
        if (adicionando) {
          avisar(`${r.itens.length > 1 ? `${r.itens.length} itens adicionados` : 'Item adicionado'} ao pedido ${pedidoAtual.codigo}. O Gestor foi avisado.`);
          location.hash = `#/pedido?id=${pedidoAtual.id}`;
          return;
        }
        avisar(enviarAgora ? `Solicitação ${r.codigo} enviada.` : `Rascunho ${r.codigo} salvo em Minhas solicitações.`);
        location.hash = omAtual ? `#/om?id=${omAtual.id}` : `#/pedido?id=${r.id}`;
      } catch (e) {
        if (!e.rede) opId = crypto.randomUUID();
        caixaErro.textContent = e.message;
        caixaErro.hidden = false;
        caixaErro.scrollIntoView({ block: 'center', behavior: 'smooth' });
        botoes.forEach((b) => { b.disabled = false; });
        desenharItens();
      }
    };
    form.addEventListener('submit', (ev) => { ev.preventDefault(); enviar(true); });
    form.querySelector('[data-rascunho]')?.addEventListener('click', () => enviar(false));
    return null;
  },
};

// Reaprovação: Suprimentos trocou o fornecedor e/ou o valor depois de aprovado. Mesmo texto do servidor.
const fmtR = (v) => moeda(v);
export function textoReaprovacao(r) {
  if (!r) return '';
  const base = `A compra já tinha sido aprovada com ${r.antes.fornecedor} por ${fmtR(r.antes.total)}.`;
  const dif = r.depois.total - r.antes.total;
  const varia = `${dif >= 0 ? '+' : '−'}${fmtR(Math.abs(dif))}${r.antes.total > 0 ? `, ${dif >= 0 ? '+' : '−'}${Math.abs((dif / r.antes.total) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` : ''}`;
  if (r.tipo === 'FORNECEDOR') return `${base} Só o fornecedor foi alterado: agora ${r.depois.fornecedor}, pelo mesmo valor.`;
  if (r.tipo === 'REAJUSTE') return `Pedido de reajuste. ${base} Mesmo fornecedor, novo valor ${fmtR(r.depois.total)} (${varia}).`;
  return `${base} Fornecedor e valor alterados: agora ${r.depois.fornecedor} por ${fmtR(r.depois.total)} (${varia}).`;
}
const avisoReaprovacao = (i) => (i.reaprovacao && COMERCIAL.includes(i.estado)
  ? h`<span class="aviso-reaprovacao"><strong>${i.reaprovacao.tipo === 'REAJUSTE' ? 'Reajuste' : 'Já aprovado antes'}:</strong> ${textoReaprovacao(i.reaprovacao)} Motivo: ${i.reaprovacao.motivo}</span>`
  : '');

// Trocar o centro de custo na aprovação: o Gerente (ou Gestor) do centro atual, antes ou depois da cotação.
// Item da lista de materiais fica no projeto da lista.
const trocaCentro = (i) => ['AGUARDANDO_NECESSIDADE', 'AGUARDANDO_GESTOR'].includes(i.estado) && !i.material_id;
async function trocarCentroDe(itens, outrosDoPedido, aoConcluir, efeito = 'O item passa para o Gerente (ou Gestor) do novo centro, na mesma etapa, mesmo que seja outra pessoa; quem pediu é avisado.') {
  const atuais = new Set(itens.map((i) => i.centro_id));
  const opcoes = (await opcoesCentros(undefined, { compras: true })).filter((c) => !(atuais.size === 1 && atuais.has(c.valor)));
  return formulario({
    titulo: itens.length === 1 ? `Trocar centro de custo de ${itens[0].nome}` : `Trocar centro de custo de ${itens.length} itens`,
    descricao: `De ${[...new Set(itens.map((i) => i.centro_nome))].join(', ')}. ${efeito}`,
    campos: [
      { nome: 'centro_id', rotulo: 'Novo centro de custo', tipo: 'select', opcoes, obrigatorio: true, largo: true },
      ...(outrosDoPedido.length ? [{ nome: 'pedido_todo', tipo: 'checkbox', largo: true,
        rotulo: `Trocar também os outros ${outrosDoPedido.length} ${outrosDoPedido.length === 1 ? 'item' : 'itens'} deste pedido que estão com você (${outrosDoPedido.map((x) => x.nome).join(', ')})` }] : []),
    ],
    valores: { pedido_todo: true },
    pedirMotivo: 'Motivo da troca',
    botao: 'Trocar centro de custo',
    aoEnviar: async (d, opId) => {
      const lista = [...itens, ...(d.pedido_todo ? outrosDoPedido : [])];
      const r = await api('/api/itens/centro', { metodo: 'POST', opId, dados: { itens: lista.map((i) => ({ item_id: i.id, versao: i.versao })), centro_id: d.centro_id, motivo: d.motivo } });
      avisar(`Centro de custo trocado (${r.trocados} ${r.trocados === 1 ? 'item' : 'itens'}).`);
      await aoConcluir();
      return r;
    },
  });
}

// =====================================================================
// Decisão de um lote de itens: aprovar, recusar ou pedir alteração.
// Situação do centro de custo para quem aprova: gasto até agora, teto e saldo do voucher.
// valor: o que esta decisão vai somar (para avisar se passa do teto ou do saldo).
function situacaoCentro(saldo, valor = 0) {
  if (!saldo) return '';
  const partes = [];
  let alerta = '';
  if (saldo.voucher) {
    partes.push(`voucher: saldo ${moeda(saldo.voucher.saldo)}`);
    if (valor > 0 && valor > Number(saldo.voucher.saldo) + 0.009) alerta = `passa do saldo do voucher em ${moeda(valor - Number(saldo.voucher.saldo))}`;
  }
  if (saldo.teto != null) {
    partes.push(`teto: ${moeda(saldo.realizado)} de ${moeda(saldo.teto)}`);
    if (!alerta && saldo.realizado + valor > saldo.teto + 0.009) alerta = `passa do teto de gastos em ${moeda(saldo.realizado + valor - saldo.teto)}`;
  }
  if (!partes.length) partes.push(`gasto até agora: ${moeda(saldo.realizado)}`);
  return h`<span class="sub">${partes.join(' · ')}</span>${alerta ? h`<span class="sub texto-perigo">Esta compra ${alerta}.</span>` : ''}`;
}

function decidirItens(itens, resultado, aoConcluir, saldos = {}) {
  const temComercial = itens.some((i) => COMERCIAL.includes(i.estado));
  const titulos = { APROVADO: 'Aprovar', RECUSADO: 'Recusar' };
  // Valor de cada item: na aprovação comercial, a proposta escolhida; na de necessidade, o estimado
  // por quem pediu (unitário × quantidade + frete). Sem valor informado, conta zero e avisa.
  const cotado = (i) => COMERCIAL.includes(i.estado) && i.cotacao_total != null;
  const valorItem = (i) => (cotado(i) ? Number(i.cotacao_total)
    : Number(i.preco_estimado || 0) * Number(i.quantidade || 0) + Number(i.frete || 0));
  const total = itens.reduce((s, i) => s + valorItem(i), 0);
  const semValor = itens.filter((i) => !(valorItem(i) > 0)).length;
  // Por centro: o que esta decisão soma a cada um (para comparar com o teto e o voucher).
  const porCentro = new Map();
  itens.forEach((i) => porCentro.set(i.centro_id, { nome: i.centro_nome, valor: (porCentro.get(i.centro_id)?.valor || 0) + valorItem(i) }));
  const blocoSaldos = [...porCentro].filter(([cid]) => saldos[cid]).map(([cid, x]) => h`<li><strong>${x.nome}</strong>: ${situacaoCentro(saldos[cid], resultado === 'APROVADO' ? x.valor : 0)}</li>`);
  const campos = [
    { tipo: 'html', largo: true, html: h`<div class="tabela-caixa"><table class="itens-decisao"><thead><tr><th>Item</th><th class="num">Qtd.</th><th class="num">Valor</th></tr></thead><tbody>
      ${itens.map((i) => h`<tr>
        <td data-rotulo="Item"><strong>${i.nome}</strong><span class="sub">${[i.centro_nome, i.solicitante_nome].filter(Boolean).join(' · ')}</span>${i.pedido_codigo ? codigoPequeno(i.pedido_codigo) : ''}${avisoReaprovacao(i)}</td>
        <td data-rotulo="Qtd." class="num">${num(i.quantidade)} ${i.unidade}</td>
        <td data-rotulo="Valor" class="num">${valorItem(i) > 0
          ? h`<strong>${moeda(valorItem(i))}</strong><span class="sub">${cotado(i) ? `cotado${i.cotacao_fornecedor ? ` · ${i.cotacao_fornecedor}` : ''}` : 'estimado'}</span>`
          : h`<span class="sub">sem valor informado</span>`}</td>
      </tr>`)}</tbody></table></div>` },
    { tipo: 'html', largo: true, html: h`<div class="total-decisao"><span>Valor total${itens.length > 1 ? ` dos ${itens.length} itens` : ''}</span><strong>${moeda(total)}</strong>
      ${semValor ? h`<small>${semValor} ${semValor === 1 ? 'item está' : 'itens estão'} sem valor informado e não ${semValor === 1 ? 'entra' : 'entram'} no total.</small>` : ''}</div>` },
    ...(blocoSaldos.length ? [{ tipo: 'html', largo: true, html: h`<div class="nota"><strong>Situação do centro de custo</strong><ul class="lista-simples">${blocoSaldos}</ul></div>` }] : []),
  ];
  // Recusar (15/12/2026): quem recusa escolhe para onde o item volta, com observação. Suprimentos só na
  // aprovação da cotação; na necessidade, o item volta para o solicitante.
  if (resultado === 'RECUSADO') {
    const mistura = temComercial && itens.some((i) => !COMERCIAL.includes(i.estado));
    campos.push({ nome: 'destino', rotulo: 'Devolver para', tipo: 'select', obrigatorio: true, largo: true,
      opcoes: [
        { valor: 'SOLICITANTE', rotulo: 'Solicitante (corrige e reenvia)' },
        ...(temComercial ? [{ valor: 'SUPRIMENTOS', rotulo: mistura ? 'Suprimentos (refaz a cotação; itens da necessidade voltam ao solicitante)' : 'Suprimentos (refaz a cotação)' }] : []),
        { valor: 'ENCERRAR', rotulo: 'Encerrar o item (recusa definitiva)' },
      ] });
  }
  campos.push({ nome: 'motivo', rotulo: resultado === 'APROVADO' ? 'Comentário (opcional)' : 'Observação', tipo: 'textarea', obrigatorio: resultado !== 'APROVADO', max: 500 });
  return formulario({
    titulo: `${titulos[resultado]} ${itens.length === 1 ? 'item' : `${itens.length} itens`}`,
    campos,
    botao: titulos[resultado],
    perigo: resultado === 'RECUSADO',
    aoEnviar: async (d, opId) => {
      // Devolver é a decisão "alteração" com destino; Encerrar é a recusa definitiva.
      const devolve = resultado === 'RECUSADO' && d.destino !== 'ENCERRAR';
      const r = await api('/api/itens/decisoes', {
        metodo: 'POST', opId,
        dados: { decisoes: itens.map((i) => ({ item_id: i.id, versao: i.versao, resultado: devolve ? 'ALTERACAO' : resultado, motivo: d.motivo, destino: devolve ? d.destino : undefined })) },
      });
      avisar(`${r.decididos} ${r.decididos === 1 ? 'item decidido' : 'itens decididos'}.`);
      await aoConcluir();
      return r;
    },
  });
}

// Reembolsos esperando a decisão de quem está logado (Minhas › Aprovações › Reembolsos).
const tabelaReembolsosPendentes = (linhas, filtrando) => (linhas.length ? tabela({
  linhas,
  colunas: [
    { titulo: 'Reembolso', ordem: (r) => r.id, valor: (r) => h`<button class="link forte" data-acao="reeVer" data-id="${r.id}">${r.centro_nome}</button>${codigoPequeno(r.codigo)}` },
    { titulo: 'Favorecido', ordem: (r) => r.favorecido_nome, valor: (r) => h`${r.favorecido_nome}<span class="sub">Solicitado por ${r.solicitante_nome}</span>` },
    { titulo: 'Origem', valor: (r) => ORIGENS_REEMBOLSO.find(([k]) => k === origemReembolso(r))?.[1] || '' },
    { titulo: 'Total', classe: 'num', ordem: (r) => Number(r.total), valor: (r) => h`<strong>${moeda(r.total)}</strong>` },
    { titulo: 'Pedido em', ordem: (r) => r.criado_em, valor: (r) => h`${dataCurta(r.criado_em)}<span class="sub">${desde(r.criado_em)}</span>` },
    { titulo: '', valor: (r) => acoes([{ acao: 'reeDecidir', id: `${r.id}:APROVADO`, rotulo: 'Aprovar', principal: true }],
      [{ acao: 'reeVer', id: r.id, rotulo: 'Ver despesas e comprovantes' }, { acao: 'reeDecidir', id: `${r.id}:RECUSADO`, rotulo: 'Recusar', perigo: true }]) },
  ],
}) : h`<div class="bloco vazio-grande">${filtrando ? 'Nenhum reembolso com esses filtros.' : h`<strong>Nenhum reembolso esperando por você.</strong><p>Reembolsos dos centros de custo em que você é Gerente (ou Diretor, quando o Gerente pediu) aparecem aqui.</p>`}</div>`);

const tabelaReembolsosDecididos = (linhas, filtrando) => tabela({
  linhas,
  vazio: filtrando ? 'Nenhuma decisão com esses filtros.' : 'Você ainda não decidiu nenhum reembolso.',
  colunas: [
    { titulo: 'Quando', ordem: (r) => r.data, valor: (r) => h`<span class="nowrap">${dataHora(r.data)}</span>` },
    { titulo: 'Reembolso', valor: (r) => h`<button class="link forte" data-acao="reeVer" data-id="${r.id}">${r.favorecido_nome} · ${r.centro_nome}</button>${codigoPequeno(r.codigo)}` },
    { titulo: 'Decisão', valor: (r) => h`<strong>${r.decisao === 'APROVADO' ? 'aprovado' : 'recusado'}</strong>${r.motivo ? h`<span class="sub">${r.motivo}</span>` : ''}` },
    { titulo: 'Total', classe: 'num', ordem: (r) => Number(r.total), valor: (r) => moeda(r.total) },
    { titulo: 'Agora', valor: (r) => h`<span class="selo ${r.estado === 'PAGO' ? '' : 'info'}">${SIT_REEMBOLSO[r.estado]}</span>` },
  ],
});

// Substituto nas férias: quem aprova por você num período (ou, para o ADM, por qualquer pessoa).
async function abrirSubstitutos() {
  const [lista, pessoas] = await Promise.all([api('/api/substitutos'), opcoesPessoas()]);
  const adm = estado.usuario?.adm;
  const dlg = painel({
    titulo: 'Substituto nas férias',
    descricao: 'Durante o período, o substituto também aprova compras, listas previstas e reembolsos que esperam você. Os dois recebem os avisos, e a decisão fica registrada como "substituto de".',
    corpo: h`<div class="acoes"><button type="button" class="btn btn-principal btn-pequeno" data-novo>Cadastrar substituto</button></div>
      ${tabela({ linhas: lista, vazio: 'Nenhum substituto cadastrado.', classeLinha: (d) => (d.ativo ? '' : 'inativo'), colunas: [
        { titulo: 'Quem sai', valor: (d) => d.titular_nome },
        { titulo: 'Quem aprova no lugar', valor: (d) => d.substituto_nome },
        { titulo: 'Período', valor: (d) => h`${dataBR(d.inicio)} a ${dataBR(d.fim)}${d.vigente ? h` <span class="selo">Valendo hoje</span>` : !d.ativo ? h` <span class="selo off">Encerrado</span>` : ''}${d.motivo ? h`<span class="sub">${d.motivo}</span>` : ''}` },
        { titulo: '', valor: (d) => (d.ativo && (adm || d.usuario_id === estado.usuario?.id) ? h`<button type="button" class="btn btn-pequeno btn-perigo" data-encerrar="${d.id}">Encerrar</button>` : '') },
      ] })}`,
  });
  const reabrir = () => { dlg.close(); return abrirSubstitutos(); };
  dlg.querySelector('[data-novo]').addEventListener('click', () => formulario({
    titulo: 'Cadastrar substituto',
    campos: [
      ...(adm ? [{ nome: 'usuario_id', rotulo: 'Quem sai (titular)', tipo: 'select', opcoes: pessoas, vazio: 'Eu mesmo', largo: true }] : []),
      { nome: 'substituto_id', rotulo: 'Quem aprova no lugar', tipo: 'select', opcoes: pessoas.filter((x) => String(x.valor) !== String(estado.usuario?.id)), obrigatorio: true, largo: true },
      { nome: 'inicio', rotulo: 'De', tipo: 'data', obrigatorio: true }, { nome: 'fim', rotulo: 'Até', tipo: 'data', obrigatorio: true },
      { nome: 'motivo', rotulo: 'Motivo (opcional)', max: 300, largo: true, placeholder: 'Ex.: férias' },
    ],
    valores: { inicio: hojeISO() },
    botao: 'Cadastrar',
    aoEnviar: async (d, opId) => { const r = await api('/api/substitutos', { metodo: 'POST', opId, dados: d }); avisar('Substituto cadastrado. Ele foi avisado.'); reabrir(); return r; },
  }));
  dlg.querySelectorAll('[data-encerrar]').forEach((b) => b.addEventListener('click', () => confirmar({
    titulo: 'Encerrar substituição', descricao: 'A partir de agora, só o titular aprova.', botao: 'Encerrar', perigo: true,
    aoEnviar: async (_m, opId) => { const r = await api(`/api/substitutos/${b.dataset.encerrar}/encerrar`, { metodo: 'POST', opId, dados: {} }); avisar('Substituição encerrada.'); reabrir(); return r; },
  })));
}

export const aprovacoes = {
  titulo: 'Aprovações',
  entidades: ['pedido', 'fechamento', 'reembolso', 'fin', 'eng_horas', 'rh_pedido', 'rh_folha', 'calendario_mudanca'],
  async montar(el, params) {
    el.classList?.add('central-aprovacoes');
    // Central única: compras, reembolsos, horas nos projetos, folgas e férias, folha do mês e, para o
    // Financeiro, alçadas de pagamentos. As abas de fora (horas, RH, folha, pagamentos) montam a tela delas aqui dentro.
    const vePagamentos = pode('financeiro');
    const EMBUTIDAS = ['pagamentos', 'horas', 'rh', 'folha', 'calendario'];
    const pedido = params?.get('tipo');
    let tipo = pedido === 'pagamentos' ? (vePagamentos ? 'pagamentos' : 'compras') : ['reembolsos', 'horas', 'rh', 'folha', 'calendario'].includes(pedido) ? pedido : 'compras';
    let visaoPagamentos = null;
    let geracao = 0;
    let modo = params?.get('modo') === 'decididos' ? 'decididos' : 'pendentes';
    let dados = { itens: [], fechamentos: [], mudancas: [], decididos: [], reembolsos: [], reembolsos_decididos: [] };
    const [fCompras, fReembolsos] = await Promise.all([
      criarFiltros({ busca: 'Pedido, item, solicitante ou centro de custo', extras: [
        { nome: 'situacao', rotulo: 'Situação', todos: 'Todas as etapas', opcoes: [['NECESSIDADE', 'Aprovação da necessidade'], ['COMERCIAL', 'Aprovação comercial (cotação)'], ['LISTA', 'Lista prevista do projeto']] },
        { nome: 'origem', rotulo: 'Origem', opcoes: ORIGENS_ITEM, todos: 'Todas' },
      ] }),
      filtrosReembolso(),
    ]);
    const filtros = () => (tipo === 'compras' ? fCompras : fReembolsos);
    // Como cada filtro lê cada tipo de linha.
    const etapaDe = (e) => (String(e).startsWith('COMERCIAL') || COMERCIAL.includes(e) ? 'COMERCIAL' : 'NECESSIDADE');
    const lerItem = {
      texto: (i) => `${i.nome} ${i.pedido_codigo} ${i.solicitante_nome} ${i.centro_codigo || ''} ${i.centro_nome} ${i.categoria || ''}`,
      centro: (i) => i.centro_id, data: (i) => i.aguardando_desde, situacao: (i) => etapaDe(i.estado), origem: origemItem,
    };
    const lerDecidido = { ...lerItem, data: (d) => d.data, situacao: (d) => etapaDe(d.etapa) };
    const lerFech = {
      texto: (f) => `${f.codigo} ${f.projeto_nome} ${f.enviado_por_nome || ''}`, centro: (f) => f.centro_id, data: (f) => f.aguardando_desde,
      situacao: () => 'LISTA', origem: () => 'PLANILHA',
    };
    const lerReeDecidido = { ...leituraReembolso, data: (r) => r.data };
    // Compra já feita cuja quantidade Suprimentos mudou acima do aprovado.
    const lerMudanca = {
      texto: (x) => `${x.nome} ${x.pedido_codigo} ${x.fornecedor} ${x.mudanca.pedido_por_nome} ${x.centro_codigo || ''} ${x.centro_nome}`,
      centro: (x) => x.centro_id, data: (x) => x.mudanca.em, situacao: () => 'COMERCIAL', origem: () => '',
    };
    const nCompras = () => dados.itens.length + dados.fechamentos.length + (dados.mudancas || []).length;
    el.innerHTML = h`${cabecalho('Aprovações', 'Decisões pendentes dos seus centros e das suas atribuições.',
      h`<button class="btn" data-acao="substitutos">Substituto nas férias</button>`)}
      <div data-abas></div><div class="segmentos" data-modo></div><details class="filtros-aprovacoes" data-painel-filtros><summary>Filtros <span data-filtros-ativos></span></summary><div data-filtros></div></details><div data-corpo></div>`.toString();
    // Cada aba monta o seu filtro numa caixa nova: na mesma caixa, os campos de uma aba (Situação,
    // Origem) continuavam ligados ao filtro da outra e escondiam itens sem mostrar o motivo.
    const montarFiltros = () => {
      if (EMBUTIDAS.includes(tipo)) return;
      let caixa = el.querySelector('[data-filtros]');
      if (caixa.replaceWith) {
        const nova = caixa.cloneNode(false);
        caixa.replaceWith(nova);
        caixa = nova;
      }
      filtros().montar(caixa, desenhar);
    };
    const desenhar = async () => {
      const rodada = ++geracao;
      const listaAbas = [
        ['compras', 'Compras', nCompras()],
        ['reembolsos', 'Reembolsos', dados.reembolsos.length],
        ['horas', 'Horas', estado.pendencias?.horas_aprovar || 0],
        ['rh', 'Folgas e férias', estado.pendencias?.rh_aprovar || 0],
        ['folha', 'Folha do mês', estado.pendencias?.folha_aprovar || 0],
        // Calendário (17/12/2026): feriados e eventos pedidos pelo ADM ou pelo RH, para o Diretor da Diretoria.
        ['calendario', 'Calendário', estado.pendencias?.calendario_aprovar || 0],
        ...(vePagamentos ? [['pagamentos', 'Pagamentos']] : []),
      ];
      el.querySelector('[data-abas]').innerHTML = h`<label class="aprovacoes-seletor">Tipo de aprovação<select data-tipo-aprovacao>${listaAbas.map(([valor, rotulo, n]) => h`<option value="${valor}" ${valor === tipo ? 'selected' : ''}>${rotulo}${n ? ` (${n})` : ''}</option>`)}</select></label>${abas(listaAbas, tipo)}`.toString();
      const embutida = EMBUTIDAS.includes(tipo);
      el.querySelector('[data-modo]').hidden = false;
      el.querySelector('[data-painel-filtros]').hidden = embutida;
      el.querySelector('[data-filtros-ativos]').textContent = filtros().ativo() ? '(ativos)' : '';
      const nPend = { compras:nCompras(),reembolsos:dados.reembolsos.length,horas:estado.pendencias?.horas_aprovar,rh:estado.pendencias?.rh_aprovar,folha:estado.pendencias?.folha_aprovar,calendario:estado.pendencias?.calendario_aprovar }[tipo] || 0;
      el.querySelector('[data-modo]').innerHTML = h`<div role="group" aria-label="Situação">
        <button type="button" class="segmento" data-acao="modo" data-id="pendentes" aria-pressed="${String(modo === 'pendentes')}">Para aprovar${nPend ? h` <span class="cont">${nPend}</span>` : ''}</button>
        <button type="button" class="segmento" data-acao="modo" data-id="decididos" aria-pressed="${String(modo === 'decididos')}">Já decidi</button></div>`.toString();
      if (embutida) {
        const corpo = el.querySelector('[data-corpo]');
        if (modo === 'decididos') {
          visaoPagamentos = null;
          corpo.innerHTML = '<p class="carregando">Carregando decisões…</p>';
          const { historicoAprovacoes } = await import('./aprovacoes-historico.js');
          const html = await historicoAprovacoes(tipo);
          if (rodada === geracao) { corpo.innerHTML = html.toString();visaoPagamentos = { recarregar: desenhar }; }
          return;
        }
        corpo.innerHTML = tipo === 'pagamentos' ? '<div data-aprovacoes-embutida data-aprovacoes-pagamentos></div>' : '<div data-aprovacoes-embutida></div>';
        const alvo = corpo.querySelector('[data-aprovacoes-embutida]');
        // Os botões e abas da tela embutida pertencem apenas a ela.
        alvo.addEventListener('click', (ev) => ev.stopPropagation());
        let handle;
        if (tipo === 'pagamentos') {
          const { finAprovacoes } = await import('./fin-config.js');
          handle = await finAprovacoes.montar(alvo, params, { embutido: true });
        } else if (tipo === 'horas') {
          const { aprovarHoras } = await import('./engenharia.js');
          handle = await aprovarHoras(alvo);
        } else if (tipo === 'rh') {
          const { aprovarPedidosRh } = await import('./rh.js');
          handle = await aprovarPedidosRh(alvo);
        } else if (tipo === 'calendario') {
          const { aprovarCalendario } = await import('./calendario-edicao.js');
          handle = await aprovarCalendario(alvo);
        } else {
          const { aprovarFolha } = await import('./rh.js');
          handle = await aprovarFolha(alvo);
        }
        if (rodada === geracao) visaoPagamentos = handle;
        return;
      }
      visaoPagamentos = null;
      const corpo = el.querySelector('[data-corpo]');
      const f = filtros();
      if (tipo === 'reembolsos') {
        corpo.innerHTML = (modo === 'pendentes' ? tabelaReembolsosPendentes(dados.reembolsos.filter((r) => f.passa(r, leituraReembolso)), f.ativo())
          : tabelaReembolsosDecididos(dados.reembolsos_decididos.filter((r) => f.passa(r, lerReeDecidido)), f.ativo())).toString();
        return;
      }
      if (modo === 'decididos') {
        corpo.innerHTML = tabela({
          linhas: dados.decididos.filter((d) => f.passa(d, lerDecidido)),
          vazio: f.ativo() ? 'Nenhuma decisão com esses filtros.' : 'Seu histórico de decisões está vazio.',
          colunas: [
            { titulo: 'Quando', valor: (d) => h`<span class="nowrap">${dataHora(d.data)}</span>` },
            { titulo: 'Item', valor: (d) => h`<a href="#" data-item="${d.entidade_id}">${d.nome}</a><span class="sub"><a href="#/pedido?id=${d.pedido_id}">${d.pedido_codigo}</a></span>` },
            { titulo: 'Etapa', valor: (d) => NOME_ETAPA[d.etapa] || d.etapa },
            { titulo: 'Decisão', valor: (d) => h`<strong>${rotuloResultado(d)}</strong>${d.motivo ? h`<span class="sub">${d.motivo}</span>` : ''}` },
            { titulo: 'Agora', valor: (d) => selo(ESTADOS_ITEM, d.estado) },
          ],
        }).toString();
        return;
      }
      const fechamentos = dados.fechamentos.filter((x) => f.passa(x, lerFech));
      const itensVisiveis = dados.itens.filter((i) => f.passa(i, lerItem));
      const fech = fechamentos.length ? h`<section class="bloco"><h2>Listas previstas para aprovar</h2>${tabela({
        linhas: fechamentos,
        colunas: [
          { titulo: 'Projeto', valor: (f) => h`<a href="#/projeto?id=${f.centro_id}" class="forte">${f.projeto_nome}</a><span class="sub">Revisão V${String(f.revisao).padStart(2, '0')} · enviada por ${f.enviado_por_nome || '—'} ${desde(f.aguardando_desde)}</span>` },
          { titulo: 'Itens', classe: 'num', valor: (f) => String(f.itens) },
          { titulo: 'Total', classe: 'num', valor: (f) => h`<strong>${moeda(f.total)}</strong>` },
          { titulo: '', valor: (f) => acoes([{ acao: 'verFech', id: f.id, rotulo: 'Ver itens' }, { acao: 'aprovarFech', id: f.id, rotulo: 'Aprovar', principal: true }], [{ acao: 'recusarFech', id: f.id, rotulo: 'Recusar', perigo: true }]) },
        ],
      })}</section>` : '';
      const mudancas = (dados.mudancas || []).filter((x) => f.passa(x, lerMudanca));
      const mud = mudancas.length ? h`<section class="bloco"><h2>Quantidade mudada depois da compra</h2>
        <p class="sub">Suprimentos mudou a quantidade de uma compra já feita e o novo total passou do aprovado. Até a sua decisão, a compra segue como estava e o Financeiro não paga.</p>${tabela({
        linhas: mudancas,
        colunas: [
          { titulo: 'Item', valor: (x) => h`<strong>${x.nome}</strong><span class="sub">${x.fornecedor} · ${x.centro_nome}</span>${codigoPequeno(x.pedido_codigo, `#/pedido?id=${x.pedido_id}`)}` },
          { titulo: 'Mudança', valor: (x) => h`${num(x.mudanca.quantidade_antes)} → <strong>${num(x.mudanca.quantidade)}</strong> ${x.unidade}<span class="sub">total ${moeda(x.mudanca.valor_antes)} → ${moeda(x.mudanca.total)}</span><span class="sub">aprovado ${moeda(x.mudanca.referencia)}</span>` },
          { titulo: 'Pedida por', valor: (x) => h`${x.mudanca.pedido_por_nome}<span class="sub">${x.mudanca.motivo}</span><span class="sub">${desde(x.mudanca.em)}</span>` },
          { titulo: 'Etapa', valor: (x) => h`<strong>${x.etapa}</strong>` },
          { titulo: '', valor: (x) => acoes([{ acao: 'mudAprovar', id: x.id, rotulo: 'Aprovar', principal: true }], [{ acao: 'mudRecusar', id: x.id, rotulo: 'Recusar', perigo: true }]) },
        ],
      })}</section>` : '';
      const itens = itensVisiveis.length ? h`<section>
        <div class="barra-lote"><strong data-n>Nenhum item marcado</strong>
          <button class="btn btn-principal btn-pequeno" data-acao="lote" data-id="APROVADO">Aprovar marcados</button>
          <button class="btn btn-pequeno btn-perigo" data-acao="lote" data-id="RECUSADO">Recusar</button>
          <button class="btn btn-pequeno" data-acao="centroLote">Trocar centro de custo</button></div>
        ${tabela({
          linhas: itensVisiveis,
          selecionar: {},
          colunas: [
            { titulo: 'Item', valor: (i) => h`${nomeItem(i)}<span class="sub">${num(i.quantidade)} ${i.unidade} · ${i.categoria}</span>${i.motivo_acima ? h`<span class="sub texto-alerta">${i.motivo_acima}</span>` : ''}${avisoReaprovacao(i)}` },
            { titulo: 'Pedido', ordem: (i) => i.pedido_codigo, valor: (i) => h`<span class="forte">${i.solicitante_nome}</span><span class="sub">${i.centro_nome}</span>${situacaoCentro(dados.saldos?.[i.centro_id], COMERCIAL.includes(i.estado) ? Number(i.cotacao_total || 0) : 0)}${codigoPequeno(i.pedido_codigo, `#/pedido?id=${i.pedido_id}`)}` },
            { titulo: 'Etapa', ordem: (i) => i.estado, valor: (i) => h`<strong>${ETAPA[i.estado]}</strong> ${tipoSelo(i.tipo)}<span class="sub">${desde(i.aguardando_desde)}</span>` },
            { titulo: 'Valor', classe: 'num', ordem: (i) => Number(COMERCIAL.includes(i.estado) ? i.cotacao_total : i.preco_estimado * i.quantidade), valor: (i) => (COMERCIAL.includes(i.estado)
              ? h`<strong>${moeda(i.cotacao_total)}</strong><span class="sub">${i.cotacao_fornecedor || ''}${i.cotacao_prazo != null ? ` · ${i.cotacao_prazo} dias` : ''}</span>`
              : h`${Number(i.preco_estimado) ? moeda(i.preco_estimado * i.quantidade) : '—'}<span class="sub">estimado</span>`) },
            { titulo: '', valor: (i) => acoes(
              [{ acao: 'um', id: `${i.id}:APROVADO`, rotulo: 'Aprovar', principal: true }],
              [{ acao: 'um', id: `${i.id}:RECUSADO`, rotulo: 'Recusar', perigo: true },
                trocaCentro(i) && { acao: 'centro', id: i.id, rotulo: 'Trocar centro de custo' },
                { acao: 'detalhe', id: i.id, rotulo: 'Detalhes' }],
            ) },
          ],
        })}</section>` : '';
      corpo.innerHTML = (fech || mud || itens ? h`${fech}${mud}${itens}` : f.ativo() ? h`<div class="bloco vazio-grande">Nenhuma aprovação com esses filtros.</div>`
        : h`<div class="bloco vazio-grande"><strong>Nada esperando por você.</strong><p>Quando um pedido ou uma lista precisar da sua decisão, ele aparece aqui e você recebe um aviso.</p></div>`).toString();
    };
    const carregar = async () => {
      if (EMBUTIDAS.includes(tipo) && visaoPagamentos) return visaoPagamentos.recarregar();
      dados = await api('/api/aprovacoes');
      await desenhar();
    };
    montarFiltros();
    el.addEventListener('change', () => {
      const n = selecionados(el).length;
      el.querySelector('.barra-lote')?.classList?.toggle('tem-selecao', n > 0);
      const alvo = el.querySelector('[data-n]');
      if (alvo) alvo.textContent = n ? `${n} ${n === 1 ? 'item marcado' : 'itens marcados'}` : 'Nenhum item marcado';
    });
    ligarDetalhe(el);
    const fechDe = (id) => dados.fechamentos.find((f) => String(f.id) === id);
    const decidirFech = (f, resultado) => formulario({
      titulo: `${resultado === 'APROVADO' ? 'Aprovar' : 'Recusar'} lista prevista de ${f.projeto_nome}`,
      descricao: `Revisão V${String(f.revisao).padStart(2, '0')} · ${f.itens} itens · ${moeda(f.total)}`,
      campos: [{ nome: 'motivo', rotulo: resultado === 'APROVADO' ? 'Comentário (opcional)' : 'Motivo', tipo: 'textarea', obrigatorio: resultado !== 'APROVADO', max: 500 }],
      botao: resultado === 'APROVADO' ? 'Aprovar' : 'Recusar',
      perigo: resultado !== 'APROVADO',
      aoEnviar: async (d, opId) => {
        const r = await api(`/api/fechamentos/${f.id}/decisao`, { metodo: 'POST', opId, dados: { resultado, motivo: d.motivo, versao: f.versao } });
        avisar('Decisão registrada.');
        await carregar();
        document.dispatchEvent(new Event('pendencias'));
        return r;
      },
    });
    const decidirMudanca = (x, resultado) => formulario({
      titulo: `${resultado === 'APROVADO' ? 'Aprovar' : 'Recusar'} nova quantidade de ${x.nome}`,
      descricao: `${num(x.mudanca.quantidade_antes)} → ${num(x.mudanca.quantidade)} ${x.unidade}; total ${moeda(x.mudanca.valor_antes)} → ${moeda(x.mudanca.total)} (aprovado ${moeda(x.mudanca.referencia)}). ${resultado === 'APROVADO'
        ? 'Aprovada, a compra passa para a nova quantidade e o novo valor, e o Financeiro já pode pagar.' : 'Recusada, a compra continua como estava e Suprimentos é avisado.'}`,
      campos: [{ nome: 'motivo', rotulo: resultado === 'APROVADO' ? 'Comentário (opcional)' : 'Motivo', tipo: 'textarea', obrigatorio: resultado !== 'APROVADO', max: 500 }],
      botao: resultado === 'APROVADO' ? 'Aprovar' : 'Recusar',
      perigo: resultado !== 'APROVADO',
      aoEnviar: async (d, opId) => {
        const r = await api(`/api/compras/${x.id}/quantidade-decisao`, { metodo: 'POST', opId, dados: { resultado, motivo: d.motivo, versao: x.versao } });
        avisar('Decisão registrada.');
        await carregar();
        document.dispatchEvent(new Event('pendencias'));
        return r;
      },
    });
    const trocarTipo = async (a) => { tipo = a; montarFiltros(); await desenhar(); };
    el.addEventListener('change', (ev) => {
      if (ev.target.matches('[data-tipo-aprovacao]')) trocarTipo(ev.target.value).catch((e) => avisar(e.message, 'erro'));
    });
    aoClicar(el, {
      aba: trocarTipo,
      modo: (m) => { modo = m; desenhar(); },
      mudAprovar: (id) => decidirMudanca(dados.mudancas.find((x) => String(x.id) === id), 'APROVADO'),
      mudRecusar: (id) => decidirMudanca(dados.mudancas.find((x) => String(x.id) === id), 'RECUSADO'),
      substitutos: () => abrirSubstitutos(),
      reeVer: (id) => abrirReembolso(id, carregar),
      reeDecidir: (v) => {
        const [id, resultado] = v.split(':');
        return decidirReembolso(dados.reembolsos.find((r) => String(r.id) === id), resultado, carregar);
      },
      um: (v) => {
        const [id, resultado] = v.split(':');
        return decidirItens([dados.itens.find((i) => String(i.id) === id)], resultado, carregar, dados.saldos);
      },
      lote: (resultado) => {
        const ids = selecionados(el);
        if (!ids.length) return avisar('Marque os itens primeiro.', 'erro');
        return decidirItens(dados.itens.filter((i) => ids.includes(String(i.id))), resultado, carregar, dados.saldos);
      },
      detalhe: (id) => detalheItem(id),
      centro: (id) => {
        const i = dados.itens.find((x) => String(x.id) === id);
        // Outros itens do mesmo pedido que também estão com você: dá para trocar o pedido inteiro.
        const doPedido = dados.itens.filter((x) => x.pedido_id === i.pedido_id && x.id !== i.id && trocaCentro(x));
        return trocarCentroDe([i], doPedido, carregar);
      },
      centroLote: () => {
        const ids = selecionados(el);
        if (!ids.length) return avisar('Marque os itens primeiro.', 'erro');
        const marcados = dados.itens.filter((i) => ids.includes(String(i.id)));
        const fora = marcados.filter((i) => !trocaCentro(i));
        if (fora.length) return avisar(`Não dá para trocar o centro de: ${fora.map((i) => i.nome).join(', ')} (item da lista de materiais ou já com o Diretor).`, 'erro');
        return trocarCentroDe(marcados, [], carregar);
      },
      verFech: async (id) => (await import('./materiais.js')).verFechamento(id),
      aprovarFech: (id) => decidirFech(fechDe(id), 'APROVADO'),
      recusarFech: (id) => decidirFech(fechDe(id), 'RECUSADO'),
    });
    await carregar();
    return { recarregar: carregar };
  },
};

// =====================================================================
export const minhas = {
  titulo: 'Minhas solicitações',
  entidades: ['pedido', 'reembolso', 'pagamento', 'manutencao', 'rh_pedido'],
  async montar(el, params) {
    // Abas: Compras (pedidos), Reembolsos, Manutenção, Férias e folgas (decisão de 09/12/2026: manutenção e
    // pedidos ao RH também são solicitações) e Ajustes de ponto (15/12/2026, saiu do Banco de Horas).
    // Os endereços antigos (Minhas › Manutenção, Meu RH › Pedidos) levam para cá.
    const TIPOS = ['compras', 'reembolsos', 'manutencao', 'ferias', 'ponto'];
    let tipo = params?.get('id') ? 'reembolsos' : TIPOS.includes(params?.get('tipo')) ? params.get('tipo') : 'compras';
    let dados = [];
    let f = 'andamento';
    let telaRee = null;
    let telaMan = null;
    let telaFer = null;
    let telaPonto = null;
    const filtros = await criarFiltros({ busca: 'Pedido ou centro de custo', extras: [
      { nome: 'situacao', rotulo: 'Situação', opcoes: Object.entries(GRUPOS_PEDIDO), todos: 'Todas' },
    ] });
    el.innerHTML = h`${cabecalho('Minhas solicitações', 'Seus pedidos de compra e seus reembolsos, com a situação de cada um.',
      h`<button class="btn" data-acao="fluxo">Fluxo de compra</button>${estado.papeis?.pede_reembolso ? h`<a class="btn" href="#/reembolso">Solicitar reembolso</a>` : ''}<button class="btn" data-acao="manutencao">Solicitar manutenção</button><button class="btn" data-acao="ferias">Solicitar férias ou folga</button><button class="btn btn-principal" data-acao="solicitar">Solicitar compra</button>`)}<div data-tipo></div><div data-compras><div class="segmentos" data-abas></div><div data-filtros></div><div data-corpo></div></div><div data-reembolsos hidden></div><div data-manutencao hidden></div><div data-ferias hidden></div><div data-ponto hidden></div>`.toString();
    const concluido = (p) => p.cancelado || (p.itens && (p.entregues === p.itens || (p.estados || []).every((e) => ['RECUSADO', 'CANCELADO'].includes(e))));
    // Rascunho salvo: pedido que ainda tem itens não enviados.
    const rascunho = (p) => !p.cancelado && (p.estados || []).includes('RASCUNHO');
    const ler = {
      texto: (p) => `${p.codigo} ${p.centro_codigo || ''} ${p.centro_nome}`, centro: (p) => p.centro_id, data: (p) => p.criado_em, situacao: grupoPedido,
    };
    const desenharTipo = () => {
      el.querySelector('[data-tipo]').innerHTML = abas([['compras', 'Compras'], ['reembolsos', 'Reembolsos', estado.pendencias?.meus_reembolsos],
        ['manutencao', 'Manutenção', estado.pendencias?.om_atendo], ['ferias', 'Férias e folgas'], ['ponto', 'Ajustes de ponto']], tipo).toString();
      el.querySelector('[data-compras]').hidden = tipo !== 'compras';
      el.querySelector('[data-reembolsos]').hidden = tipo !== 'reembolsos';
      el.querySelector('[data-manutencao]').hidden = tipo !== 'manutencao';
      el.querySelector('[data-ferias]').hidden = tipo !== 'ferias';
      el.querySelector('[data-ponto]').hidden = tipo !== 'ponto';
    };
    const segmento = (id, rotulo, n) => h`<button type="button" class="segmento" data-acao="filtro" data-id="${id}" aria-pressed="${String(f === id)}">${rotulo}${n ? h` <span class="cont">${n}</span>` : ''}</button>`;
    const desenhar = () => {
      const rascunhos = dados.filter(rascunho);
      const andamento = dados.filter((p) => !concluido(p) && !rascunho(p));
      const linhas = (f === 'andamento' ? andamento : f === 'rascunhos' ? rascunhos : dados.filter((p) => concluido(p) && !rascunho(p)))
        .filter((p) => filtros.passa(p, ler));
      el.querySelector('[data-abas]').innerHTML = h`<div role="group" aria-label="Situação">${segmento('andamento', 'Em andamento', andamento.length)}${segmento('rascunhos', 'Rascunhos salvos', rascunhos.length)}${segmento('concluidos', 'Concluídos')}</div>`.toString();
      el.querySelector('[data-corpo]').innerHTML = tabela({
        linhas,
        vazio: filtros.ativo() ? 'Nenhum pedido com esses filtros.' : { andamento: 'Nenhum pedido em andamento.', rascunhos: 'Nenhum rascunho salvo. Em "Solicitar", use "Salvar rascunho" para continuar depois.', concluidos: 'Nenhum pedido concluído.' }[f],
        classeLinha: (p) => ((p.estados || []).some((e) => ['CORRECAO_SOLICITACAO', 'RASCUNHO'].includes(e)) ? 'destaque clicavel' : 'clicavel'),
        colunas: [
          { titulo: 'Pedido', ordem: (p) => p.id, valor: (p) => h`<a href="#/pedido?id=${p.id}" class="forte">${tituloPedido(p.primeiro_item, p.itens)}</a><span class="sub">${dataHora(p.criado_em)}</span>${codigoPequeno(p.codigo)}` },
          { titulo: 'Centro de custo', valor: (p) => p.centro_nome },
          { titulo: 'Itens', classe: 'num', valor: (p) => h`${p.itens}${p.compras ? h`<span class="sub">${p.compras} comprados</span>` : ''}` },
          { titulo: 'Situação', valor: (p) => resumoEstados(p) },
          { titulo: 'Data desejada', ordem: (p) => p.data_desejada || '', valor: (p) => dataBR(p.data_desejada) || '—' },
        ],
      }).toString();
    };
    const carregar = async () => { dados = await api('/api/pedidos?escopo=minhas'); desenhar(); };
    el.addEventListener('click', (ev) => {
      const tr = ev.target.closest('tr.clicavel');
      if (tr && !ev.target.closest('a,button,summary,details,input,select,label')) tr.querySelector('a')?.click();
    });
    // Aba Reembolsos: a mesma tela de "Meus reembolsos", montada aqui dentro (carrega na primeira vez).
    const abrirTipo = async () => {
      desenharTipo();
      if (tipo === 'reembolsos' && !telaRee) telaRee = await meusReembolsos.montar(el.querySelector('[data-reembolsos]'), params, { semCabecalho: true });
      if (tipo === 'manutencao' && !telaMan) telaMan = await minhasManutencoes.montar(el.querySelector('[data-manutencao]'), params, { embutida: true });
      if (tipo === 'ferias' && !telaFer) telaFer = await feriasEFolgas(el.querySelector('[data-ferias]'));
      if (tipo === 'ponto' && !telaPonto) telaPonto = await meusAjustesPonto(el.querySelector('[data-ponto]'));
    };
    aoClicar(el.querySelector('[data-tipo]'), { aba: async (a) => { tipo = a; await abrirTipo(); } });
    aoClicar(el.querySelector('[data-compras]'), { filtro: (a) => { f = a; desenhar(); } });
    aoClicar(el.querySelector('.cabecalho'), {
      solicitar: () => escolherSolicitacao(), fluxo: () => abrirFluxoCompra(), manutencao: () => solicitarManutencao(),
      ferias: async () => { if (await solicitarFeriasFolga()) { tipo = 'ferias'; await abrirTipo(); await telaFer?.recarregar?.(); } },
    });
    filtros.montar(el.querySelector('[data-filtros]'), desenhar);
    await carregar();
    await abrirTipo();
    return { recarregar: async () => { await carregar(); await telaRee?.recarregar(); await telaMan?.recarregar?.(); await telaFer?.recarregar?.(); await telaPonto?.recarregar?.(); } };
  },
};

// Solicitar: a tela nova cobre áreas e projetos (itens digitados e da lista de materiais).
function escolherSolicitacao() {
  location.hash = '#/solicitar';
}

// =====================================================================
// Pedido de alteração ou de detalhes feito por Suprimentos na cotação (Cotações › ⋯).
const perguntaDeSuprimentos = (i) => (i.estado === 'CORRECAO_SOLICITACAO' && i.alteracao?.etapa === 'DETALHES_SUPRIMENTOS' ? i.alteracao : null);

async function reenviarItemParaAprovacao(i, recarregar) {
  // Devolvido por Suprimentos: quem pediu responde (e corrige antes, se precisar); o item volta direto para a cotação.
  const pergunta = i.estado !== 'CORRECAO_SOLICITACAO' ? null : (i.alteracao !== undefined ? perguntaDeSuprimentos(i)
    : (await api(`/api/itens/${i.id}`)).decisoes.filter((d) => d.resultado === 'ALTERACAO').at(-1));
  if (pergunta?.etapa === 'DETALHES_SUPRIMENTOS') {
    return formulario({
      titulo: `Responder a Suprimentos: ${i.nome}`,
      descricao: `${pergunta.usuario_nome || 'Suprimentos'} perguntou: ${pergunta.motivo} Se o item precisa mudar, use "Corrigir" antes de responder. Ao enviar, o item volta direto para a cotação, sem nova aprovação da necessidade.`,
      campos: [{ nome: 'motivo', rotulo: 'Resposta para Suprimentos', tipo: 'textarea', obrigatorio: true, max: 500, largo: true }],
      botao: 'Enviar resposta',
      aoEnviar: async (d, opId) => {
        const r = await api(`/api/itens/${i.id}/reenviar`, { metodo: 'POST', opId, dados: { versao: i.versao, motivo: d.motivo } });
        avisar('Resposta enviada. O item voltou para a cotação de Suprimentos.');
        await recarregar();
        return r;
      },
    });
  }
  return confirmar({
    titulo: `Reenviar ${i.nome}`,
    descricao: `O item volta ao início do fluxo como revisão R${String(i.revisao + 1).padStart(2, '0')}. A decisão anterior e as cotações ficam no histórico; a cotação anterior perde a seleção.`,
    motivo: i.estado === 'RECUSADO', botao: 'Reenviar para aprovação',
    aoEnviar: async (m, opId) => {
      const r = await api(`/api/itens/${i.id}/reenviar`, { metodo: 'POST', opId, dados: { versao: i.versao, motivo: m } });
      avisar('Item reenviado para análise.');
      await recarregar();
      return r;
    },
  });
}

export const pedido = {
  titulo: 'Pedido',
  menu: 'minhas',
  entidades: ['pedido', 'compra', 'inspecao'],
  async montar(el, params) {
    const id = params.get('id');
    let p;
    const meu = () => p.solicitante_id === estado.usuario.id;
    // Serviço contratado e ainda não confirmado. Pedido de uma OM: quem confirma é o técnico, na OM.
    const confirmaServico = (i) => ehServico(i) && i.compra_id && ['COMPRADO', 'EM_TRANSPORTE', 'PARCIAL'].includes(i.compra_situacao)
      && !p.manutencao_id && (meu() || estado.usuario.adm);
    const desenhar = () => {
      document.title = `${tituloPedido(p.itens[0]?.nome, p.itens.length)} · Innomaker`;
      const rascunhos = p.itens.filter((i) => i.estado === 'RASCUNHO');
      const total = p.itens.filter((i) => !['RECUSADO', 'CANCELADO'].includes(i.estado))
        .reduce((s, i) => s + Number(i.compra_valor ?? i.cotacao_total ?? i.preco_estimado * i.quantidade), 0);
      el.innerHTML = h`
        ${cabecalho(tituloPedido(p.itens[0]?.nome, p.itens.length), h`${p.centro_nome} · ${p.solicitante_nome} · ${dataHora(p.criado_em)}${p.cancelado ? h` <span class="selo off">Cancelado</span>` : ''}${p.manutencao_id ? h` <a class="selo info" href="#/om?id=${p.manutencao_id}">${p.itens.some(ehServico) ? 'Compra de uma manutenção' : 'Peças de uma manutenção'}</a>` : ''}${codigoPequeno(`Pedido ${p.codigo}`)}`,
          h`${meu() && rascunhos.length ? h`<button class="btn btn-principal" data-acao="enviar">Enviar ${rascunhos.length} ${rascunhos.length === 1 ? 'item' : 'itens'}</button>` : ''}
            ${(meu() || estado.usuario.adm) && !p.cancelado ? h`<a class="btn" href="#/solicitar?pedido=${p.id}">Adicionar itens</a>` : ''}
            ${!p.cancelado && (pode('suprimentos') || (meu() && !p.itens.some((i) => i.compra_id && i.compra_situacao !== 'CANCELADO'))) ? h`<button class="btn btn-perigo" data-acao="cancelarPedido">${estado.usuario.adm ? 'Cancelar pedido (ADM)' : 'Cancelar pedido'}</button>` : ''}`)}
        ${numeros([
          ['Itens', String(p.itens.length)],
          ['Valor', moeda(total), 'comprado, cotado ou estimado'],
          ['Data desejada', dataBR(p.data_desejada) || '—'],
          ['Origem', p.origem === 'PROJETO' ? 'Lista de materiais' : 'Área'],
        ])}
        ${p.observacoes ? h`<p class="nota">${p.observacoes}</p>` : ''}
        ${tabela({
          linhas: p.itens,
          classeLinha: (i) => (['RECUSADO', 'CANCELADO'].includes(i.estado) ? 'inativo' : (i.estado === 'CORRECAO_SOLICITACAO' && meu() ? 'destaque' : '')),
          colunas: [
            { titulo: '#', valor: (i) => String(i.seq) },
            { titulo: 'Item', valor: (i) => h`${nomeItem(i)}<span class="sub">${[i.material_codigo, i.categoria, i.revisao ? `R${String(i.revisao).padStart(2, '0')}` : ''].filter(Boolean).join(' · ')}</span>` },
            { titulo: 'Qtd.', classe: 'num', valor: (i) => `${num(i.quantidade)} ${i.unidade}` },
            { titulo: 'Tipo', valor: (i) => tipoSelo(i.tipo) },
            { titulo: 'Situação', valor: (i) => h`${situacaoItem(i)}${perguntaDeSuprimentos(i) ? h`<span class="sub texto-alerta">Suprimentos (${i.alteracao.usuario_nome || '—'}) pediu: ${i.alteracao.motivo}</span>`
              : i.estado === 'CORRECAO_SOLICITACAO' && i.alteracao ? h`<span class="sub texto-alerta">Recusado por ${i.alteracao.usuario_nome || '—'}: ${i.alteracao.motivo}</span>` : ''}${i.previsao_entrega && i.compra_situacao !== 'ENTREGUE' ? h`<span class="sub">previsão ${dataBR(i.previsao_entrega)}</span>` : ''}${i.encerramento && ['RECUSADO', 'CANCELADO'].includes(i.estado) ? h`<span class="sub">${i.encerramento.resultado === 'CANCELADO' ? 'Cancelado' : 'Recusado'}${i.encerramento.usuario_nome ? ` por ${i.encerramento.usuario_nome}` : ''} em ${dataBR(i.encerramento.data)}</span>${i.encerramento.motivo ? h`<span class="sub">Motivo: ${i.encerramento.motivo}</span>` : ''}` : ''}` },
            { titulo: 'Valor', classe: 'num', valor: (i) => (i.compra_valor != null ? h`${moeda(i.compra_valor)}<span class="sub">${i.compra_fornecedor}</span>`
              : i.cotacao_total != null ? h`${moeda(i.cotacao_total)}<span class="sub">cotado · ${i.cotacao_fornecedor}</span>` : h`<span class="sub">${Number(i.preco_estimado) ? `${moeda(i.preco_estimado * i.quantidade)} estimado` : '—'}</span>`) },
            { titulo: '', valor: (i) => acoes(
              [confirmaServico(i) && { acao: 'servicoPrestado', id: i.id, rotulo: 'Confirmar serviço prestado', principal: true },
                !p.cancelado && meu() && ['RASCUNHO', 'CORRECAO_SOLICITACAO', 'RECUSADO'].includes(i.estado) && { acao: 'corrigir', id: i.id, rotulo: 'Corrigir', principal: i.estado === 'CORRECAO_SOLICITACAO' },
                !p.cancelado && ((meu() && i.estado === 'CORRECAO_SOLICITACAO') || (i.estado === 'RECUSADO' && pode('suprimentos'))) && { acao: 'reenviar', id: i.id, rotulo: perguntaDeSuprimentos(i) ? 'Responder a Suprimentos' : 'Reenviar para aprovação' }],
              [{ acao: 'detalhe', id: i.id, rotulo: 'Detalhes e rastreio' },
                !['RECUSADO', 'CANCELADO'].includes(i.estado) && (estado.usuario.adm || (!i.compra_id && (pode('suprimentos') || (meu() && ['RASCUNHO', 'CORRECAO_SOLICITACAO', 'AGUARDANDO_NECESSIDADE', 'AGUARDANDO_DIRETOR_NECESSIDADE', 'NAO_ENVIADO'].includes(i.estado)))))
                  && { acao: 'cancelarItem', id: i.id, rotulo: 'Cancelar item', perigo: true }],
            ) },
          ],
        })}`.toString();
    };
    const carregar = async () => { p = await api(`/api/pedidos/${id}`); desenhar(); };
    ligarDetalhe(el);
    const item = (iid) => p.itens.find((i) => String(i.id) === iid);
    aoClicar(el, {
      detalhe: (iid) => detalheItem(iid),
      servicoPrestado: (iid) => {
        const i = item(iid);
        return formulario({
          titulo: `Confirmar serviço prestado · ${i.nome}`,
          descricao: `${i.compra_fornecedor ? `${i.compra_fornecedor}. ` : ''}Confirme só depois que o serviço foi feito. A compra fica como entregue (serviço não entra no estoque) e Suprimentos é avisado.`,
          campos: [
            { nome: 'data', rotulo: 'Data em que o serviço terminou', tipo: 'data', obrigatorio: true },
            { nome: 'descricao', rotulo: 'O que foi feito', tipo: 'textarea', obrigatorio: true, max: 2000 },
            { nome: 'garantia', rotulo: 'Garantia (prazo e condições)', max: 300, largo: true },
          ],
          valores: { data: hojeISO() },
          botao: 'Confirmar serviço',
          aoEnviar: async (d, opId) => { const r = await api(`/api/compras/${i.compra_id}/servico-prestado`, { metodo: 'POST', opId, dados: d }); avisar('Serviço confirmado.'); await carregar(); return r; },
        });
      },
      enviar: () => confirmar({
        titulo: 'Enviar os itens do pedido', descricao: `Pedido ${p.codigo}. Os itens em rascunho seguem para aprovação ou cotação.`, botao: 'Enviar',
        aoEnviar: async (_m, opId) => { const r = await api(`/api/pedidos/${p.id}/enviar`, { metodo: 'POST', opId, dados: {} }); avisar('Pedido enviado.'); await carregar(); return r; },
      }),
      corrigir: async (iid) => {
        const i = item(iid);
        const ultima = (await api(`/api/itens/${i.id}`)).decisoes.filter((d) => ['ALTERACAO', 'RECUSADO'].includes(d.resultado)).at(-1);
        const campos = i.material_id
          ? [{ nome: 'quantidade', rotulo: `Quantidade (${i.unidade})`, tipo: 'decimal', obrigatorio: true }, { nome: 'descricao', rotulo: 'Observação', tipo: 'textarea', max: 2000 }]
          : [
            { nome: 'nome', rotulo: 'Produto', obrigatorio: true, max: 160, largo: true },
            { nome: 'descricao', rotulo: 'Descrição', tipo: 'textarea', obrigatorio: true, max: 2000 },
            { nome: 'categoria', rotulo: 'Categoria', tipo: 'select', opcoes: await opcoesLista('CATEGORIA'), obrigatorio: true },
            { nome: 'quantidade', rotulo: 'Quantidade', tipo: 'decimal', obrigatorio: true },
            { nome: 'unidade', rotulo: 'Unidade', tipo: 'select', opcoes: await opcoesLista('UNIDADE'), obrigatorio: true },
            { nome: 'data_desejada', rotulo: 'Data desejada', tipo: 'data', obrigatorio: true },
            { nome: 'prioridade', rotulo: 'Prioridade', tipo: 'select', opcoes: OPCOES_PRIORIDADE, obrigatorio: true },
            { nome: 'preco_estimado', rotulo: 'Valor unitário (opcional)', tipo: 'moeda' },
            { nome: 'frete', rotulo: 'Frete (se houver valor; 0 se não tiver)', tipo: 'moeda' },
            { nome: 'link_referencia', rotulo: 'Link de compra (opcional)', tipo: 'url', largo: true, max: 1000 },
          ];
        return formulario({
          titulo: `Corrigir ${i.nome}`,
          descricao: ultima ? `${ultima.etapa === 'DETALHES_SUPRIMENTOS' ? 'Pedido de Suprimentos' : 'Recusado'} por ${ultima.usuario_nome}: ${ultima.motivo}` : '',
          campos,
          valores: i,
          botao: 'Salvar correção',
          aoEnviar: async (d, opId) => { const r = await api(`/api/itens/${i.id}`, { metodo: 'PUT', opId, dados: { ...d, versao: i.versao } }); avisar(perguntaDeSuprimentos(i) ? 'Correção salva. Agora clique em "Responder a Suprimentos".' : 'Correção salva. Agora reenvie o item.'); await carregar(); return r; },
        });
      },
      reenviar: (iid) => reenviarItemParaAprovacao(item(iid), carregar),
      cancelarItem: (iid) => {
        const i = item(iid);
        return confirmar({
          titulo: `Cancelar ${i.nome}`, descricao: i.compra_id && i.compra_situacao !== 'CANCELADO' ? 'O item já foi comprado: como ADM, a compra é cancelada junto (se ainda não chegou nem foi paga). Fica tudo no histórico.' : 'O item é encerrado e fica no histórico.', motivo: true, perigo: true, botao: 'Cancelar item',
          aoEnviar: async (m, opId) => { const r = await api(`/api/itens/${i.id}/cancelar`, { metodo: 'POST', opId, dados: { motivo: m, versao: i.versao } }); avisar('Item cancelado.'); await carregar(); return r; },
        });
      },
      cancelarPedido: async () => confirmar({
        titulo: `Cancelar o pedido: ${tituloPedido(p.itens[0]?.nome, p.itens.length)}`, descricao: `Pedido ${p.codigo}. ${estado.usuario.adm ? 'Como ADM, você cancela em qualquer etapa.' : 'Só é possível enquanto nada foi recebido nem pago ao fornecedor.'} O motivo aparece para quem pediu, e quem estava com os itens é avisado.`, motivo: true, perigo: true, botao: 'Cancelar pedido',
        efeitos: (await api(`/api/pedidos/${p.id}/efeitos-cancelamento`)).efeitos,
        aoEnviar: async (m, opId) => {
          const r = await api(`/api/pedidos/${p.id}/cancelar`, { metodo: 'POST', opId, dados: { motivo: m } });
          avisar(r.mantidas?.length
            ? `Pedido cancelado. Ficaram registradas ${r.mantidas.length} compra(s) que já chegaram ou já foram pagas: ${r.mantidas.map((x) => x.nome).join(', ')}.`
            : 'Pedido cancelado.');
          await carregar(); return r;
        },
      }),
    });
    await carregar();
    return { recarregar: carregar };
  },
};

// =====================================================================
// Cotações (Suprimentos)
async function abrirCotacao(itemId, aoConcluir) {
  const i = await api(`/api/itens/${itemId}`);
  const fornecedores = await opcoesFornecedores();
  // Canais ativos de cada fornecedor, para o campo "Canal de compra".
  const canaisPor = Object.fromEntries((await api('/api/fornecedores')).map((f) => [f.id, (f.canais || []).filter((c) => c.ativo)]));
  const opcoesCanal = (fid) => (canaisPor[fid] || []).map((c) => ({ valor: c.id, rotulo: c.vendedor ? `${c.canal} · ${c.vendedor}` : c.canal }));
  const ativas = i.cotacoes.filter((c) => c.ativo);
  const camposProposta = [
    { nome: 'fornecedor_id', rotulo: 'Fornecedor', tipo: 'select', opcoes: fornecedores, obrigatorio: true, largo: true, ajuda: 'Fornecedor novo? Cadastre antes em Fornecedores.' },
    { nome: 'canal_id', rotulo: 'Canal de compra', tipo: 'select', opcoes: [], vazio: 'Sem canal definido', largo: true, ajuda: 'Os canais são cadastrados na tela de Fornecedores.' },
    { nome: 'unitario', rotulo: 'Valor unitário (R$)', tipo: 'moeda', obrigatorio: true },
    { nome: 'frete', rotulo: 'Frete (R$)', tipo: 'moeda', placeholder: '0' },
    { nome: 'desconto', rotulo: 'Desconto (R$)', tipo: 'moeda', placeholder: '0' },
    { nome: 'prazo_dias', rotulo: 'Prazo de entrega (dias)', tipo: 'numero', min: 0, maxNum: 365 },
    { nome: 'pagamento', rotulo: 'Condição de pagamento', max: 120, placeholder: 'Ex.: Pix à vista, boleto 28 dias' },
    { nome: 'validade', rotulo: 'Validade da proposta', tipo: 'data' },
    { nome: 'link', rotulo: 'Link (opcional)', tipo: 'url', max: 1000, largo: true, placeholder: 'https://', ajuda: 'Deixe em branco se a compra for presencial.' },
    { nome: 'anexo', rotulo: 'Proposta em arquivo (opcional)', tipo: 'arquivo', docTipo: 'PROPOSTA', largo: true },
    { nome: 'observacoes', rotulo: 'Observações', tipo: 'textarea', max: 1000 },
  ];
  const opcoes = ativas.map((c) => ({ valor: c.id, rotulo: `${c.fornecedor} · ${moeda(c.total)}${c.prazo_dias != null ? ` · ${c.prazo_dias} dias` : ''}${c.origem === 'SOLICITANTE' ? ' (referência)' : ''}` }));
  const menor = ativas.reduce((m, c) => (!m || Number(c.total) < Number(m.total) ? c : m), null);
  return dialogoEnvio({
    titulo: `Cotar: ${i.nome}`,
    descricao: `${i.pedido_codigo} · ${num(i.quantidade)} ${i.unidade} · ${i.centro_nome}${i.data_desejada ? ` · desejado para ${dataBR(i.data_desejada)}` : ''}`,
    largo: true,
    botao: 'Enviar para aprovação',
    corpo: h`
      ${i.descricao ? h`<p class="nota">${i.descricao}</p>` : ''}
      ${i.link_referencia ? h`<p>Referência do solicitante: <a href="${i.link_referencia}" target="_blank" rel="noopener noreferrer">${i.link_referencia}</a></p>` : ''}
      <div class="acoes"><button type="button" class="btn btn-pequeno" data-nova>Incluir proposta</button></div>
      ${tabela({ linhas: i.cotacoes, vazio: 'Nenhuma proposta ainda. Inclua ao menos uma.', classeLinha: (c) => (c.ativo ? '' : 'inativo'), colunas: [
        { titulo: 'Fornecedor', valor: (c) => h`${c.fornecedor}<span class="sub">${c.origem === 'SOLICITANTE' ? 'Referência do solicitante' : [c.canal_nome, c.pagamento].filter(Boolean).join(' · ')}</span>` },
        { titulo: 'Total', classe: 'num', ordem: (c) => Number(c.total), valor: (c) => h`<strong>${moeda(c.total)}</strong>${menor && c.id === menor.id && ativas.length > 1 ? h`<span class="sub texto-ok">menor total</span>` : ''}` },
        { titulo: 'Prazo', ordem: (c) => c.prazo_dias ?? 999, valor: (c) => (c.prazo_dias != null ? `${c.prazo_dias} dias` : '—') },
        { titulo: 'Validade', valor: (c) => dataBR(c.validade) || '—' },
        { titulo: '', valor: (c) => (c.ativo ? h`<div class="acoes"><button type="button" class="btn btn-pequeno" data-editar="${c.id}">Editar</button><button type="button" class="btn btn-pequeno btn-perigo" data-descartar="${c.id}">Descartar</button></div>` : 'Descartada') },
      ] })}
      ${ativas.length ? h`<div class="campos">
        ${campoHtml({ nome: 'cotacao_id', rotulo: 'Proposta escolhida', tipo: 'select', opcoes, obrigatorio: true, largo: true }, menor?.id)}
        ${campoHtml({ nome: 'justificativa', rotulo: ativas.length > 1 ? 'Justificativa da escolha' : 'Justificativa (opcional)', obrigatorio: ativas.length > 1, max: 500, largo: true, placeholder: 'Ex.: menor preço com prazo dentro da data desejada' })}
      </div>` : ''}`,
    aoMontar: (dlg) => {
      const reabrir = async () => { dlg.close(); await aoConcluir(); return abrirCotacao(itemId, aoConcluir); };
      const proposta = (c) => formulario({
        titulo: c ? `Editar proposta de ${c.fornecedor}` : 'Nova proposta',
        largo: true,
        campos: c ? camposProposta.filter((x) => x.nome !== 'anexo') : camposProposta,
        valores: c || {},
        botao: c ? 'Salvar' : 'Incluir',
        // O canal depende do fornecedor escolhido.
        aoMontar: (_dlg2, form) => {
          const preencher = (manter) => {
            const sel = form.elements.canal_id;
            const atual = manter ?? sel.value;
            const ops = opcoesCanal(Number(form.elements.fornecedor_id.value));
            sel.innerHTML = h`<option value="">${ops.length ? 'Sem canal definido' : 'Este fornecedor não tem canais cadastrados'}</option>${ops.map((o) => h`<option value="${o.valor}" ${String(o.valor) === String(atual ?? '') ? 'selected' : ''}>${o.rotulo}</option>`)}`.toString();
          };
          form.elements.fornecedor_id.addEventListener('change', () => preencher(''));
          preencher(c?.canal_id ?? '');
        },
        aoEnviar: async (d, opId) => {
          const dados = { ...d, anexos: d.anexo ? [d.anexo] : [] };
          delete dados.anexo;
          const r = c
            ? await api(`/api/cotacoes/${c.id}`, { metodo: 'PUT', opId, dados: { ...dados, versao: c.versao } })
            : await api(`/api/itens/${i.id}/cotacoes`, { metodo: 'POST', opId, dados });
          avisar(c ? 'Proposta alterada.' : 'Proposta incluída.');
          return r;
        },
      }).then((r) => r && reabrir());
      dlg.addEventListener('click', (ev) => {
        if (ev.target.closest('[data-nova]')) proposta(null);
        const ed = ev.target.closest('[data-editar]');
        if (ed) proposta(i.cotacoes.find((c) => String(c.id) === ed.dataset.editar));
        const ds = ev.target.closest('[data-descartar]');
        if (ds) {
          const c = i.cotacoes.find((x) => String(x.id) === ds.dataset.descartar);
          confirmar({
            titulo: `Descartar proposta de ${c.fornecedor}`, motivo: true, perigo: true, botao: 'Descartar',
            aoEnviar: (m, opId) => api(`/api/cotacoes/${c.id}/situacao`, { metodo: 'POST', opId, dados: { ativo: false, motivo: m, versao: c.versao } }),
          }).then((r) => r && reabrir());
        }
      });
    },
    validar: (form) => (!form.elements.cotacao_id ? 'Inclua ao menos uma proposta antes de enviar.' : null),
    aoEnviar: async (form, opId) => {
      const r = await api(`/api/itens/${i.id}/enviar-aprovacao`, {
        metodo: 'POST', opId, dados: { cotacao_id: form.elements.cotacao_id.value, justificativa: form.elements.justificativa.value, versao: i.versao },
      });
      avisar('Cotação enviada para aprovação do Gerente.');
      await aoConcluir();
      return r;
    },
  });
}

// Cartão de um pedido na tela de Cotações: cabeçalho do pedido e, embaixo, cada item com as propostas.
function cartaoPedidoCotacao(itens, aba) {
  const p = itens[0];
  const centros = [...new Set(itens.map((i) => i.centro_nome))].join(', ');
  const maisAntigo = itens.map((i) => i.aguardando_desde).sort()[0];
  const hoje = hojeISO();
  const itemHtml = (i) => {
    const props = i.lista_propostas || [];
    const menor = props.length > 1 ? Math.min(...props.map((c) => Number(c.total))) : null;
    const prio = String(i.prioridade || '').toUpperCase();
    const atrasado = i.data_item && i.data_item < hoje;
    const linhas = props.map((c) => h`<tr class="${c.escolhida ? 'escolhida' : ''}">
      <td><strong>${c.fornecedor}</strong>${c.link ? h` <a href="${c.link}" target="_blank" rel="noopener noreferrer">abrir link</a>` : ''}
        <span class="sub">${c.origem === 'SOLICITANTE' ? 'Referência do solicitante' : c.canal || ''}</span></td>
      <td class="num"><strong>${moeda(c.total)}</strong>${menor != null && Number(c.total) === menor ? h` <span class="selo alerta">Menor</span>` : ''}
        <span class="sub">${moeda(c.unitario)} un.${Number(c.frete) ? ` + frete ${moeda(c.frete)}` : ''}${Number(c.desconto) ? ` − desconto ${moeda(c.desconto)}` : ''}</span></td>
      <td>${c.prazo_dias != null ? `${c.prazo_dias} dias` : h`<span class="sub">A informar</span>`}${c.validade && c.validade < hoje ? h`<span class="sub"><span class="selo alerta">Proposta vencida</span></span>` : ''}</td>
      <td>${c.pagamento || h`<span class="sub">A informar</span>`}</td>
      <td>${c.escolhida ? h`<span class="selo">Escolhida</span>` : ''}</td>
    </tr>`);
    // ⋯ do item: Suprimentos pede alteração ou detalhes a quem pediu (só na cotação); o ADM troca o centro
    // (antes da aprovação comercial) e cancela o item (em qualquer aba).
    const doAdm = [
      aba === 'para_cotar' && estado.usuario.adm && !i.material_id && { acao: 'centro', id: i.id, rotulo: 'Trocar centro de custo' },
      estado.usuario.adm && { acao: 'cancelarItem', id: i.id, rotulo: 'Cancelar item', perigo: true },
    ];
    const botoes = aba === 'para_cotar'
      ? acoes([{ acao: 'cotar', id: i.id, rotulo: props.length ? 'Cotar e enviar' : 'Incluir propostas', principal: true }], [{ acao: 'detalhe', id: i.id, rotulo: 'Detalhes do item' },
        pode('suprimentos') && { acao: 'pedirDetalhes', id: i.id, rotulo: 'Pedir alteração ou detalhes' }, ...doAdm])
      : acoes([i.estado === 'RECUSADO' && pode('suprimentos') && { acao: 'reabrir', id: i.id, rotulo: 'Reenviar para aprovação', principal: true }, { acao: 'detalhe', id: i.id, rotulo: 'Detalhes' }], doAdm);
    return h`<section class="cot-item${i.estado === 'NOVA_COTACAO' ? ' destaque' : ''}">
      <div class="cot-item-cab">
        <div>${nomeItem(i)}<span class="sub">${num(i.quantidade)} ${i.unidade}${i.categoria ? ` · ${i.categoria}` : ''}${itens.some((x) => x.centro_id !== i.centro_id) ? ` · ${i.centro_nome}` : ''}${i.descricao ? ` · ${i.descricao}` : ''}</span>
          ${aba === 'em_aprovacao' ? aprovadorAtual(i) : ''}
          ${i.devolucao ? h`<div class="nota cot-devolucao"><strong>Recusado por ${i.devolucao.quem || '—'}</strong> · ${NOME_ETAPA[i.devolucao.etapa] || i.devolucao.etapa} · ${dataHora(i.devolucao.data)}<span class="sub">${i.devolucao.motivo}</span></div>` : ''}</div>
        <div class="cot-item-selos">${selo(ESTADOS_ITEM, i.estado)}
          ${i.data_item ? h`<span class="selo ${atrasado ? 'alerta' : 'info'}">${atrasado ? 'Passou de' : 'Para'} ${dataBR(i.data_item)}</span>` : ''}
          ${['ALTA', 'URGENTE'].includes(prio) ? h`<span class="selo alerta">${prio === 'URGENTE' ? 'Urgente' : 'Alta'}</span>` : ''}</div>
      </div>
      ${props.length
        ? h`<div class="tabela-caixa"><table class="cot-propostas"><thead><tr><th>Fornecedor</th><th class="num">Total</th><th>Prazo</th><th>Pagamento</th><th></th></tr></thead><tbody>${linhas}</tbody></table></div>`
        : h`<p class="sub cot-sem">Nenhuma proposta ainda.</p>`}
      <div class="cot-item-rod">${botoes}</div>
    </section>`;
  };
  return h`<article class="cot-pedido">
    <header class="cot-pedido-cab">
      <div><h3><a href="#/pedido?id=${p.pedido_id}">${centros} · ${p.solicitante_nome}</a></h3>
        <span class="sub">aguardando ${desde(maisAntigo)}</span>${codigoPequeno(p.pedido_codigo)}</div>
      <div class="cot-pedido-lado"><span class="selo info">${itens.length} ${itens.length > 1 ? 'itens' : 'item'}</span>
        ${aba === 'em_aprovacao' && pode('suprimentos') ? h`<button class="btn btn-pequeno btn-principal" data-acao="reenviar" data-id="${p.pedido_id}">Reenviar pedido de aprovação</button>` : ''}
        <a class="btn btn-pequeno" href="#/pedido?id=${p.pedido_id}">Ver pedido</a></div>
    </header>
    <div class="cot-pedido-corpo">${itens.map(itemHtml)}</div>
  </article>`;
}

// =====================================================================
// Cotações › Listas de projetos: o Gerente do projeto pediu a cotação da lista de materiais.
// Suprimentos vê só os materiais (sem os preços do orçamento), cota cada um e devolve.
const NOME_LISTA_PEDIDO = { PREVISTA: 'Lista prevista', NAO_PREVISTA: 'Lista não prevista', TODAS: 'Listas prevista e não prevista' };

function cartaoListaCotacao(c) {
  return h`<article class="cot-pedido">
    <header class="cot-pedido-cab">
      <div><h3>${c.projeto_nome} · ${NOME_LISTA_PEDIDO[c.lista]}</h3>
        <span class="sub">Pedido por ${c.solicitado_por_nome} · ${desde(c.solicitado_em)}</span>
        ${c.observacoes ? h`<span class="sub">${c.observacoes}</span>` : ''}${codigoPequeno(c.projeto_codigo)}</div>
      <div class="cot-pedido-lado"><span class="selo ${c.cotados === c.materiais ? '' : 'alerta'}">${c.cotados} de ${c.materiais} cotados</span>
        <button class="btn btn-pequeno btn-principal" data-acao="cotarLista" data-id="${c.id}">Cotar lista</button></div>
    </header>
  </article>`;
}

async function cotarLista(id, aoConcluir) {
  const c = await api(`/api/cotacoes-lista/${id}`);
  const linha = (i) => h`<tr data-mat="${i.material_id}">
    <td><strong>${i.nome}</strong><span class="sub">${i.codigo} · ${num(i.quantidade)} ${i.unidade}${i.categoria ? ` · ${i.categoria}` : ''}</span>
      ${i.descricao ? h`<span class="sub">${i.descricao}</span>` : ''}
      ${i.link_referencia ? h`<span class="sub"><a href="${i.link_referencia}" target="_blank" rel="noopener noreferrer">referência</a></span>` : ''}</td>
    <td><input name="unitario" inputmode="decimal" value="${Number(i.unitario) > 0 ? String(i.unitario).replace('.', ',') : ''}" placeholder="0,00" aria-label="Valor unitário de ${i.nome}"></td>
    <td><input name="frete" inputmode="decimal" value="${Number(i.frete) > 0 ? String(i.frete).replace('.', ',') : ''}" placeholder="0,00" aria-label="Frete de ${i.nome}"></td>
    <td><input name="fornecedor" maxlength="140" value="${i.fornecedor || ''}" aria-label="Fornecedor de ${i.nome}"></td>
    <td><input name="prazo_dias" inputmode="numeric" value="${i.prazo_dias ?? ''}" aria-label="Prazo em dias de ${i.nome}"></td>
    <td><input name="link" type="url" maxlength="1000" value="${i.link || ''}" placeholder="https://" aria-label="Link de ${i.nome}"></td>
  </tr>`;
  const ler = (form) => [...form.querySelectorAll('tr[data-mat]')].map((tr) => {
    const v = (n) => tr.querySelector(`[name="${n}"]`).value.trim();
    return { material_id: Number(tr.dataset.mat), unitario: v('unitario') || 0, frete: v('frete') || 0, fornecedor: v('fornecedor'), prazo_dias: v('prazo_dias'), link: v('link') };
  });
  return dialogoEnvio({
    titulo: `Cotar: ${c.projeto_nome} · ${NOME_LISTA_PEDIDO[c.lista]}`,
    descricao: `Pedido por ${c.solicitado_por_nome}${c.observacoes ? `: ${c.observacoes}` : ''}. Preencha o valor unitário de cada material; deixe em branco o que não conseguir cotar.`,
    largo: true,
    botao: 'Concluir e devolver ao Gerente',
    corpo: h`<div class="tabela-caixa cot-lista"><table>
      <thead><tr><th>Material</th><th>Unitário (R$)</th><th>Frete (R$)</th><th>Fornecedor</th><th>Prazo (dias)</th><th>Link</th></tr></thead>
      <tbody>${c.itens.map(linha)}</tbody></table></div>
      <div class="acoes"><button type="button" class="btn" data-salvar-lista>Salvar e continuar depois</button></div>`,
    aoMontar: (dlg, form) => {
      dlg.querySelector('[data-salvar-lista]').addEventListener('click', async () => {
        try {
          await api(`/api/cotacoes-lista/${c.id}/itens`, { metodo: 'PUT', dados: { itens: ler(form) } });
          avisar('Cotação salva. Dá para continuar depois.');
          dlg.close();
          await aoConcluir();
        } catch (e) { avisar(e.message, 'erro'); }
      });
    },
    validar: (form) => (ler(form).some((i) => Number(String(i.unitario).replace(/\./g, '').replace(',', '.')) > 0) ? null : 'Cote ao menos um material antes de concluir.'),
    aoEnviar: async (form, opId) => {
      await api(`/api/cotacoes-lista/${c.id}/itens`, { metodo: 'PUT', dados: { itens: ler(form) } });
      const atual = await api(`/api/cotacoes-lista/${c.id}`);
      const r = await api(`/api/cotacoes-lista/${c.id}/concluir`, { metodo: 'POST', opId, dados: { versao: atual.versao } });
      avisar('Cotação concluída. O Gerente do projeto foi avisado.');
      await aoConcluir();
      return r;
    },
  });
}

export const cotacoes = {
  titulo: 'Cotações',
  ver: () => pode('suprimentos'),
  entidades: ['pedido', 'cotacao_lista'],
  async montar(el, params) {
    let aba = params?.get('aba') === 'listas' ? 'listas' : 'para_cotar';
    let dados = [];
    const filtros = await criarFiltros({ busca: 'Pedido, item, solicitante, fornecedor ou centro de custo', extras: [
      { nome: 'origem', rotulo: 'Origem', opcoes: ORIGENS_ITEM, todos: 'Todas' },
    ] });
    const ler = {
      texto: (i) => `${i.pedido_codigo} ${i.nome} ${i.solicitante_nome} ${i.centro_codigo || ''} ${i.centro_nome} ${(i.lista_propostas || []).map((c) => c.fornecedor).join(' ')}`,
      centro: (i) => i.centro_id, data: (i) => i.criado_em, origem: origemItem,
    };
    el.innerHTML = h`${cabecalho('Cotações', 'Itens liberados para cotação. Inclua as propostas, escolha uma com justificativa e envie para a aprovação comercial (Gerente e depois Diretor).')}
      <div data-abas></div><div data-filtros></div><div data-corpo></div>`.toString();
    const desenhar = () => {
      el.querySelector('[data-abas]').innerHTML = abas([['para_cotar', 'Para cotar', estado.pendencias.para_cotar], ['em_aprovacao', 'Em aprovação'], ['concluidos', 'Concluídos'], ['listas', 'Listas de projetos', estado.pendencias.listas_cotar]], aba).toString();
      el.querySelector('[data-filtros]').hidden = aba === 'listas';
      if (aba === 'listas') {
        el.querySelector('[data-corpo]').innerHTML = (dados.length ? h`${dados.map(cartaoListaCotacao)}`
          : h`<div class="vazio-grande">Nenhuma lista para cotar. Quando o Gerente de um projeto pedir a cotação da lista de materiais, ela aparece aqui.</div>`).toString();
        return;
      }
      // Itens agrupados por pedido: cada pedido vira um cartão com os seus itens e as propostas de cada um.
      const b = filtros.ativo();
      const grupos = new Map();
      for (const i of dados.filter((x) => filtros.passa(x, ler))) {
        if (!grupos.has(i.pedido_id)) grupos.set(i.pedido_id, []);
        grupos.get(i.pedido_id).push(i);
      }
      const primeiraData = (itens) => itens.map((i) => i.data_item || '9999-12-31').sort()[0];
      const lista = [...grupos.values()].sort((x, y) => primeiraData(x).localeCompare(primeiraData(y)));
      const vazio = { para_cotar: 'Nenhum item aguardando cotação. Itens aprovados na necessidade aparecem aqui.', em_aprovacao: 'Nenhum item em aprovação agora.', concluidos: 'Nenhum item aprovado ainda.' }[aba];
      el.querySelector('[data-corpo]').innerHTML = (lista.length
        ? h`${lista.map((itens) => cartaoPedidoCotacao(itens, aba))}`
        : h`<div class="vazio-grande">${b ? 'Nenhum pedido com esses filtros.' : vazio}</div>`).toString();
    };
    const carregar = async () => { dados = await api(aba === 'listas' ? '/api/cotacoes-lista' : `/api/cotacoes?aba=${aba}`); desenhar(); };
    filtros.montar(el.querySelector('[data-filtros]'), desenhar);
    ligarDetalhe(el);
    aoClicar(el, {
      aba: async (a) => { aba = a; await carregar(); },
      cotar: (id) => abrirCotacao(id, carregar),
      cotarLista: (id) => cotarLista(id, carregar),
      detalhe: (id) => detalheItem(id),
      // Suprimentos pergunta a quem pediu; o item volta para "Para cotar" quando a pessoa corrige ou responde.
      pedirDetalhes: async (id) => {
        const i = await api(`/api/itens/${id}`);
        return formulario({
          titulo: `Pedir alteração ou detalhes: ${i.nome}`,
          descricao: `${i.pedido_codigo} · pedido por ${i.solicitante_nome}. O item sai de "Para cotar" e vai para quem pediu, com a sua pergunta. A pessoa corrige o item ou só responde, e ele volta direto para cá, sem nova aprovação da necessidade. As propostas já incluídas ficam guardadas.`,
          campos: [{ nome: 'motivo', rotulo: 'O que precisa mudar ou que detalhe falta', tipo: 'textarea', obrigatorio: true, max: 500, largo: true }],
          botao: 'Enviar para quem pediu',
          aoEnviar: async (d, opId) => {
            const r = await api(`/api/itens/${i.id}/pedir-detalhes`, { metodo: 'POST', opId, dados: { motivo: d.motivo, versao: i.versao } });
            avisar(`Enviado para ${i.solicitante_nome}. O item volta para "Para cotar" quando a pessoa responder.`);
            await carregar();
            return r;
          },
        });
      },
      // Só o ADM: trocar o centro antes da aprovação comercial e cancelar o item.
      centro: async (id) => trocarCentroDe([await api(`/api/itens/${id}`)], [], carregar,
        'O item continua em cotação. A cotação passa a ser aprovada pelo Gerente e pelo Diretor do novo centro; quem pediu é avisado.'),
      cancelarItem: async (id) => {
        const i = await api(`/api/itens/${id}`);
        return confirmar({
          titulo: `Cancelar ${i.nome}`,
          descricao: `${i.pedido_codigo} · ${i.centro_nome} · pedido por ${i.solicitante_nome}. O item é encerrado e fica no histórico; quem pediu é avisado com o motivo.`,
          motivo: true, perigo: true, botao: 'Cancelar item',
          aoEnviar: async (m, opId) => {
            const r = await api(`/api/itens/${i.id}/cancelar`, { metodo: 'POST', opId, dados: { motivo: m, versao: i.versao } });
            avisar('Item cancelado.');
            await carregar();
            return r;
          },
        });
      },
      // Reenvia só para quem está na etapa atual de cada item do pedido.
      reabrir: async (id) => reenviarItemParaAprovacao(await api(`/api/itens/${id}`), carregar),
      reenviar: (pid) => {
        const itens = dados.filter((i) => String(i.pedido_id) === pid);
        const pessoas = [...new Map(itens.filter((i) => i.aprovador_nome).map((i) => [i.aprovador_email, `${i.aprovador_nome} (${i.aprovador_papel}, ${i.aprovador_email})`])).values()];
        return confirmar({
          titulo: `Reenviar pedido de aprovação: ${tituloPedido(itens[0].nome, itens.length)}`,
          descricao: pessoas.length
            ? `Vai só para quem precisa decidir agora: ${pessoas.join('; ')}. Quem já aprovou não recebe de novo. Cada item pode ser reenviado uma vez a cada 24 horas.`
            : 'O centro de custo não tem aprovador cadastrado para esta etapa. Peça ao ADM para cadastrar.',
          botao: 'Reenviar',
          aoEnviar: async (_m, opId) => {
            const r = await api('/api/itens/reenviar-aprovacao', { metodo: 'POST', opId, dados: { item_ids: itens.map((i) => i.id) } });
            avisar(r.enviados.length
              ? `Pedido reenviado para ${r.enviados.map((e) => e.nome).join(' e ')}.${r.ignorados ? ` ${r.ignorados} item(ns) já tinham sido reenviados nas últimas 24 horas.` : ''}`
              : 'Nada foi reenviado: os itens já tinham sido reenviados nas últimas 24 horas ou estão sem aprovador ativo.');
            await carregar();
            return r;
          },
        });
      },
    });
    await carregar();
    return { recarregar: carregar };
  },
};

// =====================================================================
export const comprar = {
  titulo: 'Comprar',
  ver: () => pode('suprimentos'),
  entidades: ['pedido', 'compra'],
  async montar(el) {
    let dados = [];
    const filtros = await criarFiltros({ busca: 'Pedido, item, fornecedor ou centro de custo', extras: [
      { nome: 'origem', rotulo: 'Origem', opcoes: ORIGENS_ITEM, todos: 'Todas' },
    ] });
    const ler = {
      texto: (i) => `${i.pedido_codigo} ${i.nome} ${i.cotacao_fornecedor || ''} ${i.solicitante_nome} ${i.centro_codigo || ''} ${i.centro_nome}`,
      centro: (i) => i.centro_id, data: (i) => i.criado_em, origem: origemItem,
    };
    el.innerHTML = h`${cabecalho('Comprar', 'Itens aprovados pelo Diretor, prontos para a compra. Registre quem paga, o valor e os documentos.')}<div data-filtros></div><div data-corpo></div>`.toString();
    const desenhar = () => {
      el.querySelector('[data-corpo]').innerHTML = tabela({
        linhas: dados.filter((i) => filtros.passa(i, ler)),
        vazio: filtros.ativo() ? 'Nenhum item com esses filtros.' : 'Nenhum item aprovado esperando compra.',
        colunas: [
          { titulo: 'Item', ordem: (i) => i.nome, valor: (i) => h`${nomeItem(i)}<span class="sub">${num(i.quantidade)} ${i.unidade}</span>` },
          { titulo: 'Centro de custo', ordem: (i) => i.centro_nome, valor: (i) => h`<span class="forte">${i.centro_nome}</span><span class="sub">${i.solicitante_nome}</span>${codigoPequeno(i.pedido_codigo, `#/pedido?id=${i.pedido_id}`)}` },
          { titulo: 'Proposta aprovada', classe: 'num', ordem: (i) => Number(i.cotacao_total), valor: (i) => h`<strong>${moeda(i.cotacao_total)}</strong><span class="sub">${i.cotacao_fornecedor}${i.cotacao_canal ? ` · ${i.cotacao_canal}` : ''}${i.cotacao_prazo != null ? ` · ${i.cotacao_prazo} dias` : ''}</span>` },
          { titulo: 'Desejado para', ordem: (i) => i.data_desejada || '9999', valor: (i) => dataBR(i.data_desejada) || '—' },
          { titulo: '', valor: (i) => acoes([{ acao: 'comprar', id: i.id, rotulo: 'Registrar compra', principal: true }],
            [{ acao: 'reaprovar', id: i.id, rotulo: 'Trocar fornecedor ou pedir reajuste' }, { acao: 'detalhe', id: i.id, rotulo: 'Detalhes' },
              { acao: 'cancelarItem', id: i.id, rotulo: 'Cancelar item', perigo: true }]) },
        ],
      }).toString();
    };
    const carregar = async () => { dados = await api('/api/comprar'); desenhar(); };
    filtros.montar(el.querySelector('[data-filtros]'), desenhar);
    ligarDetalhe(el);
    aoClicar(el, {
      detalhe: (id) => detalheItem(id),
      // Item aprovado que não vai mais ser comprado: cancela com motivo (quem pediu é avisado).
      cancelarItem: (id) => {
        const i = dados.find((x) => String(x.id) === id);
        return confirmar({
          titulo: `Cancelar ${i.nome}`,
          descricao: `${i.pedido_codigo} · ${i.centro_nome} · pedido por ${i.solicitante_nome}. O item sai da fila de compra e fica no histórico; quem pediu é avisado com o motivo.`,
          motivo: true, perigo: true, botao: 'Cancelar item',
          aoEnviar: async (m, opId) => {
            const r = await api(`/api/itens/${i.id}/cancelar`, { metodo: 'POST', opId, dados: { motivo: m, versao: i.versao } });
            avisar('Item cancelado.'); await carregar(); return r;
          },
        });
      },
      // Antes de comprar: outro fornecedor e/ou outro valor (reajuste). Total acima do aprovado volta para a
      // aprovação comercial (o aprovador vê o que já estava aprovado e o que mudou); igual ou menor segue direto.
      reaprovar: async (id) => {
        const i = dados.find((x) => String(x.id) === id);
        const [det, fornecedores, lista] = await Promise.all([api(`/api/itens/${i.id}`), opcoesFornecedores(), api('/api/fornecedores')]);
        const atual = det.cotacoes.find((c) => c.escolhida && c.ativo);
        if (!atual) { avisar('Este item não tem proposta aprovada.', 'erro'); return null; }
        const canaisPor = Object.fromEntries(lista.map((f) => [f.id, (f.canais || []).filter((c) => c.ativo)]));
        return formulario({
          titulo: `Trocar fornecedor ou pedir reajuste: ${i.nome}`,
          descricao: `Aprovado: ${atual.fornecedor} por ${moeda(atual.total)} (${num(i.quantidade)} ${i.unidade}). Mude o fornecedor, o valor ou os dois. Total igual ou menor que o aprovado segue direto para a compra (o Gerente e o Diretor só são avisados). Total maior volta para a aprovação do Gerente e do Diretor, que verão o que mudou.`,
          largo: true,
          campos: [
            { nome: 'fornecedor_id', rotulo: 'Fornecedor', tipo: 'select', opcoes: fornecedores, obrigatorio: true, largo: true, ajuda: 'Fornecedor novo? Cadastre antes em Fornecedores.' },
            { nome: 'canal_id', rotulo: 'Canal de compra', tipo: 'select', opcoes: [], vazio: 'Sem canal definido', largo: true },
            { nome: 'unitario', rotulo: 'Valor unitário (R$)', tipo: 'moeda', obrigatorio: true },
            { nome: 'frete', rotulo: 'Frete (R$)', tipo: 'moeda', placeholder: '0' },
            { nome: 'desconto', rotulo: 'Desconto (R$)', tipo: 'moeda', placeholder: '0' },
            { nome: 'prazo_dias', rotulo: 'Prazo de entrega (dias)', tipo: 'numero', min: 0, maxNum: 365 },
            { nome: 'pagamento', rotulo: 'Condição de pagamento', max: 120 },
            { nome: 'link', rotulo: 'Link (opcional)', tipo: 'url', max: 1000, largo: true, placeholder: 'https://' },
            { nome: 'anexo', rotulo: 'Proposta em arquivo (opcional)', tipo: 'arquivo', docTipo: 'PROPOSTA', largo: true },
            { tipo: 'html', nome: 'resumo', largo: true, html: h`<p class="nota" data-resumo></p>` },
          ],
          valores: { ...atual, validade: '' },
          pedirMotivo: 'Motivo da troca ou do reajuste',
          botao: 'Salvar alteração',
          aoMontar: (_dlg, form) => {
            const qtd = Number(i.quantidade || 0);
            const num2 = (v) => { const n = Number(String(v || '0').replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
            // O que vai mudar, ao vivo: só o fornecedor, reajuste ou os dois.
            const resumo = () => {
              const total = num2(form.elements.unitario.value) * qtd + num2(form.elements.frete.value) - num2(form.elements.desconto.value);
              const trocou = String(form.elements.fornecedor_id.value) !== String(atual.fornecedor_id ?? '');
              const mudou = Math.abs(total - Number(atual.total)) > 0.009;
              const nome = form.elements.fornecedor_id.selectedOptions[0]?.textContent || '';
              const segue = total <= Number(atual.total) + 0.009;
              const destino = segue ? ' Igual ou menor que o aprovado: segue direto para a compra, sem nova aprovação.' : ' Maior que o aprovado: volta para a aprovação do Gerente e do Diretor.';
              form.querySelector('[data-resumo]').textContent = !trocou && !mudou ? 'Nada mudou ainda: escolha outro fornecedor ou informe outro valor.'
                : trocou && !mudou ? `Só o fornecedor muda: ${atual.fornecedor} → ${nome}, pelo mesmo valor (${moeda(total)}).`
                  : !trocou ? `Reajuste: ${moeda(atual.total)} → ${moeda(total)} (${total >= atual.total ? '+' : '−'}${moeda(Math.abs(total - atual.total))}), mesmo fornecedor.`
                    : `Fornecedor e valor mudam: ${atual.fornecedor} por ${moeda(atual.total)} → ${nome} por ${moeda(total)}.`;
              if (trocou || mudou) form.querySelector('[data-resumo]').textContent += destino;
            };
            const canais = (manter) => {
              const sel = form.elements.canal_id;
              const ops = (canaisPor[Number(form.elements.fornecedor_id.value)] || []);
              sel.innerHTML = h`<option value="">${ops.length ? 'Sem canal definido' : 'Este fornecedor não tem canais cadastrados'}</option>${ops.map((c) => h`<option value="${c.id}" ${String(c.id) === String(manter ?? '') ? seguro('selected') : ''}>${c.vendedor ? `${c.canal} · ${c.vendedor}` : c.canal}</option>`)}`.toString();
            };
            form.elements.fornecedor_id.addEventListener('change', () => { canais(''); resumo(); });
            ['unitario', 'frete', 'desconto'].forEach((c) => form.elements[c].addEventListener('input', resumo));
            canais(atual.canal_id);
            resumo();
          },
          aoEnviar: async (d, opId) => {
            const dados2 = { ...d, anexos: d.anexo ? [d.anexo] : [], versao: det.versao };
            delete dados2.anexo; delete dados2.resumo;
            const r = await api(`/api/itens/${i.id}/reaprovar`, { metodo: 'POST', opId, dados: dados2 });
            avisar(r?.sem_aprovacao ? 'Alteração salva. O item segue para a compra sem nova aprovação; o Gerente foi avisado.' : 'Enviado para aprovação. O Gerente vai ver que a compra já estava aprovada e o que mudou.');
            await carregar(); return r;
          },
        });
      },
      comprar: async (id) => {
        const i = dados.find((x) => String(x.id) === id);
        const pessoas = await opcoesPessoas();
        let formCompra = null;
        const prazo = i.cotacao_prazo != null ? new Date(new Date(`${hojeISO()}T12:00:00Z`).getTime() + i.cotacao_prazo * 86400000).toISOString().slice(0, 10) : '';
        const arquivosMultiplos = (nome, rotulo, accept) => h`<label class="campo"><span>${rotulo}</span><input type="file" name="${nome}" multiple accept="${accept}"></label>`;
        return formulario({
          titulo: `Registrar compra: ${i.nome}`,
          descricao: `${i.pedido_codigo} · ${num(i.quantidade)} ${i.unidade} · ${i.cotacao_fornecedor} · aprovado ${moeda(i.cotacao_total)}. Valor acima do aprovado avisa o Gerente e o Diretor.`,
          largo: true,
          campos: [
            { nome: 'como_pago', rotulo: 'Como foi pago', tipo: 'select', vazio: false, largo: true, opcoes: COMO_PAGO },
            ...(Number(i.quantidade) > 0 ? [] : [{ nome: 'quantidade', rotulo: `Quantidade comprada (${i.unidade || 'un'})`, tipo: 'decimal', obrigatorio: true, ajuda: 'Este item veio da planilha antiga sem quantidade.' }]),
            { nome: 'valor_total', rotulo: 'Valor pago (R$)', tipo: 'moeda', obrigatorio: true },
            { nome: 'forma_pagamento', rotulo: 'Forma de pagamento', tipo: 'select', opcoes: FORMAS, obrigatorio: true },
            { nome: 'vencimento', rotulo: 'Vencimento do pagamento', tipo: 'data', ajuda: 'Boleto ou prazo combinado. Com o XML da nota, é preenchido sozinho.' },
            { nome: 'pagamentos_func', tipo: 'html', html: h`<div class="despesas-parte" data-pf hidden>
              <strong>Pagamentos feitos por funcionário</strong>
              <span class="sub">Cada funcionário recebe o reembolso do que pagou, com o comprovante dele.</span>
              <div data-pf-linhas></div>
              <p><button type="button" class="btn btn-pequeno" data-pf-mais>+ Outro funcionário ou frete pago por outra pessoa</button></p>
              <strong data-pf-total></strong></div>` },
            { nome: 'data_compra', rotulo: 'Data da compra', tipo: 'data', obrigatorio: true },
            { nome: 'previsao_entrega', rotulo: 'Previsão de entrega', tipo: 'data' },
            { nome: 'numero_pedido_fornecedor', rotulo: 'Nº do pedido no fornecedor', max: 80 },
            { nome: 'documentos_html', tipo: 'html', html: h`<div class="campos">
              ${arquivosMultiplos('nfes', 'Notas fiscais (NFe: PDF ou XML)', '.pdf,.png,.jpg,.jpeg,.webp,.xml')}
              ${arquivosMultiplos('boletos', 'Boletos', '.pdf,.png,.jpg,.jpeg,.webp')}
              <span class="sub campo largo" data-docs-ajuda></span></div>` },
            { nome: 'observacoes', rotulo: 'Observações', tipo: 'textarea', max: 1000 },
          ],
          valores: { como_pago: 'EMPRESA', valor_total: i.cotacao_total, data_compra: hojeISO(), previsao_entrega: prazo },
          botao: 'Registrar compra',
          aoMontar: (_dlg, form) => { formCompra = form; ligarComoPago(form, pessoas); },
          aoEnviar: async (d, opId) => {
            const modo = d.como_pago;
            delete d.como_pago;
            const pago = await lerComoPago(formCompra);
            const anexos = [...await enviarVarios(formCompra, 'nfes', 'NFE'), ...await enviarVarios(formCompra, 'boletos', 'BOLETO')];
            if (modo === 'FUNCIONARIO') delete d.vencimento;
            const r = await api('/api/compras', { metodo: 'POST', opId, dados: { ...d, ...pago, item_id: i.id, anexos } });
            const reembolsos = (pago.quem_paga === 'FUNCIONARIO' ? 1 : 0) + pago.despesas.length;
            avisar(reembolsos > 1 ? `Compra registrada e ${reembolsos} reembolsos gerados.` : reembolsos ? 'Compra registrada e reembolso gerado.' : 'Compra registrada.');
            await carregar();
            return r;
          },
        });
      },
    });
    await carregar();
    return { recarregar: carregar };
  },
};

// =====================================================================
// Partes da compra pagas por funcionário cujo reembolso ainda não teve pagamento registrado:
// Suprimentos pode corrigir quem pagou. Valor '' = valor da compra; número = despesa à parte.
const REEMBOLSO_ABERTO = ['AGUARDANDO_APROVACAO', 'APROVADO', 'CORRECAO'];
function partesCorrigiveis(c) {
  const partes = [];
  if (c.quem_paga === 'FUNCIONARIO' && (!c.reembolso || (!c.reembolso.pago && REEMBOLSO_ABERTO.includes(c.reembolso.estado)))) {
    partes.push({ valor: '', rotulo: `Valor da compra · pago por ${c.funcionario_nome || 'ninguém informado'}${c.reembolso ? ` (${c.reembolso.codigo})` : ''}` });
  }
  for (const x of c.despesas || []) {
    if (x.quem_paga === 'FUNCIONARIO' && (!x.reembolso_id || (!x.reembolso_pago && REEMBOLSO_ABERTO.includes(x.reembolso_estado)))) {
      partes.push({ valor: String(x.id), rotulo: `${x.descricao || ({ FRETE: 'Frete', PRODUTO: 'Produto', OUTRO: 'Despesa' })[x.tipo]} · ${moeda(x.valor)} · pago por ${x.funcionario_nome}${x.reembolso_codigo ? ` (${x.reembolso_codigo})` : ''}` });
    }
  }
  return c.situacao === 'CANCELADO' ? [] : partes;
}

export const acompanhamento = {
  titulo: 'Acompanhamento',
  ver: () => pode('suprimentos'),
  entidades: ['compra', 'inspecao'],
  async montar(el) {
    let aba = 'andamento';
    let dados = [];
    const edita = pode('suprimentos');
    // Reembolso: compra paga por funcionário gera reembolso; paga pela empresa, não.
    const filtros = await criarFiltros({ busca: 'Pedido, item, fornecedor, rastreio ou centro de custo', extras: [
      { nome: 'reembolso', rotulo: 'Reembolso', todos: 'Todas', opcoes: [['SIM', 'Com reembolso (funcionário pagou)'], ['NAO', 'Sem reembolso (empresa pagou)']] },
      { nome: 'docs', rotulo: 'Documentos', todos: 'Todas', opcoes: [['PEDIDOS', 'O Financeiro pediu NF ou boleto']] },
    ] });
    const ler = {
      texto: (c) => `${c.nome} ${c.pedido_codigo} ${c.fornecedor} ${c.rastreio || ''} ${c.funcionario_nome || ''} ${c.centro_codigo || ''} ${c.centro_nome}`,
      centro: (c) => c.centro_id, data: (c) => c.data_compra || c.criado_em, reembolso: (c) => (c.quem_paga === 'FUNCIONARIO' || (c.despesas || []).some((x) => x.quem_paga === 'FUNCIONARIO') ? 'SIM' : 'NAO'),
      docs: (c) => (c.docs_pedidos ? 'PEDIDOS' : ''),
    };
    const NOME_DOC = { NFE: 'nota fiscal', BOLETO: 'boleto' };
    const docsFaltantes = documentosFaltantesCompra;
    const rotuloDocumento = c => docsFaltantes(c).length === 1 && docsFaltantes(c)[0] === 'BOLETO' ? 'Anexar boleto' : !(c.documentos || []).includes('NFE') ? 'Anexar a nota fiscal' : 'Anexar NFe ou boleto';
    el.innerHTML = h`${cabecalho('Acompanhamento', 'Compras feitas: previsão, rastreio, chegada, pagamento e tratativas.')}
      <div data-abas></div><div data-filtros></div><div data-corpo></div>`.toString();
    const atrasada = (c) => c.previsao_entrega && c.previsao_entrega < hojeISO() && ['COMPRADO', 'EM_TRANSPORTE', 'PARCIAL'].includes(c.situacao);
    // Compras vindas da planilha antiga podem estar sem quantidade: nunca mostrar "0 de 0".
    const semQuantidade = (c) => !(Number(c.quantidade) > 0);
    // Mudar a quantidade comprada (decisão de 14/12/2026): ainda sem pagamento (paga por funcionário: o
    // reembolso dele ainda não pago, que muda junto), sem outra mudança esperando aprovação.
    // Serviço e compra antiga sem quantidade ficam de fora.
    const reembolsoAberto = (c) => c.reembolso && !c.reembolso.pago && !['PAGO', 'CANCELADO', 'RECUSADO'].includes(c.reembolso.estado);
    const podeMudarQtd = (c) => !semQuantidade(c) && !ehServico(c) && !c.alteracao_quantidade
      && (c.quem_paga === 'EMPRESA' ? !(Number(c.pago) > 0) && !c.pago_em && !c.pago_legado : reembolsoAberto(c));
    const mudancaPendente = (c) => {
      const m = c.alteracao_quantidade;
      return m ? h`<span class="sub"><span class="selo alerta" title="Acima do valor aprovado: espera o Gerente e o Diretor. O Financeiro só paga depois da decisão.">Nova quantidade em aprovação</span></span>
        <span class="sub">${num(m.quantidade_antes)} → ${num(m.quantidade)} ${c.unidade} · ${moeda(m.total)}</span>` : '';
    };
    const desenhar = () => {
      el.querySelector('[data-abas]').innerHTML = abas([['andamento', 'Em andamento'], ['entregues', 'Entregues'], ['canceladas', 'Canceladas']], aba).toString();
      const linhas = dados.filter((c) => filtros.passa(c, ler));
      el.querySelector('[data-corpo]').innerHTML = tabela({
        linhas,
        vazio: filtros.ativo() ? 'Nenhuma compra com esses filtros.' : 'Nenhuma compra aqui.',
        classeLinha: (c) => (atrasada(c) ? 'atraso' : ''),
        colunas: [
          { titulo: 'Item', ordem: (c) => c.nome, valor: (c) => h`<a href="#" data-item="${c.item_id}" class="forte">${c.nome}</a><span class="sub">${c.centro_nome}</span>${codigoPequeno(c.pedido_codigo, `#/pedido?id=${c.pedido_id}`)}` },
          { titulo: 'Fornecedor', ordem: (c) => c.fornecedor, valor: (c) => h`${c.fornecedor}<span class="sub">${c.numero_pedido_fornecedor || ''}</span>
            ${docsFaltantes(c).length ? h`<span class="selo perigo">Financeiro pediu ${docsFaltantes(c).map((t) => NOME_DOC[t]).join(' e ')}</span><span class="sub">em ${dataBR(c.docs_pedidos.em)}${c.docs_pedidos.observacao ? ` · ${c.docs_pedidos.observacao}` : ''}</span>` : ''}` },
          { titulo: 'Valor', classe: 'num', ordem: (c) => Number(c.valor_total), valor: (c) => h`${moeda(c.valor_total)}<span class="sub">${c.quem_paga === 'FUNCIONARIO' ? `pago por ${c.funcionario_nome || 'funcionário não informado'}` : (c.pago_em ? `pago em ${dataBR(c.pago_em)}` : c.pago_legado ? 'pago no histórico · data não informada' : 'aguardando pagamento')}</span>${(c.despesas || []).length ? h`<details class="sub"><summary>+ ${c.despesas.length} ${c.despesas.length > 1 ? 'despesas à parte' : 'despesa à parte'}</summary>${linhasPagamento(c)}</details>` : ''}` },
          { titulo: 'Situação', ordem: (c) => c.situacao, valor: (c) => h`${selo(COMPRA, c.situacao)}${!ehServico(c) && !['ENTREGUE', 'CANCELADO'].includes(c.situacao) && !(c.documentos || []).includes('NFE')
            ? h`<span class="sub"><span class="selo alerta" title="Anexe a nota fiscal para poder registrar a chegada">Sem nota fiscal</span></span>` : ''}${semQuantidade(c)
            ? h`<span class="sub"><span class="selo alerta">Quantidade não informada</span></span>`
            : ehServico(c) ? h`<span class="sub">${c.situacao === 'ENTREGUE' ? 'serviço prestado' : 'serviço: quem pediu confirma quando terminar'}</span>`
            : h`<span class="sub">${num(Number(c.recebido) - Number(c.reprovado))} de ${num(Number(c.quantidade) - Number(c.quantidade_cancelada))} ${c.unidade} aceitos</span>`}${mudancaPendente(c)}` },
          { titulo: 'Previsão', ordem: (c) => c.previsao_entrega || '9999', valor: (c) => h`${dataBR(c.previsao_entrega) || '—'}${atrasada(c) ? h`<span class="sub texto-perigo">atrasada</span>` : ''}${c.rastreio ? h`<span class="sub">${c.transportadora} ${c.rastreio}</span>` : ''}` },
          { titulo: '', valor: (c) => {
            if (!edita || c.situacao === 'CANCELADO') return acoes([], [{ acao: 'historico', id: c.id, rotulo: 'Histórico' }]);
            // Serviço não tem chegada: quem pediu (ou o técnico da OM) confirma que foi prestado.
            const servico = ehServico(c);
            // A nota libera a etapa física. Um boleto pendente não bloqueia chegada nem
            // mantém "anexar nota" como ação principal; serviços seguem para confirmação.
            const semNota = !(c.documentos || []).includes('NFE');
            const docPrincipal = semNota || c.situacao === 'ENTREGUE';
            const emInspecao = c.situacao === 'AGUARDANDO_INSPECAO';
            const chegadaNoMenu = emInspecao && !semNota && !servico && !semQuantidade(c);
            return acoes(
            [docPrincipal ? { acao: 'documento', id: c.id, rotulo: rotuloDocumento(c), principal: true }
              : semQuantidade(c) ? { acao: 'quantidade', id: c.id, rotulo: 'Informar quantidade', principal: true }
              : emInspecao ? { acao: 'verInspecao', id: c.id, rotulo: 'Ver inspeção', principal: true }
              : servico ? { acao: 'verServico', id: c.id, rotulo: 'Ver confirmação do serviço', principal: true }
              : { acao: 'chegada', id: c.id, rotulo: 'Registrar chegada', principal: true }],
            [c.situacao !== 'ENTREGUE' && { acao: 'atualizar', id: c.id, rotulo: 'Atualizar previsão e rastreio' },
              chegadaNoMenu && { acao: 'chegada', id: c.id, rotulo: 'Registrar chegada' },
              !docPrincipal && { acao: 'documento', id: c.id, rotulo: rotuloDocumento(c) },
              podeMudarQtd(c) && { acao: 'mudarQtd', id: c.id, rotulo: Number(c.valor_aprovado)>0 && Number(c.valor_total)>Number(c.valor_aprovado)+0.009 ? 'Regularizar valor acima do aprovado' : 'Mudar quantidade comprada' },
              estado.usuario.adm && { acao:'categoriaItem',id:c.id,rotulo:'Corrigir categoria (ADM)' },
              { acao: 'despesa', id: c.id, rotulo: 'Lançar frete ou outra despesa' },
              partesCorrigiveis(c).length && { acao: 'quemPagou', id: c.id, rotulo: 'Corrigir quem pagou' },
              { acao: 'devolucao', id: c.id, rotulo: 'Registrar devolução de valor' },
              Number(c.recebido) === 0 && { acao: 'recotar', id: c.id, rotulo: 'Comprar em outro fornecedor' },
              Number(c.recebido) === 0 && { acao: 'cancelar', id: c.id, rotulo: 'Cancelar compra', perigo: true },
              { acao: 'historico', id: c.id, rotulo: 'Histórico' }],
            );
          } },
        ],
      }).toString();
    };
    const carregar = async () => { dados = await api(`/api/compras?aba=${aba}`); desenhar(); };
    filtros.montar(el.querySelector('[data-filtros]'), desenhar);
    ligarDetalhe(el);
    const compra = (id) => dados.find((c) => String(c.id) === id);
    aoClicar(el, {
      aba: async (a) => { aba = a; await carregar(); },
      historico: (id) => { const c = compra(id); verHistorico('compra', c.id, `${c.nome} (${c.pedido_codigo})`); },
      atualizar: (id) => {
        const c = compra(id);
        return formulario({
          titulo: `Acompanhamento: ${c.nome}`,
          campos: [
            { nome: 'previsao_entrega', rotulo: 'Previsão de entrega', tipo: 'data' },
            { nome: 'numero_pedido_fornecedor', rotulo: 'Nº do pedido no fornecedor', max: 80 },
            { nome: 'transportadora', rotulo: 'Transporte', max: 120, placeholder: 'Ex.: Correios, Jadlog, retirada' },
            { nome: 'rastreio', rotulo: 'Código de rastreio', max: 120 },
            { nome: 'em_transporte', rotulo: 'Já foi despachado (em transporte)', tipo: 'checkbox', largo: true },
            { nome: 'observacoes', rotulo: 'Observações', tipo: 'textarea', max: 1000 },
          ],
          valores: { ...c, em_transporte: c.situacao === 'EM_TRANSPORTE' },
          aoEnviar: async (d, opId) => { const r = await api(`/api/compras/${c.id}/acompanhamento`, { metodo: 'PUT', opId, dados: { ...d, versao: c.versao } }); avisar('Acompanhamento atualizado.'); await carregar(); return r; },
        });
      },
      quantidade: (id) => {
        const c = compra(id);
        return formulario({
          titulo: `Quantidade comprada: ${c.nome}`,
          descricao: `Esta compra veio da planilha antiga sem a quantidade. ${Number(c.item_quantidade) > 0 ? `O item foi pedido com ${num(c.item_quantidade)} ${c.unidade}.` : ''}`,
          campos: [{ nome: 'quantidade', rotulo: `Quantidade comprada (${c.unidade})`, tipo: 'decimal', obrigatorio: true }],
          valores: { quantidade: Number(c.item_quantidade) > 0 ? c.item_quantidade : '' },
          botao: 'Salvar',
          aoEnviar: async (d, opId) => { const r = await api(`/api/compras/${c.id}/quantidade`, { metodo: 'POST', opId, dados: { ...d, versao: c.versao } }); avisar('Quantidade registrada.'); await carregar(); return r; },
        });
      },
      chegada: async (id) => {
        const c = compra(id);
        const saldo = Number(c.quantidade) - Number(c.quantidade_cancelada) - (Number(c.recebido) - Number(c.reprovado));
        // Chegou a mais por erro na quantidade da compra (decisão de 15/12/2026): só Suprimentos corrige, junto
        // com a chegada, e diz se o valor mudou. Mesmas regras de "Mudar quantidade comprada"; compra já paga
        // só corrige a quantidade sem mudar o valor.
        const paga = c.quem_paga === 'EMPRESA' ? Boolean(Number(c.pago) > 0 || c.pago_em || c.pago_legado) : Boolean(c.reembolso?.pago || c.reembolso?.estado === 'PAGO');
        const podeCorrigir = pode('suprimentos') && !semQuantidade(c) && !ehServico(c) && !c.alteracao_quantidade
          && (c.quem_paga === 'EMPRESA' || (c.reembolso && !['CANCELADO', 'RECUSADO'].includes(c.reembolso.estado)));
        const despesas = (c.despesas || []).reduce((t, x) => t + Number(x.valor), 0);
        const produto = Math.round((Number(c.valor_total) - despesas) * 100) / 100;
        const unitario = Number(c.quantidade) > 0 ? produto / Number(c.quantidade) : 0;
        const referencia = Number(c.valor_aprovado) > 0 ? Number(c.valor_aprovado) : Number(c.valor_total);
        const ree = c.quem_paga === 'EMPRESA' ? null : c.reembolso;
        return formulario({
          titulo: `Registrar chegada: ${c.nome}`,
          descricao: `Falta receber ${num(Math.max(saldo, 0))} ${c.unidade}. Decida se o material precisa de inspeção: com inspeção, a pessoa escolhida aprova ou reprova as unidades; sem inspeção, você mesmo dá a entrada no estoque.`,
          campos: [
            { nome: 'quantidade', rotulo: `Quantidade que chegou (${c.unidade})`, tipo: 'decimal', obrigatorio: true },
            { nome: 'data', rotulo: 'Data da chegada', tipo: 'data', obrigatorio: true },
            { nome: 'precisa_inspecao', rotulo: 'Precisa de inspeção?', tipo: 'select', vazio: false, largo: true,
              opcoes: [{ valor: 'true', rotulo: 'Sim: encaminhar para alguém inspecionar' }, { valor: 'false', rotulo: 'Não: dar entrada direto no estoque' }] },
            { nome: 'inspetor_id', rotulo: 'Quem inspeciona', tipo: 'select', opcoes: await opcoesPessoas(), largo: true, ajuda: 'A pessoa recebe o aviso e a inspeção aparece em Minhas › Inspeções.' },
            { nome: 'motivo_a_mais', rotulo: 'Por que chegou a mais?', tipo: 'select', vazio: false, largo: true,
              opcoes: [{ valor: 'BONIFICACAO', rotulo: 'Bonificação ou envio a mais do fornecedor' },
                ...(podeCorrigir ? [{ valor: 'QUANTIDADE_ERRADA', rotulo: 'A quantidade da compra estava errada' }] : [])] },
            { nome: 'valor_mudou', rotulo: paga ? 'O valor da compra (já paga) não muda' : 'O valor da compra mudou?', tipo: 'select', vazio: false,
              opcoes: [{ valor: 'false', rotulo: `Não, continua ${moeda(produto)}` }, ...(paga ? [] : [{ valor: 'true', rotulo: 'Sim, mudou' }])] },
            { nome: 'valor', rotulo: 'Novo valor do produto (R$)', tipo: 'moeda' },
            { nome: 'a_mais', tipo: 'html', largo: true, html: h`<p class="nota alerta" data-a-mais hidden></p>` },
            { nome: 'observacoes', rotulo: 'Observações', tipo: 'textarea', max: 1000 },
          ],
          valores: { quantidade: Math.max(saldo, 0) || '', data: hojeISO(), precisa_inspecao: 'true', motivo_a_mais: 'BONIFICACAO', valor_mudou: 'false' },
          botao: 'Registrar chegada',
          aoMontar: (_dlg, form) => {
            const rotulo = (nome) => form.querySelector(`label[for="c-${nome}"]`);
            const campo = rotulo('inspetor_id');
            const ver = () => { campo.hidden = form.elements.precisa_inspecao.value !== 'true'; };
            form.elements.precisa_inspecao.addEventListener('change', ver);
            ver();
            const aviso = form.querySelector('[data-a-mais]');
            let valorEditado = false;
            const conferirAMais = () => {
              const qtd = valorBR(form.elements.quantidade.value);
              const extra = Math.round((qtd - Math.max(saldo, 0)) * 1000) / 1000;
              const corrige = extra > 0 && form.elements.motivo_a_mais.value === 'QUANTIDADE_ERRADA';
              const mudou = corrige && form.elements.valor_mudou.value === 'true';
              const novaQtd = Math.round((Number(c.quantidade) + Math.max(extra, 0)) * 1000) / 1000;
              rotulo('motivo_a_mais').hidden = !(extra > 0);
              rotulo('valor_mudou').hidden = !corrige;
              rotulo('valor').hidden = !mudou;
              form.elements.valor.required = mudou;
              if (mudou && !valorEditado) form.elements.valor.value = (Math.round(unitario * novaQtd * 100) / 100).toFixed(2).replace('.', ',');
              form.elements.observacoes.required = extra > 0 && !corrige;
              aviso.hidden = !(extra > 0);
              if (!(extra > 0)) return;
              if (!corrige) {
                aviso.className = 'nota alerta';
                aviso.textContent = `Chegou ${num(extra)} ${c.unidade} a mais do que falta receber. Explique nas observações. O que veio a mais entra no estoque com o mesmo valor unitário da compra, e quem pediu e Suprimentos são avisados.`;
                return;
              }
              const v = mudou ? valorBR(form.elements.valor.value) : produto;
              const total = Math.round((v + despesas) * 100) / 100;
              const acima = mudou && !ree && total > referencia + 0.009;
              aviso.className = acima ? 'nota alerta' : 'nota';
              aviso.textContent = `A compra passa de ${num(c.quantidade)} para ${num(novaQtd)} ${c.unidade}${mudou ? `, produto ${moeda(produto)} → ${moeda(v)}` : ''}.`
                + (ree ? ` O reembolso ${ree.codigo} muda junto.`
                  : acima ? ` Acima do aprovado (${moeda(referencia)}): vai para a aprovação do Gerente e do Diretor; o pagamento e a entrada no estoque esperam a decisão.` : '');
            };
            form.elements.valor.addEventListener('input', () => { valorEditado = true; conferirAMais(); });
            for (const nome of ['quantidade', 'motivo_a_mais', 'valor_mudou']) form.elements[nome].addEventListener(nome === 'quantidade' ? 'input' : 'change', conferirAMais);
            conferirAMais();
          },
          aoEnviar: async (d, opId) => {
            delete d.a_mais;
            const precisa = d.precisa_inspecao === 'true';
            if (precisa && !d.inspetor_id) throw new Error('Escolha quem vai inspecionar.');
            const corrige = d.motivo_a_mais === 'QUANTIDADE_ERRADA';
            const dados = { ...d, precisa_inspecao: precisa, inspetor_id: precisa ? d.inspetor_id : '', valor_mudou: corrige && d.valor_mudou === 'true' };
            if (!dados.valor_mudou) delete dados.valor;
            const r = await api(`/api/compras/${c.id}/recebimentos`, { metodo: 'POST', opId, dados });
            const qtdTxt = r.correcao ? (r.correcao.aprovacao ? ` A nova quantidade foi para a aprovação do ${r.correcao.etapa}; o pagamento e a entrada no estoque esperam a decisão.` : ' Quantidade da compra corrigida.') : '';
            avisar((precisa ? 'Chegada registrada e encaminhada para inspeção.' : 'Chegada registrada sem inspeção. Dê a entrada no estoque em Inspeções.') + qtdTxt);
            await carregar(); return r;
          },
        });
      },
      documento: (id) => anexarDocumentoCompra(compra(id), carregar),
      categoriaItem:(id)=>corrigirCategoriaItem(compra(id).item_id,carregar),
      verServico: (id) => { const c=compra(id);location.hash=c.manutencao_id ? `#/om?id=${c.manutencao_id}` : `#/pedido?id=${c.pedido_id}`; },
      verInspecao: () => { location.hash='#/inspecoes'; },
      // Nova quantidade: o valor do produto vem calculado pelo preço unitário da compra e Suprimentos confere.
      // Até o aprovado, vale na hora; acima, espera o Gerente e o Diretor (e o Financeiro só paga depois).
      mudarQtd: (id) => {
        const c = compra(id);
        const despesas = (c.despesas || []).reduce((s, x) => s + Number(x.valor), 0);
        const produto = Math.round((Number(c.valor_total) - despesas) * 100) / 100;
        const unitario = produto / Number(c.quantidade);
        const aceitos = Number(c.recebido) - Number(c.reprovado);
        const referencia = Number(c.valor_aprovado) > 0 ? Number(c.valor_aprovado) : Number(c.valor_total);
        const ree = c.quem_paga === 'EMPRESA' ? null : c.reembolso;
        return formulario({
          titulo: `Mudar quantidade comprada: ${c.nome}`,
          descricao: `Comprado: ${num(c.quantidade)} ${c.unidade} por ${moeda(produto)} (${moeda(unitario)} por ${c.unidade})${despesas ? `, mais ${moeda(despesas)} de frete e despesas à parte` : ''}. ${aceitos > 0 ? `Já foram aceitos ${num(aceitos)} ${c.unidade}: a quantidade não fica abaixo disso. ` : ''}${ree
            ? `Paga por ${c.funcionario_nome || 'funcionário'}: o reembolso ${ree.codigo} muda junto. Se o valor subir, ele volta para aprovação.`
            : `Até o valor aprovado (${moeda(referencia)}), a mudança vale na hora. Acima, ela espera o Gerente e o Diretor do centro, e o Financeiro só paga depois da decisão.`}`,
          campos: [
            { nome: 'quantidade', rotulo: `Nova quantidade (${c.unidade})`, tipo: 'decimal', obrigatorio: true },
            { nome: 'valor', rotulo: 'Novo valor do produto (R$)', tipo: 'moeda', obrigatorio: true,
              ajuda: 'Vem calculado pelo preço unitário da compra. Corrija se o fornecedor cobrou diferente. O frete e as despesas à parte continuam como estão.' },
            { nome: 'aviso_qtd', tipo: 'html', largo: true, html: h`<p class="nota" data-aviso-qtd hidden></p>` },
          ],
          pedirMotivo: 'Motivo da mudança',
          botao: 'Mudar quantidade',
          aoMontar: (_dlg, form) => {
            let editado = false;
            const aviso = form.querySelector('[data-aviso-qtd]');
            const conferir = () => {
              const v = valorBR(form.elements.valor.value);
              aviso.hidden = !(v > 0);
              if (!(v > 0)) return;
              const total = Math.round((v + despesas) * 100) / 100;
              if (ree) {
                const sobe = v > produto + 0.009;
                aviso.className = sobe && ree.estado === 'APROVADO' ? 'nota alerta' : 'nota';
                aviso.textContent = `Produto ${moeda(produto)} → ${moeda(v)}.${sobe && ree.estado === 'APROVADO' ? ` O ${ree.codigo} volta para aprovação.` : ''}`;
                return;
              }
              const acima = total > referencia + 0.009;
              aviso.className = acima ? 'nota alerta' : 'nota';
              aviso.textContent = acima
                ? `Novo total ${moeda(total)}, acima do aprovado (${moeda(referencia)}): vai para a aprovação do Gerente e do Diretor. Até a decisão, a compra segue como está.`
                : `Novo total ${moeda(total)}, dentro do aprovado (${moeda(referencia)}): a mudança vale na hora.`;
            };
            form.elements.valor.addEventListener('input', () => { editado = true; conferir(); });
            form.elements.quantidade.addEventListener('input', () => {
              const qtd = valorBR(form.elements.quantidade.value);
              if (!editado && qtd > 0) form.elements.valor.value = (Math.round(unitario * qtd * 100) / 100).toFixed(2).replace('.', ',');
              conferir();
            });
          },
          aoEnviar: async (d, opId) => {
            const r = await api(`/api/compras/${c.id}/alterar-quantidade`, { metodo: 'POST', opId, dados: { ...d, versao: c.versao } });
            avisar(r.aprovacao ? `Mudança enviada para a aprovação do ${r.etapa}. Até a decisão, a compra segue como estava.`
              : r.reembolso ? `Quantidade mudada. ${r.reembolso.codigo}: ${moeda(r.reembolso.total)}${r.reembolso.estado === 'AGUARDANDO_APROVACAO' && ree?.estado === 'APROVADO' ? ', de volta para aprovação' : ''}.` : 'Quantidade mudada.');
            await carregar(); return r;
          },
        });
      },
      despesa: (id) => lancarDespesa(compra(id), carregar),
      quemPagou: async (id) => {
        const c = compra(id);
        const partes = partesCorrigiveis(c);
        const pessoas = await opcoesPessoas();
        return formulario({
          titulo: `Corrigir quem pagou: ${c.nome}`,
          descricao: `${partes.length === 1 ? `${partes[0].rotulo}. ` : ''}Vale enquanto o Financeiro não registrou o pagamento do reembolso. O reembolso passa para a pessoa certa; as duas são avisadas e a troca fica no histórico.`,
          campos: [
            partes.length > 1 && { nome: 'parte', rotulo: 'O que foi pago', tipo: 'select', vazio: false, largo: true, opcoes: partes.map((p) => ({ valor: p.valor, rotulo: p.rotulo })) },
            { nome: 'funcionario_id', rotulo: 'Quem pagou de verdade', tipo: 'select', obrigatorio: true, largo: true, opcoes: pessoas },
            { nome: 'motivo', rotulo: 'Motivo da correção', tipo: 'textarea', obrigatorio: true, max: 500 },
          ].filter(Boolean),
          valores: { parte: partes[0].valor },
          botao: 'Corrigir',
          aoEnviar: async (d, opId) => {
            const r = await api(`/api/compras/${c.id}/quem-pagou`, { metodo: 'POST', opId, dados: { despesa_id: (partes.length > 1 ? d.parte : partes[0].valor) || '', funcionario_id: d.funcionario_id, motivo: d.motivo, versao: c.versao } });
            avisar(r.reembolso ? `Corrigido. O ${r.reembolso} passou para a pessoa certa.` : 'Corrigido.');
            await carregar(); return r;
          },
        });
      },
      devolucao: (id) => {
        const c = compra(id);
        return formulario({
          titulo: `Devolução de valor: ${c.nome}`,
          descricao: `Valor da compra ${moeda(c.valor_total)}; já devolvido ${moeda(c.devolvido)}. A devolução reduz o valor devido e o custo do projeto.`,
          campos: [{ nome: 'valor', rotulo: 'Valor devolvido (R$)', tipo: 'moeda', obrigatorio: true }, { nome: 'data', rotulo: 'Data', tipo: 'data', obrigatorio: true }],
          valores: { data: hojeISO() },
          pedirMotivo: 'Motivo da devolução',
          aoEnviar: async (d, opId) => { const r = await api(`/api/compras/${c.id}/devolucoes`, { metodo: 'POST', opId, dados: d }); avisar('Devolução registrada.'); await carregar(); return r; },
        });
      },
      cancelar: async (id) => {
        const c = compra(id);
        const { efeitos } = await api(`/api/compras/${c.id}/efeitos-cancelamento`);
        return confirmar({
          titulo: `Cancelar a compra de ${c.nome}`, descricao: 'O item continua aprovado e pode ser comprado de novo.', motivo: true, perigo: true, botao: 'Cancelar compra', efeitos,
          aoEnviar: async (m, opId) => { const r = await api(`/api/compras/${c.id}/cancelar`, { metodo: 'POST', opId, dados: { motivo: m, versao: c.versao } }); avisar('Compra cancelada.'); await carregar(); return r; },
        });
      },
      recotar: async (id) => {
        const c = compra(id);
        const { efeitos } = await api(`/api/compras/${c.id}/efeitos-cancelamento`);
        return confirmar({
          titulo: `Comprar ${c.nome} em outro fornecedor`, descricao: 'Esta compra é cancelada e o item volta para Cotações. A nova proposta passa de novo pela aprovação comercial.', motivo: true, botao: 'Voltar para cotação', efeitos,
          aoEnviar: async (m, opId) => { const r = await api(`/api/compras/${c.id}/recotar`, { metodo: 'POST', opId, dados: { motivo: m, versao: c.versao } }); avisar('Item devolvido para cotação.'); await carregar(); return r; },
        });
      },
    });
    await carregar();
    return { recarregar: carregar };
  },
};

// =====================================================================
// Inspeções (tela única, para todos): "Minhas" (atribuídas à pessoa) e, para Suprimentos e Estoque, "Todas".
// Os endereços antigos (Minhas inspeções, Suprimentos › Inspeções) levam a esta tela.
export const inspecoes = {
  titulo: 'Inspeções',
  entidades: ['inspecao', 'compra'],
  async montar(el, params) {
    const veTodas = pode('suprimentos', 'estoque');
    let aba = 'pendentes';
    const pedido = params?.get('escopo');
    let escopo = veTodas && (pedido === 'todas' || (pedido !== 'minhas' && !estado.pendencias?.inspecoes)) ? 'todas' : 'minhas';
    let dados = [];
    const filtros = await criarFiltros({ busca: 'Item, pedido, fornecedor, inspetor ou centro de custo' });
    const ler = {
      texto: (x) => `${x.nome} ${x.pedido_codigo} ${x.fornecedor} ${x.inspetor_nome || ''} ${x.centro_codigo || ''} ${x.centro_nome}`,
      centro: (x) => x.centro_id, data: (x) => x.data_chegada,
    };
    el.innerHTML = h`${cabecalho('Inspeções', veTodas ? 'Inspeções atribuídas a você e todas as inspeções. Só a quantidade aprovada entra no estoque; as unidades com defeito seguem a tratativa (troca, devolução ou nova cotação).' : 'Inspeções atribuídas a você. Confira o que chegou: só a quantidade aprovada entra no estoque.',
      '')}
      <div data-abas></div><div data-filtros></div><div data-corpo></div>`.toString();
    const desenhar = () => {
      el.querySelector('[data-abas]').innerHTML = h`${veTodas ? h`<div class="segmentos"><div role="group" aria-label="De quem">${[['minhas', 'Minhas'], ['todas', 'Todas']].map(([v, r]) => h`<button type="button" class="segmento" data-acao="escopo" data-id="${v}" aria-pressed="${String(escopo === v)}">${r}</button>`)}</div></div>` : ''}${abas([['pendentes', 'Pendentes'], ['concluidas', 'Concluídas']], aba)}`.toString();
      el.querySelector('[data-corpo]').innerHTML = tabela({
        linhas: dados.filter((x) => filtros.passa(x, ler)),
        vazio: filtros.ativo() ? 'Nenhuma inspeção com esses filtros.' : aba === 'pendentes' ? 'Nenhuma inspeção pendente.' : 'Nenhuma inspeção concluída.',
        colunas: [
          { titulo: 'Item', valor: (x) => h`<strong>${x.nome}</strong><span class="sub"><a href="#/pedido?id=${x.pedido_id}">${x.pedido_codigo}</a> · ${x.fornecedor}</span>` },
          { titulo: 'Chegou', classe: 'num', valor: (x) => h`${num(x.quantidade)} ${x.unidade}<span class="sub">${dataBR(x.data_chegada)}</span>` },
          { titulo: 'Inspetor', valor: (x) => h`${x.inspetor_nome || '—'}${x.dispensada ? h`<span class="sub">categoria sem inspeção</span>` : ''}` },
          aba === 'pendentes'
            ? { titulo: 'Centro de custo', valor: (x) => x.centro_nome }
            : { titulo: 'Resultado', valor: (x) => h`${num(x.aprovada)} aprovada(s)${Number(x.reprovada) ? h`<span class="sub texto-perigo">${num(x.reprovada)} reprovada(s): ${x.tratativa?.toLowerCase()}</span>` : ''}<span class="sub">${x.itens_estoque} no estoque</span>` },
          { titulo: '', valor: (x) => (aba === 'pendentes' && (x.inspetor_id === estado.usuario.id || pode('suprimentos', 'estoque'))
            ? acoes([{ acao: 'inspecionar', id: x.id, rotulo: x.dispensada ? 'Dar entrada' : 'Inspecionar', principal: true }]) : '') },
        ],
      }).toString();
    };
    const carregar = async () => { dados = await api(`/api/inspecoes?aba=${aba === 'pendentes' ? 'pendentes' : 'concluidas'}${escopo === 'minhas' ? '&minhas=1' : ''}`); desenhar(); };
    filtros.montar(el.querySelector('[data-filtros]'), desenhar);
    aoClicar(el, {
      aba: async (a) => { aba = a; await carregar(); },
      escopo: async (e) => { escopo = e; await carregar(); },
      inspecionar: async (id) => inspecionar(dados.find((x) => String(x.id) === id), carregar),
    });
    await carregar();
    return { recarregar: carregar };
  },
};

export async function inspecionar(x, aoConcluir) {
  const [locais, projetos, todosCentros, responsaveis] = await Promise.all([opcoesLocais(), opcoesCentros('PROJETO'), opcoesCentros(), opcoesResponsaveis()]);
  const fracionavel = (await opcoesLista('UNIDADE')).find((u) => u.valor === x.unidade)?.fracionavel;
  const total = Number(x.quantidade);
  return dialogoEnvio({
    titulo: `${x.dispensada ? 'Entrada no estoque' : 'Inspeção'}: ${x.nome}`,
    descricao: `${x.pedido_codigo} · chegaram ${num(total)} ${x.unidade} de ${x.fornecedor}`,
    largo: true,
    botao: 'Concluir',
    corpo: h`<div class="campos">
      ${campoHtml({ nome: 'aprovada', rotulo: `Quantidade aprovada (${x.unidade})`, tipo: 'decimal', obrigatorio: true, desabilitado: x.dispensada, ajuda: x.dispensada ? 'Categoria sem inspeção: entra toda a quantidade.' : `O restante (de ${num(total)}) fica fora do estoque.` }, total)}
      <div class="campo" data-reprovacao hidden>
        ${campoHtml({ nome: 'tratativa', rotulo: 'Tratativa das unidades com defeito', tipo: 'select', obrigatorio: true, opcoes: [
          { valor: 'TROCA', rotulo: 'Troca: o fornecedor envia outra(s)' }, { valor: 'DEVOLUCAO', rotulo: 'Devolução: o fornecedor devolve o valor' },
          { valor: 'RECOTACAO', rotulo: 'Nova cotação em outro fornecedor' }] })}
      </div>
      ${campoHtml({ nome: 'observacoes', rotulo: 'Observações (descreva o defeito, se houver)', tipo: 'textarea', max: 1000 })}
      <fieldset class="campo largo destino-entrada" data-destino>
        <legend>O que fazer com o que foi aprovado? *</legend>
        <label class="opcao-destino"><input type="radio" name="destino_entrada" value="INVENTARIO" checked>
          <span><strong>Colocar no inventário</strong><small>O material fica guardado no estoque, num local, para ser usado depois.</small></span></label>
        <label class="opcao-destino"><input type="radio" name="destino_entrada" value="BAIXA">
          <span><strong>Dar baixa</strong><small>O material já vai ser usado: entra e sai na mesma hora para o centro de custo escolhido. Fica tudo registrado.</small></span></label>
      </fieldset>
      ${campoHtml({ nome: 'classificacao', rotulo: 'Classificação no estoque', tipo: 'select', obrigatorio: true, vazio: false, opcoes: [
        { valor: 'CON', rotulo: 'Consumível / Uso e Consumo (CON)' }, { valor: 'TEC', rotulo: 'Componente / Equipamento Técnico (TEC)' }, { valor: 'ATI', rotulo: 'Ativo / Bem Permanente (ATI)' }] })}
      <div class="campo" data-manut hidden>${campoHtml({ nome: 'manutencao', rotulo: 'Passível de manutenção (uma linha por unidade, com série)', tipo: 'checkbox' })}</div>
      ${campoHtml({ nome: 'nome_estoque', rotulo: 'Nome no estoque', max: 160, ajuda: 'O código curto do ID vem das duas primeiras palavras.' }, x.nome)}
      <div data-baixa hidden>${campoHtml({ nome: 'baixa_centro_id', rotulo: 'Baixa para', tipo: 'select', opcoes: todosCentros, vazio: false }, x.centro_id)}</div>
      <div data-baixa hidden>${campoHtml({ nome: 'etiquetado', rotulo: 'Confirmo que o material foi etiquetado (obrigatório quando o projeto exige)', tipo: 'checkbox' })}</div>
      <div data-inventario>${campoHtml({ nome: 'local_id', rotulo: 'Local', tipo: 'select', opcoes: locais, obrigatorio: true })}</div>
      <div data-inventario>${campoHtml({ nome: 'centro_destino_id', rotulo: 'Destinado a algum projeto?', tipo: 'select', opcoes: projetos, vazio: 'Não, uso geral' }, x.centro_tipo === 'PROJETO' ? x.centro_id : '')}</div>
      <div data-inventario>${campoHtml({ nome: 'referencia', rotulo: 'Modelo / referência', max: 200 })}</div>
      <div data-inventario>${campoHtml({ nome: 'responsavel', rotulo: 'Responsável pelo item', tipo: 'select', opcoes: responsaveis, vazio: 'Ninguém em especial' })}</div>
      <div data-inventario class="largo">${campoHtml({ nome: 'manual', rotulo: 'Manual: link, referência ou localização', max: 1000, largo: true })}</div>
      <div class="campo largo" data-series hidden></div>
    </div>`,
    aoMontar: (dlg, form) => {
      const baixaEscolhida = () => form.querySelector('input[name="destino_entrada"]:checked')?.value === 'BAIXA';
      const atualizar = () => {
        const ap = form.elements.aprovada.disabled ? total : Number(String(form.elements.aprovada.value).replace(/\./g, '').replace(',', '.')) || 0;
        dlg.querySelector('[data-reprovacao]').hidden = !(ap < total);
        const cls = form.elements.classificacao.value;
        dlg.querySelector('[data-manut]').hidden = cls !== 'ATI';
        // Dar baixa: escolhe o centro da baixa; local, destino e dados de guarda somem.
        // Sem nada aprovado, não há o que guardar nem baixar.
        dlg.querySelector('[data-destino]').hidden = !(ap > 0);
        const direto = baixaEscolhida() && ap > 0;
        dlg.querySelectorAll('[data-baixa]').forEach((c) => { c.hidden = !direto; });
        dlg.querySelectorAll('[data-inventario]').forEach((c) => { c.hidden = direto; });
        form.elements.local_id.required = !direto;
        const porUnidade = cls === 'TEC' || (cls === 'ATI' && form.elements.manutencao.checked);
        const caixa = dlg.querySelector('[data-series]');
        caixa.hidden = !porUnidade || !(ap > 0);
        if (porUnidade && ap > 0 && Number.isInteger(ap) && ap <= 200) {
          const atuais = [...caixa.querySelectorAll('input')].map((i) => i.value);
          caixa.innerHTML = h`<span>Número de série de cada unidade</span><small>Pode ficar em branco se o equipamento não tiver série: o sistema registra e avisa.</small>
            <div class="series">${Array.from({ length: ap }, (_v, k) => h`<input name="serie" placeholder="Unidade ${k + 1}" maxlength="80" value="${atuais[k] || ''}" aria-label="Série da unidade ${k + 1}">`)}</div>`.toString();
        }
      };
      form.addEventListener('input', atualizar);
      form.addEventListener('change', atualizar);
      atualizar();
      if (!fracionavel) form.elements.aprovada.setAttribute('inputmode', 'numeric');
    },
    aoEnviar: async (form, opId) => {
      const series = [...form.querySelectorAll('input[name="serie"]')].map((i) => i.value);
      const r = await api(`/api/inspecoes/${x.id}/concluir`, {
        metodo: 'POST',
        opId,
        dados: {
          versao: x.versao,
          aprovada: form.elements.aprovada.disabled ? total : form.elements.aprovada.value,
          tratativa: form.elements.tratativa?.value,
          observacoes: form.elements.observacoes.value,
          classificacao: form.elements.classificacao.value,
          manutencao: form.elements.manutencao?.checked,
          nome_estoque: form.elements.nome_estoque.value,
          local_id: form.elements.local_id.value,
          centro_destino_id: form.elements.centro_destino_id.value,
          baixa_direta: form.querySelector('input[name="destino_entrada"]:checked')?.value === 'BAIXA',
          baixa_centro_id: form.elements.baixa_centro_id.value,
          etiquetado: form.elements.etiquetado.checked,
          referencia: form.elements.referencia.value,
          responsavel: form.elements.responsavel.value,
          manual: form.elements.manual.value,
          series,
        },
      });
      const codigos = r.estoque.map((e) => e.codigo);
      avisar(r.baixa_direta ? `Inspeção concluída e baixa feita para ${r.baixa_direta}.`
        : codigos.length ? `Entrada no estoque: ${codigos.slice(0, 3).join(', ')}${codigos.length > 3 ? '…' : ''}` : 'Inspeção concluída.');
      if (r.sem_serie) avisar(`${r.sem_serie} unidade(s) sem número de série.`, 'erro');
      await aoConcluir();
      // Destinado a projeto: oferece a impressão das etiquetas.
      const destino = form.elements.centro_destino_id.value;
      if (codigos.length && destino && !r.baixa_direta) {
        const nomeProj = form.elements.centro_destino_id.selectedOptions[0].textContent.replace(/^PRJ-\d{3} /, '');
        const qtd = r.estoque.length > 1 ? r.estoque.length : Math.ceil(Number(r.estoque[0].manutencao ? 1 : form.elements.aprovada.value) || 1);
        setTimeout(() => {
          confirmar({
            titulo: 'Imprimir etiquetas?', descricao: `Os itens foram destinados a ${nomeProj}. Abrir a impressão de ${Math.min(qtd, 100)} etiqueta(s) com o nome do projeto?`, botao: 'Abrir etiquetas',
            aoEnviar: async () => { location.hash = `#/etiquetas?texto=${encodeURIComponent(nomeProj)}&qtd=${Math.min(qtd, 100)}`; return true; },
          });
        }, 100);
      }
      return r;
    },
  });
}

// Situação do pedido como um todo, para o filtro da Consulta.
const EM_APROVACAO = ['AGUARDANDO_NECESSIDADE', 'AGUARDANDO_DIRETOR_NECESSIDADE', 'AGUARDANDO_GESTOR', 'AGUARDANDO_DIRETOR'];
function grupoPedido(p) {
  const est = p.estados || [];
  if (p.cancelado || (est.length && est.every((e) => ['RECUSADO', 'CANCELADO'].includes(e)))) return 'cancelado';
  if (p.itens && p.entregues === p.itens) return 'entregue';
  if (est.includes('RASCUNHO')) return 'rascunho';
  if (est.includes('CORRECAO_SOLICITACAO')) return 'correcao';
  if (est.some((e) => EM_APROVACAO.includes(e))) return 'aprovacao';
  if (est.some((e) => ['NAO_ENVIADO', 'NOVA_COTACAO'].includes(e))) return 'cotacao';
  if (p.compras) return 'comprado';
  return 'aprovado';
}
const GRUPOS_PEDIDO = {
  aprovacao: 'Em aprovação', cotacao: 'Em cotação', aprovado: 'Aprovado para compra', comprado: 'Comprado',
  entregue: 'Entregue', correcao: 'Devolvido para correção', rascunho: 'Rascunho', cancelado: 'Cancelado ou recusado',
};

// =====================================================================
// Consulta: um produto por linha, do pedido à entrega, com números no topo e filtros simples
// (busca, status, projeto, origem e os meses da solicitação, da compra e do pagamento).
// Reembolsos ficam numa segunda aba.

// Status de cada produto em linguagem simples, com uma cor por tipo de situação:
// cinza = rascunho/encerrado, azul = em andamento, amarelo = esperando alguém, verde = concluído, vermelho = recusado.
const STATUS_CONSULTA = {
  RASCUNHO: ['Rascunho', 'off'],
  APROVACAO: ['Aguardando aprovação', 'alerta'],
  CORRECAO: ['Correção da solicitação', 'perigo'],
  COTACAO: ['Aguardando cotação', 'azul'],
  COTACAO_APROVACAO: ['Cotação em aprovação', 'alerta'],
  APROVADO: ['Aprovado para compra', 'azul'],
  PAGAMENTO: ['Aguardando pagamento', 'alerta'],
  COMPRADO: ['Comprado', 'azul'],
  TRANSPORTE: ['Em transporte', 'azul'],
  INSPECAO: ['Em inspeção', 'alerta'],
  PARCIAL: ['Entrega parcial', 'alerta'],
  ENTREGUE: ['Entregue', ''],
  RECUSADO: ['Recusado', 'perigo'],
  CANCELADO: ['Cancelado', 'off'],
};
function statusConsulta(i) {
  const c = i.compra_situacao;
  if (c === 'ENTREGUE') return 'ENTREGUE';
  if (c === 'AGUARDANDO_INSPECAO') return 'INSPECAO';
  if (c === 'PARCIAL') return 'PARCIAL';
  if (c === 'EM_TRANSPORTE') return 'TRANSPORTE';
  if (c === 'COMPRADO') return i.quem_paga === 'EMPRESA' && !i.pago_em && !i.pago_legado ? 'PAGAMENTO' : 'COMPRADO';
  return {
    RASCUNHO: 'RASCUNHO', AGUARDANDO_NECESSIDADE: 'APROVACAO', AGUARDANDO_DIRETOR_NECESSIDADE: 'APROVACAO',
    CORRECAO_SOLICITACAO: 'CORRECAO', NAO_ENVIADO: 'COTACAO', NOVA_COTACAO: 'COTACAO',
    AGUARDANDO_GESTOR: 'COTACAO_APROVACAO', AGUARDANDO_DIRETOR: 'COTACAO_APROVACAO', APROVADO: 'APROVADO',
    RECUSADO: 'RECUSADO', CANCELADO: 'CANCELADO',
  }[i.estado] || 'COTACAO';
}
const ORIGEM_CURTA = ROTULO_ORIGEM_ITEM;
// Valor do produto: o da compra; sem compra, o da cotação aprovada; sem cotação, a estimativa de quem pediu.
const valorProduto = (i) => {
  if (i.compra_valor != null) return { valor: Number(i.compra_valor), tipo: 'compra' };
  if (i.cotacao_total != null) return { valor: Number(i.cotacao_total), tipo: 'cotação' };
  const est = Number(i.preco_estimado || 0) * Number(i.quantidade || 0) + Number(i.frete || 0);
  return est > 0 ? { valor: est, tipo: 'estimado' } : { valor: null, tipo: '' };
};
// Mês do pagamento: o do pagamento ao fornecedor; compra paga por funcionário conta no mês da compra
// (o reembolso ao funcionário segue no Financeiro).
const mesPagamento = (i) => String(i.pago_em || (i.quem_paga === 'FUNCIONARIO' ? i.data_compra : '') || '').slice(0, 7);
const mesDe = (v) => String(v || '').slice(0, 7);
const MESES_CURTOS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const mesRotulo = (m) => `${MESES_CURTOS[Number(m.slice(5, 7)) - 1]} / ${m.slice(0, 4)}`;
// O "ID legado: ..." que veio da planilha antiga não ajuda ninguém na descrição.
const limparDescricao = (s) => String(s || '').replace(/\s*ID legado:\s*\S+\.?/gi, '').trim();
const POR_PAGINA = 200;

const consultaProdutos = {
  async montar(el) {
    const f = { busca: '', status: '', centro: '', origem: '', mes_sol: '', mes_compra: '', mes_pag: '' };
    let dados = [];
    let mostrar = POR_PAGINA;
    el.innerHTML = h`<div data-kpis></div>
      <div class="cs-barra">
        <input type="search" data-cs="busca" class="cs-busca" placeholder="Buscar produto, pedido, projeto, solicitante ou fornecedor" aria-label="Buscar">
        <select data-cs="status" aria-label="Status"><option value="">Todos os status</option>${Object.entries(STATUS_CONSULTA).map(([k, [r]]) => h`<option value="${k}">${r}</option>`)}</select>
        <select data-cs="centro" aria-label="Projeto ou centro de custo" data-centros><option value="">Todos os projetos</option></select>
        <select data-cs="origem" aria-label="Origem"><option value="">Todas as origens</option>${Object.entries(ORIGEM_CURTA).map(([k, r]) => h`<option value="${k}">${r}</option>`)}</select>
      </div>
      <div class="cs-barra cs-barra-2" data-meses></div>
      <div data-corpo></div>`.toString();

    const passa = (i) => {
      if (f.status && i._status !== f.status) return false;
      if (f.centro && String(i.centro_id) !== f.centro) return false;
      if (f.origem && i._origem !== f.origem) return false;
      if (f.mes_sol && i._mes_sol !== f.mes_sol) return false;
      if (f.mes_compra && mesDe(i.data_compra) !== f.mes_compra) return false;
      if (f.mes_pag && mesPagamento(i) !== f.mes_pag) return false;
      if (f.busca && !i._texto.includes(normal(f.busca))) return false;
      return true;
    };

    const desenharMeses = () => {
      const opcoesMes = (lista) => [...new Set(lista.filter(Boolean))].sort().reverse();
      const sel = (nome, rotulo, meses) => h`<label class="cs-mes">${rotulo}<select data-cs="${nome}"><option value="">Todos</option>
        ${meses.map((m) => h`<option value="${m}" ${f[nome] === m ? 'selected' : ''}>${mesRotulo(m)}</option>`)}</select></label>`;
      el.querySelector('[data-meses]').innerHTML = h`
        ${sel('mes_sol', 'Mês da solicitação', opcoesMes(dados.map((i) => i._mes_sol)))}
        ${sel('mes_compra', 'Mês da compra', opcoesMes(dados.map((i) => mesDe(i.data_compra))))}
        ${sel('mes_pag', 'Mês do pagamento', opcoesMes(dados.map(mesPagamento)))}
        <button type="button" class="btn btn-pequeno" data-cs-exportar>Exportar CSV</button>
        <button type="button" class="btn btn-pequeno" data-cs-limpar>Limpar filtros</button>`.toString();
    };

    const desenhar = () => {
      const linhas = dados.filter(passa);
      const valor = linhas.reduce((s, i) => s + (i._valor.valor || 0), 0);
      el.querySelector('[data-kpis]').innerHTML = numeros([
        ['Produtos cadastrados', num(dados.length)],
        ['Produtos exibidos', num(linhas.length)],
        ['Com compra registrada', num(linhas.filter((i) => i.compra_id).length)],
        ['Entregues', num(linhas.filter((i) => i._status === 'ENTREGUE').length)],
        ['Valor dos exibidos', moeda(valor)],
      ]).toString();
      const pagina = linhas.slice(0, mostrar);
      el.querySelector('[data-corpo]').innerHTML = h`${tabela({
        linhas: pagina,
        vazio: 'Nenhum produto com esses filtros.',
        classeLinha: (i) => (['CANCELADO', 'RECUSADO'].includes(i._status) ? 'inativo' : ''),
        colunas: [
          { titulo: 'Pedido / origem', ordem: (i) => i.pedido_codigo, valor: (i) => h`<span class="cs-chip ${i._origem === 'IMPREVISTO' ? 'imprevisto' : ''}">${ORIGEM_CURTA[i._origem]}</span>${codigoPequeno(i.pedido_codigo)}` },
          { titulo: 'Produto', classe: 'cs-col-produto', ordem: (i) => i.nome, valor: (i) => h`<strong class="cs-nome">${i.nome}</strong>${i._desc ? h`<span class="cs-desc" title="${i._desc}">${i._desc}</span>` : ''}<span class="sub">${num(i.quantidade)} ${i.unidade}</span>` },
          { titulo: 'Projeto / solicitante', ordem: (i) => i.centro_nome, valor: (i) => h`<strong>${i.centro_nome}</strong><span class="sub">${i.solicitante_nome}</span>` },
          { titulo: 'Fornecedor', classe: 'cs-col-fornecedor', ordem: (i) => i._fornecedor, valor: (i) => (i._fornecedor ? i._fornecedor : h`<span class="sub">A definir</span>`) },
          { titulo: 'Compra', ordem: (i) => i.data_compra || '', valor: (i) => (i.data_compra ? dataBR(i.data_compra) : h`<span class="sub">Não comprada</span>`) },
          { titulo: 'Valor', classe: 'num', ordem: (i) => i._valor.valor ?? -1, valor: (i) => (i._valor.valor == null ? h`<span class="selo alerta">Sem valor</span>`
            : h`<span class="nowrap">${moeda(i._valor.valor)}</span>${i._valor.tipo !== 'compra' ? h`<span class="sub">${i._valor.tipo}</span>` : ''}`) },
          { titulo: 'Status', classe: 'cs-col-status', ordem: (i) => STATUS_CONSULTA[i._status][0], valor: (i) => selo(STATUS_CONSULTA, i._status) },
          { titulo: 'Ações', valor: (i) => h`<div class="acoes cs-acoes"><button type="button" class="btn btn-pequeno" data-item="${i.id}">${i.compra_id ? 'Ver registro' : 'Ver item'}</button><a class="btn btn-pequeno" href="#/pedido?id=${i.pedido_id}">Pedido</a></div>` },
        ],
      })}${linhas.length > mostrar ? h`<p class="contagem">Mostrando ${num(mostrar)} de ${num(linhas.length)}. <button type="button" class="btn btn-pequeno" data-cs-mais>Mostrar mais</button></p>` : ''}`.toString();
    };

    // CSV com o que está na tela (os mesmos filtros), aberto direto no Excel.
    const exportar = () => {
      const cel = (v) => { const s = String(v ?? ''); const t = /^[=+\-@]/.test(s) ? `'${s}` : s; return /[;"\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
      const cab = ['Pedido', 'Origem', 'Produto', 'Descrição', 'Quantidade', 'Unidade', 'Projeto', 'Solicitante', 'Fornecedor', 'Data da compra', 'Pago em', 'Valor', 'Base do valor', 'Status'];
      const linhas = dados.filter(passa).map((i) => [i.pedido_codigo, ORIGEM_CURTA[i._origem], i.nome, i._desc, String(Number(i.quantidade)).replace('.', ','), i.unidade,
        i.centro_nome, i.solicitante_nome, i._fornecedor, dataBR(i.data_compra), dataBR(i.pago_em), i._valor.valor == null ? '' : i._valor.valor.toFixed(2).replace('.', ','),
        i._valor.tipo, STATUS_CONSULTA[i._status][0]].map(cel).join(';'));
      const blob = new Blob([`﻿${[cab.join(';'), ...linhas].join('\r\n')}\r\n`], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `consulta-produtos-${hojeISO()}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };

    const carregar = async () => {
      const [itens, centros] = await Promise.all([api('/api/consulta/itens'), opcoesCentros(undefined, { inativos: true })]);
      dados = itens.map((i) => {
        const desc = limparDescricao(i.descricao);
        const fornecedor = i.compra_fornecedor || (i.cotacao_fornecedor && i.cotacao_fornecedor !== 'Referência do solicitante' ? i.cotacao_fornecedor : '');
        return {
          ...i, _status: statusConsulta(i), _origem: origemItem(i), _desc: desc, _fornecedor: fornecedor, _valor: valorProduto(i),
          _mes_sol: mesDe(i.pedido_criado_em || i.criado_em),
          _texto: normal(`${i.nome} ${desc} ${i.pedido_codigo} ${i.centro_nome} ${i.centro_codigo || ''} ${i.solicitante_nome} ${fornecedor} ${i.categoria || ''}`),
        };
      });
      // Todos os projetos e áreas, inclusive os desativados (marcados), para consultar o histórico.
      const ordem = (a, b) => Number(b.ativo) - Number(a.ativo) || a.rotulo.localeCompare(b.rotulo, 'pt-BR');
      const opcao = (c) => h`<option value="${c.valor}" ${f.centro === String(c.valor) ? 'selected' : ''}>${c.rotulo}${c.ativo ? '' : ' (inativo)'}</option>`;
      el.querySelector('[data-centros]').innerHTML = h`<option value="">Todos os projetos</option>
        <optgroup label="Projetos">${centros.filter((c) => c.tipo === 'PROJETO').sort(ordem).map(opcao)}</optgroup>
        <optgroup label="Áreas">${centros.filter((c) => c.tipo !== 'PROJETO').sort(ordem).map(opcao)}</optgroup>`.toString();
      desenharMeses();
      desenhar();
    };

    let espera;
    const mudou = (ev) => {
      const nome = ev.target.dataset.cs;
      if (!nome) return;
      f[nome] = ev.target.value;
      mostrar = POR_PAGINA;
      clearTimeout(espera);
      espera = setTimeout(desenhar, nome === 'busca' ? 150 : 0);
    };
    el.addEventListener('input', mudou);
    el.addEventListener('change', mudou);
    el.addEventListener('click', (ev) => {
      if (ev.target.closest('[data-cs-mais]')) { mostrar += POR_PAGINA; desenhar(); }
      if (ev.target.closest('[data-cs-exportar]')) exportar();
      if (ev.target.closest('[data-cs-limpar]')) {
        Object.keys(f).forEach((k) => { f[k] = ''; });
        el.querySelectorAll('[data-cs]').forEach((c) => { c.value = ''; });
        mostrar = POR_PAGINA;
        desenhar();
      }
    });
    ligarDetalhe(el);
    await carregar();
    return { recarregar: carregar };
  },
};

// Aba Reembolsos da Consulta.
const consultaReembolsos = {
  async montar(el) {
    let lista = [];
    const filtros = await filtrosReembolso(true, { inativos: true });
    el.innerHTML = h`<div data-filtros></div><div data-kpis></div><div data-lista></div>`.toString();
    const desenhar = () => {
      const linhas = lista.filter((r) => filtros.passa(r, leituraReembolso));
      el.querySelector('[data-kpis]').innerHTML = numeros([
        ['Reembolsos', num(linhas.length)],
        ['Valor', moeda(linhas.reduce((s, r) => s + Number(r.total), 0))],
        ['Pago', moeda(linhas.reduce((s, r) => s + Number(r.pago), 0))],
        ['Aguardando aprovação', num(linhas.filter((r) => r.estado === 'AGUARDANDO_APROVACAO').length)],
      ]).toString();
      el.querySelector('[data-lista]').innerHTML = tabela({
        linhas,
        vazio: 'Nenhum reembolso com esses filtros.',
        colunas: [
          { titulo: 'Reembolso', ordem: (r) => r.id, valor: (r) => h`<button class="link forte" data-acao="reeVer" data-id="${r.id}">${dataCurta(r.criado_em)}</button>${codigoPequeno(r.codigo)}` },
          { titulo: 'Favorecido', ordem: (r) => r.favorecido_nome, valor: (r) => h`<strong>${r.favorecido_nome}</strong><span class="sub">Pedido por ${r.solicitante_nome}</span>` },
          { titulo: 'Projeto', ordem: (r) => r.centro_nome, valor: (r) => h`${r.centro_nome}<span class="sub">${ORIGENS_REEMBOLSO.find(([k]) => k === origemReembolso(r))?.[1] || ''}</span>` },
          { titulo: 'Valor', classe: 'num', ordem: (r) => Number(r.total), valor: (r) => moeda(r.total) },
          { titulo: 'Status', ordem: (r) => r.estado, valor: (r) => h`<span class="selo ${{ AGUARDANDO_APROVACAO: 'alerta', APROVADO: 'azul', PAGO: '', RECUSADO: 'perigo', CANCELADO: 'off' }[r.estado]}">${SIT_REEMBOLSO[r.estado]}</span>` },
        ],
      }).toString();
    };
    const carregar = async () => { lista = await api('/api/reembolsos?aba=consulta'); desenhar(); };
    filtros.montar(el.querySelector('[data-filtros]'), desenhar);
    aoClicar(el, { reeVer: (id) => abrirReembolso(id, carregar) });
    await carregar();
    return { recarregar: carregar };
  },
};

export const consulta = {
  titulo: 'Consulta',
  ver: () => pode('consulta', 'suprimentos', 'financeiro') || Boolean(estado.papeis?.aprova),
  entidades: ['pedido', 'compra', 'reembolso'],
  async montar(el, params) {
    let aba = params?.get('aba') === 'reembolsos' ? 'reembolsos' : 'produtos';
    let tela = null;
    el.innerHTML = h`${cabecalho('Consulta', 'Todos os produtos pedidos, da solicitação à entrega. Os filtros de mês são independentes e podem ser combinados.')}
      <div data-abas></div><div data-corpo></div>`.toString();
    const desenhar = async () => {
      el.querySelector('[data-abas]').innerHTML = abas([['produtos', 'Produtos'], ['reembolsos', 'Reembolsos']], aba).toString();
      // Caixa nova a cada troca de aba, para os eventos de uma aba não ficarem na outra.
      const corpo = el.querySelector('[data-corpo]');
      corpo.innerHTML = '<div data-aba-alvo></div>';
      const alvo = corpo.querySelector('[data-aba-alvo]');
      tela = await (aba === 'produtos' ? consultaProdutos : consultaReembolsos).montar(alvo);
    };
    aoClicar(el.querySelector('[data-abas]'), { aba: async (a) => { aba = a; await desenhar(); } });
    await desenhar();
    return { recarregar: () => tela?.recarregar() };
  },
};

export { seguro };
