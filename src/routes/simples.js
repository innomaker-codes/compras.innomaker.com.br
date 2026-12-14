// Cadastros simples: locais de estoque e listas (categorias e unidades).
import { Router } from 'express';
import { exigir } from '../lib/auth.js';
import { AREAS_GEREM_ESTOQUE } from '../lib/estoque.js';
import { mutacao, atualizarComVersao, buscarOu404 } from '../lib/mutacao.js';
import { obterBanco } from '../db/index.js';
import { texto, id, idOpcional, inteiro, bool, motivo, versao, opcao, erro } from '../lib/http.js';

// ---------------- Locais ----------------
// Ler: todos. Alterar: Estoque, Suprimentos (menu Suprimentos › Locais de estoque, 14/12/2026) ou ADM.
// Um local pode ficar dentro de outro (LAVA › Armário 2).
// O caminho e o "está no LAVA" são calculados no banco (migração 034).
export const rotasLocais = Router();

const SELECT_LOCAIS = `select l.*,
    (select count(*)::int from locais f where f.pai_id = l.id) as sublocais,
    (select count(*)::int from estoque_itens e where e.local_id = l.id and e.ativo) as itens
  from locais l`;

rotasLocais.get('/', async (_req, res) => {
  const db = await obterBanco();
  res.json((await db.query(`${SELECT_LOCAIS} order by l.ativo desc, lower(l.caminho)`)).rows);
});

async function localDuplicado(q, nome, paiId, idAtual = 0) {
  const r = (await q.query('select caminho from locais where lower(nome) = lower($1) and coalesce(pai_id, 0) = $2 and id <> $3', [nome, paiId || 0, idAtual])).rows[0];
  if (r) throw erro(409, `Já existe o local "${r.caminho}".`);
}

// Local de cima: precisa existir, estar ativo e não ser o próprio local nem um sublocal dele.
async function conferirPai(q, paiId, localId = 0) {
  if (!paiId) return;
  const pai = (await q.query('select caminho, ativo from locais where id = $1', [paiId])).rows[0];
  if (!pai) throw erro(400, 'O local de cima não existe.');
  if (!pai.ativo) throw erro(400, `${pai.caminho} está desativado.`);
  if (!localId) return;
  const laco = (await q.query(`with recursive sub as (select id, 1 as nivel from locais where id = $1
      union all select l.id, s.nivel + 1 from locais l join sub s on l.pai_id = s.id where s.nivel < 20)
    select 1 from sub where id = $2`, [localId, paiId])).rows[0];
  if (laco) throw erro(400, 'Um local não pode ficar dentro dele mesmo nem de um sublocal dele.');
}

const lerLocal = (q, localId) => q.query(`${SELECT_LOCAIS} where l.id = $1`, [localId]).then((r) => r.rows[0]);

rotasLocais.post('/', exigir(...AREAS_GEREM_ESTOQUE), mutacao(async ({ q, auditar, avisar }, req) => {
  const nome = texto(req.body.nome, 'Nome', { max: 100, obrigatorio: true });
  const descricao = texto(req.body.descricao, 'Descrição', { max: 300 });
  const paiId = idOpcional(req.body.pai_id, 'Dentro de');
  const lava = bool(req.body.lava);
  await conferirPai(q, paiId);
  await localDuplicado(q, nome, paiId);
  const { id: novoId } = (await q.query('insert into locais (nome, descricao, pai_id, lava) values ($1, $2, $3, $4) returning id', [nome, descricao, paiId, lava])).rows[0];
  const novo = await lerLocal(q, novoId);
  await auditar('local', novo.id, 'Local criado', null, { rotulo: novo.caminho, ...novo });
  avisar('local', novo.id);
  return { status: 201, corpo: novo };
}));

rotasLocais.put('/:id', exigir(...AREAS_GEREM_ESTOQUE), mutacao(async ({ q, auditar, avisar }, req) => {
  const localId = id(req.params.id);
  const atual = await lerLocal(q, localId);
  if (!atual) throw erro(404, 'Local não encontrado.');
  const nome = texto(req.body.nome, 'Nome', { max: 100, obrigatorio: true });
  const descricao = texto(req.body.descricao, 'Descrição', { max: 300 });
  const paiId = req.body.pai_id === undefined ? atual.pai_id : idOpcional(req.body.pai_id, 'Dentro de');
  const lava = req.body.lava === undefined ? atual.lava : bool(req.body.lava);
  const m = motivo(req.body.motivo);
  if (paiId !== atual.pai_id) await conferirPai(q, paiId, localId);
  await localDuplicado(q, nome, paiId, localId);
  await atualizarComVersao(q, 'locais', localId, versao(req.body.versao), { nome, descricao, pai_id: paiId, lava });
  const novo = await lerLocal(q, localId);
  await auditar('local', localId, 'Local alterado', { rotulo: atual.caminho, ...atual }, novo, m);
  avisar('local', localId);
  avisar('estoque', 0);
  return { corpo: novo };
}));

rotasLocais.post('/:id/situacao', exigir(...AREAS_GEREM_ESTOQUE), mutacao(async ({ q, auditar, avisar }, req) => {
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
rotasLocais.delete('/:id', exigir(...AREAS_GEREM_ESTOQUE), mutacao(async ({ q, auditar, avisar }, req) => {
  const localId = id(req.params.id);
  const atual = await buscarOu404(q, 'locais', localId);
  const m = motivo(req.body?.motivo);
  const n = Number((await q.query('select count(*)::int as n from estoque_itens where local_id = $1', [localId])).rows[0].n);
  if (n) throw erro(409, `${atual.nome} tem ${n} ${n === 1 ? 'item' : 'itens'} no inventário. Mova os itens para outro local (Editar, no item) ou desative o local.`);
  const subs = Number((await q.query('select count(*)::int as n from locais where pai_id = $1', [localId])).rows[0].n);
  if (subs) throw erro(409, `${atual.nome} tem ${subs} ${subs === 1 ? 'sublocal' : 'sublocais'}. Exclua ou mova os sublocais antes.`);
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

// Onde cada tipo de lista é usado (tabela, coluna). Ao apagar, o valor é trocado por outro em todas.
const USOS_LISTA = {
  CATEGORIA: [['materiais', 'categoria', 'materiais da lista de projetos'], ['pedido_itens', 'categoria', 'itens de pedido'],
    ['estoque_itens', 'categoria', 'itens do estoque'], ['reembolso_despesas', 'categoria', 'despesas de reembolso']],
  UNIDADE: [['materiais', 'unidade', 'materiais da lista de projetos'], ['pedido_itens', 'unidade', 'itens de pedido'],
    ['estoque_itens', 'unidade', 'itens do estoque']],
};
async function usoDaLista(q, item) {
  const usos = [];
  for (const [tabela, coluna, rotulo] of USOS_LISTA[item.tipo] || []) {
    const n = Number((await q.query(`select count(*)::int as n from ${tabela} where lower(${coluna}) = lower($1)`, [item.valor])).rows[0].n);
    if (n) usos.push({ tabela, coluna, rotulo, n });
  }
  return usos;
}

rotasListas.get('/:id/uso', exigir('adm'), async (req, res) => {
  const db = await obterBanco();
  const item = (await db.query('select * from listas where id = $1', [id(req.params.id)])).rows[0];
  if (!item) throw erro(404, 'Item de lista não encontrado.');
  res.json({ usos: await usoDaLista(db, item) });
});

// Apagar: se algo usa o valor, é obrigatório escolher outro da mesma lista para ficar no lugar.
rotasListas.post('/:id/apagar', exigir('adm'), mutacao(async ({ q, auditar, avisar }, req) => {
  const item = await buscarOu404(q, 'listas', id(req.params.id));
  if (!TIPOS.includes(item.tipo)) throw erro(400, 'Só categorias e unidades são apagadas por aqui.');
  const m = motivo(req.body.motivo);
  const usos = await usoDaLista(q, item);
  let sub = null;
  if (usos.length) {
    if (!req.body.substituto_id) {
      throw erro(409, `"${item.valor}" está em uso (${usos.map((u) => `${u.n} ${u.rotulo}`).join(', ')}). Escolha outra para ficar no lugar.`);
    }
    sub = await buscarOu404(q, 'listas', id(req.body.substituto_id, 'Substituta'));
    if (sub.tipo !== item.tipo || sub.id === item.id || !sub.ativo) throw erro(400, 'Escolha outra categoria ou unidade ativa, da mesma lista.');
    // Unidade contável não aceita quantidade quebrada.
    if (item.tipo === 'UNIDADE' && !sub.fracionavel) {
      for (const t of ['materiais', 'pedido_itens']) {
        const r = (await q.query(`select count(*)::int as n from ${t} where lower(unidade) = lower($1) and quantidade is not null and quantidade <> trunc(quantidade)`, [item.valor])).rows[0];
        if (r.n) throw erro(400, `"${sub.valor}" é contável e há ${r.n} registros com quantidade quebrada em "${item.valor}". Escolha uma unidade fracionável.`);
      }
    }
    for (const u of usos) {
      const temVersao = ['materiais', 'pedido_itens', 'estoque_itens'].includes(u.tabela);
      await q.query(`update ${u.tabela} set ${u.coluna} = $2${temVersao ? ', atualizado_em = now(), versao = versao + 1' : ''} where lower(${u.coluna}) = lower($1)`, [item.valor, sub.valor]);
    }
  }
  // Categoria apagada sai também da regra "Categorias sem inspeção" (a substituta entra no lugar).
  if (item.tipo === 'CATEGORIA') {
    const cfg = (await q.query(`select valor from configuracoes where chave = 'inspecao_dispensa_categorias'`)).rows[0];
    if (cfg && Array.isArray(cfg.valor) && cfg.valor.includes(item.valor)) {
      const lista = [...new Set(cfg.valor.map((v) => (v === item.valor ? sub?.valor : v)).filter(Boolean))];
      await q.query(`update configuracoes set valor = $1 where chave = 'inspecao_dispensa_categorias'`, [JSON.stringify(lista)]);
    }
  }
  await q.query('delete from listas where id = $1', [item.id]);
  await auditar('lista', item.id, `${item.tipo === 'CATEGORIA' ? 'Categoria' : 'Unidade'} apagada`, { rotulo: item.valor, valor: item.valor },
    { substituida_por: sub?.valor || null, registros_trocados: usos.reduce((s, u) => s + u.n, 0) }, m);
  avisar('lista', item.id);
  return { corpo: { apagado: item.valor, substituto: sub?.valor || null, trocados: usos } };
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
