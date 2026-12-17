import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
process.env.AUTH_MODE='dev';process.env.DB_DRIVER='pglite';process.env.PGLITE_DIR='memory://';process.env.ROTINAS='off';process.env.ADMIN_EMAILS='rebecacarvalho.innomaker@gmail.com';
const {criarServidor}=await import('../src/server.js');
const {obterBanco}=await import('../src/db/index.js');
const {semear}=await import('../src/db/seed.js');
let db,server,base,centro;const pessoas={};
async function chamar(quem,metodo,url,dados){const r=await fetch(base+url,{method:metodo,headers:{Cookie:`dev_email=${pessoas[quem]?.email||quem}`,Accept:'application/json','Content-Type':'application/json','X-Request-Id':crypto.randomUUID()},body:metodo==='GET'?undefined:JSON.stringify(dados||{})});return{status:r.status,corpo:await r.json()};}
const ok=(r,s=200)=>{assert.equal(r.status,s,JSON.stringify(r.corpo));return r.corpo;};
async function ler(id){return(await db.query('select * from rh_pedidos where id=$1',[id])).rows[0];}
async function decidir(quem,id,aprovar=true){return chamar(quem,'POST',`/api/rh/pedidos/${id}/decidir`,{aprovar,versao:(await ler(id)).versao,motivo:aprovar?'':'Recusado para teste'});}
async function calendario(quem,mes){return ok(await chamar(quem,'GET',`/api/calendario/geral?mes=${mes}`)).eventos.filter(e=>e.camada==='MINHAS'&&e.tipo==='MEU_RH');}
const ferias=async(quem,inicio)=>ok(await chamar(quem,'POST','/api/rh/pedidos',{tipo:'FERIAS',inicio,motivo:'Férias de conferência'}),201);
before(async()=>{
  await semear();db=await obterBanco();
  for(const [k,rh]of [['func',false],['rh',true],['gestor',false],['diretor',false],['outro',false]]){
    const email=`fluxo-${k}@teste.test`,nome=`Pessoa ${k}`;
    const id=(await db.query('insert into usuarios(nome,email,grupos) values($1,$2,$3) returning id',[nome,email,rh?['Grupo_Funcionarios','Grupo_RH']:['Grupo_Funcionarios']])).rows[0].id;
    await db.query("insert into rh_funcionarios(usuario_id,efetivacao,admissao,banco_inicio,credito_inicial_min) values($1,'2020-01-01','2020-01-01','2020-01-01',6000)",[id]);
    await db.query("insert into rh_jornadas(usuario_id,inicio,dias_semana,entrada,intervalo_inicio,intervalo_fim,saida) values($1,'2020-01-01','{1,2,3,4,5}','08:00','12:00','13:00','16:00')",[id]);pessoas[k]={id,email,nome};
  }
  centro=(await db.query("insert into centros_custo(nome,tipo,departamento,gerente_id,diretor_id) values('Departamento do fluxo','AREA',true,$1,$2) returning id",[pessoas.gestor.id,pessoas.diretor.id])).rows[0].id;
  await db.query("update rh_funcionarios set centro_id=$1,departamento='Departamento do fluxo',gestor_id=$2,diretor_id=$3 where usuario_id=any($4::int[])",[centro,pessoas.gestor.id,pessoas.diretor.id,Object.values(pessoas).map(p=>p.id)]);
  await db.query("insert into configuracoes(chave,valor) values('rh_email_geral',$1) on conflict(chave) do update set valor=excluded.valor",[JSON.stringify('rh-geral@teste.test')]);
  ({server}=await criarServidor());await new Promise(r=>server.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${server.address().port}`;
});
after(async()=>{if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}if(db)await db.fechar();});

test('Folga: RH e gerente; só a aprovação final publica três convites com os blocos e debita as horas',async()=>{
  const periodos=[{data:'2030-01-07',blocos:['08:00','08:30','09:00','09:30']},{data:'2030-01-08',blocos:['13:00','13:30']}];
  const p=ok(await chamar('func','POST','/api/rh/pedidos',{tipo:'FOLGA',formato:'DETALHADO',motivo:'Ausência de conferência',periodos}),201);assert.equal(p.estado,'PENDENTE_RH');
  assert.equal((await decidir('gestor',p.id)).status,403);assert.equal((await calendario('func','2030-01')).length,0);
  assert.equal(ok(await decidir('rh',p.id)).estado,'PENDENTE_GESTOR');
  assert.equal((await db.query('select count(*)::int as n from rh_creditos where pedido_id=$1',[p.id])).rows[0].n,0);
  assert.equal((await calendario('rh','2030-01')).length,0);
  assert.equal(ok(await decidir('gestor',p.id)).estado,'APROVADO');
  const salvo=await ler(p.id);assert.deepEqual([...salvo.calendario_usuarios].sort((a,b)=>a-b),[pessoas.func.id,pessoas.rh.id,pessoas.gestor.id].sort((a,b)=>a-b));
  for(const quem of ['func','rh','gestor'])assert.equal((await calendario(quem,'2030-01')).length,2);
  assert.equal((await calendario('diretor','2030-01')).length,0,'diretor não participa da folga no calendário pessoal');
  assert.equal((await db.query('select sum(horas) as h from rh_creditos where pedido_id=$1',[p.id])).rows[0].h,-3);
  const mails=(await db.query('select para,convite from fila_emails where convite like $1',[`%UID:folga-${p.id}@%`])).rows;
  assert.equal(mails.length,3);assert.deepEqual(new Set(mails.map(m=>m.para)),new Set([pessoas.func.email,pessoas.gestor.email,'rh-geral@teste.test']));
  assert.equal((mails[0].convite.match(/BEGIN:VEVENT/g)||[]).length,2);assert.match(mails[0].convite,/DTSTART:20300107T110000Z/);assert.match(mails[0].convite,/DTEND:20300107T130000Z/);
  assert.equal(new Set([...mails[0].convite.matchAll(/\r\nUID:([^\r]+)/g)].map(m=>m[1])).size,1);assert.match(mails[0].convite,/RDATE:20300108T160000Z/);assert.match(mails[0].convite,/RECURRENCE-ID:20300108T160000Z/);
  assert.equal((await chamar('func','POST',`/api/rh/pedidos/${p.id}/cancelar`,{})).status,403);
  ok(await chamar('rh','POST',`/api/rh/pedidos/${p.id}/cancelar`,{motivo:'Cancelamento administrativo'}));
  assert.equal((await calendario('gestor','2030-01')).length,0);
  assert.equal((await db.query('select sum(horas) as h from rh_creditos where pedido_id=$1',[p.id])).rows[0].h,0);
  const cancelados=(await db.query("select convite from fila_emails where convite like $1 and convite like '%METHOD:CANCEL%'",[`%UID:folga-${p.id}@%`])).rows;assert.equal(cancelados.length,3);assert.ok(cancelados.every(m=>!m.convite.includes('RECURRENCE-ID')));
});

test('Férias: três etapas, quatro calendários e cancelamento pessoal enquanto pendente',async()=>{
  const p=await ferias('func','2030-02-01');assert.equal(p.estado,'PENDENTE_RH');
  assert.equal(ok(await decidir('rh',p.id)).estado,'PENDENTE_GESTOR');
  assert.equal(ok(await decidir('gestor',p.id)).estado,'PENDENTE_DIRETOR');
  assert.equal((await calendario('diretor','2030-02')).length,0);
  assert.equal(ok(await decidir('diretor',p.id)).estado,'APROVADO');
  const mails=(await db.query('select para,convite,anexos from fila_emails where convite like $1',[`%UID:ferias-${p.id}@%`])).rows;
  assert.equal(mails.length,4);for(const quem of ['func','rh','gestor','diretor'])assert.equal((await calendario(quem,'2030-02')).length,1);
  const pendente=await ferias('func','2030-03-01');ok(await decidir('rh',pendente.id));ok(await decidir('gestor',pendente.id));
  ok(await chamar('func','POST',`/api/rh/pedidos/${pendente.id}/cancelar`,{}));assert.equal((await decidir('diretor',pendente.id)).status,403);
  assert.equal((await calendario('diretor','2030-03')).length,0);
});

test('Etapas próprias são dispensadas para RH, gerente e diretor; ninguém decide o próprio pedido',async()=>{
  const rh=await ferias('rh','2030-04-01');assert.equal(rh.estado,'PENDENTE_GESTOR');assert.equal((await decidir('rh',rh.id)).status,403);
  ok(await decidir('gestor',rh.id));assert.equal(ok(await decidir('diretor',rh.id)).estado,'APROVADO');
  const g=await ferias('gestor','2030-05-01');assert.equal(g.estado,'PENDENTE_RH');assert.equal(ok(await decidir('rh',g.id)).estado,'PENDENTE_DIRETOR');assert.equal((await decidir('gestor',g.id)).status,403);ok(await decidir('diretor',g.id));
  const d=await ferias('diretor','2030-06-01');ok(await decidir('rh',d.id));assert.equal(ok(await decidir('gestor',d.id)).estado,'APROVADO');
});

test('Responsável ausente mantém etapa pendente; RH sincroniza mudanças do departamento',async()=>{
  await db.query('update centros_custo set gerente_id=null where id=$1',[centro]);
  const p=await ferias('func','2030-07-01');assert.equal(ok(await decidir('rh',p.id)).estado,'PENDENTE_GESTOR');
  assert.equal((await decidir('rebecacarvalho.innomaker@gmail.com',p.id)).status,403);
  await db.query('update centros_custo set gerente_id=$2 where id=$1',[centro,pessoas.outro.id]);
  ok(await chamar('rh','POST',`/api/rh/pedidos/${p.id}/responsaveis`,{versao:(await ler(p.id)).versao}));
  assert.equal((await ler(p.id)).gestor_id,pessoas.outro.id);assert.equal(ok(await decidir('outro',p.id)).estado,'PENDENTE_DIRETOR');ok(await decidir('diretor',p.id));
  await db.query('update centros_custo set gerente_id=$2 where id=$1',[centro,pessoas.gestor.id]);
  await db.query('update centros_custo set diretor_id=null where id=$1',[centro]);
  const semDiretor=await ferias('func','2030-08-01');ok(await decidir('rh',semDiretor.id));assert.equal(ok(await decidir('gestor',semDiretor.id)).estado,'PENDENTE_DIRETOR');
  assert.equal((await decidir('rebecacarvalho.innomaker@gmail.com',semDiretor.id)).status,403);
  await db.query('update centros_custo set diretor_id=$2 where id=$1',[centro,pessoas.diretor.id]);
  ok(await chamar('rh','POST',`/api/rh/pedidos/${semDiretor.id}/responsaveis`,{versao:(await ler(semDiretor.id)).versao}));ok(await decidir('diretor',semDiretor.id));
});

test('Funções próprias acumuladas são dispensadas sem repetir calendário, débito ou destinatários',async()=>{
  const c=(await db.query("insert into centros_custo(nome,tipo,departamento,gerente_id,diretor_id) values('RH próprio','AREA',true,$1,$1) returning id",[pessoas.rh.id])).rows[0].id;
  await db.query('update rh_funcionarios set centro_id=$2 where usuario_id=$1',[pessoas.rh.id,c]);
  const p=ok(await chamar('rh','POST','/api/rh/pedidos',{tipo:'FOLGA',formato:'DETALHADO',motivo:'Funções acumuladas',periodos:[{data:'2030-01-09',blocos:['08:00']}]}),201);assert.equal(p.estado,'APROVADO');
  assert.equal((await chamar('rh','POST',`/api/rh/pedidos/${p.id}/cancelar`,{})).status,403);
  assert.deepEqual((await ler(p.id)).calendario_usuarios,[pessoas.rh.id]);
  assert.equal((await db.query('select count(*)::int as n from rh_creditos where pedido_id=$1',[p.id])).rows[0].n,1);
  assert.equal((await db.query('select count(*)::int as n from fila_emails where convite like $1',[`%UID:folga-${p.id}@%`])).rows[0].n,2,'pessoa e conta do RH, sem repetir as funções');
  await db.query('update rh_funcionarios set centro_id=$2 where usuario_id=$1',[pessoas.rh.id,centro]);
});

test('Aba RH consulta todas as situações com filtros e paginação, sem acesso de funcionário comum',async()=>{
  assert.equal((await chamar('func','GET','/api/rh/pedidos/gestao')).status,403);
  for(let i=0;i<55;i++)await db.query("insert into rh_pedidos(usuario_id,tipo,inicio,fim,estado) values($1,'FOLGA','2029-01-01','2029-01-01','CANCELADO')",[pessoas.func.id]);
  const url='/api/rh/pedidos/gestao?tipo=FOLGA&estado=CANCELADO';
  const a=ok(await chamar('rh','GET',url)),b=ok(await chamar('rh','GET',url+'&pagina=2'));
  assert.equal(a.resumo.total,56);assert.equal(a.lista.length,50);assert.equal(b.lista.length,6);assert.equal(a.paginas,2);
  assert.ok(a.lista.every(p=>!p.pode_decidir&&!p.pode_cancelar));
  assert.equal(ok(await chamar('rh','GET','/api/rh/pedidos/gestao?tipo=FERIAS&estado=APROVADO')).resumo.total,6);
});

test('ordenação de Folgas e férias abrange as páginas e valida coluna e direção',async()=>{
  await db.query("insert into rh_pedidos(usuario_id,tipo,inicio,fim,estado) values($1,'FOLGA','2029-01-01','2029-01-01','CANCELADO')",[pessoas.outro.id]);
  const url='/api/rh/pedidos/gestao?tipo=FOLGA&estado=CANCELADO&ordem=pessoa';
  const a=ok(await chamar('rh','GET',url+'&direcao=asc')),z=ok(await chamar('rh','GET',url+'&direcao=desc'));
  assert.equal(a.lista[0].pessoa,'Pessoa func'); assert.equal(z.lista[0].pessoa,'Pessoa outro');
  const segunda=ok(await chamar('rh','GET',url+'&direcao=asc&pagina=2'));
  assert.equal(segunda.lista.at(-1).pessoa,'Pessoa outro');
  assert.equal((await chamar('rh','GET',url+'&direcao=invalid')).status,400);
  assert.equal((await chamar('rh','GET','/api/rh/pedidos/gestao?ordem=usuario_id')).status,400);
});
