// Empacota os arquivos de dados em uma única carga privada; nunca inclui credenciais.
import {readFile,writeFile} from 'node:fs/promises';
import {lerCsv} from './inspecionar-csv-rh.mjs';
const csv=process.argv[2];
if(!csv)throw Error('Informe o CSV 01_Config_Links.');
const funcionarios=JSON.parse(await readFile('data/importacao-rh/funcionarios-preparados.json','utf8'));
if(funcionarios.pendencias.length)throw Error('A carga de funcionários ainda tem pendências.');
const fontes={};for(const aba of ['Solicitacoes','ferias','Ferias_Aprovadas'])fontes[aba]=JSON.parse(await readFile(`data/importacao-rh/google-${aba}.json`,'utf8'));
const referencias=lerCsv(await readFile(csv,'utf8')).registros.map(r=>r.slice(0,2));
const horarios={
  fonte:JSON.parse(await readFile('data/importacao-rh/google-Jornadas_Previstas.json','utf8')),
  pessoas:funcionarios.funcionarios,
  ajustes:JSON.parse(await readFile('data/importacao-rh/ajustes-horarios.json','utf8')),
};
let grades;
try{grades=JSON.parse(await readFile('data/importacao-rh/grades-preparadas.json','utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
await writeFile('data/importacao-rh/pacote-rh.json',JSON.stringify({versao:1,funcionarios,historico:{fontes,pessoas:funcionarios.funcionarios,referencias},horarios,...(grades?{grades}:{})}));
console.log('Pacote privado pronto em data/importacao-rh/pacote-rh.json.');
