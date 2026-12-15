// Tarefas (decisões de 09/12/2026): a aba "Tarefas" de cada pessoa, com as tarefas dos cronogramas e as
// avulsas. Regras em src/lib/tarefas.js. Tipos nas rotas: "eng" (cronograma) e "avulsa".
import { Router } from 'express';
import { obterBanco } from '../db/index.js';
import { mutacao, atualizarComVersao } from '../lib/mutacao.js';
import { erro, texto, textoLongo, id, idOpcional, bool, dataISO, versao, hojeISO } from '../lib/http.js';
import { projetoEng, veCronograma, editaCronograma, recalcular } from '../lib/engenharia.js';
import {
  criaTarefa, conferentesEng, confereEng, veAvulsa, confereAvulsa, mudaPrazoAvulsa, camposConferencia, linkTarefa, avisarConclusao,
} from '../lib/tarefas.js';

export const rotasTarefas = Router();

const TIPOS = ['eng', 'avulsa'];
const br = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');

function tipoDe(req) {
  if (!TIPOS.includes(req.params.tipo)) throw erro(404, 'Tarefa não encontrada.');
  return req.params.tipo;
}

const ENG_SQL = `select t.id, t.centro_id, t.nome, t.descricao, t.situacao, t.progresso, t.responsavel_id, t.criado_por, t.resumo,
    t.inicio::text as inicio, t.fim::text as fim, t.prazo::text as prazo, t.conferencia, t.concluida_em, t.conferida_por, t.conferida_em, t.versao
  from eng_tarefas t where t.id = $1`;
const AVULSA_SQL = `select x.*, x.prazo::text as prazo from tarefas x where x.id = $1`;

// Carrega a tarefa com quem pode o quê. Sem permissão de ver: 403.
async function carregar(q, user, tipo, tid, travar = false) {
  if (tipo === 'eng') {
    const t = (await q.query(`${ENG_SQL}${travar ? ' for update' : ''}`, [tid])).rows[0];
    if (!t || t.resumo) throw erro(404, 'Tarefa não encontrada.');
    const c = await projetoEng(q, t.centro_id);
    const responsavel = t.responsavel_id === user.id;
    if (!responsavel && !veCronograma(user, c)) throw erro(403, 'Esta tarefa é de um projeto em que você não está.');
    const confere = confereEng(user, c, t);
    return {
      tipo, t, c, responsavel, confere,
      edita: editaCronograma(user, c),
      anda: c.ativo !== false && (responsavel || editaCronograma(user, c)),
      conversa: true,
      // Checklist: quem recebeu e quem edita o cronograma, com o projeto ativo.
      itens: c.ativo !== false && (responsavel || editaCronograma(user, c)),
      prazo: false,
      conferentes: conferentesEng(c, t),
      contexto: `Projeto ${c.nome}`,
      nome: t.nome,
    };
  }
  const t = (await q.query(`${AVULSA_SQL}${travar ? ' for update' : ''}`, [tid])).rows[0];
  if (!t) throw erro(404, 'Tarefa não encontrada.');
  if (!veAvulsa(user, t)) throw erro(403, 'Esta tarefa é de outra pessoa.');
  const responsavel = t.responsavel_id === user.id;
  const confere = confereAvulsa(user, t);
  const aberta = !['FEITO', 'CANCELADA'].includes(t.situacao);
  const edita = aberta && (t.criado_por === user.id || Boolean(user.adm));
  return {
    tipo, t, c: null, responsavel, confere, edita,
    anda: t.situacao !== 'CANCELADA' && (responsavel || confere),
    // Pessoal: só a dona vê; não tem conversa.
    conversa: t.situacao !== 'CANCELADA' && !t.pessoal,
    itens: t.situacao !== 'CANCELADA' && (responsavel || confere || edita),
    prazo: mudaPrazoAvulsa(user, t),
    conferentes: t.pessoal ? [] : [t.criado_por],
    contexto: '',
    nome: t.titulo,
  };
}

const ANOTACOES_SQL = `select a.id, a.texto, a.criado_em, a.usuario_id, u.nome as autor
  from tarefa_anotacoes a join usuarios u on u.id = a.usuario_id where a.%s = $1 order by a.id`;

async function mensagensDe(q, tipo, tid) {
  const sql = tipo === 'eng'
    ? 'select m.id, m.texto, m.criado_em, m.usuario_id, u.nome as autor from eng_comentarios m join usuarios u on u.id = m.usuario_id where m.tarefa_id = $1 order by m.id'
    : 'select m.id, m.texto, m.criado_em, m.usuario_id, u.nome as autor from tarefa_mensagens m join usuarios u on u.id = m.usuario_id where m.tarefa_id = $1 order by m.id';
  return (await q.query(sql, [tid])).rows;
}

async function gravarMensagem(q, tipo, tid, usuarioId, txt) {
  const tabela = tipo === 'eng' ? 'eng_comentarios' : 'tarefa_mensagens';
  await q.query(`insert into ${tabela} (tarefa_id, usuario_id, texto) values ($1, $2, $3)`, [tid, usuarioId, txt]);
}

const atrasadaSe = (x, hoje) => Boolean(!['FEITO', 'CANCELADA'].includes(x.situacao) && x.prazo && x.prazo < hoje);

// ---------------- Lista ----------------
// Escopos: comigo (o que recebi, em aberto ou esperando conferência), conferir (esperando a minha
// conferência), passei (o que passei para outras pessoas, em aberto) e concluidas.
const DESIGNADO_ENG = `(pode_aprovar_por(case when c.gerente_id is not null and c.gerente_id <> t.responsavel_id then c.gerente_id else c.diretor_id end, $1)
  or t.criado_por = $1)`;
const FILTROS = {
  comigo: [`t.responsavel_id = $1 and (t.situacao <> 'FEITO' or t.conferencia = 'PENDENTE')`,
    `x.responsavel_id = $1 and (x.situacao in ('A_FAZER', 'FAZENDO') or x.conferencia = 'PENDENTE')`],
  conferir: [`t.conferencia = 'PENDENTE' and t.responsavel_id <> $1 and ${DESIGNADO_ENG}`,
    `x.conferencia = 'PENDENTE' and x.criado_por = $1`],
  passei: [`t.criado_por = $1 and t.responsavel_id is not null and t.responsavel_id <> $1 and (t.situacao <> 'FEITO' or t.conferencia = 'PENDENTE')`,
    `x.criado_por = $1 and not x.pessoal and x.situacao not in ('CANCELADA') and (x.situacao <> 'FEITO' or x.conferencia = 'PENDENTE')`],
  concluidas: [`(t.responsavel_id = $1 or t.criado_por = $1) and t.situacao = 'FEITO' and coalesce(t.conferencia, '') <> 'PENDENTE'`,
    `(x.responsavel_id = $1 or x.criado_por = $1) and (x.situacao = 'CANCELADA' or (x.situacao = 'FEITO' and coalesce(x.conferencia, '') <> 'PENDENTE'))`],
};

function listaSql(escopo) {
  const [eng, avulsa] = FILTROS[escopo];
  return `select * from (
    select 'eng' as tipo, t.id, t.nome as titulo, c.nome as contexto, t.centro_id, t.responsavel_id, r.nome as responsavel_nome,
           t.criado_por, k.nome as criado_por_nome, coalesce(t.prazo, t.fim)::text as prazo, t.inicio::text as inicio, t.situacao, t.progresso,
           t.conferencia, t.concluida_em, t.versao, c.ativo as ativo,
           (select count(*)::int from eng_comentarios m where m.tarefa_id = t.id) as mensagens,
           (select max(m.criado_em) from eng_comentarios m where m.tarefa_id = t.id and m.usuario_id <> $1) as ultima_mensagem,
           false as pessoal,
           (select count(*)::int from tarefa_itens i where i.eng_tarefa_id = t.id) as itens_total,
           (select count(*)::int from tarefa_itens i where i.eng_tarefa_id = t.id and i.feito) as itens_feitos
      from eng_tarefas t join centros_custo c on c.id = t.centro_id
      left join usuarios r on r.id = t.responsavel_id left join usuarios k on k.id = t.criado_por
     where not t.resumo and ${eng}
    union all
    select 'avulsa', x.id, x.titulo, c.nome, x.centro_id, x.responsavel_id, r.nome, x.criado_por, k.nome, x.prazo::text, null, x.situacao,
           case when x.situacao = 'FEITO' then 100 else 0 end, x.conferencia, x.concluida_em, x.versao, true,
           (select count(*)::int from tarefa_mensagens m where m.tarefa_id = x.id),
           (select max(m.criado_em) from tarefa_mensagens m where m.tarefa_id = x.id and m.usuario_id <> $1),
           x.pessoal,
           (select count(*)::int from tarefa_itens i where i.tarefa_id = x.id),
           (select count(*)::int from tarefa_itens i where i.tarefa_id = x.id and i.feito)
      from tarefas x left join centros_custo c on c.id = x.centro_id
      left join usuarios r on r.id = x.responsavel_id left join usuarios k on k.id = x.criado_por
     where ${avulsa}
  ) z order by ${escopo === 'concluidas' ? 'z.concluida_em desc nulls last, z.id desc' : "(z.conferencia = 'PENDENTE'), z.prazo nulls last, z.id"} limit 300`;
}

rotasTarefas.get('/tarefas', async (req, res) => {
  const db = await obterBanco();
  const escopo = Object.keys(FILTROS).includes(req.query.escopo) ? req.query.escopo : 'comigo';
  const hoje = hojeISO();
  const itens = (await db.query(listaSql(escopo), [req.user.id])).rows.map((x) => ({ ...x, atrasada: atrasadaSe(x, hoje) }));
  const contar = async (e) => Number((await db.query(`select count(*)::int as n from (${listaSql(e)}) w`, [req.user.id])).rows[0].n);
  // pode_criar: passa tarefa para outra pessoa. Tarefa pessoal (para si) qualquer pessoa cria.
  res.json({ escopo, itens, contagens: { comigo: await contar('comigo'), conferir: await contar('conferir') }, pode_criar: criaTarefa(req.user), hoje });
});

// ---------------- Detalhe ----------------
rotasTarefas.get('/tarefas/:tipo/:id', async (req, res) => {
  const db = await obterBanco();
  const tipo = tipoDe(req);
  const x = await carregar(db, req.user, tipo, id(req.params.id));
  const { t } = x;
  const nomes = new Map((await db.query('select id, nome from usuarios where id = any($1::int[])',
    [[t.responsavel_id, t.criado_por, t.conferida_por].filter(Boolean)])).rows.map((u) => [u.id, u.nome]));
  const veAnotacoes = x.responsavel || x.confere || req.user.adm;
  const anotacoes = veAnotacoes ? (await db.query(ANOTACOES_SQL.replace('%s', tipo === 'eng' ? 'eng_tarefa_id' : 'tarefa_id'), [t.id])).rows : [];
  const centro = tipo === 'avulsa' && t.centro_id ? (await db.query('select id, nome, tipo from centros_custo where id = $1', [t.centro_id])).rows[0] : null;
  const hoje = hojeISO();
  res.json({
    tipo, id: t.id,
    titulo: tipo === 'eng' ? t.nome : t.titulo,
    descricao: t.descricao || '',
    projeto: tipo === 'eng' ? { id: x.c.id, nome: x.c.nome, ativo: x.c.ativo } : null,
    centro,
    responsavel_id: t.responsavel_id, responsavel_nome: nomes.get(t.responsavel_id) || null,
    criado_por_nome: nomes.get(t.criado_por) || null,
    prazo: tipo === 'eng' ? (t.prazo || t.fim) : t.prazo, inicio: t.inicio || null, fim: t.fim || null,
    situacao: t.situacao, progresso: tipo === 'eng' ? t.progresso : (t.situacao === 'FEITO' ? 100 : 0),
    conferencia: t.conferencia, concluida_em: t.concluida_em, conferida_por_nome: nomes.get(t.conferida_por) || null, conferida_em: t.conferida_em,
    motivo: t.motivo || '', versao: t.versao, centro_id: t.centro_id || null,
    atrasada: atrasadaSe({ situacao: t.situacao, prazo: tipo === 'eng' ? (t.prazo || t.fim) : t.prazo }, hoje),
    anotacoes: anotacoes.map((a) => ({ ...a, minha: a.usuario_id === req.user.id })),
    ve_anotacoes: Boolean(veAnotacoes),
    mensagens: (await mensagensDe(db, tipo, t.id)).map((m) => ({ ...m, minha: m.usuario_id === req.user.id })),
    pessoal: Boolean(t.pessoal),
    itens: (await db.query(`select id, texto, feito, ordem from tarefa_itens where ${tipo === 'eng' ? 'eng_tarefa_id' : 'tarefa_id'} = $1 order by ordem, id`, [t.id])).rows,
    papeis: {
      responsavel: x.responsavel, confere: x.confere, edita: x.edita, anda: x.anda, conversa: x.conversa, itens: x.itens, prazo: x.prazo,
      usuario_id: req.user.id,
    },
  });
});

// ---------------- Avulsa: criar, editar, cancelar ----------------
// Sem "Para quem" (ou para si mesmo): tarefa pessoal.
async function lerAvulsa(q, b, user) {
  const d = {
    titulo: texto(b.titulo, 'O que fazer', { max: 200, obrigatorio: true }),
    descricao: textoLongo(b.descricao, 'Detalhes', { max: 4000 }),
    responsavel_id: idOpcional(b.responsavel_id, 'Para quem') || user.id,
    prazo: dataISO(b.prazo, 'Prazo', { obrigatorio: false }),
    centro_id: idOpcional(b.centro_id, 'Área ou projeto'),
  };
  d.pessoal = d.responsavel_id === user.id;
  const u = (await q.query('select ativo from usuarios where id = $1', [d.responsavel_id])).rows[0];
  if (!u?.ativo) throw erro(400, 'Escolha uma pessoa ativa.');
  if (d.centro_id && !(await q.query('select 1 from centros_custo where id = $1', [d.centro_id])).rows[0]) throw erro(400, 'Área ou projeto não encontrado.');
  return d;
}
const SO_GESTOR = 'Quem passa tarefa para outra pessoa é quem é Gerente, Gestor ou Diretor de alguma área ou projeto, e o ADM. Para você mesmo, deixe "Para quem" em branco.';

rotasTarefas.post('/tarefas', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const d = await lerAvulsa(q, req.body, user);
  if (!d.pessoal && !criaTarefa(user)) throw erro(403, SO_GESTOR);
  const t = (await q.query(
    `insert into tarefas (titulo, descricao, centro_id, responsavel_id, criado_por, prazo, pessoal) values ($1, $2, $3, $4, $5, $6, $7) returning id`,
    [d.titulo, d.descricao, d.centro_id, d.responsavel_id, user.id, d.prazo, d.pessoal],
  )).rows[0];
  if (!d.pessoal) {
    await notificar([d.responsavel_id], {
      titulo: `Nova tarefa de ${user.nome}: ${d.titulo}`, texto: d.prazo ? `Prazo: ${br(d.prazo)}.` : '', link: linkTarefa('avulsa', t.id),
    });
  }
  await auditar('tarefa', t.id, 'CRIAR', null, d);
  avisar('tarefa', t.id);
  return { status: 201, corpo: { id: t.id, pessoal: d.pessoal } };
}));

rotasTarefas.put('/tarefas/avulsa/:id', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const x = await carregar(q, user, 'avulsa', id(req.params.id), true);
  if (!x.edita) throw erro(403, 'Só quem passou a tarefa (ou o ADM) altera, e só enquanto ela está aberta.');
  const d = await lerAvulsa(q, req.body, { id: x.t.criado_por });
  if (!d.pessoal && x.t.pessoal && !criaTarefa(user)) throw erro(403, SO_GESTOR);
  const novo = await atualizarComVersao(q, 'tarefas', x.t.id, versao(req.body.versao), d);
  if (novo.responsavel_id !== x.t.responsavel_id) {
    if (!novo.pessoal) await notificar([novo.responsavel_id], { titulo: `Nova tarefa de ${user.nome}: ${novo.titulo}`, texto: novo.prazo ? `Prazo: ${br(novo.prazo)}.` : '', link: linkTarefa('avulsa', novo.id) });
    if (!x.t.pessoal) await notificar([x.t.responsavel_id], { titulo: `A tarefa ${x.t.titulo} passou para outra pessoa`, texto: '', link: 'tarefas', email: false });
  }
  await auditar('tarefa', x.t.id, 'ALTERAR', x.t, d);
  avisar('tarefa', x.t.id);
  return { corpo: { id: x.t.id } };
}));

rotasTarefas.post('/tarefas/avulsa/:id/cancelar', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const x = await carregar(q, user, 'avulsa', id(req.params.id), true);
  if (!x.edita) throw erro(403, 'Só quem passou a tarefa (ou o ADM) cancela, e só enquanto ela está aberta.');
  // Pessoal: cancelar não pede motivo (ninguém mais é avisado).
  const m = texto(req.body.motivo, 'Motivo', { max: 300, obrigatorio: !x.t.pessoal });
  await atualizarComVersao(q, 'tarefas', x.t.id, versao(req.body.versao), { situacao: 'CANCELADA', conferencia: null, motivo: m });
  if (!x.t.pessoal) await notificar([x.t.responsavel_id], { titulo: `Tarefa cancelada: ${x.t.titulo}`, texto: `Motivo: ${m}`, link: linkTarefa('avulsa', x.t.id), email: false });
  await auditar('tarefa', x.t.id, 'CANCELAR', { situacao: x.t.situacao }, { situacao: 'CANCELADA' }, m);
  avisar('tarefa', x.t.id);
}));

// Prazo pelo calendário (arrastar): quem passou a avulsa (e o ADM) e o dono da pessoal.
rotasTarefas.post('/tarefas/avulsa/:id/prazo', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const x = await carregar(q, user, 'avulsa', id(req.params.id), true);
  if (!x.prazo) throw erro(403, 'Só quem passou a tarefa (ou o ADM) muda o prazo, e só enquanto ela está aberta.');
  const prazo = dataISO(req.body.prazo, 'Prazo', { obrigatorio: true });
  await atualizarComVersao(q, 'tarefas', x.t.id, versao(req.body.versao), { prazo });
  if (!x.t.pessoal && x.t.responsavel_id !== user.id) {
    await notificar([x.t.responsavel_id], { titulo: `Novo prazo: ${x.t.titulo}`, texto: `${user.nome} mudou o prazo para ${br(prazo)}.`, link: linkTarefa('avulsa', x.t.id), email: false });
  }
  await auditar('tarefa', x.t.id, 'PRAZO', { prazo: x.t.prazo }, { prazo });
  avisar('tarefa', x.t.id);
  return { corpo: { prazo } };
}));

// ---------------- Andamento: começar e concluir ----------------
rotasTarefas.post('/tarefas/:tipo/:id/andamento', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const tipo = tipoDe(req);
  const x = await carregar(q, user, tipo, id(req.params.id), true);
  const { t } = x;
  if (!x.anda) throw erro(403, tipo === 'eng' && x.c.ativo === false ? `O projeto ${x.c.nome} está desativado.` : 'Só quem recebeu a tarefa (ou quem confere) atualiza o andamento.');
  const acao = ['comecar', 'concluir'].includes(req.body.acao) ? req.body.acao : null;
  if (!acao) throw erro(400, 'Escolha começar ou concluir.');
  if (acao === 'comecar' && t.situacao !== 'A_FAZER') throw erro(400, 'A tarefa já começou.');
  if (acao === 'concluir' && t.situacao === 'FEITO') throw erro(400, 'A tarefa já está concluída.');
  const comentario = textoLongo(req.body.comentario, 'Comentário', { max: 2000 });
  const situacao = acao === 'comecar' ? 'FAZENDO' : 'FEITO';
  const campos = {
    situacao,
    ...(tipo === 'eng' ? { progresso: situacao === 'FEITO' ? 100 : Math.max(t.progresso, 0) } : {}),
    ...camposConferencia(t, situacao, { porResponsavel: x.responsavel, usuarioId: user.id }),
  };
  await atualizarComVersao(q, tipo === 'eng' ? 'eng_tarefas' : 'tarefas', t.id, versao(req.body.versao), campos);
  if (tipo === 'eng') await recalcular(q, t.centro_id);
  if (acao === 'concluir' && t.pessoal) {
    // Pessoal: sem conversa; o comentário vira anotação.
    if (comentario) await q.query('insert into tarefa_anotacoes (tarefa_id, usuario_id, texto) values ($1, $2, $3)', [t.id, user.id, comentario]);
  } else if (acao === 'concluir') {
    await gravarMensagem(q, tipo, t.id, user.id, comentario ? `Concluí a tarefa. ${comentario}` : 'Concluí a tarefa.');
    if (campos.conferencia === 'PENDENTE') {
      await avisarConclusao(q, notificar, { ids: x.conferentes.filter((u) => u !== user.id), tipo, id: t.id, nome: x.nome, pessoa: user.nome, contexto: x.contexto });
    }
  } else if (comentario) {
    await gravarMensagem(q, tipo, t.id, user.id, comentario);
  }
  await auditar(tipo === 'eng' ? 'eng_tarefa' : 'tarefa', t.id, acao === 'comecar' ? 'COMECAR' : 'CONCLUIR', { situacao: t.situacao }, campos);
  avisar('tarefa', t.id);
  if (tipo === 'eng') avisar('cronograma', t.centro_id);
  return { corpo: { situacao, conferencia: campos.conferencia ?? t.conferencia } };
}));

// ---------------- Conferência ----------------
rotasTarefas.post('/tarefas/:tipo/:id/conferir', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const tipo = tipoDe(req);
  const x = await carregar(q, user, tipo, id(req.params.id), true);
  const { t } = x;
  if (!x.confere) throw erro(403, 'Quem confere é quem passou a tarefa (no cronograma, o Gerente do projeto). Ninguém confere a própria tarefa.');
  if (t.conferencia !== 'PENDENTE') throw erro(400, 'Esta tarefa não está esperando conferência. A tela foi atualizada.');
  const aprovar = bool(req.body.aprovar);
  const m = texto(req.body.motivo, 'O que falta', { max: 1000, obrigatorio: !aprovar });
  const campos = aprovar
    ? { conferencia: 'CONFERIDA', conferida_por: user.id, conferida_em: new Date() }
    : { conferencia: 'DEVOLVIDA', situacao: 'FAZENDO', concluida_em: null, conferida_por: user.id, conferida_em: new Date(),
      ...(tipo === 'eng' ? { progresso: 90 } : { motivo: m }) };
  await atualizarComVersao(q, tipo === 'eng' ? 'eng_tarefas' : 'tarefas', t.id, versao(req.body.versao), campos);
  if (tipo === 'eng' && !aprovar) await recalcular(q, t.centro_id);
  await gravarMensagem(q, tipo, t.id, user.id, aprovar ? `Conferi: a tarefa está certa.${m ? ` ${m}` : ''}` : `Devolvi a tarefa: ${m}`);
  await notificar([t.responsavel_id], {
    titulo: aprovar ? `Tarefa conferida: ${x.nome}` : `Tarefa devolvida: ${x.nome}`,
    texto: aprovar ? `${user.nome} conferiu.` : `${user.nome}: ${m}`, link: linkTarefa(tipo, t.id),
  });
  await auditar(tipo === 'eng' ? 'eng_tarefa' : 'tarefa', t.id, aprovar ? 'CONFERIR' : 'DEVOLVER', { conferencia: t.conferencia }, { conferencia: campos.conferencia }, m);
  avisar('tarefa', t.id);
  if (tipo === 'eng') avisar('cronograma', t.centro_id);
  return { corpo: { conferencia: campos.conferencia } };
}));

// ---------------- Anotações (só quem recebeu escreve; quem confere também lê) ----------------
rotasTarefas.post('/tarefas/:tipo/:id/anotacoes', mutacao(async ({ q, user, avisar }, req) => {
  const tipo = tipoDe(req);
  const x = await carregar(q, user, tipo, id(req.params.id));
  if (!x.responsavel) throw erro(403, 'As anotações são de quem recebeu a tarefa. Para falar com a pessoa, use a conversa.');
  const txt = textoLongo(req.body.texto, 'Anotação', { max: 4000, obrigatorio: true });
  const coluna = tipo === 'eng' ? 'eng_tarefa_id' : 'tarefa_id';
  const a = (await q.query(`insert into tarefa_anotacoes (${coluna}, usuario_id, texto) values ($1, $2, $3) returning id`, [x.t.id, user.id, txt])).rows[0];
  avisar('tarefa', x.t.id);
  return { status: 201, corpo: { id: a.id } };
}));

rotasTarefas.delete('/tarefas/anotacoes/:id', mutacao(async ({ q, user, avisar }, req) => {
  const a = (await q.query('select * from tarefa_anotacoes where id = $1', [id(req.params.id)])).rows[0];
  if (!a) throw erro(404, 'Anotação não encontrada.');
  if (a.usuario_id !== user.id) throw erro(403, 'Só quem escreveu apaga a anotação.');
  await q.query('delete from tarefa_anotacoes where id = $1', [a.id]);
  avisar('tarefa', a.eng_tarefa_id || a.tarefa_id);
}));

// ---------------- Conversa ----------------
rotasTarefas.post('/tarefas/:tipo/:id/mensagens', mutacao(async ({ q, user, avisar, notificar }, req) => {
  const tipo = tipoDe(req);
  const x = await carregar(q, user, tipo, id(req.params.id));
  if (!x.conversa) throw erro(400, x.t.pessoal ? 'Tarefa pessoal não tem conversa: use as anotações.' : 'A tarefa foi cancelada: a conversa ficou só para consulta.');
  const txt = textoLongo(req.body.texto, 'Mensagem', { max: 4000, obrigatorio: true });
  await gravarMensagem(q, tipo, x.t.id, user.id, txt);
  // Quem recebeu escreve: avisa quem confere. Os outros escrevem: avisa quem recebeu.
  const alvo = x.responsavel ? x.conferentes : [x.t.responsavel_id];
  await notificar(alvo.filter((u) => u && u !== user.id), {
    titulo: `${user.nome} na tarefa ${x.nome}`, texto: txt.slice(0, 200), link: linkTarefa(tipo, x.t.id), email: false,
  });
  avisar('tarefa', x.t.id);
  if (tipo === 'eng') avisar('cronograma', x.t.centro_id);
  return { status: 201 };
}));

// ---------------- Checklist (15/12/2026) ----------------
// Quem recebeu, quem passou ou confere (no cronograma, quem edita) marca, inclui, tira e reordena os itens.
const COLUNA = { eng: 'eng_tarefa_id', avulsa: 'tarefa_id' };

async function itemOu404(q, user, itemId) {
  const i = (await q.query('select * from tarefa_itens where id = $1', [itemId])).rows[0];
  if (!i) throw erro(404, 'Item não encontrado.');
  const tipo = i.eng_tarefa_id ? 'eng' : 'avulsa';
  const x = await carregar(q, user, tipo, i.eng_tarefa_id || i.tarefa_id);
  if (!x.itens) throw erro(403, 'Só quem está com a tarefa ou quem a passou mexe no checklist.');
  return { i, tipo, x };
}

rotasTarefas.post('/tarefas/:tipo/:id/itens', mutacao(async ({ q, user, avisar }, req) => {
  const tipo = tipoDe(req);
  const x = await carregar(q, user, tipo, id(req.params.id));
  if (!x.itens) throw erro(403, 'Só quem está com a tarefa ou quem a passou mexe no checklist.');
  const txt = texto(req.body.texto, 'Item', { max: 300, obrigatorio: true });
  const coluna = COLUNA[tipo];
  const n = (await q.query(`select count(*)::int as n, coalesce(max(ordem), 0) as m from tarefa_itens where ${coluna} = $1`, [x.t.id])).rows[0];
  if (n.n >= 100) throw erro(400, 'O checklist já tem 100 itens.');
  const r = (await q.query(`insert into tarefa_itens (${coluna}, texto, ordem, criado_por) values ($1, $2, $3, $4) returning id`, [x.t.id, txt, n.m + 1, user.id])).rows[0];
  avisar('tarefa', x.t.id);
  return { status: 201, corpo: { id: r.id } };
}));

rotasTarefas.put('/tarefas/itens/:id', mutacao(async ({ q, user, avisar }, req) => {
  const { i, x } = await itemOu404(q, user, id(req.params.id));
  const campos = {};
  if (req.body.texto !== undefined) campos.texto = texto(req.body.texto, 'Item', { max: 300, obrigatorio: true });
  if (req.body.feito !== undefined) {
    campos.feito = bool(req.body.feito);
    campos.feito_por = campos.feito ? user.id : null;
    campos.feito_em = campos.feito ? new Date() : null;
  }
  const chaves = Object.keys(campos);
  if (!chaves.length) return { corpo: { id: i.id } };
  await q.query(`update tarefa_itens set ${chaves.map((k, n) => `${k} = $${n + 2}`).join(', ')} where id = $1`, [i.id, ...chaves.map((k) => campos[k])]);
  avisar('tarefa', x.t.id);
  return { corpo: { id: i.id } };
}));

rotasTarefas.delete('/tarefas/itens/:id', mutacao(async ({ q, user, avisar }, req) => {
  const { i, x } = await itemOu404(q, user, id(req.params.id));
  await q.query('delete from tarefa_itens where id = $1', [i.id]);
  avisar('tarefa', x.t.id);
}));

rotasTarefas.put('/tarefas/:tipo/:id/itens/ordem', mutacao(async ({ q, user, avisar }, req) => {
  const tipo = tipoDe(req);
  const x = await carregar(q, user, tipo, id(req.params.id));
  if (!x.itens) throw erro(403, 'Só quem está com a tarefa ou quem a passou mexe no checklist.');
  const ids = (Array.isArray(req.body.ids) ? req.body.ids : []).map(Number).filter(Number.isInteger);
  const atuais = (await q.query(`select id from tarefa_itens where ${COLUNA[tipo]} = $1`, [x.t.id])).rows.map((r) => r.id);
  if (ids.length !== atuais.length || !atuais.every((a) => ids.includes(a))) throw erro(400, 'O checklist mudou. A tela foi atualizada.');
  for (const [n, item] of ids.entries()) await q.query('update tarefa_itens set ordem = $2 where id = $1', [item, n + 1]);
  avisar('tarefa', x.t.id);
}));
