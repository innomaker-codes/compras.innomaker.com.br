// Barra de filtros comum às telas de compras e reembolsos.
// Essenciais em todas: busca, projeto (centro de custo) e período (últimos 3/6/12 meses ou
// todo o histórico, mais De/Até). Cada tela acrescenta os seus (situação, origem, tipo...).
//
// Uso:
//   const f = await criarFiltros({ busca: 'Pedido, item...', extras: [{ nome: 'origem', rotulo: 'Origem', opcoes: [...] }] });
//   el.querySelector('[data-filtros]').innerHTML = f.html();
//   f.ligar(el.querySelector('[data-filtros]'), desenhar);
//   linhas.filter((x) => f.passa(x, { texto: (x) => ..., centro: (x) => x.centro_id, data: (x) => x.criado_em, origem: origemItem }))
import { h, normal, hojeISO, opcoesCentros } from './ui.js';

export const PERIODOS = [['', 'Todo o histórico'], ['3', 'Últimos 3 meses'], ['6', 'Últimos 6 meses'], ['12', 'Últimos 12 meses']];

// Origem de um item de pedido: previsto (lista prevista aprovada) ou imprevisto (lista não prevista
// e previsto comprado acima do aprovado, como nos Indicadores). Pedido de área não é de projeto.
export const ORIGENS_ITEM = [['PREVISTO', 'Previsto'], ['IMPREVISTO', 'Imprevisto'], ['VOUCHER', 'Voucher'], ['AREA', 'Área']];
export const ROTULO_ORIGEM_ITEM = Object.fromEntries(ORIGENS_ITEM);
// Projeto com voucher não tem lista prevista: os itens dele são do voucher.
export const origemItem = (i) => (i.tipo === 'AREA' ? 'AREA' : i.centro_voucher ? 'VOUCHER' : i.tipo === 'PREVISTO' ? 'PREVISTO' : 'IMPREVISTO');

// Origem de um reembolso.
export const ORIGENS_REEMBOLSO = [
  ['COMPRA', 'Reembolso de compra'], ['FORMULARIO', 'Reembolso independente (formulário)'], ['HISTORICO', 'Histórico da planilha'],
];
export const origemReembolso = (r) => (r.legado_id ? 'HISTORICO' : r.compra_id ? 'COMPRA' : 'FORMULARIO');

// Data limite (AAAA-MM-DD) para "últimos N meses".
function limiteMeses(n) {
  const d = new Date(`${hojeISO()}T12:00:00`);
  d.setMonth(d.getMonth() - Number(n));
  return d.toISOString().slice(0, 10);
}

// inativos: o filtro de projeto mostra também os centros desativados (marcados), para consultar o histórico.
// centros: a lista de projetos já pronta ({ valor, rotulo }), no lugar dos centros de custo do sistema
// (o Financeiro teste passa os projetos da simulação).
export async function criarFiltros({ busca = 'Buscar', projeto = true, periodo = true, extras = [], inativos = false, centros: lista = null } = {}) {
  const centros = !projeto ? [] : lista || (await opcoesCentros(undefined, { inativos })).map((c) => ({ ...c, rotulo: c.ativo ? c.rotulo : `${c.rotulo} (inativo)` }));
  const v = { busca: '', projeto: '', periodo: '', de: '', ate: '' };
  for (const e of extras) v[e.nome] = e.inicial ?? '';
  const sel = (nome, rotulo, opcoes, todos) => h`<label>${rotulo}<select data-f="${nome}">
    ${todos ? h`<option value="">${todos}</option>` : ''}
    ${opcoes.map(([valor, r]) => h`<option value="${valor}" ${String(valor) === String(v[nome]) ? 'selected' : ''}>${r}</option>`)}</select></label>`;

  const f = {
    valores: v,
    html: () => h`<div class="filtros filtros-barra">
      <label class="filtro-busca">Buscar<input type="search" data-f="busca" value="${v.busca}" placeholder="${busca}"></label>
      ${projeto ? sel('projeto', 'Projeto', centros.map((c) => [c.valor, c.rotulo]), 'Todos os projetos') : ''}
      ${extras.map((e) => sel(e.nome, e.rotulo, e.opcoes, e.todos === false ? '' : (e.todos || 'Todos')))}
      ${periodo ? h`${sel('periodo', 'Período', PERIODOS, '')}
        <label>De<input type="date" data-f="de" value="${v.de}"></label>
        <label>Até<input type="date" data-f="ate" value="${v.ate}"></label>` : ''}
      <button type="button" class="btn btn-pequeno" data-limpar-filtros>Limpar filtros</button>
    </div>`.toString(),
    // Desenha a barra dentro da caixa e liga os campos (a caixa é um elemento só para a barra).
    montar(caixa, aoMudar) {
      caixa.innerHTML = f.html();
      f.ligar(caixa, aoMudar);
    },
    // Liga os campos: aoMudar é chamado a cada alteração (a busca espera a pessoa parar de digitar).
    ligar(caixa, aoMudar) {
      let t;
      const mudou = (ev) => {
        const nome = ev.target.dataset.f;
        if (!nome) return;
        v[nome] = ev.target.value;
        clearTimeout(t);
        t = setTimeout(aoMudar, ev.target.type === 'search' ? 150 : 0);
      };
      caixa.addEventListener('input', mudou);
      caixa.addEventListener('change', mudou);
      caixa.addEventListener('click', (ev) => {
        if (!ev.target.closest('[data-limpar-filtros]')) return;
        for (const k of Object.keys(v)) v[k] = extras.find((e) => e.nome === k)?.inicial ?? '';
        caixa.innerHTML = f.html();
        aoMudar();
      });
    },
    ativo: () => Object.entries(v).some(([k, x]) => x !== '' && x !== (extras.find((e) => e.nome === k)?.inicial ?? '')),
    // Confere uma linha. acc diz como ler cada filtro na linha: texto, centro, data e um por extra.
    // Um acessor pode devolver lista (ex.: pedido com itens de vários centros): basta um valor bater.
    passa(x, acc) {
      const bate = (valor, alvo) => [].concat(valor).some((y) => String(y) === String(alvo));
      if (v.busca && acc.texto && !normal(acc.texto(x)).includes(normal(v.busca))) return false;
      if (v.projeto && acc.centro && !bate(acc.centro(x), v.projeto)) return false;
      if (acc.data && (v.periodo || v.de || v.ate)) {
        const d = String(acc.data(x) || '').slice(0, 10);
        if (!d) return false;
        if (v.periodo && d < limiteMeses(v.periodo)) return false;
        if (v.de && d < v.de) return false;
        if (v.ate && d > v.ate) return false;
      }
      for (const e of extras) {
        if (v[e.nome] && acc[e.nome] && !bate(acc[e.nome](x), v[e.nome])) return false;
      }
      return true;
    },
  };
  return f;
}
