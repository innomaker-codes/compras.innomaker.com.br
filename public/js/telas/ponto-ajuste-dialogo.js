import {api,h,dialogoEnvio,enviarArquivo,dataBR,hojeISO} from '../ui.js';

const tipo=b=>b.tipo==='ENTRADA'?'Entrada':'Saída';
export const avisosPontoHtml=avisos=>h`<ul class="lista-simples">${avisos.map(a=>h`<li><strong>${a.funcionario||''} · ${dataBR(a.data)}</strong>: ${a.problema} ${a.acao}</li>`)}</ul>`;
export const previaPontoHtml=dias=>h`${dias.map(d=>h`<section class="panel"><div class="panel-body"><strong>${dataBR(d.data)}</strong><div class="form-grid"><div><b>Antes</b><ul>${d.antes.map(b=>h`<li>${tipo(b)} ${b.hora}</li>`)}${!d.antes.length?h`<li>Sem batidas</li>`:''}</ul></div><div><b>Depois</b><ul>${d.depois.map(b=>h`<li>${tipo(b)} ${b.hora}</li>`)}${!d.depois.length?h`<li>Sem batidas</li>`:''}</ul></div></div></div></section>`)}`;

export function ajustarPonto({banco,alvo=''}){
  const [dataInicial=hojeISO(),acaoInicial='INCLUIR']=alvo.split('|');
  let data=dataInicial||hojeISO(),form,existentes=[],linhas=[],seq=0,carregando=false,erroCarga='',documento=null,tentativa=null;
  const preencher=(acao='INCLUIR')=>{
    existentes=(banco.dias.find(d=>d.data===data)?.marcacoes||[]).map(b=>({...b}));
    const [op,bid]=acao.split(':'),b=existentes.find(b=>String(b.id)===bid);
    linhas=[{acao,tipo:b?.tipo||(existentes.at(-1)?.tipo==='ENTRADA'?'SAIDA':'ENTRADA'),hora:b?.hora||''}];
    if(op==='INCLUIR'&&data<hojeISO()&&!existentes.length)linhas.push({acao:'INCLUIR',tipo:'SAIDA',hora:''});
  };
  preencher(acaoInicial);
  const dados=()=>({usuario_id:banco.funcionario.usuario_id,motivo:form.elements.motivo.value.trim(),confirmar_avisos:form.elements.confirmar_avisos.checked,
    itens:linhas.map(l=>{const[acao,bid]=l.acao.split(':');return{acao,batida_id:bid?Number(bid):null,data:acao==='INCLUIR'?data:existentes.find(b=>String(b.id)===bid)?.data||data,hora:l.hora,tipo:l.tipo};})});
  const desenhar=()=>{
    form.querySelector('[data-linhas-ponto]').innerHTML=h`${linhas.map((l,i)=>h`<div class="form-grid panel-body" data-linha="${i}">
      <label class="field">Ação<select data-campo="acao"><option value="INCLUIR" ${l.acao==='INCLUIR'?'selected':''}>Incluir batida</option>${existentes.flatMap(b=>['ALTERAR','EXCLUIR'].map(a=>h`<option value="${a}:${b.id}" ${l.acao===`${a}:${b.id}`?'selected':''}>${a==='ALTERAR'?'Corrigir':'Excluir'} ${tipo(b)} ${b.hora}</option>`))}</select></label>
      <label class="field" ${l.acao.startsWith('EXCLUIR')?'hidden':''}>Tipo<select data-campo="tipo"><option value="ENTRADA" ${l.tipo==='ENTRADA'?'selected':''}>Entrada</option><option value="SAIDA" ${l.tipo==='SAIDA'?'selected':''}>Saída</option></select></label>
      <label class="field" ${l.acao.startsWith('EXCLUIR')?'hidden':''}>Hora certa<input type="time" step="60" data-campo="hora" value="${l.hora}"></label>
      <button type="button" class="btn btn-pequeno" data-remover="${i}" ${linhas.length===1?'disabled':''}>Remover do pedido</button>
    </div>`)}`.toString();
    form.querySelector('[data-previa-ponto]').textContent='Confira as alterações antes de enviar. Entrada e saída complementares serão aprovadas juntas.';
    form.elements.confirmar_avisos.checked=false;
  };
  const conferir=async()=>{
    if(carregando)throw Error('Aguarde carregar as batidas do dia.');
    if(erroCarga)throw Error(erroCarga);
    const r=await api('/api/rh/ajustes-ponto/conferir',{metodo:'POST',dados:dados()});
    form.querySelector('[data-previa-ponto]').innerHTML=h`${previaPontoHtml(r.dias)}${avisosPontoHtml(r.avisos)}`.toString();return r;
  };
  const enviar=async(payload,opId)=>{
    tentativa={payload,opId};
    try{return await api('/api/rh/ajustes-ponto',{metodo:'POST',opId,dados:payload});}
    catch(e){
      if(e.rede){for(const c of form.querySelectorAll('input,select,textarea,button[type="button"]'))c.disabled=true;e.message='O envio não foi confirmado. Clique novamente em enviar para consultar o mesmo pedido, sem duplicar as batidas.';}
      else{tentativa=null;for(const c of form.querySelectorAll('input,select,textarea,button[type="button"]'))c.disabled=false;}
      throw e;
    }
  };
  return dialogoEnvio({titulo:banco.papeis.registra_direto?'Registrar batida ou correção':'Solicitar batida ou correção',largo:true,
    descricao:banco.papeis.registra_direto?'As alterações serão conferidas e gravadas no PontoFácil.':'Todas as alterações deste pedido precisam da aprovação do gerente ou diretor do RH. Você não pode aprovar o próprio ponto.',
    corpo:h`<label class="campo">Funcionário<input value="${banco.funcionario.nome}" disabled></label><label class="campo">Dia das batidas<input type="date" name="data" max="${hojeISO()}" value="${data}"></label>
      <div data-linhas-ponto></div><button type="button" class="btn" data-adicionar-ponto>Adicionar batida complementar</button>
      <label class="campo">Motivo *<textarea name="motivo" required minlength="5" maxlength="500"></textarea></label>
      <label class="campo">Comprovante (opcional)<input type="file" name="comprovante" accept=".pdf,.png,.jpg,.jpeg,.webp"></label>
      <button type="button" class="btn" data-conferir-ponto>Conferir alterações</button><div role="status" aria-live="polite" data-previa-ponto></div>
      <label class="campo check"><input type="checkbox" name="confirmar_avisos"> Conferi os avisos e justifiquei os horários informados.</label>`,
    botao:banco.papeis.registra_direto?'Registrar conjunto':'Enviar para aprovação',
    aoMontar:(_dlg,f)=>{
      form=f;desenhar();
      form.querySelector('[data-linhas-ponto]').addEventListener('change',ev=>{const i=Number(ev.target.closest('[data-linha]')?.dataset.linha),k=ev.target.dataset.campo;if(!k||!linhas[i])return;linhas[i][k]=ev.target.value;if(k==='acao'){const b=existentes.find(b=>String(b.id)===ev.target.value.split(':')[1]);if(b){linhas[i].hora=b.hora;linhas[i].tipo=b.tipo;}}desenhar();});
      form.querySelector('[data-linhas-ponto]').addEventListener('click',ev=>{const b=ev.target.closest('[data-remover]');if(b&&linhas.length>1){linhas.splice(Number(b.dataset.remover),1);desenhar();}});
      form.querySelector('[data-adicionar-ponto]').addEventListener('click',()=>{if(linhas.length>=16)return;linhas.push({acao:'INCLUIR',tipo:linhas.at(-1)?.tipo==='ENTRADA'?'SAIDA':'ENTRADA',hora:''});desenhar();});
      form.querySelector('[data-conferir-ponto]').addEventListener('click',()=>conferir().catch(e=>{form.querySelector('[data-previa-ponto]').textContent=e.message;}));
      form.elements.data.addEventListener('change',async()=>{
        const pedido=++seq;data=form.elements.data.value;if(!data)return;carregando=true;erroCarga='';
        try{const r=await api(`/api/rh/banco?usuario_id=${banco.funcionario.usuario_id}&de=${data}&ate=${data}`);if(pedido!==seq)return;banco={...banco,dias:r.dias};preencher();desenhar();}
        catch(e){if(pedido===seq){erroCarga=e.message;form.querySelector('[data-previa-ponto]').textContent=e.message;}}
        finally{if(pedido===seq)carregando=false;}
      });
    },
    aoEnviar:async(_form,opId)=>{
      if(tentativa?.opId===opId)return enviar(tentativa.payload,opId);
      const r=await conferir();if(!r.pode_enviar)throw Error(r.avisos.filter(a=>a.nivel==='ERRO').map(a=>`${a.problema} ${a.acao}`).join('\n'));
      if(r.avisos.length&&!form.elements.confirmar_avisos.checked)throw Error('Confira os avisos e marque a confirmação da justificativa.');
      const arq=form.elements.comprovante.files[0];if(arq&&documento?.arquivo!==arq)documento={arquivo:arq,id:(await enviarArquivo(arq,'COMPROVANTE')).id};
      return enviar({...dados(),conferencia:r.conferencia,documento_id:documento?.id||null},opId);
    },
  });
}
