import fs from 'node:fs';
import {obterBanco} from '../src/db/index.js';
import {migrar} from '../src/db/migrate.js';
import {importarRh} from '../src/db/importar-rh.js';
import {importarHistoricoRh} from '../src/db/importar-rh-historico.js';
import {importarHorariosRh} from '../src/db/importar-rh-horarios.js';
import {importarGradesRh} from '../src/db/importar-rh-grades.js';
let db;
try{
  const arquivo=process.argv[2];if(!arquivo)throw Error('Informe o pacote JSON ou - para ler da entrada padrão.');
  const pacote=JSON.parse(fs.readFileSync(arquivo==='-'?0:arquivo,'utf8'));
  if(pacote.versao!==1||!pacote.funcionarios||!pacote.historico)throw Error('Pacote de RH inválido.');
  db=await obterBanco();await migrar({silencioso:true});
  const aplicar=process.argv.includes('--aplicar');
  const funcionarios=await importarRh(db,pacote.funcionarios,{aplicar});
  // A conciliação do histórico requer as matrículas existentes (criadas pela etapa anterior).
  const historico=aplicar||funcionarios.repetida
    ? await importarHistoricoRh(db,pacote.historico,{aplicar})
    : {pendente:'Após a importação dos funcionários, conferir o histórico.'};
  const horarios=pacote.horarios && (aplicar||funcionarios.repetida)
    ? await importarHorariosRh(db,pacote.horarios,{aplicar}) : undefined;
  const grades=pacote.grades&&(aplicar||funcionarios.repetida)
    ? await importarGradesRh(db,pacote.grades,{aplicar}) : undefined;
  console.log(JSON.stringify({funcionarios,historico,horarios,grades},null,2));
}catch(e){console.error(`[RH] ${e.message}`);process.exitCode=1;}finally{if(db)await db.fechar();}
