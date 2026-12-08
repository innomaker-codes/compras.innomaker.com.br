import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
process.env.AUTH_MODE = 'dev';
process.env.DB_DRIVER = 'pglite';
process.env.PGLITE_DIR = 'memory://';
process.env.ADMIN_EMAILS = 'rebecacarvalho.innomaker@gmail.com';
process.env.ROTINAS = 'off';
const { criarServidor } = await import('../src/server.js');
const { semear } = await import('../src/db/seed.js');
const { obterBanco } = await import('../src/db/index.js');
const P = { adm: 'rebecacarvalho.innomaker@gmail.com', sol: 'solicitante.teste@innomaker.test',
  sup: 'suprimentos.teste@innomaker.test', gerente: 'gerente.teste@innomaker.test', diretor: 'diretora.teste@innomaker.test' };
let server, base, centro;
async function chamar(quem, metodo, url, dados, opId = crypto.randomUUID()) {
  const r = await fetch(base + url, { method: metodo, headers: { Cookie: `dev_email=${quem}`, Accept: 'application/json',
    'Content-Type': 'application/json', 'X-Request-Id': opId }, body: dados ? JSON.stringify(dados) : undefined });
  return { status: r.status, corpo: await r.json() };
}
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.corpo)); return r.corpo; };
const detalhe = async (id) => ok(await chamar(P.adm, 'GET', `/api/itens/${id}`));
const decisao = async (quem, id, resultado) => {
  const it = await detalhe(id);
  return ok(await chamar(quem, 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: id, versao: it.versao, resultado, motivo: resultado !== 'APROVADO' ? 'Rever a necessidade' : '' }] }));
};
const itemNovo = async (nome) => ok(await chamar(P.sol, 'POST', '/api/pedidos', { centro_id: centro,
  itens: [{ nome, categoria: 'Consumíveis', unidade: 'un', quantidade: 1, descricao: 'Análise inicial', prioridade: 'MEDIA', data_desejada: '2030-02-01' }] }), 201);
before(async () => {
  await semear();
  ({ server } = await criarServidor());
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  centro = ok(await chamar(P.sol, 'GET', '/api/centros')).find((c) => c.nome === 'Manutenção').id;
});
after(async () => { await new Promise((r) => server.close(r)); await (await obterBanco()).fechar(); });

test('solicitante pode corrigir, mas só Suprimentos ou ADM reiniciam a aprovação do recusado', async () => {
  const ped = await itemNovo('Reenvio da necessidade');
  const id = ped.itens[0].id;
  await decisao(P.gerente, id, 'RECUSADO');
  let it = await detalhe(id);
  const semAcesso = await chamar('outra.pessoa@innomaker.test', 'POST', `/api/itens/${id}/reenviar`, { versao: it.versao, motivo: 'Tentar reenviar' });
  assert.ok([403, 404].includes(semAcesso.status));
  assert.equal((await chamar(P.sol, 'POST', `/api/itens/${id}/reenviar`, { versao: it.versao, motivo: 'Sou o solicitante' })).status, 403);
  assert.equal((await chamar(P.sup, 'POST', `/api/itens/${id}/reenviar`, { versao: it.versao })).status, 400);
  const editado = ok(await chamar(P.sol, 'PUT', `/api/itens/${id}`, { ...it, nome: 'Necessidade revisada', quantidade: 2 }));
  assert.equal((await chamar(P.sup, 'POST', `/api/itens/${id}/reenviar`, { versao: it.versao, motivo: 'Nova justificativa' })).status, 409);
  const op = crypto.randomUUID();
  const dados = { versao: editado.versao, motivo: 'Necessidade ajustada para nova análise' };
  const novo = ok(await chamar(P.sup, 'POST', `/api/itens/${id}/reenviar`, dados, op));
  assert.equal(novo.estado, 'AGUARDANDO_NECESSIDADE');
  assert.equal(novo.revisao, it.revisao + 1);
  assert.equal(ok(await chamar(P.sup, 'POST', `/api/itens/${id}/reenviar`, dados, op)).revisao, novo.revisao);
  it = await detalhe(id);
  assert.equal(it.decisoes.filter((d) => d.resultado === 'RECUSADO').length, 1);
  assert.equal(it.decisoes.filter((d) => d.etapa === 'REENVIO').length, 1);
  assert.equal(it.decisoes.find((d) => d.etapa === 'REENVIO').motivo, dados.motivo);
  assert.ok(ok(await chamar(P.gerente, 'GET', '/api/aprovacoes')).itens.some((i) => i.id === id));
  assert.equal((await chamar(P.sol, 'POST', `/api/itens/${id}/reenviar`, { versao: it.versao, motivo: 'Duplicar' })).status, 400);
});

test('Suprimentos e ADM reenviam recusa comercial sem pular o Gerente nem apagar a cotação anterior', async () => {
  for (const quem of [P.sup, P.adm]) {
    const ped = await itemNovo(`Recusa comercial ${quem}`);
    const id = ped.itens[0].id;
    await decisao(P.gerente, id, 'APROVADO');
    const fornecedor = ok(await chamar(P.sup, 'GET', '/api/fornecedores'))[0];
    const cot = ok(await chamar(P.sup, 'POST', `/api/itens/${id}/cotacoes`, { fornecedor_id: fornecedor.id, unitario: 30, frete: 0 }), 201);
    let it = await detalhe(id);
    ok(await chamar(P.sup, 'POST', `/api/itens/${id}/enviar-aprovacao`, { cotacao_id: cot.id, versao: it.versao }));
    await decisao(P.gerente, id, 'APROVADO');
    await decisao(P.diretor, id, 'RECUSADO');
    it = await detalhe(id);
    const novo = ok(await chamar(quem, 'POST', `/api/itens/${id}/reenviar`, { versao: it.versao, motivo: 'Solicitar nova análise' }));
    assert.equal(novo.estado, 'AGUARDANDO_NECESSIDADE');
    const d = await detalhe(id);
    assert.equal(d.cotacoes.find((c) => c.id === cot.id).escolhida, false);
    assert.ok(d.decisoes.some((d) => d.etapa === 'COMERCIAL_DIRETOR' && d.resultado === 'RECUSADO'));
    assert.equal(d.revisao, it.revisao + 1);
  }
});

test('pedido cancelado não é reaberto ao reenviar um item recusado', async () => {
  const ped = await itemNovo('Recusa em pedido cancelado');
  const id = ped.itens[0].id;
  await decisao(P.gerente, id, 'RECUSADO');
  await (await obterBanco()).query('update pedidos set cancelado=true where id=$1', [ped.id]);
  const it = await detalhe(id);
  assert.equal((await chamar(P.adm, 'POST', `/api/itens/${id}/reenviar`, { versao: it.versao, motivo: 'Tentar reabrir' })).status, 400);
  assert.equal((await detalhe(id)).estado, 'RECUSADO');
});

test('reenvio de correção continua disponível ao solicitante sem exigir justificativa nova', async () => {
  const ped = await itemNovo('Correção sem recusa');
  const id = ped.itens[0].id;
  await decisao(P.gerente, id, 'ALTERACAO');
  const it = await detalhe(id);
  assert.equal((await chamar(P.sup, 'POST', `/api/itens/${id}/reenviar`, { versao: it.versao })).status, 403);
  const novo = ok(await chamar(P.sol, 'POST', `/api/itens/${id}/reenviar`, { versao: it.versao }));
  assert.equal(novo.estado, 'AGUARDANDO_NECESSIDADE');
  assert.equal(novo.revisao, it.revisao + 1);
});
