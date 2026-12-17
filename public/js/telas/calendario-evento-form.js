import {api,h,estado,avisar,dialogoEnvio,campoHtml,hojeISO,opcoesPessoas} from '../ui.js';

export async function formEvento(e=null,dataInicial=''){
  const [tipos,pessoas,permissoes]=await Promise.all([api('/api/rh/tipos-evento'),opcoesPessoas(),api('/api/calendario/mudancas')]);
  if(!permissoes.pode_propor){avisar('Só o RH e o Administrador podem criar eventos.','erro');return null;}
  const ativos=tipos.filter(t=>t.ativo||t.id===e?.tipo_id);
  if(!ativos.length){avisar('Cadastre um tipo em ADM › Configurações › Tipos de eventos.','erro');return null;}
  const campos=[
    {nome:'emailSolicitante',rotulo:'Seu e-mail',desabilitado:true,largo:true},
    {nome:'tipo_id',rotulo:'Tipo de evento',tipo:'select',obrigatorio:true,largo:true,opcoes:ativos.map(t=>({valor:t.id,rotulo:`${t.icone} ${t.nome}`}))},
    {tipo:'html',html:h`<p data-tipo-info class="nota" role="status">Escolha o tipo para configurar os campos.</p>`,largo:true},
    {nome:'titulo',rotulo:'Título',obrigatorio:true,max:250,largo:true},
    {nome:'modo_data',rotulo:'Como informar a data?',tipo:'select',vazio:false,opcoes:[{valor:'DIA',rotulo:'Data única'},{valor:'PERIODO',rotulo:'Período completo'}],largo:true},
    {nome:'data',rotulo:'Data única',tipo:'data'},
    {nome:'hora_inicio',rotulo:'Horário de início',tipo:'hora'},
    {nome:'hora_fim',rotulo:'Horário de término',tipo:'hora'},
    {nome:'inicio_periodo',rotulo:'Início do período',tipo:'data'},
    {nome:'termino_periodo',rotulo:'Término do período',tipo:'data'},
    {nome:'retorno',rotulo:'Data de retorno',tipo:'data'},
    {nome:'local',rotulo:'Local ou link da reunião',max:250,largo:true},
    {nome:'usuario_id',rotulo:'Participantes',tipo:'select',vazio:'Todos os funcionários',opcoes:pessoas,largo:true},
    {nome:'descricao',rotulo:'Descrição / observações',tipo:'textarea',max:3000,largo:true},
  ];
  const valores={...(e||{}),emailSolicitante:estado.usuario?.email||'',data:e?.data||dataInicial||hojeISO(),inicio_periodo:e?.data||'',termino_periodo:e?.data_fim||'',modo_data:e?.data_fim>e?.data?'PERIODO':'DIA'};
  const resultado=await dialogoEnvio({
    titulo:e?'Editar evento':'Novo evento',largo:true,
    descricao:`Solicitação de inclusão de evento. Será enviada para aprovação de ${permissoes.aprovador||'outro Administrador'}. Somente depois da aprovação será publicada no calendário.`,
    corpo:h`<div class="campos">${campos.map(c=>campoHtml(c,valores[c.nome]))}</div>`,
    botao:'Enviar solicitação de aprovação',
    aoMontar:(dlg,form)=>{
      dlg.classList.add('cal-evento-dialogo');
      const habilitar=(nome,sim,inicial)=>{
        const campo=form.elements[nome];campo.disabled=!sim;campo.closest('.campo').hidden=!sim;
        if(!sim&&!inicial)campo.value='';
      };
      const atualizar=(inicial=false)=>{
        const t=ativos.find(t=>String(t.id)===form.elements.tipo_id.value);
        if(t?.modo==='FLEXIVEL'&&!form.elements.modo_data.value)form.elements.modo_data.value='DIA';
        const periodo=t?.modo==='PERIODO'||t?.modo==='FLEXIVEL'&&form.elements.modo_data.value==='PERIODO';
        habilitar('modo_data',t?.modo==='FLEXIVEL',inicial);
        habilitar('data',Boolean(t)&&!periodo,inicial);
        for(const c of ['inicio_periodo','termino_periodo'])habilitar(c,Boolean(periodo),inicial);
        for(const c of ['hora_inicio','hora_fim'])habilitar(c,t?.modo==='HORAS'||t?.modo==='FLEXIVEL',inicial);
        habilitar('retorno',Boolean(t?.permite_retorno&&periodo),inicial);
        habilitar('local',Boolean(t?.permite_local&&!t?.feriado),inicial);
        habilitar('usuario_id',Boolean(t&&!t.feriado),inicial);
        form.querySelector('[data-tipo-info]').textContent=t?`${t.descricao||''} ${t.modo==='PERIODO'?'Informe início e término do período.':t.modo==='HORAS'?'Informe a data e os dois horários.':t.modo==='FLEXIVEL'?'Escolha data única ou período completo. Os horários são opcionais.':'Informe a data única.'}${t.abona?' Abona as horas previstas.':''}${t.dobra?' Trabalho no evento vale em dobro.':''}`:'Escolha o tipo para configurar os campos.';
      };
      form.elements.tipo_id.addEventListener('change',()=>atualizar());
      form.elements.modo_data.addEventListener('change',()=>atualizar());
      atualizar(true);
    },
    validar:form=>{
      for(const nome of ['tipo_id','titulo','data','inicio_periodo','termino_periodo']){
        const campo=form.elements[nome];if(!campo.disabled&&!campo.value.trim()){campo.focus();return 'Preencha os campos obrigatórios do tipo escolhido.';}
      }
      return null;
    },
    aoEnviar:async(form,opId)=>{
      const dados=Object.fromEntries(new FormData(form));delete dados.emailSolicitante;delete dados.modo_data;
      return api('/api/calendario/mudancas',{metodo:'POST',opId,dados:e?{entidade:'EVENTO',acao:'ALTERAR',alvo_id:e.id,versao:e.versao,dados}:{entidade:'EVENTO',acao:'CRIAR',dados}});
    },
  });
  if(resultado)avisar(`Pedido enviado. Aguardando aprovação de ${resultado.aprovador_nome||'outro Administrador'}.`);
  return resultado;
}
