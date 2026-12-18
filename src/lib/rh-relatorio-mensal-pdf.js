import PDFDocument from 'pdfkit';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const assets=path.join(path.dirname(fileURLToPath(import.meta.url)),'../assets/carta-ferias');
const verde='#2F7D38',tinta='#17251D',linha='#DCE6DE',claro='#EFF6EF';
const hm=(n,sinal=false)=>n==null?'—':`${n<0?'-':sinal&&n>0?'+':''}${Math.floor(Math.abs(n)/60)}h${String(Math.abs(n)%60).padStart(2,'0')}`;
const br=s=>s.split('-').reverse().join('/');
const curtos={ENTRADA_SEM_SAIDA:'Entrada sem saída',SAIDA_SEM_ENTRADA:'Saída sem entrada',ENTRADAS_SEGUIDAS:'Entradas seguidas',SAIDAS_SEGUIDAS:'Saídas seguidas',DUPLICADA:'Batida duplicada',SOBREPOSICAO:'Sobreposição',FUTURA:'Batida futura',ORDEM_INVALIDA:'Sequência inválida',SEM_BATIDAS:'Sem ponto e sem justificativa integral',FORA_JORNADA:'Trabalho fora da jornada',DURACAO_LONGA:'Jornada acima de 12 horas'};
const diferencaDia=d=>d.diferenca_dia===undefined?d.saldo:d.diferenca_dia;
const diaTipo=d=>d.fechado?'Fechado':d.desligado?'Desligado':d.data>new Date(Date.now()-3*3600000).toISOString().slice(0,10)?'Futuro':d.feriado?'Feriado':d.pedidos?.includes('FERIAS')?'Férias':d.pedidos?.length?'Ausência':diferencaDia(d)==null?'Não apurado':!d.previsto?'Sem escala':!d.marcacoes?.length&&d.abono<d.previsto?'Falta':'Trabalhado';

export function pdfRelatorioMensalRh(r){
  return new Promise((resolve,reject)=>{
    const doc=new PDFDocument({size:'A4',margin:32,autoFirstPage:false,bufferPages:true,info:{Title:`Relatório mensal de banco de horas ${r.mes}`,Author:'Innomaker - Recursos Humanos'}}),partes=[];
    doc.on('data',b=>partes.push(b));doc.on('end',()=>resolve(Buffer.concat(partes)));doc.on('error',reject);
    const L=32,W=531;
    const text=(t,x,y,w,size=8,bold=false,cor=tinta,h=15)=>doc.font(bold?'Helvetica-Bold':'Helvetica').fontSize(size).fillColor(cor).text(String(t??''),x,y,{width:w,height:h,ellipsis:true,lineGap:1});
    const cabecalho=titulo=>{
      doc.addPage();doc.rect(0,22,400,6).fill(verde);doc.image(path.join(assets,'logo.png'),420,12,{width:140});
      text(titulo,L,72,W,15,true,verde,22);text(`Competência: ${r.mes.slice(5)}/${r.mes.slice(0,4)} | Apuração até ${br(r.apurado_ate)}${r.previa?' | PRÉVIA':''}`,L,98,W,8,false,'#56675B');
    };
    const tabela=(titulos,larguras,linhas,y,{font=7,altura=15,corLinha=null}={})=>{
      let x=L;doc.rect(L,y,W,20).fill(claro);
      titulos.forEach((t,i)=>{text(t,x+3,y+6,larguras[i]-6,6.8,true,verde);x+=larguras[i];});y+=20;
      linhas.forEach((row,indice)=>{
        if(indice%2===1)doc.rect(L,y,W,altura).fill('#FAFCFA');x=L;
        row.forEach((v,i)=>{text(v,x+3,y+3,larguras[i]-6,font,false,corLinha?.(indice,i)||tinta,altura-3);x+=larguras[i];});
        doc.moveTo(L,y+altura).lineTo(L+W,y+altura).strokeColor(linha).lineWidth(0.4).stroke();y+=altura;
      });return y;
    };
    for(const p of r.pessoas){
      cabecalho('RELATÓRIO MENSAL DE BANCO DE HORAS');text(p.nome,L,121,W,12,true,tinta,25);
      if(!p.registra_ponto){text('NÃO REGISTRA PONTO - SEM BANCO DE HORAS',L,164,W,11,true,verde);text('Este funcionário não participa da apuração de horas. Férias seguem os pontos anuais e ausências são comunicadas ao RH para ciência.',L,193,W,9,false,tinta,60);continue;}
      tabela(['Matrícula','Chronos','Departamento','Carga semanal da grade'],[75,75,235,146],[[p.matricula,p.ponto_id||'Sem vínculo',p.departamento||'—',hm(p.carga_semanal_min)]],154,{altura:21,font:8});
      // Saldo do mês = trabalhado + hora em dobro + abonos − previsto. Os lançamentos entram só no saldo.
      const fim=r.mes_passado?[`Saldo em ${br(r.ate)}`,p.saldo_fim_mes,true]:['Saldo atual',p.saldo_atual,false];
      const cards=[['Previsto apurado',p.previsto,true],['Trabalhado',p.trabalhado,true],['Hora em dobro',p.dobra,true],['Abonos',p.abono,true],['Saldo do mês',p.saldo_mensal,true],['Lançamentos',p.lancamentos_min,false],fim],cw=W/cards.length;
      cards.forEach(([label,v,doMes],i)=>{const x=L+i*cw,fechado=p.periodo_fechado&&doMes;doc.rect(x,202,cw-3,38).lineWidth(0.5).strokeColor(linha).stroke();text(label,x+5,208,cw-10,6.5,false,'#526457');
        text(fechado?'Período fechado':hm(v,!['Previsto apurado','Trabalhado','Abonos'].includes(label)),x+5,222,cw-10,fechado?7:9,true,!fechado&&v<0?'#A8332E':tinta);});
      text('Detalhamento diário',L,252,W,9,true);text('Previsto da grade vigente + abonos; trabalhado conforme Chronos. Batidas individuais não são exibidas.',L,267,W,6.9,false,'#526457');
      const rows=p.dias.map(d=>[br(d.data),['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'][new Date(d.data+'T00:00:00Z').getUTCDay()],diaTipo(d),hm(d.previsto),hm(d.trabalhado),hm(d.abono),hm(diferencaDia(d),true),[...(d.fechado?['Período fechado (saldo oficial)']:[]),...(d.desligado?['Após o desligamento: não conta']:[]),...new Set((d.avisos||[]).map(a=>curtos[a.codigo]||'Conferir ponto')),...(d.eventos||[]),...(d.pedidos||[])].join('; ')]);
      const y=tabela(['Data','Dia','Tipo','Previsto','Trabalhado','Abono','Dif. do dia','Observação'],[48,27,48,45,49,40,49,225],rows,286,{altura:14,font:6.6,corLinha:(i,c)=>c===6&&diferencaDia(p.dias[i])<0?'#A8332E':null});
      text(`Somente dias apurados desde ${p.inicio_banco?br(p.inicio_banco):'a primeira batida'} entram nos totais. Lançamentos e folgas debitadas no mês: ${hm(p.lancamentos_min,true)} (entram só no saldo).`,L,y+10,W,7,false,'#526457',25);
      text(`${r.mes_passado?`Saldo em ${br(r.ate)}: ${hm(p.saldo_fim_mes,true)} | `:''}Saldo atual: ${hm(p.saldo_atual,true)} | Alertas para conferência: ${p.avisos.length}`,L,y+36,W,8,true);
    }
    cabecalho('RESUMO GERAL - BANCO DE HORAS');
    text(`Funcionários: ${r.indicadores.funcionarios} | Com banco: ${r.indicadores.com_banco} | Sem banco: ${r.indicadores.sem_banco}`,L,122,W,8);
    const ord=[...r.pessoas].sort((a,b)=>b.extra_trabalhado_min-a.extra_trabalhado_min||a.nome.localeCompare(b.nome));
    let y=147;
    for(let offset=0;offset<ord.length;offset+=20){
      if(offset){cabecalho('RESUMO GERAL - CONTINUAÇÃO');y=137;}
      const [fimTitulo,fimCampo]=r.mes_passado?[`Saldo ${br(r.ate).slice(0,5)}`,'saldo_fim_mes']:['Saldo atual','saldo_atual'];
      y=tabela(['Funcionário','Mat.','Previsto','Trabalhado','Dobra','Abono','Saldo mês','Lançam.',fimTitulo,'Acima prev.'],[128,28,47,50,40,44,48,48,50,48],ord.slice(offset,offset+20).map(p=>!p.registra_ponto?[p.nome,p.matricula,'Sem banco','—','—','—','—','—','—','—']
        :[p.nome,p.matricula,hm(p.previsto),hm(p.trabalhado),hm(p.dobra,true),hm(p.abono),p.periodo_fechado?'Fechado':hm(p.saldo_mensal,true),hm(p.lancamentos_min,true),hm(p[fimCampo],true),hm(p.extra_trabalhado_min)]),y,{altura:19,font:6.5});
    }
    text(`Totais: previsto ${hm(r.totais.previsto)} | trabalhado ${hm(r.totais.trabalhado)} | dobra ${hm(r.totais.dobra,true)} | abono ${hm(r.totais.abono)} | saldo do mês ${hm(r.totais.saldo_mensal,true)} | lançamentos ${hm(r.totais.lancamentos_min,true)}`,L,y+15,W,8,true,tinta,25);
    text('“Acima do previsto” compara somente trabalho efetivo e previsão apurada, sem transformar abonos em trabalho realizado.',L,y+46,W,7,false,'#526457',25);
    const sy=Math.max(y+110,610);text('Conferência e assinaturas',L,sy,W,11,true,verde);
    ['Elaboração / RH','Conferência / Gestor','Aprovação / Direção'].forEach((t,i)=>{const x=L+i*180;doc.moveTo(x,sy+66).lineTo(x+160,sy+66).strokeColor('#7B8D80').stroke();text(t,x,sy+72,165,8,true);text('Nome: ____________________\nData: ____/____/________',x,sy+90,165,7,false,'#526457',35);});
    const paginas=doc.bufferedPageRange();for(let i=paginas.start;i<paginas.start+paginas.count;i++){doc.switchToPage(i);text(`Página ${i+1} de ${paginas.count}`,L,798,W,7,false,'#6A7D6D');}
    doc.end();
  });
}
