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
  await db.query(`update usuarios set grupos = array_append(grupos, 'RH') where email = $1`, [RH]);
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
  // O ADM marca o sábado como folga da empresa: a tarefa passa para segunda.
  const f = await chamar(ADM, 'POST', '/api/feriados', { data: fimComSabado, nome: 'Folga de teste', abrangencia: 'EMPRESA' });
  assert.equal(f.status, 201, JSON.stringify(f.corpo));
  t = (await chamar(GERENTE, 'GET', `/api/eng/projetos/${lava.id}`)).corpo.tarefas.find((x) => x.id === tarefas.a);
  assert.equal(t.fim, somar(fimComSabado, 2));
  // Só o ADM mexe nos feriados; desligar ("não conta") devolve o dia.
  assert.equal((await chamar(GERENTE, 'POST', '/api/feriados', { data: fimComSabado, nome: 'X' })).status, 403);
  const ano = fimComSabado.slice(0, 4);
  const lista = (await chamar(GERENTE, 'GET', `/api/feriados?ano=${ano}`)).corpo.feriados;
  assert.ok(lista.some((x) => x.nome.includes('Natal') && x.padrao));
  const meu = lista.find((x) => x.id === f.corpo.id);
  assert.equal((await chamar(ADM, 'PUT', `/api/feriados/${meu.id}`, { ...meu, conta: false })).status, 200);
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
  const gerenteId = await idDe(GERENTE);
  const diretoraId = await idDe(DIRETORA);
  assert.equal((await chamar(FUNC, 'GET', '/api/rh/funcionarios')).status, 403);
  assert.equal((await chamar(FUNC, 'POST', '/api/rh/funcionarios', { usuario_id: funcId })).status, 403);
  const r = await chamar(RH, 'POST', '/api/rh/funcionarios', {
    usuario_id: funcId, matricula: '007', cargo: 'Técnica', vinculo: 'CLT', admissao: '2024-01-02',
    gestor_id: gerenteId, diretor_id: diretoraId, salario: 4400,
  });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  const det = (await chamar(RH, 'GET', `/api/rh/funcionarios/${funcId}`)).corpo;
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
test('RH: ponto lançado pelo RH, banco de horas com hora extra; a pessoa vê o seu e não altera', async () => {
  const feriados = new Set([
    ...(await chamar(RH, 'GET', `/api/feriados?ano=${hojeISO().slice(0, 4)}`)).corpo.feriados.filter((f) => f.conta).map((f) => f.data),
    ...(await chamar(RH, 'GET', `/api/feriados?ano=${Number(hojeISO().slice(0, 4)) - 1}`)).corpo.feriados.filter((f) => f.conta).map((f) => f.data),
  ]);
  diaPonto = somar(hojeISO(), -1);
  while ([0, 6].includes(semana(diaPonto)) || feriados.has(diaPonto)) diaPonto = somar(diaPonto, -1);
  const det = (await chamar(RH, 'GET', `/api/rh/funcionarios/${funcId}`)).corpo.funcionario;
  assert.equal((await chamar(RH, 'PUT', `/api/rh/funcionarios/${funcId}`, { ...det, gestor_id: det.gestor_id, banco_inicio: diaPonto, versao: det.versao })).status, 200);
  const marcacoes = [{ hora: '08:00', tipo: 'ENTRADA' }, { hora: '12:00', tipo: 'SAIDA' }, { hora: '13:00', tipo: 'ENTRADA' }, { hora: '19:00', tipo: 'SAIDA' }];
  assert.equal((await chamar(FUNC, 'PUT', '/api/rh/ponto', { usuario_id: funcId, data: diaPonto, marcacoes })).status, 403);
  const r = await chamar(RH, 'PUT', '/api/rh/ponto', { usuario_id: funcId, data: diaPonto, marcacoes });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  const banco = (await chamar(FUNC, 'GET', `/api/rh/banco?mes=${diaPonto.slice(0, 7)}`)).corpo;
  const dia = banco.dias.find((d) => d.data === diaPonto);
  assert.equal(dia.trabalhado, 600);
  assert.equal(dia.previsto, 540);
  assert.equal(dia.saldo, 60);
  assert.equal(banco.papeis.altera, false);
  assert.equal((await chamar(FUNC, 'GET', `/api/rh/banco?usuario_id=${await idDe(GERENTE)}`)).status, 403);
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

test('Folha do mês: o RH gera, o Diretor escolhido aprova e o Financeiro recebe os salários em Contas a pagar', async () => {
  const mes = hojeISO().slice(0, 7);
  const diretoraId = await idDe(DIRETORA);
  assert.equal((await chamar(RH, 'PUT', '/api/rh/config', { aprovador_folha_id: diretoraId })).status, 200);
  const g = await chamar(RH, 'POST', '/api/rh/folhas', { mes });
  assert.equal(g.status, 201, JSON.stringify(g.corpo));
  assert.equal((await chamar(RH, 'POST', '/api/rh/folhas', { mes })).status, 409, 'uma folha por mês');
  assert.equal((await chamar(RH, 'POST', `/api/rh/folhas/${g.corpo.id}/decidir`, { aprovar: true })).status, 403, 'quem gera não aprova');
  assert.equal((await chamar(DIRETORA, 'GET', '/api/painel')).corpo.pendencias.folha_aprovar, 1);
  const ok = await chamar(DIRETORA, 'POST', `/api/rh/folhas/${g.corpo.id}/decidir`, { aprovar: true });
  assert.equal(ok.status, 200, JSON.stringify(ok.corpo));
  const db = await obterBanco();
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
