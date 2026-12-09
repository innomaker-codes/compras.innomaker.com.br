// Ausências da equipe no cronograma (decisões de 09/12/2026).
//  - Contam as ausências de dia inteiro já aprovadas no RH: férias, atestado sem horas e folga (ou
//    atestado em horas) que cobre todo o previsto do dia na jornada da pessoa. Folga de poucas horas
//    aparece no calendário, mas não empurra tarefa.
//  - Entra no projeto a ausência de quem tem tarefa aberta nele que cruza esses dias.
//  - As datas das tarefas só mudam quando o Gerente do projeto aprova (eng_ausencias APLICADA). Sem
//    decisão, ou com "manter as datas" (IGNORADA), a ausência fica só como aviso.
//  - Quem decide: o Gerente ou o Diretor do projeto (e substitutos) e o ADM; nunca a pessoa ausente.
//  - Atestado aparece como "Ausência", sem dizer o motivo.
import { jornadaNaData, minutosPrevistos, somarDias } from './rh-banco.js';

export const TIPO_AUSENCIA = { FERIAS: 'Férias', FOLGA: 'Folga', ATESTADO: 'Ausência' };

// Dias inteiros fora do trabalho num pedido aprovado (pedido: tipo, inicio, fim, horas).
export function diasInteiros(p, jornadas = []) {
  const dias = [];
  for (let d = p.inicio; d <= p.fim; d = somarDias(d, 1)) {
    if (p.tipo === 'FERIAS' || (p.tipo === 'ATESTADO' && p.horas == null)) dias.push(d);
    else if (['FOLGA', 'ATESTADO'].includes(p.tipo)) {
      const previsto = minutosPrevistos(jornadaNaData(jornadas, d), d);
      if (previsto > 0 && Math.round(Number(p.horas) * 60) >= previsto) dias.push(d);
    }
  }
  return dias;
}

const JORNADAS_SQL = `select usuario_id, inicio::text as inicio, dias_semana, to_char(entrada, 'HH24:MI') as entrada,
    to_char(intervalo_inicio, 'HH24:MI') as intervalo_inicio, to_char(intervalo_fim, 'HH24:MI') as intervalo_fim, to_char(saida, 'HH24:MI') as saida
  from rh_jornadas where usuario_id = any($1::int[])`;

async function jornadasDe(q, ids) {
  const mapa = new Map();
  if (!ids.length) return mapa;
  for (const j of (await q.query(JORNADAS_SQL, [ids])).rows) {
    if (!mapa.has(j.usuario_id)) mapa.set(j.usuario_id, []);
    mapa.get(j.usuario_id).push(j);
  }
  return mapa;
}

const PEDIDOS_SQL = `select p.id as pedido_id, p.usuario_id, u.nome, p.tipo, p.inicio::text as inicio, p.fim::text as fim, p.horas
  from rh_pedidos p join usuarios u on u.id = p.usuario_id
 where p.estado = 'APROVADO' and p.tipo in ('FERIAS', 'FOLGA', 'ATESTADO')`;

// Tarefas abertas (não feitas) do projeto com responsável e datas.
const TAREFAS_SQL = `select id, nome, responsavel_id, inicio::text as inicio, fim::text as fim, situacao
  from eng_tarefas where centro_id = $1 and not resumo and responsavel_id is not null and inicio is not null`;

// Ausências que entram no projeto, com a decisão (PENDENTE, APLICADA ou IGNORADA) e as tarefas atingidas.
export async function ausenciasDoProjeto(q, centroId) {
  const tarefas = (await q.query(TAREFAS_SQL, [centroId])).rows;
  const pessoas = [...new Set(tarefas.map((t) => t.responsavel_id))];
  const decisoes = new Map((await q.query(
    `select a.pedido_id, a.estado, a.motivo, a.decidido_em, u.nome as decidido_por_nome
       from eng_ausencias a left join usuarios u on u.id = a.decidido_por where a.centro_id = $1`, [centroId],
  )).rows.map((a) => [a.pedido_id, a]));
  const ids = [...new Set([...pessoas])];
  // Também as já aplicadas de quem não tem mais tarefa aberta (para poder desfazer).
  const aplicadas = [...decisoes.keys()];
  const pedidos = (await q.query(`${PEDIDOS_SQL} and (p.usuario_id = any($1::int[]) or p.id = any($2::int[])) order by p.inicio`, [ids, aplicadas])).rows;
  const jornadas = await jornadasDe(q, [...new Set(pedidos.map((p) => p.usuario_id))]);
  const lista = [];
  for (const p of pedidos) {
    const dias = diasInteiros(p, jornadas.get(p.usuario_id) || []);
    if (!dias.length) continue;
    const atingidas = tarefas.filter((t) => t.responsavel_id === p.usuario_id && t.situacao !== 'FEITO'
      && dias.some((d) => d >= t.inicio && d <= t.fim));
    const dec = decisoes.get(p.pedido_id);
    if (!dec && !atingidas.length) continue;
    lista.push({
      pedido_id: p.pedido_id, usuario_id: p.usuario_id, nome: p.nome, tipo: TIPO_AUSENCIA[p.tipo], inicio: p.inicio, fim: p.fim, dias,
      estado: dec?.estado || 'PENDENTE', motivo: dec?.motivo || '', decidido_por_nome: dec?.decidido_por_nome || null, decidido_em: dec?.decidido_em || null,
      tarefas: atingidas.map((t) => ({ id: t.id, nome: t.nome, inicio: t.inicio, fim: t.fim })),
    });
  }
  return lista;
}

// Dias de ausência aprovados pelo Gerente neste projeto, por pessoa (entram no recálculo das datas).
export async function diasAplicados(q, centroId) {
  const pedidos = (await q.query(
    `${PEDIDOS_SQL} and p.id in (select pedido_id from eng_ausencias where centro_id = $1 and estado = 'APLICADA')`, [centroId],
  )).rows;
  const jornadas = await jornadasDe(q, [...new Set(pedidos.map((p) => p.usuario_id))]);
  const mapa = new Map();
  for (const p of pedidos) {
    const dias = diasInteiros(p, jornadas.get(p.usuario_id) || []);
    mapa.set(p.usuario_id, [...(mapa.get(p.usuario_id) || []), ...dias]);
  }
  return mapa;
}

// Dias de um pedido (para simular a mudança antes da decisão).
export async function diasDoPedido(q, pedidoId) {
  const p = (await q.query(`${PEDIDOS_SQL} and p.id = $1`, [pedidoId])).rows[0];
  if (!p) return null;
  const jornadas = await jornadasDe(q, [p.usuario_id]);
  return { ...p, dias: diasInteiros(p, jornadas.get(p.usuario_id) || []) };
}

// Projetos em que a ausência atinge tarefa aberta da pessoa, com quem decide (Gerente; se o ausente for
// o Gerente, o Diretor).
export async function projetosAtingidos(q, pedidoId) {
  const p = await diasDoPedido(q, pedidoId);
  if (!p || !p.dias.length) return [];
  const r = (await q.query(
    `select distinct c.id, c.nome, c.gerente_id, c.diretor_id from eng_tarefas t join centros_custo c on c.id = t.centro_id
      where t.responsavel_id = $1 and not t.resumo and t.situacao <> 'FEITO' and t.inicio is not null
        and exists (select 1 from unnest($2::date[]) d where d between t.inicio and t.fim)`, [p.usuario_id, p.dias],
  )).rows;
  return r.map((c) => ({ ...c, decide_id: c.gerente_id && c.gerente_id !== p.usuario_id ? c.gerente_id : c.diretor_id, pessoa: p.nome, pedido: p }));
}

// Quem decide a ausência neste projeto: Gerente ou Diretor (com substitutos, pela lista "cuida" do login)
// e o ADM; nunca a pessoa ausente.
export const decideAusencia = (user, c, usuarioAusente) => Boolean(usuarioAusente !== user.id
  && (user.adm || [c.gerente_id, c.diretor_id].includes(user.id) || (user.cuida || []).includes(Number(c.id))));

// Ausências que esperam a decisão desta pessoa (número do menu Cronogramas): só como Gerente (ou como
// Diretor, quando o ausente é o Gerente), sem contar o ADM.
export async function ausenciasPendentes(q, user) {
  const centros = (await q.query(
    `select c.id, c.gerente_id, pode_aprovar_por(c.gerente_id, $1) as como_gerente, pode_aprovar_por(c.diretor_id, $1) as como_diretor
       from centros_custo c
      where exists (select 1 from eng_tarefas t where t.centro_id = c.id)
        and (pode_aprovar_por(c.gerente_id, $1) or pode_aprovar_por(c.diretor_id, $1))`, [user.id],
  )).rows;
  let n = 0;
  for (const c of centros) {
    for (const a of await ausenciasDoProjeto(q, c.id)) {
      if (a.estado !== 'PENDENTE' || a.usuario_id === user.id) continue;
      const ausenteEhGerente = !c.gerente_id || a.usuario_id === c.gerente_id;
      if ((c.como_gerente && !ausenteEhGerente) || (c.como_diretor && ausenteEhGerente)) n++;
    }
  }
  return n;
}
