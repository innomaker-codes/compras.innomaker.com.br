import {clienteConfigurado,TIPO_DE_LA,TIPO_PARA_LA,emBrasilia} from './pontofacil.js';
import {erro} from './http.js';

const marcador=(id,i)=>`[Compras ajuste ${id}/${i}]`;
const hora=b=>emBrasilia(b.timestamp);
const valor=b=>`${b.type}|${new Date(b.timestamp).toISOString()}`;
const corpo=b=>({type:b.type,timestamp:`${hora(b).data} ${hora(b).hora}:00`,notes:b.notes||''});
async function ler(cliente,pessoa){
  const lista=await cliente.batidas();if(!Array.isArray(lista))throw Error('O PontoFácil não devolveu a lista de batidas.');
  const bs=lista.filter(b=>Number(b.employee_id)===pessoa);
  if(bs.some(b=>!Number.isInteger(Number(b.id))||!TIPO_DE_LA[b.type]||!Number.isFinite(Date.parse(b.timestamp))))throw Error('O PontoFácil devolveu batidas inválidas.');
  return bs;
}
async function copiar(q,pessoa,bs){
  await q.query('delete from rh_batidas where pessoa_id=$1',[pessoa]);
  for(const b of bs){const l=hora(b);await q.query(`insert into rh_batidas(id,pessoa_id,tipo,momento,data,hora,nota,editado_por,editado_em,registrado_em)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[Number(b.id),pessoa,TIPO_DE_LA[b.type],b.timestamp,l.data,l.hora,b.notes||'',b.edited_by||null,b.edited_at||null,b.created_at||null]);}
}
// O serviço externo só dispõe de operações individuais. Se uma etapa falhar,
// restaura as etapas anteriores e verifica a restauração antes de liberar nova tentativa.
async function restaurar(cliente,pessoa,prova){
  let atuais=await ler(cliente,pessoa);const mapa=new Map(prova.antes.map(b=>[Number(b.id),b]));
  for(let i=prova.itens.length-1;i>=0;i--){
    const item=prova.itens[i],tag=marcador(prova.id,i);
    if(item.acao==='INCLUIR'){
      for(const b of atuais.filter(b=>String(b.notes||'').includes(tag)))await cliente.apagar(b.id);
    }else{
      const original=mapa.get(item.batida_id);if(!original)throw Error('Falta a batida original para restaurar o conjunto.');
      const atual=atuais.find(b=>Number(b.id)===item.batida_id)||atuais.find(b=>String(b.notes||'').includes(`[Restauração ${prova.id}/${i}]`));
      if(atual){if(valor(atual)!==valor(original))await cliente.corrigir(atual.id,corpo(original));}
      else await cliente.incluir({employee_id:pessoa,...corpo(original),notes:`${original.notes||''} [Restauração ${prova.id}/${i}]`});
    }
    atuais=await ler(cliente,pessoa);
  }
  for(const [i,item]of prova.itens.entries()){
    if(item.acao==='INCLUIR'){if(atuais.some(b=>String(b.notes||'').includes(marcador(prova.id,i))))throw Error('Há inclusão parcial que ainda precisa ser desfeita.');}
    else{const original=mapa.get(item.batida_id),atual=atuais.find(b=>Number(b.id)===item.batida_id)||atuais.find(b=>String(b.notes||'').includes(`[Restauração ${prova.id}/${i}]`));if(!atual||valor(atual)!==valor(original))throw Error('Não foi possível confirmar a restauração das batidas.');}
  }
  return atuais;
}

export async function aplicarConjuntoPonto(q,{ajuste,funcionario,autor,locais=null,recuperar=false,cliente=clienteConfigurado()}){
  if(!cliente)throw erro(503,'A integração com o PontoFácil não está configurada. Nenhuma batida foi registrada.');
  const pessoa=funcionario.ponto_id;
  if(recuperar){
    try{const bs=await restaurar(cliente,pessoa,ajuste.comprovacao_integracao);await copiar(q,pessoa,bs);return{ok:true};}
    catch(e){return{ok:false,erro:`Não foi possível restaurar o conjunto: ${e.message}`,conferir:true,prova:ajuste.comprovacao_integracao};}
  }
  const itens=ajuste.itens?.length?ajuste.itens:[ajuste];
  let antes;
  try{antes=await ler(cliente,pessoa);}catch(e){return{ok:false,erro:`O PontoFácil não confirmou os registros: ${e.message}`,conferir:false};}
  if(locais){
    const datas=new Set(itens.flatMap(i=>[i.data,i.antes?.data].filter(Boolean)));
    const chavesLocal=locais.filter(b=>datas.has(b.data)).map(b=>`${b.id}|${b.data}|${b.hora}|${b.tipo}`).sort();
    const chavesRemoto=antes.filter(b=>datas.has(hora(b).data)).map(b=>`${b.id}|${hora(b).data}|${hora(b).hora}|${TIPO_DE_LA[b.type]}`).sort();
    if(JSON.stringify(chavesLocal)!==JSON.stringify(chavesRemoto))throw erro(409,'O dia mudou no PontoFácil. Atualize as batidas antes de enviar ou aprovar o conjunto.');
  }
  for(const item of itens.filter(i=>i.acao!=='INCLUIR')){
    const b=antes.find(b=>Number(b.id)===item.batida_id),local=b?{...hora(b),tipo:TIPO_DE_LA[b.type]}:null;
    if(!local||['data','hora','tipo'].some(k=>local[k]!==item.antes?.[k]))throw erro(409,'O ponto mudou no PontoFácil. Atualize as batidas e confira a solicitação antes de aprovar.');
  }
  const prova={id:ajuste.id,antes,itens};
  try{
    for(const [i,item]of itens.entries()){
      const autoria=ajuste.criado_por===autor.id?`Registro direto pelo RH no Compras por ${autor.nome}`:`Ajuste pedido por ${ajuste.criado_por_nome||funcionario.nome} e aprovado no Compras por ${autor.nome}`;
      const payload={type:TIPO_PARA_LA[item.tipo],timestamp:`${item.data} ${item.hora}:00`,notes:`${ajuste.motivo} | ${autoria} ${marcador(ajuste.id,i)}`};
      if(item.acao==='INCLUIR'){
        if(antes.some(b=>hora(b).data===item.data&&hora(b).hora===item.hora&&TIPO_DE_LA[b.type]===item.tipo))throw Error('Já existe esta batida no PontoFácil. Atualize os registros.');
        await cliente.incluir({employee_id:pessoa,...payload});
      }else if(item.acao==='ALTERAR')await cliente.corrigir(item.batida_id,payload);
      else await cliente.apagar(item.batida_id);
    }
    const depois=await ler(cliente,pessoa);
    for(const[i,item]of itens.entries()){
      if(item.acao==='EXCLUIR'){if(depois.some(b=>Number(b.id)===item.batida_id))throw Error('A exclusão não foi confirmada.');continue;}
      const b=item.acao==='INCLUIR'?depois.find(b=>String(b.notes||'').includes(marcador(ajuste.id,i))):depois.find(b=>Number(b.id)===item.batida_id);
      if(!b||hora(b).data!==item.data||hora(b).hora!==item.hora||TIPO_DE_LA[b.type]!==item.tipo)throw Error('O PontoFácil não confirmou todas as batidas do conjunto.');
    }
    await copiar(q,pessoa,depois);return{ok:true};
  }catch(e){
    try{const bs=await restaurar(cliente,pessoa,prova);await copiar(q,pessoa,bs);return{ok:false,erro:`O conjunto não foi aplicado. As alterações foram desfeitas e conferidas. ${e.message}`,conferir:false,prova};}
    catch(r){return{ok:false,erro:`O PontoFácil não confirmou o conjunto nem a restauração completa. Não envie outro pedido: use Restaurar conjunto e confira as batidas. ${r.message}`,conferir:true,prova};}
  }
}
