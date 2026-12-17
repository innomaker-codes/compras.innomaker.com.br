import {Router} from 'express';
import {obterBanco,comoSistema} from '../db/index.js';
import {exigir} from '../lib/auth.js';
import {mutacao} from '../lib/mutacao.js';
import {erro,id,idOpcional,dataISO,texto,hojeISO} from '../lib/http.js';
import {dadosDoBanco} from './rh.js';
import {painelMensalRh,periodoMensalRh} from '../lib/rh-painel-mensal.js';
import {pdfRelatorioMensalRh} from '../lib/rh-relatorio-mensal-pdf.js';
import {TIPOS_CREDITO_RH,minutosCredito} from '../../public/js/telas/rh-creditos-modelo.js';
import {googleRhConfigurado,processarGoogleRh} from '../lib/rh-google.js';
import {statusPonto} from '../lib/ponto.js';

export const rotasRHGestao=Router();
async function visaoMensalRh(db,mes){const r=await painelMensalRh(db,mes,{dadosBanco:dadosDoBanco}),ponto=await statusPonto(db);
  const fechamento_oficial=(await db.query(`select s.data::text,s.virada::text,s.matricula,s.nome,s.saldo_min,s.usuario_id,u.ativo from rh_saldos_oficiais s left join usuarios u on u.id=s.usuario_id
    where s.data=(select max(data) from rh_saldos_oficiais where data<=$1) order by s.nome`,[r.apurado_ate])).rows;
  return {...r,ponto,fechamento_oficial,previa:r.previa||!ponto.ligado||!ponto.em||Boolean(ponto.erro)||r.pessoas.some(p=>p.avisos.some(a=>a.nivel==='ERRO'))};}
rotasRHGestao.use('/rh/gestao',exigir('rh'));
rotasRHGestao.get('/rh/gestao/creditos-legados',async(_req,res)=>{
  const db=await obterBanco();res.json((await db.query(`select c.id,c.usuario_id,coalesce(nullif(f.dados->>'nome_completo',''),u.nome) as nome,c.data::text as data,c.competencia::text as competencia,
    c.quantidade_original,c.tipo_original,c.classificacao,c.motivo,c.observacao,c.responsavel,c.comprovante_url,c.status_original
    from rh_creditos_legados c join usuarios u on u.id=c.usuario_id left join rh_fichas f on f.usuario_id=c.usuario_id order by c.data,c.id`)).rows);
});
rotasRHGestao.get('/rh/gestao/google',async(_req,res)=>{
  const db=await obterBanco(),configurado=await googleRhConfigurado();
  const fila=(await db.query("select j.id,j.tipo,j.usuario_id,u.nome,j.estado,j.tentativas,j.erro,j.resultado,j.atualizado_em,d.nome as documento_nome from rh_google_fila j join usuarios u on u.id=j.usuario_id left join documentos d on d.id=j.documento_id order by j.id desc limit 200")).rows;
  res.json({configurado,fila});
});
rotasRHGestao.post('/rh/gestao/google/tentar',mutacao(async({q,auditar,avisar})=>{
  await q.query("update rh_google_fila set estado='PENDENTE',tentativas=0 where estado='ERRO'");
  await auditar('rh_google','fila','REPROCESSAR',null,{reprocessar:true});avisar('rh',null);
}));
rotasRHGestao.post('/rh/gestao/google/processar',async(_req,res)=>res.json(await comoSistema(async()=>processarGoogleRh(await obterBanco()))));
rotasRHGestao.get('/rh/gestao/painel',async(req,res)=>{
  const db=await obterBanco();const r=await visaoMensalRh(db,req.query.mes||hojeISO().slice(0,7));
  const termo=(await db.query("select valor from configuracoes where chave='rh_termo_horas_extras_url'")).rows[0]?.valor;
  res.json({...r,termo_url:termo||''});
});
rotasRHGestao.get('/rh/gestao/relatorio.pdf',async(req,res)=>{
  const db=await obterBanco(),r=await visaoMensalRh(db,req.query.mes||hojeISO().slice(0,7));
  const pdf=await pdfRelatorioMensalRh(r);res.type('application/pdf').set('Content-Disposition',`attachment; filename="Relatorio_Mensal_Banco_Horas_${r.mes}.pdf"`).send(pdf);
});
rotasRHGestao.get('/rh/gestao/creditos',async(req,res)=>{
  const p=periodoMensalRh(req.query.mes||hojeISO().slice(0,7)),db=await obterBanco();
  res.json((await db.query(`select c.id,c.usuario_id,u.nome,c.data::text as data,coalesce(c.competencia,date_trunc('month',c.data)::date)::text as competencia,
    coalesce(c.minutos,round(c.horas*60))::int as minutos,c.categoria,c.motivo,c.documento_id,c.lote_id,a.nome as responsavel
    from rh_creditos c join usuarios u on u.id=c.usuario_id left join usuarios a on a.id=c.criado_por where coalesce(c.competencia,date_trunc('month',c.data)::date)=$1 order by c.criado_em desc,c.id desc`,[p.de])).rows);
});
rotasRHGestao.post('/rh/gestao/creditos',mutacao(async({q,user,auditar,avisar,notificar},req)=>{
  const itens=req.body.itens;
  if(!Array.isArray(itens)||!itens.length||itens.length>100)throw erro(400,'Selecione de 1 a 100 funcionários.');
  const usados=new Set(),plano=[];
  for(const b of [...itens].sort((a,b)=>Number(a.usuario_id)-Number(b.usuario_id))){
    const uid=id(b.usuario_id,'Funcionário');if(usados.has(uid))throw erro(400,'Funcionário repetido no lote.');usados.add(uid);
    const f=(await q.query('select f.*,u.nome,u.ativo,u.excluido from rh_funcionarios f join usuarios u on u.id=f.usuario_id where f.usuario_id=$1 for update of f',[uid])).rows[0];
    if(!f?.ativo||f.excluido||!f.registra_ponto||(f.desligamento&&String(f.desligamento)<hojeISO()))throw erro(400,`${f?.nome||'Funcionário'} não possui banco de horas ativo.`);
    let minutos;try{minutos=minutosCredito(b.quantidade);}catch(e){throw erro(400,e.message);}if(!minutos)throw erro(400,`${f.nome}: informe uma quantidade diferente de zero.`);
    const competencia=periodoMensalRh(b.competencia).de,data=dataISO(b.data,'Data da ocorrência'),motivo=texto(b.motivo,'Motivo',{obrigatorio:true,max:1000}),categoria=texto(b.categoria,'Tipo do lançamento',{obrigatorio:true,max:100});
    const fechado=(await q.query('select max(data)::text as data from rh_saldos_oficiais where usuario_id=$1',[uid])).rows[0]?.data;
    if(fechado&&data<=fechado)throw erro(400,`${f.nome}: o banco está fechado até ${fechado.split('-').reverse().join('/')}. Informe uma ocorrência posterior ao fechamento.`);
    if(!TIPOS_CREDITO_RH.includes(categoria))throw erro(400,'Selecione o tipo do lançamento.');
    const documentoId=idOpcional(b.documento_id,'Comprovante');
    if(documentoId){const d=(await q.query('select * from documentos where id=$1 and ativo',[documentoId])).rows[0];if(!d||d.enviado_por!==user.id||(d.entidade&&d.entidade!=='rh_credito'))throw erro(400,'Envie o comprovante novamente.');}
    plano.push({uid,f,minutos,competencia,data,motivo,categoria,documentoId});
  }
  const ids=[];
  for(const p of plano){
    const c=(await q.query(`insert into rh_creditos(usuario_id,data,horas,minutos,tipo,categoria,motivo,criado_por,competencia,documento_id,lote_id)
      values($1,$2,$3,$4,'AJUSTE',$5,$6,$7,$8,$9,$10) returning id`,[p.uid,p.data,p.minutos/60,p.minutos,p.categoria,p.motivo,user.id,p.competencia,p.documentoId,req.get('x-request-id')])).rows[0];
    ids.push(c.id);if(p.documentoId)await q.query("update documentos set entidade='rh_credito',entidade_id=$2 where id=$1 and entidade is null",[p.documentoId,c.id]);
    await auditar('rh_credito',c.id,'LANCAMENTO_LOTE',null,{pessoa:p.f.nome,minutos:p.minutos,competencia:p.competencia,categoria:p.categoria,lote:req.get('x-request-id')},p.motivo);
    await notificar([p.uid],{titulo:'Lançamento no seu banco de horas',texto:`${p.minutos>0?'Crédito':'Débito'} de ${Math.floor(Math.abs(p.minutos)/60)}h${String(Math.abs(p.minutos)%60).padStart(2,'0')}. ${p.motivo}`,link:'banco-horas'});avisar('rh',p.uid);
  }
  return{status:201,corpo:{ids,funcionarios:ids.length}};
}));
