import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.AUTH_MODE = 'dev';
process.env.PGLITE_DIR = 'memory://';
process.env.DB_DRIVER = 'pglite';
process.env.ADMIN_EMAILS = 'rebecacarvalho.innomaker@gmail.com';
process.env.ROTINAS = 'off';
const { criarServidor } = await import('../src/server.js');
const { semear } = await import('../src/db/seed.js');
const { obterBanco } = await import('../src/db/index.js');
const { lerExtrato } = await import('../src/lib/fin-extratos.js');
const email = 'rebecacarvalho.innomaker@gmail.com';
let server, base, banco, outro, fornecedor, cliente, plano, pagamento, projeto;
const arquivo = (texto, nome = 'extrato.csv') => ({ nome, conteudo: Buffer.from(texto).toString('base64') });
async function chamar(metodo, url, dados, perfilEmail = email) {
  const res = await fetch(base + url, { method: metodo, headers: { Cookie: `dev_email=${perfilEmail}`, Accept: 'application/json',
    'Content-Type': 'application/json', 'X-Request-Id': crypto.randomUUID() }, body: dados ? JSON.stringify(dados) : undefined });
  return { status: res.status, corpo: await res.json() };
}
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.corpo)); return r.corpo; };
const get = async (u) => ok(await chamar('GET', u));
const post = async (u, d, status = 201) => ok(await chamar('POST', u, d), status);
const contaDre = (linha, natureza) => plano.find((c) => c.analitica && c.ativo && c.linha_dre === linha && (!natureza || c.natureza === natureza)).id;
const criarTitulo = async (tipo, linha, valor) => (await post('/api/fin/titulos', {
  tipo, descricao: `Cenário ${linha}`, conta_id: contaDre(linha), valor, emissao: '2026-01-05', competencia: '2026-01-01', vencimento: '2026-02-10',
  ...(tipo === 'RECEBER' ? { cliente_id: cliente.id } : { fornecedor_id: fornecedor.id }),
  // Receita operacional e custo de projeto exigem projeto.
  ...(['RB', 'CD'].includes(linha) ? { projeto_id: projeto.id } : {}),
}))[0];

before(async () => {
  await semear();
  ({ server } = await criarServidor());
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`;
  banco = await post('/api/fin/contas-bancarias', { nome: 'Banco principal', tipo: 'CORRENTE', abertura_data: '2026-01-01', saldo_inicial: 5000 });
  outro = await post('/api/fin/contas-bancarias', { nome: 'Caixa secundário', tipo: 'CAIXA', abertura_data: '2026-01-01', saldo_inicial: 0 });
  fornecedor = await post('/api/fin/pessoas', { tipo: 'FORNECEDOR', nome: 'Fornecedor de teste' });
  cliente = await post('/api/fin/pessoas', { tipo: 'CLIENTE', nome: 'Cliente de teste' });
  projeto = await post('/api/fin/centros', { tipo: 'PROJETO', nome: 'Projeto de teste' });
  plano = await get('/api/fin/contas');
});
after(async () => { await new Promise((r) => server.close(r)); await (await obterBanco()).fechar(); });

test('DRE apura receita, custos, despesas, depreciação, financeiro e tributos por competência', async () => {
  await criarTitulo('RECEBER', 'RB', 1000);
  pagamento = await criarTitulo('PAGAR', 'CD', 300);
  await criarTitulo('PAGAR', 'DO', 100);
  await criarTitulo('PAGAR', 'DA', 50);
  await criarTitulo('PAGAR', 'IR', 10);
  await post('/api/fin/movimentos', { conta_bancaria_id: banco.id, sentido: 'ENTRADA', data: '2026-01-20', valor: 20, conta_id: contaDre('RF', 'C'), descricao: 'Rendimento' });
  const dre = await get('/api/fin/dre?mes=2026-01');
  const valor = (cod) => Number(dre.linhas.find((l) => l.codigo === cod).valores['2026-01']);
  assert.equal(valor('RB'), 1000); assert.equal(valor('RL'), 1000);
  assert.equal(valor('MB'), 700); assert.equal(valor('EBITDA'), 600);
  assert.equal(valor('EBIT'), 550); assert.equal(valor('LAIR'), 570); assert.equal(valor('RLQ'), 560);
  assert.equal(valor('MLP'), 56);
  assert.deepEqual(dre.contas_sem_mapeamento, []);
  const livre = await get('/api/fin/dre?visao=periodo&de=2026-01-01&ate=2026-01-31');
  assert.equal(Number(livre.linhas.find((l) => l.codigo === 'RLQ').valores.periodo), 560);
  assert.equal(livre.de, '2026-01-01'); assert.equal(livre.ate, '2026-01-31');
  assert.equal((await chamar('GET', '/api/fin/dre?visao=periodo&de=2026-02-01&ate=2026-01-01')).status, 400);
});

test('pagamento posterior afeta caixa na baixa e não duplica o custo da DRE', async () => {
  await post('/api/fin/baixas', { sentido: 'PAGAMENTO', conta_bancaria_id: banco.id, data: '2026-02-10',
    itens: [{ titulo_id: pagamento.id, principal: 300, juros: 5, tarifa: 2 }] });
  const dre = await get('/api/fin/dre?mes=2026-02');
  const valor = (cod) => Number(dre.linhas.find((l) => l.codigo === cod).valores['2026-02']);
  assert.equal(valor('CD'), 0); assert.equal(valor('RF'), -7); assert.equal(valor('RLQ'), -7);
  const fluxo = await get('/api/fin/fluxo?de=2026-02-01&ate=2026-02-28&visao=mensal');
  assert.equal(fluxo.saldo_inicio, 5020); assert.equal(fluxo.saldo_final, 4713);
  assert.equal(fluxo.periodos[0].saldo_inicial, 5020); assert.equal(fluxo.periodos[0].saidas, 307);
  assert.equal(fluxo.periodos[0].saldo_final, 4713);
  assert.equal((await chamar('GET', '/api/fin/fluxo?de=2026-02-01&ate=2026-01-01')).status, 400);
});

test('transferência não altera DRE nem o caixa consolidado e aparece nas contas', async () => {
  await post('/api/fin/transferencias', { origem_id: banco.id, destino_id: outro.id, data: '2026-02-15', valor: 200 });
  const r = await get('/api/fin/fluxo?de=2026-02-01&ate=2026-02-28&visao=mensal');
  assert.equal(r.saldo_final, 4713); assert.equal(r.periodos[0].transferencias, 0);
  const contas = await get('/api/fin/contas-bancarias');
  assert.equal(Number(contas.find((c) => c.id === banco.id).saldo), 4513);
  assert.equal(Number(contas.find((c) => c.id === outro.id).saldo), 200);
});

let item;
test('prévia, importação e reimportação do CSV não criam movimentos nem duplicam transações', async () => {
  const dados = { ...arquivo('Data;Descrição;Valor;Saldo\n10/02/2026;Pagamento fornecedor;-307,00;4713,00'), conta_bancaria_id: banco.id };
  const previa = await post('/api/fin/extratos/previa', dados, 200);
  assert.equal(previa.quantidade, 1); assert.equal(previa.itens[0].valor, '-307.00');
  assert.equal((await post('/api/fin/extratos/importar', dados)).importadas, 1);
  const repetido = await post('/api/fin/extratos/importar', dados);
  assert.equal(repetido.importadas, 0); assert.equal(repetido.duplicadas, 1);
  const r = await get(`/api/fin/conciliacao?conta_bancaria_id=${banco.id}`);
  item = r.itens[0]; assert.equal(r.itens.length, 1); assert.equal(item.sugestoes.length, 1);
  assert.equal(Number((await get('/api/fin/resumo')).caixa), 4713);
  assert.equal((await chamar('POST', '/api/fin/extratos/importar', { ...dados, conteudo: arquivo('Data;Descrição;Valor\n31/02/2026;Inválido;1').conteudo })).status, 400);
});

test('conciliação exige mesma conta e soma exata, não gera nova baixa e mantém histórico ao desfazer', async () => {
  let r = await get(`/api/fin/conciliacao?conta_bancaria_id=${banco.id}`);
  const sugestao = r.itens[0].sugestoes[0];
  const estranho = (await get(`/api/fin/movimentos?conta_bancaria_id=${outro.id}`)).find((m) => Number(m.valor) === 200);
  assert.equal((await chamar('POST', `/api/fin/conciliacao/${item.id}/vincular`, { versao: item.versao, movimento_ids: [estranho.id] })).status, 409);
  const errado = r.movimentos.find((m) => Number(m.valor) === 20);
  assert.equal((await chamar('POST', `/api/fin/conciliacao/${item.id}/vincular`, { versao: item.versao, movimento_ids: [errado.id] })).status, 400);
  await post(`/api/fin/conciliacao/${item.id}/vincular`, { versao: item.versao, movimento_ids: [sugestao] }, 200);
  assert.equal(Number((await get('/api/fin/resumo')).caixa), 4713);
  assert.equal((await chamar('POST', `/api/fin/conciliacao/${item.id}/vincular`, { versao: item.versao, movimento_ids: [sugestao] })).status, 409);
  r = await get(`/api/fin/conciliacao?conta_bancaria_id=${banco.id}`); item = r.itens[0];
  await post(`/api/fin/conciliacao/${item.id}/desfazer`, { versao: item.versao, motivo: 'Conferência de teste' }, 200);
  const db = await obterBanco();
  assert.equal((await db.query('select count(*)::int as n from fin_conciliacoes where desfeita_em is not null')).rows[0].n, 1);
});

test('fechamento exige pendências resolvidas e saldo exato; período fechado bloqueia alterações', async () => {
  const dados = { conta_bancaria_id: banco.id, ate: '2026-02-28', saldo_banco: 4513 };
  assert.equal((await chamar('POST', '/api/fin/conciliacao/fechar-periodo', dados)).status, 409);
  let r = await get(`/api/fin/conciliacao?conta_bancaria_id=${banco.id}`); item = r.itens[0];
  await post(`/api/fin/conciliacao/${item.id}/vincular`, { versao: item.versao, movimento_ids: [item.sugestoes[0]] }, 200);
  assert.equal((await chamar('POST', '/api/fin/conciliacao/fechar-periodo', { ...dados, saldo_banco: 999 })).status, 409);
  const fechado = await post('/api/fin/conciliacao/fechar-periodo', dados);
  const bloqueado = await chamar('POST', '/api/fin/movimentos', { conta_bancaria_id: banco.id, sentido: 'ENTRADA', data: '2026-02-01', valor: 10, conta_id: contaDre('RF', 'C'), descricao: 'Não deve entrar' });
  assert.equal(bloqueado.status, 409); assert.match(bloqueado.corpo.erro, /fechada/);
  r = await get(`/api/fin/conciliacao?conta_bancaria_id=${banco.id}`); item = r.itens[0];
  assert.equal((await chamar('POST', `/api/fin/conciliacao/${item.id}/desfazer`, { versao: item.versao, motivo: 'Conferência de teste' })).status, 409);
  await post(`/api/fin/conciliacao/fechamentos/${fechado.id}/reabrir`, { motivo: 'Revisar fechamento no teste' }, 200);
  await post(`/api/fin/conciliacao/${item.id}/desfazer`, { versao: item.versao, motivo: 'Conferência de teste' }, 200);
});

test('leitura OFX usa FITID, sinal e saldo; CSV preserva duas transações idênticas legítimas', () => {
  const ofx = lerExtrato(arquivo('<OFX><CURDEF>BRL<BANKTRANLIST><STMTTRN><DTPOSTED>20260110120000[-3:BRT]<TRNAMT>-10.50<FITID>abc<MEMO>Tarifa</STMTTRN></BANKTRANLIST><LEDGERBAL><BALAMT>100.00<DTASOF>20260110</LEDGERBAL></OFX>', 'banco.ofx'));
  assert.equal(ofx.itens[0].chave_dup, 'id:abc'); assert.equal(ofx.saldo_final, 100); assert.equal(ofx.itens[0].data, '2026-01-10');
  const csv = lerExtrato(arquivo('Data;Descrição;Valor\n10/01/2026;"Loja; um";-10,00\n10/01/2026;"Loja; um";-10,00'));
  assert.equal(csv.itens.length, 2); assert.notEqual(csv.itens[0].chave_dup, csv.itens[1].chave_dup);
  assert.throws(() => lerExtrato(arquivo('Data;Descrição;Valor\n10/01/2026;"aberto;2')), /aspas/);
});

test('identificador OFX reutilizado com valor diferente exige revisão e reverte a importação inteira', async () => {
  const ofx = (valor) => ({ ...arquivo(`<OFX><CURDEF>BRL<BANKTRANLIST><STMTTRN><DTPOSTED>20260310<TRNAMT>${valor}<FITID>identificador-reutilizado<MEMO>Crédito</STMTTRN></BANKTRANLIST></OFX>`, 'extrato.ofx'), conta_bancaria_id: banco.id });
  await post('/api/fin/extratos/importar', ofx('25.00'));
  const antes = await get('/api/fin/extratos');
  assert.equal((await chamar('POST', '/api/fin/extratos/importar', ofx('35.00'))).status, 409);
  assert.equal((await get('/api/fin/extratos')).length, antes.length);
  const dados = await get(`/api/fin/conciliacao?conta_bancaria_id=${banco.id}&de=2026-03-01&ate=2026-03-31&status=PENDENTE`);
  assert.equal(dados.itens.length, 1); assert.equal(Number(dados.itens[0].valor), 25);
});

test('Financeiro acessa extratos e perfil Consulta não pode conciliar', async () => {
  assert.equal((await chamar('GET', '/api/fin/extratos', null, 'financeiro.teste@innomaker.test')).status, 200);
  await (await obterBanco()).query("insert into fin_cfg_perfis(usuario_id,perfil) select id,'CONSULTA' from usuarios where email=$1 on conflict(usuario_id) do update set perfil=excluded.perfil", [email]);
  assert.equal((await chamar('POST', `/api/fin/conciliacao/${item.id}/vincular`, { versao: item.versao, movimento_ids: [] })).status, 403);
  await (await obterBanco()).query("update fin_cfg_perfis set perfil='ADMINISTRADOR' where usuario_id=(select id from usuarios where email=$1)", [email]);
});
