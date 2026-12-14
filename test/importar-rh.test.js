import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.DB_DRIVER='pglite';
process.env.PGLITE_DIR='memory://';
const { migrar } = await import('../src/db/migrate.js');
const { obterBanco } = await import('../src/db/index.js');
const { importarRh } = await import('../src/db/importar-rh.js');

test('Carga de RH concilia cadastros, preserva acessos e ponto, não duplica e recusa conflitos', async () => {
  await migrar({silencioso:true});
  const db = await obterBanco();
  try {
    const id=(await db.query("insert into usuarios (email,nome,grupos,permissoes) values ('teste@exemplo.test','Pessoa Teste','{RH}','{minhas}') returning id")).rows[0].id;
    const f={ matricula:'001', nome:'Pessoa Teste', email:'teste@exemplo.test', cpf:'529.982.247-25', situacao:'Ativo',
      vinculo_sugerido:'BOLSISTA', admissao:'2026-07-01', banco_inicio:'2026-07-01', efetivacao:'2025-01-01',
      setor:'Pesquisa', departamento:'Engenharia', salario:1000, dados:{funcao:'Pesquisador'}, origem:Array(64).fill('') };
    const carga={versao:1,funcionarios:[f],pendencias:[],resumo:{inativos_ignorados:18}};
    const previa=await importarRh(db,carga);
    assert.equal(previa.existentes,1);
    assert.equal((await db.query('select count(*)::int as n from rh_funcionarios')).rows[0].n,0);
    assert.equal((await importarRh(db,carga,{aplicar:true})).aplicado,true);
    assert.equal((await importarRh(db,carga,{aplicar:true})).repetida,true);
    const u=(await db.query('select * from usuarios where id=$1',[id])).rows[0];
    assert.deepEqual(u.grupos,['RH']);
    assert.deepEqual(u.permissoes,['minhas']);
    const r=(await db.query('select * from rh_funcionarios where usuario_id=$1',[id])).rows[0];
    assert.equal(r.admissao,'2026-07-01');
    assert.equal(r.efetivacao,'2025-01-01');
    assert.equal(r.banco_inicio,'2026-07-01');
    assert.equal((await db.query('select count(*)::int as n from rh_salarios')).rows[0].n,1);
    assert.equal((await db.query('select count(*)::int as n from auditoria')).rows[0].n,1);
    await assert.rejects(importarRh(db,{...carga,funcionarios:[{...f,situacao:'Inativo'}]},{aplicar:true}),/situação/);
    assert.equal((await db.query('select count(*)::int as n from rh_importacoes')).rows[0].n,1);
    const outro=(await db.query("insert into usuarios(email,nome,grupos) values('outro@exemplo.test','Outra Pessoa','{Financeiro}') returning id")).rows[0].id;
    await assert.rejects(importarRh(db,{...carga,funcionarios:[{...f,email:'outro@exemplo.test',cpf:''}]},{aplicar:true}),e=>e.message.includes(`ID ${id}`)&&e.message.includes(`ID ${outro}`));
    assert.equal((await db.query('select count(*)::int as n from rh_funcionarios')).rows[0].n,1,'conflito não transfere matrícula');
    assert.equal((await db.query('select count(*)::int as n from auditoria')).rows[0].n,1,'conflito não importa parcialmente');
    assert.deepEqual((await db.query('select grupos from usuarios where id=$1',[outro])).rows[0].grupos,['Financeiro']);
  } finally { await db.fechar(); }
});
