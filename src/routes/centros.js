// Centros de custo: projetos (com número e código PRJ-023) e áreas.
// Ler: qualquer pessoa logada. Criar e alterar: ADM direto; Financeiro pede e o ADM aprova.
import { Router } from 'express';
import { exigir, idsComArea } from '../lib/auth.js';
import { gravaFinanceiro } from '../lib/fin-base.js';
import { mutacao, atualizarComVersao, buscarOu404 } from '../lib/mutacao.js';
import { obterBanco } from '../db/index.js';
import { texto, id, idOpcional, bool, motivo, versao, opcao, erro } from '../lib/http.js';

export const rotasCentros = Router();

const SELECT = `
  select c.*,
         g.nome as gerente_nome, g.email as gerente_email,
         d.nome as diretor_nome, d.email as diretor_email
    from centros_custo c
    left join usuarios g on g.id = c.gerente_id
    left join usuarios d on d.id = c.diretor_id`;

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

// Pedidos de alteração feitos pelo Financeiro (pendentes e decididos).
rotasCentros.get('/alteracoes', exigir('financeiro'), async (req, res) => {
  const db = await obterBanco();
  const r = await db.query(
    `select a.*, c.codigo, c.nome as centro_nome, c.tipo as centro_tipo, s.nome as solicitante_nome, d.nome as decidido_por_nome
       from centros_alteracoes a
       left join centros_custo c on c.id = a.centro_id
       join usuarios s on s.id = a.solicitante_id
       left join usuarios d on d.id = a.decidido_por
      order by (a.estado = 'PENDENTE') desc, a.id desc limit 200`,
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
  const ids = [c.gerente_id, c.diretor_id].filter(Boolean);
  const nomes = Object.fromEntries((await q.query('select id, nome, email from usuarios where id = any($1)', [ids])).rows
    .map((u) => [u.id, `${u.nome} (${u.email})`]));
  return {
    ...c,
    gerente_id: c.gerente_id ? nomes[c.gerente_id] : null,
    diretor_id: c.diretor_id ? nomes[c.diretor_id] : null,
  };
}

function lerDados(body) {
  return {
    nome: texto(body.nome, 'Nome', { max: 120, obrigatorio: true }),
    gerente_id: idOpcional(body.gerente_id, 'Gerente'),
    diretor_id: idOpcional(body.diretor_id, 'Diretor'),
    etiqueta_obrigatoria: bool(body.etiqueta_obrigatoria),
    // Grupo do Authelia que libera pedir neste projeto. Vazio = "Projeto_<nome>".
    grupo_acesso: texto(body.grupo_acesso, 'Grupo de acesso no Authelia', { max: 120 }),
    // Sem o campo (pedido antigo do Financeiro), fica como está: undefined não muda nada.
    aceita_compras: body.aceita_compras === undefined ? undefined : bool(body.aceita_compras),
    aprova_folha: body.aprova_folha === undefined ? undefined : bool(body.aprova_folha),
    // Também é departamento (RH): aparece na ficha do funcionário; Gerente e Diretor aprovam folgas e férias.
    departamento: body.departamento === undefined ? undefined : bool(body.departamento),
    aprova_ponto_rh: body.aprova_ponto_rh === undefined ? undefined : bool(body.aprova_ponto_rh),
  };
}

// Só um centro aprova a folha do mês: marcar um desmarca o que estava marcado.
async function marcarFolha(q, auditar, centroId) {
  const antigos = (await q.query(
    `update centros_custo set aprova_folha = false, atualizado_em = now(), versao = versao + 1
      where aprova_folha and id <> $1 returning id, nome`, [centroId],
  )).rows;
  for (const c of antigos) await auditar('centro_custo', c.id, 'Deixou de aprovar a folha do mês', { aprova_folha: true }, { aprova_folha: false });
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

// ---------------- Gravação ----------------
// As três funções abaixo aplicam a mudança: na hora, quando é o ADM; na aprovação, quando o Financeiro pediu.
async function aplicarCriacao({ q, auditar, avisar }, body) {
  const tipo = opcao(body.tipo, ['PROJETO', 'AREA'], 'Tipo');
  const dados = lerDados(body);
  const numero = tipo === 'PROJETO' ? lerNumero(body.numero) : null;
  const codigo = numero ? `PRJ-${numero}` : null;
  await conferirDuplicados(q, dados.nome, codigo);
  await conferirPessoas(q, dados, true, tipo);
  const aprovaFolha = dados.aprova_folha === true;
  if(dados.aprova_ponto_rh&&!dados.departamento)throw erro(400,'O responsável pelo ponto precisa ser um departamento do RH.');
  if(dados.aprova_ponto_rh&&(await q.query('select id from centros_custo where aprova_ponto_rh')).rows.length)throw erro(409,'Já existe um departamento responsável pelo ponto. Desmarque o anterior antes de trocar.');
  if (aprovaFolha) await marcarFolha(q, auditar, 0);
  const novo = (await q.query(
    `insert into centros_custo (tipo, numero, codigo, nome, gerente_id, diretor_id, etiqueta_obrigatoria, grupo_acesso, aceita_compras, aprova_folha, departamento,aprova_ponto_rh)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,$12) returning *`,
    [tipo, numero, codigo, dados.nome, dados.gerente_id, dados.diretor_id, dados.etiqueta_obrigatoria, dados.grupo_acesso, dados.aceita_compras !== false, aprovaFolha, dados.departamento === true,dados.aprova_ponto_rh===true],
  )).rows[0];
  await auditar('centro_custo', novo.id, 'Centro de custo criado', null, await legivel(q, novo));
  avisar('centro_custo', novo.id);
  return novo;
}

async function aplicarAlteracao({ q, auditar, avisar }, centroId, body, versaoLida, m) {
  const atual = await buscarOu404(q, 'centros_custo', centroId);
  const dados = lerDados(body);
  let { numero, codigo } = atual;
  if (atual.tipo === 'PROJETO' && body.numero !== undefined) {
    const novoNumero = lerNumero(body.numero);
    if (novoNumero !== atual.numero) {
      if (atual.numero_travado) throw erro(400, 'O número deste projeto não pode mais mudar: já existem IDs de materiais gerados com ele.');
      numero = novoNumero;
      codigo = `PRJ-${numero}`;
    }
  }
  await conferirDuplicados(q, dados.nome, codigo, centroId);
  await conferirPessoas(q, dados, atual.ativo, atual.tipo);
  if (dados.aceita_compras === undefined) dados.aceita_compras = atual.aceita_compras;
  if (dados.aprova_folha === undefined) dados.aprova_folha = atual.aprova_folha;
  if (dados.departamento === undefined) dados.departamento = atual.departamento;
  if(dados.aprova_ponto_rh===undefined)dados.aprova_ponto_rh=atual.aprova_ponto_rh;
  if(dados.aprova_ponto_rh&&(!dados.departamento||!atual.ativo))throw erro(400,'O departamento responsável pelo ponto precisa estar ativo e marcado como departamento.');
  if(dados.aprova_ponto_rh&&(await q.query('select id from centros_custo where aprova_ponto_rh and id<>$1',[centroId])).rows.length)throw erro(409,'Já existe um departamento responsável pelo ponto. Desmarque o anterior antes de trocar.');
  if (dados.aprova_folha && !atual.ativo) throw erro(400, 'Reative o centro de custo antes de marcar que ele aprova a folha do mês.');
  if (dados.aprova_folha && !atual.aprova_folha) await marcarFolha(q, auditar, centroId);
  const novo = await atualizarComVersao(q, 'centros_custo', centroId, versaoLida, { ...dados, numero, codigo });
  await auditar('centro_custo', centroId, 'Centro de custo alterado', await legivel(q, atual), await legivel(q, novo), m);
  avisar('centro_custo', centroId);
  return novo;
}

async function aplicarSituacao({ q, auditar, avisar }, centroId, ativo, versaoLida, m) {
  const atual = await buscarOu404(q, 'centros_custo', centroId);
  if (ativo) await conferirPessoas(q, atual, true, atual.tipo);
  // Desativado, o centro deixa de aprovar a folha (sem centro marcado, o ADM aprova).
  const novo = await atualizarComVersao(q, 'centros_custo', centroId, versaoLida, ativo ? { ativo } : { ativo, aprova_folha: false,aprova_ponto_rh:false });
  await auditar('centro_custo', centroId, ativo ? 'Centro de custo reativado' : 'Centro de custo desativado', atual, novo, m);
  avisar('centro_custo', centroId);
  return novo;
}

// Confere o pedido do Financeiro com as mesmas regras, sem gravar nada (desfaz ao final).
async function simular(q, fn) {
  await q.query('savepoint simulacao');
  try {
    await fn({ q, auditar: async () => {}, avisar: () => {} });
  } finally {
    await q.query('rollback to savepoint simulacao');
  }
}

// Dados guardados no pedido: só os campos que o formulário envia.
function dadosDoPedido(body) {
  const campos = ['tipo', 'numero', 'nome', 'gerente_id', 'diretor_id', 'etiqueta_obrigatoria', 'grupo_acesso', 'aceita_compras', 'aprova_folha', 'departamento','aprova_ponto_rh', 'ativo'];
  return Object.fromEntries(campos.filter((k) => body[k] !== undefined).map((k) => [k, body[k]]));
}

const ROTULO_ACAO = { CRIAR: 'criação', ALTERAR: 'alteração', SITUACAO: 'mudança de situação' };

async function registrarPedido(ctx, { acao, centroId = null, body, versaoCentro = null, m, rotulo }) {
  const { q, user, auditar, avisar } = ctx;
  if (centroId) {
    const pend = (await q.query(`select 1 from centros_alteracoes where centro_id = $1 and estado = 'PENDENTE'`, [centroId])).rows[0];
    if (pend) throw erro(409, 'Já existe um pedido de alteração pendente para este centro de custo. Aguarde a decisão do ADM.');
  }
  const a = (await q.query(
    `insert into centros_alteracoes (centro_id, acao, dados, motivo, versao_centro, solicitante_id)
     values ($1, $2, $3, $4, $5, $6) returning *`,
    [centroId, acao, JSON.stringify(dadosDoPedido(body)), m || '', versaoCentro, user.id],
  )).rows[0];
  await auditar('centro_custo', centroId || `pedido-${a.id}`, `Pedido de ${ROTULO_ACAO[acao]} enviado ao ADM`, null, { rotulo, ...dadosDoPedido(body) }, m);
  const adms = await idsComArea(q, 'adm');
  await ctx.notificar(adms, {
    titulo: `Centro de custo ${rotulo}: ${ROTULO_ACAO[acao]} aguarda sua aprovação`,
    texto: `Pedido de ${user.nome}.${m ? ` Motivo: ${m}` : ''}`,
    link: 'centros',
  });
  avisar('centro_custo', centroId || 0);
  return { status: 202, corpo: { pendente: true, alteracao: a } };
}

rotasCentros.post('/', gravaFinanceiro('adm'), mutacao(async (ctx, req) => {
  if (ctx.user.adm) return { status: 201, corpo: await aplicarCriacao(ctx, req.body) };
  await simular(ctx.q, (c) => aplicarCriacao(c, req.body));
  return registrarPedido(ctx, { acao: 'CRIAR', body: req.body, rotulo: String(req.body.nome || '').trim(), m: texto(req.body.motivo, 'Motivo', { max: 500 }) });
}));

rotasCentros.put('/:id', gravaFinanceiro('adm'), mutacao(async (ctx, req) => {
  const centroId = id(req.params.id);
  const m = motivo(req.body.motivo);
  const v = versao(req.body.versao);
  if (ctx.user.adm) return { corpo: await aplicarAlteracao(ctx, centroId, req.body, v, m) };
  await simular(ctx.q, (c) => aplicarAlteracao(c, centroId, req.body, v, m));
  const atual = await buscarOu404(ctx.q, 'centros_custo', centroId);
  return registrarPedido(ctx, { acao: 'ALTERAR', centroId, body: req.body, versaoCentro: v, m, rotulo: atual.nome });
}));

rotasCentros.post('/:id/situacao', gravaFinanceiro('adm'), mutacao(async (ctx, req) => {
  const centroId = id(req.params.id);
  const ativo = bool(req.body.ativo);
  const m = motivo(req.body.motivo);
  const v = versao(req.body.versao);
  if (ctx.user.adm) return { corpo: await aplicarSituacao(ctx, centroId, ativo, v, m) };
  await simular(ctx.q, (c) => aplicarSituacao(c, centroId, ativo, v, m));
  const atual = await buscarOu404(ctx.q, 'centros_custo', centroId);
  return registrarPedido(ctx, { acao: 'SITUACAO', centroId, body: { ativo }, versaoCentro: v, m, rotulo: atual.nome });
}));

// Decisão do ADM sobre o pedido do Financeiro. Aprovar aplica a mudança com as regras de sempre.
rotasCentros.post('/alteracoes/:id/decisao', exigir('adm'), mutacao(async (ctx, req) => {
  const { q, user, auditar, avisar } = ctx;
  const a = await buscarOu404(q, 'centros_alteracoes', id(req.params.id));
  if (a.estado !== 'PENDENTE') throw erro(409, 'Este pedido já foi decidido.');
  if (a.versao !== versao(req.body.versao)) throw erro(409, 'Este pedido mudou enquanto você olhava. A tela foi atualizada.');
  const resultado = opcao(req.body.resultado, ['APROVADO', 'RECUSADO'], 'Decisão');
  const m = resultado === 'RECUSADO' ? motivo(req.body.motivo) : texto(req.body.motivo, 'Comentário', { max: 500 });
  let centro = null;
  if (resultado === 'APROVADO') {
    const motivoTxt = `${a.motivo}${a.motivo ? ' · ' : ''}aprovado por ${user.nome}`;
    try {
      if (a.acao === 'CRIAR') centro = await aplicarCriacao(ctx, a.dados);
      else if (a.acao === 'ALTERAR') centro = await aplicarAlteracao(ctx, a.centro_id, a.dados, a.versao_centro, motivoTxt);
      else centro = await aplicarSituacao(ctx, a.centro_id, a.dados.ativo === true, a.versao_centro, motivoTxt);
    } catch (e) {
      if (e.status === 409 && a.acao !== 'CRIAR') {
        throw erro(409, 'O centro de custo foi alterado depois deste pedido. Recuse o pedido e peça para o Financeiro refazer com os dados atuais.');
      }
      throw e;
    }
  }
  const novo = (await q.query(
    `update centros_alteracoes set estado = $2, decidido_por = $3, decidido_em = now(), motivo_decisao = $4,
       centro_id = coalesce(centro_id, $5), atualizado_em = now(), versao = versao + 1 where id = $1 returning *`,
    [a.id, resultado === 'APROVADO' ? 'APROVADA' : 'RECUSADA', user.id, m, centro?.id ?? null],
  )).rows[0];
  const rotulo = centro ? centro.nome : (a.dados.nome || `pedido ${a.id}`);
  await auditar('centro_custo', novo.centro_id || `pedido-${a.id}`, resultado === 'APROVADO' ? 'Pedido de alteração aprovado pelo ADM' : 'Pedido de alteração recusado pelo ADM',
    { estado: 'PENDENTE', rotulo }, { estado: novo.estado }, m);
  await ctx.notificar([a.solicitante_id], {
    titulo: `Centro de custo ${rotulo}: ${ROTULO_ACAO[a.acao]} ${resultado === 'APROVADO' ? 'aprovada' : 'recusada'} pelo ADM`,
    texto: m ? `Comentário: ${m}` : '',
    link: 'centros',
  });
  avisar('centro_custo', novo.centro_id || 0);
  return { corpo: novo };
}));

// Quem pediu pode desistir enquanto o pedido está pendente.
rotasCentros.post('/alteracoes/:id/cancelar', gravaFinanceiro('adm'), mutacao(async ({ q, user, auditar, avisar }, req) => {
  const a = await buscarOu404(q, 'centros_alteracoes', id(req.params.id));
  if (a.estado !== 'PENDENTE') throw erro(409, 'Este pedido já foi decidido.');
  if (a.solicitante_id !== user.id && !user.adm) throw erro(403, 'Só quem pediu pode cancelar o pedido.');
  const novo = (await q.query(
    `update centros_alteracoes set estado = 'CANCELADA', atualizado_em = now(), versao = versao + 1 where id = $1 returning *`, [a.id],
  )).rows[0];
  await auditar('centro_custo', a.centro_id || `pedido-${a.id}`, 'Pedido de alteração cancelado', { estado: 'PENDENTE' }, { estado: 'CANCELADA' });
  avisar('centro_custo', a.centro_id || 0);
  return { corpo: novo };
}));
