import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {ehServico as noCliente} from '../public/js/classificacao-item.js';
import {ehServico as noServidor,SERVICO_SQL} from '../src/lib/regras.js';

process.env.AUTH_MODE='dev';process.env.DB_DRIVER='pglite';process.env.PGLITE_DIR='memory://';
process.env.ADMIN_EMAILS='rebecacarvalho.innomaker@gmail.com';process.env.ROTINAS='off';
const {criarServidor}=await import('../src/server.js');
const {semear}=await import('../src/db/seed.js');
const {obterBanco}=await import('../src/db/index.js');
const P={adm:'rebecacarvalho.innomaker@gmail.com',sup:'suprimentos.teste@innomaker.test',func:'solicitante.teste@innomaker.test',est:'estoque.teste@innomaker.test'};
let db,servidor,base,admId,funcId,estId,centro;
async function chamar(quem,metodo,url,dados){
  const r=await fetch(base+url,{method:metodo,headers:{Cookie:`dev_email=${P[quem]}`,Accept:'application/json','Content-Type':'application/json','X-Request-Id':crypto.randomUUID()},body:metodo==='GET'?undefined:JSON.stringify(dados||{})});
  return {status:r.status,corpo:await r.json()};
}
const ok=(r,status=200)=>{assert.equal(r.status,status,JSON.stringify(r.corpo));return r.corpo;};
before(async()=>{
  await semear();db=await obterBanco();({server:servidor}=await criarServidor());
  await new Promise(r=>servidor.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${servidor.address().port}`;
  admId=ok(await chamar('adm','GET','/api/me')).usuario.id;funcId=ok(await chamar('func','GET','/api/me')).usuario.id;estId=ok(await chamar('est','GET','/api/me')).usuario.id;
  centro=(await db.query("select id from centros_custo where tipo='AREA' limit 1")).rows[0].id;
});
after(async()=>{if(servidor)await new Promise(r=>servidor.close(r));});
async function compra(categoria,unidade='Serviço'){
  const ped=(await db.query("insert into pedidos(codigo,centro_id,origem,solicitante_id) values($1,$2,'AREA',$3) returning id",['CAT-'+crypto.randomUUID(),centro,funcId])).rows[0].id;
  const item=(await db.query("insert into pedido_itens(pedido_id,seq,centro_id,tipo,categoria,nome,unidade,quantidade,estado) values($1,1,$2,'AREA',$3,'Filamento do teste',$4,3,'APROVADO') returning *",[ped,centro,categoria,unidade])).rows[0];
  const co=(await db.query("insert into compras(item_id,quem_paga,quantidade,valor_total,valor_aprovado,forma_pagamento,data_compra,criado_por) values($1,'EMPRESA',3,30,30,'PIX',current_date,$2) returning *",[item.id,admId])).rows[0];
  const doc=(await db.query("insert into documentos(tipo,nome,mime,tamanho,caminho,sha256,enviado_por,entidade,entidade_id) values('NFE','nota.pdf','application/pdf',20,'teste.pdf','teste',$1,'compra',$2) returning id",[admId,co.id])).rows[0];
  return {item,co,doc};
}

test('Somente a categoria Serviço/Serviços define serviço no cliente, servidor e consultas SQL',async()=>{
  for(const [categoria,unidade,esperado] of [['Consumíveis','Serviço',false],['Mecânica','Serviço',false],['Serviço','un',true],['Serviços','un',true],['Serviços gerais','Serviço',false],['Outros','hora',false]]){
    assert.equal(noCliente({categoria,unidade}),esperado);assert.equal(noServidor({categoria,unidade}),esperado);
    const sql=(await db.query(`select ${SERVICO_SQL('i')} as servico from (select $1::text as categoria,$2::text as unidade) i`,[categoria,unidade])).rows[0];assert.equal(sql.servico,esperado);
  }
});

test('ADM corrige categoria de compra sem recebimento, preservando valores, aprovações e nota',async()=>{
  const {item,co,doc}=await compra('Serviços');const url=`/api/itens/${item.id}/categoria`;
  for(const quem of ['sup','func','est'])assert.equal((await chamar(quem,'PUT',url,{categoria:'Consumíveis',versao:item.versao,motivo:'Não é serviço',adm:true})).status,403);
  assert.equal((await chamar('adm','PUT',url,{categoria:'Consumíveis',versao:item.versao})).status,400);
  assert.equal((await chamar('adm','PUT',url,{categoria:'Categoria inexistente',versao:item.versao,motivo:'Correção'})).status,400);
  const corrigido=ok(await chamar('adm','PUT',url,{categoria:'Consumíveis',versao:item.versao,motivo:'Produto cadastrado como serviço por engano',quantidade:999,valor_total:999}));
  assert.equal(corrigido.servico,false);assert.equal(corrigido.categoria,'Consumíveis');assert.equal(corrigido.unidade,'Serviço');assert.equal(corrigido.estado,'APROVADO');assert.equal(Number(corrigido.quantidade),3);
  assert.equal((await chamar('adm','PUT',url,{categoria:'Mecânica',versao:item.versao,motivo:'Tela antiga'})).status,409);
  const depois=(await db.query('select * from compras where id=$1',[co.id])).rows[0];assert.equal(Number(depois.valor_total),30);assert.equal(Number(depois.valor_aprovado),30);assert.equal(depois.situacao,'COMPRADO');
  assert.equal((await db.query('select entidade_id from documentos where id=$1',[doc.id])).rows[0].entidade_id,co.id);
  const audit=(await db.query("select usuario_id,antes,depois,motivo from auditoria where entidade='item' and entidade_id=$1 order by id desc limit 1",[String(item.id)])).rows[0];assert.equal(audit.usuario_id,admId);assert.equal(audit.antes.servico,true);assert.equal(audit.depois.servico,false);assert.match(audit.motivo,/por engano/);
  // Mesmo com a unidade antiga, a categoria corrigida libera o fluxo de material.
  assert.equal((await chamar('func','POST',`/api/compras/${co.id}/servico-prestado`,{descricao:'Não deve confirmar serviço'})).status,400);
  ok(await chamar('sup','POST',`/api/compras/${co.id}/recebimentos`,{quantidade:1,data:'2026-12-14',precisa_inspecao:true,inspetor_id:estId}),201);
  assert.equal((await chamar('adm','PUT',url,{categoria:'Serviços',versao:corrigido.versao,motivo:'Trocar fluxo após receber'})).status,409,'não transforma recebimento físico em confirmação de serviço');
  ok(await chamar('adm','PUT',url,{categoria:'Mecânica',versao:corrigido.versao,motivo:'Correção da categoria de material'}));
});

test('Unidade Serviço isolada não bloqueia recebimento de material nem permite confirmar serviço',async()=>{
  const {co,item}=await compra('Consumíveis');
  const atual=ok(await chamar('sup','GET','/api/compras?aba=todas')).find(c=>c.id===co.id);assert.equal(noCliente(atual),false);
  assert.equal((await chamar('func','POST',`/api/compras/${co.id}/servico-prestado`,{descricao:'Produto é material'})).status,400);
  ok(await chamar('sup','POST',`/api/compras/${co.id}/recebimentos`,{quantidade:3,data:'2026-12-14',precisa_inspecao:true,inspetor_id:estId}),201);
  const rec=(await db.query('select servico from recebimentos where compra_id=$1',[co.id])).rows[0];assert.equal(rec.servico,false);
  assert.equal((await db.query('select categoria from pedido_itens where id=$1',[item.id])).rows[0].categoria,'Consumíveis');
});
