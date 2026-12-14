import {test} from 'node:test';
import assert from 'node:assert/strict';
import {prepararHorarios,importarHorariosRh} from '../src/db/importar-rh-horarios.js';
import {jornadaNaData,minutosPrevistos,intervalosPrevistos,calcularDia,limiteProva} from '../src/lib/rh-banco.js';
process.env.DB_DRIVER='pglite';process.env.PGLITE_DIR='memory://';
const {obterBanco}=await import('../src/db/index.js');
const {migrar}=await import('../src/db/migrate.js');
const minutos={'0':0,'1':240,'2':240,'3':240,'4':240,'5':240,'6':0};
const linha={Matricula:'27',DataInicioVigencia:'27/04/2026',DataFimVigencia:'02/08/2026',DomingoMinutos:'0',SegundaMinutos:'390',TercaMinutos:'390',QuartaMinutos:'390',QuintaMinutos:'390',SextaMinutos:'390',SabadoMinutos:'0',CargaSemanalMinutos:'1950',LinkPlanilhaHorarios:'https://docs.google.com/spreadsheets/d/exemplo/edit'};
const fonte=linhas=>({values:[Object.keys(linha),...linhas.map(r=>Object.keys(linha).map(k=>r[k]))]});
const pessoas=[{matricula:'027'}],ajustes={'027':{'2026-04-27':minutos}};

test('Totais previstos respeitam os dias e abonam o dia inteiro sem inventar faixas de relógio',()=>{
  const j={inicio:'2026-04-27',blocos:{},minutos_dia:minutos};
  assert.equal(minutosPrevistos(j,'2026-04-27'),240);
  assert.equal(minutosPrevistos(j,'2026-05-02'),0);
  assert.deepEqual(intervalosPrevistos(j,'2026-04-27'),[]);
  assert.equal(calcularDia({data:'2026-04-27',jornada:j}).saldo,-240);
  assert.equal(calcularDia({data:'2026-04-27',jornada:j,feriado:true}).saldo,0);
  assert.equal(calcularDia({data:'2026-04-27',jornada:j,abonoPedidos:1440}).saldo,0);
  assert.equal(calcularDia({data:'2026-04-27',jornada:j,eventos:[{data:'2026-04-27',abona:true}]}).abono,240);
  assert.equal(limiteProva('ESTAGIO',j),2);
});

test('Vigências sobrepostas usam o início mais recente ainda válido e preservam o anterior',()=>{
  const anteriores={inicio:'2026-04-27',fim:'2026-08-02',minutos_dia:minutos};
  const temporaria={inicio:'2026-07-03',fim:'2026-07-15'};
  const atual={inicio:'2026-08-03'};
  const lista=[anteriores,temporaria,atual];
  assert.equal(jornadaNaData(lista,'2026-04-26'),null);
  assert.equal(jornadaNaData(lista,'2026-07-15'),temporaria);
  assert.equal(jornadaNaData(lista,'2026-07-16'),anteriores);
  assert.equal(jornadaNaData(lista,'2026-08-02'),anteriores);
  assert.equal(jornadaNaData(lista,'2026-08-03'),atual);
  assert.equal(jornadaNaData([anteriores],'2026-08-03'),null);
});

test('Importação concilia matrícula, corrige a carga confirmada, ignora inativos e preserva a fonte sem duplicar',async()=>{
  const pacote={fonte:fonte([linha,linha,{...linha,Matricula:'99'}]),pessoas,ajustes};
  const preparado=prepararHorarios(pacote.fonte,pessoas,ajustes);
  assert.equal(preparado.versoes.length,1);
  assert.equal(preparado.ignorados.length,1);
  assert.deepEqual(preparado.versoes[0].minutos,minutos);
  assert.equal(linha.SegundaMinutos,'390');
  assert.throws(()=>prepararHorarios(fonte([{...linha,CargaSemanalMinutos:'1200'}]),pessoas),/total semanal/);
  assert.throws(()=>prepararHorarios(fonte([{...linha,DataFimVigencia:'01/01/2026'}]),pessoas),/fim anterior/);
  await migrar({silencioso:true});const db=await obterBanco();
  try{
    await assert.rejects(importarHorariosRh(db,pacote),/não cadastrada/);
    const uid=(await db.query("insert into usuarios(email,nome) values('horarios@teste.test','Pessoa Horários') returning id")).rows[0].id;
    await db.query("insert into rh_funcionarios(usuario_id,matricula) values($1,'027')",[uid]);
    assert.equal((await importarHorariosRh(db,pacote)).aplicado,false);
    assert.equal((await db.query('select count(*)::int n from rh_planilhas')).rows[0].n,0);
    await importarHorariosRh(db,pacote,{aplicar:true});
    assert.equal((await importarHorariosRh(db,pacote,{aplicar:true})).repetida,true);
    const [v]=(await db.query('select * from rh_planilhas')).rows;
    assert.deepEqual(v.minutos_dia,minutos);assert.deepEqual(v.blocos,{});
    assert.deepEqual(v.plano,[]);assert.match(v.rotulo,/20h semanais/);
    assert.equal(v.vigencia_fim,'2026-08-02');
    assert.equal((await db.query('select count(*)::int n from rh_planilhas')).rows[0].n,1);
    const original=(await db.query('select origem from rh_importacoes')).rows[0].origem;
    assert.equal(original.fonte.values[1][4],'390');
  }finally{await db.fechar();}
});
