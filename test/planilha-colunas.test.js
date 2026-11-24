// Importação de planilha: achar o cabeçalho e o palpite de qual coluna é o quê (usados na janela "Qual coluna é o quê").
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.document = { addEventListener() {}, title: '' };
const { letraColuna, acharCabecalho, adivinharColunas } = await import('../public/js/telas/materiais.js');

test('letras das colunas como no Excel', () => {
  assert.deepEqual([0, 1, 25, 26, 27, 51, 52].map(letraColuna), ['A', 'B', 'Z', 'AA', 'AB', 'AZ', 'BA']);
});

test('cabeçalho padrão é achado; fora do padrão, não', () => {
  const padrao = [['Projeto X'], [], ['Origem', 'Nome', 'Qtd', 'UN', 'Preço previsto']];
  assert.equal(acharCabecalho(padrao), 2);
  assert.deepEqual(adivinharColunas(padrao[2]), { origem: 0, nome: 1, quantidade: 2, unidade: 3, preco: 4 });
  const fora = [['Item', 'Descrição do material', 'Quant.', 'Valor']];
  assert.equal(acharCabecalho(fora), -1);
  // Sem palpite para nome e quantidade: a pessoa escolhe na janela.
  const g = adivinharColunas(fora[0]);
  assert.equal(g.nome, undefined);
  assert.equal(g.quantidade, undefined);
});

test('coluna de valor total é reconhecida e não se confunde com o preço unitário', () => {
  assert.deepEqual(adivinharColunas(['Nome', 'Quantidade', 'Preço unitário', 'Valor total']), { nome: 0, quantidade: 1, preco: 2, total: 3 });
  assert.deepEqual(adivinharColunas(['Material', 'Qtde', 'Total']), { nome: 0, quantidade: 1, total: 2 });
});
