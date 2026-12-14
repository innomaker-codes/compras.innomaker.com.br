// Gera uma conferência somente de leitura para executar no container já instalado.
import {readFile,writeFile} from 'node:fs/promises';
import {prepararHistoricoRh} from '../src/db/importar-rh-historico.js';
import {prepararHorarios} from '../src/db/importar-rh-horarios.js';
import {validarGradesRh} from '../src/db/importar-rh-grades.js';
const pacote=JSON.parse(await readFile('data/importacao-rh/pacote-rh.json','utf8'));
if(pacote.versao!==1 || pacote.funcionarios.pendencias.length)throw Error('Pacote de RH inválido ou com pendências.');
const historico=prepararHistoricoRh(pacote.historico.fontes,pacote.historico.pessoas);
if(historico.pendencias.length)throw Error('O histórico ainda tem pendências.');
const horarios=prepararHorarios(pacote.horarios.fonte,pacote.horarios.pessoas,pacote.horarios.ajustes);
const grades=pacote.grades?validarGradesRh(pacote.grades):[];
const esperado={matriculas:pacote.funcionarios.funcionarios.map(p=>p.matricula),pedidos:historico.pedidos.map(p=>p.origem),horarios:horarios.versoes.map(v=>v.origem),
  detalhesHorarios:Object.fromEntries(horarios.versoes.map(v=>[v.origem,{matricula:v.matricula,inicio:v.inicio,fim:v.fim,minutos:v.minutos}])),
  grades:grades.map(g=>g.origem),detalhesGrades:Object.fromEntries(grades.map(g=>[g.origem,{matricula:g.matricula,inicio:g.inicio,fim:g.fim,blocos:g.blocos}]))};
const codigo=`import {obterBanco} from './src/db/index.js';
const esperado=${JSON.stringify(esperado)};
const db=await obterBanco();
try {
  const funcionarios=(await db.query('select f.matricula, (x.usuario_id is not null) as ficha from rh_funcionarios f join usuarios u on u.id=f.usuario_id left join rh_fichas x on x.usuario_id=u.id where u.ativo and not u.excluido and f.matricula=any($1::text[])',[esperado.matriculas])).rows;
  const pedidos=(await db.query('select origem_legada from rh_pedidos where origem_legada=any($1::text[])',[esperado.pedidos])).rows;
  const horarios=(await db.query('select p.origem_legada,p.minutos_dia,p.vigencia::text as inicio,p.vigencia_fim::text as fim,f.matricula from rh_planilhas p join rh_funcionarios f on f.usuario_id=p.usuario_id where p.origem_legada=any($1::text[])',[esperado.horarios])).rows;
  const horariosConferidos=horarios.filter(h=>{const e=esperado.detalhesHorarios[h.origem_legada];return e && h.matricula===e.matricula && h.inicio===e.inicio && h.fim===e.fim && [0,1,2,3,4,5,6].every(d=>h.minutos_dia?.[d]===e.minutos[d]);}).length;
  const grades=(await db.query('select p.origem_legada,p.blocos,p.minutos_dia,p.vigencia::text as inicio,p.vigencia_fim::text as fim,f.matricula from rh_planilhas p join rh_funcionarios f on f.usuario_id=p.usuario_id where p.origem_legada=any($1::text[])',[esperado.grades])).rows;
  const gradesConferidas=grades.filter(g=>{const e=esperado.detalhesGrades[g.origem_legada];return e&&g.matricula===e.matricula&&g.inicio===e.inicio&&g.fim===e.fim&&g.minutos_dia==null&&JSON.stringify(Object.entries(g.blocos).sort())===JSON.stringify(Object.entries(e.blocos).sort());}).length;
  const resumo={funcionarios:funcionarios.length,fichas:funcionarios.filter(p=>p.ficha).length,pedidos:pedidos.length,horarios:horarios.length,horarios_conferidos:horariosConferidos,grades:grades.length,grades_conferidas:gradesConferidas};
  const completo=esperado.matriculas.every(m=>funcionarios.some(p=>p.matricula===m&&p.ficha)) && pedidos.length===esperado.pedidos.length && horarios.length===esperado.horarios.length && horariosConferidos===esperado.horarios.length&&gradesConferidas===esperado.grades.length;
  console.log(JSON.stringify({conferencia:resumo,esperado:{funcionarios:esperado.matriculas.length,pedidos:esperado.pedidos.length,horarios:esperado.horarios.length,grades:esperado.grades.length},completo},null,2));
  if(!completo)throw Error('A carga ainda está incompleta. Confira as etapas anteriores; não considere a importação concluída.');
} catch(e) {console.error(e.message);process.exitCode=1;} finally {await db.fechar();}
`;
await writeFile('data/importacao-rh/verificar-servidor.mjs',codigo);
console.log(JSON.stringify({funcionarios:esperado.matriculas.length,pedidos:esperado.pedidos.length,horarios:esperado.horarios.length,grades:esperado.grades.length}));
