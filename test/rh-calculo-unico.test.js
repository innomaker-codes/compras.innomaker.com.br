// Banco de Horas, Painel do RH e relatório em PDF usam um só cálculo. Os valores esperados foram feitos à mão.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {bancoDeHoras} from '../src/lib/rh-banco.js';
process.env.AUTH_MODE='dev';process.env.DB_DRIVER='pglite';process.env.PGLITE_DIR='memory://';process.env.ROTINAS='off';
process.env.ADMIN_EMAILS='rebecacarvalho.innomaker@gmail.com';process.env.ANEXOS_DIR='./data/anexos-teste-calculo';delete process.env.PONTO_URL;
const {criarServidor}=await import('../src/server.js');const {semear}=await import('../src/db/seed.js');const {obterBanco}=await import('../src/db/index.js');
const RH='estoque.teste@innomaker.test';
let db,server,base,numero=0;

async function chamar(email,url){
  const r=await fetch(base+url,{headers:{Cookie:`dev_email=${email}`,Accept:'application/json','X-Request-Id':crypto.randomUUID()}});
  const corpo=r.headers.get('content-type')?.includes('application/pdf')?Buffer.from(await r.arrayBuffer()):await r.json();
  assert.equal(r.status,200,Buffer.isBuffer(corpo)?'PDF':JSON.stringify(corpo));return corpo;
}
// Grade de teste: só às quartas, 09:00–11:00 (2 horas previstas).
async function pessoa({ponto=true,desligamento=null}={}){
  const n=++numero,email=`calculo-${n}@teste.test`,pontoId=ponto?97000+n:null;
  const id=(await db.query("insert into usuarios(email,nome,grupos) values($1,$2,'{Grupo_Funcionarios}') returning id",[email,`Pessoa do cálculo ${n}`])).rows[0].id;
  if(pontoId)await db.query("insert into rh_ponto_pessoas(id,nome) values($1,'Ponto do cálculo')",[pontoId]);
  await db.query("insert into rh_funcionarios(usuario_id,ponto_id,vinculo,admissao,efetivacao,desligamento) values($1,$2,'CLT','2026-01-01','2026-01-01',$3)",[id,pontoId,desligamento]);
  await db.query("insert into rh_jornadas(usuario_id,inicio,dias_semana,entrada,saida) values($1,'2026-01-01','{3}','09:00','11:00')",[id]);
  return {id,email,pontoId,nome:`Pessoa do cálculo ${n}`};
}
let seqBatida=0;
async function batidas(p,data,...horas){
  for(const [i,hora] of horas.entries())await db.query('insert into rh_batidas(id,pessoa_id,tipo,momento,data,hora) values($1,$2,$3,$4,$5,$6)',
    [8_000_000+(++seqBatida),p.pontoId,i%2?'SAIDA':'ENTRADA',`${data}T${hora}:00-03:00`,data,hora]);
}
const credito=(p,data,horas,motivo)=>db.query("insert into rh_creditos(usuario_id,data,horas,tipo,motivo) values($1,$2,$3,'AJUSTE',$4)",[p.id,data,horas,motivo]);
const somaDias=dias=>dias.reduce((s,d)=>s+(d.saldo??0),0);

before(async()=>{await semear();db=await obterBanco();await db.query("update usuarios set grupos=array_append(grupos,'Grupo_RH') where email=$1",[RH]);
  ({server}=await criarServidor());await new Promise(r=>server.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${server.address().port}`;});
after(async()=>{if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}if(db)await db.fechar();});

test('hoje só conta depois da saída e do fim da grade; a saída do almoço não fecha o dia',()=>{
  const grade={inicio:'2026-01-01',dias_semana:[1,2,3,4,5],entrada:'08:00',intervalo_inicio:'12:00',intervalo_fim:'13:00',saida:'17:00'};
  const b=(agora,...horas)=>bancoDeHoras({de:'2027-01-20',ate:'2027-01-20',hoje:'2027-01-20',agora,inicioBanco:'2027-01-01',jornadas:[grade],
    ponto:new Map([['2027-01-20',horas.map((hora,i)=>({hora,tipo:i%2?'SAIDA':'ENTRADA'}))]])});
  assert.equal(b('12:30','08:00','12:00').dias[0].conta,false,'saiu para o almoço às 12:00');
  assert.equal(b('16:30','08:00','12:00','13:00','16:00').dias[0].conta,false,'saiu às 16:00, a grade vai até 17:00');
  const fechado=b('17:00','08:00','12:00','13:00','16:00');
  assert.equal(fechado.dias[0].conta,true);assert.equal(fechado.dias[0].saldo,-60,'7h trabalhadas − 8h previstas');assert.equal(fechado.periodo.saldo,-60);
  assert.equal(b('18:00','08:00').dias[0].conta,false,'entrada sem saída continua em andamento');
  // Sábado fora da grade: fecha com a saída (não há fim de grade) e vale em dobro.
  const sabado=bancoDeHoras({de:'2027-01-23',ate:'2027-01-23',hoje:'2027-01-23',agora:'10:05',inicioBanco:'2027-01-01',jornadas:[grade],
    ponto:new Map([['2027-01-23',[{hora:'09:00',tipo:'ENTRADA'},{hora:'10:00',tipo:'SAIDA'}]]])});
  assert.deepEqual([sabado.dias[0].trabalhado,sabado.dias[0].creditado,sabado.dias[0].saldo],[60,120,120]);
});

test('depois do desligamento os dias não contam; período antes da virada mostra a conta, fora da soma',()=>{
  const grade={inicio:'2026-01-01',dias_semana:[3],entrada:'09:00',saida:'11:00'};
  const b=bancoDeHoras({de:'2027-01-01',ate:'2027-01-31',hoje:'2027-01-25',inicioBanco:'2027-01-06',fim:'2027-01-07',jornadas:[grade],
    ponto:new Map([['2027-01-06',[{hora:'09:00',tipo:'ENTRADA'},{hora:'11:00',tipo:'SAIDA'}]]])});
  assert.equal(b.saldo,0,'13/01 e 20/01 (sem batidas, depois do desligamento) não viram dívida');
  assert.deepEqual(b.dias.filter(d=>d.desligado).map(d=>d.data)[0],'2027-01-08');
  const v=bancoDeHoras({de:'2026-12-08',ate:'2026-12-17',hoje:'2026-12-18',inicioBanco:'2026-12-16',inicioHistorico:'2026-12-09',virada:'2026-12-16',jornadas:[grade],
    ponto:new Map([['2026-12-09',[{hora:'09:00',tipo:'ENTRADA'},{hora:'10:00',tipo:'SAIDA'}]]])});
  assert.deepEqual(v.dias.map(d=>d.diferenca_dia),[null,-60,0,0,0,0,0,0,-120,0],'08/12 é antes da primeira batida; 09/12 trabalhou 1h de 2h; 16/12 faltou');
  assert.deepEqual(v.dias.map(d=>d.fechado),[true,true,true,true,true,true,true,true,false,false]);
  assert.deepEqual([v.periodo.saldo,v.calculo_fechado.saldo,v.saldo],[-120,-60,-120],'o dia fechado aparece, mas não entra na variação nem no saldo');
});

test('Painel, Banco de Horas e PDF dão os mesmos números (conta feita à mão)',async t=>{
  t.mock.timers.enable({apis:['Date'],now:new Date('2027-01-20T18:00:00-03:00')});
  const a=await pessoa();
  await db.query(`insert into rh_saldos_oficiais(data,virada,matricula,nome,usuario_id,saldo_min,origem) values('2026-12-15','2026-12-16',$1,'Pessoa do cálculo',$2,600,'Teste do cálculo único')`,[`calc-${a.id}`,a.id]);
  await batidas(a,'2026-11-25','09:00','10:00');            // novembro, fechado: −1h00 aparece, não entra no saldo
  await batidas(a,'2026-12-09','09:00','11:00');            // antes do fechamento: 0, não entra no saldo
  await batidas(a,'2026-12-16','09:00','10:30');            // 1h30 de 2h previstas: −0h30
  await batidas(a,'2026-12-20','09:00','10:00');            // domingo fora da grade: 1h trabalhada vale 2h: +2h00
  await db.query("insert into rh_pedidos(usuario_id,tipo,inicio,fim,estado) values($1,'ATESTADO','2026-12-23','2026-12-23','APROVADO')",[a.id]); // abono do dia: 0
  await batidas(a,'2026-12-30','09:00','11:00');            // 0
  await credito(a,'2026-12-22',1,'Lançamento de dezembro');  // +1h00 só no saldo
  await batidas(a,'2027-01-06','09:00','11:00');            // 0
  //                                                           13/01 sem batidas: −2h00
  await batidas(a,'2027-01-20','09:00','09:30');            // hoje, já fechado às 18:00: −1h30
  await credito(a,'2027-01-10',-2,'Lançamento de janeiro'); // −2h00 só no saldo
  await credito(a,'2027-01-25',-1,'Folga futura');          // ainda não entra
  const sem=await pessoa({ponto:false});
  const deslig=await pessoa({desligamento:'2027-01-07'});await batidas(deslig,'2027-01-06','09:00','11:00');

  // Dezembro: dias 16..31 contam. Previsto 3 quartas × 2h = 6h00; trabalhado 1h30+1h+2h = 4h30; dobra +1h; abono 2h.
  // Saldo do mês = 4h30 + 1h + 2h − 6h = +1h30. Saldo em 31/12 = 10h (oficial) + 1h30 + 1h (lançamento) = 12h30.
  // Janeiro até hoje: previsto 6h; trabalhado 2h + 0h30 = 2h30; saldo do mês −3h30. Saldo atual = 12h30 − 3h30 − 2h = 7h00.
  const dez=await chamar(RH,'/api/rh/gestao/painel?mes=2026-12'),pd=dez.pessoas.find(x=>x.usuario_id===a.id);
  assert.deepEqual({previsto:pd.previsto,trabalhado:pd.trabalhado,dobra:pd.dobra,abono:pd.abono,saldo_mensal:pd.saldo_mensal,lancamentos_min:pd.lancamentos_min,saldo_fim_mes:pd.saldo_fim_mes,saldo_atual:pd.saldo_atual},
    {previsto:360,trabalhado:270,dobra:60,abono:120,saldo_mensal:90,lancamentos_min:60,saldo_fim_mes:750,saldo_atual:420});
  assert.equal(dez.mes_passado,true);assert.equal(pd.periodo_fechado,false);
  assert.equal(pd.saldo_mensal,pd.trabalhado+pd.dobra+pd.abono-pd.previsto,'o saldo do mês fecha com as colunas');
  assert.equal(pd.saldo_fim_mes,600+pd.saldo_mensal+pd.lancamentos_min,'saldo em 31/12 = oficial + mês + lançamentos');
  const d09=pd.dias.find(d=>d.data==='2026-12-09');assert.deepEqual([d09.fechado,d09.trabalhado,d09.diferenca_dia,d09.saldo],[true,120,0,null]);
  const d02=pd.dias.find(d=>d.data==='2026-12-02');assert.deepEqual([d02.fechado,d02.diferenca_dia,d02.saldo],[true,-120,null],'02/12 fechado: a falta aparece e não entra no saldo do mês');

  const bancoDez=await chamar(RH,`/api/rh/banco?mes=2026-12&de=2026-12-01&ate=2026-12-31&usuario_id=${a.id}`);
  assert.equal(bancoDez.periodo.saldo,pd.saldo_mensal,'variação do Banco = saldo do mês do Painel');
  for(const k of ['previsto','trabalhado','abono'])assert.equal(bancoDez.periodo[k],pd[k],k);
  assert.equal(bancoDez.periodo.creditado-bancoDez.periodo.trabalhado,pd.dobra);
  assert.equal(somaDias(bancoDez.dias),pd.saldo_mensal,'total da tabela = variação');
  assert.equal(bancoDez.saldo_atual,pd.saldo_atual,'saldo atual igual nas duas telas');

  const jan=await chamar(RH,'/api/rh/gestao/painel?mes=2027-01'),pj=jan.pessoas.find(x=>x.usuario_id===a.id);
  assert.deepEqual({previsto:pj.previsto,trabalhado:pj.trabalhado,abono:pj.abono,saldo_mensal:pj.saldo_mensal,lancamentos_min:pj.lancamentos_min,saldo_fim_mes:pj.saldo_fim_mes,saldo_atual:pj.saldo_atual},
    {previsto:360,trabalhado:150,abono:0,saldo_mensal:-210,lancamentos_min:-120,saldo_fim_mes:null,saldo_atual:420});
  assert.equal(pj.saldo_atual,pd.saldo_fim_mes+pj.saldo_mensal+pj.lancamentos_min);
  const bancoJan=await chamar(RH,`/api/rh/banco?mes=2027-01&de=2027-01-01&ate=2027-01-31&usuario_id=${a.id}`);
  assert.equal(bancoJan.periodo.saldo,-210);assert.equal(bancoJan.saldo_atual,420);assert.equal(bancoJan.futuros,-60);

  const nov=await chamar(RH,'/api/rh/gestao/painel?mes=2026-11'),pn=nov.pessoas.find(x=>x.usuario_id===a.id);
  // Novembro inteiro é fechado: aparece a conta dos dias (desde a primeira batida, 25/11), que já está no saldo oficial.
  assert.deepEqual({fechado:pn.periodo_fechado,previsto:pn.previsto,trabalhado:pn.trabalhado,saldo_mensal:pn.saldo_mensal,saldo_fim_mes:pn.saldo_fim_mes,saldo_atual:pn.saldo_atual},
    {fechado:true,previsto:120,trabalhado:60,saldo_mensal:-60,saldo_fim_mes:null,saldo_atual:420});
  assert.ok(pn.dias.every(d=>d.fechado));assert.equal(pn.dias.find(d=>d.data==='2026-11-24').diferenca_dia,null,'antes da primeira batida não há conta');
  const bancoNov=await chamar(RH,`/api/rh/banco?mes=2026-11&de=2026-11-01&ate=2026-11-30&usuario_id=${a.id}`);
  assert.deepEqual([bancoNov.todo_fechado,bancoNov.calculo_fechado.saldo,bancoNov.periodo.saldo,bancoNov.saldo_atual],[true,-60,0,420]);

  assert.equal(jan.pessoas.some(x=>x.usuario_id===sem.id),false,'sem vínculo com o ponto fica fora do relatório');
  assert.equal(jan.pessoas.flatMap(x=>x.avisos).some(x=>x.codigo==='SEM_VINCULO'),false);
  const pdesl=jan.pessoas.find(x=>x.usuario_id===deslig.id);
  assert.deepEqual([pdesl.desligamento,pdesl.saldo_mensal,pdesl.saldo_atual],['2027-01-07',0,0],'13/01 e 20/01 depois do desligamento não viram dívida');

  // Antes do fim da grade de hoje (11:00), a saída das 09:30 ainda não fecha o dia.
  t.mock.timers.setTime(new Date('2027-01-20T10:00:00-03:00').getTime());
  const cedo=(await chamar(RH,'/api/rh/gestao/painel?mes=2027-01')).pessoas.find(x=>x.usuario_id===a.id);
  assert.deepEqual([cedo.saldo_mensal,cedo.saldo_atual],[-120,510]);
  assert.equal((await chamar(RH,`/api/rh/banco?usuario_id=${a.id}`)).saldo_atual,510);
  t.mock.timers.setTime(new Date('2027-01-20T18:00:00-03:00').getTime());

  const bytes=await chamar(RH,'/api/rh/gestao/relatorio.pdf?mes=2026-12'),pdf=await getDocument({data:new Uint8Array(bytes),useSystemFonts:true}).promise;
  const textos=[];for(let n=1;n<=pdf.numPages;n++)textos.push((await(await pdf.getPage(n)).getTextContent()).items.map(i=>i.str).join(' '));
  const pagina=textos.find(x=>x.includes(a.nome+' '));
  assert.ok(pagina,'página da pessoa no PDF');
  for(const trecho of ['Saldo em 31/12/2026','+12h30','+1h30','+1h00','Período fechado (saldo oficial)'])assert.ok(pagina.includes(trecho),`PDF mostra ${trecho}`);
  assert.equal(textos.some(x=>x.includes(sem.nome+' ')),false,'sem vínculo fora do PDF');
});
