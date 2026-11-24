// Leitura do XML da NF-e e conferência com a compra.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lerNfe, conferirNfe } from '../src/lib/nfe.js';
import { XML_NFE } from './apoio-nfe.js';



test('lê chave, número, emitente, valor e vencimentos', () => {
  const n = lerNfe(XML_NFE());
  assert.equal(n.chave, '35261111222333000181550010000012341000012345');
  assert.equal(n.numero, '1234');
  assert.equal(n.emissao, '2026-11-20');
  assert.equal(n.cnpj_emitente, '11222333000181');
  assert.equal(n.nome_emitente, 'Náutica Exemplo Comércio Ltda');
  assert.equal(n.valor, 600);
  assert.deepEqual(n.vencimentos, [{ data: '2030-01-15', valor: 600 }]);
  assert.equal(lerNfe('<?xml version="1.0"?><outra/>'), null);
});

test('confere CNPJ e valor com tolerância de 1%', () => {
  const compra = { valor_total: 600, devolvido: 0, fornecedor_documento: '11.222.333/0001-81' };
  assert.deepEqual(conferirNfe(lerNfe(XML_NFE('603.00')), compra), []);
  const div = conferirNfe(lerNfe(XML_NFE('650.00', '99999999000199')), compra);
  assert.equal(div.length, 2);
  assert.match(div[0], /CNPJ/);
  assert.match(div[1], /valor da nota/);
});
