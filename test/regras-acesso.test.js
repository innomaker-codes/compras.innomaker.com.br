// Regras pedidas em 12/11/2026:
// 1. Quem pede e é o Gerente do centro não aprova a si mesmo antes da cotação: essa etapa é dispensada.
//    Depois da cotação (e a etapa do Diretor), tudo continua normal.
// 2. Comprovante de pagamento de reembolso (dados bancários de quem recebe): só Financeiro e favorecido.
// 3. CPF/CNPJ e contatos de fornecedores: só Suprimentos e Financeiro.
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

let base;
let servidor;
const P = {
  adm: 'rebecacarvalho.innomaker@gmail.com',
  gerente: 'gerente.teste@innomaker.test',
  diretora: 'diretora.teste@innomaker.test',
  sup: 'suprimentos.teste@innomaker.test',
  fin: 'financeiro.teste@innomaker.test',
  sol: 'solicitante.teste@innomaker.test',
};
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF').toString('base64');

before(async () => {
  await semear();
  ({ server: servidor } = await criarServidor());
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${servidor.address().port}`;
});
after(() => new Promise((r) => servidor.close(r)));

async function chamar(email, metodo, url, dados) {
  const headers = { Cookie: `dev_email=${email}`, Accept: 'application/json' };
  if (metodo !== 'GET') {
    headers['Content-Type'] = 'application/json';
    headers['X-Request-Id'] = crypto.randomUUID();
  }
  const r = await fetch(base + url, { method: metodo, headers, body: dados ? JSON.stringify(dados) : undefined });
  const txt = await r.text();
  let corpo;
  try { corpo = JSON.parse(txt); } catch { corpo = txt; }
  return { status: r.status, corpo };
}
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.corpo)); return r.corpo; };
const anexo = async (email, tipo) => ok(await chamar(email, 'POST', '/api/documentos', { tipo, nome: `${tipo}.pdf`, conteudo: PDF }), 201);
const pessoas = async () => ok(await chamar(P.adm, 'GET', '/api/usuarios/opcoes'));
const item = { nome: 'Fita isolante', categoria: 'Consumíveis', unidade: 'un', quantidade: 2, preco_estimado: 10, frete: 0, link_referencia: 'https://loja.exemplo/fita', descricao: 'Para teste', data_desejada: '2030-02-01', prioridade: 'MEDIA' };

test('Gerente que pede na própria área pula a aprovação de necessidade e vai para a cotação', async () => {
  const manut = ok(await chamar(P.gerente, 'GET', '/api/centros')).find((c) => c.nome === 'Manutenção');
  const ped = ok(await chamar(P.gerente, 'POST', '/api/pedidos', { centro_id: manut.id, itens: [item] }), 201);
  const it = ped.itens[0];
  assert.equal(it.estado, 'NAO_ENVIADO');
  const det = ok(await chamar(P.gerente, 'GET', `/api/itens/${it.id}`));
  assert.ok(det.decisoes.some((d) => d.etapa === 'NECESSIDADE_GERENTE' && d.resultado === 'DISPENSADA'));
  // Outra pessoa pedindo no mesmo centro continua passando pelo Gerente.
  const outro = ok(await chamar(P.sol, 'POST', '/api/pedidos', { centro_id: manut.id, itens: [item] }), 201);
  assert.equal(outro.itens[0].estado, 'AGUARDANDO_NECESSIDADE');
});

test('Diretora que pede no projeto continua passando pelo Gerente e por ela mesma antes da cotação', async () => {
  const prj = ok(await chamar(P.diretora, 'GET', '/api/projetos')).find((p) => p.codigo === 'PRJ-101');
  const mat = ok(await chamar(P.diretora, 'POST', `/api/projetos/${prj.id}/materiais`, {
    lista: 'NAO_PREVISTA', importacao: 'NAC', categoria: 'Elétrica', nome: 'Disjuntor extra', quantidade: 1, unidade: 'un', preco: 50,
  }), 201);
  const ped = ok(await chamar(P.diretora, 'POST', '/api/pedidos', { centro_id: prj.id, materiais: [{ material_id: mat.id }] }), 201);
  const it = ped.itens[0];
  assert.equal(it.estado, 'AGUARDANDO_NECESSIDADE');
  ok(await chamar(P.gerente, 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: it.id, versao: it.versao, resultado: 'APROVADO' }] }));
  // Só a etapa do Gerente pode ser dispensada; a do Diretor não.
  assert.equal(ok(await chamar(P.diretora, 'GET', `/api/itens/${it.id}`)).estado, 'AGUARDANDO_DIRETOR_NECESSIDADE');
});

test('Gerente e Diretor sendo a mesma pessoa: necessidade dispensada, mas a cotação volta para ela aprovar', async () => {
  const gerente = (await pessoas()).find((p) => p.email === P.gerente);
  const centro = ok(await chamar(P.adm, 'POST', '/api/centros', { tipo: 'AREA', nome: 'Oficina Própria', gerente_id: gerente.id, diretor_id: gerente.id }), 201);
  const ped = ok(await chamar(P.gerente, 'POST', '/api/pedidos', { centro_id: centro.id, itens: [item] }), 201);
  const it = ped.itens[0];
  assert.equal(it.estado, 'NAO_ENVIADO');
  // Suprimentos cota e envia para aprovação: a etapa de valor fica com o Gerente (ela mesma).
  const fornecedor = ok(await chamar(P.sup, 'GET', '/api/fornecedores'))[0];
  const cot = ok(await chamar(P.sup, 'POST', `/api/itens/${it.id}/cotacoes`, {
    fornecedor_id: fornecedor.id, unitario: 9, frete: 0, prazo_dias: 3, pagamento: 'Pix',
  }), 201);
  const atual = ok(await chamar(P.sup, 'GET', `/api/itens/${it.id}`));
  const env = await chamar(P.sup, 'POST', `/api/itens/${it.id}/enviar-aprovacao`, { cotacao_id: cot.id, versao: atual.versao, justificativa: 'Menor preço' });
  assert.ok([200, 201].includes(env.status), JSON.stringify(env.corpo));
  const aguardando = ok(await chamar(P.gerente, 'GET', `/api/itens/${it.id}`));
  assert.equal(aguardando.estado, 'AGUARDANDO_GESTOR');
  const aprov = ok(await chamar(P.gerente, 'GET', '/api/aprovacoes'));
  assert.ok(JSON.stringify(aprov).includes(`"id":${it.id}`) || JSON.stringify(aprov).includes(`"item_id":${it.id}`));
});

test('comprovante do pagamento do reembolso: só o Financeiro e quem recebe', async () => {
  const lista = await pessoas();
  const diretora = lista.find((p) => p.email === P.diretora);
  const prj = ok(await chamar(P.gerente, 'GET', '/api/projetos')).find((p) => p.codigo === 'PRJ-101');
  const doc = await anexo(P.gerente, 'COMPROVANTE');
  // O Gerente pede o reembolso para a Diretora (favorecida).
  const r = ok(await chamar(P.gerente, 'POST', '/api/reembolsos', {
    centro_id: prj.id, favorecido_id: diretora.id,
    despesas: [{ data: '2030-01-05', descricao: 'Táxi', categoria: 'Transporte', valor: 30, documento_id: doc.id }],
  }), 201);
  ok(await chamar(P.fin, 'POST', `/api/reembolsos/${r.id}/decisao`, { resultado: 'APROVADO', versao: r.versao }));
  const det = ok(await chamar(P.fin, 'GET', `/api/reembolsos/${r.id}`));
  const comp = await anexo(P.fin, 'COMPROVANTE');
  ok(await chamar(P.fin, 'POST', `/api/reembolsos/${r.id}/pagamentos`, { comprovante_id: comp.id, versao: det.versao }), 201);

  const doGerente = ok(await chamar(P.gerente, 'GET', `/api/reembolsos/${r.id}`));
  assert.equal(doGerente.estado, 'PAGO');
  assert.equal(doGerente.pagamentos.length, 1);
  assert.equal(doGerente.pagamentos[0].comprovante_id, undefined);
  // Bloqueado na rota e no banco (o RLS nem deixa o anexo aparecer: 404).
  assert.ok([403, 404].includes((await chamar(P.gerente, 'GET', `/api/documentos/${comp.id}`)).status));

  const daDiretora = ok(await chamar(P.diretora, 'GET', `/api/reembolsos/${r.id}`));
  assert.equal(daDiretora.pagamentos[0].comprovante_id, comp.id);
  assert.equal((await chamar(P.diretora, 'GET', `/api/documentos/${comp.id}`)).status, 200);
  assert.equal((await chamar(P.fin, 'GET', `/api/documentos/${comp.id}`)).status, 200);
});

test('CPF/CNPJ e contatos de fornecedores só para Suprimentos e Financeiro', async () => {
  const doSolicitante = ok(await chamar(P.sol, 'GET', '/api/fornecedores')).find((f) => f.nome === 'Náutica Exemplo');
  assert.ok(doSolicitante.nome);
  for (const campo of ['documento', 'email', 'telefone', 'contato', 'razao_social', 'observacoes']) {
    assert.ok(!(campo in doSolicitante), `solicitante não deve ver ${campo}`);
  }
  assert.ok(!('documento' in ok(await chamar(P.sol, 'GET', `/api/fornecedores/${doSolicitante.id}`))));
  assert.equal(ok(await chamar(P.sup, 'GET', '/api/fornecedores')).find((f) => f.nome === 'Náutica Exemplo').documento, '11222333000181');
  assert.equal(ok(await chamar(P.fin, 'GET', `/api/fornecedores/${doSolicitante.id}`)).documento, '11222333000181');
  // A busca por CNPJ não acha nada para quem não pode ver o documento.
  const busca = ok(await chamar(P.sol, 'GET', '/api/busca?q=11222333'));
  assert.ok(!busca.some((x) => x.tipo === 'Fornecedor'));
});
