// RH (docs/rh.md): funcionários, salário, jornada, ponto, banco de horas, pedidos (férias, folga,
// atestado, prova) e a folha do mês.
//  - Só o grupo RH (área rh) vê e altera o RH de todos. Quem é do RH não altera o próprio ponto nem o
//    próprio banco e não aprova o próprio pedido (sobe um nível: outra pessoa do RH ou o ADM).
//  - Cada pessoa vê o próprio banco de horas e os próprios pedidos e pede folga, férias, atestado e prova.
//  - Pedidos: Férias RH → Gestor → Diretor; Folga RH → Gestor (desconta do banco na aprovação final);
//    Atestado só o RH; Prova só o Gestor. Sem Gestor, o passo dele é pulado; sem Diretor, decide o ADM.
//  - Folha: o RH gera no fim do mês, o Diretor escolhido em RH › Ajustes aprova (sem ele, o ADM) e o
//    Financeiro recebe um título por pessoa em Contas a pagar.
import { Router } from 'express';
import { obterBanco } from '../db/index.js';
import { mutacao } from '../lib/mutacao.js';
import {
  erro, texto, textoLongo, id, idOpcional, bool, decimal, dataISO, opcao, versao, hojeISO,
} from '../lib/http.js';
import { pode, exigir, idsComArea } from '../lib/auth.js';
import {
  bancoDeHoras, normalizarMarcacoes, minutosDe, somarDias, jornadaNaData, minutosPrevistos, limiteProva,
} from '../lib/rh-banco.js';
import { datasDeFeriado } from '../lib/feriados.js';
import { calendarioDeTrabalho } from '../lib/cronograma.js';
import { garantirTituloFolha } from '../lib/fin-real.js';
import { projetosAtingidos, TIPO_AUSENCIA } from '../lib/ausencias.js';
import { recalcular } from '../lib/engenharia.js';

// Ausência aprovada que atinge tarefas abertas da pessoa: o Gerente de cada projeto (o Diretor, se o
// ausente for o Gerente) é avisado para aprovar ou não a mudança das datas no cronograma.
async function avisarAusenciaNosProjetos(q, notificar, pedidoId) {
  for (const c of await projetosAtingidos(q, pedidoId)) {
    if (!c.decide_id) continue;
    const p = c.pedido;
    await notificar([c.decide_id], {
      titulo: `${TIPO_AUSENCIA[p.tipo]} de ${c.pessoa} atinge tarefas de ${c.nome}`,
      texto: `${br(p.inicio)}${p.fim !== p.inicio ? ` a ${br(p.fim)}` : ''}. Veja as novas datas e decida se o cronograma muda.`,
      link: `cronograma?id=${c.id}&ausencias=1`,
    });
  }
}

export const rotasRH = Router();

export const VINCULOS = ['CLT', 'ESTAGIO', 'PJ', 'BOLSISTA'];
export const TIPOS_PEDIDO = { FERIAS: 'Férias', FOLGA: 'Folga do banco de horas', ATESTADO: 'Atestado', PROVA: 'Dia de prova' };
const FLUXO = { FERIAS: ['RH', 'GESTOR', 'DIRETOR'], FOLGA: ['RH', 'GESTOR'], ATESTADO: ['RH'], PROVA: ['GESTOR'] };
const ESTADO_DO_PASSO = { RH: 'PENDENTE_RH', GESTOR: 'PENDENTE_GESTOR', DIRETOR: 'PENDENTE_DIRETOR' };
const PASSO_DO_ESTADO = { PENDENTE_RH: 'RH', PENDENTE_GESTOR: 'GESTOR', PENDENTE_DIRETOR: 'DIRETOR' };
const DIAS_FERIAS = 15;
const ehRH = (user) => pode(user, 'rh');
const exigirRH = exigir('rh');
const br = (iso) => String(iso).slice(0, 10).split('-').reverse().join('/');
const horasTxt = (min) => `${min < 0 ? '−' : ''}${Math.floor(Math.abs(min) / 60)}h${String(Math.abs(min) % 60).padStart(2, '0')}`;

async function funcionarioOu404(q, usuarioId) {
  const f = (await q.query(
    `select f.*, f.admissao::text as admissao, f.desligamento::text as desligamento, f.banco_inicio::text as banco_inicio,
            u.nome, u.email, u.ativo as usuario_ativo
       from rh_funcionarios f join usuarios u on u.id = f.usuario_id where f.usuario_id = $1`, [usuarioId],
  )).rows[0];
  if (!f) throw erro(404, 'Esta pessoa não tem cadastro de funcionário no RH.');
  return f;
}

// O RH vê todos; cada pessoa vê o que é seu.
function exigirVerPessoa(user, usuarioId) {
  if (usuarioId !== user.id && !ehRH(user)) throw erro(403, 'O RH de cada pessoa fica para ela e para o grupo RH.');
}
// Quem é do RH não altera o próprio ponto nem o próprio banco (sobe um nível: outra pessoa do RH ou o ADM).
function exigirAlterarPessoa(user, usuarioId) {
  if (!ehRH(user)) throw erro(403, 'Só o grupo RH altera o RH.');
  if (usuarioId === user.id && !user.adm) throw erro(403, 'Você não altera o seu próprio ponto ou banco de horas: outra pessoa do RH faz isso.');
}

// ---------------- Funcionários ----------------

function lerFuncionario(b) {
  return {
    matricula: texto(b.matricula, 'Matrícula', { max: 30 }),
    cargo: texto(b.cargo, 'Cargo', { max: 120 }),
    setor: texto(b.setor, 'Setor', { max: 120 }),
    vinculo: opcao(b.vinculo || 'CLT', VINCULOS, 'Vínculo'),
    admissao: dataISO(b.admissao, 'Admissão', { obrigatorio: false }),
    desligamento: dataISO(b.desligamento, 'Desligamento', { obrigatorio: false }),
    gestor_id: idOpcional(b.gestor_id, 'Gestor'),
    diretor_id: idOpcional(b.diretor_id, 'Diretor'),
    banco_inicio: dataISO(b.banco_inicio, 'Início do banco de horas', { obrigatorio: false }),
    observacao: texto(b.observacao, 'Observação', { max: 500 }),
  };
}

function lerJornada(b) {
  const dias = [...new Set((Array.isArray(b.dias_semana) ? b.dias_semana : []).map(Number))]
    .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort((x, y) => x - y);
  if (!dias.length) throw erro(400, 'Escolha os dias de trabalho da jornada.');
  const hora = (v, campo, obrigatorio = true) => {
    if ((v === '' || v == null) && !obrigatorio) return null;
    if (minutosDe(v) == null) throw erro(400, `"${campo}" deve ser uma hora (HH:MM).`);
    return String(v).slice(0, 5);
  };
  const j = {
    inicio: dataISO(b.inicio, 'Vale a partir de'),
    dias_semana: dias,
    entrada: hora(b.entrada, 'Entrada'),
    intervalo_inicio: hora(b.intervalo_inicio, 'Início do intervalo', false),
    intervalo_fim: hora(b.intervalo_fim, 'Fim do intervalo', false),
    saida: hora(b.saida, 'Saída'),
    observacao: texto(b.observacao, 'Observação', { max: 300 }),
  };
  if (minutosDe(j.saida) <= minutosDe(j.entrada)) throw erro(400, 'A saída precisa ser depois da entrada.');
  if (Boolean(j.intervalo_inicio) !== Boolean(j.intervalo_fim)) throw erro(400, 'Preencha o início e o fim do intervalo (ou deixe os dois vazios).');
  return j;
}

rotasRH.get('/rh/funcionarios', exigirRH, async (req, res) => {
  const db = await obterBanco();
  const r = (await db.query(
    `select f.usuario_id, u.nome, u.email, u.ativo as usuario_ativo, f.matricula, f.cargo, f.setor, f.vinculo,
            f.admissao::text as admissao, f.desligamento::text as desligamento, g.nome as gestor_nome, d.nome as diretor_nome,
            (select s.salario from rh_salarios s where s.usuario_id = f.usuario_id and s.inicio <= current_date order by s.inicio desc limit 1) as salario,
            (select count(*)::int from rh_jornadas j where j.usuario_id = f.usuario_id) as jornadas
       from rh_funcionarios f join usuarios u on u.id = f.usuario_id
       left join usuarios g on g.id = f.gestor_id left join usuarios d on d.id = f.diretor_id
      order by (f.desligamento is not null), u.nome`,
  )).rows;
  res.json(r);
});

// Pessoas do sistema ainda sem cadastro de funcionário (para o RH incluir).
rotasRH.get('/rh/sem-cadastro', exigirRH, async (req, res) => {
  const db = await obterBanco();
  res.json((await db.query(
    `select id, nome, email from usuarios u where ativo and not exists (select 1 from rh_funcionarios f where f.usuario_id = u.id) order by nome`,
  )).rows);
});

rotasRH.get('/rh/funcionarios/:id', exigirRH, async (req, res) => {
  const db = await obterBanco();
  const f = await funcionarioOu404(db, id(req.params.id));
  const salarios = (await db.query(
    `select s.id, s.salario, s.inicio::text as inicio, s.observacao, round(s.salario / 220, 2) as valor_hora, u.nome as criado_por_nome
       from rh_salarios s left join usuarios u on u.id = s.criado_por where s.usuario_id = $1 order by s.inicio desc`, [f.usuario_id],
  )).rows;
  const jornadas = (await db.query(
    `select id, inicio::text as inicio, dias_semana, to_char(entrada, 'HH24:MI') as entrada, to_char(intervalo_inicio, 'HH24:MI') as intervalo_inicio,
            to_char(intervalo_fim, 'HH24:MI') as intervalo_fim, to_char(saida, 'HH24:MI') as saida, observacao
       from rh_jornadas where usuario_id = $1 order by inicio desc`, [f.usuario_id],
  )).rows;
  res.json({ funcionario: f, salarios, jornadas });
});

rotasRH.post('/rh/funcionarios', exigirRH, mutacao(async ({ q, user, auditar, avisar }, req) => {
  const usuarioId = id(req.body.usuario_id, 'Pessoa');
  const u = (await q.query('select id, nome from usuarios where id = $1 and ativo', [usuarioId])).rows[0];
  if (!u) throw erro(400, 'Escolha uma pessoa ativa do sistema.');
  const d = lerFuncionario(req.body);
  await q.query(
    `insert into rh_funcionarios (usuario_id, matricula, cargo, setor, vinculo, admissao, desligamento, gestor_id, diretor_id, banco_inicio, observacao, criado_por)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [usuarioId, d.matricula, d.cargo, d.setor, d.vinculo, d.admissao, d.desligamento, d.gestor_id, d.diretor_id, d.banco_inicio, d.observacao, user.id],
  );
  // Jornada padrão (segunda a sexta, 08:00–18:00 com almoço das 12:00 às 13:00) desde a admissão.
  const inicio = d.admissao || hojeISO();
  await q.query(
    `insert into rh_jornadas (usuario_id, inicio, dias_semana, entrada, intervalo_inicio, intervalo_fim, saida, criado_por)
     values ($1, $2, '{1,2,3,4,5}', '08:00', '12:00', '13:00', '18:00', $3)`, [usuarioId, inicio, user.id],
  );
  const salario = decimal(req.body.salario, 'Salário mensal', { obrigatorio: false, min: 0.01, max: 9999999 });
  if (salario) {
    await q.query('insert into rh_salarios (usuario_id, salario, inicio, criado_por) values ($1, $2, $3, $4)',
      [usuarioId, salario, dataISO(req.body.salario_inicio, 'Salário vale a partir de', { obrigatorio: false }) || inicio, user.id]);
  }
  await auditar('rh_funcionario', usuarioId, 'CRIAR', null, { nome: u.nome, ...d });
  avisar('rh', usuarioId);
  return { status: 201, corpo: { usuario_id: usuarioId } };
}));

rotasRH.put('/rh/funcionarios/:id', exigirRH, mutacao(async ({ q, user, auditar, avisar }, req) => {
  const f = await funcionarioOu404(q, id(req.params.id));
  const d = lerFuncionario(req.body);
  const r = await q.query(
    `update rh_funcionarios set matricula = $3, cargo = $4, setor = $5, vinculo = $6, admissao = $7, desligamento = $8, gestor_id = $9,
            diretor_id = $10, banco_inicio = $11, observacao = $12, atualizado_em = now(), versao = versao + 1
      where usuario_id = $1 and versao = $2 returning usuario_id`,
    [f.usuario_id, versao(req.body.versao), d.matricula, d.cargo, d.setor, d.vinculo, d.admissao, d.desligamento, d.gestor_id, d.diretor_id, d.banco_inicio, d.observacao],
  );
  if (!r.rows.length) throw erro(409, 'Outra pessoa alterou este cadastro enquanto você editava. A tela foi atualizada; confira e repita.');
  await auditar('rh_funcionario', f.usuario_id, 'ALTERAR', f, d);
  avisar('rh', f.usuario_id);
}));

// Salário mensal com data de início (só o RH vê). Um aumento vale da data dele em diante.
rotasRH.post('/rh/funcionarios/:id/salarios', exigirRH, mutacao(async ({ q, user, auditar, avisar }, req) => {
  const f = await funcionarioOu404(q, id(req.params.id));
  if (f.usuario_id === user.id && !user.adm) throw erro(403, 'Você não altera o seu próprio salário: outra pessoa do RH faz isso.');
  const salario = decimal(req.body.salario, 'Salário mensal', { min: 0.01, max: 9999999 });
  const inicio = dataISO(req.body.inicio, 'Vale a partir de');
  const s = (await q.query(
    `insert into rh_salarios (usuario_id, salario, inicio, observacao, criado_por) values ($1, $2, $3, $4, $5)
     on conflict (usuario_id, inicio) do update set salario = $2, observacao = $4, criado_por = $5 returning id`,
    [f.usuario_id, salario, inicio, texto(req.body.observacao, 'Observação', { max: 300 }), user.id],
  )).rows[0];
  await auditar('rh_salario', s.id, 'SALARIO', null, { pessoa: f.nome, inicio });
  avisar('rh', f.usuario_id);
  return { status: 201, corpo: { id: s.id } };
}));

rotasRH.post('/rh/funcionarios/:id/jornadas', exigirRH, mutacao(async ({ q, user, auditar, avisar }, req) => {
  const f = await funcionarioOu404(q, id(req.params.id));
  const j = lerJornada(req.body);
  const r = (await q.query(
    `insert into rh_jornadas (usuario_id, inicio, dias_semana, entrada, intervalo_inicio, intervalo_fim, saida, observacao, criado_por)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     on conflict (usuario_id, inicio) do update set dias_semana = $3, entrada = $4, intervalo_inicio = $5, intervalo_fim = $6, saida = $7, observacao = $8
     returning id`,
    [f.usuario_id, j.inicio, j.dias_semana, j.entrada, j.intervalo_inicio, j.intervalo_fim, j.saida, j.observacao, user.id],
  )).rows[0];
  await auditar('rh_jornada', r.id, 'JORNADA', null, { pessoa: f.nome, ...j });
  avisar('rh', f.usuario_id);
  return { status: 201, corpo: { id: r.id } };
}));

// ---------------- Banco de horas e ponto ----------------

async function dadosDoBanco(db, f, de, ate) {
  const jornadas = (await db.query(
    `select inicio::text as inicio, dias_semana, to_char(entrada, 'HH24:MI') as entrada, to_char(intervalo_inicio, 'HH24:MI') as intervalo_inicio,
            to_char(intervalo_fim, 'HH24:MI') as intervalo_fim, to_char(saida, 'HH24:MI') as saida
       from rh_jornadas where usuario_id = $1`, [f.usuario_id],
  )).rows;
  const ponto = (await db.query('select data::text as data, marcacoes, observacao, versao from rh_ponto where usuario_id = $1 order by data', [f.usuario_id])).rows;
  const primeiro = ponto[0]?.data || null;
  const inicioBanco = f.banco_inicio || primeiro;
  const pedidos = (await db.query(
    `select tipo, inicio::text as inicio, fim::text as fim, horas, estado from rh_pedidos where usuario_id = $1 and estado = 'APROVADO'`, [f.usuario_id],
  )).rows;
  const creditos = (await db.query(
    `select c.id, c.data::text as data, c.horas, c.tipo, c.motivo, u.nome as criado_por_nome
       from rh_creditos c left join usuarios u on u.id = c.criado_por where c.usuario_id = $1 order by c.data, c.id`, [f.usuario_id],
  )).rows;
  const deFeriados = [inicioBanco, de].filter(Boolean).sort()[0];
  const feriados = new Set(await datasDeFeriado(db, deFeriados, ate));
  const banco = bancoDeHoras({
    de, ate, hoje: hojeISO(), inicioBanco, jornadas, feriados, pedidos, creditos, vinculo: f.vinculo,
    ponto: new Map(ponto.map((p) => [p.data, p.marcacoes])),
  });
  const obs = new Map(ponto.map((p) => [p.data, p]));
  banco.dias = banco.dias.map((d) => ({ ...d, observacao: obs.get(d.data)?.observacao || '', versao: obs.get(d.data)?.versao || 0 }));
  // Créditos e débitos com data futura (folga aprovada que ainda vai acontecer) já ocupam o saldo livre.
  const futuros = creditos.filter((c) => c.data > banco.ate).reduce((s, c) => s + Math.round(Number(c.horas) * 60), 0);
  return { ...banco, futuros, inicio_banco: inicioBanco, creditos_lista: creditos.filter((c) => c.data >= de && c.data <= ate), jornadas };
}

function periodoDe(req) {
  const mes = /^\d{4}-\d{2}$/.test(String(req.query.mes || '')) ? req.query.mes : hojeISO().slice(0, 7);
  const [a, m] = mes.split('-').map(Number);
  return { mes, de: `${mes}-01`, ate: new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10) };
}

// Banco de horas do mês: o RH escolhe a pessoa; os outros veem só o seu.
rotasRH.get('/rh/banco', async (req, res) => {
  const db = await obterBanco();
  const usuarioId = req.query.usuario_id ? id(req.query.usuario_id) : req.user.id;
  exigirVerPessoa(req.user, usuarioId);
  const f = await funcionarioOu404(db, usuarioId);
  const p = periodoDe(req);
  const banco = await dadosDoBanco(db, f, p.de, p.ate);
  res.json({
    mes: p.mes,
    funcionario: { usuario_id: f.usuario_id, nome: f.nome, cargo: f.cargo, vinculo: f.vinculo, admissao: f.admissao },
    ...banco,
    papeis: { altera: ehRH(req.user) && (f.usuario_id !== req.user.id || req.user.adm) },
  });
});

// Ponto do dia (o RH lança e corrige as marcações; o dia inteiro é regravado).
rotasRH.put('/rh/ponto', mutacao(async ({ q, user, auditar, avisar }, req) => {
  const usuarioId = id(req.body.usuario_id, 'Pessoa');
  exigirAlterarPessoa(user, usuarioId);
  const f = await funcionarioOu404(q, usuarioId);
  const data = dataISO(req.body.data, 'Data');
  if (data > hojeISO()) throw erro(400, 'Não dá para lançar o ponto de um dia que ainda não chegou.');
  let marcacoes;
  try { marcacoes = normalizarMarcacoes(req.body.marcacoes); } catch (e) { throw erro(400, e.message); }
  const observacao = texto(req.body.observacao, 'Observação', { max: 300 });
  const antes = (await q.query('select id, marcacoes, observacao from rh_ponto where usuario_id = $1 and data = $2', [usuarioId, data])).rows[0];
  if (!marcacoes.length && antes) {
    await q.query('delete from rh_ponto where id = $1', [antes.id]);
  } else if (marcacoes.length) {
    await q.query(
      `insert into rh_ponto (usuario_id, data, marcacoes, observacao, criado_por, atualizado_por) values ($1, $2, $3, $4, $5, $5)
       on conflict (usuario_id, data) do update set marcacoes = $3, observacao = $4, atualizado_por = $5, atualizado_em = now(), versao = rh_ponto.versao + 1`,
      [usuarioId, data, JSON.stringify(marcacoes), observacao, user.id],
    );
  }
  await auditar('rh_ponto', usuarioId, 'PONTO', antes ? { data, marcacoes: antes.marcacoes } : null, { pessoa: f.nome, data, marcacoes });
  avisar('rh', usuarioId);
}));

// Ajuste do banco (crédito ou débito em horas) com motivo.
rotasRH.post('/rh/creditos', mutacao(async ({ q, user, auditar, avisar }, req) => {
  const usuarioId = id(req.body.usuario_id, 'Pessoa');
  exigirAlterarPessoa(user, usuarioId);
  const f = await funcionarioOu404(q, usuarioId);
  const horas = decimal(req.body.horas, 'Horas', { min: -999, max: 999 });
  if (!horas) throw erro(400, 'Informe as horas do ajuste (negativo desconta).');
  const motivoTxt = texto(req.body.motivo, 'Motivo', { max: 300, obrigatorio: true });
  const c = (await q.query(
    `insert into rh_creditos (usuario_id, data, horas, tipo, motivo, criado_por) values ($1, $2, $3, 'AJUSTE', $4, $5) returning id`,
    [usuarioId, dataISO(req.body.data, 'Data'), horas, motivoTxt, user.id],
  )).rows[0];
  await auditar('rh_credito', c.id, 'AJUSTE', null, { pessoa: f.nome, horas }, motivoTxt);
  avisar('rh', usuarioId);
  return { status: 201, corpo: { id: c.id } };
}));

// ---------------- Pedidos ----------------

const PEDIDO_SQL = `select p.id, p.usuario_id, u.nome as pessoa, p.tipo, p.inicio::text as inicio, p.fim::text as fim, p.horas, p.motivo,
    p.documento_id, p.estado, p.gestor_id, g.nome as gestor_nome, p.diretor_id, d.nome as diretor_nome, p.historico, p.criado_em, p.versao
  from rh_pedidos p join usuarios u on u.id = p.usuario_id left join usuarios g on g.id = p.gestor_id left join usuarios d on d.id = p.diretor_id`;

// O pedido espera esta pessoa ($1 id, $2 é do RH, $3 é ADM)?
export const DECIDE_PEDIDO_SQL = `(p.usuario_id <> $1 and (
    (p.estado = 'PENDENTE_RH' and $2)
    or (p.estado = 'PENDENTE_GESTOR' and pode_aprovar_por(p.gestor_id, $1))
    or (p.estado = 'PENDENTE_DIRETOR' and (pode_aprovar_por(p.diretor_id, $1) or (p.diretor_id is null and $3)))))`;

// Próximo passo depois de "atual" (null = começo). Sem Gestor, o passo dele é pulado; a prova sem Gestor vai ao Diretor.
export function proximoEstado(tipo, atual, { gestor_id: gestor }) {
  const passos = FLUXO[tipo].length === 1 && FLUXO[tipo][0] === 'GESTOR' && !gestor ? ['DIRETOR'] : FLUXO[tipo];
  const restantes = atual ? passos.slice(passos.indexOf(PASSO_DO_ESTADO[atual]) + 1) : passos;
  const proximo = restantes.find((p) => p !== 'GESTOR' || gestor);
  return proximo ? ESTADO_DO_PASSO[proximo] : 'APROVADO';
}

async function saldoMinutos(q, f) {
  const hoje = hojeISO();
  const b = await dadosDoBanco(q, f, hoje, hoje);
  // Folgas ainda em aprovação já ocupam o saldo.
  const pend = Number((await q.query(
    `select coalesce(sum(horas), 0) as h from rh_pedidos where usuario_id = $1 and tipo = 'FOLGA' and estado like 'PENDENTE%'`, [f.usuario_id],
  )).rows[0].h);
  return { saldo: b.saldo + b.futuros, pendente: Math.round(pend * 60) };
}

// Quem é avisado quando o pedido chega num passo.
async function idsDoPasso(q, p) {
  if (p.estado === 'PENDENTE_RH') return (await idsComArea(q, 'rh')).filter((x) => x !== p.usuario_id);
  if (p.estado === 'PENDENTE_GESTOR') return [p.gestor_id];
  if (p.estado === 'PENDENTE_DIRETOR') return p.diretor_id ? [p.diretor_id] : (await q.query('select id from usuarios where ativo and adm')).rows.map((x) => x.id);
  return [];
}

rotasRH.get('/rh/pedidos', async (req, res) => {
  const db = await obterBanco();
  const escopo = ['meus', 'aprovar', 'todos'].includes(req.query.escopo) ? req.query.escopo : 'meus';
  if (escopo === 'todos' && !ehRH(req.user)) throw erro(403, 'A lista de todos os pedidos fica para o grupo RH.');
  const onde = { meus: 'p.usuario_id = $1', aprovar: `p.estado like 'PENDENTE%' and ${DECIDE_PEDIDO_SQL}`, todos: 'true' }[escopo];
  const params = escopo === 'aprovar' ? [req.user.id, ehRH(req.user), req.user.adm] : escopo === 'meus' ? [req.user.id] : [];
  const r = (await db.query(`${PEDIDO_SQL} where ${onde} order by p.criado_em desc limit 500`, params)).rows;
  res.json(r.map((p) => ({ ...p, pode_cancelar: p.estado.startsWith('PENDENTE') ? p.usuario_id === req.user.id || ehRH(req.user) : p.estado === 'APROVADO' && ehRH(req.user) })));
});

rotasRH.post('/rh/pedidos', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const f = await funcionarioOu404(q, user.id);
  if (f.desligamento && f.desligamento < hojeISO()) throw erro(400, 'Seu cadastro no RH está desligado.');
  const tipo = opcao(req.body.tipo, Object.keys(TIPOS_PEDIDO), 'Tipo do pedido');
  const inicio = dataISO(req.body.inicio, tipo === 'FERIAS' ? 'Primeiro dia das férias' : 'Data');
  let fim = inicio;
  let horas = null;
  const jornadas = (await q.query(
    `select inicio::text as inicio, dias_semana, to_char(entrada, 'HH24:MI') as entrada, to_char(intervalo_inicio, 'HH24:MI') as intervalo_inicio,
            to_char(intervalo_fim, 'HH24:MI') as intervalo_fim, to_char(saida, 'HH24:MI') as saida from rh_jornadas where usuario_id = $1`, [f.usuario_id],
  )).rows;
  const jornada = jornadaNaData(jornadas, inicio);
  if (tipo === 'FERIAS') {
    fim = somarDias(inicio, DIAS_FERIAS - 1);
    if (f.admissao && inicio < somarDias(f.admissao, 365)) throw erro(400, `As primeiras férias só depois de 1 ano da admissão (${br(f.admissao)}).`);
    if (fim.slice(0, 4) !== inicio.slice(0, 4)) throw erro(400, 'As férias não podem passar de 31/12: escolha outro início.');
  } else if (tipo === 'ATESTADO') {
    fim = dataISO(req.body.fim, 'Último dia', { obrigatorio: false }) || inicio;
    if (fim < inicio) throw erro(400, 'O último dia precisa ser igual ou depois do primeiro.');
    if (fim === inicio) horas = decimal(req.body.horas, 'Horas (vazio = dia inteiro)', { obrigatorio: false, min: 0.5, max: 24 });
  } else {
    const previsto = minutosPrevistos(jornada, inicio) / 60;
    if (!previsto) throw erro(400, `${br(inicio)} não é dia de trabalho na sua jornada.`);
    horas = decimal(req.body.horas, 'Horas', { min: 0.5, max: previsto });
    if (Math.round(horas * 2) !== horas * 2) throw erro(400, 'As horas vão de meia em meia hora (ex.: 1,5).');
    if (tipo === 'PROVA') {
      const limite = limiteProva(f.vinculo, jornada);
      if (horas > limite) throw erro(400, `O dia de prova vai até ${String(limite).replace('.', ',')} h.`);
    } else {
      const s = await saldoMinutos(q, f);
      if (s.saldo - s.pendente < horas * 60) {
        throw erro(400, `Saldo do banco insuficiente: você tem ${horasTxt(s.saldo - s.pendente)} livres${s.pendente ? ` (${horasTxt(s.pendente)} já em folgas pedidas)` : ''}.`);
      }
    }
  }
  const documentoId = idOpcional(req.body.documento_id, 'Comprovante');
  if (['ATESTADO', 'PROVA'].includes(tipo) && !documentoId) throw erro(400, 'Anexe o comprovante.');
  if (documentoId) {
    const doc = (await q.query('select enviado_por, entidade from documentos where id = $1 and ativo', [documentoId])).rows[0];
    if (!doc || doc.enviado_por !== user.id || doc.entidade) throw erro(400, 'Envie o comprovante de novo.');
  }
  const conflito = (await q.query(
    `select tipo, inicio::text as inicio from rh_pedidos where usuario_id = $1 and estado not in ('RECUSADO', 'CANCELADO')
       and tipo = 'FERIAS' and daterange(inicio, fim, '[]') && daterange($2::date, $3::date, '[]') limit 1`, [f.usuario_id, inicio, fim],
  )).rows[0];
  if (conflito) throw erro(400, `Já existe pedido de férias que começa em ${br(conflito.inicio)} nesse período.`);
  const gestor = f.gestor_id && f.gestor_id !== f.usuario_id ? f.gestor_id : null;
  const diretor = f.diretor_id && f.diretor_id !== f.usuario_id ? f.diretor_id : null;
  const estado = proximoEstado(tipo, null, { gestor_id: gestor });
  const p = (await q.query(
    `insert into rh_pedidos (usuario_id, tipo, inicio, fim, horas, motivo, documento_id, estado, gestor_id, diretor_id, historico, criado_por)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $1) returning *`,
    [f.usuario_id, tipo, inicio, fim, horas, textoLongo(req.body.motivo, 'Observação', { max: 1000 }), documentoId, estado, gestor, diretor,
      JSON.stringify([{ quando: new Date().toISOString(), quem: user.nome, acao: 'Pediu' }])],
  )).rows[0];
  if (documentoId) await q.query(`update documentos set entidade = 'rh_pedido', entidade_id = $2 where id = $1`, [documentoId, p.id]);
  await notificar(await idsDoPasso(q, p), {
    titulo: `${TIPOS_PEDIDO[tipo]} de ${f.nome} para aprovar`, texto: `${br(inicio)}${fim !== inicio ? ` a ${br(fim)}` : ''}${horas ? ` · ${String(horas).replace('.', ',')} h` : ''}`,
    link: estado === 'PENDENTE_RH' ? 'rh?aba=pedidos' : 'aprovacoes?tipo=rh',
  });
  await auditar('rh_pedido', p.id, 'CRIAR', null, { tipo, inicio, fim, horas });
  avisar('rh_pedido', p.id);
  return { status: 201, corpo: { id: p.id, estado } };
}));

rotasRH.post('/rh/pedidos/:id/decidir', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const pid = id(req.params.id);
  const p = (await q.query(`${PEDIDO_SQL} where p.id = $4 and p.estado like 'PENDENTE%' and ${DECIDE_PEDIDO_SQL} for update of p`,
    [user.id, ehRH(user), user.adm, pid])).rows[0];
  if (!p) throw erro(403, 'Este pedido já foi decidido ou não espera a sua decisão. A tela foi atualizada.');
  if (Number(req.body.versao) !== p.versao) throw erro(409, 'Outra pessoa mexeu neste pedido. A tela foi atualizada; confira e repita.');
  const aprovar = bool(req.body.aprovar);
  const motivoTxt = texto(req.body.motivo, 'Motivo', { max: 500, obrigatorio: !aprovar });
  const estado = aprovar ? proximoEstado(p.tipo, p.estado, p) : 'RECUSADO';
  const f = await funcionarioOu404(q, p.usuario_id);
  if (estado === 'APROVADO' && p.tipo === 'FOLGA') {
    const s = await saldoMinutos(q, f);
    // O saldo livre já desconta esta folga (ela está pendente): confere só que não ficou negativo.
    if (s.saldo - s.pendente < 0) throw erro(400, `${f.nome} não tem mais saldo para esta folga (${horasTxt(s.saldo - s.pendente + Math.round(Number(p.horas) * 60))} livres). Recuse o pedido.`);
    await q.query(
      `insert into rh_creditos (usuario_id, data, horas, tipo, motivo, pedido_id, criado_por) values ($1, $2, $3, 'FOLGA', $4, $5, $6)`,
      [p.usuario_id, p.inicio, -Number(p.horas), `Folga de ${br(p.inicio)}`, p.id, user.id],
    );
  }
  const historico = [...(p.historico || []), { quando: new Date().toISOString(), quem: user.nome, acao: aprovar ? 'Aprovou' : 'Recusou', motivo: motivoTxt }];
  await q.query('update rh_pedidos set estado = $2, historico = $3, atualizado_em = now(), versao = versao + 1 where id = $1', [p.id, estado, JSON.stringify(historico)]);
  const rotulo = `${TIPOS_PEDIDO[p.tipo]} de ${br(p.inicio)}${p.fim !== p.inicio ? ` a ${br(p.fim)}` : ''}`;
  if (estado === 'APROVADO') await avisarAusenciaNosProjetos(q, notificar, p.id);
  if (estado === 'APROVADO' || estado === 'RECUSADO') {
    await notificar([p.usuario_id], { titulo: `${rotulo}: ${estado === 'APROVADO' ? 'aprovado' : 'recusado'}`, texto: motivoTxt ? `Motivo: ${motivoTxt}` : '', link: 'meu-rh?aba=pedidos' });
  } else {
    await notificar(await idsDoPasso(q, { ...p, estado }), { titulo: `${TIPOS_PEDIDO[p.tipo]} de ${p.pessoa} para aprovar`, texto: rotulo, link: 'aprovacoes?tipo=rh' });
  }
  await auditar('rh_pedido', p.id, aprovar ? 'APROVAR' : 'RECUSAR', { estado: p.estado }, { estado }, motivoTxt);
  avisar('rh_pedido', p.id);
  return { corpo: { estado } };
}));

// Cancelar: quem pediu (ainda em aprovação) ou o RH. Folga já aprovada devolve as horas ao banco.
rotasRH.post('/rh/pedidos/:id/cancelar', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const p = (await q.query(`${PEDIDO_SQL} where p.id = $1 for update of p`, [id(req.params.id)])).rows[0];
  if (!p) throw erro(404, 'Pedido não encontrado.');
  const pendente = p.estado.startsWith('PENDENTE');
  if (!(pendente && (p.usuario_id === user.id || ehRH(user))) && !(p.estado === 'APROVADO' && ehRH(user))) {
    throw erro(403, pendente ? 'Só quem pediu ou o RH cancela este pedido.' : 'Só o RH cancela um pedido já aprovado.');
  }
  if (p.estado === 'APROVADO' && p.usuario_id === user.id && !user.adm) throw erro(403, 'Outra pessoa do RH cancela o seu pedido já aprovado.');
  const motivoTxt = texto(req.body.motivo, 'Motivo', { max: 500, obrigatorio: p.estado === 'APROVADO' });
  if (p.estado === 'APROVADO' && p.tipo === 'FOLGA') {
    await q.query(
      `insert into rh_creditos (usuario_id, data, horas, tipo, motivo, pedido_id, criado_por) values ($1, $2, $3, 'ESTORNO_FOLGA', $4, $5, $6)`,
      [p.usuario_id, p.inicio, Number(p.horas), `Folga de ${br(p.inicio)} cancelada: ${motivoTxt}`, p.id, user.id],
    );
  }
  const historico = [...(p.historico || []), { quando: new Date().toISOString(), quem: user.nome, acao: 'Cancelou', motivo: motivoTxt }];
  await q.query(`update rh_pedidos set estado = 'CANCELADO', historico = $2, atualizado_em = now(), versao = versao + 1 where id = $1`, [p.id, JSON.stringify(historico)]);
  // Ausência que já tinha mudado as datas de algum cronograma: as datas voltam e o Gerente é avisado.
  for (const c of (await q.query(
    `select c.id, c.nome, c.gerente_id, c.diretor_id from eng_ausencias a join centros_custo c on c.id = a.centro_id where a.pedido_id = $1 and a.estado = 'APLICADA'`, [p.id],
  )).rows) {
    await recalcular(q, c.id);
    avisar('cronograma', c.id);
    const quem = c.gerente_id && c.gerente_id !== p.usuario_id ? c.gerente_id : c.diretor_id;
    if (quem) await notificar([quem], { titulo: `${TIPOS_PEDIDO[p.tipo]} de ${p.pessoa} cancelada: as datas de ${c.nome} voltaram`, texto: motivoTxt ? `Motivo: ${motivoTxt}` : '', link: `cronograma?id=${c.id}`, email: false });
  }
  if (p.usuario_id !== user.id) {
    await notificar([p.usuario_id], { titulo: `${TIPOS_PEDIDO[p.tipo]} de ${br(p.inicio)} cancelado pelo RH`, texto: motivoTxt ? `Motivo: ${motivoTxt}` : '', link: 'meu-rh?aba=pedidos' });
  }
  await auditar('rh_pedido', p.id, 'CANCELAR', { estado: p.estado }, { estado: 'CANCELADO' }, motivoTxt);
  avisar('rh_pedido', p.id);
}));

// Meu RH: cadastro, saldo do banco e férias por ano.
rotasRH.get('/rh/eu', async (req, res) => {
  const db = await obterBanco();
  const f = (await db.query('select usuario_id from rh_funcionarios where usuario_id = $1', [req.user.id])).rows[0];
  if (!f) return res.json({ funcionario: null });
  const ff = await funcionarioOu404(db, req.user.id);
  const hoje = hojeISO();
  const b = await dadosDoBanco(db, ff, hoje, hoje);
  const jornada = jornadaNaData(b.jornadas, hoje);
  const ferias = (await db.query(
    `select extract(year from inicio)::int as ano, sum(fim - inicio + 1)::int as dias from rh_pedidos
      where usuario_id = $1 and tipo = 'FERIAS' and estado = 'APROVADO' group by 1 order by 1 desc`, [req.user.id],
  )).rows;
  res.json({
    funcionario: {
      nome: ff.nome, cargo: ff.cargo, setor: ff.setor, vinculo: ff.vinculo, admissao: ff.admissao, matricula: ff.matricula,
      gestor: ff.gestor_id ? (await db.query('select nome from usuarios where id = $1', [ff.gestor_id])).rows[0]?.nome : null,
      diretor: ff.diretor_id ? (await db.query('select nome from usuarios where id = $1', [ff.diretor_id])).rows[0]?.nome : null,
    },
    saldo: b.saldo, futuros: b.futuros, jornada, ferias, limite_prova: limiteProva(ff.vinculo, jornada),
  });
});

// ---------------- Folha do mês ----------------

const FOLHA_SQL = `select fo.id, to_char(fo.mes, 'YYYY-MM') as mes, fo.estado, fo.aprovador_id, a.nome as aprovador_nome, fo.total, fo.itens,
    fo.criado_por, c.nome as criado_por_nome, fo.criado_em, fo.decidido_em, d.nome as decidido_por_nome, fo.motivo, fo.versao
  from rh_folhas fo left join usuarios a on a.id = fo.aprovador_id left join usuarios c on c.id = fo.criado_por left join usuarios d on d.id = fo.decidido_por`;
export const DECIDE_FOLHA_SQL = `(fo.estado = 'AGUARDANDO_DIRETOR' and fo.criado_por <> $1
  and (pode_aprovar_por(fo.aprovador_id, $1) or (fo.aprovador_id is null and $2)))`;

async function aprovadorFolha(q) {
  const r = (await q.query(`select valor from rh_config where chave = 'aprovador_folha'`)).rows[0];
  return r?.valor?.usuario_id || null;
}

// Funcionários ativos no mês com o salário vigente no último dia.
async function itensDaFolha(q, mes) {
  const [a, m] = mes.split('-').map(Number);
  const de = `${mes}-01`;
  const ate = new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
  const r = (await q.query(
    `select f.usuario_id, u.nome, f.vinculo,
            (select s.salario from rh_salarios s where s.usuario_id = f.usuario_id and s.inicio <= $2 order by s.inicio desc limit 1) as salario
       from rh_funcionarios f join usuarios u on u.id = f.usuario_id
      where (f.admissao is null or f.admissao <= $2) and (f.desligamento is null or f.desligamento >= $1)
      order by u.nome`, [de, ate],
  )).rows;
  return r.map((x) => ({ ...x, salario: x.salario == null ? null : Number(x.salario) }));
}

rotasRH.get('/rh/folhas', async (req, res) => {
  const db = await obterBanco();
  const rh = ehRH(req.user);
  const r = (await db.query(
    `${FOLHA_SQL} where $3 or ${DECIDE_FOLHA_SQL} or fo.aprovador_id = $1 order by fo.mes desc, fo.id desc limit 60`,
    [req.user.id, req.user.adm, rh],
  )).rows;
  const decide = new Set((await db.query(`select fo.id from rh_folhas fo where ${DECIDE_FOLHA_SQL}`, [req.user.id, req.user.adm])).rows.map((x) => x.id));
  res.json(r.map((x) => ({ ...x, decide: decide.has(x.id) })));
});

rotasRH.get('/rh/folhas/previa', exigirRH, async (req, res) => {
  const db = await obterBanco();
  const mes = /^\d{4}-\d{2}$/.test(String(req.query.mes || '')) ? req.query.mes : hojeISO().slice(0, 7);
  const itens = await itensDaFolha(db, mes);
  const aprovador = await aprovadorFolha(db);
  res.json({ mes, itens, total: itens.reduce((s, x) => s + (x.salario || 0), 0), aprovador_id: aprovador });
});

rotasRH.post('/rh/folhas', exigirRH, mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const mes = String(req.body.mes || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) throw erro(400, 'Escolha o mês da folha (AAAA-MM).');
  const itens = await itensDaFolha(q, mes);
  if (!itens.length) throw erro(400, 'Nenhum funcionário ativo neste mês.');
  const sem = itens.filter((x) => x.salario == null).map((x) => x.nome);
  if (sem.length) throw erro(400, `Cadastre o salário de ${sem.join(', ')} antes de gerar a folha.`);
  let aprovador = await aprovadorFolha(q);
  if (aprovador === user.id) aprovador = null; // quem gera não aprova: vai ao ADM
  const total = Math.round(itens.reduce((s, x) => s + x.salario * 100, 0)) / 100;
  let fo;
  try {
    fo = (await q.query(
      `insert into rh_folhas (mes, aprovador_id, total, itens, criado_por) values ($1, $2, $3, $4, $5) returning id`,
      [`${mes}-01`, aprovador, total, JSON.stringify(itens), user.id],
    )).rows[0];
  } catch (e) {
    if (e.code === '23505') throw erro(409, `A folha de ${mes.split('-').reverse().join('/')} já foi gerada. Se foi recusada, gere de novo depois da recusa.`);
    throw e;
  }
  const destino = aprovador ? [aprovador] : (await q.query('select id from usuarios where ativo and adm and id <> $1', [user.id])).rows.map((x) => x.id);
  await notificar(destino, { titulo: `Folha de ${mes.split('-').reverse().join('/')} para aprovar`, texto: `${itens.length} pessoas · total ${total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`, link: 'aprovacoes?tipo=folha' });
  await auditar('rh_folha', fo.id, 'GERAR', null, { mes, pessoas: itens.length, total });
  avisar('rh_folha', fo.id);
  return { status: 201, corpo: { id: fo.id } };
}));

// 5º dia útil do mês seguinte (vencimento do salário pela CLT).
async function quintoDiaUtil(q, mes) {
  const [a, m] = mes.split('-').map(Number);
  const prox = new Date(Date.UTC(a, m, 1)).toISOString().slice(0, 10);
  // Para o salário, o sábado conta como dia útil; domingo e feriado, não.
  const cal = calendarioDeTrabalho({ diasSemana: [1, 2, 3, 4, 5, 6], feriados: await datasDeFeriado(q, prox, somarDias(prox, 40)) });
  return cal.somarDiasUteis(cal.proximoUtil(prox), 4);
}

rotasRH.post('/rh/folhas/:id/decidir', mutacao(async (ctx, req) => {
  const { q, user, auditar, avisar, notificar } = ctx;
  const fo = (await q.query(`${FOLHA_SQL} where fo.id = $3 and ${DECIDE_FOLHA_SQL} for update of fo`, [user.id, user.adm, id(req.params.id)])).rows[0];
  if (!fo) throw erro(403, 'Esta folha já foi decidida ou não espera a sua aprovação. A tela foi atualizada.');
  const aprovar = bool(req.body.aprovar);
  const motivoTxt = texto(req.body.motivo, 'Motivo', { max: 500, obrigatorio: !aprovar });
  const estado = aprovar ? 'APROVADA' : 'RECUSADA';
  await q.query('update rh_folhas set estado = $2, decidido_por = $3, decidido_em = now(), motivo = $4, versao = versao + 1 where id = $1',
    [fo.id, estado, user.id, motivoTxt]);
  if (aprovar) {
    const vencimento = await quintoDiaUtil(q, fo.mes);
    for (const it of fo.itens) {
      await garantirTituloFolha(ctx, { folhaId: fo.id, mes: fo.mes, usuarioId: it.usuario_id, nome: it.nome, vinculo: it.vinculo, salario: it.salario, vencimento });
    }
    const fin = await idsComArea(q, 'financeiro');
    await notificar(fin, { titulo: `Folha de ${fo.mes.split('-').reverse().join('/')} aprovada: ${fo.itens.length} salários em Contas a pagar`, link: 'pagamentos' });
  }
  await notificar([fo.criado_por], { titulo: `Folha de ${fo.mes.split('-').reverse().join('/')} ${aprovar ? 'aprovada' : 'recusada'}`, texto: motivoTxt ? `Motivo: ${motivoTxt}` : '', link: 'rh?aba=folha' });
  await auditar('rh_folha', fo.id, aprovar ? 'APROVAR' : 'RECUSAR', { estado: fo.estado }, { estado }, motivoTxt);
  avisar('rh_folha', fo.id);
  return { corpo: { estado } };
}));

// ---------------- Ajustes do RH ----------------

rotasRH.get('/rh/config', exigirRH, async (req, res) => {
  const db = await obterBanco();
  const aprovador = await aprovadorFolha(db);
  res.json({ aprovador_folha_id: aprovador });
});

rotasRH.put('/rh/config', exigirRH, mutacao(async ({ q, user, auditar }, req) => {
  const aprovador = idOpcional(req.body.aprovador_folha_id, 'Diretor que aprova a folha');
  if (aprovador && !(await q.query('select 1 from usuarios where id = $1 and ativo', [aprovador])).rows.length) throw erro(400, 'Escolha uma pessoa ativa.');
  await q.query(
    `insert into rh_config (chave, valor, atualizado_por) values ('aprovador_folha', $1, $2)
     on conflict (chave) do update set valor = $1, atualizado_por = $2, atualizado_em = now()`,
    [JSON.stringify({ usuario_id: aprovador }), user.id],
  );
  await auditar('rh_config', 0, 'ALTERAR', null, { aprovador_folha_id: aprovador });
}));

