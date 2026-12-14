import {h,dataBR} from '../ui.js';

const duracao=m=>`${m<0?'−':''}${Math.floor(Math.abs(m)/60)}h ${String(Math.abs(m)%60).padStart(2,'0')}m`;
export function resumoDireitosRh(dados) {
  if(!dados)return h`<p class="muted">Consultando seus pontos de férias e saldo para folga…</p>`;
  const f=dados.ferias,b=dados.folga;
  return h`<div class="pedido-direitos">
    <section class="pedido-capacidade ${f.pode_hoje?'apto':'inapto'}"><strong>Pode pedir férias hoje? ${f.pode_hoje?'Sim':'Não'}</strong>
      <p>${f.disponiveis} ponto(s) disponível(is) · ${f.dias_disponiveis} dias de férias</p>
      <small>${f.adquiridos} adquirido(s) · ${f.usados} usado(s) · ${f.reservados} reservado(s) em pedidos pendentes.</small>
      <small>${!f.efetivacao ? 'O RH precisa preencher sua data de efetivação.' : h`Efetivação: ${dataBR(f.efetivacao)}. Próximo ponto disponível em ${dataBR(f.proxima_liberacao)}.`}</small></section>
    <section class="pedido-capacidade ${b.pode?'apto':'inapto'}"><strong>Pode pedir folga do banco? ${b.pode?'Sim':'Não'}</strong>
      <p>Até ${duracao(b.maximo_solicitavel_minutos)} em novas folgas</p>
      <small>Saldo considerado: ${duracao(b.saldo_minutos)} · Reservado em pedidos pendentes: ${duracao(b.reservado_minutos)}.</small>
      <small>Saldo livre: ${duracao(b.livre_minutos)}. As datas e os horários também precisam respeitar sua jornada.</small></section></div>`;
}
export function parecerSolicitacaoRh(dados,{consultando=false,erro='',problemaSelecao=''}={}) {
  if(consultando)return h`<p class="note pedido-parecer pendente">Conferindo se você pode enviar este pedido…</p>`;
  if(erro)return h`<div class="note pedido-parecer inapto"><strong>Não foi possível confirmar seus limites.</strong><p>${erro}</p><button type="button" class="btn small" data-pedido-acao="conferir">Consultar novamente</button></div>`;
  if(!dados?.tipo)return h`<p class="muted">Escolha o tipo de folga ou as datas das férias para conferir o pedido.</p>`;
  if(problemaSelecao||!dados.selecao_completa)return h`<p class="note pedido-parecer pendente">${problemaSelecao||'Informe as datas e os horários para conferir este pedido.'}</p>`;
  const ferias=dados.tipo==='FERIAS',b=dados.folga;
  return h`<div class="note pedido-parecer ${dados.pode_solicitar?'apto':'inapto'}"><strong>${ferias?'Pode pedir férias nestas datas?':dados.tipo==='FOLGA'?'Pode pedir todas estas horas de folga?':'Pode solicitar esta ausência?'} ${dados.pode_solicitar?'Sim':'Não'}</strong>
    ${ferias ? h`<p>Em ${dataBR(dados.ferias.referencia)}: ${dados.ferias.disponiveis_na_data} ponto(s) disponível(is). Cada pedido utiliza 1 ponto e corresponde a 15 dias.</p>`
      : dados.tipo==='FOLGA' ? h`<p>Total selecionado: ${duracao(b.solicitado_minutos)} · Saldo livre: ${duracao(b.livre_minutos)}.</p><p>${b.faltam_minutos ? h`Faltam ${duracao(b.faltam_minutos)} para este pedido.` : h`Saldo livre após reservar este pedido: ${duracao(b.restante_minutos)}.`}</p>`
      : h`<p>Este tipo de ausência não desconta saldo do banco. É necessário apresentar comprovante por arquivo ou link.</p>`}
    ${dados.motivos.length ? h`<ul>${dados.motivos.map(m=>h`<li>${m}</li>`)}</ul>` : h`<small>Você pode enviar para análise. O pedido ainda depende das aprovações.</small>`}</div>`;
}
