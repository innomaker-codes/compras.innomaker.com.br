export const CHAVE_EMAIL_RH='rh_email_geral';
export async function destinatariosCalendarioRh(q,p,{remetente=''}={}){
  const f=(await q.query(`select f.usuario_id,f.setor,f.departamento,coalesce(nullif(x.dados->>'nome_completo',''),u.nome) as nome,u.email
    from rh_funcionarios f join usuarios u on u.id=f.usuario_id left join rh_fichas x on x.usuario_id=f.usuario_id where f.usuario_id=$1`,[p.usuario_id])).rows[0];
  const chefias=[!p.aviso_ausencia&&p.gestor_id,p.tipo==='FERIAS'&&p.diretor_id].filter(Boolean);
  const pessoas=(await q.query('select id,nome,email from usuarios where id=any($1::int[]) and ativo and not excluido',[[...chefias,p.rh_aprovador_id].filter(Boolean)])).rows;
  const emailRh=(await q.query('select valor from configuracoes where chave=$1',[CHAVE_EMAIL_RH])).rows[0]?.valor||'';
  const rh=pessoas.find(u=>u.id===p.rh_aprovador_id);
  const lista=[f,...pessoas.filter(u=>chefias.includes(u.id)),...(emailRh?[{nome:'RH Innomaker',email:emailRh}]:rh?[rh]:[])].filter(Boolean);
  const participantes=[...new Map(lista.filter(p=>p.email).map(p=>[p.email.toLowerCase(),{nome:p.nome,email:p.email}])).values()];
  const ids=[...new Set([p.usuario_id,...chefias,p.rh_aprovador_id].filter(Boolean))];
  const m=String(remetente).match(/<([^>]+)>/),organizador={nome:'RH Innomaker',email:emailRh||rh?.email||(m?m[1]:remetente)||f?.email};
  return {funcionario:f,participantes,ids,organizador};
}
