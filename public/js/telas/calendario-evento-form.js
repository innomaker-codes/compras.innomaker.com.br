import {api,h,estado,avisar,dialogoEnvio,campoHtml} from '../ui.js';

export async function formEvento(e=null,dataInicial=''){
  const [tipos,permissoes]=await Promise.all([api('/api/rh/tipos-evento'),api('/api/calendario/mudancas')]);
  if(!permissoes.pode_propor){avisar('Só o RH e o Administrador podem criar eventos.','erro');return null;}
  const ativos=tipos.filter(t=>t.ativo||t.id===e?.tipo_id);
  if(!ativos.length){avisar('Cadastre um tipo em ADM › Configurações › Tipos de eventos.','erro');return null;}
  const campos=[
    ...(!e?[{nome:'emailSolicitante',rotulo:'Seu e-mail',tipo:'email',obrigatorio:true,largo:true,ajuda:'E-mail do usuário conectado.'}]:[]),
    {nome:'tipo_id',rotulo:'Tipo de evento',tipo:'select',vazio:'Selecione...',obrigatorio:true,largo:true,opcoes:ativos.map(t=>({valor:t.id,rotulo:t.nome}))},
    {tipo:'html',html:h`<div id="tipoInfo" data-tipo-info class="form-text" role="status">Escolha o tipo para configurar os campos.</div>`,largo:true},
    {nome:'titulo',rotulo:'Título',obrigatorio:true,max:250,largo:true},
    {nome:'data',rotulo:'Data única',tipo:'data'},
    {nome:'hora_inicio',rotulo:'Horário de início',tipo:'hora'},
    {nome:'hora_fim',rotulo:'Horário de término',tipo:'hora'},
    {nome:'inicio_periodo',rotulo:'Início do período',tipo:'data'},
    {nome:'termino_periodo',rotulo:'Término do período',tipo:'data'},
    {nome:'retorno',rotulo:'Data de retorno',tipo:'data'},
    {nome:'local',rotulo:'Local ou link da reunião',max:250,largo:true},
    {nome:'descricao',rotulo:'Descrição / observações',tipo:'textarea',max:3000,largo:true},
  ];
  const periodo=ativos.find(t=>t.id===e?.tipo_id)?.modo==='PERIODO'||Boolean(e?.data_fim>e?.data);
  const valores={...(e||{}),emailSolicitante:estado.usuario?.email||'',data:periodo?'':e?.data||dataInicial,
    inicio_periodo:periodo?e.data:'',termino_periodo:periodo?e.data_fim:''};
  const resultado=await dialogoEnvio({
    titulo:e?'Editar evento':'Novo evento',largo:true,
    corpo:h`<main class="evento-formulario"><div class="bloco-destaque">O evento será enviado para aprovação de <strong>${permissoes.aprovador_email||permissoes.aprovador||'outro Administrador'}</strong>. Somente depois da aprovação será publicado no calendário.</div>
      <div class="campos evento-grid">${campos.map(c=>campoHtml(c,valores[c.nome]))}</div><div data-evento-enviar></div></main>`,
    botao:'Enviar solicitação de aprovação',
    aoMontar:(dlg,form)=>{
      dlg.classList.add('cal-evento-dialogo');
      const enviar=dlg.querySelector('button[type="submit"]');
      enviar.id='btnEnviar';enviar.classList.add('btn-enviar');
      form.querySelector('[data-evento-enviar]').append(enviar);
      dlg.querySelector('.dlg-rodape').remove();
      if(form.elements.emailSolicitante){
        form.elements.emailSolicitante.readOnly=true;
        form.elements.emailSolicitante.placeholder='nome@empresa.com';
      }
      form.elements.descricao.rows=3;
      const ids={emailSolicitante:'emailSolicitante',tipo_id:'tipo',titulo:'titulo',data:'data',hora_inicio:'horarioInicio',hora_fim:'horarioTermino',inicio_periodo:'inicioPeriodo',termino_periodo:'terminoPeriodo',retorno:'retorno',local:'local',descricao:'descricao'};
      for(const [nome,id] of Object.entries(ids)){
        const campo=form.elements[nome];if(!campo)continue;
        const label=campo.closest('.campo');campo.id=id;label.htmlFor=id;label.dataset.field=id;
        campo.classList.add(campo.tagName==='SELECT'?'form-select':'form-control');
      }
      const mensagem=form.querySelector('.erro-dlg');mensagem.id='mensagem';mensagem.setAttribute('role','status');
      form.querySelector('main').insertBefore(mensagem,form.querySelector('.evento-grid'));
      const habilitar=(nome,sim,inicial)=>{
        const campo=form.elements[nome];campo.disabled=!sim;campo.closest('.campo').hidden=!sim;
        if(!sim&&!inicial)campo.value='';
      };
      const atualizar=(inicial=false)=>{
        const t=ativos.find(t=>String(t.id)===form.elements.tipo_id.value),flex=t?.modo==='FLEXIVEL',periodo=t?.modo==='PERIODO';
        habilitar('data',Boolean(t)&&!periodo,inicial);
        for(const c of ['inicio_periodo','termino_periodo'])habilitar(c,Boolean(periodo||flex),inicial);
        for(const c of ['hora_inicio','hora_fim'])habilitar(c,Boolean(t?.modo==='HORAS'||flex),inicial);
        habilitar('retorno',Boolean(t?.permite_retorno&&(periodo||flex)),inicial);
        habilitar('local',Boolean(t?.permite_local&&!t?.feriado),inicial);
        // Dia clicado no calendário: vai para a data única ou para o início do período, conforme o tipo.
        if(!e&&dataInicial&&t){
          const campo=form.elements[periodo?'inicio_periodo':'data'];
          if(!campo.disabled&&!campo.value&&!(flex&&form.elements.inicio_periodo.value))campo.value=dataInicial;
        }
        form.elements.data.required=Boolean(t)&&!periodo&&!flex;
        for(const c of ['inicio_periodo','termino_periodo'])form.elements[c].required=Boolean(periodo);
        for(const c of ['hora_inicio','hora_fim'])form.elements[c].required=t?.modo==='HORAS';
        form.querySelector('[data-tipo-info]').textContent=t?`${t.modo==='PERIODO'?'Informe o início e o término do período e, se necessário, o retorno.':t.modo==='HORAS'?'Informe a data única, os horários e, se necessário, o local.':flex?'Use data única ou período completo, nunca os dois.':'Informe a data única.'}${t.descricao?` ${t.descricao}`:''}`:'Escolha o tipo para configurar os campos.';
      };
      form.elements.tipo_id.addEventListener('change',()=>atualizar());
      atualizar(true);
    },
    validar:form=>{
      if(!form.reportValidity())return 'Preencha os campos obrigatórios do tipo escolhido.';
      const valor=nome=>form.elements[nome].disabled?'':form.elements[nome].value;
      const data=valor('data'),inicio=valor('inicio_periodo'),fim=valor('termino_periodo');
      if(data&&(inicio||fim))return 'Preencha data única OU período, nunca os dois.';
      if(!data&&!(inicio&&fim))return 'Preencha a data única ou o período completo.';
      if(fim&&fim<inicio)return 'O término do período precisa ser igual ou depois do início.';
      const hi=valor('hora_inicio'),hf=valor('hora_fim');
      if(Boolean(hi)!==Boolean(hf))return 'Preencha os horários de início e término.';
      if(hi&&hf<=hi)return 'O horário de término precisa ser depois do início.';
      if(valor('retorno')&&valor('retorno')<=(fim||data))return 'O retorno deve ser depois do término do período.';
      return null;
    },
    aoEnviar:async(form,opId)=>{
      const dados=Object.fromEntries(new FormData(form));delete dados.emailSolicitante;
      // Editar um evento individual não amplia seus participantes ao remover o campo da tela.
      if(e?.usuario_id)dados.usuario_id=e.usuario_id;
      return api('/api/calendario/mudancas',{metodo:'POST',opId,dados:e?{entidade:'EVENTO',acao:'ALTERAR',alvo_id:e.id,versao:e.versao,dados}:{entidade:'EVENTO',acao:'CRIAR',dados}});
    },
  });
  if(resultado)avisar(`Pedido enviado. Aguardando aprovação de ${resultado.aprovador_nome||'outro Administrador'}. Acompanhe em Aprovações › Calendário.`);
  return resultado;
}
