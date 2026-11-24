// Previsão do voucher: pelo ritmo dos últimos 3 meses fechados (o mês atual não entra).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { preverVoucher } from '../src/lib/voucher.js';

const meses = (gastos) => gastos.map((gasto, i) => ({ mes: `2026-${String(i + 1).padStart(2, '0')}`, credito: 1000, gasto }));

test('saldo negativo', () => {
  assert.equal(preverVoucher(-10, 1000, meses([0, 0])).tipo, 'NEGATIVO');
});

test('sem mês fechado ainda', () => {
  assert.equal(preverVoucher(500, 1000, meses([300])).tipo, 'SEM_HISTORICO');
});

test('crédito mensal cobre o gasto médio', () => {
  const p = preverVoucher(500, 1000, meses([900, 800, 1000, 99999]));
  assert.equal(p.tipo, 'COBRE');
  assert.equal(p.media, 900);
});

test('o saldo acaba: meses e mês previsto', () => {
  // Gasto médio 2000 (meses fechados jan, fev, mar), crédito 1000: consome 1000/mês líquidos; saldo 3500 dura 3 meses.
  const p = preverVoucher(3500, 1000, meses([2000, 2000, 2000, 0]));
  assert.equal(p.tipo, 'ACABA');
  assert.equal(p.meses, 3);
  assert.equal(p.mes, '2026-07'); // mês atual = abr; + 3
  // Só os 3 últimos fechados contam.
  assert.equal(preverVoucher(3500, 1000, meses([50000, 2000, 2000, 2000, 0])).media, 2000);
});
