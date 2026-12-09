// Todo login ativo é funcionário (decisão de 09/12/2026): a ficha nasce em branco e o RH preenche.
// Idempotente: só cria o que falta, nunca altera nem apaga uma ficha que já existe.
// Jornada padrão (segunda a sexta, 08:00–18:00, almoço das 12:00 às 13:00) "desde o início"
// (01/01/2000), para o banco de horas ter o previsto de cada dia; o RH ajusta em Jornada.
export const INICIO_PADRAO = '2000-01-01';

export async function garantirFuncionarios(q, usuarioId = null) {
  const novos = (await q.query(
    `insert into rh_funcionarios (usuario_id)
       select u.id from usuarios u
        where u.ativo and not u.excluido and ($1::int is null or u.id = $1::int)
          and not exists (select 1 from rh_funcionarios f where f.usuario_id = u.id)
     on conflict do nothing returning usuario_id`, [usuarioId],
  )).rows.map((x) => x.usuario_id);
  if (novos.length) {
    await q.query(
      `insert into rh_jornadas (usuario_id, inicio, dias_semana, entrada, intervalo_inicio, intervalo_fim, saida)
         select x, $2::date, '{1,2,3,4,5}', '08:00', '12:00', '13:00', '18:00' from unnest($1::int[]) as x
       on conflict do nothing`, [novos, INICIO_PADRAO],
    );
  }
  return novos;
}
