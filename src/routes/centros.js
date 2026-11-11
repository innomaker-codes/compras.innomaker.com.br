// Centros de custo: projetos (com número e código PRJ-023) e áreas.
// Ler: qualquer pessoa logada. Criar e alterar: ADM.
import { Router } from 'express';
import { exigir } from '../lib/auth.js';
import { mutacao, atualizarComVersao, buscarOu404 } from '../lib/mutacao.js';
import { obterBanco } from '../db/index.js';
import { texto, id, idOpcional, bool, motivo, versao, opcao, erro } from '../lib/http.js';

export const rotasCentros = Router();

const SELECT = `
  select c.*,
         g.nome as gerente_nome, g.email as gerente_email,
         d.nome as diretor_nome, d.email as diretor_email,
         r.nome as responsavel_nome, r.email as responsavel_email
    from centros_custo c
    left join usuarios g on g.id = c.gerente_id
    left join usuarios d on d.id = c.diretor_id
    left join usuarios r on r.id = c.responsavel_id`;

rotasCentros.get('/', async (req, res) => {
  const db = await obterBanco();
  const where = [];
  const params = [];
  if (req.query.tipo) {
    params.push(opcao(req.query.tipo, ['PROJETO', 'AREA'], 'Tipo'));
    where.push(`c.tipo = $${params.length}`);
  }
  if (req.query.ativo === 'true' || req.query.ativo === 'false') {
    params.push(req.query.ativo === 'true');
    where.push(`c.ativo = $${params.length}`);
  }
  const r = await db.query(
    `${SELECT} ${where.length ? `where ${where.join(' and ')}` : ''}
     order by c.ativo desc, c.tipo desc, c.codigo nulls last, c.nome`,
    params,
  );
  res.json(r.rows);
});

rotasCentros.get('/:id', async (req, res) => {
  const db = await obterBanco();
  const r = (await db.query(`${SELECT} where c.id = $1`, [id(req.params.id)])).rows[0];
  if (!r) throw erro(404, 'Centro de custo não encontrado.');
  res.json(r);
});

// Na auditoria, guarda o nome das pessoas em vez do número interno.
async function legivel(q, c) {
  if (!c) return c;
  const ids = [c.gerente_id, c.diretor_id, c.responsavel_id].filter(Boolean);
  const nomes = Object.fromEntries((await q.query('select id, nome, email from usuarios where id = any($1)', [ids])).rows
    .map((u) => [u.id, `${u.nome} (${u.email})`]));
  return {
    ...c,
    gerente_id: c.gerente_id ? nomes[c.gerente_id] : null,
    diretor_id: c.diretor_id ? nomes[c.diretor_id] : null,
    responsavel_id: c.responsavel_id ? nomes[c.responsavel_id] : null,
  };
}

function lerDados(body) {
  return {
    nome: texto(body.nome, 'Nome', { max: 120, obrigatorio: true }),
    gerente_id: idOpcional(body.gerente_id, 'Gerente'),
    diretor_id: idOpcional(body.diretor_id, 'Diretor'),
    responsavel_id: idOpcional(body.responsavel_id, 'Responsável'),
    etiqueta_obrigatoria: bool(body.etiqueta_obrigatoria),
  };
}

function lerNumero(valor) {
  const n = String(valor ?? '').replace(/\D/g, '');
  if (!n || n.length > 3 || Number(n) === 0) throw erro(400, 'Informe o número do projeto, de 1 a 999.');
  return n.padStart(3, '0');
}

async function conferirPessoas(q, dados, ativo, tipo) {
  const rotuloGerente = tipo === 'AREA' ? 'Gestor' : 'Gerente';
  if (ativo) {
    if (!dados.gerente_id) throw erro(400, `Escolha o ${rotuloGerente}. Ele aprova as solicitações deste centro de custo.`);
    if (!dados.diretor_id) throw erro(400, 'Escolha o Diretor. Ele faz a aprovação final das compras.');
  }
  const conferir = [
    [dados.gerente_id, rotuloGerente],
    [dados.diretor_id, 'Diretor'],
    [dados.responsavel_id, 'Responsável'],
  ];
  for (const [pessoaId, rotulo] of conferir) {
    if (!pessoaId) continue;
    const u = (await q.query('select nome, ativo from usuarios where id = $1', [pessoaId])).rows[0];
    if (!u) throw erro(400, `${rotulo}: pessoa não encontrada.`);
    if (!u.ativo) throw erro(400, `${rotulo}: ${u.nome} está com o acesso desativado.`);
  }
}

async function conferirDuplicados(q, nome, codigo, idAtual = 0) {
  const n = (await q.query('select nome from centros_custo where lower(nome) = lower($1) and id <> $2', [nome, idAtual])).rows[0];
  if (n) throw erro(409, `Já existe um centro de custo chamado "${n.nome}".`);
  if (codigo) {
    const c = (await q.query('select nome from centros_custo where codigo = $1 and id <> $2', [codigo, idAtual])).rows[0];
    if (c) throw erro(409, `O código ${codigo} já é do projeto "${c.nome}".`);
  }
}

rotasCentros.post('/', exigir('adm'), mutacao(async ({ q, auditar, avisar }, req) => {
  const tipo = opcao(req.body.tipo, ['PROJETO', 'AREA'], 'Tipo');
  const dados = lerDados(req.body);
  const numero = tipo === 'PROJETO' ? lerNumero(req.body.numero) : null;
  const codigo = numero ? `PRJ-${numero}` : null;
  await conferirDuplicados(q, dados.nome, codigo);
  await conferirPessoas(q, dados, true, tipo);
  const novo = (await q.query(
    `insert into centros_custo (tipo, numero, codigo, nome, gerente_id, diretor_id, responsavel_id, etiqueta_obrigatoria)
     values ($1, $2, $3, $4, $5, $6, $7, $8) returning *`,
    [tipo, numero, codigo, dados.nome, dados.gerente_id, dados.diretor_id, dados.responsavel_id, dados.etiqueta_obrigatoria],
  )).rows[0];
  await auditar('centro_custo', novo.id, 'Centro de custo criado', null, await legivel(q, novo));
  avisar('centro_custo', novo.id);
  return { status: 201, corpo: novo };
}));

rotasCentros.put('/:id', exigir('adm'), mutacao(async ({ q, auditar, avisar }, req) => {
  const centroId = id(req.params.id);
  const atual = await buscarOu404(q, 'centros_custo', centroId);
  const dados = lerDados(req.body);
  const m = motivo(req.body.motivo);
  let { numero, codigo } = atual;
  if (atual.tipo === 'PROJETO' && req.body.numero !== undefined) {
    const novoNumero = lerNumero(req.body.numero);
    if (novoNumero !== atual.numero) {
      if (atual.numero_travado) throw erro(400, 'O número deste projeto não pode mais mudar: já existem IDs de materiais gerados com ele.');
      numero = novoNumero;
      codigo = `PRJ-${numero}`;
    }
  }
  await conferirDuplicados(q, dados.nome, codigo, centroId);
  await conferirPessoas(q, dados, atual.ativo, atual.tipo);
  const novo = await atualizarComVersao(q, 'centros_custo', centroId, versao(req.body.versao), {
    ...dados, numero, codigo,
  });
  await auditar('centro_custo', centroId, 'Centro de custo alterado', await legivel(q, atual), await legivel(q, novo), m);
  avisar('centro_custo', centroId);
  return { corpo: novo };
}));

rotasCentros.post('/:id/situacao', exigir('adm'), mutacao(async ({ q, auditar, avisar }, req) => {
  const centroId = id(req.params.id);
  const atual = await buscarOu404(q, 'centros_custo', centroId);
  const ativo = bool(req.body.ativo);
  const m = motivo(req.body.motivo);
  if (ativo) await conferirPessoas(q, atual, true, atual.tipo);
  const novo = await atualizarComVersao(q, 'centros_custo', centroId, versao(req.body.versao), { ativo });
  await auditar('centro_custo', centroId, ativo ? 'Centro de custo reativado' : 'Centro de custo desativado', atual, novo, m);
  avisar('centro_custo', centroId);
  return { corpo: novo };
}));
