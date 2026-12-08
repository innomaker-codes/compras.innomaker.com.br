// Financeiro › Acertos: o que falta para o caixa e a DRE ficarem certos.
//  - pagamentos sem banco (feitos antes de o banco ser pedido no pagamento): escolher o banco, vários de uma vez;
//  - contas de compras e reembolsos sem linha da DRE ("a classificar"): escolher a linha, várias de uma vez;
//  - registros que não entraram no Financeiro, com o motivo e "Tentar de novo".
// Gravar segue o perfil (Consulta e Aprovador só olham: guardaFin).
import { Router } from 'express';
import { mutacao } from '../lib/mutacao.js';
import { obterBanco } from '../db/index.js';
import { id, erro } from '../lib/http.js';
import { guardaFin } from '../lib/fin-base.js';
import {
  finReal, pendencias, NOME_FORMA, CONTA_A_CLASSIFICAR, INICIO_PADRAO, LINHAS_DRE_SQL, linhaDreValida, classificar,
} from '../lib/fin-real.js';

export const rotasFinAcertos = Router();
guardaFin(rotasFinAcertos);

const PAGAMENTOS_SEM_BANCO = `
  select pg.id, pg.valor, pg.data::text as data, pg.forma, pg.compra_id, pg.reembolso_id,
         coalesce(p.codigo || ' ' || i.nome, r.codigo || ' Reembolso a ' || fu.nome) as descricao,
         coalesce(f.nome, co.fornecedor_nome, fu.nome, '') as quem,
         case when pg.compra_id is not null then 'pagamentos' else 'reembolsos?id=' || pg.reembolso_id end as link
    from pagamentos pg
    left join compras co on co.id = pg.compra_id left join pedido_itens i on i.id = co.item_id left join pedidos p on p.id = i.pedido_id
    left join fornecedores f on f.id = co.fornecedor_id
    left join reembolsos r on r.id = pg.reembolso_id left join usuarios fu on fu.id = r.favorecido_id
   where not pg.anulado and pg.conta_bancaria_id is null and pg.data >= $1`;

// Contas de compras e reembolsos ainda "a classificar". alvo: 'compra:ID' ou 'despesa:ID' (o que a escolha grava).
const SEM_LINHA = `
  select t.id, t.codigo, t.descricao, t.valor, t.competencia::text as competencia, t.origem,
         case when t.origem = 'COMPRA' then 'compra:' || t.origem_id else 'despesa:' || substring(t.chave from ':d([0-9]+)$') end as alvo,
         coalesce(pf.nome, pc.nome, '') as quem,
         (select coalesce(pj.nome, ar.nome) from fin_titulo_rateios tr left join fin_centros pj on pj.id = tr.projeto_id
            left join fin_centros ar on ar.id = tr.area_id where tr.titulo_id = t.id order by tr.id limit 1) as centro,
         case when t.origem = 'COMPRA' then (select i.categoria from compras co join pedido_itens i on i.id = co.item_id where co.id = t.origem_id)
              else (select d.categoria from reembolso_despesas d where d.id = substring(t.chave from ':d([0-9]+)$')::int) end as categoria,
         case when t.origem = 'COMPRA' then 'pagamentos' else 'reembolsos?id=' || t.origem_id end as link
    from fin_titulos t join fin_contas k on k.id = t.conta_id
    left join fin_pessoas pf on pf.id = t.fornecedor_id left join fin_pessoas pc on pc.id = t.colaborador_id
   where k.codigo = $1 and t.cancelado_em is null and t.origem in ('COMPRA', 'REEMBOLSO')
     and (t.origem = 'COMPRA' or t.chave ~ ':d[0-9]+$')`;

export async function contarAcertos(q) {
  const real = await finReal(q);
  const n = async (sql, params) => (await q.query(`select count(*)::int as n from (${sql}) x`, params)).rows[0].n;
  return {
    sem_banco: await n(PAGAMENTOS_SEM_BANCO, [real?.inicio || INICIO_PADRAO]),
    sem_linha: await n(SEM_LINHA, [CONTA_A_CLASSIFICAR]),
    pendencias: await n("select 1 from fin_sync_pendentes where erro <> ''", []),
  };
}

rotasFinAcertos.get('/fin/acertos', async (_req, res) => {
  const db = await obterBanco();
  const real = await finReal(db);
  const inicio = real?.inicio || INICIO_PADRAO;
  const [semBanco, semLinha, bancos, linhas, lista] = await Promise.all([
    db.query(`${PAGAMENTOS_SEM_BANCO} order by pg.data, pg.id limit 2000`, [inicio]),
    db.query(`${SEM_LINHA} order by t.competencia, t.id limit 2000`, [CONTA_A_CLASSIFICAR]),
    db.query('select id, nome, formas from fin_contas_bancarias where ativo order by nome'),
    db.query(`select k.id, k.codigo, k.nome from fin_contas k where ${LINHAS_DRE_SQL} order by string_to_array(k.codigo, '.')::int[]`),
    pendencias(db),
  ]);
  res.json({
    ligado: Boolean(real), inicio,
    sem_banco: semBanco.rows.map((p) => ({ ...p, forma_nome: NOME_FORMA[p.forma] || p.forma })),
    sem_linha: semLinha.rows, bancos: bancos.rows, linhas_dre: linhas.rows,
    pendencias: lista.filter((p) => p.erro), aguardando: lista.filter((p) => !p.erro).length,
  });
});

// Banco de vários pagamentos de uma vez. O banco precisa aceitar a forma de cada um (menos o histórico importado).
rotasFinAcertos.post('/fin/acertos/banco', mutacao(async ({ q, auditar, avisar }, req) => {
  const ids = [...new Set((Array.isArray(req.body.pagamentos) ? req.body.pagamentos : []).map((x) => id(x, 'Pagamento')))];
  if (!ids.length) throw erro(400, 'Marque ao menos um pagamento.');
  if (ids.length > 2000) throw erro(400, 'Pagamentos demais de uma vez (máximo 2000).');
  const b = (await q.query('select id, nome, ativo, formas from fin_contas_bancarias where id = $1', [id(req.body.conta_bancaria_id, 'Banco')])).rows[0];
  if (!b || !b.ativo) throw erro(400, 'Escolha um banco ativo.');
  const pgs = (await q.query('select id, forma, anulado, valor, data::text as data from pagamentos where id = any($1::int[])', [ids])).rows;
  if (pgs.length !== ids.length) throw erro(404, 'Pagamento não encontrado. Atualize a página.');
  const recusadas = [...new Set(pgs.filter((p) => p.forma !== 'LEGADO' && !b.formas.includes(p.forma)).map((p) => NOME_FORMA[p.forma] || p.forma))];
  if (recusadas.length) throw erro(400, `${b.nome} não aceita ${recusadas.join(', ')}. Marque outro banco ou inclua a forma no cadastro do banco (Caixa e bancos).`);
  if (pgs.some((p) => p.anulado)) throw erro(400, 'Há pagamento anulado entre os marcados. Atualize a página.');
  await q.query('update pagamentos set conta_bancaria_id = $2, atualizado_em = now(), versao = versao + 1 where id = any($1::int[])', [ids, b.id]);
  for (const p of pgs) await auditar('pagamento', p.id, 'Banco do pagamento definido', null, { rotulo: `Pagamento ${p.id}`, banco: b.nome, valor: Number(p.valor), data: p.data });
  avisar('fin', 0);
  return { corpo: { pagamentos: ids.length, banco: b.nome } };
}));

// Linha da DRE de várias contas de uma vez (grava a escolha na compra ou na despesa do reembolso).
rotasFinAcertos.post('/fin/acertos/linha', mutacao(async ({ q, user, avisar }, req) => {
  const alvos = [...new Set(Array.isArray(req.body.itens) ? req.body.itens.map(String) : [])];
  if (!alvos.length) throw erro(400, 'Marque ao menos uma conta.');
  if (alvos.length > 2000) throw erro(400, 'Contas demais de uma vez (máximo 2000).');
  const k = await linhaDreValida(q, id(req.body.conta_id, 'Linha da DRE'));
  for (const a of alvos) {
    const m = /^(compra|despesa):(\d+)$/.exec(a);
    if (!m) throw erro(400, 'Conta inválida. Atualize a página.');
    const tabela = m[1] === 'compra' ? 'compras' : 'reembolso_despesas';
    if (!(await q.query(`select 1 from ${tabela} where id = $1`, [Number(m[2])])).rows[0]) throw erro(404, 'Conta não encontrada. Atualize a página.');
    await classificar(q, user, m[1], Number(m[2]), k.id);
  }
  avisar('fin', 0);
  return { corpo: { contas: alvos.length, linha: `${k.codigo} ${k.nome}` } };
}));

// Tenta de novo tudo o que ficou pendente (depois de corrigir a causa).
rotasFinAcertos.post('/fin/acertos/tentar', mutacao(async ({ q, avisar }) => {
  const n = (await q.query("update fin_sync_pendentes set erro = '' where erro <> ''")).rowCount;
  avisar('fin', 0);
  return { corpo: { tentando: n } };
}));
