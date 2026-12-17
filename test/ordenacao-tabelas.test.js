import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compararCelulas, ordenarCorpo } from '../public/js/ordenacao-tabelas.js';

const celula = (textContent, extra = {}) => ({ textContent, dataset: {}, colSpan: 1, rowSpan: 1, ...extra });
const linha = (valor, extra = {}) => ({ cells: [celula(valor)], matches() { return Boolean(this.fixa); }, ...extra });
const corpo = (rows) => ({ rows, append(...novas) { this.rows = novas; } });

test('A–Z considera português, maiúsculas e números naturais; segundo clique inverte', () => {
  const itens = ['Zeca', 'item 10', 'Álvaro', 'ana', 'item 2'].map(linha);
  const tabela = corpo(itens);
  ordenarCorpo(tabela, 0, true);
  assert.deepEqual(tabela.rows.map((r) => r.cells[0].textContent), ['Álvaro', 'ana', 'item 2', 'item 10', 'Zeca']);
  ordenarCorpo(tabela, 0, false);
  assert.deepEqual(tabela.rows.map((r) => r.cells[0].textContent), ['Zeca', 'item 10', 'item 2', 'ana', 'Álvaro']);
});

test('valores monetários e datas brasileiras têm ordem numérica e cronológica', () => {
  assert.ok(compararCelulas(celula('R$ 90,00'), celula('R$ 1.200,00')) < 0);
  assert.ok(compararCelulas(celula('12,5%'), celula('2,5%')) > 0);
  assert.ok(compararCelulas(celula('02/01/2027'), celula('31/12/2026')) > 0);
  assert.ok(compararCelulas(celula('05/01/2027 09:30'), celula('05/01/2027 10:00')) < 0);
  assert.ok(compararCelulas(celula('Detalhes', { dataset: { v: '1.234' } }), celula('Outros', { dataset: { v: '2' } })) < 0);
});

test('vazios ficam no fim nas duas direções, sem perder estado ou identidade das linhas', () => {
  const marcada = linha('B', { selecionada: true }), vazia = linha('—'), a = linha('A');
  const tabela = corpo([marcada, vazia, a]);
  ordenarCorpo(tabela, 0, true); assert.deepEqual(tabela.rows, [a, marcada, vazia]);
  ordenarCorpo(tabela, 0, false); assert.deepEqual(tabela.rows, [marcada, a, vazia]);
  assert.equal(tabela.rows[0].selecionada, true);
});

test('totais e divisões de seção ficam ancorados; células mescladas em linhas continuam juntas', () => {
  const grupo = linha('Grupo', { cells: [celula('Grupo', { colSpan: 3 })] });
  const a = linha('A'), b = linha('B'), d = linha('D', { cells: [celula('D', { rowSpan: 2 })] });
  const detalhe = linha('detalhe de D'), c = linha('C'), total = linha('Total', { fixa: true });
  const tabela = corpo([b, a, grupo, d, detalhe, c, total]);
  ordenarCorpo(tabela, 0, true);
  assert.deepEqual(tabela.rows, [a, b, grupo, c, d, detalhe, total]);
});
