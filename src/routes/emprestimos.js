import { Router } from 'express';
import { exigir, pode } from '../lib/auth.js';
import { mutacao, atualizarComVersao } from '../lib/mutacao.js';
import { obterBanco } from '../db/index.js';
import { id, inteiro, decimal, opcao, texto, motivo, versao, erro } from '../lib/http.js';
import { proximo, pad } from '../lib/codigos.js';
import { SALDO_SQL, saldoItem } from '../lib/estoque.js';
import { conferirQuantidade } from '../lib/regras.js';
import { idsComArea } from '../lib/avisos.js';
import { BLOQUEIO_SQL, abrirOm } from '../lib/manutencao.js';

export const rotasEmprestimos = Router();
rotasEmprestimos.use('/emprestimos-lava', exigir('solicitacao', 'estoque', 'suprimentos'));
const gerencia = (u) => pode(u, 'estoque', 'suprimentos');
export const PRAZOS_EMPRESTIMO = { 2: '2 horas', 6: '6 horas', 24: '1 dia', 72: '3 dias', 168: '1 semana' };

const SELECT_EMPRESTIMOS = `select em.*, u.nome as usuario_nome,
  (select k.nome from emprestimo_kits k where k.id = em.kit_id) as kit_nome,
  (em.devolvido_em is null and em.prazo_em < now()) as atrasado,
  (select sum(li.quantidade - li.devolvida) from emprestimo_lava_itens li where li.emprestimo_id = em.id) as pendente,
  (select json_agg(json_build_object('id', li.id, 'estoque_id', e.id, 'codigo', e.codigo, 'nome', e.nome,
    'serie', e.serie, 'unidade', e.unidade, 'quantidade', li.quantidade, 'devolvida', li.devolvida,
    'pendente', li.quantidade - li.devolvida, 'local_nome', l.caminho, 'local_id', l.id) order by li.id)
    from emprestimo_lava_itens li join estoque_itens e on e.id = li.estoque_id left join locais l on l.id = e.local_id
    where li.emprestimo_id = em.id) as itens
  from emprestimos_lava em join usuarios u on u.id = em.usuario_id`;

rotasEmprestimos.get('/emprestimos-lava/catalogo', async (req, res) => {
  const db = await obterBanco();
  const itens = (await db.query(`select e.id, e.codigo, e.nome, e.descricao, e.categoria, e.unidade, e.serie,
    e.manutencao, e.referencia, e.manual, e.versao, e.imagem_id, e.observacoes, e.local_id, l.caminho as local_nome, l.nome as armario, ${SALDO_SQL} as disponivel,
    (select coalesce(sum(li.quantidade - li.devolvida), 0) from emprestimo_lava_itens li where li.estoque_id = e.id) as em_posse,
    (select coalesce(sum(lm.quantidade), 0) from emprestimo_lava_manutencoes lm where lm.estoque_id = e.id and lm.concluida_em is null) as em_manutencao,
    case when e.manutencao then ${BLOQUEIO_SQL('e')} end as bloqueio_manutencao,
    (select json_agg(json_build_object('emprestimo_id', em.id, 'codigo', em.codigo, 'usuario_nome', u.nome, 'quantidade', li.quantidade - li.devolvida,
        'prazo_em', em.prazo_em, 'atrasado', em.prazo_em < now()) order by em.prazo_em)
       from emprestimo_lava_itens li join emprestimos_lava em on em.id = li.emprestimo_id join usuarios u on u.id = em.usuario_id
      where li.estoque_id = e.id and li.quantidade > li.devolvida) as posse
    from estoque_itens e left join locais l on l.id = e.local_id where e.emprestavel_lava order by e.nome, e.codigo`)).rows;
  // Com quem está cada equipamento: só para Estoque e Suprimentos (visão por armário).
  if (!gerencia(req.user)) itens.forEach((i) => { delete i.posse; });
  const atraso = (await db.query('select codigo from emprestimos_lava where usuario_id = $1 and devolvido_em is null and prazo_em < now() order by prazo_em', [req.user.id])).rows;
  const permitir = (await db.query("select valor from configuracoes where chave = 'emprestimos_lava_permitir_atraso'")).rows[0]?.valor === true;
  // Kits ativos, com os equipamentos e quantidades (a disponibilidade é conferida na tela pelo catálogo).
  const kits = (await db.query(`select k.id, k.nome, k.descricao, k.versao,
      json_agg(json_build_object('estoque_id', ki.estoque_id, 'quantidade', ki.quantidade) order by ki.id) as itens
      from emprestimo_kits k join emprestimo_kit_itens ki on ki.kit_id = k.id
     where k.ativo group by k.id order by k.nome`)).rows;
  res.json({ itens, kits, prazos: Object.entries(PRAZOS_EMPRESTIMO).map(([horas, nome]) => ({ horas: Number(horas), nome })), atrasados: atraso, bloqueado: atraso.length > 0 && !permitir, gerencia: gerencia(req.user) });
});

rotasEmprestimos.get('/emprestimos-lava', async (req, res) => {
  const todos = req.query.escopo === 'todos';
  if (todos && !gerencia(req.user)) throw erro(403, 'Somente Estoque e Suprimentos podem consultar os empréstimos de todas as pessoas.');
  const db = await obterBanco();
  res.json((await db.query(`${SELECT_EMPRESTIMOS} ${todos ? '' : 'where em.usuario_id = $1'} order by em.id desc limit 500`, todos ? [] : [req.user.id])).rows);
});

// A confirmação registra a retirada, como no fluxo LAVA de referência.
rotasEmprestimos.post('/emprestimos-lava', exigir('solicitacao'), mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const lista = req.body.itens;
  if (!Array.isArray(lista) || !lista.length || lista.length > 50) throw erro(400, 'Escolha de 1 a 50 equipamentos.');
  const itens = lista.map((i) => ({ estoque_id: id(i.estoque_id, 'Equipamento'), quantidade: decimal(i.quantidade, 'Quantidade', { min: 0.001, casas: 3 }) })).sort((a, b) => a.estoque_id - b.estoque_id);
  if (new Set(itens.map((i) => i.estoque_id)).size !== itens.length) throw erro(400, 'Não repita o mesmo equipamento na retirada.');
  const horas = inteiro(req.body.prazo_horas, 'Prazo', { min: 2, max: 168 });
  if (!PRAZOS_EMPRESTIMO[horas]) throw erro(400, 'Escolha um dos prazos disponíveis.');
  // Serializa as retiradas da pessoa e os saldos por equipamento.
  await q.query('select id from usuarios where id = $1 for update', [user.id]);
  const permitir = (await q.query("select valor from configuracoes where chave = 'emprestimos_lava_permitir_atraso'")).rows[0]?.valor === true;
  if (!permitir && (await q.query('select id from emprestimos_lava where usuario_id = $1 and devolvido_em is null and prazo_em < now() limit 1', [user.id])).rows[0]) throw erro(400, 'Você possui empréstimo atrasado. Devolva os itens antes de realizar nova retirada.');
  for (const i of itens) {
    const e = (await q.query('select * from estoque_itens where id = $1 for update', [i.estoque_id])).rows[0];
    if (!e?.emprestavel_lava) throw erro(400, 'Equipamento não disponível para empréstimo LAVA.');
    await conferirQuantidade(q, e.unidade, i.quantidade);
    if (e.manutencao && i.quantidade !== 1) throw erro(400, 'Equipamentos por série são retirados como unidade inteira.');
    if (i.quantidade > await saldoItem(q, e.id)) throw erro(409, `${e.nome}: quantidade indisponível. Atualize o catálogo.`);
    // Equipamento em manutenção, inoperante ou com componente parado não sai para empréstimo.
    if (e.manutencao) {
      const bloqueio = (await q.query(`select ${BLOQUEIO_SQL('e')} as b from estoque_itens e where e.id = $1`, [e.id])).rows[0].b;
      if (bloqueio) throw erro(409, `${e.nome} (${e.codigo}) está indisponível para empréstimo: ${bloqueio.charAt(0).toLowerCase()}${bloqueio.slice(1)}.`);
    }
  }
  // Retirada de um kit: guarda qual kit foi usado (os itens vêm da tela e são conferidos acima).
  const kitId = req.body.kit_id ? id(req.body.kit_id, 'Kit') : null;
  if (kitId && !(await q.query('select 1 from emprestimo_kits where id = $1 and ativo', [kitId])).rows[0]) throw erro(400, 'Kit não encontrado ou excluído. Atualize o catálogo.');
  const codigo = `EMP-LAVA-${pad(await proximo(q, 'emp-lava'), 4)}`;
  const emprestimo = (await q.query(`insert into emprestimos_lava (codigo, usuario_id, prazo_horas, prazo_em, observacao, kit_id)
    values ($1, $2, $3::integer, now() + ($3::integer * interval '1 hour'), $4, $5) returning *`, [codigo, user.id, horas, texto(req.body.observacao, 'Observação', { max: 1000 }), kitId])).rows[0];
  for (const i of itens) {
    await q.query('insert into emprestimo_lava_itens (emprestimo_id, estoque_id, quantidade) values ($1, $2, $3)', [emprestimo.id, i.estoque_id, i.quantidade]);
    await q.query('update estoque_itens set versao = versao + 1, atualizado_em = now() where id = $1', [i.estoque_id]);
    await auditar('estoque', i.estoque_id, 'Retirada por empréstimo LAVA', null, { rotulo: codigo, quantidade: i.quantidade, pessoa: user.nome, prazo_em: emprestimo.prazo_em });
    avisar('estoque', i.estoque_id);
  }
  await auditar('emprestimo_lava', emprestimo.id, 'Empréstimo retirado', null, { ...emprestimo, itens });
  await notificar(await idsComArea(q, 'estoque'), { titulo: `${codigo}: equipamentos retirados por ${user.nome}`, link: 'emprestimos-lava', email: false });
  avisar('emprestimo_lava', emprestimo.id);
  return { status: 201, corpo: emprestimo };
}));

// ---------------- Kits ----------------
// Estoque e Suprimentos montam kits (vários equipamentos com quantidade) para quem vai retirar.
async function lerKit(q, b) {
  const nome = texto(b.nome, 'Nome do kit', { max: 100, obrigatorio: true });
  const descricao = texto(b.descricao, 'Descrição', { max: 500 });
  const lista = b.itens;
  if (!Array.isArray(lista) || !lista.length || lista.length > 50) throw erro(400, 'Escolha de 1 a 50 equipamentos para o kit.');
  const itens = lista.map((i) => ({ estoque_id: id(i.estoque_id, 'Equipamento'), quantidade: decimal(i.quantidade, 'Quantidade', { min: 0.001, casas: 3 }) }));
  if (new Set(itens.map((i) => i.estoque_id)).size !== itens.length) throw erro(400, 'Não repita o mesmo equipamento no kit.');
  for (const i of itens) {
    const e = (await q.query('select nome, unidade, manutencao, emprestavel_lava from estoque_itens where id = $1', [i.estoque_id])).rows[0];
    if (!e?.emprestavel_lava) throw erro(400, 'Só equipamentos do catálogo LAVA entram em kits.');
    await conferirQuantidade(q, e.unidade, i.quantidade);
    if (e.manutencao && i.quantidade !== 1) throw erro(400, `${e.nome}: equipamento por série entra no kit como 1 unidade.`);
  }
  return { nome, descricao, itens };
}

async function kitDuplicado(q, nome, idAtual = 0) {
  if ((await q.query('select 1 from emprestimo_kits where ativo and lower(nome) = lower($1) and id <> $2', [nome, idAtual])).rows[0]) {
    throw erro(409, `Já existe um kit chamado "${nome}".`);
  }
}

async function gravarItensKit(q, kitId, itens) {
  await q.query('delete from emprestimo_kit_itens where kit_id = $1', [kitId]);
  for (const i of itens) await q.query('insert into emprestimo_kit_itens (kit_id, estoque_id, quantidade) values ($1, $2, $3)', [kitId, i.estoque_id, i.quantidade]);
}

rotasEmprestimos.post('/emprestimos-lava/kits', exigir('estoque', 'suprimentos'), mutacao(async ({ q, user, auditar, avisar }, req) => {
  const k = await lerKit(q, req.body);
  await kitDuplicado(q, k.nome);
  const kit = (await q.query('insert into emprestimo_kits (nome, descricao, criado_por) values ($1, $2, $3) returning *', [k.nome, k.descricao, user.id])).rows[0];
  await gravarItensKit(q, kit.id, k.itens);
  await auditar('emprestimo_kit', kit.id, 'Kit de empréstimo criado', null, { rotulo: k.nome, ...k });
  avisar('emprestimo_kit', kit.id);
  return { status: 201, corpo: kit };
}));

rotasEmprestimos.put('/emprestimos-lava/kits/:id', exigir('estoque', 'suprimentos'), mutacao(async ({ q, auditar, avisar }, req) => {
  const kitId = id(req.params.id);
  const atual = (await q.query('select * from emprestimo_kits where id = $1 and ativo', [kitId])).rows[0];
  if (!atual) throw erro(404, 'Kit não encontrado.');
  const k = await lerKit(q, req.body);
  await kitDuplicado(q, k.nome, kitId);
  const antes = (await q.query('select estoque_id, quantidade from emprestimo_kit_itens where kit_id = $1 order by id', [kitId])).rows;
  const novo = await atualizarComVersao(q, 'emprestimo_kits', kitId, versao(req.body.versao), { nome: k.nome, descricao: k.descricao });
  await gravarItensKit(q, kitId, k.itens);
  await auditar('emprestimo_kit', kitId, 'Kit de empréstimo alterado', { ...atual, rotulo: atual.nome, itens: antes }, { ...novo, itens: k.itens });
  avisar('emprestimo_kit', kitId);
  return { corpo: novo };
}));

// Excluir kit: sai do catálogo. Empréstimos antigos feitos com ele continuam mostrando o kit.
rotasEmprestimos.delete('/emprestimos-lava/kits/:id', exigir('estoque', 'suprimentos'), mutacao(async ({ q, auditar, avisar }, req) => {
  const kitId = id(req.params.id);
  const atual = (await q.query('select * from emprestimo_kits where id = $1 and ativo', [kitId])).rows[0];
  if (!atual) throw erro(404, 'Kit não encontrado.');
  await q.query('update emprestimo_kits set ativo = false, atualizado_em = now(), versao = versao + 1 where id = $1', [kitId]);
  await auditar('emprestimo_kit', kitId, 'Kit de empréstimo excluído', { ...atual, rotulo: atual.nome }, null);
  avisar('emprestimo_kit', kitId);
  return { corpo: { ok: true } };
}));

rotasEmprestimos.get('/emprestimos-lava/manutencoes', exigir('estoque', 'suprimentos'), async (_req, res) => {
  const db = await obterBanco();
  res.json((await db.query(`select lm.*, e.codigo, e.nome, e.serie, e.unidade, em.codigo as emprestimo_codigo,
    u.nome as usuario_nome from emprestimo_lava_manutencoes lm join estoque_itens e on e.id = lm.estoque_id
    join emprestimo_lava_devolucoes d on d.id = lm.devolucao_id join emprestimo_lava_itens li on li.id = d.item_id
    join emprestimos_lava em on em.id = li.emprestimo_id join usuarios u on u.id = em.usuario_id
    order by lm.concluida_em nulls first, lm.id desc limit 500`)).rows);
});

rotasEmprestimos.get('/emprestimos-lava/:id', async (req, res) => {
  const db = await obterBanco();
  const em = (await db.query(`${SELECT_EMPRESTIMOS} where em.id = $1`, [id(req.params.id)])).rows[0];
  if (!em) throw erro(404, 'Empréstimo não encontrado.');
  if (em.usuario_id !== req.user.id && !gerencia(req.user)) throw erro(403, 'Você não tem acesso a este empréstimo.');
  em.devolucoes = (await db.query(`select d.*, e.nome, e.codigo, e.unidade, u.nome as registrado_por,
    lm.id as manutencao_id, lm.concluida_em as manutencao_concluida_em
    from emprestimo_lava_devolucoes d join emprestimo_lava_itens li on li.id = d.item_id
    join estoque_itens e on e.id = li.estoque_id join usuarios u on u.id = d.usuario_id
    left join emprestimo_lava_manutencoes lm on lm.devolucao_id = d.id where li.emprestimo_id = $1 order by d.id`, [em.id])).rows;
  res.json(em);
});

rotasEmprestimos.post('/emprestimos-lava/:id/devolucoes', mutacao(async (ctx, req) => {
  const { q, user, auditar, avisar, notificar } = ctx;
  const em = (await q.query('select * from emprestimos_lava where id = $1 for update', [id(req.params.id)])).rows[0];
  if (!em) throw erro(404, 'Empréstimo não encontrado.');
  if (em.usuario_id !== user.id && !gerencia(user)) throw erro(403, 'Você não pode devolver os itens de outra pessoa.');
  if (em.versao !== versao(req.body.versao)) throw erro(409, 'Este empréstimo foi alterado. Atualize antes de devolver.');
  if (em.devolvido_em) throw erro(409, 'Este empréstimo já foi devolvido.');
  const lista = req.body.itens;
  if (!Array.isArray(lista) || !lista.length || lista.length > 50) throw erro(400, 'Escolha de 1 a 50 itens para devolver.');
  // Só os campos esperados (não grava na auditoria o que mais vier do navegador).
  const itens = lista.map((x) => x && typeof x === 'object' ? x : {}).map((i) => ({
    item_id: id(i.item_id, 'Item do empréstimo'), quantidade: i.quantidade, condicao: i.condicao,
    quantidade_problema: i.quantidade_problema, descricao: i.descricao,
  }));
  if (new Set(itens.map((i) => i.item_id)).size !== itens.length) throw erro(400, 'Não repita um item na devolução.');
  // Mesma ordem de bloqueio usada pela retirada: evita disputa de saldo.
  const vinculados = (await q.query('select * from emprestimo_lava_itens where emprestimo_id = $1 order by estoque_id', [em.id])).rows;
  for (const li of vinculados) await q.query('select id from estoque_itens where id = $1 for update', [li.estoque_id]);
  for (const i of itens) {
    const li = vinculados.find((x) => x.id === i.item_id);
    if (!li) throw erro(400, 'Item não pertence a este empréstimo.');
    const e = (await q.query('select * from estoque_itens where id = $1', [li.estoque_id])).rows[0];
    const quantidade = decimal(i.quantidade, 'Quantidade devolvida', { min: 0.001, casas: 3 });
    if (quantidade > Number(li.quantidade) - Number(li.devolvida)) throw erro(400, 'Quantidade acima da pendente.');
    await conferirQuantidade(q, e.unidade, quantidade);
    const condicao = opcao(i.condicao, ['NORMAL', 'DANIFICADO', 'INCOMPLETO', 'MANUTENCAO'], 'Condição');
    const problema = condicao === 'NORMAL' ? 0 : decimal(i.quantidade_problema, 'Quantidade com problema', { min: 0.001, max: quantidade, casas: 3 });
    if (e.manutencao && (quantidade !== 1 || (problema > 0 && problema !== 1))) throw erro(400, 'Equipamento por série deve ser devolvido como unidade inteira.');
    if (problema) await conferirQuantidade(q, e.unidade, problema);
    const descricao = texto(i.descricao, 'Descrição do problema', { max: 1000, obrigatorio: problema > 0 });
    const d = (await q.query(`insert into emprestimo_lava_devolucoes (item_id, usuario_id, quantidade, condicao, quantidade_problema, descricao)
      values ($1, $2, $3, $4, $5, $6) returning *`, [li.id, user.id, quantidade, condicao, problema, descricao])).rows[0];
    await q.query('update emprestimo_lava_itens set devolvida = devolvida + $2 where id = $1', [li.id, quantidade]);
    // Equipamento por unidade com problema: abre uma OM no módulo Manutenção (o equipamento fica
    // indisponível até a OM ser finalizada). Os demais seguem a liberação pelo Estoque.
    if (problema && e.manutencao) {
      await abrirOm(ctx, e, {
        tipo: 'CORRETIVA_PROGRAMADA', prioridade: 'MEDIA', identificacao: 'EMPRESTIMO', origem: 'EMPRESTIMO', devolucao_id: d.id,
        situacao_informada: condicao === 'INCOMPLETO' ? 'RESTRICAO' : 'INOPERANTE',
        descricao: `Devolvido com problema no ${em.codigo} (${{ DANIFICADO: 'danificado', INCOMPLETO: 'incompleto', MANUTENCAO: 'precisa de manutenção' }[condicao]}): ${descricao}`,
        solicitanteId: user.id,
      });
    } else if (problema) await q.query('insert into emprestimo_lava_manutencoes (estoque_id, devolucao_id, quantidade, descricao) values ($1, $2, $3, $4)', [e.id, d.id, problema, descricao]);
    await q.query('update estoque_itens set versao = versao + 1, atualizado_em = now() where id = $1', [e.id]);
    await auditar('estoque', e.id, 'Devolução de empréstimo LAVA', null, { rotulo: em.codigo, quantidade, condicao, quantidade_problema: problema }, descricao);
    avisar('estoque', e.id);
  }
  const pendente = Number((await q.query('select sum(quantidade - devolvida) as n from emprestimo_lava_itens where emprestimo_id = $1', [em.id])).rows[0].n);
  const novo = (await q.query('update emprestimos_lava set devolvido_em = case when $2 = 0 then now() else null end, versao = versao + 1, atualizado_em = now() where id = $1 returning *', [em.id, pendente])).rows[0];
  await auditar('emprestimo_lava', em.id, pendente ? 'Devolução parcial' : 'Empréstimo devolvido', { rotulo: em.codigo }, { pendente, itens });
  await notificar([...await idsComArea(q, 'estoque'), ...await idsComArea(q, 'suprimentos')], { titulo: `${em.codigo}: devolução registrada`, texto: 'Consulte a condição dos equipamentos e eventuais pendências de manutenção.', link: 'emprestimos-lava', email: false });
  avisar('emprestimo_lava', em.id);
  return { status: 201, corpo: novo };
}));

rotasEmprestimos.post('/emprestimos-lava/manutencoes/:id/concluir', exigir('estoque', 'suprimentos'), mutacao(async ({ q, user, auditar, avisar }, req) => {
  const m = (await q.query('select * from emprestimo_lava_manutencoes where id = $1 for update', [id(req.params.id)])).rows[0];
  if (!m) throw erro(404, 'Manutenção não encontrada.');
  if (m.concluida_em) throw erro(409, 'A manutenção já foi concluída.');
  await q.query('select id from estoque_itens where id = $1 for update', [m.estoque_id]);
  const solucao = motivo(req.body.solucao);
  const novo = await atualizarComVersao(q, 'emprestimo_lava_manutencoes', m.id, versao(req.body.versao), { concluida_em: new Date(), concluida_por: user.id, solucao });
  await q.query('update estoque_itens set versao = versao + 1, atualizado_em = now() where id = $1', [m.estoque_id]);
  await auditar('estoque', m.estoque_id, 'Equipamento LAVA liberado após manutenção', null, { quantidade: m.quantidade, manutencao_id: m.id }, solucao);
  avisar('estoque', m.estoque_id); avisar('emprestimo_lava', m.id);
  return { corpo: novo };
}));
