// Engenharia e RH pelo servidor: cronograma, ligações, quadro, MS Project, horas (HH) com aprovação,
// feriados, RH (cadastro, salário, ponto, banco de horas, pedidos, folha) e o fechamento do HH.
// Rodam num banco em memória, sem tocar nos seus dados.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.AUTH_MODE = 'dev';
process.env.PGLITE_DIR = 'memory://';
process.env.DB_DRIVER = 'pglite';
process.env.ADMIN_EMAILS = 'rebecacarvalho.innomaker@gmail.com';
process.env.ROTINAS = 'off';
process.env.ANEXOS_DIR = './data/anexos-teste';

// PontoFácil de mentira (local, só para o teste): login com cookie, pessoas, batidas e as correções.
const http = await import('node:http');
const ponto = { pessoas: [{ id: 501, name: 'Solicitante Teste', email: 'solicitante.teste@innomaker.test', role: 'Técnica' }], batidas: [], proximo: 9000, chamadas: [] };
const pontoFalso = http.createServer((req, res) => {
  let corpo = '';
  req.on('data', (c) => { corpo += c; });
  req.on('end', () => {
    const json = corpo ? JSON.parse(corpo) : null;
    const enviar = (status, dados, extra = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...extra }); res.end(JSON.stringify(dados)); };
    const deBrasilia = (t) => new Date(`${t.replace(' ', 'T')}-03:00`).toISOString();
    if (req.url === '/api/login') {
      return json?.username === 'teste' && json?.password === 'segredo'
        ? enviar(200, { success: true, username: 'teste', role: 'admin' }, { 'Set-Cookie': 'connect.sid=abc; Path=/; HttpOnly' })
        : enviar(401, { error: 'Usuário ou senha inválidos' });
    }
    if (!String(req.headers.cookie || '').includes('connect.sid=abc')) return enviar(401, { error: 'Não autenticado' });
    ponto.chamadas.push({ metodo: req.method, url: req.url, corpo: json });
    if (req.method === 'GET' && req.url === '/api/employees') return enviar(200, ponto.pessoas);
    if (req.method === 'GET' && req.url === '/api/records') return enviar(200, ponto.batidas);
    if (req.method === 'POST' && req.url === '/api/records/manual') {
      const b = { id: ponto.proximo++, employee_id: json.employee_id, type: json.type, timestamp: deBrasilia(json.timestamp), notes: json.notes, edited_by: 'teste' };
      ponto.batidas.push(b);
      return enviar(201, b);
    }
    const m = req.url.match(/^\/api\/records\/(\d+)$/);
    const b = m && ponto.batidas.find((x) => x.id === Number(m[1]));
    if (b && req.method === 'PUT') { Object.assign(b, { type: json.type, timestamp: deBrasilia(json.timestamp), notes: json.notes, edited_by: 'teste' }); return enviar(200, b); }
    if (b && req.method === 'DELETE') { ponto.batidas.splice(ponto.batidas.indexOf(b), 1); return enviar(200, { success: true }); }
    return enviar(404, { error: 'Não encontrado' });
  });
});
await new Promise((r) => pontoFalso.listen(0, '127.0.0.1', r));
process.env.PONTO_URL = `http://127.0.0.1:${pontoFalso.address().port}`;
process.env.PONTO_USUARIO = 'teste';
process.env.PONTO_SENHA = 'segredo';

const { criarServidor } = await import('../src/server.js');
const { semear } = await import('../src/db/seed.js');
const { obterBanco } = await import('../src/db/index.js');
const { hojeISO } = await import('../src/lib/http.js');

let base;
let servidor;
const ADM = 'rebecacarvalho.innomaker@gmail.com';
const GERENTE = 'gerente.teste@innomaker.test';
const DIRETORA = 'diretora.teste@innomaker.test';
const FUNC = 'solicitante.teste@innomaker.test'; // está no grupo Projeto_LAVA
const FIN = 'financeiro.teste@innomaker.test';
const RH = 'estoque.teste@innomaker.test'; // recebe o grupo RH no before
const FORA = 'suprimentos.teste@innomaker.test';

before(async () => {
  await semear();
  const db = await obterBanco();
  await db.query(`update usuarios set grupos = array_append(grupos, 'Grupo_RH') where email = $1`, [RH]);
  await db.query('update centros_custo set aprova_ponto_rh=false');
  await db.query(`insert into centros_custo(tipo,nome,departamento,aprova_ponto_rh,gerente_id,diretor_id)
    select 'AREA','RH responsável pelo ponto',true,true,r.id,a.id from usuarios r,usuarios a where r.email=$1 and a.email=$2`,[RH,ADM]);
  ({ server: servidor } = await criarServidor());
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${servidor.address().port}`;
});
after(async () => {
  await new Promise((r) => servidor.close(r));
  await new Promise((r) => pontoFalso.close(r));
});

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
const idDe = async (email) => (await chamar(email, 'GET', '/api/me')).corpo.usuario.id;
const DIA_MS = 86400000;
const somar = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DIA_MS).toISOString().slice(0, 10);
const semana = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay();

let lava;
let tarefas = {};

test('Cronograma: o Gerente monta as tarefas; ligação FS empurra a sucessora e marca o caminho crítico', async () => {
  const lista = await chamar(GERENTE, 'GET', '/api/eng/projetos');
  assert.equal(lista.status, 200);
  lava = lista.corpo.find((p) => p.nome === 'LAVA');
  assert.ok(lava && lava.edita);
  const funcId = await idDe(FUNC);
  const fase = await chamar(GERENTE, 'POST', `/api/eng/projetos/${lava.id}/tarefas`, { nome: 'Projeto executivo' });
  assert.equal(fase.status, 201, JSON.stringify(fase.corpo));
  const a = await chamar(GERENTE, 'POST', `/api/eng/projetos/${lava.id}/tarefas`, { nome: 'Levantamento', duracao: 2, pai_id: fase.corpo.id, responsavel_id: funcId });
  const b = await chamar(GERENTE, 'POST', `/api/eng/projetos/${lava.id}/tarefas`, { nome: 'Desenho', duracao: 3, pai_id: fase.corpo.id });
  const m = await chamar(GERENTE, 'POST', `/api/eng/projetos/${lava.id}/tarefas`, { nome: 'Entrega', marco: true });
  tarefas = { fase: fase.corpo.id, a: a.corpo.id, b: b.corpo.id, m: m.corpo.id };
  assert.equal((await chamar(GERENTE, 'POST', `/api/eng/projetos/${lava.id}/dependencias`, { tarefa_id: tarefas.b, predecessora_id: tarefas.a })).status, 201);
  assert.equal((await chamar(GERENTE, 'POST', `/api/eng/projetos/${lava.id}/dependencias`, { tarefa_id: tarefas.m, predecessora_id: tarefas.b })).status, 201);
  // Ciclo: B depende de A; A depender de B é recusado e nada muda.
  const ciclo = await chamar(GERENTE, 'POST', `/api/eng/projetos/${lava.id}/dependencias`, { tarefa_id: tarefas.a, predecessora_id: tarefas.b });
  assert.equal(ciclo.status, 400);
  const c = (await chamar(GERENTE, 'GET', `/api/eng/projetos/${lava.id}`)).corpo;
  const t = Object.fromEntries(c.tarefas.map((x) => [x.id, x]));
  assert.ok(t[tarefas.b].inicio > t[tarefas.a].fim, 'B começa depois do fim de A');
  assert.ok(t[tarefas.a].critica && t[tarefas.b].critica);
  assert.equal(t[tarefas.fase].resumo, true);
  assert.equal(t[tarefas.fase].inicio, t[tarefas.a].inicio);
  assert.equal(t[tarefas.m].fim, t[tarefas.m].inicio);
  assert.equal(c.dependencias.length, 2);
  assert.equal(c.papeis.edita, true);
});

test('Cronograma: o grupo do projeto vê, não edita, e o responsável atualiza o andamento da sua tarefa', async () => {
  const ve = await chamar(FUNC, 'GET', `/api/eng/projetos/${lava.id}`);
  assert.equal(ve.status, 200);
  assert.equal(ve.corpo.papeis.edita, false);
  assert.equal(ve.corpo.papeis.ve_custo, false);
  assert.equal(ve.corpo.resumo.custo, null);
  assert.equal((await chamar(FUNC, 'POST', `/api/eng/projetos/${lava.id}/tarefas`, { nome: 'X' })).status, 403);
  assert.equal((await chamar(FORA, 'GET', `/api/eng/projetos/${lava.id}`)).status, 403);
  const ta = ve.corpo.tarefas.find((x) => x.id === tarefas.a);
  const r = await chamar(FUNC, 'PUT', `/api/eng/tarefas/${tarefas.a}/andamento`, { situacao: 'FAZENDO', progresso: 50, versao: ta.versao });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.situacao, 'FAZENDO');
  const tb = ve.corpo.tarefas.find((x) => x.id === tarefas.b);
  assert.equal((await chamar(FUNC, 'PUT', `/api/eng/tarefas/${tarefas.b}/andamento`, { situacao: 'FEITO', versao: tb.versao })).status, 403);
  const minhas = await chamar(FUNC, 'GET', '/api/eng/minhas-tarefas');
  assert.deepEqual(minhas.corpo.map((x) => x.id), [tarefas.a]);
  const fase = (await chamar(GERENTE, 'GET', `/api/eng/projetos/${lava.id}`)).corpo.tarefas.find((x) => x.id === tarefas.fase);
  assert.ok(fase.progresso > 0 && fase.situacao === 'FAZENDO', 'a fase acompanha as tarefas de dentro');
  // Comentário avisa o responsável.
  assert.equal((await chamar(GERENTE, 'POST', `/api/eng/tarefas/${tarefas.a}/comentarios`, { texto: 'Confira as medidas.' })).status, 201);
  const det = await chamar(FUNC, 'GET', `/api/eng/tarefas/${tarefas.a}`);
  assert.equal(det.corpo.comentarios.length, 1);
  assert.equal(det.corpo.papeis.atualiza, true);
});

test('Cronograma: dias de trabalho do Gerente (sábado entra) e feriado do calendário pula o dia', async () => {
  const cfg = (await chamar(GERENTE, 'GET', `/api/eng/projetos/${lava.id}`)).corpo.config;
  // Começa numa sexta: com sábado, a tarefa de 2 dias termina no sábado.
  let sexta = somar(hojeISO(), 30);
  while (semana(sexta) !== 5) sexta = somar(sexta, 1);
  const r = await chamar(GERENTE, 'PUT', `/api/eng/projetos/${lava.id}/config`, { inicio: sexta, dias_semana: [1, 2, 3, 4, 5, 6] });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  let t = (await chamar(GERENTE, 'GET', `/api/eng/projetos/${lava.id}`)).corpo.tarefas.find((x) => x.id === tarefas.a);
  const fimComSabado = t.fim;
  assert.equal(semana(fimComSabado), 6);
  // O RH pede o sábado como folga da empresa (Calendário, 17/12/2026). Até a aprovação nada muda; sem
  // Diretoria cadastrada, o ADM aprova e a tarefa passa para segunda.
  const pedido = await chamar(RH, 'POST', '/api/calendario/mudancas', { entidade: 'FERIADO', acao: 'CRIAR', dados: { data: fimComSabado, nome: 'Folga de teste', abrangencia: 'EMPRESA' } });
  assert.equal(pedido.status, 201, JSON.stringify(pedido.corpo));
  t = (await chamar(GERENTE, 'GET', `/api/eng/projetos/${lava.id}`)).corpo.tarefas.find((x) => x.id === tarefas.a);
  assert.equal(t.fim, fimComSabado);
  const f = await chamar(ADM, 'POST', `/api/calendario/mudancas/${pedido.corpo.id}/decidir`, { aprovar: true });
  assert.equal(f.status, 200, JSON.stringify(f.corpo));
  t = (await chamar(GERENTE, 'GET', `/api/eng/projetos/${lava.id}`)).corpo.tarefas.find((x) => x.id === tarefas.a);
  assert.equal(t.fim, somar(fimComSabado, 2));
  // Só o ADM e o RH pedem; excluir (aprovado) devolve o dia.
  assert.equal((await chamar(GERENTE, 'POST', '/api/calendario/mudancas', { entidade: 'FERIADO', acao: 'CRIAR', dados: { data: fimComSabado, nome: 'X' } })).status, 403);
  const ano = fimComSabado.slice(0, 4);
  const lista = (await chamar(GERENTE, 'GET', `/api/feriados?ano=${ano}`)).corpo.feriados;
  assert.ok(lista.some((x) => x.nome.includes('Natal') && x.padrao));
  const meu = lista.find((x) => x.id === f.corpo.alvo_id);
  const ex = await chamar(RH, 'POST', '/api/calendario/mudancas', { entidade: 'FERIADO', acao: 'EXCLUIR', alvo_id: meu.id, versao: meu.versao });
  assert.equal(ex.status, 201, JSON.stringify(ex.corpo));
  assert.equal((await chamar(ADM, 'POST', `/api/calendario/mudancas/${ex.corpo.id}/decidir`, { aprovar: true })).status, 200);
  t = (await chamar(GERENTE, 'GET', `/api/eng/projetos/${lava.id}`)).corpo.tarefas.find((x) => x.id === tarefas.a);
  assert.equal(t.fim, fimComSabado);
  await chamar(GERENTE, 'PUT', `/api/eng/projetos/${lava.id}/config`, { inicio: cfg.inicio || hojeISO(), dias_semana: [1, 2, 3, 4, 5] });
});

test('MS Project: exporta o XML e importa de volta em outro projeto com as mesmas tarefas e ligações', async () => {
  const xml = await chamar(GERENTE, 'GET', `/api/eng/projetos/${lava.id}/msproject`);
  assert.equal(xml.status, 200);
  assert.match(xml.corpo, /<Project xmlns="http:\/\/schemas.microsoft.com\/project">/);
  const outro = (await chamar(ADM, 'GET', '/api/eng/projetos')).corpo.find((p) => p.id !== lava.id && p.ativo);
  const imp = await chamar(ADM, 'POST', `/api/eng/projetos/${outro.id}/msproject`, { xml: xml.corpo });
  assert.equal(imp.status, 200, JSON.stringify(imp.corpo));
  assert.equal(imp.corpo.tarefas, 4);
  const c = (await chamar(ADM, 'GET', `/api/eng/projetos/${outro.id}`)).corpo;
  assert.equal(c.tarefas.length, 4);
  assert.equal(c.dependencias.length, 2);
  assert.equal(c.tarefas.find((x) => x.nome === 'Levantamento').responsavel_nome, 'Solicitante de Teste');
  // De novo, sem "substituir", não troca o cronograma.
  assert.equal((await chamar(ADM, 'POST', `/api/eng/projetos/${outro.id}/msproject`, { xml: xml.corpo })).status, 409);
  assert.equal((await chamar(ADM, 'POST', `/api/eng/projetos/${outro.id}/msproject`, { xml: 'não é xml' })).status, 400);
});

let horaId;
test('Horas: cada um lança as suas; o Gerente aprova; ninguém aprova as próprias horas', async () => {
  const hoje = hojeISO();
  const r = await chamar(FUNC, 'POST', '/api/eng/horas', { tarefa_id: tarefas.a, data: hoje, horas: 4, descricao: 'Medições' });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  horaId = r.corpo.id;
  assert.equal((await chamar(FUNC, 'POST', '/api/eng/horas', { tarefa_id: tarefas.a, data: somar(hoje, 1), horas: 2 })).status, 400, 'dia futuro');
  assert.equal((await chamar(FUNC, 'POST', '/api/eng/horas', { tarefa_id: tarefas.a, data: hoje, horas: 21 })).status, 400, 'passa de 24 h no dia');
  assert.equal((await chamar(FUNC, 'POST', '/api/eng/horas', { tarefa_id: tarefas.fase, data: hoje, horas: 1 })).status, 400, 'fase não recebe horas');
  assert.equal((await chamar(FORA, 'POST', '/api/eng/horas', { tarefa_id: tarefas.a, data: hoje, horas: 1 })).status, 403);
  const pend = await chamar(GERENTE, 'GET', '/api/eng/horas/aprovar');
  assert.deepEqual(pend.corpo.map((x) => x.id), [horaId]);
  assert.equal((await chamar(FUNC, 'GET', '/api/eng/horas/aprovar')).corpo.length, 0);
  const painel = (await chamar(GERENTE, 'GET', '/api/painel')).corpo.pendencias;
  assert.equal(painel.horas_aprovar, 1);
  assert.equal((await chamar(FUNC, 'POST', '/api/eng/horas/decidir', { ids: [horaId], aprovar: true })).status, 403);
  assert.equal((await chamar(GERENTE, 'POST', '/api/eng/horas/decidir', { ids: [horaId], aprovar: false })).status, 400, 'recusar pede motivo');
  const ok = await chamar(GERENTE, 'POST', '/api/eng/horas/decidir', { ids: [horaId], aprovar: true });
  assert.equal(ok.status, 200, JSON.stringify(ok.corpo));
  const minhas = (await chamar(FUNC, 'GET', `/api/eng/horas?mes=${hoje.slice(0, 7)}`)).corpo.horas;
  assert.equal(minhas[0].estado, 'APROVADA');
  // Aprovada não muda nem sai.
  assert.equal((await chamar(FUNC, 'DELETE', `/api/eng/horas/${horaId}`)).status, 400);
  // Tarefa com horas não é excluída.
  assert.equal((await chamar(GERENTE, 'DELETE', `/api/eng/tarefas/${tarefas.a}`)).status, 400);
});

let funcId;
test('RH: só o grupo RH cadastra; salário fica só com o RH; valor da hora = salário ÷ 220', async () => {
  funcId = await idDe(FUNC);
  assert.equal((await chamar(FUNC, 'GET', '/api/rh/funcionarios')).status, 403);
  assert.equal((await chamar(FUNC, 'POST', '/api/rh/funcionarios', { usuario_id: funcId })).status, 403);
  // Cargo vem da Estrutura organizacional (o ADM cadastra); o departamento é um centro de custo marcado pelo ADM.
  // O Gestor e o Diretor da pessoa são o Gerente e a Diretora do LAVA.
  assert.equal((await chamar(ADM, 'POST', '/api/rh/estrutura', { tipo: 'CARGO', nome: 'Técnica' })).status, 201);
  await (await obterBanco()).query('update centros_custo set departamento = true where id = $1', [lava.id]);
  const r = await chamar(RH, 'POST', '/api/rh/funcionarios', {
    usuario_id: funcId, matricula: '007', cargo: 'Técnica', vinculo: 'CLT', admissao: '2024-01-02', efetivacao: '2024-01-02',
    centro_id: lava.id, salario: 4400,
  });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  const det = (await chamar(RH, 'GET', `/api/rh/funcionarios/${funcId}`)).corpo;
  assert.deepEqual([det.funcionario.gestor_id, det.funcionario.diretor_id], [await idDe(GERENTE), await idDe(DIRETORA)]);
  assert.equal(Number(det.salarios[0].valor_hora), 20);
  assert.equal(det.jornadas.length, 1);
  // O Gerente vê o custo de HH do projeto (4 h × R$ 20), sem ver o salário.
  const c = (await chamar(GERENTE, 'GET', `/api/eng/projetos/${lava.id}`)).corpo;
  assert.equal(Number(c.resumo.custo), 80);
  assert.equal((await chamar(GERENTE, 'GET', `/api/rh/funcionarios/${funcId}`)).status, 403);
  // Quem é do RH não cadastra o próprio salário.
  const rhId = await idDe(RH);
  await chamar(RH, 'POST', '/api/rh/funcionarios', { usuario_id: rhId, salario: 3000 });
  assert.equal((await chamar(RH, 'POST', `/api/rh/funcionarios/${rhId}/salarios`, { salario: 9000, inicio: hojeISO() })).status, 403);
});

let diaPonto;
test('RH: batidas do PontoFácil (liga pelo e-mail), banco de horas com hora extra; a pessoa vê o seu e não altera', async () => {
  const feriados = new Set([
    ...(await chamar(RH, 'GET', `/api/feriados?ano=${hojeISO().slice(0, 4)}`)).corpo.feriados.filter((f) => f.conta).map((f) => f.data),
    ...(await chamar(RH, 'GET', `/api/feriados?ano=${Number(hojeISO().slice(0, 4)) - 1}`)).corpo.feriados.filter((f) => f.conta).map((f) => f.data),
  ]);
  diaPonto = somar(hojeISO(), -1);
  while ([0, 6].includes(semana(diaPonto)) || feriados.has(diaPonto)) diaPonto = somar(diaPonto, -1);
  const det = (await chamar(RH, 'GET', `/api/rh/funcionarios/${funcId}`)).corpo.funcionario;
  assert.equal((await chamar(RH, 'PUT', `/api/rh/funcionarios/${funcId}`, { ...det, banco_inicio: diaPonto, versao: det.versao })).status, 200);
  // No totem: 08:00–12:00 e 13:00–19:00 (horário de Brasília; o PontoFácil guarda em UTC).
  const utc = (hora) => new Date(`${diaPonto}T${hora}:00-03:00`).toISOString();
  [['08:00', 'Entrada'], ['12:00', 'Saída'], ['13:00', 'Entrada'], ['19:00', 'Saída']].forEach(([hora, type], k) => {
    ponto.batidas.push({ id: 100 + k, employee_id: 501, type, timestamp: utc(hora), notes: 'Via Leitor QR', created_at: utc(hora) });
  });
  // O lançamento à mão saiu do sistema.
  assert.equal((await chamar(RH, 'PUT', '/api/rh/ponto', { usuario_id: funcId, data: diaPonto, marcacoes: [] })).status, 404);
  // Só o RH atualiza; a pessoa é ligada sozinha pelo mesmo e-mail.
  assert.equal((await chamar(FUNC, 'POST', '/api/rh/ponto/sincronizar')).status, 403);
  const s = await chamar(RH, 'POST', '/api/rh/ponto/sincronizar');
  assert.equal(s.status, 200, JSON.stringify(s.corpo));
  assert.equal(s.corpo.batidas, 4);
  assert.equal(s.corpo.ligados, 1);
  const status = (await chamar(RH, 'GET', '/api/rh/ponto/status')).corpo;
  assert.equal(status.ligado, true);
  assert.equal(status.ok, true);
  assert.equal((await chamar(RH, 'GET', `/api/rh/funcionarios/${funcId}`)).corpo.funcionario.ponto_id, 501);
  const banco = (await chamar(FUNC, 'GET', `/api/rh/banco?mes=${diaPonto.slice(0, 7)}`)).corpo;
  const dia = banco.dias.find((d) => d.data === diaPonto);
  assert.deepEqual(dia.marcacoes.map((m) => m.hora), ['08:00', '12:00', '13:00', '19:00']);
  assert.equal(dia.trabalhado, 600);
  assert.equal(dia.previsto, 540);
  assert.equal(dia.saldo, 60);
  assert.equal(banco.papeis.altera, false);
  assert.equal(banco.papeis.pede_ajuste, true);
  assert.equal((await chamar(FUNC, 'GET', `/api/rh/banco?usuario_id=${await idDe(GERENTE)}`)).status, 403);
  // A semana pode atravessar o mês: o saldo e as mesmas batidas devem continuar corretos.
  const inicio = somar(diaPonto, -((semana(diaPonto) + 6) % 7));
  const semanal = await chamar(FUNC, 'GET', `/api/rh/banco?de=${inicio}&ate=${somar(inicio, 6)}`);
  assert.equal(semanal.status, 200);
  assert.equal(semanal.corpo.dias.length, 7);
  assert.equal(semanal.corpo.dias.find((d) => d.data === diaPonto).trabalhado, 600);
  assert.equal(semanal.corpo.saldo, banco.saldo);
  const todos = await chamar(FUNC, 'GET', '/api/rh/banco?todos=1');
  assert.equal(todos.status, 200);
  assert.equal(todos.corpo.dias[0].data, diaPonto);
  assert.equal(todos.corpo.saldo, banco.saldo);
  assert.equal((await chamar(FUNC, 'GET', '/api/rh/banco?de=2026-02-30&ate=2026-03-01')).status, 400);
  assert.equal((await chamar(FUNC, 'GET', '/api/rh/banco?de=2026-03-02&ate=2026-03-01')).status, 400);
  assert.equal((await chamar(FUNC, 'GET', `/api/rh/banco?todos=1&usuario_id=${await idDe(GERENTE)}`)).status, 403);
});

test('Ponto: a pessoa pede o ajuste no Meu RH, o RH aprova e o sistema grava no PontoFácil com o motivo', async () => {
  // Pede para corrigir a entrada das 08:00 para 07:30.
  const pedido = await chamar(FUNC, 'POST', '/api/rh/ajustes-ponto', { acao: 'ALTERAR', batida_id: 100, hora: '07:30', tipo: 'ENTRADA', motivo: 'Cheguei 07:30, o totem estava sem internet',confirmar_avisos:true });
  assert.equal(pedido.status, 201, JSON.stringify(pedido.corpo));
  assert.equal((await chamar(FUNC, 'POST', '/api/rh/ajustes-ponto', { acao: 'ALTERAR', batida_id: 100, hora: '07:40', tipo: 'ENTRADA', motivo: 'Pedido repetido' })).status, 409);
  assert.equal((await chamar(FUNC, 'POST', '/api/rh/ajustes-ponto', { acao: 'EXCLUIR', batida_id: 999, motivo: 'Batida de outra pessoa' })).status, 400);
  assert.ok((await chamar(RH, 'GET', '/api/painel')).corpo.pendencias.rh_aprovar >= 1);
  const lista = (await chamar(RH, 'GET', '/api/rh/ajustes-ponto?escopo=aprovar')).corpo;
  const a = lista.find((x) => x.id === pedido.corpo.id);
  assert.equal(a.decide, true);
  assert.deepEqual(a.antes, { data: diaPonto, hora: '08:00', tipo: 'ENTRADA' });
  // Quem pediu não decide; o RH aprova e a correção vai para o PontoFácil.
  assert.equal((await chamar(FUNC, 'POST', `/api/rh/ajustes-ponto/${a.id}/decidir`, { aprovar: true, versao: a.versao })).status, 403);
  const antes = ponto.chamadas.length;
  const ok = await chamar(RH, 'POST', `/api/rh/ajustes-ponto/${a.id}/decidir`, { aprovar: true, versao: a.versao,confirmar_avisos:true });
  assert.equal(ok.status, 200, JSON.stringify(ok.corpo));
  assert.equal(ok.corpo.estado, 'APLICADO');
  const put = ponto.chamadas.slice(antes).find((c) => c.metodo === 'PUT');
  assert.equal(put.url, '/api/records/100');
  assert.equal(put.corpo.timestamp, `${diaPonto} 07:30:00`);
  assert.equal(put.corpo.type, 'Entrada');
  assert.match(put.corpo.notes, /totem estava sem internet \| Ajuste pedido por .+ e aprovado no Compras por/);
  let banco = (await chamar(FUNC, 'GET', `/api/rh/banco?mes=${diaPonto.slice(0, 7)}`)).corpo;
  assert.equal(banco.dias.find((d) => d.data === diaPonto).trabalhado, 630);
  assert.equal(banco.ajustes.find((x) => x.id === a.id).estado, 'APLICADO');
  // Incluir uma batida e o RH recusar: nada vai para o PontoFácil.
  const inc = await chamar(FUNC, 'POST', '/api/rh/ajustes-ponto', { itens:[{acao:'INCLUIR',data:diaPonto,hora:'20:00',tipo:'ENTRADA'},{acao:'INCLUIR',data:diaPonto,hora:'21:00',tipo:'SAIDA'}], motivo: 'Voltei para terminar o relatório',confirmar_avisos:true });
  assert.equal(inc.status, 201, JSON.stringify(inc.corpo));
  const v = (await chamar(RH, 'GET', '/api/rh/ajustes-ponto?escopo=aprovar')).corpo.find((x) => x.id === inc.corpo.id).versao;
  const n = ponto.chamadas.length;
  assert.equal((await chamar(RH, 'POST', `/api/rh/ajustes-ponto/${inc.corpo.id}/decidir`, { aprovar: false, versao: v })).status, 400, 'recusa pede motivo');
  assert.equal((await chamar(RH, 'POST', `/api/rh/ajustes-ponto/${inc.corpo.id}/decidir`, { aprovar: false, motivo: 'Sem autorização de hora extra', versao: v })).corpo.estado, 'RECUSADO');
  assert.equal(ponto.chamadas.length, n);
  // A próxima atualização mantém a correção (veio do próprio PontoFácil).
  assert.equal((await chamar(RH, 'POST', '/api/rh/ponto/sincronizar')).status, 200);
  banco = (await chamar(FUNC, 'GET', `/api/rh/banco?mes=${diaPonto.slice(0, 7)}`)).corpo;
  const dia = banco.dias.find((d) => d.data === diaPonto);
  assert.equal(dia.marcacoes[0].hora, '07:30');
  assert.equal(dia.marcacoes[0].manual, true);
  assert.equal(dia.saldo, 90);
});

test('RH: folga do banco passa por RH e Gestor e desconta na aprovação final; saldo insuficiente é recusado', async () => {
  let dia = somar(hojeISO(), 7);
  while ([0, 6].includes(semana(dia))) dia = somar(dia, 1);
  const livre = async () => { const e = (await chamar(FUNC, 'GET', '/api/rh/eu')).corpo; return e.saldo + e.futuros; };
  const saldo = await livre();
  const muito = await chamar(FUNC, 'POST', '/api/rh/pedidos', { tipo: 'FOLGA', inicio: dia, horas: 8 });
  assert.equal(muito.status, 400);
  assert.match(muito.corpo.erro, /Saldo do banco insuficiente/);
  assert.ok(saldo >= 30, `saldo ${saldo}`);
  const p = await chamar(FUNC, 'POST', '/api/rh/pedidos', { tipo: 'FOLGA', inicio: dia, horas: 0.5 });
  assert.equal(p.status, 201, JSON.stringify(p.corpo));
  assert.equal(p.corpo.estado, 'PENDENTE_RH');
  const versao = async () => (await chamar(FUNC, 'GET', '/api/rh/pedidos?escopo=meus')).corpo.find((x) => x.id === p.corpo.id).versao;
  assert.equal((await chamar(GERENTE, 'POST', `/api/rh/pedidos/${p.corpo.id}/decidir`, { aprovar: true, versao: await versao() })).status, 403, 'ainda é a vez do RH');
  assert.equal((await chamar(RH, 'POST', `/api/rh/pedidos/${p.corpo.id}/decidir`, { aprovar: true, versao: await versao() })).corpo.estado, 'PENDENTE_GESTOR');
  assert.equal((await chamar(GERENTE, 'GET', '/api/rh/pedidos?escopo=aprovar')).corpo.length, 1);
  assert.equal((await chamar(GERENTE, 'GET', '/api/painel')).corpo.pendencias.rh_aprovar, 1);
  assert.equal((await chamar(GERENTE, 'POST', `/api/rh/pedidos/${p.corpo.id}/decidir`, { aprovar: true, versao: await versao() })).corpo.estado, 'APROVADO');
  assert.equal(await livre(), saldo - 30);
  assert.equal((await chamar(FUNC, 'POST', '/api/rh/pedidos', { tipo: 'FOLGA', inicio: dia, horas: 0.5 })).status, 201, 'ainda há 30 min livres');
  // O RH cancela a folga aprovada: as horas voltam.
  assert.equal((await chamar(RH, 'POST', `/api/rh/pedidos/${p.corpo.id}/cancelar`, { motivo: 'Mudou a data' })).status, 200);
  assert.equal(await livre(), saldo);
});

test('RH: férias de 15 dias passam por RH, Gestor e Diretor; atestado pede comprovante', async () => {
  const ano = Number(hojeISO().slice(0, 4)) + 1;
  const p = await chamar(FUNC, 'POST', '/api/rh/pedidos', { tipo: 'FERIAS', inicio: `${ano}-03-02` });
  assert.equal(p.status, 201, JSON.stringify(p.corpo));
  const pedido = async () => (await chamar(FUNC, 'GET', '/api/rh/pedidos?escopo=meus')).corpo.find((x) => x.id === p.corpo.id);
  assert.equal((await pedido()).fim, `${ano}-03-16`);
  for (const [quem, esperado] of [[RH, 'PENDENTE_GESTOR'], [GERENTE, 'PENDENTE_DIRETOR'], [DIRETORA, 'APROVADO']]) {
    const r = await chamar(quem, 'POST', `/api/rh/pedidos/${p.corpo.id}/decidir`, { aprovar: true, versao: (await pedido()).versao });
    assert.equal(r.corpo.estado, esperado, JSON.stringify(r.corpo));
  }
  assert.equal((await chamar(FUNC, 'POST', '/api/rh/pedidos', { tipo: 'FERIAS', inicio: `${ano}-12-25` })).status, 400, 'passa de 31/12');
  assert.equal((await chamar(FUNC, 'POST', '/api/rh/pedidos', { tipo: 'ATESTADO', inicio: hojeISO() })).status, 400, 'sem comprovante');
});

test('Folha do mês: o RH gera; aprovam o Gerente e depois o Diretor do centro marcado pelo ADM; o Financeiro recebe os salários', async () => {
  const mes = hojeISO().slice(0, 7);
  const db = await obterBanco();
  // O ADM marca o centro que aprova a folha (ADM › Centros de custo): o LAVA (Gerente e Diretora de teste).
  await db.query('update centros_custo set aprova_folha = false where aprova_folha');
  await db.query('update centros_custo set aprova_folha = true where id = $1', [lava.id]);
  const previa = (await chamar(RH, 'GET', `/api/rh/folhas/previa?mes=${mes}`)).corpo;
  assert.deepEqual([previa.aprovadores.gerente_id, previa.aprovadores.diretor_id], [await idDe(GERENTE), await idDe(DIRETORA)], JSON.stringify(previa.aprovadores));
  const g = await chamar(RH, 'POST', '/api/rh/folhas', { mes });
  assert.equal(g.status, 201, JSON.stringify(g.corpo));
  assert.equal((await chamar(RH, 'POST', '/api/rh/folhas', { mes })).status, 409, 'uma folha por mês');
  const decidir = `/api/rh/folhas/${g.corpo.id}/decidir`;
  assert.equal((await chamar(RH, 'POST', decidir, { aprovar: true })).status, 403, 'quem gera não aprova');
  assert.equal((await chamar(DIRETORA, 'POST', decidir, { aprovar: true })).status, 403, 'a Diretora espera o Gerente');
  assert.equal((await chamar(GERENTE, 'GET', '/api/painel')).corpo.pendencias.folha_aprovar, 1);
  const g1 = await chamar(GERENTE, 'POST', decidir, { aprovar: true });
  assert.equal(g1.status, 200, JSON.stringify(g1.corpo));
  assert.equal((await db.query('select estado from rh_folhas where id = $1', [g.corpo.id])).rows[0].estado, 'AGUARDANDO_DIRETOR');
  assert.equal((await chamar(GERENTE, 'POST', decidir, { aprovar: true })).status, 403, 'o Gerente não aprova as duas etapas');
  assert.equal((await chamar(DIRETORA, 'GET', '/api/painel')).corpo.pendencias.folha_aprovar, 1);
  const ok = await chamar(DIRETORA, 'POST', decidir, { aprovar: true });
  assert.equal(ok.status, 200, JSON.stringify(ok.corpo));
  const titulos = (await db.query(`select valor, descricao, vencimento::text as vencimento from fin_titulos where origem = 'FOLHA' and origem_id = $1 order by valor`, [g.corpo.id])).rows;
  assert.deepEqual(titulos.map((t) => Number(t.valor)), [3000, 4400]);
  assert.ok(titulos.every((t) => t.vencimento > `${mes}-31`.slice(0, 10) || t.vencimento.slice(0, 7) > mes));
});

test('HH no Financeiro: fecha o mês por projeto (D custo do projeto, C redutora) e reabre com estorno', async () => {
  const mes = hojeISO().slice(0, 7);
  assert.equal((await chamar(FUNC, 'GET', `/api/fin/hh?mes=${mes}`)).status, 403);
  const previa = (await chamar(FIN, 'GET', `/api/fin/hh?mes=${mes}`)).corpo;
  const linha = previa.linhas.find((l) => l.centro_id === lava.id);
  assert.equal(Number(linha.valor), 80);
  const f = await chamar(FIN, 'POST', '/api/fin/hh/fechar', { mes });
  assert.equal(f.status, 200, JSON.stringify(f.corpo));
  // Mês fechado: não entra hora nova nesse projeto e mês.
  const nova = await chamar(FUNC, 'POST', '/api/eng/horas', { tarefa_id: tarefas.a, data: hojeISO(), horas: 1 });
  assert.equal(nova.status, 400);
  assert.match(nova.corpo.erro, /já foi fechado/);
  const fech = (await chamar(FIN, 'GET', `/api/fin/hh?mes=${mes}`)).corpo.fechamentos.find((x) => x.centro_id === lava.id);
  assert.equal(Number(fech.valor), 80);
  assert.equal((await chamar(FIN, 'POST', `/api/fin/hh/${fech.id}/estornar`, { motivo: 'Hora lançada no projeto errado' })).status, 200);
  assert.equal((await chamar(FUNC, 'POST', '/api/eng/horas', { tarefa_id: tarefas.a, data: hojeISO(), horas: 1 })).status, 201);
});

test('RH registra diretamente, demais perfis aguardam aprovação e ninguém registra por outro sem RH', async () => {
  const db=await obterBanco(), uid=await idDe(FUNC), rhId=await idDe(RH);
  const dataDireta=somar(diaPonto,-1),dataFila=somar(diaPonto,-2);
  const dados={usuario_id:uid,itens:[{acao:'INCLUIR',data:dataDireta,hora:'18:00',tipo:'ENTRADA'},{acao:'INCLUIR',data:dataDireta,hora:'19:00',tipo:'SAIDA'}],motivo:'Registro de teste pela equipe do RH',confirmar_avisos:true};
  const antesDaFila=ponto.chamadas.length;
  const fila=(await chamar(FUNC,'POST','/api/rh/ajustes-ponto',{...dados,itens:dados.itens.map(i=>({...i,data:dataFila}))}));
  assert.equal(fila.status,201,JSON.stringify(fila.corpo));assert.equal(fila.corpo.estado,'PENDENTE');
  assert.equal(ponto.chamadas.length,antesDaFila,'pedido de quem não é RH não grava no PontoFácil');
  assert.equal((await chamar(GERENTE,'POST','/api/rh/ajustes-ponto',dados)).status,403);
  const opId=crypto.randomUUID();
  const incluir=()=>fetch(base+'/api/rh/ajustes-ponto',{method:'POST',headers:{Cookie:`dev_email=${RH}`,'Content-Type':'application/json','X-Request-Id':opId},body:JSON.stringify(dados)});
  const n=ponto.chamadas.filter(c=>c.metodo==='POST').length;
  let r=await incluir();assert.equal(r.status,201);const aplicado=await r.json();assert.equal(aplicado.estado,'APLICADO');
  r=await incluir();assert.equal(r.status,201);assert.deepEqual(await r.json(),aplicado);
  assert.equal(ponto.chamadas.filter(c=>c.metodo==='POST').length,n+2,'reenvio não duplica o par de batidas externas');
  const a=(await db.query('select estado,decidido_por from rh_ajustes_ponto where id=$1',[aplicado.id])).rows[0];
  assert.equal(a.estado,'APLICADO');assert.equal(a.decidido_por,rhId);
  const idBatida=ponto.batidas.at(-2).id,idSaida=ponto.batidas.at(-1).id;
  const corrigir=await chamar(RH,'POST','/api/rh/ajustes-ponto',{...dados,itens:[{acao:'ALTERAR',batida_id:idBatida,hora:'18:30',tipo:'ENTRADA'}]});
  assert.equal(corrigir.status,201,JSON.stringify(corrigir.corpo));assert.equal(corrigir.corpo.estado,'APLICADO');
  assert.equal((await db.query('select hora from rh_batidas where id=$1',[idBatida])).rows[0].hora,'18:30');
  const excluir=await chamar(ADM,'POST','/api/rh/ajustes-ponto',{...dados,itens:[{acao:'EXCLUIR',batida_id:idBatida},{acao:'EXCLUIR',batida_id:idSaida}]});
  assert.equal(excluir.status,201,JSON.stringify(excluir.corpo));assert.equal(excluir.corpo.estado,'APLICADO');
  assert.equal((await db.query('select id from rh_batidas where id=$1',[idBatida])).rows.length,0);
  // O pedido do funcionário continua pendente: o registro do RH não decide o pedido dele.
  assert.equal((await db.query('select estado from rh_ajustes_ponto where id=$1',[fila.corpo.id])).rows[0].estado,'PENDENTE');
});
