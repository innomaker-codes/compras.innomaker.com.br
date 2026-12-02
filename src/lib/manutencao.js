// Regras do módulo Manutenção (docs/manutencao.md).
// Papéis: qualquer funcionário solicita; o técnico tem a área "manutencao"; o gestor é o Gerente do
// centro de custo Manutenção (ou o substituto dele); o Diretor desse centro e o ADM veem tudo.
import { erro } from './http.js';
import { idsComArea } from './auth.js';
import { proximo, pad } from './codigos.js';
import { podeAprovarPor, comSubstitutos, registrarDecisao } from './regras.js';

export const TIPOS = {
  PREVENTIVA: 'Preventiva', CORRETIVA_EMERGENCIAL: 'Corretiva emergencial', CORRETIVA_PROGRAMADA: 'Corretiva programada',
  PREDITIVA: 'Preditiva / inspeção', PROATIVA: 'Pró-ativa',
};
export const PRIORIDADES = { BAIXA: 'Baixa', MEDIA: 'Média', ALTA: 'Alta', CRITICA: 'Crítica' };
export const IDENTIFICACOES = {
  INSPECAO: 'Inspeção', USO: 'No uso do equipamento', FALHA: 'Falha', PREVENTIVA_PROGRAMADA: 'Preventiva programada',
  EMPRESTIMO: 'Devolução de empréstimo', OUTRO: 'Outro',
};
export const ESTADOS = {
  EM_ANALISE: 'Em análise', EM_ANDAMENTO: 'Em andamento', AGUARDANDO_PECA: 'Aguardando peça', FINALIZADA: 'Finalizada', CANCELADA: 'Cancelada',
};
export const SITUACOES = {
  OPERACIONAL: 'Operacional', RESTRICAO: 'Operacional com restrição', EM_MANUTENCAO: 'Em manutenção', INOPERANTE: 'Inoperante', DESCARTADO: 'Descartado',
};
export const ABERTAS = ['EM_ANALISE', 'EM_ANDAMENTO', 'AGUARDANDO_PECA'];
export const ABERTAS_SQL = `('EM_ANALISE', 'EM_ANDAMENTO', 'AGUARDANDO_PECA')`;
const CORRETIVAS = ['CORRETIVA_EMERGENCIAL', 'CORRETIVA_PROGRAMADA'];
export const ehCorretiva = (tipo) => CORRETIVAS.includes(tipo);
// Situações em que o equipamento não pode ser usado (nem emprestado).
export const PARADAS = ['EM_MANUTENCAO', 'INOPERANTE', 'DESCARTADO'];
export const DIAS_AVISO_PREVENTIVA = 7;
const GRAVIDADE = { OPERACIONAL: 0, RESTRICAO: 1, EM_MANUTENCAO: 2, INOPERANTE: 3, DESCARTADO: 4 };

// Motivo de o equipamento não poder ser usado: ele mesmo parado, ou um componente que impede o uso
// do principal em manutenção ou inoperante. Nulo quando está liberado. `e` é o alias da tabela.
export const BLOQUEIO_SQL = (e = 'e') => `(case
    when ${e}.situacao in ('EM_MANUTENCAO', 'INOPERANTE', 'DESCARTADO') then
      case ${e}.situacao when 'EM_MANUTENCAO' then 'Em manutenção' when 'INOPERANTE' then 'Inoperante' else 'Descartado' end
    else (select 'Componente ' || f.nome || ' (' || f.codigo || ') ' ||
                 case f.situacao when 'EM_MANUTENCAO' then 'em manutenção' else 'inoperante' end
            from estoque_itens f
           where f.pai_id = ${e}.id and f.impede_pai and f.situacao in ('EM_MANUTENCAO', 'INOPERANTE')
           order by f.codigo limit 1)
  end)`;

// Centro de custo Manutenção (área). O Gerente dele é o gestor de manutenção.
export async function centroManutencao(q, { obrigatorio = true } = {}) {
  const c = (await q.query(
    `select * from centros_custo where tipo = 'AREA' and ativo
        and translate(lower(nome), 'çã', 'ca') = 'manutencao' order by id limit 1`,
  )).rows[0];
  if (!c && obrigatorio) throw erro(400, 'Cadastre o centro de custo "Manutenção" (área) em Centros de custo, com Gerente e Diretor.');
  return c || null;
}

// Papéis da pessoa no módulo.
export async function papelManutencao(q, user) {
  const c = await centroManutencao(q, { obrigatorio: false });
  const gestor = Boolean(user.adm || (c && c.gerente_id && await podeAprovarPor(q, c.gerente_id, user.id)));
  const diretor = Boolean(c && c.diretor_id === user.id);
  // Técnico = grupo Compras_Manutencao (ou área extra): vê o Painel de ativos, as OMs, o FAQ e o Manual.
  // Qualquer funcionário pode receber uma OM na triagem; sem o grupo, atende por Minhas › Manutenção.
  const tecnico = (user.permissoes || []).includes('manutencao');
  // Gestão = gestor, Diretor e ADM: também Calendário, Planos preventivos e Indicadores.
  const gestao = gestor || diretor || Boolean(user.adm);
  return { gestor, diretor, tecnico, gestao, ve_tudo: gestao || tecnico, centro_id: c?.id || null };
}

export async function exigirGestor(q, user) {
  const p = await papelManutencao(q, user);
  if (!p.gestor) throw erro(403, 'Só o gestor de manutenção (Gerente do centro Manutenção) ou o ADM faz isso.');
  return p;
}

export async function exigirGestao(q, user) {
  const p = await papelManutencao(q, user);
  if (!p.gestao) throw erro(403, 'Esta tela é do gestor e do Diretor de manutenção.');
  return p;
}

export async function exigirVeTudo(q, user) {
  const p = await papelManutencao(q, user);
  if (!p.ve_tudo) throw erro(403, 'Esta tela é do gestor, dos técnicos e do Diretor de manutenção.');
  return p;
}

// Gestor(es) a avisar: o Gerente do centro Manutenção e quem o substitui.
export async function idsGestores(q) {
  const c = await centroManutencao(q, { obrigatorio: false });
  return c?.gerente_id ? comSubstitutos(q, [c.gerente_id]) : idsComArea(q, 'adm');
}

export async function equipamentoOu404(q, estoqueId, { paraAtualizar = false } = {}) {
  const e = (await q.query(`select * from estoque_itens where id = $1${paraAtualizar ? ' for update' : ''}`, [estoqueId])).rows[0];
  if (!e) throw erro(404, 'Equipamento não encontrado no inventário.');
  if (!e.manutencao) throw erro(400, `${e.nome} (${e.codigo}) não está marcado como passível de manutenção no inventário.`);
  return e;
}

// Troca a situação do equipamento (com auditoria). Não mexe se for a mesma.
export async function mudarSituacao(ctx, e, situacao, motivoTxt) {
  if (!situacao || e.situacao === situacao) return;
  await ctx.q.query('update estoque_itens set situacao = $2, atualizado_em = now(), versao = versao + 1 where id = $1', [e.id, situacao]);
  await ctx.auditar('estoque', e.id, 'Situação do equipamento alterada', { rotulo: `${e.codigo} ${e.nome}`, situacao: SITUACOES[e.situacao] },
    { situacao: SITUACOES[situacao] }, motivoTxt);
  ctx.avisar('estoque', e.id);
  e.situacao = situacao;
}

// Outra OM do mesmo equipamento ainda em execução (para não liberar o equipamento antes da hora).
export async function outraEmExecucao(q, estoqueId, omId) {
  return Boolean((await q.query(
    `select 1 from manutencoes where estoque_id = $1 and id <> $2 and estado in ('EM_ANDAMENTO', 'AGUARDANDO_PECA') limit 1`, [estoqueId, omId],
  )).rows[0]);
}

const rotuloOm = (om, e) => `${om.codigo} ${e.nome}`;

// Abre uma OM (solicitação, preventiva automática ou devolução de empréstimo com problema).
// d: { tipo, prioridade, identificacao, descricao, observacoes, pecas_sugeridas, situacao_informada,
//      origem, plano_id, devolucao_id, data_prevista, solicitanteId }
export async function abrirOm(ctx, e, d) {
  const { q } = ctx;
  const codigo = `OM-${pad(await proximo(q, 'om'), 4)}`;
  const om = (await q.query(
    `insert into manutencoes (codigo, estoque_id, tipo, prioridade, identificacao, origem, descricao, observacoes, pecas_sugeridas,
       situacao_anterior, situacao_informada, solicitante_id, plano_id, devolucao_id, data_prevista)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) returning *`,
    [codigo, e.id, d.tipo, d.prioridade, d.identificacao, d.origem || 'SOLICITACAO', d.descricao, d.observacoes || '', d.pecas_sugeridas || '',
      e.situacao, d.situacao_informada, d.solicitanteId, d.plano_id || null, d.devolucao_id || null, d.data_prevista || null],
  )).rows[0];
  await registrarDecisao(q, { entidade: 'manutencao', entidadeId: om.id, etapa: 'ABERTURA', resultado: 'EM_ANALISE', usuarioId: d.solicitanteId });
  // O equipamento muda na hora para o que quem pediu informou, só se for pior do que está
  // (uma preventiva não "conserta" um equipamento inoperante).
  if ((GRAVIDADE[d.situacao_informada] ?? 0) > (GRAVIDADE[e.situacao] ?? 0)) {
    await mudarSituacao(ctx, e, d.situacao_informada, `Aberta a ${codigo}`);
  }
  await ctx.auditar('manutencao', om.id, 'OM aberta', null, { rotulo: rotuloOm(om, e), tipo: TIPOS[om.tipo], prioridade: PRIORIDADES[om.prioridade] }, om.descricao);
  const emergencia = om.tipo === 'CORRETIVA_EMERGENCIAL' || om.prioridade === 'CRITICA';
  await ctx.notificar(await idsGestores(q), {
    titulo: `${codigo}: ${emergencia ? '🚨 EMERGENCIAL — ' : ''}${TIPOS[om.tipo].toLowerCase()} de ${e.nome} aguarda triagem`,
    texto: `${PRIORIDADES[om.prioridade]}. ${om.descricao.slice(0, 300)}`,
    link: `om?id=${om.id}`,
  });
  ctx.avisar('manutencao', om.id);
  return om;
}

// Próxima data de um plano a partir de uma data base.
export function somarPeriodo(baseISO, periodicidade, unidade) {
  const d = new Date(`${String(baseISO).slice(0, 10)}T12:00:00Z`);
  if (unidade === 'MESES') d.setUTCMonth(d.getUTCMonth() + periodicidade);
  else d.setUTCDate(d.getUTCDate() + periodicidade * (unidade === 'SEMANAS' ? 7 : 1));
  return d.toISOString().slice(0, 10);
}

// Situação do plano pela próxima data: em dia, vence em breve (7 dias) ou atrasada.
export function statusPlano(proximaISO, hojeISO) {
  if (!proximaISO) return 'SEM';
  const p = String(proximaISO).slice(0, 10);
  if (p < hojeISO) return 'ATRASADA';
  const limite = new Date(`${hojeISO}T12:00:00Z`);
  limite.setUTCDate(limite.getUTCDate() + DIAS_AVISO_PREVENTIVA);
  return p <= limite.toISOString().slice(0, 10) ? 'VENCE' : 'EM_DIA';
}

// Rotina diária: abre a OM preventiva dos planos que vencem em até 7 dias (uma por plano) e avisa o gestor.
// ctx igual ao das gravações ({ q, auditar, avisar, notificar }), com o "sistema" como autor.
export async function abrirPreventivasVencendo(ctx, hojeISO) {
  const { q } = ctx;
  const limite = new Date(`${hojeISO}T12:00:00Z`);
  limite.setUTCDate(limite.getUTCDate() + DIAS_AVISO_PREVENTIVA);
  const planos = (await q.query(
    `select p.*, u.id as autor from manutencao_planos p
       join estoque_itens e on e.id = p.estoque_id
       left join usuarios u on u.id = coalesce(p.responsavel_id, p.criado_por)
      where p.ativo and e.ativo and e.situacao <> 'DESCARTADO' and p.proxima <= $1
        and not exists (select 1 from manutencoes m where m.plano_id = p.id and m.estado in ${ABERTAS_SQL})
      order by p.proxima`, [limite.toISOString().slice(0, 10)],
  )).rows;
  const abertas = [];
  for (const p of planos) {
    const e = (await q.query('select * from estoque_itens where id = $1', [p.estoque_id])).rows[0];
    const om = await abrirOm(ctx, e, {
      tipo: 'PREVENTIVA', prioridade: String(p.proxima).slice(0, 10) < hojeISO ? 'ALTA' : 'MEDIA',
      identificacao: 'PREVENTIVA_PROGRAMADA', origem: 'PREVENTIVA', plano_id: p.id,
      descricao: `Preventiva programada: ${p.atividade}${p.checklist ? `\n\nChecklist:\n${p.checklist}` : ''}`,
      situacao_informada: e.situacao, data_prevista: p.proxima, solicitanteId: p.autor || p.criado_por,
    });
    abertas.push(om);
  }
  return abertas;
}

// Peça de compra entregue: se a OM ligada ao pedido não tem mais peça a caminho, volta para Em andamento.
export async function pecaEntregue(ctx, pedidoId) {
  const { q } = ctx;
  const p = (await q.query('select manutencao_id from pedidos where id = $1', [pedidoId])).rows[0];
  if (!p?.manutencao_id) return;
  const om = (await q.query('select m.*, e.nome as equipamento from manutencoes m join estoque_itens e on e.id = m.estoque_id where m.id = $1', [p.manutencao_id])).rows[0];
  if (!om || om.estado !== 'AGUARDANDO_PECA') return;
  const faltam = Number((await q.query(
    `select count(*)::int as n from pedido_itens i join pedidos pd on pd.id = i.pedido_id
      where pd.manutencao_id = $1 and i.estado not in ('RECUSADO', 'CANCELADO', 'RASCUNHO')
        and not exists (select 1 from compras co where co.item_id = i.id and co.situacao = 'ENTREGUE')`, [om.id],
  )).rows[0].n);
  const alvos = [om.tecnico_id, ...await idsGestores(q)];
  if (faltam > 0) {
    await ctx.notificar(alvos, { titulo: `${om.codigo}: chegou uma peça de ${om.equipamento}`, texto: `Ainda ${faltam > 1 ? `faltam ${faltam} peças` : 'falta 1 peça'}.`, link: `om?id=${om.id}` });
    return;
  }
  await q.query(`update manutencoes set estado = 'EM_ANDAMENTO', aguardando_desde = now(), atualizado_em = now(), versao = versao + 1 where id = $1`, [om.id]);
  await registrarDecisao(q, { entidade: 'manutencao', entidadeId: om.id, etapa: 'PECAS', resultado: 'EM_ANDAMENTO', motivo: 'Todas as peças compradas foram entregues.', usuarioId: ctx.user.id });
  await ctx.auditar('manutencao', om.id, 'Peças entregues: OM volta para Em andamento', { rotulo: `${om.codigo} ${om.equipamento}`, estado: ESTADOS.AGUARDANDO_PECA }, { estado: ESTADOS.EM_ANDAMENTO });
  await ctx.notificar(alvos, { titulo: `${om.codigo}: peças entregues, pode continuar a manutenção de ${om.equipamento}`, link: `om?id=${om.id}` });
  ctx.avisar('manutencao', om.id);
}

// Rotina diária (fora de uma requisição): abre as preventivas e avisa as pessoas em tempo real.
export async function rodarPreventivas(db, hojeISO, { emitir, emitirPara, auditarFn, notificarFn }) {
  const eventos = [];
  const avisados = [];
  const sistema = { id: null, email: 'sistema', nome: 'Sistema (preventivas)' };
  const abertas = await db.tx(async (q) => abrirPreventivasVencendo({
    q,
    user: sistema,
    auditar: (ent, entId, acao, antes, depois, motivoTxt = '') => auditarFn(q, sistema, ent, entId, acao, antes, depois, motivoTxt),
    avisar: (entidade, entidadeId) => eventos.push({ entidade, id: entidadeId }),
    notificar: async (ids, msg) => { avisados.push(...await notificarFn(q, ids, msg)); },
  }, hojeISO));
  eventos.forEach((e) => emitir('mudou', e));
  new Set(avisados).forEach((u) => emitirPara(u, 'notificacao', {}));
  return abertas;
}

// Compra de peça pela OM: o pedido fica no centro Manutenção e ligado à OM. Só o técnico da OM ou
// o gestor pedem, com a OM em execução.
export async function omParaPecas(q, user, omIdBruto, centro) {
  if (omIdBruto == null || omIdBruto === '') return null;
  const omId = Number(omIdBruto);
  if (!Number.isInteger(omId) || omId <= 0) throw erro(400, 'OM inválida.');
  const om = (await q.query('select m.*, e.nome as equipamento_nome from manutencoes m join estoque_itens e on e.id = m.estoque_id where m.id = $1 for update of m', [omId])).rows[0];
  if (!om) throw erro(404, 'Ordem de manutenção não encontrada.');
  const papel = await papelManutencao(q, user);
  if (!papel.gestor && om.tecnico_id !== user.id) throw erro(403, 'Só o técnico da OM (ou o gestor de manutenção) pede peças para ela.');
  if (!['EM_ANDAMENTO', 'AGUARDANDO_PECA'].includes(om.estado)) throw erro(400, `A ${om.codigo} precisa estar em andamento para pedir peças.`);
  const cm = await centroManutencao(q);
  if (centro.id !== cm.id) throw erro(400, `Peças da manutenção são compradas no centro de custo ${cm.nome}.`);
  return om;
}

// Depois de criar o pedido de peças: liga à OM e coloca a OM em Aguardando peça.
export async function ligarPedidoNaOm(ctx, om, pedido, enviado) {
  if (!om) return;
  const { q } = ctx;
  await q.query('update pedidos set manutencao_id = $2 where id = $1', [pedido.id, om.id]);
  if (enviado && om.estado === 'EM_ANDAMENTO') {
    await q.query(`update manutencoes set estado = 'AGUARDANDO_PECA', aguardando_desde = now(), atualizado_em = now(), versao = versao + 1 where id = $1`, [om.id]);
    await registrarDecisao(q, { entidade: 'manutencao', entidadeId: om.id, etapa: 'PECAS', resultado: 'AGUARDANDO_PECA', motivo: `Peças pedidas no ${pedido.codigo}.`, usuarioId: ctx.user.id });
  } else {
    await q.query('update manutencoes set atualizado_em = now(), versao = versao + 1 where id = $1', [om.id]);
  }
  await ctx.auditar('manutencao', om.id, 'Peças pedidas para compra', null, { rotulo: `${om.codigo} ${om.equipamento_nome}`, pedido: pedido.codigo });
  ctx.avisar('manutencao', om.id);
}
