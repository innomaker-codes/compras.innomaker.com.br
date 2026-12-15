// Foto do funcionário (correção de 15/12/2026): a política de segurança do site só deixa carregar imagens do
// próprio site e data:. A foto escolhida na ficha precisa ser lida como data: (FileReader); com blob:
// (URL.createObjectURL) o navegador bloqueava e a ficha mostrava "Não foi possível ler a imagem".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('Foto da ficha: lida como data:, que a política de imagens do site permite', async () => {
  const servidor = await readFile(new URL('../src/server.js', import.meta.url), 'utf8');
  const imgSrc = servidor.match(/'img-src':\s*\[([^\]]*)\]/)?.[1] || '';
  assert.match(imgSrc, /'data:'/, 'a política de imagens aceita data:');
  const tela = await readFile(new URL('../public/js/telas/rh-central.js', import.meta.url), 'utf8');
  const reduzir = tela.slice(tela.indexOf('function reduzirFoto'), tela.indexOf('\n}\n', tela.indexOf('function reduzirFoto')));
  assert.ok(reduzir.includes('readAsDataURL'), 'a foto é lida como data:');
  if (!/'blob:'/.test(imgSrc)) assert.ok(!reduzir.includes('createObjectURL'), 'sem blob: enquanto a política não aceitar blob:');
});
