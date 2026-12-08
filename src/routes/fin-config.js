// Financeiro · Configurações: perfil, parâmetros, bloqueios, alçadas, aprovações, condições, formas,
// dimensões, tributos, integrações, auditoria, arquivos e a ligação com compras e reembolsos.
// Integrações nunca chamam serviços de fora.
import { Router } from 'express';
import { mutacao, buscarOu404 } from '../lib/mutacao.js';
import { obterBanco } from '../db/index.js';
import { texto, textoLongo, id, idOpcional, bool, versao, opcao, decimal, dataISO, erro } from '../lib/http.js';
import {
  guardaFin, exigirPerfil, PERFIS, NOME_PERFIL, cfg, gravarCfg, ganchoDecisao, gravarArquivo,
} from '../lib/fin-base.js';
import { finReal, pendencias, FORMAS_REAIS, NOME_FORMA, CONTA_A_CLASSIFICAR } from '../lib/fin-real.js';

export const rotasFinConfig = Router();
guardaFin(rotasFinConfig);
const adm = exigirPerfil('ADMINISTRADOR');

// ---------------- Perfil ----------------
// O perfil de cada pessoa é definido pelo ADM em ADM › Acessos (PUT /api/usuarios/:id, campo fin_perfil).
rotasFinConfig.get('/fin/perfil', async (req, res) => {
  const real = await finReal(await obterBanco());
  res.json({ perfil: req.user.fin_perfil, nome: NOME_PERFIL[req.user.fin_perfil], integracao_ativa: Boolean(real), inicio: real?.inicio || null,
    perfis: PERFIS.map((p) => ({ valor: p, rotulo: NOME_PERFIL[p] })) });
});

// ---------------- Compras e reembolsos (ligação com o resto do sistema) ----------------
// Conta bancária de cada forma de pagamento, categoria da DRE de cada categoria de material (compras e
// reembolsos de área) e o que não conseguiu entrar no Financeiro (pendências, com "Tentar de novo").
const CONTAS_DA_TABELA_SQL = "k.analitica and k.ativo and (k.tipo = 'DESPESA' or k.codigo like '1.50.%')";

rotasFinConfig.get('/fin/real', async (_req, res) => {
  const db = await obterBanco();
  const real = await finReal(db);
  const formas = (await cfg(db, 'conta_por_forma', {})) || {};
  const categorias = (await cfg(db, 'categoria_dre', {})) || {};
  const nomesLista = (await db.query("select valor from listas where tipo = 'CATEGORIA' and ativo order by ordem, valor")).rows.map((r) => r.valor);
  const todas = [...new Set([...nomesLista, ...Object.keys(categorias)])];
  const [contas, plano, resumo, aguardando] = await Promise.all([
    db.query('select id, nome, ativo from fin_contas_bancarias order by ativo desc, nome'),
    db.query(`select k.codigo, k.nome from fin_contas k where ${CONTAS_DA_TABELA_SQL} order by string_to_array(k.codigo, '.')::int[]`),
    db.query(`select t.origem, count(*)::int as n, coalesce(sum(t.valor), 0) as valor,
        count(*) filter (where k.codigo = $1)::int as a_classificar, coalesce(sum(t.valor) filter (where k.codigo = $1), 0) as valor_a_classificar
      from fin_titulos t join fin_contas k on k.id = t.conta_id where t.origem in ('COMPRA', 'REEMBOLSO') and t.cancelado_em is null group by t.origem`, [CONTA_A_CLASSIFICAR]),
    db.query("select count(*)::int as n from fin_sync_pendentes where erro = ''"),
  ]);
  const lista = await pendencias(db);
  res.json({
    ativo: Boolean(real), inicio: real?.inicio || null, ativado_em: real?.ativado_em || null,
    formas: FORMAS_REAIS.map((forma) => ({ forma, nome: NOME_FORMA[forma], conta_bancaria_id: Number(formas[forma]) || null })),
    categorias: todas.map((categoria) => ({ categoria, conta_codigo: categorias[categoria] || '', na_lista: nomesLista.includes(categoria) })),
    contas_bancarias: contas.rows, contas_plano: plano.rows,
    resumo: Object.fromEntries(resumo.rows.map((r) => [r.origem, r])),
    pendencias: lista.filter((p) => p.erro), aguardando: aguardando.rows[0].n,
  });
});

rotasFinConfig.put('/fin/real/formas', adm, mutacao(async ({ q, avisar }, req) => {
  const entrada = req.body.formas && typeof req.body.formas === 'object' ? req.body.formas : {};
  const formas = {};
  for (const forma of FORMAS_REAIS) {
    const contaId = idOpcional(entrada[forma], `Conta de ${NOME_FORMA[forma]}`);
    if (!contaId) continue;
    const b = (await q.query('select nome, ativo from fin_contas_bancarias where id = $1', [contaId])).rows[0];
    if (!b) throw erro(400, `${NOME_FORMA[forma]}: conta bancária não encontrada.`);
    if (!b.ativo) throw erro(400, `${NOME_FORMA[forma]}: ${b.nome} está desativada.`);
    formas[forma] = contaId;
  }
  await gravarCfg(q, 'conta_por_forma', formas);
  // Pagamentos que pararam por falta de conta tentam de novo nesta mesma gravação.
  await q.query("update fin_sync_pendentes set erro = '' where entidade = 'pagamento' and erro <> ''");
  avisar('fin', 0);
  return { corpo: { formas } };
}));

rotasFinConfig.put('/fin/real/categorias', adm, mutacao(async ({ q, avisar }, req) => {
  const entrada = req.body.categorias && typeof req.body.categorias === 'object' ? req.body.categorias : {};
  const categorias = {};
  for (const [nome, codigo] of Object.entries(entrada)) {
    const categoria = texto(nome, 'Categoria', { max: 60 });
    if (!categoria || !codigo) continue;
    const k = (await q.query(`select k.codigo from fin_contas k where k.codigo = $1 and ${CONTAS_DA_TABELA_SQL}`, [String(codigo)])).rows[0];
    if (!k) throw erro(400, `${categoria}: escolha uma despesa (ou bem material) ativa do plano de contas.`);
    categorias[categoria] = k.codigo;
  }
  await gravarCfg(q, 'categoria_dre', categorias);
  // Contas que seguem a regra (não reclassificadas à mão) passam para a categoria nova nesta mesma gravação.
  if (await finReal(q)) {
    await q.query(`insert into fin_sync_pendentes (entidade, registro_id)
      select distinct case t.origem when 'COMPRA' then 'compra' else 'reembolso' end, t.origem_id from fin_titulos t
       where t.origem in ('COMPRA', 'REEMBOLSO') and t.conta_id = t.conta_origem_id
      on conflict (entidade, registro_id) do update set erro = '', tentativas = 0`);
  }
  avisar('fin', 0);
  return { corpo: { categorias } };
}));

// Tenta de novo tudo o que ficou pendente (depois de corrigir a causa).
rotasFinConfig.post('/fin/real/tentar', mutacao(async ({ q, avisar }) => {
  const n = (await q.query("update fin_sync_pendentes set erro = '' where erro <> ''")).rowCount;
  avisar('fin', 0);
  return { corpo: { tentando: n } };
}));

// ---------------- Parâmetros gerais e datas de bloqueio ----------------
const PARAMETROS = {
  bloqueio_operador: (v) => (v ? dataISO(v, 'Bloqueio para operadores') : null),
  bloqueio_todos: (v) => (v ? dataISO(v, 'Bloqueio para todos') : null),
  conciliacao_tolerancia_dias: (v) => Math.round(decimal(v, 'Tolerância da conciliação (dias)', { min: 0, max: 30 })),
  variacao_limite_pct: (v) => decimal(v, 'Limite de variação (%)', { min: 0, max: 1000 }),
  orcamento_acao_padrao: (v) => opcao(v, ['IGNORAR', 'AVISAR', 'BLOQUEAR'], 'Ação padrão do orçamento'),
  saldo_minimo_alerta: (v) => decimal(v, 'Saldo mínimo para alerta'),
};

rotasFinConfig.get('/fin/config', async (_req, res) => {
  const db = await obterBanco();
  const linhas = (await db.query('select chave, valor from fin_cfg order by chave')).rows;
  res.json(Object.fromEntries(linhas.map((l) => [l.chave, l.valor])));
});

rotasFinConfig.put('/fin/config', adm, mutacao(async ({ q, avisar }, req) => {
  const novos = {};
  for (const [chave, ler] of Object.entries(PARAMETROS)) {
    if (req.body[chave] === undefined) continue;
    novos[chave] = ler(req.body[chave] === '' ? null : req.body[chave]);
  }
  const todos = novos.bloqueio_todos !== undefined ? novos.bloqueio_todos : await cfg(q, 'bloqueio_todos');
  const oper = novos.bloqueio_operador !== undefined ? novos.bloqueio_operador : await cfg(q, 'bloqueio_operador');
  if (todos && oper && oper < todos) throw erro(400, 'O bloqueio para operadores não pode ser anterior ao bloqueio para todos.');
  for (const [chave, valor] of Object.entries(novos)) await gravarCfg(q, chave, valor);
  avisar('fin', 0);
  return { corpo: Object.fromEntries((await q.query('select chave, valor from fin_cfg')).rows.map((l) => [l.chave, l.valor])) };
}));

// ---------------- Alçadas ----------------
rotasFinConfig.get('/fin/alcadas', async (_req, res) => {
  const db = await obterBanco();
  res.json((await db.query(`select a.*, k.codigo as conta_codigo, k.nome as conta_nome from fin_cfg_alcadas a left join fin_contas k on k.id = a.conta_id
    order by a.tipo, a.valor_min`)).rows);
});

function lerAlcada(b) {
  return {
    tipo: opcao(b.tipo, ['PAGAMENTO', 'COMPRA', 'REEMBOLSO'], 'Tipo'),
    conta_id: idOpcional(b.conta_id, 'Conta'),
    valor_min: decimal(b.valor_min, 'A partir de (R$)', { min: 0 }),
    ativo: b.ativo === undefined ? true : bool(b.ativo),
  };
}

rotasFinConfig.post('/fin/alcadas', adm, mutacao(async ({ q, avisar }, req) => {
  const d = lerAlcada(req.body);
  if (d.conta_id) await buscarOu404(q, 'fin_contas', d.conta_id);
  const a = (await q.query('insert into fin_cfg_alcadas (tipo, conta_id, valor_min, ativo) values ($1, $2, $3, $4) returning *',
    [d.tipo, d.conta_id, d.valor_min, d.ativo])).rows[0];
  avisar('fin', a.id);
  return { status: 201, corpo: a };
}));

rotasFinConfig.put('/fin/alcadas/:id', adm, mutacao(async ({ q, avisar }, req) => {
  const a = await buscarOu404(q, 'fin_cfg_alcadas', id(req.params.id));
  if (a.versao !== versao(req.body.versao)) throw erro(409, 'Outra pessoa alterou esta alçada. A tela foi atualizada.');
  const d = lerAlcada({ ...a, ...req.body });
  const novo = (await q.query('update fin_cfg_alcadas set tipo = $2, conta_id = $3, valor_min = $4, ativo = $5, versao = versao + 1 where id = $1 returning *',
    [a.id, d.tipo, d.conta_id, d.valor_min, d.ativo])).rows[0];
  avisar('fin', a.id);
  return { corpo: novo };
}));

// ---------------- Aprovações (caixa de entrada) ----------------
rotasFinConfig.get('/fin/aprovacoes', async (req, res) => {
  const db = await obterBanco();
  const status = req.query.status ? opcao(req.query.status, ['PENDENTE', 'APROVADO', 'RECUSADO'], 'Situação') : null;
  res.json((await db.query(`select a.*, s.nome as solicitado_por_nome, d.nome as decidido_por_nome,
      t.codigo as titulo_codigo, t.vencimento as titulo_vencimento,
      (select coalesce(json_agg(distinct r.projeto_id), '[]'::json) from fin_titulo_rateios r
        where r.titulo_id = t.id and r.projeto_id is not null) as projetos
    from fin_aprovacoes a left join usuarios s on s.id = a.solicitado_por left join usuarios d on d.id = a.decidido_por
    left join fin_titulos t on a.entidade = 'fin_titulos' and t.id = a.entidade_id
    where ($1::text is null or a.status = $1) order by (a.status = 'PENDENTE') desc, a.criado_em desc limit 500`, [status])).rows);
});

// Aprovar ou recusar. Financeiro (operador) não aprova: separação de funções.
rotasFinConfig.post('/fin/aprovacoes/:id/decidir', exigirPerfil('APROVADOR', 'ADMINISTRADOR'), mutacao(async (ctx, req) => {
  const { q, user, avisar } = ctx;
  const a = (await q.query('select * from fin_aprovacoes where id = $1 for update', [id(req.params.id)])).rows[0];
  if (!a) throw erro(404, 'Aprovação não encontrada.');
  if (a.status !== 'PENDENTE') throw erro(409, `Esta aprovação já foi ${a.status === 'APROVADO' ? 'aprovada' : 'recusada'}.`);
  const decisao = opcao(req.body.decisao, ['APROVAR', 'RECUSAR'], 'Decisão');
  const just = textoLongo(req.body.justificativa, 'Justificativa', { max: 1000 });
  if (decisao === 'RECUSAR' && !just.trim()) throw erro(400, 'Para recusar, escreva a justificativa.');
  const status = decisao === 'APROVAR' ? 'APROVADO' : 'RECUSADO';
  const nova = (await q.query(`update fin_aprovacoes set status = $2, decidido_por = $3, decidido_em = now(), justificativa = $4
    where id = $1 returning *`, [a.id, status, user.id, just])).rows[0];
  const gancho = ganchoDecisao(a.entidade);
  if (gancho) await gancho(ctx, nova);
  avisar('fin', a.id);
  return { corpo: nova };
}));

// ---------------- Formas e condições de pagamento ----------------
rotasFinConfig.get('/fin/formas', async (_req, res) => {
  const db = await obterBanco();
  res.json((await db.query('select * from fin_cfg_formas order by ordem, nome')).rows);
});

rotasFinConfig.put('/fin/formas/:codigo', adm, mutacao(async ({ q, avisar }, req) => {
  const f = (await q.query('select * from fin_cfg_formas where codigo = $1', [String(req.params.codigo)])).rows[0];
  if (!f) throw erro(404, 'Forma não encontrada.');
  const novo = (await q.query('update fin_cfg_formas set nome = $2, ativo = $3 where codigo = $1 returning *',
    [f.codigo, texto(req.body.nome ?? f.nome, 'Nome', { max: 60, obrigatorio: true }), req.body.ativo === undefined ? f.ativo : bool(req.body.ativo)])).rows[0];
  avisar('fin', 0);
  return { corpo: novo };
}));

rotasFinConfig.get('/fin/condicoes', async (_req, res) => {
  const db = await obterBanco();
  res.json((await db.query('select * from fin_cfg_condicoes order by ativo desc, cardinality(dias), nome')).rows);
});

function lerDias(v) {
  const lista = (Array.isArray(v) ? v : String(v ?? '').split(/[/,;\s]+/)).filter((x) => String(x).trim() !== '').map(Number);
  if (!lista.length || lista.some((d) => !Number.isInteger(d) || d < 0 || d > 720)) throw erro(400, 'Dias: informe números inteiros, ex.: 30/60/90 (0 = à vista).');
  if (lista.length > 24) throw erro(400, 'No máximo 24 parcelas.');
  return lista;
}

rotasFinConfig.post('/fin/condicoes', adm, mutacao(async ({ q, avisar }, req) => {
  const nome = texto(req.body.nome, 'Nome', { max: 60, obrigatorio: true });
  if ((await q.query('select 1 from fin_cfg_condicoes where lower(nome) = lower($1)', [nome])).rows[0]) throw erro(409, 'Já existe uma condição com esse nome.');
  const c = (await q.query('insert into fin_cfg_condicoes (nome, dias) values ($1, $2) returning *', [nome, lerDias(req.body.dias)])).rows[0];
  avisar('fin', c.id);
  return { status: 201, corpo: c };
}));

rotasFinConfig.put('/fin/condicoes/:id', adm, mutacao(async ({ q, avisar }, req) => {
  const c = await buscarOu404(q, 'fin_cfg_condicoes', id(req.params.id));
  if (c.versao !== versao(req.body.versao)) throw erro(409, 'Outra pessoa alterou esta condição. A tela foi atualizada.');
  const novo = (await q.query('update fin_cfg_condicoes set nome = $2, dias = $3, ativo = $4, versao = versao + 1 where id = $1 returning *',
    [c.id, texto(req.body.nome ?? c.nome, 'Nome', { max: 60, obrigatorio: true }), req.body.dias === undefined ? c.dias : lerDias(req.body.dias),
      req.body.ativo === undefined ? c.ativo : bool(req.body.ativo)])).rows[0];
  avisar('fin', c.id);
  return { corpo: novo };
}));

// ---------------- Dimensões ----------------
rotasFinConfig.get('/fin/dimensoes', async (_req, res) => {
  const db = await obterBanco();
  res.json((await db.query(`select d.*, coalesce((select json_agg(v order by v.nome) from fin_cfg_dimensao_valores v where v.dimensao_id = d.id), '[]') as valores
    from fin_cfg_dimensoes d order by d.ativo desc, d.nome`)).rows);
});

rotasFinConfig.post('/fin/dimensoes', adm, mutacao(async ({ q, avisar }, req) => {
  const nome = texto(req.body.nome, 'Nome', { max: 60, obrigatorio: true });
  const codigo = String(req.body.codigo || nome).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30);
  if (!/^[a-z][a-z0-9_]{1,30}$/.test(codigo)) throw erro(400, 'Código da dimensão: letras minúsculas, números e _ (começando por letra).');
  if (['area', 'projeto'].includes(codigo)) throw erro(400, 'Área e projeto já são dimensões fixas.');
  if ((await q.query('select 1 from fin_cfg_dimensoes where codigo = $1', [codigo])).rows[0]) throw erro(409, 'Já existe uma dimensão com esse código.');
  const d = (await q.query('insert into fin_cfg_dimensoes (codigo, nome) values ($1, $2) returning *', [codigo, nome])).rows[0];
  avisar('fin', d.id);
  return { status: 201, corpo: d };
}));

rotasFinConfig.put('/fin/dimensoes/:id', adm, mutacao(async ({ q, avisar }, req) => {
  const d = await buscarOu404(q, 'fin_cfg_dimensoes', id(req.params.id));
  if (d.versao !== versao(req.body.versao)) throw erro(409, 'Outra pessoa alterou esta dimensão. A tela foi atualizada.');
  const novo = (await q.query('update fin_cfg_dimensoes set nome = $2, ativo = $3, versao = versao + 1 where id = $1 returning *',
    [d.id, texto(req.body.nome ?? d.nome, 'Nome', { max: 60, obrigatorio: true }), req.body.ativo === undefined ? d.ativo : bool(req.body.ativo)])).rows[0];
  avisar('fin', d.id);
  return { corpo: novo };
}));

rotasFinConfig.post('/fin/dimensoes/:id/valores', adm, mutacao(async ({ q, avisar }, req) => {
  const d = await buscarOu404(q, 'fin_cfg_dimensoes', id(req.params.id));
  const nome = texto(req.body.nome, 'Nome', { max: 120, obrigatorio: true });
  if ((await q.query('select 1 from fin_cfg_dimensao_valores where dimensao_id = $1 and lower(nome) = lower($2)', [d.id, nome])).rows[0]) throw erro(409, 'Esse valor já existe.');
  const v = (await q.query('insert into fin_cfg_dimensao_valores (dimensao_id, nome) values ($1, $2) returning *', [d.id, nome])).rows[0];
  avisar('fin', d.id);
  return { status: 201, corpo: v };
}));

rotasFinConfig.put('/fin/dimensao-valores/:id', adm, mutacao(async ({ q, avisar }, req) => {
  const v = await buscarOu404(q, 'fin_cfg_dimensao_valores', id(req.params.id));
  const novo = (await q.query('update fin_cfg_dimensao_valores set nome = $2, ativo = $3 where id = $1 returning *',
    [v.id, texto(req.body.nome ?? v.nome, 'Nome', { max: 120, obrigatorio: true }), req.body.ativo === undefined ? v.ativo : bool(req.body.ativo)])).rows[0];
  avisar('fin', v.dimensao_id);
  return { corpo: novo };
}));

// ---------------- Parâmetros fiscais (desligados até o contador validar) ----------------
rotasFinConfig.get('/fin/tributos-param', async (_req, res) => {
  const db = await obterBanco();
  res.json((await db.query('select * from fin_cfg_tributos where id = 1')).rows[0]);
});

function lerPercentuais(v, campo) {
  const obj = typeof v === 'string' ? (() => { try { return JSON.parse(v || '{}'); } catch { throw erro(400, `${campo}: formato inválido.`); } })() : (v || {});
  const saida = {};
  for (const [k, x] of Object.entries(obj)) {
    const nome = String(k).trim().toUpperCase().slice(0, 20);
    if (!nome) continue;
    saida[nome] = decimal(x, `${campo} ${nome}`, { min: 0, max: 100 });
  }
  return saida;
}

rotasFinConfig.put('/fin/tributos-param', adm, mutacao(async ({ q, avisar }, req) => {
  const t = (await q.query('select * from fin_cfg_tributos where id = 1 for update')).rows[0];
  if (t.versao !== versao(req.body.versao)) throw erro(409, 'Outra pessoa alterou os parâmetros fiscais. A tela foi atualizada.');
  const b = { ...t, ...req.body };
  const novo = (await q.query(`update fin_cfg_tributos set ativo = $1, regime = $2, municipio = $3, aliquotas = $4, retencoes = $5, observacoes = $6,
      versao = versao + 1 where id = 1 returning *`,
  [bool(b.ativo), opcao(b.regime || '', ['', 'SIMPLES', 'PRESUMIDO', 'REAL', 'MEI'], 'Regime'), texto(b.municipio, 'Município', { max: 120 }),
    JSON.stringify(lerPercentuais(b.aliquotas, 'Alíquota')), JSON.stringify(lerPercentuais(b.retencoes, 'Retenção')), textoLongo(b.observacoes, 'Observações', { max: 2000 })])).rows[0];
  avisar('fin', 1);
  return { corpo: novo };
}));

// ---------------- Integrações (credenciais nunca voltam para a tela) ----------------
const semSegredo = (i) => ({ ...i, credenciais: Object.fromEntries(Object.keys(i.credenciais || {}).map((k) => [k, '••••'])) });

rotasFinConfig.get('/fin/integracoes', async (_req, res) => {
  const db = await obterBanco();
  res.json((await db.query('select * from fin_cfg_integracoes order by nome')).rows.map(semSegredo));
});

rotasFinConfig.put('/fin/integracoes/:codigo', adm, mutacao(async ({ q, avisar }, req) => {
  const i = (await q.query('select * from fin_cfg_integracoes where codigo = $1 for update', [String(req.params.codigo)])).rows[0];
  if (!i) throw erro(404, 'Integração não encontrada.');
  const cred = { ...(i.credenciais || {}) };
  for (const [k, v] of Object.entries(req.body.credenciais || {})) {
    const chave = String(k).trim().slice(0, 60);
    if (!chave) continue;
    if (v === null) delete cred[chave];
    else if (String(v) !== '' && String(v) !== '••••') cred[chave] = String(v).slice(0, 500);
  }
  const novo = (await q.query(`update fin_cfg_integracoes set ativo = $2, credenciais = $3, observacoes = $4, atualizado_em = now() where codigo = $1 returning *`,
    [i.codigo, req.body.ativo === undefined ? i.ativo : bool(req.body.ativo), JSON.stringify(cred), textoLongo(req.body.observacoes ?? i.observacoes, 'Observações', { max: 1000 })])).rows[0];
  avisar('fin', 0);
  return { corpo: semSegredo(novo) };
}));

// ---------------- Histórico de alterações (auditoria) ----------------
rotasFinConfig.get('/fin/auditoria', async (req, res) => {
  const db = await obterBanco();
  const tabela = req.query.tabela ? String(req.query.tabela).slice(0, 60) : null;
  const registro = req.query.registro_id ? Number(req.query.registro_id) : null;
  const de = req.query.de ? dataISO(req.query.de, 'De') : null;
  const ate = req.query.ate ? dataISO(req.query.ate, 'Até') : null;
  res.json((await db.query(`select a.*, u.nome as usuario_nome from fin_auditoria a left join usuarios u on u.id = a.usuario_id
    where ($1::text is null or a.tabela = $1) and ($2::bigint is null or a.registro_id = $2)
      and ($3::date is null or a.em >= $3::date) and ($4::date is null or a.em < $4::date + 1)
    order by a.id desc limit 500`, [tabela, registro, de, ate])).rows);
});

// ---------------- Arquivos da simulação ----------------
rotasFinConfig.post('/fin/arquivos', mutacao(async ({ q, user, avisar }, req) => {
  const entidade = texto(req.body.entidade, 'Entidade', { max: 60 });
  if (entidade && !/^fin_[a-z_]+$/.test(entidade)) throw erro(400, 'Entidade inválida.');
  const a = await gravarArquivo(q, user, { nome: req.body.nome, conteudo: req.body.conteudo, entidade, entidadeId: idOpcional(req.body.entidade_id, 'Registro') });
  avisar('fin', a.id);
  return { status: 201, corpo: a };
}));

rotasFinConfig.get('/fin/arquivos', async (req, res) => {
  const db = await obterBanco();
  res.json((await db.query(`select id, nome, mime, tamanho, entidade, entidade_id, criado_em from fin_arquivos
    where ($1::text is null or entidade = $1) and ($2::int is null or entidade_id = $2) order by id desc limit 500`,
  [req.query.entidade ? String(req.query.entidade) : null, req.query.entidade_id ? Number(req.query.entidade_id) : null])).rows);
});

rotasFinConfig.get('/fin/arquivos/:id', async (req, res) => {
  const db = await obterBanco();
  const a = (await db.query('select * from fin_arquivos where id = $1', [id(req.params.id)])).rows[0];
  if (!a) throw erro(404, 'Arquivo não encontrado.');
  res.setHeader('Content-Type', a.mime === 'application/x-ofx' ? 'text/plain; charset=utf-8' : a.mime);
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(a.nome)}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(Buffer.from(a.conteudo));
});

// Vincula um arquivo já enviado a um registro (ex.: anexo do título).
rotasFinConfig.post('/fin/arquivos/:id/vincular', mutacao(async ({ q, avisar }, req) => {
  const a = await buscarOu404(q, 'fin_arquivos', id(req.params.id));
  const entidade = texto(req.body.entidade, 'Entidade', { max: 60, obrigatorio: true });
  if (!/^fin_[a-z_]+$/.test(entidade)) throw erro(400, 'Entidade inválida.');
  const novo = (await q.query('update fin_arquivos set entidade = $2, entidade_id = $3 where id = $1 returning id, nome, entidade, entidade_id',
    [a.id, entidade, id(req.body.entidade_id, 'Registro')])).rows[0];
  avisar('fin', a.id);
  return { corpo: novo };
}));

