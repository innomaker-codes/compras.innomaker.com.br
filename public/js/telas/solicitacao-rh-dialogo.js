import {h,api,dialogoEnvio,enviarArquivo,dataBR} from '../ui.js';
import {normalizarPeriodosFolga,totalMinutosFolga,linkComprovante,TODAS_HORAS_FOLGA,horaFolga} from './solicitacao-rh-modelo.js';
const tipos=[['FOLGA','Folga banco de horas'],['ATESTADO','Atestado'],['PROVA','Dia de prova / exame']];
const duracao=m=>`${Math.floor(m/60)}h ${String(m%60).padStart(2,'0')}m`;
const maisDias=(data,n)=>new Date(Date.parse(data+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
export function corpoSolicitacaoRh(pessoas,selecionado='') {
  return h`<div class="segmented pedido-tipos" role="group" aria-label="Tipo de solicitação"><button type="button" data-pedido-acao="modo" data-id="folga" aria-pressed="true" class="active">Solicitar folga</button><button type="button" data-pedido-acao="modo" data-id="ferias" aria-pressed="false">Solicitar férias</button></div>
    <div class="form-grid pedido-campos"><label class="field">Funcionário *<select name="usuario_id" required><option value="">Selecione</option>${pessoas.map(p=>h`<option value="${p.usuario_id}" ${String(p.usuario_id)===String(selecionado)?'selected':''}>${p.nome}</option>`)}</select></label>
    <div data-pedido-campos-modo></div>
    <label class="field full">Motivo *<input name="motivo" maxlength="300" placeholder="Informe o motivo da solicitação" required></label>
    <label class="field full">Observação<textarea name="observacao" maxlength="1000" placeholder="Informações adicionais"></textarea></label>
    <label class="field">Comprovante (arquivo)<input type="file" name="comprovante" accept=".pdf,.jpg,.jpeg,.png,.docx"><small>Até 10 MB.</small></label>
    <label class="field">Link do comprovante<input type="url" name="comprovante_url" maxlength="2000" placeholder="https://..."></label></div>
    <div data-pedido-datas><h3 class="sub">Datas e horários</h3><div class="controls"><label class="field">Data da folga<input type="date" name="adicionar_data"></label><button type="button" class="btn" data-pedido-acao="adicionar">Adicionar data</button></div><div data-pedido-dias></div><p class="note pedido-total" data-pedido-total aria-live="polite"><b>Total solicitado:</b> 0h 00m em 0 dia(s)</p></div>`;
}
export async function novaSolicitacaoRh(tipoInicial='') {
  const pessoas=await api('/api/rh/pedidos/pessoas');
  const estado={modo:tipoInicial==='FERIAS'?'ferias':'folga',tipo:tipoInicial&&tipoInicial!=='FERIAS'?tipoInicial:'',dias:new Map(),inicio:'',fim:''};
  let versaoPessoa=0,anexoSalvo=null;
  return dialogoEnvio({titulo:'Nova solicitação',descricao:'Pedidos ficam pendentes até a aprovação de cada etapa.',botao:'Enviar solicitação',largo:true,
    corpo:corpoSolicitacaoRh(pessoas,pessoas.length===1?pessoas[0].usuario_id:''),
    aoMontar:(dlg,form)=>{
      dlg.classList.add('rh-solicitacao');dlg.setAttribute('data-rh-visual','');dlg.setAttribute('aria-label','Nova solicitação');
      const erro=mensagem=>{const caixa=form.querySelector('.erro-dlg');caixa.textContent=mensagem;caixa.hidden=false;};
      const desenharDias=()=>{
        form.querySelector('[data-pedido-dias]').innerHTML=estado.dias.size ? h`${[...estado.dias].sort(([a],[b])=>a.localeCompare(b)).map(([data,d])=>{
          const disponiveis=d.oferta.horario_definido&&estado.tipo!=='ATESTADO' ? d.oferta.blocos : TODAS_HORAS_FOLGA;
          return h`<div class="day-card"><div class="row pedido-dia-topo"><div><strong>${dataBR(data)}</strong> <span class="muted">${duracao(d.blocos.size*30)}</span></div><div class="row"><button type="button" class="btn small primary" data-pedido-acao="todo" data-id="${data}" ${d.oferta.blocos.length?'':'disabled'}>Dia todo</button><button type="button" class="btn small" data-pedido-acao="limpar" data-id="${data}">Limpar</button><button type="button" class="btn small danger" data-pedido-acao="remover" data-id="${data}">Remover data</button></div></div>
          ${!d.oferta.horario_definido ? h`<p class="muted pedido-horario-nota">Selecione os horários da ausência. Carga prevista neste dia: ${duracao(d.oferta.previsto_minutos)}.</p>` : ''}
          <div class="slots">${disponiveis.map(hora=>h`<button type="button" class="${d.blocos.has(hora)?'on':''}" aria-pressed="${String(d.blocos.has(hora))}" aria-label="${dataBR(data)} ${hora} a ${horaFolga((Number(hora.slice(0,2))*60+Number(hora.slice(3)))+30)}" data-pedido-acao="bloco" data-id="${data}|${hora}">${hora}</button>`)}</div>
          ${!disponiveis.length ? h`<p class="muted">Não há jornada de trabalho prevista nesta data.</p>` : ''}</div>`;
        })}`.toString() : h`<p class="muted">Adicione uma data para escolher os blocos de 30 minutos da ausência.</p>`.toString();
        const minutos=[...estado.dias.values()].reduce((s,d)=>s+d.blocos.size*30,0);
        form.querySelector('[data-pedido-total]').innerHTML=h`<b>Total solicitado:</b> ${duracao(minutos)} em ${estado.dias.size} dia(s)`.toString();
      };
      const desenharModo=()=>{
        form.querySelector('[data-pedido-campos-modo]').innerHTML=(estado.modo==='ferias' ? h`<label class="field">Início das férias *<input name="inicio" type="date" value="${estado.inicio}" required></label><label class="field">Término das férias *<input name="fim" type="date" min="${estado.inicio}" value="${estado.fim}" required><small>Um pedido corresponde a 15 dias e utiliza 1 ponto de férias.</small></label>` : h`<label class="field">Tipo de folga *<select name="tipo_folga" required><option value="">Selecione</option>${tipos.map(([v,r])=>h`<option value="${v}" ${estado.tipo===v?'selected':''}>${r}</option>`)}</select><small>${['ATESTADO','PROVA'].includes(estado.tipo)?'Este tipo exige comprovante (arquivo ou link).':estado.tipo==='FOLGA'?'As horas aprovadas são debitadas do saldo.':''}</small></label>`).toString();
        form.querySelector('[data-pedido-datas]').hidden=estado.modo==='ferias';
        form.querySelectorAll('[data-pedido-acao="modo"]').forEach(b=>{const ativo=b.dataset.id===estado.modo;b.classList.toggle('active',ativo);b.setAttribute('aria-pressed',String(ativo));});
        desenharDias();
      };
      form.addEventListener('change',ev=>{
        const e=ev.target;
        if(e.name==='usuario_id'){versaoPessoa++;estado.dias.clear();desenharDias();}
        if(e.name==='tipo_folga'){estado.tipo=e.value;if(estado.tipo!=='ATESTADO')for(const d of estado.dias.values())if(d.oferta.horario_definido)d.blocos=new Set([...d.blocos].filter(h=>d.oferta.blocos.includes(h)));desenharModo();}
        if(e.name==='inicio'){estado.inicio=e.value;if(e.value){estado.fim=maisDias(e.value,14);form.elements.fim.value=estado.fim;form.elements.fim.min=e.value;}}
        if(e.name==='fim')estado.fim=e.value;
      });
      form.addEventListener('click',async ev=>{
        const b=ev.target.closest('[data-pedido-acao]');if(!b||!form.contains(b))return;ev.preventDefault();
        try{
          const acao=b.dataset.pedidoAcao,alvo=b.dataset.id;
          if(acao==='modo'){estado.modo=alvo;desenharModo();return;}
          if(acao==='adicionar'){
            const usuario=form.elements.usuario_id.value,data=form.elements.adicionar_data.value;
            if(!usuario)throw Error('Selecione o funcionário.');if(!data)throw Error('Informe a data da folga.');
            if(estado.dias.has(data))throw Error('Esta data já foi adicionada.');if(estado.dias.size>=31)throw Error('Uma solicitação aceita até 31 datas.');
            const versao=versaoPessoa;b.disabled=true;
            try{const oferta=await api(`/api/rh/pedidos/horarios?usuario_id=${encodeURIComponent(usuario)}&data=${encodeURIComponent(data)}`);if(versao!==versaoPessoa||!form.isConnected)return;estado.dias.set(data,{oferta,blocos:new Set()});desenharDias();}finally{b.disabled=false;}
            return;
          }
          if(acao==='bloco'){const [data,hora]=alvo.split('|'),d=estado.dias.get(data);if(d.blocos.has(hora))d.blocos.delete(hora);else d.blocos.add(hora);}
          if(acao==='remover')estado.dias.delete(alvo);
          if(acao==='limpar')estado.dias.get(alvo).blocos.clear();
          if(acao==='todo')estado.dias.get(alvo).blocos=new Set(estado.dias.get(alvo).oferta.blocos);
          desenharDias();
          if(acao==='bloco') [...form.querySelectorAll('[data-pedido-acao="bloco"]')].find(botao=>botao.dataset.id===alvo)?.focus({preventScroll:true});
        }catch(e){erro(e.message);}
      });
      desenharModo();
    },
    validar:form=>{try{lerEnvio(form,estado);return null;}catch(e){return e.message;}},
    aoEnviar:async(form,opId)=>{
      const dados=lerEnvio(form,estado),arquivo=form.elements.comprovante.files[0];
      if(arquivo){if(!anexoSalvo||anexoSalvo.arquivo!==arquivo||anexoSalvo.usuario!==dados.usuario_id){const doc=await enviarArquivo(arquivo,'COMPROVANTE',{solicitacaoUsuarioId:dados.usuario_id,opId:'anexo-'+opId});anexoSalvo={arquivo,usuario:dados.usuario_id,id:doc.id};}dados.documento_id=anexoSalvo.id;}
      return api('/api/rh/pedidos',{metodo:'POST',dados,opId});
    },
  });
}
function lerEnvio(form,estado) {
  const usuario=form.elements.usuario_id.value,motivo=form.elements.motivo.value.trim(),arquivo=form.elements.comprovante.files[0];
  if(!usuario)throw Error('Selecione o funcionário.');if(!motivo)throw Error('Informe o motivo da solicitação.');
  const tipo=estado.modo==='ferias'?'FERIAS':estado.tipo;
  if(!tipo)throw Error('Selecione o tipo de folga.');
  const url=linkComprovante(form.elements.comprovante_url.value);
  if(['ATESTADO','PROVA'].includes(tipo)&&!arquivo&&!url)throw Error('Anexe o comprovante ou informe o link.');
  if(arquivo&&(!/\.(pdf|jpe?g|png|docx)$/i.test(arquivo.name)||arquivo.size>10*1024*1024))throw Error('Envie um comprovante PDF, JPG, PNG ou DOCX de até 10 MB.');
  const dados={formato:'DETALHADO',usuario_id:usuario,tipo,motivo,observacao:form.elements.observacao.value.trim(),comprovante_url:url};
  if(tipo==='FERIAS'){
    dados.inicio=form.elements.inicio.value;dados.fim=form.elements.fim.value;
    if(!dados.inicio||!dados.fim)throw Error('Informe o início e o término das férias.');
    if(dados.fim!==maisDias(dados.inicio,14))throw Error('Cada pedido de férias corresponde a 15 dias corridos. Confira o término.');
  }else{
    dados.periodos=normalizarPeriodosFolga([...estado.dias].map(([data,d])=>({data,blocos:[...d.blocos]})));
    if(tipo!=='ATESTADO')for(const p of dados.periodos){const oferta=estado.dias.get(p.data).oferta;if(p.blocos.length*30>oferta.previsto_minutos)throw Error(`${dataBR(p.data)}: as horas selecionadas excedem a jornada prevista.`);if(tipo==='PROVA'&&p.blocos.length/2>oferta.limite_prova)throw Error(`${dataBR(p.data)}: o dia de prova ultrapassa o limite de horas permitido.`);}
    if(!totalMinutosFolga(dados.periodos))throw Error('Selecione os horários da ausência.');
  }
  return dados;
}
