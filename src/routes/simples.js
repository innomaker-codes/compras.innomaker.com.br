// Cadastros simples: locais de estoque e listas (categorias e unidades).
import { Router } from 'express';
import { exigir } from '../lib/auth.js';
import { mutacao, atualizarComVersao, buscarOu404 } from '../lib/mutacao.js';
import { obterBanco } from '../db/index.js';
import { texto, id, inteiro, bool, motivo, versao, opcao, erro } from '../lib/http.js';

// ---------------- Locais ----------------
// Ler: todos. Alterar: Estoque ou ADM.
export const rotasLocais = Router();

rotasLocais.get('/', async (_req, res) => {
  const db = await obterBanco();
  res.json((await db.query('select * from locais order by ativo desc, nome')).rows);
});

async function localDuplicado(q, nome, idAtual = 0) {
  const r = (await q.query('select nome from locais where lower(nome) = lower($1) and id <> $2', [nome, idAtual])).rows[0];
  if (r) throw erro(409, `Já existe um local chamado "${r.nome}".`);
}

rotasLocais.post('/', exigir('estoque'), mutacao(async ({ q, auditar, avisar }, req) => {
  const nome = texto(req.body.nome, 'Nome', { max: 100, obrigatorio: true });
  const descricao = texto(req.body.descricao, 'Descrição', { max: 300 });
  await localDuplicado(q, nome);
  const novo = (await q.query('insert into locais (nome, descricao) values ($1, $2) returning *', [nome, descricao])).rows[0];
  await auditar('local', novo.id, 'Local criado', null, novo);
  avisar('local', novo.id);
  return { status: 201, corpo: novo };
}));

rotasLocais.put('/:id', exigir('estoque'), mutacao(async ({ q, auditar, avisar }, req) => {
  const localId = id(req.params.id);
  const atual = await buscarOu404(q, 'locais', localId);
  const nome = texto(req.body.nome, 'Nome', { max: 100, obrigatorio: true });
  const descricao = texto(req.body.descricao, 'Descrição', { max: 300 });
  const m = motivo(req.body.motivo);
  await localDuplicado(q, nome, localId);
  const novo = await atualizarComVersao(q, 'locais', localId, versao(req.body.versao), { nome, descricao });
  await auditar('local', localId, 'Local alterado', atual, novo, m);
  avisar('local', localId);
  return { corpo: novo };
}));

rotasLocais.post('/:id/situacao', exigir('estoque'), mutacao(async ({ q, auditar, avisar }, req) => {
  const localId = id(req.params.id);
  const atual = await buscarOu404(q, 'locais', localId);
  const ativo = bool(req.body.ativo);
  const m = motivo(req.body.motivo);
  const novo = await atualizarComVersao(q, 'locais', localId, versao(req.body.versao), { ativo });
  await auditar('local', localId, ativo ? 'Local reativado' : 'Local desativado', atual, novo, m);
  avisar('local', localId);
  return { corpo: novo };
}));

// Excluir local: só se nenhum item do inventário está ou já esteve nele. Com itens, a saída é
// mover os itens para outro local ou desativar (o histórico continua apontando para ele).
rotasLocais.delete('/:id', exigir('estoque'), mutacao(async ({ q, auditar, avisar }, req) => {
  const localId = id(req.params.id);
  const atual = await buscarOu404(q, 'locais', localId);
  const m = motivo(req.body?.motivo);
  const n = Number((await q.query('select count(*)::int as n from estoque_itens where local_id = $1', [localId])).rows[0].n);
  if (n) throw erro(409, `${atual.nome} tem ${n} ${n === 1 ? 'item' : 'itens'} no inventário. Mova os itens para outro local (Editar, no item) ou desative o local.`);
  await q.query('delete from locais where id = $1', [localId]);
  await auditar('local', localId, 'Local excluído', atual, null, m);
  avisar('local', localId);
  return { corpo: { ok: true } };
}));

// ---------------- Listas ----------------
// Ler: todos. Alterar: ADM.
export const rotasListas = Router();
const TIPOS = ['CATEGORIA', 'UNIDADE'];

// Sigla da categoria: 3 letras maiúsculas, vai no ID do material (PRJ-023-ELE-NAC-001).
function lerExtras(tipo, body, atual = {}) {
  if (tipo === 'CATEGORIA') {
    const sigla = texto(body.sigla ?? atual.sigla, 'Sigla', { max: 3, obrigatorio: true }).toUpperCase();
    if (!/^[A-Z]{3}$/.test(sigla)) throw erro(400, 'A sigla da categoria tem 3 letras, sem acento (ex.: ELE).');
    return { sigla };
  }
  return { fracionavel: bool(body.fracionavel ?? atual.fracionavel) };
}

async function siglaDuplicada(q, sigla, idAtual = 0) {
  if (!sigla) return;
  const r = (await q.query(`select valor from listas where tipo = 'CATEGORIA' and sigla = $1 and id <> $2`, [sigla, idAtual])).rows[0];
  if (r) throw erro(409, `A sigla ${sigla} já é da categoria "${r.valor}".`);
}

rotasListas.get('/', async (req, res) => {
  const db = await obterBanco();
  const params = [];
  let where = '';
  if (req.query.tipo) {
    params.push(opcao(req.query.tipo, TIPOS, 'Tipo'));
    where = 'where tipo = $1';
  }
  res.json((await db.query(`select * from listas ${where} order by tipo, ativo desc, ordem, valor`, params)).rows);
});

// Chave para comparar categorias: sem acento, sem maiúsculas e no singular (cada palavra).
// "Consumíveis", "consumivel" e "Consumível" dão a mesma chave.
export function chaveCategoria(valor) {
  const singular = (p) => {
    if (p.length <= 3) return p;
    if (/(oes|aes|aos)$/.test(p)) return `${p.slice(0, -3)}ao`;
    if (/eis$/.test(p)) return `${p.slice(0, -3)}el`;
    if (/ais$/.test(p)) return `${p.slice(0, -3)}al`;
    if (/ois$/.test(p)) return `${p.slice(0, -3)}ol`;
    if (/ns$/.test(p)) return `${p.slice(0, -2)}m`;
    if (/(res|zes)$/.test(p)) return p.slice(0, -2);
    if (/s$/.test(p) && !/ss$/.test(p)) return p.slice(0, -1);
    return p;
  };
  return String(valor || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .split(/[^a-z0-9]+/).filter(Boolean).map(singular).join(' ');
}

async function itemDuplicado(q, tipo, valor, idAtual = 0) {
  // Unidade é só a unidade de medida (un, Caixa, m, kg, m²): quantidade vai no campo Quantidade.
  if (tipo === 'UNIDADE' && /[0-9]/.test(valor)) {
    throw erro(400, `A unidade não leva número ("${valor}"). Use só a unidade de medida, como un, Caixa, m, kg ou m². A quantidade vai no campo Quantidade.`);
  }
  const r = (await q.query('select valor from listas where tipo = $1 and lower(valor) = lower($2) and id <> $3', [tipo, valor, idAtual])).rows[0];
  if (r) throw erro(409, `"${r.valor}" já está nesta lista.`);
  if (tipo !== 'CATEGORIA') return;
  // Categoria parecida (só muda acento, maiúscula ou plural) também é repetida.
  const chave = chaveCategoria(valor);
  const outras = (await q.query(`select valor from listas where tipo = 'CATEGORIA' and id <> $1`, [idAtual])).rows;
  const igual = outras.find((o) => chaveCategoria(o.valor) === chave);
  if (igual) throw erro(409, `Já existe a categoria "${igual.valor}". "${valor}" seria a mesma coisa (muda só acento ou plural).`);
}

rotasListas.post('/', exigir('adm'), mutacao(async ({ q, auditar, avisar }, req) => {
  const tipo = opcao(req.body.tipo, TIPOS, 'Tipo');
  const valor = texto(req.body.valor, 'Valor', { max: 60, obrigatorio: true });
  const ordem = inteiro(req.body.ordem ?? 0, 'Ordem', { min: 0, max: 9999 });
  await itemDuplicado(q, tipo, valor);
  const extras = lerExtras(tipo, req.body);
  await siglaDuplicada(q, extras.sigla);
  const novo = (await q.query(
    'insert into listas (tipo, valor, ordem, sigla, fracionavel) values ($1, $2, $3, $4, $5) returning *',
    [tipo, valor, ordem, extras.sigla || '', extras.fracionavel || false],
  )).rows[0];
  await auditar('lista', novo.id, 'Item de lista criado', null, novo);
  avisar('lista', novo.id);
  return { status: 201, corpo: novo };
}));

rotasListas.put('/:id', exigir('adm'), mutacao(async ({ q, auditar, avisar }, req) => {
  const itemId = id(req.params.id);
  const atual = await buscarOu404(q, 'listas', itemId);
  const valor = texto(req.body.valor, 'Valor', { max: 60, obrigatorio: true });
  const ordem = inteiro(req.body.ordem ?? atual.ordem, 'Ordem', { min: 0, max: 9999 });
  const m = motivo(req.body.motivo);
  await itemDuplicado(q, atual.tipo, valor, itemId);
  const extras = lerExtras(atual.tipo, req.body, atual);
  await siglaDuplicada(q, extras.sigla, itemId);
  const novo = await atualizarComVersao(q, 'listas', itemId, versao(req.body.versao), { valor, ordem, ...extras });
  await auditar('lista', itemId, 'Item de lista alterado', atual, novo, m);
  avisar('lista', itemId);
  return { corpo: novo };
}));

rotasListas.post('/:id/situacao', exigir('adm'), mutacao(async ({ q, auditar, avisar }, req) => {
  const itemId = id(req.params.id);
  const atual = await buscarOu404(q, 'listas', itemId);
  const ativo = bool(req.body.ativo);
  const m = motivo(req.body.motivo);
  const novo = await atualizarComVersao(q, 'listas', itemId, versao(req.body.versao), { ativo });
  await auditar('lista', itemId, ativo ? 'Item de lista reativado' : 'Item de lista desativado', atual, novo, m);
  avisar('lista', itemId);
  return { corpo: novo };
}));
