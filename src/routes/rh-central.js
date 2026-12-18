// O resto da Central de RH antiga (HTML.RH), decisões de 09/12/2026 (tarde):
//  - Estrutura organizacional (ADM › Configurações): cargos, setores, departamentos e tipos de evento.
//    Renomear atualiza os funcionários; excluir só quando ninguém usa (tipo de evento em uso: desative, ou
//    passe os eventos para outro tipo ao excluir, 18/12/2026).
//  - Eventos (ADM › Configurações): o ADM cadastra direto, sem aprovação; todos veem no Calendário.
//  - Planilha de Horas (Tarefas): o RH e o Gestor/Diretor da pessoa montam; a pessoa só vê a dela.
//    Quem é do RH não monta a própria (sobe um nível: outra pessoa do RH, o Gestor ou o ADM).
//  - Disponibilidade (Engenharia): mapa da semana para os Gerentes e Diretores dos centros, o RH e o ADM.
//  - Relatório mensal do banco de horas (RH).
import { Router } from 'express';
import { obterBanco } from '../db/index.js';
import { mutacao } from '../lib/mutacao.js';
import {
  erro, texto, textoLongo, id, idOpcional, bool, dataISO, opcao, versao, hojeISO,
} from '../lib/http.js';
import { pode, exigir } from '../lib/auth.js';
import { jornadaNaData, intervalosPrevistos, minutosDe, horaDe, somarDias, diaDaSemana, sobreposicao } from '../lib/rh-banco.js';
import { jornadasDe, eventosNoPeriodo, eventosDaPessoa } from '../lib/rh-jornadas.js';
import { datasDeFeriado } from '../lib/feriados.js';
import {enfileirarPlanoRh} from '../lib/rh-cadastro.js';
import { equipesDe, CENTROS_COM_EQUIPE_SQL } from '../lib/equipe.js';

export const rotasRHCentral = Router();

const ehRH = (user) => pode(user, 'rh');
const TIPOS_ESTRUTURA = { CARGO: 'cargo', SETOR: 'setor', DEPARTAMENTO: 'departamento' };
const ROTULO_ESTRUTURA = { CARGO: 'Cargo', SETOR: 'Setor', DEPARTAMENTO: 'Departamento' };

// ---------------- Estrutura organizacional ----------------

rotasRHCentral.get('/rh/estrutura', async (req, res) => {
  const db = await obterBanco();
  const lista = (await db.query(
    `select e.id, e.tipo, e.nome, e.descricao, e.versao,
            (select count(*)::int from rh_funcionarios f where lower(case e.tipo when 'CARGO' then f.cargo when 'SETOR' then f.setor else f.departamento end) = lower(e.nome)) as funcionarios
       from rh_estrutura e order by e.tipo, lower(e.nome)`,
  )).rows;
  res.json(lista);
});

function lerEstrutura(b) {
  return {
    nome: texto(b.nome, 'Nome', { max: 100, obrigatorio: true }),
    descricao: textoLongo(b.descricao, 'Descrição', { max: 500 }),
  };
}

// Nome repetido (como no site antigo): sem diferença de acento nem de maiúscula.
const normalNome = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
async function exigirNomeLivre(q, tipo, nome, semId = 0) {
  const iguais = (await q.query('select id, nome from rh_estrutura where tipo = $1 and id <> $2', [tipo, semId])).rows.filter((e) => normalNome(e.nome) === normalNome(nome));
  if (iguais.length) throw erro(409, `Já existe ${ROTULO_ESTRUTURA[tipo].toLowerCase()} com esse nome: ${iguais[0].nome}.`);
}

// Inclui na lista um cargo, setor ou departamento usado na ficha que ainda não está nela.
export async function garantirNaEstrutura(q, tipo, nome, usuarioId) {
  if (!nome) return;
  await q.query(
    `insert into rh_estrutura (tipo, nome, criado_por) select $1, $2, $3
      where not exists (select 1 from rh_estrutura where tipo = $1 and lower(nome) = lower($2))`, [tipo, nome, usuarioId],
  );
}

// Departamentos não se cadastram mais aqui: são os centros de custo marcados como departamento (14/12/2026).
rotasRHCentral.post('/rh/estrutura', exigir('adm'), mutacao(async ({ q, user, auditar, avisar }, req) => {
  const tipo = opcao(req.body.tipo, ['CARGO', 'SETOR'], 'Tipo');
  const d = lerEstrutura(req.body);
  await exigirNomeLivre(q, tipo, d.nome);
  let novo;
  try {
    novo = (await q.query('insert into rh_estrutura (tipo, nome, descricao, criado_por) values ($1, $2, $3, $4) returning *', [tipo, d.nome, d.descricao, user.id])).rows[0];
  } catch (e) {
    if (e.code === '23505') throw erro(409, `Já existe ${ROTULO_ESTRUTURA[tipo].toLowerCase()} com esse nome.`);
    throw e;
  }
  await auditar('rh_estrutura', novo.id, `${ROTULO_ESTRUTURA[tipo]} cadastrado`, null, d);
  avisar('rh_estrutura', novo.id);
  return { status: 201, corpo: novo };
}));

rotasRHCentral.put('/rh/estrutura/:id', exigir('adm'), mutacao(async ({ q, auditar, avisar }, req) => {
  const atual = (await q.query('select * from rh_estrutura where id = $1', [id(req.params.id)])).rows[0];
  if (!atual) throw erro(404, 'Não encontrado.');
  const d = lerEstrutura(req.body);
  await exigirNomeLivre(q, atual.tipo, d.nome, atual.id);
  let novo;
  try {
    novo = (await q.query(
      `update rh_estrutura set nome = $3, descricao = $4, atualizado_em = now(), versao = versao + 1
        where id = $1 and versao = $2 returning *`, [atual.id, versao(req.body.versao), d.nome, d.descricao],
    )).rows[0];
  } catch (e) {
    if (e.code === '23505') throw erro(409, 'Este nome já está cadastrado.');
    throw e;
  }
  if (!novo) throw erro(409, 'Outra pessoa alterou este cadastro. A tela foi atualizada.');
  // Renomear atualiza também os funcionários vinculados.
  if (atual.nome !== d.nome) {
    const col = TIPOS_ESTRUTURA[atual.tipo];
    await q.query(`update rh_funcionarios set ${col} = $2, atualizado_em = now() where lower(${col}) = lower($1)${atual.tipo === 'DEPARTAMENTO' ? ' and centro_id is null' : ''}`, [atual.nome, d.nome]);
  }
  await auditar('rh_estrutura', atual.id, `${ROTULO_ESTRUTURA[atual.tipo]} alterado`, { nome: atual.nome, descricao: atual.descricao }, d);
  avisar('rh_estrutura', atual.id);
  return { corpo: novo };
}));

rotasRHCentral.delete('/rh/estrutura/:id', exigir('adm'), mutacao(async ({ q, auditar, avisar }, req) => {
  const atual = (await q.query('select * from rh_estrutura where id = $1', [id(req.params.id)])).rows[0];
  if (!atual) throw erro(404, 'Não encontrado.');
  const col = TIPOS_ESTRUTURA[atual.tipo];
  const usados = (await q.query(`select count(*)::int as n from rh_funcionarios where lower(${col}) = lower($1)`, [atual.nome])).rows[0].n;
  if (usados) throw erro(409, `Não é possível excluir: há ${usados} funcionário(s) vinculado(s).`);
  await q.query('delete from rh_estrutura where id = $1', [atual.id]);
  await auditar('rh_estrutura', atual.id, `${ROTULO_ESTRUTURA[atual.tipo]} excluído`, { nome: atual.nome }, null);
  avisar('rh_estrutura', atual.id);
}));

// ---------------- Tipos de evento ----------------

rotasRHCentral.get('/rh/tipos-evento', async (req, res) => {
  const db = await obterBanco();
  res.json((await db.query(
    `select t.*, (select count(*)::int from rh_eventos e where e.tipo_id = t.id and e.ativo) as eventos
       from rh_tipos_evento t order by t.ativo desc, lower(t.nome)`,
  )).rows);
});

function lerTipo(b) {
  if(bool(b.feriado)&&(b.modo!=='DIA'||bool(b.permite_local)||bool(b.permite_retorno)))throw erro(400,'Tipo feriado deve usar dia inteiro, sem local ou retorno.');
  const cor = String(b.cor || '#4caf50').trim();
  if (!/^#[0-9a-fA-F]{6}$/.test(cor)) throw erro(400, 'Escolha uma cor válida (ex.: #4caf50).');
  const icone = String(b.icone || '📌').trim();
  if (!icone || [...icone].length > 4) throw erro(400, 'O ícone aceita até 4 caracteres.');
  return {
    nome: texto(b.nome, 'Nome do tipo', { max: 100, obrigatorio: true }),
    organizador: texto(b.organizador, 'Quem organiza', { max: 100, obrigatorio: true }),
    descricao: textoLongo(b.descricao, 'Breve descrição', { max: 500 }),
    modo: opcao(b.modo || 'DIA', ['DIA', 'PERIODO', 'HORAS', 'FLEXIVEL'], 'Como as datas são preenchidas'),
    permite_local: bool(b.permite_local), permite_retorno: bool(b.permite_retorno), feriado: bool(b.feriado),
    abona: bool(b.abona),
    dobra: bool(b.dobra),
    ativo: b.ativo === undefined ? true : bool(b.ativo),
    cor,
    icone,
  };
}

rotasRHCentral.post('/rh/tipos-evento', exigir('adm'), mutacao(async ({ q, user, auditar, avisar }, req) => {
  const d = lerTipo(req.body);
  let novo;
  try {
    novo = (await q.query(
      `insert into rh_tipos_evento (nome, organizador, descricao, modo, abona, dobra, ativo, cor, icone, criado_por, permite_local, permite_retorno, feriado)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) returning *`,
      [d.nome, d.organizador, d.descricao, d.modo, d.abona, d.dobra, d.ativo, d.cor, d.icone, user.id, d.permite_local, d.permite_retorno, d.feriado],
    )).rows[0];
  } catch (e) {
    if (e.code === '23505') throw erro(409, 'Já existe um tipo com esse nome.');
    throw e;
  }
  await auditar('rh_tipo_evento', novo.id, 'Tipo de evento criado', null, d);
  avisar('rh_evento', 0);
  return { status: 201, corpo: novo };
}));

rotasRHCentral.put('/rh/tipos-evento/:id', exigir('adm'), mutacao(async ({ q, auditar, avisar }, req) => {
  const atual = (await q.query('select * from rh_tipos_evento where id = $1', [id(req.params.id)])).rows[0];
  if (!atual) throw erro(404, 'Tipo de evento não encontrado.');
  const d = lerTipo({ ...atual, ...req.body });
  let novo;
  try {
    novo = (await q.query(
      `update rh_tipos_evento set nome = $3, organizador = $4, descricao = $5, modo = $6, abona = $7, dobra = $8, ativo = $9, cor = $10, icone = $11,
              permite_local=$12, permite_retorno=$13, feriado=$14, atualizado_em = now(), versao = versao + 1 where id = $1 and versao = $2 returning *`,
      [atual.id, versao(req.body.versao), d.nome, d.organizador, d.descricao, d.modo, d.abona, d.dobra, d.ativo, d.cor, d.icone, d.permite_local, d.permite_retorno, d.feriado],
    )).rows[0];
  } catch (e) {
    if (e.code === '23505') throw erro(409, 'Já existe um tipo com esse nome.');
    throw e;
  }
  if (!novo) throw erro(409, 'Outra pessoa alterou este tipo. A tela foi atualizada.');
  await auditar('rh_tipo_evento', atual.id, 'Tipo de evento alterado', atual, d);
  avisar('rh_evento', 0);
  return { corpo: novo };
}));

rotasRHCentral.delete('/rh/tipos-evento/:id', exigir('adm'), mutacao(async ({ q, auditar, avisar }, req) => {
  const atual = (await q.query('select * from rh_tipos_evento where id = $1', [id(req.params.id)])).rows[0];
  if (!atual) throw erro(404, 'Tipo de evento não encontrado.');
  const n = (await q.query('select count(*)::int as n from rh_eventos where tipo_id = $1', [atual.id])).rows[0].n;
  if (n) throw erro(409, `Há ${n} evento(s) deste tipo. Passe os eventos para outro tipo antes de excluir.`);
  await q.query('delete from rh_tipos_evento where id = $1', [atual.id]);
  await auditar('rh_tipo_evento', atual.id, 'Tipo de evento excluído', { nome: atual.nome }, null);
  avisar('rh_evento', 0);
}));

// Excluir um tipo que ainda tem eventos (18/12/2026): o ADM vê os eventos e passa todos para outro tipo de uma
// vez; o tipo antigo é excluído na mesma hora. Vale direto, sem a aprovação da Diretoria (o mesmo poder que o ADM
// já tem de editar as regras do tipo), e cada evento fica na auditoria. Os eventos já excluídos (guardados no
// histórico) vão junto. Só servem tipos ativos, que não sejam de feriado e em que caibam as datas, os horários,
// o local e o retorno de todos os eventos.
export function eventoCabeNoTipo(e, t) {
  const umDia = !e.data_fim || e.data_fim === e.data;
  const comHora = Boolean(e.hora_inicio);
  if (['DIA', 'HORAS'].includes(t.modo) && !umDia) return 'tem mais de um dia';
  if (['DIA', 'PERIODO'].includes(t.modo) && comHora) return 'tem horário';
  if (t.modo === 'HORAS' && !comHora) return 'não tem horário';
  if (e.local && !t.permite_local) return 'tem local ou link';
  if (e.retorno && !t.permite_retorno) return 'tem data de retorno';
  return null;
}
const EVENTOS_DO_TIPO_SQL = `select e.id, e.titulo, e.data::text as data, e.data_fim::text as data_fim, to_char(e.hora_inicio, 'HH24:MI') as hora_inicio,
    to_char(e.hora_fim, 'HH24:MI') as hora_fim, e.local, e.retorno::text as retorno, e.ativo, u.nome as pessoa
  from rh_eventos e left join usuarios u on u.id = e.usuario_id where e.tipo_id = $1 order by e.data, e.id`;
// Pedidos do Calendário ainda sem decisão que usam o tipo (evento novo ou alterado) ou mexem num evento dele.
const PEDIDOS_DO_TIPO_SQL = `select count(*)::int as n from calendario_mudancas m where m.estado = 'AGUARDANDO' and m.entidade = 'EVENTO'
  and (m.dados->>'tipo_id' = ($1::int)::text or m.alvo_id in (select id from rh_eventos where tipo_id = $1::int))`;

rotasRHCentral.get('/rh/tipos-evento/:id/eventos', exigir('adm'), async (req, res) => {
  const db = await obterBanco();
  const tipo = (await db.query('select id, nome, versao from rh_tipos_evento where id = $1', [id(req.params.id)])).rows[0];
  if (!tipo) throw erro(404, 'Tipo de evento não encontrado.');
  const todos = (await db.query(EVENTOS_DO_TIPO_SQL, [tipo.id])).rows;
  const eventos = todos.filter((e) => e.ativo);
  const tipos = (await db.query('select * from rh_tipos_evento where ativo and not feriado and id <> $1 order by lower(nome)', [tipo.id])).rows.map((t) => {
    const fora = eventos.map((e) => [e, eventoCabeNoTipo(e, t)]).find(([, p]) => p);
    return { id: t.id, nome: t.nome, abona: t.abona, dobra: t.dobra, serve: !fora, motivo: fora ? `"${fora[0].titulo}" ${fora[1]}` : null };
  });
  res.json({ tipo, eventos, excluidos: todos.length - eventos.length, pedidos: (await db.query(PEDIDOS_DO_TIPO_SQL, [tipo.id])).rows[0].n, tipos });
});

rotasRHCentral.post('/rh/tipos-evento/:id/trocar', exigir('adm'), mutacao(async ({ q, auditar, avisar }, req) => {
  const atual = (await q.query('select * from rh_tipos_evento where id = $1 for update', [id(req.params.id)])).rows[0];
  if (!atual) throw erro(404, 'Tipo de evento não encontrado.');
  if (req.body.versao != null && Number(req.body.versao) !== atual.versao) throw erro(409, 'Outra pessoa alterou este tipo. A tela foi atualizada.');
  const novo = (await q.query('select * from rh_tipos_evento where id = $1', [id(req.body.tipo_id, 'Novo tipo')])).rows[0];
  if (!novo || novo.id === atual.id) throw erro(400, 'Escolha outro tipo para os eventos.');
  if (!novo.ativo) throw erro(400, `O tipo ${novo.nome} está desativado. Escolha um tipo ativo.`);
  if (novo.feriado) throw erro(400, 'Um tipo de feriado não recebe eventos. Escolha outro tipo.');
  const pedidos = (await q.query(PEDIDOS_DO_TIPO_SQL, [atual.id])).rows[0].n;
  if (pedidos) throw erro(409, `Há ${pedidos} pedido(s) do Calendário aguardando aprovação com eventos deste tipo. Aprove, recuse ou cancele em Aprovações › Calendário antes de excluir o tipo.`);
  const eventos = (await q.query(`${EVENTOS_DO_TIPO_SQL} for update of e`, [atual.id])).rows;
  for (const e of eventos.filter((x) => x.ativo)) {
    const fora = eventoCabeNoTipo(e, novo);
    if (fora) throw erro(400, `O evento "${e.titulo}" ${fora}: não cabe no tipo ${novo.nome}. Escolha outro tipo.`);
  }
  for (const e of eventos) {
    await q.query('update rh_eventos set tipo_id = $2, atualizado_em = now(), versao = versao + 1 where id = $1', [e.id, novo.id]);
    await auditar('rh_evento', e.id, 'Tipo do evento trocado', { tipo: atual.nome }, { tipo: novo.nome }, `Tipo ${atual.nome} excluído`);
  }
  await q.query('delete from rh_tipos_evento where id = $1', [atual.id]);
  await auditar('rh_tipo_evento', atual.id, 'Tipo de evento excluído', { nome: atual.nome }, { eventos_passados_para: novo.nome, eventos: eventos.length });
  avisar('rh_evento', 0);
  return { corpo: { eventos: eventos.length, tipo: novo.nome } };
}));

// ---------------- Eventos ----------------

// Todos veem os eventos (Calendário). Filtro opcional por período.
rotasRHCentral.get('/rh/eventos', async (req, res) => {
  const db = await obterBanco();
  const de = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.de || '')) ? req.query.de : '1900-01-01';
  const ate = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.ate || '')) ? req.query.ate : '9999-12-31';
  const lista = (await db.query(
    `select e.id, e.titulo, e.usuario_id, u.nome as pessoa_nome, e.data::text as data, e.data_fim::text as data_fim,
            to_char(e.hora_inicio, 'HH24:MI') as hora_inicio, to_char(e.hora_fim, 'HH24:MI') as hora_fim, e.descricao,e.local,e.retorno::text as retorno, e.versao,
            e.criado_em, c.nome as criado_por_nome,
            t.id as tipo_id, t.nome as tipo_nome, t.modo, t.abona, t.dobra, t.cor, t.icone, t.organizador
       from rh_eventos e join rh_tipos_evento t on t.id = e.tipo_id
       left join usuarios u on u.id = e.usuario_id left join usuarios c on c.id = e.criado_por
      where e.ativo and e.data <= $2 and e.data_fim >= $1 order by e.data desc, e.hora_inicio nulls first, e.id desc`, [de, ate],
  )).rows;
  res.json(lista);
});

// Criar, alterar e excluir eventos: só por pedido no Calendário, com aprovação do Diretor da Diretoria
// (src/routes/calendario-mudancas.js, 17/12/2026).

// ---------------- Planilha de Horas ----------------

// Pode ver: a própria pessoa, o RH, o Gestor e o Diretor dela e o ADM. Pode montar: só o RH e o ADM
// (15/12/2026: Gestor e Diretor só consultam), inclusive as próprias versões de horário.
async function papelPlanilha(q, user, usuarioId) {
  const f = (await q.query(
    `select f.usuario_id, f.gestor_id, f.diretor_id, u.nome from rh_funcionarios f join usuarios u on u.id = f.usuario_id where f.usuario_id = $1`, [usuarioId],
  )).rows[0];
  if (!f) throw erro(404, 'Esta pessoa não tem cadastro de funcionário no RH.');
  const gestor = [f.gestor_id, f.diretor_id].includes(user.id);
  const ve = user.adm || ehRH(user) || gestor || usuarioId === user.id;
  const edita = ehRH(user);
  return { f, ve, edita };
}

rotasRHCentral.get('/rh/planilhas/pessoas', async (req, res) => {
  const db = await obterBanco();
  const todos = req.user.adm || ehRH(req.user);
  const r = (await db.query(
    `select f.usuario_id, u.nome, f.departamento, (f.gestor_id = $1 or f.diretor_id = $1) as gerencio
       from rh_funcionarios f join usuarios u on u.id = f.usuario_id
      where u.ativo and (f.desligamento is null or f.desligamento >= current_date)
        and ($2 or f.usuario_id = $1 or f.gestor_id = $1 or f.diretor_id = $1)
      order by (f.usuario_id = $1) desc, u.nome`, [req.user.id, todos],
  )).rows;
  res.json(r.map((p) => ({ ...p, edita: todos })));
});

rotasRHCentral.get('/rh/planilhas/:id', async (req, res) => {
  const db = await obterBanco();
  const usuarioId = id(req.params.id);
  const p = await papelPlanilha(db, req.user, usuarioId);
  if (!p.ve) throw erro(403, 'A Planilha de Horas fica para a pessoa, o Gestor, o Diretor e o RH.');
  const versoes = (await db.query(
    `select p.id, p.periodo, p.vigencia::text as vigencia, p.vigencia_fim::text as vigencia_fim,
            p.blocos, p.minutos_dia, p.fonte_url, p.origem_legada, p.plano, p.documento_id, d.nome as documento_nome, p.rotulo, p.criado_em, p.versao, u.nome as criado_por_nome
       from rh_planilhas p left join usuarios u on u.id = p.criado_por left join documentos d on d.id = p.documento_id and d.ativo
      where p.usuario_id = $1 and p.excluido_em is null order by p.vigencia desc, p.id desc`, [usuarioId],
  )).rows;
  const hoje = hojeISO();
  const vigente = versoes.filter((v) => v.vigencia <= hoje && (!v.vigencia_fim || v.vigencia_fim >= hoje)).sort((a, b) => (a.vigencia === b.vigencia ? b.id - a.id : a.vigencia < b.vigencia ? 1 : -1))[0] || null;
  // Sem planilha: a jornada antiga vira a grade inicial (só para mostrar; nada é gravado).
  const jornada = jornadaNaData((await jornadasDe(db, [usuarioId])).get(usuarioId) || [], hoje);
  const daJornada = {};
  if (jornada && !jornada.blocos) {
    for (let dia = 0; dia < 7; dia += 1) {
      const iso = somarDias('2026-01-04', dia);
      for (const [a, b] of intervalosPrevistos(jornada, iso)) for (let m = a; m + 30 <= b; m += 30) daJornada[`${dia}-${horaDe(m)}`] = 'T';
    }
  }
  res.json({ pessoa: { usuario_id: usuarioId, nome: p.f.nome }, edita: p.edita, gerencia_versoes:ehRH(req.user), versoes, vigente_id: vigente?.id || null, da_jornada: daJornada });
});

const CHAVE_BLOCO = /^[0-6]-(0[6-9]|1\d|2[0-3]):(00|30)$/;
rotasRHCentral.delete('/rh/planilhas/:id/versoes/:vid', exigir('rh'), mutacao(async({q,user,auditar,avisar,notificar},req)=>{
  const usuarioId=id(req.params.id),vid=id(req.params.vid);
  const atual=(await q.query('select * from rh_planilhas where id=$1 and usuario_id=$2 and excluido_em is null for update',[vid,usuarioId])).rows[0];
  if(!atual)throw erro(404,'Versão do horário não encontrada.');
  if(Number(req.body.versao)!==atual.versao)throw erro(409,'Esta versão foi alterada. Atualize a tela antes de excluir.');
  const motivo=texto(req.body.motivo,'Motivo da exclusão',{obrigatorio:true,max:500});
  await q.query('update rh_planilhas set excluido_em=now(),excluido_por=$2,versao=versao+1 where id=$1',[vid,user.id]);
  await auditar('rh_planilha',vid,'EXCLUIR',atual,{usuario_id:usuarioId,excluido:true},motivo);
  await notificar([usuarioId],{titulo:'Uma versão do seu horário foi excluída',texto:'O banco de horas passa a usar as versões restantes ou a jornada cadastrada.',link:'planilha-horas'});
  avisar('rh',usuarioId);
}));
rotasRHCentral.post('/rh/planilhas/:id', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const usuarioId = id(req.params.id);
  const p = await papelPlanilha(q, user, usuarioId);
  if (!p.edita) throw erro(403, 'Só o RH monta a planilha de horários.');
  const periodo = String(req.body.periodo || '').trim();
  if (!/^\d{4}\.[12]$/.test(periodo)) throw erro(400, 'O período é o ano e o semestre: 2026.1 ou 2026.2.');
  const vigencia = dataISO(req.body.vigencia, 'Vigência da jornada');
  const vigenciaFim = dataISO(req.body.vigencia_fim, 'Fim da vigência', { obrigatorio: false });
  if (vigenciaFim && vigenciaFim < vigencia) throw erro(400, 'O fim da vigência precisa ser igual ou depois do início.');
  const modo = opcao(req.body.modo || 'NOVA', ['NOVA', 'MODIFICAR', 'EDITAR'], 'O que fazer com o plano atual');
  if (modo === 'EDITAR' && !ehRH(user)) throw erro(403,'Somente RH e Admin podem editar uma versão específica.');
  const entrada = req.body.blocos && typeof req.body.blocos === 'object' ? req.body.blocos : {};
  const blocos = {};
  let minutosDia = null;
  if (req.body.minutos_dia != null) {
    const entradaMin = req.body.minutos_dia;
    if (typeof entradaMin !== 'object' || Array.isArray(entradaMin) || Object.keys(entradaMin).length !== 7
      || ![0,1,2,3,4,5,6].every(d => Object.hasOwn(entradaMin,d) && Number.isInteger(entradaMin[d]) && entradaMin[d]>=0 && entradaMin[d]<=1440)) throw erro(400, 'Informe os minutos previstos para cada um dos sete dias.');
    minutosDia = Object.fromEntries([0,1,2,3,4,5,6].map(d=>[d,entradaMin[d]]));
    if (Object.keys(entrada).length) throw erro(400, 'Salve totais por dia ou a grade de horários, um modo por versão.');
  }
  for (const [k, v] of Object.entries(entrada)) {
    if (!CHAVE_BLOCO.test(k)) throw erro(400, `Bloco inválido: ${k}.`);
    if (!['T', 'A', 'E'].includes(v)) throw erro(400, 'Cada bloco é Trabalho, Almoço ou Aula.');
    blocos[k] = v;
  }
  // Plano de estudo: linhas de texto (até 30) e um PDF opcional (a grade da faculdade).
  const plano = (Array.isArray(req.body.plano) ? req.body.plano : []).map((l) => texto(l, 'Linha do plano de estudo', { max: 300 })).filter(Boolean);
  if (plano.length > 30) throw erro(400, 'O plano de estudo tem no máximo 30 linhas.');
  const documentoId = idOpcional(req.body.documento_id, 'PDF do plano de estudo');
  if (documentoId) {
    const doc = (await q.query('select enviado_por, entidade, entidade_id from documentos where id = $1 and ativo', [documentoId])).rows[0];
    const daPessoa = doc?.entidade === 'rh_planilha' && (await q.query('select 1 from rh_planilhas where id = $1 and usuario_id = $2', [doc.entidade_id, usuarioId])).rows[0];
    if (!doc || (!daPessoa && (doc.enviado_por !== user.id || doc.entidade))) throw erro(400, 'Envie o PDF do plano de estudo de novo.');
  }
  let r;
  const anterior = modo === 'EDITAR'
    ? (await q.query('select * from rh_planilhas where id=$1 and usuario_id=$2 and excluido_em is null for update',[id(req.body.versao_id,'Versão do horário'),usuarioId])).rows[0]
    : modo === 'MODIFICAR' ? (await q.query('select * from rh_planilhas where usuario_id = $1 and periodo = $2 and excluido_em is null order by id desc limit 1 for update', [usuarioId, periodo])).rows[0] : null;
  if(modo==='EDITAR'&&!anterior)throw erro(404,'Versão do horário não encontrada.');
  if(modo==='EDITAR'&&Number(req.body.versao)!==anterior.versao)throw erro(409,'Esta versão foi alterada. Atualize a tela antes de salvar.');
  const motivoEdicao=modo==='EDITAR'?texto(req.body.motivo,'Motivo da edição',{obrigatorio:true,max:500}):'';
  if (anterior?.origem_legada && modo!=='EDITAR') throw erro(400, 'O histórico importado é preservado. Escolha criar uma nova versão para alterar os horários.');
  if (anterior) {
    r = (await q.query(`update rh_planilhas set vigencia = $2, blocos = $3, rotulo = 'Atualização', periodo = $4, atualizado_em = now(), plano = $5, documento_id = $6, minutos_dia=$7, vigencia_fim=$8,versao=versao+1 where id = $1 returning id`,
      [anterior.id, vigencia, JSON.stringify(blocos), periodo, JSON.stringify(plano), documentoId, minutosDia && JSON.stringify(minutosDia), vigenciaFim])).rows[0];
  } else {
    r = (await q.query(
      `insert into rh_planilhas (usuario_id, periodo, vigencia, blocos, rotulo, criado_por, plano, documento_id, minutos_dia, vigencia_fim) values ($1, $2, $3, $4, 'Nova versão', $5, $6, $7,$8,$9) returning id`,
      [usuarioId, periodo, vigencia, JSON.stringify(blocos), user.id, JSON.stringify(plano), documentoId, minutosDia && JSON.stringify(minutosDia), vigenciaFim],
    )).rows[0];
  }
  // O PDF fica com a primeira versão que o recebeu (as seguintes reaproveitam o mesmo arquivo).
  if (documentoId) await q.query(`update documentos set entidade = 'rh_planilha', entidade_id = $2 where id = $1 and entidade is null`, [documentoId, r.id]);
  if(documentoId)await enfileirarPlanoRh(q,usuarioId,documentoId);
  const conta = (v) => Object.values(blocos).filter((x) => x === v).length * 30;
  await auditar('rh_planilha', r.id, anterior ? 'Planilha de horas atualizada' : 'Planilha de horas salva', anterior || null,
    { pessoa: p.f.nome, periodo, vigencia, vigencia_fim:vigenciaFim,blocos,minutos_dia:minutosDia,plano,documento_id:documentoId, trabalho_min: minutosDia ? Object.values(minutosDia).reduce((s,m)=>s+m,0) : conta('T'), aula_min: conta('E'), almoco_min: conta('A'), plano_linhas: plano.length, plano_pdf: Boolean(documentoId) },motivoEdicao);
  if (usuarioId !== user.id) {
    await notificar([usuarioId], { titulo: 'Sua Planilha de Horas mudou', texto: `Período ${periodo}, vale a partir de ${vigencia.split('-').reverse().join('/')}. O previsto do banco de horas segue a planilha.`, link: 'tarefas?aba=planilha' });
  }
  avisar('rh', usuarioId);
  return { status: 201, corpo: { id: r.id } };
}));

// ---------------- Disponibilidade (Engenharia) ----------------

// Quem a pessoa vê (15/12/2026): o RH e o ADM, todos; o Gerente, o Diretor e o substituto de projeto ou de
// departamento com voucher, só as equipes desses centros (Engenharia › Projetos › Funcionários).
// centroId (aba Disponibilidade do projeto): só a equipe daquele centro, para quem cuida dele, o RH e o ADM.
async function escopoDisponibilidade(q, user, centroId) {
  const todos = Boolean(user.adm || ehRH(user));
  const centros = (await q.query(
    `select c.id, c.nome, c.tipo, c.grupo_acesso from centros_custo c
      where c.ativo and ${CENTROS_COM_EQUIPE_SQL} and ($1::int is null or c.id = $1) and ($2 or c.id = any($3::int[]))
      order by c.nome`, [centroId, todos, user.cuida || []],
  )).rows;
  if (centroId && !centros.length) throw erro(403, 'A Disponibilidade do projeto é para quem cuida dele (Gerente, Diretor ou substituto), o RH e o ADM.');
  if (!todos && !centros.length) throw erro(403, 'A Disponibilidade é para os Gerentes e Diretores de projetos e de departamentos com voucher, o RH e o ADM.');
  const equipes = await equipesDe(q, centros);
  return { todos: todos && !centroId, centros, equipes };
}

// Segunda-feira da semana da data.
const segundaDe = (iso) => somarDias(iso, -((diaDaSemana(iso) + 6) % 7));

rotasRHCentral.get('/rh/disponibilidade', async (req, res) => {
  const db = await obterBanco();
  const centroId = /^\d+$/.test(String(req.query.centro || '')) ? Number(req.query.centro) : null;
  const escopo = await escopoDisponibilidade(db, req.user, centroId);
  const daEquipe = new Set([...escopo.equipes.values()].flat().map((m) => m.usuario_id));
  const base = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.semana || '')) ? req.query.semana : hojeISO();
  const seg = segundaDe(base);
  const dias = [0, 1, 2, 3, 4, 5, 6].map((n) => somarDias(seg, n));
  const fim = dias[6];
  const pessoas = (await db.query(
    `select f.usuario_id as id, u.nome, f.departamento, f.setor, f.cargo, f.admissao::text as admissao, f.desligamento::text as desligamento
       from rh_funcionarios f join usuarios u on u.id = f.usuario_id
      where u.ativo and (f.desligamento is null or f.desligamento >= $1) and (f.admissao is null or f.admissao <= $2)
      order by u.nome`, [seg, fim],
  )).rows.filter((p) => escopo.todos || daEquipe.has(p.id));
  const ids = pessoas.map((p) => p.id);
  const jornadas = await jornadasDe(db, ids);
  const feriados = new Set(await datasDeFeriado(db, seg, fim));
  const eventos = await eventosNoPeriodo(db, seg, fim);
  // Ausências aprovadas: dias inteiros antigos e os blocos exatos dos novos pedidos.
  const ausencias = (await db.query(
    `select usuario_id, tipo, inicio::text as inicio, fim::text as fim, horas,periodos from rh_pedidos
      where estado = 'APROVADO' and usuario_id = any($1::int[]) and inicio <= $3 and fim >= $2`, [ids, seg, fim],
  )).rows;
  // Projetos de cada pessoa: tarefas abertas no cronograma.
  const projetos = (await db.query(
    `select distinct t.responsavel_id as usuario_id, c.id, c.nome from eng_tarefas t join centros_custo c on c.id = t.centro_id
      where c.ativo and not t.resumo and t.responsavel_id = any($1::int[]) and t.situacao <> 'FEITO'`, [ids],
  )).rows;
  const blocos = Object.fromEntries(dias.map((d) => [d, {}]));
  for (const p of pessoas) {
    const lista = jornadas.get(p.id) || [];
    const evs = eventosDaPessoa(eventos, p.id);
    for (const d of dias) {
      if ((p.admissao && d < p.admissao) || (p.desligamento && d > p.desligamento) || feriados.has(d)) continue;
      const ausente = ausencias.some((a) => a.usuario_id === p.id && a.inicio <= d && d <= a.fim
        && (a.tipo === 'FERIAS' || (a.tipo === 'ATESTADO' && a.horas == null)));
      if (ausente) continue;
      const intervalos = intervalosPrevistos(jornadaNaData(lista, d), d);
      const doDia = evs.filter((e) => e.abona && e.data <= d && d <= e.data_fim);
      if (doDia.some((e) => !e.hora_inicio)) continue;
      for (const [a, b] of intervalos) {
        for (let m = a; m + 30 <= b; m += 30) {
          if (m < 6 * 60 || m >= 24 * 60) continue;
          if(ausencias.some(x=>x.usuario_id===p.id&&x.periodos?.some(periodo=>periodo.data===d&&periodo.blocos.includes(horaDe(m)))))continue;
          if (doDia.some((e) => sobreposicao([[m, m + 30]], minutosDe(e.hora_inicio), minutosDe(e.hora_fim)) > 0)) continue;
          const k = horaDe(m);
          (blocos[d][k] ||= []).push(p.id);
        }
      }
    }
  }
  // Projeto de cada pessoa: a equipe do centro (15/12/2026) e as tarefas abertas no cronograma. Quem não é do
  // RH nem ADM só filtra pelos centros de que cuida.
  const doEscopo = new Set(escopo.centros.map((c) => c.id));
  const ligacoes = [
    ...[...escopo.equipes.entries()].flatMap(([cid, membros]) => membros.map((m) => ({ usuario_id: m.usuario_id, id: cid }))),
    ...projetos.filter((x) => escopo.todos || doEscopo.has(x.id)),
  ];
  const porPessoa = new Map();
  for (const x of ligacoes) {
    if (!porPessoa.has(x.usuario_id)) porPessoa.set(x.usuario_id, new Set());
    porPessoa.get(x.usuario_id).add(x.id);
  }
  const nomesCentros = new Map([...escopo.centros.map((c) => [c.id, c.nome]), ...projetos.map((x) => [x.id, x.nome])]);
  const listaProjetos = [...new Set(ligacoes.map((x) => x.id))].map((cid) => ({ id: cid, nome: nomesCentros.get(cid) }))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  res.json({
    semana: seg, dias, blocos, centro: centroId ? { id: centroId, nome: nomesCentros.get(centroId) } : null,
    pessoas: pessoas.map((p) => ({ id: p.id, nome: p.nome, departamento: p.departamento, setor: p.setor, cargo: p.cargo, projetos: [...(porPessoa.get(p.id) || [])] })),
    projetos: listaProjetos,
    departamentos: [...new Set(pessoas.map((p) => p.departamento).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR')),
  });
});
