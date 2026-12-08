// Financeiro teste · Configurações: perfis simulados, datas de bloqueio, alçadas e aprovações, condições,
// formas, dimensões, tributos, integrações (credenciais escondidas), auditoria imutável, arquivos e
// isolamento (nada do sistema real é gravado).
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

const P = { adm: 'rebecacarvalho.innomaker@gmail.com', fin: 'financeiro.teste@innomaker.test', tst: 'testador.config@innomaker.test' };
let base;
let servidor;

before(async () => {
  await semear();
  const db = await obterBanco();
  await db.query(`insert into usuarios (email, nome, grupos) values ($1, 'Testador Config', array['funcionarios', 'Compras_Financeiro'])`, [P.tst]);
  ({ server: servidor } = await criarServidor());
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${servidor.address().port}`;
});
after(() => new Promise((r) => servidor.close(r)));

async function chamar(email, metodo, url, dados) {
  const headers = { Cookie: `dev_email=${email}`, Accept: 'application/json' };
  if (metodo !== 'GET') { headers['Content-Type'] = 'application/json'; headers['X-Request-Id'] = crypto.randomUUID(); }
  const r = await fetch(base + url, { method: metodo, headers, body: dados ? JSON.stringify(dados) : undefined });
  const txt = await r.text();
  let corpo;
  try { corpo = JSON.parse(txt); } catch { corpo = txt; }
  return { status: r.status, corpo };
}
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.corpo)); return r.corpo; };
const T = (m, u, d) => chamar(P.tst, m, `/api${u}`, d);
const A = (m, u, d) => chamar(P.adm, m, `/api${u}`, d);
const perfil = async (p) => {
 const u=ok(await chamar(P.adm,'GET','/api/usuarios')).find((u)=>u.email===P.tst);
 return ok(await chamar(P.adm,'PUT', '/api/usuarios/'+u.id, {nome:u.nome,permissoes:u.extras,ativo:true,versao:u.versao,motivo:'Validar perfil oficial',fin_perfil:p}));
};
const conta = async (codigo) => ok(await T('GET', '/fin/contas')).find((k) => k.codigo === codigo).id;
const ctx = {};

test('perfil oficial: começa Administrador; Consulta só lê; Aprovador não lança; Financeiro não configura', async () => {
  assert.equal(ok(await T('GET', '/fin/perfil')).perfil, 'FINANCEIRO');
  await perfil('ADMINISTRADOR');
  ctx.banco = ok(await T('POST', '/fin/contas-bancarias', { nome: 'Banco Sim', tipo: 'CORRENTE', abertura_data: '2026-11-01', saldo_inicial: 50000 }), 201).id;
  ctx.forn = ok(await A('POST', '/fin/pessoas', { tipo: 'FORNECEDOR', nome: 'Fornecedor Config', banco: '001', agencia: '1234', conta: '99999-9' }), 201).id;

  await perfil('CONSULTA');
  ok(await T('GET', '/fin/resumo'));
  assert.equal((await T('POST', '/fin/centros', { tipo: 'PROJETO', nome: 'x' })).status, 403);
  await perfil('APROVADOR');
  assert.equal((await T('POST', '/fin/centros', { tipo: 'PROJETO', nome: 'x' })).status, 403);
  await perfil('FINANCEIRO');
  ok(await T('POST', '/fin/centros', { tipo: 'PROJETO', nome: 'Projeto Config' }), 201);
  assert.equal((await T('PUT', '/fin/config', { conciliacao_tolerancia_dias: 5 })).status, 403);
  assert.equal((await T('POST', '/fin/zerar', { confirmacao: 'ZERAR' })).status, 404);
  await perfil('ADMINISTRADOR');
});

test('clientes e fornecedores da simulação: só o ADM cadastra e altera; quem testa só lê a lista', async () => {
  // Quem testa não cadastra, nem agindo como Administrador.
  const negado = await T('POST', '/fin/pessoas', { tipo: 'CLIENTE', nome: 'x' });
  assert.equal(negado.status, 403);
  assert.match(negado.corpo.erro || JSON.stringify(negado.corpo), /Só o ADM/);
  const f = ok(await T('GET', '/fin/pessoas?tipo=FORNECEDOR')).find((p) => p.id === ctx.forn);
  assert.equal((await T('PUT', `/fin/pessoas/${f.id}`, { nome: 'Outro nome', versao: f.versao })).status, 403);
  // O ADM cadastra e altera mesmo agindo como Consulta na simulação (o perfil simulado não vale no menu ADM).
  assert.equal((await A('POST', '/fin/perfil', { perfil: 'CONSULTA' })).status, 404);
  ok(await A('POST', '/fin/pessoas', { tipo: 'CLIENTE', nome: 'Cliente Config' }), 201);
  ok(await A('PUT', `/fin/pessoas/${f.id}`, { telefone: '21 99999-0000', versao: f.versao }));
  assert.equal((await A('POST', '/fin/perfil', { perfil: 'ADMINISTRADOR' })).status, 404);
  assert.ok(ok(await T('GET', '/fin/pessoas?tipo=CLIENTE')).some((p) => p.nome === 'Cliente Config'));
});

test('perfil oficial: o ADM define em Acessos; a pessoa não altera o próprio perfil', async () => {
  const lista = () => chamar(P.adm, 'GET', '/api/usuarios');
  const tst = ok(await lista()).find((u) => u.email === P.tst);
  assert.equal(tst.fin_perfil, 'ADMINISTRADOR');
  const grupos = ok(await chamar(P.adm, 'GET', '/api/usuarios/grupos'));
  assert.deepEqual(grupos.perfisFin.map((p) => p.valor), ['ADMINISTRADOR', 'FINANCEIRO', 'APROVADOR', 'CONSULTA']);
  const dados = { nome: tst.nome, permissoes: tst.extras, ativo: true, versao: tst.versao, motivo: 'Testar como Consulta' };
  assert.equal((await chamar(P.adm, 'PUT', `/api/usuarios/${tst.id}`, { ...dados, fin_perfil: 'CHEFE' })).status, 400);
  // Só o ADM do sistema mexe em Acessos.
  assert.equal((await chamar(P.tst, 'PUT', `/api/usuarios/${tst.id}`, { ...dados, fin_perfil: 'CONSULTA' })).status, 403);
  assert.equal(ok(await chamar(P.adm, 'PUT', `/api/usuarios/${tst.id}`, { ...dados, fin_perfil: 'CONSULTA' })).fin_perfil, 'CONSULTA');
  assert.equal(ok(await T('GET', '/fin/perfil')).perfil, 'CONSULTA');
  assert.equal((await T('POST', '/fin/centros', { tipo: 'PROJETO', nome: 'y' })).status, 403);
  assert.equal(ok(await lista()).find((u) => u.id === tst.id).fin_perfil, 'CONSULTA');
  const aud = (await (await obterBanco()).query(`select antes, depois from auditoria where entidade = 'usuario' and entidade_id = $1 order by id desc limit 1`, [String(tst.id)])).rows[0];
  assert.deepEqual([aud.antes.fin_perfil, aud.depois.fin_perfil], ['Administrador', 'Consulta']);
  // Sem fin_perfil no pedido, o perfil fica como está.
  const atual = ok(await lista()).find((u) => u.id === tst.id);
  ok(await chamar(P.adm, 'PUT', `/api/usuarios/${tst.id}`, { ...dados, versao: atual.versao, motivo: 'Só o nome', nome: 'Testador Config' }));
  assert.equal(ok(await T('GET', '/fin/perfil')).perfil, 'CONSULTA');
  // A tela antiga de usuários do Financeiro teste não existe mais.
  assert.equal((await chamar(P.adm, 'GET', '/api/fin/perfis-usuarios')).status, 404);
  await perfil('ADMINISTRADOR');
});

test('alçada: pagamento acima do valor espera aprovação; Financeiro não aprova; recusa pede justificativa', async () => {
  ok(await T('POST', '/fin/alcadas', { tipo: 'PAGAMENTO', valor_min: 1000 }), 201);
  const despesa = await conta('4.20.03');
  const pequeno = ok(await T('POST', '/fin/titulos', { tipo: 'PAGAR', fornecedor_id: ctx.forn, descricao: 'Pequeno', valor: 200, conta_id: despesa, vencimento: '2026-12-10' }), 201)[0];
  const grande = ok(await T('POST', '/fin/titulos', { tipo: 'PAGAR', fornecedor_id: ctx.forn, descricao: 'Grande', valor: 5000, conta_id: despesa, vencimento: '2026-12-10' }), 201)[0];
  const outro = ok(await T('POST', '/fin/titulos', { tipo: 'PAGAR', fornecedor_id: ctx.forn, descricao: 'Recusável', valor: 3000, conta_id: despesa, vencimento: '2026-12-10' }), 201)[0];
  const baixa = (t) => T('POST', '/fin/baixas', { sentido: 'PAGAMENTO', data: '2026-12-05', conta_bancaria_id: ctx.banco, itens: [{ titulo_id: t.id, principal: t.valor }] });
  ok(await baixa(pequeno), 201);
  assert.equal((await baixa(grande)).status, 409);

  const pend = ok(await T('GET', '/fin/aprovacoes?status=PENDENTE'));
  assert.equal(pend.length, 2);
  const apGrande = pend.find((a) => a.entidade_id === grande.id);
  const apOutro = pend.find((a) => a.entidade_id === outro.id);
  assert.equal(ok(await T('GET', '/fin/titulos?tipo=PAGAR')).find((t) => t.id === grande.id).aprovacao, 'PENDENTE');

  await perfil('FINANCEIRO');
  assert.equal((await T('POST', `/fin/aprovacoes/${apGrande.id}/decidir`, { decisao: 'APROVAR' })).status, 403);
  await perfil('APROVADOR');
  assert.equal((await T('POST', `/fin/aprovacoes/${apOutro.id}/decidir`, { decisao: 'RECUSAR' })).status, 400);
  ok(await T('POST', `/fin/aprovacoes/${apOutro.id}/decidir`, { decisao: 'RECUSAR', justificativa: 'Sem orçamento' }));
  ok(await T('POST', `/fin/aprovacoes/${apGrande.id}/decidir`, { decisao: 'APROVAR' }));
  assert.equal((await T('POST', `/fin/aprovacoes/${apGrande.id}/decidir`, { decisao: 'APROVAR' })).status, 409);
  await perfil('ADMINISTRADOR');
  ok(await baixa(grande), 201);
  assert.equal((await baixa(outro)).status, 409);
});

test('fechamento de período: operador não lança até a data dele; ninguém lança até o bloqueio geral', async () => {
  assert.equal((await T('PUT', '/fin/config', { bloqueio_operador: '2026-11-15', bloqueio_todos: '2026-11-20' })).status, 400);
  ok(await T('PUT', '/fin/config', { bloqueio_operador: '2026-11-30', bloqueio_todos: '2026-11-15' }));
  const despesa = await conta('4.20.01');
  const novo = (competencia) => T('POST', '/fin/titulos', { tipo: 'PAGAR', fornecedor_id: ctx.forn, descricao: 'Período', valor: 10, conta_id: despesa, competencia, emissao: competencia, vencimento: '2026-12-20' });
  assert.equal((await novo('2026-11-10')).status, 409); // ninguém
  ok(await novo('2026-11-20'), 201); // Administrador passa no bloqueio de operador
  await perfil('FINANCEIRO');
  assert.equal((await novo('2026-11-20')).status, 409);
  ok(await novo('2026-12-01'), 201);
  await perfil('ADMINISTRADOR');
  ok(await T('PUT', '/fin/config', { bloqueio_operador: '', bloqueio_todos: '' }));
});

test('condição de pagamento gera as parcelas; forma desativada é recusada; projeto sem área usa a área padrão', async () => {
  const cond = ok(await T('POST', '/fin/condicoes', { nome: '30/60 teste', dias: '30/60' }), 201);
  assert.deepEqual(cond.dias, [30, 60]);
  assert.equal((await T('POST', '/fin/condicoes', { nome: 'ruim', dias: 'a/b' })).status, 400);
  const area = ok(await T('POST', '/fin/centros', { tipo: 'AREA', nome: 'Tecnologia' }), 201);
  const proj = ok(await T('POST', '/fin/centros', { tipo: 'PROJETO', nome: 'Projeto X', area_padrao_id: area.id }), 201);
  const ts = ok(await T('POST', '/fin/titulos', {
    tipo: 'PAGAR', fornecedor_id: ctx.forn, descricao: 'Parcelado', valor: 100, conta_id: await conta('4.23.02'),
    emissao: '2026-12-01', condicao_id: cond.id, projeto_id: proj.id, forma: 'BOLETO',
  }), 201);
  assert.deepEqual(ts.map((t) => [t.vencimento, Number(t.valor)]), [['2026-12-31', 50], ['2027-01-30', 50]]);
  const det = ok(await T('GET', `/fin/titulos/${ts[0].id}`));
  assert.equal(det.rateio[0].area, 'Tecnologia');
  assert.equal(det.parcelas.length, 2);
  ok(await T('PUT', '/fin/formas/BOLETO', { ativo: false }));
  assert.equal((await T('POST', '/fin/titulos', { tipo: 'PAGAR', fornecedor_id: ctx.forn, descricao: 'x', valor: 1, conta_id: await conta('4.23.02'), vencimento: '2026-12-10', forma: 'BOLETO' })).status, 400);
  ok(await T('PUT', '/fin/formas/BOLETO', { ativo: true }));
});

test('dimensão genérica vai do rateio ao razão', async () => {
  const dim = ok(await T('POST', '/fin/dimensoes', { nome: 'Contrato' }), 201);
  assert.equal(dim.codigo, 'contrato');
  const v = ok(await T('POST', `/fin/dimensoes/${dim.id}/valores`, { nome: 'Contrato 42' }), 201);
  const [t] = ok(await T('POST', '/fin/titulos', { tipo: 'PAGAR', fornecedor_id: ctx.forn, descricao: 'Com dimensão', valor: 77, conta_id: await conta('4.23.02'), vencimento: '2026-12-10', dimensoes: { contrato: v.id } }), 201);
  assert.equal((await T('POST', '/fin/titulos', { tipo: 'PAGAR', fornecedor_id: ctx.forn, descricao: 'x', valor: 1, conta_id: await conta('4.23.02'), vencimento: '2026-12-10', dimensoes: { contrato: 99999 } })).status, 400);
  const db = await obterBanco();
  const linhas = (await db.query(`select l.dimensoes from fin_lancamento_linhas l join fin_lancamentos x on x.id = l.lancamento_id where x.chave = $1 and l.debito > 0`, [`titulo:${t.id}`])).rows;
  assert.deepEqual(linhas[0].dimensoes, { contrato: v.id });
});

test('tributos ficam desligados e parametrizáveis; integrações nunca devolvem credenciais', async () => {
  const tr = ok(await T('GET', '/fin/tributos-param'));
  assert.equal(tr.ativo, false);
  const novo = ok(await T('PUT', '/fin/tributos-param', { versao: tr.versao, regime: 'SIMPLES', aliquotas: { ISS: '5' }, retencoes: { irrf: 1.5 } }));
  assert.deepEqual(novo.aliquotas, { ISS: 5 });
  assert.deepEqual(novo.retencoes, { IRRF: 1.5 });
  const i = ok(await T('PUT', '/fin/integracoes/PIX', { ativo: true, credenciais: { chave_api: 'segredo-123' } }));
  assert.equal(i.credenciais.chave_api, '••••');
  assert.ok(!JSON.stringify(ok(await T('GET', '/fin/integracoes'))).includes('segredo-123'));
});

test('auditoria registra quem mudou o quê e não pode ser apagada', async () => {
  const hist = ok(await T('GET', `/fin/auditoria?tabela=fin_pessoas&registro_id=${ctx.forn}`));
  // O fornecedor foi cadastrado e alterado pelo ADM (menu ADM › Clientes e fornecedores).
  const adm = (await (await obterBanco()).query('select id from usuarios where email = $1', [P.adm])).rows[0].id;
  assert.ok(hist.some((a) => a.acao === 'INSERT' && a.usuario_id === adm));
  assert.ok(hist.some((a) => a.acao === 'UPDATE' && a.usuario_id === adm && a.depois.telefone === '21 99999-0000'));
  const db = await obterBanco();
  await assert.rejects(db.query('delete from fin_auditoria'), /imutável/);
});

test('arquivos ficam na simulação (não no repositório de documentos do sistema)', async () => {
  const db = await obterBanco();
  const antes = Number((await db.query('select count(*) from documentos')).rows[0].count);
  const pdf = Buffer.from('%PDF-1.4\n%teste\n').toString('base64');
  const a = ok(await T('POST', '/fin/arquivos', { nome: 'boleto.pdf', conteudo: pdf, entidade: 'fin_titulos', entidade_id: 1 }), 201);
  const r = await fetch(`${base}/api/fin/arquivos/${a.id}`, { headers: { Cookie: `dev_email=${P.tst}` } });
  assert.equal(r.status, 200);
  assert.ok((await r.text()).startsWith('%PDF'));
  assert.equal((await T('POST', '/fin/arquivos', { nome: 'x.exe', conteudo: Buffer.from('MZ').toString('base64') })).status, 400);
  assert.equal(Number((await db.query('select count(*) from documentos')).rows[0].count), antes);
  assert.equal((await chamar(P.fin, 'GET', `/api/fin/arquivos/${a.id}`)).status, 200);
});

test('Financeiro oficial não oferece limpeza de dados', async () => {
 const antes=ok(await T('GET','/fin/aprovacoes'));
 assert.equal((await T('POST','/fin/zerar',{confirmacao:'ZERAR'})).status,404);
 assert.deepEqual(ok(await T('GET','/fin/aprovacoes')),antes);
});
