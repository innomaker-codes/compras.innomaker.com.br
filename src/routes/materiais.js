// Módulo Lista de Materiais (substitui a Planilha de Projeto).
// Cada projeto tem a lista prevista (aprovada uma vez como base de orçamento, em revisões V01, V02…)
// e a lista não prevista, liberada depois dessa aprovação.
import { Router } from 'express';
import { pode } from '../lib/auth.js';
import { mutacao, atualizarComVersao, buscarOu404 } from '../lib/mutacao.js';
import { obterBanco } from '../db/index.js';
import {
  texto, textoLongo, id, bool, url, motivo, versao, opcao, decimal, erro,
} from '../lib/http.js';
import { proximo, pad } from '../lib/codigos.js';
import {
  projetoOu404, centroOu404, editaLista, situacaoLista, registrarDecisao, CUSTOS_SQL, podeAprovarPor, comSubstitutos, comoSubstituto, conferirQuantidade, conferirCategoria,
  veProjeto, veNumeros, cuidaDoCentro, exigirVerProjeto, acessaProjeto, exigirAcessoProjeto, funcionarioDoProjeto, mexeNoMaterial,
} from '../lib/regras.js';
import { vouchersDosProjetos, voucherCurto, voucherDoProjeto, temVoucher, TEM_VOUCHER_SQL } from '../lib/voucher.js';

export const rotasMateriais = Router();

const TOTAL = '(m.quantidade * m.preco + m.frete)';

// ---------------- Projetos ----------------
async function projetosComNumeros(db) {
  return (await db.query(`
    with custos as (${CUSTOS_SQL})
    select c.id, c.tipo, c.codigo, c.nome, c.ativo, c.gerente_id, c.diretor_id, c.grupo_acesso,
           g.nome as gerente_nome, d.nome as diretor_nome, ${TEM_VOUCHER_SQL('c.id')} as tem_voucher,
           f.estado as fechamento_estado, f.revisao, f.total as orcado,
           (select count(*)::int from materiais m where m.centro_id = c.id and m.ativo) as materiais,
           (select coalesce(sum(${TOTAL}), 0) from materiais m where m.centro_id = c.id and m.ativo and m.lista = 'PREVISTA') as previsto,
           (select coalesce(sum(${TOTAL}), 0) from materiais m where m.centro_id = c.id and m.ativo and m.lista = 'NAO_PREVISTA') as nao_previsto,
           (select coalesce(sum(valor), 0) from custos where custos.centro_id = c.id) as realizado,
           (select tg.valor from tetos_gastos tg where tg.centro_id = c.id) as teto
      from centros_custo c
      left join usuarios g on g.id = c.gerente_id
      left join usuarios d on d.id = c.diretor_id
      left join fechamentos f on f.centro_id = c.id and f.estado in ('AGUARDANDO_GERENTE', 'AGUARDANDO_DIRETOR', 'APROVADO')
     where c.tipo = 'PROJETO'
     order by c.ativo desc, c.codigo`)).rows;
}

rotasMateriais.get('/projetos', async (req, res) => {
  const db = await obterBanco();
  const r = { rows: await projetosComNumeros(db) };
  // Só os projetos da pessoa (grupo do projeto, Gerente, Diretor; o ADM vê todos).
  // Os valores só vão para quem pode ver os números de cada projeto.
  res.json(r.rows.filter((p) => acessaProjeto(req.user, p) || cuidaDoCentro(req.user, p.id)).map((p) => (veNumeros(req.user, p) ? p
    : { ...p, orcado: null, previsto: null, nao_previsto: null, realizado: null, teto: null })));
});

rotasMateriais.get('/projetos/:id', async (req, res) => {
  const db = await obterBanco();
  // Abre o projeto quem está no grupo dele, o Gerente, o Diretor e o ADM. Os números
  // (orçado, realizado, resumo e visão do cliente) ficam para quem pode ver os números (veNumeros).
  const c = await projetoOu404(db, id(req.params.id));
  exigirAcessoProjeto(req.user, c);
  const pessoas =(await db.query('select id, nome from usuarios where id = any($1)', [[c.gerente_id, c.diretor_id].filter(Boolean)])).rows;
  const nome = (i) => pessoas.find((p) => p.id === i)?.nome || '';
  const sit = await situacaoLista(db, c.id);
  const fechamentos = (await db.query(
    `select f.*, u.nome as enviado_por_nome from fechamentos f left join usuarios u on u.id = f.enviado_por
      where f.centro_id = $1 order by f.revisao desc`, [c.id],
  )).rows;
  const ve = veNumeros(req.user, c);
  const semValor = (f) => (f && !ve ? { ...f, total: null } : f);
  res.json({
    ...c,
    gerente_nome: nome(c.gerente_id),
    diretor_nome: nome(c.diretor_id),
    situacao_lista: sit.estado,
    fechamento_vigente: semValor(sit.vigente),
    // Revisões: só para quem vê os números. O funcionário vê a lista prevista atual (última revisão + alterações).
    fechamentos: ve ? fechamentos : [],
    pode_editar: editaLista(req.user, c) && c.ativo,
    // Funcionário do projeto: inclui e importa materiais, pede compra e cotação (tudo passa pelo Gerente).
    funcionario: funcionarioDoProjeto(req.user, c),
    tem_voucher: await temVoucher(db, c.id),
    teto: ve ? (await db.query('select valor from tetos_gastos where centro_id = $1', [c.id])).rows[0]?.valor ?? null : null,
    pode_teto: podeTeto(req.user, c),
    ve_numeros: ve,
  });
});

// Materiais do projeto, com a situação de compra lida do módulo Compras (nunca digitada aqui).
rotasMateriais.get('/projetos/:id/materiais', async (req, res) => {
  const db = await obterBanco();
  const centroId = id(req.params.id);
  const centro = await projetoOu404(db, centroId);
  exigirAcessoProjeto(req.user, centro);
  // Os preços da lista vão para todos que abrem o projeto (o teto e o voucher, não).
  res.json(await materiaisComCompra(db, centroId));
});

async function materiaisComCompra(db, centroId) {
  return (await db.query(`
    select m.*, ${TOTAL} as total,
           fi.quantidade as aprovado_quantidade, fi.total as aprovado_total,
           i.id as item_id, i.estado as item_estado, p.codigo as pedido_codigo, p.id as pedido_id,
           co.situacao as compra_situacao, co.valor_total as compra_valor, co.data_compra, co.previsao_entrega,
           co.pago_em, co.pago_legado, coalesce(fo.nome, co.fornecedor_nome) as fornecedor,
           (select max(rc.data) from recebimentos rc where rc.compra_id = co.id) as data_chegada
      from materiais m
      left join fechamentos f on f.centro_id = m.centro_id and f.estado = 'APROVADO'
      left join fechamento_itens fi on fi.fechamento_id = f.id and fi.material_id = m.id
      left join lateral (
        select * from pedido_itens pi where pi.material_id = m.id order by (pi.estado in ('RECUSADO', 'CANCELADO')), pi.id desc limit 1
      ) i on true
      left join pedidos p on p.id = i.pedido_id
      left join compras co on co.item_id = i.id and co.situacao <> 'CANCELADO'
      left join fornecedores fo on fo.id = co.fornecedor_id
     where m.centro_id = $1
     order by m.lista, m.ativo desc, m.codigo`, [centroId])).rows;
}

function lerMaterial(body) {
  return {
    importacao: opcao(body.importacao, ['NAC', 'IMP'], 'Importação'),
    categoria: texto(body.categoria, 'Categoria', { max: 60, obrigatorio: true }),
    nome: texto(body.nome, 'Nome', { max: 160, obrigatorio: true }),
    descricao: textoLongo(body.descricao, 'Descrição', { max: 2000 }),
    observacoes: textoLongo(body.observacoes, 'Observações', { max: 2000 }),
    link: url(body.link, 'Link'),
    subproduto: texto(body.subproduto, 'Subproduto', { max: 100 }),
    quantidade: decimal(body.quantidade, 'Quantidade', { min: 0.001, casas: 3 }),
    unidade: texto(body.unidade, 'Unidade', { max: 30, obrigatorio: true }),
    preco: decimal(body.preco ?? 0, 'Preço unitário'),
    frete: decimal(body.frete ?? 0, 'Frete'),
    prioridade: opcao(body.prioridade || 'MEDIA', ['ALTA', 'MEDIA', 'BAIXA'], 'Prioridade'),
  };
}

// Confere se a lista aceita edição agora.
async function conferirListaEditavel(q, centro, lista) {
  const { estado } = await situacaoLista(q, centro.id);
  // Projeto com voucher não tem lista de materiais (nem prevista nem não prevista): compra direto por solicitação.
  if (await temVoucher(q, centro.id)) throw erro(400, 'Este projeto tem voucher e não tem lista de materiais: as compras são feitas direto por solicitação.');
  if (lista === 'PREVISTA') {
    if (estado === 'EM_APROVACAO') throw erro(400, 'A lista prevista está em aprovação: os itens ficam bloqueados até a decisão.');
    if (estado === 'APROVADA') throw erro(400, 'A lista prevista já foi aprovada e está protegida. Inclua novos itens na lista não prevista.');
  }
  // Não prevista: nos projetos novos, só depois da aprovação da prevista. Nos projetos que já
  // existiam antes dessa regra (nao_prevista_livre), fica sempre liberada.
  if (lista === 'NAO_PREVISTA' && !centro.nao_prevista_livre && estado !== 'APROVADA') {
    throw erro(400, 'A lista não prevista é liberada depois que a lista prevista for aprovada.');
  }
}

async function conferirSemPedido(q, materialId) {
  const p = (await q.query(
    `select p.codigo from pedido_itens i join pedidos p on p.id = i.pedido_id
      where i.material_id = $1 and i.estado not in ('RECUSADO', 'CANCELADO')`, [materialId],
  )).rows[0];
  if (p) throw erro(400, `Este material está no pedido ${p.codigo} e não pode ser alterado enquanto ele estiver em andamento.`);
}

// Inclui um material já lido (lerMaterial) na lista. O ID (PRJ-023-ELE-NAC-001) é gerado aqui e não muda depois.
async function incluirMaterial({ q, user, auditar, avisar }, centro, lista, d, acao = 'Material incluído') {
  const sigla = await conferirCategoria(q, d.categoria);
  await conferirQuantidade(q, d.unidade, d.quantidade);
  const seq = await proximo(q, `mat:${centro.id}:${sigla}:${d.importacao}`);
  const codigo = `${centro.codigo}-${sigla}-${d.importacao}-${pad(seq, 3)}`;
  const novo = (await q.query(
    `insert into materiais (centro_id, lista, codigo, importacao, categoria, nome, descricao, observacoes, link, subproduto,
       quantidade, unidade, preco, frete, prioridade, criado_por)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) returning *`,
    [centro.id, lista, codigo, d.importacao, d.categoria, d.nome, d.descricao, d.observacoes, d.link, d.subproduto,
      d.quantidade, d.unidade, d.preco, d.frete, d.prioridade, user.id],
  )).rows[0];
  // O número do projeto fica travado quando existe o primeiro ID.
  if (!centro.numero_travado) {
    await q.query('update centros_custo set numero_travado = true where id = $1', [centro.id]);
    centro.numero_travado = true;
  }
  await auditar('material', novo.id, acao, null, { ...novo, rotulo: `${codigo} ${d.nome}` });
  avisar('material', novo.id);
  return novo;
}

// Funcionário do projeto incluiu ou importou materiais: o Gerente é avisado (só ele).
async function avisarGerenteInclusao({ q, user, notificar }, centro, oQue) {
  if (!funcionarioDoProjeto(user, centro) || !centro.gerente_id) return;
  await notificar(await comSubstitutos(q, [centro.gerente_id]), {
    titulo: `${centro.nome}: ${user.nome} ${oQue}`,
    texto: 'Confira na lista de materiais do projeto, em Serviços.',
    link: `projeto?id=${centro.id}`,
  });
}

const NOME_LISTA_MAT = { PREVISTA: 'lista prevista', NAO_PREVISTA: 'lista não prevista' };

rotasMateriais.post('/projetos/:id/materiais', mutacao(async (ctx, req) => {
  const centro = await projetoOu404(ctx.q, id(req.params.id));
  if (!centro.ativo) throw erro(400, 'Projeto desativado.');
  exigirAcessoProjeto(ctx.user, centro);
  const lista = opcao(req.body.lista, ['PREVISTA', 'NAO_PREVISTA'], 'Lista');
  await conferirListaEditavel(ctx.q, centro, lista);
  const novo = await incluirMaterial(ctx, centro, lista, lerMaterial(req.body));
  await avisarGerenteInclusao(ctx, centro, `incluiu "${novo.nome}" na ${NOME_LISTA_MAT[lista]}`);
  return { status: 201, corpo: novo };
}));

// Importa materiais de uma planilha (lida no navegador). Cada linha vai para a sua lista
// (prevista ou não prevista) e sempre vira um material novo, com ID gerado pelo sistema.
// Tudo ou nada: se uma linha tiver problema, nada é gravado e o erro diz qual linha.
rotasMateriais.post('/projetos/:id/materiais/importar', mutacao(async (ctx, req) => {
  const centro = await projetoOu404(ctx.q, id(req.params.id));
  if (!centro.ativo) throw erro(400, 'Projeto desativado.');
  exigirAcessoProjeto(ctx.user, centro);
  const linhas = Array.isArray(req.body.itens) ? req.body.itens : [];
  if (!linhas.length) throw erro(400, 'Nenhum material para importar.');
  if (linhas.length > 2000) throw erro(400, 'Materiais demais de uma vez (máximo 2000).');
  const listas = new Set();
  for (const b of linhas) listas.add(opcao(b?.lista, ['PREVISTA', 'NAO_PREVISTA'], 'Lista'));
  for (const l of listas) await conferirListaEditavel(ctx.q, centro, l);
  const criados = { PREVISTA: 0, NAO_PREVISTA: 0 };
  for (const [n, b] of linhas.entries()) {
    const rot = b.linha ? `Linha ${b.linha} da planilha` : `Linha ${n + 1}`;
    try {
      await incluirMaterial(ctx, centro, b.lista, lerMaterial({ ...b, importacao: b.importacao || 'NAC' }), 'Material importado da planilha');
    } catch (e) {
      throw erro(e.status || 400, `${rot}: ${e.message}`);
    }
    criados[b.lista] += 1;
  }
  const partes = [criados.PREVISTA && `${criados.PREVISTA} na lista prevista`, criados.NAO_PREVISTA && `${criados.NAO_PREVISTA} na não prevista`].filter(Boolean);
  await avisarGerenteInclusao(ctx, centro, `importou ${linhas.length} ${linhas.length > 1 ? 'materiais' : 'material'} da planilha (${partes.join(', ')})`);
  return { status: 201, corpo: { previstos: criados.PREVISTA, nao_previstos: criados.NAO_PREVISTA } };
}));

rotasMateriais.put('/materiais/:id', mutacao(async ({ q, user, auditar, avisar }, req) => {
  const atual = await buscarOu404(q, 'materiais', id(req.params.id));
  const centro = await projetoOu404(q, atual.centro_id);
  if (!mexeNoMaterial(user, centro, atual)) throw erro(403, 'O funcionário do projeto altera só os materiais que ele incluiu. Os demais, o Gerente, o Diretor ou o ADM.');
  if (!atual.ativo) throw erro(400, 'Material cancelado. Reative antes de editar.');
  await conferirListaEditavel(q, centro, atual.lista);
  await conferirSemPedido(q, atual.id);
  const d = lerMaterial(req.body);
  await conferirCategoria(q, d.categoria);
  await conferirQuantidade(q, d.unidade, d.quantidade);
  const m = motivo(req.body.motivo);
  const novo = await atualizarComVersao(q, 'materiais', atual.id, versao(req.body.versao), d);
  await auditar('material', atual.id, 'Material alterado', { ...atual, rotulo: atual.codigo }, novo, m);
  avisar('material', atual.id);
  return { corpo: novo };
}));

rotasMateriais.post('/materiais/:id/situacao', mutacao(async ({ q, user, auditar, avisar }, req) => {
  const atual = await buscarOu404(q, 'materiais', id(req.params.id));
  const centro = await projetoOu404(q, atual.centro_id);
  if (!mexeNoMaterial(user, centro, atual)) throw erro(403, 'O funcionário do projeto cancela só os materiais que ele incluiu. Os demais, o Gerente, o Diretor ou o ADM.');
  await conferirListaEditavel(q, centro, atual.lista);
  await conferirSemPedido(q, atual.id);
  const ativo = bool(req.body.ativo);
  const m = motivo(req.body.motivo);
  const novo = await atualizarComVersao(q, 'materiais', atual.id, versao(req.body.versao), { ativo });
  await auditar('material', atual.id, ativo ? 'Material reativado' : 'Material cancelado', atual, novo, m);
  avisar('material', atual.id);
  return { corpo: novo };
}));

// ---------------- Fechamento da lista prevista ----------------
rotasMateriais.get('/fechamentos/:id', async (req, res) => {
  const db = await obterBanco();
  const f = (await db.query(
    `select f.*, c.codigo, c.nome as projeto_nome, u.nome as enviado_por_nome
       from fechamentos f join centros_custo c on c.id = f.centro_id left join usuarios u on u.id = f.enviado_por
      where f.id = $1`, [id(req.params.id)],
  )).rows[0];
  if (!f) throw erro(404, 'Fechamento não encontrado.');
  const projetoF = await projetoOu404(db, f.centro_id);
  exigirAcessoProjeto(req.user, projetoF);
  f.itens = (await db.query(
    `select fi.*, m.codigo, m.nome, m.categoria, m.unidade, m.subproduto, m.descricao from fechamento_itens fi join materiais m on m.id = fi.material_id
      where fi.fechamento_id = $1 order by m.codigo`, [f.id],
  )).rows;
  f.decisoes = (await db.query(
    `select d.*, u.nome as usuario_nome from decisoes d left join usuarios u on u.id = d.usuario_id
      where d.entidade = 'fechamento' and d.entidade_id = $1 order by d.id`, [f.id],
  )).rows;
  if (!veNumeros(req.user, projetoF)) {
    f.total = null;
    f.itens = f.itens.map((x) => ({ ...x, preco: null, frete: null, total: null }));
  }
  res.json(f);
});

rotasMateriais.post('/projetos/:id/fechamentos', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const centro = await projetoOu404(q, id(req.params.id));
  if (!centro.ativo) throw erro(400, 'Projeto desativado.');
  if (!veProjeto(user, centro)) throw erro(403, 'Só o Gerente e o Diretor do projeto fecham a lista prevista.');
  if (await temVoucher(q, centro.id)) throw erro(400, 'Este projeto tem voucher e não tem lista de materiais: as compras são feitas direto por solicitação.');
  // Sem Gerente ou Diretor, a revisão ficaria parada sem ninguém para aprovar (e a lista travada).
  if (!centro.gerente_id || !centro.diretor_id) {
    throw erro(400, `O projeto ${centro.nome} está sem ${!centro.gerente_id ? 'Gerente' : 'Diretor'}. Peça ao ADM para cadastrar em Centros de custo antes de enviar a lista.`);
  }
  const { estado } = await situacaoLista(q, centro.id);
  if (estado !== 'ABERTA') throw erro(400, estado === 'APROVADA' ? 'A lista prevista já foi aprovada.' : 'A lista prevista já está em aprovação.');
  const itens = (await q.query(
    `select id, quantidade, preco, frete, ${TOTAL.replaceAll('m.', '')} as total from materiais
      where centro_id = $1 and lista = 'PREVISTA' and ativo order by codigo`, [centro.id],
  )).rows;
  if (!itens.length) throw erro(400, 'A lista prevista está vazia. Inclua os materiais antes de fechar.');
  const total = Math.round(itens.reduce((s, i) => s + Number(i.total), 0) * 100) / 100;
  const revisao = (await q.query('select coalesce(max(revisao), 0) + 1 as n from fechamentos where centro_id = $1', [centro.id])).rows[0].n;
  const f = (await q.query(
    `insert into fechamentos (centro_id, revisao, estado, total, enviado_por) values ($1, $2, 'AGUARDANDO_GERENTE', $3, $4) returning *`,
    [centro.id, revisao, total, user.id],
  )).rows[0];
  for (const i of itens) {
    await q.query(
      'insert into fechamento_itens (fechamento_id, material_id, quantidade, preco, frete, total) values ($1, $2, $3, $4, $5, $6)',
      [f.id, i.id, i.quantidade, i.preco, i.frete, i.total],
    );
  }
  const rotRev = `V${pad(revisao, 2)}`;
  await registrarDecisao(q, { entidade: 'fechamento', entidadeId: f.id, etapa: 'ENVIO', resultado: 'ENVIADO', usuarioId: user.id });
  await auditar('fechamento', f.id, `Lista prevista enviada para aprovação (${rotRev})`, null, { rotulo: `${centro.codigo} ${rotRev}`, itens: itens.length, total });
  await notificar(await comSubstitutos(q, [centro.gerente_id]), {
    titulo: `Lista prevista de ${centro.nome} (${rotRev}) aguarda sua aprovação`,
    texto: `${itens.length} itens, total de R$ ${total.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}.`,
    link: 'aprovacoes',
  });
  avisar('fechamento', f.id);
  return { status: 201, corpo: f };
}));

rotasMateriais.post('/fechamentos/:id/decisao', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const f = await buscarOu404(q, 'fechamentos', id(req.params.id));
  const centro = await projetoOu404(q, f.centro_id);
  const resultado = opcao(req.body.resultado, ['APROVADO', 'RECUSADO'], 'Decisão');
  const papel = { AGUARDANDO_GERENTE: 'gerente', AGUARDANDO_DIRETOR: 'diretor' }[f.estado];
  if (!papel) throw erro(400, 'Este fechamento não está aguardando aprovação.');
  const esperado = papel === 'gerente' ? centro.gerente_id : centro.diretor_id;
  if (!(await podeAprovarPor(q, esperado, user.id))) throw erro(403, `Só o ${papel === 'gerente' ? 'Gerente' : 'Diretor'} do projeto (ou o substituto dele) decide esta etapa.`);
  const m = `${await comoSubstituto(q, esperado, user.id)}${resultado === 'RECUSADO' ? motivo(req.body.motivo) : texto(req.body.motivo, 'Comentário', { max: 500 })}`.trim();
  let estado;
  if (resultado === 'RECUSADO') estado = 'RECUSADO';
  else estado = papel === 'gerente' ? 'AGUARDANDO_DIRETOR' : 'APROVADO';
  const novo = await atualizarComVersao(q, 'fechamentos', f.id, versao(req.body.versao), {
    estado, aguardando_desde: new Date(), lembretes: 0, decidido_em: ['APROVADO', 'RECUSADO'].includes(estado) ? new Date() : null,
  });
  const rotRev = `V${pad(f.revisao, 2)}`;
  await registrarDecisao(q, {
    entidade: 'fechamento', entidadeId: f.id, etapa: papel === 'gerente' ? 'GERENTE' : 'DIRETOR', resultado, motivo: m, usuarioId: user.id,
  });
  await auditar('fechamento', f.id, resultado === 'APROVADO' ? `Lista prevista aprovada (${papel})` : 'Lista prevista recusada',
    { estado: f.estado, rotulo: `${centro.codigo} ${rotRev}` }, { estado, rotulo: `${centro.codigo} ${rotRev}` }, m);
  const titulo = `${centro.nome}, lista prevista ${rotRev}`;
  if (estado === 'AGUARDANDO_DIRETOR') {
    await notificar([centro.diretor_id], { titulo: `${titulo} aguarda sua aprovação`, link: 'aprovacoes' });
  } else {
    await notificar([f.enviado_por, centro.gerente_id], {
      titulo: `${titulo}: ${estado === 'APROVADO' ? 'aprovada' : 'recusada'}`,
      texto: m ? `Motivo: ${m}` : '',
      link: `projeto?id=${centro.id}`,
    });
  }
  avisar('fechamento', f.id);
  return { corpo: novo };
}));

rotasMateriais.post('/fechamentos/:id/cancelar', mutacao(async ({ q, user, auditar, avisar }, req) => {
  const f = await buscarOu404(q, 'fechamentos', id(req.params.id));
  const centro = await projetoOu404(q, f.centro_id);
  if (!veProjeto(user, centro)) throw erro(403, 'Só o Gerente e o Diretor do projeto cancelam o fechamento.');
  if (!['AGUARDANDO_GERENTE', 'AGUARDANDO_DIRETOR'].includes(f.estado)) throw erro(400, 'Só um fechamento em aprovação pode ser cancelado.');
  const m = motivo(req.body.motivo);
  const novo = await atualizarComVersao(q, 'fechamentos', f.id, versao(req.body.versao), { estado: 'CANCELADO' });
  await registrarDecisao(q, { entidade: 'fechamento', entidadeId: f.id, etapa: 'CANCELAMENTO', resultado: 'CANCELADO', motivo: m, usuarioId: user.id });
  await auditar('fechamento', f.id, 'Fechamento cancelado', { estado: f.estado, rotulo: `${centro.codigo} V${pad(f.revisao, 2)}` }, { estado: 'CANCELADO' }, m);
  avisar('fechamento', f.id);
  return { corpo: novo };
}));

// ---------------- Teto de gastos ----------------
// ADM ou Diretor do projeto definem (ou tiram) o teto. Não bloqueia: passar do teto só gera alerta
// para Gerente, Diretor e ADM (conferido ao fim de toda gravação, em mutacao.js).
const podeTeto = (user, c) => Boolean(user.adm || (c.diretor_id && c.diretor_id === user.id));

rotasMateriais.put('/projetos/:id/teto', mutacao(async ({ q, user, auditar, avisar }, req) => {
  const centro = await projetoOu404(q, id(req.params.id));
  if (!podeTeto(user, centro)) throw erro(403, 'Só o ADM e o Diretor do projeto definem o teto de gastos.');
  const valor = req.body.valor == null || req.body.valor === '' ? null : decimal(req.body.valor, 'Teto de gastos', { min: 0.01 });
  const m = motivo(req.body.motivo);
  const antes = (await q.query('select valor from tetos_gastos where centro_id = $1', [centro.id])).rows[0]?.valor ?? null;
  if (valor == null) await q.query('delete from tetos_gastos where centro_id = $1', [centro.id]);
  else {
    // Teto novo ou alterado: o alerta pode disparar de novo (já nesta gravação, se o realizado passar).
    await q.query(
      `insert into tetos_gastos (centro_id, valor, definido_por) values ($1, $2, $3)
       on conflict (centro_id) do update set valor = excluded.valor, definido_por = excluded.definido_por, avisado = false,
         atualizado_em = now(), versao = tetos_gastos.versao + 1`, [centro.id, valor, user.id],
    );
  }
  await auditar('centro_custo', centro.id, valor == null ? 'Teto de gastos retirado' : 'Teto de gastos definido',
    { teto: antes == null ? null : Number(antes), rotulo: `${centro.codigo} ${centro.nome}` }, { teto: valor, rotulo: `${centro.codigo} ${centro.nome}` }, m);
  avisar('centro_custo', centro.id);
  return { corpo: { teto: valor } };
}));

// ---------------- Resumo do projeto ----------------
rotasMateriais.get('/projetos/:id/resumo', async (req, res) => {
  const db = await obterBanco();
  const centro = await projetoOu404(db, id(req.params.id));
  exigirVerProjeto(req.user, centro);
  res.json(await resumoDoProjeto(db, centro));
});

async function resumoDoProjeto(db, centro) {
  const [porMes, porCategoria, porOrigem, orcadoCat, totais, compras] = await Promise.all([
    db.query(`with custos as (${CUSTOS_SQL}) select coalesce(to_char(data, 'YYYY-MM'), '0000-00') as mes, sum(valor) as valor
               from custos where centro_id = $1 group by 1 order by 1`, [centro.id]),
    db.query(`with custos as (${CUSTOS_SQL}) select categoria, sum(valor) as valor
               from custos where centro_id = $1 group by 1 order by 2 desc`, [centro.id]),
    db.query(`with custos as (${CUSTOS_SQL}) select origem, sum(valor) as valor
               from custos where centro_id = $1 group by 1`, [centro.id]),
    db.query(`select m.categoria, sum(fi.total) as valor from fechamentos f
                join fechamento_itens fi on fi.fechamento_id = f.id join materiais m on m.id = fi.material_id
               where f.centro_id = $1 and f.estado = 'APROVADO' group by 1`, [centro.id]),
    db.query(`select
                (select total from fechamentos where centro_id = $1 and estado = 'APROVADO') as orcado,
                (select coalesce(sum(${TOTAL}), 0) from materiais m where centro_id = $1 and ativo and lista = 'NAO_PREVISTA') as nao_previsto`, [centro.id]),
    // Compras do projeto separadas: de itens da lista (prevista ou não prevista) e de fora da lista
    // (itens sem material). É o que explica um realizado maior que o planejado.
    db.query(`select
                coalesce(sum(v) filter (where i.material_id is not null), 0) as da_lista,
                coalesce(sum(v) filter (where i.material_id is null), 0) as fora_da_lista,
                count(*) filter (where i.material_id is null)::int as itens_fora_da_lista
                from (select c.item_id, (c.valor_total - coalesce((select sum(d.valor) from devolucoes_fornecedor d where d.compra_id = c.id), 0)) as v
                        from compras c where c.situacao <> 'CANCELADO') x
                join pedido_itens i on i.id = x.item_id
               where i.centro_id = $1`, [centro.id]),
  ]);
  return {
    orcado: totais.rows[0].orcado,
    nao_previsto: totais.rows[0].nao_previsto,
    compras: compras.rows[0],
    por_mes: porMes.rows,
    por_categoria: porCategoria.rows,
    orcado_por_categoria: orcadoCat.rows,
    por_origem: porOrigem.rows,
    voucher: await voucherDoProjeto(db, centro.id),
  };
}

// ---------------- Dashboard (em Serviços) ----------------
// Só leitura. Veem os números (veNumeros): quem cuida do centro, o Financeiro e o ADM.
const veDashboard = veNumeros;

rotasMateriais.get('/dashboard/projetos', async (req, res) => {
  const db = await obterBanco();
  const lista = (await projetosComNumeros(db)).filter((p) => p.ativo && veDashboard(req.user, p));
  // Voucher no cartão: quem vê o dashboard do projeto (Gerente, Diretor, Financeiro e ADM) vê o saldo.
  const vouchers = new Map((await vouchersDosProjetos(db, lista.map((p) => p.id))).map((v) => [v.centro_id, v]));
  res.json(lista.map((p) => ({ ...p, voucher: voucherCurto(vouchers.get(p.id)) })));
});

// Todos os centros de custo ativos (projetos e áreas), para o Financeiro e o ADM acompanharem o gasto.
// Os demais veem só os centros em que são Gerente ou Diretor.
rotasMateriais.get('/dashboard/centros', async (req, res) => {
  const db = await obterBanco();
  const projetos = (await projetosComNumeros(db)).filter((p) => p.ativo && veDashboard(req.user, p));
  const areas = (await db.query(`
    with custos as (${CUSTOS_SQL})
    select c.id, c.tipo, c.codigo, c.nome, c.ativo, c.gerente_id, c.diretor_id, g.nome as gerente_nome,
           (select coalesce(sum(valor), 0) from custos where custos.centro_id = c.id) as realizado
      from centros_custo c left join usuarios g on g.id = c.gerente_id
     where c.tipo = 'AREA' and c.ativo order by c.nome`)).rows.filter((a) => veDashboard(req.user, a));
  // Voucher: projetos e áreas (decisão de 09/12/2026). Teto de gastos continua só nos projetos.
  const vouchers = new Map((await vouchersDosProjetos(db, [...projetos, ...areas].map((p) => p.id))).map((v) => [v.centro_id, v]));
  res.json([
    ...projetos.map((p) => ({ ...p, voucher: voucherCurto(vouchers.get(p.id)) })),
    ...areas.map((a) => ({ ...a, voucher: voucherCurto(vouchers.get(a.id)), teto: null })),
  ]);
});

rotasMateriais.get('/dashboard/projetos/:id', async (req, res) => {
  const db = await obterBanco();
  // Projeto ou área: a área não tem lista nem teto (pode ter voucher); o dashboard mostra o gasto dela.
  const c = await centroOu404(db, id(req.params.id));
  if (!veDashboard(req.user, c)) throw erro(403, 'O dashboard é de quem cuida do centro de custo (Gerente, Diretor ou o substituto deles), do Financeiro e do ADM.');
  const sit = await situacaoLista(db, c.id);
  const gerente = c.gerente_id ? (await db.query('select nome from usuarios where id = $1', [c.gerente_id])).rows[0]?.nome : '';
  const [materiais, resumo] = await Promise.all([c.tipo === 'PROJETO' ? materiaisComCompra(db, c.id) : [], resumoDoProjeto(db, c)]);
  res.json({
    projeto: {
      id: c.id, nome: c.nome, codigo: c.codigo, gerente_nome: gerente || '', fechamento_vigente: sit.vigente, abre_projeto: acessaProjeto(req.user, c),
      tipo: c.tipo, tem_voucher: Boolean(resumo.voucher), teto: (await db.query('select valor from tetos_gastos where centro_id = $1', [c.id])).rows[0]?.valor ?? null,
      pode_teto: c.tipo === 'PROJETO' && podeTeto(req.user, c),
    },
    materiais,
    resumo,
    voucher: resumo.voucher,
  });
});
