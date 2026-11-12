// Fornecedores e seus canais de compra (onde cada um vende: loja própria, Mercado Livre, WhatsApp…).
// Ler: todos. Alterar: Suprimentos ou ADM. Fornecedor usado em histórico é desativado, nunca apagado.
import { Router } from 'express';
import { exigir, pode } from '../lib/auth.js';
import { mutacao, atualizarComVersao, buscarOu404 } from '../lib/mutacao.js';
import { obterBanco } from '../db/index.js';
import { texto, textoLongo, id, bool, email, url, documento, motivo, versao, erro } from '../lib/http.js';

export const rotasFornecedores = Router();

// CPF/CNPJ, e-mail, telefone, contato e observações: só Suprimentos (cadastra) e Financeiro (paga).
// Os demais veem o necessário para escolher o fornecedor: nome, categorias, site e canais de venda.
const veDadosFornecedor = (user) => pode(user, 'suprimentos', 'financeiro');
const PUBLICO_FORNECEDOR = ['id', 'nome', 'categorias', 'site', 'ativo', 'versao', 'compras', 'canais'];
const resumoFornecedor = (f) => Object.fromEntries(PUBLICO_FORNECEDOR.filter((k) => k in f).map((k) => [k, f[k]]));

rotasFornecedores.get('/', async (req, res) => {
  const db = await obterBanco();
  const params = [];
  const where = [];
  const busca = texto(req.query.q, 'Busca', { max: 100 });
  if (busca) {
    params.push(`%${busca.toLowerCase()}%`);
    where.push(veDadosFornecedor(req.user)
      ? `(lower(f.nome) like $1 or lower(f.razao_social) like $1 or f.documento like $1 or lower(f.categorias) like $1)`
      : `(lower(f.nome) like $1 or lower(f.categorias) like $1)`);
  }
  const r = await db.query(
    `select f.*,
            (select count(*)::int from compras co where co.fornecedor_id = f.id and co.situacao <> 'CANCELADO') as compras,
            coalesce((select json_agg(json_build_object('id', c.id, 'canal', c.canal, 'vendedor', c.vendedor, 'url', c.url,
                        'ativo', c.ativo, 'versao', c.versao) order by c.ativo desc, c.canal, c.vendedor)
                        from fornecedor_canais c where c.fornecedor_id = f.id), '[]'::json) as canais
       from fornecedores f
       ${where.length ? `where ${where.join(' and ')}` : ''}
      order by f.ativo desc, f.nome`,
    params,
  );
  res.json(veDadosFornecedor(req.user) ? r.rows : r.rows.map(resumoFornecedor));
});

rotasFornecedores.get('/:id', async (req, res) => {
  const db = await obterBanco();
  const fornecedorId = id(req.params.id);
  const f = (await db.query('select * from fornecedores where id = $1', [fornecedorId])).rows[0];
  if (!f) throw erro(404, 'Fornecedor não encontrado.');
  f.canais = (await db.query('select * from fornecedor_canais where fornecedor_id = $1 order by ativo desc, canal, vendedor', [fornecedorId])).rows;
  res.json(veDadosFornecedor(req.user) ? f : resumoFornecedor(f));
});

function lerDados(body) {
  return {
    nome: texto(body.nome, 'Nome', { max: 140, obrigatorio: true }),
    razao_social: texto(body.razao_social, 'Razão social', { max: 180 }),
    documento: documento(body.documento),
    email: email(body.email, 'E-mail'),
    telefone: texto(body.telefone, 'Telefone', { max: 40 }),
    contato: texto(body.contato, 'Contato', { max: 120 }),
    categorias: texto(body.categorias, 'Categorias fornecidas', { max: 300 }),
    site: url(body.site, 'Site'),
    observacoes: textoLongo(body.observacoes, 'Observações', { max: 2000 }),
  };
}

function lerCanal(body, n = '') {
  return {
    canal: texto(body.canal, `Canal${n}`, { max: 60, obrigatorio: true }),
    vendedor: texto(body.vendedor, `Nome na plataforma${n}`, { max: 140 }),
    url: url(body.url, `Link da loja${n}`),
  };
}

async function canalDuplicado(q, fornecedorId, c, idAtual = 0) {
  const r = (await q.query(
    `select 1 from fornecedor_canais
      where fornecedor_id = $1 and lower(canal) = lower($2) and lower(vendedor) = lower($3) and id <> $4`,
    [fornecedorId, c.canal, c.vendedor, idAtual],
  )).rows[0];
  if (r) throw erro(409, `O canal "${c.canal}${c.vendedor ? ` (${c.vendedor})` : ''}" já está cadastrado para este fornecedor.`);
}

async function conferirDuplicados(q, dados, idAtual = 0) {
  const n = (await q.query('select nome from fornecedores where lower(nome) = lower($1) and id <> $2', [dados.nome, idAtual])).rows[0];
  if (n) throw erro(409, `Já existe um fornecedor chamado "${n.nome}". Edite o cadastro existente.`);
  if (dados.documento) {
    const d = (await q.query('select nome from fornecedores where documento = $1 and id <> $2', [dados.documento, idAtual])).rows[0];
    if (d) throw erro(409, `Este CPF/CNPJ já está cadastrado no fornecedor "${d.nome}".`);
  }
}

rotasFornecedores.post('/', exigir('suprimentos'), mutacao(async ({ q, auditar, avisar }, req) => {
  const dados = lerDados(req.body);
  await conferirDuplicados(q, dados);
  const f = (await q.query(
    `insert into fornecedores (nome, razao_social, documento, email, telefone, contato, categorias, site, observacoes)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning *`,
    [dados.nome, dados.razao_social, dados.documento, dados.email, dados.telefone, dados.contato, dados.categorias, dados.site, dados.observacoes],
  )).rows[0];
  // Canais informados junto com o cadastro (opcionais).
  const canais = Array.isArray(req.body.canais) ? req.body.canais.filter((c) => c && String(c.canal || '').trim()) : [];
  if (canais.length > 20) throw erro(400, 'Canais demais de uma vez.');
  const criados = [];
  for (const [i, b] of canais.entries()) {
    const c = lerCanal(b, ` ${i + 1}`);
    await canalDuplicado(q, f.id, c);
    criados.push((await q.query(
      'insert into fornecedor_canais (fornecedor_id, canal, vendedor, url) values ($1, $2, $3, $4) returning *',
      [f.id, c.canal, c.vendedor, c.url],
    )).rows[0]);
  }
  await auditar('fornecedor', f.id, 'Fornecedor cadastrado', null, { ...f, canais: criados.map((c) => c.canal + (c.vendedor ? ` (${c.vendedor})` : '')) });
  avisar('fornecedor', f.id);
  return { status: 201, corpo: f };
}));

rotasFornecedores.put('/:id', exigir('suprimentos'), mutacao(async ({ q, auditar, avisar }, req) => {
  const fornecedorId = id(req.params.id);
  const atual = await buscarOu404(q, 'fornecedores', fornecedorId);
  const dados = lerDados(req.body);
  const m = motivo(req.body.motivo);
  await conferirDuplicados(q, dados, fornecedorId);
  const novo = await atualizarComVersao(q, 'fornecedores', fornecedorId, versao(req.body.versao), dados);
  await auditar('fornecedor', fornecedorId, 'Fornecedor alterado', atual, novo, m);
  avisar('fornecedor', fornecedorId);
  return { corpo: novo };
}));

rotasFornecedores.post('/:id/situacao', exigir('suprimentos'), mutacao(async ({ q, auditar, avisar }, req) => {
  const fornecedorId = id(req.params.id);
  const atual = await buscarOu404(q, 'fornecedores', fornecedorId);
  const ativo = bool(req.body.ativo);
  const m = motivo(req.body.motivo);
  const novo = await atualizarComVersao(q, 'fornecedores', fornecedorId, versao(req.body.versao), { ativo });
  await auditar('fornecedor', fornecedorId, ativo ? 'Fornecedor reativado' : 'Fornecedor desativado', atual, novo, m);
  avisar('fornecedor', fornecedorId);
  return { corpo: novo };
}));


// ---------------- Canais de compra ----------------
rotasFornecedores.post('/:id/canais', exigir('suprimentos'), mutacao(async ({ q, auditar, avisar }, req) => {
  const fornecedorId = id(req.params.id);
  const f = await buscarOu404(q, 'fornecedores', fornecedorId);
  if (!f.ativo) throw erro(400, 'Fornecedor desativado. Reative antes de incluir canais.');
  const c = lerCanal(req.body);
  await canalDuplicado(q, fornecedorId, c);
  const novo = (await q.query(
    'insert into fornecedor_canais (fornecedor_id, canal, vendedor, url) values ($1, $2, $3, $4) returning *',
    [fornecedorId, c.canal, c.vendedor, c.url],
  )).rows[0];
  await auditar('fornecedor', fornecedorId, 'Canal de compra incluído', null, { ...novo, rotulo: f.nome });
  avisar('fornecedor', fornecedorId);
  return { status: 201, corpo: novo };
}));

async function canalDoFornecedor(q, fornecedorId, canalId) {
  const c = await buscarOu404(q, 'fornecedor_canais', canalId);
  if (c.fornecedor_id !== fornecedorId) throw erro(404, 'Canal não encontrado.');
  return c;
}

rotasFornecedores.put('/:id/canais/:canalId', exigir('suprimentos'), mutacao(async ({ q, auditar, avisar }, req) => {
  const fornecedorId = id(req.params.id);
  const atual = await canalDoFornecedor(q, fornecedorId, id(req.params.canalId));
  const c = lerCanal(req.body);
  const m = motivo(req.body.motivo);
  await canalDuplicado(q, fornecedorId, c, atual.id);
  const novo = await atualizarComVersao(q, 'fornecedor_canais', atual.id, versao(req.body.versao), c);
  await auditar('fornecedor', fornecedorId, 'Canal de compra alterado', atual, novo, m);
  avisar('fornecedor', fornecedorId);
  return { corpo: novo };
}));

rotasFornecedores.post('/:id/canais/:canalId/situacao', exigir('suprimentos'), mutacao(async ({ q, auditar, avisar }, req) => {
  const fornecedorId = id(req.params.id);
  const atual = await canalDoFornecedor(q, fornecedorId, id(req.params.canalId));
  const ativo = bool(req.body.ativo);
  const m = motivo(req.body.motivo);
  const novo = await atualizarComVersao(q, 'fornecedor_canais', atual.id, versao(req.body.versao), { ativo });
  await auditar('fornecedor', fornecedorId, ativo ? 'Canal de compra reativado' : 'Canal de compra desativado', atual, novo, m);
  avisar('fornecedor', fornecedorId);
  return { corpo: novo };
}));
