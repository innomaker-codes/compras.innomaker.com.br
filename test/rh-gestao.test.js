import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {minutosCredito} from '../public/js/telas/rh-creditos-modelo.js';
process.env.AUTH_MODE='dev';process.env.DB_DRIVER='pglite';process.env.PGLITE_DIR='memory://';process.env.ROTINAS='off';process.env.ADMIN_EMAILS='rebecacarvalho.innomaker@gmail.com';process.env.ANEXOS_DIR='./data/anexos-teste-gestao';delete process.env.PONTO_URL;
const {criarServidor}=await import('../src/server.js');const {semear}=await import('../src/db/seed.js');const {obterBanco}=await import('../src/db/index.js');
let db,server,base,numero=0;
const RH='estoque.teste@innomaker.test',ADM='rebecacarvalho.innomaker@gmail.com';
async function chamar(email,metodo,url,dados,opId=crypto.randomUUID()){
  const r=await fetch(base+url,{method:metodo,headers:{Cookie:`dev_email=${email}`,Accept:'application/json','Content-Type':'application/json','X-Request-Id':opId},body:metodo==='GET'?undefined:JSON.stringify(dados||{})});
  return {status:r.status,corpo:r.headers.get('content-type')?.includes('application/pdf')?Buffer.from(await r.arrayBuffer()):await r.json()};
}
const ok=(r,s=200)=>{assert.equal(r.status,s,Buffer.isBuffer(r.corpo)?'PDF':JSON.stringify(r.corpo));return r.corpo;};
async function pessoa(registra=true){const n=++numero,email=`gestao-${n}@teste.test`,id=(await db.query("insert into usuarios(email,nome,grupos) values($1,$2,'{funcionarios}') returning id",[email,`Pessoa de conferência ${n}`])).rows[0].id;
  await db.query("insert into rh_funcionarios(usuario_id,registra_ponto,vinculo,admissao,efetivacao,ponto_id) values($1,$2,'ESTAGIO','2026-01-01','2020-01-01',$3)",[id,registra,99000+n]);
  await db.query("insert into rh_jornadas(usuario_id,inicio,dias_semana,entrada,saida) values($1,'2020-01-01','{0,1,2,3,4,5,6}','09:00','10:00')",[id]);return{id,email,ponto:99000+n};}
before(async()=>{await semear();db=await obterBanco();await db.query("update usuarios set grupos=array_append(grupos,'RH') where email=$1",[RH]);({server}=await criarServidor());await new Promise(r=>server.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${server.address().port}`;});
after(async()=>{if(server)await new Promise(r=>server.close(r));});

test('Matrícula automática segue o maior número, permite edição e impede equivalência duplicada com zeros',async()=>{
  const antes=ok(await chamar(RH,'GET','/api/rh/funcionarios/proxima-matricula')).matricula,p=await pessoa();
  const m=(await db.query('select matricula from rh_funcionarios where usuario_id=$1',[p.id])).rows[0].matricula;assert.equal(Number(m),Number(antes));
  await db.query("update rh_funcionarios set matricula='0800' where usuario_id=$1",[p.id]);
  assert.equal(ok(await chamar(RH,'GET','/api/rh/funcionarios/proxima-matricula')).matricula,'801');
  const outro=await pessoa();assert.equal((await db.query('select matricula from rh_funcionarios where usuario_id=$1',[outro.id])).rows[0].matricula,'801');
  await assert.rejects(db.query("update rh_funcionarios set matricula='800' where usuario_id=$1",[outro.id]),/matrícula|matricula/i);
});

test('Sem ponto não há banco/crédito/folga; aviso de ausência tem somente ciência do RH e férias mantêm aquisição normal',async()=>{
  const p=await pessoa(false),eu=ok(await chamar(p.email,'GET','/api/rh/eu'));assert.equal(eu.funcionario.registra_ponto,false);assert.ok(eu.pontos_ferias.adquiridos>0);assert.equal(eu.saldo,0);
  const banco=ok(await chamar(p.email,'GET','/api/rh/banco'));assert.equal(banco.sem_banco,true);assert.deepEqual(banco.dias,[]);assert.equal(banco.papeis.registra_ponto,false);
  assert.equal((await chamar(p.email,'POST','/api/rh/pedidos',{tipo:'FOLGA',inicio:'2027-02-03',fim:'2027-02-03',motivo:'Ausência pessoal'})).status,400);
  assert.equal((await chamar(RH,'POST','/api/rh/creditos',{usuario_id:p.id,data:'2026-09-30',horas:1,motivo:'Não possui banco'})).status,400);
  const a=ok(await chamar(p.email,'POST','/api/rh/avisos-ausencia',{inicio:'2027-02-03',fim:'2027-02-03',motivo:'Ausência para ciência'}),201);
  const antes=(await db.query('select versao from rh_pedidos where id=$1',[a.id])).rows[0];
  const aprovado=ok(await chamar(RH,'POST',`/api/rh/pedidos/${a.id}/decidir`,{aprovar:true,versao:antes.versao}));assert.equal(aprovado.estado,'APROVADO');
  assert.equal((await db.query('select id from rh_creditos where pedido_id=$1',[a.id])).rows.length,0);
  const ferias=ok(await chamar(p.email,'POST','/api/rh/pedidos',{formato:'DETALHADO',tipo:'FERIAS',inicio:'2027-06-01',fim:'2027-06-15',motivo:'Férias normais'}),201);assert.equal(ferias.estado,'PENDENTE_RH');
});

test('Créditos em lote são atômicos, mantêm precisão de minutos e não duplicam no reenvio',async()=>{
  assert.equal(minutosCredito('+9h48'),588);assert.equal(minutosCredito('-1h30'),-90);
  const p=await pessoa(),q=await pessoa(),sem=await pessoa(false),item=(uid,quantidade)=>({usuario_id:uid,quantidade,competencia:'2026-09',data:'2026-09-30',categoria:'Ajuste administrativo',motivo:'Lançamento autorizado de conferência'});
  let r=await chamar(RH,'POST','/api/rh/gestao/creditos',{itens:[item(p.id,'+0h01'),item(sem.id,'+1h00')]});assert.equal(r.status,400);
  assert.equal((await db.query('select id from rh_creditos where usuario_id=$1',[p.id])).rows.length,0);
  const op=crypto.randomUUID(),body={itens:[item(p.id,'+0h01'),item(q.id,'-1h30')]};r=await chamar(RH,'POST','/api/rh/gestao/creditos',body,op);ok(r,201);assert.equal(r.corpo.ids.length,2);
  assert.deepEqual(ok(await chamar(RH,'POST','/api/rh/gestao/creditos',body,op),201),r.corpo);
  const banco=ok(await chamar(p.email,'GET','/api/rh/banco'));assert.equal(banco.saldo,1);
  assert.equal((await chamar(p.email,'GET','/api/rh/gestao/painel?mes=2026-09')).status,403);
});

test('Painel usa a grade, abonos e lançamentos; PDF tem uma página por funcionário e resumo final sem batidas',async()=>{
  const p=await pessoa();for(const [i,hora]of ['09:00','11:00'].entries())await db.query('insert into rh_batidas(id,pessoa_id,tipo,momento,data,hora) values($1,$2,$3,$4,$5,$6)',[p.ponto*10+i,p.ponto,i?'SAIDA':'ENTRADA',`2026-09-30T${hora}:00-03:00`,'2026-09-30',hora]);
  const painel=ok(await chamar(RH,'GET','/api/rh/gestao/painel?mes=2026-09')),r=painel.pessoas.find(x=>x.usuario_id===p.id);
  assert.equal(r.previsto,60);assert.equal(r.trabalhado,120);assert.equal(r.extra_trabalhado_min,60);assert.ok(painel.ranking.some(x=>x.usuario_id===p.id&&x.extra_min===60));
  const bytes=ok(await chamar(RH,'GET','/api/rh/gestao/relatorio.pdf?mes=2026-09')),pdf=await getDocument({data:new Uint8Array(bytes),useSystemFonts:true}).promise;
  assert.equal(pdf.numPages,painel.pessoas.length+1);
  const textos=[];for(let n=1;n<=pdf.numPages;n++)textos.push((await(await pdf.getPage(n)).getTextContent()).items.map(i=>i.str).join(' '));
  assert.ok(textos.at(-1).includes('RESUMO GERAL'));assert.ok(textos.at(-1).includes(r.nome));assert.ok(!textos.join(' ').includes('09:00'));
  fs.mkdirSync('data/rh-relatorio-modelo',{recursive:true});fs.writeFileSync('data/rh-relatorio-modelo/validacao-relatorio.pdf',bytes);
});

test('Plano preserva o PDF com nome completo e só entra na fila Google ao salvar a grade',async()=>{
  const p=await pessoa(),nome='Pessoa com nome completo para o plano';
  await db.query('insert into rh_fichas(usuario_id,dados) values($1,$2)',[p.id,JSON.stringify({nome_completo:nome})]);
  const conteudo=Buffer.from('%PDF-1.4\nplano de estudo de conferencia');
  const doc=ok(await chamar(RH,'POST','/api/documentos/plano-estudo',{usuario_id:p.id,tipo:'OUTRO',nome:'original.pdf',nome_plano:'Plano 2027.1',conteudo:conteudo.toString('base64')}),201);
  assert.equal(doc.nome,`Plano 2027.1 _ ${nome}.pdf`);
  assert.equal((await db.query("select id from rh_google_fila where tipo='PLANO_ESTUDO' and documento_id=$1",[doc.id])).rows.length,0);
  ok(await chamar(RH,'POST',`/api/rh/planilhas/${p.id}`,{periodo:'2027.1',vigencia:'2027-01-01',blocos:{'1-09:00':'T','1-09:30':'T'},plano:[],documento_id:doc.id}),201);
  assert.equal((await db.query("select estado from rh_google_fila where tipo='PLANO_ESTUDO' and documento_id=$1",[doc.id])).rows[0].estado,'PENDENTE');
  const d=(await db.query('select caminho from documentos where id=$1',[doc.id])).rows[0];
  assert.deepEqual(fs.readFileSync(`${process.env.ANEXOS_DIR}/${d.caminho}`),conteudo);
});
