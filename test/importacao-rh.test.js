import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lerCsv } from '../scripts/inspecionar-csv-rh.mjs';
import { dataBrasileira, valorBrasileiro } from '../scripts/preparar-importacao-rh.mjs';
test('CSV de RH preserva títulos repetidos, aspas, vírgulas e quebras de linha', () => {
  const r = lerCsv('\uFEFFNome,Órgão,Órgão\r\n"Nome, completo","A""B","linha1\nlinha2"\r\n');
  assert.deepEqual(r.cabecalho,['Nome','Órgão','Órgão']);
  assert.deepEqual(r.registros,[['Nome, completo','A"B','linha1\nlinha2']]);
  assert.throws(()=>lerCsv('A,B\n1,2,3'),/colunas/);
  assert.throws(()=>lerCsv('A\n"aberto'),/fechado/);
});
test('Datas e salários da importação não transformam valores inválidos em dados válidos', () => {
  assert.equal(dataBrasileira('29/02/2024'),'2024-02-29');
  assert.throws(()=>dataBrasileira('29/02/2026'));
  assert.equal(dataBrasileira(''),null);
  assert.equal(valorBrasileiro('R$ 1.234,56'),1234.56);
  assert.equal(valorBrasileiro('0,00'),0);
  assert.equal(valorBrasileiro(''),null);
  assert.throws(()=>valorBrasileiro('a definir'));
});
