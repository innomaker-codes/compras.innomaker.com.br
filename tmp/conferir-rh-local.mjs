process.env.DB_DRIVER='pglite';
const {obterBanco}=await import('../src/db/index.js');
const db=await obterBanco();
try{
 console.log(JSON.stringify({pessoas:(await db.query(`select f.usuario_id,f.matricula,u.nome,u.email,u.ativo,u.excluido,f.registra_ponto, x.dados->>'nome_completo' as nome_completo from rh_funcionarios f join usuarios u on u.id=f.usuario_id left join rh_fichas x on x.usuario_id=u.id where ltrim(f.matricula,'0') in ('9','8','14','5','21','11','23','29','27','30','31') order by f.matricula`)).rows,
 fechamentos:(await db.query("select data::text,matricula,nome,saldo_min,usuario_id from rh_saldos_oficiais where data='2026-12-15' order by matricula")).rows,
 pedidos:(await db.query("select id,usuario_id,tipo,inicio::text,fim::text,horas,estado,origem_legada from rh_pedidos where origem_legada like '%FER-20261211125127-2355%' or origem_legada like '%FOL-20261215160729-5854%' or origem_legada like '%FOL-20261216165739-2929%'")).rows},null,2));
}finally{await db.fechar();}
