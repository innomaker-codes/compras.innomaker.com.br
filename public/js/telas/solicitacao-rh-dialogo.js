import {h,api,dialogoEnvio,enviarArquivo,dataBR,avisar} from '../ui.js';
import {normalizarPeriodosFolga,totalMinutosFolga,linkComprovante} from './solicitacao-rh-modelo.js';
import {resumoDireitosRh,parecerSolicitacaoRh} from './solicitacao-rh-limites.js';
const tipos=[['FOLGA','Folga banco de horas'],['ATESTADO','Atestado'],['PROVA','Dia de prova / exame']];
const duracao=m=>`${Math.floor(m/60)}h ${String(m%60).padStart(2,'0')}m`;
const maisDias=(data,n)=>new Date(Date.parse(data+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
export function corpoSolicitacaoRh(pessoas,selecionado='') {
  return h`<div class="segmented pedido-tipos" role="group" aria-label="Tipo de solicitação"><button type="button" data-pedido-acao="modo" data-id="folga" aria-pressed="true" class="active">Solicitar folga</button><button type="button" data-pedido-acao="modo" data-id="ferias" aria-pressed="false">Solicitar férias</button></div>
    <div data-pedido-limites aria-live="polite">${resumoDireitosRh(null)}</div>
    <div class="form-grid pedido-campos"><label class="field">Funcionário *<select name="usuario_id" required><option value="">Selecione</option>${pessoas.map(p=>h`<option value="${p.usuario_id}" ${String(p.usuario_id)===String(selecionado)?'selected':''}>${p.nome}</option>`)}</select></label>
    <div data-pedido-campos-modo></div>
    <label class="field full">Motivo *<input name="motivo" maxlength="300" placeholder="Informe o motivo da solicitação" required></label>
    <label class="field full">Observação<textarea name="observacao" maxlength="1000" placeholder="Informações adicionais"></textarea></label>
    <label class="field">Comprovante (arquivo)<input type="file" name="comprovante" accept=".pdf,.jpg,.jpeg,.png,.docx"><small>Até 10 MB.</small></label>
    <label class="field">Link do comprovante<input type="url" name="comprovante_url" maxlength="2000" placeholder="https://..."></label></div>
    <div data-pedido-datas><h3 class="sub">Datas e horários</h3><div class="controls"><label class="field">Data da folga<input type="date" name="adicionar_data"></label><button type="button" class="btn" data-pedido-acao="adicionar">Adicionar data</button></div><div data-pedido-dias></div><p class="note pedido-total" data-pedido-total aria-live="polite"><b>Total solicitado:</b> 0h 00m em 0 dia(s)</p></div>
    <div data-pedido-conferencia aria-live="polite"></div>`;
}
export async function novaSolicitacaoRh(tipoInicial='') {
  const eu=await api('/api/rh/eu');
  if(eu.funcionario?.registra_ponto===false&&tipoInicial!=='FERIAS')return avisarAusenciaSemBanco(eu.funcionario);
  const pessoas=await api('/api/rh/pedidos/pessoas');
  const estado={modo:tipoInicial==='FERIAS'?'ferias':'folga',tipo:tipoInicial&&tipoInicial!=='FERIAS'?tipoInicial:'',dias:new Map(),inicio:'',fim:''};
  let versaoPessoa=0,anexoSalvo=null;
  return dialogoEnvio({titulo:'Nova solicitação',descricao:'Pedidos ficam pendentes até a aprovação de cada etapa.',botao:'Enviar solicitação',largo:true,
    corpo:corpoSolicitacaoRh(pessoas,pessoas.length===1?pessoas[0].usuario_id:''),
    aoMontar:(dlg,form)=>{
      dlg.classList.add('rh-solicitacao');dlg.setAttribute('data-rh-visual','');dlg.setAttribute('aria-label','Nova solicitação');
      const erro=mensagem=>{const caixa=form.querySelector('.erro-dlg');caixa.textContent=mensagem;caixa.hidden=false;};
      let rodada=0,temporizador;
      const mostrarConferencia=()=>{
        if(estado.erroConferencia)form.querySelector('[data-pedido-limites]').innerHTML='';
        else form.querySelector('[data-pedido-limites]').innerHTML=resumoDireitosRh(estado.conferencia).toString();
        form.querySelector('[data-pedido-conferencia]').innerHTML=parecerSolicitacaoRh(estado.conferencia,{consultando:estado.conferindo,erro:estado.erroConferencia,problemaSelecao:estado.problemaSelecao}).toString();
      };
      estado.agendarConferencia=()=>{
        clearTimeout(temporizador);const versao=++rodada;
        estado.conferindo=true;estado.erroConferencia='';mostrarConferencia();
        temporizador=setTimeout(async()=>{
          const consulta=consultaDaSelecao(form,estado);
          try{
            if(!consulta.dados.usuario_id)throw Error('Selecione seu cadastro de funcionário.');
            const resposta=await api('/api/rh/pedidos/conferir',{metodo:'POST',dados:consulta.dados});
            if(versao!==rodada||!form.isConnected)return;
            estado.conferencia=resposta;estado.assinaturaConferencia=JSON.stringify(consulta.dados);estado.problemaSelecao=consulta.problema;
          }catch(e){if(versao!==rodada||!form.isConnected)return;estado.erroConferencia=e.message;estado.assinaturaConferencia='';}
          estado.conferindo=false;mostrarConferencia();
        },180);
      };
      dlg.addEventListener('close',()=>{clearTimeout(temporizador);rodada++;});
      const desenharDias=()=>{
        form.querySelector('[data-pedido-dias]').innerHTML=estado.dias.size ? h`${[...estado.dias].sort(([a],[b])=>a.localeCompare(b)).map(([data,d])=>{
          return diaSolicitacaoRh(data,d);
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
        if(e.name==='tipo_folga'){estado.tipo=e.value;for(const d of estado.dias.values())d.blocos=new Set([...d.blocos].filter(h=>d.oferta.blocos.includes(h)));desenharModo();}
        if(e.name==='inicio'){estado.inicio=e.value;if(e.value){estado.fim=maisDias(e.value,14);form.elements.fim.value=estado.fim;form.elements.fim.min=e.value;}}
        if(e.name==='fim')estado.fim=e.value;
        if(['usuario_id','tipo_folga','inicio','fim'].includes(e.name))estado.agendarConferencia();
      });
      form.addEventListener('click',async ev=>{
        const b=ev.target.closest('[data-pedido-acao]');if(!b||!form.contains(b))return;ev.preventDefault();
        try{
          const acao=b.dataset.pedidoAcao,alvo=b.dataset.id;
          if(acao==='conferir'){estado.agendarConferencia();return;}
          if(acao==='modo'){if(eu.funcionario?.registra_ponto===false&&alvo==='folga'){dlg.close();avisarAusenciaSemBanco(eu.funcionario).then(r=>{if(r)avisar('Aviso enviado para ciência do RH.');}).catch(e=>avisar(e.message,'erro'));return;}estado.modo=alvo;desenharModo();estado.agendarConferencia();return;}
          if(acao==='adicionar'){
            const usuario=form.elements.usuario_id.value,data=form.elements.adicionar_data.value;
            if(!usuario)throw Error('Selecione o funcionário.');if(!data)throw Error('Informe a data da folga.');
            if(estado.dias.has(data))throw Error('Esta data já foi adicionada.');if(estado.dias.size>=31)throw Error('Uma solicitação aceita até 31 datas.');
            const versao=versaoPessoa;b.disabled=true;
            try{const oferta=await api(`/api/rh/pedidos/horarios?usuario_id=${encodeURIComponent(usuario)}&data=${encodeURIComponent(data)}`);if(versao!==versaoPessoa||!form.isConnected)return;estado.dias.set(data,{oferta,blocos:new Set()});desenharDias();estado.agendarConferencia();}finally{b.disabled=false;}
            return;
          }
          if(acao==='bloco'){const [data,hora]=alvo.split('|'),d=estado.dias.get(data);if(d.blocos.has(hora))d.blocos.delete(hora);else d.blocos.add(hora);}
          if(acao==='remover')estado.dias.delete(alvo);
          if(acao==='limpar')estado.dias.get(alvo).blocos.clear();
          if(acao==='todo')estado.dias.get(alvo).blocos=new Set(estado.dias.get(alvo).oferta.blocos);
          desenharDias();
          estado.agendarConferencia();
          if(acao==='bloco') [...form.querySelectorAll('[data-pedido-acao="bloco"]')].find(botao=>botao.dataset.id===alvo)?.focus({preventScroll:true});
        }catch(e){erro(e.message);}
      });
      desenharModo();
      estado.agendarConferencia();
    },
    validar:form=>{try{
      const dados=lerEnvio(form,estado);
      if(estado.envioIncerto){
        if(estado.envioIncerto.assinatura===JSON.stringify(dados)&&estado.envioIncerto.arquivo===form.elements.comprovante.files[0])return null;
        return 'O envio anterior ficou sem confirmação. Mantenha os dados para tentar confirmá-lo novamente ou consulte sua lista de solicitações antes de alterar o pedido.';
      }
      if(estado.conferindo||estado.assinaturaConferencia!==JSON.stringify(consultaDaSelecao(form,estado).dados)){estado.agendarConferencia();return 'Aguarde a conferência dos pontos e do saldo antes de enviar.';}
      if(estado.erroConferencia)return 'Consulte novamente seus limites antes de enviar.';
      if(!estado.conferencia?.pode_solicitar)return estado.conferencia?.motivos.join(' ')||'Confira as datas e os horários selecionados.';
      return null;
    }catch(e){return e.message;}},
    aoEnviar:async(form,opId)=>{
      const dados=lerEnvio(form,estado),arquivo=form.elements.comprovante.files[0];
      if(estado.envioIncerto?.opId===opId)return registrarPedido(estado.envioIncerto,estado);
      const tentativa={opId,assinatura:JSON.stringify(dados),arquivo,dados};
      // Reconfere antes do upload: outro pedido pode ter reservado pontos ou saldo desde a prévia.
      const conferencia=await api('/api/rh/pedidos/conferir',{metodo:'POST',dados:consultaDaSelecao(form,estado).dados});
      if(!conferencia.pode_solicitar){estado.agendarConferencia();throw Error(conferencia.motivos.join(' '));}
      if(arquivo){if(!anexoSalvo||anexoSalvo.arquivo!==arquivo||anexoSalvo.usuario!==dados.usuario_id){const doc=await enviarArquivo(arquivo,'COMPROVANTE',{solicitacaoUsuarioId:dados.usuario_id,opId:'anexo-'+opId});anexoSalvo={arquivo,usuario:dados.usuario_id,id:doc.id};}dados.documento_id=anexoSalvo.id;}
      return registrarPedido(tentativa,estado);
    },
  });
}

function avisarAusenciaSemBanco(funcionario){
  return dialogoEnvio({titulo:'Férias ou aviso de ausência',descricao:'Você não possui banco de horas. O aviso de ausência segue somente para ciência do RH.',botao:'Enviar aviso ao RH',
    corpo:h`<div class="form-grid"><label class="field full">Funcionário<input value="${funcionario.nome}" disabled></label><label class="field">Início da ausência<input type="date" name="inicio"></label><label class="field">Fim da ausência<input type="date" name="fim"></label><label class="field full">Motivo *<input name="motivo" maxlength="300"></label><label class="field full">Observação<textarea name="observacao" maxlength="1000"></textarea></label></div><button type="button" class="btn" data-ferias-sem-banco>Solicitar férias de 15 dias</button>`,
    aoMontar:(dlg,form)=>{dlg.classList.add('rh-solicitacao');dlg.setAttribute('data-rh-visual','');form.querySelector('[data-ferias-sem-banco]').addEventListener('click',()=>{dlg.close();novaSolicitacaoRh('FERIAS').then(r=>{if(r)avisar('Pedido de ferias enviado.');}).catch(e=>avisar(e.message,'erro'));});},
    aoEnviar:(form,opId)=>api('/api/rh/avisos-ausencia',{metodo:'POST',opId,dados:{inicio:form.elements.inicio.value,fim:form.elements.fim.value,motivo:form.elements.motivo.value,observacao:form.elements.observacao.value}}),
  });
}
export function diaSolicitacaoRh(data,d) {
  const semana=new Date(data+'T12:00:00Z').toLocaleDateString('pt-BR',{weekday:'long',timeZone:'UTC'});
  return h`<div class="day-card"><div class="row pedido-dia-topo"><div><strong>${dataBR(data)}</strong> <span class="muted">${semana}</span></div><div class="row"><button type="button" class="btn small primary" data-pedido-acao="todo" data-id="${data}" ${d.oferta.blocos.length?'':'disabled'}>Dia todo</button><button type="button" class="btn small" data-pedido-acao="limpar" data-id="${data}">Limpar</button><button type="button" class="btn small danger" data-pedido-acao="remover" data-id="${data}">Remover data</button></div></div>
    ${!d.oferta.horario_definido ? h`<p class="muted pedido-horario-nota">O RH precisa cadastrar os horários de trabalho deste dia na Planilha de horários.</p>`
      : !d.oferta.blocos.length ? h`<p class="muted">Não há jornada de trabalho prevista nesta data.</p>` : ''}
    <div class="slots">${d.oferta.blocos.map(hora=>h`<button type="button" class="${d.blocos.has(hora)?'on':''}" aria-pressed="${String(d.blocos.has(hora))}" aria-label="${dataBR(data)} ${hora}, 30 minutos de trabalho" data-pedido-acao="bloco" data-id="${data}|${hora}">${hora}</button>`)}</div></div>`;
}
export async function registrarPedido(tentativa,estado) {
  try{
    const r=await api('/api/rh/pedidos',{metodo:'POST',dados:tentativa.dados,opId:tentativa.opId});
    estado.envioIncerto=null;return r;
  }catch(e){
    // Se a resposta se perdeu após a gravação, repete a operação original. A nova reserva
    // não pode bloquear a confirmação do próprio pedido nem gerar um segundo pedido.
    estado.envioIncerto=e.rede?tentativa:null;throw e;
  }
}
function consultaDaSelecao(form,estado) {
  const dados={usuario_id:form.elements.usuario_id.value,tipo:estado.modo==='ferias'?'FERIAS':estado.tipo};
  let problema='';
  if(estado.modo==='ferias'){dados.inicio=form.elements.inicio?.value||'';dados.fim=form.elements.fim?.value||'';}
  else if(estado.dias.size){try{dados.periodos=normalizarPeriodosFolga([...estado.dias].map(([data,d])=>({data,blocos:[...d.blocos]})));}catch(e){problema=e.message;}}
  return {dados,problema};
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
    for(const p of dados.periodos){const oferta=estado.dias.get(p.data).oferta;if(!oferta.horario_definido||p.blocos.some(h=>!oferta.blocos.includes(h)))throw Error(`${dataBR(p.data)}: selecione somente os horários de trabalho cadastrados pelo RH.`);if(p.blocos.length*30>oferta.previsto_minutos)throw Error(`${dataBR(p.data)}: as horas selecionadas excedem a jornada prevista.`);if(tipo==='PROVA'&&p.blocos.length/2>oferta.limite_prova)throw Error(`${dataBR(p.data)}: o dia de prova ultrapassa o limite de horas permitido.`);}
    if(!totalMinutosFolga(dados.periodos))throw Error('Selecione os horários da ausência.');
  }
  return dados;
}
