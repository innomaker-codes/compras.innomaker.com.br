// Fechamento confirmado pelo RH e pedidos informados. Sem --aplicar só confere.
// O JSON contém dados pessoais e deve permanecer fora do Git.
import fs from 'node:fs';
import path from 'node:path';
import {obterBanco} from '../src/db/index.js';
import {config} from '../src/config.js';
import {importarSaldosOficiaisRh} from '../src/db/importar-rh-saldos-oficiais.js';
import {importarPedidosInformadosRh} from '../src/db/importar-rh-pedidos-informados.js';

let db;
try {
  const entrada=process.argv[2];
  if(!entrada)throw Error('Informe o JSON do fechamento ou - para ler pela entrada padrão.');
  const pacote=JSON.parse(fs.readFileSync(entrada==='-'?0:entrada,'utf8'));
  if(pacote.versao!==1||!pacote.fechamento||!Array.isArray(pacote.pedidos))throw Error('Pacote de fechamento inválido.');
  db=await obterBanco();
  const aplicar=process.argv.includes('--aplicar');
  const conferir=async q=>({fechamento:await importarSaldosOficiaisRh(q,pacote.fechamento),pedidos:pacote.pedidos.length?await importarPedidosInformadosRh(q,pacote.pedidos):null});
  await conferir(db);
  let backup;
  if(aplicar){
    const pasta=path.join(config.pastaAnexos,'importacoes-rh');fs.mkdirSync(pasta,{recursive:true,mode:0o700});
    backup=path.join(pasta,`fechamento-antes-${Date.now()}-${crypto.randomUUID()}.json`);
    const anteriores={quando:new Date().toISOString(),recebidos:pacote,
      saldos:(await db.query('select * from rh_saldos_oficiais where data=$1',[pacote.fechamento.data])).rows,
      configuracao:(await db.query("select * from configuracoes where chave='rh_banco_virada'")).rows,
      pedidos:(await db.query("select * from rh_pedidos where origem_legada like 'google-rh:%'")).rows};
    fs.writeFileSync(backup,JSON.stringify(anteriores,null,2),{mode:0o600,flag:'wx'});
  }
  const resultado=await db.tx(async q=>{
    // As duas importações usam a mesma transação, sem abrir transações aninhadas.
    const tx={...q,tx:fn=>fn(q)};
    return {fechamento:await importarSaldosOficiaisRh(tx,pacote.fechamento,{aplicar}),pedidos:pacote.pedidos.length?await importarPedidosInformadosRh(tx,pacote.pedidos,{aplicar}):null};
  });
  console.log(JSON.stringify({...resultado,aplicado:aplicar,...(backup?{backup}:{})},null,2));
} catch(e) {console.error('[RH] '+e.message);process.exitCode=1;}
finally {if(db)await db.fechar();}
