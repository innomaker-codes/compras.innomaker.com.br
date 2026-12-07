// Módulo Manutenção: equipamentos (pai e componentes), ordens de manutenção (OMs), registros de
// serviço, peças (estoque e compra), planos preventivos, calendário, indicadores e FAQ.
// Regras em src/lib/manutencao.js; especificação em docs/manutencao.md.
import { Router } from 'express';
import { pode } from '../lib/auth.js';
import { mutacao } from '../lib/mutacao.js';
import { obterBanco } from '../db/index.js';
import {
  texto, textoLongo, id, idOpcional, bool, motivo, versao, opcao, decimal, inteiro, dataISO, erro, hojeISO,
} from '../lib/http.js';
import { conferirQuantidade, registrarDecisao } from '../lib/regras.js';
import { idsComArea } from '../lib/avisos.js';
import { saldoItem, SALDO_SQL } from '../lib/estoque.js';
import {
  TIPOS, PRIORIDADES, IDENTIFICACOES, ESTADOS, SITUACOES, CAMINHOS, ABERTAS, ABERTAS_SQL, EXECUCAO, BLOQUEIO_SQL, ehCorretiva,
  centroManutencao, papelManutencao, exigirGestor, exigirGestao, exigirVeTudo, idsGestores, equipamentoOu404, mudarSituacao,
  outraEmExecucao, abrirOm, somarPeriodo, statusPlano, definirCaminho,
} from '../lib/manutencao.js';
import { SERVICO_SQL } from '../lib/regras.js';
import { csv } from './painel.js';

export const rotasManutencao = Router();

const listaDe = (o) => Object.entries(o).map(([valor, rotulo]) => ({ valor, rotulo }));
const rotulo = (om, e) => `${om.codigo} ${e?.nome || om.equipamento_nome || ''}`.trim();

// ---------------- Papel e listas ----------------
// Quem pode receber uma OM na triagem: qualquer funcionário ativo (e quem tem a área Manutenção).
async function idsTecnicos(q) {
  return [...new Set([...await idsComArea(q, 'minhas'), ...await idsComArea(q, 'manutencao')])];
}

rotasManutencao.get('/manutencao/papel', async (req, res) => {
  const db = await obterBanco();
  const papel = await papelManutencao(db, req.user);
  const c = await centroManutencao(db, { obrigatorio: false });
  const ids = await idsTecnicos(db);
  const tecnicos = ids.length
    ? (await db.query('select id, nome from usuarios where id = any($1) and ativo order by nome', [ids])).rows : [];
  res.json({
    ...papel,
    centro: c ? { id: c.id, nome: c.nome } : null,
    tecnicos,
    listas: {
      tipos: listaDe(TIPOS), prioridades: listaDe(PRIORIDADES), identificacoes: listaDe(IDENTIFICACOES),
      estados: listaDe(ESTADOS), situacoes: listaDe(SITUACOES), caminhos: listaDe(CAMINHOS),
    },
  });
});

// ---------------- Equipamentos ----------------
const SELECT_EQUIP = `
  select e.id, e.codigo, e.nome, e.categoria, e.serie, e.referencia, e.manual, e.imagem_id, e.descricao, e.ativo,
         e.pai_id, e.impede_pai, e.situacao, e.emprestavel_lava, l.caminho as local_nome,
         p.nome as pai_nome, p.codigo as pai_codigo, ${BLOQUEIO_SQL('e')} as bloqueio,
         (select count(*)::int from estoque_itens f where f.pai_id = e.id and f.ativo) as filhos,
         (select count(*)::int from manutencoes m where m.estoque_id = e.id and m.estado in ${ABERTAS_SQL}) as oms_abertas,
         (select min(pl.proxima) from manutencao_planos pl where pl.estoque_id = e.id and pl.ativo) as proxima_preventiva,
         (select max(m.finalizada_em) from manutencoes m where m.estoque_id = e.id and m.estado = 'FINALIZADA') as ultima_manutencao
    from estoque_itens e
    left join locais l on l.id = e.local_id
    left join estoque_itens p on p.id = e.pai_id`;

// Qualquer pessoa logada lista os equipamentos (para escolher na solicitação).
rotasManutencao.get('/manutencao/equipamentos', async (req, res) => {
  const db = await obterBanco();
  const todos = req.query.todos === '1';
  res.json((await db.query(
    `${SELECT_EQUIP} where e.manutencao and e.ativo ${todos ? '' : "and e.situacao <> 'DESCARTADO'"} order by e.nome, e.codigo`,
  )).rows);
});

// Painel de ativos: cada equipamento com a OM aberta mais urgente, a preventiva e o empréstimo LAVA.
rotasManutencao.get('/manutencao/painel-ativos', async (req, res) => {
  const db = await obterBanco();
  await exigirVeTudo(db, req.user);
  const linhas = (await db.query(
    `select x.*, om.id as om_id, om.codigo as om_codigo, om.prioridade as om_prioridade, om.estado as om_estado,
            om.criado_em as om_criado_em, om.tecnico_nome as om_tecnico_nome,
            lava.em_posse as lava_em_posse, lava.usuario_nome as lava_usuario_nome, lava.prazo_em as lava_prazo_em
       from (${SELECT_EQUIP} where e.manutencao and e.ativo) x
       left join lateral (
         select m.id, m.codigo, m.prioridade, m.estado, m.criado_em, t.nome as tecnico_nome
           from manutencoes m left join usuarios t on t.id = m.tecnico_id
          where m.estoque_id = x.id and m.estado in ${ABERTAS_SQL}
          order by case m.prioridade when 'CRITICA' then 0 when 'ALTA' then 1 when 'MEDIA' then 2 else 3 end, m.criado_em
          limit 1) om on true
       left join lateral (
         select sum(i.quantidade - i.devolvida) as em_posse,
                (array_agg(u.nome order by el.prazo_em))[1] as usuario_nome, min(el.prazo_em) as prazo_em
           from emprestimo_lava_itens i join emprestimos_lava el on el.id = i.emprestimo_id join usuarios u on u.id = el.usuario_id
          where i.estoque_id = x.id and i.quantidade > i.devolvida) lava on true
      order by x.nome, x.codigo`,
  )).rows;
  const hoje = hojeISO();
  res.json(linhas.map((l) => ({
    ...l,
    lava_em_posse: Number(l.lava_em_posse || 0),
    preventiva_status: statusPlano(l.proxima_preventiva, hoje),
  })));
});

// Ficha de manutenção do equipamento (aberta pelo QR): qualquer pessoa logada.
rotasManutencao.get('/manutencao/equipamentos/:id', async (req, res) => {
  const db = await obterBanco();
  const e = (await db.query(`${SELECT_EQUIP} where e.id = $1`, [id(req.params.id)])).rows[0];
  if (!e) throw erro(404, 'Equipamento não encontrado no inventário.');
  const papel = await papelManutencao(db, req.user);
  const [filhos, oms, planos, faq] = await Promise.all([
    db.query(`${SELECT_EQUIP} where e.pai_id = $1 and e.ativo order by e.nome, e.codigo`, [e.id]),
    db.query(`select m.*, t.nome as tecnico_nome, s.nome as solicitante_nome, eq.nome as equipamento_nome, eq.codigo as equipamento_codigo,
                (select coalesce(sum(r.horas), 0) from manutencao_registros r where r.manutencao_id = m.id) as horas,
                (select r.servico from manutencao_registros r where r.manutencao_id = m.id order by r.id desc limit 1) as ultimo_servico
               from manutencoes m join estoque_itens eq on eq.id = m.estoque_id
               left join usuarios t on t.id = m.tecnico_id join usuarios s on s.id = m.solicitante_id
              where m.estoque_id = $1 or eq.pai_id = $1 order by m.id desc limit 200`, [e.id]),
    db.query('select p.*, u.nome as responsavel_nome from manutencao_planos p left join usuarios u on u.id = p.responsavel_id where p.estoque_id = $1 order by p.ativo desc, p.proxima', [e.id]),
    db.query(`select f.*, eq.nome as equipamento_nome from manutencao_faq f left join estoque_itens eq on eq.id = f.estoque_id
               where f.ativo and (f.estoque_id = $1 or f.estoque_id = $2 or (f.estoque_id is null and f.categoria <> '' and lower(f.categoria) = lower($3)))
               order by f.atualizado_em desc limit 50`, [e.id, e.pai_id || 0, e.categoria || '']),
  ]);
  const hoje = hojeISO();
  res.json({
    ...e,
    filhos: filhos.rows,
    oms: oms.rows,
    planos: planos.rows.map((p) => ({ ...p, status: p.ativo ? statusPlano(p.proxima, hoje) : 'INATIVO' })),
    faq: faq.rows,
    papel,
    pode_editar: papel.gestor || pode(req.user, 'estoque'),
  });
});

// Pai, "impede o uso do principal" e situação manual. Estoque e gestor ajustam a ligação;
// a situação manual (ex.: descartado) é só do gestor.
rotasManutencao.put('/manutencao/equipamentos/:id', mutacao(async (ctx, req) => {
  const { q, user, auditar, avisar } = ctx;
  const papel = await papelManutencao(q, user);
  if (!papel.gestor && !pode(user, 'estoque')) throw erro(403, 'Só o gestor de manutenção e o Estoque ligam componentes a equipamentos.');
  const e = await equipamentoOu404(q, id(req.params.id), { paraAtualizar: true });
  if (e.versao !== versao(req.body.versao)) throw erro(409, 'Outra pessoa alterou este equipamento. A tela foi atualizada.');
  const m = motivo(req.body.motivo);
  const paiId = idOpcional(req.body.pai_id, 'Equipamento principal');
  if (paiId) {
    if (paiId === e.id) throw erro(400, 'O equipamento não pode ser o principal dele mesmo.');
    const pai = await equipamentoOu404(q, paiId);
    // Sem ciclo: o novo principal não pode estar abaixo deste equipamento.
    let cursor = pai;
    for (let i = 0; cursor && i < 20; i++) {
      if (cursor.pai_id === e.id) throw erro(400, `${pai.nome} já é componente de ${e.nome}: escolha outro principal.`);
      cursor = cursor.pai_id ? (await q.query('select id, pai_id from estoque_itens where id = $1', [cursor.pai_id])).rows[0] : null;
    }
  }
  const impede = paiId ? bool(req.body.impede_pai) : false;
  await q.query('update estoque_itens set pai_id = $2, impede_pai = $3, atualizado_em = now(), versao = versao + 1 where id = $1', [e.id, paiId, impede]);
  await auditar('estoque', e.id, 'Equipamento principal alterado', { rotulo: `${e.codigo} ${e.nome}`, pai_id: e.pai_id, impede_pai: e.impede_pai },
    { pai_id: paiId, impede_pai: impede }, m);
  e.versao += 1;
  if (req.body.situacao !== undefined && req.body.situacao !== e.situacao) {
    if (!papel.gestor) throw erro(403, 'Só o gestor de manutenção muda a situação do equipamento à mão.');
    await mudarSituacao(ctx, e, opcao(req.body.situacao, Object.keys(SITUACOES), 'Situação'), m);
  }
  avisar('estoque', e.id);
  if (paiId) avisar('estoque', paiId);
  return { corpo: { ok: true } };
}));

// ---------------- OMs ----------------
const SELECT_OM = `
  select m.*, eq.nome as equipamento_nome, eq.codigo as equipamento_codigo, eq.categoria as equipamento_categoria,
         eq.situacao as equipamento_situacao, eq.pai_id, pai.nome as pai_nome, eq.imagem_id,
         t.nome as tecnico_nome, s.nome as solicitante_nome, s.email as solicitante_email, l.caminho as local_nome,
         (select coalesce(sum(r.horas), 0) from manutencao_registros r where r.manutencao_id = m.id) as horas,
         (select count(*)::int from manutencao_registros r where r.manutencao_id = m.id) as registros
    from manutencoes m
    join estoque_itens eq on eq.id = m.estoque_id
    left join estoque_itens pai on pai.id = eq.pai_id
    left join locais l on l.id = eq.local_id
    left join usuarios t on t.id = m.tecnico_id
    join usuarios s on s.id = m.solicitante_id`;

// Custo da OM: compras dos pedidos ligados a ela (sem as canceladas) + peças tiradas do estoque.
const CUSTO_SQL = (m = 'm') => `(
  coalesce((select sum(co.valor_total) from compras co join pedido_itens i on i.id = co.item_id join pedidos pd on pd.id = i.pedido_id
             where pd.manutencao_id = ${m}.id and co.situacao <> 'CANCELADO'), 0)
  + coalesce((select sum(mv.quantidade * ei.unitario) from estoque_movimentos mv join estoque_itens ei on ei.id = mv.item_id
             where mv.manutencao_id = ${m}.id and mv.tipo = 'BAIXA'
               and not exists (select 1 from estoque_movimentos x where x.estorno_de = mv.id)), 0))`;

// Quem pode ver a OM: quem pediu, o técnico dela e a equipe de manutenção (gestor, técnicos, Diretor, ADM).
async function omComAcesso(q, user, omId) {
  const om = (await q.query(`${SELECT_OM} where m.id = $1`, [omId])).rows[0];
  if (!om) throw erro(404, 'Ordem de manutenção não encontrada.');
  const papel = await papelManutencao(q, user);
  if (!papel.ve_tudo && om.solicitante_id !== user.id && om.tecnico_id !== user.id) throw erro(403, 'Você não tem acesso a esta ordem de manutenção.');
  return { om, papel };
}

// Técnico da OM (ou o gestor) executa: registra, pede peça, aguarda peça, finaliza.
const executa = (om, papel, user) => papel.gestor || (om.tecnico_id === user.id);

async function lerOmParaGravar(q, user, omId, versaoLida) {
  const { om, papel } = await omComAcesso(q, user, omId);
  await q.query('select id from manutencoes where id = $1 for update', [om.id]);
  if (versaoLida != null && om.versao !== versao(versaoLida)) throw erro(409, 'Esta OM foi alterada por outra pessoa. A tela foi atualizada.');
  return { om, papel };
}

function exigirAberta(om) {
  if (!ABERTAS.includes(om.estado)) throw erro(400, `A ${om.codigo} está ${ESTADOS[om.estado].toLowerCase()}.`);
}

// Fotos e anexos enviados pela própria pessoa e ainda soltos passam a ser da OM (ou do FAQ).
async function vincularAnexos(q, user, lista, entidade, entidadeId) {
  if (!Array.isArray(lista) || !lista.length) return 0;
  if (lista.length > 10) throw erro(400, 'No máximo 10 anexos de cada vez.');
  for (const docId of lista.map((x) => id(x, 'Anexo'))) {
    const d = (await q.query('select * from documentos where id = $1 and ativo', [docId])).rows[0];
    if (!d || d.enviado_por !== user.id) throw erro(400, 'Anexo não encontrado. Envie o arquivo de novo.');
    if (d.entidade && !(d.entidade === entidade && d.entidade_id === entidadeId)) throw erro(400, 'Este anexo já está ligado a outro registro.');
    await q.query('update documentos set entidade = $2, entidade_id = $3 where id = $1', [d.id, entidade, entidadeId]);
  }
  return lista.length;
}

// Solicitar manutenção: qualquer funcionário.
rotasManutencao.post('/manutencao/oms', mutacao(async (ctx, req) => {
  const { q, user } = ctx;
  const b = req.body;
  const e = await equipamentoOu404(q, id(b.estoque_id, 'Equipamento'), { paraAtualizar: true });
  if (!e.ativo || e.situacao === 'DESCARTADO') throw erro(400, `${e.nome} está descartado ou fora do inventário.`);
  await centroManutencao(q); // o centro precisa existir (peças e gestor)
  const om = await abrirOm(ctx, e, {
    tipo: opcao(b.tipo, Object.keys(TIPOS), 'Tipo de manutenção'),
    prioridade: opcao(b.prioridade, Object.keys(PRIORIDADES), 'Prioridade'),
    identificacao: opcao(b.identificacao, Object.keys(IDENTIFICACOES).filter((x) => x !== 'EMPRESTIMO'), 'Como foi identificado'),
    situacao_informada: opcao(b.situacao_informada, ['OPERACIONAL', 'RESTRICAO', 'INOPERANTE'], 'Como o equipamento está agora'),
    descricao: textoLongo(b.descricao, 'Descrição do problema', { max: 4000, obrigatorio: true }),
    observacoes: textoLongo(b.observacoes, 'Observações', { max: 2000 }),
    pecas_sugeridas: textoLongo(b.pecas_sugeridas, 'Peças que podem ser necessárias', { max: 2000 }),
    data_prevista: dataISO(b.data_prevista, 'Data desejada', { obrigatorio: false }),
    solicitanteId: user.id,
  });
  await vincularAnexos(q, user, b.anexos, 'manutencao', om.id);
  return { status: 201, corpo: om };
}));

// Lista de OMs: minhas (que pedi), atendo (sou o técnico) ou todas (equipe de manutenção).
rotasManutencao.get('/manutencao/oms', async (req, res) => {
  const db = await obterBanco();
  const escopo = ['minhas', 'atendo', 'todas'].includes(req.query.escopo) ? req.query.escopo : 'minhas';
  if (escopo === 'todas') await exigirVeTudo(db, req.user);
  const filtros = [];
  const valores = [];
  if (escopo === 'minhas') { valores.push(req.user.id); filtros.push(`m.solicitante_id = $${valores.length}`); }
  if (escopo === 'atendo') { valores.push(req.user.id); filtros.push(`m.tecnico_id = $${valores.length}`); }
  if (req.query.estado === 'abertas') filtros.push(`m.estado in ${ABERTAS_SQL}`);
  if (req.query.estado === 'encerradas') filtros.push(`m.estado in ('FINALIZADA', 'CANCELADA')`);
  if (req.query.estoque_id) { valores.push(id(req.query.estoque_id, 'Equipamento')); filtros.push(`m.estoque_id = $${valores.length}`); }
  res.json((await db.query(
    `${SELECT_OM} ${filtros.length ? `where ${filtros.join(' and ')}` : ''}
     order by case when m.estado in ${ABERTAS_SQL} then 0 else 1 end,
              case m.prioridade when 'CRITICA' then 0 when 'ALTA' then 1 when 'MEDIA' then 2 else 3 end, m.id desc
     limit 1000`, valores,
  )).rows);
});

rotasManutencao.get('/manutencao/oms/:id', async (req, res) => {
  const db = await obterBanco();
  const { om, papel } = await omComAcesso(db, req.user, id(req.params.id));
  const [registros, pecasCompra, pecasEstoque, anexos, decisoes, faq, custo, plano] = await Promise.all([
    db.query(`select r.*, t.nome as tecnico_nome from manutencao_registros r join usuarios t on t.id = r.tecnico_id
               where r.manutencao_id = $1 order by r.data, r.id`, [om.id]),
    db.query(`select i.id, i.nome, i.quantidade, i.unidade, i.categoria, i.estado, p.id as pedido_id, p.codigo as pedido_codigo,
                     ${SERVICO_SQL('i')} as servico, co.id as compra_id, co.versao as compra_versao,
                     co.situacao as compra_situacao, co.valor_total as compra_valor, co.previsao_entrega,
                     coalesce(f.nome, co.fornecedor_nome) as fornecedor
                from pedido_itens i join pedidos p on p.id = i.pedido_id
                left join compras co on co.item_id = i.id and co.situacao <> 'CANCELADO'
                left join fornecedores f on f.id = co.fornecedor_id
               where p.manutencao_id = $1 order by p.id, i.seq`, [om.id]),
    db.query(`select mv.*, e.codigo, e.nome, e.unidade, e.unitario, u.nome as usuario_nome,
                     exists (select 1 from estoque_movimentos x where x.estorno_de = mv.id) as estornado
                from estoque_movimentos mv join estoque_itens e on e.id = mv.item_id left join usuarios u on u.id = mv.usuario_id
               where mv.manutencao_id = $1 and mv.tipo = 'BAIXA' order by mv.id`, [om.id]),
    db.query(`select id, nome, mime, tipo, enviado_em from documentos where entidade = 'manutencao' and entidade_id = $1 and ativo order by id`, [om.id]),
    db.query(`select d.*, u.nome as usuario_nome from decisoes d left join usuarios u on u.id = d.usuario_id
               where d.entidade = 'manutencao' and d.entidade_id = $1 order by d.id`, [om.id]),
    db.query(`select f.* from manutencao_faq f where f.ativo and (f.estoque_id = $1 or f.estoque_id = $2
               or (f.estoque_id is null and f.categoria <> '' and lower(f.categoria) = lower($3))) order by f.atualizado_em desc limit 20`,
    [om.estoque_id, om.pai_id || 0, om.equipamento_categoria || '']),
    db.query(`select ${CUSTO_SQL('m')} as custo from manutencoes m where m.id = $1`, [om.id]),
    om.plano_id ? db.query('select * from manutencao_planos where id = $1', [om.plano_id]) : { rows: [] },
  ]);
  const aberta = ABERTAS.includes(om.estado);
  const exec = executa(om, papel, req.user);
  res.json({
    ...om,
    registros: registros.rows,
    pecas_compra: pecasCompra.rows,
    pecas_estoque: pecasEstoque.rows,
    anexos: anexos.rows,
    decisoes: decisoes.rows,
    faq: faq.rows,
    custo: Number(custo.rows[0].custo),
    plano: plano.rows[0] || null,
    centro_id: papel.centro_id,
    pode: {
      triagem: papel.gestor && aberta,
      iniciar: exec && om.estado === 'EM_ANDAMENTO' && !om.iniciada_em,
      caminho: exec && EXECUCAO.includes(om.estado),
      registrar: exec && EXECUCAO.includes(om.estado) && Boolean(om.caminho),
      pecas: exec && EXECUCAO.includes(om.estado),
      comprar: exec && EXECUCAO.includes(om.estado) && ['COMPRA', 'TERCEIRO'].includes(om.caminho),
      confirmar_servico: exec,
      aguardar: exec && om.estado === 'EM_ANDAMENTO',
      retomar: exec && ['AGUARDANDO_PECA', 'AGUARDANDO_TERCEIRO'].includes(om.estado),
      finalizar: exec && EXECUCAO.includes(om.estado) && Boolean(om.caminho),
      cancelar: aberta && (papel.gestor || (om.solicitante_id === req.user.id && om.estado === 'EM_ANALISE')),
      anexar: aberta,
      faq: om.estado === 'FINALIZADA' && (papel.gestor || papel.tecnico || om.tecnico_id === req.user.id),
    },
  });
});

// Triagem do gestor: confirma tipo e prioridade e escolhe (ou troca) o técnico.
rotasManutencao.post('/manutencao/oms/:id/triagem', mutacao(async (ctx, req) => {
  const { q, user, auditar, avisar, notificar } = ctx;
  const { om, papel } = await lerOmParaGravar(q, user, id(req.params.id), req.body.versao);
  if (!papel.gestor) throw erro(403, 'Só o gestor de manutenção faz a triagem e escolhe o técnico.');
  exigirAberta(om);
  const tecnicoId = id(req.body.tecnico_id, 'Técnico');
  const tecnicos = await idsTecnicos(q);
  const gestores = await idsGestores(q);
  if (!tecnicos.includes(tecnicoId) && !gestores.includes(tecnicoId)) throw erro(400, 'Escolha um funcionário ativo ou o próprio gestor.');
  const d = {
    tipo: opcao(req.body.tipo || om.tipo, Object.keys(TIPOS), 'Tipo de manutenção'),
    prioridade: opcao(req.body.prioridade || om.prioridade, Object.keys(PRIORIDADES), 'Prioridade'),
    data_prevista: dataISO(req.body.data_prevista, 'Data prevista', { obrigatorio: false }),
    tecnico_id: tecnicoId,
  };
  const comentario = texto(req.body.comentario, 'Comentário', { max: 500 });
  const estado = om.estado === 'EM_ANALISE' ? 'EM_ANDAMENTO' : om.estado;
  await q.query(
    `update manutencoes set tipo = $2, prioridade = $3, data_prevista = $4, tecnico_id = $5, estado = $6,
       aguardando_desde = case when estado <> $6 then now() else aguardando_desde end, atualizado_em = now(), versao = versao + 1 where id = $1`,
    [om.id, d.tipo, d.prioridade, d.data_prevista, d.tecnico_id, estado],
  );
  const troca = om.tecnico_id && om.tecnico_id !== tecnicoId;
  await registrarDecisao(q, { entidade: 'manutencao', entidadeId: om.id, etapa: 'TRIAGEM', resultado: troca ? 'TECNICO_TROCADO' : 'DISTRIBUIDA', motivo: comentario, usuarioId: user.id });
  await auditar('manutencao', om.id, troca ? 'Técnico trocado' : 'Triagem feita',
    { rotulo: rotulo(om), tipo: om.tipo, prioridade: om.prioridade, tecnico_id: om.tecnico_id, estado: om.estado },
    { tipo: d.tipo, prioridade: d.prioridade, tecnico_id: d.tecnico_id, estado }, comentario);
  await notificar([tecnicoId], {
    titulo: `${om.codigo}: manutenção de ${om.equipamento_nome} distribuída para você`,
    texto: `${TIPOS[d.tipo]}, prioridade ${PRIORIDADES[d.prioridade].toLowerCase()}.${comentario ? ` ${comentario}` : ''}`,
    link: `om?id=${om.id}`,
  });
  if (troca) await notificar([om.tecnico_id], { titulo: `${om.codigo}: a manutenção de ${om.equipamento_nome} passou para outro técnico`, link: `om?id=${om.id}` });
  if (om.estado === 'EM_ANALISE') {
    await notificar([om.solicitante_id], { titulo: `${om.codigo}: sua solicitação de manutenção foi distribuída`, texto: `${om.equipamento_nome}.`, link: `om?id=${om.id}` });
  }
  avisar('manutencao', om.id);
  return { corpo: { ok: true } };
}));

// Diagnóstico e caminho (docs/manutencao.md): depois da triagem, o técnico diz o que encontrou e
// escolhe o caminho: resolve sem comprar, resolve comprando peça ou contrata um terceiro. Pode trocar
// depois, com o motivo (fica na linha do tempo). Comprar peça e contratar serviço são pedidos de compra
// no centro Manutenção, no fluxo normal (a aprovação do gestor é a concordância com o caminho).
rotasManutencao.post('/manutencao/oms/:id/caminho', mutacao(async (ctx, req) => {
  const { q, user, avisar, notificar } = ctx;
  const { om, papel } = await lerOmParaGravar(q, user, id(req.params.id), req.body.versao);
  if (!executa(om, papel, user)) throw erro(403, 'Só o técnico da OM (ou o gestor) faz o diagnóstico e escolhe o caminho.');
  if (!EXECUCAO.includes(om.estado)) throw erro(400, om.estado === 'EM_ANALISE' ? 'A OM precisa passar pela triagem do gestor.' : `A ${om.codigo} está ${ESTADOS[om.estado].toLowerCase()}.`);
  const caminho = opcao(req.body.caminho, Object.keys(CAMINHOS), 'Caminho');
  const troca = Boolean(om.caminho) && om.caminho !== caminho;
  const diagnostico = textoLongo(req.body.diagnostico, 'Diagnóstico', { max: 4000, obrigatorio: !om.caminho });
  const m = troca ? motivo(req.body.motivo) : texto(req.body.motivo, 'Comentário', { max: 500 });
  await definirCaminho(ctx, om, caminho, { diagnostico: diagnostico || null, motivo: m });
  if (troca || !papel.gestor) {
    await notificar(await idsGestores(q), {
      titulo: `${om.codigo}: ${troca ? 'caminho trocado' : 'diagnóstico feito'} (${om.equipamento_nome})`,
      texto: `${CAMINHOS[caminho]}.${troca && m ? ` ${m}` : ''}`,
      link: `om?id=${om.id}`, email: false,
    });
  }
  avisar('manutencao', om.id);
  return { corpo: { ok: true, caminho } };
}));

// Início do serviço: o equipamento fica Em manutenção.
async function iniciarServico(ctx, om) {
  if (om.iniciada_em) return;
  await ctx.q.query('update manutencoes set iniciada_em = now(), atualizado_em = now(), versao = versao + 1 where id = $1', [om.id]);
  om.iniciada_em = new Date();
  const e = (await ctx.q.query('select * from estoque_itens where id = $1 for update', [om.estoque_id])).rows[0];
  if (e.situacao !== 'DESCARTADO') await mudarSituacao(ctx, e, 'EM_MANUTENCAO', `${om.codigo}: serviço iniciado`);
  await registrarDecisao(ctx.q, { entidade: 'manutencao', entidadeId: om.id, etapa: 'INICIO', resultado: 'INICIADA', usuarioId: ctx.user.id });
}

rotasManutencao.post('/manutencao/oms/:id/iniciar', mutacao(async (ctx, req) => {
  const { om, papel } = await lerOmParaGravar(ctx.q, ctx.user, id(req.params.id), req.body.versao);
  if (!executa(om, papel, ctx.user)) throw erro(403, 'Só o técnico da OM (ou o gestor) inicia o serviço.');
  if (om.estado !== 'EM_ANDAMENTO') throw erro(400, 'A OM precisa ter passado pela triagem do gestor.');
  if (om.iniciada_em) throw erro(400, 'O serviço já foi iniciado.');
  await iniciarServico(ctx, om);
  await ctx.auditar('manutencao', om.id, 'Serviço iniciado', null, { rotulo: rotulo(om) });
  ctx.avisar('manutencao', om.id);
  return { corpo: { ok: true } };
}));

// Horas entre início e fim (passando da meia-noite, conta até o dia seguinte).
function horasEntre(inicio, fim) {
  if (!inicio || !fim) return 0;
  const [h1, m1] = inicio.split(':').map(Number);
  const [h2, m2] = fim.split(':').map(Number);
  let min = (h2 * 60 + m2) - (h1 * 60 + m1);
  if (min < 0) min += 24 * 60;
  return Math.round((min / 60) * 100) / 100;
}
const hora = (v, campo) => {
  const s = String(v ?? '').trim();
  if (!s) return null;
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) throw erro(400, `"${campo}" deve estar no formato HH:MM.`);
  return s;
};

rotasManutencao.post('/manutencao/oms/:id/registros', mutacao(async (ctx, req) => {
  const { q, user, auditar, avisar, notificar } = ctx;
  const { om, papel } = await lerOmParaGravar(q, user, id(req.params.id), null);
  if (!executa(om, papel, user)) throw erro(403, 'Só o técnico da OM (ou o gestor) registra o serviço.');
  if (!EXECUCAO.includes(om.estado)) throw erro(400, 'Registre o serviço depois da triagem e antes de finalizar.');
  if (!om.caminho) throw erro(400, 'Faça primeiro o diagnóstico e escolha o caminho da OM.');
  const b = req.body;
  const inicio = hora(b.inicio, 'Hora de início');
  const fim = hora(b.fim, 'Hora de término');
  const r = (await q.query(
    `insert into manutencao_registros (manutencao_id, tecnico_id, auxiliares, data, inicio, fim, horas, causa, servico, referencia, componentes, criado_por)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) returning *`,
    [om.id, om.tecnico_id || user.id, texto(b.auxiliares, 'Auxiliares', { max: 300 }), dataISO(b.data || hojeISO(), 'Data do serviço'),
      inicio, fim, horasEntre(inicio, fim), textoLongo(b.causa, 'Causa do problema', { max: 2000 }),
      textoLongo(b.servico, 'Serviço realizado', { max: 4000, obrigatorio: true }), texto(b.referencia, 'Referência técnica', { max: 500 }),
      textoLongo(b.componentes, 'Componentes trocados', { max: 2000 }), user.id],
  )).rows[0];
  await iniciarServico(ctx, om);
  await q.query('update manutencoes set atualizado_em = now(), versao = versao + 1 where id = $1', [om.id]);
  await vincularAnexos(q, user, b.anexos, 'manutencao', om.id);
  await auditar('manutencao', om.id, 'Serviço registrado', null, { rotulo: rotulo(om), data: r.data, horas: Number(r.horas) }, r.servico.slice(0, 300));
  await notificar([om.solicitante_id], { titulo: `${om.codigo}: serviço registrado em ${om.equipamento_nome}`, texto: r.servico.slice(0, 200), link: `om?id=${om.id}`, email: false });
  avisar('manutencao', om.id);
  return { status: 201, corpo: r };
}));

// Aguardando peça e retomar (o pedido de compra pela OM já coloca em Aguardando peça).
rotasManutencao.post('/manutencao/oms/:id/estado', mutacao(async (ctx, req) => {
  const { q, user, auditar, avisar, notificar } = ctx;
  const { om, papel } = await lerOmParaGravar(q, user, id(req.params.id), req.body.versao);
  if (!executa(om, papel, user)) throw erro(403, 'Só o técnico da OM (ou o gestor) muda a situação.');
  const estado = opcao(req.body.estado, ['AGUARDANDO_PECA', 'EM_ANDAMENTO'], 'Situação');
  const valido = (estado === 'AGUARDANDO_PECA' && om.estado === 'EM_ANDAMENTO')
    || (estado === 'EM_ANDAMENTO' && ['AGUARDANDO_PECA', 'AGUARDANDO_TERCEIRO'].includes(om.estado));
  if (!valido) throw erro(400, `A ${om.codigo} está ${ESTADOS[om.estado].toLowerCase()}.`);
  const m = texto(req.body.motivo, 'Comentário', { max: 500 });
  await q.query('update manutencoes set estado = $2, aguardando_desde = now(), atualizado_em = now(), versao = versao + 1 where id = $1', [om.id, estado]);
  await registrarDecisao(q, { entidade: 'manutencao', entidadeId: om.id, etapa: 'SITUACAO', resultado: estado, motivo: m, usuarioId: user.id });
  await auditar('manutencao', om.id, estado === 'AGUARDANDO_PECA' ? 'Aguardando peça' : 'Serviço retomado', { rotulo: rotulo(om), estado: ESTADOS[om.estado] }, { estado: ESTADOS[estado] }, m);
  await notificar([om.solicitante_id, ...await idsGestores(q)], { titulo: `${om.codigo}: ${ESTADOS[estado].toLowerCase()} (${om.equipamento_nome})`, texto: m, link: `om?id=${om.id}`, email: false });
  avisar('manutencao', om.id);
  return { corpo: { ok: true } };
}));

// Itens com saldo para usar como peça (o técnico não precisa de acesso ao Inventário).
// Também para quem atende uma OM aberta sem estar no grupo de técnicos.
rotasManutencao.get('/manutencao/pecas-estoque', async (req, res) => {
  const db = await obterBanco();
  const papel = await papelManutencao(db, req.user);
  const atende = (await db.query(`select 1 from manutencoes where tecnico_id = $1 and estado in ${ABERTAS_SQL} limit 1`, [req.user.id])).rows.length > 0;
  if (!papel.ve_tudo && !atende) throw erro(403, 'Só quem atende uma manutenção usa as peças do estoque.');
  res.json((await db.query(
    `select * from (select e.id, e.codigo, e.nome, e.categoria, e.unidade, e.serie, e.manutencao, ${SALDO_SQL} as saldo, l.caminho as local_nome
       from estoque_itens e left join locais l on l.id = e.local_id where e.ativo) x where x.saldo > 0 order by x.nome, x.codigo limit 3000`,
  )).rows);
});

// Peça tirada do estoque para a OM: baixa no inventário, lançada no centro Manutenção.
rotasManutencao.post('/manutencao/oms/:id/pecas-estoque', mutacao(async (ctx, req) => {
  const { q, user, auditar, avisar } = ctx;
  const { om, papel } = await lerOmParaGravar(q, user, id(req.params.id), null);
  if (!executa(om, papel, user)) throw erro(403, 'Só o técnico da OM (ou o gestor) usa peças do estoque.');
  if (!EXECUCAO.includes(om.estado)) throw erro(400, 'Use peças do estoque depois da triagem e antes de finalizar.');
  const centro = await centroManutencao(q);
  const p = (await q.query('select * from estoque_itens where id = $1 for update', [id(req.body.estoque_id, 'Peça')])).rows[0];
  if (!p) throw erro(404, 'Peça não encontrada no inventário.');
  if (p.id === om.estoque_id) throw erro(400, 'A peça não pode ser o próprio equipamento da OM.');
  const saldo = await saldoItem(q, p.id);
  if (saldo <= 0) throw erro(400, `${p.nome} está sem saldo disponível.`);
  const quantidade = p.manutencao ? saldo : decimal(req.body.quantidade, 'Quantidade', { min: 0.001, casas: 3 });
  if (quantidade > saldo + 0.0005) throw erro(400, `Quantidade acima do disponível (${saldo} ${p.unidade}).`);
  await conferirQuantidade(q, p.unidade, quantidade);
  const obs = `Peça da ${om.codigo} (${om.equipamento_nome})${req.body.observacao ? `. ${texto(req.body.observacao, 'Observação', { max: 300 })}` : ''}`;
  const mov = (await q.query(
    `insert into estoque_movimentos (item_id, tipo, quantidade, centro_id, data, observacao, usuario_id, manutencao_id)
     values ($1, 'BAIXA', $2, $3, $4, $5, $6, $7) returning *`,
    [p.id, quantidade, centro.id, hojeISO(), obs, user.id, om.id],
  )).rows[0];
  await q.query('update estoque_itens set atualizado_em = now(), versao = versao + 1 where id = $1', [p.id]);
  await auditar('estoque', p.id, 'Baixa de estoque', { rotulo: `${p.codigo} ${p.nome}`, saldo }, { saldo: Math.round((saldo - quantidade) * 1000) / 1000, destino: centro.nome, quantidade }, obs);
  await auditar('manutencao', om.id, 'Peça do estoque usada', null, { rotulo: rotulo(om), peca: `${p.codigo} ${p.nome}`, quantidade });
  await q.query('update manutencoes set atualizado_em = now(), versao = versao + 1 where id = $1', [om.id]);
  avisar('estoque', p.id);
  avisar('manutencao', om.id);
  return { status: 201, corpo: mov };
}));

rotasManutencao.post('/manutencao/oms/:id/anexos', mutacao(async (ctx, req) => {
  const { q, user, auditar, avisar } = ctx;
  const { om } = await lerOmParaGravar(q, user, id(req.params.id), null);
  const n = await vincularAnexos(q, user, req.body.anexos, 'manutencao', om.id);
  if (!n) throw erro(400, 'Escolha ao menos um arquivo.');
  await auditar('manutencao', om.id, 'Anexos incluídos', null, { rotulo: rotulo(om), anexos: n });
  avisar('manutencao', om.id);
  return { status: 201, corpo: { anexos: n } };
}));

// Finalizar: situação final do equipamento; preventiva recalcula a próxima data do plano.
rotasManutencao.post('/manutencao/oms/:id/finalizar', mutacao(async (ctx, req) => {
  const { q, user, auditar, avisar, notificar } = ctx;
  const { om, papel } = await lerOmParaGravar(q, user, id(req.params.id), req.body.versao);
  if (!executa(om, papel, user)) throw erro(403, 'Só o técnico da OM (ou o gestor) finaliza.');
  if (!EXECUCAO.includes(om.estado)) throw erro(400, `A ${om.codigo} está ${ESTADOS[om.estado].toLowerCase()}.`);
  if (!om.caminho) throw erro(400, 'Faça primeiro o diagnóstico e escolha o caminho da OM.');
  if (!om.registros) throw erro(400, 'Registre o serviço feito antes de finalizar.');
  const final = opcao(req.body.situacao_final, ['OPERACIONAL', 'RESTRICAO', 'INOPERANTE', 'DESCARTADO'], 'Situação do equipamento depois da manutenção');
  const conclusao = textoLongo(req.body.conclusao, 'Conclusão', { max: 2000 });
  await q.query(
    `update manutencoes set estado = 'FINALIZADA', situacao_final = $2, conclusao = $3, finalizada_em = now(),
       iniciada_em = coalesce(iniciada_em, now()), atualizado_em = now(), versao = versao + 1 where id = $1`,
    [om.id, final, conclusao],
  );
  const e = (await q.query('select * from estoque_itens where id = $1 for update', [om.estoque_id])).rows[0];
  // Outra OM do equipamento ainda em execução: ele continua em manutenção (a não ser que tenha sido descartado).
  const situacao = final !== 'DESCARTADO' && await outraEmExecucao(q, e.id, om.id) ? 'EM_MANUTENCAO' : final;
  await mudarSituacao(ctx, e, situacao, `${om.codigo} finalizada`);
  // Preventiva: atualiza a última e a próxima data do plano.
  let plano = null;
  if (om.plano_id) {
    const p = (await q.query('select * from manutencao_planos where id = $1 for update', [om.plano_id])).rows[0];
    const ultima = (await q.query('select max(data) as d from manutencao_registros where manutencao_id = $1', [om.id])).rows[0].d || hojeISO();
    const proxima = somarPeriodo(ultima, p.periodicidade, p.unidade);
    plano = (await q.query('update manutencao_planos set ultima = $2, proxima = $3, atualizado_em = now(), versao = versao + 1 where id = $1 returning *', [p.id, ultima, proxima])).rows[0];
    await auditar('manutencao_plano', p.id, 'Próxima preventiva recalculada', { rotulo: p.atividade, ultima: p.ultima, proxima: p.proxima }, { ultima, proxima });
  }
  await registrarDecisao(q, { entidade: 'manutencao', entidadeId: om.id, etapa: 'FINALIZACAO', resultado: 'FINALIZADA', motivo: conclusao, usuarioId: user.id });
  await auditar('manutencao', om.id, 'OM finalizada', { rotulo: rotulo(om), estado: ESTADOS[om.estado] }, { estado: ESTADOS.FINALIZADA, situacao_final: SITUACOES[final] }, conclusao);
  await notificar([om.solicitante_id, ...await idsGestores(q)], {
    titulo: `${om.codigo}: manutenção de ${om.equipamento_nome} finalizada`,
    texto: `Equipamento ${SITUACOES[final].toLowerCase()}.${conclusao ? ` ${conclusao}` : ''}`,
    link: `om?id=${om.id}`,
  });
  avisar('manutencao', om.id);
  return { corpo: { ok: true, plano } };
}));

// Cancelar: o gestor a qualquer momento; quem pediu, enquanto está Em análise.
rotasManutencao.post('/manutencao/oms/:id/cancelar', mutacao(async (ctx, req) => {
  const { q, user, auditar, avisar, notificar } = ctx;
  const { om, papel } = await lerOmParaGravar(q, user, id(req.params.id), req.body.versao);
  exigirAberta(om);
  if (!papel.gestor && !(om.solicitante_id === user.id && om.estado === 'EM_ANALISE')) {
    throw erro(403, 'Quem pediu cancela enquanto a OM está em análise; depois, só o gestor de manutenção.');
  }
  const m = motivo(req.body.motivo);
  await q.query(`update manutencoes set estado = 'CANCELADA', motivo_cancelamento = $2, finalizada_em = now(), atualizado_em = now(), versao = versao + 1 where id = $1`, [om.id, m]);
  // Sem outra OM aberta do equipamento, ele volta a como estava antes desta OM.
  const outra = (await q.query(`select 1 from manutencoes where estoque_id = $1 and id <> $2 and estado in ${ABERTAS_SQL} limit 1`, [om.estoque_id, om.id])).rows[0];
  if (!outra) {
    const e = (await q.query('select * from estoque_itens where id = $1 for update', [om.estoque_id])).rows[0];
    if (e.situacao !== 'DESCARTADO') await mudarSituacao(ctx, e, om.situacao_anterior, `${om.codigo} cancelada`);
  }
  await registrarDecisao(q, { entidade: 'manutencao', entidadeId: om.id, etapa: 'CANCELAMENTO', resultado: 'CANCELADA', motivo: m, usuarioId: user.id });
  await auditar('manutencao', om.id, 'OM cancelada', { rotulo: rotulo(om), estado: ESTADOS[om.estado] }, { estado: ESTADOS.CANCELADA }, m);
  await notificar([om.solicitante_id, om.tecnico_id, ...await idsGestores(q)], { titulo: `${om.codigo}: manutenção de ${om.equipamento_nome} cancelada`, texto: `Motivo: ${m}`, link: `om?id=${om.id}` });
  avisar('manutencao', om.id);
  return { corpo: { ok: true } };
}));

// ---------------- Planos preventivos ----------------
function lerPlano(b) {
  const periodicidade = inteiro(b.periodicidade, 'Periodicidade', { min: 1, max: 3650 });
  const unidade = opcao(b.unidade, ['DIAS', 'SEMANAS', 'MESES'], 'Unidade da periodicidade');
  const ultima = dataISO(b.ultima, 'Última manutenção', { obrigatorio: false });
  const proxima = dataISO(b.proxima, 'Próxima manutenção', { obrigatorio: false }) || (ultima ? somarPeriodo(ultima, periodicidade, unidade) : null);
  if (!proxima) throw erro(400, 'Informe a próxima manutenção (ou a última, para o sistema calcular).');
  const tempo = b.tempo_estimado === '' || b.tempo_estimado == null ? null : decimal(b.tempo_estimado, 'Tempo estimado (h)', { max: 9999 });
  return {
    atividade: texto(b.atividade, 'Atividade', { max: 200, obrigatorio: true }), periodicidade, unidade,
    checklist: textoLongo(b.checklist, 'Checklist', { max: 4000 }), tempo_estimado: tempo,
    responsavel_id: idOpcional(b.responsavel_id, 'Responsável'), ultima, proxima,
    observacoes: textoLongo(b.observacoes, 'Observações', { max: 2000 }),
  };
}

const SELECT_PLANO = `select p.*, e.nome as equipamento_nome, e.codigo as equipamento_codigo, e.situacao as equipamento_situacao,
    u.nome as responsavel_nome,
    (select m.id from manutencoes m where m.plano_id = p.id and m.estado in ${ABERTAS_SQL} limit 1) as om_aberta_id,
    (select m.codigo from manutencoes m where m.plano_id = p.id and m.estado in ${ABERTAS_SQL} limit 1) as om_aberta_codigo
  from manutencao_planos p join estoque_itens e on e.id = p.estoque_id left join usuarios u on u.id = p.responsavel_id`;

rotasManutencao.get('/manutencao/planos', async (req, res) => {
  const db = await obterBanco();
  await exigirGestao(db, req.user);
  const hoje = hojeISO();
  res.json((await db.query(`${SELECT_PLANO} order by p.ativo desc, p.proxima`)).rows.map((p) => ({ ...p, status: p.ativo ? statusPlano(p.proxima, hoje) : 'INATIVO' })));
});

rotasManutencao.post('/manutencao/planos', mutacao(async ({ q, user, auditar, avisar }, req) => {
  await exigirGestor(q, user);
  const e = await equipamentoOu404(q, id(req.body.estoque_id, 'Equipamento'));
  const d = lerPlano(req.body);
  const p = (await q.query(
    `insert into manutencao_planos (estoque_id, atividade, periodicidade, unidade, checklist, tempo_estimado, responsavel_id, ultima, proxima, observacoes, criado_por)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning *`,
    [e.id, d.atividade, d.periodicidade, d.unidade, d.checklist, d.tempo_estimado, d.responsavel_id, d.ultima, d.proxima, d.observacoes, user.id],
  )).rows[0];
  await auditar('manutencao_plano', p.id, 'Plano preventivo criado', null, { rotulo: `${e.codigo} ${d.atividade}`, ...d });
  avisar('manutencao_plano', p.id);
  return { status: 201, corpo: p };
}));

rotasManutencao.put('/manutencao/planos/:id', mutacao(async ({ q, user, auditar, avisar }, req) => {
  await exigirGestor(q, user);
  const atual = (await q.query('select * from manutencao_planos where id = $1 for update', [id(req.params.id)])).rows[0];
  if (!atual) throw erro(404, 'Plano não encontrado.');
  if (atual.versao !== versao(req.body.versao)) throw erro(409, 'Outra pessoa alterou este plano. A tela foi atualizada.');
  const d = { ...lerPlano(req.body), ativo: req.body.ativo === undefined ? atual.ativo : bool(req.body.ativo) };
  const m = motivo(req.body.motivo);
  const novo = (await q.query(
    `update manutencao_planos set atividade = $2, periodicidade = $3, unidade = $4, checklist = $5, tempo_estimado = $6, responsavel_id = $7,
       ultima = $8, proxima = $9, observacoes = $10, ativo = $11, atualizado_em = now(), versao = versao + 1 where id = $1 returning *`,
    [atual.id, d.atividade, d.periodicidade, d.unidade, d.checklist, d.tempo_estimado, d.responsavel_id, d.ultima, d.proxima, d.observacoes, d.ativo],
  )).rows[0];
  await auditar('manutencao_plano', atual.id, 'Plano preventivo alterado', { ...atual, rotulo: atual.atividade }, novo, m);
  avisar('manutencao_plano', atual.id);
  return { corpo: novo };
}));

// ---------------- Calendário ----------------
// Mês AAAA-MM: preventivas programadas (com as repetições do plano dentro do mês) e OMs
// (data prevista, abertura das abertas e finalização das encerradas).
rotasManutencao.get('/manutencao/calendario', async (req, res) => {
  const db = await obterBanco();
  await exigirGestao(db, req.user);
  const mes = /^\d{4}-\d{2}$/.test(String(req.query.mes || '')) ? req.query.mes : hojeISO().slice(0, 7);
  const ini = `${mes}-01`;
  const [a, mm] = mes.split('-').map(Number);
  const fim = new Date(Date.UTC(a, mm, 0)).toISOString().slice(0, 10);
  const hoje = hojeISO();
  const eventos = [];
  const planos = (await db.query(`${SELECT_PLANO} where p.ativo and p.proxima <= $1`, [fim])).rows;
  for (const p of planos) {
    let d = String(p.proxima).slice(0, 10);
    for (let n = 0; d <= fim && n < 400; n++) {
      if (d >= ini) {
        eventos.push({
          data: d, tipo: 'PREVENTIVA', titulo: `${p.equipamento_nome}: ${p.atividade}`, plano_id: p.id, estoque_id: p.estoque_id,
          om_id: n === 0 ? p.om_aberta_id : null, status: n === 0 ? statusPlano(d, hoje) : 'PROJETADA',
        });
      }
      d = somarPeriodo(d, p.periodicidade, p.unidade);
    }
  }
  const oms = (await db.query(
    `${SELECT_OM} where (m.data_prevista between $1 and $2)
        or (m.data_prevista is null and m.estado in ${ABERTAS_SQL} and (m.criado_em at time zone 'America/Sao_Paulo')::date between $1 and $2)
        or (m.estado = 'FINALIZADA' and (m.finalizada_em at time zone 'America/Sao_Paulo')::date between $1 and $2)`, [ini, fim],
  )).rows;
  for (const o of oms) {
    if (o.plano_id && ABERTAS.includes(o.estado) && eventos.some((x) => x.om_id === o.id)) continue; // já está na preventiva
    const data = o.estado === 'FINALIZADA' && !(o.data_prevista && String(o.data_prevista) >= ini && String(o.data_prevista) <= fim)
      ? new Date(new Date(o.finalizada_em).getTime() - 3 * 3600 * 1000).toISOString().slice(0, 10)
      : String(o.data_prevista || new Date(new Date(o.criado_em).getTime() - 3 * 3600 * 1000).toISOString()).slice(0, 10);
    eventos.push({ data, tipo: o.estado === 'FINALIZADA' ? 'FINALIZADA' : ehCorretiva(o.tipo) ? 'CORRETIVA' : 'OM', titulo: `${o.codigo} ${o.equipamento_nome}`, om_id: o.id, estado: o.estado, prioridade: o.prioridade });
  }
  eventos.sort((x, y) => x.data.localeCompare(y.data));
  res.json({ mes, eventos });
});

// ---------------- Indicadores ----------------
rotasManutencao.get('/manutencao/indicadores', async (req, res) => {
  const db = await obterBanco();
  await exigirGestao(db, req.user);
  const hoje = hojeISO();
  const de = dataISO(req.query.de || `${String(Number(hoje.slice(0, 4)) - 1)}${hoje.slice(4)}`, 'De');
  const ate = dataISO(req.query.ate || hoje, 'Até');
  const periodo = `(m.criado_em at time zone 'America/Sao_Paulo')::date between $1 and $2`;
  const [equip, oms, porTipo, porEstado, custoEquip, falhas, mtbf, planos, porCaminho, terceiros] = await Promise.all([
    db.query(`select e.id, e.situacao, ${BLOQUEIO_SQL('e')} as bloqueio from estoque_itens e where e.manutencao and e.ativo and e.situacao <> 'DESCARTADO'`),
    db.query(`select count(*)::int as total,
                count(*) filter (where m.estado = 'FINALIZADA')::int as finalizadas,
                avg(extract(epoch from (m.finalizada_em - m.criado_em)) / 86400) filter (where m.estado = 'FINALIZADA') as lead_time_dias,
                avg((select sum(r.horas) from manutencao_registros r where r.manutencao_id = m.id)) filter (where m.estado = 'FINALIZADA' and m.tipo in ('CORRETIVA_EMERGENCIAL', 'CORRETIVA_PROGRAMADA')) as mttr_horas,
                coalesce(sum(${CUSTO_SQL('m')}), 0) as custo
               from manutencoes m where ${periodo} and m.estado <> 'CANCELADA'`, [de, ate]),
    db.query(`select m.tipo, count(*)::int as n from manutencoes m where ${periodo} and m.estado <> 'CANCELADA' group by 1 order by 2 desc`, [de, ate]),
    db.query(`select m.estado, count(*)::int as n from manutencoes m where m.estado in ${ABERTAS_SQL} group by 1`),
    db.query(`select e.nome || ' (' || e.codigo || ')' as rotulo, sum(${CUSTO_SQL('m')}) as valor
                from manutencoes m join estoque_itens e on e.id = m.estoque_id where ${periodo} and m.estado <> 'CANCELADA'
               group by 1 having sum(${CUSTO_SQL('m')}) > 0 order by 2 desc limit 8`, [de, ate]),
    db.query(`select e.nome || ' (' || e.codigo || ')' as rotulo, count(*)::int as valor
                from manutencoes m join estoque_itens e on e.id = m.estoque_id
               where ${periodo} and m.estado <> 'CANCELADA' and m.tipo in ('CORRETIVA_EMERGENCIAL', 'CORRETIVA_PROGRAMADA')
               group by 1 order by 2 desc limit 8`, [de, ate]),
    // MTBF: média dos intervalos entre corretivas seguidas do mesmo equipamento.
    db.query(`select avg(intervalo) as dias from (
                select extract(epoch from (m.criado_em - lag(m.criado_em) over (partition by m.estoque_id order by m.criado_em))) / 86400 as intervalo
                  from manutencoes m where m.tipo in ('CORRETIVA_EMERGENCIAL', 'CORRETIVA_PROGRAMADA') and m.estado <> 'CANCELADA') x
               where intervalo is not null`),
    db.query('select proxima from manutencao_planos where ativo'),
    // Por caminho: quantas OMs, quantas finalizadas, tempo médio até finalizar e custo.
    db.query(`select coalesce(m.caminho, 'SEM') as caminho, count(*)::int as oms,
                count(*) filter (where m.estado = 'FINALIZADA')::int as finalizadas,
                avg(extract(epoch from (m.finalizada_em - m.criado_em)) / 86400) filter (where m.estado = 'FINALIZADA') as lead_time_dias,
                coalesce(sum(${CUSTO_SQL('m')}), 0) as custo
               from manutencoes m where ${periodo} and m.estado <> 'CANCELADA' group by 1`, [de, ate]),
    // Gasto com terceiros (serviços comprados pelas OMs), por equipamento.
    db.query(`select e.nome || ' (' || e.codigo || ')' as rotulo, sum(co.valor_total) as valor
                from manutencoes m join estoque_itens e on e.id = m.estoque_id
                join pedidos pd on pd.manutencao_id = m.id join pedido_itens i on i.pedido_id = pd.id
                join compras co on co.item_id = i.id and co.situacao <> 'CANCELADO'
               where ${periodo} and m.estado <> 'CANCELADA' and ${SERVICO_SQL('i')}
               group by 1 order by 2 desc`, [de, ate]),
  ]);
  const total = equip.rows.length;
  const livres = equip.rows.filter((e) => !e.bloqueio).length;
  const o = oms.rows[0];
  const statusPlanos = { EM_DIA: 0, VENCE: 0, ATRASADA: 0 };
  planos.rows.forEach((p) => { statusPlanos[statusPlano(p.proxima, hoje)] += 1; });
  const tipos = Object.fromEntries(porTipo.rows.map((r) => [r.tipo, r.n]));
  const preventivas = (tipos.PREVENTIVA || 0) + (tipos.PREDITIVA || 0) + (tipos.PROATIVA || 0);
  const corretivas = (tipos.CORRETIVA_EMERGENCIAL || 0) + (tipos.CORRETIVA_PROGRAMADA || 0);
  res.json({
    de, ate,
    equipamentos: total,
    disponiveis: livres,
    disponibilidade: total ? Math.round((livres / total) * 1000) / 10 : null,
    oms: o.total,
    finalizadas: o.finalizadas,
    lead_time_dias: o.lead_time_dias == null ? null : Math.round(Number(o.lead_time_dias) * 10) / 10,
    mttr_horas: o.mttr_horas == null ? null : Math.round(Number(o.mttr_horas) * 10) / 10,
    mtbf_dias: mtbf.rows[0].dias == null ? null : Math.round(Number(mtbf.rows[0].dias) * 10) / 10,
    custo: Number(o.custo),
    preventivas, corretivas,
    por_tipo: porTipo.rows.map((r) => ({ rotulo: TIPOS[r.tipo], valor: r.n })),
    abertas_por_estado: porEstado.rows.map((r) => ({ rotulo: ESTADOS[r.estado], valor: r.n })),
    custo_por_equipamento: custoEquip.rows.map((r) => ({ rotulo: r.rotulo, valor: Number(r.valor) })),
    mais_falham: falhas.rows,
    planos: statusPlanos,
    por_caminho: ['INTERNO', 'COMPRA', 'TERCEIRO', 'SEM'].map((c) => {
      const r = porCaminho.rows.find((x) => x.caminho === c);
      return {
        caminho: c, rotulo: CAMINHOS[c] || 'Sem diagnóstico', oms: r?.oms || 0, finalizadas: r?.finalizadas || 0,
        lead_time_dias: r?.lead_time_dias == null ? null : Math.round(Number(r.lead_time_dias) * 10) / 10, custo: Number(r?.custo || 0),
      };
    }).filter((x) => x.caminho !== 'SEM' || x.oms > 0),
    custo_terceiros: terceiros.rows.reduce((t, r) => t + Number(r.valor), 0),
    terceiros_por_equipamento: terceiros.rows.slice(0, 8).map((r) => ({ rotulo: r.rotulo, valor: Number(r.valor) })),
  });
});

// ---------------- Exportação (Excel) ----------------
rotasManutencao.get('/manutencao/exportar', async (req, res) => {
  const db = await obterBanco();
  await exigirVeTudo(db, req.user);
  const linhas = (await db.query(`${SELECT_OM.replace('select m.*,', `select m.*, ${CUSTO_SQL('m')} as custo,`)} order by m.id desc`)).rows;
  const data = (v) => (v ? new Date(v).toISOString().slice(0, 10) : '');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="manutencoes-${hojeISO()}.csv"`);
  res.send(csv([
    ['OM', 'codigo'], ['Equipamento', 'equipamento_nome'], ['ID do equipamento', 'equipamento_codigo'], ['Equipamento principal', 'pai_nome'],
    ['Tipo', (l) => TIPOS[l.tipo]], ['Prioridade', (l) => PRIORIDADES[l.prioridade]], ['Situação', (l) => ESTADOS[l.estado]],
    ['Caminho', (l) => (l.caminho ? CAMINHOS[l.caminho] : '')], ['Diagnóstico', 'diagnostico'],
    ['Solicitante', 'solicitante_nome'], ['Técnico', 'tecnico_nome'], ['Aberta em', (l) => data(l.criado_em)], ['Data prevista', 'data_prevista'],
    ['Finalizada em', (l) => data(l.finalizada_em)], ['Horas de serviço', (l) => Number(l.horas)], ['Custo', (l) => Number(l.custo)],
    ['Situação final do equipamento', (l) => (l.situacao_final ? SITUACOES[l.situacao_final] : '')], ['Descrição', 'descricao'], ['Conclusão', 'conclusao'],
  ], linhas));
});

// ---------------- FAQ (base de conhecimento) ----------------
rotasManutencao.get('/manutencao/faq', async (req, res) => {
  const db = await obterBanco();
  const valores = [];
  const filtros = ['f.ativo'];
  if (req.query.estoque_id) {
    valores.push(id(req.query.estoque_id, 'Equipamento'));
    filtros.push(`(f.estoque_id = $${valores.length} or f.estoque_id = (select pai_id from estoque_itens where id = $${valores.length})
      or (f.estoque_id is null and f.categoria <> '' and lower(f.categoria) = (select lower(categoria) from estoque_itens where id = $${valores.length})))`);
  }
  res.json((await db.query(
    `select f.*, e.nome as equipamento_nome, e.codigo as equipamento_codigo, u.nome as criado_por_nome, m.codigo as om_codigo,
            (select json_agg(json_build_object('id', d.id, 'nome', d.nome, 'mime', d.mime) order by d.id) from documentos d
              where d.entidade = 'faq' and d.entidade_id = f.id and d.ativo) as anexos
       from manutencao_faq f left join estoque_itens e on e.id = f.estoque_id left join usuarios u on u.id = f.criado_por
       left join manutencoes m on m.id = f.manutencao_id
      where ${filtros.join(' and ')} order by f.atualizado_em desc limit 500`, valores,
  )).rows);
});

// O FAQ é mantido pelo gestor e pelo grupo de técnicos. Quem atendeu uma OM finalizada também
// pode transformá-la em FAQ (só na inclusão, com a OM ligada).
async function exigirEditaFaq(q, user, omId = null) {
  const p = await papelManutencao(q, user);
  if (p.gestor || p.tecnico) return;
  if (omId) {
    const om = (await q.query('select tecnico_id, estado from manutencoes where id = $1', [omId])).rows[0];
    if (om && om.tecnico_id === user.id && om.estado === 'FINALIZADA') return;
  }
  throw erro(403, 'O FAQ é mantido pelo gestor e pelos técnicos de manutenção.');
}

function lerFaq(b) {
  const estoqueId = idOpcional(b.estoque_id, 'Equipamento');
  const categoria = texto(b.categoria, 'Categoria', { max: 60 });
  if (!estoqueId && !categoria) throw erro(400, 'Escolha o equipamento ou a categoria a que a pergunta se aplica.');
  return {
    estoque_id: estoqueId, categoria,
    problema: texto(b.problema, 'Problema', { max: 300, obrigatorio: true }),
    causa: textoLongo(b.causa, 'Causa', { max: 2000 }),
    solucao: textoLongo(b.solucao, 'Solução', { max: 4000, obrigatorio: true }),
  };
}

rotasManutencao.post('/manutencao/faq', mutacao(async ({ q, user, auditar, avisar }, req) => {
  const omId = idOpcional(req.body.manutencao_id, 'OM');
  await exigirEditaFaq(q, user, omId);
  const d = lerFaq(req.body);
  if (d.estoque_id) await equipamentoOu404(q, d.estoque_id);
  const f = (await q.query(
    `insert into manutencao_faq (estoque_id, categoria, problema, causa, solucao, manutencao_id, criado_por)
     values ($1, $2, $3, $4, $5, $6, $7) returning *`,
    [d.estoque_id, d.categoria, d.problema, d.causa, d.solucao, omId, user.id],
  )).rows[0];
  await vincularAnexos(q, user, req.body.anexos, 'faq', f.id);
  await auditar('manutencao_faq', f.id, 'Pergunta incluída no FAQ', null, { rotulo: d.problema, ...d });
  avisar('manutencao_faq', f.id);
  return { status: 201, corpo: f };
}));

rotasManutencao.put('/manutencao/faq/:id', mutacao(async ({ q, user, auditar, avisar }, req) => {
  await exigirEditaFaq(q, user);
  const atual = (await q.query('select * from manutencao_faq where id = $1 for update', [id(req.params.id)])).rows[0];
  if (!atual) throw erro(404, 'Pergunta não encontrada.');
  if (atual.versao !== versao(req.body.versao)) throw erro(409, 'Outra pessoa alterou esta pergunta. A tela foi atualizada.');
  const ativo = req.body.ativo === undefined ? true : bool(req.body.ativo);
  const d = ativo ? lerFaq(req.body) : { estoque_id: atual.estoque_id, categoria: atual.categoria, problema: atual.problema, causa: atual.causa, solucao: atual.solucao };
  const novo = (await q.query(
    `update manutencao_faq set estoque_id = $2, categoria = $3, problema = $4, causa = $5, solucao = $6, ativo = $7,
       atualizado_em = now(), versao = versao + 1 where id = $1 returning *`,
    [atual.id, d.estoque_id, d.categoria, d.problema, d.causa, d.solucao, ativo],
  )).rows[0];
  if (ativo) await vincularAnexos(q, user, req.body.anexos, 'faq', atual.id);
  await auditar('manutencao_faq', atual.id, ativo ? 'Pergunta do FAQ alterada' : 'Pergunta retirada do FAQ', { ...atual, rotulo: atual.problema }, novo);
  avisar('manutencao_faq', atual.id);
  return { corpo: novo };
}));
