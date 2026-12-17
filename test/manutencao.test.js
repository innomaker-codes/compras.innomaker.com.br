// Módulo Manutenção (docs/manutencao.md): solicitação por qualquer funcionário, triagem do gestor
// (grupo Grupo_Manutencao do login), técnico, registros, peças (estoque e compra), finalização,
// pai e componentes, bloqueio de empréstimo LAVA, preventivas automáticas, calendário,
// indicadores e FAQ. Roda num banco em memória.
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
const { abrirPreventivas } = await import('../src/lib/rotinas.js');
const { pecaEntregue } = await import('../src/lib/manutencao.js');

const P = {
  adm: 'rebecacarvalho.innomaker@gmail.com',
  gestor: 'gerente.teste@innomaker.test', // Gerente do centro Manutenção no banco de teste
  diretora: 'diretora.teste@innomaker.test',
  tec: 'tecnico.teste@innomaker.test',
  sol: 'solicitante.teste@innomaker.test',
  est: 'estoque.teste@innomaker.test',
  sup: 'suprimentos.teste@innomaker.test',
};
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex').toString('base64');
let base;
let servidor;
const ctx = {};

before(async () => {
  await semear();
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
const om = async (quem = P.gestor) => ok(await chamar(quem, 'GET', `/api/manutencao/oms/${ctx.om.id}`));

test('papéis: gestão vem do grupo do login; qualquer funcionário pode atender como técnico', async () => {
  const g = ok(await chamar(P.gestor, 'GET', '/api/manutencao/papel'));
  assert.equal(g.gestor, true);
  assert.ok(g.tecnicos.some((t) => t.nome === 'Técnico de Manutenção'));
  const t = ok(await chamar(P.tec, 'GET', '/api/manutencao/papel'));
  assert.equal(t.tecnico, true); assert.equal(t.gestor, false); assert.equal(t.ve_tudo, false);
  const s = ok(await chamar(P.sol, 'GET', '/api/manutencao/papel'));
  assert.equal(s.tecnico, true);
  assert.equal(s.ve_tudo, false);
  assert.equal((await chamar(P.sol, 'GET', '/api/manutencao/oms?escopo=todas')).status, 403);
  assert.equal((await chamar(P.sol, 'GET', '/api/manutencao/planos')).status, 403);
  // O menu sabe dos papéis.
  assert.equal(ok(await chamar(P.tec, 'GET', '/api/painel')).papeis.manutencao.tecnico, true);
});

test('equipamentos: drone com baterias (filhos que impedem o uso); ficha aberta a qualquer pessoa', async () => {
  const lista = ok(await chamar(P.sol, 'GET', '/api/manutencao/equipamentos'));
  ctx.drone = lista.find((e) => e.nome === 'Drone de inspeção');
  ctx.baterias = lista.filter((e) => e.nome === 'Bateria do drone');
  assert.ok(ctx.drone && ctx.baterias.length === 2);
  assert.equal(ctx.drone.filhos, 2);
  assert.equal(ctx.drone.bloqueio, null);
  const ficha = ok(await chamar(P.sol, 'GET', `/api/manutencao/equipamentos/${ctx.drone.id}`));
  assert.equal(ficha.filhos.length, 2);
  assert.equal(ficha.planos.length, 1);
  assert.equal(ficha.pode_editar, false);
  // Só gestor ou Estoque ligam componentes; o principal não pode virar filho do próprio filho.
  const bat = ctx.baterias[0];
  const e = ok(await chamar(P.est, 'GET', `/api/estoque/${ctx.drone.id}`));
  assert.equal((await chamar(P.sol, 'PUT', `/api/manutencao/equipamentos/${ctx.drone.id}`, { pai_id: bat.id, versao: e.versao, motivo: 'teste' })).status, 403);
  assert.equal((await chamar(P.est, 'PUT', `/api/manutencao/equipamentos/${ctx.drone.id}`, { pai_id: bat.id, versao: e.versao, motivo: 'teste' })).status, 400);
});

test('qualquer funcionário solicita; o equipamento muda de situação e o gestor é avisado', async () => {
  const bat = ctx.baterias[0];
  const foto = ok(await chamar(P.sol, 'POST', '/api/documentos', { tipo: 'FOTO', nome: 'bateria.png', conteudo: PNG }), 201);
  assert.equal((await chamar(P.sol, 'POST', '/api/manutencao/oms', { estoque_id: bat.id, tipo: 'CORRETIVA_PROGRAMADA', prioridade: 'ALTA', identificacao: 'USO', situacao_informada: 'INOPERANTE' })).status, 400);
  ctx.om = ok(await chamar(P.sol, 'POST', '/api/manutencao/oms', {
    estoque_id: bat.id, tipo: 'CORRETIVA_EMERGENCIAL', prioridade: 'ALTA', identificacao: 'USO', situacao_informada: 'INOPERANTE',
    descricao: 'A bateria não segura carga: o drone desliga em 2 minutos.', pecas_sugeridas: 'Células 18650', anexos: [foto.id],
  }), 201);
  assert.match(ctx.om.codigo, /^OM-\d{4}$/);
  assert.equal(ctx.om.estado, 'EM_ANALISE');
  // Bateria inoperante: o drone fica indisponível, com o motivo.
  const drone = ok(await chamar(P.sol, 'GET', `/api/manutencao/equipamentos/${ctx.drone.id}`));
  assert.match(drone.bloqueio, /Componente Bateria do drone .* inoperante/);
  const avisos = ok(await chamar(P.gestor, 'GET', '/api/notificacoes'));
  assert.ok(avisos.some((a) => a.titulo.includes('EMERGENCIAL') && a.titulo.includes(ctx.om.codigo)));
  assert.equal(ok(await chamar(P.gestor, 'GET', '/api/painel')).pendencias.om_triagem, 1);
  // Quem pediu vê a sua; outra pessoa sem papel não vê.
  assert.equal((await om(P.sol)).anexos.length, 1);
  assert.equal((await chamar(P.sup, 'GET', `/api/manutencao/oms/${ctx.om.id}`)).status, 403);
});

test('triagem: só o gestor escolhe o técnico; o técnico inicia, registra e finaliza', async () => {
  let o = await om();
  const tec = ok(await chamar(P.gestor, 'GET', '/api/manutencao/papel')).tecnicos.find((t) => t.nome === 'Técnico de Manutenção');
  assert.equal((await chamar(P.tec, 'POST', `/api/manutencao/oms/${o.id}/triagem`, { tecnico_id: tec.id, versao: o.versao })).status, 403);
  assert.equal((await chamar(P.gestor, 'POST', `/api/manutencao/oms/${o.id}/triagem`, { tecnico_id: 999999, versao: o.versao })).status, 400);
  ok(await chamar(P.gestor, 'POST', `/api/manutencao/oms/${o.id}/triagem`, { tecnico_id: tec.id, prioridade: 'CRITICA', versao: o.versao, comentario: 'Prioridade máxima' }));
  o = await om(P.tec);
  assert.equal(o.estado, 'EM_ANDAMENTO'); assert.equal(o.prioridade, 'CRITICA');
  assert.equal(o.pode.registrar, false); assert.equal(o.pode.caminho, true); assert.equal(o.pode.triagem, false);
  assert.ok(ok(await chamar(P.tec, 'GET', '/api/notificacoes')).some((a) => a.titulo.includes('distribuída para você')));
  // Finalizar sem registro não dá.
  assert.equal((await chamar(P.tec, 'POST', `/api/manutencao/oms/${o.id}/finalizar`, { situacao_final: 'OPERACIONAL', versao: o.versao })).status, 400);
  // Diagnóstico: resolve sem comprar (por enquanto).
  ok(await chamar(P.tec, 'POST', `/api/manutencao/oms/${o.id}/caminho`, { caminho: 'INTERNO', diagnostico: 'Célula estufada; vou abrir a bateria.', versao: o.versao }));
  // Registro do serviço: inicia a OM (equipamento Em manutenção) e calcula as horas.
  assert.equal((await chamar(P.sol, 'POST', `/api/manutencao/oms/${o.id}/registros`, { servico: 'x' })).status, 403);
  const r = ok(await chamar(P.tec, 'POST', `/api/manutencao/oms/${o.id}/registros`, {
    data: '2026-11-30', inicio: '09:00', fim: '10:30', causa: 'Célula estufada', servico: 'Diagnóstico e desmontagem', auxiliares: 'Ana',
  }), 201);
  assert.equal(Number(r.horas), 1.5);
  const bat = ok(await chamar(P.sol, 'GET', `/api/manutencao/equipamentos/${ctx.baterias[0].id}`));
  assert.equal(bat.situacao, 'EM_MANUTENCAO');
});

test('peças: do estoque (baixa no centro Manutenção) e compra ligada à OM (Aguardando peça até entregar)', async () => {
  let o = await om(P.tec);
  // Peça do estoque: cabo de rede (consumível do banco de teste).
  const cabo = ok(await chamar(P.est, 'GET', '/api/estoque')).find((e) => e.nome === 'Cabo de Rede CAT6');
  ok(await chamar(P.tec, 'POST', `/api/manutencao/oms/${o.id}/pecas-estoque`, { estoque_id: cabo.id, quantidade: 2 }), 201);
  o = await om(P.tec);
  assert.equal(o.pecas_estoque.length, 1);
  assert.ok(o.custo > 6); // 2 m × R$ 3,20
  // Compra: só no centro Manutenção e só por quem executa a OM.
  const centros = ok(await chamar(P.tec, 'GET', '/api/solicitacao/centros'));
  const manut = centros.find((c) => c.nome === 'Manutenção');
  const outro = centros.find((c) => c.nome === 'Operação');
  const item = { nome: 'Células 18650', descricao: 'Para a bateria do drone', categoria: 'Eletrônica', quantidade: 6, unidade: 'un', data_desejada: '2030-01-10', prioridade: 'ALTA' };
  assert.equal((await chamar(P.tec, 'POST', '/api/pedidos', { centro_id: outro.id, manutencao_id: o.id, itens: [item] })).status, 400);
  assert.equal((await chamar(P.sol, 'POST', '/api/pedidos', { centro_id: manut.id, manutencao_id: o.id, itens: [item] })).status, 403);
  const ped = ok(await chamar(P.tec, 'POST', '/api/pedidos', { centro_id: manut.id, manutencao_id: o.id, itens: [item] }), 201);
  assert.equal(ped.manutencao_id, o.id);
  // Passa pelo gestor (Gerente do centro Manutenção) como qualquer compra de área.
  assert.equal(ped.itens[0].estado, 'AGUARDANDO_NECESSIDADE');
  o = await om(P.tec);
  assert.equal(o.estado, 'AGUARDANDO_PECA');
  assert.equal(o.caminho, 'COMPRA');
  assert.ok(o.decisoes.some((d) => d.etapa === 'CAMINHO' && d.resultado === 'COMPRA'));
  assert.equal(o.pecas_compra.length, 1);
  // Peça resolvida (aqui: o item foi cancelado): a OM volta para Em andamento sozinha.
  const db = await obterBanco();
  await db.query(`update pedido_itens set estado = 'CANCELADO' where pedido_id = $1`, [ped.id]);
  const eventos = [];
  await db.tx(async (q) => pecaEntregue({
    q, user: { id: null }, auditar: async () => {}, avisar: (x) => eventos.push(x), notificar: async () => {},
  }, ped.id));
  assert.equal((await om(P.tec)).estado, 'EM_ANDAMENTO');
});

test('finalizar: situação final do equipamento, drone liberado e FAQ a partir da OM', async () => {
  let o = await om(P.tec);
  ok(await chamar(P.tec, 'POST', `/api/manutencao/oms/${o.id}/finalizar`, { situacao_final: 'OPERACIONAL', conclusao: 'Células trocadas e testadas.', versao: o.versao }));
  o = await om(P.sol);
  assert.equal(o.estado, 'FINALIZADA');
  assert.equal(o.pode.faq, false);
  const drone = ok(await chamar(P.sol, 'GET', `/api/manutencao/equipamentos/${ctx.drone.id}`));
  assert.equal(drone.bloqueio, null);
  assert.ok(ok(await chamar(P.sol, 'GET', '/api/notificacoes')).some((a) => a.titulo.includes('finalizada')));
  // FAQ: gestor e técnicos mantêm; qualquer pessoa consulta pelo equipamento.
  assert.equal((await chamar(P.sol, 'POST', '/api/faq', { estoque_id: ctx.baterias[0].id, problema: 'x', solucao: 'y' })).status, 403);
  const f = ok(await chamar(P.tec, 'POST', '/api/faq', {
    estoque_id: ctx.drone.id, problema: 'Drone desliga logo após decolar', causa: 'Bateria com célula estufada', solucao: 'Trocar as células da bateria', manutencao_id: o.id,
  }), 201);
  const daBateria = ok(await chamar(P.sol, 'GET', `/api/faq?estoque_id=${ctx.baterias[0].id}`));
  assert.ok(daBateria.some((x) => x.id === f.id)); // vale para os componentes do drone
  ok(await chamar(P.gestor, 'PUT', `/api/faq/${f.id}`, { versao: f.versao, ativo: false }));
  assert.ok(!ok(await chamar(P.sol, 'GET', '/api/faq')).some((x) => x.id === f.id));
});

test('cancelar: quem pediu só enquanto está em análise; o equipamento volta a como estava', async () => {
  const bat = ctx.baterias[1];
  const o = ok(await chamar(P.sol, 'POST', '/api/manutencao/oms', {
    estoque_id: bat.id, tipo: 'CORRETIVA_PROGRAMADA', prioridade: 'BAIXA', identificacao: 'INSPECAO', situacao_informada: 'RESTRICAO', descricao: 'Conector frouxo.',
  }), 201);
  assert.equal(ok(await chamar(P.sol, 'GET', `/api/manutencao/equipamentos/${bat.id}`)).situacao, 'RESTRICAO');
  assert.equal((await chamar(P.sol, 'POST', `/api/manutencao/oms/${o.id}/cancelar`, { versao: o.versao })).status, 400);
  ok(await chamar(P.sol, 'POST', `/api/manutencao/oms/${o.id}/cancelar`, { versao: o.versao, motivo: 'Era só reapertar' }));
  assert.equal(ok(await chamar(P.sol, 'GET', `/api/manutencao/equipamentos/${bat.id}`)).situacao, 'OPERACIONAL');
});

test('empréstimo LAVA: equipamento indisponível não sai; devolução com problema abre OM', async () => {
  const db = await obterBanco();
  await db.query('update estoque_itens set emprestavel_lava = true where id = any($1)', [[ctx.drone.id, ...ctx.baterias.map((b) => b.id)]]);
  // Bateria em manutenção: o drone fica bloqueado para empréstimo.
  await db.query(`update estoque_itens set situacao = 'EM_MANUTENCAO' where id = $1`, [ctx.baterias[0].id]);
  const cat = ok(await chamar(P.sol, 'GET', '/api/emprestimos-lava/catalogo'));
  assert.match(cat.itens.find((i) => i.id === ctx.drone.id).bloqueio_manutencao, /Componente/);
  const r = await chamar(P.sol, 'POST', '/api/emprestimos-lava', { prazo_horas: 24, itens: [{ estoque_id: ctx.drone.id, quantidade: 1 }] });
  assert.equal(r.status, 409);
  assert.match(r.corpo.erro, /indisponível para empréstimo/);
  await db.query(`update estoque_itens set situacao = 'OPERACIONAL' where id = $1`, [ctx.baterias[0].id]);
  const emp = ok(await chamar(P.sol, 'POST', '/api/emprestimos-lava', { prazo_horas: 24, itens: [{ estoque_id: ctx.drone.id, quantidade: 1 }] }), 201);
  const det = ok(await chamar(P.sol, 'GET', `/api/emprestimos-lava/${emp.id}`));
  ok(await chamar(P.sol, 'POST', `/api/emprestimos-lava/${emp.id}/devolucoes`, {
    versao: det.versao, itens: [{ item_id: det.itens[0].id, quantidade: 1, condicao: 'DANIFICADO', quantidade_problema: 1, descricao: 'Hélice quebrada' }],
  }), 201);
  const oms = ok(await chamar(P.gestor, 'GET', `/api/manutencao/oms?escopo=todas&estoque_id=${ctx.drone.id}`));
  const nova = oms.find((x) => x.origem === 'EMPRESTIMO');
  assert.ok(nova && nova.estado === 'EM_ANALISE');
  assert.equal(nova.equipamento_situacao, 'INOPERANTE');
  // Sem registro de manutenção LAVA antigo (o equipamento por unidade vai para a OM).
  assert.equal(Number((await db.query('select count(*) as n from emprestimo_lava_manutencoes')).rows[0].n), 0);
  ctx.omEmprestimo = nova;
});

test('preventivas: plano gera OM 7 dias antes, uma por plano; finalizar recalcula a próxima data', async () => {
  const db = await obterBanco();
  const plano = ok(await chamar(P.gestor, 'GET', '/api/manutencao/planos')).find((p) => p.estoque_id === ctx.drone.id);
  assert.equal(plano.status, 'EM_DIA');
  // Só o gestor cria e altera planos.
  assert.equal((await chamar(P.tec, 'POST', '/api/manutencao/planos', { estoque_id: ctx.drone.id, atividade: 'x', periodicidade: 1, unidade: 'DIAS', proxima: '2030-01-01' })).status, 403);
  const novo = ok(await chamar(P.gestor, 'POST', '/api/manutencao/planos', {
    estoque_id: ctx.baterias[1].id, atividade: 'Ciclo de carga completo', periodicidade: 2, unidade: 'SEMANAS', ultima: '2026-01-01',
  }), 201);
  assert.equal(novo.proxima, '2026-01-15');
  // Vence em 3 dias: a rotina abre a OM; rodar de novo não duplica.
  const em3 = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  await db.query('update manutencao_planos set proxima = $2 where id = $1', [plano.id, em3]);
  await abrirPreventivas();
  await abrirPreventivas();
  const abertas = (await db.query('select * from manutencoes where plano_id = any($1)', [[plano.id, novo.id]])).rows;
  assert.equal(abertas.filter((m) => m.plano_id === plano.id).length, 1);
  assert.equal(abertas.filter((m) => m.plano_id === novo.id).length, 1); // atrasado também abre
  const prev = abertas.find((m) => m.plano_id === plano.id);
  assert.equal(prev.tipo, 'PREVENTIVA');
  assert.ok((await db.query(`select 1 from notificacoes n join usuarios u on u.id = n.usuario_id where u.email = $1 and n.titulo like $2`, [P.gestor, `%${prev.codigo}%`])).rows[0]);
  // Triagem, registro e finalização: a próxima data vai para a data do serviço + 3 meses.
  const tec = ok(await chamar(P.gestor, 'GET', '/api/manutencao/papel')).tecnicos.find((t) => t.nome === 'Técnico de Manutenção');
  let o = ok(await chamar(P.gestor, 'GET', `/api/manutencao/oms/${prev.id}`));
  ok(await chamar(P.gestor, 'POST', `/api/manutencao/oms/${prev.id}/triagem`, { tecnico_id: tec.id, versao: o.versao }));
  o = ok(await chamar(P.tec, 'GET', `/api/manutencao/oms/${prev.id}`));
  ok(await chamar(P.tec, 'POST', `/api/manutencao/oms/${prev.id}/caminho`, { caminho: 'INTERNO', diagnostico: 'Preventiva de rotina.', versao: o.versao }));
  ok(await chamar(P.tec, 'POST', `/api/manutencao/oms/${prev.id}/registros`, { data: '2026-12-01', servico: 'Inspeção e calibração feitas' }), 201);
  o = ok(await chamar(P.tec, 'GET', `/api/manutencao/oms/${prev.id}`));
  const fim = ok(await chamar(P.tec, 'POST', `/api/manutencao/oms/${prev.id}/finalizar`, { situacao_final: 'OPERACIONAL', versao: o.versao }));
  assert.equal(fim.plano.proxima, '2027-03-01');
});

test('caminhos: terceiro contratado pela OM; recusa devolve a OM; serviço confirmado sem estoque', async () => {
  const db = await obterBanco();
  const tec = ok(await chamar(P.gestor, 'GET', '/api/manutencao/papel')).tecnicos.find((t) => t.nome === 'Técnico de Manutenção');
  const nova = ok(await chamar(P.sol, 'POST', '/api/manutencao/oms', {
    estoque_id: ctx.baterias[1].id, tipo: 'CORRETIVA_PROGRAMADA', prioridade: 'MEDIA', identificacao: 'FALHA', situacao_informada: 'RESTRICAO', descricao: 'Placa de controle queimada.',
  }), 201);
  let o = ok(await chamar(P.gestor, 'GET', `/api/manutencao/oms/${nova.id}`));
  ok(await chamar(P.gestor, 'POST', `/api/manutencao/oms/${nova.id}/triagem`, { tecnico_id: tec.id, versao: o.versao }));
  o = ok(await chamar(P.tec, 'GET', `/api/manutencao/oms/${nova.id}`));
  // Sem diagnóstico, não registra serviço; o primeiro diagnóstico precisa de texto; só quem executa escolhe.
  assert.equal(o.pode.registrar, false);
  assert.equal(o.pode.caminho, true);
  assert.equal((await chamar(P.tec, 'POST', `/api/manutencao/oms/${nova.id}/registros`, { servico: 'x' })).status, 400);
  assert.equal((await chamar(P.tec, 'POST', `/api/manutencao/oms/${nova.id}/caminho`, { caminho: 'TERCEIRO', versao: o.versao })).status, 400);
  assert.equal((await chamar(P.sol, 'POST', `/api/manutencao/oms/${nova.id}/caminho`, { caminho: 'TERCEIRO', diagnostico: 'x', versao: o.versao })).status, 403);
  ok(await chamar(P.tec, 'POST', `/api/manutencao/oms/${nova.id}/caminho`, { caminho: 'TERCEIRO', diagnostico: 'Placa queimada: só a assistência técnica conserta.', versao: o.versao }));
  o = ok(await chamar(P.tec, 'GET', `/api/manutencao/oms/${nova.id}`));
  assert.equal(o.caminho, 'TERCEIRO');
  assert.match(o.diagnostico, /assistência/);
  assert.equal(o.pode.comprar, true);
  assert.ok(o.decisoes.some((d) => d.etapa === 'CAMINHO' && d.resultado === 'TERCEIRO'));

  // Pedido de serviço pela OM: compra normal no centro Manutenção; a OM fica Aguardando terceiro.
  const manut = ok(await chamar(P.tec, 'GET', '/api/solicitacao/centros')).find((c) => c.nome === 'Manutenção');
  const servico = { nome: 'Reparo da placa de controle', descricao: 'Assistência técnica autorizada', categoria: 'Serviços', quantidade: 1, unidade: 'Serviço', data_desejada: '2030-01-10', prioridade: 'MEDIA' };
  let ped = ok(await chamar(P.tec, 'POST', '/api/pedidos', { centro_id: manut.id, manutencao_id: nova.id, itens: [servico] }), 201);
  assert.equal(ped.itens[0].estado, 'AGUARDANDO_NECESSIDADE');
  o = ok(await chamar(P.tec, 'GET', `/api/manutencao/oms/${nova.id}`));
  assert.equal(o.estado, 'AGUARDANDO_TERCEIRO');
  assert.equal(o.pecas_compra[0].servico, true);

  // O gestor recusa (não concorda): a OM volta para Em andamento e o técnico é avisado.
  const it = ped.itens[0];
  ok(await chamar(P.gestor, 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: it.id, resultado: 'RECUSADO', motivo: 'Acione primeiro a garantia do fabricante', versao: it.versao }] }));
  o = ok(await chamar(P.tec, 'GET', `/api/manutencao/oms/${nova.id}`));
  assert.equal(o.estado, 'EM_ANDAMENTO');
  assert.ok(o.decisoes.some((d) => d.etapa === 'COMPRA_ENCERRADA' && d.resultado === 'EM_ANDAMENTO'));
  assert.ok(ok(await chamar(P.tec, 'GET', '/api/notificacoes')).some((a) => a.titulo.includes(o.codigo) && a.titulo.includes('recusado')));

  // Trocar o caminho exige motivo e fica na linha do tempo.
  assert.equal((await chamar(P.tec, 'POST', `/api/manutencao/oms/${nova.id}/caminho`, { caminho: 'INTERNO', versao: o.versao })).status, 400);
  ok(await chamar(P.tec, 'POST', `/api/manutencao/oms/${nova.id}/caminho`, { caminho: 'INTERNO', motivo: 'Vou tentar trocar o fusível', versao: o.versao }));
  o = ok(await chamar(P.tec, 'GET', `/api/manutencao/oms/${nova.id}`));
  assert.equal(o.caminho, 'INTERNO');
  assert.equal(o.pode.comprar, false);
  ok(await chamar(P.tec, 'POST', `/api/manutencao/oms/${nova.id}/caminho`, { caminho: 'TERCEIRO', motivo: 'Não era o fusível; a garantia venceu', versao: o.versao }));
  assert.equal(ok(await chamar(P.tec, 'GET', `/api/manutencao/oms/${nova.id}`)).decisoes.filter((d) => d.etapa === 'CAMINHO').length, 3);

  // Novo pedido de serviço, aprovado e contratado (atalho no banco).
  ped = ok(await chamar(P.tec, 'POST', '/api/pedidos', { centro_id: manut.id, manutencao_id: nova.id, itens: [servico] }), 201);
  await db.query(`update pedido_itens set estado = 'APROVADO' where id = $1`, [ped.itens[0].id]);
  const co = (await db.query(
    `insert into compras (item_id, fornecedor_nome, quem_paga, quantidade, valor_total, forma_pagamento, data_compra)
     values ($1, 'Assistência Técnica XYZ', 'EMPRESA', 1, 850, 'PIX', current_date) returning *`, [ped.itens[0].id],
  )).rows[0];
  // Serviço não tem chegada nem inspeção.
  const chegada = await chamar(P.sup, 'POST', `/api/compras/${co.id}/recebimentos`, { quantidade: 1, precisa_inspecao: false });
  assert.equal(chegada.status, 400);
  assert.match(chegada.corpo.erro, /serviço/);
  // Quem confirma é o técnico da OM (ou o gestor), não quem pediu a manutenção.
  assert.equal((await chamar(P.sol, 'POST', `/api/compras/${co.id}/servico-prestado`, { descricao: 'x' })).status, 403);
  assert.equal((await chamar(P.tec, 'POST', `/api/compras/${co.id}/servico-prestado`, {})).status, 400);
  const estoqueAntes = Number((await db.query('select count(*) as n from estoque_itens')).rows[0].n);
  ok(await chamar(P.tec, 'POST', `/api/compras/${co.id}/servico-prestado`, { data: '2026-12-05', descricao: 'Placa trocada pela assistência', garantia: '90 dias' }), 201);
  assert.equal((await db.query('select situacao from compras where id = $1', [co.id])).rows[0].situacao, 'ENTREGUE');
  assert.equal(Number((await db.query('select count(*) as n from estoque_itens')).rows[0].n), estoqueAntes);
  assert.equal((await chamar(P.tec, 'POST', `/api/compras/${co.id}/servico-prestado`, { descricao: 'de novo' })).status, 400);
  o = ok(await chamar(P.tec, 'GET', `/api/manutencao/oms/${nova.id}`));
  assert.equal(o.estado, 'EM_ANDAMENTO');
  assert.ok(o.registros.some((r) => r.servico.includes('Serviço contratado') && r.referencia.includes('90 dias')));
  assert.ok(o.custo >= 850);
  ok(await chamar(P.tec, 'POST', `/api/manutencao/oms/${nova.id}/finalizar`, { situacao_final: 'OPERACIONAL', versao: o.versao }));
  assert.equal(ok(await chamar(P.tec, 'GET', `/api/manutencao/oms/${nova.id}`)).estado, 'FINALIZADA');
});

test('serviço fora da manutenção: quem pediu confirma; não entra no estoque', async () => {
  const db = await obterBanco();
  const centro = ok(await chamar(P.sol, 'GET', '/api/solicitacao/centros')).find((c) => c.tipo !== 'PROJETO' && c.nome !== 'Manutenção');
  const ped = ok(await chamar(P.sol, 'POST', '/api/pedidos', {
    centro_id: centro.id, itens: [{ nome: 'Dedetização', descricao: 'Sala de reuniões', categoria: 'Serviços', quantidade: 1, unidade: 'Serviço', data_desejada: '2030-01-10', prioridade: 'BAIXA' }],
  }), 201);
  await db.query(`update pedido_itens set estado = 'APROVADO' where id = $1`, [ped.itens[0].id]);
  const co = (await db.query(
    `insert into compras (item_id, fornecedor_nome, quem_paga, quantidade, valor_total, forma_pagamento, data_compra)
     values ($1, 'Dedetizadora', 'EMPRESA', 1, 300, 'BOLETO', current_date) returning *`, [ped.itens[0].id],
  )).rows[0];
  assert.equal((await chamar(P.tec, 'POST', `/api/compras/${co.id}/servico-prestado`, { descricao: 'x' })).status, 403);
  ok(await chamar(P.sol, 'POST', `/api/compras/${co.id}/servico-prestado`, { descricao: 'Feita em 05/12' }), 201);
  assert.equal((await db.query('select situacao from compras where id = $1', [co.id])).rows[0].situacao, 'ENTREGUE');
  assert.equal(Number((await db.query('select count(*) as n from estoque_itens e join inspecoes i on i.id = e.inspecao_id join recebimentos r on r.id = i.recebimento_id where r.compra_id = $1', [co.id])).rows[0].n), 0);
});

test('calendário, planos e indicadores só para a gestão; exportação para a equipe', async () => {
  const hoje = new Date().toISOString().slice(0, 7);
  // Calendário, planos e indicadores: só gestor, Diretor e ADM (o técnico não).
  assert.equal((await chamar(P.tec, 'GET', `/api/manutencao/calendario?mes=${hoje}`)).status, 403);
  assert.equal((await chamar(P.tec, 'GET', '/api/manutencao/planos')).status, 403);
  assert.equal((await chamar(P.tec, 'GET', '/api/manutencao/indicadores')).status, 403);
  const cal = ok(await chamar(P.gestor, 'GET', `/api/manutencao/calendario?mes=${hoje}`));
  assert.ok(Array.isArray(cal.eventos));
  assert.equal((await chamar(P.diretora, 'GET', '/api/manutencao/indicadores')).status, 403, 'ser Diretor do centro não concede gestão');
  const ind = ok(await chamar(P.gestor, 'GET', '/api/manutencao/indicadores'));
  assert.ok(ind.oms >= 2);
  assert.ok(ind.custo > 0);
  assert.ok(ind.equipamentos >= 3);
  assert.ok(ind.por_tipo.length > 0);
  assert.ok(ind.por_caminho.some((x) => x.caminho === 'TERCEIRO' && x.oms >= 1));
  assert.ok(ind.por_caminho.some((x) => x.caminho === 'COMPRA' && x.oms >= 1));
  assert.ok(ind.custo_terceiros >= 850);
  assert.ok(ind.terceiros_por_equipamento.length >= 1);
  const csv = await fetch(`${base}/api/manutencao/exportar`, { headers: { Cookie: `dev_email=${P.gestor}` } });
  assert.equal(csv.status, 200);
  assert.match(await csv.text(), /OM-0001/);
  assert.equal((await chamar(P.sol, 'GET', '/api/manutencao/indicadores')).status, 403);
  // Painel de ativos: consulta geral da gestão; técnico atende somente suas OMs.
  assert.equal((await chamar(P.tec, 'GET', '/api/manutencao/painel-ativos')).status, 403);
  const painel = ok(await chamar(P.gestor, 'GET', '/api/manutencao/painel-ativos'));
  const drone = painel.find((x) => x.id === ctx.drone.id);
  assert.ok(['EM_DIA', 'VENCE', 'ATRASADA', 'SEM'].includes(drone.preventiva_status));
  assert.equal(typeof drone.lava_em_posse, 'number');
  assert.ok(painel.some((x) => x.om_codigo && x.om_prioridade));
  assert.equal((await chamar(P.sol, 'GET', '/api/manutencao/painel-ativos')).status, 403);
  // Busca única encontra a OM.
  assert.ok(ok(await chamar(P.gestor, 'GET', '/api/busca?q=OM-0001')).some((x) => x.tipo === 'Manutenção'));
});

test('grupo Grupo_Manutencao dá gestão; funcionário comum mantém o atendimento das próprias OMs', async () => {
  const { config } = await import('../src/config.js');
  const { permissoesEfetivas } = await import('../src/lib/auth.js');
  assert.equal(config.grupos.manutencao, 'Grupo_Manutencao');
  assert.deepEqual(permissoesEfetivas({ grupos: [config.grupos.funcionarios, 'grupo_manutencao'], permissoes: [] }), ['solicitacao', 'minhas', 'manutencao']);
  assert.deepEqual(permissoesEfetivas({ grupos: [config.grupos.funcionarios], permissoes: [] }), ['solicitacao', 'minhas']);
});

test('funcionário fora do grupo atende a OM que recebeu: peças do estoque, finalizar e FAQ', async () => {
  const tecnicos = ok(await chamar(P.gestor, 'GET', '/api/manutencao/papel')).tecnicos;
  const sup = tecnicos.find((t) => t.nome === 'Suprimentos de Teste');
  assert.ok(sup, 'qualquer funcionário aparece na lista da triagem');
  // Sem OM, não usa as peças do estoque.
  assert.equal((await chamar(P.sup, 'GET', '/api/manutencao/pecas-estoque')).status, 403);
  const nova = ok(await chamar(P.sol, 'POST', '/api/manutencao/oms', {
    estoque_id: ctx.drone.id, tipo: 'CORRETIVA_PROGRAMADA', prioridade: 'BAIXA', identificacao: 'USO', situacao_informada: 'RESTRICAO', descricao: 'Hélice com folga.',
  }), 201);
  let o = ok(await chamar(P.gestor, 'GET', `/api/manutencao/oms/${nova.id}`));
  ok(await chamar(P.gestor, 'POST', `/api/manutencao/oms/${nova.id}/triagem`, { tecnico_id: sup.id, versao: o.versao }));
  const papel = ok(await chamar(P.sup, 'GET', '/api/manutencao/papel'));
  assert.equal(papel.ve_tudo, false);
  assert.equal(ok(await chamar(P.sup, 'GET', '/api/manutencao/oms?escopo=atendo')).length, 1);
  ok(await chamar(P.sup, 'GET', '/api/manutencao/pecas-estoque'));
  o = ok(await chamar(P.sup, 'GET', `/api/manutencao/oms/${nova.id}`));
  ok(await chamar(P.sup, 'POST', `/api/manutencao/oms/${nova.id}/caminho`, { caminho: 'INTERNO', diagnostico: 'Parafuso da hélice solto.', versao: o.versao }));
  ok(await chamar(P.sup, 'POST', `/api/manutencao/oms/${nova.id}/registros`, { servico: 'Hélice reapertada' }), 201);
  o = ok(await chamar(P.sup, 'GET', `/api/manutencao/oms/${nova.id}`));
  ok(await chamar(P.sup, 'POST', `/api/manutencao/oms/${nova.id}/finalizar`, { situacao_final: 'OPERACIONAL', versao: o.versao }));
  assert.equal(ok(await chamar(P.sup, 'GET', `/api/manutencao/oms/${nova.id}`)).pode.faq, true);
  ok(await chamar(P.sup, 'POST', '/api/faq', { estoque_id: ctx.drone.id, problema: 'Hélice com folga', solucao: 'Reapertar', manutencao_id: nova.id }), 201);
  // FAQ solto (sem a OM dele) continua só para o grupo e o gestor.
  assert.equal((await chamar(P.sup, 'POST', '/api/faq', { estoque_id: ctx.drone.id, problema: 'x', solucao: 'y' })).status, 403);
});
