import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
const resultado=execFileSync(process.execPath,['--input-type=module','-'],{input:fs.readFileSync('data/importacao-rh/carga-fechamento-2026-12-15.mjs'),encoding:'utf8',env:{...process.env,DB_DRIVER:'pglite'}});
const r=JSON.parse(resultado);if(r.aplicado||r.fechamento.saldos!==11||r.pedidos.pedidos!==1)throw Error('Conferência inválida.');
console.log('Carga portátil conferida por stdin: 11 saldos e 1 pedido, sem gravação.');
