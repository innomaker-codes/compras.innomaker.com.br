const FLUXO={FERIAS:['RH','GESTOR','DIRETOR'],FOLGA:['RH','GESTOR'],ATESTADO:['RH'],PROVA:['GESTOR']};
const ESTADOS={RH:'PENDENTE_RH',GESTOR:'PENDENTE_GESTOR',DIRETOR:'PENDENTE_DIRETOR'};
export function proximoEstadoPedido(tipo,atual,p){
  if(p.aviso_ausencia)return atual==='PENDENTE_RH'?'APROVADO':'PENDENTE_RH';
  const pessoal=['FERIAS','FOLGA'].includes(tipo),etapas=tipo==='PROVA'&&!p.gestor_id?['DIRETOR']:FLUXO[tipo];
  const inicio=atual?etapas.indexOf(atual.replace('PENDENTE_',''))+1:0;
  for(const etapa of etapas.slice(inicio)){
    if(pessoal&&etapa==='RH'&&p.solicitante_rh)continue;
    if(pessoal&&etapa==='GESTOR'&&p.usuario_id&&p.usuario_id===p.gestor_id)continue;
    if(pessoal&&etapa==='DIRETOR'&&p.usuario_id&&p.usuario_id===p.diretor_id)continue;
    if(etapa==='DIRETOR'&&p.gestor_id&&p.gestor_id===p.diretor_id)continue;
    // A falta de responsável não equivale à aprovação de uma etapa.
    if(!pessoal&&etapa==='GESTOR'&&!p.gestor_id)return 'PENDENTE_DIRETOR';
    return ESTADOS[etapa];
  }
  return 'APROVADO';
}

export async function responsaveisPedidoRh(q,f,anterior={}){
  const departamentos=(await q.query(`select c.id,c.nome,c.gerente_id,c.diretor_id from centros_custo c where c.departamento and c.ativo
    and (($1::int is not null and c.id=$1) or ($1::int is null and lower(trim(c.nome))=lower(trim($2))))`,[f.centro_id||null,f.departamento||''])).rows;
  const d=departamentos.length===1?departamentos[0]:null;
  const gestor=d?d.gerente_id:f.centro_id?null:f.gestor_id||(f.departamento?anterior.gestor_id:null)||null,diretor=d?d.diretor_id:f.centro_id?null:f.diretor_id||(f.departamento?anterior.diretor_id:null)||null;
  const ativos=new Set((await q.query('select id from usuarios where id=any($1::int[]) and ativo and not excluido',[[gestor,diretor].filter(Boolean)])).rows.map(u=>u.id));
  return {gestor_id:ativos.has(gestor)?gestor:null,diretor_id:ativos.has(diretor)?diretor:null};
}
