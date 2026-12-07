// Inventário: foto do item, edição de nome/categoria/valor, exclusão de local.
// Empréstimos LAVA: kits montados pelo Estoque e retirados por quem pede, e a ficha do equipamento.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.AUTH_MODE = 'dev';
process.env.PGLITE_DIR = 'memory://';
process.env.DB_DRIVER = 'pglite';
process.env.ADMIN_EMAILS = 'rebecacarvalho.innomaker@gmail.com';
process.env.ROTINAS = 'off';
process.env.ANEXOS_DIR = './data/anexos-teste';

const { criarServidor } = await import('../src/server.js');
const { semear } = await import('../src/db/seed.js');
const EMAIL = { est: 'estoque.teste@innomaker.test', sol: 'solicitante.teste@innomaker.test', sup: 'suprimentos.teste@innomaker.test' };
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF').toString('base64');
let server; let base; let local; let chave; let furadeira;

async function chamar(quem, metodo, url, dados) {
  const headers = { Cookie: `dev_email=${EMAIL[quem]}`, 'Content-Type': 'application/json', 'X-Request-Id': crypto.randomUUID() };
  const r = await fetch(base + url, { method: metodo, headers, body: dados ? JSON.stringify(dados) : undefined });
  const txt = await r.text();
  let corpo; try { corpo = JSON.parse(txt); } catch { corpo = txt; }
  return { status: r.status, corpo };
}
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.corpo)); return r.corpo; };
const foto = async (quem, conteudo = PNG) => ok(await chamar(quem, 'POST', '/api/documentos', { tipo: 'FOTO', nome: 'foto.png', conteudo }), 201);

before(async () => {
  await semear(); ({ server } = await criarServidor());
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`;
  local = ok(await chamar('est', 'GET', '/api/locais')).find((l) => l.nome === 'Armário 1');
  const novo = async (nome, classificacao, quantidade, extra = {}) => ok(await chamar('est', 'POST', '/api/estoque', {
    nome, classificacao, quantidade, categoria: 'Ferramentas', unidade: 'un', local_id: local.id, unitario: 100, ...extra,
  }), 201).criados[0];
  const img = await foto('est');
  chave = await novo('Chave de torque', 'ATI', 4, { imagem_id: img.id });
  furadeira = await novo('Furadeira', 'TEC', 1);
});
after(() => new Promise((r) => server.close(r)));

test('Suprimentos registra chegada avulsa no inventário; quem só pede não', async () => {
  const r = ok(await chamar('sup', 'POST', '/api/estoque', { nome: 'Cabo de rede', classificacao: 'CON', quantidade: 10, categoria: 'Ferramentas', unidade: 'un', local_id: local.id }), 201);
  assert.equal(r.criados[0].origem, 'AVULSA');
  assert.equal((await chamar('sol', 'POST', '/api/estoque', { nome: 'Cabo', classificacao: 'CON', quantidade: 1, categoria: 'Ferramentas', unidade: 'un', local_id: local.id })).status, 403);
  assert.equal((await chamar('sup', 'GET', '/api/exportar/estoque')).status, 200);
});

test('foto do item: entra na chegada, troca, remove e aparece para quem pede empréstimo', async () => {
  assert.ok(chave.imagem_id);
  // Quem só pede empréstimo vê a foto e a ficha do equipamento LAVA, sem o valor.
  assert.equal((await chamar('sol', 'GET', `/api/documentos/${chave.imagem_id}`)).status, 200);
  const ficha = ok(await chamar('sol', 'GET', `/api/estoque/${chave.id}`));
  assert.equal(ficha.unitario, undefined);
  assert.equal(ficha.imagem_id, chave.imagem_id);
  // Só imagem serve de foto.
  const pdf = ok(await chamar('est', 'POST', '/api/documentos', { tipo: 'OUTRO', nome: 'x.pdf', conteudo: PDF }), 201);
  let e = ok(await chamar('est', 'GET', `/api/estoque/${furadeira.id}`));
  assert.equal((await chamar('est', 'PUT', `/api/estoque/${furadeira.id}/imagem`, { imagem_id: pdf.id, versao: e.versao })).status, 400);
  // Troca e remove.
  const img = await foto('est');
  ok(await chamar('est', 'PUT', `/api/estoque/${furadeira.id}/imagem`, { imagem_id: img.id, versao: e.versao }));
  e = ok(await chamar('est', 'GET', `/api/estoque/${furadeira.id}`));
  assert.equal(e.imagem_id, img.id);
  ok(await chamar('est', 'PUT', `/api/estoque/${furadeira.id}/imagem`, { imagem_id: null, versao: e.versao }));
  assert.equal(ok(await chamar('est', 'GET', `/api/estoque/${furadeira.id}`)).imagem_id, null);
  // Quem não é do Estoque não troca foto.
  assert.equal((await chamar('sol', 'PUT', `/api/estoque/${chave.id}/imagem`, { imagem_id: null, versao: 1 })).status, 403);
});

test('editar item: nome, categoria e valor unitário mudam; o ID continua o mesmo', async () => {
  const e = ok(await chamar('est', 'GET', `/api/estoque/${chave.id}`));
  const novo = ok(await chamar('est', 'PUT', `/api/estoque/${chave.id}`, {
    ...e, nome: 'Chave de torque 1/2"', unitario: '250,50', motivo: 'Nome completo e valor da nota', versao: e.versao,
  }));
  assert.equal(novo.nome, 'Chave de torque 1/2"');
  assert.equal(Number(novo.unitario), 250.5);
  assert.equal(novo.codigo, e.codigo);
});

test('local: exclui vazio; com itens, recusa e explica', async () => {
  assert.equal((await chamar('est', 'DELETE', `/api/locais/${local.id}`, { motivo: 'teste' })).status, 409);
  const vazio = ok(await chamar('est', 'POST', '/api/locais', { nome: 'Armário temporário' }), 201);
  ok(await chamar('est', 'DELETE', `/api/locais/${vazio.id}`, { motivo: 'Criado por engano' }));
  assert.ok(!ok(await chamar('est', 'GET', '/api/locais')).some((l) => l.id === vazio.id));
  assert.equal((await chamar('sol', 'DELETE', `/api/locais/${local.id}`, { motivo: 'x' })).status, 403);
});

test('kit: Estoque monta, quem pede retira o kit inteiro, e o kit excluído some do catálogo', async () => {
  const itens = [{ estoque_id: chave.id, quantidade: 2 }, { estoque_id: furadeira.id, quantidade: 1 }];
  // Quem só pede empréstimo não monta kit; equipamento por série entra como 1 unidade.
  assert.equal((await chamar('sol', 'POST', '/api/emprestimos-lava/kits', { nome: 'Kit', itens })).status, 403);
  assert.equal((await chamar('est', 'POST', '/api/emprestimos-lava/kits', { nome: 'Kit', itens: [{ estoque_id: furadeira.id, quantidade: 2 }] })).status, 400);
  const kit = ok(await chamar('est', 'POST', '/api/emprestimos-lava/kits', { nome: 'Kit de montagem', descricao: 'Para a bancada', itens }), 201);
  assert.equal((await chamar('sup', 'POST', '/api/emprestimos-lava/kits', { nome: 'kit de montagem', itens })).status, 409);
  let cat = ok(await chamar('sol', 'GET', '/api/emprestimos-lava/catalogo'));
  const noCatalogo = cat.kits.find((k) => k.id === kit.id);
  assert.equal(noCatalogo.itens.length, 2);
  // Retirada do kit: os itens vêm da tela, e o empréstimo guarda o kit.
  const em = ok(await chamar('sol', 'POST', '/api/emprestimos-lava', { prazo_horas: 24, kit_id: kit.id, itens }), 201);
  assert.equal(em.kit_id, kit.id);
  const lista = ok(await chamar('sol', 'GET', '/api/emprestimos-lava'));
  assert.equal(lista.find((x) => x.id === em.id).kit_nome, 'Kit de montagem');
  cat = ok(await chamar('sol', 'GET', '/api/emprestimos-lava/catalogo'));
  assert.equal(Number(cat.itens.find((i) => i.id === furadeira.id).disponivel), 0);
  // Editar e excluir.
  ok(await chamar('sup', 'PUT', `/api/emprestimos-lava/kits/${kit.id}`, { nome: 'Kit de montagem', itens: [itens[0]], versao: kit.versao }));
  assert.equal(ok(await chamar('sol', 'GET', '/api/emprestimos-lava/catalogo')).kits.find((k) => k.id === kit.id).itens.length, 1);
  ok(await chamar('est', 'DELETE', `/api/emprestimos-lava/kits/${kit.id}`, {}));
  assert.ok(!ok(await chamar('sol', 'GET', '/api/emprestimos-lava/catalogo')).kits.some((k) => k.id === kit.id));
  assert.equal((await chamar('sol', 'POST', '/api/emprestimos-lava', { prazo_horas: 24, kit_id: kit.id, itens: [itens[0]] })).status, 400);
});
