import {readFile,writeFile} from 'node:fs/promises';
import {prepararHorarios} from '../src/db/importar-rh-horarios.js';
import {prepararGradesGoogle} from '../src/lib/rh-grade-google.js';
import {validarGradesRh} from '../src/db/importar-rh-grades.js';
const ler=async nome=>JSON.parse(await readFile(`data/importacao-rh/${nome}.json`,'utf8'));
const pessoas=(await ler('funcionarios-preparados')).funcionarios;
const snapshot=await ler('grades-google');
const horarios=prepararHorarios(await ler('google-Jornadas_Previstas'),pessoas,await ler('ajustes-horarios'));
const resultado=prepararGradesGoogle(snapshot,pessoas,horarios.versoes,snapshot.consultado_em);
await writeFile('data/importacao-rh/grades-preparadas.json',JSON.stringify(resultado,null,2));
if(resultado.pendencias.length){console.error(JSON.stringify({pendencias:resultado.pendencias},null,2));process.exitCode=1;}
else{
  validarGradesRh(resultado);
  const pacote=await ler('pacote-rh');pacote.grades=resultado;
  await writeFile('data/importacao-rh/pacote-rh.json',JSON.stringify(pacote));
  console.log(JSON.stringify({funcionarios:resultado.grades.length,pendencias:0,...(process.argv.includes('--detalhar')?{grades:resultado.grades.map(g=>({matricula:g.matricula,aba:g.aba,inicio:g.inicio,minutos:g.minutos}))}:{})},null,2));
}
