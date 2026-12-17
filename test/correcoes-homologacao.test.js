import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
process.env.AUTH_MODE='dev';process.env.DB_DRIVER='pglite';process.env.PGLITE_DIR='memory://';
process.env.ADMIN_EMAILS='rebecacarvalho.innomaker@gmail.com';process.env.ROTINAS='off';
const { semear }=await import('../src/db/seed.js');
const { criarServidor }=await import('../src/server.js');
const { obterBanco }=await import('../src/db/index.js');
const { CUSTOS_SQL }=await import('../src/lib/regras.js');
let db,server,base;
const P={adm:process.env.ADMIN_EMAILS,fin:'financeiro.teste@innomaker.test',sup:'suprimentos.teste@innomaker.test',func:'solicitante.teste@innomaker.test',ger:'gerente.teste@innomaker.test',dir:'diretora.teste@innomaker.test'};
async function api(quem,metodo,url,dados) {
 const r=await fetch(base+'/api'+url,{method:metodo,headers:{Cookie:`dev_email=${P[quem]}`,Accept:'application/json','Content-Type':'application/json','X-Request-Id':crypto.randomUUID()},body:dados===undefined?undefined:JSON.stringify(dados)});
 return {status:r.status,corpo:await r.json()};
}
const ok=(r,status=200)=>{assert.equal(r.status,status,JSON.stringify(r.corpo));return r.corpo;};
before(async()=>{await semear();db=await obterBanco();({server}=await criarServidor());await new Promise(r=>server.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${server.address().port}`;});
after(async()=>{await new Promise(r=>server.close(r));await db.fechar();});

test('Administrador não decide a própria conta; outro aprovador decide e a recusa própria também é bloqueada',async()=>{
 const uid=(await db.query('select id from usuarios where email=$1',[P.fin])).rows[0].id;
 await db.query("insert into fin_cfg_perfis(usuario_id,perfil) values($1,'APROVADOR') on conflict(usuario_id) do update set perfil=excluded.perfil",[uid]);
 ok(await api('adm','POST','/fin/alcadas',{tipo:'PAGAMENTO',valor_min:0}),201);
 const forn=ok(await api('adm','POST','/fin/pessoas',{tipo:'FORNECEDOR',nome:'Fornecedor da homologação'}),201);
 const conta=ok(await api('adm','GET','/fin/contas')).find(k=>k.codigo==='4.20.01');
 const titulo=ok(await api('adm','POST','/fin/titulos',{tipo:'PAGAR',fornecedor_id:forn.id,descricao:'Conta criada pelo administrador',valor:100,conta_id:conta.id,competencia:'2026-12-17',emissao:'2026-12-17',vencimento:'2026-12-30'}),201)[0];
 const ap=ok(await api('adm','GET','/fin/aprovacoes')).find(a=>a.entidade_id===titulo.id&&a.entidade==='fin_titulos');
 assert.equal(ap.pode_decidir,false);
 for(const decisao of ['APROVAR','RECUSAR'])assert.equal((await api('adm','POST',`/fin/aprovacoes/${ap.id}/decidir`,{decisao,justificativa:'Teste de segregação'})).status,403);
 assert.equal((await db.query('select status from fin_aprovacoes where id=$1',[ap.id])).rows[0].status,'PENDENTE');
 assert.equal(ok(await api('fin','GET','/fin/aprovacoes')).find(a=>a.id===ap.id).pode_decidir,true);
 ok(await api('fin','POST',`/fin/aprovacoes/${ap.id}/decidir`,{decisao:'APROVAR'}));
});

test('balancete mostra saldo anterior e saldo final, inclusive conta sem movimento; razão não corta em 5000 linhas',async()=>{
 const contas=ok(await api('adm','GET','/fin/contas'));
 const d=contas.find(k=>k.codigo==='1.2.01'),c=contas.find(k=>k.codigo==='2.1.01');
 const inicial=ok(await api('adm','GET','/fin/balancete?de=2028-06-01&ate=2028-06-30')).contas;
 await db.tx(async q=>{
  await q.query(`with h as (
    insert into fin_lancamentos(data,evento,origem,chave,historico)
    select '2028-05-01'::date,'TESTE','homologacao','volume:'||n,'Verificação de razão completo' from generate_series(1,2501) n returning id
   ) insert into fin_lancamento_linhas(lancamento_id,conta_id,debito,credito)
     select h.id, x.conta, x.d, x.c from h cross join (values($1::int,1,0),($2::int,0,1)) x(conta,d,c)`,[d.id,c.id]);
 });
 const razao=ok(await api('adm','GET','/fin/razao?de=2028-05-01&ate=2028-05-31'));
 assert.equal(razao.length,5002);assert.equal(new Set(razao.map(l=>l.id)).size,5002);
 const bal=ok(await api('adm','GET','/fin/balancete?de=2028-06-01&ate=2028-06-30'));
 assert.equal(bal.fecha,true);
 for(const conta of [d,c]){
  const esperado=Number(inicial.find(k=>k.id===conta.id)?.saldo||0)+2501;
  const k=bal.contas.find(k=>k.id===conta.id);assert.equal(Number(k.saldo_anterior),esperado);assert.equal(Number(k.saldo),esperado);assert.equal(Number(k.debito),0);assert.equal(Number(k.credito),0);
 }
 const maio=ok(await api('adm','GET','/fin/balancete?de=2028-05-01&ate=2028-05-31')).contas.find(k=>k.id===d.id);
 assert.equal(Number(maio.movimento),2501);assert.equal(Number(maio.saldo_anterior),0);
 assert.equal((await api('adm','GET','/fin/balancete?de=2028-06-30&ate=2028-06-01')).status,400);
});

test('corrigir preço não muda custo de mês fechado; nova baixa usa novo preço e estorno usa preço original',async()=>{
 const centro=ok(await api('adm','GET','/centros')).find(c=>c.nome==='Manutenção');
 const local=ok(await api('sup','GET','/locais'))[0];
 const item=ok(await api('sup','POST','/estoque',{classificacao:'CON',nome:'Material com custo histórico',categoria:'Consumíveis',unidade:'un',quantidade:10,unitario:12.345678,local_id:local.id,data:'2026-10-01'}),201).criados[0];
 await db.query('update estoque_itens set unitario=12.345678 where id=$1',[item.id]);
 const baixa=ok(await api('sup','POST',`/estoque/${item.id}/baixas`,{quantidade:2,centro_id:centro.id,data:'2026-10-15',versao:item.versao}),201);
 const custo=async()=>Number((await db.query(`select sum(valor) as valor from (${CUSTOS_SQL}) x where centro_id=$1 and origem='ESTOQUE' and data between '2026-10-01' and '2026-10-31'`,[centro.id])).rows[0].valor);
 const antes=await custo();assert.equal(antes,24.691356);
 const atual=ok(await api('sup','GET',`/estoque/${item.id}`));
 await db.query(`insert into fin_cfg(chave,valor) values('bloqueio_todos','"2026-10-31"'::jsonb) on conflict(chave) do update set valor=excluded.valor`);
 const editado=ok(await api('sup','PUT',`/estoque/${item.id}`,{unitario:20,local_id:local.id,versao:atual.versao,motivo:'Preço corrigido para novas saídas'}));
 assert.equal(await custo(),antes);
 const outra=ok(await api('sup','POST',`/estoque/${item.id}/baixas`,{quantidade:1,centro_id:centro.id,data:'2026-12-17',versao:editado.versao}),201);
 assert.equal(Number(outra.unitario_custo),20);
 const estorno=ok(await api('sup','POST',`/estoque/movimentos/${baixa.id}/estorno`,{motivo:'Devolução após correção do cadastro'}),201);
 assert.equal(Number(estorno.unitario_custo),12.345678);assert.equal(await custo(),antes);
 await assert.rejects(db.query('update estoque_movimentos set unitario_custo=99 where id=$1',[baixa.id]),/custo histórico/);
 const consulta=ok(await api('func','GET',`/estoque/${item.id}`));
 assert.equal('unitario' in consulta,false);assert.equal(consulta.movimentos.some(m=>'unitario_custo' in m),false);
});

test('compra acima do aprovado, despesas excedentes e pagamento de excesso legado são bloqueados',async()=>{
 const centro=ok(await api('adm','GET','/centros')).find(c=>c.nome==='Manutenção');
 const ped=ok(await api('func','POST','/pedidos',{centro_id:centro.id,itens:[{nome:'Material para validar aprovação',categoria:'Consumíveis',unidade:'un',quantidade:2,descricao:'Homologação',prioridade:'MEDIA',data_desejada:'2030-02-01'}]}),201);
 const itemId=ped.itens[0].id;
 const item=async()=>ok(await api('adm','GET',`/itens/${itemId}`));
 ok(await api('ger','POST','/itens/decisoes',{decisoes:[{item_id:itemId,versao:(await item()).versao,resultado:'APROVADO'}]}));
 const forn=ok(await api('sup','GET','/fornecedores'))[0];
 const cot=ok(await api('sup','POST',`/itens/${itemId}/cotacoes`,{fornecedor_id:forn.id,unitario:5,frete:0}),201);
 ok(await api('sup','POST',`/itens/${itemId}/enviar-aprovacao`,{cotacao_id:cot.id,justificativa:'Preço de referência',versao:(await item()).versao}));
 for(let n=0;n<4&&(await item()).estado!=='APROVADO';n++)for(const quem of ['ger','dir']){
  const x=ok(await api(quem,'GET','/aprovacoes')).itens.find(i=>i.id===itemId);
  if(x)ok(await api(quem,'POST','/itens/decisoes',{decisoes:[{item_id:itemId,versao:x.versao,resultado:'APROVADO'}]}));
 }
 const dados={item_id:itemId,quem_paga:'EMPRESA',valor_total:11,forma_pagamento:'PIX'};
 assert.equal((await api('sup','POST','/compras',dados)).status,409);
 assert.equal(Number((await db.query('select count(*) as n from compras where item_id=$1',[itemId])).rows[0].n),0);
 const compra=ok(await api('sup','POST','/compras',{...dados,valor_total:10}),201);
 assert.equal((await api('sup','POST',`/compras/${compra.id}/despesas`,{tipo:'FRETE',valor:1,quem_paga:'EMPRESA',data:'2026-12-17'})).status,409);
 await db.query('update compras set valor_total=11 where id=$1',[compra.id]);
 const pg=await api('adm','POST',`/compras/${compra.id}/pagamentos`,{valor:11,data:'2026-12-17',forma:'PIX'});
 assert.equal(pg.status,409);assert.match(pg.corpo.erro,/acima do valor aprovado/);
 const regularizacao=ok(await api('sup','POST',`/compras/${compra.id}/alterar-quantidade`,{quantidade:2,valor:11,versao:compra.versao,motivo:'Regularizar excesso antigo com aprovação expressa'}));
 assert.equal(regularizacao.aprovacao,true);
 for(const quem of ['ger','dir']){
   const pendencia=ok(await api(quem,'GET','/aprovacoes')).mudancas.find(x=>x.id===compra.id);
   if(pendencia)ok(await api(quem,'POST',`/compras/${compra.id}/quantidade-decisao`,{resultado:'APROVADO',versao:pendencia.versao}));
 }
 const regularizada=(await db.query('select valor_aprovado,alteracao_quantidade from compras where id=$1',[compra.id])).rows[0];
 assert.equal(Number(regularizada.valor_aprovado),11);assert.equal(regularizada.alteracao_quantidade,null);
});
