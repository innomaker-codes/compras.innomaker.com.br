import fs from 'node:fs';
import path from 'node:path';
import { obterBanco } from '../src/db/index.js';
import { config } from '../src/config.js';
import { importarPedidosInformadosRh } from '../src/db/importar-rh-pedidos-informados.js';

let db;
try {
  const arquivo = process.argv[2];
  if (!arquivo) throw Error('Informe o arquivo JSON ou - para ler da entrada padrão. Sem --aplicar, apenas confere os pedidos.');
  const pedidos = JSON.parse(fs.readFileSync(arquivo === '-' ? 0 : arquivo, 'utf8').replace(/^\uFEFF/, ''));
  if (!Array.isArray(pedidos) || !pedidos.length) throw Error('O arquivo deve conter uma lista de pedidos consolidados.');
  db = await obterBanco();
  const aplicar = process.argv.includes('--aplicar');
  const conferencia = await importarPedidosInformadosRh(db, pedidos);
  let backup;
  if (aplicar) {
    const origens = pedidos.map((p) => `google-rh:${p.tipo === 'FERIAS' ? 'ferias' : 'Solicitacoes'}:${p.id}`);
    const anteriores = (await db.query("select * from rh_pedidos where split_part(origem_legada, '|', 1) = any($1)", [origens])).rows;
    const creditos = (await db.query('select * from rh_creditos where pedido_id = any($1::int[])', [anteriores.map((p) => p.id)])).rows;
    const pasta = path.join(config.pastaAnexos, 'importacoes-rh');
    fs.mkdirSync(pasta, { recursive: true, mode: 0o700 });
    backup = path.join(pasta, `folgas-antes-${Date.now()}-${crypto.randomUUID()}.json`);
    fs.writeFileSync(backup, JSON.stringify({ criado_em: new Date().toISOString(), recebidos: pedidos, anteriores, creditos }, null, 2), { mode: 0o600, flag: 'wx' });
  }
  const resultado = aplicar ? await importarPedidosInformadosRh(db, pedidos, { aplicar: true }) : conferencia;
  console.log(JSON.stringify({ ...resultado, ...(backup ? { backup } : {}) }, null, 2));
} catch (e) {
  console.error(`[RH] ${e.message}`); process.exitCode = 1;
} finally { if (db) await db.fechar(); }
