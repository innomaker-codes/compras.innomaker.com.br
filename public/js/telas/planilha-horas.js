// Tarefas › Planilha de Horas (09/12/2026, da Central de RH antiga): a jornada de cada pessoa em blocos de
// meia hora, das 06:00 à meia-noite, de domingo a sábado. Trabalho conta no previsto do banco de horas;
// Almoço e Aula não contam. O RH e o Gestor (ou Diretor) da pessoa montam; a pessoa só vê a dela.
// Cada "Salvar horário" cria uma versão com período (2026.1 / 2026.2) e vigência; o banco usa a versão
// vigente em cada dia. Sem planilha, vale a jornada antiga (mostrada como ponto de partida).
// Servidor: src/routes/rh-central.js (/api/rh/planilhas).
import { api, h, avisar, formulario, confirmar, tabela, acoes, numeros, dataBR, dataHora, hojeISO } from '../ui.js';
import { pedir, clicar } from './engenharia.js';
import { visualRh, cabecalhoRh } from '../rh-visual.js';
import { baixarCsv } from './rh-central.js';

export const ORDEM_DIAS = [1, 2, 3, 4, 5, 6, 0];
const NOME_DIA = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
export const HORAS = Array.from({ length: 36 }, (_, i) => `${String(6 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
const PINCEIS = [['T', 'Trabalho'], ['A', 'Almoço'], ['E', 'Aula'], ['', 'Apagar']];
const hm = (min) => `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}`;
const periodoDe = (iso) => `${iso.slice(0, 4)}.${Number(iso.slice(5, 7)) <= 6 ? 1 : 2}`;

// Minutos de cada tipo, no total e por dia.
export function totaisPlanilha(blocos) {
  const total = { T: 0, A: 0, E: 0 };
  const dia = Object.fromEntries(ORDEM_DIAS.map((d) => [d, 0]));
  for (const [k, v] of Object.entries(blocos || {})) {
    if (!total[v] && total[v] !== 0) continue;
    total[v] += 30;
    if (v === 'T') dia[Number(k.split('-')[0])] += 30;
  }
  return { total, dia };
}

export async function planilhaHoras(el, params, { titulo = 'Planilha de Horas' } = {}) {
  visualRh(el);
  let pessoas = [];
  try { pessoas = await api('/api/rh/planilhas/pessoas'); } catch (e) { el.innerHTML = h`<p class="nota alerta">${e.message}</p>`.toString(); return null; }
  if (!pessoas.length) {
    el.innerHTML = h`<div class="bloco vazio-grande">Você ainda não tem cadastro de funcionário. O RH inclui você e monta a sua planilha.</div>`.toString();
    return null;
  }
  let pessoa = pessoas.some((p) => String(p.usuario_id) === String(params?.get('pessoa'))) ? params.get('pessoa') : String(pessoas[0].usuario_id);
  let d = null;
  let blocos = {};
  let minutosDia = null;
  let plano = [];
  let documento = null; // { id, nome }
  let carregada = null; // versão mostrada na grade (null = jornada antiga / nova)
  let alterado = false;
  let pincel = 'T';
  let pintando = false;

  const desenharGrade = () => {
    const t = minutosDia ? { total: { T: Object.values(minutosDia).reduce((s,m)=>s+m,0), A:0, E:0 }, dia:minutosDia } : totaisPlanilha(blocos);
    const grade = el.querySelector('[data-grade]');
    grade.innerHTML = minutosDia ? h`<section class="panel"><div class="panel-head"><div><h2>Horas previstas por dia</h2><p>Informe a duração no formato HH:MM. Os horários de entrada e saída não estão informados nesta versão.</p></div></div><div class="panel-body"><div class="rh-totais-dias">${ORDEM_DIAS.map(dd=>h`<label class="field">${NOME_DIA[dd]}<input data-dia-horas="${dd}" inputmode="numeric" value="${String(Math.floor(minutosDia[dd]/60)).padStart(2,'0')}:${String(minutosDia[dd]%60).padStart(2,'0')}" placeholder="00:00" ${d.edita ? '' : 'disabled'}></label>`)}</div></div></section>`.toString() : h`<table class="planilha-horas${d.edita ? ' editavel' : ''}" aria-label="Planilha de horas">
      <thead><tr><th scope="col">Hora</th>${ORDEM_DIAS.map((dd) => h`<th scope="col">${NOME_DIA[dd].slice(0, 3)}</th>`)}</tr></thead>
      <tbody>${HORAS.map((hh) => h`<tr><th scope="row">${hh.endsWith(':00') ? hh : ''}</th>${ORDEM_DIAS.map((dd) => {
        const v = blocos[`${dd}-${hh}`] || '';
        return h`<td data-k="${dd}-${hh}" class="${v ? `b-${v}` : ''}" title="${NOME_DIA[dd]} ${hh}${v ? ` · ${PINCEIS.find(([p]) => p === v)[1]}` : ''}"></td>`;
      })}</tr>`)}</tbody>
      <tfoot><tr><th scope="row">Trabalho</th>${ORDEM_DIAS.map((dd) => h`<td>${t.dia[dd] ? hm(t.dia[dd]) : '—'}</td>`)}</tr></tfoot></table>`.toString();
    el.querySelector('[data-totais]').innerHTML = numeros([
      ['Trabalho na semana', hm(t.total.T), 'conta no previsto do banco de horas'],
      ['Aula', hm(t.total.E), 'não conta como trabalho'],
      ['Almoço', hm(t.total.A)],
    ]).toString();
    el.querySelector('[data-plano]').innerHTML = (plano.length || documento) ? h`<section class="bloco"><h2>Plano de estudo</h2>
      ${plano.length ? h`<ul class="lista-simples">${plano.map((l) => h`<li>${l}</li>`)}</ul>` : ''}
      ${documento ? h`<p><a href="/api/documentos/${documento.id}" target="_blank" rel="noopener">📄 ${documento.nome || 'PDF do plano de estudo'}</a></p>` : ''}</section>` : '';
    const situacao = el.querySelector('[data-situacao]');
    situacao.innerHTML = h`${carregada ? h`Mostrando a versão de ${dataBR(carregada.vigencia)} (período ${carregada.periodo})${carregada.id === d.vigente_id ? h` <span class="selo">vigente</span>` : ''}`
      : d.versoes.length ? 'Nova versão (ainda não salva)' : 'Sem planilha salva: a grade mostra a jornada atual (segunda a sexta), como ponto de partida.'}
      ${carregada?.vigencia_fim ? ` · até ${dataBR(carregada.vigencia_fim)}` : ''}
      ${/^https:\/\/docs.google.com\/spreadsheets\/d\/[\w-]+/.test(carregada?.fonte_url || '') ? h` <a href="${carregada.fonte_url}" target="_blank" rel="noopener noreferrer">Planilha original</a>` : ''}
      ${alterado ? h` <span class="selo ambar">alterações não salvas</span>` : ''}`.toString();
  };

  const carregarVersao = (v) => {
    carregada = v;
    blocos = v ? { ...v.blocos } : { ...d.da_jornada };
    minutosDia = v?.minutos_dia ? {...v.minutos_dia} : null;
    plano = v ? [...(v.plano || [])] : [];
    documento = v?.documento_id ? { id: v.documento_id, nome: v.documento_nome } : null;
    alterado = false;
  };

  const desenhar = () => {
    const p = pessoas.find((x) => String(x.usuario_id) === String(pessoa));
    el.innerHTML = h`${cabecalhoRh(titulo, 'Horários previstos de cada funcionário, com vigências e histórico de alterações.')}
      <div class="filtros">
        ${pessoas.length > 1 ? h`<label>Pessoa<select data-pessoa>${pessoas.map((x) => h`<option value="${x.usuario_id}" ${String(x.usuario_id) === String(pessoa) ? 'selected' : ''}>${x.nome}${x.departamento ? ` · ${x.departamento}` : ''}</option>`)}</select></label>` : h`<strong>${p.nome}</strong>`}
        <span class="espaco"></span>
        ${d.edita ? h`<button class="btn" data-acao="nova">Nova grade por horário</button><button class="btn" data-acao="totais">Novos totais por dia</button><button class="btn" data-acao="plano">Adicionar plano de estudo</button><button class="btn btn-principal" data-acao="salvar">Salvar horário</button>` : ''}
        <button class="btn" data-acao="csv">Exportar horário (CSV)</button>
      </div>
      <p class="nota">${minutosDia ? 'Esta versão registra a duração prevista de cada dia. Para distribuir a jornada por horas do relógio, crie uma nova grade por horário. O histórico anterior será preservado.' : d.edita ? 'Escolha o pincel e clique (ou arraste) nos blocos de meia hora. Trabalho entra no previsto do banco de horas; Almoço e Aula não.' : 'Esta é a sua jornada. Quem monta é o RH ou o seu Gestor: peça a eles se algo mudou.'}</p>
      ${d.edita && !minutosDia ? h`<div class="segmentos pinceis"><div role="group" aria-label="Pincel">${PINCEIS.map(([v, r]) => h`<button type="button" class="segmento pincel-${v || 'apagar'}" data-acao="pincel" data-id="${v}" aria-pressed="${String(pincel === v)}"><i></i>${r}</button>`)}</div></div>` : ''}
      <p class="sub" data-situacao></p>
      <div data-totais></div>
      <div class="planilha-caixa" data-grade></div>
      <div data-plano></div>
      <section class="bloco"><h2>Histórico de versões</h2>${tabela({
        linhas: d.versoes,
        vazio: 'Nenhuma versão salva ainda.',
        colunas: [
          { titulo: 'Vigência', valor: (v) => h`${dataBR(v.vigencia)}${v.id === d.vigente_id ? h` <span class="selo">vigente</span>` : v.vigencia > hojeISO() ? h` <span class="selo info">futura</span>` : ''}` },
          { titulo: 'Período', valor: (v) => v.periodo },
          { titulo: 'Até', valor: v => v.vigencia_fim ? dataBR(v.vigencia_fim) : 'Sem término definido' },
          { titulo: 'Modo', valor: v => v.minutos_dia ? 'Totais por dia' : 'Grade por horário' },
          { titulo: 'Trabalho', classe: 'num', valor: (v) => hm(v.minutos_dia ? Object.values(v.minutos_dia).reduce((s,m)=>s+m,0) : totaisPlanilha(v.blocos).total.T) },
          { titulo: 'Plano de estudo', valor: (v) => (v.plano?.length || v.documento_id ? `${v.plano?.length || 0} linha(s)${v.documento_id ? ' + PDF' : ''}` : '—') },
          { titulo: 'Salva', valor: (v) => h`${v.rotulo}<span class="sub">${v.criado_por_nome || '—'} · ${dataHora(v.criado_em)}</span>` },
          { titulo: '', valor: (v) => acoes([{ acao: 'carregar', id: v.id, rotulo: carregada?.id === v.id ? 'Na grade' : 'Carregar' }]) },
        ],
      })}</section>`.toString();
    el.querySelector('[data-pessoa]')?.addEventListener('change', async (ev) => {
      if (alterado && !window.confirm('Há alterações não salvas na grade. Trocar de pessoa mesmo assim?')) { ev.target.value = pessoa; return; }
      pessoa = ev.target.value;
      await carregar();
    });
    desenharGrade();
  };

  const carregar = async () => {
    d = await api(`/api/rh/planilhas/${pessoa}`);
    carregarVersao(d.versoes.find((v) => v.id === d.vigente_id) || d.versoes[0] || null);
    desenhar();
  };
  el.addEventListener('change', ev => {
    const dia = ev.target.dataset.diaHoras;
    if (dia === undefined || !d.edita || !minutosDia) return;
    const m = /^(\d{1,2}):(\d{2})$/.exec(ev.target.value.trim());
    if (!m || Number(m[2])>59 || Number(m[1])*60+Number(m[2])>1440) {
      avisar('Informe uma duração entre 00:00 e 24:00.', 'erro'); desenharGrade(); return;
    }
    minutosDia[dia] = Number(m[1])*60+Number(m[2]); alterado = true; desenharGrade();
  });

  // Pintura: clique ou arraste (mouse, caneta ou dedo).
  const pintar = (td) => {
    if (!td?.dataset?.k || !d.edita) return;
    const atual = blocos[td.dataset.k] || '';
    if (atual === pincel) return;
    if (pincel) blocos[td.dataset.k] = pincel; else delete blocos[td.dataset.k];
    td.className = pincel ? `b-${pincel}` : '';
    alterado = true;
  };
  el.addEventListener('pointerdown', (ev) => {
    const td = ev.target.closest?.('.planilha-horas td[data-k]');
    if (!td || !d?.edita) return;
    ev.preventDefault();
    td.releasePointerCapture?.(ev.pointerId);
    pintando = true;
    pintar(td);
  });
  el.addEventListener('pointermove', (ev) => {
    if (!pintando) return;
    pintar(document.elementFromPoint(ev.clientX, ev.clientY)?.closest?.('.planilha-horas td[data-k]'));
  });
  const parar = () => { if (pintando) { pintando = false; desenharGrade(); } };
  el.addEventListener('pointerup', parar);
  el.addEventListener('pointercancel', parar);
  el.addEventListener('pointerleave', parar);

  clicar(el, {
    csv: () => {
      const p = pessoas.find((x) => String(x.usuario_id) === String(pessoa));
      if (minutosDia) { baixarCsv(`horario-${pessoa}.csv`, [['Funcionário','Dia','Previsto (minutos)','Previsto (horas)'], ...ORDEM_DIAS.map(d=>[p.nome,NOME_DIA[d],minutosDia[d],hm(minutosDia[d])])]); return; }
      baixarCsv(`horario-${pessoa}.csv`, [['Funcionário', 'Dia', 'Início', 'Fim', 'Atividade'],
        ...ORDEM_DIAS.flatMap((dia) => HORAS.filter((hh) => blocos[`${dia}-${hh}`]).map((hh) => [p.nome, NOME_DIA[dia], hh, HORAS[HORAS.indexOf(hh) + 1] || '24:00', PINCEIS.find(([tipo]) => tipo === blocos[`${dia}-${hh}`])[1]]))]);
    },
    pincel: (v) => {
      pincel = v || '';
      el.querySelectorAll('[data-acao="pincel"]').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.id || '') === pincel)));
    },
    carregar: (vid) => {
      const v = d.versoes.find((x) => String(x.id) === vid);
      if (alterado && !window.confirm('Há alterações não salvas na grade. Carregar outra versão mesmo assim?')) return;
      carregarVersao(v);
      desenhar();
    },
    nova: async () => {
      await pedir(confirmar, {
        titulo: 'Nova versão manual', descricao: 'A grade fica vazia para você montar do zero. Nada muda até você clicar em Salvar horário.', botao: 'Começar do zero',
        aoEnviar: async () => true,
      });
      carregada = null;
      blocos = {};
      minutosDia = null;
      plano = [];
      documento = null;
      alterado = true;
      desenhar();
    },
    totais: async () => {
      await pedir(confirmar, { titulo:'Novos totais por dia', descricao:'Preencha a duração de cada dia e salve uma nova versão com a data de vigência. O histórico anterior permanece guardado.', botao:'Começar', aoEnviar:async()=>true });
      carregada=null; blocos={}; minutosDia=Object.fromEntries(ORDEM_DIAS.map(d=>[d,0])); plano=[]; documento=null; alterado=true; desenhar();
    },
    plano: async () => {
      const r = await pedir(formulario, {
        titulo: 'Plano de estudo', descricao: 'Uma linha por disciplina ou compromisso (ex.: Cálculo II · seg e qua 14:00–16:00). Se quiser, anexe o PDF da grade. Entra na versão quando você salvar o horário.',
        campos: [
          { nome: 'linhas', rotulo: 'Linhas do plano', tipo: 'textarea', max: 9000 },
          { nome: 'pdf', rotulo: documento ? `Trocar o PDF (atual: ${documento.nome || 'PDF'})` : 'PDF da grade (opcional)', tipo: 'arquivo', docTipo: 'OUTRO' },
          ...(documento ? [{ nome: 'sem_pdf', rotulo: 'Tirar o PDF atual', tipo: 'checkbox' }] : []),
        ],
        valores: { linhas: plano.join('\n') },
        botao: 'Usar este plano',
        aoEnviar: async (dados) => dados,
      });
      plano = r.linhas.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 30);
      if (r.pdf) documento = { id: r.pdf, nome: 'PDF anexado (salve o horário)' };
      else if (r.sem_pdf) documento = null;
      alterado = true;
      desenharGrade();
      avisar('Plano de estudo na grade. Clique em Salvar horário para gravar.');
    },
    salvar: async () => {
      const hoje = hojeISO();
      const vigencia = carregada && carregada.vigencia > hoje ? carregada.vigencia : hoje;
      await pedir(formulario, {
        titulo: 'Salvar horário', descricao: 'O banco de horas usa, em cada dia, a versão com a vigência mais recente até aquele dia. Uma vigência no passado recalcula o banco desde então.',
        campos: [
          { nome: 'periodo', rotulo: 'Período (ano e semestre)', obrigatorio: true, max: 6, placeholder: '2026.2' },
          { nome: 'vigencia', rotulo: 'Vale a partir de', tipo: 'data', obrigatorio: true },
          { nome: 'vigencia_fim', rotulo: 'Válido até (opcional)', tipo: 'data' },
          { nome: 'modo', rotulo: 'O que fazer', tipo: 'select', vazio: false, largo: true, opcoes: [
            { valor: 'NOVA', rotulo: 'Criar uma nova versão (o histórico guarda a anterior)' },
            ...(!carregada?.origem_legada ? [{ valor: 'MODIFICAR', rotulo: 'Atualizar a última versão deste período (corrigir um erro)' }] : []),
          ] },
        ],
        valores: { periodo: periodoDe(vigencia), vigencia, vigencia_fim:carregada?.vigencia_fim >= vigencia ? carregada.vigencia_fim : '', modo: 'NOVA' },
        botao: 'Salvar horário',
        aoEnviar: (dados, opId) => api(`/api/rh/planilhas/${pessoa}`, { metodo: 'POST', opId, dados: { ...dados, blocos, minutos_dia:minutosDia, plano, documento_id: documento?.id || null } }),
      });
      avisar('Horário salvo. O previsto do banco de horas já segue esta versão.');
      await carregar();
    },
  });
  await carregar();
  return { recarregar: async () => { if (!alterado) await carregar(); } };
}
