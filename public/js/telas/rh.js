// RH (docs/rh.md): a Central de RH trazida do "Sistema Innomaker".
//  - RH (só o grupo Grupo_RH): funcionários, salário, jornada, ponto e banco de horas de cada pessoa, pedidos,
//    folha do mês e ajustes. O próprio ponto sempre exige aprovação do gerente/diretor do RH.
//  - Meu RH (cada pessoa): o próprio banco de horas (com "Pedir ajuste do ponto"), os pedidos (férias,
//    folga, atestado, prova) e as horas lançadas nos projetos.
//  - Aprovações › Folgas e férias e Aprovações › Folha do mês.
import {
  api, h, avisar, formulario, confirmar, painel, tabela, acoes, cabecalho, abas, numeros, dataBR, dataHora, moeda, num,
  hojeISO, mesISO, pode, normal, estado,
} from '../ui.js';
import { pedir, clicar, telaHoras } from './engenharia.js';
import { visualRh, cabecalhoRh } from '../rh-visual.js';
import {duracaoBanco,observacaoBanco,tabelaDiasBanco,resumoDiasBanco} from './rh-banco-tabela.js';
import {tabelaCreditosLegados} from './rh-creditos-legados.js';
import {novaSolicitacaoRh} from './solicitacao-rh-dialogo.js';
import {ajustarPonto,avisosPontoHtml,previaPontoHtml} from './ponto-ajuste-dialogo.js';
import {faixasFolga} from './solicitacao-rh-modelo.js';
import {textoPedidoSemId} from './rh-pedido-texto.js';
import {
  verFicha, editarFicha, imprimirCrachas, exportarResumo, exportarFichas, relatorioMensal, fotoOuIniciais, baixarCsv, opcoesEstrutura, MOTIVO_DESLIGAMENTO,
} from './rh-central.js';

const VINCULO = { CLT: 'CLT', ESTAGIO: 'Estágio', PJ: 'PJ', BOLSISTA: 'Bolsista' };
const TIPO = { FERIAS: 'Férias', FOLGA: 'Folga do banco', ATESTADO: 'Atestado', PROVA: 'Dia de prova' };
const ESTADO = {
  PENDENTE_RH: ['Com o RH', 'off'], PENDENTE_GESTOR: ['Com o Gestor', 'off'], PENDENTE_DIRETOR: ['Com o Diretor', 'off'],
  APROVADO: ['Aprovado', ''], RECUSADO: ['Recusado', 'vermelho'], CANCELADO: ['Cancelado', 'off'],
};
const hm = (min) => {
  if (min == null) return '—';
  const a = Math.abs(Math.round(min));
  return `${min < 0 ? '−' : min > 0 ? '+' : ''}${Math.floor(a / 60)}h${String(a % 60).padStart(2, '0')}`;
};
const seloEstado = (e) => h`<span class="selo ${ESTADO[e][1]}">${ESTADO[e][0]}</span>`;
// Salário bruto e, com mais de uma fonte, o valor de cada uma.
const salarioComFontes = (x) => h`${moeda(x.salario)}${x.partes?.length > 1 ? h`<span class="sub">${x.partes.map((p) => `${p.fonte}: ${moeda(p.valor)}`).join(' · ')}</span>` : ''}`;
const periodo = (p) => p.periodos?.length ? p.periodos.map(d=>`${dataBR(d.data)} · ${faixasFolga(d.blocos)} (${num(d.blocos.length/2)} h)`).join('; ') : `${dataBR(p.inicio)}${p.fim !== p.inicio ? ` a ${dataBR(p.fim)}` : ''}${p.horas ? ` · ${num(p.horas)} h` : ''}`;
const mesBR = (m) => m.split('-').reverse().join('/');

// ---------------- Banco de horas (o da pessoa ou, para o RH, o de qualquer funcionário) ----------------

// Mostra somente impedimentos reais da integração; o texto informativo foi retirado da tela.
function avisoPonto(d) {
  if (!d.ponto.ligado) return h`<p class="nota alerta">A ligação com o PontoFácil ainda não foi configurada no servidor. Enquanto isso, o banco de horas fica sem batidas.</p>`;
  if (!d.ponto.vinculado) {
    return h`<p class="nota alerta">${d.papeis.pede_ajuste || !d.papeis.altera ? 'Seu cadastro ainda não está ligado' : 'Este funcionário ainda não está ligado'} a uma pessoa do PontoFácil. ${d.papeis.altera ? 'Ligue em Funcionários › Editar ficha.' : 'Peça ao RH para ligar.'}</p>`;
  }
  return d.ponto.erro ? h`<p class="nota alerta">A atualização das batidas falhou: ${d.ponto.erro}</p>` : '';
}

async function telaBanco(el, { usuarioId = null, pessoas = null, cabecalhoProprio = false } = {}) {
  visualRh(el);
  let mes = mesISO();
  let modo = 'semanal';
  let referencia = hojeISO();
  let busca = '';
  const abertos = new Set([hojeISO()]);
  const somar = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  let d;
  const carregar = async () => {
    const seg = somar(referencia, -((new Date(`${referencia}T00:00:00Z`).getUTCDay() + 6) % 7));
    const intervalo = modo === 'semanal' ? `&de=${seg}&ate=${somar(seg, 6)}` : modo === 'todos' ? '&todos=1' : '';
    d = await api(`/api/rh/banco?mes=${mes}${intervalo}${usuarioId ? `&usuario_id=${usuarioId}` : ''}`);
    if(d.sem_banco){el.innerHTML=h`${cabecalhoRh('Banco de Horas','Este funcionário não registra ponto e não possui banco de horas.')}<section class="panel"><div class="panel-body"><h2>${d.funcionario.nome}</h2><p>As férias seguem a aquisição normal: 1 ponto por ano completo desde a efetivação, equivalente a 15 dias.</p><a class="btn" href="#/minhas?tipo=ferias">Férias e avisos de ausência</a>${d.papeis.altera?h`<a class="btn" href="#/rh-painel">Voltar ao painel do RH</a>`:''}</div></section>`.toString();return;}
    const altera = d.papeis.altera;
    const pede = d.papeis.registra_ponto ?? d.papeis.pede_ajuste;
    const resumo=resumoDiasBanco(d.dias,hojeISO(),d.inicio_banco);
    const linhas = d.dias.filter(x=>x.data <= hojeISO()).filter((x) => !busca || normal(`${dataBR(x.data)} ${observacaoBanco(x,hojeISO())} ${x.marcacoes.map((m) => `${m.hora} ${m.nota || ''}`).join(' ')}`).includes(normal(busca)));
    const pessoasDisponiveis = pessoas || [{usuario_id:d.funcionario.usuario_id,nome:d.funcionario.nome}];
    const acoesTopo = h`<button type="button" class="btn" data-acao="csvBanco">Exportar registros (CSV)</button>
      ${altera ? h`<button type="button" class="btn" data-acao="ajuste">Ajuste no banco</button><button type="button" class="btn" data-acao="sincronizarBanco">Atualizar batidas</button>` : ''}
      ${altera ? h`<button type="button" class="btn" data-acao="relatorioBanco">Relatório mensal</button>` : ''}
      ${pede ? h`<button type="button" class="btn primary" data-acao="pedirAjuste"><span aria-hidden="true">＋</span> Incluir batida</button>` : ''}`;
    el.innerHTML = h`${cabecalhoProprio ? cabecalhoRh('Banco de Horas','Saldo, jornada registrada, abonos e pedidos de ajuste.',acoesTopo) : acoesTopo ? h`<div class="acoes bank-actions">${acoesTopo}</div>` : ''}
      <section class="panel bank-panel"><div class="filtros bank-filters">
        <label class="bank-person">Funcionário<select data-pessoa-banco>${pessoasDisponiveis.map(p=>h`<option value="${p.usuario_id}" ${String(p.usuario_id) === String(d.funcionario.usuario_id) ? 'selected' : ''}>${p.nome}</option>`)}</select></label>
        <div class="field">Período<div class="segmentos"><div role="group" aria-label="Período">${[['semanal', 'Semanal'], ['mensal', 'Mensal'], ['todos', 'Todos']].map(([v, r]) => h`<button type="button" class="segmento" data-acao="periodoBanco" data-id="${v}" aria-pressed="${String(modo === v)}">${r}</button>`)}</div></div></div>
        <label class="bank-search">Pesquisar<input type="search" data-busca-banco value="${busca}" placeholder="Data, abono ou observação"></label>
      </div><div class="bank-overview">
      <div class="bank-summary"><div class="big"><small>Saldo atual — ${d.funcionario.nome}</small><strong class="${d.saldo < 0 ? 'neg' : 'pos'}">${duracaoBanco(d.saldo)}</strong></div>
        ${[['Variação no período', duracaoBanco(d.periodo.saldo)], ['Previsto', duracaoBanco(resumo.previsto)], ['Trabalhado', duracaoBanco(resumo.trabalhado)], ['Abono automático', duracaoBanco(resumo.abono)]].map(([r, v]) => h`<div><small>${r}</small><strong>${v}</strong></div>`)}</div>
      <p class="bank-meta">${d.saldo_planilha_min != null ? `Saldo da planilha antiga até ${dataBR(somar(d.virada, -1))}: ${duracaoBanco(d.saldo_planilha_min)}` : `Crédito inicial: ${duracaoBanco(d.credito_inicial_min || 0)}`} · ${d.inicio_banco ? `Apuração desde ${dataBR(d.inicio_banco)}` : 'Aguardando a primeira batida para iniciar a apuração'} · Saldo calculado automaticamente</p>
      ${avisoPonto(d)}
      ${d.creditos_lista.length ? h`<p class="sub">Créditos e débitos no período: ${d.creditos_lista.map((c) => `${dataBR(c.data)} ${duracaoBanco(Math.round(Number(c.horas)*60),true)} (${c.motivo || c.tipo})`).join(' · ')}</p>` : ''}
      ${d.historico_lista?.length ? h`<details class="sub"><summary>Lançamentos antes de ${dataBR(d.virada)}, já no saldo da planilha (${d.historico_lista.length})</summary><ul class="lista-simples">${d.historico_lista.map((c) => h`<li>${dataBR(c.data)} ${duracaoBanco(c.minutos, true)} · ${c.motivo || '—'}</li>`)}</ul></details>` : ''}
      <details data-creditos-legados><summary>Créditos da planilha antiga — histórico para conferência</summary><div data-corpo-legado></div></details>
      </div><div class="bank-period-nav">
        ${modo !== 'todos' ? h`<button type="button" class="btn btn-pequeno" data-acao="navegarBanco" data-id="-1" aria-label="${modo === 'semanal' ? 'Semana anterior' : 'Mês anterior'}">‹</button>` : ''}
        ${modo === 'mensal' ? h`<label><span class="sr-only">Mês</span><input type="month" data-mes value="${mes}"></label>` : modo === 'semanal' ? h`<strong>${dataBR(seg)} a ${dataBR(somar(seg,6))}</strong><label class="bank-pick-date"><span class="sr-only">Ir para a semana de</span><input aria-label="Ir para a semana de" type="date" data-referencia value="${referencia}"></label>` : h`<strong>Todo o histórico</strong>`}
        ${modo !== 'todos' ? h`<button type="button" class="btn btn-pequeno" data-acao="navegarBanco" data-id="1" aria-label="${modo === 'semanal' ? 'Próxima semana' : 'Próximo mês'}">›</button>` : ''}
      </div>${tabelaDiasBanco(linhas,{hoje:hojeISO(),abertos,pede,direto:d.papeis.registra_direto,modo})}</section>
`.toString();
    el.querySelector('[data-pessoa-banco]').addEventListener('change', async ev=>{ usuarioId=ev.target.value;abertos.clear();abertos.add(hojeISO());await carregar(); });
    el.querySelector('[data-mes]')?.addEventListener('change', async (ev) => { if (ev.target.value) { mes = ev.target.value; referencia=`${mes}-01`; await carregar(); } });
    el.querySelector('[data-referencia]')?.addEventListener('change', async (ev) => { if (ev.target.value) { referencia = ev.target.value; mes=referencia.slice(0,7); await carregar(); } });
    el.querySelector('[data-busca-banco]').addEventListener('change', async (ev) => { busca = ev.target.value; await carregar(); });
    const historicoAntigo=el.querySelector('[data-creditos-legados]');
    historicoAntigo?.addEventListener('toggle',async()=>{
      if(!historicoAntigo.open||historicoAntigo.dataset.carregado)return;
      const corpo=historicoAntigo.querySelector('[data-corpo-legado]');
      try{const lista=await api(`/api/rh/banco/creditos-legados${usuarioId?`?usuario_id=${usuarioId}`:''}`);corpo.innerHTML=tabelaCreditosLegados(lista).toString();historicoAntigo.dataset.carregado='1';}
      catch(e){corpo.textContent=e.message;}
    });
  };
  clicar(el, {
    expandirDia: (data, botao) => {
      const aberto = !abertos.has(data);
      if (aberto) abertos.add(data); else abertos.delete(data);
      botao.setAttribute('aria-expanded',String(aberto));
      el.querySelector(`#batidas-${data}`).hidden = !aberto;
    },
    navegarBanco: async passo => {
      if (modo === 'semanal') { referencia=somar(referencia,Number(passo)*7);mes=referencia.slice(0,7); }
      else { const [a,m]=mes.split('-').map(Number);mes=new Date(Date.UTC(a,m-1+Number(passo),1)).toISOString().slice(0,7);referencia=`${mes}-01`; }
      await carregar();
    },
    relatorioBanco: () => relatorioMensal(),
    sincronizarBanco: async () => { const r=await api('/api/rh/ponto/sincronizar',{metodo:'POST',dados:{}});if(!r.ligado)throw Error('Configure a integração com o PontoFácil antes de atualizar as batidas.');avisar(`PontoFácil atualizado: ${r.batidas} batidas.`);await carregar(); },
    periodoBanco: async (v) => { if (['semanal', 'mensal', 'todos'].includes(v)) { modo = v; await carregar(); } },
    csvBanco: () => baixarCsv(`banco-${d.funcionario.usuario_id}-${mes}.csv`, [['Data', 'Previsto (min)', 'Trabalhado (min)', 'Abono (min)', 'Saldo (min)', 'Marcações'], ...d.dias.map((x) => [dataBR(x.data), x.previsto, x.trabalhado, x.abono, x.saldo, x.marcacoes.map((m) => `${m.tipo} ${m.hora}`).join(' / ')])]),
    // Batida que faltou, errada ou a mais: a pessoa pede, o RH aprova e o sistema grava no PontoFácil.
    pedirAjuste: async (alvo) => {
      try {
        const resultado=await pedir(ajustarPonto,{banco:d,alvo});
        avisar(resultado.sem_aprovador?'Pedido pendente: configure o gerente ou diretor do RH.':resultado.estado==='APLICADO'?'Conjunto registrado no PontoFacil.':'Pedido enviado ao gerente ou diretor do RH.');
      } finally { await carregar(); }
    },
    ...acoesAjustes(() => carregar()),
    ajuste: async () => {
      await pedir(formulario, {
        titulo: 'Ajuste no banco de horas', descricao: 'Crédito (positivo) ou débito (negativo), com o motivo. Fica no histórico.',
        campos: [
          { nome: 'data', rotulo: 'Data', tipo: 'data', obrigatorio: true },
          { nome: 'horas', rotulo: 'Horas (ex.: 2 ou -1,5)', tipo: 'decimal', obrigatorio: true },
          { nome: 'motivo', rotulo: 'Motivo', obrigatorio: true, largo: true, max: 300 },
        ],
        valores: { data: hojeISO() },
        aoEnviar: (dados, opId) => api('/api/rh/creditos', { metodo: 'POST', dados: { ...dados, usuario_id: d.funcionario.usuario_id }, opId }),
      });
      avisar('Ajuste lançado.');
      await carregar();
    },
  });
  await carregar();
  return { recarregar: carregar };
}

// ---------------- Ajustes de ponto ----------------

const ACAO_AJUSTE = { INCLUIR: 'Incluir batida', ALTERAR: 'Corrigir batida', EXCLUIR: 'Apagar batida' };
const ESTADO_AJUSTE = { PENDENTE: ['Com o RH', 'off'], APLICADO: ['Gravado no PontoFácil', ''], RECUSADO: ['Recusado', 'vermelho'], CANCELADO: ['Cancelado', 'off'] };
const batidaTxt = (b) => (b?.hora ? `${b.tipo === 'ENTRADA' ? 'entrada' : 'saída'} ${b.hora}` : '');
const descricaoAjuste=a=>h`${(a.itens?.length?a.itens:[a]).map(i=>h`<div>${ACAO_AJUSTE[i.acao]}: ${i.acao==='EXCLUIR'?batidaTxt(i.antes):i.acao==='ALTERAR'?`${batidaTxt(i.antes)} → ${batidaTxt(i)}`:batidaTxt(i)}</div>`)}${avisosPontoHtml(a.avisos||[])}`;

function tabelaAjustes(lista, { mostraPessoa = false } = {}) {
  return tabela({
    linhas: lista,
    vazio: 'Nenhum pedido de ajuste.',
    colunas: [
      mostraPessoa && { titulo: 'Pessoa', ordem: (a) => a.pessoa, valor: (a) => h`<strong>${a.pessoa}</strong>` },
      { titulo: 'Dia', ordem: (a) => a.data, valor: (a) => dataBR(a.data) },
      { titulo: 'Pedido', valor: descricaoAjuste },
      { titulo: 'Integração', valor: a=>a.erro_integracao||'—' },
      { titulo: 'Motivo', valor: (a) => h`${a.motivo}${a.documento_id ? h`<span class="sub"><a href="/api/documentos/${a.documento_id}" target="_blank" rel="noopener">Comprovante</a></span>` : ''}` },
      { titulo: 'Situação', valor: (a) => h`<span class="selo ${ESTADO_AJUSTE[a.estado][1]}">${ESTADO_AJUSTE[a.estado][0]}</span>${a.decidido_por_nome ? h`<span class="sub">${a.decidido_por_nome} · ${dataHora(a.decidido_em)}</span>` : ''}${a.motivo_recusa ? h`<span class="sub">${a.motivo_recusa}</span>` : ''}` },
      { titulo: '', valor: (a) => acoes([
        a.conferir_integracao&&(a.decide||(pode('rh')&&a.usuario_id!==estado.usuario.id))&&{acao:'restaurarAjuste',id:a.id,rotulo:'Restaurar conjunto'},
        a.decide && !a.conferir_integracao && { acao: 'aprovarAjuste', id: `${a.id}:${a.versao}`, rotulo: 'Aprovar e gravar', principal: true },
        a.decide && !a.conferir_integracao && { acao: 'recusarAjuste', id: `${a.id}:${a.versao}`, rotulo: 'Recusar' },
      ], [a.pode_cancelar && { acao: 'cancelarAjuste', id: a.id, rotulo: 'Cancelar pedido', perigo: true }]) },
    ].filter(Boolean),
  });
}

const acoesAjustes = (recarregar) => ({
  restaurarAjuste:async(aid)=>{
    await pedir(confirmar,{titulo:'Restaurar o conjunto no PontoFácil?',descricao:'Desfaz as alterações parciais deste pedido e confere as batidas originais. Depois, cancele o pedido e envie novamente se necessário.',botao:'Restaurar conjunto',
      aoEnviar:(_m,opId)=>api(`/api/rh/ajustes-ponto/${aid}/restaurar`,{metodo:'POST',opId,dados:{}})});
    await recarregar();avisar('Conjunto restaurado. Confira as batidas antes de reenviar.');
  },
  aprovarAjuste: async (alvo) => {
    const [aid, versao] = alvo.split(':');
    const previa=await api(`/api/rh/ajustes-ponto/${aid}/conferir`);
    await pedir(formulario, { titulo: 'Aprovar o conjunto de batidas?', descricao: 'Confira o antes e o depois. Todas as alterações serão aprovadas juntas.', botao: 'Aprovar e gravar',
      campos:[{tipo:'html',html:h`${previaPontoHtml(previa.dias)}${avisosPontoHtml(previa.avisos)}`},...(previa.avisos.length?[{nome:'confirmar',tipo:'checkbox',rotulo:'Conferi os avisos e a justificativa.'}]:[])],
      aoEnviar: (dados, opId) => {if(!previa.pode_enviar)throw Error('O pedido está incompleto. Recuse e peça a correção do conjunto.');if(previa.avisos.length&&!dados.confirmar)throw Error('Confirme a conferência dos avisos.');return api(`/api/rh/ajustes-ponto/${aid}/decidir`, { metodo: 'POST', dados: { aprovar: true, versao: Number(versao),confirmar_avisos:true,conferencia:previa.conferencia }, opId });} });
    avisar('Ajuste aprovado e gravado no PontoFácil.');
    await recarregar();
  },
  recusarAjuste: async (alvo) => {
    const [aid, versao] = alvo.split(':');
    await pedir(formulario, { titulo: 'Recusar o ajuste', descricao: 'Nada muda no PontoFácil. A pessoa recebe o motivo.', campos: [{ nome: 'motivo', rotulo: 'Motivo', obrigatorio: true, largo: true, max: 500 }], botao: 'Recusar', perigo: true,
      aoEnviar: (dados, opId) => api(`/api/rh/ajustes-ponto/${aid}/decidir`, { metodo: 'POST', dados: { aprovar: false, motivo: dados.motivo, versao: Number(versao) }, opId }) });
    avisar('Ajuste recusado.');
    await recarregar();
  },
  cancelarAjuste: async (aid) => {
    await pedir(confirmar, { titulo: 'Cancelar o pedido de ajuste?', botao: 'Cancelar pedido', perigo: true,
      aoEnviar: (_m, opId) => api(`/api/rh/ajustes-ponto/${aid}/cancelar`, { metodo: 'POST', dados: {}, opId }) });
    avisar('Pedido de ajuste cancelado.');
    await recarregar();
  },
});

// ---------------- Pedidos ----------------

export function tabelaPedidos(lista, { mostraPessoa = false,mostraDepartamento=false, decide = false } = {}) {
  lista = lista.map(p => ({...p, motivo:textoPedidoSemId(p.motivo), observacao:textoPedidoSemId(p.observacao), historico:(p.historico || []).map(x=>({...x,acao:textoPedidoSemId(x.acao),motivo:textoPedidoSemId(x.motivo)}))}));
  return tabela({
    linhas: lista,
    vazio: 'Nenhum pedido.',
    colunas: [
      mostraPessoa && { titulo: 'Pessoa', ordem: (p) => p.pessoa, valor: (p) => h`<strong>${p.pessoa}</strong>` },
      mostraDepartamento&&{titulo:'Departamento',valor:p=>h`${p.departamento||'Não definido'}<span class="sub">${p.matricula||''}${p.setor?` · ${p.setor}`:''}</span>`},
      { titulo: 'Pedido', valor: (p) => h`${p.tipo_legado || TIPO[p.tipo]}<span class="sub">${periodo(p)}</span>` },
      { titulo: 'Situação', valor: (p) => h`${seloEstado(p.estado)}${p.estado === 'PENDENTE_GESTOR' && p.gestor_nome ? h`<span class="sub">${p.gestor_nome}</span>` : ''}${p.estado === 'PENDENTE_DIRETOR' ? h`<span class="sub">${p.diretor_nome || (p.tipo==='FERIAS'?'Não configurado':'ADM')}</span>` : ''}${p.carta_em ? h`<span class="sub">Carta enviada por e-mail</span>` : ''}` },
      { titulo: 'Motivo e observação', valor: (p) => h`${p.motivo || '—'}${p.observacao ? h`<span class="sub">${p.observacao}</span>` : ''}${p.documento_id ? h`<span class="sub"><a href="/api/documentos/${p.documento_id}" target="_blank" rel="noopener">Comprovante</a></span>` : ''}${/^https?:\/\/\S+$/i.test(p.comprovante_url || '') ? h`<span class="sub"><a href="${p.comprovante_url}" target="_blank" rel="noopener noreferrer">Link do comprovante</a></span>` : ''}` },
      { titulo: 'Histórico', valor: p=>h`<details><summary>Ver etapas (${p.historico?.length||0})</summary><ol>${(p.historico||[]).map(x=>h`<li>${x.acao}<span class="sub">${x.quem} · ${dataHora(x.quando)}${x.motivo?` · ${x.motivo}`:''}</span></li>`)}</ol></details>${p.estado==='PENDENTE_GESTOR'&&!p.gestor_id?h`<span class="sub">Configure o gerente do departamento e atualize os responsáveis.</span>`:''}${p.estado==='PENDENTE_DIRETOR'&&!p.diretor_id?h`<span class="sub">Configure o diretor do departamento e atualize os responsáveis.</span>`:''}${p.calendario_em?h`<span class="sub">${p.estado==='CANCELADO'?'Retirado do calendário':'Publicado no calendário'}</span>`:''}` },
      { titulo: '', valor: (p) => acoes([
        decide && p.pode_decidir!==false&&{ acao: 'aprovarPedido', id: `${p.id}:${p.versao}`, rotulo: 'Aprovar', principal: true },
        decide && p.pode_decidir!==false&&{ acao: 'recusarPedido', id: `${p.id}:${p.versao}`, rotulo: 'Recusar' },
        p.pode_atualizar_responsaveis&&{acao:'atualizarResponsaveisPedido',id:`${p.id}:${p.versao}`,rotulo:'Atualizar responsáveis'},
      ], [p.pode_cancelar && { acao: 'cancelarPedido', id: `${p.id}:${p.estado}`, rotulo: 'Cancelar pedido', perigo: true }]) },
    ].filter(Boolean),
  });
}

export const acoesPedidos = (recarregar) => ({
  atualizarResponsaveisPedido:async alvo=>{const[id,versao]=alvo.split(':');const r=await api(`/api/rh/pedidos/${id}/responsaveis`,{metodo:'POST',dados:{versao:Number(versao)}});avisar(r.estado==='APROVADO'?'Etapas próprias dispensadas; pedido aprovado.':'Responsáveis atualizados conforme o departamento.');await recarregar();},
  aprovarPedido: async (alvo) => {
    const [pid, versao] = alvo.split(':');
    const r = await api(`/api/rh/pedidos/${pid}/decidir`, { metodo: 'POST', dados: { aprovar: true, versao: Number(versao) } });
    avisar(r.estado === 'APROVADO' ? 'Pedido aprovado.' : 'Aprovado; seguiu para o próximo passo.');
    await recarregar();
  },
  recusarPedido: async (alvo) => {
    const [pid, versao] = alvo.split(':');
    await pedir(formulario, { titulo: 'Recusar o pedido', descricao: 'A pessoa recebe o motivo.', campos: [{ nome: 'motivo', rotulo: 'Motivo', obrigatorio: true, largo: true, max: 500 }], botao: 'Recusar', perigo: true,
      aoEnviar: (dados, opId) => api(`/api/rh/pedidos/${pid}/decidir`, { metodo: 'POST', dados: { aprovar: false, motivo: dados.motivo, versao: Number(versao) }, opId }) });
    avisar('Pedido recusado.');
    await recarregar();
  },
  cancelarPedido: async (alvo) => {
    const [pid, estadoAtual] = alvo.split(':');
    const aprovado = estadoAtual === 'APROVADO';
    await pedir(confirmar, { titulo: 'Cancelar o pedido?', descricao: aprovado ? 'O pedido já foi aprovado. Se for folga, as horas voltam ao banco.' : '', botao: 'Cancelar pedido', perigo: true, motivo: aprovado ? 'Motivo' : false,
      aoEnviar: (motivo, opId) => api(`/api/rh/pedidos/${pid}/cancelar`, { metodo: 'POST', dados: { motivo: motivo || '' }, opId }) });
    avisar('Pedido cancelado.');
    await recarregar();
  },
});

// ---------------- Meu RH ----------------

// Banco de Horas (antes "Meu RH"; nome mudado em 09/12/2026): o banco de horas da pessoa e as horas nos
// projetos. Os pedidos (férias, folga, atestado, prova) ficam em Solicitações › Férias e folgas.
export const meuRh = {
  titulo: 'Banco de Horas',
  entidades: ['rh', 'rh_pedido', 'eng_horas'],
  async montar(el, params) {
    visualRh(el);
    if (params.get('aba') === 'pedidos') { location.replace('#/minhas?tipo=ferias'); return undefined; }
    let aba = params.get('aba') || 'banco';
    const tarefa = params.get('tarefa');
    let filho = null;
    const eu = await api('/api/rh/eu');
    const desenhar = async () => {
      const f = eu.funcionario;
      el.innerHTML = h`${cabecalhoRh('Banco de Horas', 'Saldo, jornada registrada, abonos e pedidos de ajuste.')}
        ${abas([['banco', 'Banco de horas'], ['horas', 'Horas nos projetos']], aba)}<div data-aba></div>`.toString();
      const alvo = el.querySelector('[data-aba]');
      if (aba === 'horas') { filho = await telaHoras(alvo, { tarefaInicial: tarefa }); return; }
      if (!f) {
        alvo.innerHTML = h`<div class="bloco vazio-grande"><strong>Você ainda não tem cadastro no RH.</strong><p>Peça ao RH para cadastrar você como funcionário. Enquanto isso, você já pode lançar horas nos projetos.</p></div>`.toString();
        filho = null;
        return;
      }
      if (aba === 'banco') filho = await telaBanco(alvo);
    };
    clicar(el, { aba: async (a) => { if (a !== aba) { aba = a; await desenhar(); } } });
    await desenhar();
    return { recarregar: () => filho?.recarregar?.() };
  },
};

// A mesma janela permite solicitar folga, atestado, prova ou férias.
export async function solicitarFeriasFolga(tipo = '') {
  const ok = await novaSolicitacaoRh(tipo);
  if (!ok) return false;
  avisar('Pedido enviado. Você recebe um aviso a cada decisão.');
  return true;
}

// Solicitações › Férias e folgas: os pedidos da pessoa ao RH, com o saldo do banco.
export async function feriasEFolgas(el) {
  visualRh(el);
  const filtro = { data: '', tipo: '', pessoa: '' };
  const carregar = async () => {
    const [lista,propriaPessoa] = await Promise.all([api(`/api/rh/pedidos?escopo=${pode('rh')?'todos':'meus'}`),api('/api/rh/pedidos/pessoas')]);
    const pessoas=[...new Map([...propriaPessoa,...lista.map(p=>({usuario_id:p.usuario_id,nome:p.pessoa}))].map(p=>[p.usuario_id,p])).values()].sort((a,b)=>a.nome.localeCompare(b.nome,'pt-BR'));
    const eu = await api('/api/rh/eu');
    const livre = eu.saldo;
    const linhas = lista.filter(p => (!filtro.pessoa || String(p.usuario_id) === filtro.pessoa) && (!filtro.tipo || p.tipo === filtro.tipo) && (!filtro.data || (p.periodos?.length ? p.periodos.some(d=>d.data===filtro.data) : p.inicio <= filtro.data && p.fim >= filtro.data)));
    el.innerHTML = h`${cabecalhoRh('Folga e Férias', 'Solicitações de folga e férias e o acompanhamento de cada pedido.', h`
        <button class="btn primary" data-acao="novo">Nova solicitação</button>`)}
      ${numeros([['Solicitações registradas', String(lista.length), 'Folgas e férias'], ['Aguardando análise', String(lista.filter(p => p.estado.startsWith('PENDENTE')).length), 'Pedidos pendentes'], ['Aprovadas', String(lista.filter(p => p.estado === 'APROVADO').length), 'Pedidos concluídos']])}
      <div class="panel"><div class="panel-head"><div class="controls"><label class="field">Funcionário<select data-filtro-pedido="pessoa"><option value="">Todos</option>${pessoas.map(p=>h`<option value="${p.usuario_id}" ${filtro.pessoa===String(p.usuario_id)?'selected':''}>${p.nome}</option>`)}</select></label><label class="field">Data<input type="date" data-filtro-pedido="data" value="${filtro.data}"></label><label class="field">Tipo<select data-filtro-pedido="tipo"><option value="">Todos os tipos</option>${Object.entries(TIPO).map(([v,r]) => h`<option value="${v}" ${filtro.tipo === v ? 'selected' : ''}>${r}</option>`)}</select></label><button class="btn" data-acao="limparPedidos">Limpar filtros</button></div><span class="sub">${linhas.length} registro(s) · Seu saldo do banco: <strong>${hm(livre)}</strong></span></div>${tabelaPedidos(linhas,{mostraPessoa:pode('rh')})}</div>
      <p class="nota">Férias: cada ano completo desde a efetivação gera 1 ponto, equivalente a um pedido de 15 dias. Pedidos pendentes reservam o ponto; recusados ou cancelados o liberam. ${eu.pontos_ferias?.efetivacao ? `Disponíveis hoje: ${eu.pontos_ferias.disponiveis} ponto(s); reservados: ${eu.pontos_ferias.reservados}.` : 'O RH precisa preencher sua data de efetivação.'} RH, Gestor e Diretor aprovam. Folga: RH e Gestor, com desconto do banco na aprovação. Atestado: o RH confere. Dia de prova: o Gestor aprova (até ${num(eu.limite_prova)} h).</p>
      `.toString();
  };
  el.addEventListener('change', async ev => { const campo = ev.target.dataset.filtroPedido; if (campo && Object.hasOwn(filtro, campo)) { filtro[campo] = ev.target.value; await carregar(); } });
  clicar(el, {
    limparPedidos: async () => { filtro.data = ''; filtro.tipo = ''; filtro.pessoa = ''; await carregar(); },
    novo: async (tipo) => {
      if (await solicitarFeriasFolga(tipo)) await carregar();
    },
    ...acoesPedidos(() => carregar()),
  });
  await carregar();
  return { recarregar: carregar };
}

// Solicitações › Ajustes de ponto (15/12/2026): os pedidos de ajuste do ponto da pessoa, que saíram do Banco de Horas.
export async function meusAjustesPonto(el) {
  visualRh(el);
  const carregar = async () => {
    const lista = await api('/api/rh/ajustes-ponto?escopo=meus');
    el.innerHTML = h`${cabecalhoRh('Ajustes de ponto', 'Seus pedidos de ajuste do ponto e a situação de cada um.')}${tabelaAjustes(lista, { mostraPessoa: lista.some((a) => a.usuario_id !== estado.usuario.id) })}`.toString();
  };
  clicar(el, acoesAjustes(() => carregar()));
  await carregar();
  return { recarregar: carregar };
}

// ---------------- RH (grupo Grupo_RH) ----------------

export const rh = {
  titulo: 'Funcionários',
  entidades: ['rh', 'rh_pedido', 'rh_folha'],
  async montar(el, params) {
    visualRh(el);
    // Ajustes saiu: quem aprova a folha agora é o centro marcado em ADM › Centros de custo.
    let aba = params.get('aba') === 'ajustes' ? 'folha' : params.get('aba') || 'funcionarios';
    let pessoa = params.get('pessoa') || '';
    let filho = null;
    const desenhar = async () => {
      el.innerHTML = h`${aba === 'funcionarios' ? '' : cabecalhoRh(aba === 'banco' ? 'Banco de Horas' : aba === 'pedidos' ? 'Folga e Férias' : 'Folha do mês', { banco: 'Saldo, jornada registrada, abonos e pedidos de ajuste.', pedidos: 'Solicitações de folga e férias e o acompanhamento de cada pedido.', folha: 'Salários, conferência e geração da folha do mês.' }[aba])}
        ${aba === 'funcionarios' ? '' : abas([['funcionarios', 'Funcionários'], ['folha', 'Folha do mês']], aba)}<div data-aba></div>`.toString();
      const alvo = el.querySelector('[data-aba]');
      const telas = { funcionarios, banco: bancoDeTodos, pedidos: pedidosDeTodos, folha };
      filho = await telas[aba](alvo, { pessoa, abrirBanco: async (uid) => { pessoa = uid; aba = 'banco'; await desenhar(); } });
    };
    clicar(el, { aba: async (a) => { if (a !== aba) { aba = a; await desenhar(); } } });
    await desenhar();
    return { recarregar: () => filho?.recarregar?.() };
  },
};

async function funcionarios(el, { abrirBanco }) {
  let lista = [];
  const f = { busca: '', situacao: 'todos' };
  // Pessoas do PontoFácil livres (ou a já ligada a este funcionário).
  const opcoesPonto = async (uid) => (await api('/api/rh/ponto/pessoas'))
    .filter((p) => !p.usuario_id || String(p.usuario_id) === String(uid))
    .map((p) => ({ valor: p.id, rotulo: `${p.nome}${p.email ? ` · ${p.email}` : ''}${p.ativo ? '' : ' (saiu do PontoFácil)'}` }));
  const desenharLista = () => {
    const b = normal(f.busca);
    const linhas = lista.filter((x) => (f.situacao === 'todos' || (f.situacao === 'ativos' ? !x.desligamento : x.desligamento))
      && (!b || normal(`${x.nome} ${x.nome_social || ''} ${x.email} ${x.matricula} ${x.cargo} ${x.setor} ${x.departamento}`).includes(b)));
    el.querySelector('[data-lista]').innerHTML = h`<div class="cards">${linhas.length ? linhas.map((x) => h`<article class="person ${x.desligamento ? 'inactive' : ''}">
      <button type="button" class="person-main" data-acao="ver" data-id="${x.usuario_id}" aria-label="${'Abrir ficha de ' + (x.nome_social || x.nome)}">${fotoOuIniciais(x)}<span><strong>${x.nome_social || x.nome}</strong><small>${x.cargo || 'Cargo não informado'}${x.desligamento ? ' · Inativo' : ''}</small></span></button>
      <div class="person-actions"><button type="button" data-acao="ver" data-id="${x.usuario_id}">Ver ficha</button><button type="button" class="person-edit" data-acao="editar" data-id="${x.usuario_id}">Editar</button><button type="button" data-acao="cracha" data-id="${x.usuario_id}">Crachá</button>${x.desligamento ? h`<button type="button" data-acao="readmitir" data-id="${x.usuario_id}">Readmitir</button>` : ''}</div>
    </article>`) : h`<p class="empty employee-empty">Nenhum funcionário com esses filtros.</p>`}</div>`.toString();
    el.querySelector('[data-contagem]').textContent = `${linhas.length} de ${lista.length}`;
  };
  const carregar = async () => {
    lista = await api('/api/rh/funcionarios');
    const ativos = lista.filter((x) => !x.desligamento);
    el.querySelector('[data-kpis]').innerHTML = numeros([
      ['Funcionários', String(lista.length)],
      ['Ativos', String(ativos.length)],
      ['Inativos', String(lista.length - ativos.length)],
      ['Registros de jornada', String(lista.reduce((s, x) => s + Number(x.jornadas || 0), 0))],
    ]).toString();
    desenharLista();
  };
  el.innerHTML = h`${cabecalhoRh('Gestão de funcionários', 'Cadastros, fichas individuais, crachás e exportação da equipe.', h`
      <button class="btn primary" data-acao="novo">Cadastrar funcionário</button>
      <button class="btn" data-acao="resumo">Exportar resumo (CSV)</button>
      <button class="btn" data-acao="fichas">Fichas completas (CSV)</button>
      <button class="btn" data-acao="crachas">Imprimir crachás</button>`)}
    <div data-kpis></div>
    <section class="panel"><div class="panel-head"><div><h2>Equipe cadastrada</h2><p>Clique no cartão para abrir a ficha completa.</p></div>
      <div class="controls rh-employee-filters"><label class="field grow">Pesquisar<input type="search" data-filtro="busca" placeholder="Nome, e-mail, cargo ou departamento"></label>
      <label class="field">Situação<select data-filtro="situacao"><option value="todos">Todas</option><option value="ativos">Ativo</option><option value="inativos">Inativo</option></select></label></div></div>
    <div class="panel-body" data-lista></div></section>
    <div class="row rh-employee-secondary"><span class="sub" data-contagem></span><span class="espaco"></span><button class="btn small ghost" data-acao="relatorio">Relatório mensal</button><a class="btn small ghost" href="#/funcionarios?aba=folha">Folha do mês</a></div>`.toString();
  el.addEventListener('input', (ev) => { const c = ev.target.dataset.filtro; if (c) { f[c] = ev.target.value; desenharLista(); } });
  clicar(el, {
    banco: (uid) => abrirBanco(uid),
    ver: (uid) => verFicha(uid),
    cracha: (uid) => imprimirCrachas(uid),
    crachas: () => imprimirCrachas(),
    resumo: () => exportarResumo(),
    fichas: () => exportarFichas(),
    relatorio: () => relatorioMensal(),
    novo: async () => {
      const [sem, estrutura,numeracao] = await Promise.all([api('/api/rh/sem-cadastro'), api('/api/rh/estrutura'),api('/api/rh/funcionarios/proxima-matricula')]);
      if (!sem.length) {
        avisar('Todos que já entraram no sistema estão na lista. Para alguém que ainda não entrou, use ADM › Acessos › Pré-cadastrar pessoa: a pessoa aparece aqui na hora.');
        return;
      }
      await pedir(formulario, {
        titulo: 'Incluir funcionário', descricao: 'Depois complete a ficha em Editar ficha.', largo: true,
        campos: [
          { nome: 'usuario_id', rotulo: 'Pessoa (quem já entrou no sistema)', tipo: 'select', obrigatorio: true, largo: true, opcoes: sem.map((p) => ({ valor: p.id, rotulo: `${p.nome} (${p.email})` })) },
          { nome: 'matricula', rotulo: 'Matrícula (crachá)' },
          {nome:'registra_ponto',rotulo:'Registra ponto e possui banco de horas',tipo:'checkbox',largo:true},
          {nome:'pasta_url',rotulo:'Pasta do funcionário no Google Drive',tipo:'url',largo:true},
          { nome: 'cargo', rotulo: 'Cargo', tipo: 'select', opcoes: opcoesEstrutura(estrutura, 'CARGO'), vazio: 'Sem cargo' },
          { nome: 'vinculo', rotulo: 'Vínculo', tipo: 'select', vazio: false, opcoes: Object.entries(VINCULO).map(([valor, rotulo]) => ({ valor, rotulo })) },
          { nome: 'admissao', rotulo: 'Data da matrícula (início do ponto)', tipo: 'data' },
          { nome: 'efetivacao', rotulo: 'Data de efetivação (férias)', tipo: 'data' },
        ],
        valores: { vinculo: 'CLT',matricula:numeracao.matricula,registra_ponto:true },
        aoEnviar: (dados, opId) => api('/api/rh/funcionarios', { metodo: 'POST', dados:{...dados,matricula_automatica:dados.matricula===numeracao.matricula}, opId }),
      });
      avisar('Funcionário incluído.');
      await carregar();
    },
    editar: async (uid) => {
      if (!(await editarFicha(uid, opcoesPonto))) return;
      avisar('Ficha salva.');
      await carregar();
    },
    // Readmissão (14/12/2026): nova admissão obrigatória; o período anterior vai para as Observações do funcionário.
    readmitir: async (uid) => {
      const r = await api(`/api/rh/funcionarios/${uid}`);
      const x = r.funcionario;
      const motivo = MOTIVO_DESLIGAMENTO[x.motivo_desligamento];
      const res = await pedir(formulario, {
        titulo: `Readmitir ${x.nome}`,
        descricao: `Desligado(a) em ${dataBR(x.desligamento)}${motivo ? ` · ${motivo}` : ''}.`,
        campos: [
          { nome: 'admissao', rotulo: 'Nova data de admissão', tipo: 'data', obrigatorio: true },
          { nome: 'efetivacao', rotulo: 'Nova data de efetivação (férias)', tipo: 'data' },
          { nome: 'comentario', rotulo: 'Comentário (vai para as Observações do funcionário)', tipo: 'textarea', max: 500, largo: true },
        ],
        botao: 'Readmitir',
        aoEnviar: (dados, opId) => api(`/api/rh/funcionarios/${uid}/readmitir`, { metodo: 'POST', opId, dados: { ...dados, versao: x.versao } }),
      });
      avisar(res?.login_desativado ? 'Readmitido(a). O login está desativado: o ADM foi avisado para reativar.' : 'Readmitido(a).');
      await carregar();
    },
    // A jornada agora é a Planilha de Horas (blocos de meia hora), em Tarefas.
    jornadas: (uid) => { location.hash = `#/tarefas?aba=planilha&pessoa=${uid}`; },
  });
  await carregar();
  return { recarregar: carregar };
}

export const bancoHoras = {
  titulo: 'Banco de Horas',
  menu: 'banco-horas',
  entidades: ['rh', 'rh_pedido', 'eng_horas'],
  async montar(el, params) {
    const acesso = await api('/api/rh/banco/pessoas');
    visualRh(el);
    return bancoDeTodos(el, { pessoa: params.get('pessoa') || estado.usuario?.id, acesso });
  },
};

async function bancoDeTodos(el, { pessoa, acesso: recebido }) {
  const acesso = recebido || await api('/api/rh/banco/pessoas');
  const lista = acesso.pessoas;
  const atual = lista.some(f => String(f.usuario_id) === String(pessoa)) ? pessoa : lista[0]?.usuario_id;
  if (!atual) { el.innerHTML=h`<div class="bloco vazio-grande">Cadastre os funcionários primeiro.</div>`.toString();return null; }
  return telaBanco(el,{usuarioId:atual,pessoas:lista,cabecalhoProprio:true});
}

async function pedidosDeTodos(el) {
  let ver = 'aprovar';
  const carregar = async () => {
    const escopo = ver === 'aprovar' ? 'aprovar' : 'todos';
    const [lista, ajustesPonto] = await Promise.all([api(`/api/rh/pedidos?escopo=${escopo}`), api(`/api/rh/ajustes-ponto?escopo=${escopo}`)]);
    el.innerHTML = h`<div class="filtros"><div class="segmentos"><div role="group" aria-label="Pedidos">${[['aprovar', 'Esperando você'], ['todos', 'Todos']].map(([v, r]) => h`<button type="button" class="segmento" data-acao="ver" data-id="${v}" aria-pressed="${String(ver === v)}">${r}</button>`)}</div></div></div>
      ${tabelaPedidos(lista, { mostraPessoa: true, decide: ver === 'aprovar' })}
      <section class="bloco"><h2>Ajustes de ponto</h2><p class="sub">Pedidos feitos no Banco de Horas. Aprovado, o ajuste é gravado no PontoFácil com o motivo.</p>${tabelaAjustes(ajustesPonto, { mostraPessoa: true })}</section>`.toString();
  };
  clicar(el, { ver: async (v) => { ver = v; await carregar(); }, ...acoesPedidos(() => carregar()), ...acoesAjustes(() => carregar()) });
  await carregar();
  return { recarregar: carregar };
}

async function folha(el) {
  let mes = mesISO();
  const carregar = async () => {
    const [lista, previa] = await Promise.all([api('/api/rh/folhas'), api(`/api/rh/folhas/previa?mes=${mes}`)]);
    const doMes = lista.find((f) => f.mes === mes && f.estado !== 'RECUSADA');
    el.innerHTML = h`<div class="filtros"><label>Mês<input type="month" data-mes value="${mes}"></label><span class="espaco"></span>
        ${doMes ? h`<span class="sub">A folha de ${mesBR(mes)} já foi gerada.</span>` : h`<button class="btn btn-principal" data-acao="gerar">Gerar a folha de ${mesBR(mes)}</button>`}</div>
      <p class="nota">No fim do mês o RH gera a folha com o salário vigente de cada funcionário ativo (quem não tem salário cadastrado fica fora). ${quemAprova(previa.aprovadores)} Aprovada, o Financeiro recebe uma conta por fonte de remuneração em Contas a pagar, com vencimento no 5º dia útil do mês seguinte.</p>
      ${doMes ? '' : h`<section class="bloco"><h2>Prévia de ${mesBR(mes)}</h2>${tabela({
        linhas: previa.itens.map((x) => ({ ...x, id: x.usuario_id })),
        vazio: 'Nenhum funcionário ativo neste mês.',
        colunas: [
          { titulo: 'Pessoa', valor: (x) => h`${x.nome}<span class="sub">${VINCULO[x.vinculo]}</span>` },
          { titulo: 'Salário', classe: 'num', valor: (x) => (x.salario == null ? h`<span class="selo off" title="Cadastre a remuneração na ficha do funcionário para entrar na folha">sem salário · fica fora</span>` : salarioComFontes(x)) },
        ],
      })}<p class="total">Total: <strong>${moeda(previa.total)}</strong></p></section>`}
      <section class="bloco"><h2>Folhas geradas</h2>${tabela({
        linhas: lista,
        vazio: 'Nenhuma folha gerada ainda.',
        colunas: [
          { titulo: 'Mês', valor: (f) => mesBR(f.mes) },
          { titulo: 'Pessoas', classe: 'num', valor: (f) => f.itens.length },
          { titulo: 'Total', classe: 'num', valor: (f) => moeda(f.total) },
          { titulo: 'Situação', valor: (f) => ({ AGUARDANDO_GERENTE: h`<span class="selo off">Com ${f.gerente_nome} (Gerente)</span>`, AGUARDANDO_DIRETOR: h`<span class="selo off">Com ${f.aprovador_nome || 'o ADM'}</span>${f.gerente_aprovou_nome ? h`<span class="sub">Gerente: ${f.gerente_aprovou_nome} aprovou</span>` : ''}`, APROVADA: h`<span class="selo">Aprovada</span><span class="sub">${f.decidido_por_nome} · ${dataHora(f.decidido_em)}</span>`, RECUSADA: h`<span class="selo vermelho">Recusada</span><span class="sub">${f.motivo}</span>` }[f.estado]) },
          { titulo: 'Gerada por', valor: (f) => h`${f.criado_por_nome}<span class="sub">${dataHora(f.criado_em)}</span>` },
          { titulo: '', valor: (f) => acoes([{ acao: 'ver', id: f.id, rotulo: 'Ver' }]) },
        ],
      })}</section>`.toString();
    el.querySelector('[data-mes]').addEventListener('change', async (ev) => { if (ev.target.value) { mes = ev.target.value; await carregar(); } });
    return lista;
  };
  let lista = [];
  clicar(el, {
    gerar: async () => {
      await pedir(confirmar, { titulo: `Gerar a folha de ${mesBR(mes)}?`, descricao: 'Vai para a aprovação (Gerente e depois Diretor do centro que aprova a folha). Se for recusada, você pode gerar de novo.', botao: 'Gerar folha',
        aoEnviar: (_m, opId) => api('/api/rh/folhas', { metodo: 'POST', dados: { mes }, opId }) });
      avisar('Folha gerada e enviada para aprovação.');
      lista = await carregar();
    },
    ver: async (fid) => {
      lista = await carregar();
      const f = lista.find((x) => String(x.id) === String(fid));
      painel({ titulo: `Folha de ${mesBR(f.mes)}`, descricao: `Total ${moeda(f.total)}`, corpo: tabela({ linhas: f.itens.map((x) => ({ ...x, id: x.usuario_id })), colunas: [
        { titulo: 'Pessoa', valor: (x) => x.nome }, { titulo: 'Vínculo', valor: (x) => VINCULO[x.vinculo] }, { titulo: 'Salário', classe: 'num', valor: (x) => salarioComFontes(x) },
      ] }) });
    },
  });
  lista = await carregar();
  return { recarregar: carregar };
}

// Quem aprova a folha: o centro de custo marcado em ADM › Centros de custo (Gerente 1º, Diretor 2º).
function quemAprova(ap) {
  if (!ap?.centro_id) return 'Nenhum centro de custo aprova a folha (ADM › Centros de custo): o ADM aprova.';
  const passos = [ap.gerente_nome && `o Gerente ${ap.gerente_nome}`, ap.diretor_nome ? `o Diretor ${ap.diretor_nome}` : 'o ADM'].filter(Boolean);
  return `Aprova pelo centro ${ap.centro_nome}: ${passos.join(' e depois ')}.`;
}

// ---------------- Aprovações ----------------

export async function aprovarPedidosRh(el) {
  const carregar = async () => {
    // Ajustes de ponto: o gerente/diretor do departamento RH decide, sem aprovar a si mesmo.
    const [lista, ajustesPonto] = await Promise.all([api('/api/rh/pedidos?escopo=aprovar'), api('/api/rh/ajustes-ponto?escopo=aprovar')]);
    el.innerHTML = lista.length || ajustesPonto.length
      ? h`${lista.length ? tabelaPedidos(lista, { mostraPessoa: true, decide: true }) : ''}
        ${ajustesPonto.length ? h`<section class="bloco"><h2>Ajustes de ponto</h2>${tabelaAjustes(ajustesPonto, { mostraPessoa: true })}</section>` : ''}`.toString()
      : h`<div class="bloco vazio-grande"><strong>Nenhum pedido esperando por você.</strong><p>Férias, folgas, atestados e dias de prova das pessoas de quem você é Gestor ou Diretor aparecem aqui.</p></div>`.toString();
  };
  clicar(el, { ...acoesPedidos(() => carregar()), ...acoesAjustes(() => carregar()) });
  await carregar();
  return { recarregar: carregar };
}

export async function aprovarFolha(el) {
  const carregar = async () => {
    const lista = (await api('/api/rh/folhas')).filter((f) => f.decide);
    el.innerHTML = lista.length ? lista.map((f) => h`<section class="bloco"><h2>Folha de ${mesBR(f.mes)} · ${moeda(f.total)}</h2>
        <p class="sub">Gerada por ${f.criado_por_nome} em ${dataHora(f.criado_em)}. ${f.estado === 'AGUARDANDO_GERENTE' ? `Você aprova como Gerente do centro ${f.centro_nome}; depois segue para ${f.aprovador_nome || 'o ADM'}.` : `${f.gerente_aprovou_nome ? `Já aprovada pelo Gerente (${f.gerente_aprovou_nome}). ` : ''}Aprovada, vira uma conta por fonte de remuneração em Contas a pagar (Financeiro).`}</p>
        ${tabela({ linhas: f.itens.map((x) => ({ ...x, id: x.usuario_id })), colunas: [
          { titulo: 'Pessoa', valor: (x) => x.nome }, { titulo: 'Vínculo', valor: (x) => VINCULO[x.vinculo] }, { titulo: 'Salário', classe: 'num', valor: (x) => salarioComFontes(x) },
        ] })}
        <div class="acoes"><button class="btn" data-acao="recusar" data-id="${f.id}">Recusar</button><button class="btn btn-principal" data-acao="aprovar" data-id="${f.id}">Aprovar a folha</button></div></section>`).join('')
      : h`<div class="bloco vazio-grande"><strong>Nenhuma folha esperando por você.</strong><p>Quando o RH gerar a folha do mês, ela aparece aqui para aprovar.</p></div>`.toString();
  };
  clicar(el, {
    aprovar: async (fid) => {
      const f = (await api('/api/rh/folhas')).find((x) => String(x.id) === String(fid));
      const gerente = f?.estado === 'AGUARDANDO_GERENTE';
      await pedir(confirmar, { titulo: 'Aprovar a folha?', descricao: gerente ? `Segue para ${f.aprovador_nome || 'o ADM'} (Diretor) aprovar.` : 'O Financeiro recebe os salários em Contas a pagar.', botao: 'Aprovar',
        aoEnviar: (_m, opId) => api(`/api/rh/folhas/${fid}/decidir`, { metodo: 'POST', dados: { aprovar: true }, opId }) });
      avisar(gerente ? 'Folha aprovada. Agora segue para o Diretor.' : 'Folha aprovada. Os salários estão em Contas a pagar.');
      await carregar();
    },
    recusar: async (fid) => {
      await pedir(formulario, { titulo: 'Recusar a folha', campos: [{ nome: 'motivo', rotulo: 'Motivo', obrigatorio: true, largo: true, max: 500 }], botao: 'Recusar', perigo: true,
        aoEnviar: (dados, opId) => api(`/api/rh/folhas/${fid}/decidir`, { metodo: 'POST', dados: { aprovar: false, motivo: dados.motivo }, opId }) });
      avisar('Folha recusada. O RH foi avisado.');
      await carregar();
    },
  });
  await carregar();
  return { recarregar: carregar };
}

