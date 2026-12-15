import {h,api,numeros,avisar,hojeISO,mesISO,normal,dataBR,enviarArquivo,estado} from '../ui.js';
import {visualRh,cabecalhoRh} from '../rh-visual.js';
import {TIPOS_CREDITO_RH,minutosCredito,quantidadeCredito} from './rh-creditos-modelo.js';
let contexto=null;
export const contextoCreditosRh=c=>{contexto=c;};
const CAMPOS=[['competencia','Competência'],['quantidade','Quantidade'],['categoria','Tipo'],['data','Data da ocorrência'],['motivo','Motivo'],['comprovante','Comprovante']];
export const creditosRh={titulo:'Créditos de horas',menu:'rh-creditos',ver:()=>Boolean(estado.usuario?.adm||estado.usuario?.permissoes.includes('rh')),entidades:['rh'],async montar(el){
  visualRh(el);let mes=contexto?.mes||mesISO(),dados=await api(`/api/rh/gestao/painel?mes=${mes}`),pessoas=dados.pessoas.filter(p=>p.registra_ponto),selecionados=new Set((contexto?.ids||[]).filter(id=>pessoas.some(p=>p.usuario_id===id))),busca='',personal=false,modos={},individuais=new Map(),geral={},enviando=false,tentativa=null;
  const padrao=()=>({competencia:mes,quantidade:'+0h00',categoria:TIPOS_CREDITO_RH[0],data:hojeISO(),motivo:'',comprovante:null});geral=padrao();
  const porPessoa=id=>{if(!individuais.has(id))individuais.set(id,{});return individuais.get(id);};
  const valor=(id,k)=>modos[k]==='individual'&&Object.hasOwn(porPessoa(id),k)?porPessoa(id)[k]:geral[k];
  const controle=(k,v,attrs)=>k==='categoria'?h`<select class="cred30-control" ${attrs}>${TIPOS_CREDITO_RH.map(t=>h`<option ${v===t?'selected':''}>${t}</option>`)}</select>`:k==='motivo'?h`<textarea class="cred30-control" maxlength="1000" ${attrs}>${v||''}</textarea>`:k==='comprovante'?h`<input class="cred30-control" type="file" accept=".pdf,.jpg,.jpeg,.png,.docx" ${attrs}>${v?h`<small>Selecionado: ${v.name}</small>`:''}`:h`<input class="cred30-control" type="${k==='competencia'?'month':k==='data'?'date':'text'}" value="${v||''}" ${attrs} ${k==='quantidade'?'placeholder=+9h48':''}>`;
  const lista=()=>pessoas.filter(p=>!busca||normal(`${p.nome} ${p.matricula} ${p.departamento}`).includes(normal(busca)));
  const desenhar=async()=>{
    const historico=await api(`/api/rh/gestao/creditos?mes=${mes}`);
    el.innerHTML=h`${cabecalhoRh('Créditos de horas','Crédito ou débito em lote, com responsável, justificativa e comprovante.')}<div class="cred30-page">
      <div class="cred30-top"><div><h2>Novo lançamento</h2><p>Use os mesmos dados para todos ou personalize somente onde for necessário.</p></div>${dados.termo_url?h`<a class="btn" href="${dados.termo_url}" target="_blank" rel="noopener">Termo de Horas Extras</a>`:h`<span class="sub">Configure o Termo de Horas Extras em ADM › Regras gerais.</span>`}</div>
      ${contexto?h`<div class="cred30-context"><strong>Visualização Global importada</strong><p>Seleção de funcionários e competência ${mes}. Os saldos calculados não são relançados como crédito, evitando duplicidade.</p><button class="btn small" type="button" data-remover-contexto>Remover importação</button></div>`:''}
      <section class="cred30-panel"><div class="cred30-panel-head"><div><h3>Funcionários</h3><p>Selecione quem receberá o lançamento.</p></div><strong data-contagem-creditos>${selecionados.size} selecionado(s)</strong></div><div class="cred30-tools"><input type="search" data-busca-creditos placeholder="Buscar funcionário" value="${busca}"><button class="btn" data-todos-creditos>Selecionar todos</button><button class="btn" data-limpar-selecao>Limpar</button></div><div class="cred30-list" data-lista-creditos>${lista().map(p=>h`<label class="cred30-emp"><input type="checkbox" data-pessoa-credito="${p.usuario_id}" ${selecionados.has(p.usuario_id)?'checked':''}><strong>${p.nome} — ${p.matricula}</strong><span>${p.departamento||'Sem departamento'}</span><small>${p.email}</small></label>`)}</div></section>
      <section class="cred30-panel"><div class="cred30-panel-head"><div><h3>Dados do lançamento</h3><p>O sinal define crédito ou débito. Ex.: +9h48 ou -1h30.</p></div></div><div class="cred30-body"><div class="cred30-apply"><div class="segmented"><button class="btn ${!personal?'primary':''}" data-modo-credito="geral">Mesmos dados para todos</button><button class="btn ${personal?'primary':''}" data-modo-credito="individual">Personalizar por funcionário</button></div><button class="btn" data-importar-global>Importar da Visualização Global</button></div>
      <div class="cred30-grid">${CAMPOS.map(([k,label])=>h`<label class="cred30-field ${['motivo','comprovante'].includes(k)?'cred30-span2':''}"><span class="cred30-label"><strong>${label}</strong>${personal?h`<select data-modo-campo="${k}"><option value="geral">${k==='comprovante'?'Um para todos':'Todos'}</option><option value="individual" ${modos[k]==='individual'?'selected':''}>Individual</option></select>`:''}</span>${controle(k,geral[k],h`data-geral-credito="${k}"`)}${k==='quantidade'?h`<span><button type="button" class="btn small" data-minuto-credito="-1">−1 min</button><button type="button" class="btn small" data-minuto-credito="1">+1 min</button></span>`:''}</label>`)}</div>
      ${personal&&CAMPOS.some(([k])=>modos[k]==='individual')?h`<div class="cred30-individual"><h3>Dados individuais</h3><div class="cred30-table"><table><thead><tr><th>Funcionário</th>${CAMPOS.filter(([k])=>modos[k]==='individual').map(([,l])=>h`<th>${l}</th>`)}</tr></thead><tbody>${pessoas.filter(p=>selecionados.has(p.usuario_id)).map(p=>h`<tr><td>${p.nome}</td>${CAMPOS.filter(([k])=>modos[k]==='individual').map(([k])=>h`<td>${controle(k,valor(p.usuario_id,k),h`data-individual-credito="${p.usuario_id}|${k}"`)}</td>`)}</tr>`)}</tbody></table></div></div>`:''}
      </div><div class="cred30-footer"><button class="btn" data-reset-creditos>Limpar formulário</button><button class="btn primary" data-enviar-creditos>${tentativa?'Confirmar envio anterior':'Registrar lançamentos'}</button></div><p class="nota" data-credito-msg role="status"></p></section>
      <section class="panel"><div class="panel-body"><h2>Histórico oficial de lançamentos</h2><label>Competência <input type="month" data-mes-historico value="${mes}"></label><div class="cred30-table"><table><thead><tr><th>Funcionário</th><th>Ocorrência</th><th>Quantidade</th><th>Tipo</th><th>Motivo</th><th>Responsável</th><th>Comprovante</th></tr></thead><tbody>${historico.map(c=>h`<tr><td>${c.nome}</td><td>${dataBR(c.data)}</td><td>${quantidadeCredito(c.minutos)}</td><td>${c.categoria}</td><td>${c.motivo}</td><td>${c.responsavel||'—'}</td><td>${c.documento_id?h`<a href="/api/documentos/${c.documento_id}" target="_blank" rel="noopener">Abrir</a>`:'—'}</td></tr>`)}</tbody></table></div></div></section></div>`.toString();
    if(tentativa)for(const c of el.querySelectorAll('input,select,textarea,button:not([data-enviar-creditos])'))c.disabled=true;
  };
  el.addEventListener('change',async ev=>{
    if(tentativa)return;
    const t=ev.target,k=t.dataset.geralCredito,individual=t.dataset.individualCredito;
    if(k)geral[k]=k==='comprovante'?t.files[0]||null:t.value;
    else if(individual){const[id,k]=individual.split('|');porPessoa(Number(id))[k]=k==='comprovante'?t.files[0]||null:t.value;}
    else if(t.dataset.modoCampo){modos[t.dataset.modoCampo]=t.value;await desenhar();}
    else if(t.dataset.pessoaCredito){const id=Number(t.dataset.pessoaCredito);t.checked?selecionados.add(id):selecionados.delete(id);await desenhar();}
    else if(t.hasAttribute('data-mes-historico')){mes=t.value;await desenhar();}
  });
  el.addEventListener('input',ev=>{if(ev.target.hasAttribute('data-busca-creditos')){busca=ev.target.value;for(const l of el.querySelectorAll('[data-pessoa-credito]'))l.closest('label').hidden=!lista().some(p=>p.usuario_id===Number(l.dataset.pessoaCredito));}});
  el.addEventListener('click',async ev=>{
    const b=ev.target.closest('button');if(!b||enviando)return;
    try{
      if(b.hasAttribute('data-todos-creditos')){for(const p of lista())selecionados.add(p.usuario_id);await desenhar();}
      else if(b.hasAttribute('data-limpar-selecao')){selecionados.clear();await desenhar();}
      else if(b.dataset.modoCredito){personal=b.dataset.modoCredito==='individual';if(!personal)modos={};await desenhar();}
      else if(b.dataset.minutoCredito){let n=0;try{n=minutosCredito(geral.quantidade);}catch{}geral.quantidade=quantidadeCredito(n+Number(b.dataset.minutoCredito));await desenhar();}
      else if(b.hasAttribute('data-remover-contexto')){contexto=null;await desenhar();}
      else if(b.hasAttribute('data-importar-global')){location.hash='#/rh-painel';avisar('Selecione os funcionários na Visualização Global e clique em Lançar crédito.');}
      else if(b.hasAttribute('data-reset-creditos')){contexto=null;selecionados.clear();individuais.clear();modos={};geral=padrao();tentativa=null;await desenhar();}
      else if(b.hasAttribute('data-enviar-creditos')){
        if(!tentativa){if(!selecionados.size)throw Error('Selecione ao menos um funcionário.');
          const itens=[...selecionados].map(id=>({usuario_id:id,...Object.fromEntries(CAMPOS.map(([k])=>[k,valor(id,k)]))}));
          for(const i of itens)if(!minutosCredito(i.quantidade)||!i.motivo.trim()||!i.competencia||!i.data)throw Error('Confira quantidade, competência, ocorrência e motivo de todos os selecionados.');
          tentativa={opId:crypto.randomUUID(),itens,arquivos:new Map(),payload:null};
        }
        enviando=true;b.disabled=true;el.querySelector('[data-credito-msg]').textContent='Registrando os lançamentos…';
        try{
          if(!tentativa.payload){const itens=[];
            for(const i of tentativa.itens){let doc=null;if(i.comprovante){if(!tentativa.arquivos.has(i.comprovante))tentativa.arquivos.set(i.comprovante,(await enviarArquivo(i.comprovante,'COMPROVANTE',{creditoRh:true,opId:`${tentativa.opId}-arquivo-${tentativa.itens.findIndex(x=>x.comprovante===i.comprovante)}`})).id);doc=tentativa.arquivos.get(i.comprovante);}const{comprovante,...campos}=i;itens.push({...campos,documento_id:doc});}
            tentativa.payload={itens};
          }
          const r=await api('/api/rh/gestao/creditos',{metodo:'POST',opId:tentativa.opId,dados:tentativa.payload});tentativa=null;avisar(`${r.funcionarios} lançamento(s) registrado(s).`);selecionados.clear();await desenhar();
        }catch(e){if(!e.rede)tentativa=null;await desenhar();el.querySelector('[data-credito-msg]').textContent=e.rede?'Envio não confirmado. Use Confirmar envio anterior para consultar o mesmo lote.':e.message;}
        finally{enviando=false;el.querySelector('[data-enviar-creditos]').disabled=false;}
      }
    }catch(e){el.querySelector('[data-credito-msg]').textContent=e.message;}
  });
  await desenhar();return{recarregar:async()=>{if(!enviando&&!tentativa){dados=await api(`/api/rh/gestao/painel?mes=${mes}`);await desenhar();}}};
}};
