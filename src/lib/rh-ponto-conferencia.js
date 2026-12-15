import {intervalosPrevistos,minutosDe,somarDias,sobreposicao} from './rh-banco.js';

export const HORA_PONTO=/^([01]\d|2[0-3]):[0-5]\d$/;
const instante=b=>b.momento?new Date(b.momento).getTime():Date.parse(`${b.data}T${b.hora}:00-03:00`);
export function diasDasBatidas(batidas){
  const mapa=new Map();let anterior=null;
  for(const b of [...batidas].sort((a,b)=>instante(a)-instante(b)||Number(a.id)-Number(b.id))){
    const data=b.tipo==='SAIDA'&&b.hora<'06:00'&&anterior?.tipo==='ENTRADA'&&somarDias(anterior.data,1)===b.data?anterior.dia:b.data;
    if(!mapa.has(data))mapa.set(data,[]);mapa.get(data).push({...b});anterior={...b,dia:data};
  }
  return mapa;
}

export function conferirDiaPonto({data,marcacoes=[],hoje,agora='23:59',jornada,previsto=0,abono=0,inicioBanco=null}){
  const avisos=[],vistos=new Set(),pares=[];let aberta=null;
  const add=(codigo,problema,acao,nivel='ERRO')=>avisos.push({data,codigo,problema,acao,nivel});
  for(const b of marcacoes){
    const chave=`${b.data||data}|${b.hora}|${b.tipo}`;
    if(vistos.has(chave))add('DUPLICADA',`Batida duplicada: ${b.tipo==='ENTRADA'?'entrada':'saída'} às ${b.hora}.`,'Exclua a duplicata.');vistos.add(chave);
    if((b.data||data)>hoje||((b.data||data)===hoje&&b.hora>agora))add('FUTURA','Existe uma batida em horário futuro.','Informe uma data e hora que já aconteceram.');
    if(b.tipo==='ENTRADA'){
      if(aberta){add('ENTRADAS_SEGUIDAS',`Duas entradas seguidas: ${aberta.hora} e ${b.hora}.`,'Corrija o tipo ou inclua a saída que falta.');add('SOBREPOSICAO','Há períodos de trabalho sobrepostos.','Ajuste as entradas e saídas em conjunto.');}
      aberta=b;
    }else if(b.tipo==='SAIDA'){
      if(!aberta){add('SAIDA_SEM_ENTRADA',`Saída às ${b.hora} sem entrada correspondente.`,'Inclua a entrada ou corrija a saída.');}
      else{
        const inicio=instante({...aberta,data:aberta.data||data}),fim=instante({...b,data:b.data||data});
        if(fim<=inicio)add('ORDEM_INVALIDA','A saída precisa ser depois da entrada.','Confira os horários do par.');
        else pares.push({entrada:aberta,saida:b,minutos:(fim-inicio)/60000});aberta=null;
      }
    }
  }
  for(let i=1;i<marcacoes.length;i++)if(marcacoes[i].tipo==='SAIDA'&&marcacoes[i-1].tipo==='SAIDA')add('SAIDAS_SEGUIDAS','Há duas saídas seguidas.','Confira a entrada que falta ou o tipo das batidas.');
  if(aberta&&data<hoje)add('ENTRADA_SEM_SAIDA',`Entrada às ${aberta.hora} sem saída.`,'Inclua a saída ou corrija as batidas em conjunto.');
  if(!marcacoes.length&&inicioBanco&&data>=inicioBanco&&data<hoje&&previsto>abono)add('SEM_BATIDAS','Dia de trabalho previsto sem batidas.','Confira o ponto ou solicite a ausência correspondente.','AVISO');
  const total=pares.reduce((s,p)=>s+p.minutos,0);
  if(total>720||pares.some(p=>p.minutos>720))add('DURACAO_LONGA','A jornada registrada ultrapassa 12 horas.','Confira os horários e justifique o trabalho realizado.','AVISO');
  if(jornada&&!jornada.minutos_dia&&(pares.some(p=>p.entrada.data!==p.saida.data||sobreposicao(intervalosPrevistos(jornada,data),minutosDe(p.entrada.hora),minutosDe(p.saida.hora))<p.minutos)
    ||aberta&&!intervalosPrevistos(jornada,data).some(([a,b])=>minutosDe(aberta.hora)>=a&&minutosDe(aberta.hora)<b)))add('FORA_JORNADA','Há trabalho fora dos horários previstos.','Confira o período e informe a justificativa.','AVISO');
  return avisos;
}

export function projetarBatidas(batidas,itens){
  const copia=batidas.map(b=>({...b})),usados=new Set();
  for(const [i,item]of itens.entries()){
    if(item.acao==='INCLUIR'){copia.push({...item,id:-(i+1),momento:`${item.data}T${item.hora}:00-03:00`});continue;}
    if(usados.has(item.batida_id))throw Error('A mesma batida não pode ser corrigida ou excluída duas vezes no pedido.');usados.add(item.batida_id);
    const index=copia.findIndex(b=>Number(b.id)===Number(item.batida_id));if(index<0)throw Error('A batida foi alterada ou excluída. Atualize as batidas antes de continuar.');
    if(item.antes&&['data','hora','tipo'].some(k=>copia[index][k]!==item.antes[k]))throw Error('A batida mudou depois da solicitação. Confira e envie um novo pedido.');
    if(item.acao==='EXCLUIR')copia.splice(index,1);
    else copia[index]={...copia[index],data:item.data,hora:item.hora,tipo:item.tipo,momento:`${item.data}T${item.hora}:00-03:00`};
  }
  return copia;
}
