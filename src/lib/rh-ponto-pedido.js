import {erro,texto,id,idOpcional,dataISO,opcao,hojeISO} from './http.js';
import {pode} from './auth.js';
import {emBrasilia} from './pontofacil.js';
import {HORA_PONTO,conferirDiaPonto,diasDasBatidas,projetarBatidas} from './rh-ponto-conferencia.js';
import {jornadasDaPessoa} from './rh-jornadas.js';
import {jornadaNaData} from './rh-banco.js';

export async function prepararAjustePonto(q,user,body,{ignorarPedido=null}={}){
  const usuarioId=body.usuario_id?id(body.usuario_id,'Funcionário'):user.id;
  if(usuarioId!==user.id&&!pode(user,'rh')&&ignorarPedido==null)throw erro(403,'Somente RH e Admin podem registrar batidas de outra pessoa.');
  const f=(await q.query('select f.*,u.nome from rh_funcionarios f join usuarios u on u.id=f.usuario_id where f.usuario_id=$1',[usuarioId])).rows[0];
  if(!f?.ponto_id)throw erro(400,'Vincule o funcionário ao PontoFácil no cadastro do RH.');
  if(f.registra_ponto===false)throw erro(400,'Este funcionário não registra ponto e não possui banco de horas.');
  // Serializa solicitações e aprovações da pessoa. A sincronização bloqueia a mesma ficha.
  await q.query('select usuario_id from rh_funcionarios where usuario_id=$1 for update',[usuarioId]);
  const fonte=Array.isArray(body.itens)?body.itens:[body];
  if(!fonte.length||fonte.length>16)throw erro(400,'Informe de 1 a 16 alterações no mesmo pedido.');
  const atuais=(await q.query('select id,data::text as data,hora,tipo,momento,nota from rh_batidas where pessoa_id=$1 order by momento,id',[f.ponto_id])).rows;
  const itens=fonte.map(b=>{
    const acao=opcao(b.acao,['INCLUIR','ALTERAR','EXCLUIR'],'Ação da batida');
    const batidaId=acao==='INCLUIR'?null:id(b.batida_id,'Batida');
    const anterior=batidaId?atuais.find(a=>a.id===batidaId):null;
    if(batidaId&&!anterior)throw erro(400,'A batida não pertence a esta pessoa ou já foi excluída.');
    if(b.antes&&anterior&&['data','hora','tipo'].some(k=>b.antes[k]!==anterior[k]))throw erro(409,'A batida mudou depois da solicitação. Confira e envie um novo pedido.');
    const data=acao==='EXCLUIR'?anterior.data:dataISO(b.data||anterior?.data||body.data,'Dia da batida');
    const hora=acao==='EXCLUIR'?null:b.hora;
    if(acao!=='EXCLUIR'&&(typeof hora!=='string'||!HORA_PONTO.test(hora)))throw erro(400,'Informe a hora no formato HH:MM (ex.: 09:00).');
    const tipo=acao==='EXCLUIR'?null:opcao(b.tipo,['ENTRADA','SAIDA'],'Tipo da batida');
    if(acao==='ALTERAR'&&anterior.data===data&&anterior.hora===hora&&anterior.tipo===tipo)throw erro(400,'Nada mudou nesta batida.');
    return {acao,batida_id:batidaId,data,hora,tipo,antes:anterior?{data:anterior.data,hora:anterior.hora,tipo:anterior.tipo}:null};
  });
  const motivo=texto(body.motivo,'Motivo',{obrigatorio:true,max:500});if(motivo.length<5)throw erro(400,'Explique o motivo do ajuste (mínimo de 5 caracteres).');
  const datas=new Set(itens.flatMap(i=>[i.data,i.antes?.data].filter(Boolean)));
  const pendentes=(await q.query("select id,data::text as data,itens,batida_id from rh_ajustes_ponto where usuario_id=$1 and estado='PENDENTE' and ($2::int is null or id<>$2)",[usuarioId,ignorarPedido])).rows;
  if(pendentes.some(p=>[p.data,...(p.itens||[]).flatMap(i=>[i.data,i.antes?.data])].some(d=>datas.has(d))))throw erro(409,'Já existe um ajuste pendente para um destes dias. Confira ou cancele o pedido anterior antes de enviar outro.');
  let depois;try{depois=projetarBatidas(atuais,itens);}catch(e){throw erro(400,e.message);}
  const antesDias=diasDasBatidas(atuais),depoisDias=diasDasBatidas(depois);
  // Inclui o dia de trabalho ao qual pertence uma saída de madrugada.
  for(const [d,bs]of antesDias)if(bs.some(b=>datas.has(b.data)))datas.add(d);
  for(const [d,bs]of depoisDias)if(bs.some(b=>datas.has(b.data)))datas.add(d);
  const jornadas=await jornadasDaPessoa(q,usuarioId),agora=emBrasilia(new Date().toISOString());
  const dias=[...datas].sort().map(data=>({data,antes:antesDias.get(data)||[],depois:depoisDias.get(data)||[]}));
  const avisos=dias.flatMap(d=>conferirDiaPonto({data:d.data,marcacoes:d.depois,hoje:hojeISO(),agora:agora.hora,jornada:jornadaNaData(jornadas,d.data)})).map(a=>({...a,funcionario:f.nome}));
  const erros=avisos.filter(a=>a.nivel==='ERRO');
  return {f,itens,atuais,motivo,documento_id:idOpcional(body.documento_id,'Comprovante'),avisos,dias,erros,direto:pode(user,'rh')&&usuarioId!==user.id};
}

export function exigirConferenciaPonto(preparado,confirmarAvisos){
  if(preparado.erros.length)throw erro(400,preparado.erros.map(a=>`${a.data}: ${a.problema} ${a.acao}`).join('\n'),{avisos:preparado.avisos});
  if(preparado.avisos.length&&confirmarAvisos!==true)throw erro(400,'Confira os avisos e confirme a justificativa antes de enviar.',{avisos:preparado.avisos});
}
