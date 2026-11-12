import fs from 'node:fs';
import { prepararPacote } from './lib/planilha-sc.mjs';
const folder=process.argv[2]||'data/importacao-sc';
const source=JSON.parse(fs.readFileSync(`${folder}/origem.json`,'utf8'));
const decoded=JSON.parse(fs.readFileSync(`${folder}/registros.json`,'utf8'));
const config=JSON.parse(fs.readFileSync('deploy/importacao/centros-sc.json','utf8'));
const pacote=prepararPacote(source,decoded,config);
fs.writeFileSync(`${folder}/pacote-sc.json`,JSON.stringify(pacote));
console.log(JSON.stringify({arquivo:`${folder}/pacote-sc.json`,registros:Object.fromEntries(Object.entries(pacote.colecoes).map(([k,v])=>[k,v.length])),arquivoHistorico:pacote.arquivoHistorico.length},null,2));
