import {clienteConfigurado,TIPO_PARA_LA} from './pontofacil.js';
import {erro} from './http.js';

// Tanto o registro direto pelo RH quanto uma aprovação usam o mesmo transporte e a mesma cópia local.
export async function aplicarAjustePonto(q, {ajuste:a,funcionario:f,autor,notas}) {
  const cliente=clienteConfigurado();
  if(!cliente)throw erro(503,'A integração com o PontoFácil não está configurada. Nenhuma batida foi registrada.');
  const quando=a.hora ? `${a.data} ${a.hora}:00` : null;
  const momento=a.hora ? new Date(`${a.data}T${a.hora}:00-03:00`).toISOString() : null;
  try {
    if(a.acao==='INCLUIR') {
      const r=await cliente.incluir({employee_id:f.ponto_id,type:TIPO_PARA_LA[a.tipo],timestamp:quando,notes:notas});
      const idLa=Number(r?.id ?? r?.record?.id);
      if(!Number.isInteger(idLa)||idLa<=0)throw erro(502,'O PontoFácil não confirmou o identificador da batida. Atualize as batidas e confira antes de repetir.');
      await q.query(`insert into rh_batidas (id,pessoa_id,tipo,momento,data,hora,nota,editado_por,editado_em,registrado_em)
        values ($1,$2,$3,$4,$5,$6,$7,$8,now(),now()) on conflict (id) do nothing`,[idLa,f.ponto_id,a.tipo,momento,a.data,a.hora,notas,autor.nome]);
    } else if(a.acao==='ALTERAR') {
      await cliente.corrigir(a.batida_id,{type:TIPO_PARA_LA[a.tipo],timestamp:quando,notes:notas});
      await q.query('update rh_batidas set tipo=$2,momento=$3,data=$4,hora=$5,nota=$6,editado_por=$7,editado_em=now() where id=$1',[a.batida_id,a.tipo,momento,a.data,a.hora,notas,autor.nome]);
    } else {
      await cliente.apagar(a.batida_id);
      await q.query('delete from rh_batidas where id=$1',[a.batida_id]);
    }
  } catch(e) {
    if(e.status)throw e;
    throw erro(502,`${e.message} O registro não foi concluído; confira o ponto antes de repetir.`);
  }
}
