// A responsabilidade fica no departamento RH, com separação entre autor e aprovador.
export async function responsaveisPontoRh(q,excluir=[]){
  const c=(await q.query('select gerente_id,diretor_id from centros_custo where ativo and departamento and aprova_ponto_rh')).rows[0];
  if(!c)return [];
  const ids=[...new Set([c.gerente_id,c.diretor_id].filter(id=>id&&!excluir.includes(id)))];
  return (await q.query('select id from usuarios where id=any($1::int[]) and ativo and not excluido',[ids])).rows.map(u=>u.id);
}
export const DECIDE_AJUSTE_PONTO_SQL=(alias='a',uid='$1')=>`(${alias}.estado='PENDENTE' and ${alias}.usuario_id<>${uid} and coalesce(${alias}.criado_por,${alias}.usuario_id)<>${uid}
  and exists(select 1 from centros_custo cp join usuarios up on up.id=${uid} and up.ativo and not up.excluido
    where cp.ativo and cp.departamento and cp.aprova_ponto_rh and (${uid}=cp.gerente_id or ${uid}=cp.diretor_id)))`;
