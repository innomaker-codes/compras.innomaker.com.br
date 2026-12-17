import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
process.env.DB_DRIVER='pglite';process.env.PGLITE_DIR='memory://';process.env.ROTINAS='off';
const {obterBanco}=await import('../src/db/index.js');
const {migrar}=await import('../src/db/migrate.js');
const {importarSaldosOficiaisRh}=await import('../src/db/importar-rh-saldos-oficiais.js');
const {importarPedidosInformadosRh}=await import('../src/db/importar-rh-pedidos-informados.js');
const {dadosDoBanco}=await import('../src/routes/rh.js');
let db,uid;
before(async()=>{
 await migrar({silencioso:true});db=await obterBanco();
 uid=(await db.query("insert into usuarios(nome,email) values('Pessoa Curta','pessoa@fechamento.test') returning id")).rows[0].id;
 await db.query("insert into rh_funcionarios(usuario_id,matricula,efetivacao) values($1,'011','2020-01-01')",[uid]);
});
after(async()=>{await db.fechar();});
const fechamento={versao:1,data:'2026-12-15',virada:'2026-12-16',saldos:[{matricula:'011',nome:'Pessoa de Nome Completo',nomes_aceitos:['Pessoa Curta'],email:'pessoa@fechamento.test',saldo:'30:39'},{matricula:'005',nome:'Outra Pessoa Sem Cadastro',saldo:'164:15'}]};

test('fechamento aceita nome abreviado explicitamente conferido, preserva matrícula/e-mail e não duplica',async()=>{
 const antes=await importarSaldosOficiaisRh(db,fechamento);assert.equal(antes.aplicado,false);assert.equal(antes.vinculados,1);assert.equal(antes.sem_cadastro.length,1);
 await assert.rejects(importarSaldosOficiaisRh(db,{...fechamento,saldos:[{...fechamento.saldos[0],email:'outra@fechamento.test'}]}),/identidade/);
 await importarSaldosOficiaisRh(db,fechamento,{aplicar:true});await importarSaldosOficiaisRh(db,fechamento,{aplicar:true});
 const r=(await db.query('select matricula,saldo_min,usuario_id from rh_saldos_oficiais order by matricula')).rows;
 assert.deepEqual(r,[{matricula:'11',saldo_min:1839,usuario_id:uid},{matricula:'5',saldo_min:9855,usuario_id:null}]);
 await assert.rejects(importarSaldosOficiaisRh(db,{...fechamento,saldos:[{...fechamento.saldos[0],saldo:'16:39'}]},{aplicar:true}),/outro saldo oficial/);
});

test('folga futura pendente e férias importadas ficam fora do fechamento e preservam o progresso',async()=>{
 const gestor=(await db.query("insert into usuarios(nome,email) values('Gestor','gestor@fechamento.test') returning id")).rows[0].id;
 await db.query("insert into rh_funcionarios(usuario_id,matricula) values($1,'008')",[gestor]);
 const folga={id:'FOL-20261215160729-5854',matricula:'011',nome:'Pessoa Curta',email:'pessoa@fechamento.test',tipo:'FOLGA',estado:'PENDENTE_RH',inicio:'2026-12-18',fim:'2026-12-18',horas:3,solicitado_em:'2026-12-15T16:07:29-03:00',periodos:[{data:'2026-12-18',blocos:['13:00','13:30','14:00','14:30','15:00','15:30']}]};
 const ferias={...folga,id:'FER-20261211125127-2355',tipo:'FERIAS',estado:'PENDENTE_GESTOR',gestor_matricula:'008',inicio:'2027-01-25',fim:'2027-02-08',horas:null,periodos:[],rh_aprovou_em:'2026-12-11T12:54:27-03:00'};
 await importarPedidosInformadosRh(db,[folga,ferias],{aplicar:true});
 assert.equal((await importarPedidosInformadosRh(db,[folga,ferias],{aplicar:true})).novos,0);
 const f=(await db.query('select * from rh_funcionarios where usuario_id=$1',[uid])).rows[0];
 const banco=await dadosDoBanco(db,f,'2026-12-01','2026-12-31');assert.equal(banco.saldo,1839);
 assert.equal(Number((await db.query('select count(*) as n from rh_creditos where usuario_id=$1',[uid])).rows[0].n),0);
 await db.query("insert into rh_creditos(usuario_id,data,horas,tipo,motivo) values($1,'2026-12-16',1,'AJUSTE','Após fechamento')",[uid]);
 assert.equal((await dadosDoBanco(db,f,'2026-12-01','2026-12-31')).saldo,1899);
 await db.query("update rh_pedidos set estado='PENDENTE_DIRETOR' where tipo='FERIAS' and usuario_id=$1",[uid]);
 assert.equal((await importarPedidosInformadosRh(db,[ferias],{aplicar:true})).decididos_preservados,1);
 assert.equal((await db.query("select estado from rh_pedidos where tipo='FERIAS' and usuario_id=$1",[uid])).rows[0].estado,'PENDENTE_DIRETOR');
});
