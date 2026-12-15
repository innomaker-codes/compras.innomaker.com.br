import {h,api,dialogoEnvio,hojeISO} from '../ui.js';
import {avisosPontoHtml} from './ponto-ajuste-dialogo.js';

export function batidasEmLoteRh({pessoas,ids=[]}){
  let form,linhas=[{tipo:'ENTRADA',hora:''},{tipo:'SAIDA',hora:''}],tentativa=null;
  const draw=()=>{form.querySelector('[data-horas-lote]').innerHTML=h`${linhas.map((b,i)=>h`<div class="row"><label>Tipo<select data-hora-tipo="${i}"><option value="ENTRADA" ${b.tipo==='ENTRADA'?'selected':''}>Entrada</option><option value="SAIDA" ${b.tipo==='SAIDA'?'selected':''}>Saída</option></select></label><label>Hora<input type="time" step="60" data-hora-valor="${i}" value="${b.hora}"></label><button type="button" class="btn" data-excluir-hora="${i}" ${linhas.length===1?'disabled':''}>Remover</button></div>`)}`.toString();};
  return dialogoEnvio({titulo:'Incluir batidas em lote',largo:true,descricao:'Os mesmos horários serão conferidos para cada pessoa. Se você estiver no lote, seu próprio ponto ficará pendente de aprovação do gerente ou diretor do RH.',botao:'Registrar batidas',
    corpo:h`<label class="campo">Dia<input type="date" name="data" max="${hojeISO()}" value="${hojeISO()}"></label><fieldset class="cred30-list"><legend>Funcionários</legend>${pessoas.filter(p=>p.registra_ponto).map(p=>h`<label class="cred30-emp"><input type="checkbox" name="pessoa" value="${p.usuario_id}" ${ids.includes(p.usuario_id)?'checked':''}>${p.nome}</label>`)}</fieldset><div data-horas-lote></div><button type="button" class="btn" data-adicionar-hora>Adicionar batida</button><label class="campo">Motivo *<textarea name="motivo" maxlength="500"></textarea></label><label class="campo check"><input name="confirmar" type="checkbox"> Conferi os avisos e justifiquei os horários.</label><div data-progresso-lote role="status" aria-live="polite"></div>`,
    aoMontar:(_dlg,f)=>{
      form=f;draw();
      form.addEventListener('input',ev=>{if(ev.target.dataset.horaValor!==undefined)linhas[Number(ev.target.dataset.horaValor)].hora=ev.target.value;});
      form.addEventListener('change',ev=>{if(ev.target.dataset.horaTipo!==undefined)linhas[Number(ev.target.dataset.horaTipo)].tipo=ev.target.value;});
      form.addEventListener('click',ev=>{if(ev.target.closest('[data-adicionar-hora]')&&linhas.length<16){linhas.push({tipo:linhas.at(-1).tipo==='ENTRADA'?'SAIDA':'ENTRADA',hora:''});draw();}const b=ev.target.closest('[data-excluir-hora]');if(b&&linhas.length>1){linhas.splice(Number(b.dataset.excluirHora),1);draw();}});
    },
    aoEnviar:async(_f,opId)=>{
      const progresso=form.querySelector('[data-progresso-lote]');
      if(!tentativa){
        const selecionados=[...form.querySelectorAll('[name="pessoa"]:checked')].map(i=>Number(i.value));if(!selecionados.length)throw Error('Selecione os funcionários.');
        const itens=linhas.map(b=>({...b,acao:'INCLUIR',data:form.elements.data.value})),motivo=form.elements.motivo.value,preparados=[],avisos=[];
        for(const uid of selecionados){const dados={usuario_id:uid,itens,motivo};progresso.textContent=`Conferindo ${pessoas.find(p=>p.usuario_id===uid).nome}…`;
          const p=await api('/api/rh/ajustes-ponto/conferir',{metodo:'POST',dados});preparados.push({uid,dados:{...dados,conferencia:p.conferencia,confirmar_avisos:true}});avisos.push(...p.avisos);
          if(!p.pode_enviar){progresso.innerHTML=avisosPontoHtml(avisos).toString();throw Error('Há um conjunto incompleto ou inválido. Corrija antes de registrar o lote.');}
        }
        progresso.innerHTML=avisosPontoHtml(avisos).toString();if(avisos.length&&!form.elements.confirmar.checked)throw Error('Confira os avisos exibidos e marque a confirmação.');
        tentativa={opId,preparados,resultados:[]};
      }
      for(const c of form.querySelectorAll('input,select,textarea,button[type="button"]'))c.disabled=true;
      for(const p of tentativa.preparados){
        if(tentativa.resultados.some(r=>r.uid===p.uid))continue;
        const nome=pessoas.find(x=>x.usuario_id===p.uid).nome;progresso.textContent=`Registrando ${nome} (${tentativa.resultados.length+1}/${tentativa.preparados.length})…`;
        try{const r=await api('/api/rh/ajustes-ponto',{metodo:'POST',opId:`${tentativa.opId}-${p.uid}`,dados:p.dados});tentativa.resultados.push({uid:p.uid,nome,estado:r.estado});}
        catch(e){
          if(e.rede)throw Error('O envio não foi confirmado. Clique novamente em registrar para consultar o mesmo lote sem repetir os já concluídos.',{cause:e});
          tentativa.resultados.push({uid:p.uid,nome,estado:'NÃO CONCLUÍDO',erro:e.message});
        }
      }
      const resultados=tentativa.resultados;progresso.innerHTML=h`<ul>${resultados.map(r=>h`<li>${r.nome}: ${r.estado}${r.erro?` — ${r.erro}`:''}</li>`)}</ul>`.toString();
      return {resultados};
    },
  });
}
