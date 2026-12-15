// Previsto de cada pessoa (decisão de 09/12/2026): a Planilha de Horas substitui a jornada antiga.
// A lista de cada pessoa tem as jornadas antigas (em ordem de início) e depois as versões da planilha
// (em ordem de vigência e de gravação): jornadaNaData pega a de maior início, e no empate a planilha.
// Também carrega os eventos (ADM › Configurações) que mexem no banco de horas e no calendário.

const JORNADAS_SQL = `select usuario_id, inicio::text as inicio, dias_semana, to_char(entrada, 'HH24:MI') as entrada,
    to_char(intervalo_inicio, 'HH24:MI') as intervalo_inicio, to_char(intervalo_fim, 'HH24:MI') as intervalo_fim, to_char(saida, 'HH24:MI') as saida
  from rh_jornadas where usuario_id = any($1::int[]) order by inicio`;
const PLANILHAS_SQL = `select id, usuario_id, vigencia::text as inicio, vigencia_fim::text as fim, periodo, blocos, minutos_dia
  from rh_planilhas where usuario_id = any($1::int[]) and excluido_em is null order by vigencia, id`;

export async function jornadasDe(q, ids) {
  const mapa = new Map();
  const lista = [...new Set(ids.filter(Boolean).map(Number))];
  if (!lista.length) return mapa;
  const add = (j) => { if (!mapa.has(j.usuario_id)) mapa.set(j.usuario_id, []); mapa.get(j.usuario_id).push(j); };
  for (const j of (await q.query(JORNADAS_SQL, [lista])).rows) add(j);
  for (const p of (await q.query(PLANILHAS_SQL, [lista])).rows) add({ ...p, planilha: true });
  return mapa;
}

export const jornadasDaPessoa = async (q, usuarioId) => (await jornadasDe(q, [usuarioId])).get(Number(usuarioId)) || [];

// Eventos ativos que cruzam o período, com as regras do tipo.
export async function eventosNoPeriodo(q, de, ate) {
  return (await q.query(
    `select e.id, e.titulo, e.usuario_id, e.data::text as data, e.data_fim::text as data_fim,
            to_char(e.hora_inicio, 'HH24:MI') as hora_inicio, to_char(e.hora_fim, 'HH24:MI') as hora_fim, e.descricao,
            t.id as tipo_id, t.nome as tipo_nome, t.modo, t.abona, t.dobra, t.cor, t.icone, t.organizador
       from rh_eventos e join rh_tipos_evento t on t.id = e.tipo_id
      where e.ativo and e.data <= $2 and e.data_fim >= $1 order by e.data, e.hora_inicio nulls first, e.id`, [de, ate],
  )).rows;
}

// Eventos que valem para a pessoa: os dela e os de todos (sem pessoa).
export const eventosDaPessoa = (eventos, usuarioId) => eventos.filter((e) => !e.usuario_id || e.usuario_id === Number(usuarioId));
