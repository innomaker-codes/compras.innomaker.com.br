import { h, moeda, tabela } from '../ui.js';
import { percentual } from './fin-visuais.js';

// Linhas que só aparecem com valor: categorias (nível 1) e as de conta fora do plano.
const FORA_DO_PLANO = new Set(['OUT_REC', 'DED_OUT', 'OUT_CUS', 'OUT_DO', 'IR_OUT']);
const zerada = (l) => l.formato === 'MOEDA' && Object.values(l.valores).every((v) => v == null || Number(v) === 0);

// Tabela simples, como a primeira DRE: uma linha por item do demonstrativo, nome em negrito e
// valores à direita, uma coluna por período. As categorias (nível 1) entram recuadas, sem negrito,
// logo abaixo do grupo; a composição das contas fica recolhida dentro da linha.
export function quadroDre(r) {
  const linhas = r.linhas.filter((l) => {
    if (l.nivel && r.detalhamento !== 'completo' && !FORA_DO_PLANO.has(l.codigo)) return false;
    if ((l.nivel || FORA_DO_PLANO.has(l.codigo)) && zerada(l) && (r.ocultar_zeradas || FORA_DO_PLANO.has(l.codigo))) return false;
    return true;
  }).map((l, i) => ({ ...l, id: i }));
  const comComposicao = r.modelo !== 'innomaker' || r.detalhamento !== 'completo';
  const composicao = (l) => (comComposicao && (l.detalhe || []).length ? h`<details class="dre-composicao"><summary>Composição</summary>${tabela({ linhas: l.detalhe, colunas: [
    { titulo: 'Conta', valor: (d) => `${d.codigo} ${d.nome}` },
    ...r.colunas.map((c) => ({ titulo: c.rotulo, classe: 'num', valor: (d) => moeda(d.valores[c.chave]) })),
  ] })}</details>` : '');
  const valor = (l, c) => {
    const v = l.valores[c.chave];
    return h`<span class="dre-valor ${Number(v) < 0 ? 'dre-negativo' : ''}">${v == null ? '—' : l.formato === 'PERCENTUAL' ? percentual(v) : Number(v) === 0 ? 'R$ —' : moeda(v)}</span>
      ${['vertical', 'ambas'].includes(r.analise) ? h`<small class="dre-analise">AV ${percentual(l.analise_vertical?.[c.chave])}</small>` : ''}
      ${['horizontal', 'ambas'].includes(r.analise) ? h`<small class="dre-analise">AH ${percentual(l.analise_horizontal?.[c.chave])}</small>` : ''}`;
  };
  return h`<div class="dre-demonstrativo ${r.colunas.length <= 2 ? 'dre-curta' : 'dre-comparativa'}">${tabela({
    linhas, classeLinha: (l) => (l.nivel ? 'fin-linha-filha' : ''), colunas: [
      { titulo: 'Demonstrativo', valor: (l) => h`${l.nivel ? l.nome : h`<strong>${l.nome}</strong>`}${l.erro ? h`<span class="sub texto-perigo">${l.erro}</span>` : ''}${composicao(l)}` },
      ...r.colunas.map((c) => ({ titulo: c.rotulo, classe: 'num', valor: (l) => valor(l, c) })),
    ],
  })}</div>`;
}
