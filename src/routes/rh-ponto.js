import {Router} from 'express';
import {createHash} from 'node:crypto';
import {obterBanco} from '../db/index.js';
import {mutacao} from '../lib/mutacao.js';
import {pode,idsComArea} from '../lib/auth.js';
import {erro,id,bool,texto} from '../lib/http.js';
import {prepararAjustePonto,exigirConferenciaPonto} from '../lib/rh-ponto-pedido.js';
import {responsaveisPontoRh,DECIDE_AJUSTE_PONTO_SQL} from '../lib/rh-ponto-aprovacao.js';
import {aplicarConjuntoPonto} from '../lib/rh-ponto-transporte.js';

export const rotasRHPonto=Router();
export const AJUSTE_SQL=`select a.*,a.data::text as data,u.nome as pessoa,c.nome as criado_por_nome,d.nome as decidido_por_nome
  from rh_ajustes_ponto a join usuarios u on u.id=a.usuario_id left join usuarios c on c.id=a.criado_por left join usuarios d on d.id=a.decidido_por`;
const decisoes=async(q,a,user)=>Boolean((await q.query(`select 1 from rh_ajustes_ponto a where a.id=$2 and ${DECIDE_AJUSTE_PONTO_SQL()}`,[user.id,a.id])).rows[0]);
const conferencia=p=>createHash('sha256').update(JSON.stringify({itens:p.itens,dias:p.dias,avisos:p.avisos})).digest('hex');

rotasRHPonto.get('/rh/ajustes-ponto',async(req,res)=>{
  const db=await obterBanco(),escopo=['meus','aprovar','todos'].includes(req.query.escopo)?req.query.escopo:'meus';
  if(escopo==='todos'&&!pode(req.user,'rh'))throw erro(403,'Somente RH e Admin consultam todos os ajustes.');
  const onde=escopo==='aprovar'?DECIDE_AJUSTE_PONTO_SQL():escopo==='meus'?'(a.usuario_id=$1 or a.criado_por=$1)':'true';
  const lista=(await db.query(`${AJUSTE_SQL} where ${onde} order by a.id desc limit 500`,escopo==='todos'?[]:[req.user.id])).rows;
  const idsDecidiveis=new Set((await db.query(`select a.id from rh_ajustes_ponto a where a.id=any($2::int[]) and ${DECIDE_AJUSTE_PONTO_SQL()}`,[req.user.id,lista.map(a=>a.id)])).rows.map(a=>a.id));
  const saida=lista.map(a=>({...a,decide:idsDecidiveis.has(a.id),pode_cancelar:a.estado==='PENDENTE'&&!a.conferir_integracao&&(a.usuario_id===req.user.id||a.criado_por===req.user.id||pode(req.user,'rh'))}));
  res.json(saida);
});

rotasRHPonto.post('/rh/ajustes-ponto/conferir',async(req,res)=>{
  const db=await obterBanco();
  const p=await db.tx(q=>prepararAjustePonto(q,req.user,req.body));
  res.json({funcionario:p.f.nome,itens:p.itens,avisos:p.avisos,dias:p.dias,pode_enviar:!p.erros.length,direto:p.direto,conferencia:conferencia(p)});
});

rotasRHPonto.get('/rh/ajustes-ponto/:id/conferir',async(req,res)=>{
  const db=await obterBanco();
  const resultado=await db.tx(async q=>{
    const a=(await q.query(`${AJUSTE_SQL} where a.id=$1`,[id(req.params.id)])).rows[0];
    if(!a||!await decisoes(q,a,req.user))throw erro(403,'Este pedido não está disponível para sua aprovação.');
    const p=await prepararAjustePonto(q,req.user,{usuario_id:a.usuario_id,itens:a.itens?.length?a.itens:[a],motivo:a.motivo},{ignorarPedido:a.id});
    return {funcionario:p.f.nome,avisos:p.avisos,dias:p.dias,conferencia:conferencia(p),pode_enviar:!p.erros.length};
  });res.json(resultado);
});

async function falhaIntegracao(ctx,a,r){
  await ctx.q.query('update rh_ajustes_ponto set erro_integracao=$2,conferir_integracao=$3,comprovacao_integracao=$4,atualizado_em=now(),versao=versao+1 where id=$1',[a.id,r.erro,Boolean(r.conferir),r.prova?JSON.stringify(r.prova):null]);
  await ctx.auditar('rh_ajuste_ponto',a.id,'FALHA_INTEGRACAO',null,{erro:r.erro,conferir_integracao:Boolean(r.conferir)});
  await ctx.notificar(await responsaveisPontoRh(ctx.q),{titulo:'Ponto: conjunto não confirmado',texto:r.erro,link:'aprovacoes?tipo=rh'});
  ctx.avisar('rh',a.usuario_id);
  return {status:502,corpo:{erro:r.erro,id:a.id,estado:'PENDENTE',conferir_integracao:Boolean(r.conferir)}};
}

rotasRHPonto.post('/rh/ajustes-ponto',mutacao(async(ctx,req)=>{
  const {q,user,auditar,avisar,notificar}=ctx;
  const p=await prepararAjustePonto(q,user,req.body);exigirConferenciaPonto(p,req.body.confirmar_avisos);
  if(req.body.conferencia&&req.body.conferencia!==conferencia(p))throw erro(409,'As batidas mudaram depois da conferência. Confira novamente.');
  if(p.documento_id){const doc=(await q.query('select enviado_por,entidade from documentos where id=$1 and ativo',[p.documento_id])).rows[0];if(!doc||doc.enviado_por!==user.id||doc.entidade)throw erro(400,'Envie o comprovante de novo.');}
  const primeiro=p.itens[0];
  const a=(await q.query(`insert into rh_ajustes_ponto(usuario_id,acao,batida_id,antes,data,hora,tipo,motivo,documento_id,itens,criado_por,avisos)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning *`,[p.f.usuario_id,primeiro.acao,primeiro.batida_id,primeiro.antes?JSON.stringify(primeiro.antes):null,primeiro.data,primeiro.hora,primeiro.tipo,p.motivo,p.documento_id,JSON.stringify(p.itens),user.id,JSON.stringify(p.avisos)])).rows[0];
  if(p.documento_id)await q.query("update documentos set entidade='rh_ajuste_ponto',entidade_id=$2 where id=$1",[p.documento_id,a.id]);
  if(p.direto){
    const resultado=await aplicarConjuntoPonto(q,{ajuste:a,funcionario:p.f,autor:user,locais:p.atuais});
    if(!resultado.ok)return falhaIntegracao(ctx,a,resultado);
    await q.query("update rh_ajustes_ponto set estado='APLICADO',decidido_por=$2,decidido_em=now(),atualizado_em=now() where id=$1",[a.id,user.id]);
    await notificar([p.f.usuario_id],{titulo:'Seu ponto foi atualizado pelo RH',texto:`${p.itens.length} batida(s) no mesmo conjunto. Motivo: ${p.motivo}`,link:'banco-horas'});
  }else{
    const responsaveis=await responsaveisPontoRh(q,[user.id,p.f.usuario_id]);
    await notificar(responsaveis,{titulo:`Ajuste de ponto de ${p.f.nome} para aprovar`,texto:`${p.itens.length} alteração(ões) em conjunto. Motivo: ${p.motivo}`,link:'aprovacoes?tipo=rh'});
    if(!responsaveis.length)await notificar(await idsComArea(q,'adm'),{titulo:'Configure o responsável por aprovar o ponto',texto:`O pedido de ${p.f.nome} permanece pendente. Em ADM › Centros de custo, marque o departamento RH responsável pelo ponto e defina gerente e diretor diferentes do solicitante.`,link:'centros'});
  }
  await auditar('rh_ajuste_ponto',a.id,p.direto?'REGISTRAR':'PEDIR',null,{pessoa:p.f.nome,itens:p.itens,estado:p.direto?'APLICADO':'PENDENTE'},p.motivo);
  avisar('rh',p.f.usuario_id);
  return {status:201,corpo:{id:a.id,estado:p.direto?'APLICADO':'PENDENTE',sem_aprovador:!p.direto&&!(await responsaveisPontoRh(q,[user.id,p.f.usuario_id])).length}};
}));

rotasRHPonto.post('/rh/ajustes-ponto/:id/decidir',mutacao(async(ctx,req)=>{
  const {q,user,auditar,avisar,notificar}=ctx;
  const a=(await q.query(`${AJUSTE_SQL} where a.id=$1 for update of a`,[id(req.params.id)])).rows[0];
  if(!a)throw erro(404,'Pedido de ajuste não encontrado.');
  if(!await decisoes(q,a,user))throw erro(403,'Somente o gerente ou diretor do RH pode decidir. Ninguém aprova o próprio ponto ou o próprio pedido.');
  if(Number(req.body.versao)!==a.versao)throw erro(409,'O pedido foi alterado. Atualize a tela.');
  if(a.conferir_integracao)throw erro(409,'Restaure o conjunto e confira a integração antes de decidir.');
  const aprovar=bool(req.body.aprovar),motivo=texto(req.body.motivo,'Motivo da recusa',{obrigatorio:!aprovar,max:500});
  if(aprovar){
    const p=await prepararAjustePonto(q,user,{usuario_id:a.usuario_id,itens:a.itens?.length?a.itens:[a],motivo:a.motivo},{ignorarPedido:a.id});
    exigirConferenciaPonto(p,req.body.confirmar_avisos);
    if(req.body.conferencia&&req.body.conferencia!==conferencia(p))throw erro(409,'As batidas ou avisos mudaram. Confira novamente antes de aprovar.');
    const r=await aplicarConjuntoPonto(q,{ajuste:{...a,itens:p.itens},funcionario:p.f,autor:user,locais:p.atuais});if(!r.ok)return falhaIntegracao(ctx,a,r);
  }
  const estado=aprovar?'APLICADO':'RECUSADO';
  await q.query('update rh_ajustes_ponto set estado=$2,decidido_por=$3,decidido_em=now(),motivo_recusa=$4,erro_integracao=\'\',comprovacao_integracao=null,atualizado_em=now(),versao=versao+1 where id=$1',[a.id,estado,user.id,motivo]);
  await notificar([a.usuario_id,a.criado_por],{titulo:`Ajuste de ponto: ${aprovar?'aprovado e registrado':'recusado'}`,texto:aprovar?'Todas as batidas do conjunto foram confirmadas no PontoFácil.':motivo,link:'minhas?tipo=ponto'});
  await auditar('rh_ajuste_ponto',a.id,aprovar?'APROVAR':'RECUSAR',{estado:a.estado},{estado},motivo);avisar('rh',a.usuario_id);
  return {corpo:{estado}};
}));

rotasRHPonto.post('/rh/ajustes-ponto/:id/restaurar',mutacao(async(ctx,req)=>{
  const {q,user,avisar}=ctx;
  const a=(await q.query(`${AJUSTE_SQL} where a.id=$1 for update of a`,[id(req.params.id)])).rows[0];
  if(!a||!a.conferir_integracao)throw erro(409,'Não há conjunto aguardando restauração.');
  if(!await decisoes(q,a,user)&&!(pode(user,'rh')&&a.usuario_id!==user.id))throw erro(403,'Peça ao responsável do RH para restaurar o conjunto.');
  const f=(await q.query('select * from rh_funcionarios where usuario_id=$1 for update',[a.usuario_id])).rows[0];
  const r=await aplicarConjuntoPonto(q,{ajuste:a,funcionario:f,autor:user,recuperar:true});if(!r.ok)return falhaIntegracao(ctx,a,r);
  await q.query("update rh_ajustes_ponto set conferir_integracao=false,erro_integracao='Conjunto restaurado. Cancele este pedido e envie novamente após conferir as batidas.',comprovacao_integracao=null,versao=versao+1 where id=$1",[a.id]);
  await ctx.auditar('rh_ajuste_ponto',a.id,'RESTAURAR',null,{restaurado:true});avisar('rh',a.usuario_id);
}));

rotasRHPonto.post('/rh/ajustes-ponto/:id/cancelar',mutacao(async({q,user,auditar,avisar},req)=>{
  const a=(await q.query('select * from rh_ajustes_ponto where id=$1 for update',[id(req.params.id)])).rows[0];
  if(!a||a.estado!=='PENDENTE')throw erro(409,'Este pedido não está pendente.');
  if(a.conferir_integracao)throw erro(409,'O conjunto precisa ser restaurado antes de cancelar.');
  if(![a.usuario_id,a.criado_por].includes(user.id)&&!pode(user,'rh'))throw erro(403,'Somente o solicitante ou RH pode cancelar.');
  await q.query("update rh_ajustes_ponto set estado='CANCELADO',versao=versao+1,atualizado_em=now() where id=$1",[a.id]);
  await auditar('rh_ajuste_ponto',a.id,'CANCELAR',{estado:a.estado},{estado:'CANCELADO'});avisar('rh',a.usuario_id);
}));
