import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {primeiraBatidaDoBanco,somarDias} from '../src/lib/rh-banco.js';

process.env.AUTH_MODE='dev';process.env.DB_DRIVER='pglite';process.env.PGLITE_DIR='memory://';
process.env.ADMIN_EMAILS='rebecacarvalho.innomaker@gmail.com';process.env.ROTINAS='off';delete process.env.PONTO_URL;
const {criarServidor}=await import('../src/server.js');
const {semear}=await import('../src/db/seed.js');
const {obterBanco}=await import('../src/db/index.js');
const {hojeISO}=await import('../src/lib/http.js');
const ADM='rebecacarvalho.innomaker@gmail.com';
let db,servidor,base,sequencia=0;
const dia=n=>somarDias(hojeISO(),-n);
async function chamar(email,url,metodo='GET',dados){
  const r=await fetch(base+url,{method:metodo,headers:{Cookie:`dev_email=${email}`,Accept:'application/json','Content-Type':'application/json','X-Request-Id':crypto.randomUUID()},body:metodo==='GET'?undefined:JSON.stringify(dados||{})});
  const corpo=await r.json();assert.equal(r.status,200,JSON.stringify(corpo));return corpo;
}
async function pessoa(){
  const pontoId=990000+(++sequencia),email=`inicio-banco-${sequencia}@teste.test`;
  const uid=(await db.query("insert into usuarios(email,nome,grupos) values($1,'Teste de início do banco','{Grupo_Funcionarios}') returning id",[email])).rows[0].id;
  await db.query("insert into rh_ponto_pessoas(id,nome) values($1,'Teste de ponto')",[pontoId]);
  await db.query("insert into rh_funcionarios(usuario_id,ponto_id,vinculo,admissao,banco_inicio) values($1,$2,'ESTAGIO',$3,$3)",[uid,pontoId,dia(90)]);
  await db.query("insert into rh_jornadas(usuario_id,inicio,dias_semana,entrada,saida) values($1,$2,'{0,1,2,3,4,5,6}','09:00','10:00')",[uid,dia(90)]);
  return {uid,pontoId,email};
}
async function batidas(p,data,saida='10:00'){
  for(const [i,hora] of ['09:00',saida].entries())await db.query(`insert into rh_batidas(id,pessoa_id,tipo,momento,data,hora) values($1,$2,$3,$4,$5,$6)`,[p.pontoId*100+Number(data.slice(-2))*2+i,p.pontoId,i?'SAIDA':'ENTRADA',`${data}T${hora}:00-03:00`,data,hora]);
}
before(async()=>{await semear();db=await obterBanco();({server:servidor}=await criarServidor());await new Promise(r=>servidor.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${servidor.address().port}`;});
after(async()=>{if(servidor)await new Promise(r=>servidor.close(r));});

test('Primeira batida ignora dias vazios e o vínculo anterior, sem depender da ordem do mapa',()=>{
  const ponto=new Map([['2026-12-14',[]],['2026-12-11',[{hora:'09:00'}]],['2026-10-01',[{hora:'09:00'}]]]);
  assert.equal(primeiraBatidaDoBanco(ponto),'2026-10-01');
  assert.equal(primeiraBatidaDoBanco(ponto,'2026-12-01'),'2026-12-11');
  assert.equal(primeiraBatidaDoBanco(ponto,'2026-12-12'),null);
});

test('Saldo, Todos, relatório e prévia de folga começam na primeira batida, mantendo faltas posteriores',async()=>{
  const p=await pessoa();await batidas(p,dia(4));await batidas(p,dia(2),'10:30');
  const adicional=(data,minutos)=>[0,6].includes(new Date(data+'T00:00:00Z').getUTCDay())?minutos:0;
  const saldo=-90+adicional(dia(4),60)+adicional(dia(2),90);
  const banco=await chamar(p.email,`/api/rh/banco?de=${dia(8)}&ate=${hojeISO()}`);
  assert.equal(banco.inicio_banco,dia(4));assert.equal(banco.saldo,saldo);
  assert.equal(banco.dias.find(d=>d.data===dia(5)).conta,false);
  assert.equal(banco.dias.find(d=>d.data===dia(5)).saldo,null);
  assert.equal(banco.dias.find(d=>d.data===dia(3)).saldo,-60);
  assert.equal(banco.dias.find(d=>d.data===dia(2)).saldo,30+adicional(dia(2),90));
  const todos=await chamar(p.email,'/api/rh/banco?todos=1');assert.equal(todos.dias[0].data,dia(4));assert.equal(todos.saldo,saldo);
  assert.equal((await chamar(p.email,'/api/rh/eu')).saldo,saldo);
  const previa=await chamar(p.email,'/api/rh/pedidos/conferir','POST',{});assert.equal(previa.folga.saldo_minutos,saldo);
  const relatorio=await chamar(ADM,`/api/rh/relatorio-mensal?mes=${hojeISO().slice(0,7)}`);
  const pessoaRelatorio=relatorio.pessoas.find(f=>f.usuario_id===p.uid);assert.equal(pessoaRelatorio.saldo,saldo);assert.equal(pessoaRelatorio.inicio_banco,dia(4));
  // Uma referência de cadastro posterior também não substitui a primeira batida.
  await db.query('update rh_funcionarios set banco_inicio=$2 where usuario_id=$1',[p.uid,dia(1)]);
  assert.equal((await chamar(p.email,'/api/rh/banco?todos=1')).inicio_banco,dia(4));
});

test('Sem batidas não acumula dívida de jornada e mantém créditos e ajustes explícitos',async()=>{
  const p=await pessoa();
  let banco=await chamar(p.email,'/api/rh/banco?todos=1');assert.equal(banco.inicio_banco,null);assert.equal(banco.saldo,0);assert.ok(banco.dias.every(d=>!d.conta&&d.saldo===null));
  await db.query('update rh_funcionarios set credito_inicial_min=120 where usuario_id=$1',[p.uid]);
  await db.query("insert into rh_creditos(usuario_id,data,horas,tipo,motivo) values($1,$2,0.5,'AJUSTE','Crédito explícito')",[p.uid,dia(1)]);
  banco=await chamar(p.email,'/api/rh/banco?todos=1');assert.equal(banco.saldo,150);assert.equal(banco.inicio_banco,null);
  await batidas(p,dia(1));banco=await chamar(p.email,'/api/rh/banco?todos=1');assert.equal(banco.inicio_banco,dia(1));assert.equal(banco.saldo,150);
});

test('API mostra Período fechado antes da virada e preserva o saldo oficial sem duplicação',async()=>{
  const p=await pessoa();await batidas(p,dia(4),'10:30');
  await db.query(`insert into rh_saldos_oficiais(data,virada,matricula,nome,usuario_id,saldo_min,origem) values($1,$2,$3,'Fechamento de teste',$4,600,'Teste de diferença diária')`,[dia(2),dia(1),String(p.pontoId),p.uid]);
  const banco=await chamar(p.email,`/api/rh/banco?de=${dia(5)}&ate=${hojeISO()}`);
  const anterior=banco.dias.find(d=>d.data===dia(4));
  assert.equal(anterior.saldo,null);assert.equal(anterior.conta,false);
  assert.equal(anterior.trabalhado,90);assert.equal(anterior.diferenca_dia,anterior.creditado+anterior.abono-anterior.previsto,'período fechado mostra a conta do dia');
  const semBatidas=banco.dias.find(d=>d.data===dia(3));
  assert.equal(semBatidas.diferenca_dia,semBatidas.abono-semBatidas.previsto,'dia sem batidas depois da primeira batida também mostra a conta');
  assert.equal(banco.dias.find(d=>d.data===dia(5)).diferenca_dia,null,'não cria diferença anterior à primeira batida');
  for(const n of [5,4,3,2])assert.equal(banco.dias.find(d=>d.data===dia(n)).fechado,true);
  assert.equal(banco.dias.find(d=>d.data===dia(1)).fechado,false);
  assert.equal(banco.dias.find(d=>d.data===hojeISO()).diferenca_dia,null,'jornada em aberto continua sem fechamento');
  assert.equal(banco.saldo_atual,600+banco.dias.find(d=>d.data===dia(1)).saldo,'saldo oficial recebe apenas a variação posterior ao fechamento');
});

test('Saldo atual independe de semana, mês, total ou intervalo passado',async()=>{
  const p=await pessoa();
  await db.query('update rh_funcionarios set credito_inicial_min=120 where usuario_id=$1',[p.uid]);
  await db.query("insert into rh_creditos(usuario_id,data,horas,tipo,motivo) values($1,$2,0.5,'AJUSTE','Movimento recente')",[p.uid,dia(1)]);
  const consultas=[`de=${dia(6)}&ate=${hojeISO()}`,`mes=${hojeISO().slice(0,7)}`,'todos=1',`de=${dia(30)}&ate=${dia(20)}`];
  const saldos=[];
  for(const consulta of consultas){
    const banco=await chamar(p.email,'/api/rh/banco?'+consulta);
    assert.equal(banco.saldo_atual,150);assert.equal(banco.saldo_atual_em,hojeISO());saldos.push(banco.saldo);
  }
  assert.notEqual(saldos[3],saldos[0],'o intervalo antigo realmente possui um acumulado diferente; o cartão atual continua fixo');
});

test('dia mantém marca de alteração aplicada mesmo sem a batida excluída e fora da data principal do pedido',async()=>{
 const p=await pessoa();await batidas(p,dia(3));
 await db.query(`insert into rh_ajustes_ponto(usuario_id,acao,data,estado,motivo,itens) values($1,'EXCLUIR',$2,'APLICADO','Correção já aplicada',$3)`,[p.uid,dia(30),JSON.stringify([{acao:'EXCLUIR',batida_id:123,data:dia(2),antes:{data:dia(2),hora:'09:00',tipo:'ENTRADA'}}])]);
 for(let n=0;n<2;n++){
   const banco=await chamar(p.email,`/api/rh/banco?de=${dia(4)}&ate=${hojeISO()}`);
   assert.equal(banco.dias.find(d=>d.data===dia(2)).alterado,true);
   assert.equal(banco.dias.find(d=>d.data===dia(3)).alterado,false);
 }
});

test('Readmissão inicia na primeira batida do novo vínculo e não recupera saldo anterior',async()=>{
  const p=await pessoa();await batidas(p,dia(20));
  await db.query('update rh_funcionarios set readmitido_em=$2,banco_inicio=$2,admissao=$2 where usuario_id=$1',[p.uid,dia(5)]);
  await db.query("insert into rh_creditos(usuario_id,data,horas,tipo,motivo) values($1,$2,100,'AJUSTE','Vínculo anterior')",[p.uid,dia(19)]);
  let banco=await chamar(p.email,'/api/rh/banco?todos=1');assert.equal(banco.inicio_banco,null);assert.equal(banco.saldo,0);
  await batidas(p,dia(2));banco=await chamar(p.email,'/api/rh/banco?todos=1');assert.equal(banco.inicio_banco,dia(2));assert.equal(banco.saldo,-60);
});
