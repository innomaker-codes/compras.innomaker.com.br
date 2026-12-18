// Calendário (17/12/2026): feriados e eventos editados no próprio Calendário. O ADM e o RH pedem; o Diretor do
// centro "Diretoria" aprova (quem pediu não aprova: o pedido do próprio Diretor vai para o ADM). Até a
// aprovação, nada muda. A Agenda traz feriados, eventos e aniversários (dia e mês, com foto) para todos.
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
const DIRETORA = 'diretora.teste@innomaker.test';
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
  return { status: r.status, tipo, corpo: tipo.includes('json') ? await r.json() : await r.text() };
}
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.corpo)); return r.corpo; };
const idDe = async (email) => ok(await chamar(email, 'GET', '/api/me')).usuario.id;
const pedir = (email, corpo) => chamar(email, 'POST', '/api/calendario/mudancas', corpo);
const decidir = (email, id, aprovar, motivo) => chamar(email, 'POST', `/api/calendario/mudancas/${id}/decidir`, { aprovar, motivo });
const ano = Number(hojeISO().slice(0, 4)) + 1;
const feriadosDoAno = async () => ok(await chamar(FUNC, 'GET', `/api/feriados?ano=${ano}`)).feriados;

test('Calendário agrupa 14 eventos, 2 aniversariantes e 2 feriados em Eventos 18', async () => {
  const db = await obterBanco();
  const tipo = (await db.query('select id from rh_tipos_evento where ativo order by id limit 1')).rows[0].id;
  const data = '2092-02-10';
  for (let i = 1; i <= 14; i++) await db.query('insert into rh_eventos(titulo,tipo_id,data,data_fim) values($1,$2,$3,$3)', [`Contagem evento ${i}`, tipo, data]);
  for (const sufixo of ['A', 'B']) {
    const uid = (await db.query('insert into usuarios(nome,email) values($1,$2) returning id', [`Contagem aniversário ${sufixo}`, `contagem-${sufixo.toLowerCase()}@innomaker.test`])).rows[0].id;
    await db.query('insert into rh_funcionarios(usuario_id,matricula) values($1,$2)', [uid, `contagem-${sufixo}`]);
    await db.query('insert into rh_fichas(usuario_id,dados) values($1,$2)', [uid, JSON.stringify({nascimento:'1990-02-10'})]);
    await db.query("insert into feriados(data,nome,abrangencia) values($1,$2,'EMPRESA')", [data, `Contagem feriado ${sufixo}`]);
  }
  const cal = ok(await chamar(FUNC, 'GET', `/api/calendario/geral?de=${data}&ate=${data}`));
  const registros = cal.eventos.filter((e) => e.titulo.includes('Contagem'));
  assert.equal(registros.length, 18);
  assert.ok(registros.every((e) => e.camada === 'EVENTOS'));
  assert.deepEqual(['EVENTOS', 'ANIVERSARIOS', 'FERIADOS'].map((id) => registros.filter((e) => e.camada_origem === id).length), [14, 2, 2]);
  assert.deepEqual(cal.camadas.filter((c) => ['EVENTOS','ANIVERSARIOS','FERIADOS'].includes(c.id)), [{id:'EVENTOS',rotulo:'Eventos'}]);
});

test('Evento único: somente RH/ADM, Feriado pelo tipo, período/local/retorno e publicação após aprovação',async()=>{
 const tipos=ok(await chamar(ADM,'GET','/api/rh/tipos-evento'));
 const feriado=tipos.find(t=>t.feriado),reuniao=tipos.find(t=>t.nome==='Reunião'),coletivas=tipos.find(t=>t.nome==='Férias coletivas'),evento=tipos.find(t=>t.nome==='Evento');
 const dia=`${ano}-10-20`,baseEvento={entidade:'EVENTO',acao:'CRIAR',dados:{tipo_id:feriado.id,titulo:'Feriado pelo formulário único',data:dia}};
 for(const perfil of [FUNC,GERENTE,DIRETORA])assert.equal((await pedir(perfil,baseEvento)).status,403);
 assert.equal(ok(await chamar(GERENTE,'GET',`/api/calendario/geral?de=${dia}&ate=${dia}`)).edita,false);
 const p=ok(await pedir(RH,baseEvento),201);
 const lerPedido=async id=>(await (await obterBanco()).query('select entidade,dados from calendario_mudancas where id=$1',[id])).rows[0];
 assert.equal((await lerPedido(p.id)).entidade,'FERIADO');
 assert.ok(!(await feriadosDoAno()).some(f=>f.nome===baseEvento.dados.titulo));
 ok(await decidir(ADM,p.id,true));assert.ok((await feriadosDoAno()).some(f=>f.nome===baseEvento.dados.titulo));
 const reuniaoDados={tipo_id:reuniao.id,titulo:'Reunião com local',data:dia,hora_inicio:'09:00',hora_fim:'10:00',local:'Sala 2'};
 assert.equal((await pedir(RH,{entidade:'EVENTO',acao:'CRIAR',dados:{...reuniaoDados,hora_fim:'08:00'}})).status,400);
 const pr=ok(await pedir(RH,{entidade:'EVENTO',acao:'CRIAR',dados:reuniaoDados}),201);ok(await decidir(ADM,pr.id,true));
 const cal=ok(await chamar(ADM,'GET',`/api/calendario/geral?de=${dia}&ate=${dia}`));
 assert.equal(cal.eventos.find(x=>x.evento?.titulo===reuniaoDados.titulo).evento.local,'Sala 2');
 const publico=ok(await chamar(FUNC,'GET',`/api/calendario/geral?de=${dia}&ate=${dia}`)).eventos.find(x=>x.tipo==='EVENTO'&&x.titulo.includes(reuniaoDados.titulo));
 assert.equal(publico.evento,null);assert.equal(publico.local,'Sala 2');assert.equal(publico.inicio,dia);assert.equal(publico.fim,dia);
 const dados={tipo_id:coletivas.id,titulo:'Coletivas com retorno',inicio_periodo:`${ano}-10-21`,termino_periodo:`${ano}-10-25`,retorno:`${ano}-10-26`};
 assert.equal((await pedir(RH,{entidade:'EVENTO',acao:'CRIAR',dados:{...dados,data:dia}})).status,400);
 assert.equal((await pedir(RH,{entidade:'EVENTO',acao:'CRIAR',dados:{...dados,retorno:`${ano}-10-24`}})).status,400);
 const pc=ok(await pedir(RH,{entidade:'EVENTO',acao:'CRIAR',dados}),201);ok(await decidir(ADM,pc.id,true));
 const gravado=(await (await obterBanco()).query('select local,retorno::text from rh_eventos where titulo=$1',[dados.titulo])).rows[0];assert.equal(gravado.retorno,dados.retorno);
 assert.equal((await pedir(RH,{entidade:'EVENTO',acao:'CRIAR',dados:{tipo_id:feriado.id,titulo:'Feriado com local inválido',data:dia,local:'Sala'}})).status,400);
 const pf=ok(await pedir(RH,{entidade:'EVENTO',acao:'CRIAR',dados:{tipo_id:evento.id,titulo:'Evento de vários dias',inicio_periodo:`${ano}-11-01`,termino_periodo:`${ano}-11-03`,local:'Feira'}}),201);
 assert.equal((await lerPedido(pf.id)).dados.data_fim,`${ano}-11-03`);
 ok(await decidir(ADM,pf.id,false,'Somente teste do formulário'));
});

test('Calendário: aniversários anuais da ficha, virada do ano e 29/02, sem expor a ficha', async () => {
  const db = await obterBanco();
  const criar = async (nome, nascimento, { ativo = true, excluido = false, desligamento = null } = {}) => {
    const uid = (await db.query(`insert into usuarios (email, nome, grupos, ativo, excluido)
      values ($1, $2, '{Grupo_Funcionarios}', $3, $4) returning id`, [`aniv-${crypto.randomUUID()}@innomaker.test`, nome, ativo, excluido])).rows[0].id;
    await db.query('insert into rh_funcionarios (usuario_id, desligamento) values ($1, $2)', [uid, desligamento]);
    await db.query('insert into rh_fichas (usuario_id, dados) values ($1, $2)',
      [uid, JSON.stringify({ nascimento, cpf: 'segredo-da-ficha' })]);
  };
  await criar('Aniv Dezembro', '1990-12-31');
  await criar('Aniv Janeiro', '01/01/1985');
  await criar('Aniv Bissexto', '2000-02-29');
  await criar('Aniv Inválido', '1990-02-31');
  await criar('Aniv Inativo', '1990-12-31', { ativo: false });
  await criar('Aniv Excluído', '1990-12-31', { excluido: true });
  await criar('Aniv Desligado', '1990-12-31', { desligamento: '2026-01-01' });
  const cal = async (query) => ok(await chamar(FUNC, 'GET', `/api/calendario/geral?${query}`));
  const virada = await cal('de=2031-12-25&ate=2032-01-07');
  assert.deepEqual(virada.camadas.filter((c) => ['EVENTOS', 'ANIVERSARIOS', 'FERIADOS'].includes(c.id)), [{ id: 'EVENTOS', rotulo: 'Eventos' }]);
  const aniversarios = virada.eventos.filter((e) => e.camada === 'EVENTOS' && e.tipo === 'ANIVERSARIO' && e.titulo.includes('Aniv '));
  assert.deepEqual(aniversarios.map((e) => [e.data, e.titulo]), [
    ['2031-12-31', '🎂 Aniv Dezembro'], ['2032-01-01', '🎂 Aniv Janeiro'],
  ]);
  assert.ok(!JSON.stringify(aniversarios).includes('1990'));
  assert.ok(!JSON.stringify(virada).includes('segredo-da-ficha'));
  assert.ok(!(await cal('mes=2031-02')).eventos.some((e) => e.titulo === '🎂 Aniv Bissexto'));
  assert.ok((await cal('mes=2032-02')).eventos.some((e) => e.titulo === '🎂 Aniv Bissexto' && e.data === '2032-02-29'));
  const agenda = ok(await chamar(FUNC, 'GET', '/api/calendario/agenda'));
  assert.ok(!agenda.aniversarios.some((e) => /Inválido|Inativo|Excluído|Desligado/.test(e.nome)));
});

test('Sem Diretoria cadastrada, o ADM aprova; quem pediu não aprova; recusar pede motivo e avisa quem pediu', async () => {
  const p = ok(await pedir(RH, { entidade: 'FERIADO', acao: 'CRIAR', dados: { data: `${ano}-11-22`, nome: 'Aniversário de Niterói', abrangencia: 'MUNICIPAL' } }), 201);
  assert.equal(p.aprovador_nome, null);
  assert.equal(p.resumo, `Novo evento: Aniversário de Niterói (22/11/${ano})`);
  // Nada muda até a aprovação.
  assert.ok(!(await feriadosDoAno()).some((f) => f.nome === 'Aniversário de Niterói'));
  assert.equal(ok(await chamar(ADM, 'GET', '/api/painel')).pendencias.calendario_aprovar, 1);
  assert.equal((await decidir(RH, p.id, true)).status, 403, 'quem pediu não aprova');
  assert.equal((await decidir(ADM, p.id, false)).status, 400, 'recusa pede motivo');
  ok(await decidir(ADM, p.id, false, 'Já está no calendário municipal'));
  assert.ok(!(await feriadosDoAno()).some((f) => f.nome === 'Aniversário de Niterói'));
  const avisos = ok(await chamar(RH, 'GET', '/api/notificacoes'));
  assert.ok(avisos.some((a) => /mudança recusada/i.test(a.titulo) && a.texto.includes('Já está no calendário municipal')), JSON.stringify(avisos.slice(0, 3)));
  assert.equal((await decidir(ADM, p.id, true)).status, 409, 'já decidido');
});

test('Com Diretoria: o Diretor aprova (o ADM não); o pedido do próprio Diretor sobe para o ADM', async () => {
  const [diretoraId, admId] = [await idDe(DIRETORA), await idDe(ADM)];
  ok(await chamar(ADM, 'POST', '/api/centros', { tipo: 'AREA', nome: 'Diretoria', gerente_id: diretoraId, diretor_id: diretoraId, departamento: true }), 201);
  // Só o ADM e o RH pedem.
  assert.equal((await pedir(GERENTE, { entidade: 'FERIADO', acao: 'CRIAR', dados: { data: `${ano}-11-22`, nome: 'X' } })).status, 403);
  assert.equal((await pedir(DIRETORA, { entidade: 'FERIADO', acao: 'CRIAR', dados: { data: `${ano}-11-22`, nome: 'X' } })).status, 403);
  const p = ok(await pedir(RH, { entidade: 'FERIADO', acao: 'CRIAR', dados: { data: `${ano}-11-22`, nome: 'Aniversário de Niterói', abrangencia: 'MUNICIPAL' } }), 201);
  assert.equal(p.aprovador_nome, 'Diretora de Teste');
  assert.equal(ok(await chamar(RH, 'GET', '/api/calendario/mudancas')).aprovador_email, DIRETORA);
  const daDiretora = ok(await chamar(DIRETORA, 'GET', '/api/calendario/mudancas'));
  assert.equal(daDiretora.pode_propor, false);
  assert.equal(daDiretora.aprovador_email, null);
  assert.deepEqual(daDiretora.mudancas.map((m) => [m.id, m.decide]), [[p.id, true]]);
  assert.equal(ok(await chamar(DIRETORA, 'GET', '/api/painel')).pendencias.calendario_aprovar, 1);
  assert.equal((await decidir(ADM, p.id, true)).status, 403, 'espera a Diretora');
  const avisos = ok(await chamar(DIRETORA, 'GET', '/api/notificacoes'));
  assert.ok(avisos.some((a) => /mudança para aprovar/i.test(a.titulo)));
  const r = ok(await decidir(DIRETORA, p.id, true));
  const f = (await feriadosDoAno()).find((x) => x.id === r.alvo_id);
  assert.equal(f.nome, 'Aniversário de Niterói');
  // Calendário de todos: o feriado aparece; só o ADM e o RH recebem os dados para editar.
  const cal = async (email) => ok(await chamar(email, 'GET', `/api/calendario/geral?mes=${ano}-11`));
  const doFunc = await cal(FUNC);
  const noFunc = doFunc.eventos.find((e) => e.camada === 'EVENTOS' && e.tipo === 'FERIADO' && e.titulo === 'Aniversário de Niterói');
  assert.equal(noFunc.sub, 'Feriado municipal (Niterói)');
  assert.equal(noFunc.feriado, null);
  assert.equal(doFunc.edita, false);
  assert.equal((await cal(RH)).eventos.find((e) => e.titulo === 'Aniversário de Niterói').feriado.id, f.id);
  // Mudança pedida pela própria Diretora (que também é ADM aqui) vai para o ADM.
  await (await obterBanco()).query(`update centros_custo set diretor_id = $1 where nome = 'Diretoria'`, [admId]);
  const q = ok(await pedir(ADM, { entidade: 'FERIADO', acao: 'ALTERAR', alvo_id: f.id, versao: f.versao, dados: { ...f, nome: 'Aniversário da cidade de Niterói' } }), 201);
  assert.equal(q.aprovador_nome, null);
  assert.equal((await decidir(ADM, q.id, true)).status, 403, 'quem pediu não aprova');
  // Um pedido por vez para o mesmo feriado.
  assert.equal((await pedir(RH, { entidade: 'FERIADO', acao: 'EXCLUIR', alvo_id: f.id })).status, 409);
  // Quem pediu cancela.
  assert.equal((await chamar(RH, 'POST', `/api/calendario/mudancas/${q.id}/cancelar`)).status, 403);
  ok(await chamar(ADM, 'POST', `/api/calendario/mudancas/${q.id}/cancelar`));
  assert.equal((await feriadosDoAno()).find((x) => x.id === f.id).nome, 'Aniversário de Niterói');
  await (await obterBanco()).query(`update centros_custo set diretor_id = $1 where nome = 'Diretoria'`, [diretoraId]);
});

test('Feriado padrão: a data não muda e excluir só desliga; feriado da empresa é apagado; item mudado depois do pedido não aplica', async () => {
  const natal = (await feriadosDoAno()).find((x) => x.padrao && x.nome.includes('Natal'));
  const e = ok(await pedir(RH, { entidade: 'FERIADO', acao: 'ALTERAR', alvo_id: natal.id, versao: natal.versao, dados: { ...natal, data: `${ano}-12-26`, nome: 'Natal (Innomaker)' } }), 201);
  ok(await decidir(DIRETORA, e.id, true));
  let n = (await feriadosDoAno()).find((x) => x.id === natal.id);
  assert.deepEqual([n.data, n.nome], [`${ano}-12-25`, 'Natal (Innomaker)']);
  const x = ok(await pedir(RH, { entidade: 'FERIADO', acao: 'EXCLUIR', alvo_id: n.id, versao: n.versao }), 201);
  ok(await decidir(DIRETORA, x.id, true));
  n = (await feriadosDoAno()).find((y) => y.id === natal.id);
  assert.equal(n.conta, false, 'padrão fica guardado como "não conta"');
  assert.equal((await pedir(RH, { entidade: 'FERIADO', acao: 'EXCLUIR', alvo_id: n.id })).status, 400);

  const c = ok(await decidir(DIRETORA, ok(await pedir(RH, { entidade: 'FERIADO', acao: 'CRIAR', dados: { data: `${ano}-12-24`, nome: 'Véspera de Natal' } }), 201).id, true));
  const vespera = (await feriadosDoAno()).find((y) => y.id === c.alvo_id);
  assert.equal(vespera.abrangencia, 'EMPRESA');
  // Alterado por outro caminho depois do pedido: a aprovação recusa aplicar.
  const ex = ok(await pedir(RH, { entidade: 'FERIADO', acao: 'EXCLUIR', alvo_id: vespera.id, versao: vespera.versao }), 201);
  const db = await obterBanco();
  await db.query('update feriados set versao = versao + 1 where id = $1', [vespera.id]);
  assert.equal((await decidir(DIRETORA, ex.id, true)).status, 409);
  ok(await decidir(DIRETORA, ex.id, false, 'Pedir de novo'));
  const ex2 = ok(await pedir(RH, { entidade: 'FERIADO', acao: 'EXCLUIR', alvo_id: vespera.id }), 201);
  ok(await decidir(DIRETORA, ex2.id, true));
  assert.ok(!(await feriadosDoAno()).some((y) => y.id === vespera.id), 'feriado da empresa é apagado');
  // Nada mudou: não vira pedido.
  const pascoa = (await feriadosDoAno()).find((y) => y.padrao && y.conta);
  assert.equal((await pedir(RH, { entidade: 'FERIADO', acao: 'ALTERAR', alvo_id: pascoa.id, dados: pascoa })).status, 400);
});

test('Agenda: feriados, eventos e aniversários dos ativos (só dia e mês, com a foto), para todos', async () => {
  const db = await obterBanco();
  ok(await chamar(RH, 'GET', '/api/rh/funcionarios')); // cria a ficha de cada login
  const [funcId, gerenteId] = [await idDe(FUNC), await idDe(GERENTE)];
  const mes = hojeISO().slice(5, 7);
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  await db.query(`insert into rh_fichas (usuario_id, foto, dados) values ($1, $2, $3) on conflict (usuario_id) do update set foto = $2, dados = $3`,
    [funcId, png, JSON.stringify({ nascimento: `1990-${mes}-15`, nome_social: 'Sol' })]);
  await db.query(`insert into rh_fichas (usuario_id, dados) values ($1, $2) on conflict (usuario_id) do update set dados = $2`,
    [gerenteId, JSON.stringify({ nascimento: `15/${mes}/1985` })]);
  const tipos = ok(await chamar(ADM, 'GET', '/api/rh/tipos-evento'));
  const ferias = tipos.find((t) => /coletivas/i.test(t.nome)) || tipos.find((t) => t.modo === 'PERIODO');
  const daqui = (n) => new Date(Date.parse(`${hojeISO()}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  ok(await decidir(DIRETORA, ok(await pedir(RH, { entidade: 'EVENTO', acao: 'CRIAR', dados: { titulo: 'Férias coletivas de teste', tipo_id: ferias.id, data: daqui(30), data_fim: daqui(34) } }), 201).id, true));
  const ag = ok(await chamar(FUNC, 'GET', '/api/calendario/agenda'));
  assert.equal(ag.de, `${hojeISO().slice(0, 7)}-01`);
  assert.equal(ag.pode_propor, false);
  assert.ok(ag.eventos.some((e) => e.titulo === 'Férias coletivas de teste'));
  assert.ok(ag.feriados.length && ag.feriados.every((f) => f.conta && f.data >= ag.de && f.data <= ag.ate));
  const sol = ag.aniversarios.find((a) => a.usuario_id === funcId);
  assert.deepEqual(sol, { usuario_id: funcId, nome: 'Sol', dia: `${mes}-15`, foto: true });
  assert.equal(ag.aniversarios.find((a) => a.usuario_id === gerenteId).dia, `${mes}-15`);
  assert.ok(!JSON.stringify(ag.aniversarios).includes('1990'), 'sem ano de nascimento');
  const foto = await chamar(FUNC, 'GET', `/api/calendario/aniversarios/${funcId}/foto`);
  assert.equal(foto.status, 200);
  assert.equal(foto.tipo, 'image/png');
  assert.equal((await chamar(FUNC, 'GET', `/api/calendario/aniversarios/${gerenteId}/foto`)).status, 404);
  // Desligado sai da Agenda.
  await db.query(`update rh_funcionarios set desligamento = current_date where usuario_id = $1`, [gerenteId]);
  assert.ok(!ok(await chamar(FUNC, 'GET', '/api/calendario/agenda')).aniversarios.some((a) => a.usuario_id === gerenteId));
  await db.query(`update rh_funcionarios set desligamento = null where usuario_id = $1`, [gerenteId]);
});
