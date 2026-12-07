// Financeiro teste · Bancos: extratos (OFX/CSV), conciliação, regras, checkpoints, comprovantes, transferências.
import { Router } from 'express';
import { guardaFin, conferirBloqueio, exigirPerfil, gravarArquivo } from '../lib/fin-base.js';
import { obterBanco } from '../db/index.js';
import { mutacao, buscarOu404 } from '../lib/mutacao.js';
import { id, idOpcional, texto, motivo, dataISO, hojeISO, versao, erro, opcao, decimal, bool, inteiro } from '../lib/http.js';
import { cent, reais, contaAnalitica } from '../lib/financeiro.js';
import { lerExtrato, normalizar } from '../lib/fin-extratos.js';

export const rotasFinBancos = Router();
guardaFin(rotasFinBancos);

async function conta(q, valor) {
  const c = (await q.query('select * from fin_contas_bancarias where id = $1 for update', [id(valor, 'Conta bancária')])).rows[0];
  if (!c) throw erro(404, 'Conta bancária não encontrada.');
  return c;
}
async function aberto(q, contaId, data) {
  const r = (await q.query('select max(ate) as ate from fin_conciliacao_fechamentos where conta_bancaria_id = $1 and reaberto_em is null', [contaId])).rows[0];
  if (r.ate && data <= r.ate) throw erro(409, 'A conciliação deste período está fechada. Peça ao Administrador para reabrir.');
}
async function lerEnvio(q, b) {
  const modelo = b.modelo_id ? await buscarOu404(q, 'fin_cfg_csv_modelos', id(b.modelo_id)) : {};
  return lerExtrato(b, modelo);
}
rotasFinBancos.get('/fin/extratos/modelos', async (_req, res) => {
  res.json((await (await obterBanco()).query('select * from fin_cfg_csv_modelos where ativo order by id')).rows);
});
rotasFinBancos.get('/fin/extratos', async (req, res) => {
  res.json((await (await obterBanco()).query(`select e.*, a.nome as arquivo_nome, b.nome as conta_nome from fin_extratos e
    join fin_contas_bancarias b on b.id = e.conta_bancaria_id left join fin_arquivos a on a.id = e.arquivo_id
    where ($1::integer is null or e.conta_bancaria_id = $1) order by e.id desc limit 100`, [idOpcional(req.query.conta_bancaria_id)])).rows);
});
rotasFinBancos.post('/fin/extratos/previa', async (req, res) => {
  const r = await lerEnvio(await obterBanco(), req.body);
  res.json({ ...r, quantidade: r.itens.length, itens: r.itens.slice(0, 50) });
});
rotasFinBancos.post('/fin/extratos/importar', mutacao(async ({ q, user, avisar }, req) => {
  const b = await conta(q, req.body.conta_bancaria_id);
  if (!b.ativo) throw erro(400, 'A conta está desativada.');
  const r = await lerEnvio(q, req.body);
  await aberto(q, b.id, r.periodo_de);
  await conferirBloqueio(q, user, r.periodo_de);
  const arquivo = await gravarArquivo(q, user, { ...req.body, entidade: 'fin_extratos' });
  const e = (await q.query(`insert into fin_extratos (conta_bancaria_id, arquivo_id, formato, modelo_id, periodo_de, periodo_ate, saldo_final, saldo_data, conta_arquivo, linhas, criado_por)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning *`,
  [b.id, arquivo.id, r.formato, idOpcional(req.body.modelo_id), r.periodo_de, r.periodo_ate, r.saldo_final, r.saldo_data, r.conta_arquivo, r.itens.length, user.id])).rows[0];
  let importadas = 0;
  for (const it of r.itens) {
    const novo = await q.query(`insert into fin_extrato_itens (extrato_id, conta_bancaria_id, data, valor, descricao, documento, fitid, chave_dup)
      values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (conta_bancaria_id, chave_dup) do nothing`,
    [e.id, b.id, it.data, it.valor, it.descricao, it.documento, it.fitid, it.chave_dup]);
    importadas += novo.rowCount;
    if (!novo.rowCount) {
      const anterior = (await q.query('select data, valor from fin_extrato_itens where conta_bancaria_id = $1 and chave_dup = $2', [b.id, it.chave_dup])).rows[0];
      if (anterior.data !== it.data || cent(anterior.valor) !== cent(it.valor)) throw erro(409, 'O banco reutilizou um identificador com data ou valor diferente. Confira o arquivo antes de importar.');
    }
  }
  await q.query('update fin_extratos set importadas = $2, duplicadas = $3 where id = $1', [e.id, importadas, r.itens.length - importadas]);
  await q.query('update fin_arquivos set entidade_id = $2 where id = $1', [arquivo.id, e.id]);
  if (r.saldo_final != null) await q.query(`insert into fin_checkpoints (conta_bancaria_id, data, saldo_banco, origem, extrato_id, criado_por)
    values ($1,$2,$3,'EXTRATO',$4,$5)`, [b.id, r.saldo_data, r.saldo_final, e.id, user.id]);
  avisar('fin_teste', e.id);
  return { status: 201, corpo: { id: e.id, importadas, duplicadas: r.itens.length - importadas } };
}));

rotasFinBancos.get('/fin/conciliacao', async (req, res) => {
  const db = await obterBanco(), cid = id(req.query.conta_bancaria_id, 'Conta bancária');
  const status = opcao(req.query.status || '', ['', 'PENDENTE', 'CONCILIADO', 'INVESTIGAR', 'IGNORADO'], 'Situação');
  const de = dataISO(req.query.de, 'De', { obrigatorio: false }), ate = dataISO(req.query.ate, 'Até', { obrigatorio: false });
  if (de && ate && de > ate) throw erro(400, 'A data inicial é depois da final.');
  const itens = (await db.query(`select * from fin_extrato_itens where conta_bancaria_id = $1 and ($2 = '' or status = $2)
    and ($3::date is null or data >= $3) and ($4::date is null or data <= $4) order by data desc, id desc limit 1000`, [cid, status, de, ate])).rows;
  const movimentos = (await db.query(`select m.* from fin_movimentos m where m.conta_bancaria_id = $1
    and not exists (select 1 from fin_conciliacoes c where c.movimento_id = m.id and c.desfeita_em is null)
    and ($2::date is null or m.data >= $2) and ($3::date is null or m.data <= $3)
    and not exists (select 1 from fin_movimentos e where e.estorno_de = m.id) order by m.data desc, m.id desc limit 2000`, [cid, de, ate])).rows;
  const regras = (await db.query('select * from fin_regras where ativo and (conta_bancaria_id is null or conta_bancaria_id = $1) order by prioridade, id', [cid])).rows;
  const checkpoints = (await db.query(`select c.*, coalesce((select sum(m.valor) from fin_movimentos m where m.conta_bancaria_id = c.conta_bancaria_id and m.data <= c.data), 0) as saldo_erp
    from fin_checkpoints c where c.conta_bancaria_id = $1 order by c.data desc, c.id desc limit 20`, [cid])).rows;
  const fechamentos = (await db.query('select * from fin_conciliacao_fechamentos where conta_bancaria_id = $1 order by id desc', [cid])).rows;
  const resumo = (await db.query(`select count(*)::int as total, count(*) filter (where status = 'PENDENTE')::int as pendentes,
    count(*) filter (where status = 'CONCILIADO')::int as conciliados, count(*) filter (where status = 'INVESTIGAR')::int as investigar,
    coalesce(sum(valor) filter (where status = 'PENDENTE'), 0) as valor_pendente from fin_extrato_itens where conta_bancaria_id = $1`, [cid])).rows[0];
  res.json({ resumo, movimentos, checkpoints, fechamentos, itens: itens.map((it) => ({ ...it,
    sugestoes: it.status === 'CONCILIADO' ? [] : movimentos.filter((m) => cent(m.valor) === cent(it.valor) && Math.abs(Date.parse(m.data) - Date.parse(it.data)) <= 3 * 86400000).map((m) => m.id),
    regra: regras.find((r) => (!r.sentido || r.sentido === (cent(it.valor) > 0 ? 'ENTRADA' : 'SAIDA'))
      && normalizar(it.descricao).includes(normalizar(r.texto))
      && (r.valor_min == null || Math.abs(cent(it.valor)) >= cent(r.valor_min)) && (r.valor_max == null || Math.abs(cent(it.valor)) <= cent(r.valor_max))) || null,
  })) });
});

rotasFinBancos.post('/fin/conciliacao/:id/vincular', mutacao(async ({ q, user, avisar }, req) => {
  // Bloquear a conta serializa conciliações concorrentes e o fechamento.
  const ref = await buscarOu404(q, 'fin_extrato_itens', id(req.params.id));
  await conta(q, ref.conta_bancaria_id);
  const it = (await q.query('select * from fin_extrato_itens where id = $1 for update', [ref.id])).rows[0];
  if (it.versao !== versao(req.body.versao)) throw erro(409, 'Este item foi alterado. Atualize a conciliação.');
  if (it.status === 'CONCILIADO') throw erro(409, 'Este item já foi conciliado.');
  await aberto(q, it.conta_bancaria_id, it.data);
  await conferirBloqueio(q, user, it.data);
  const ids = [...new Set((Array.isArray(req.body.movimento_ids) ? req.body.movimento_ids : []).map((v) => id(v)))];
  if (!ids.length || ids.length > 100) throw erro(400, 'Selecione de 1 a 100 movimentos.');
  const movs = (await q.query(`select m.* from fin_movimentos m where m.id = any($1::integer[]) and m.conta_bancaria_id = $2
    and not exists (select 1 from fin_conciliacoes c where c.movimento_id = m.id and c.desfeita_em is null)
    and not exists (select 1 from fin_movimentos e where e.estorno_de = m.id) for update`, [ids, it.conta_bancaria_id])).rows;
  if (movs.length !== ids.length) throw erro(409, 'Há movimento de outra conta, estornado ou já conciliado. Atualize a tela.');
  if (movs.reduce((s, m) => s + cent(m.valor), 0) !== cent(it.valor)) throw erro(400, 'A soma dos movimentos deve ser igual ao valor com sinal do extrato.');
  for (const m of movs) {
    await aberto(q, it.conta_bancaria_id, m.data);
    await q.query(`insert into fin_conciliacoes (extrato_item_id, movimento_id, tipo, criado_por) values ($1,$2,'MANUAL',$3)`, [it.id, m.id, user.id]);
  }
  await q.query("update fin_extrato_itens set status = 'CONCILIADO', versao = versao + 1, atualizado_em = now() where id = $1", [it.id]);
  avisar('fin_teste', it.id);
  return { corpo: { ok: true } };
}));

rotasFinBancos.post('/fin/conciliacao/:id/desfazer', mutacao(async ({ q, user, avisar }, req) => {
  const ref = await buscarOu404(q, 'fin_extrato_itens', id(req.params.id));
  await conta(q, ref.conta_bancaria_id);
  const it = (await q.query('select * from fin_extrato_itens where id = $1 for update', [ref.id])).rows[0];
  if (it.versao !== versao(req.body.versao)) throw erro(409, 'Item alterado. Atualize a tela.');
  if (it.status !== 'CONCILIADO') throw erro(409, 'Este item não está conciliado.');
  await aberto(q, it.conta_bancaria_id, it.data);
  const movs = (await q.query(`select m.data from fin_conciliacoes c join fin_movimentos m on m.id = c.movimento_id
    where c.extrato_item_id = $1 and c.desfeita_em is null`, [it.id])).rows;
  for (const m of movs) await aberto(q, it.conta_bancaria_id, m.data);
  await q.query(`update fin_conciliacoes set desfeita_em = now(), desfeita_por = $2, motivo_desfazer = $3 where extrato_item_id = $1 and desfeita_em is null`, [it.id, user.id, motivo(req.body.motivo)]);
  await q.query("update fin_extrato_itens set status = 'PENDENTE', versao = versao + 1, atualizado_em = now() where id = $1", [it.id]);
  avisar('fin_teste', it.id);
  return { corpo: { ok: true } };
}));

rotasFinBancos.post('/fin/conciliacao/:id/status', mutacao(async ({ q, avisar }, req) => {
  const ref = await buscarOu404(q, 'fin_extrato_itens', id(req.params.id));
  await conta(q, ref.conta_bancaria_id);
  const it = (await q.query('select * from fin_extrato_itens where id = $1 for update', [ref.id])).rows[0];
  if (it.versao !== versao(req.body.versao)) throw erro(409, 'Item alterado. Atualize a tela.');
  if (it.status === 'CONCILIADO') throw erro(409, 'Desfaça a conciliação antes de alterar a situação.');
  await aberto(q, it.conta_bancaria_id, it.data);
  const status = opcao(req.body.status, ['PENDENTE', 'INVESTIGAR', 'IGNORADO'], 'Situação');
  const obs = status === 'PENDENTE' ? '' : motivo(req.body.motivo);
  await q.query('update fin_extrato_itens set status = $2, observacao = $3, versao = versao + 1, atualizado_em = now() where id = $1', [it.id, status, obs]);
  avisar('fin_teste', it.id); return { corpo: { ok: true } };
}));

rotasFinBancos.post('/fin/conciliacao/fechar-periodo', exigirPerfil('ADMINISTRADOR'), mutacao(async ({ q, user, avisar }, req) => {
  const c = await conta(q, req.body.conta_bancaria_id), ate = dataISO(req.body.ate, 'Até');
  if (ate > hojeISO()) throw erro(400, 'Não feche uma data futura.');
  await aberto(q, c.id, ate);
  const pend = (await q.query("select 1 from fin_extrato_itens where conta_bancaria_id = $1 and data <= $2 and status in ('PENDENTE','INVESTIGAR') limit 1", [c.id, ate])).rows[0];
  if (pend) throw erro(409, 'Resolva os itens pendentes e em investigação antes de fechar.');
  const saldo = (await q.query('select coalesce(sum(valor),0) as valor from fin_movimentos where conta_bancaria_id = $1 and data <= $2', [c.id, ate])).rows[0].valor;
  const banco = decimal(req.body.saldo_banco, 'Saldo informado pelo banco', { min: -999999999 });
  if (cent(saldo) !== cent(banco)) throw erro(409, `O saldo do sistema (${reais(cent(saldo))}) difere do banco. Confira a conciliação.`);
  const r = (await q.query(`insert into fin_conciliacao_fechamentos (conta_bancaria_id, ate, saldo_banco, saldo_erp, observacao, fechado_por)
    values ($1,$2,$3,$4,$5,$6) returning *`, [c.id, ate, banco, saldo, texto(req.body.observacao, 'Observação', { max: 500 }), user.id])).rows[0];
  avisar('fin_teste', r.id); return { status: 201, corpo: r };
}));
rotasFinBancos.post('/fin/conciliacao/fechamentos/:id/reabrir', exigirPerfil('ADMINISTRADOR'), mutacao(async ({ q, user, avisar }, req) => {
  const f = await buscarOu404(q, 'fin_conciliacao_fechamentos', id(req.params.id));
  await conta(q, f.conta_bancaria_id);
  const atual = (await q.query('select * from fin_conciliacao_fechamentos where id = $1 for update', [f.id])).rows[0];
  if (atual.reaberto_em) throw erro(409, 'Este fechamento já foi reaberto.');
  await q.query('update fin_conciliacao_fechamentos set reaberto_em = now(), reaberto_por = $2, motivo_reabertura = $3 where id = $1', [f.id, user.id, motivo(req.body.motivo)]);
  avisar('fin_teste', f.id); return { corpo: { ok: true } };
}));

rotasFinBancos.get('/fin/transferencias', async (_req, res) => {
  res.json((await (await obterBanco()).query(`select t.*, o.nome as origem_nome, d.nome as destino_nome from fin_transferencias t
    join fin_contas_bancarias o on o.id = t.origem_id join fin_contas_bancarias d on d.id = t.destino_id order by t.data desc, t.id desc limit 1000`)).rows);
});

rotasFinBancos.get('/fin/regras', async (_req, res) => {
  res.json((await (await obterBanco()).query(`select r.*, k.nome as conta_nome, k.codigo from fin_regras r left join fin_contas k on k.id = r.acao_conta_id order by r.prioridade, r.id`)).rows);
});
rotasFinBancos.post('/fin/regras', exigirPerfil('ADMINISTRADOR'), mutacao(async ({ q, user, avisar }, req) => {
  const b = req.body, cid = idOpcional(b.conta_bancaria_id), kid = idOpcional(b.acao_conta_id);
  if (cid) await conta(q, cid);
  if (kid) await contaAnalitica(q, kid);
  const trecho = texto(b.texto, 'Trecho da descrição', { max: 200, obrigatorio: true });
  if (!kid && !bool(b.acao_sugerir_titulo)) throw erro(400, 'Escolha uma categoria ou a sugestão de título.');
  const r = (await q.query(`insert into fin_regras (nome, texto, conta_bancaria_id, sentido, prioridade, acao_conta_id, acao_sugerir_titulo, criado_por)
    values ($1,$2,$3,$4,$5,$6,$7,$8) returning *`, [texto(b.nome, 'Nome', { obrigatorio: true }), trecho, cid,
    opcao(b.sentido || '', ['', 'ENTRADA', 'SAIDA'], 'Sentido'), inteiro(b.prioridade ?? 100, 'Prioridade', { min: 1, max: 9999 }), kid, bool(b.acao_sugerir_titulo), user.id])).rows[0];
  avisar('fin_teste', r.id); return { status: 201, corpo: r };
}));
rotasFinBancos.put('/fin/regras/:id', exigirPerfil('ADMINISTRADOR'), mutacao(async ({ q, avisar }, req) => {
  const r = (await q.query('update fin_regras set ativo = $3, versao = versao + 1, atualizado_em = now() where id = $1 and versao = $2 returning *',
    [id(req.params.id), versao(req.body.versao), bool(req.body.ativo)])).rows[0];
  if (!r) throw erro(409, 'Regra alterada. Atualize a tela.');
  avisar('fin_teste', r.id); return { corpo: r };
}));
