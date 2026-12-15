import {h,dialogoEnvio,enviarArquivo} from '../ui.js';
import {DIAS_ESTUDO,gerarGradeEstudo} from './plano-estudo-grade.js';
import {dadosPdfPlano,lerPlanoEstudo} from './plano-estudo-pdf.js';

export function corpoPlanoEstudo({linhas='',horas=20}={}) {
  return h`<div class="estudo-campos">
    <label class="estudo-field estudo-full">Nome do plano<input name="nome_plano" maxlength="80" placeholder="Ex.: Plano de estudo 2026.2"><small>O PDF será guardado como Nome do plano _ Nome completo do funcionário.pdf.</small></label>
    <label class="estudo-field estudo-full">Plano de estudo em PDF<input type="file" name="pdf" accept=".pdf,application/pdf"><small>Até 12 MB. Compatível com planos em tabela (dias nas colunas). PDFs digitalizados exigem lançamento manual abaixo.</small></label>
    <label class="estudo-field">Horas semanais de trabalho<input type="number" name="horas" min="1" max="80" step="0.5" value="${horas}"></label>
    <label class="estudo-field">Início preferido<select name="inicio">${Array.from({length:9},(_,i)=>`${String(7+Math.floor(i/2)).padStart(2,'0')}:${i%2?'30':'00'}`).map(hora=>h`<option value="${hora}" ${hora==='08:00'?'selected':''}>${hora}</option>`)}</select></label>
    <label class="estudo-field">Horário de almoço<select name="almoco">${[11,12,13].map(hora=>h`<option value="${hora}" ${hora===12?'selected':''}>${hora}h</option>`)}</select></label>
    <fieldset class="estudo-field estudo-dias"><legend>Dias disponíveis para trabalhar</legend><div>${DIAS_ESTUDO.map(d=>h`<label><input type="checkbox" name="dias" value="${d.dia}" ${d.dia>0&&d.dia<6?'checked':''}>${d.nome}</label>`)}</div></fieldset>
    <label class="estudo-limpar estudo-full"><input type="checkbox" name="limpar" checked>Limpar a grade atual antes de gerar</label>
    <label class="estudo-field estudo-full">Aulas para conferência ou correção (uma por linha)<textarea name="aulas" maxlength="9000" placeholder="Seg 18:00-20:00&#10;Qua 09:00-11:00">${linhas}</textarea><small>Se preenchido, este campo tem prioridade sobre o PDF. Aulas entre 07h e 21h, em blocos de 30 min.</small></label>
  </div>`;
}

export function adicionarPlanoEstudo({usuarioId,blocos={},plano=[],documento=null,minutosDia=null}) {
  const carga=minutosDia ? Object.values(minutosDia).reduce((s,m)=>s+m,0) : Object.values(blocos).filter(v=>v==='T').length*30;
  return dialogoEnvio({
    titulo:'Adicionar plano de estudo',descricao:'Importe as aulas e distribua o trabalho nos horários livres.',botao:'Gerar grade',
    corpo:corpoPlanoEstudo({linhas:plano.join('\n'),horas:carga>0&&carga<=4800 ? carga/60 : 20}),
    aoMontar:dlg=>{dlg.classList.add('rh-plano-estudo');dlg.setAttribute('data-rh-visual','');},
    aoEnviar:async form=>{
      const arquivo=form.elements.pdf.files[0],texto=form.elements.aulas.value.trim();
      const diasDisponiveis=[...form.querySelectorAll('input[name="dias"]:checked')].map(i=>Number(i.value));
      if(!diasDisponiveis.length)throw Error('Escolha pelo menos um dia disponível para trabalhar.');
      if(minutosDia && !form.elements.limpar.checked)throw Error('Esta versão guarda somente totais diários. Marque a opção de limpar para gerar uma grade por horário.');
      if(!texto&&arquivo)form.closest('dialog').querySelector('button[type="submit"]').textContent='Lendo PDF…';
      const aulas=await lerPlanoEstudo({texto,arquivo});
      const grade=gerarGradeEstudo({aulas,horasSemanais:form.elements.horas.value,inicio:form.elements.inicio.value,almoco:Number(form.elements.almoco.value),diasDisponiveis,limpar:form.elements.limpar.checked,blocosAtuais:blocos});
      let novoDocumento=documento;
      if(arquivo){await dadosPdfPlano(arquivo);const doc=await enviarArquivo(arquivo,'OUTRO',{planoUsuarioId:usuarioId,nomePlano:form.elements.nome_plano.value.trim()});novoDocumento={id:doc.id,nome:doc.nome};}
      return {...grade,documento:novoDocumento};
    },
  });
}
