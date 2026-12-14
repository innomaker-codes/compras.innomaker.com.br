import {test} from 'node:test';
import assert from 'node:assert/strict';
process.env.DB_DRIVER='pglite';process.env.PGLITE_DIR='memory://';
const {obterBanco}=await import('../src/db/index.js');
const {migrar}=await import('../src/db/migrate.js');
const {prepararHistoricoRh,importarHistoricoRh}=await import('../src/db/importar-rh-historico.js');
const fonte=registros=>({values:[Object.keys(registros[0]||{}),...registros.map(r=>Object.values(r))]});
test('Histórico preserva horas por item, não duplica o total consolidado e lança só o débito original',async()=>{
  await migrar({silencioso:true});const db=await obterBanco();
  try{
    const uid=(await db.query("insert into usuarios(email,nome) values('pessoa@teste.test','Pessoa Teste') returning id")).rows[0].id;
    await db.query("insert into rh_funcionarios(usuario_id,matricula) values($1,'001')",[uid]);
    const pessoa={nome:'Pessoa Teste',email:'pessoa@teste.test',matricula:'001',origem:Array(64).fill('')};
    const registro={IDItem:'I1',IDSolicitacao:'S1',Nome:'Pessoa Teste',Matricula:'1',Email:'pessoa@teste.test',DataFolga:'2026-04-17',QuantidadeSolicitadaItem:'2',QuantidadeDebitadaItem:'1,5',QuantidadeDebitada:'14',TipoFolgaItem:'Banco de Horas',Status:'APROVADA',HoraInicial:'10:00',HoraFinal:'12:00'};
    const fontes={Solicitacoes:fonte([registro,registro]),ferias:{values:[['ID']]},Ferias_Aprovadas:{values:[['ID']]}};
    const plano=prepararHistoricoRh(fontes,[pessoa]);assert.equal(plano.pedidos.length,1);assert.equal(plano.pedidos[0].debito,1.5);
    const divergente=prepararHistoricoRh({...fontes,Solicitacoes:fonte([registro,{...registro,DataFolga:'2026-04-18'}])},[pessoa]);
    assert.equal(divergente.pedidos.length,0);assert.equal(divergente.pendencias.length,1);
    const pacote={fontes,pessoas:[pessoa],referencias:[['HORAS_POR_CELULA','0,5']]};
    assert.equal((await importarHistoricoRh(db,pacote)).gravaveis,1);
    assert.equal((await db.query('select count(*)::int as n from rh_pedidos')).rows[0].n,0);
    await importarHistoricoRh(db,pacote,{aplicar:true});
    assert.equal((await importarHistoricoRh(db,pacote,{aplicar:true})).repetida,true);
    assert.equal((await db.query('select horas from rh_creditos')).rows[0].horas,-1.5);
    const pedido=(await db.query('select horas,horas_debito,tipo_legado from rh_pedidos')).rows[0];
    assert.equal(pedido.horas,2);assert.equal(pedido.horas_debito,1.5);assert.equal(pedido.tipo_legado,'Banco de Horas');
    assert.equal((await db.query("select valor from configuracoes where chave='HORAS_POR_CELULA'")).rows[0].valor,'0,5');
  }finally{await db.fechar();}
});
