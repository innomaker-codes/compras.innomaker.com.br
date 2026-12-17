// Painel de pendências, sino de avisos, busca única, consulta de produtos, indicadores,
// fila de e-mails e exportações para Excel (CSV).
import { Router } from 'express';
import { exigir, pode } from '../lib/auth.js';
import { mutacao } from '../lib/mutacao.js';
import { obterBanco, comoSistema } from '../db/index.js';
import {DECIDE_AJUSTE_PONTO_SQL} from '../lib/rh-ponto-aprovacao.js';
import { texto, id, erro, hojeISO } from '../lib/http.js';
import {
  CUSTOS_SQL, projetoOu404, exigirVerProjeto, exigirAcessoProjeto, APROVADOR_REEMBOLSO_SQL, ITEM_AGUARDA_SQL, APROVADOR_ITEM_SQL, ESTADOS_APROVACAO_SQL,
  AREAS_VEEM_PEDIDOS, PEDIDO_VISIVEL_SQL, acessaProjeto, cuidaDoCentro,
} from '../lib/regras.js';
import { SALDO_SQL, SALDO_TOTAL_SQL, AREAS_GEREM_ESTOQUE } from '../lib/estoque.js';
import { SELECT_ITENS } from './pedidos.js';
import { contarAcertos } from './fin-acertos.js';
import { processarFilaEmails } from '../lib/email.js';
import { valorEmpresaSql } from '../lib/despesas.js';
import { papelManutencao } from '../lib/manutencao.js';
import { gravaNoFinanceiro } from '../lib/fin-base.js';
import { assuntosQueCuida } from '../lib/faq.js';
import { DECIDE_HORAS_SQL } from '../lib/engenharia-hh.js';
import { DECIDE_PEDIDO_SQL, DECIDE_FOLHA_SQL } from './rh.js';
import { ausenciasPendentes } from '../lib/ausencias.js';
import { mudancasQueAguardam } from '../lib/compra-quantidade.js';
import { DECIDE_CALENDARIO_SQL } from '../lib/calendario-edicao.js';

export const rotasPainel = Router();

// ---------------- Pendências (início e números do menu) ----------------
rotasPainel.get('/painel', async (req, res) => {
  const db = await obterBanco();
  const u = req.user;
  const n = async (sql, params = []) => Number((await db.query(sql, params)).rows[0].n);
  const p = {
    aprovacoes: await n(`select count(*)::int as n from pedido_itens i join centros_custo c on c.id = i.centro_id
        join pedidos p on p.id = i.pedido_id where not p.cancelado and ${ITEM_AGUARDA_SQL('$1', '$2')}`, [u.id, u.adm])
      + await n(`select count(*)::int as n from fechamentos f join centros_custo c on c.id = f.centro_id
        where (f.estado = 'AGUARDANDO_GERENTE' and pode_aprovar_por(c.gerente_id, $1)) or (f.estado = 'AGUARDANDO_DIRETOR' and pode_aprovar_por(c.diretor_id, $1))`, [u.id]),
    // Reembolsos que esperam a decisão desta pessoa (Gerente do centro, Diretor ou, sem eles, o Financeiro).
    aprovacoes_reembolsos: await n(`select count(*)::int as n from reembolsos r join centros_custo c on c.id = r.centro_id
        where r.estado = 'AGUARDANDO_APROVACAO'
          and $1 not in (r.solicitante_id, r.favorecido_id)
          and (pode_aprovar_por(${APROVADOR_REEMBOLSO_SQL}, $1) or (${APROVADOR_REEMBOLSO_SQL} is null and $2))`,
    [u.id, pode(u, 'financeiro')]),
    correcoes: await n(`select count(*)::int as n from pedido_itens i join pedidos p on p.id = i.pedido_id
        where p.solicitante_id = $1 and i.estado = 'CORRECAO_SOLICITACAO'`, [u.id]),
    rascunhos: await n(`select count(distinct p.id)::int as n from pedido_itens i join pedidos p on p.id = i.pedido_id
        where p.solicitante_id = $1 and i.estado = 'RASCUNHO'`, [u.id]),
    // Os reembolsos em andamento de quem recebe e os que voltaram para quem pediu corrigir.
    meus_reembolsos: await n(`select count(*)::int as n from reembolsos where (favorecido_id = $1 and estado in ('AGUARDANDO_APROVACAO', 'APROVADO')) or (solicitante_id = $1 and estado = 'CORRECAO')`, [u.id]),
    inspecoes: await n(`select count(*)::int as n from inspecoes where estado = 'PENDENTE' and inspetor_id = $1`, [u.id]),
    notificacoes: await n('select count(*)::int as n from notificacoes where usuario_id = $1 and not lida', [u.id]),
    emprestimos_atrasados: await n('select count(*)::int as n from emprestimos_lava where usuario_id = $1 and devolvido_em is null and prazo_em < now()', [u.id]),
  };
  // Inspeções única (Minhas › Inspeções): quem vê todas conta todas as pendentes; os outros, as suas (sem contar duas vezes).
  p.inspecoes_geral = pode(u, 'suprimentos', 'estoque')
    ? await n(`select count(*)::int as n from inspecoes where estado = 'PENDENTE'`) : p.inspecoes;
  // Mudanças de quantidade de compras já feitas, acima do aprovado, que esperam esta pessoa.
  p.aprovacoes += (await mudancasQueAguardam(db, u)).length;
  p.aprovacoes_compras = p.aprovacoes;
  p.aprovacoes += p.aprovacoes_reembolsos;
  // Engenharia: horas lançadas que esperam esta pessoa. RH: pedidos (férias, folga, atestado, prova) e a folha do mês.
  p.horas_aprovar = await n(`select count(*)::int as n from eng_horas h join centros_custo c on c.id = h.centro_id
      where h.estado = 'AGUARDANDO' and ${DECIDE_HORAS_SQL('$1', '$2')}`, [u.id, u.adm]);
  p.rh_aprovar = await n(`select count(*)::int as n from rh_pedidos p where p.estado like 'PENDENTE%' and ${DECIDE_PEDIDO_SQL}`, [u.id, pode(u, 'rh'), u.adm])
    // Ajustes de ponto pedidos no Meu RH: o RH decide (o próprio, só o ADM).
    + await n(`select count(*)::int as n from rh_ajustes_ponto a where ${DECIDE_AJUSTE_PONTO_SQL()}`, [u.id]);
  p.folha_aprovar = await n(`select count(*)::int as n from rh_folhas fo where ${DECIDE_FOLHA_SQL}`, [u.id, u.adm]);
  // Calendário: feriados e eventos pedidos pelo ADM ou pelo RH, para o Diretor da Diretoria (ou o ADM).
  p.calendario_aprovar = await n(`select count(*)::int as n from calendario_mudancas m where ${DECIDE_CALENDARIO_SQL}`, [u.id, u.adm]);
  p.aprovacoes += p.horas_aprovar + p.rh_aprovar + p.folha_aprovar + p.calendario_aprovar;
  // Tarefas (aba Tarefas): as que recebi em aberto, as atrasadas e as que esperam a minha conferência.
  p.tarefas_atrasadas = await n(`select count(*)::int as n from eng_tarefas where responsavel_id = $1 and not resumo and situacao <> 'FEITO' and coalesce(prazo, fim) < $2`, [u.id, hojeISO()])
    + await n(`select count(*)::int as n from tarefas where responsavel_id = $1 and situacao in ('A_FAZER', 'FAZENDO') and prazo < $2`, [u.id, hojeISO()]);
  p.minhas_tarefas = await n(`select count(*)::int as n from eng_tarefas where responsavel_id = $1 and not resumo and situacao <> 'FEITO'`, [u.id])
    + await n(`select count(*)::int as n from tarefas where responsavel_id = $1 and situacao in ('A_FAZER', 'FAZENDO')`, [u.id]);
  p.tarefas_novas = await n(`select count(*)::int as n from eng_tarefas where responsavel_id = $1 and not resumo and situacao = 'A_FAZER' and coalesce(conferencia, '') <> 'DEVOLVIDA'`, [u.id])
    + await n(`select count(*)::int as n from tarefas where responsavel_id = $1 and situacao = 'A_FAZER'`, [u.id]);
  p.tarefas_devolvidas = await n(`select count(*)::int as n from eng_tarefas where responsavel_id = $1 and conferencia = 'DEVOLVIDA' and situacao <> 'FEITO'`, [u.id])
    + await n(`select count(*)::int as n from tarefas where responsavel_id = $1 and conferencia = 'DEVOLVIDA' and situacao <> 'FEITO'`, [u.id]);
  p.tarefas_conferir = await n(`select count(*)::int as n from eng_tarefas t join centros_custo c on c.id = t.centro_id
      where t.conferencia = 'PENDENTE' and t.responsavel_id <> $1
        and (pode_aprovar_por(case when c.gerente_id is not null and c.gerente_id <> t.responsavel_id then c.gerente_id else c.diretor_id end, $1) or t.criado_por = $1)`, [u.id])
    + await n(`select count(*)::int as n from tarefas where conferencia = 'PENDENTE' and criado_por = $1`, [u.id]);
  // Ausências da equipe que esperam a decisão do Gerente sobre as datas do cronograma.
  p.ausencias_cronograma = (u.cuida || []).length ? await ausenciasPendentes(db, u) : 0;
  if (pode(u, 'suprimentos')) {
    p.para_cotar = await n(`select count(*)::int as n from pedido_itens where estado in ('NAO_ENVIADO', 'NOVA_COTACAO')`);
    p.comprar = await n(`select count(*)::int as n from pedido_itens i where i.estado = 'APROVADO'
        and not exists (select 1 from compras co where co.item_id = i.id and co.situacao <> 'CANCELADO')`);
    p.atrasadas = await n(`select count(*)::int as n from compras where situacao in ('COMPRADO', 'EM_TRANSPORTE', 'PARCIAL')
        and previsao_entrega < current_date`);
    p.inspecoes_todas = await n(`select count(*)::int as n from inspecoes where estado = 'PENDENTE'`);
    p.estoque_baixo = await n(`select count(*)::int as n from estoque_itens e where e.estoque_minimo is not null and ${SALDO_SQL} <= e.estoque_minimo`);
    p.documentos_pedidos = await n(`select count(distinct sd.compra_id)::int as n from solicitacoes_documento sd join compras co on co.id = sd.compra_id
        where sd.atendido_em is null and co.situacao <> 'CANCELADO'`);
    p.listas_cotar = await n(`select count(*)::int as n from cotacoes_lista where estado = 'ABERTA'`);
  }
  // Estoque também vê os itens no estoque mínimo.
  if (pode(u, 'estoque') && p.estoque_baixo == null) {
    p.estoque_baixo = await n(`select count(*)::int as n from estoque_itens e where e.estoque_minimo is not null and ${SALDO_SQL} <= e.estoque_minimo`);
  }
  if (pode(u, 'financeiro')) {
    p.a_pagar = await n(`select count(*)::int as n from compras co where ${valorEmpresaSql('co')} > 0 and situacao <> 'CANCELADO' and pago_em is null and not pago_legado`);
    // Vencidas ou vencendo nos próximos 3 dias.
    p.vencendo = await n(`select count(*)::int as n from compras co where ${valorEmpresaSql('co')} > 0 and situacao <> 'CANCELADO' and pago_em is null and not pago_legado
        and vencimento <= current_date + 3`);
    // Só os que o Financeiro aprova (centro sem Gerente nem Diretor livre); os demais são do Gerente ou do Diretor.
    p.reembolsos_aprovar = await n(`select count(*)::int as n from reembolsos r join centros_custo c on c.id = r.centro_id
        where r.estado = 'AGUARDANDO_APROVACAO' and ${APROVADOR_REEMBOLSO_SQL} is null`);
    p.reembolsos_pagar = await n(`select count(*)::int as n from reembolsos where estado = 'APROVADO'`);
    p.estornos = await n(`select count(*)::int as n from reembolsos where estorno_pendente`);
    // Financeiro › Acertos: pagamentos sem banco, contas sem linha da DRE e o que não entrou.
    const ac = await contarAcertos(db);
    p.fin_acertos = ac.sem_banco + ac.sem_linha + ac.pendencias;
  }
  if (u.adm) {
    p.emails_erro = await n(`select count(*)::int as n from fila_emails where estado = 'ERRO'`);
    p.centros_pendentes = await n(`select count(*)::int as n from centros_alteracoes where estado = 'PENDENTE'`);
  }
  // Papéis que dependem de cadastro (não de área): aprovador e quem pode pedir reembolso.
  const papeis = (await db.query(
    `select bool_or(pode_aprovar_por(gerente_id, $1) or pode_aprovar_por(diretor_id, $1)) as aprova,
            bool_or(tipo = 'PROJETO' and (gerente_id = $1 or diretor_id = $1)) as edita_lista,
            bool_or(tipo = 'PROJETO' and (gerente_id = $1 or diretor_id = $1)) as pede_reembolso,
            -- Disponibilidade (15/12/2026): quem cuida de projeto ou de departamento com voucher.
            bool_or((tipo = 'PROJETO' or (departamento and exists (select 1 from vouchers vv where vv.centro_id = centros_custo.id)))
              and (pode_aprovar_por(gerente_id, $1) or pode_aprovar_por(diretor_id, $1))) as disponibilidade
       from centros_custo where ativo`, [u.id],
  )).rows[0];
  // Manutenção: OMs esperando a triagem (gestor), as que a pessoa atende (técnico) e as que pediu ainda abertas.
  const man = await papelManutencao(db, u);
  p.om_atendo = await n(`select count(*)::int as n from manutencoes where tecnico_id = $1 and estado in ('EM_ANDAMENTO', 'AGUARDANDO_PECA', 'AGUARDANDO_TERCEIRO')`, [u.id]);
  p.om_minhas_abertas = await n(`select count(*)::int as n from manutencoes where solicitante_id = $1 and estado in ('EM_ANALISE', 'EM_ANDAMENTO', 'AGUARDANDO_PECA', 'AGUARDANDO_TERCEIRO')`, [u.id]);
  if (man.gestor) p.om_triagem = await n("select count(*)::int as n from manutencoes where estado = 'EM_ANALISE'");
  if (man.ve_tudo) p.om_abertas = await n("select count(*)::int as n from manutencoes where estado in ('EM_ANALISE', 'EM_ANDAMENTO', 'AGUARDANDO_PECA', 'AGUARDANDO_TERCEIRO')");
  // FAQ: perguntas enviadas ainda sem resposta, nos assuntos de que a pessoa cuida.
  const cuidaFaq = await assuntosQueCuida(db, u);
  if (cuidaFaq.length) p.faq_perguntas = await n("select count(*)::int as n from faq_perguntas where estado = 'ABERTA' and assunto = any($1)", [cuidaFaq]);
  // Último aviso ainda não lido (a tela toca o som certo quando ele muda: emergencial ou comum).
  const ultimo = (await db.query('select id, titulo from notificacoes where usuario_id = $1 and not lida order by id desc limit 1', [u.id])).rows[0] || null;
  res.json({
    pendencias: p,
    ultimo_aviso: ultimo,
    papeis: {
      aprova: Boolean(papeis.aprova), edita_lista: Boolean(papeis.edita_lista), pede_reembolso: Boolean(papeis.pede_reembolso) || u.adm,
      disponibilidade: Boolean(papeis.disponibilidade),
      // Paga, anula e estorna em Contas a pagar e Reembolsos (perfil Administrador ou Financeiro).
      fin_grava: await gravaNoFinanceiro(u),
      manutencao: { gestor: man.gestor, tecnico: man.tecnico, diretor: man.diretor, gestao: man.gestao, ve_tudo: man.ve_tudo },
    },
  });
});

// ---------------- Sino ----------------
rotasPainel.get('/notificacoes', async (req, res) => {
  const db = await obterBanco();
  res.json((await db.query('select * from notificacoes where usuario_id = $1 order by id desc limit 50', [req.user.id])).rows);
});

rotasPainel.post('/notificacoes/lidas', mutacao(async ({ q, user }) => {
  await q.query('update notificacoes set lida = true where usuario_id = $1 and not lida', [user.id]);
  return { corpo: { ok: true } };
}));

// ---------------- Busca única ----------------
rotasPainel.get('/busca', async (req, res) => {
  const db = await obterBanco();
  const termo = texto(req.query.q, 'Busca', { max: 100 });
  if (termo.length < 2) return res.json([]);
  const like = `%${termo.toLowerCase()}%`;
  const u = req.user;
  const out = [];
  // Pedidos: a mesma regra da lista e do pedido (quem vê todos; os demais, os seus e os dos centros de que cuidam).
  const pedidos = await db.query(
    `select distinct p.id, p.codigo, c.codigo as centro_codigo, c.nome as centro_nome, p.solicitante_id
       from pedidos p join centros_custo c on c.id = p.centro_id left join pedido_itens i on i.pedido_id = p.id
      where (lower(p.codigo) like $1 or lower(i.nome) like $1)
        and ($2 or ${PEDIDO_VISIVEL_SQL('p', '$3', '$4')})
      order by p.id desc limit 10`, [like, pode(u, ...AREAS_VEEM_PEDIDOS), u.id, u.cuida || []],
  );
  pedidos.rows.forEach((p) => out.push({ tipo: 'Pedido', titulo: p.codigo, sub: p.centro_nome, link: `pedido?id=${p.id}` }));
  // Materiais: só dos projetos que a pessoa abre (o link leva à lista do projeto).
  const mats = await db.query(
    `select m.id, m.codigo, m.nome, m.centro_id, c.ativo, c.tipo, c.nome as centro_nome, c.grupo_acesso, c.gerente_id, c.diretor_id
       from materiais m join centros_custo c on c.id = m.centro_id
      where lower(m.codigo) like $1 or lower(m.nome) like $1 order by m.codigo limit 200`, [like],
  );
  mats.rows.filter((m) => acessaProjeto(u, { ...m, id: m.centro_id, nome: m.centro_nome }) || cuidaDoCentro(u, m.centro_id)).slice(0, 10)
    .forEach((m) => out.push({ tipo: 'Material', titulo: m.codigo, sub: m.nome, link: `projeto?id=${m.centro_id}&material=${m.id}` }));
  // Fornecedores: só para quem abre a tela Fornecedores (Suprimentos). CPF/CNPJ e razão social também.
  if (pode(u, 'suprimentos')) {
    const forn = await db.query(
      `select id, nome, documento from fornecedores where lower(nome) like $1 or lower(razao_social) like $1 or documento like $2 order by nome limit 8`,
      [like, `%${termo.replace(/\D/g, '') || '§'}%`],
    );
    forn.rows.forEach((f) => out.push({ tipo: 'Fornecedor', titulo: f.nome, sub: f.documento, link: `fornecedores?q=${encodeURIComponent(f.nome)}` }));
  }
  // Inventário: todos acham (a ficha do item tem Solicitar manutenção para os equipamentos).
  const est = await db.query(
    `select id, codigo, nome, serie from estoque_itens where lower(codigo) like $1 or lower(nome) like $1 or lower(serie) like $1 or lower(codigo_antigo) like $1 order by codigo limit 10`, [like],
  );
  est.rows.forEach((e) => out.push({ tipo: 'Estoque', titulo: e.codigo, sub: `${e.nome}${e.serie ? ` · série ${e.serie}` : ''}`, link: `estoque-item?id=${e.id}` }));
  const reemb = await db.query(
    `select id, codigo from reembolsos where lower(codigo) like $1 and ($2 or solicitante_id = $3 or favorecido_id = $3) order by id desc limit 5`,
    [like, pode(u, 'financeiro'), u.id],
  );
  reemb.rows.forEach((r) => out.push({ tipo: 'Reembolso', titulo: r.codigo, sub: '', link: `${pode(u, 'financeiro') ? 'reembolsos' : 'meus-reembolsos'}?id=${r.id}` }));
  // Ordens de manutenção: a equipe de manutenção acha todas; os demais, as que pediram ou atendem.
  const man = await papelManutencao(db, u);
  const oms = await db.query(
    `select m.id, m.codigo, e.nome from manutencoes m join estoque_itens e on e.id = m.estoque_id
      where (lower(m.codigo) like $1 or lower(e.nome) like $1 or lower(e.codigo) like $1) and ($2 or m.solicitante_id = $3 or m.tecnico_id = $3)
      order by m.id desc limit 8`, [like, man.ve_tudo, u.id],
  );
  oms.rows.forEach((m) => out.push({ tipo: 'Manutenção', titulo: m.codigo, sub: m.nome, link: `om?id=${m.id}` }));
  res.json(out);
});

// ---------------- Consulta: todos os produtos ----------------
// Consulta: Suprimentos, Consulta e Financeiro veem todos os itens; quem cuida de centros de custo
// (Gerente, Diretor ou substituto), só os itens desses centros.
async function consultaItens(db, query, user) {
  const params = [];
  const where = [];
  if (user && !pode(user, 'consulta', 'suprimentos', 'financeiro')) {
    params.push(user.cuida || []);
    where.push(`i.centro_id = any($${params.length}::int[])`);
  }
  const mes = (campo, valor) => {
    if (!/^\d{4}-\d{2}$/.test(valor || '')) return;
    params.push(valor);
    where.push(`to_char(${campo}, 'YYYY-MM') = $${params.length}`);
  };
  mes('p.criado_em', query.mes_solicitacao);
  mes('co.data_compra', query.mes_compra);
  mes('co.pago_em', query.mes_pagamento);
  if (query.centro_id) {
    params.push(id(query.centro_id, 'Centro'));
    where.push(`i.centro_id = $${params.length}`);
  }
  if (query.estado) {
    params.push(texto(query.estado, 'Estado', { max: 40 }));
    where.push(`i.estado = $${params.length}`);
  }
  const r = await db.query(`${SELECT_ITENS} ${where.length ? `where ${where.join(' and ')}` : ''} order by i.id desc limit 2000`, params);
  return r.rows;
}

// Consulta inclui o acesso automático de gerentes, diretores e substitutos de centros ativos.
export const abreConsulta = (user) => pode(user, 'consulta', 'suprimentos', 'financeiro');
rotasPainel.get('/consulta/itens', async (req, res) => {
  if (!abreConsulta(req.user)) throw erro(403, 'Você não tem permissão para esta ação.');
  const db = await obterBanco();
  res.json(await consultaItens(db, req.query, req.user));
});

// ---------------- Indicadores (ADM) ----------------
// Cada número diz o que soma. Período: 3, 6 ou 12 meses, ou todo o histórico (vale para o realizado,
// fornecedores e reembolsos). A comparação com o orçado é sempre do projeto inteiro (todo o período).
// Previsto = item da lista prevista aprovada; imprevisto = previsto acima do aprovado, não previsto e
// reembolso avulso; área = pedidos de áreas; estoque = material do estoque baixado para o centro.
const grupoOrigem = (col) => `case when ${col} = 'PREVISTO' then 'previsto'
  when ${col} in ('PREVISTO_ACIMA', 'NAO_PREVISTO', 'REEMBOLSO') then 'imprevisto'
  when ${col} = 'AREA' then 'area' else 'estoque' end`;
const NOMES_ETAPA = ['NECESSIDADE_GERENTE', 'NECESSIDADE_DIRETOR', 'COTACAO', 'COMERCIAL_GERENTE', 'COMERCIAL_DIRETOR', 'COMPRA'];

rotasPainel.get('/indicadores', exigir('adm'), async (req, res) => {
  const db = await obterBanco();
  const meses = ['3', '6', '12'].includes(req.query.meses) ? Number(req.query.meses) : (req.query.meses === 'todos' ? null : 12);
  // "meses" só pode ser 3, 6 ou 12 (conferido acima): seguro para entrar no SQL.
  const noPeriodo = (campo) => (meses ? `${campo} >= (current_date - interval '${meses} months')` : 'true');
  const [porEstado, tempos, entrega, pagamento, gastoMes, porCentro, porCategoria, resumo, projetos, comprometido,
    fornecedores, aprovadores, atrasos, economia, reembolsos] = await Promise.all([
    db.query(`select estado, count(*)::int as n from pedido_itens group by 1 order by 2 desc`),
    // Tempo de cada etapa: do passo anterior do item até a decisão (lembretes não contam como passo).
    db.query(`select etapa, round((avg(horas) / 24)::numeric, 1) as dias, count(*)::int as n from (
                select d.etapa, extract(epoch from d.data - lag(d.data) over (partition by d.entidade_id order by d.id)) / 3600 as horas
                  from decisoes d where d.entidade = 'item' and d.etapa <> 'LEMBRETE') x
               where horas is not null and etapa = any($1) group by 1`, [NOMES_ETAPA]),
    db.query(`select round(avg(r.primeira - co.data_compra)::numeric, 1) as dias, count(*)::int as n
                from compras co join (select compra_id, min(data) as primeira from recebimentos group by 1) r on r.compra_id = co.id
               where co.data_compra is not null and r.primeira >= co.data_compra`),
    db.query(`select round(avg(co.pago_em - co.data_compra)::numeric, 1) as dias, count(*)::int as n
                from compras co where co.pago_em is not null and co.data_compra is not null and co.pago_em >= co.data_compra`),
    db.query(`with custos as (${CUSTOS_SQL}) select to_char(data, 'YYYY-MM') as mes, sum(valor) as valor from custos
               where data is not null and ${noPeriodo('data')} group by 1 order by 1`),
    db.query(`with custos as (${CUSTOS_SQL}) select c.nome, c.tipo, sum(x.valor) as valor
                from custos x join centros_custo c on c.id = x.centro_id where ${noPeriodo('x.data')} group by 1, 2 order by 3 desc limit 15`),
    db.query(`with custos as (${CUSTOS_SQL}) select coalesce(nullif(categoria, ''), 'Sem categoria') as categoria, sum(valor) as valor
                from custos where ${noPeriodo('data')} group by 1 order by 2 desc limit 12`),
    db.query(`with custos as (${CUSTOS_SQL}) select ${grupoOrigem('origem')} as grupo, sum(valor) as valor, count(*)::int as n
                from custos where ${noPeriodo('data')} group by 1`),
    // Projetos ativos: orçado da lista prevista aprovada contra o realizado de todo o projeto.
    db.query(`with custos as (${CUSTOS_SQL})
              select c.id, c.codigo, c.nome,
                     (select f.total from fechamentos f where f.centro_id = c.id and f.estado = 'APROVADO') as orcado,
                     coalesce(sum(x.valor) filter (where ${grupoOrigem('x.origem')} = 'previsto'), 0) as previsto,
                     coalesce(sum(x.valor) filter (where ${grupoOrigem('x.origem')} = 'imprevisto'), 0) as imprevisto,
                     coalesce(sum(x.valor) filter (where ${grupoOrigem('x.origem')} in ('estoque', 'area')), 0) as outros,
                     coalesce(sum(x.valor), 0) as realizado
                from centros_custo c left join custos x on x.centro_id = c.id
               where c.tipo = 'PROJETO' and c.ativo group by c.id order by realizado desc, c.nome`),
    // Comprometido: já aprovado, mas ainda não pago.
    db.query(`select
       (select coalesce(sum(ct.unitario * i.quantidade + ct.frete - ct.desconto), 0) from pedido_itens i
          join cotacoes ct on ct.item_id = i.id and ct.escolhida and ct.ativo
         where i.estado = 'APROVADO' and not exists (select 1 from compras co where co.item_id = i.id and co.situacao <> 'CANCELADO')) as itens,
       (select coalesce(sum(greatest(${valorEmpresaSql('co')}
            - coalesce((select sum(valor) from pagamentos pg where pg.compra_id = co.id and not pg.anulado), 0)
            - case when co.quem_paga = 'EMPRESA' then coalesce((select sum(valor) from devolucoes_fornecedor d where d.compra_id = co.id), 0) else 0 end, 0)), 0)
          from compras co where ${valorEmpresaSql('co')} > 0 and co.situacao <> 'CANCELADO' and co.pago_em is null and not co.pago_legado) as compras,
       (select coalesce(sum(greatest((select coalesce(sum(valor), 0) from reembolso_despesas d where d.reembolso_id = r.id)
            - (select coalesce(sum(valor), 0) from pagamentos pg where pg.reembolso_id = r.id and not pg.anulado), 0)), 0)
          from reembolsos r where r.estado in ('AGUARDANDO_APROVACAO', 'APROVADO', 'CORRECAO')) as reembolsos`),
    // Fornecedores: valor, prazo médio da compra à chegada e entregas atrasadas agora.
    db.query(`select coalesce(f.nome, co.fornecedor_nome) as nome, count(*)::int as compras, sum(co.valor_total) as valor,
                     round(avg((select min(r.data) from recebimentos r where r.compra_id = co.id) - co.data_compra)::numeric, 1) as dias_entrega,
                     (count(*) filter (where co.situacao in ('COMPRADO', 'EM_TRANSPORTE', 'PARCIAL') and co.previsao_entrega < current_date))::int as atrasadas
                from compras co left join fornecedores f on f.id = co.fornecedor_id
               where co.situacao <> 'CANCELADO' and ${noPeriodo('co.data_compra')}
               group by 1 order by 3 desc nulls last limit 12`),
    db.query(`select u.nome, u.email, count(*)::int as pendentes, min(i.aguardando_desde) as mais_antiga,
                     floor(extract(epoch from now() - min(i.aguardando_desde)) / 86400)::int as dias
                from pedido_itens i join centros_custo c on c.id = i.centro_id join pedidos p on p.id = i.pedido_id
                join usuarios u on u.id = ${APROVADOR_ITEM_SQL}
               where i.estado in ${ESTADOS_APROVACAO_SQL}
               group by 1, 2 order by 5 desc, 3 desc`),
    db.query(`select coalesce(f.nome, co.fornecedor_nome) as nome, count(*)::int as n
                from compras co left join fornecedores f on f.id = co.fornecedor_id
               where co.situacao in ('COMPRADO', 'EM_TRANSPORTE', 'PARCIAL') and co.previsao_entrega < current_date group by 1 order by 2 desc`),
    // Economia: referência informada pelo solicitante menos o valor pago na compra.
    db.query(`select count(*)::int as itens, coalesce(sum(ref.total - co.valor_total), 0) as valor
                from compras co join lateral (select ct.unitario * co.quantidade + ct.frete - ct.desconto as total from cotacoes ct
                  where ct.item_id = co.item_id and ct.origem = 'SOLICITANTE' and ct.unitario > 0 order by ct.id limit 1) ref on true
               where co.situacao <> 'CANCELADO' and co.quantidade is not null and ${noPeriodo('co.data_compra')}`),
    db.query(`select u.nome, count(distinct r.id)::int as quantidade, sum(d.valor) as valor
                from reembolsos r join reembolso_despesas d on d.reembolso_id = r.id join usuarios u on u.id = r.favorecido_id
               where r.estado in ('APROVADO', 'PAGO') and ${noPeriodo('coalesce(d.data, r.criado_em::date)')}
               group by 1 order by 3 desc limit 10`),
  ]);
  const grupos = Object.fromEntries(resumo.rows.map((x) => [x.grupo, Number(x.valor)]));
  const cmp = comprometido.rows[0];
  res.json({
    periodo: meses ? String(meses) : 'todos',
    resumo: {
      realizado: Object.values(grupos).reduce((t, v) => t + v, 0),
      previsto: grupos.previsto || 0, imprevisto: grupos.imprevisto || 0, area: grupos.area || 0, estoque: grupos.estoque || 0,
    },
    comprometido: {
      itens: Number(cmp.itens), compras: Number(cmp.compras), reembolsos: Number(cmp.reembolsos),
      total: Number(cmp.itens) + Number(cmp.compras) + Number(cmp.reembolsos),
    },
    projetos: projetos.rows,
    por_estado: porEstado.rows,
    tempos: tempos.rows,
    tempo_entrega: entrega.rows[0],
    tempo_pagamento: pagamento.rows[0],
    gasto_mes: gastoMes.rows,
    por_centro: porCentro.rows,
    por_categoria: porCategoria.rows,
    fornecedores: fornecedores.rows,
    aprovadores: aprovadores.rows,
    atrasadas_fornecedor: atrasos.rows,
    atrasadas: atrasos.rows.reduce((t, x) => t + x.n, 0),
    economia: economia.rows[0],
    reembolsos_pessoa: reembolsos.rows,
  });
});

// ---------------- Fila de e-mails (ADM) ----------------
rotasPainel.get('/emails', exigir('adm'), async (req, res) => {
  const db = await obterBanco();
  const estado = ['PENDENTE', 'ENVIADO', 'ERRO', 'SIMULADO'].includes(req.query.estado) ? req.query.estado : null;
  res.json((await db.query(
    `select id, para, assunto, estado, tentativas, erro, criado_em, enviado_em from fila_emails
      ${estado ? 'where estado = $1' : ''} order by id desc limit 300`, estado ? [estado] : [],
  )).rows);
});

rotasPainel.get('/emails/:id', exigir('adm'), async (req, res) => {
  const db = await obterBanco();
  const m = (await db.query('select * from fila_emails where id = $1', [id(req.params.id)])).rows[0];
  if (!m) throw erro(404, 'E-mail não encontrado.');
  // O conteúdo dos anexos fica no servidor: a tela mostra só os nomes.
  res.json({ ...m, anexos: (m.anexos || []).map((a) => a.nome), convite: Boolean(m.convite) });
});

rotasPainel.post('/emails/:id/reenviar', exigir('adm'), mutacao(async ({ q, auditar, avisar }, req) => {
  const m = (await q.query('select * from fila_emails where id = $1', [id(req.params.id)])).rows[0];
  if (!m) throw erro(404, 'E-mail não encontrado.');
  if (m.estado !== 'ERRO') throw erro(400, 'Só e-mails com erro podem ser reenviados.');
  await q.query(`update fila_emails set estado = 'PENDENTE', tentativas = 0, proxima_tentativa = now() where id = $1`, [m.id]);
  await auditar('email', m.id, 'E-mail reenviado', null, { rotulo: m.assunto, para: m.para });
  avisar('email', m.id);
  comoSistema(() => setTimeout(processarFilaEmails, 50));
  return { corpo: { ok: true } };
}));

// ---------------- Exportação (Excel) ----------------
// Texto que começa com =, +, - ou @ ganha um apóstrofo para o Excel não tratar como fórmula.
function celula(v) {
  if (v == null) return '';
  let s = v instanceof Date ? v.toISOString() : String(v);
  if (typeof v === 'number') s = String(v).replace('.', ',');
  else if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csv(colunas, linhas) {
  const cab = colunas.map((c) => celula(c[0])).join(';');
  const corpo = linhas.map((l) => colunas.map((c) => celula(typeof c[1] === 'function' ? c[1](l) : l[c[1]])).join(';'));
  return `﻿${[cab, ...corpo].join('\r\n')}\r\n`;
}

const EXPORTS = {
  consulta: {
    areas: null,
    async dados(db, query, user) {
      if (!abreConsulta(user)) throw erro(403, 'Você não tem permissão para esta exportação.');
      return consultaItens(db, query, user);
    },
    colunas: [['Pedido', 'pedido_codigo'], ['Centro de custo', 'centro_nome'], ['Código do centro', 'centro_codigo'], ['Material', 'material_codigo'],
      ['Produto', 'nome'], ['Categoria', 'categoria'], ['Quantidade', (l) => (l.quantidade == null ? '' : Number(l.quantidade))], ['Unidade', 'unidade'], ['Tipo', 'tipo'],
      ['Situação', 'estado'], ['Solicitante', 'solicitante_nome'], ['Fornecedor', (l) => l.compra_fornecedor || l.cotacao_fornecedor],
      ['Valor cotado', (l) => (l.cotacao_total == null ? '' : Number(l.cotacao_total))], ['Valor comprado', (l) => (l.compra_valor == null ? '' : Number(l.compra_valor))],
      ['Compra', 'compra_situacao'], ['Data da compra', 'data_compra'], ['Previsão', 'previsao_entrega'], ['Pago em', 'pago_em'], ['Quitado no histórico', (l) => l.pago_legado ? 'Sim' : '']],
  },
  // Inventário: todos baixam; o valor unitário sai só para Estoque, Suprimentos e ADM.
  estoque: {
    areas: null,
    colunasPara: (user, colunas) => (pode(user, ...AREAS_GEREM_ESTOQUE) ? colunas : colunas.filter(([titulo]) => titulo !== 'Valor unitário')),
    async dados(db) {
      return (await db.query(`select e.*, ${SALDO_SQL} as saldo, ${SALDO_TOTAL_SQL} as saldo_total, l.caminho as local_nome, c.codigo as centro_codigo, c.nome as centro_nome
        from estoque_itens e left join locais l on l.id = e.local_id left join centros_custo c on c.id = e.centro_id order by e.codigo`)).rows;
    },
    colunas: [['ID', 'codigo'], ['Nome', 'nome'], ['Classificação', 'prefixo'], ['Categoria', 'categoria'], ['Série', 'serie'],
      ['Saldo disponível', (l) => Number(l.saldo)], ['Quantidade total', (l) => Number(l.saldo_total)], ['Empréstimo LAVA habilitado', (l) => l.emprestavel_lava ? 'Sim' : 'Não'], ['Unidade', 'unidade'], ['Local', 'local_nome'], ['Projeto', 'centro_nome'],
      ['Valor unitário', (l) => Number(l.unitario)], ['Origem', 'origem'], ['Modelo / referência', 'referencia'], ['Responsável', 'responsavel'], ['Manual', 'manual']],
  },
  materiais: {
    areas: null,
    async dados(db, query, user) {
      const valores = [id(query.centro_id, 'Projeto')];
      // As listas saem para quem vê o projeto; a visão do cliente só para quem vê os números.
      const projeto = await projetoOu404(db, valores[0]);
      exigirAcessoProjeto(user, projeto);
      if (query.visao === 'cliente') exigirVerProjeto(user, projeto);
      const filtros = ['m.centro_id = $1'];
      for (const campo of ['lista', 'categoria', 'subproduto']) {
        if (query[campo]) { valores.push(texto(query[campo], campo, { max: 100 })); filtros.push(`m.${campo} = $${valores.length}`); }
      }
      if (query.visao === 'cliente') filtros.push('m.ativo');
      return (await db.query(`select m.*, (m.quantidade * m.preco + m.frete) as total from materiais m where ${filtros.join(' and ')} order by m.lista, m.codigo`, valores)).rows;
    },
    colunasCliente: [['Nome', 'nome'], ['Descrição', 'descricao'], ['Categoria', 'categoria'], ['Subproduto', 'subproduto'], ['Quantidade', (l) => Number(l.quantidade)], ['Unidade', 'unidade'], ['Total previsto', (l) => Number(l.total)]],
    colunas: [['ID', 'codigo'], ['Lista', (l) => (l.lista === 'PREVISTA' ? 'Prevista' : 'Não prevista')], ['Importação', 'importacao'],
      ['Categoria', 'categoria'], ['Nome', 'nome'], ['Descrição', 'descricao'], ['Subproduto', 'subproduto'], ['Quantidade', (l) => Number(l.quantidade)],
      ['Unidade', 'unidade'], ['Preço', (l) => Number(l.preco)], ['Frete', (l) => Number(l.frete)], ['Total', (l) => Number(l.total)],
      ['Prioridade', 'prioridade'], ['Link', 'link'], ['Observações', 'observacoes'], ['Situação', (l) => (l.ativo ? 'Ativo' : 'Cancelado')]],
  },
  reembolsos: {
    areas: ['financeiro'],
    async dados(db) {
      return (await db.query(`select r.codigo, r.estado, c.codigo as centro_codigo, c.nome as centro_nome, s.nome as solicitante, f.nome as favorecido,
          d.data, d.descricao, d.categoria, d.valor from reembolso_despesas d join reembolsos r on r.id = d.reembolso_id
          join centros_custo c on c.id = r.centro_id join usuarios s on s.id = r.solicitante_id join usuarios f on f.id = r.favorecido_id
         order by r.id, d.id`)).rows;
    },
    colunas: [['Reembolso', 'codigo'], ['Situação', 'estado'], ['Centro de custo', 'centro_nome'], ['Solicitante', 'solicitante'],
      ['Favorecido', 'favorecido'], ['Data', 'data'], ['Despesa', 'descricao'], ['Categoria', 'categoria'], ['Valor', (l) => Number(l.valor)]],
  },
};

rotasPainel.get('/exportar/:tipo', async (req, res) => {
  const def = EXPORTS[req.params.tipo];
  if (!def) throw erro(404, 'Exportação não encontrada.');
  if (def.areas && !pode(req.user, ...def.areas)) throw erro(403, 'Você não tem permissão para esta exportação.');
  const db = await obterBanco();
  const linhas = await def.dados(db, req.query, req.user);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${req.params.tipo}-${new Date().toISOString().slice(0, 10)}.csv"`);
  const colunas = req.query.visao === 'cliente' && def.colunasCliente ? def.colunasCliente : def.colunas;
  res.send(csv(def.colunasPara ? def.colunasPara(req.user, colunas) : colunas, linhas));
});
