import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import {conferirDiaPonto} from '../src/lib/rh-ponto-conferencia.js';
import {somarDias} from '../src/lib/rh-banco.js';

process.env.AUTH_MODE='dev';process.env.DB_DRIVER='pglite';process.env.PGLITE_DIR='memory://';process.env.ROTINAS='off';
process.env.ADMIN_EMAILS='rebecacarvalho.innomaker@gmail.com';
const externo={batidas:[],proximo:800000,chamadas:[],falharSaida:false,falharDelete:false};
const remoto=http.createServer((req,res)=>{
  let corpo='';req.on('data',c=>corpo+=c);req.on('end',()=>{
    const b=corpo?JSON.parse(corpo):null,enviar=(s,d,cab={})=>{res.writeHead(s,{'Content-Type':'application/json',...cab});res.end(JSON.stringify(d));};
    if(req.url==='/api/login')return enviar(200,{role:'admin'},{'Set-Cookie':'sessao=teste; HttpOnly'});
    externo.chamadas.push({metodo:req.method,url:req.url});
    if(req.method==='GET'&&req.url==='/api/records')return enviar(200,externo.batidas);
    if(req.method==='POST'&&req.url==='/api/records/manual'){
      if(externo.falharSaida&&b.type==='Saída')return enviar(500,{error:'Falha simulada na segunda batida'});
      const r={id:externo.proximo++,employee_id:b.employee_id,type:b.type,timestamp:new Date(b.timestamp.replace(' ','T')+'-03:00').toISOString(),notes:b.notes};externo.batidas.push(r);return enviar(201,r);
    }
    const id=Number(req.url.split('/').at(-1)),i=externo.batidas.findIndex(b=>b.id===id);
    if(req.method==='DELETE'&&i>=0){if(externo.falharDelete)return enviar(500,{error:'Falha simulada na restauração'});externo.batidas.splice(i,1);return enviar(200,{ok:true});}
    if(req.method==='PUT'&&i>=0){Object.assign(externo.batidas[i],{type:b.type,timestamp:new Date(b.timestamp.replace(' ','T')+'-03:00').toISOString(),notes:b.notes});return enviar(200,externo.batidas[i]);}
    enviar(404,{error:'Não encontrado'});
  });
});
await new Promise(r=>remoto.listen(0,'127.0.0.1',r));
process.env.PONTO_URL=`http://127.0.0.1:${remoto.address().port}`;process.env.PONTO_USUARIO='teste';process.env.PONTO_SENHA='teste';
const {criarServidor}=await import('../src/server.js');
const {semear}=await import('../src/db/seed.js');
const {obterBanco}=await import('../src/db/index.js');
const {comoUsuario}=await import('../src/db/index.js');
const {hojeISO}=await import('../src/lib/http.js');
const {jornadasDaPessoa}=await import('../src/lib/rh-jornadas.js');
let db,server,base,numero=0,gestor,diretor,rh;
const dia=somarDias(hojeISO(),-10),ADM='rebecacarvalho.innomaker@gmail.com';
const par=(data=dia,entrada='09:00',saida='10:00')=>[{acao:'INCLUIR',data,hora:entrada,tipo:'ENTRADA'},{acao:'INCLUIR',data,hora:saida,tipo:'SAIDA'}];
const corpo=(p,itens=par(),extra={})=>({usuario_id:p.id,itens,motivo:'Correção conferida com o funcionário',...extra});
async function chamar(email,metodo,url,dados,opId=crypto.randomUUID()){
  const r=await fetch(base+url,{method:metodo,headers:{Cookie:`dev_email=${email}`,Accept:'application/json','Content-Type':'application/json','X-Request-Id':opId},body:metodo==='GET'?undefined:JSON.stringify(dados||{})});
  return {status:r.status,corpo:await r.json()};
}
const ok=(r,s=200)=>{assert.equal(r.status,s,JSON.stringify(r.corpo));return r.corpo;};
async function pessoa(role='normal'){
  const n=++numero,email=`ponto-conferencia-${n}@teste.test`,grupos=role==='RH'?['Grupo_Funcionarios','Grupo_RH']:['Grupo_Funcionarios'],perms=role==='Admin'?['adm']:[];
  const id=(await db.query('insert into usuarios(email,nome,grupos,permissoes) values($1,$2,$3,$4) returning id',[email,`Pessoa ${n}`,grupos,perms])).rows[0].id,pontoId=700000+n;
  await db.query('insert into rh_funcionarios(usuario_id,ponto_id) values($1,$2)',[id,pontoId]);
  await db.query("insert into rh_jornadas(usuario_id,inicio,dias_semana,entrada,saida) values($1,'2020-01-01','{0,1,2,3,4,5,6}','09:00','18:00')",[id]);
  return{id,email,pontoId};
}
async function batida(p,data,hora,tipo){
  const b={id:externo.proximo++,employee_id:p.pontoId,type:tipo==='ENTRADA'?'Entrada':'Saída',timestamp:new Date(`${data}T${hora}:00-03:00`).toISOString(),notes:'Via Leitor QR'};externo.batidas.push(b);
  await db.query('insert into rh_batidas(id,pessoa_id,tipo,momento,data,hora,nota) values($1,$2,$3,$4,$5,$6,$7)',[b.id,p.pontoId,tipo,b.timestamp,data,hora,b.notes]);return b.id;
}
async function aprovar(a,email=gestor.email,extra={}){
  const atual=(await db.query('select versao from rh_ajustes_ponto where id=$1',[a.id])).rows[0];
  return chamar(email,'POST',`/api/rh/ajustes-ponto/${a.id}/decidir`,{aprovar:true,versao:atual.versao,confirmar_avisos:true,...extra});
}
before(async()=>{
  await semear();db=await obterBanco();gestor=await pessoa();diretor=await pessoa('RH');rh=await pessoa('RH');
  await db.query('update centros_custo set aprova_ponto_rh=false');
  await db.query("insert into centros_custo(tipo,nome,gerente_id,diretor_id,departamento,aprova_ponto_rh) values('AREA','Recursos Humanos',$1,$2,true,true)",[gestor.id,diretor.id]);
  ({server}=await criarServidor());await new Promise(r=>server.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${server.address().port}`;
});
after(async()=>{if(server)await new Promise(r=>server.close(r));await new Promise(r=>remoto.close(r));});

test('Avisos distinguem jornada aberta, saída sem entrada, sequência, sobreposição, duplicata, falta e abono',()=>{
  const base={data:'2026-12-14',hoje:'2026-12-15',agora:'10:00'},b=(hora,tipo)=>({data:base.data,hora,tipo});
  const cod=extra=>conferirDiaPonto({...base,...extra}).map(a=>a.codigo);
  assert.deepEqual(cod({data:base.hoje,marcacoes:[{data:base.hoje,hora:'09:00',tipo:'ENTRADA'}]}),[]);
  assert.ok(cod({marcacoes:[b('09:00','ENTRADA')]}).includes('ENTRADA_SEM_SAIDA'));
  assert.ok(cod({marcacoes:[b('10:00','SAIDA')]}).includes('SAIDA_SEM_ENTRADA'));
  assert.ok(cod({marcacoes:[b('09:00','ENTRADA'),b('10:00','ENTRADA')]}).includes('SOBREPOSICAO'));
  assert.ok(cod({marcacoes:[b('09:00','ENTRADA'),b('09:00','ENTRADA')]}).includes('DUPLICADA'));
  assert.ok(cod({marcacoes:[b('10:00','SAIDA'),b('11:00','SAIDA')]}).includes('SAIDAS_SEGUIDAS'));
  assert.ok(cod({inicioBanco:base.data,previsto:480}).includes('SEM_BATIDAS'));
  assert.deepEqual(cod({inicioBanco:base.data,previsto:480,abono:480}),[]);
  assert.deepEqual(cod({inicioBanco:'2026-12-15',previsto:480}),[]);
  assert.ok(cod({data:base.hoje,marcacoes:[{data:base.hoje,hora:'11:00',tipo:'ENTRADA'}]}).includes('FUTURA'));
  assert.deepEqual(cod({jornada:{minutos_dia:{1:480}},marcacoes:[b('09:00','ENTRADA'),b('10:00','SAIDA')]}),[],'Totais diários sem grade não comprovam trabalho fora dos horários.');
});

test('Sem responsável do RH o pedido fica pendente e nem Admin usa uma exceção para decidir',async()=>{
  const p=await pessoa('Admin');
  await db.query('update centros_custo set aprova_ponto_rh=false where aprova_ponto_rh');
  try{
    const a=ok(await chamar(p.email,'POST','/api/rh/ajustes-ponto',corpo(p)),201);assert.equal(a.sem_aprovador,true);
    assert.equal((await aprovar(a,p.email)).status,403);assert.equal((await aprovar(a,ADM)).status,403);
    assert.deepEqual(ok(await chamar(gestor.email,'GET','/api/rh/ajustes-ponto?escopo=aprovar')),[]);
  }finally{await db.query("update centros_custo set aprova_ponto_rh=true where nome='Recursos Humanos'");}
});

test('Entrada e saída são um pedido; o próprio Admin/RH não registra nem aprova o próprio ponto',async()=>{
  for(const role of ['normal','RH','Admin']){
    const p=await pessoa(role),antes=externo.batidas.length;
    assert.equal((await chamar(p.email,'POST','/api/rh/ajustes-ponto',corpo(p,par().slice(0,1)))).status,400);
    const a=ok(await chamar(p.email,'POST','/api/rh/ajustes-ponto',corpo(p)),201);assert.equal(a.estado,'PENDENTE');assert.equal(externo.batidas.length,antes);
    assert.equal((await aprovar(a,p.email)).status,403);assert.equal((await aprovar(a,rh.email)).status,403);
    const lista=ok(await chamar(gestor.email,'GET','/api/rh/ajustes-ponto?escopo=aprovar'));assert.ok(lista.some(x=>x.id===a.id&&x.itens.length===2));
    ok(await aprovar(a));assert.equal(externo.batidas.filter(b=>b.employee_id===p.pontoId).length,2);
    assert.equal((await chamar(p.email,'POST','/api/rh/ajustes-ponto',corpo(p))).status,400);
  }
  const a=ok(await chamar(diretor.email,'POST','/api/rh/ajustes-ponto',corpo(diretor)),201);ok(await aprovar(a,gestor.email));
  const g=ok(await chamar(gestor.email,'POST','/api/rh/ajustes-ponto',corpo(gestor)),201);ok(await aprovar(g,diretor.email));
});

test('Prévia mostra o par reparado; pendências, futuro, exclusão incompleta e confirmação dos avisos são conferidos no servidor',async()=>{
  const p=await pessoa(),entrada=await batida(p,dia,'09:00','ENTRADA');
  const c=corpo(p,[{acao:'INCLUIR',data:dia,hora:'10:00',tipo:'SAIDA'}]);
  const previa=ok(await chamar(p.email,'POST','/api/rh/ajustes-ponto/conferir',c));assert.equal(previa.dias[0].antes.length,1);assert.equal(previa.dias[0].depois.length,2);assert.equal(previa.pode_enviar,true);
  const a=ok(await chamar(p.email,'POST','/api/rh/ajustes-ponto',c),201);assert.equal((await chamar(p.email,'POST','/api/rh/ajustes-ponto',c)).status,409);ok(await aprovar(a));
  const saida=(await db.query("select id from rh_batidas where pessoa_id=$1 and tipo='SAIDA'",[p.pontoId])).rows[0].id;
  assert.equal((await chamar(rh.email,'POST','/api/rh/ajustes-ponto',corpo(p,[{acao:'EXCLUIR',batida_id:saida}]))).status,400);
  ok(await chamar(rh.email,'POST','/api/rh/ajustes-ponto',corpo(p,[{acao:'EXCLUIR',batida_id:entrada},{acao:'EXCLUIR',batida_id:saida}])),201);
  assert.equal(externo.batidas.filter(b=>b.employee_id===p.pontoId).length,0);
  assert.equal((await chamar(p.email,'POST','/api/rh/ajustes-ponto',corpo(p,par(somarDias(hojeISO(),1))))).status,400);
  const aviso=corpo(p,par(dia,'04:00','17:00'));
  assert.equal((await chamar(p.email,'POST','/api/rh/ajustes-ponto',aviso)).status,400);
  const c2=ok(await chamar(p.email,'POST','/api/rh/ajustes-ponto/conferir',aviso));assert.ok(!c2.avisos.some(a=>a.codigo==='FORA_JORNADA'),'trabalho fora do horário previsto não pede conferência');assert.ok(c2.avisos.some(a=>a.codigo==='DURACAO_LONGA'));
  ok(await chamar(p.email,'POST','/api/rh/ajustes-ponto',{...aviso,confirmar_avisos:true}),201);
});

test('Falha na segunda batida desfaz a primeira; restauração não confirmada bloqueia reenvio e exige recuperação',async()=>{
  const p=await pessoa();externo.falharSaida=true;
  const r=await chamar(rh.email,'POST','/api/rh/ajustes-ponto',corpo(p));assert.equal(r.status,502,JSON.stringify(r.corpo));
  assert.equal(externo.batidas.filter(b=>b.employee_id===p.pontoId).length,0);assert.equal((await db.query('select id from rh_batidas where pessoa_id=$1',[p.pontoId])).rows.length,0);
  let a=(await db.query('select * from rh_ajustes_ponto where id=$1',[r.corpo.id])).rows[0];assert.equal(a.estado,'PENDENTE');assert.equal(a.conferir_integracao,false);
  externo.falharSaida=false;ok(await aprovar(a));
  const outro=await pessoa();externo.falharSaida=true;externo.falharDelete=true;
  const falha=await chamar(rh.email,'POST','/api/rh/ajustes-ponto',corpo(outro));assert.equal(falha.status,502);assert.equal(falha.corpo.conferir_integracao,true);
  assert.equal((await chamar(outro.email,'POST',`/api/rh/ajustes-ponto/${falha.corpo.id}/cancelar`,{})).status,409);
  assert.equal((await aprovar(falha.corpo)).status,409);
  externo.falharSaida=false;externo.falharDelete=false;
  ok(await chamar(gestor.email,'POST',`/api/rh/ajustes-ponto/${falha.corpo.id}/restaurar`,{}));
  assert.equal(externo.batidas.filter(b=>b.employee_id===outro.pontoId).length,0);
  ok(await chamar(outro.email,'POST',`/api/rh/ajustes-ponto/${falha.corpo.id}/cancelar`,{}));
});

test('RH/Admin editam a versão selecionada, inclusive importada; exclusão preserva auditoria e recalcula pela versão restante',async()=>{
  const p=await pessoa();
  const payload={periodo:'2026.2',vigencia:dia,blocos:{'1-09:00':'T'},plano:[]};
  const um=ok(await chamar(rh.email,'POST',`/api/rh/planilhas/${p.id}`,payload),201);
  const dois=ok(await chamar(rh.email,'POST',`/api/rh/planilhas/${p.id}`,{...payload,blocos:{'1-10:00':'T'}}),201);
  await db.query("update rh_planilhas set origem_legada='fonte-teste' where id=$1",[um.id]);
  const edit={...payload,modo:'EDITAR',versao_id:um.id,versao:1,motivo:'Corrigir somente a versão selecionada',blocos:{'1-11:00':'T'}};
  assert.equal((await chamar(p.email,'POST',`/api/rh/planilhas/${p.id}`,edit)).status,403);
  ok(await chamar(rh.email,'POST',`/api/rh/planilhas/${p.id}`,edit),201);
  assert.equal((await chamar(rh.email,'POST',`/api/rh/planilhas/${p.id}`,edit)).status,409);
  assert.deepEqual((await db.query('select blocos from rh_planilhas where id=$1',[dois.id])).rows[0].blocos,{'1-10:00':'T'});
  ok(await chamar(ADM,'DELETE',`/api/rh/planilhas/${p.id}/versoes/${dois.id}`,{versao:1,motivo:'Remover versão incorreta'}));
  const vs=ok(await chamar(p.email,'GET',`/api/rh/planilhas/${p.id}`));assert.equal(vs.versoes.length,1);assert.equal(vs.vigente_id,um.id);
  assert.equal((await jornadasDaPessoa(db,p.id)).some(j=>j.id===dois.id),false);
  assert.ok((await db.query("select id from auditoria where entidade='rh_planilha' and entidade_id=$1 and acao='EXCLUIR'",[String(dois.id)])).rows.length);
});

test('Comprovante do ajuste é legível pelo gerente do RH sem conceder acesso a outro funcionário',async()=>{
  const p=await pessoa(),fora=await pessoa();
  const a=ok(await chamar(p.email,'POST','/api/rh/ajustes-ponto',corpo(p)),201);
  const doc=(await db.query(`insert into documentos(tipo,nome,mime,tamanho,caminho,sha256,enviado_por,entidade,entidade_id)
    values('COMPROVANTE','ponto.pdf','application/pdf',4,'teste-comprovante',repeat('a',64),$1,'rh_ajuste_ponto',$2) returning id`,[p.id,a.id])).rows[0].id;
  const lerComo=usuarioId=>comoUsuario({usuarioId,areas:[]},()=>db.query('select id from documentos where id=$1',[doc]));
  assert.equal((await lerComo(gestor.id)).rows.length,1);
  assert.equal((await lerComo(fora.id)).rows.length,0);
});
