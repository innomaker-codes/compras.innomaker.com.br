// Gráficos simples, sem biblioteca. Cores: orçado = verde escuro, realizado = verde #41a639 (diferentes na claridade
// e contraste nos temas claro e escuro). Todo gráfico tem legenda, rótulo de valor e a tabela equivalente.
import { h, moeda } from './ui.js';

// "2026-03" -> "mar/26". Sem mês (gasto sem data, vindo da planilha antiga) -> "sem data".
const mesBR = (m) => {
  const [a, mm] = String(m || '').split('-');
  const nome = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][Number(mm) - 1];
  return nome && a && a !== '0000' ? `${nome}/${a.slice(2)}` : 'sem data';
};
export { mesBR };

const legenda = (series) => h`<div class="legenda">${series.map(([classe, rotulo]) => h`<span><i class="${classe}"></i>${rotulo}</span>`)}</div>`;

const tabelaEquivalente = (cab, linhas) => h`<details class="ver-tabela"><summary>Ver como tabela</summary>
  <table><thead><tr>${cab.map((c) => h`<th>${c}</th>`)}</tr></thead>
  <tbody>${linhas.map((l) => h`<tr>${l.map((v) => h`<td>${v}</td>`)}</tr>`)}</tbody></table></details>`;

// Orçado x realizado por categoria: duas barras finas por categoria, escala comum.
export function barrasComparadas(linhas, [rotOrcado, rotRealizado] = ['Orçado', 'Realizado']) {
  if (!linhas.length) return h`<p class="vazio">Sem valores ainda.</p>`;
  const max = Math.max(...linhas.flatMap((l) => [l.orcado || 0, l.realizado || 0]), 1);
  const pct = (v) => Math.max(0, (v / max) * 100).toFixed(2);
  return h`${legenda([['s-orcado', rotOrcado], ['s-realizado', rotRealizado]])}
    <div class="barras">${linhas.map((l) => h`<div class="barra-linha">
      <span class="barra-rotulo">${l.rotulo}</span>
      <div class="barra-pista" title="${l.rotulo}: ${rotOrcado.toLowerCase()} ${moeda(l.orcado)}, ${rotRealizado.toLowerCase()} ${moeda(l.realizado)}">
        <div class="barra s-orcado" data-w="${pct(l.orcado || 0)}"></div>
        <div class="barra s-realizado" data-w="${pct(l.realizado || 0)}"></div>
      </div>
      <span class="barra-valor">${moeda(l.realizado || 0)}<small>de ${moeda(l.orcado || 0)}</small></span>
    </div>`)}</div>
    ${tabelaEquivalente(['', rotOrcado, rotRealizado], linhas.map((l) => [l.rotulo, moeda(l.orcado || 0), moeda(l.realizado || 0)]))}`;
}

// Uma série só (gasto por mês, por centro…): barras horizontais com o valor ao lado.
export function barrasSimples(linhas, formatar = moeda) {
  if (!linhas.length) return h`<p class="vazio">Sem valores ainda.</p>`;
  const max = Math.max(...linhas.map((l) => Math.abs(l.valor) || 0), 1);
  return h`<div class="barras">${linhas.map((l) => h`<div class="barra-linha">
      <span class="barra-rotulo">${l.rotulo}</span>
      <div class="barra-pista" title="${l.rotulo}: ${formatar(l.valor)}"><div class="barra s-realizado" data-w="${((Math.abs(l.valor) / max) * 100).toFixed(2)}"></div></div>
      <span class="barra-valor">${formatar(l.valor)}</span></div>`)}</div>`;
}

// Previsto × imprevisto por projeto: uma barra empilhada por projeto (previsto, imprevisto, outros)
// e uma marca vertical no orçado aprovado. A escala é comum a todos os projetos.
export function barrasEmpilhadas(linhas) {
  if (!linhas.length) return h`<p class="vazio">Nenhum projeto ativo com valores.</p>`;
  const max = Math.max(...linhas.flatMap((l) => [l.previsto + l.imprevisto + l.outros, l.orcado || 0]), 1);
  const pct = (v) => Math.max(0, (v / max) * 100).toFixed(2);
  return h`${legenda([['s-realizado', 'Previsto realizado'], ['s-imprevisto', 'Imprevisto'], ['s-outros', 'Estoque e outros'], ['s-orcado tracejado', 'Orçado aprovado']])}
    <div class="barras">${linhas.map((l) => {
      const total = l.previsto + l.imprevisto + l.outros;
      const estourou = l.orcado && total > l.orcado + 0.009;
      return h`<div class="barra-linha">
      <span class="barra-rotulo">${l.rotulo}</span>
      <div class="barra-pista empilhada" title="${l.rotulo}: previsto ${moeda(l.previsto)}, imprevisto ${moeda(l.imprevisto)}, outros ${moeda(l.outros)}${l.orcado ? `, orçado ${moeda(l.orcado)}` : ''}">
        <div class="barra s-realizado" data-w="${pct(l.previsto)}"></div><div class="barra s-imprevisto" data-w="${pct(l.imprevisto)}"></div><div class="barra s-outros" data-w="${pct(l.outros)}"></div>
        ${l.orcado ? h`<i class="marca-orcado" data-l="${pct(l.orcado)}"></i>` : ''}
      </div>
      <span class="barra-valor ${estourou ? 'texto-perigo' : ''}">${moeda(total)}<small>${l.orcado ? `de ${moeda(l.orcado)}` : 'sem lista aprovada'}</small></span>
    </div>`;
    })}</div>
    ${tabelaEquivalente(['Projeto', 'Orçado', 'Previsto', 'Imprevisto', 'Outros', 'Total'], linhas.map((l) => [l.rotulo, l.orcado ? moeda(l.orcado) : '—', moeda(l.previsto), moeda(l.imprevisto), moeda(l.outros), moeda(l.previsto + l.imprevisto + l.outros)]))}`;
}

// Curva S: realizado acumulado mês a mês, com a linha do orçado aprovado como referência.
export function curvaS(meses, orcado, rotOrcado = 'Orçado aprovado') {
  if (!meses.length) return h`<p class="vazio">Sem custos lançados ainda.</p>`;
  let acc = 0;
  const pts = meses.map((m) => ({ mes: m.mes, valor: Number(m.valor), acum: (acc += Number(m.valor)) }));
  const L = 640;
  const A = 220;
  const m = { e: 64, d: 16, t: 14, b: 28 };
  const max = Math.max(acc, Number(orcado) || 0, 1) * 1.08;
  const x = (i) => m.e + (pts.length === 1 ? (L - m.e - m.d) / 2 : (i * (L - m.e - m.d)) / (pts.length - 1));
  const y = (v) => m.t + (A - m.t - m.b) * (1 - v / max);
  const caminho = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.acum).toFixed(1)}`).join(' ');
  const grade = [0, 0.25, 0.5, 0.75, 1].map((f) => max * f);
  const curto = (v) => (v >= 1000 ? `${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil` : v.toFixed(0));
  return h`${legenda([['s-realizado', 'Realizado acumulado'], ...(orcado ? [['s-orcado tracejado', rotOrcado]] : [])])}
  <svg class="grafico" viewBox="0 0 ${L} ${A}" role="img" aria-label="Curva S do realizado acumulado">
    ${grade.map((v) => h`<line class="grade" x1="${m.e}" x2="${L - m.d}" y1="${y(v)}" y2="${y(v)}"></line>
      <text class="eixo" x="${m.e - 8}" y="${y(v) + 4}" text-anchor="end">${curto(v)}</text>`)}
    ${orcado ? h`<line class="ref-orcado" x1="${m.e}" x2="${L - m.d}" y1="${y(orcado)}" y2="${y(orcado)}"></line>` : ''}
    <path class="linha-realizado" d="${caminho}"></path>
    ${pts.map((p, i) => h`<g class="ponto"><circle class="alvo" cx="${x(i)}" cy="${y(p.acum)}" r="12"></circle>
      <circle class="marca" cx="${x(i)}" cy="${y(p.acum)}" r="4"></circle>
      <title>${mesBR(p.mes)}: ${moeda(p.valor)} no mês, ${moeda(p.acum)} acumulado</title></g>
      ${pts.length <= 12 || i % Math.ceil(pts.length / 12) === 0 ? h`<text class="eixo" x="${x(i)}" y="${A - 8}" text-anchor="middle">${mesBR(p.mes)}</text>` : ''}`)}
  </svg>
  ${tabelaEquivalente(['Mês', 'No mês', 'Acumulado'], pts.map((p) => [mesBR(p.mes), moeda(p.valor), moeda(p.acum)]))}`;
}

// Voucher: disponível acumulado (saldo inicial + créditos, em degraus: o crédito entra no começo do
// mês) contra o gasto acumulado. A distância entre as duas linhas é o saldo.
export function curvaVoucher(v) {
  if (!v.meses.length) return h`<p class="vazio">Voucher sem meses ainda.</p>`;
  let disp = v.saldo_inicial;
  let gasto = v.gasto_sem_data;
  const pts = v.meses.map((m) => ({ ...m, disp: (disp += m.credito), acum: (gasto += m.gasto) }));
  const L = 640;
  const A = 220;
  const mg = { e: 64, d: 16, t: 14, b: 28 };
  const valores = pts.flatMap((p) => [p.disp, p.acum]);
  const max = Math.max(...valores, 1) * 1.08;
  const min = Math.min(0, ...valores);
  const x = (i) => mg.e + (pts.length === 1 ? (L - mg.e - mg.d) / 2 : (i * (L - mg.e - mg.d)) / (pts.length - 1));
  const y = (val) => mg.t + (A - mg.t - mg.b) * (1 - (val - min) / (max - min));
  const degraus = pts.map((p, i) => (i ? `H${x(i).toFixed(1)} V${y(p.disp).toFixed(1)}` : `M${x(0).toFixed(1)},${y(p.disp).toFixed(1)}`)).join(' ');
  const gastoLinha = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.acum).toFixed(1)}`).join(' ');
  const grade = [0, 0.25, 0.5, 0.75, 1].map((f) => min + (max - min) * f);
  const curto = (val) => (Math.abs(val) >= 1000 ? `${(val / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil` : val.toFixed(0));
  return h`${legenda([['s-orcado', 'Disponível (saldo inicial + créditos)'], ['s-realizado', 'Gasto acumulado']])}
  <svg class="grafico" viewBox="0 0 ${L} ${A}" role="img" aria-label="Voucher: disponível acumulado e gasto acumulado por mês">
    ${grade.map((val) => h`<line class="grade" x1="${mg.e}" x2="${L - mg.d}" y1="${y(val)}" y2="${y(val)}"></line>
      <text class="eixo" x="${mg.e - 8}" y="${y(val) + 4}" text-anchor="end">${curto(val)}</text>`)}
    <path class="linha-disponivel" d="${degraus}"></path>
    <path class="linha-realizado" d="${gastoLinha}"></path>
    ${pts.map((p, i) => h`<g class="ponto"><circle class="alvo" cx="${x(i)}" cy="${y(p.acum)}" r="12"></circle>
      <circle class="marca" cx="${x(i)}" cy="${y(p.acum)}" r="4"></circle>
      <title>${mesBR(p.mes)}: disponível ${moeda(p.disp)}, gasto ${moeda(p.acum)}, saldo ${moeda(p.disp - p.acum)}</title></g>
      ${pts.length <= 12 || i % Math.ceil(pts.length / 12) === 0 ? h`<text class="eixo" x="${x(i)}" y="${A - 8}" text-anchor="middle">${mesBR(p.mes)}</text>` : ''}`)}
  </svg>
  ${tabelaEquivalente(['Mês', 'Crédito', 'Gasto no mês', 'Disponível', 'Gasto acumulado', 'Saldo'],
    pts.map((p) => [mesBR(p.mes), moeda(p.credito), moeda(p.gasto), moeda(p.disp), moeda(p.acum), moeda(p.disp - p.acum)]))}`;
}

// A política de segurança da página não aceita estilo escrito no HTML; a largura é aplicada aqui.
export function ajustarBarras(raiz) {
  raiz.querySelectorAll('[data-w]').forEach((b) => { b.style.width = `${b.dataset.w}%`; });
  raiz.querySelectorAll('[data-l]').forEach((b) => { b.style.left = `${b.dataset.l}%`; });
}
