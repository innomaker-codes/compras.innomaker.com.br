import {test} from 'node:test';
import assert from 'node:assert/strict';
import {lerGradeGoogle,prepararGradesGoogle} from '../src/lib/rh-grade-google.js';
import {importarGradesRh,validarGradesRh} from '../src/db/importar-rh-grades.js';
import {jornadasDaPessoa} from '../src/lib/rh-jornadas.js';
import {jornadaNaData,minutosPrevistos,ofertaAusenciaNaData} from '../src/lib/rh-banco.js';
process.env.DB_DRIVER='pglite';process.env.PGLITE_DIR='memory://';
const {obterBanco}=await import('../src/db/index.js');
const {migrar}=await import('../src/db/migrate.js');
const branco={red:1,green:1,blue:1},verde={red:217/255,green:234/255,blue:211/255},vermelho={red:244/255,green:204/255,blue:204/255};
const c=(texto='',cor=branco)=>({formattedValue:texto,effectiveFormat:{backgroundColor:cor}});
const dias=['SEGUNDA-FEIRA','TERÇA-FEIRA','QUARTA-FEIRA','QUINTA-FEIRA','SEXTA-FEIRA','SÁBADO','DOMINGO'];
const aba=(id=1,indice=0)=>({id,titulo:'2026.2',indice,grid:[{startRow:3,startColumn:1,rowData:[
  {values:[c(),...dias.map(d=>c(d))]},
  {values:[c('9h0'),c('TRABALHO'),c(),c(),c(),c(),c(),c('TRABALHO')]},
  {values:[c('9h30'),c('',verde),c('Almoço',vermelho)]},
  {values:[c('10h0'),c('CÁLCULO',vermelho),c('',vermelho)]},
]}]});
const minutos={'0':30,'1':60,'2':0,'3':0,'4':0,'5':0,'6':0};
const versao={matricula:'001',inicio:'2026-08-03',fim:null,minutos,url:'https://docs.google.com/spreadsheets/d/teste/edit',linha:2};
const pessoas=[{matricula:'001',nome:'Pessoa Teste'}];
const fonte=abas=>({versao:1,planilhas:[{nome:'Pessoa Teste',id:'teste',abas}]});
const pacote=()=>prepararGradesGoogle(fonte([aba()]),pessoas,[versao],'2026-12-14');

test('Lê dias e meia hora com trabalho por texto ou cor, excluindo almoço, aula e brancos',()=>{
  const g=lerGradeGoogle(aba());assert.equal(g.blocos['1-09:00'],'T');assert.equal(g.blocos['1-09:30'],'T');assert.equal(g.blocos['0-09:00'],'T');
  assert.equal(g.blocos['2-09:30'],'A');assert.equal(g.blocos['1-10:00'],'E');assert.equal(g.blocos['2-10:00'],'E');assert.equal(g.blocos['2-09:00'],undefined);
  assert.deepEqual(g.minutos,minutos);assert.equal(g.total,90);
  const ruim=aba();ruim.grid[0].rowData[2].values[0]=c('10h30');assert.throws(()=>lerGradeGoogle(ruim),/30 minutos/);
  const duplicado=aba();duplicado.grid[0].rowData[2].values[0]=c('9h0');assert.throws(()=>lerGradeGoogle(duplicado),/30 minutos/);
});

test('Usa a primeira aba (mais recente) e a vigência atual; divergência não recua para uma aba antiga',()=>{
  const antigo={...aba(2,1),titulo:'2025.2'},atual=aba();
  const p=prepararGradesGoogle(fonte([antigo,atual]),pessoas,[versao],'2026-12-14');
  assert.deepEqual(p.pendencias,[]);assert.equal(p.grades[0].aba_id,1);assert.equal(p.grades[0].inicio,'2026-08-03');assert.deepEqual(p.grades[0].minutos,minutos);
  const errado=aba();errado.grid[0].rowData[1].values[1]=c();
  const bloqueado=prepararGradesGoogle(fonte([antigo,errado]),pessoas,[versao],'2026-12-14');assert.equal(bloqueado.grades.length,0);assert.match(bloqueado.pendencias[0],/aba mais recente/);
  const trocado=prepararGradesGoogle(fonte([aba()]),pessoas,[{...versao,url:'https://docs.google.com/spreadsheets/d/outra/edit'}],'2026-12-14');assert.match(trocado.pendencias[0],/link da vigência/i);
});

test('Validação recusa matrícula duplicada, fonte falsa, dias fora da vigência e totais incorretos',()=>{
  const p=pacote();assert.equal(validarGradesRh(p).length,1);
  assert.throws(()=>validarGradesRh({...p,grades:[p.grades[0],{...p.grades[0],matricula:'1'}]}),/repetida/);
  for(const extra of [{matricula:''},{matricula:'000'},{referencia:'2026-02-30'},{referencia:'2020-01-01'},{fonte_url:'https://outra.com'},{blocos:{'1-09:15':'T'}},{minutos:{...minutos,1:90}}])assert.throws(()=>validarGradesRh({...p,grades:[{...p.grades[0],...extra}]}));
});

test('Importa sem duplicar, mantém totais antigos e usuários; falta de vínculo não grava nenhuma grade',async()=>{
  await migrar({silencioso:true});const db=await obterBanco();
  try{
    const uid=(await db.query("insert into usuarios(email,nome,grupos,permissoes) values('grade@teste.test','Pessoa Teste','{Grupo_Funcionarios}','{consulta}') returning id")).rows[0].id;
    await db.query("insert into rh_funcionarios(usuario_id,matricula) values($1,'1')",[uid]);
    const antiga=(await db.query("insert into rh_planilhas(usuario_id,periodo,vigencia,minutos_dia,rotulo) values($1,'2026.2','2026-08-03',$2,'Histórico diário') returning id",[uid,JSON.stringify(minutos)])).rows[0].id;
    const p=pacote(),faltante={...p.grades[0],matricula:'002'};
    await assert.rejects(importarGradesRh(db,{...p,grades:[p.grades[0],faltante]},{aplicar:true}),/vínculo único/);
    assert.equal((await db.query('select count(*)::int n from rh_planilhas')).rows[0].n,1);
    assert.equal((await importarGradesRh(db,p)).aplicado,false);assert.equal((await db.query('select count(*)::int n from rh_planilhas')).rows[0].n,1);
    const antes=(await db.query('select email,nome,grupos,permissoes from usuarios where id=$1',[uid])).rows[0];
    const aplicado=await importarGradesRh(db,p,{aplicar:true});assert.equal(aplicado.grades_novas,1);assert.equal(aplicado.grades_conferidas,1);
    assert.equal((await importarGradesRh(db,p,{aplicar:true})).ja_importadas,1);assert.equal((await db.query('select count(*)::int n from rh_planilhas')).rows[0].n,2);
    const anterior=(await db.query('select minutos_dia from rh_planilhas where id=$1',[antiga])).rows[0];assert.deepEqual(anterior.minutos_dia,minutos);
    assert.deepEqual((await db.query('select email,nome,grupos,permissoes from usuarios where id=$1',[uid])).rows[0],antes);
    const jornada=jornadaNaData(await jornadasDaPessoa(db,uid),'2026-12-14');assert.equal(jornada.minutos_dia,null);assert.equal(minutosPrevistos(jornada,'2026-12-14'),60);assert.deepEqual(ofertaAusenciaNaData(jornada,'2026-12-14').blocos,['09:00','09:30']);
    await db.query("insert into rh_planilhas(usuario_id,periodo,vigencia,blocos) values($1,'2026.2','2026-12-01','{}')",[uid]);
    await assert.rejects(importarGradesRh(db,p,{aplicar:true}),/início mais recente/);
  }finally{await db.fechar();}
});
