import fs from 'node:fs';
import {obterBanco} from '../src/db/index.js';
import {migrar} from '../src/db/migrate.js';
import {importarHistoricoRh} from '../src/db/importar-rh-historico.js';
import {importarComplementoRh} from '../src/db/importar-rh-complemento.js';
import {importarPedidosInformadosRh} from '../src/db/importar-rh-pedidos-informados.js';
import {importarSaldosOficiaisRh} from '../src/db/importar-rh-saldos-oficiais.js';
const p=JSON.parse(fs.readFileSync(process.argv[2]==='-'?0:process.argv[2]||'data/importacao-rh/complemento-rh.json','utf8'));
if(p.versao!==1||!p.historico||!Array.isArray(p.creditos)||!Array.isArray(p.eventos))throw Error('Pacote complementar inválido.');
const db=await obterBanco();
try{
  await migrar({silencioso:true});
  const aplicar=process.argv.includes('--aplicar');
  const conferencia=await importarComplementoRh(db,p,{aplicar:false});
  if(p.pedidos_informados?.length)await importarPedidosInformadosRh(db,p.pedidos_informados,{aplicar:false});
  if(p.saldos_oficiais)await importarSaldosOficiaisRh(db,p.saldos_oficiais,{aplicar:false});
  const historico=await importarHistoricoRh(db,p.historico,{aplicar,atualizar:true});
  const complemento=aplicar?await importarComplementoRh(db,p,{aplicar:true}):conferencia;
  const pedidos_informados=p.pedidos_informados?.length?await importarPedidosInformadosRh(db,p.pedidos_informados,{aplicar}):undefined;
  const saldos_oficiais=p.saldos_oficiais?await importarSaldosOficiaisRh(db,p.saldos_oficiais,{aplicar}):undefined;
  console.log(JSON.stringify({historico,complemento,pedidos_informados,saldos_oficiais},null,2));
  if(historico.pendencias?.length)process.exitCode=2;
}catch(e){console.error('[RH] '+e.message);process.exitCode=1;}finally{await db.fechar();}
