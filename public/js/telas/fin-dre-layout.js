import { h, moeda, tabela } from '../ui.js';
import { percentual } from './fin-visuais.js';

// Quadro no formato da planilha "DRE INNOMAKER" (ADM-REG-2026-004): grade fina, título e grupos em
// faixas verdes com o nome centralizado, categorias logo abaixo (as de despesas em itálico), uma linha
// em branco entre os blocos e o valor como na planilha: "R$" à esquerda, número à direita, "-" no zero.

// Linhas que só aparecem quando têm valor: contas fora do plano e, na DRE Innomaker, depreciação e
// resultado financeiro (não existem na planilha).
const SO_COM_VALOR = new Set(['OUT_REC', 'OUT_CUS', 'OUT_DO', 'DA', 'RF']);
const FORA_DO_PLANO = new Set(['OUT_REC', 'OUT_CUS', 'OUT_DO']);
// Grupos cujas categorias a planilha escreve em itálico (despesas e investimentos).
const ITALICO = new Set(['ADM', 'PES', 'TER', 'MAT', 'MKT', 'BENS', 'EMP']);
const zerada = (l) => Object.values(l.valores).every((v) => v == null || Number(v) === 0);
const numero = (v) => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function quadroDre(r) {
  const innomaker = r.modelo === 'innomaker';
  const linhas = r.linhas.filter((l) => {
    if (l.formato !== 'MOEDA') return false;
    const soComValor = innomaker ? SO_COM_VALOR.has(l.codigo) : FORA_DO_PLANO.has(l.codigo);
    if (soComValor) return !zerada(l);
    if (l.nivel && r.detalhamento !== 'completo') return false;
    return !(l.nivel && r.ocultar_zeradas && zerada(l));
  });
  const n = r.colunas.length;
  const varias = n > 1;
  const dinheiro = (l, c) => {
    const v = l.valores[c.chave];
    return h`<div class="dre-dinheiro"><span class="dre-rs">R$</span><span class="${Number(v) < 0 ? 'dre-negativo' : ''}">${v == null ? '' : Number(v) === 0 ? '-' : numero(v)}</span></div>
      ${['vertical', 'ambas'].includes(r.analise) ? h`<small class="dre-analise">AV ${percentual(l.analise_vertical?.[c.chave])}</small>` : ''}
      ${['horizontal', 'ambas'].includes(r.analise) ? h`<small class="dre-analise">AH ${percentual(l.analise_horizontal?.[c.chave])}</small>` : ''}`;
  };
  const composicao = (l) => (!innomaker && (l.detalhe || []).length ? h`<details class="dre-composicao"><summary>Composição</summary>${tabela({ linhas: l.detalhe, colunas: [
    { titulo: 'Conta', valor: (d) => `${d.codigo} ${d.nome}` },
    ...r.colunas.map((c) => ({ titulo: c.rotulo, classe: 'num', valor: (d) => moeda(d.valores[c.chave]) })),
  ] })}</details>` : '');
  const vazia = (classe) => h`<tr class="${classe}" aria-hidden="true"><td colspan="${n + 1}"></td></tr>`;
  let anterior = null; // 'faixa' | 'linha' | 'categoria'
  const corpo = linhas.map((l) => {
    const tipo = l.nivel ? 'categoria' : l.destaque ? 'faixa' : 'linha';
    // Linha em branco antes de cada bloco, como na planilha; o total de gastos fica mais afastado.
    const antes = tipo !== 'categoria' && anterior && !(tipo === 'linha' && anterior === 'linha')
      ? h`${vazia('dre-vazio')}${l.codigo === 'GT' ? vazia('dre-vao') : ''}` : '';
    anterior = tipo;
    const italico = tipo === 'categoria' && ITALICO.has(l.codigo.split('_')[0]);
    return h`${antes}<tr class="dre-${tipo}${italico ? ' dre-italico' : ''}" data-dre-linha="${l.codigo}">
      <th scope="row">${l.nome}${l.erro ? h`<span class="dre-erro">${l.erro}</span>` : ''}${tipo === 'faixa' ? '' : composicao(l)}</th>
      ${r.colunas.map((c) => h`<td>${dinheiro(l, c)}</td>`)}</tr>`;
  });
  const indicadores = r.linhas.filter((l) => l.formato === 'PERCENTUAL');
  const margens = !indicadores.length ? '' : varias
    ? h`<div class="dre-margens-tabela">${tabela({ linhas: indicadores.map((l, i) => ({ ...l, id: i })), colunas: [
      { titulo: 'Margens', valor: (l) => l.nome }, ...r.colunas.map((c) => ({ titulo: c.rotulo, classe: 'num', valor: (l) => percentual(l.valores[c.chave]) }))] })}</div>`
    : h`<dl class="dre-margens">${indicadores.map((l) => h`<div><dt>${l.nome}</dt><dd>${percentual(l.valores[r.colunas[0].chave])}</dd></div>`)}</dl>`;
  return h`<div class="dre-planilha ${n <= 2 ? 'dre-curta' : 'dre-comparativa'}">
    <div class="dre-rolagem"><table class="dre-tabela">
      ${varias ? '' : h`<caption class="sr-only">${r.colunas[0]?.rotulo || ''}</caption>`}
      <thead><tr class="dre-titulo"><th colspan="${n + 1}" scope="colgroup">${innomaker ? 'DRE INNOMAKER' : 'DRE GERENCIAL'}</th></tr>
        ${varias ? h`<tr class="dre-periodos"><th scope="col"><span class="sr-only">Linha</span></th>${r.colunas.map((c) => h`<th scope="col">${c.rotulo}</th>`)}</tr>` : ''}</thead>
      <tbody>${corpo}</tbody>
    </table></div>
    ${margens}
  </div>`;
}
