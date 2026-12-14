import {test} from 'node:test';
import assert from 'node:assert/strict';
import {lerAulasManuais,gerarGradeEstudo,aulasDaTabelaPdf} from '../public/js/telas/plano-estudo-grade.js';
import {lerPlanoEstudo,lerAulasPdf,dadosPdfPlano} from '../public/js/telas/plano-estudo-pdf.js';
const aulas=lerAulasManuais('Seg 18:00-20:00\nQua 09:00-11:00');
test('Grade distribui a carga exata nos dias escolhidos, sem sobrepor aulas e almoço',()=>{
  const r=gerarGradeEstudo({aulas,horasSemanais:20});
  assert.equal(Object.values(r.blocos).filter(v=>v==='T').length,40);
  assert.equal(r.blocos['1-18:00'],'E');assert.equal(r.blocos['3-09:30'],'E');
  for(const d of [1,2,3,4,5]){assert.equal(r.blocos[`${d}-12:00`],'A');assert.equal(Object.entries(r.blocos).filter(([k,v])=>k.startsWith(d+'-')&&v==='T').length,8);}
  assert.ok(!Object.keys(r.blocos).some(k=>k.startsWith('0-')||k.startsWith('6-')));
  assert.deepEqual(r.plano,['Seg 18:00-20:00','Qua 09:00-11:00']);
});
test('Preservar a grade contabiliza o trabalho existente; falta de espaço não altera a origem',()=>{
  const origem={'1-08:00':'T','1-08:30':'T','2-18:00':'E'};
  const r=gerarGradeEstudo({aulas,horasSemanais:2,limpar:false,blocosAtuais:origem});
  assert.equal(Object.values(r.blocos).filter(v=>v==='T').length,4);assert.equal(r.blocos['2-18:00'],'E');
  assert.deepEqual(origem,{'1-08:00':'T','1-08:30':'T','2-18:00':'E'});
  assert.throws(()=>gerarGradeEstudo({aulas,horasSemanais:80,diasDisponiveis:[1],blocosAtuais:origem}),/livres suficientes/);
  assert.throws(()=>gerarGradeEstudo({aulas,horasSemanais:1,diasDisponiveis:[]}),/pelo menos um dia/);
});
test('Valida todas as linhas, horários e meia hora; domingo usa o mesmo índice do banco',()=>{
  assert.equal(lerAulasManuais('Terça-feira 07:30 até 08:30')[0].dia,2);
  for(const l of ['Seg 08:15-09:00','Seg 08:60-10:00','Seg 06:30-08:00','Seg 20:00-21:30','Linha ignorada'])assert.throws(()=>lerAulasManuais(l),/Linha 1/);
  assert.throws(()=>gerarGradeEstudo({aulas,horasSemanais:1.2}),/meia hora/);
  const r=gerarGradeEstudo({aulas:lerAulasManuais('Dom 18:00-20:00'),horasSemanais:1,diasDisponiveis:[0]});
  assert.equal(r.blocos['0-18:00'],'E');assert.equal(r.blocos['0-08:00'],'T');
});
test('Aulas digitadas prevalecem sobre o PDF e uma linha inválida não aciona leitura automática',async()=>{
  let leu=false;const biblioteca=async()=>{leu=true;throw Error('Não deveria ler PDF');};
  assert.deepEqual(await lerPlanoEstudo({texto:'Seg 18:00-20:00',arquivo:new File(['pdf'],'a.pdf'),biblioteca}),[aulas[0]]);
  await assert.rejects(lerPlanoEstudo({texto:'linha inválida',arquivo:new File(['pdf'],'a.pdf'),biblioteca}),/Linha 1/);
  assert.equal(leu,false);
  await assert.rejects(dadosPdfPlano(new File(['png'],'nao-pdf.pdf')),/PDF válido/);
});
const item=(str,x,y,width=40)=>({str,transform:[1,0,0,1,x,y],width});
test('Tabela PDF reconstrói texto fragmentado nas colunas dos dias sem usar a coluna de horas como segunda-feira',()=>{
  const items=['Segunda','Terca','Quarta','Quinta','Sexta'].map((d,i)=>item(d,100+i*100,750));
  items.push(item('08:00 - 10:00',5,700),item('18:00',100,680,24),item('-',128,680,4),item('20:00',136,680,24),item('09:00 - 11:00',300,650,60));
  assert.deepEqual(aulasDaTabelaPdf(items),aulas);
});
test('PDF real em tabela produz as mesmas aulas para a grade',async()=>{
  const conteudo=['BT /F1 10 Tf',...['Segunda','Terca','Quarta','Quinta','Sexta'].map((d,i)=>`1 0 0 1 ${100+i*100} 750 Tm (${d}) Tj`),'1 0 0 1 100 700 Tm (18:00 - 20:00) Tj','1 0 0 1 300 680 Tm (09:00 - 11:00) Tj','ET'].join('\n');
  const objetos=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 650 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${conteudo.length} >>\nstream\n${conteudo}\nendstream`];
  let pdf='%PDF-1.4\n';const offsets=[0];for(const [i,o] of objetos.entries()){offsets.push(pdf.length);pdf+=`${i+1} 0 obj\n${o}\nendobj\n`;}
  const xref=pdf.length;pdf+=`xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  const resultado=await lerAulasPdf(new File([pdf],'grade.pdf',{type:'application/pdf'}),{biblioteca:()=>import('pdfjs-dist/legacy/build/pdf.mjs')});
  assert.deepEqual(resultado,aulas);
});
