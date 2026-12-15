import {pontosDeFerias} from './rh-ferias.js';
import {somarDias,jornadaNaData,ofertaAusenciaNaData,limiteProva} from './rh-banco.js';

const br=data=>data.split('-').reverse().join('/');
const duracao=m=>`${m<0?'−':''}${Math.floor(Math.abs(m)/60)}h ${String(Math.abs(m)%60).padStart(2,'0')}m`;

// A consulta prévia e o envio usam a mesma regra. Não reserva pontos nem movimenta o banco.
export function avaliarSolicitacaoRh({funcionario:f,hoje,saldo,pendente,pedidos=[],jornadas=[],tipo=null,inicio='',fim='',periodos=[]}) {
  const vigentes=pedidos.filter(p=>!['RECUSADO','CANCELADO'].includes(p.estado));
  const ferias=vigentes.filter(p=>p.tipo==='FERIAS');
  const usados=ferias.filter(p=>p.estado==='APROVADO').length;
  const reservados=ferias.filter(p=>p.estado.startsWith('PENDENTE')).length;
  const adquiridos=pontosDeFerias(f.efetivacao,hoje),consumidos=usados+reservados;
  const disponiveis=Math.max(0,adquiridos-consumidos);
  let proximaLiberacao=null;
  if(f.efetivacao){
    const data=new Date(f.efetivacao+'T00:00:00Z');
    data.setUTCFullYear(Number(f.efetivacao.slice(0,4))+Math.max(adquiridos+1,consumidos+1));
    proximaLiberacao=data.toISOString().slice(0,10);
  }
  const ativo=f.usuario_ativo!==false&&!(f.desligamento&&f.desligamento<hoje);
  const livre=saldo-pendente,total=periodos.reduce((s,d)=>s+d.blocos.length*30,0);
  const resultado={
    referencia:hoje,tipo,tem_banco:f.registra_ponto!==false,pode_solicitar:null,motivos:[],selecao_completa:tipo==='FERIAS'?Boolean(inicio&&fim):periodos.length>0,
    ferias:{efetivacao:f.efetivacao||null,adquiridos,usados,reservados,disponiveis,dias_disponiveis:disponiveis*15,
      pode_hoje:ativo&&disponiveis>0,proxima_liberacao:proximaLiberacao,dias_por_pedido:15,
      referencia:tipo==='FERIAS'&&inicio?inicio:hoje,
      disponiveis_na_data:Math.max(0,pontosDeFerias(f.efetivacao,tipo==='FERIAS'&&inicio?inicio:hoje)-consumidos)},
    folga:{saldo_minutos:saldo,reservado_minutos:pendente,livre_minutos:livre,
      maximo_solicitavel_minutos:Math.max(0,Math.floor(livre/30)*30),pode:ativo&&livre>=30,
      solicitado_minutos:total,restante_minutos:livre-total,faltam_minutos:Math.max(0,total-livre)},
  };
  if(!tipo)return resultado;
  if(f.registra_ponto===false&&tipo!=='FERIAS'){resultado.pode_solicitar=false;resultado.folga.pode=false;resultado.motivos.push('Você não possui banco de horas. Use Comunicar ausência para ciência do RH.');return resultado;}
  const motivos=resultado.motivos;
  if(!ativo)motivos.push('Seu cadastro no RH está inativo ou desligado.');
  if(tipo==='FERIAS'){
    if(!f.efetivacao)motivos.push('O RH precisa preencher sua data de efetivação para calcular os pontos de férias.');
    else if(!resultado.ferias.disponiveis_na_data)motivos.push(`Você não tem ponto de férias disponível${inicio?' na data de início escolhida':''}. Cada ano completo desde a efetivação concede 1 ponto; pedidos pendentes também reservam pontos.`);
    if(!inicio||!fim)motivos.push('Informe o início e o término das férias.');
    else{
      if(fim!==somarDias(inicio,14))motivos.push('Cada pedido de férias corresponde a 15 dias corridos. Confira o término.');
      if(inicio.slice(0,4)!==fim.slice(0,4))motivos.push('As férias não podem passar de 31/12: escolha outro início.');
    }
  }else{
    if(!periodos.length)motivos.push('Adicione as datas e selecione os horários da ausência.');
    if(tipo==='FOLGA'&&total>livre)motivos.push(`Saldo insuficiente para esta folga: você selecionou ${duracao(total)} e tem ${duracao(livre)} livres. Faltam ${duracao(total-livre)}.`);
    for(const periodo of periodos){
      const j=jornadaNaData(jornadas,periodo.data),oferta=ofertaAusenciaNaData(j,periodo.data),previsto=oferta.previsto_minutos;
      if(!oferta.horario_definido)motivos.push(`${br(periodo.data)}: o RH precisa cadastrar a grade com os horários de trabalho na Planilha de horários.`);
      else if(!previsto||periodo.blocos.length*30>previsto)motivos.push(`${br(periodo.data)}: as horas solicitadas excedem a jornada prevista (${duracao(previsto)}).`);
      else if(periodo.blocos.some(h=>!oferta.blocos.includes(h)))motivos.push(`${br(periodo.data)}: selecione somente horários da jornada de trabalho, sem intervalos.`);
      if(tipo==='PROVA'&&periodo.blocos.length/2>limiteProva(f.vinculo,j))motivos.push(`${br(periodo.data)}: o dia de prova ultrapassa o limite de ${duracao(limiteProva(f.vinculo,j)*60)}.`);
    }
  }
  const de=tipo==='FERIAS'?inicio:periodos[0]?.data,ate=tipo==='FERIAS'?fim:periodos.at(-1)?.data;
  if(de&&ate){
    const conflito=vigentes.find(p=>p.tipo==='FERIAS'&&(tipo==='FERIAS'?p.inicio<=ate&&p.fim>=de:periodos.some(d=>d.data>=p.inicio&&d.data<=p.fim)));
    if(conflito)motivos.push(`Já existe pedido de férias que começa em ${br(conflito.inicio)} nesse período.`);
    if(periodos.length&&vigentes.some(p=>p.periodos?.some(a=>periodos.some(b=>a.data===b.data&&a.blocos.some(h=>b.blocos.includes(h))))))motivos.push('Já existe uma solicitação para um dos horários selecionados.');
  }
  resultado.pode_solicitar=motivos.length===0;
  return resultado;
}
