// Gera um importador privado e portátil para executar por stdin no container existente.
// Uso: node scripts/montar-carga-fechamento-rh.mjs pacote.json carga.mjs
import fs from 'node:fs';
const [entrada,saida]=process.argv.slice(2);
if(!entrada||!saida)throw Error('Informe o JSON privado e o caminho de saída .mjs.');
const pacote=JSON.parse(fs.readFileSync(entrada,'utf8'));
const corpo=(arquivo,nome)=>{
 const texto=fs.readFileSync(arquivo,'utf8').replace(/^import .*;\r?\n/gm,'').replaceAll('export async function ','async function ');
 return `const ${nome}=(()=>{\n${texto}\nreturn ${nome};\n})();\n`;
};
let cli=fs.readFileSync('scripts/importar-fechamento-rh.mjs','utf8')
 .replace(/^import .*importar(?:SaldosOficiaisRh|PedidosInformadosRh).*;\r?\n/gm,'')
 .replaceAll("'../src/","'./src/")
 .replace("const entrada=process.argv[2];","const entrada='pacote incorporado';")
 .replace("JSON.parse(fs.readFileSync(entrada==='-'?0:entrada,'utf8'))",JSON.stringify(pacote));
const saidaTexto="// PRIVADO: não publicar este arquivo no Git. Sem --aplicar só confere.\nimport {dataISO} from './src/lib/http.js';\nimport {normalizarPeriodosFolga,totalMinutosFolga} from './public/js/telas/solicitacao-rh-modelo.js';\n"
 +corpo('src/db/importar-rh-saldos-oficiais.js','importarSaldosOficiaisRh')
 +corpo('src/db/importar-rh-pedidos-informados.js','importarPedidosInformadosRh')+cli;
fs.writeFileSync(saida,saidaTexto,{mode:0o600});
console.log('Carga privada gerada.');
