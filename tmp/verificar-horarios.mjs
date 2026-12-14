import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {obterBanco} from '../src/db/index.js';
import {prepararHorarios,importarHorariosRh} from '../src/db/importar-rh-horarios.js';
import {jornadasDe} from '../src/lib/rh-jornadas.js';
import {jornadaNaData,minutosPrevistos,somarDias} from '../src/lib/rh-banco.js';
const pacote={fonte:JSON.parse(await readFile('data/importacao-rh/google-Jornadas_Previstas.json','utf8')),pessoas:JSON.parse(await readFile('data/importacao-rh/funcionarios-preparados.json','utf8')).funcionarios,ajustes:JSON.parse(await readFile('data/importacao-rh/ajustes-horarios.json','utf8'))};
const db=await obterBanco();
try{
  assert.equal((await importarHorariosRh(db,pacote,{aplicar:true})).repetida,true);
  const {versoes}=prepararHorarios(pacote.fonte,pacote.pessoas,pacote.ajustes);
  const usuarios=(await db.query('select usuario_id,matricula from rh_funcionarios')).rows;
  const jornadas=await jornadasDe(db,usuarios.map(u=>u.usuario_id));
  let conferidos=0;
  for(const p of pacote.pessoas){
    const u=usuarios.find(u=>u.matricula===p.matricula);
    const fonte=versoes.filter(v=>v.matricula===p.matricula).map(v=>({...v,minutos_dia:v.minutos}));
    for(let dia='2026-01-01';dia<='2026-12-31';dia=somarDias(dia,1)){
      const esperada=jornadaNaData(fonte,dia);
      if(!esperada)continue;
      const real=jornadaNaData(jornadas.get(u.usuario_id),dia);
      assert.equal(minutosPrevistos(real,dia),minutosPrevistos(esperada,dia),`Matrícula ${p.matricula}, dia ${dia}`);
      conferidos++;
    }
  }
  console.log(JSON.stringify({versoes:versoes.length,funcionarios:pacote.pessoas.length,dias_conferidos:conferidos,repeticao_sem_duplicatas:true}));
}finally{await db.fechar();}
