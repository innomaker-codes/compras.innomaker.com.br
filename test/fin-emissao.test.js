import { test } from 'node:test';
import assert from 'node:assert/strict';

class Saida {
  innerHTML = ''; filhos = new Map(); eventos = new Map(); atributos = new Map();
  querySelector(s) { if (!this.filhos.has(s)) this.filhos.set(s, new Saida()); return this.filhos.get(s); }
  addEventListener(n, fn) { this.eventos.set(n, fn); }
  setAttribute(n, v) { this.atributos.set(n, v); }
  contains() { return true; }
  clicar(acao) { this.eventos.get('click')({ preventDefault() {}, target: { closest: () => ({ dataset: { acao } }) } }); }
}
globalThis.document = { addEventListener() {} };
const { montarRelatorio } = await import('../public/js/telas/fin-visuais.js');
const { h } = await import('../public/js/ui.js');
const { baixarCSV } = await import('../public/js/telas/fin-comum.js');

test('emissão para impressão/PDF contém título, filtros, origem, valores e CSS externo compatível com CSP', async () => {
  let html = '', impressa = false;
  const popup = { document: { write: (s) => { html = s; }, close() {} }, print: () => { impressa = true; } };
  globalThis.window = { location: { href: 'http://localhost/#/fin-dre' }, open: () => popup };
  document.querySelectorAll = () => [{ href: 'http://localhost/css/app.css' }];
  const el = new Saida();
  await montarRelatorio(el, { titulo: 'DRE gerencial', descricao: 'Apuração', filtros: [['mes', 'Mês', 'month']], valores: { mes: '2026-01' },
    carregar: async () => ({ valor: 560 }), renderizar: (r) => h`<table><thead><tr><th>Resultado</th></tr></thead><tbody><tr><td>${r.valor}</td></tr></tbody></table>` });
  el.clicar('imprimirFin');
  assert.match(html, /Innomaker · DRE gerencial/); assert.match(html, /Mês: 2026-01/);
  assert.match(html, /Financeiro teste · simulação/); assert.match(html, /Emitido em/);
  assert.match(html, /<td>560<\/td>/); assert.match(html, /http:\/\/localhost\/css\/financeiro-impressao.css/);
  assert.doesNotMatch(html, /<style>|<script>|onclick=/);
  popup.onload(); assert.equal(impressa, true);
});

test('CSV preserva acentos, aspas e valores negativos e neutraliza textos interpretados como fórmula', async () => {
  let blob, arquivo;
  const original = URL.createObjectURL, revogar = URL.revokeObjectURL;
  URL.createObjectURL = (b) => { blob = b; return 'blob:teste'; }; URL.revokeObjectURL = () => {};
  document.createElement = () => ({ click() { arquivo = this.download; }, remove() {} });
  document.body = { appendChild() {} };
  try {
    baixarCSV('DRE', [{ nome: '=HYPERLINK("url")', valor: '-150,50' }, { nome: 'Serviço; "especial"', valor: '20,00' }],
      [{ titulo: 'Conta', valor: (r) => r.nome }, { titulo: 'Valor', valor: (r) => r.valor }]);
    const csv = await blob.text();
    assert.match(csv, /'\=HYPERLINK/); assert.match(csv, /;-150,50/); assert.match(csv, /"Serviço; ""especial"""/); assert.equal(arquivo, 'DRE.csv');
  } finally { URL.createObjectURL = original; URL.revokeObjectURL = revogar; }
});

test('uma resposta atrasada não substitui o período mais recente do relatório', async () => {
  const pendentes = [];
  let inicial = true;
  const el = new Saida(), valores = { mes: '2026-01' };
  const ctl = await montarRelatorio(el, { titulo: 'Fluxo de caixa', filtros: [], valores,
    carregar: async () => inicial ? (inicial = false, 'inicial') : new Promise((r) => pendentes.push(r)), renderizar: (r) => h`<p>${r}</p>` });
  valores.mes = '2026-02'; const antigo = ctl.recarregar();
  valores.mes = '2026-03'; const novo = ctl.recarregar();
  pendentes[1]('março'); await novo; pendentes[0]('fevereiro'); await antigo;
  assert.match(el.querySelector('[data-fin-relatorio]').innerHTML, /março/);
  assert.doesNotMatch(el.querySelector('[data-fin-relatorio]').innerHTML, /fevereiro/);
  assert.equal(el.querySelector('[data-fin-relatorio]').atributos.get('aria-busy'), 'false');
});
