import {conviteFerias} from './rh-carta-ferias.js';
import {destinatariosCalendarioRh} from './rh-destinatarios-calendario.js';
import {enfileirarEmail} from './avisos.js';
export async function enviarConviteAusenciaRh(q,p,{remetente,calendario=null,cancelado=false}){
  if(!calendario)calendario=await destinatariosCalendarioRh(q,p,{remetente});
  const nome=calendario.funcionario.nome,tipo=p.tipo==='FERIAS'?'Férias':p.aviso_ausencia?'Ausência':'Folga';
  const convite=conviteFerias({uid:`${p.tipo==='FERIAS'?'ferias':'folga'}-${p.id}@innomaker`,inicio:p.inicio,fim:p.fim,resumo:`${tipo}: ${nome}`,descricao:`${tipo} ${cancelado?'cancelada':'aprovada'} de ${nome}. ${p.motivo||''}`,organizador:calendario.organizador,participantes:calendario.participantes,periodos:p.tipo==='FOLGA'?p.periodos:null,cancelado});
  for(const d of calendario.participantes)await enfileirarEmail(q,d.email,`[Innomaker] ${tipo} ${cancelado?'cancelada':'aprovada'}: ${nome}`,`${tipo} de ${nome}: ${p.inicio.split('-').reverse().join('/')} a ${p.fim.split('-').reverse().join('/')}. ${cancelado?'O convite cancela a marcação anterior.':'O convite contém os períodos aprovados.'}`,{convite});
}
