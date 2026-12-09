import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pontosDeFerias } from '../src/lib/rh-ferias.js';
test('Cada aniversário de efetivação concede um ponto, acumulável e sem depender do ano civil', () => {
  assert.equal(pontosDeFerias('2024-07-08', '2025-07-07'), 0);
  assert.equal(pontosDeFerias('2024-07-08', '2025-07-08'), 1);
  assert.equal(pontosDeFerias('2024-07-08', '2026-07-08'), 2);
  assert.equal(pontosDeFerias('2024-07-08', '2024-01-01'), 0);
  assert.equal(pontosDeFerias(null, '2026-07-08'), 0);
  assert.equal(pontosDeFerias('2024-02-29', '2025-02-28'), 0);
  assert.equal(pontosDeFerias('2024-02-29', '2025-03-01'), 1);
});
