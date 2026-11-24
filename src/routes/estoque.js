// Módulo Estoque (substitui a Planilha de Inventário). Cada item tem um ID permanente
// (CON-CABRED-0001) e o saldo é a soma das movimentações. Nenhuma linha é apagada.
import { Router } from 'express';
import { exigir, pode } from '../lib/auth.js';
import { mutacao, atualizarComVersao, buscarOu404 } from '../lib/mutacao.js';
import { obterBanco } from '../db/index.js';
import {
  texto, textoLongo, id, idOpcional, bool, motivo, versao, opcao, decimal, dataISO, erro, hojeISO,
} from '../lib/http.js';
import { centroOu404, conferirQuantidade, conferirCategoria } from '../lib/regras.js';
import { idsComArea } from '../lib/avisos.js';
import { criarItensEstoque, manutencaoDe, saldoItem, SALDO_SQL, SALDO_TOTAL_SQL, CLASSIFICACOES } from '../lib/estoque.js';

export const rotasEstoque = Router();

const VER = ['estoque', 'suprimentos', 'consulta'];

const SELECT_ESTOQUE = `
  select e.*, ${SALDO_SQL} as saldo, ${SALDO_TOTAL_SQL} as saldo_total,
    (select coalesce(sum(li.quantidade - li.devolvida), 0) from emprestimo_lava_itens li where li.estoque_id = e.id) as em_posse_lava,
    (select coalesce(sum(lm.quantidade), 0) from emprestimo_lava_manutencoes lm where lm.estoque_id = e.id and lm.concluida_em is null) as em_manutencao_lava,
    l.nome as local_nome, c.codigo as centro_codigo, c.nome as centro_nome
    from estoque_itens e
    left join locais l on l.id = e.local_id
    left join centros_custo c on c.id = e.centro_id`;

rotasEstoque.get('/estoque', exigir(...VER), async (req, res) => {
  const db = await obterBanco();
  const r = await db.query(`${SELECT_ESTOQUE} order by e.prefixo, e.curto, e.seq`);
  res.json(r.rows);
});

rotasEstoque.get('/estoque/resumo', exigir(...VER), async (_req, res) => {
  const db = await obterBanco();
  const [porLocal, porCentro, porClasse] = await Promise.all([
    db.query(`select coalesce(l.nome, 'Sem local') as nome, count(*)::int as itens, sum(s.saldo * e.unitario) as valor
                from estoque_itens e left join locais l on l.id = e.local_id, lateral (select ${SALDO_TOTAL_SQL} as saldo) s
               where s.saldo > 0 group by 1 order by 1`),
    db.query(`select coalesce(c.nome, 'Uso geral') as nome, count(*)::int as itens, sum(s.saldo * e.unitario) as valor
                from estoque_itens e left join centros_custo c on c.id = e.centro_id, lateral (select ${SALDO_TOTAL_SQL} as saldo) s
               where s.saldo > 0 group by 1 order by 1`),
    db.query(`select e.prefixo, count(*)::int as itens, sum(s.saldo * e.unitario) as valor
                from estoque_itens e, lateral (select ${SALDO_TOTAL_SQL} as saldo) s where s.saldo > 0 group by 1 order by 1`),
  ]);
  res.json({ por_local: porLocal.rows, por_centro: porCentro.rows, por_classe: porClasse.rows });
});

// Histórico do item e a origem dele (compra, pedido, material do projeto).
// Quem só pede empréstimo LAVA vê a ficha dos equipamentos do catálogo (foto e dados), sem valores
// nem movimentações.
rotasEstoque.get('/estoque/:id', async (req, res) => {
  const db = await obterBanco();
  const e = (await db.query(`${SELECT_ESTOQUE} where e.id = $1`, [id(req.params.id)])).rows[0];
  if (!e) throw erro(404, 'Item de estoque não encontrado.');
  if (!pode(req.user, ...VER)) {
    if (!e.emprestavel_lava || !pode(req.user, 'solicitacao')) throw erro(403, 'Você não tem permissão para esta ação.');
    const { unitario: _u, saldo_total: _s, centro_id: _c, centro_codigo: _cc, centro_nome: _cn, responsavel: _r, ...publicoLava } = e;
    return res.json({ ...publicoLava, movimentos: [], origem_compra: null });
  }
  e.movimentos = (await db.query(
    `select m.*, u.nome as usuario_nome, c.codigo as centro_codigo, c.nome as centro_nome,
            (select x.id from estoque_movimentos x where x.estorno_de = m.id) as estornado_por
       from estoque_movimentos m left join usuarios u on u.id = m.usuario_id left join centros_custo c on c.id = m.centro_id
      where m.item_id = $1 order by m.id`, [e.id],
  )).rows;
  e.origem_compra = e.inspecao_id ? (await db.query(
    `select i.id as item_id, i.nome, p.id as pedido_id, p.codigo as pedido_codigo, co.id as compra_id, co.data_compra,
            coalesce(f.nome, co.fornecedor_nome) as fornecedor, m.codigo as material_codigo, ins.concluida_em, u.nome as inspetor_nome
       from inspecoes ins join recebimentos r on r.id = ins.recebimento_id join compras co on co.id = r.compra_id
       join pedido_itens i on i.id = co.item_id join pedidos p on p.id = i.pedido_id
       left join materiais m on m.id = i.material_id left join fornecedores f on f.id = co.fornecedor_id
       left join usuarios u on u.id = ins.concluida_por
      where ins.id = $1`, [e.inspecao_id],
  )).rows[0] : null;
  e.transferencias = (await db.query(
    `select t.*, de.nome as de_local, pa.nome as para_local, u.nome as usuario_nome
       from estoque_transferencias t left join locais de on de.id = t.de_local_id join locais pa on pa.id = t.para_local_id
       left join usuarios u on u.id = t.usuario_id where t.item_id = $1 order by t.id desc`, [e.id],
  )).rows;
  res.json(e);
});

// Foto de item: imagem enviada pela própria pessoa e ainda não ligada a outro registro.
async function fotoLivre(q, docId, userId, estoqueId) {
  const d = (await q.query('select * from documentos where id = $1 and ativo', [id(docId, 'Foto')])).rows[0];
  if (!d || d.enviado_por !== userId) throw erro(400, 'Foto não encontrada. Envie a imagem de novo.');
  if (!d.mime.startsWith('image/')) throw erro(400, 'A foto precisa ser uma imagem (JPG, PNG ou WEBP).');
  if (d.entidade && d.entidade !== 'estoque') throw erro(400, 'Esta imagem já está ligada a outro registro.');
  await q.query(`update documentos set entidade = 'estoque', entidade_id = $2 where id = $1`, [d.id, estoqueId]);
  return d;
}

// Chegada avulsa (material antigo, doação, sobra): preenchimento manual e entrada direta.
rotasEstoque.post('/estoque', exigir('estoque'), mutacao(async ({ q, user, auditar, avisar }, req) => {
  const prefixo = opcao(req.body.classificacao, ['ATI', 'TEC', 'CON'], 'Classificação');
  const emprestavel = bool(req.body.emprestavel_lava);
  if (emprestavel && prefixo === 'CON') throw erro(400, 'Somente ativos e equipamentos técnicos podem ser emprestados.');
  const categoria = texto(req.body.categoria, 'Categoria', { max: 60, obrigatorio: true });
  await conferirCategoria(q, categoria);
  const unidade = texto(req.body.unidade, 'Unidade', { max: 30, obrigatorio: true });
  const quantidade = decimal(req.body.quantidade, 'Quantidade', { min: 0.001, casas: 3 });
  await conferirQuantidade(q, unidade, quantidade);
  const localId = id(req.body.local_id, 'Local');
  const local = (await q.query('select ativo from locais where id = $1', [localId])).rows[0];
  if (!local?.ativo) throw erro(400, 'Local inválido ou desativado.');
  const centroId = idOpcional(req.body.centro_id, 'Projeto de destino');
  if (centroId) await centroOu404(q, centroId);
  const { criados, semSerie } = await criarItensEstoque(q, {
    prefixo,
    manutencao: manutencaoDe(prefixo, bool(req.body.manutencao)),
    nome: texto(req.body.nome, 'Nome', { max: 160, obrigatorio: true }),
    descricao: textoLongo(req.body.descricao, 'Descrição', { max: 2000 }),
    categoria,
    unidade,
    quantidade,
    series: req.body.series,
    local_id: localId,
    centro_id: centroId,
    unitario: decimal(req.body.unitario ?? 0, 'Valor unitário'),
    origem: 'AVULSA',
    observacoes: textoLongo(req.body.observacoes, 'Observações / origem', { max: 1000 }),
    referencia: texto(req.body.referencia, 'Modelo / referência', { max: 200 }),
    responsavel: texto(req.body.responsavel, 'Responsável', { max: 160 }),
    manual: texto(req.body.manual, 'Manual', { max: 1000 }),
    data: dataISO(req.body.data || hojeISO(), 'Data'),
    usuarioId: user.id,
  });
  // Foto opcional: a mesma imagem vale para todas as unidades criadas na chegada.
  const imagemId = req.body.imagem_id ? (await fotoLivre(q, req.body.imagem_id, user.id, criados[0].id)).id : null;
  for (const c of criados) {
    if (emprestavel) await q.query('update estoque_itens set emprestavel_lava = true where id = $1', [c.id]);
    if (imagemId) await q.query('update estoque_itens set imagem_id = $2 where id = $1', [c.id, imagemId]);
    c.emprestavel_lava = emprestavel;
    c.imagem_id = imagemId;
    await auditar('estoque', c.id, 'Chegada avulsa no estoque', null, { rotulo: `${c.codigo} ${c.nome}`, serie: c.serie, local_id: c.local_id, referencia: c.referencia, responsavel: c.responsavel, manual: c.manual });
  }
  avisar('estoque', criados[0].id);
  return { status: 201, corpo: { criados, sem_serie: semSerie } };
}));

rotasEstoque.put('/estoque/:id', exigir('estoque', 'suprimentos'), mutacao(async ({ q, auditar, avisar }, req) => {
  const e = await buscarOu404(q, 'estoque_itens', id(req.params.id));
  const m = motivo(req.body.motivo);
  const localId = id(req.body.local_id, 'Local');
  const local = (await q.query('select ativo from locais where id = $1', [localId])).rows[0];
  if (!local?.ativo && localId !== e.local_id) throw erro(400, 'Local inválido ou desativado.');
  const centroId = idOpcional(req.body.centro_id, 'Projeto de destino');
  if (centroId) await centroOu404(q, centroId);
  // Nome, categoria e valor unitário podem ser corrigidos (o ID permanente do item não muda).
  const categoria = texto(req.body.categoria ?? e.categoria, 'Categoria', { max: 60, obrigatorio: Boolean(e.categoria || req.body.categoria) });
  if (categoria && categoria !== e.categoria) await conferirCategoria(q, categoria);
  const dados = {
    nome: texto(req.body.nome ?? e.nome, 'Nome', { max: 160, obrigatorio: true }),
    categoria,
    unitario: req.body.unitario == null || req.body.unitario === '' ? e.unitario : decimal(req.body.unitario, 'Valor unitário'),
    local_id: localId,
    centro_id: centroId,
    descricao: textoLongo(req.body.descricao, 'Descrição', { max: 2000 }),
    observacoes: textoLongo(req.body.observacoes, 'Observações', { max: 1000 }),
    referencia: texto(req.body.referencia ?? e.referencia, 'Modelo / referência', { max: 200 }),
    responsavel: texto(req.body.responsavel ?? e.responsavel, 'Responsável', { max: 160 }),
    manual: texto(req.body.manual ?? e.manual, 'Manual', { max: 1000 }),
    emprestavel_lava: req.body.emprestavel_lava == null ? e.emprestavel_lava : bool(req.body.emprestavel_lava),
    estoque_minimo: req.body.estoque_minimo === undefined ? e.estoque_minimo
      : req.body.estoque_minimo === '' || req.body.estoque_minimo == null ? null : decimal(req.body.estoque_minimo, 'Estoque mínimo', { casas: 3 }),
  };
  if (dados.emprestavel_lava && e.prefixo === 'CON') throw erro(400, 'Consumíveis não podem ser disponibilizados para empréstimo.');
  if (e.manutencao) {
    dados.serie = texto(req.body.serie, 'Número de série', { max: 80 });
    if (dados.serie && dados.serie.toLowerCase() !== e.serie.toLowerCase()) {
      const dup = (await q.query('select codigo from estoque_itens where lower(serie) = lower($1) and id <> $2', [dados.serie, e.id])).rows[0];
      if (dup) throw erro(409, `O número de série "${dados.serie}" já pertence ao item ${dup.codigo}.`);
    }
  }
  const novo = await atualizarComVersao(q, 'estoque_itens', e.id, versao(req.body.versao), dados);
  await auditar('estoque', e.id, 'Item de estoque alterado', { ...e, rotulo: `${e.codigo} ${e.nome}` }, novo, m);
  avisar('estoque', e.id);
  return { corpo: novo };
}));

// Trocar ou remover a foto do item (imagem_id vazio remove).
rotasEstoque.put('/estoque/:id/imagem', exigir('estoque', 'suprimentos'), mutacao(async ({ q, user, auditar, avisar }, req) => {
  const e = await buscarOu404(q, 'estoque_itens', id(req.params.id));
  const foto = req.body.imagem_id ? await fotoLivre(q, req.body.imagem_id, user.id, e.id) : null;
  const novo = await atualizarComVersao(q, 'estoque_itens', e.id, versao(req.body.versao), { imagem_id: foto?.id ?? null });
  await auditar('estoque', e.id, foto ? 'Foto do item alterada' : 'Foto do item removida', { rotulo: `${e.codigo} ${e.nome}`, imagem_id: e.imagem_id }, { imagem_id: novo.imagem_id });
  avisar('estoque', e.id);
  return { corpo: novo };
}));

// Baixa: quantidade até o saldo, destino e data. Linha de uma unidade só tem baixa da unidade inteira.
// Transferência entre locais: muda o local e fica no histórico de transferências do item.
rotasEstoque.post('/estoque/:id/transferir', exigir('estoque', 'suprimentos'), mutacao(async ({ q, user, auditar, avisar }, req) => {
  const e = await buscarOu404(q, 'estoque_itens', id(req.params.id));
  const para = id(req.body.local_id, 'Novo local');
  if (para === e.local_id) throw erro(400, 'O item já está neste local.');
  const local = (await q.query('select nome, ativo from locais where id = $1', [para])).rows[0];
  if (!local?.ativo) throw erro(400, 'Local inválido ou desativado.');
  const m = motivo(req.body.motivo);
  const de = e.local_id ? (await q.query('select nome from locais where id = $1', [e.local_id])).rows[0]?.nome : '';
  await atualizarComVersao(q, 'estoque_itens', e.id, versao(req.body.versao), { local_id: para });
  const t = (await q.query(
    'insert into estoque_transferencias (item_id, de_local_id, para_local_id, motivo, usuario_id) values ($1, $2, $3, $4, $5) returning *',
    [e.id, e.local_id, para, m, user.id],
  )).rows[0];
  await auditar('estoque', e.id, 'Transferido de local', { rotulo: `${e.codigo} ${e.nome}`, local: de || '—' }, { local: local.nome }, m);
  avisar('estoque', e.id);
  return { status: 201, corpo: t };
}));

rotasEstoque.post('/estoque/:id/baixas', exigir('estoque'), mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const e = (await q.query('select * from estoque_itens where id = $1 for update', [id(req.params.id)])).rows[0];
  if (!e) throw erro(404, 'Item de estoque não encontrado.');
  if (e.versao !== versao(req.body.versao)) throw erro(409, 'Outra pessoa alterou este item. A tela foi atualizada.');
  const saldo = await saldoItem(q, e.id);
  if (saldo <= 0) throw erro(400, 'Item sem saldo.');
  const quantidade = decimal(req.body.quantidade, 'Quantidade', { min: 0.001, casas: 3 });
  if (quantidade > saldo + 0.0005) throw erro(400, `Quantidade acima do saldo (${saldo} ${e.unidade}).`);
  if (e.manutencao && quantidade !== saldo) throw erro(400, 'Item controlado por unidade: a baixa é da unidade inteira.');
  await conferirQuantidade(q, e.unidade, quantidade);
  const centro = await centroOu404(q, id(req.body.centro_id, 'Destino (centro de custo)'));
  if (!centro.ativo) throw erro(400, 'Centro de custo desativado.');
  let observacao = textoLongo(req.body.observacao, 'Observação', { max: 500 });
  let etiquetado = false;
  // Consumível para projeto com etiqueta obrigatória exige a confirmação.
  if (e.prefixo === 'CON' && centro.etiqueta_obrigatoria) {
    if (!bool(req.body.etiquetado)) throw erro(400, 'Este projeto exige etiqueta: marque "Confirmo que o material foi etiquetado".');
    etiquetado = true;
    observacao = `ETIQUETADO PARA O PROJETO: ${centro.nome}${observacao ? `. ${observacao}` : ''}`;
  }
  const mov = (await q.query(
    `insert into estoque_movimentos (item_id, tipo, quantidade, centro_id, data, etiquetado, observacao, usuario_id)
     values ($1, 'BAIXA', $2, $3, $4, $5, $6, $7) returning *`,
    [e.id, quantidade, centro.id, dataISO(req.body.data || hojeISO(), 'Data'), etiquetado, observacao, user.id],
  )).rows[0];
  await q.query('update estoque_itens set atualizado_em = now(), versao = versao + 1 where id = $1', [e.id]);
  await auditar('estoque', e.id, 'Baixa de estoque', { rotulo: `${e.codigo} ${e.nome}`, saldo },
    { saldo: Math.round((saldo - quantidade) * 1000) / 1000, destino: centro.nome, quantidade }, observacao);
  // Chegou no estoque mínimo com esta baixa: avisa Estoque e Suprimentos para repor.
  const depois = Math.round((saldo - quantidade) * 1000) / 1000;
  if (e.estoque_minimo != null && depois <= Number(e.estoque_minimo) && saldo > Number(e.estoque_minimo)) {
    await notificar([...await idsComArea(q, 'estoque'), ...await idsComArea(q, 'suprimentos')], {
      titulo: `Repor ${e.nome}: chegou no estoque mínimo`,
      texto: `${e.codigo}: saldo ${depois} ${e.unidade} (mínimo ${Number(e.estoque_minimo)}). Na ficha do item, use "Pedir reposição".`,
      link: `estoque-item?id=${e.id}`,
    });
  }
  avisar('estoque', e.id);
  return { status: 201, corpo: mov };
}));

// Estorno de baixa, com motivo, sem apagar a original.
rotasEstoque.post('/estoque/movimentos/:id/estorno', exigir('estoque'), mutacao(async ({ q, user, auditar, avisar }, req) => {
  const mov = await buscarOu404(q, 'estoque_movimentos', id(req.params.id));
  if (mov.tipo !== 'BAIXA') throw erro(400, 'Só baixas podem ser estornadas.');
  if ((await q.query('select 1 from estoque_movimentos where estorno_de = $1', [mov.id])).rows[0]) throw erro(409, 'Esta baixa já foi estornada.');
  const m = motivo(req.body.motivo);
  const e = await buscarOu404(q, 'estoque_itens', mov.item_id);
  const est = (await q.query(
    `insert into estoque_movimentos (item_id, tipo, quantidade, centro_id, data, observacao, estorno_de, usuario_id)
     values ($1, 'ESTORNO', $2, $3, $4, $5, $6, $7) returning *`,
    [e.id, mov.quantidade, mov.centro_id, hojeISO(), m, mov.id, user.id],
  )).rows[0];
  await q.query('update estoque_itens set atualizado_em = now(), versao = versao + 1 where id = $1', [e.id]);
  await auditar('estoque', e.id, 'Baixa estornada', { rotulo: `${e.codigo} ${e.nome}`, baixa: mov.id }, { quantidade: Number(mov.quantidade) }, m);
  avisar('estoque', e.id);
  return { status: 201, corpo: est };
}));

rotasEstoque.get('/estoque-classificacoes', (_req, res) => res.json(CLASSIFICACOES));

