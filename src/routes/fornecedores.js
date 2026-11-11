// Fornecedores.
// Ler: todos. Alterar: Suprimentos ou ADM. Fornecedor usado em histórico é desativado, nunca apagado.
import { Router } from 'express';
import { exigir } from '../lib/auth.js';
import { mutacao, atualizarComVersao, buscarOu404 } from '../lib/mutacao.js';
import { obterBanco } from '../db/index.js';
import { texto, textoLongo, id, bool, email, url, documento, motivo, versao, erro } from '../lib/http.js';

export const rotasFornecedores = Router();

rotasFornecedores.get('/', async (req, res) => {
  const db = await obterBanco();
  const params = [];
  const where = [];
  const busca = texto(req.query.q, 'Busca', { max: 100 });
  if (busca) {
    params.push(`%${busca.toLowerCase()}%`);
    where.push(`(lower(f.nome) like $1 or lower(f.razao_social) like $1 or f.documento like $1 or lower(f.categorias) like $1)`);
  }
  const r = await db.query(
    `select f.*,
            (select count(*)::int from compras co where co.fornecedor_id = f.id and co.situacao <> 'CANCELADO') as compras
       from fornecedores f
       ${where.length ? `where ${where.join(' and ')}` : ''}
      order by f.ativo desc, f.nome`,
    params,
  );
  res.json(r.rows);
});

rotasFornecedores.get('/:id', async (req, res) => {
  const db = await obterBanco();
  const fornecedorId = id(req.params.id);
  const f = (await db.query('select * from fornecedores where id = $1', [fornecedorId])).rows[0];
  if (!f) throw erro(404, 'Fornecedor não encontrado.');
  res.json(f);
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
  await auditar('fornecedor', f.id, 'Fornecedor cadastrado', null, f);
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

