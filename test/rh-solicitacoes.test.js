import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {normalizarPeriodosFolga,totalMinutosFolga,linkComprovante,faixasFolga} from '../public/js/telas/solicitacao-rh-modelo.js';
import {ehDocx} from '../src/lib/documento-docx.js';
import {abonosDosPedidos} from '../src/lib/rh-banco.js';
import {diasInteiros} from '../src/lib/ausencias.js';

process.env.AUTH_MODE='dev';process.env.DB_DRIVER='pglite';process.env.PGLITE_DIR='memory://';
process.env.ADMIN_EMAILS='rebecacarvalho.innomaker@gmail.com';process.env.ROTINAS='off';
const pasta=await mkdtemp(path.join(os.tmpdir(),'rh-pedidos-'));
process.env.ANEXOS_DIR=pasta;delete process.env.PONTO_URL;
const {criarServidor}=await import('../src/server.js');
const {semear}=await import('../src/db/seed.js');
const {obterBanco}=await import('../src/db/index.js');
const F='solicitante.teste@innomaker.test',R='estoque.teste@innomaker.test',G='gerente.teste@innomaker.test',O='financeiro.teste@innomaker.test';
let servidor,base,db,uid,rid,gid;
async function chamar(email,metodo,url,dados){
  const res=await fetch(base+url,{method:metodo,headers:{Cookie:`dev_email=${email}`,Accept:'application/json','Content-Type':'application/json','X-Request-Id':crypto.randomUUID()},body:metodo==='GET'?undefined:JSON.stringify(dados||{})});
  return {status:res.status,corpo:res.headers.get('content-type')?.includes('json')?await res.json():await res.text()};
}
const ok=(r,status=200)=>{assert.equal(r.status,status,JSON.stringify(r.corpo));return r.corpo;};
const periodos=[{data:'2030-01-07',blocos:['08:00','08:30']},{data:'2030-01-09',blocos:['09:00']}];
const corpo=(extra={})=>({formato:'DETALHADO',tipo:'FOLGA',motivo:'Compromisso pessoal',observacao:'Retorno no próximo horário.',periodos,...extra});
before(async()=>{
  await semear();db=await obterBanco();
  await db.query("update usuarios set grupos=array_append(grupos, 'Grupo_RH') where email=$1",[R]);
  ({server:servidor}=await criarServidor());await new Promise(r=>servidor.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${servidor.address().port}`;
  uid=ok(await chamar(F,'GET','/api/me')).usuario.id;rid=ok(await chamar(R,'GET','/api/me')).usuario.id;gid=ok(await chamar(G,'GET','/api/me')).usuario.id;
  await chamar(F,'GET','/api/rh/eu');
  await db.query("update rh_funcionarios set centro_id=null,gestor_id=$2,diretor_id=null,banco_inicio=current_date,credito_inicial_min=60000,efetivacao='2020-01-01' where usuario_id=$1",[uid,gid]);
  await db.query('delete from rh_jornadas where usuario_id=$1',[uid]);
  await db.query("insert into rh_jornadas(usuario_id,inicio,dias_semana,entrada,intervalo_inicio,intervalo_fim,saida) values($1,'2020-01-01','{1,2,3,4,5}','08:00','12:00','13:00','17:00')",[uid]);
});
after(async()=>{if(servidor)await new Promise(r=>servidor.close(r));await rm(pasta,{recursive:true,force:true});});

test('Blocos validam datas, meia hora, duplicações e links; abonos não preenchem os intervalos entre datas',()=>{
  assert.equal(totalMinutosFolga(normalizarPeriodosFolga([...periodos].reverse())),90);
  assert.equal(faixasFolga(['09:30','08:30','08:00','23:30']),'08:00–09:00, 09:30–10:00, 23:30–24:00');
  for(const p of [[],[{data:'2030-02-30',blocos:['08:00']}],[periodos[0],periodos[0]],[{data:'2030-01-07',blocos:[]}],[{data:'2030-01-07',blocos:['08:15']}],[{data:'2030-01-07',blocos:['08:00','08:00']}]])assert.throws(()=>normalizarPeriodosFolga(p));
  assert.equal(linkComprovante(' https://example.com/comprovante '),'https://example.com/comprovante');
  assert.throws(()=>linkComprovante('javascript:alert(1)'));assert.throws(()=>linkComprovante('https://senha@exemplo.com'));
  const pedido={inicio:'2030-01-07',fim:'2030-01-09',periodos,tipo:'FOLGA',estado:'APROVADO',horas:1.5};
  const abonos=abonosDosPedidos([pedido]);assert.deepEqual([...abonos.keys()],['2030-01-07','2030-01-09']);assert.equal(abonos.get('2030-01-07').minutos,60);assert.equal(abonos.get('2030-01-09').minutos,30);
  assert.deepEqual(diasInteiros(pedido,[{inicio:'2020-01-01',dias_semana:[1,2,3,4,5],entrada:'08:00',saida:'09:00'}]),['2030-01-07']);
});

test('Funcionário, RH e Admin solicitam somente por si; aprovações e consulta do RH permanecem',async()=>{
  assert.deepEqual(ok(await chamar(F,'GET','/api/rh/pedidos/pessoas')).map(p=>p.usuario_id),[uid]);
  const admin='rebecacarvalho.innomaker@gmail.com';
  for(const email of [R,admin]){
    const proprioId=ok(await chamar(email,'GET','/api/me')).usuario.id;
    assert.deepEqual(ok(await chamar(email,'GET','/api/rh/pedidos/pessoas')).map(p=>p.usuario_id),[proprioId]);
    assert.equal((await chamar(email,'GET',`/api/rh/pedidos/horarios?usuario_id=${uid}&data=2030-01-07`)).status,403);
    for(const tipo of ['FOLGA','FERIAS','ATESTADO','PROVA'])assert.equal((await chamar(email,'POST','/api/rh/pedidos',corpo({usuario_id:uid,tipo}))).status,403,tipo);
    const pessoal=ok(await chamar(email,'POST','/api/rh/pedidos',corpo({tipo:'ATESTADO',comprovante_url:'https://example.com/proprio'})),201);
    assert.equal((await db.query('select usuario_id from rh_pedidos where id=$1',[pessoal.id])).rows[0].usuario_id,proprioId);
    assert.equal((await chamar(email,'POST',`/api/rh/pedidos/${pessoal.id}/decidir`,{versao:1,aprovar:true})).status,403);
  }
  assert.equal((await chamar(F,'GET',`/api/rh/pedidos/horarios?usuario_id=${rid}&data=2030-01-07`)).status,403);
  assert.equal((await chamar(F,'POST','/api/rh/pedidos',corpo({usuario_id:rid}))).status,403);
  const oferta=ok(await chamar(F,'GET',`/api/rh/pedidos/horarios?usuario_id=${uid}&data=2030-01-07`));
  assert.equal(oferta.previsto_minutos,480);assert.ok(oferta.blocos.includes('08:00'));assert.ok(!oferta.blocos.includes('12:00'));
  const pedido=ok(await chamar(F,'POST','/api/rh/pedidos',corpo({usuario_id:uid,horas:999})),201);
  const p=(await db.query('select * from rh_pedidos where id=$1',[pedido.id])).rows[0];
  assert.equal(p.criado_por,uid);assert.equal(p.usuario_id,uid);assert.equal(p.estado,'PENDENTE_RH');assert.equal(Number(p.horas),1.5);assert.equal(p.observacao,'Retorno no próximo horário.');assert.deepEqual(p.periodos,periodos);
  assert.equal((await db.query('select 1 from rh_creditos where pedido_id=$1',[p.id])).rows.length,0);
  assert.equal((await chamar(F,'POST','/api/rh/pedidos',corpo())).status,400,'horários duplicados não reservam saldo novamente');
  ok(await chamar(R,'POST',`/api/rh/pedidos/${p.id}/decidir`,{versao:1,aprovar:true}));
  assert.equal((await db.query('select 1 from rh_creditos where pedido_id=$1',[p.id])).rows.length,0,'somente a última aprovação movimenta o banco');
  ok(await chamar(G,'POST',`/api/rh/pedidos/${p.id}/decidir`,{versao:2,aprovar:true}));
  const debitos=(await db.query("select data::text,horas from rh_creditos where pedido_id=$1 order by data",[p.id])).rows;
  assert.deepEqual(debitos.map(d=>[d.data,Number(d.horas)]),[['2030-01-07',-1],['2030-01-09',-0.5]]);
  const calendario=ok(await chamar(F,'GET','/api/calendario/geral?mes=2030-01'));
  const eventos=calendario.eventos.filter(e=>e.camada==='MINHAS'&&e.tipo==='MEU_RH');assert.deepEqual(eventos.map(e=>e.data),['2030-01-07','2030-01-09']);
  const disponibilidade=ok(await chamar(R,'GET','/api/rh/disponibilidade?semana=2030-01-07'));
  assert.ok(!disponibilidade.blocos['2030-01-07']['08:00']?.includes(uid));
  assert.ok(disponibilidade.blocos['2030-01-07']['09:00'].includes(uid));
  assert.ok(disponibilidade.blocos['2030-01-08']['08:00'].includes(uid),'a data intermediária continua disponível');
  ok(await chamar(R,'POST',`/api/rh/pedidos/${p.id}/cancelar`,{motivo:'Cancelado para teste'}));
  const liquido=(await db.query('select data::text,sum(horas)::float as horas from rh_creditos where pedido_id=$1 group by data order by data',[p.id])).rows;
  assert.deepEqual(liquido.map(d=>[d.data,d.horas]),[['2030-01-07',0],['2030-01-09',0]]);
});

test('Servidor recusa horários fora da jornada, ausência sem blocos, comprovante ausente e férias fora de 15 dias',async()=>{
  for(const extra of [{periodos:[{data:'2030-01-07',blocos:['12:00']}]},{periodos:undefined},{tipo:'ATESTADO'},{tipo:'PROVA',comprovante_url:'file:///privado'},{motivo:''},{tipo:'FERIAS',periodos:undefined,inicio:'2030-03-01',fim:'2030-03-05'}])assert.equal((await chamar(F,'POST','/api/rh/pedidos',corpo(extra))).status,400,JSON.stringify(extra));
  const p=ok(await chamar(F,'POST','/api/rh/pedidos',corpo({tipo:'FERIAS',periodos:undefined,inicio:'2030-03-01',fim:'2030-03-15'})),201);
  assert.equal((await db.query('select fim::text from rh_pedidos where id=$1',[p.id])).rows[0].fim,'2030-03-15');
  const atestado=ok(await chamar(F,'POST','/api/rh/pedidos',corpo({tipo:'ATESTADO',comprovante_url:'https://example.com/atestado'})),201);
  assert.equal((await db.query('select comprovante_url from rh_pedidos where id=$1',[atestado.id])).rows[0].comprovante_url,'https://example.com/atestado');
});

test('Jornada com apenas total diário exige grade; a seleção libera somente quando o RH cadastra as faixas',async()=>{
  await db.query("insert into rh_planilhas(usuario_id,periodo,vigencia,vigencia_fim,minutos_dia) values($1,'2031.1','2031-01-01','2031-06-30',$2)",[uid,JSON.stringify({'1':120,'2':120,'3':120,'4':120,'5':120})]);
  const oferta=ok(await chamar(F,'GET',`/api/rh/pedidos/horarios?usuario_id=${uid}&data=2031-01-06`));
  assert.equal(oferta.previsto_minutos,120);assert.equal(oferta.horario_definido,false);assert.deepEqual(oferta.blocos,[]);
  const dia={data:'2031-01-06',blocos:['14:00','14:30']};
  for(const tipo of ['FOLGA','ATESTADO','PROVA']){
    const r=await chamar(F,'POST','/api/rh/pedidos',corpo({tipo,periodos:[dia],comprovante_url:'https://example.com/comprovante'}));
    assert.equal(r.status,400);assert.match(r.corpo.erro,/grade com os horários/);
  }
  assert.equal((await chamar(F,'POST','/api/rh/pedidos',corpo({periodos:[{data:'2031-01-07',blocos:['14:00','14:30','15:00','15:30','16:00']}]}))).status,400);
  await db.query("insert into rh_planilhas(usuario_id,periodo,vigencia,blocos) values($1,'2031.1','2031-01-06',$2)",[uid,JSON.stringify({'1-14:00':'T','1-14:30':'T','1-15:00':'A','1-15:30':'E'})]);
  const comGrade=ok(await chamar(F,'GET',`/api/rh/pedidos/horarios?usuario_id=${uid}&data=2031-01-06`));
  assert.equal(comGrade.horario_definido,true);assert.deepEqual(comGrade.blocos,['14:00','14:30']);
  ok(await chamar(F,'POST','/api/rh/pedidos',corpo({periodos:[dia]})),201);
});

// ZIP mínimo com diretório central: diferencia um Word de um arquivo ZIP genérico.
function zip(nomes){let offset=0;const locais=[],centrais=[];for(const nome of nomes){const n=Buffer.from(nome),local=Buffer.alloc(30),central=Buffer.alloc(46);local.writeUInt32LE(0x04034b50);local.writeUInt16LE(n.length,26);central.writeUInt32LE(0x02014b50);central.writeUInt16LE(n.length,28);central.writeUInt32LE(offset,42);locais.push(local,n);centrais.push(central,n);offset+=30+n.length;}const c=Buffer.concat(centrais),fim=Buffer.alloc(22);fim.writeUInt32LE(0x06054b50);fim.writeUInt16LE(nomes.length,8);fim.writeUInt16LE(nomes.length,10);fim.writeUInt32LE(c.length,12);fim.writeUInt32LE(offset,16);return Buffer.concat([...locais,c,fim]);}
test('Comprovantes DOCX são enviados somente para si; RH consulta anexos de pedidos e terceiros não',async()=>{
  const docx=zip(['[Content_Types].xml','word/document.xml']),zipComum=zip(['dados.txt']);
  assert.equal(ehDocx(docx),true);assert.equal(ehDocx(zipComum),false);assert.equal(ehDocx(docx.subarray(0,-1)),false);
  const upload=(arquivo,usuario=uid)=>({usuario_id:usuario,tipo:'COMPROVANTE',nome:'comprovante.docx',conteudo:arquivo.toString('base64')});
  assert.equal((await chamar(F,'POST','/api/documentos/solicitacao-rh',upload(docx,rid))).status,403);
  for(const email of [R,'rebecacarvalho.innomaker@gmail.com'])assert.equal((await chamar(email,'POST','/api/documentos/solicitacao-rh',upload(docx))).status,403);
  assert.equal((await chamar(F,'POST','/api/documentos/solicitacao-rh',upload(zipComum))).status,400);
  assert.equal((await chamar(R,'POST','/api/documentos',upload(docx))).status,400,'DOCX restrito a comprovantes de solicitações RH');
  const doc=ok(await chamar(F,'POST','/api/documentos/solicitacao-rh',upload(docx)),201);
  const p=ok(await chamar(F,'POST','/api/rh/pedidos',corpo({usuario_id:uid,tipo:'ATESTADO',periodos:[{data:'2030-01-10',blocos:['08:00']}],documento_id:doc.id})),201);
  assert.ok(p.id);assert.equal((await chamar(F,'GET',`/api/documentos/${doc.id}`)).status,200);assert.equal((await chamar(R,'GET',`/api/documentos/${doc.id}`)).status,200);assert.equal((await chamar(O,'GET',`/api/documentos/${doc.id}`)).status,403);
});
