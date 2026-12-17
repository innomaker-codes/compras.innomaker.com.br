import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepararPacote, dataLegada } from '../scripts/lib/planilha-sc.mjs';

process.env.AUTH_MODE='dev';
process.env.PGLITE_DIR='memory://';
process.env.DB_DRIVER='pglite';
process.env.ROTINAS='off';
process.env.ADMIN_EMAILS='adm@teste.invalid';
const { obterBanco, comoUsuario }=await import('../src/db/index.js');
const { migrar }=await import('../src/db/migrate.js');
const { importarSC }=await import('../src/db/importar-sc.js');
const { criarServidor }=await import('../src/server.js');
let db,server,base;
const pacote=()=>({
  versao:1,sha256:'a'.repeat(64),arquivo:'teste.xlsx',
  centros:[{tipo:'PROJETO',numero:'004',codigo:'PRJ-004',nome:'LAVA',aliases:['LAVA']}],
  identidades:[{id:'ADM',nome:'ADM',email:'adm@teste.invalid'},{id:'FIN',nome:'Financeiro',email:'fin@teste.invalid'},{id:'SOL',nome:'Solicitante',email:'sol@teste.invalid'}],
  colecoes:{
    projects:[{id:'P1',name:'LAVA',destino:'LAVA',managerId:'ADM',directorId:'FIN'}],
    suppliers:[{id:'F1',name:'Fornecedor de teste',active:true,channels:[{id:'CH1',name:'Site',seller:'Fornecedor',url:'https://example.com'}]}],
    orders:[{id:'O1',projectId:'P1',requesterId:'SOL',requester:'Solicitante',email:'sol@teste.invalid',created:'2026-10-01',approval:'APROVADO',items:[{id:'I1',name:'Item teste',qty:2,unit:'un',category:'Elétrica',approvalState:'APROVADO',quotes:[{id:'Q1',supplierId:'F1',channelId:'CH1',unit:50,freight:0,selected:true}],decisionHistory:[]}]}],
    purchases:[{id:'C1',orderId:'O1',itemId:'I1',projectId:'P1',supplierId:'F1',payer:'EMPRESA',quantity:2,amount:100,method:'Outro',purchaseDate:'',invoice:{id:'D1'}}],
    refunds:[],payments:[{id:'PG1',kind:'COMPRA',sourceId:'C1',amount:100,date:'',method:'Legado'}],
    receipts:[{id:'RC1',purchaseId:'C1',qty:2,date:'',stockStatus:'LEGADO'}],
    documents:[{id:'D1',driveId:'arquivo_teste',name:'Nota.pdf',type:'application/pdf',size:50,ownerId:'SOL'}],
    vouchers:[{id:'V1',projectId:'P1',initial:50,monthly:100,start:'2026-09-02',firstMonth:'2026-09',rates:[]}],audit:[],
  },
  arquivoHistorico:[{colecao:'pagamentos',chave:'PG1',dados:{amount:100,bankData:'Somente ADM'}}],
});
before(async()=>{await migrar({silencioso:true});db=await obterBanco();});
after(async()=>{if(server)await new Promise(r=>server.close(r));await db.fechar();});
const count=async t=>(await db.query(`select count(*)::int as n from ${t}`)).rows[0].n;

test('erro de vínculo desfaz toda a carga, incluindo identidades e centros',async()=>{
  const p=pacote();p.colecoes.purchases[0].itemId='INEXISTENTE';
  await assert.rejects(importarSC(db,p),/Vínculos de compra inválidos/);
  for(const t of ['importacoes_sc','usuarios','centros_custo','pedidos','compras'])assert.equal(await count(t),0,t);
});
test('histórico mantém datas/comprovantes ausentes e impede duplicação ou nova fonte',async()=>{
  const p=pacote();const r=await importarSC(db,p);
  assert.equal(r.registros.pedidos,1);
  const purchase=(await db.query('select * from compras')).rows[0];
  assert.equal(purchase.data_compra,null);assert.equal(purchase.pago_em,null);assert.equal(purchase.pago_legado,true);
  const payment=(await db.query('select * from pagamentos')).rows[0];
  assert.equal(payment.data,null);assert.equal(payment.comprovante_id,null);
  assert.equal(await count('estoque_movimentos'),0);assert.equal(await count('fila_emails'),0);
  const auditCount=await count('auditoria');
  assert.equal((await importarSC(db,p)).repetida,true);assert.equal(await count('auditoria'),auditCount);
  p.sha256='b'.repeat(64);await assert.rejects(importarSC(db,p),/outra fonte/);
});
test('novos pagamentos ainda exigem data/comprovante e a exceção legada não é forjável pelo app',async()=>{
  const purchase=(await db.query('select * from compras')).rows[0];
  await assert.rejects(db.query("insert into pagamentos(compra_id,valor,forma) values($1,1,'PIX')",[purchase.id]),/pagamentos_dados_novos/);
  const fin=(await db.query("select id from usuarios where email='fin@teste.invalid'")).rows[0].id;
  await assert.rejects(comoUsuario({usuarioId:fin,areas:['financeiro']},()=>db.query("insert into pagamentos(compra_id,valor,forma,legado_id) values($1,1,'PIX','forjado')",[purchase.id])),/Identidade legada/);
  await assert.rejects(comoUsuario({usuarioId:fin,areas:['financeiro']},()=>db.query("update compras set legado_id='forjado' where id=$1",[purchase.id])),/Identidade legada/);
  assert.equal((await comoUsuario({usuarioId:fin,areas:['financeiro']},()=>db.query('select * from importacao_registros_sc'))).rows.length,0);
  assert.equal((await comoUsuario({usuarioId:fin,areas:['adm']},()=>db.query('select * from importacao_registros_sc'))).rows.length,1);
});
test('API mantém quitadas antigas fora de a pagar e protege os documentos do Drive',async()=>{
  await db.query("update usuarios set grupos=case when email='adm@teste.invalid' then array['Grupo_Funcionarios','sac_admin'] when email='fin@teste.invalid' then array['Grupo_Funcionarios','Grupo_Financeiro'] else array['Grupo_Funcionarios'] end where ativo");
  ({server}=await criarServidor());await new Promise(r=>server.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${server.address().port}`;
  const get=(url,email='fin@teste.invalid')=>fetch(base+url,{headers:{Cookie:`dev_email=${email}`},redirect:'manual'});
  let response=await get('/api/financeiro/compras');assert.equal(response.status,200);assert.equal((await response.json()).length,0);
  response=await get('/api/financeiro/compras?aba=pagas');const rows=await response.json();assert.equal(rows.length,1);assert.equal(rows[0].pago_legado,true);
  response=await get('/api/importacoes-sc');assert.equal(response.status,403);
  response=await get('/api/importacoes-sc','adm@teste.invalid');assert.equal(response.status,200);assert.equal((await response.json()).length,1);
  response=await get(`/api/importacoes-sc/${'a'.repeat(64)}/historico`,'adm@teste.invalid');assert.equal(response.status,200);assert.equal((await response.json())[0].dados.bankData,'Somente ADM');
  const document=(await db.query('select * from documentos')).rows[0];
  response=await get(`/api/documentos/${document.id}`);assert.equal(response.status,303);assert.equal(response.headers.get('location'),'https://drive.google.com/file/d/arquivo_teste/view');
  const unknown=(await db.query("insert into usuarios(email,nome,grupos,permissoes) values('outro@teste.invalid','Outro',array['Grupo_Funcionarios'],array['solicitacao','minhas']) returning id")).rows[0];
  assert.ok(unknown.id);
  response=await get(`/api/documentos/${document.id}`,'outro@teste.invalid');assert.equal(response.status,404);
  const pg=(await db.query('select * from pagamentos')).rows[0];
  response=await fetch(`${base}/api/pagamentos/${pg.id}/anular`,{method:'POST',headers:{Cookie:'dev_email=fin@teste.invalid','Content-Type':'application/json','X-Request-Id':crypto.randomUUID()},body:JSON.stringify({versao:pg.versao,motivo:'Correção de um pagamento histórico de teste'})});
  assert.equal(response.status,200,await response.text());
  response=await get('/api/financeiro/compras');assert.equal((await response.json()).length,1);
});
test('extração remove credenciais e preserva números/datas sem executar conteúdo',()=>{
  assert.equal(dataLegada('46267.0'),'2026-09-02');
  assert.throws(()=>dataLegada('2026-02-30'),/inválida/);
  const source={sha256:'c'.repeat(64),arquivo:'exemplo.xlsx',abas:[{nome:'Acessos',linhas:[{numero:1,celulas:{A1:'UsuarioID',F1:'senhaHash'}},{numero:2,celulas:{A2:'U1',F2:'SEGREDO'}}]}]};
  const decoded={sha256:source.sha256,erros:[],registros:[{colecao:'audit',id:'A1',valor:{id:'A1',token:'SEGREDO',before:{password:'SEGREDO',name:'Nome'}}}]};
  const p=prepararPacote(source,decoded,{projetos:[],areas:[]});
  assert.equal(JSON.stringify(p).includes('SEGREDO'),false);
  assert.equal(p.colecoes.audit[0].before.name,'Nome');
});
