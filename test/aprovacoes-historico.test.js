import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
process.env.AUTH_MODE='dev';process.env.DB_DRIVER='pglite';process.env.PGLITE_DIR='memory://';process.env.ROTINAS='off';
process.env.ADMIN_EMAILS='rebecacarvalho.innomaker@gmail.com';
const {semear}=await import('../src/db/seed.js');
const {obterBanco}=await import('../src/db/index.js');
const {criarServidor}=await import('../src/server.js');
const ADM='rebecacarvalho.innomaker@gmail.com',OUTRO='gerente.teste@innomaker.test';
let db,base,server,adm,outro;
const chamar=async(email,path,body)=>{const r=await fetch(base+path,{method:body?'POST':'GET',headers:{Cookie:`dev_email=${email}`,'Content-Type':'application/json','X-Request-Id':crypto.randomUUID()},body:body?JSON.stringify(body):undefined});return {status:r.status,corpo:await r.json()};};
before(async()=>{
 await semear();db=await obterBanco();({server}=await criarServidor());await new Promise(r=>server.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${server.address().port}`;
 adm=(await chamar(ADM,'/api/me')).corpo.usuario.id;outro=(await chamar(OUTRO,'/api/me')).corpo.usuario.id;
});
after(async()=>{await new Promise(r=>server.close(r));});

test('histórico seleciona somente decisões do login, preserva etapas intermediárias e não expõe auditoria bruta',async()=>{
 const entidades={horas:'eng_horas',rh:'rh_pedido',folha:'rh_folha',calendario:'calendario_mudanca'};
 for(const [tipo,entidade] of Object.entries(entidades)){
  for(const uid of [adm,outro])await db.query(`insert into auditoria(usuario_id,usuario_nome,entidade,entidade_id,rotulo,acao,antes,depois,motivo) values($1,'Mesmo nome',$2,'999999',$3,$4,$5,$6,'Motivo registrado')`,[uid,entidade,`Decisão de ${uid}`,tipo==='folha'?'APROVAR_GERENTE':tipo==='calendario'?'Recusado':'APROVAR',JSON.stringify({estado:'PENDENTE_GESTOR',segredo:'não retornar'}),JSON.stringify({estado:'PENDENTE_DIRETOR',segredo:'não retornar'})]);
  await db.query(`insert into auditoria(usuario_id,entidade,entidade_id,rotulo,acao) values($1,$2,'999999','Só consultou','CONSULTAR')`,[adm,entidade]);
  const r=await chamar(ADM,`/api/aprovacoes/historico?tipo=${tipo}&usuario_id=${outro}`);
  assert.equal(r.status,200);assert.equal(r.corpo.length,1);assert.equal(r.corpo[0].item,`Decisão de ${adm}`);
  assert.equal(r.corpo[0].estado,'PENDENTE_DIRETOR');assert.equal(r.corpo[0].decisao,tipo==='calendario'?'RECUSADO':'APROVADO');
  assert.ok(!JSON.stringify(r.corpo).includes('não retornar'));assert.equal(r.corpo[0].antes,undefined);assert.equal(r.corpo[0].depois,undefined);
  const dele=await chamar(OUTRO,`/api/aprovacoes/historico?tipo=${tipo}`);assert.equal(dele.corpo.length,1);assert.equal(dele.corpo[0].item,`Decisão de ${outro}`);
 }
});

test('decisão real no calendário sai das pendências e entra no histórico de quem decidiu',async()=>{
 const tipo=(await chamar(ADM,'/api/rh/tipos-evento')).corpo.find(t=>t.nome==='Feriado');
 const pedido=await chamar(ADM,'/api/calendario/mudancas',{entidade:'EVENTO',acao:'CRIAR',dados:{tipo_id:tipo.id,titulo:'Evento com decisão real',data:'2030-08-12'}});
 assert.equal(pedido.status,201);
 // O próprio solicitante não decide; outro administrador autorizado registra a decisão.
 await db.query("update usuarios set grupos=array_append(grupos,'sac_admin') where id=$1",[outro]);
 const decisao=await chamar(OUTRO,`/api/calendario/mudancas/${pedido.corpo.id}/decidir`,{aprovar:false,motivo:'Conferir a data'});assert.equal(decisao.status,200);
 const pendentes=await chamar(OUTRO,'/api/calendario/mudancas');assert.ok(!pendentes.corpo.mudancas.some(m=>m.id===pedido.corpo.id));
 const historico=await chamar(OUTRO,'/api/aprovacoes/historico?tipo=calendario');assert.ok(historico.corpo.some(h=>h.item.includes('Evento com decisão real')&&h.decisao==='RECUSADO'));
 const doSolicitante=await chamar(ADM,'/api/aprovacoes/historico?tipo=calendario');assert.ok(!doSolicitante.corpo.some(h=>h.item.includes('Evento com decisão real')));
});

test('histórico de pagamentos respeita acesso financeiro e a identidade de quem decidiu',async()=>{
 for(const [i,uid] of [adm,outro].entries())await db.query(`insert into fin_aprovacoes(entidade,entidade_id,tipo,valor,descricao,status,decidido_por,decidido_em,justificativa) values('sim_compra',$1,'PAGAMENTO',100,$2,'APROVADO',$3,now(),'Conferido')`,[88000+i,`Pagamento de ${uid}`,uid]);
 const r=await chamar(ADM,`/api/aprovacoes/historico?tipo=pagamentos&usuario_id=${outro}`);
 assert.equal(r.status,200);assert.equal(r.corpo.length,1);assert.equal(r.corpo[0].item,`Pagamento de ${adm}`);
 assert.equal((await chamar('solicitante.teste@innomaker.test','/api/aprovacoes/historico?tipo=pagamentos')).status,403);
 assert.equal((await chamar(ADM,'/api/aprovacoes/historico?tipo=qualquer')).status,400);
});
