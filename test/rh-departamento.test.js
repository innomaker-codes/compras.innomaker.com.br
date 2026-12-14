// RH (decisões de 14/12/2026): o departamento do funcionário é um centro de custo marcado pelo ADM, e o
// Gestor e o Diretor dele (aprovam folgas e férias) são o Gerente e o Diretor do centro. A remuneração tem
// uma ou mais fontes; a soma é o salário bruto e, na folha, cada fonte vira uma conta no Financeiro.
// Rodam num banco em memória, sem tocar nos seus dados.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.AUTH_MODE = 'dev';
process.env.PGLITE_DIR = 'memory://';
process.env.DB_DRIVER = 'pglite';
process.env.ADMIN_EMAILS = 'rebecacarvalho.innomaker@gmail.com';
process.env.ROTINAS = 'off';
delete process.env.PONTO_URL;

const { criarServidor } = await import('../src/server.js');
const { semear } = await import('../src/db/seed.js');
const { obterBanco } = await import('../src/db/index.js');
const { hojeISO } = await import('../src/lib/http.js');

const ADM = 'rebecacarvalho.innomaker@gmail.com';
const GERENTE = 'gerente.teste@innomaker.test';
const DIRETORA = 'diretora.teste@innomaker.test';
const FUNC = 'solicitante.teste@innomaker.test';
const RH = 'estoque.teste@innomaker.test'; // recebe o grupo RH no before
let base;
let servidor;

before(async () => {
  await semear();
  const db = await obterBanco();
  await db.query(`update usuarios set grupos = array_append(grupos, 'RH') where email = $1`, [RH]);
  ({ server: servidor } = await criarServidor());
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${servidor.address().port}`;
  await chamar(RH, 'GET', '/api/rh/funcionarios'); // todo login ativo ganha a ficha em branco
});
after(async () => { await new Promise((r) => servidor.close(r)); });

async function chamar(email, metodo, url, dados) {
  const headers = { Cookie: `dev_email=${email}`, Accept: 'application/json' };
  if (metodo !== 'GET') {
    headers['Content-Type'] = 'application/json';
    headers['X-Request-Id'] = crypto.randomUUID();
  }
  const r = await fetch(base + url, { method: metodo, headers, body: metodo === 'GET' ? undefined : JSON.stringify(dados || {}) });
  const tipo = r.headers.get('content-type') || '';
  return { status: r.status, corpo: tipo.includes('json') ? await r.json() : await r.text() };
}
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.corpo)); return r.corpo; };
const idDe = async (email) => ok(await chamar(email, 'GET', '/api/me')).usuario.id;
const ficha = async (uid) => ok(await chamar(RH, 'GET', `/api/rh/funcionarios/${uid}`));
// Salva a ficha como a tela faz (dados atuais + o que muda).
const salvar = async (uid, extra) => {
  const r = await ficha(uid);
  return chamar(RH, 'PUT', `/api/rh/funcionarios/${uid}`, { ...r.funcionario, ficha: true, versao: r.funcionario.versao, ...extra });
};
const proximoAno = Number(hojeISO().slice(0, 4)) + 1;

async function pedirFerias(email, inicio) {
  const p = ok(await chamar(email, 'POST', '/api/rh/pedidos', { tipo: 'FERIAS', inicio }), 201);
  const ler = async () => ok(await chamar(email, 'GET', '/api/rh/pedidos?escopo=meus')).find((x) => x.id === p.id);
  const decidir = async (quem) => chamar(quem, 'POST', `/api/rh/pedidos/${p.id}/decidir`, { aprovar: true, versao: (await ler()).versao });
  return { p, ler, decidir };
}

test('Departamento: o RH escolhe um centro marcado pelo ADM; Gestor e Diretor vêm do centro e acompanham as mudanças', async () => {
  const [funcId, gerenteId, diretoraId, admId] = [await idDe(FUNC), await idDe(GERENTE), await idDe(DIRETORA), await idDe(ADM)];
  // Centro sem a marcação não aparece como departamento.
  const comum = ok(await chamar(ADM, 'POST', '/api/centros', { tipo: 'AREA', nome: 'Área Sem Departamento', gerente_id: gerenteId, diretor_id: diretoraId }), 201);
  assert.equal(comum.departamento, false);
  assert.equal((await salvar(funcId, { centro_id: comum.id })).status, 400);
  const dep = ok(await chamar(ADM, 'POST', '/api/centros', { tipo: 'AREA', nome: 'Laboratório de Testes', gerente_id: gerenteId, diretor_id: diretoraId, departamento: true }), 201);
  assert.equal(dep.departamento, true);
  ok(await salvar(funcId, { centro_id: dep.id, efetivacao: '2020-01-02' }));
  let f = (await ficha(funcId)).funcionario;
  assert.deepEqual([f.centro_id, f.departamento, f.gestor_id, f.diretor_id, f.gestor_nome], [dep.id, 'Laboratório de Testes', gerenteId, diretoraId, 'Gerente de Teste']);
  // Férias: RH → Gerente do centro → Diretora do centro.
  const ferias = await pedirFerias(FUNC, `${proximoAno}-03-02`);
  assert.deepEqual([(await ferias.ler()).gestor_id, (await ferias.ler()).diretor_id], [gerenteId, diretoraId]);
  for (const [quem, esperado] of [[RH, 'PENDENTE_GESTOR'], [GERENTE, 'PENDENTE_DIRETOR'], [DIRETORA, 'APROVADO']]) {
    assert.equal(ok(await ferias.decidir(quem)).estado, esperado);
  }
  // O ADM troca o Gestor e renomeia o centro: a ficha acompanha sozinha.
  const atual = ok(await chamar(ADM, 'GET', `/api/centros/${dep.id}`));
  ok(await chamar(ADM, 'PUT', `/api/centros/${dep.id}`, { ...atual, nome: 'Laboratório Central', gerente_id: admId, motivo: 'Troca de gestor', versao: atual.versao }));
  f = (await ficha(funcId)).funcionario;
  assert.deepEqual([f.departamento, f.gestor_id, f.diretor_id], ['Laboratório Central', admId, diretoraId]);
  assert.ok(ok(await chamar(RH, 'GET', '/api/rh/funcionarios')).some((x) => x.usuario_id === funcId && x.gestor_nome === f.gestor_nome));
  // Departamentos não se cadastram mais na Estrutura organizacional.
  assert.equal((await chamar(ADM, 'POST', '/api/rh/estrutura', { tipo: 'DEPARTAMENTO', nome: 'Laboratório' })).status, 400);
});

test('Gestor e Diretor iguais no departamento: a pessoa aprova uma vez só', async () => {
  const [funcId, diretoraId] = [await idDe(FUNC), await idDe(DIRETORA)];
  const dep = ok(await chamar(ADM, 'POST', '/api/centros', { tipo: 'AREA', nome: 'Diretoria Única', gerente_id: diretoraId, diretor_id: diretoraId, departamento: true }), 201);
  ok(await salvar(funcId, { centro_id: dep.id }));
  const ferias = await pedirFerias(FUNC, `${proximoAno + 1}-03-02`);
  assert.equal(ok(await ferias.decidir(RH)).estado, 'PENDENTE_GESTOR');
  assert.equal(ok(await ferias.decidir(DIRETORA)).estado, 'APROVADO');
});

test('Ficha sem centro continua com as aprovações de antes; tirar o departamento limpa Gestor e Diretor', async () => {
  const db = await obterBanco();
  const gerenteId = await idDe(GERENTE);
  const uid = (await db.query("insert into usuarios (email, nome, grupos) values ('ficha-antiga@innomaker.test', 'Ficha Antiga', '{funcionarios}') returning id")).rows[0].id;
  await db.query("insert into rh_funcionarios (usuario_id, departamento, gestor_id) values ($1, 'Setor antigo', $2)", [uid, gerenteId]);
  ok(await salvar(uid, { centro_id: '' }));
  let f = (await ficha(uid)).funcionario;
  assert.deepEqual([f.departamento, f.gestor_id], ['Setor antigo', gerenteId]);
  const dep = (await db.query("select id from centros_custo where departamento and nome = 'Laboratório Central'")).rows[0];
  ok(await salvar(uid, { centro_id: dep.id }));
  ok(await salvar(uid, { centro_id: '' }));
  f = (await ficha(uid)).funcionario;
  assert.deepEqual([f.centro_id, f.departamento, f.gestor_id, f.diretor_id], [null, '', null, null]);
  // Sem Gestor e sem Diretor: depois do RH, o ADM decide (antes dava erro ao procurar os ADMs).
  await db.query("update rh_funcionarios set efetivacao = '2020-01-02' where usuario_id = $1", [uid]);
  const ferias = await pedirFerias('ficha-antiga@innomaker.test', `${proximoAno}-05-04`);
  assert.equal(ok(await ferias.decidir(RH)).estado, 'PENDENTE_DIRETOR');
  assert.equal(ok(await ferias.decidir(ADM)).estado, 'APROVADO');
});

test('Remuneração com várias fontes: a soma é o salário bruto; na folha cada fonte vira uma conta no Financeiro', async () => {
  const db = await obterBanco();
  const funcId = await idDe(FUNC);
  const mes = hojeISO().slice(0, 7);
  const partes = [{ fonte: 'Innomaker CLT', valor: '3.000,00' }, { fonte: 'Bolsa Projeto X', valor: '1500' }];
  assert.equal((await salvar(funcId, { remuneracao: { partes: [{ fonte: '', valor: '100' }], inicio: `${mes}-01` } })).status, 400, 'fonte sem nome');
  ok(await salvar(funcId, { remuneracao: { partes, inicio: `${mes}-01` } }));
  let r = await ficha(funcId);
  assert.equal(r.salarios.length, 1);
  assert.equal(Number(r.salarios[0].salario), 4500);
  assert.equal(Number(r.salarios[0].valor_hora), 20.45);
  assert.deepEqual(r.salarios[0].partes, [{ fonte: 'Innomaker CLT', valor: 3000 }, { fonte: 'Bolsa Projeto X', valor: 1500 }]);
  // Salvar a ficha sem mexer na remuneração não cria outra versão.
  ok(await salvar(funcId, { remuneracao: { partes: [{ fonte: 'Innomaker CLT', valor: '3000' }, { fonte: 'Bolsa Projeto X', valor: '1.500,00' }], inicio: hojeISO() } }));
  r = await ficha(funcId);
  assert.equal(r.salarios.length, 1);
  // Quem é do RH não muda a própria remuneração.
  const rhId = await idDe(RH);
  await chamar(RH, 'GET', '/api/rh/funcionarios');
  assert.equal((await salvar(rhId, { remuneracao: { partes: [{ fonte: 'Innomaker', valor: '9000' }], inicio: hojeISO() } })).status, 403);
  // A ficha (CSV) mostra o salário bruto e as fontes.
  const linha = ok(await chamar(RH, 'GET', '/api/rh/fichas')).find((x) => x.usuario_id === funcId);
  assert.equal(Number(linha.salario), 4500);
  assert.equal(linha.partes_salario.length, 2);
  // Folha: uma conta por fonte (sem centro que aprova a folha, o ADM aprova).
  await db.query('update centros_custo set aprova_folha = false where aprova_folha');
  const previa = ok(await chamar(RH, 'GET', `/api/rh/folhas/previa?mes=${mes}`));
  assert.equal(previa.itens.find((x) => x.usuario_id === funcId).partes.length, 2);
  const folha = ok(await chamar(RH, 'POST', '/api/rh/folhas', { mes }), 201);
  ok(await chamar(ADM, 'POST', `/api/rh/folhas/${folha.id}/decidir`, { aprovar: true }));
  const contas = (await db.query(`select chave, valor, descricao from fin_titulos where origem = 'FOLHA' and origem_id = $1 order by chave`, [folha.id])).rows;
  assert.deepEqual(contas.map((c) => [c.chave, Number(c.valor)]), [[`folha:${folha.id}:${funcId}:1`, 3000], [`folha:${folha.id}:${funcId}:2`, 1500]]);
  assert.match(contas[0].descricao, /Innomaker CLT$/);
  assert.match(contas[1].descricao, /Bolsa Projeto X$/);
});

// Carta de férias (decisão de 14/12/2026): na aprovação final, a pessoa recebe a carta em PDF com o convite
// de calendário; o Gestor, o Diretor e a conta geral do RH recebem só o convite. Recusa não gera carta.
test('Carta de férias: PDF e convite por e-mail na aprovação final; convite para Gestor, Diretor e a conta do RH', async () => {
  const db = await obterBanco();
  const [funcId, gerenteId, diretoraId] = [await idDe(FUNC), await idDe(GERENTE), await idDe(DIRETORA)];
  ok(await chamar(ADM, 'PUT', '/api/configuracoes/rh_email_geral', { valor: 'RH.Geral@innomaker.test', motivo: 'Conta geral do RH' }));
  const dep = ok(await chamar(ADM, 'POST', '/api/centros', { tipo: 'AREA', nome: 'Departamento da Carta', gerente_id: gerenteId, diretor_id: diretoraId, departamento: true }), 201);
  ok(await salvar(funcId, { centro_id: dep.id, efetivacao: '2020-01-02' }));
  const emails = async (pid) => (await db.query(
    `select para, assunto, anexos, convite from fila_emails where convite like $1 order by id`, [`%UID:ferias-${pid}@innomaker%`])).rows;

  const ferias = await pedirFerias(FUNC, `${proximoAno}-05-04`);
  for (const quem of [RH, GERENTE]) ok(await ferias.decidir(quem));
  assert.equal((await emails(ferias.p.id)).length, 0, 'antes da aprovação final, nada');
  assert.equal(ok(await ferias.decidir(DIRETORA)).estado, 'APROVADO');
  const lista = await emails(ferias.p.id);
  const para = (email) => lista.filter((m) => m.para.toLowerCase() === email.toLowerCase());
  const [carta] = para(FUNC);
  assert.equal(carta.anexos.length, 1);
  assert.equal(carta.anexos[0].tipo, 'application/pdf');
  assert.ok(Buffer.from(carta.anexos[0].conteudo, 'base64').subarray(0, 5).toString() === '%PDF-', 'o anexo é um PDF');
  assert.match(carta.convite, new RegExp(`DTSTART;VALUE=DATE:${proximoAno}0504`));
  assert.match(carta.convite, new RegExp(`DTEND;VALUE=DATE:${proximoAno}0519`), '15 dias, o fim do convite é o dia seguinte');
  assert.match(carta.convite, /ORGANIZER;CN=RH Innomaker:mailto:rh\.geral@innomaker\.test/);
  for (const email of [GERENTE, DIRETORA, 'rh.geral@innomaker.test']) {
    const [m] = para(email);
    assert.ok(m, `convite para ${email}`);
    assert.equal(m.anexos.length, 0, 'só o convite, sem a carta');
    assert.ok(m.convite);
  }
  assert.equal(para(RH).length, 0, 'as pessoas do grupo RH não recebem; a conta geral sim');
  assert.equal(lista.length, 4);
  const p = await ferias.ler();
  assert.ok(p.carta_em);
  assert.ok(p.historico.some((x) => x.acao === 'Carta enviada por e-mail'));

  // Recusada: sem carta e sem convite.
  const recusada = await pedirFerias(FUNC, `${proximoAno}-07-06`);
  ok(await chamar(RH, 'POST', `/api/rh/pedidos/${recusada.p.id}/decidir`, { aprovar: false, motivo: 'Período de entrega', versao: (await recusada.ler()).versao }));
  assert.equal((await emails(recusada.p.id)).length, 0);
  assert.equal((await recusada.ler()).carta_em, null);
});
