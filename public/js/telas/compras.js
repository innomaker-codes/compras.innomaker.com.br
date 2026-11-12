// Módulo Compras: solicitação, aprovações, minhas solicitações, pedido, cotações, comprar,
// acompanhamento, calendário, inspeções e consulta.
import {
  estado, api, h, seguro, avisar, formulario, dialogoEnvio, painel, verHistorico, tabela, acoes, aoClicar, aoDigitar,
  cabecalho, abas, numeros, moeda, num, dataBR, dataHora, normal, selo, situacaoItem, selecionados, opcoesLista,
  opcoesCentros, opcoesPessoas, opcoesLocais, opcoesFornecedores, confirmar, pode, hojeISO, mesISO, enviarArquivo,
  linkAnexo, ESTADOS_ITEM, COMPRA, TIPOS_ITEM, campoHtml,
} from '../ui.js';
import { resumoEstados } from './materiais.js';
import { mesBR } from '../graficos.js';

const ETAPA = {
  AGUARDANDO_NECESSIDADE: 'Necessidade', AGUARDANDO_DIRETOR_NECESSIDADE: 'Necessidade',
  AGUARDANDO_GESTOR: 'Comercial', AGUARDANDO_DIRETOR: 'Comercial',
};
const COMERCIAL = ['AGUARDANDO_GESTOR', 'AGUARDANDO_DIRETOR'];
const FORMAS = [['PIX', 'Pix'], ['BOLETO', 'Boleto'], ['CARTAO', 'Cartão'], ['TRANSFERENCIA', 'Transferência'], ['DINHEIRO', 'Dinheiro']]
  .map(([valor, rotulo]) => ({ valor, rotulo }));
const NOME_ETAPA = {
  ENVIO: 'Enviado', REENVIO: 'Reenviado', NECESSIDADE_GERENTE: 'Necessidade (Gerente)', NECESSIDADE_DIRETOR: 'Necessidade (Diretor)',
  COTACAO: 'Cotação enviada', COMERCIAL_GERENTE: 'Comercial (Gerente)', COMERCIAL_DIRETOR: 'Comercial (Diretor)', COMPRA: 'Compra',
  CANCELAMENTO: 'Cancelamento', TROCA_CENTRO: 'Centro de custo trocado', INSPECAO: 'Inspeção',
};
const RESULTADO = { APROVADO: 'aprovado', RECUSADO: 'recusado', ALTERACAO: 'alteração pedida', ENVIADO: '', CANCELADO: 'cancelado', COMPRADO: 'comprado', CANCELADA: 'compra cancelada', RECOTACAO: 'nova cotação' };
const tipoSelo = (t) => h`<span class="selo ${t === 'PREVISTO' ? 'off' : 'alerta'}">${TIPOS_ITEM[t] || t}</span>`;
const desde = (d) => {
  const dias = Math.floor((Date.now() - new Date(d).getTime()) / 86400000);
  return dias <= 0 ? 'hoje' : dias === 1 ? 'há 1 dia' : `há ${dias} dias`;
};

// ---------------------------------------------------------------------
// Detalhe do item: rastreabilidade completa (material → pedido → cotações → compra → chegada → estoque).
export async function detalheItem(id) {
  const dlg = painel({ titulo: 'Item', corpo: h`<p class="carregando">Carregando…</p>`, lateral: true });
  try {
    const i = await api(`/api/itens/${id}`);
    dlg.querySelector('.dlg-topo h2').textContent = i.nome;
    const passos = [
      ...i.decisoes.map((d) => ({ data: d.data, titulo: `${NOME_ETAPA[d.etapa] || d.etapa}${RESULTADO[d.resultado] ? `: ${RESULTADO[d.resultado]}` : d.resultado && !RESULTADO[d.resultado] && d.resultado !== 'ENVIADO' ? `: ${d.resultado}` : ''}`, quem: d.usuario_nome, texto: d.motivo })),
      ...i.recebimentos.map((r) => ({ data: r.criado_em, titulo: `Chegada de ${num(r.quantidade)} ${i.unidade}`, quem: '', texto: r.inspecao_estado === 'CONCLUIDA' ? `Inspeção: ${num(r.aprovada)} aprovada(s)${Number(r.reprovada) ? `, ${num(r.reprovada)} reprovada(s) (${r.tratativa?.toLowerCase()})` : ''}` : `Inspeção pendente com ${r.inspetor_nome || '—'}` })),
    ].sort((a, b) => new Date(a.data) - new Date(b.data));
    dlg.querySelector('.dlg-corpo').innerHTML = h`
      <div class="detalhe-topo">${situacaoItem(i)} ${tipoSelo(i.tipo)} ${i.revisao ? h`<span class="selo off">R${String(i.revisao).padStart(2, '0')}</span>` : ''}</div>
      <dl class="ficha">
        <dt>Pedido</dt><dd><a href="#/pedido?id=${i.pedido_id}">${i.pedido_codigo}</a> · ${i.solicitante_nome}</dd>
        <dt>Centro de custo</dt><dd>${i.centro_codigo ? `${i.centro_codigo} ` : ''}${i.centro_nome}</dd>
        ${i.material_codigo ? h`<dt>Material</dt><dd><a href="#/projeto?id=${i.centro_id}&material=${i.material_id}">${i.material_codigo}</a></dd>` : ''}
        <dt>Quantidade</dt><dd>${num(i.quantidade)} ${i.unidade} · ${i.categoria}</dd>
        ${i.descricao ? h`<dt>Descrição</dt><dd>${i.descricao}</dd>` : ''}
        ${i.motivo_acima ? h`<dt>Acima do aprovado</dt><dd>${i.motivo_acima}</dd>` : ''}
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
        <dt>Situação</dt><dd>${selo(COMPRA, c.situacao)} ${c.quem_paga === 'FUNCIONARIO' ? h`<span class="selo off">Pago por ${c.funcionario_nome}</span>` : (c.pago_em ? h`<span class="selo">Pago em ${dataBR(c.pago_em)}</span>` : h`<span class="selo alerta">Aguardando pagamento</span>`)}</dd>
        <dt>Fornecedor</dt><dd>${c.fornecedor}${c.numero_pedido_fornecedor ? ` · pedido ${c.numero_pedido_fornecedor}` : ''}</dd>
        <dt>Valor</dt><dd>${moeda(c.valor_total)}${Number(c.valor_total) > Number(c.valor_aprovado) + 0.009 ? h` <span class="selo alerta">acima do aprovado (${moeda(c.valor_aprovado)})</span>` : ''}${Number(c.devolvido) ? ` · devolvido ${moeda(c.devolvido)}` : ''}</dd>
        <dt>Datas</dt><dd>Compra ${dataBR(c.data_compra)}${c.previsao_entrega ? ` · previsão ${dataBR(c.previsao_entrega)}` : ''}</dd>
        ${c.rastreio || c.transportadora ? h`<dt>Transporte</dt><dd>${[c.transportadora, c.rastreio].filter(Boolean).join(' · ')}</dd>` : ''}
        ${(c.anexos || []).length ? h`<dt>Documentos</dt><dd>${c.anexos.map((d) => h`${linkAnexo(d)} `)}</dd>` : ''}
      </dl>`)}` : ''}
      ${i.estoque.length ? h`<h3>No estoque</h3><div class="chips">${i.estoque.map((e) => h`<a class="selo" href="#/estoque-item?id=${e.id}">${e.codigo}${e.serie ? ` · ${e.serie}` : ''}</a>`)}</div>` : ''}
      <h3>Linha do tempo</h3>
      <ol class="linha-tempo">${passos.map((s) => h`<li><span class="quando">${dataHora(s.data)}${s.quem ? ` · ${s.quem}` : ''}</span><strong>${s.titulo}</strong>${s.texto ? h`<span class="motivo">${s.texto}</span>` : ''}</li>`)}</ol>
      <p><button class="btn btn-pequeno" data-hist>Ver histórico completo</button></p>`.toString();
    dlg.querySelector('[data-hist]').addEventListener('click', () => verHistorico('item', i.id, i.nome));
  } catch (e) {
    dlg.querySelector('.dlg-corpo').textContent = e.message;
  }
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
// Nova solicitação avulsa de área.
export const solicitar = {
  titulo: 'Nova solicitação',
  menu: 'minhas',
  ver: () => pode('solicitacao'),
  entidades: [],
  async montar(el) {
    const [areas, cats, unids, projetos] = await Promise.all([
      opcoesCentros('AREA'), opcoesLista('CATEGORIA'), opcoesLista('UNIDADE'), api('/api/projetos'),
    ]);
    const meus = projetos.filter((p) => p.ativo && [p.gerente_id, p.diretor_id, p.responsavel_id].includes(estado.usuario.id));
    const linhaItem = (n) => h`<fieldset class="item-form" data-linha>
      <legend>Item ${n}</legend>
      <div class="campos">
        ${campoHtml({ nome: `nome-${n}`, rotulo: 'Produto', obrigatorio: true, max: 160, largo: true })}
        ${campoHtml({ nome: `categoria-${n}`, rotulo: 'Categoria', tipo: 'select', opcoes: cats, obrigatorio: true })}
        ${campoHtml({ nome: `quantidade-${n}`, rotulo: 'Quantidade', tipo: 'decimal', obrigatorio: true, max: 20 })}
        ${campoHtml({ nome: `unidade-${n}`, rotulo: 'Unidade', tipo: 'select', opcoes: unids, obrigatorio: true }, 'un')}
        ${campoHtml({ nome: `preco-${n}`, rotulo: 'Preço estimado (R$)', tipo: 'moeda', max: 20 })}
        ${campoHtml({ nome: `link-${n}`, rotulo: 'Link de referência', tipo: 'url', max: 1000, largo: true, placeholder: 'https://' })}
        ${campoHtml({ nome: `descricao-${n}`, rotulo: 'Descrição / especificação', tipo: 'textarea', max: 2000 })}
      </div>
      ${n > 1 ? h`<button type="button" class="btn btn-pequeno" data-tirar>Tirar este item</button>` : ''}
    </fieldset>`;
    let n = 1;
    el.innerHTML = h`
      ${cabecalho('Nova solicitação', 'Pedido avulso de uma área (Manutenção, Operação…). O Gestor da área aprova a necessidade e Suprimentos faz a cotação.')}
      ${meus.length ? h`<p class="nota">Compras de projeto são pedidas pela lista de materiais: ${meus.map((p, i) => h`${i ? ', ' : ''}<a href="#/projeto?id=${p.id}">${p.codigo} ${p.nome}</a>`)}.</p>` : ''}
      <form class="bloco formulario-pagina" novalidate>
        <div class="erro-dlg" hidden></div>
        <div class="campos">
          ${campoHtml({ nome: 'centro_id', rotulo: 'Área (centro de custo)', tipo: 'select', opcoes: areas, obrigatorio: true })}
          ${campoHtml({ nome: 'data_desejada', rotulo: 'Data desejada', tipo: 'data' })}
          ${campoHtml({ nome: 'observacoes', rotulo: 'Observações', tipo: 'textarea', max: 2000 })}
        </div>
        <div data-itens>${linhaItem(1)}</div>
        <div class="acoes rodape-form">
          <button type="button" class="btn" data-mais>Incluir outro item</button>
          <span class="espaco"></span>
          <button type="button" class="btn" data-rascunho>Salvar rascunho</button>
          <button type="submit" class="btn btn-principal">Enviar solicitação</button>
        </div>
      </form>`.toString();
    const form = el.querySelector('form');
    const caixaErro = form.querySelector('.erro-dlg');
    let opId = crypto.randomUUID();
    form.querySelector('[data-mais]').addEventListener('click', () => {
      n += 1;
      form.querySelector('[data-itens]').insertAdjacentHTML('beforeend', linhaItem(n).toString());
      form.querySelector(`[name="nome-${n}"]`).focus();
    });
    form.addEventListener('click', (ev) => { if (ev.target.closest('[data-tirar]')) ev.target.closest('[data-linha]').remove(); });
    const enviar = async (enviarAgora) => {
      caixaErro.hidden = true;
      const itens = [...form.querySelectorAll('[data-linha]')].map((fs) => {
        const v = (k) => fs.querySelector(`[name^="${k}-"]`).value;
        return { nome: v('nome'), categoria: v('categoria'), quantidade: v('quantidade'), unidade: v('unidade'), preco_estimado: v('preco'), link_referencia: v('link'), descricao: v('descricao') };
      });
      const botoes = form.querySelectorAll('button');
      botoes.forEach((b) => { b.disabled = true; });
      try {
        const r = await api('/api/pedidos', {
          metodo: 'POST',
          opId,
          dados: { centro_id: form.elements.centro_id.value, data_desejada: form.elements.data_desejada.value, observacoes: form.elements.observacoes.value, itens, enviar: enviarAgora },
        });
        avisar(enviarAgora ? `Solicitação ${r.codigo} enviada.` : `Rascunho ${r.codigo} salvo.`);
        location.hash = `#/pedido?id=${r.id}`;
      } catch (e) {
        if (!e.rede) opId = crypto.randomUUID();
        caixaErro.textContent = e.message;
        caixaErro.hidden = false;
        caixaErro.scrollIntoView({ block: 'center' });
      } finally {
        botoes.forEach((b) => { b.disabled = false; });
      }
    };
    form.addEventListener('submit', (ev) => { ev.preventDefault(); enviar(true); });
    form.querySelector('[data-rascunho]').addEventListener('click', () => enviar(false));
    return null;
  },
};

// =====================================================================
// Decisão de um lote de itens: aprovar, recusar ou pedir alteração.
function decidirItens(itens, resultado, aoConcluir) {
  const temComercial = itens.some((i) => COMERCIAL.includes(i.estado));
  const titulos = { APROVADO: 'Aprovar', RECUSADO: 'Recusar', ALTERACAO: 'Pedir alteração' };
  const campos = [
    { tipo: 'html', html: h`<ul class="lista-simples">${itens.map((i) => h`<li><strong>${i.nome}</strong> · ${num(i.quantidade)} ${i.unidade}${i.cotacao_total != null && COMERCIAL.includes(i.estado) ? ` · ${moeda(i.cotacao_total)}` : ''}</li>`)}</ul>` },
  ];
  if (resultado === 'ALTERACAO' && temComercial) {
    campos.push({ nome: 'destino', rotulo: 'Devolver itens da aprovação comercial para', tipo: 'select', vazio: false, largo: true,
      opcoes: [{ valor: 'SUPRIMENTOS', rotulo: 'Suprimentos (refazer a cotação)' }, { valor: 'SOLICITANTE', rotulo: 'Solicitante (corrigir os dados do item)' }] });
  }
  campos.push({ nome: 'motivo', rotulo: resultado === 'APROVADO' ? 'Comentário (opcional)' : 'Motivo', tipo: 'textarea', obrigatorio: resultado !== 'APROVADO', max: 500 });
  return formulario({
    titulo: `${titulos[resultado]} ${itens.length === 1 ? 'item' : `${itens.length} itens`}`,
    descricao: resultado === 'ALTERACAO' ? 'Na necessidade, o item volta para o solicitante corrigir.' : (resultado === 'RECUSADO' ? 'Recusar encerra só estes itens.' : ''),
    campos,
    botao: titulos[resultado],
    perigo: resultado === 'RECUSADO',
    aoEnviar: async (d, opId) => {
      const r = await api('/api/itens/decisoes', {
        metodo: 'POST', opId,
        dados: { decisoes: itens.map((i) => ({ item_id: i.id, versao: i.versao, resultado, motivo: d.motivo, destino: d.destino })) },
      });
      avisar(`${r.decididos} ${r.decididos === 1 ? 'item decidido' : 'itens decididos'}.`);
      await aoConcluir();
      return r;
    },
  });
}

export const aprovacoes = {
  titulo: 'Aprovações',
  entidades: ['pedido', 'fechamento'],
  async montar(el) {
    let aba = 'pendentes';
    let dados = { itens: [], fechamentos: [], decididos: [] };
    el.innerHTML = h`${cabecalho('Aprovações', 'Aprovações atribuídas a você como Gerente, Gestor ou Diretor. Decida item a item, ou marque vários e decida de uma vez.')}
      <div data-abas></div><div data-corpo></div>`.toString();
    const desenhar = () => {
      el.querySelector('[data-abas]').innerHTML = abas([['pendentes', 'Depende de mim', dados.itens.length + dados.fechamentos.length], ['decididos', 'Histórico']], aba).toString();
      const corpo = el.querySelector('[data-corpo]');
      if (aba === 'decididos') {
        corpo.innerHTML = tabela({
          linhas: dados.decididos,
          vazio: 'Seu histórico de decisões está vazio.',
          colunas: [
            { titulo: 'Quando', valor: (d) => h`<span class="nowrap">${dataHora(d.data)}</span>` },
            { titulo: 'Item', valor: (d) => h`<a href="#" data-item="${d.entidade_id}">${d.nome}</a><span class="sub"><a href="#/pedido?id=${d.pedido_id}">${d.pedido_codigo}</a></span>` },
            { titulo: 'Etapa', valor: (d) => NOME_ETAPA[d.etapa] || d.etapa },
            { titulo: 'Decisão', valor: (d) => h`<strong>${RESULTADO[d.resultado]}</strong>${d.motivo ? h`<span class="sub">${d.motivo}</span>` : ''}` },
            { titulo: 'Agora', valor: (d) => selo(ESTADOS_ITEM, d.estado) },
          ],
        }).toString();
        return;
      }
      const fech = dados.fechamentos.length ? h`<section class="bloco"><h2>Listas previstas para aprovar</h2>${tabela({
        linhas: dados.fechamentos,
        colunas: [
          { titulo: 'Projeto', valor: (f) => h`<a href="#/projeto?id=${f.centro_id}" class="forte">${f.codigo} ${f.projeto_nome}</a><span class="sub">Revisão V${String(f.revisao).padStart(2, '0')} · enviada por ${f.enviado_por_nome || '—'} ${desde(f.aguardando_desde)}</span>` },
          { titulo: 'Itens', classe: 'num', valor: (f) => String(f.itens) },
          { titulo: 'Total', classe: 'num', valor: (f) => h`<strong>${moeda(f.total)}</strong>` },
          { titulo: '', valor: (f) => acoes([{ acao: 'verFech', id: f.id, rotulo: 'Ver itens' }, { acao: 'aprovarFech', id: f.id, rotulo: 'Aprovar', principal: true }], [{ acao: 'recusarFech', id: f.id, rotulo: 'Recusar', perigo: true }]) },
        ],
      })}</section>` : '';
      const itens = dados.itens.length ? h`<section>
        <div class="barra-lote"><strong data-n>Nenhum item marcado</strong>
          <button class="btn btn-principal btn-pequeno" data-acao="lote" data-id="APROVADO">Aprovar marcados</button>
          <button class="btn btn-pequeno" data-acao="lote" data-id="ALTERACAO">Pedir alteração</button>
          <button class="btn btn-pequeno btn-perigo" data-acao="lote" data-id="RECUSADO">Recusar</button></div>
        ${tabela({
          linhas: dados.itens,
          selecionar: {},
          colunas: [
            { titulo: 'Item', valor: (i) => h`${nomeItem(i)}<span class="sub">${num(i.quantidade)} ${i.unidade} · ${i.categoria}</span>${i.motivo_acima ? h`<span class="sub texto-alerta">${i.motivo_acima}</span>` : ''}` },
            { titulo: 'Pedido', ordem: (i) => i.pedido_codigo, valor: (i) => h`<a href="#/pedido?id=${i.pedido_id}">${i.pedido_codigo}</a><span class="sub">${i.solicitante_nome} · ${i.centro_codigo || i.centro_nome}</span>` },
            { titulo: 'Etapa', ordem: (i) => i.estado, valor: (i) => h`<strong>${ETAPA[i.estado]}</strong> ${tipoSelo(i.tipo)}<span class="sub">${desde(i.aguardando_desde)}</span>` },
            { titulo: 'Valor', classe: 'num', ordem: (i) => Number(COMERCIAL.includes(i.estado) ? i.cotacao_total : i.preco_estimado * i.quantidade), valor: (i) => (COMERCIAL.includes(i.estado)
              ? h`<strong>${moeda(i.cotacao_total)}</strong><span class="sub">${i.cotacao_fornecedor || ''}${i.cotacao_prazo != null ? ` · ${i.cotacao_prazo} dias` : ''}</span>`
              : h`${Number(i.preco_estimado) ? moeda(i.preco_estimado * i.quantidade) : '—'}<span class="sub">estimado</span>`) },
            { titulo: '', valor: (i) => acoes(
              [{ acao: 'um', id: `${i.id}:APROVADO`, rotulo: 'Aprovar', principal: true }],
              [{ acao: 'um', id: `${i.id}:ALTERACAO`, rotulo: 'Pedir alteração' }, { acao: 'um', id: `${i.id}:RECUSADO`, rotulo: 'Recusar', perigo: true },
                i.estado === 'AGUARDANDO_NECESSIDADE' && !i.material_id && { acao: 'centro', id: i.id, rotulo: 'Trocar centro de custo' },
                { acao: 'detalhe', id: i.id, rotulo: 'Detalhes' }],
            ) },
          ],
        })}</section>` : '';
      corpo.innerHTML = (fech || itens ? h`${fech}${itens}` : h`<div class="bloco vazio-grande"><strong>Nada esperando por você.</strong><p>Quando um pedido ou uma lista precisar da sua decisão, ele aparece aqui e você recebe um aviso.</p></div>`).toString();
    };
    const carregar = async () => { dados = await api('/api/aprovacoes'); desenhar(); };
    el.addEventListener('change', () => {
      const n = selecionados(el).length;
      const alvo = el.querySelector('[data-n]');
      if (alvo) alvo.textContent = n ? `${n} ${n === 1 ? 'item marcado' : 'itens marcados'}` : 'Nenhum item marcado';
    });
    ligarDetalhe(el);
    const fechDe = (id) => dados.fechamentos.find((f) => String(f.id) === id);
    const decidirFech = (f, resultado) => formulario({
      titulo: `${resultado === 'APROVADO' ? 'Aprovar' : 'Recusar'} lista prevista de ${f.codigo}`,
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
    aoClicar(el, {
      aba: (a) => { aba = a; desenhar(); },
      um: (v) => {
        const [id, resultado] = v.split(':');
        return decidirItens([dados.itens.find((i) => String(i.id) === id)], resultado, carregar);
      },
      lote: (resultado) => {
        const ids = selecionados(el);
        if (!ids.length) return avisar('Marque os itens primeiro.', 'erro');
        return decidirItens(dados.itens.filter((i) => ids.includes(String(i.id))), resultado, carregar);
      },
      detalhe: (id) => detalheItem(id),
      centro: async (id) => {
        const i = dados.itens.find((x) => String(x.id) === id);
        return formulario({
          titulo: `Trocar centro de custo de ${i.nome}`,
          descricao: 'O item passa a ser aprovado pelos responsáveis do novo centro de custo.',
          campos: [{ nome: 'centro_id', rotulo: 'Novo centro de custo', tipo: 'select', opcoes: (await opcoesCentros()).filter((c) => c.valor !== i.centro_id), obrigatorio: true, largo: true }],
          pedirMotivo: true,
          aoEnviar: async (d, opId) => { const r = await api(`/api/itens/${i.id}/centro`, { metodo: 'POST', opId, dados: { ...d, versao: i.versao } }); avisar('Centro de custo trocado.'); await carregar(); return r; },
        });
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
  entidades: ['pedido'],
  async montar(el) {
    let dados = [];
    let f = 'andamento';
    el.innerHTML = h`${cabecalho('Minhas solicitações', 'Seus pedidos e a situação de cada item. Clique no pedido para ver os detalhes.',
      h`<button class="btn btn-principal" data-acao="solicitar">Solicitar</button>`)}<div data-abas></div><div data-corpo></div>`.toString();
    const concluido = (p) => p.cancelado || (p.itens && (p.entregues === p.itens || (p.estados || []).every((e) => ['RECUSADO', 'CANCELADO'].includes(e))));
    // Rascunho salvo: pedido que ainda tem itens não enviados.
    const rascunho = (p) => !p.cancelado && (p.estados || []).includes('RASCUNHO');
    const desenhar = () => {
      const rascunhos = dados.filter(rascunho);
      const andamento = dados.filter((p) => !concluido(p) && !rascunho(p));
      const linhas = f === 'andamento' ? andamento : f === 'rascunhos' ? rascunhos : dados.filter((p) => concluido(p) && !rascunho(p));
      el.querySelector('[data-abas]').innerHTML = abas([['andamento', 'Em andamento', andamento.length], ['rascunhos', 'Rascunhos salvos', rascunhos.length], ['concluidos', 'Concluídos']], f).toString();
      el.querySelector('[data-corpo]').innerHTML = tabela({
        linhas,
        vazio: { andamento: 'Nenhum pedido em andamento.', rascunhos: 'Nenhum rascunho salvo. Em "Solicitar", use "Salvar rascunho" para continuar depois.', concluidos: 'Nenhum pedido concluído.' }[f],
        classeLinha: (p) => ((p.estados || []).some((e) => ['CORRECAO_SOLICITACAO', 'RASCUNHO'].includes(e)) ? 'destaque clicavel' : 'clicavel'),
        colunas: [
          { titulo: 'Pedido', ordem: (p) => p.id, valor: (p) => h`<a href="#/pedido?id=${p.id}" class="forte">${p.codigo}</a><span class="sub">${dataHora(p.criado_em)}</span>` },
          { titulo: 'Centro de custo', valor: (p) => (p.centro_codigo ? `${p.centro_codigo} ${p.centro_nome}` : p.centro_nome) },
          { titulo: 'Itens', classe: 'num', valor: (p) => h`${p.itens}${p.compras ? h`<span class="sub">${p.compras} comprados</span>` : ''}` },
          { titulo: 'Situação', valor: (p) => resumoEstados(p) },
          { titulo: 'Data desejada', ordem: (p) => p.data_desejada || '', valor: (p) => dataBR(p.data_desejada) || '—' },
        ],
      }).toString();
    };
    const carregar = async () => { dados = await api('/api/pedidos?escopo=minhas'); desenhar(); };
    el.addEventListener('click', (ev) => {
      const tr = ev.target.closest('tr.clicavel');
      if (tr && !ev.target.closest('a,button')) tr.querySelector('a')?.click();
    });
    aoClicar(el, { aba: (a) => { f = a; desenhar(); }, solicitar: () => escolherSolicitacao() });
    await carregar();
    return { recarregar: carregar };
  },
};

// Solicitar: compra avulsa de área ou, para quem cuida de um projeto, pela lista de materiais.
async function escolherSolicitacao() {
  const projetos = (await api('/api/projetos')).filter((p) => p.ativo && [p.gerente_id, p.diretor_id, p.responsavel_id].includes(estado.usuario.id));
  if (!projetos.length) { location.hash = '#/solicitar'; return; }
  const dlg = painel({
    titulo: 'Solicitar',
    descricao: 'O que você quer pedir?',
    largo: false,
    corpo: h`<div class="escolhas">
      <a class="escolha" href="#/solicitar"><strong>Compra avulsa de uma área</strong><span>Manutenção, Operação, Marketing… O Gestor da área aprova.</span></a>
      ${projetos.map((p) => h`<a class="escolha" href="#/projeto?id=${p.id}"><strong>${p.codigo} ${p.nome}</strong><span>Pela lista de materiais do projeto: marque os materiais e use "Solicitar compra".</span></a>`)}
    </div>`,
  });
  dlg.addEventListener('click', (ev) => { if (ev.target.closest('a')) dlg.close(); });
}

// =====================================================================
export const pedido = {
  titulo: 'Pedido',
  menu: 'minhas',
  entidades: ['pedido', 'compra', 'inspecao'],
  async montar(el, params) {
    const id = params.get('id');
    let p;
    const meu = () => p.solicitante_id === estado.usuario.id;
    const desenhar = () => {
      document.title = `${p.codigo} · Innomaker`;
      const rascunhos = p.itens.filter((i) => i.estado === 'RASCUNHO');
      const total = p.itens.filter((i) => !['RECUSADO', 'CANCELADO'].includes(i.estado))
        .reduce((s, i) => s + Number(i.compra_valor ?? i.cotacao_total ?? i.preco_estimado * i.quantidade), 0);
      el.innerHTML = h`
        ${cabecalho(`Pedido ${p.codigo}`, h`${p.centro_codigo ? `${p.centro_codigo} ` : ''}${p.centro_nome} · ${p.solicitante_nome} · ${dataHora(p.criado_em)}${p.cancelado ? h` <span class="selo off">Cancelado</span>` : ''}`,
          h`${meu() && rascunhos.length ? h`<button class="btn btn-principal" data-acao="enviar">Enviar ${rascunhos.length} ${rascunhos.length === 1 ? 'item' : 'itens'}</button>` : ''}
            ${pode('suprimentos') && !p.cancelado ? h`<button class="btn btn-perigo" data-acao="cancelarPedido">Cancelar pedido</button>` : ''}`)}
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
            { titulo: 'Situação', valor: (i) => h`${situacaoItem(i)}${i.previsao_entrega && i.compra_situacao !== 'ENTREGUE' ? h`<span class="sub">previsão ${dataBR(i.previsao_entrega)}</span>` : ''}` },
            { titulo: 'Valor', classe: 'num', valor: (i) => (i.compra_valor != null ? h`${moeda(i.compra_valor)}<span class="sub">${i.compra_fornecedor}</span>`
              : i.cotacao_total != null ? h`${moeda(i.cotacao_total)}<span class="sub">cotado · ${i.cotacao_fornecedor}</span>` : h`<span class="sub">${Number(i.preco_estimado) ? `${moeda(i.preco_estimado * i.quantidade)} estimado` : '—'}</span>`) },
            { titulo: '', valor: (i) => acoes(
              [meu() && ['RASCUNHO', 'CORRECAO_SOLICITACAO'].includes(i.estado) && { acao: 'corrigir', id: i.id, rotulo: 'Corrigir', principal: i.estado === 'CORRECAO_SOLICITACAO' },
                meu() && i.estado === 'CORRECAO_SOLICITACAO' && { acao: 'reenviar', id: i.id, rotulo: 'Reenviar' }],
              [{ acao: 'detalhe', id: i.id, rotulo: 'Detalhes e rastreio' },
                !['RECUSADO', 'CANCELADO'].includes(i.estado) && !i.compra_id && (pode('suprimentos') || (meu() && ['RASCUNHO', 'CORRECAO_SOLICITACAO', 'AGUARDANDO_NECESSIDADE', 'AGUARDANDO_DIRETOR_NECESSIDADE', 'NAO_ENVIADO'].includes(i.estado)))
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
      enviar: () => confirmar({
        titulo: `Enviar ${p.codigo}`, descricao: 'Os itens em rascunho seguem para aprovação ou cotação.', botao: 'Enviar',
        aoEnviar: async (_m, opId) => { const r = await api(`/api/pedidos/${p.id}/enviar`, { metodo: 'POST', opId, dados: {} }); avisar('Pedido enviado.'); await carregar(); return r; },
      }),
      corrigir: async (iid) => {
        const i = item(iid);
        const ultima = (await api(`/api/itens/${i.id}`)).decisoes.filter((d) => d.resultado === 'ALTERACAO').at(-1);
        const campos = i.material_id
          ? [{ nome: 'quantidade', rotulo: `Quantidade (${i.unidade})`, tipo: 'decimal', obrigatorio: true }, { nome: 'descricao', rotulo: 'Observação', tipo: 'textarea', max: 2000 }]
          : [
            { nome: 'nome', rotulo: 'Produto', obrigatorio: true, max: 160, largo: true },
            { nome: 'categoria', rotulo: 'Categoria', tipo: 'select', opcoes: await opcoesLista('CATEGORIA'), obrigatorio: true },
            { nome: 'quantidade', rotulo: 'Quantidade', tipo: 'decimal', obrigatorio: true },
            { nome: 'unidade', rotulo: 'Unidade', tipo: 'select', opcoes: await opcoesLista('UNIDADE'), obrigatorio: true },
            { nome: 'preco_estimado', rotulo: 'Preço estimado (R$)', tipo: 'moeda' },
            { nome: 'link_referencia', rotulo: 'Link de referência', tipo: 'url', largo: true, max: 1000 },
            { nome: 'descricao', rotulo: 'Descrição', tipo: 'textarea', max: 2000 },
          ];
        return formulario({
          titulo: `Corrigir ${i.nome}`,
          descricao: ultima ? `Pedido de alteração de ${ultima.usuario_nome}: ${ultima.motivo}` : '',
          campos,
          valores: i,
          botao: 'Salvar correção',
          aoEnviar: async (d, opId) => { const r = await api(`/api/itens/${i.id}`, { metodo: 'PUT', opId, dados: { ...d, versao: i.versao } }); avisar('Correção salva. Agora reenvie o item.'); await carregar(); return r; },
        });
      },
      reenviar: (iid) => {
        const i = item(iid);
        return confirmar({
          titulo: `Reenviar ${i.nome}`, descricao: `O item volta para aprovação como revisão R${String(i.revisao + 1).padStart(2, '0')}.`, botao: 'Reenviar',
          aoEnviar: async (_m, opId) => { const r = await api(`/api/itens/${i.id}/reenviar`, { metodo: 'POST', opId, dados: { versao: i.versao } }); avisar('Item reenviado.'); await carregar(); return r; },
        });
      },
      cancelarItem: (iid) => {
        const i = item(iid);
        return confirmar({
          titulo: `Cancelar ${i.nome}`, descricao: 'O item é encerrado e fica no histórico.', motivo: true, perigo: true, botao: 'Cancelar item',
          aoEnviar: async (m, opId) => { const r = await api(`/api/itens/${i.id}/cancelar`, { metodo: 'POST', opId, dados: { motivo: m, versao: i.versao } }); avisar('Item cancelado.'); await carregar(); return r; },
        });
      },
      cancelarPedido: () => confirmar({
        titulo: `Cancelar o pedido ${p.codigo}`, descricao: 'Só é possível enquanto nada foi pago nem recebido. Todos os itens em aberto são cancelados.', motivo: true, perigo: true, botao: 'Cancelar pedido',
        aoEnviar: async (m, opId) => { const r = await api(`/api/pedidos/${p.id}/cancelar`, { metodo: 'POST', opId, dados: { motivo: m } }); avisar('Pedido cancelado.'); await carregar(); return r; },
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
    { nome: 'frete', rotulo: 'Frete (R$)', tipo: 'moeda' },
    { nome: 'desconto', rotulo: 'Desconto (R$)', tipo: 'moeda' },
    { nome: 'prazo_dias', rotulo: 'Prazo de entrega (dias)', tipo: 'numero', min: 0, maxNum: 365 },
    { nome: 'pagamento', rotulo: 'Condição de pagamento', max: 120, placeholder: 'Ex.: Pix à vista, boleto 28 dias' },
    { nome: 'validade', rotulo: 'Validade da proposta', tipo: 'data' },
    { nome: 'link', rotulo: 'Link', tipo: 'url', max: 1000, largo: true, placeholder: 'https://' },
    { nome: 'anexo', rotulo: 'Proposta em arquivo (opcional)', tipo: 'arquivo', docTipo: 'PROPOSTA', largo: true },
    { nome: 'observacoes', rotulo: 'Observações', tipo: 'textarea', max: 1000 },
  ];
  const opcoes = ativas.map((c) => ({ valor: c.id, rotulo: `${c.fornecedor} · ${moeda(c.total)}${c.prazo_dias != null ? ` · ${c.prazo_dias} dias` : ''}${c.origem === 'SOLICITANTE' ? ' (referência)' : ''}` }));
  const menor = ativas.reduce((m, c) => (!m || Number(c.total) < Number(m.total) ? c : m), null);
  return dialogoEnvio({
    titulo: `Cotar: ${i.nome}`,
    descricao: `${i.pedido_codigo} · ${num(i.quantidade)} ${i.unidade} · ${i.centro_codigo || i.centro_nome}${i.data_desejada ? ` · desejado para ${dataBR(i.data_desejada)}` : ''}`,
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

export const cotacoes = {
  titulo: 'Cotações',
  ver: () => pode('suprimentos'),
  entidades: ['pedido'],
  async montar(el) {
    let aba = 'para_cotar';
    let dados = [];
    let busca = '';
    el.innerHTML = h`${cabecalho('Cotações', 'Itens liberados para cotação. Inclua as propostas, escolha uma com justificativa e envie para a aprovação comercial (Gerente e depois Diretor).')}
      <div data-abas></div><div class="filtros"><label>Buscar<input type="search" data-filtro="busca" placeholder="Item, pedido ou centro de custo"></label></div><div data-corpo></div>`.toString();
    const desenhar = () => {
      el.querySelector('[data-abas]').innerHTML = abas([['para_cotar', 'Para cotar', estado.pendencias.para_cotar], ['em_aprovacao', 'Em aprovação'], ['concluidos', 'Aprovados']], aba).toString();
      const b = normal(busca);
      const linhas = dados.filter((i) => !b || normal(`${i.nome} ${i.pedido_codigo} ${i.centro_codigo} ${i.centro_nome}`).includes(b));
      el.querySelector('[data-corpo]').innerHTML = tabela({
        linhas,
        vazio: aba === 'para_cotar' ? 'Nada para cotar agora.' : 'Nenhum item.',
        classeLinha: (i) => (i.estado === 'NOVA_COTACAO' ? 'destaque' : ''),
        colunas: [
          { titulo: 'Item', ordem: (i) => i.nome, valor: (i) => h`${nomeItem(i)}<span class="sub">${num(i.quantidade)} ${i.unidade} · ${i.categoria}</span>` },
          { titulo: 'Pedido', ordem: (i) => i.pedido_codigo, valor: (i) => h`<a href="#/pedido?id=${i.pedido_id}">${i.pedido_codigo}</a><span class="sub">${i.centro_codigo || i.centro_nome} · ${i.solicitante_nome}</span>` },
          { titulo: 'Situação', valor: (i) => h`${selo(ESTADOS_ITEM, i.estado)}<span class="sub">${desde(i.aguardando_desde)}</span>` },
          aba === 'para_cotar'
            ? { titulo: 'Propostas', classe: 'num', ordem: (i) => i.propostas, valor: (i) => String(i.propostas) }
            : { titulo: 'Escolhida', classe: 'num', ordem: (i) => Number(i.cotacao_total), valor: (i) => h`${moeda(i.cotacao_total)}<span class="sub">${i.cotacao_fornecedor || ''}</span>` },
          { titulo: 'Desejado para', ordem: (i) => i.data_desejada || '9999', valor: (i) => dataBR(i.data_desejada) || '—' },
          { titulo: '', valor: (i) => (aba === 'para_cotar' ? acoes([{ acao: 'cotar', id: i.id, rotulo: 'Cotar', principal: true }]) : acoes([{ acao: 'detalhe', id: i.id, rotulo: 'Detalhes' }])) },
        ],
      }).toString();
    };
    const carregar = async () => { dados = await api(`/api/cotacoes?aba=${aba}`); desenhar(); };
    aoDigitar(el, (_c, v) => { busca = v; desenhar(); });
    ligarDetalhe(el);
    aoClicar(el, {
      aba: async (a) => { aba = a; await carregar(); },
      cotar: (id) => abrirCotacao(id, carregar),
      detalhe: (id) => detalheItem(id),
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
    el.innerHTML = h`${cabecalho('Comprar', 'Itens aprovados pelo Diretor, prontos para a compra. Registre quem paga, o valor e os documentos.')}<div data-corpo></div>`.toString();
    const desenhar = () => {
      el.querySelector('[data-corpo]').innerHTML = tabela({
        linhas: dados,
        vazio: 'Nenhum item aprovado esperando compra.',
        colunas: [
          { titulo: 'Item', ordem: (i) => i.nome, valor: (i) => h`${nomeItem(i)}<span class="sub">${num(i.quantidade)} ${i.unidade}</span>` },
          { titulo: 'Pedido', ordem: (i) => i.pedido_codigo, valor: (i) => h`<a href="#/pedido?id=${i.pedido_id}">${i.pedido_codigo}</a><span class="sub">${i.centro_codigo || i.centro_nome}</span>` },
          { titulo: 'Proposta aprovada', classe: 'num', ordem: (i) => Number(i.cotacao_total), valor: (i) => h`<strong>${moeda(i.cotacao_total)}</strong><span class="sub">${i.cotacao_fornecedor}${i.cotacao_canal ? ` · ${i.cotacao_canal}` : ''}${i.cotacao_prazo != null ? ` · ${i.cotacao_prazo} dias` : ''}</span>` },
          { titulo: 'Desejado para', ordem: (i) => i.data_desejada || '9999', valor: (i) => dataBR(i.data_desejada) || '—' },
          { titulo: '', valor: (i) => acoes([{ acao: 'comprar', id: i.id, rotulo: 'Registrar compra', principal: true }], [{ acao: 'detalhe', id: i.id, rotulo: 'Detalhes' }]) },
        ],
      }).toString();
    };
    const carregar = async () => { dados = await api('/api/comprar'); desenhar(); };
    ligarDetalhe(el);
    aoClicar(el, {
      detalhe: (id) => detalheItem(id),
      comprar: async (id) => {
        const i = dados.find((x) => String(x.id) === id);
        const pessoas = await opcoesPessoas();
        const prazo = i.cotacao_prazo != null ? new Date(Date.now() + i.cotacao_prazo * 86400000).toISOString().slice(0, 10) : '';
        return formulario({
          titulo: `Registrar compra: ${i.nome}`,
          descricao: `${i.pedido_codigo} · ${num(i.quantidade)} ${i.unidade} · ${i.cotacao_fornecedor} · aprovado ${moeda(i.cotacao_total)}. Valor acima do aprovado avisa o Gerente e o Diretor.`,
          largo: true,
          campos: [
            { nome: 'valor_total', rotulo: 'Valor total pago (R$)', tipo: 'moeda', obrigatorio: true },
            { nome: 'forma_pagamento', rotulo: 'Forma de pagamento', tipo: 'select', opcoes: FORMAS, obrigatorio: true },
            { nome: 'quem_paga', rotulo: 'Quem paga', tipo: 'select', vazio: false, opcoes: [{ valor: 'EMPRESA', rotulo: 'Empresa (o Financeiro paga)' }, { valor: 'FUNCIONARIO', rotulo: 'Funcionário (gera reembolso)' }] },
            { nome: 'funcionario_id', rotulo: 'Funcionário que pagou', tipo: 'select', opcoes: pessoas, ajuda: 'Só quando o funcionário paga.' },
            { nome: 'data_compra', rotulo: 'Data da compra', tipo: 'data', obrigatorio: true },
            { nome: 'previsao_entrega', rotulo: 'Previsão de entrega', tipo: 'data' },
            { nome: 'numero_pedido_fornecedor', rotulo: 'Nº do pedido no fornecedor', max: 80 },
            { nome: 'nfe', rotulo: 'Nota fiscal (opcional agora)', tipo: 'arquivo', docTipo: 'NFE' },
            { nome: 'boleto', rotulo: 'Boleto (se a forma for boleto)', tipo: 'arquivo', docTipo: 'BOLETO' },
            { nome: 'observacoes', rotulo: 'Observações', tipo: 'textarea', max: 1000 },
          ],
          valores: { valor_total: i.cotacao_total, data_compra: hojeISO(), previsao_entrega: prazo, quem_paga: 'EMPRESA' },
          botao: 'Registrar compra',
          aoEnviar: async (d, opId) => {
            const anexos = [d.nfe, d.boleto].filter(Boolean);
            delete d.nfe; delete d.boleto;
            if (d.quem_paga !== 'FUNCIONARIO') delete d.funcionario_id;
            const r = await api('/api/compras', { metodo: 'POST', opId, dados: { ...d, item_id: i.id, anexos } });
            avisar(d.quem_paga === 'FUNCIONARIO' ? 'Compra registrada e reembolso gerado.' : 'Compra registrada.');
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
export const acompanhamento = {
  titulo: 'Acompanhamento',
  ver: () => pode('suprimentos', 'consulta'),
  entidades: ['compra', 'inspecao'],
  async montar(el) {
    let aba = 'andamento';
    let dados = [];
    let busca = '';
    const edita = pode('suprimentos');
    el.innerHTML = h`${cabecalho('Acompanhamento', 'Compras feitas: previsão, rastreio, chegada, pagamento e tratativas.')}
      <div data-abas></div><div class="filtros"><label>Buscar<input type="search" data-filtro="busca" placeholder="Item, pedido, fornecedor ou rastreio"></label></div><div data-corpo></div>`.toString();
    const atrasada = (c) => c.previsao_entrega && c.previsao_entrega < hojeISO() && ['COMPRADO', 'EM_TRANSPORTE', 'PARCIAL'].includes(c.situacao);
    const desenhar = () => {
      el.querySelector('[data-abas]').innerHTML = abas([['andamento', 'Em andamento'], ['entregues', 'Entregues'], ['canceladas', 'Canceladas']], aba).toString();
      const b = normal(busca);
      const linhas = dados.filter((c) => !b || normal(`${c.nome} ${c.pedido_codigo} ${c.fornecedor} ${c.rastreio}`).includes(b));
      el.querySelector('[data-corpo]').innerHTML = tabela({
        linhas,
        vazio: 'Nenhuma compra aqui.',
        classeLinha: (c) => (atrasada(c) ? 'atraso' : ''),
        colunas: [
          { titulo: 'Item', ordem: (c) => c.nome, valor: (c) => h`<a href="#" data-item="${c.item_id}" class="forte">${c.nome}</a><span class="sub"><a href="#/pedido?id=${c.pedido_id}">${c.pedido_codigo}</a> · ${c.centro_codigo || c.centro_nome}</span>` },
          { titulo: 'Fornecedor', ordem: (c) => c.fornecedor, valor: (c) => h`${c.fornecedor}<span class="sub">${c.numero_pedido_fornecedor || ''}</span>` },
          { titulo: 'Valor', classe: 'num', ordem: (c) => Number(c.valor_total), valor: (c) => h`${moeda(c.valor_total)}<span class="sub">${c.quem_paga === 'FUNCIONARIO' ? `pago por ${c.funcionario_nome}` : (c.pago_em ? `pago em ${dataBR(c.pago_em)}` : 'aguardando pagamento')}</span>` },
          { titulo: 'Situação', ordem: (c) => c.situacao, valor: (c) => h`${selo(COMPRA, c.situacao)}<span class="sub">${num(Number(c.recebido) - Number(c.reprovado))} de ${num(Number(c.quantidade) - Number(c.quantidade_cancelada))} ${c.unidade} aceitos</span>` },
          { titulo: 'Previsão', ordem: (c) => c.previsao_entrega || '9999', valor: (c) => h`${dataBR(c.previsao_entrega) || '—'}${atrasada(c) ? h`<span class="sub texto-perigo">atrasada</span>` : ''}${c.rastreio ? h`<span class="sub">${c.transportadora} ${c.rastreio}</span>` : ''}` },
          { titulo: '', valor: (c) => (edita && !['CANCELADO'].includes(c.situacao) ? acoes(
            [c.situacao !== 'ENTREGUE' && { acao: 'chegada', id: c.id, rotulo: 'Registrar chegada', principal: true }],
            [c.situacao !== 'ENTREGUE' && { acao: 'atualizar', id: c.id, rotulo: 'Atualizar previsão e rastreio' },
              { acao: 'documento', id: c.id, rotulo: 'Anexar NFe ou boleto' },
              { acao: 'devolucao', id: c.id, rotulo: 'Registrar devolução de valor' },
              Number(c.recebido) === 0 && { acao: 'recotar', id: c.id, rotulo: 'Comprar em outro fornecedor' },
              Number(c.recebido) === 0 && { acao: 'cancelar', id: c.id, rotulo: 'Cancelar compra', perigo: true },
              { acao: 'historico', id: c.id, rotulo: 'Histórico' }],
          ) : acoes([], [{ acao: 'historico', id: c.id, rotulo: 'Histórico' }])) },
        ],
      }).toString();
    };
    const carregar = async () => { dados = await api(`/api/compras?aba=${aba}`); desenhar(); };
    aoDigitar(el, (_c, v) => { busca = v; desenhar(); });
    ligarDetalhe(el);
    const compra = (id) => dados.find((c) => String(c.id) === id);
    aoClicar(el, {
      aba: async (a) => { aba = a; await carregar(); },
      historico: (id) => { const c = compra(id); verHistorico('compra', c.id, `${c.pedido_codigo} ${c.nome}`); },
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
      chegada: async (id) => {
        const c = compra(id);
        const saldo = Number(c.quantidade) - Number(c.quantidade_cancelada) - (Number(c.recebido) - Number(c.reprovado));
        return formulario({
          titulo: `Registrar chegada: ${c.nome}`,
          descricao: `Falta receber ${num(saldo)} ${c.unidade}. O item vai para a inspeção e só entra no estoque com a parte aprovada.`,
          campos: [
            { nome: 'quantidade', rotulo: `Quantidade que chegou (${c.unidade})`, tipo: 'decimal', obrigatorio: true },
            { nome: 'data', rotulo: 'Data da chegada', tipo: 'data', obrigatorio: true },
            { nome: 'inspetor_id', rotulo: 'Quem inspeciona', tipo: 'select', opcoes: await opcoesPessoas(), vazio: 'Eu mesmo', ajuda: 'Se for outra pessoa, ela recebe um aviso.' },
            { nome: 'observacoes', rotulo: 'Observações', tipo: 'textarea', max: 1000 },
          ],
          valores: { quantidade: saldo, data: hojeISO() },
          botao: 'Registrar chegada',
          aoEnviar: async (d, opId) => { const r = await api(`/api/compras/${c.id}/recebimentos`, { metodo: 'POST', opId, dados: d }); avisar('Chegada registrada. A inspeção está pendente.'); await carregar(); return r; },
        });
      },
      documento: (id) => {
        const c = compra(id);
        return formulario({
          titulo: `Anexar documento: ${c.nome}`,
          campos: [
            { nome: 'tipo', rotulo: 'Tipo', tipo: 'select', vazio: false, opcoes: [{ valor: 'NFE', rotulo: 'Nota fiscal (NFe)' }, { valor: 'BOLETO', rotulo: 'Boleto' }, { valor: 'OUTRO', rotulo: 'Outro' }] },
            { nome: 'arquivo', rotulo: 'Arquivo (PDF, imagem ou XML)', tipo: 'html', html: h`<input type="file" name="arquivo" accept=".pdf,.png,.jpg,.jpeg,.webp,.xml" required>` },
          ],
          botao: 'Anexar',
          aoEnviar: async (_d, opId) => {
            const form = document.querySelector('dialog form');
            const arq = form.elements.arquivo.files[0];
            if (!arq) throw new Error('Escolha o arquivo.');
            const doc = await enviarArquivo(arq, form.elements.tipo.value);
            const r = await api(`/api/compras/${c.id}/documentos`, { metodo: 'POST', opId, dados: { anexos: [doc.id] } });
            avisar('Documento anexado.');
            await carregar();
            return r;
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
      cancelar: (id) => {
        const c = compra(id);
        return confirmar({
          titulo: `Cancelar a compra de ${c.nome}`, descricao: 'O item continua aprovado e pode ser comprado de novo. Se houver reembolso ainda não pago, ele é cancelado junto.', motivo: true, perigo: true, botao: 'Cancelar compra',
          aoEnviar: async (m, opId) => { const r = await api(`/api/compras/${c.id}/cancelar`, { metodo: 'POST', opId, dados: { motivo: m, versao: c.versao } }); avisar('Compra cancelada.'); await carregar(); return r; },
        });
      },
      recotar: (id) => {
        const c = compra(id);
        return confirmar({
          titulo: `Comprar ${c.nome} em outro fornecedor`, descricao: 'Esta compra é cancelada e o item volta para Cotações. A nova proposta passa de novo pela aprovação comercial.', motivo: true, botao: 'Voltar para cotação',
          aoEnviar: async (m, opId) => { const r = await api(`/api/compras/${c.id}/recotar`, { metodo: 'POST', opId, dados: { motivo: m, versao: c.versao } }); avisar('Item devolvido para cotação.'); await carregar(); return r; },
        });
      },
    });
    await carregar();
    return { recarregar: carregar };
  },
};

// =====================================================================
export const calendario = {
  titulo: 'Calendário',
  ver: () => pode('suprimentos', 'consulta'),
  entidades: ['compra', 'pedido'],
  async montar(el) {
    let mes = mesISO();
    const desenhar = async () => {
      const { eventos } = await api(`/api/calendario?mes=${mes}`);
      const [a, m] = mes.split('-').map(Number);
      const primeiro = new Date(Date.UTC(a, m - 1, 1));
      const dias = new Date(Date.UTC(a, m, 0)).getUTCDate();
      const inicio = (primeiro.getUTCDay() + 6) % 7; // segunda primeiro
      const porDia = {};
      eventos.forEach((e) => { (porDia[e.data] ||= []).push(e); });
      const celulas = [];
      for (let i = 0; i < inicio; i++) celulas.push(h`<div class="dia vazio-dia"></div>`);
      for (let d = 1; d <= dias; d++) {
        const iso = `${mes}-${String(d).padStart(2, '0')}`;
        const evs = porDia[iso] || [];
        celulas.push(h`<div class="dia ${iso === hojeISO() ? 'hoje' : ''}"><span class="n">${d}</span>
          ${evs.map((e) => h`<a href="#/pedido?id=${e.pedido_id}" class="evento ${e.tipo === 'ENTREGA' ? 'entrega' : 'desejada'}" title="${e.pedido_codigo} · ${e.nome}${e.fornecedor ? ` · ${e.fornecedor}` : ''}">${e.tipo === 'ENTREGA' ? '▸ ' : '◦ '}${e.nome}</a>`)}</div>`);
      }
      el.innerHTML = h`${cabecalho('Calendário', 'Previsões de entrega das compras e datas desejadas dos pedidos ainda não entregues.',
        h`<button class="btn" data-acao="mes" data-id="-1">Anterior</button><strong class="mes-atual">${mesBR(mes)}</strong><button class="btn" data-acao="mes" data-id="1">Próximo</button>`)}
        <div class="legenda"><span><i class="ev-entrega"></i>Previsão de entrega</span><span><i class="ev-desejada"></i>Data desejada</span></div>
        <div class="calendario">${['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'].map((d) => h`<div class="dia-semana">${d}</div>`)}${celulas}</div>
        ${eventos.length ? '' : h`<p class="vazio">Nada marcado neste mês.</p>`}`.toString();
    };
    aoClicar(el, {
      mes: async (passo) => {
        const [a, m] = mes.split('-').map(Number);
        const d = new Date(Date.UTC(a, m - 1 + Number(passo), 1));
        mes = d.toISOString().slice(0, 7);
        await desenhar();
      },
    });
    await desenhar();
    return { recarregar: desenhar };
  },
};

// =====================================================================
const telaInspecoes = (soMinhas) => ({
  titulo: soMinhas ? 'Minhas inspeções' : 'Inspeções',
  ...(soMinhas ? {} : { ver: () => pode('suprimentos', 'estoque') }),
  entidades: ['inspecao', 'compra'],
  async montar(el) {
    let aba = 'pendentes';
    const minhas = soMinhas;
    let dados = [];
    el.innerHTML = h`${cabecalho(soMinhas ? 'Minhas inspeções' : 'Inspeções', soMinhas ? 'Inspeções atribuídas a você. Confira o que chegou: só a quantidade aprovada entra no estoque.' : 'Todas as inspeções. Só a quantidade aprovada entra no estoque; as unidades com defeito seguem a tratativa (troca, devolução ou nova cotação).',
      !soMinhas && pode('estoque', 'suprimentos', 'consulta') ? h`<a class="btn" href="#/estoque">Itens em estoque</a>${pode('estoque') ? h`<a class="btn" href="#/etiquetas">Etiquetas</a>` : ''}` : '')}
      <div data-abas></div><div data-corpo></div>`.toString();
    const desenhar = () => {
      el.querySelector('[data-abas]').innerHTML = abas([['pendentes', 'Pendentes'], ['concluidas', 'Concluídas']], aba).toString();
      el.querySelector('[data-corpo]').innerHTML = tabela({
        linhas: dados,
        vazio: aba === 'pendentes' ? 'Nenhuma inspeção pendente.' : 'Nenhuma inspeção concluída.',
        colunas: [
          { titulo: 'Item', valor: (x) => h`<strong>${x.nome}</strong><span class="sub"><a href="#/pedido?id=${x.pedido_id}">${x.pedido_codigo}</a> · ${x.fornecedor}</span>` },
          { titulo: 'Chegou', classe: 'num', valor: (x) => h`${num(x.quantidade)} ${x.unidade}<span class="sub">${dataBR(x.data_chegada)}</span>` },
          { titulo: 'Inspetor', valor: (x) => h`${x.inspetor_nome || '—'}${x.dispensada ? h`<span class="sub">categoria sem inspeção</span>` : ''}` },
          aba === 'pendentes'
            ? { titulo: 'Centro de custo', valor: (x) => x.centro_codigo || x.centro_nome }
            : { titulo: 'Resultado', valor: (x) => h`${num(x.aprovada)} aprovada(s)${Number(x.reprovada) ? h`<span class="sub texto-perigo">${num(x.reprovada)} reprovada(s): ${x.tratativa?.toLowerCase()}</span>` : ''}<span class="sub">${x.itens_estoque} no estoque</span>` },
          { titulo: '', valor: (x) => (aba === 'pendentes' && (x.inspetor_id === estado.usuario.id || pode('suprimentos', 'estoque'))
            ? acoes([{ acao: 'inspecionar', id: x.id, rotulo: x.dispensada ? 'Dar entrada' : 'Inspecionar', principal: true }]) : '') },
        ],
      }).toString();
    };
    const carregar = async () => { dados = await api(`/api/inspecoes?aba=${aba === 'pendentes' ? 'pendentes' : 'concluidas'}${minhas ? '&minhas=1' : ''}`); desenhar(); };
    aoClicar(el, {
      aba: async (a) => { aba = a; await carregar(); },
      inspecionar: async (id) => inspecionar(dados.find((x) => String(x.id) === id), carregar),
    });
    await carregar();
    return { recarregar: carregar };
  },
});
export const inspecoes = telaInspecoes(false);
export const minhasInspecoes = telaInspecoes(true);

async function inspecionar(x, aoConcluir) {
  const [locais, projetos] = await Promise.all([opcoesLocais(), opcoesCentros('PROJETO')]);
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
      ${campoHtml({ nome: 'classificacao', rotulo: 'Classificação no estoque', tipo: 'select', obrigatorio: true, vazio: false, opcoes: [
        { valor: 'CON', rotulo: 'Consumível / Uso e Consumo (CON)' }, { valor: 'TEC', rotulo: 'Componente / Equipamento Técnico (TEC)' }, { valor: 'ATI', rotulo: 'Ativo / Bem Permanente (ATI)' }] })}
      <div class="campo" data-manut hidden>${campoHtml({ nome: 'manutencao', rotulo: 'Passível de manutenção (uma linha por unidade, com série)', tipo: 'checkbox' })}</div>
      ${campoHtml({ nome: 'nome_estoque', rotulo: 'Nome no estoque', max: 160, ajuda: 'O código curto do ID vem das duas primeiras palavras.' }, x.nome)}
      ${campoHtml({ nome: 'local_id', rotulo: 'Local', tipo: 'select', opcoes: locais, obrigatorio: true })}
      ${campoHtml({ nome: 'centro_destino_id', rotulo: 'Destinado a algum projeto?', tipo: 'select', opcoes: projetos, vazio: 'Não, uso geral' }, x.centro_tipo === 'PROJETO' ? x.centro_id : '')}
      ${campoHtml({ nome: 'referencia', rotulo: 'Modelo / referência', max: 200 })}
      ${campoHtml({ nome: 'responsavel', rotulo: 'Responsável pelo item', max: 160 })}
      ${campoHtml({ nome: 'manual', rotulo: 'Manual: link, referência ou localização', max: 1000, largo: true })}
      <div class="campo largo" data-series hidden></div>
    </div>`,
    aoMontar: (dlg, form) => {
      const atualizar = () => {
        const ap = form.elements.aprovada.disabled ? total : Number(String(form.elements.aprovada.value).replace(/\./g, '').replace(',', '.')) || 0;
        dlg.querySelector('[data-reprovacao]').hidden = !(ap < total);
        const cls = form.elements.classificacao.value;
        dlg.querySelector('[data-manut]').hidden = cls !== 'ATI';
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
          referencia: form.elements.referencia.value,
          responsavel: form.elements.responsavel.value,
          manual: form.elements.manual.value,
          series,
        },
      });
      const codigos = r.estoque.map((e) => e.codigo);
      avisar(codigos.length ? `Entrada no estoque: ${codigos.slice(0, 3).join(', ')}${codigos.length > 3 ? '…' : ''}` : 'Inspeção concluída.');
      if (r.sem_serie) avisar(`${r.sem_serie} unidade(s) sem número de série.`, 'erro');
      await aoConcluir();
      // Destinado a projeto: oferece a impressão das etiquetas.
      const destino = form.elements.centro_destino_id.value;
      if (codigos.length && destino) {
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

// =====================================================================
// Aba "Produtos" da Consulta: cada item pedido, com filtros por mês de solicitação, compra e pagamento.
const consultaProdutos = {
  async montar(el) {
    const f = { mes_solicitacao: '', mes_compra: '', mes_pagamento: '', centro_id: '', estado: '' };
    const centros = await opcoesCentros();
    let dados = [];
    el.innerHTML = h`<div class="filtros">
        <span class="espaco"></span><a class="btn" data-exportar href="#">Excel</a>
      </div>
      <div class="filtros">
        <label>Mês da solicitação<input type="month" data-filtro="mes_solicitacao"></label>
        <label>Mês da compra<input type="month" data-filtro="mes_compra"></label>
        <label>Mês do pagamento<input type="month" data-filtro="mes_pagamento"></label>
        <label>Centro de custo<select data-filtro="centro_id"><option value="">Todos</option>${centros.map((c) => h`<option value="${c.valor}">${c.rotulo}</option>`)}</select></label>
        <label>Situação<select data-filtro="estado"><option value="">Todas</option>${Object.entries(ESTADOS_ITEM).map(([k, [r]]) => h`<option value="${k}">${r}</option>`)}</select></label>
      </div>
      <div data-kpis></div><div data-corpo></div>`.toString();
    const qs = () => new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
    const carregar = async () => {
      dados = await api(`/api/consulta/itens?${qs()}`);
      el.querySelector('[data-exportar]').href = `/api/exportar/consulta?${qs()}`;
      el.querySelector('[data-kpis]').innerHTML = numeros([
        ['Itens', String(dados.length)],
        ['Comprado', moeda(dados.reduce((s, i) => s + Number(i.compra_valor || 0), 0))],
        ['Pago', moeda(dados.filter((i) => i.pago_em).reduce((s, i) => s + Number(i.compra_valor || 0), 0))],
      ]).toString();
      el.querySelector('[data-corpo]').innerHTML = h`${tabela({
        linhas: dados.slice(0, 500),
        vazio: 'Nenhum produto com esses filtros.',
        colunas: [
          { titulo: 'Produto', ordem: (i) => i.nome, valor: (i) => h`${nomeItem(i)}<span class="sub">${num(i.quantidade)} ${i.unidade} · ${i.categoria}</span>` },
          { titulo: 'Pedido', ordem: (i) => i.pedido_codigo, valor: (i) => h`<a href="#/pedido?id=${i.pedido_id}">${i.pedido_codigo}</a><span class="sub">${i.centro_codigo || i.centro_nome}</span>` },
          { titulo: 'Situação', ordem: (i) => i.compra_situacao || i.estado, valor: (i) => situacaoItem(i) },
          { titulo: 'Fornecedor', valor: (i) => i.compra_fornecedor || i.cotacao_fornecedor || '—' },
          { titulo: 'Valor', classe: 'num', ordem: (i) => Number(i.compra_valor ?? i.cotacao_total ?? 0), valor: (i) => moeda(i.compra_valor ?? i.cotacao_total) },
          { titulo: 'Compra', ordem: (i) => i.data_compra || '', valor: (i) => h`${dataBR(i.data_compra) || '—'}${i.pago_em ? h`<span class="sub">pago ${dataBR(i.pago_em)}</span>` : ''}` },
        ],
      })}${dados.length > 500 ? h`<p class="contagem">Mostrando 500 de ${dados.length}. Use os filtros ou exporte para Excel.</p>` : ''}`.toString();
    };
    ligarDetalhe(el);
    aoDigitar(el, (c, v) => { f[c] = v; carregar(); });
    await carregar();
    return { recarregar: carregar };
  },
};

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

export const consulta = {
  titulo: 'Consulta',
  ver: () => pode('consulta', 'suprimentos', 'financeiro'),
  entidades: ['pedido', 'compra'],
  async montar(el) {
    let aba = 'pedidos';
    let produtos = null;
    const f = { busca: '', grupo: '', centro_id: '', mes: '' };
    const centros = await opcoesCentros();
    let pedidos = [];
    el.innerHTML = h`${cabecalho('Consulta', 'Todos os pedidos feitos, em qualquer situação: em aprovação, aprovados, comprados, entregues, cancelados ou recusados.')}
      <div data-abas></div><div data-corpo></div>`.toString();
    const corpo = el.querySelector('[data-corpo]');
    const desenharPedidos = () => {
      const b = normal(f.busca);
      const linhas = pedidos.filter((p) => (!f.grupo || grupoPedido(p) === f.grupo) && (!f.centro_id || String(p.centro_id) === f.centro_id)
        && (!f.mes || String(p.criado_em).slice(0, 7) === f.mes)
        && (!b || normal(`${p.codigo} ${p.centro_codigo} ${p.centro_nome} ${p.solicitante_nome}`).includes(b)));
      const contagem = Object.fromEntries(Object.keys(GRUPOS_PEDIDO).map((g) => [g, pedidos.filter((p) => grupoPedido(p) === g).length]));
      corpo.querySelector('[data-kpis]').innerHTML = numeros([
        ['Pedidos', String(pedidos.length)],
        ['Em aprovação', String(contagem.aprovacao)],
        ['Aprovados ou comprados', String(contagem.aprovado + contagem.cotacao + contagem.comprado)],
        ['Cancelados ou recusados', String(contagem.cancelado)],
      ]).toString();
      corpo.querySelector('[data-lista]').innerHTML = h`${tabela({
        linhas,
        vazio: 'Nenhum pedido com esses filtros.',
        classeLinha: (p) => (grupoPedido(p) === 'cancelado' ? 'inativo clicavel' : 'clicavel'),
        colunas: [
          { titulo: 'Pedido', ordem: (p) => p.id, valor: (p) => h`<a href="#/pedido?id=${p.id}" class="forte">${p.codigo}</a><span class="sub">${dataHora(p.criado_em)}</span>` },
          { titulo: 'Centro de custo', ordem: (p) => p.centro_codigo || p.centro_nome, valor: (p) => h`${p.centro_codigo ? `${p.centro_codigo} ` : ''}${p.centro_nome}<span class="sub">${p.origem === 'PROJETO' ? 'Lista de materiais' : 'Área'}</span>` },
          { titulo: 'Solicitante', ordem: (p) => p.solicitante_nome, valor: (p) => p.solicitante_nome },
          { titulo: 'Itens', classe: 'num', ordem: (p) => p.itens, valor: (p) => h`${p.itens}${p.compras ? h`<span class="sub">${p.compras} comprados</span>` : ''}` },
          { titulo: 'Situação', ordem: (p) => grupoPedido(p), valor: (p) => resumoEstados(p) },
          { titulo: 'Data desejada', ordem: (p) => p.data_desejada || '', valor: (p) => dataBR(p.data_desejada) || '—' },
        ],
      })}<p class="contagem">${linhas.length} de ${pedidos.length} pedidos</p>`.toString();
    };
    const montarPedidos = async () => {
      corpo.innerHTML = h`<div class="filtros">
          <label>Buscar<input type="search" data-filtro="busca" value="${f.busca}" placeholder="Pedido, centro de custo ou solicitante"></label>
          <label>Situação<select data-filtro="grupo"><option value="">Todas</option>${Object.entries(GRUPOS_PEDIDO).map(([k, v]) => h`<option value="${k}" ${k === f.grupo ? 'selected' : ''}>${v}</option>`)}</select></label>
          <label>Centro de custo<select data-filtro="centro_id"><option value="">Todos</option>${centros.map((c) => h`<option value="${c.valor}" ${String(c.valor) === f.centro_id ? 'selected' : ''}>${c.rotulo}</option>`)}</select></label>
          <label>Mês do pedido<input type="month" data-filtro="mes" value="${f.mes}"></label>
        </div><div data-kpis></div><div data-lista></div>`.toString();
      pedidos = await api('/api/pedidos?escopo=todos');
      desenharPedidos();
    };
    const desenhar = async () => {
      el.querySelector('[data-abas]').innerHTML = abas([['pedidos', 'Pedidos'], ['produtos', 'Produtos']], aba).toString();
      if (aba === 'pedidos') { produtos = null; await montarPedidos(); return; }
      // Caixa nova a cada troca de aba, para os filtros de Produtos não se acumularem.
      const alvo = document.createElement('div');
      corpo.replaceChildren(alvo);
      produtos = await consultaProdutos.montar(alvo);
    };
    corpo.addEventListener('input', (ev) => {
      if (aba !== 'pedidos' || !ev.target.dataset.filtro) return;
      f[ev.target.dataset.filtro] = ev.target.value;
      desenharPedidos();
    });
    el.addEventListener('click', (ev) => {
      const tr = ev.target.closest('tr.clicavel');
      if (aba === 'pedidos' && tr && !ev.target.closest('a,button')) tr.querySelector('a')?.click();
    });
    aoClicar(el.querySelector('[data-abas]'), { aba: async (a) => { aba = a; await desenhar(); } });
    await desenhar();
    return { recarregar: async () => { if (aba === 'pedidos') { pedidos = await api('/api/pedidos?escopo=todos'); desenharPedidos(); } else await produtos?.recarregar(); } };
  },
};

export { seguro };
