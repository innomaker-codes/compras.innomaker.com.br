import { h, moeda, tabela } from '../ui.js';
import { percentual } from './fin-visuais.js';

const RESULTADOS = new Set(['RL', 'MB', 'DO', 'EBITDA', 'EBIT', 'LAIR', 'RLQ']);
// Linhas que só aparecem com valor: categorias (nível 1) e as de conta fora do plano.
const FORA_DO_PLANO = new Set(['OUT_REC', 'DED_OUT', 'OUT_CUS', 'OUT_DO', 'IR_OUT']);
const zerada = (l) => l.formato === 'MOEDA' && Object.values(l.valores).every((v) => v == null || Number(v) === 0);

// Um só quadro conserva o alinhamento das colunas nas visões mensal e anual.
// Cada tbody corresponde a um bloco visual do demonstrativo de referência.
export function quadroDre(r) {
  const grupos = [];
  for (const linha of r.linhas) {
    if (linha.nivel && r.detalhamento !== 'completo' && !FORA_DO_PLANO.has(linha.codigo)) continue;
    if ((linha.nivel || FORA_DO_PLANO.has(linha.codigo)) && zerada(linha) && (r.ocultar_zeradas || FORA_DO_PLANO.has(linha.codigo))) continue;
    if (linha.tipo === 'INDICADOR') {
      let grupo = grupos.find((g) => g.indicadores);
      if (!grupo) { grupo = { indicadores: true, linhas: [] }; grupos.push(grupo); }
      grupo.linhas.push(linha);
    } else if (linha.nivel && grupos.length) grupos.at(-1).linhas.push(linha);
    else grupos.push({ linhas: [linha] });
  }
  const valor = (l, c) => {
    const v = l.valores[c.chave];
    return h`<span class="dre-valor ${Number(v) < 0 ? 'dre-negativo' : ''}">${v == null ? '—' : l.formato === 'PERCENTUAL' ? percentual(v) : Number(v) === 0 ? 'R$ —' : moeda(v)}</span>
      ${['vertical', 'ambas'].includes(r.analise) ? h`<small class="dre-analise">AV ${percentual(l.analise_vertical?.[c.chave])}</small>` : ''}
      ${['horizontal', 'ambas'].includes(r.analise) ? h`<small class="dre-analise">AH ${percentual(l.analise_horizontal?.[c.chave])}</small>` : ''}`;
  };
  const composicao = (l) => (l.detalhe || []).length ? h`<details class="dre-composicao"><summary>Composição das contas</summary>${tabela({ linhas: l.detalhe, colunas: [
    { titulo: 'Conta', valor: (d) => `${d.codigo} ${d.nome}` },
    ...r.colunas.map((c) => ({ titulo: c.rotulo, classe: 'num', valor: (d) => moeda(d.valores[c.chave]) })),
  ] })}</details>` : '';
  return h`<div class="dre-demonstrativo ${r.colunas.length <= 2 ? 'dre-curta' : 'dre-comparativa'}">
    <div class="dre-rolagem"><table class="dre-quadro">
      <caption>${r.modelo === 'innomaker' ? 'DRE INNOMAKER' : 'DRE GERENCIAL'}</caption>
      <thead><tr class="dre-colunas"><th scope="col">Demonstrativo</th>${r.colunas.map((c) => h`<th scope="col">${c.rotulo}</th>`)}</tr></thead>
      ${grupos.map((g) => h`<tbody class="dre-bloco">
        ${g.indicadores ? h`<tr class="dre-faixa"><th colspan="${r.colunas.length + 1}">Indicadores</th></tr>` : ''}
        ${g.linhas.map((l, i) => {
          const faixa = !g.indicadores && i === 0;
          const classes = [faixa ? 'dre-faixa' : 'dre-categoria', RESULTADOS.has(l.codigo) ? 'dre-resultado' : '', l.codigo === 'RLQ' ? 'dre-lucro-liquido' : ''].filter(Boolean).join(' ');
          return h`<tr class="${classes}" data-dre-linha="${l.codigo}"><th scope="row">${l.nome}${l.erro ? h`<span class="dre-erro">${l.erro}</span>` : ''}</th>
            ${r.colunas.map((c) => h`<td>${valor(l, c)}</td>`)}</tr>
            ${(r.modelo !== 'innomaker' || r.detalhamento !== 'completo') && (l.detalhe || []).length ? h`<tr class="dre-detalhe"><td colspan="${r.colunas.length + 1}">${composicao(l)}</td></tr>` : ''}`;
        })}
      </tbody>`)}
    </table></div>
  </div>`;
}
