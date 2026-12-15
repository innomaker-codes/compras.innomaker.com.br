// Engenharia (docs/engenharia.md): cronograma e tarefas de cada projeto, MS Project, horas (HH),
// aprovação das horas e o calendário de feriados (ADM › Feriados).
//  - Vê o cronograma: a área Engenharia, o grupo do projeto, o Gerente, o Diretor, o substituto e o ADM.
//  - Edita (tarefas, ligações, dias de trabalho, linha de base, MS Project): Gerente, Diretor, Engenharia e ADM.
//  - O responsável pela tarefa atualiza o andamento, comenta e liga compras.
//  - Horas: cada pessoa lança as próprias; quem aprova é o Gerente do projeto (sobe um nível: Diretor, ADM).
import { Router } from 'express';
import { obterBanco } from '../db/index.js';
import { mutacao, atualizarComVersao } from '../lib/mutacao.js';
import {
  erro, texto, textoLongo, inteiro, id, idOpcional, bool, decimal, dataISO, opcao, versao, hojeISO, listaIds,
} from '../lib/http.js';
import { exigir } from '../lib/auth.js';
import { veNumeros } from '../lib/regras.js';
import {
  veCronograma, editaCronograma, atualizaTarefa, exigirVerCronograma, exigirEditarCronograma, projetoEng, configProjeto,
  garantirConfig, situacaoPeloProgresso, recalcular, recalcularTodos, carregarCronograma, atrasada, avisoCompra, simularAusencia,
  COMPRAS_DA_TAREFA_SQL, SITUACOES_TAREFA, DIAS_PADRAO,
} from '../lib/engenharia.js';
import { DECIDE_HORAS_SQL, aprovadorHoras, CUSTO_HORA_SQL } from '../lib/engenharia-hh.js';
import { exportarMspdi, importarMspdi } from '../lib/msproject.js';
import { ausenciasDoProjeto, diasDoPedido, decideAusencia } from '../lib/ausencias.js';
import { camposConferencia, conferentesEng, avisarConclusao, linkTarefa as linkNaAba } from '../lib/tarefas.js';
import { feriadosEmDia, semearFeriados } from '../lib/feriados.js';
import { TEM_VOUCHER_SQL } from '../lib/voucher.js';

export const rotasEngenharia = Router();

const ABRANGENCIAS = ['NACIONAL', 'ESTADUAL', 'MUNICIPAL', 'EMPRESA'];
const linkTarefa = (centroId, tarefaId) => `cronograma?id=${centroId}&tarefa=${tarefaId}`;

// Datas como texto AAAA-MM-DD (o banco devolveria Date, que muda de dia conforme o fuso).
const TAREFA_SQL = `select id, centro_id, pai_id, ordem, nome, descricao, duracao, marco, inicio_fixo::text as inicio_fixo,
  prazo::text as prazo, progresso, situacao, responsavel_id, horas_previstas, inicio::text as inicio, fim::text as fim, folga,
  critica, resumo, base_inicio::text as base_inicio, base_fim::text as base_fim, base_duracao, ms_uid, criado_por, criado_em,
  atualizado_em, conferencia, versao from eng_tarefas where id = $1`;
async function tarefaOu404(q, tarefaId, travar = false) {
  const t = (await q.query(`${TAREFA_SQL} ${travar ? 'for update' : ''}`, [tarefaId])).rows[0];
  if (!t) throw erro(404, 'Tarefa não encontrada.');
  return t;
}

// Campos da tarefa que o Gerente, o Diretor e a Engenharia preenchem.
function lerTarefa(b) {
  const marco = bool(b.marco);
  return {
    nome: texto(b.nome, 'Nome da tarefa', { max: 200, obrigatorio: true }),
    descricao: textoLongo(b.descricao, 'Descrição', { max: 4000 }),
    duracao: marco ? 0 : inteiro(b.duracao ?? 1, 'Duração (dias de trabalho)', { min: 0, max: 3650 }),
    marco,
    inicio_fixo: dataISO(b.inicio_fixo, 'Não começar antes de', { obrigatorio: false }),
    prazo: dataISO(b.prazo, 'Prazo', { obrigatorio: false }),
    responsavel_id: idOpcional(b.responsavel_id, 'Responsável'),
    horas_previstas: decimal(b.horas_previstas, 'Horas previstas', { obrigatorio: false, max: 99999 }),
    pai_id: idOpcional(b.pai_id, 'Fase'),
  };
}

// Andamento (situação e %), que o responsável também atualiza. A situação acompanha o progresso.
// Mudar a situação manda (Feito = 100%, A fazer = 0%); sem mudar a situação, ela segue o progresso.
export function lerAndamento(b, t) {
  const pInf = b.progresso === undefined || b.progresso === '' ? null : inteiro(b.progresso, 'Progresso (%)', { min: 0, max: 100 });
  const sInf = b.situacao === undefined || b.situacao === '' ? null : opcao(b.situacao, SITUACOES_TAREFA, 'Situação');
  let progresso = pInf ?? t.progresso;
  let situacao = sInf && sInf !== t.situacao ? sInf : null;
  if (situacao === 'FEITO') progresso = 100;
  else if (situacao === 'A_FAZER') progresso = 0;
  else if (situacao === 'FAZENDO' && progresso >= 100) progresso = 90;
  if (!situacao) situacao = situacaoPeloProgresso(progresso, t.situacao);
  return { progresso, situacao };
}

async function conferirPessoa(q, usuarioId) {
  if (!usuarioId) return;
  const u = (await q.query('select id, ativo from usuarios where id = $1', [usuarioId])).rows[0];
  if (!u || !u.ativo) throw erro(400, 'Escolha um responsável ativo.');
}
async function conferirFase(q, centroId, paiId, tarefaId = null) {
  if (!paiId) return;
  if (paiId === tarefaId) throw erro(400, 'Uma tarefa não pode ficar dentro dela mesma.');
  const p = (await q.query('select centro_id from eng_tarefas where id = $1', [paiId])).rows[0];
  if (!p || p.centro_id !== centroId) throw erro(400, 'A fase escolhida não é deste projeto.');
}

// Avisos da tarefa vão para a aba Tarefas de quem recebeu (lá tem anotações, conversa e conclusão).
async function avisarResponsavel(notificar, c, t, user, titulo) {
  if (t.responsavel_id && t.responsavel_id !== user.id) {
    await notificar([t.responsavel_id], { titulo, texto: `Projeto ${c.nome}.`, link: linkNaAba('eng', t.id) });
  }
}

// ---------------- Projetos ----------------

// Cronogramas: os projetos que a pessoa vê, com o resumo do andamento. Os departamentos com voucher entram
// como projeto (15/12/2026): Gerente, Diretor, substituto, a equipe, a Engenharia e o ADM.
rotasEngenharia.get('/eng/projetos', async (req, res) => {
  const db = await obterBanco();
  const centros = (await db.query(
    `select c.*, g.nome as gerente_nome, d.nome as diretor_nome, (c.tipo <> 'PROJETO') as departamento_voucher
       from centros_custo c left join usuarios g on g.id = c.gerente_id left join usuarios d on d.id = c.diretor_id
      where c.tipo = 'PROJETO' or (c.departamento and ${TEM_VOUCHER_SQL('c.id')}) order by c.ativo desc, c.nome`,
  )).rows.filter((c) => veCronograma(req.user, c));
  const resumo = new Map((await db.query(
    `select centro_id, count(*) filter (where not resumo)::int as tarefas,
            count(*) filter (where not resumo and situacao = 'FEITO')::int as feitas,
            count(*) filter (where not resumo and situacao <> 'FEITO' and fim < $2)::int as atrasadas,
            min(inicio)::text as inicio, max(fim)::text as fim, max(base_fim)::text as base_fim,
            round(sum(case when not resumo then progresso * greatest(duracao, 1) end)::numeric
              / nullif(sum(case when not resumo then greatest(duracao, 1) end), 0))::int as progresso
       from eng_tarefas where centro_id = any($1) group by centro_id`, [centros.map((c) => c.id), hojeISO()],
  )).rows.map((r) => [r.centro_id, r]));
  res.json(centros.map((c) => ({
    id: c.id, nome: c.nome, codigo: c.codigo, ativo: c.ativo, gerente_nome: c.gerente_nome, diretor_nome: c.diretor_nome,
    departamento_voucher: c.departamento_voucher, edita: editaCronograma(req.user, c),
    ...(resumo.get(c.id) || { tarefas: 0, feitas: 0, atrasadas: 0, inicio: null, fim: null, base_fim: null, progresso: 0 }),
  })));
});

rotasEngenharia.get('/eng/projetos/:id', async (req, res) => {
  const db = await obterBanco();
  const c = await projetoEng(db, id(req.params.id));
  exigirVerCronograma(req.user, c);
  res.json(await carregarCronograma(db, req.user, c));
});

// Dias de trabalho e início do projeto. Os feriados vêm do calendário (ADM › Feriados).
rotasEngenharia.put('/eng/projetos/:id/config', mutacao(async ({ q, user, auditar, avisar }, req) => {
  const c = await projetoEng(q, id(req.params.id));
  exigirEditarCronograma(user, c);
  const inicio = dataISO(req.body.inicio, 'Início do projeto');
  const dias = [...new Set((Array.isArray(req.body.dias_semana) ? req.body.dias_semana : []).map(Number))]
    .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort((a, b) => a - b);
  if (!dias.length) throw erro(400, 'Escolha pelo menos um dia de trabalho na semana.');
  const antes = await configProjeto(q, c.id);
  await feriadosEmDia(q);
  await q.query(
    `insert into eng_projetos (centro_id, inicio, dias_semana) values ($1, $2, $3)
     on conflict (centro_id) do update set inicio = $2, dias_semana = $3, atualizado_em = now(), versao = eng_projetos.versao + 1`,
    [c.id, inicio, dias],
  );
  await recalcular(q, c.id);
  await auditar('cronograma', c.id, 'CONFIGURAR', { inicio: antes.inicio, dias_semana: antes.dias_semana }, { inicio, dias_semana: dias });
  avisar('cronograma', c.id);
}));

// Linha de base: guarda as datas de hoje para comparar depois (planejado x atual).
rotasEngenharia.post('/eng/projetos/:id/linha-base', mutacao(async ({ q, user, auditar, avisar }, req) => {
  const c = await projetoEng(q, id(req.params.id));
  exigirEditarCronograma(user, c);
  const r = await q.query('update eng_tarefas set base_inicio = inicio, base_fim = fim, base_duracao = duracao where centro_id = $1', [c.id]);
  if (!r.rowCount) throw erro(400, 'O cronograma ainda não tem tarefas.');
  await garantirConfig(q, c.id);
  await q.query('update eng_projetos set linha_base_em = now(), linha_base_por = $2 where centro_id = $1', [c.id, user.id]);
  await auditar('cronograma', c.id, 'LINHA_BASE', null, { tarefas: r.rowCount });
  avisar('cronograma', c.id);
}));

// ---------------- Ausências da equipe (decisões de 09/12/2026) ----------------
// Férias, folga e atestado de dia inteiro, aprovados no RH, de quem tem tarefa aberta no projeto. O
// sistema mostra as novas datas; elas só mudam quando o Gerente aprova (o Diretor, se o ausente for o
// Gerente; o ADM sempre). "Manter as datas" deixa a ausência só como aviso. Dá para mudar de ideia.
rotasEngenharia.get('/eng/projetos/:id/ausencias', async (req, res) => {
  const db = await obterBanco();
  const c = await projetoEng(db, id(req.params.id));
  exigirVerCronograma(req.user, c);
  if (!editaCronograma(req.user, c) && !decideAusencia(req.user, c, null)) throw erro(403, 'As ausências da equipe ficam para o Gerente, o Diretor e a Engenharia.');
  const lista = await ausenciasDoProjeto(db, c.id);
  for (const a of lista) {
    a.decide = decideAusencia(req.user, c, a.usuario_id) && c.ativo !== false;
    // Pendente ou mantida: o que mudaria. Aplicada: o que volta se desfizer (já está nas datas).
    a.mudancas = a.estado === 'APLICADA' ? [] : await simularAusencia(db, c.id, { usuario_id: a.usuario_id, dias: a.dias });
  }
  res.json(lista);
});

rotasEngenharia.post('/eng/projetos/:id/ausencias/:pedido', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const c = await projetoEng(q, id(req.params.id));
  exigirVerCronograma(user, c);
  if (c.ativo === false) throw erro(400, `O projeto ${c.nome} está desativado: o cronograma fica só para consulta.`);
  const p = await diasDoPedido(q, id(req.params.pedido, 'Ausência'));
  if (!p || !p.dias.length) throw erro(404, 'Esta ausência não existe mais ou não é de dia inteiro (pode ter sido cancelada no RH).');
  if (p.usuario_id === user.id && !user.adm) throw erro(403, 'Você não decide sobre a sua própria ausência: o Diretor do projeto ou o ADM decide.');
  if (!decideAusencia(user, c, p.usuario_id)) throw erro(403, 'Quem decide é o Gerente do projeto (ou o Diretor, se o ausente for o Gerente).');
  const aplicar = bool(req.body.aplicar);
  const motivoTxt = texto(req.body.motivo, 'Motivo', { max: 300 });
  const antes = (await q.query('select estado from eng_ausencias where centro_id = $1 and pedido_id = $2', [c.id, p.pedido_id])).rows[0];
  const mudancas = aplicar ? await simularAusencia(q, c.id, { usuario_id: p.usuario_id, dias: p.dias }) : [];
  await q.query(
    `insert into eng_ausencias (centro_id, pedido_id, estado, motivo, decidido_por) values ($1, $2, $3, $4, $5)
     on conflict (centro_id, pedido_id) do update set estado = $3, motivo = $4, decidido_por = $5, decidido_em = now()`,
    [c.id, p.pedido_id, aplicar ? 'APLICADA' : 'IGNORADA', motivoTxt, user.id],
  );
  await recalcular(q, c.id);
  const periodo = `${p.inicio.split('-').reverse().join('/')}${p.fim !== p.inicio ? ` a ${p.fim.split('-').reverse().join('/')}` : ''}`;
  await auditar('cronograma', c.id, aplicar ? 'AUSENCIA_APLICADA' : 'AUSENCIA_MANTIDA', antes ? { estado: antes.estado } : null,
    { pessoa: p.nome, periodo, tarefas: mudancas.map((m) => `${m.nome}: ${m.fim_antes} → ${m.fim}`) }, motivoTxt);
  if (aplicar && mudancas.length && p.usuario_id !== user.id) {
    await notificar([p.usuario_id], {
      titulo: `Datas das suas tarefas em ${c.nome} ajustadas pela sua ausência`,
      texto: `${periodo}: ${mudancas.map((m) => m.nome).join(', ')}.`, link: `cronograma?id=${c.id}`, email: false,
    });
  }
  avisar('cronograma', c.id);
  return { corpo: { estado: aplicar ? 'APLICADA' : 'IGNORADA', mudancas } };
}));

// Ordem e fases: a tela manda a lista inteira, na ordem em que aparece, com a fase de cada tarefa.
rotasEngenharia.put('/eng/projetos/:id/ordem', mutacao(async ({ q, user, auditar, avisar }, req) => {
  const c = await projetoEng(q, id(req.params.id));
  exigirEditarCronograma(user, c);
  const lista = Array.isArray(req.body.tarefas) ? req.body.tarefas : [];
  const atuais = (await q.query('select id from eng_tarefas where centro_id = $1', [c.id])).rows.map((t) => t.id);
  const ids = lista.map((t) => id(t.id, 'Tarefa'));
  if (ids.length !== atuais.length || new Set(ids).size !== ids.length || ids.some((x) => !atuais.includes(x))) {
    throw erro(409, 'O cronograma mudou enquanto você mexia. A tela foi atualizada; repita.');
  }
  for (const [i, t] of lista.entries()) {
    const pai = idOpcional(t.pai_id, 'Fase');
    if (pai && !atuais.includes(pai)) throw erro(400, 'A fase escolhida não é deste projeto.');
    await q.query('update eng_tarefas set ordem = $2, pai_id = $3 where id = $1', [ids[i], i + 1, pai]);
  }
  await recalcular(q, c.id);
  await auditar('cronograma', c.id, 'ORDEM', null, { tarefas: ids.length });
  avisar('cronograma', c.id);
}));

// ---------------- Tarefas ----------------

rotasEngenharia.post('/eng/projetos/:id/tarefas', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const c = await projetoEng(q, id(req.params.id));
  exigirEditarCronograma(user, c);
  const d = lerTarefa(req.body);
  await conferirPessoa(q, d.responsavel_id);
  await conferirFase(q, c.id, d.pai_id);
  await feriadosEmDia(q);
  await garantirConfig(q, c.id);
  const aposId = idOpcional(req.body.apos_id, 'Depois de');
  let ordem;
  if (aposId) {
    const apos = (await q.query('select ordem from eng_tarefas where id = $1 and centro_id = $2', [aposId, c.id])).rows[0];
    if (!apos) throw erro(400, 'A tarefa de referência não é deste projeto.');
    await q.query('update eng_tarefas set ordem = ordem + 1 where centro_id = $1 and ordem > $2', [c.id, apos.ordem]);
    ordem = apos.ordem + 1;
  } else {
    ordem = Number((await q.query('select coalesce(max(ordem), 0) + 1 as n from eng_tarefas where centro_id = $1', [c.id])).rows[0].n);
  }
  const t = (await q.query(
    `insert into eng_tarefas (centro_id, pai_id, ordem, nome, descricao, duracao, marco, inicio_fixo, prazo, responsavel_id, horas_previstas, criado_por)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) returning *`,
    [c.id, d.pai_id, ordem, d.nome, d.descricao, d.duracao, d.marco, d.inicio_fixo, d.prazo, d.responsavel_id, d.horas_previstas, user.id],
  )).rows[0];
  await recalcular(q, c.id);
  await avisarResponsavel(notificar, c, t, user, `Nova tarefa para você: ${t.nome}`);
  await auditar('eng_tarefa', t.id, 'CRIAR', null, d);
  avisar('cronograma', c.id);
  return { status: 201, corpo: { id: t.id } };
}));

rotasEngenharia.get('/eng/tarefas/:id', async (req, res) => {
  const db = await obterBanco();
  const t = await tarefaOu404(db, id(req.params.id));
  const c = await projetoEng(db, t.centro_id);
  exigirVerCronograma(req.user, c);
  const ve = veNumeros(req.user, c);
  const resp = t.responsavel_id ? (await db.query('select nome from usuarios where id = $1', [t.responsavel_id])).rows[0] : null;
  const comentarios = (await db.query(
    `select x.id, x.texto, x.criado_em, u.nome as autor from eng_comentarios x join usuarios u on u.id = x.usuario_id
      where x.tarefa_id = $1 order by x.id`, [t.id],
  )).rows;
  const compras = (await db.query(`${COMPRAS_DA_TAREFA_SQL} where tc.tarefa_id = $1 order by tc.criado_em`, [t.id])).rows
    .map((x) => ({ ...x, aviso: avisoCompra(t, x) }));
  const horas = (await db.query(
    `select h.id, h.data::text as data, h.horas, h.descricao, h.estado, h.motivo, u.nome as pessoa, h.usuario_id
            ${ve ? `, ${CUSTO_HORA_SQL} as custo` : ''}
       from eng_horas h join usuarios u on u.id = h.usuario_id where h.tarefa_id = $1 order by h.data desc, h.id desc`, [t.id],
  )).rows;
  const ligacoes = (await db.query(
    `select d.id, d.tipo, d.defasagem, d.tarefa_id, d.predecessora_id, a.nome as tarefa_nome, b.nome as predecessora_nome
       from eng_dependencias d join eng_tarefas a on a.id = d.tarefa_id join eng_tarefas b on b.id = d.predecessora_id
      where d.tarefa_id = $1 or d.predecessora_id = $1 order by d.id`, [t.id],
  )).rows;
  res.json({
    tarefa: { ...t, responsavel_nome: resp?.nome || null, atrasada: atrasada(t) },
    projeto: { id: c.id, nome: c.nome, codigo: c.codigo, ativo: c.ativo },
    comentarios, compras, horas,
    predecessoras: ligacoes.filter((l) => l.tarefa_id === t.id),
    sucessoras: ligacoes.filter((l) => l.predecessora_id === t.id),
    papeis: { edita: editaCronograma(req.user, c), atualiza: atualizaTarefa(req.user, c, t), ve_custo: ve, usuario_id: req.user.id },
  });
});

// Tudo da tarefa: Gerente, Diretor, Engenharia e ADM.
rotasEngenharia.put('/eng/tarefas/:id', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const t = await tarefaOu404(q, id(req.params.id), true);
  const c = await projetoEng(q, t.centro_id);
  exigirEditarCronograma(user, c);
  const d = lerTarefa(req.body);
  await conferirPessoa(q, d.responsavel_id);
  await conferirFase(q, c.id, d.pai_id, t.id);
  const andamento = t.resumo ? {} : lerAndamento(req.body, t);
  const campos = { ...d, ...andamento, ...(andamento.situacao ? camposConferencia(t, andamento.situacao, { porResponsavel: t.responsavel_id === user.id, usuarioId: user.id }) : {}) };
  const novo = await atualizarComVersao(q, 'eng_tarefas', t.id, versao(req.body.versao), campos);
  await recalcular(q, c.id);
  if (campos.conferencia === 'PENDENTE') {
    await avisarConclusao(q, notificar, { ids: conferentesEng(c, novo).filter((u) => u !== user.id), tipo: 'eng', id: t.id, nome: novo.nome, pessoa: user.nome, contexto: `Projeto ${c.nome}` });
  }
  if (novo.responsavel_id !== t.responsavel_id) await avisarResponsavel(notificar, c, novo, user, `Nova tarefa para você: ${novo.nome}`);
  await auditar('eng_tarefa', t.id, 'ALTERAR', t, novo);
  avisar('cronograma', c.id);
  return { corpo: { id: t.id } };
}));

// Andamento (situação e %): também o responsável pela tarefa (quadro e aba Tarefas).
rotasEngenharia.put('/eng/tarefas/:id/andamento', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const t = await tarefaOu404(q, id(req.params.id), true);
  const c = await projetoEng(q, t.centro_id);
  exigirVerCronograma(user, c);
  if (!atualizaTarefa(user, c, t)) {
    throw erro(403, c.ativo === false
      ? `O projeto ${c.nome} está desativado: o cronograma fica só para consulta.`
      : 'Só o responsável pela tarefa, o Gerente, o Diretor e a Engenharia atualizam esta tarefa.');
  }
  if (t.resumo) throw erro(400, 'O andamento da fase sai das tarefas que estão dentro dela.');
  const andamento = lerAndamento(req.body, t);
  // Feito pelo responsável: espera a conferência do Gerente (aba Tarefas).
  const campos = { ...andamento, ...camposConferencia(t, andamento.situacao, { porResponsavel: t.responsavel_id === user.id, usuarioId: user.id }) };
  await atualizarComVersao(q, 'eng_tarefas', t.id, versao(req.body.versao), campos);
  await recalcular(q, c.id);
  if (campos.conferencia === 'PENDENTE') {
    await avisarConclusao(q, notificar, { ids: conferentesEng(c, t).filter((u) => u !== user.id), tipo: 'eng', id: t.id, nome: t.nome, pessoa: user.nome, contexto: `Projeto ${c.nome}` });
  }
  await auditar('eng_tarefa', t.id, 'ANDAMENTO', { situacao: t.situacao, progresso: t.progresso }, andamento);
  avisar('cronograma', c.id);
  return { corpo: { id: t.id, ...andamento, conferencia: campos.conferencia ?? t.conferencia } };
}));

// Excluir: só tarefa sem horas lançadas e sem tarefas dentro (as horas são custo do projeto).
rotasEngenharia.delete('/eng/tarefas/:id', mutacao(async ({ q, user, auditar, avisar }, req) => {
  const t = await tarefaOu404(q, id(req.params.id), true);
  const c = await projetoEng(q, t.centro_id);
  exigirEditarCronograma(user, c);
  if ((await q.query('select 1 from eng_tarefas where pai_id = $1 limit 1', [t.id])).rows.length) {
    throw erro(400, 'Esta fase tem tarefas dentro. Tire ou exclua essas tarefas antes.');
  }
  if ((await q.query('select 1 from eng_horas where tarefa_id = $1 limit 1', [t.id])).rows.length) {
    throw erro(400, 'Esta tarefa tem horas lançadas e não pode ser excluída. Marque como Feito.');
  }
  await q.query('delete from eng_tarefas where id = $1', [t.id]);
  await recalcular(q, c.id);
  await auditar('eng_tarefa', t.id, 'EXCLUIR', t, null);
  avisar('cronograma', c.id);
}));

// ---------------- Ligações ----------------

rotasEngenharia.post('/eng/projetos/:id/dependencias', mutacao(async ({ q, user, auditar, avisar }, req) => {
  const c = await projetoEng(q, id(req.params.id));
  exigirEditarCronograma(user, c);
  const tarefaId = id(req.body.tarefa_id, 'Tarefa');
  const predId = id(req.body.predecessora_id, 'Depende de');
  if (tarefaId === predId) throw erro(400, 'Uma tarefa não pode depender dela mesma.');
  const tipo = opcao(req.body.tipo || 'FS', ['FS', 'SS', 'FF', 'SF'], 'Tipo de ligação');
  const defasagem = inteiro(req.body.defasagem ?? 0, 'Defasagem (dias de trabalho)', { min: -365, max: 365 });
  const ok = (await q.query('select count(*)::int as n from eng_tarefas where centro_id = $1 and id = any($2)', [c.id, [tarefaId, predId]])).rows[0].n;
  if (ok !== 2) throw erro(400, 'As duas tarefas precisam ser deste projeto.');
  const d = (await q.query(
    `insert into eng_dependencias (centro_id, tarefa_id, predecessora_id, tipo, defasagem) values ($1, $2, $3, $4, $5)
     on conflict (tarefa_id, predecessora_id) do update set tipo = $4, defasagem = $5 returning *`,
    [c.id, tarefaId, predId, tipo, defasagem],
  )).rows[0];
  await recalcular(q, c.id);
  await auditar('eng_dependencia', d.id, 'CRIAR', null, d);
  avisar('cronograma', c.id);
  return { status: 201, corpo: { id: d.id } };
}));

rotasEngenharia.delete('/eng/dependencias/:id', mutacao(async ({ q, user, auditar, avisar }, req) => {
  const d = (await q.query('select * from eng_dependencias where id = $1', [id(req.params.id)])).rows[0];
  if (!d) throw erro(404, 'Ligação não encontrada.');
  const c = await projetoEng(q, d.centro_id);
  exigirEditarCronograma(user, c);
  await q.query('delete from eng_dependencias where id = $1', [d.id]);
  await recalcular(q, c.id);
  await auditar('eng_dependencia', d.id, 'EXCLUIR', d, null);
  avisar('cronograma', c.id);
}));

// ---------------- Comentários e compras da tarefa ----------------

rotasEngenharia.post('/eng/tarefas/:id/comentarios', mutacao(async ({ q, user, avisar, notificar }, req) => {
  const t = await tarefaOu404(q, id(req.params.id));
  const c = await projetoEng(q, t.centro_id);
  exigirVerCronograma(user, c);
  const textoC = textoLongo(req.body.texto, 'Comentário', { max: 4000, obrigatorio: true });
  const x = (await q.query('insert into eng_comentarios (tarefa_id, usuario_id, texto) values ($1, $2, $3) returning id', [t.id, user.id, textoC])).rows[0];
  await avisarResponsavel(notificar, c, t, user, `Comentário na tarefa ${t.nome}`);
  if (t.responsavel_id === user.id) {
    await notificar(conferentesEng(c, t).filter((u) => u !== user.id), { titulo: `${user.nome} na tarefa ${t.nome}`, texto: textoC.slice(0, 200), link: linkNaAba('eng', t.id), email: false });
  }
  avisar('cronograma', c.id);
  return { status: 201, corpo: { id: x.id } };
}));

// Itens de compra do projeto que podem ser ligados a uma tarefa.
rotasEngenharia.get('/eng/projetos/:id/itens', async (req, res) => {
  const db = await obterBanco();
  const c = await projetoEng(db, id(req.params.id));
  exigirVerCronograma(req.user, c);
  res.json((await db.query(
    `select i.id, i.nome, i.estado, p.codigo as pedido_codigo from pedido_itens i join pedidos p on p.id = i.pedido_id
      where i.centro_id = $1 and not p.cancelado and i.estado not in ('RASCUNHO', 'CANCELADO', 'RECUSADO')
      order by i.id desc limit 300`, [c.id],
  )).rows);
});

rotasEngenharia.post('/eng/tarefas/:id/compras', mutacao(async ({ q, user, avisar }, req) => {
  const t = await tarefaOu404(q, id(req.params.id));
  const c = await projetoEng(q, t.centro_id);
  if (!atualizaTarefa(user, c, t)) throw erro(403, 'Só o responsável pela tarefa, o Gerente, o Diretor e a Engenharia ligam compras à tarefa.');
  const itemId = id(req.body.item_id, 'Item de compra');
  const it = (await q.query('select centro_id from pedido_itens where id = $1', [itemId])).rows[0];
  if (!it || it.centro_id !== c.id) throw erro(400, 'Escolha uma compra deste projeto.');
  await q.query('insert into eng_tarefa_compras (tarefa_id, item_id, criado_por) values ($1, $2, $3) on conflict do nothing', [t.id, itemId, user.id]);
  avisar('cronograma', c.id);
  return { status: 201 };
}));

rotasEngenharia.delete('/eng/tarefas/:id/compras/:item', mutacao(async ({ q, user, avisar }, req) => {
  const t = await tarefaOu404(q, id(req.params.id));
  const c = await projetoEng(q, t.centro_id);
  if (!atualizaTarefa(user, c, t)) throw erro(403, 'Só o responsável pela tarefa, o Gerente, o Diretor e a Engenharia mexem nas compras da tarefa.');
  await q.query('delete from eng_tarefa_compras where tarefa_id = $1 and item_id = $2', [t.id, id(req.params.item)]);
  avisar('cronograma', c.id);
}));

// ---------------- MS Project (XML) ----------------

rotasEngenharia.get('/eng/projetos/:id/msproject', async (req, res) => {
  const db = await obterBanco();
  const c = await projetoEng(db, id(req.params.id));
  exigirVerCronograma(req.user, c);
  const cron = await carregarCronograma(db, req.user, c);
  const xml = exportarMspdi({
    projeto: { nome: c.nome, inicio: cron.config.inicio, diasSemana: cron.config.dias_semana, feriados: cron.feriados },
    tarefas: cron.tarefas.map((t) => ({ ...t, notas: t.descricao })),
    dependencias: cron.dependencias,
  });
  const nome = `${c.codigo || 'projeto'}-cronograma.xml`.replace(/[^\w.-]+/g, '_');
  res.set('Content-Type', 'application/xml; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="${nome}"`);
  res.send(xml);
});

// Importa o XML do MS Project. Projeto com tarefas só é trocado com "substituir" e se nenhuma tarefa tiver horas.
rotasEngenharia.post('/eng/projetos/:id/msproject', mutacao(async ({ q, user, auditar, avisar }, req) => {
  const c = await projetoEng(q, id(req.params.id));
  exigirEditarCronograma(user, c);
  let lido;
  try {
    lido = importarMspdi(String(req.body.xml || ''));
  } catch (e) {
    throw erro(400, e.message);
  }
  const existentes = Number((await q.query('select count(*)::int as n from eng_tarefas where centro_id = $1', [c.id])).rows[0].n);
  if (existentes) {
    if (!bool(req.body.substituir)) {
      throw erro(409, `O cronograma já tem ${existentes} ${existentes === 1 ? 'tarefa' : 'tarefas'}. Marque "Substituir o cronograma" para trocar pelo arquivo.`);
    }
    if ((await q.query('select 1 from eng_horas where centro_id = $1 limit 1', [c.id])).rows.length) {
      throw erro(400, 'Este cronograma já tem horas lançadas e não pode ser substituído. Ajuste as tarefas na tela.');
    }
    await q.query('update eng_tarefas set pai_id = null where centro_id = $1', [c.id]);
    await q.query('delete from eng_tarefas where centro_id = $1', [c.id]);
  }
  const avisos = [...lido.avisos];
  await feriadosEmDia(q);
  const inicio = lido.projeto.inicio || hojeISO();
  await q.query(
    `insert into eng_projetos (centro_id, inicio, dias_semana) values ($1, $2, $3)
     on conflict (centro_id) do update set inicio = $2, dias_semana = $3, atualizado_em = now(), versao = eng_projetos.versao + 1`,
    [c.id, inicio, lido.projeto.diasSemana?.length ? lido.projeto.diasSemana : DIAS_PADRAO],
  );
  if (lido.projeto.feriados.length) {
    avisos.push(`O arquivo tem ${lido.projeto.feriados.length} folga(s) no calendário. No sistema os feriados vêm de ADM › Feriados; confira se faltou alguma.`);
  }
  const pessoas = (await q.query('select id, nome from usuarios where ativo')).rows;
  const acharPessoa = (nome) => {
    if (!nome) return null;
    const n = String(nome).trim().toLowerCase();
    const u = pessoas.find((p) => p.nome.trim().toLowerCase() === n);
    if (!u) avisos.push(`Responsável "${nome}" não encontrado no sistema: a tarefa ficou sem responsável.`);
    return u?.id || null;
  };
  const comPred = new Set(lido.dependencias.map((d) => String(d.tarefa_uid)));
  const temFilho = new Set(lido.tarefas.map((t) => String(t.pai_uid)).filter((x) => x !== 'null'));
  const porUid = new Map();
  for (const [i, t] of lido.tarefas.entries()) {
    const pai = t.pai_uid != null ? porUid.get(String(t.pai_uid)) || null : null;
    // Tarefa sem ligação começa onde estava no arquivo ("não começar antes de").
    const fixo = !comPred.has(String(t.uid)) && !temFilho.has(String(t.uid)) && t.inicio && t.inicio > inicio ? t.inicio : null;
    const novo = (await q.query(
      `insert into eng_tarefas (centro_id, pai_id, ordem, nome, descricao, duracao, marco, inicio_fixo, progresso, situacao, responsavel_id, ms_uid, criado_por)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) returning id`,
      [c.id, pai, i + 1, String(t.nome).slice(0, 200), String(t.notas || '').slice(0, 4000), t.marco ? 0 : Math.max(0, Math.round(t.duracao)),
        Boolean(t.marco), fixo, Math.round(t.progresso), situacaoPeloProgresso(Math.round(t.progresso)), acharPessoa(t.responsavel_nome),
        Number.isInteger(Number(t.uid)) ? Number(t.uid) : null, user.id],
    )).rows[0];
    porUid.set(String(t.uid), novo.id);
  }
  for (const d of lido.dependencias) {
    const a = porUid.get(String(d.tarefa_uid));
    const b = porUid.get(String(d.predecessora_uid));
    if (a && b && a !== b) {
      await q.query(
        `insert into eng_dependencias (centro_id, tarefa_id, predecessora_id, tipo, defasagem) values ($1, $2, $3, $4, $5)
         on conflict do nothing`, [c.id, a, b, d.tipo, Math.round(d.defasagem)],
      );
    }
  }
  await recalcular(q, c.id);
  await auditar('cronograma', c.id, 'IMPORTAR_MSPROJECT', existentes ? { tarefas: existentes } : null, { tarefas: lido.tarefas.length });
  avisar('cronograma', c.id);
  return { corpo: { tarefas: lido.tarefas.length, avisos } };
}));

// ---------------- Tarefas da pessoa nos cronogramas (a tela é a aba Tarefas, em src/routes/tarefas.js) ----------------

rotasEngenharia.get('/eng/minhas-tarefas', async (req, res) => {
  const db = await obterBanco();
  const r = (await db.query(
    `select t.id, t.nome, t.situacao, t.progresso, t.inicio::text as inicio, t.fim::text as fim, t.prazo::text as prazo, t.versao,
            t.centro_id, c.nome as projeto, c.codigo as projeto_codigo, c.ativo as projeto_ativo, t.marco, t.critica,
            coalesce((select sum(h.horas) from eng_horas h where h.tarefa_id = t.id and h.usuario_id = $1 and h.estado <> 'RECUSADA'), 0) as minhas_horas
       from eng_tarefas t join centros_custo c on c.id = t.centro_id
      where t.responsavel_id = $1 and not t.resumo
      order by (t.situacao = 'FEITO'), t.fim nulls last, t.id`, [req.user.id],
  )).rows;
  const hoje = hojeISO();
  res.json(r.map((t) => ({ ...t, atrasada: atrasada(t, hoje) })));
});

// ---------------- Horas (HH) ----------------

// Tarefas em que a pessoa pode lançar horas: as dos projetos ativos que ela vê (as suas primeiro).
rotasEngenharia.get('/eng/horas/tarefas', async (req, res) => {
  const db = await obterBanco();
  const centros = (await db.query(`select * from centros_custo where tipo = 'PROJETO' and ativo`)).rows.filter((c) => veCronograma(req.user, c));
  const r = (await db.query(
    `select t.id, t.nome, t.centro_id, c.nome as projeto, c.codigo as projeto_codigo, (t.responsavel_id = $2) as minha
       from eng_tarefas t join centros_custo c on c.id = t.centro_id
      where t.centro_id = any($1) and not t.resumo and t.situacao <> 'FEITO'
      order by (t.responsavel_id = $2) desc, c.nome, t.ordem`, [centros.map((c) => c.id), req.user.id],
  )).rows;
  res.json(r);
});

rotasEngenharia.get('/eng/horas', async (req, res) => {
  const db = await obterBanco();
  const mes = /^\d{4}-\d{2}$/.test(String(req.query.mes || '')) ? req.query.mes : hojeISO().slice(0, 7);
  const r = (await db.query(
    `select h.id, h.data::text as data, h.horas, h.descricao, h.estado, h.motivo, h.versao, h.fechamento_id,
            h.tarefa_id, t.nome as tarefa, h.centro_id, c.nome as projeto, c.codigo as projeto_codigo, d.nome as decidido_por_nome
       from eng_horas h join eng_tarefas t on t.id = h.tarefa_id join centros_custo c on c.id = h.centro_id
       left join usuarios d on d.id = h.decidido_por
      where h.usuario_id = $1 and to_char(h.data, 'YYYY-MM') = $2 order by h.data desc, h.id desc`, [req.user.id, mes],
  )).rows;
  res.json({ mes, horas: r });
});

// O Financeiro já fechou o HH do mês deste projeto (a função lê os fechamentos, que só o Financeiro vê).
async function mesFechado(q, centroId, data) {
  return Boolean((await q.query('select eng_mes_fechado($1, $2) as f', [centroId, data])).rows[0].f);
}

async function lerHoras(q, user, b, atualId = null) {
  const tarefaId = id(b.tarefa_id, 'Tarefa');
  const t = await tarefaOu404(q, tarefaId);
  const c = await projetoEng(q, t.centro_id);
  exigirVerCronograma(user, c);
  if (c.ativo === false) throw erro(400, `O projeto ${c.nome} está desativado: não recebe mais horas.`);
  if (t.resumo) throw erro(400, 'Lance as horas numa tarefa, não na fase.');
  const data = dataISO(b.data, 'Data');
  if (data > hojeISO()) throw erro(400, 'Não dá para lançar horas de um dia que ainda não chegou.');
  const horas = decimal(b.horas, 'Horas', { min: 0.25, max: 24 });
  if (await mesFechado(q, c.id, data)) {
    throw erro(400, `O HH de ${data.slice(5, 7)}/${data.slice(0, 4)} do projeto ${c.nome} já foi fechado pelo Financeiro.`);
  }
  const noDia = Number((await q.query(
    `select coalesce(sum(horas), 0) as n from eng_horas where usuario_id = $1 and data = $2 and estado <> 'RECUSADA' and id <> coalesce($3, 0)`,
    [user.id, data, atualId],
  )).rows[0].n);
  if (noDia + horas > 24) throw erro(400, `Você já tem ${noDia.toLocaleString('pt-BR')} h em ${data.split('-').reverse().join('/')}: o dia não passa de 24 h.`);
  return { t, c, data, horas, descricao: textoLongo(b.descricao, 'O que foi feito', { max: 1000 }) };
}

rotasEngenharia.post('/eng/horas', mutacao(async ({ q, user, auditar, avisar }, req) => {
  const d = await lerHoras(q, user, req.body);
  const h = (await q.query(
    `insert into eng_horas (centro_id, tarefa_id, usuario_id, data, horas, descricao) values ($1, $2, $3, $4, $5, $6) returning *`,
    [d.c.id, d.t.id, user.id, d.data, d.horas, d.descricao],
  )).rows[0];
  await auditar('eng_horas', h.id, 'CRIAR', null, { tarefa: d.t.nome, data: d.data, horas: d.horas });
  avisar('eng_horas', h.id);
  avisar('cronograma', d.c.id);
  return { status: 201, corpo: { id: h.id } };
}));

async function minhaHoraEditavel(q, user, horaId) {
  const h = (await q.query('select * from eng_horas where id = $1 for update', [horaId])).rows[0];
  if (!h) throw erro(404, 'Lançamento de horas não encontrado.');
  if (h.usuario_id !== user.id) throw erro(403, 'Só quem lançou as horas altera o lançamento.');
  if (h.estado === 'APROVADA') throw erro(400, 'Horas aprovadas não mudam. Peça a quem aprovou para recusar, se houver erro.');
  return h;
}

rotasEngenharia.put('/eng/horas/:id', mutacao(async ({ q, user, auditar, avisar }, req) => {
  const h = await minhaHoraEditavel(q, user, id(req.params.id));
  const d = await lerHoras(q, user, req.body, h.id);
  const novo = await atualizarComVersao(q, 'eng_horas', h.id, versao(req.body.versao), {
    centro_id: d.c.id, tarefa_id: d.t.id, data: d.data, horas: d.horas, descricao: d.descricao,
    estado: 'AGUARDANDO', motivo: '', decidido_por: null, decidido_em: null,
  });
  await auditar('eng_horas', h.id, 'ALTERAR', h, novo);
  avisar('eng_horas', h.id);
  avisar('cronograma', d.c.id);
}));

rotasEngenharia.delete('/eng/horas/:id', mutacao(async ({ q, user, auditar, avisar }, req) => {
  const h = await minhaHoraEditavel(q, user, id(req.params.id));
  await q.query('delete from eng_horas where id = $1', [h.id]);
  await auditar('eng_horas', h.id, 'EXCLUIR', h, null);
  avisar('eng_horas', h.id);
  avisar('cronograma', h.centro_id);
}));

// Aprovações › Horas: as que esperam a decisão desta pessoa.
rotasEngenharia.get('/eng/horas/aprovar', async (req, res) => {
  const db = await obterBanco();
  const r = (await db.query(
    `select h.id, h.data::text as data, h.horas, h.descricao, h.usuario_id, u.nome as pessoa,
            h.tarefa_id, t.nome as tarefa, h.centro_id, c.nome as projeto, c.codigo as projeto_codigo, c.gerente_id, c.diretor_id
       from eng_horas h join centros_custo c on c.id = h.centro_id join eng_tarefas t on t.id = h.tarefa_id
       join usuarios u on u.id = h.usuario_id
      where h.estado = 'AGUARDANDO' and ${DECIDE_HORAS_SQL('$1', '$2')}
      order by c.nome, u.nome, h.data`, [req.user.id, req.user.adm],
  )).rows;
  res.json(r.map(({ gerente_id, diretor_id, ...x }) => ({
    ...x, papel: aprovadorHoras({ gerente_id, diretor_id }, x.usuario_id).papel,
  })));
});

rotasEngenharia.post('/eng/horas/decidir', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const ids = listaIds(req.body.ids, 'Horas');
  const aprovar = bool(req.body.aprovar);
  const motivoTxt = texto(req.body.motivo, 'Motivo', { max: 500, obrigatorio: !aprovar });
  const podem = (await q.query(
    `select h.id, h.usuario_id, h.centro_id, h.estado, h.data::text as dia, t.nome as tarefa, c.nome as projeto
       from eng_horas h join centros_custo c on c.id = h.centro_id
       join eng_tarefas t on t.id = h.tarefa_id
      where h.id = any($3) and h.estado = 'AGUARDANDO' and ${DECIDE_HORAS_SQL('$1', '$2')} for update of h`,
    [user.id, user.adm, ids],
  )).rows;
  if (podem.length !== ids.length) {
    throw erro(403, 'Algumas horas já foram decididas ou não esperam a sua decisão. A tela foi atualizada.');
  }
  const estado = aprovar ? 'APROVADA' : 'RECUSADA';
  await q.query(
    `update eng_horas set estado = $2, decidido_por = $3, decidido_em = now(), motivo = $4, atualizado_em = now(), versao = versao + 1
      where id = any($1)`, [ids, estado, user.id, motivoTxt],
  );
  for (const h of podem) {
    await auditar('eng_horas', h.id, aprovar ? 'APROVAR' : 'RECUSAR', { estado: h.estado }, { estado }, motivoTxt);
    avisar('cronograma', h.centro_id);
  }
  if (!aprovar) {
    const porPessoa = new Map();
    for (const h of podem) porPessoa.set(h.usuario_id, [...(porPessoa.get(h.usuario_id) || []), h]);
    for (const [uid, lista] of porPessoa) {
      await notificar([uid], {
        titulo: `${lista.length === 1 ? 'Horas recusadas' : `${lista.length} lançamentos de horas recusados`}`,
        texto: `${lista.map((h) => `${h.dia.split('-').reverse().join('/')} · ${h.projeto} · ${h.tarefa}`).join('\n')}\nMotivo: ${motivoTxt}`,
        link: 'horas',
      });
    }
  }
  avisar('eng_horas', 0);
  return { corpo: { decididas: ids.length } };
}));

// ---------------- Feriados (ADM › Feriados) ----------------

rotasEngenharia.get('/feriados', async (req, res) => {
  const db = await obterBanco();
  const ano = /^\d{4}$/.test(String(req.query.ano || '')) ? Number(req.query.ano) : Number(hojeISO().slice(0, 4));
  await db.tx((q) => feriadosEmDia(q));
  const r = (await db.query(
    `select id, data::text as data, nome, abrangencia, internacional, conferir, conta, observacao, (chave is not null) as padrao, versao
       from feriados where extract(year from data) = $1 order by data, id`, [ano],
  )).rows;
  res.json({ ano, feriados: r });
});

function lerFeriado(b) {
  return {
    nome: texto(b.nome, 'Nome', { max: 120, obrigatorio: true }),
    abrangencia: opcao(b.abrangencia || 'EMPRESA', ABRANGENCIAS, 'Abrangência'),
    internacional: bool(b.internacional),
    conferir: bool(b.conferir),
    conta: b.conta === undefined ? true : bool(b.conta),
    observacao: texto(b.observacao, 'Observação', { max: 300 }),
  };
}

rotasEngenharia.post('/feriados', exigir('adm'), mutacao(async ({ q, user, auditar, avisar }, req) => {
  const d = { data: dataISO(req.body.data, 'Data'), ...lerFeriado(req.body) };
  const f = (await q.query(
    `insert into feriados (data, nome, abrangencia, internacional, conferir, conta, observacao, criado_por)
     values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
    [d.data, d.nome, d.abrangencia, d.internacional, d.conferir, d.conta, d.observacao, user.id],
  )).rows[0];
  const erros = await recalcularTodos(q);
  await auditar('feriado', f.id, 'CRIAR', null, d);
  avisar('feriado', f.id);
  return { status: 201, corpo: { id: f.id, erros } };
}));

rotasEngenharia.put('/feriados/:id', exigir('adm'), mutacao(async ({ q, user, auditar, avisar }, req) => {
  const antes = (await q.query('select * from feriados where id = $1', [id(req.params.id)])).rows[0];
  if (!antes) throw erro(404, 'Feriado não encontrado.');
  const d = lerFeriado(req.body);
  // A data dos feriados padrão vem da lei (ou da Páscoa): não muda. Para trocar, desligue e inclua outro.
  if (!antes.chave) d.data = dataISO(req.body.data, 'Data');
  const novo = await atualizarComVersao(q, 'feriados', antes.id, versao(req.body.versao), d);
  const erros = await recalcularTodos(q);
  await auditar('feriado', antes.id, 'ALTERAR', antes, novo);
  avisar('feriado', antes.id);
  return { corpo: { id: antes.id, erros } };
}));

// Preenche os feriados padrão de um ano (nacionais, estado do RJ e São Gonçalo).
rotasEngenharia.post('/feriados/padroes', exigir('adm'), mutacao(async ({ q, user, auditar, avisar }, req) => {
  const ano = inteiro(req.body.ano, 'Ano', { min: 2000, max: 2100 });
  const novos = await semearFeriados(q, [ano], user.id);
  if (novos) await recalcularTodos(q);
  await auditar('feriado', 0, 'PADROES', null, { ano, novos });
  avisar('feriado', 0);
  return { corpo: { novos } };
}));
