// O resto da Central de RH antiga (decisões de 09/12/2026), pelo servidor: funcionários vindos dos logins,
// ficha completa (CPF), Estrutura organizacional, tipos de evento e eventos (Calendário e banco de horas),
// Planilha de Horas (previsto do banco), Disponibilidade, centro que não recebe compras e voucher de área.
// Rodam num banco em memória, sem tocar nos seus dados.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.AUTH_MODE = 'dev';
process.env.PGLITE_DIR = 'memory://';
process.env.DB_DRIVER = 'pglite';
process.env.ADMIN_EMAILS = 'rebecacarvalho.innomaker@gmail.com';
process.env.ROTINAS = 'off';
process.env.ANEXOS_DIR = './data/anexos-teste-plano';
delete process.env.PONTO_URL;

const { criarServidor } = await import('../src/server.js');
const { semear } = await import('../src/db/seed.js');
const { obterBanco } = await import('../src/db/index.js');

const ADM = 'rebecacarvalho.innomaker@gmail.com';
const GERENTE = 'gerente.teste@innomaker.test';
const FUNC = 'solicitante.teste@innomaker.test';
const RH = 'estoque.teste@innomaker.test'; // recebe o grupo RH no before
let base;
let servidor;

before(async () => {
  await semear();
  const db = await obterBanco();
  await db.query(`update usuarios set grupos = array_append(grupos, 'Grupo_RH') where email = $1`, [RH]);
  ({ server: servidor } = await criarServidor());
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${servidor.address().port}`;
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
const diaDe = (banco, data) => banco.dias.find((d) => d.data === data);

test('Banco em Minhas: funcionário vê o próprio, gestor vê todos, RH e ADM editam todos', async () => {
  const db = await obterBanco();
  const usuarioId = await idDe(FUNC);
  const rhId = await idDe(RH);
  const outroId = (await db.query("insert into usuarios(email,nome,grupos) values('banco-outra-area@innomaker.test','Pessoa de outra área','{Grupo_Funcionarios}') returning id")).rows[0].id;
  await db.query('insert into rh_funcionarios(usuario_id,departamento) values($1,\'Outra área\')',[outroId]);
  const minhas = ok(await chamar(FUNC, 'GET', '/api/rh/banco/pessoas'));
  assert.equal(minhas.ve_todos,false);
  assert.equal(minhas.altera,false);
  assert.deepEqual(minhas.pessoas.map(p=>p.usuario_id),[usuarioId]);
  assert.equal((await chamar(FUNC,'GET',`/api/rh/banco?usuario_id=${outroId}`)).status,403);
  for (const [email,edita] of [[GERENTE,false],[RH,true],[ADM,true]]) {
    const acesso = ok(await chamar(email,'GET','/api/rh/banco/pessoas'));
    assert.equal(acesso.ve_todos,true);
    assert.equal(acesso.altera,edita);
    assert.ok(acesso.pessoas.some(p=>p.usuario_id===outroId));
    assert.ok(acesso.pessoas.every(p=>!Object.hasOwn(p,'salario')&&!Object.hasOwn(p,'cpf')));
    assert.equal(ok(await chamar(email,'GET',`/api/rh/banco?usuario_id=${outroId}`)).papeis.altera,edita);
    assert.equal((await chamar(email,'POST','/api/rh/creditos',{usuario_id:outroId,horas:1,data:'2026-12-01',motivo:'Teste da matriz de acesso'})).status,edita?201:403);
  }
  // Gerir uma pessoa no RH também dá consulta global, sem precisar gerir um centro de custo.
  await db.query('update rh_funcionarios set gestor_id=$2 where usuario_id=$1',[outroId,usuarioId]);
  assert.equal(ok(await chamar(FUNC,'GET','/api/rh/banco/pessoas')).ve_todos,true);
  assert.equal((await chamar(FUNC,'POST','/api/rh/creditos',{usuario_id:outroId,horas:1,data:'2026-12-01',motivo:'Gestor não edita'})).status,403);
  assert.equal((await chamar(GERENTE,'GET','/api/rh/funcionarios')).status,403);
  assert.equal((await chamar(GERENTE,'GET',`/api/rh/funcionarios/${outroId}`)).status,403);
  assert.equal((await chamar(RH,'POST','/api/rh/creditos',{usuario_id:rhId,horas:1,data:'2026-12-01',motivo:'RH edita o próprio banco'})).status,201);
  await db.query('update rh_funcionarios set gestor_id=null where usuario_id=$1',[outroId]);
});

test('Férias usam a efetivação, acumulam pontos e reservam cada ponto em um único pedido', async () => {
  const db = await obterBanco();
  const email = 'ferias-acumuladas@innomaker.test';
  const uid = (await db.query("insert into usuarios (email, nome, grupos) values ($1, 'Pessoa Férias', '{Grupo_Funcionarios}') returning id", [email])).rows[0].id;
  await db.query("insert into rh_funcionarios (usuario_id, admissao, efetivacao) values ($1, '2020-01-01', '2029-01-10')", [uid]);
  // Matrícula antiga não antecipa a aquisição desde a efetivação recente.
  assert.equal((await chamar(email, 'POST', '/api/rh/pedidos', { tipo:'FERIAS', inicio:'2030-01-09' })).status, 400);
  const primeiro = ok(await chamar(email, 'POST', '/api/rh/pedidos', { tipo:'FERIAS', inicio:'2030-02-01' }), 201);
  assert.equal((await chamar(email, 'POST', '/api/rh/pedidos', { tipo:'FERIAS', inicio:'2030-03-01' })).status, 400);
  ok(await chamar(email, 'POST', `/api/rh/pedidos/${primeiro.id}/cancelar`, {}));
  ok(await chamar(email, 'POST', '/api/rh/pedidos', { tipo:'FERIAS', inicio:'2030-03-01' }), 201);
  // O segundo aniversário permite mais um pedido, sem expiração no ano civil.
  ok(await chamar(email, 'POST', '/api/rh/pedidos', { tipo:'FERIAS', inicio:'2031-04-01' }), 201);
  assert.equal((await chamar(email, 'POST', '/api/rh/pedidos', { tipo:'FERIAS', inicio:'2031-05-01' })).status, 400);
});

test('Funcionários vêm dos logins: todo login ativo aparece no RH, com a jornada padrão', async () => {
  const lista = ok(await chamar(RH, 'GET', '/api/rh/funcionarios'));
  for (const email of [FUNC, GERENTE, ADM]) assert.ok(lista.some((f) => f.email === email), email);
  assert.deepEqual(ok(await chamar(RH, 'GET', '/api/rh/sem-cadastro')), []);
  assert.equal((await chamar(FUNC, 'GET', '/api/rh/funcionarios')).status, 403);
});

test('Ficha completa: CPF válido e único, foto pequena, campos fixos; só o RH vê as fichas', async () => {
  const funcId = await idDe(FUNC);
  const db = await obterBanco();
  // Departamento = centro de custo marcado pelo ADM; cargo e setor só da Estrutura organizacional.
  const centro = (await db.query("select id, nome from centros_custo where tipo = 'AREA' and ativo order by id limit 1")).rows[0];
  await db.query('update centros_custo set departamento = true where id = $1', [centro.id]);
  const det = ok(await chamar(RH, 'GET', `/api/rh/funcionarios/${funcId}`));
  const salvar = (extra) => chamar(RH, 'PUT', `/api/rh/funcionarios/${funcId}`, { ...det.funcionario, ficha: true, versao: det.funcionario.versao, ...extra });
  assert.equal((await salvar({ cpf: '111.111.111-11' })).status, 400, 'CPF com dígitos iguais');
  assert.equal((await salvar({ cpf: '529.982.247-26' })).status, 400, 'dígito verificador errado');
  assert.equal((await salvar({ cpf: '52998224725', foto: 'data:text/html;base64,PGgxPg==' })).status, 400, 'foto que não é imagem');
  assert.equal((await salvar({ cpf: '52998224725', tipo_sanguineo: 'Z+' })).status, 400, 'tipo sanguíneo fora da lista');
  assert.equal((await salvar({ cpf: '52998224725', cargo: 'Técnica de laboratório' })).status, 400, 'cargo fora da lista');
  ok(await chamar(ADM, 'POST', '/api/rh/estrutura', { tipo: 'CARGO', nome: 'Técnica de laboratório' }), 201);
  ok(await salvar({
    cpf: '52998224725', nome_social: 'Sol', tipo_sanguineo: 'O+', carga_semanal: '30', cargo: 'técnica de laboratório', centro_id: centro.id,
    foto: 'data:image/png;base64,iVBORw0KGgo=', campo_inventado: 'não entra',
  }));
  const depois = ok(await chamar(RH, 'GET', `/api/rh/funcionarios/${funcId}`));
  assert.equal(depois.ficha.cpf, '529.982.247-25');
  assert.equal(depois.ficha.dados.tipo_sanguineo, 'O+');
  assert.equal(Number(depois.ficha.dados.carga_semanal), 30);
  assert.equal(depois.ficha.dados.campo_inventado, undefined);
  assert.equal(depois.funcionario.departamento, centro.nome);
  assert.equal(depois.funcionario.centro_id, centro.id);
  assert.equal(depois.funcionario.cargo, 'Técnica de laboratório', 'grava o nome como está na lista');
  // O mesmo CPF em outra pessoa é recusado.
  const gerenteId = await idDe(GERENTE);
  const g = ok(await chamar(RH, 'GET', `/api/rh/funcionarios/${gerenteId}`));
  const outro = await chamar(RH, 'PUT', `/api/rh/funcionarios/${gerenteId}`, { ...g.funcionario, ficha: true, versao: g.funcionario.versao, cpf: '529.982.247-25' });
  assert.ok(outro.status >= 400 && outro.status < 500, JSON.stringify(outro.corpo));
  // Fichas (CSV e crachás): só o RH.
  assert.equal((await chamar(FUNC, 'GET', '/api/rh/fichas')).status, 403);
  assert.equal(ok(await chamar(RH, 'GET', '/api/rh/fichas')).find((x) => x.usuario_id === funcId).cpf, '529.982.247-25');
  // O cargo da lista conta o funcionário; departamento não entra mais na Estrutura organizacional.
  const estrutura = ok(await chamar(FUNC, 'GET', '/api/rh/estrutura'));
  assert.equal(estrutura.find((e) => e.tipo === 'CARGO' && e.nome === 'Técnica de laboratório')?.funcionarios, 1);
  assert.ok(!estrutura.some((e) => e.tipo === 'DEPARTAMENTO'));
});

test('Estrutura organizacional e tipos de evento: só o ADM altera; renomear atualiza; o que está em uso não se exclui', async () => {
  assert.equal((await chamar(RH, 'POST', '/api/rh/estrutura', { tipo: 'SETOR', nome: 'Laboratório' })).status, 403);
  const setor = ok(await chamar(ADM, 'POST', '/api/rh/estrutura', { tipo: 'SETOR', nome: 'Laboratório', descricao: 'Bancada' }), 201);
  assert.ok((await chamar(ADM, 'POST', '/api/rh/estrutura', { tipo: 'SETOR', nome: 'laboratorio' })).status >= 400, 'nome repetido (sem acento e caixa)');
  ok(await chamar(ADM, 'DELETE', `/api/rh/estrutura/${setor.id}`));
  assert.equal((await chamar(ADM, 'POST', '/api/rh/estrutura', { tipo: 'DEPARTAMENTO', nome: 'Engenharia' })).status, 400, 'departamento é centro de custo');
  const cargo = ok(await chamar(ADM, 'GET', '/api/rh/estrutura')).find((e) => e.tipo === 'CARGO' && e.nome === 'Técnica de laboratório');
  assert.ok((await chamar(ADM, 'DELETE', `/api/rh/estrutura/${cargo.id}`)).status >= 400, 'cargo com funcionário');
  ok(await chamar(ADM, 'PUT', `/api/rh/estrutura/${cargo.id}`, { nome: 'Técnica de projetos', descricao: '', versao: cargo.versao }));
  const funcId = await idDe(FUNC);
  assert.equal(ok(await chamar(RH, 'GET', `/api/rh/funcionarios/${funcId}`)).funcionario.cargo, 'Técnica de projetos');

  const tipos = ok(await chamar(FUNC, 'GET', '/api/rh/tipos-evento'));
  assert.equal(tipos.find((t) => t.nome === 'Recesso')?.abona, true);
  assert.equal((await chamar(RH, 'POST', '/api/rh/tipos-evento', { nome: 'Feira', organizador: 'Comercial', modo: 'PERIODO' })).status, 403);
  assert.equal((await chamar(ADM, 'POST', '/api/rh/tipos-evento', { nome: 'Feira', organizador: 'Comercial', modo: 'PERIODO', cor: 'vermelho' })).status, 400);
  ok(await chamar(ADM, 'POST', '/api/rh/tipos-evento', { nome: 'Feira', organizador: 'Comercial', modo: 'PERIODO', dobra: true, ativo: true, cor: '#2563eb', icone: '🎪' }), 201);
});

// Feriados e eventos mudam por pedido no Calendário (17/12/2026): o RH pede e, sem Diretoria cadastrada, o ADM aprova.
async function aprovado(corpo) {
  const p = ok(await chamar(RH, 'POST', '/api/calendario/mudancas', corpo), 201);
  return ok(await chamar(ADM, 'POST', `/api/calendario/mudancas/${p.id}/decidir`, { aprovar: true }));
}

test('Eventos: pedidos no Calendário valem depois da aprovação; aparecem no Calendário de quem é deles; abonam ou dobram no banco de horas', async () => {
  const db = await obterBanco();
  const funcId = await idDe(FUNC);
  const gerenteId = await idDe(GERENTE);
  await db.query(`update rh_funcionarios set banco_inicio = '2026-11-03' where usuario_id = $1`, [funcId]);
  const tipos = ok(await chamar(ADM, 'GET', '/api/rh/tipos-evento'));
  const recesso = tipos.find((t) => t.nome === 'Recesso');
  const reuniao = tipos.find((t) => t.nome === 'Reunião');
  const pedirEvento = (email, dados) => chamar(email, 'POST', '/api/calendario/mudancas', { entidade: 'EVENTO', acao: 'CRIAR', dados });
  assert.equal((await pedirEvento(FUNC, { titulo: 'Festa', tipo_id: recesso.id, data: '2026-11-04' })).status, 403);
  assert.equal((await pedirEvento(RH, { titulo: 'Sem fim', tipo_id: recesso.id, data: '2026-11-04', data_fim: '2026-11-01' })).status, 400);
  assert.equal((await chamar(ADM, 'POST', '/api/rh/eventos', { titulo: 'Direto', tipo_id: recesso.id, data: '2026-11-04', data_fim: '2026-11-04' })).status, 404, 'sem atalho');
  const p = ok(await pedirEvento(RH, { titulo: 'Recesso de teste', tipo_id: recesso.id, data: '2026-11-04', data_fim: '2026-11-04' }), 201);
  assert.equal(diaDe(ok(await chamar(FUNC, 'GET', '/api/rh/banco?mes=2026-11')), '2026-11-04').abono, 0, 'só depois da aprovação');
  const ev = { id: ok(await chamar(ADM, 'POST', `/api/calendario/mudancas/${p.id}/decidir`, { aprovar: true })).alvo_id };
  await aprovado({ entidade: 'EVENTO', acao: 'CRIAR', dados: { titulo: 'Reunião do Gerente', tipo_id: reuniao.id, usuario_id: gerenteId, data: '2026-11-05', hora_inicio: '09:00', hora_fim: '10:00' } });
  // Banco de horas: o recesso abona o dia inteiro previsto; o outro dia segue normal.
  const banco = ok(await chamar(FUNC, 'GET', '/api/rh/banco?mes=2026-11'));
  const d4 = diaDe(banco, '2026-11-04');
  assert.ok(d4.previsto > 0);
  assert.equal(d4.abono, d4.previsto);
  assert.deepEqual(d4.eventos, ['Recesso de teste']);
  assert.equal(diaDe(banco, '2026-11-05').abono, 0);
  // Calendário: o recesso é de todos; a reunião, só do Gerente.
  const cal = async (email) => ok(await chamar(email, 'GET', '/api/calendario/geral?mes=2026-11')).eventos.filter((e) => e.camada === 'EVENTOS').map((e) => e.titulo);
  const doFunc = await cal(FUNC);
  assert.ok(doFunc.some((t) => t.includes('Recesso de teste')) && !doFunc.some((t) => t.includes('Reunião do Gerente')), JSON.stringify(doFunc));
  assert.ok((await cal(GERENTE)).some((t) => t.includes('Reunião do Gerente')));
  // Excluir (aprovado) tira do calendário e do banco.
  await aprovado({ entidade: 'EVENTO', acao: 'EXCLUIR', alvo_id: ev.id });
  assert.ok(!(await cal(FUNC)).some((t) => t.includes('Recesso de teste')));
  assert.equal(diaDe(ok(await chamar(FUNC, 'GET', '/api/rh/banco?mes=2026-11')), '2026-11-04').abono, 0);
  // Tipo com eventos não se exclui direto: os eventos passam antes para outro tipo.
  assert.ok((await chamar(ADM, 'DELETE', `/api/rh/tipos-evento/${reuniao.id}`)).status >= 400);
});

// 18/12/2026: excluir um tipo que tem eventos mostra os eventos e passa todos para outro tipo de uma vez.
// Direto pelo ADM, sem aprovação; só servem tipos em que caibam os eventos; pedido esperando bloqueia.
test('Tipo de evento com eventos: o ADM passa todos para outro tipo e o tipo sai', async () => {
  const db = await obterBanco();
  const novoTipo = async (corpo) => ok(await chamar(ADM, 'POST', '/api/rh/tipos-evento', { organizador: 'RH', ativo: true, cor: '#2563eb', icone: '📌', ...corpo }), 201);
  const antigo = await novoTipo({ nome: 'Treino antigo', modo: 'PERIODO' });
  const destino = await novoTipo({ nome: 'Treino', modo: 'PERIODO', abona: true });
  const soDia = await novoTipo({ nome: 'Treino de um dia', modo: 'DIA' });
  await aprovado({ entidade: 'EVENTO', acao: 'CRIAR', dados: { titulo: 'Semana de treino', tipo_id: antigo.id, data: '2026-11-23', data_fim: '2026-11-27' } });

  const d = ok(await chamar(ADM, 'GET', `/api/rh/tipos-evento/${antigo.id}/eventos`));
  assert.deepEqual(d.eventos.map((e) => e.titulo), ['Semana de treino']);
  assert.equal(d.tipos.find((t) => t.id === destino.id).serve, true);
  assert.equal(d.tipos.find((t) => t.id === soDia.id).serve, false, 'cinco dias não cabem num tipo de dia único');
  assert.ok(!d.tipos.some((t) => t.nome === 'Feriado'), 'tipo de feriado não recebe eventos');
  assert.equal((await chamar(RH, 'GET', `/api/rh/tipos-evento/${antigo.id}/eventos`)).status, 403, 'só o ADM');
  assert.equal((await chamar(ADM, 'POST', `/api/rh/tipos-evento/${antigo.id}/trocar`, { tipo_id: soDia.id })).status, 400);

  // Pedido do Calendário esperando com o tipo: decide-se antes.
  const p = ok(await chamar(RH, 'POST', '/api/calendario/mudancas', { entidade: 'EVENTO', acao: 'CRIAR', dados: { titulo: 'Outro treino', tipo_id: antigo.id, data: '2026-11-30', data_fim: '2026-12-01' } }), 201);
  assert.equal((await chamar(ADM, 'POST', `/api/rh/tipos-evento/${antigo.id}/trocar`, { tipo_id: destino.id })).status, 409);
  ok(await chamar(RH, 'POST', `/api/calendario/mudancas/${p.id}/cancelar`, {}));

  assert.deepEqual(ok(await chamar(ADM, 'POST', `/api/rh/tipos-evento/${antigo.id}/trocar`, { tipo_id: destino.id, versao: d.tipo.versao })), { eventos: 1, tipo: 'Treino' });
  assert.equal((await db.query('select count(*)::int as n from rh_tipos_evento where id = $1', [antigo.id])).rows[0].n, 0);
  assert.equal((await db.query(`select t.nome from rh_eventos e join rh_tipos_evento t on t.id = e.tipo_id where e.titulo = 'Semana de treino'`)).rows[0].nome, 'Treino');
  assert.ok((await db.query(`select 1 from auditoria where entidade = 'rh_evento' and acao = 'Tipo do evento trocado'`)).rows.length);
  // O evento segue as regras do novo tipo no banco de horas (abona).
  const d24 = diaDe(ok(await chamar(FUNC, 'GET', '/api/rh/banco?mes=2026-11')), '2026-11-24');
  assert.ok(d24.previsto > 0);
  assert.equal(d24.abono, d24.previsto);
});

test('Planilha de Horas: o RH monta, a pessoa só vê; o previsto do banco segue a versão vigente; a Disponibilidade também', async () => {
  const funcId = await idDe(FUNC);
  const minha = ok(await chamar(FUNC, 'GET', `/api/rh/planilhas/${funcId}`));
  assert.equal(minha.edita, false);
  assert.equal(minha.versoes.length, 0);
  assert.equal(minha.da_jornada['3-08:00'], 'T', 'sem planilha, a jornada antiga aparece na grade');
  // Quarta-feira (3): 2 h de trabalho, 30 min de almoço e 1 h de aula.
  const blocos = { '3-08:00': 'T', '3-08:30': 'T', '3-09:00': 'T', '3-09:30': 'T', '3-12:00': 'A', '3-14:00': 'E', '3-14:30': 'E' };
  const dados = { periodo: '2026.2', vigencia: '2026-11-01', blocos, plano: ['Cálculo II · qua 14:00–15:00'] };
  assert.equal((await chamar(FUNC, 'POST', `/api/rh/planilhas/${funcId}`, dados)).status, 403, 'ninguém monta a própria planilha');
  // 15/12/2026: o Gestor da pessoa só consulta; montar e anexar o plano de estudo é do RH.
  const db = await obterBanco();
  await db.query('update rh_funcionarios set gestor_id = $2 where usuario_id = $1', [funcId, await idDe(GERENTE)]);
  assert.equal(ok(await chamar(GERENTE, 'GET', `/api/rh/planilhas/${funcId}`)).edita, false);
  assert.ok(ok(await chamar(GERENTE, 'GET', '/api/rh/planilhas/pessoas')).every((p) => !p.edita));
  assert.equal((await chamar(GERENTE, 'POST', `/api/rh/planilhas/${funcId}`, dados)).status, 403);
  const pdfPequeno = Buffer.from('%PDF-1.4\n%%EOF').toString('base64');
  assert.equal((await chamar(GERENTE, 'POST', '/api/documentos/plano-estudo', { usuario_id: funcId, tipo: 'OUTRO', nome: 'plano.pdf', conteudo: pdfPequeno })).status, 403);
  await db.query('update rh_funcionarios set gestor_id = null where usuario_id = $1', [funcId]);
  assert.equal((await chamar(RH, 'POST', `/api/rh/planilhas/${funcId}`, { ...dados, periodo: '2026.3' })).status, 400);
  assert.equal((await chamar(RH, 'POST', `/api/rh/planilhas/${funcId}`, { ...dados, blocos: { '7-08:00': 'T' } })).status, 400);
  assert.equal((await chamar(RH, 'POST', `/api/rh/planilhas/${funcId}`, { ...dados, blocos: { '3-08:00': 'X' } })).status, 400);
  ok(await chamar(RH, 'POST', `/api/rh/planilhas/${funcId}`, dados), 201);
  // Corrigir a versão do mesmo período não cria outra.
  ok(await chamar(RH, 'POST', `/api/rh/planilhas/${funcId}`, { ...dados, modo: 'MODIFICAR' }), 201);
  const v = ok(await chamar(FUNC, 'GET', `/api/rh/planilhas/${funcId}`));
  assert.equal(v.versoes.length, 1);
  assert.deepEqual(v.versoes[0].plano, ['Cálculo II · qua 14:00–15:00']);
  assert.equal(v.vigente_id, v.versoes[0].id);

  const banco = ok(await chamar(FUNC, 'GET', '/api/rh/banco?mes=2026-11'));
  assert.equal(diaDe(banco, '2026-11-11').previsto, 120, 'quarta: só os blocos de Trabalho');
  assert.equal(diaDe(banco, '2026-11-12').previsto, 0, 'quinta sem blocos');

  assert.equal((await chamar(FUNC, 'GET', '/api/rh/disponibilidade?semana=2026-11-09')).status, 403);
  const disp = ok(await chamar(GERENTE, 'GET', '/api/rh/disponibilidade?semana=2026-11-11'));
  assert.equal(disp.semana, '2026-11-09', 'a semana começa na segunda');
  assert.ok(disp.blocos['2026-11-11']['08:00'].includes(funcId));
  assert.ok(!(disp.blocos['2026-11-11']['14:00'] || []).includes(funcId), 'aula não é jornada');
  assert.ok(!(disp.blocos['2026-11-12']['08:00'] || []).includes(funcId));
});

test('Centro de custo que não recebe compras some da solicitação e recusa pedidos; voucher vale para área', async () => {
  const db = await obterBanco();
  const area = (await db.query(`select id from centros_custo where tipo = 'AREA' and ativo order by id limit 1`)).rows[0];
  await db.query('update centros_custo set aceita_compras = false where id = $1', [area.id]);
  try {
    assert.ok(!ok(await chamar(FUNC, 'GET', '/api/solicitacao/centros')).some((c) => c.id === area.id));
    const r = await chamar(FUNC, 'POST', '/api/pedidos', { centro_id: area.id, itens: [{ nome: 'Cabo', categoria: 'Elétrica', quantidade: 1, unidade: 'un', preco_estimado: 10, frete: 0, link_referencia: 'https://loja.exemplo/cabo', descricao: 'Teste', data_desejada: '2030-02-01', prioridade: 'MEDIA' }] });
    assert.equal(r.status, 400);
    assert.match(JSON.stringify(r.corpo), /não recebe compras/);
  } finally {
    await db.query('update centros_custo set aceita_compras = true where id = $1', [area.id]);
  }
  ok(await chamar(ADM, 'PUT', `/api/vouchers/${area.id}`, { inicio: '2026-01-01', credito_mensal: '1000', saldo_inicial: '500', motivo: 'Voucher da área (teste)' }));
  assert.equal(Number((await db.query('select saldo_inicial from vouchers where centro_id = $1', [area.id])).rows[0].saldo_inicial), 500);
});

test('RH gerencia totais por dia com fim de vigência; histórico importado permanece preservado', async () => {
  const db=await obterBanco();
  const uid=(await db.query("insert into usuarios(email,nome,grupos) values('horario-api@innomaker.test','Pessoa Horário','{Grupo_Funcionarios}') returning id")).rows[0].id;
  await db.query("insert into rh_funcionarios(usuario_id,banco_inicio) values($1,'2026-04-27')",[uid]);
  const dados={periodo:'2026.1',vigencia:'2026-04-27',vigencia_fim:'2026-08-02',blocos:{},minutos_dia:{0:0,1:240,2:240,3:240,4:240,5:240,6:0}};
  assert.equal((await chamar(FUNC,'POST',`/api/rh/planilhas/${uid}`,dados)).status,403);
  for(const extra of [{minutos_dia:{1:240}},{minutos_dia:{...dados.minutos_dia,0:-1}},{minutos_dia:{...dados.minutos_dia,0:1441}},{blocos:{'1-08:00':'T'}},{vigencia_fim:'2026-04-26'}]){
    assert.equal((await chamar(RH,'POST',`/api/rh/planilhas/${uid}`,{...dados,...extra})).status,400);
  }
  const criado=ok(await chamar(RH,'POST',`/api/rh/planilhas/${uid}`,dados),201);
  const ver=ok(await chamar(RH,'GET',`/api/rh/planilhas/${uid}`));
  assert.deepEqual(ver.versoes[0].minutos_dia,dados.minutos_dia);
  assert.equal(ver.versoes[0].vigencia_fim,'2026-08-02');
  assert.equal(diaDe(ok(await chamar(ADM,'GET',`/api/rh/banco?usuario_id=${uid}&mes=2026-04`)),'2026-04-27').previsto,240);
  assert.equal(diaDe(ok(await chamar(ADM,'GET',`/api/rh/banco?usuario_id=${uid}&mes=2026-08`)),'2026-08-03').previsto,0);
  await db.query("update rh_planilhas set origem_legada='importacao-teste' where id=$1",[criado.id]);
  assert.equal((await chamar(RH,'POST',`/api/rh/planilhas/${uid}`,{...dados,modo:'MODIFICAR'})).status,400);
  ok(await chamar(RH,'POST',`/api/rh/planilhas/${uid}`,{...dados,vigencia:'2026-08-03',vigencia_fim:null,periodo:'2026.2'}),201);
  assert.equal(ok(await chamar(RH,'GET',`/api/rh/planilhas/${uid}`)).versoes.length,2);
});

test('Registro direto sem integração falha sem gravar batida nem marcar o ajuste como aplicado',async()=>{
  const db=await obterBanco();
  const uid=(await db.query("insert into usuarios(email,nome) values('registro-sem-integracao@innomaker.test','Pessoa sem integração') returning id")).rows[0].id;
  await db.query('insert into rh_funcionarios(usuario_id,ponto_id) values($1,88088)',[uid]);
  for (const hora of ['9:00', '09:0', '09:00texto', '09:00:30', '24:00', '09:60']) {
    const invalida=await chamar(RH,'POST','/api/rh/ajustes-ponto',{usuario_id:uid,acao:'INCLUIR',data:'2026-04-27',hora,tipo:'ENTRADA',motivo:'Conferência do formato da hora'});
    assert.equal(invalida.status,400,JSON.stringify(invalida.corpo));
    assert.match(invalida.corpo.erro,/HH:MM/);
  }
  const r=await chamar(RH,'POST','/api/rh/ajustes-ponto',{usuario_id:uid,itens:[{acao:'INCLUIR',data:'2026-04-27',hora:'08:00',tipo:'ENTRADA'},{acao:'INCLUIR',data:'2026-04-27',hora:'09:00',tipo:'SAIDA'}],motivo:'Batidas faltantes informadas pelo funcionário'});
  assert.equal(r.status,503,JSON.stringify(r.corpo));
  assert.equal((await db.query('select id from rh_ajustes_ponto where usuario_id=$1',[uid])).rows.length,0);
  assert.equal((await db.query('select id from rh_batidas where pessoa_id=88088')).rows.length,0);
});

test('Plano em PDF aceita 12 MB para quem edita, recusa outros formatos e mantém a grade gerada no banco',async()=>{
  const uid=await idDe(FUNC);
  const pdf=Buffer.concat([Buffer.from('%PDF-1.4\n'),Buffer.alloc(10*1024*1024+1,32)]).toString('base64');
  const dados={usuario_id:uid,tipo:'OUTRO',nome:'plano-estudo.pdf',conteudo:pdf};
  assert.equal((await chamar(FUNC,'POST','/api/documentos/plano-estudo',dados)).status,403);
  assert.equal((await chamar(RH,'POST','/api/documentos',dados)).status,413,'limite de anexos comuns permanece em 10 MB');
  assert.equal((await chamar(RH,'POST','/api/documentos/plano-estudo',{...dados,conteudo:Buffer.from('<?xml version="1.0"?><NFe/>').toString('base64')})).status,400);
  const doc=ok(await chamar(RH,'POST','/api/documentos/plano-estudo',dados),201);
  assert.equal(doc.mime,'application/pdf');
  const {lerAulasManuais,gerarGradeEstudo}=await import('../public/js/telas/plano-estudo-grade.js');
  const grade=gerarGradeEstudo({aulas:lerAulasManuais('Seg 18:00-20:00\nQua 09:00-11:00'),horasSemanais:20});
  const salvo=ok(await chamar(RH,'POST',`/api/rh/planilhas/${uid}`,{...grade,periodo:'2026.2',vigencia:'2026-08-03',documento_id:doc.id}),201);
  const versao=ok(await chamar(FUNC,'GET',`/api/rh/planilhas/${uid}`)).versoes.find(v=>v.id===salvo.id);
  assert.deepEqual(versao.plano,grade.plano);assert.equal(versao.documento_id,doc.id);assert.equal(versao.blocos['3-09:30'],'E');
  const banco=ok(await chamar(FUNC,'GET','/api/rh/banco?mes=2026-08'));
  assert.equal(diaDe(banco,'2026-08-03').previsto,240);
  for(const arquivo of ['pdf.min.mjs','pdf.worker.min.mjs']){
    const r=await fetch(base+'/vendor/pdfjs/'+arquivo);assert.equal(r.status,200);assert.match(r.headers.get('content-type'),/javascript/);await r.arrayBuffer();
  }
  assert.equal((await fetch(base+'/vendor/pdfjs/package.json')).status,404);
});
