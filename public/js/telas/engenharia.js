// Engenharia (docs/engenharia.md): cronogramas dos projetos no jeito do MS Project (Gantt com ligações,
// caminho crítico e linha de base), as mesmas tarefas em quadro (a fazer, fazendo, feito) e em lista,
// horas nos projetos (HH), aprovação das horas, feriados (ADM) e HH dos projetos (Financeiro).
import {
  api, h, seguro, avisar, formulario, confirmar, painel, tabela, acoes, aoClicar, cabecalho, abas, numeros,
  dataBR, dataHora, moeda, num, hojeISO, mesISO, estado, opcoesPessoas, selecionados, abasProjeto,
} from '../ui.js';

const SITUACAO = { A_FAZER: 'A fazer', FAZENDO: 'Fazendo', FEITO: 'Feito' };
const COR_SITUACAO = { A_FAZER: 'off', FAZENDO: 'azul', FEITO: '' };
const TIPO_LIGACAO = { FS: 'Término → início', SS: 'Início → início', FF: 'Término → término', SF: 'Início → término' };
const DIAS = [['0', 'Dom'], ['1', 'Seg'], ['2', 'Ter'], ['3', 'Qua'], ['4', 'Qui'], ['5', 'Sex'], ['6', 'Sáb']];
const DIA_MS = 86400000;
const diaN = (iso) => Date.parse(`${iso}T00:00:00Z`) / DIA_MS;
const isoN = (n) => new Date(n * DIA_MS).toISOString().slice(0, 10);
const horas = (v) => `${num(v)} h`;
const seloSituacao = (s) => h`<span class="selo ${COR_SITUACAO[s]}">${SITUACAO[s]}</span>`;
// Conferência da tarefa feita (aba Tarefas): o Gerente confere ou devolve o que o responsável concluiu.
const CONFERENCIA = { PENDENTE: ['ambar', 'Esperando conferência'], DEVOLVIDA: ['vermelho', 'Devolvida'], CONFERIDA: ['', 'Conferida'] };
const seloConferencia = (c) => (CONFERENCIA[c] ? h`<span class="selo ${CONFERENCIA[c][0]}">${CONFERENCIA[c][1]}</span>` : '');
// Ausências da equipe (férias, folga e atestado de dia inteiro, aprovados no RH).
const ESTADO_AUSENCIA = { PENDENTE: ['ambar', 'Esperando decisão'], APLICADA: ['', 'Datas ajustadas'], IGNORADA: ['off', 'Datas mantidas'] };
const seloAusencia = (e) => h`<span class="selo ${ESTADO_AUSENCIA[e][0]}">${ESTADO_AUSENCIA[e][1]}</span>`;
const periodo = (a) => (a.fim !== a.inicio ? `${dataBR(a.inicio)} a ${dataBR(a.fim)}` : dataBR(a.inicio));
// O aviso e o painel das ausências ficam para quem edita o cronograma ou decide (Gerente, Diretor, ADM).
const veAusencias = (d) => Boolean(d.papeis.edita || d.ausencias.some((a) => a.decide));
function avisoAusencias(d) {
  if (!d.ausencias?.length || !veAusencias(d)) return '';
  const decidir = d.ausencias.filter((a) => a.estado === 'PENDENTE' && a.decide).length;
  return h`<div class="nota alerta"><strong>Ausências da equipe neste projeto${decidir ? ` (${decidir} ${decidir === 1 ? 'espera' : 'esperam'} a sua decisão)` : ''}:</strong>
    <ul>${d.ausencias.map((a) => h`<li>${a.nome} · ${a.tipo} · ${periodo(a)} ${seloAusencia(a.estado)}</li>`)}</ul>
    <button type="button" class="btn btn-pequeno${decidir ? ' btn-principal' : ''}" data-acao="ausencias">${decidir ? 'Decidir as datas' : 'Ver as ausências'}</button></div>`;
}
// Cancelar uma janela (formulário ou confirmação) resolve null: a ação para ali, sem aviso nem recarga.
// Guarda uma preferência no navegador (a escala do Gantt); sem armazenamento (modo privado, testes), segue sem guardar.
function lembrar(chave, valor) {
  try {
    if (valor === undefined) return globalThis.localStorage?.getItem(chave) || null;
    globalThis.localStorage?.setItem(chave, valor);
  } catch { /* sem armazenamento */ }
  return null;
}

export class Cancelado extends Error {}
export const pedir = async (fn, opcoes) => { const r = await fn(opcoes); if (!r) throw new Cancelado(); return r; };
export const clicar = (el, mapa) => aoClicar(el, Object.fromEntries(Object.entries(mapa).map(([k, fn]) => [k, async (...a) => {
  try { return await fn(...a); } catch (e) { if (!(e instanceof Cancelado)) throw e; return null; }
}])));
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

// ---------------- Cronogramas (lista dos projetos) ----------------

export const cronogramas = {
  titulo: 'Cronogramas',
  entidades: ['cronograma', 'centro_custo'],
  async montar(el) {
    let ver = 'ativos';
    const carregar = async () => {
      const lista = await api('/api/eng/projetos');
      const linhas = lista.filter((p) => (ver === 'ativos' ? p.ativo : true));
      el.innerHTML = h`${cabecalho('Cronogramas', 'Os projetos que você acompanha: andamento, fim previsto e tarefas atrasadas. Abra um projeto para ver o Gantt, o quadro de tarefas e as horas.')}
        <div class="filtros"><div class="segmentos"><div role="group" aria-label="Projetos">${[['ativos', 'Ativos'], ['todos', 'Todos']].map(([v, r]) => h`<button type="button" class="segmento" data-acao="ver" data-id="${v}" aria-pressed="${String(ver === v)}">${r}</button>`)}</div></div></div>
        ${tabela({
          linhas,
          vazio: 'Nenhum projeto para você. Os cronogramas aparecem para o grupo do projeto, o Gerente, o Diretor e a Engenharia.',
          colunas: [
            { titulo: 'Projeto', ordem: (p) => p.nome, valor: (p) => h`<a class="forte" href="#/cronograma?id=${p.id}">${p.nome}</a><span class="sub">${p.codigo || ''}${p.ativo ? '' : ' · desativado'}</span>` },
            { titulo: 'Pessoas', valor: (p) => h`Gerente: ${p.gerente_nome || '—'}<span class="sub">Diretor: ${p.diretor_nome || '—'}</span>` },
            { titulo: 'Andamento', ordem: (p) => p.progresso, valor: (p) => (p.tarefas ? h`<div class="barra-progresso" role="img" aria-label="${p.progresso}% feito"><i style="width:${p.progresso}%"></i></div><span class="sub">${p.progresso}% · ${p.feitas} de ${p.tarefas} tarefas</span>` : h`<span class="sub">Sem cronograma ainda</span>`) },
            { titulo: 'Fim previsto', ordem: (p) => p.fim || '', valor: (p) => (p.fim ? h`${dataBR(p.fim)}${p.base_fim && p.base_fim !== p.fim ? h`<span class="sub">linha de base ${dataBR(p.base_fim)}</span>` : ''}` : '—') },
            { titulo: 'Atrasadas', classe: 'num', ordem: (p) => p.atrasadas, valor: (p) => (p.atrasadas ? h`<span class="selo vermelho">${p.atrasadas}</span>` : '—') },
          ],
        })}`.toString();
    };
    clicar(el, { ver: async (v) => { ver = v; await carregar(); } });
    await carregar();
    return { recarregar: carregar };
  },
};

// ---------------- Cronograma de um projeto ----------------

export const cronograma = {
  titulo: 'Cronograma',
  menu: 'projetos',
  entidades: ['cronograma', 'feriado', 'eng_horas'],
  async montar(el, params) {
    const centroId = params.get('id');
    // Sem projeto escolhido (endereço incompleto): a lista é Engenharia › Projetos.
    if (!/^\d+$/.test(centroId || '')) {
      el.innerHTML = h`${cabecalho('Cronograma', 'Cada projeto tem o seu cronograma: escolha o projeto em Engenharia › Projetos e abra a aba Cronograma.')}
        <p><a class="btn btn-principal" href="#/projetos">Abrir Engenharia › Projetos</a></p>`.toString();
      return undefined;
    }
    let vista = params.get('vista') || 'gantt';
    let escala = lembrar('gantt-escala') || 'dia';
    let d;
    let abrirTarefa = params.get('tarefa');
    let abrirAusencias = params.get('ausencias') === '1';

    const desenhar = () => {
      const r = d.resumo;
      const p = d.projeto;
      const edita = d.papeis.edita;
      el.innerHTML = h`${cabecalho(p.nome, h`Cronograma e tarefas${p.codigo ? ` · ${p.codigo}` : ''}${p.ativo === false ? ' · projeto desativado (só consulta)' : ''}`,
        h`<a class="btn" href="/api/eng/projetos/${p.id}/msproject" download>Exportar MS Project</a>
          ${edita ? h`<button class="btn" data-acao="importar">Importar MS Project</button>
            <button class="btn" data-acao="config">Dias de trabalho</button>
            <button class="btn" data-acao="linhaBase">Salvar linha de base</button>
            <button class="btn btn-principal" data-acao="nova">Nova tarefa</button>` : ''}`)}
        ${abasProjeto(p.id, 'cronograma', { lista: !p.departamento_voucher })}
        ${numeros([
          ['Andamento', `${r.progresso}%`, `${r.feitas} de ${r.tarefas} tarefas feitas`],
          ['Início', r.inicio ? dataBR(r.inicio) : '—'],
          ['Fim previsto', r.fim ? dataBR(r.fim) : '—', r.base_fim ? `linha de base ${dataBR(r.base_fim)}` : 'sem linha de base'],
          ['Atrasadas', String(r.atrasadas), r.atrasadas ? 'passaram do fim sem estar feitas' : 'nenhuma'],
          ['Horas aprovadas', horas(r.horas_aprovadas)],
          d.papeis.ve_custo && ['Custo de HH', moeda(r.custo), 'horas aprovadas × valor da hora'],
        ])}
        ${d.avisos.length ? h`<div class="nota alerta"><strong>Compras que podem atrasar tarefas:</strong><ul>${d.avisos.map((a) => h`<li><a href="#" data-acao="tarefa" data-id="${a.tarefa_id}">${a.texto}</a></li>`)}</ul></div>` : ''}
        ${avisoAusencias(d)}
        ${abas([['gantt', 'Gantt'], ['quadro', 'Quadro'], ['lista', 'Lista'], ['horas', 'Horas']], vista)}
        <div data-vista></div>`.toString();
      const alvo = el.querySelector('[data-vista]');
      if (!d.tarefas.length) {
        alvo.innerHTML = h`<div class="bloco vazio-grande"><strong>O cronograma ainda não tem tarefas.</strong><p>${edita ? 'Inclua a primeira tarefa ou importe o XML do MS Project (no MS Project ou no ProjectLibre: Salvar como › XML).' : 'O Gerente, o Diretor ou a Engenharia montam o cronograma.'}</p></div>`.toString();
        return;
      }
      if (vista === 'gantt') alvo.innerHTML = gantt(d, escala).toString();
      if (vista === 'quadro') alvo.innerHTML = quadro(d).toString();
      if (vista === 'lista') alvo.innerHTML = listaTarefas(d).toString();
      if (vista === 'horas') alvo.innerHTML = horasDoProjeto(d).toString();
      if (vista === 'quadro') ligarArrastar(alvo);
    };

    const carregar = async () => {
      d = await api(`/api/eng/projetos/${centroId}`);
      desenhar();
      if (abrirTarefa) { const t = abrirTarefa; abrirTarefa = null; detalhe(t); }
      if (abrirAusencias) { abrirAusencias = false; if (veAusencias(d)) await verAusencias(); }
    };

    // Ausências da equipe: o que muda nas datas e a decisão do Gerente (mudar, manter, desfazer).
    const verAusencias = async () => {
      const lista = await api(`/api/eng/projetos/${centroId}/ausencias`);
      const dlg = painel({
        titulo: 'Ausências da equipe', lateral: true,
        descricao: 'Férias, folgas e atestados de dia inteiro, já aprovados no RH, de quem tem tarefa aberta neste projeto. As datas das tarefas só mudam quando o Gerente aprova (o Diretor, se o ausente for o Gerente).',
        corpo: lista.length ? h`<div class="eng-ausencias">${lista.map((a) => h`<section class="bloco">
            <h3>${a.nome} ${seloAusencia(a.estado)}</h3>
            <p class="sub">${a.tipo} · ${periodo(a)}</p>
            ${a.decidido_por_nome ? h`<p class="sub">${a.estado === 'APLICADA' ? 'Datas ajustadas' : 'Datas mantidas'} por ${a.decidido_por_nome} em ${dataHora(a.decidido_em)}${a.motivo ? ` · ${a.motivo}` : ''}</p>` : ''}
            ${a.estado === 'APLICADA'
              ? h`<p>As datas já contam a ausência.${a.tarefas.length ? ` Tarefas no período: ${a.tarefas.map((t) => t.nome).join(', ')}.` : ''}</p>`
              : a.mudancas.length
                ? h`<p>Se mudar as datas:</p>${tabela({ linhas: a.mudancas, colunas: [
                  { titulo: 'Tarefa', valor: (m) => m.nome },
                  { titulo: 'Hoje', valor: (m) => `${dataBR(m.inicio_antes)} a ${dataBR(m.fim_antes)}` },
                  { titulo: 'Com a ausência', valor: (m) => h`${dataBR(m.inicio)} a <strong>${dataBR(m.fim)}</strong>` },
                ] })}`
                : h`<p class="sub">As datas não mudam: a ausência cai em dias sem trabalho nas tarefas.</p>`}
            <div class="acoes">${a.decide
              ? (a.estado === 'APLICADA'
                ? h`<button class="btn" data-acao="decidir" data-id="${a.pedido_id}:nao">Desfazer (voltar as datas)</button>`
                : h`<button class="btn btn-principal" data-acao="decidir" data-id="${a.pedido_id}:sim">Mudar as datas</button>${a.estado === 'PENDENTE' ? h`<button class="btn" data-acao="decidir" data-id="${a.pedido_id}:nao">Manter as datas</button>` : ''}`)
              : a.estado === 'PENDENTE' ? h`<span class="sub">Quem decide é o Gerente do projeto (ou o Diretor, se o ausente for o Gerente).</span>` : ''}</div>
          </section>`)}</div>` : h`<p class="sub">Nenhuma ausência da equipe atinge as tarefas deste projeto.</p>`,
      });
      clicar(dlg, {
        decidir: async (alvo) => {
          const [pid, como] = alvo.split(':');
          const a = lista.find((x) => String(x.pedido_id) === pid);
          const aplicar = como === 'sim';
          const desfazer = !aplicar && a.estado === 'APLICADA';
          await pedir(formulario, {
            titulo: aplicar ? `Mudar as datas pela ausência de ${a.nome}?` : desfazer ? `Voltar as datas de antes da ausência de ${a.nome}?` : `Manter as datas apesar da ausência de ${a.nome}?`,
            descricao: aplicar
              ? `${a.mudancas.length ? `${a.mudancas.length} ${a.mudancas.length === 1 ? 'tarefa muda' : 'tarefas mudam'} de data, como na tabela. ` : ''}${a.nome} recebe um aviso. Dá para desfazer depois.`
              : desfazer ? 'As tarefas voltam a ser calculadas sem a ausência. Ela fica só como aviso.' : 'A ausência fica só como aviso. Dá para mudar as datas depois.',
            campos: [{ nome: 'motivo', rotulo: 'Observação (opcional)', tipo: 'texto', largo: true, max: 300 }],
            botao: aplicar ? 'Mudar as datas' : desfazer ? 'Voltar as datas' : 'Manter as datas',
            aoEnviar: (dados, opId) => api(`/api/eng/projetos/${centroId}/ausencias/${pid}`, { metodo: 'POST', dados: { aplicar, motivo: dados.motivo || '' }, opId }),
          });
          dlg.close();
          avisar(aplicar ? 'Datas ajustadas pela ausência.' : desfazer ? 'As datas voltaram ao que eram sem a ausência.' : 'Datas mantidas. A ausência fica só como aviso.');
          await carregar();
          await verAusencias();
        },
      });
    };

    const porId = (tid) => d.tarefas.find((t) => String(t.id) === String(tid));
    const opcoesFase = (excetoId) => d.tarefas.filter((t) => String(t.id) !== String(excetoId)).map((t) => ({ valor: t.id, rotulo: `${'· '.repeat(nivel(t))}${t.nome}` }));
    const nivel = (t) => { let n = 0; let p = t; while (p?.pai_id && n < 10) { p = porId(p.pai_id); n++; } return n; };

    const camposTarefa = async (t = {}) => [
      { nome: 'nome', rotulo: 'Nome da tarefa', obrigatorio: true, largo: true },
      { nome: 'pai_id', rotulo: 'Fase (dentro de)', tipo: 'select', opcoes: opcoesFase(t.id), vazio: 'Nenhuma (no topo)' },
      { nome: 'responsavel_id', rotulo: 'Responsável', tipo: 'select', opcoes: await opcoesPessoas(), vazio: 'Sem responsável' },
      { nome: 'duracao', rotulo: 'Duração (dias de trabalho)', tipo: 'numero', min: 0, ajuda: 'Fase: a duração sai das tarefas de dentro.' },
      { nome: 'marco', rotulo: 'É um marco (duração zero)', tipo: 'checkbox' },
      { nome: 'inicio_fixo', rotulo: 'Não começar antes de', tipo: 'data' },
      { nome: 'prazo', rotulo: 'Prazo combinado', tipo: 'data' },
      { nome: 'horas_previstas', rotulo: 'Horas previstas', tipo: 'decimal' },
      ...(t.id && !t.resumo ? [
        { nome: 'situacao', rotulo: 'Situação', tipo: 'select', vazio: false, opcoes: Object.entries(SITUACAO).map(([valor, rotulo]) => ({ valor, rotulo })) },
        { nome: 'progresso', rotulo: 'Progresso (%)', tipo: 'numero', min: 0, maxNum: 100 },
      ] : []),
      { nome: 'descricao', rotulo: 'Descrição', tipo: 'textarea' },
    ];

    const nova = async (aposId) => {
      await pedir(formulario, {
        titulo: 'Nova tarefa', descricao: 'As datas saem das ligações, da duração e dos dias de trabalho do projeto.',
        campos: await camposTarefa(), valores: { duracao: 1, pai_id: aposId ? porId(aposId)?.pai_id : '' }, botao: 'Incluir',
        aoEnviar: (dados, opId) => api(`/api/eng/projetos/${centroId}/tarefas`, { metodo: 'POST', dados: { ...dados, apos_id: aposId || null }, opId }),
      });
      avisar('Tarefa incluída.');
      await carregar();
    };

    const editar = async (tid) => {
      const t = (await api(`/api/eng/tarefas/${tid}`)).tarefa;
      await pedir(formulario, {
        titulo: `Editar: ${t.nome}`, campos: await camposTarefa(t), valores: t,
        aoEnviar: (dados, opId) => api(`/api/eng/tarefas/${tid}`, { metodo: 'PUT', dados: { ...dados, versao: t.versao }, opId }),
      });
      avisar('Tarefa salva.');
      await carregar();
    };

    const andamento = async (tid, situacao) => {
      const t = porId(tid);
      await api(`/api/eng/tarefas/${tid}/andamento`, { metodo: 'PUT', dados: { situacao, versao: t.versao } });
      await carregar();
    };

    // Detalhe da tarefa: andamento, ligações, comentários, compras e horas.
    const detalhe = async (tid) => {
      const x = await api(`/api/eng/tarefas/${tid}`);
      const t = x.tarefa;
      const outras = d.tarefas.filter((o) => o.id !== t.id);
      const dlg = painel({
        titulo: t.nome, lateral: true,
        descricao: h`${t.resumo ? 'Fase' : t.marco ? 'Marco' : 'Tarefa'} · ${t.inicio ? `${dataBR(t.inicio)} a ${dataBR(t.fim)}` : 'sem datas'}${t.critica ? ' · caminho crítico' : ''}`,
        corpo: h`<div class="eng-detalhe">
          <dl class="ficha">
            <dt>Situação</dt><dd>${seloSituacao(t.situacao)} ${t.progresso}%${t.atrasada ? h` <span class="selo vermelho">Atrasada</span>` : ''} ${seloConferencia(t.conferencia)}${t.conferencia ? h` <a href="#/tarefas?ver=eng-${t.id}">ver na aba Tarefas</a>` : ''}</dd>
            <dt>Responsável</dt><dd>${t.responsavel_nome || '—'}</dd>
            <dt>Duração</dt><dd>${t.duracao} ${t.duracao === 1 ? 'dia' : 'dias'} de trabalho${t.folga != null && !t.resumo ? h`<span class="sub">folga: ${t.folga} ${t.folga === 1 ? 'dia' : 'dias'}</span>` : ''}</dd>
            ${t.prazo ? h`<dt>Prazo</dt><dd>${dataBR(t.prazo)}${t.fim > t.prazo ? h` <span class="selo vermelho">fim passa do prazo</span>` : ''}</dd>` : ''}
            ${t.base_fim ? h`<dt>Linha de base</dt><dd>${dataBR(t.base_inicio)} a ${dataBR(t.base_fim)}</dd>` : ''}
            ${t.horas_previstas ? h`<dt>Horas previstas</dt><dd>${horas(t.horas_previstas)}</dd>` : ''}
          </dl>
          ${t.descricao ? h`<p class="pre">${t.descricao}</p>` : ''}
          <div class="acoes">
            ${x.papeis.edita ? h`<button class="btn" data-acao="editar">Editar</button><button class="btn" data-acao="novaDepois">Nova tarefa depois desta</button>` : ''}
            ${x.papeis.atualiza && !t.resumo ? h`${Object.entries(SITUACAO).filter(([s]) => s !== t.situacao).map(([s, r]) => h`<button class="btn" data-acao="situacao" data-id="${s}">Marcar ${r.toLowerCase()}</button>`)}` : ''}
            ${x.papeis.edita ? h`<button class="btn btn-perigo" data-acao="excluir">Excluir</button>` : ''}
          </div>
          <h3>Depende de</h3>
          ${x.predecessoras.length ? h`<ul class="lista-simples">${x.predecessoras.map((l) => h`<li>${l.predecessora_nome} <span class="sub">${TIPO_LIGACAO[l.tipo]}${l.defasagem ? ` · ${l.defasagem > 0 ? '+' : ''}${l.defasagem} d` : ''}</span>
            ${x.papeis.edita ? h`<button class="btn btn-pequeno btn-perigo" data-acao="tirarLigacao" data-id="${l.id}">Tirar</button>` : ''}</li>`)}</ul>` : h`<p class="sub">Nenhuma ligação.</p>`}
          ${x.sucessoras.length ? h`<p class="sub">Antes de: ${x.sucessoras.map((l) => l.tarefa_nome).join(', ')}</p>` : ''}
          ${x.papeis.edita && outras.length ? h`<form class="linha-form" data-form="ligacao">
            <select name="predecessora_id" aria-label="Tarefa de que esta depende">${outras.map((o) => h`<option value="${o.id}">${o.nome}</option>`)}</select>
            <select name="tipo" aria-label="Tipo de ligação">${Object.entries(TIPO_LIGACAO).map(([k, r]) => h`<option value="${k}">${r}</option>`)}</select>
            <input name="defasagem" type="number" value="0" aria-label="Defasagem em dias" title="Defasagem (dias de trabalho; negativo adianta)">
            <button class="btn btn-pequeno">Ligar</button></form>` : ''}
          <h3>Compras ligadas</h3>
          ${x.compras.length ? h`<ul class="lista-simples">${x.compras.map((c) => h`<li><a href="#/pedido?id=${c.pedido_id}">${c.item_nome}</a> <span class="sub">${c.pedido_codigo} · ${c.compra_situacao || 'ainda não comprado'}${c.previsao_entrega ? ` · entrega ${dataBR(c.previsao_entrega)}` : ''}</span>
            ${c.aviso ? h`<span class="selo vermelho" title="${c.aviso}">pode atrasar</span>` : ''}
            ${x.papeis.atualiza ? h`<button class="btn btn-pequeno btn-perigo" data-acao="tirarCompra" data-id="${c.item_id}">Tirar</button>` : ''}</li>`)}</ul>` : h`<p class="sub">Nenhuma compra ligada.</p>`}
          ${x.papeis.atualiza ? h`<button class="btn btn-pequeno" data-acao="ligarCompra">Ligar uma compra do projeto</button>` : ''}
          <h3>Horas</h3>
          ${x.horas.length ? tabela({ linhas: x.horas, colunas: [
            { titulo: 'Dia', valor: (o) => dataBR(o.data) },
            { titulo: 'Pessoa', valor: (o) => o.pessoa },
            { titulo: 'Horas', classe: 'num', valor: (o) => horas(o.horas) },
            { titulo: 'Situação', valor: (o) => ({ AGUARDANDO: h`<span class="selo off">Aguardando</span>`, APROVADA: h`<span class="selo">Aprovada</span>`, RECUSADA: h`<span class="selo vermelho">Recusada</span>` }[o.estado]) },
            x.papeis.ve_custo && { titulo: 'Custo', classe: 'num', valor: (o) => moeda(o.custo) },
          ].filter(Boolean) }) : h`<p class="sub">Nenhuma hora lançada.</p>`}
          ${!t.resumo && d.projeto.ativo !== false ? h`<a class="btn btn-pequeno" href="#/meu-rh?aba=horas&tarefa=${t.id}">Lançar horas nesta tarefa</a>` : ''}
          <h3>Comentários</h3>
          ${x.comentarios.length ? h`<ul class="comentarios">${x.comentarios.map((c) => h`<li><strong>${c.autor}</strong> <span class="sub">${dataHora(c.criado_em)}</span><p class="pre">${c.texto}</p></li>`)}</ul>` : h`<p class="sub">Nenhum comentário.</p>`}
          <form class="linha-form" data-form="comentario"><textarea name="texto" rows="2" maxlength="4000" placeholder="Escreva um comentário" aria-label="Comentário" required></textarea><button class="btn btn-pequeno">Comentar</button></form>
        </div>`,
      });
      const raiz = dlg;
      const depois = async () => { dlg.close(); await carregar(); detalhe(tid); };
      clicar(raiz, {
        editar: async () => { dlg.close(); await editar(tid); },
        novaDepois: async () => { dlg.close(); await nova(tid); },
        situacao: async (s) => { await api(`/api/eng/tarefas/${tid}/andamento`, { metodo: 'PUT', dados: { situacao: s, versao: t.versao } }); await depois(); },
        excluir: async () => {
          await pedir(confirmar, { titulo: `Excluir "${t.nome}"?`, descricao: 'Sai do cronograma junto com as ligações e os comentários. Tarefa com horas lançadas não pode ser excluída.', botao: 'Excluir', perigo: true,
            aoEnviar: (_m, opId) => api(`/api/eng/tarefas/${tid}`, { metodo: 'DELETE', dados: {}, opId }) });
          dlg.close();
          avisar('Tarefa excluída.');
          await carregar();
        },
        tirarLigacao: async (lid) => { await api(`/api/eng/dependencias/${lid}`, { metodo: 'DELETE', dados: {} }); await depois(); },
        tirarCompra: async (iid) => { await api(`/api/eng/tarefas/${tid}/compras/${iid}`, { metodo: 'DELETE', dados: {} }); await depois(); },
        ligarCompra: async () => {
          const itens = await api(`/api/eng/projetos/${centroId}/itens`);
          if (!itens.length) { avisar('Este projeto ainda não tem compras pedidas.', 'erro'); return; }
          await pedir(formulario, {
            titulo: 'Ligar uma compra', descricao: 'Você recebe um aviso se a entrega prevista passar do início da tarefa.',
            campos: [{ nome: 'item_id', rotulo: 'Compra do projeto', tipo: 'select', obrigatorio: true, largo: true, opcoes: itens.map((i) => ({ valor: i.id, rotulo: `${i.pedido_codigo} · ${i.nome}` })) }],
            aoEnviar: (dados, opId) => api(`/api/eng/tarefas/${tid}/compras`, { metodo: 'POST', dados, opId }),
          });
          await depois();
        },
      });
      raiz.querySelector('[data-form="ligacao"]')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const f = ev.target.elements;
        try {
          await api(`/api/eng/projetos/${centroId}/dependencias`, { metodo: 'POST', dados: { tarefa_id: t.id, predecessora_id: f.predecessora_id.value, tipo: f.tipo.value, defasagem: f.defasagem.value || 0 } });
          await depois();
        } catch (e) { avisar(e.message, 'erro'); }
      });
      raiz.querySelector('[data-form="comentario"]')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          await api(`/api/eng/tarefas/${tid}/comentarios`, { metodo: 'POST', dados: { texto: ev.target.elements.texto.value } });
          await depois();
        } catch (e) { avisar(e.message, 'erro'); }
      });
    };

    // Ordem e fases (lista): sobe, desce, entra na fase de cima, sai da fase.
    const mover = async (tid, como) => {
      const lista = d.tarefas.map((t) => ({ id: t.id, pai_id: t.pai_id }));
      const i = lista.findIndex((t) => String(t.id) === String(tid));
      const t = lista[i];
      if (como === 'cima' && i > 0) [lista[i - 1], lista[i]] = [lista[i], lista[i - 1]];
      if (como === 'baixo' && i < lista.length - 1) [lista[i + 1], lista[i]] = [lista[i], lista[i + 1]];
      if (como === 'entrar' && i > 0) t.pai_id = lista[i - 1].id === t.pai_id ? t.pai_id : lista.slice(0, i).reverse().find((o) => o.pai_id === t.pai_id)?.id ?? t.pai_id;
      if (como === 'sair') t.pai_id = porId(t.pai_id)?.pai_id ?? null;
      await api(`/api/eng/projetos/${centroId}/ordem`, { metodo: 'PUT', dados: { tarefas: lista } });
      await carregar();
    };

    const ligarArrastar = (alvo) => {
      alvo.querySelectorAll('[draggable="true"]').forEach((c) => c.addEventListener('dragstart', (ev) => { ev.dataTransfer.setData('text/plain', c.dataset.id); }));
      alvo.querySelectorAll('[data-coluna]').forEach((col) => {
        col.addEventListener('dragover', (ev) => { ev.preventDefault(); col.classList.add('sobre'); });
        col.addEventListener('dragleave', () => col.classList.remove('sobre'));
        col.addEventListener('drop', async (ev) => {
          ev.preventDefault();
          col.classList.remove('sobre');
          const tid = ev.dataTransfer.getData('text/plain');
          if (tid && porId(tid)?.situacao !== col.dataset.coluna) {
            try { await andamento(tid, col.dataset.coluna); } catch (e) { avisar(e.message, 'erro'); }
          }
        });
      });
    };

    clicar(el, {
      aba: (v) => { vista = v; desenhar(); },
      escala: (v) => { escala = v; lembrar('gantt-escala', v); desenhar(); },
      tarefa: (tid) => detalhe(tid),
      ausencias: () => verAusencias(),
      nova: () => nova(),
      editar: (tid) => editar(tid),
      mover: (alvo) => { const [tid, como] = alvo.split(':'); return mover(tid, como); },
      andar: (alvo) => { const [tid, s] = alvo.split(':'); return andamento(tid, s); },
      config: async () => {
        await pedir(formulario, {
          titulo: 'Dias de trabalho do projeto', descricao: 'Os feriados vêm do calendário de feriados (ADM › Feriados) e não mudam aqui.',
          campos: [
            { nome: 'inicio', rotulo: 'Início do projeto', tipo: 'data', obrigatorio: true },
            { nome: 'dias_semana', rotulo: 'Dias de trabalho na semana', tipo: 'checks', opcoes: DIAS.map(([valor, rotulo]) => ({ valor, rotulo })) },
          ],
          valores: { inicio: d.config.inicio || hojeISO(), dias_semana: d.config.dias_semana.map(String) },
          aoEnviar: (dados, opId) => api(`/api/eng/projetos/${centroId}/config`, { metodo: 'PUT', dados, opId }),
        });
        avisar('Dias de trabalho salvos. As datas foram recalculadas.');
        await carregar();
      },
      linhaBase: async () => {
        await pedir(confirmar, { titulo: 'Salvar a linha de base?', descricao: `Guarda as datas de hoje de todas as tarefas para comparar depois (planejado × atual).${d.config.linha_base_em ? ` A linha de base de ${dataHora(d.config.linha_base_em)} será trocada.` : ''}`, botao: 'Salvar linha de base',
          aoEnviar: (_m, opId) => api(`/api/eng/projetos/${centroId}/linha-base`, { metodo: 'POST', dados: {}, opId }) });
        avisar('Linha de base salva.');
        await carregar();
      },
      importar: async () => {
        const r = await pedir(formulario, {
          titulo: 'Importar do MS Project', descricao: 'Use o XML do MS Project ou do ProjectLibre (Salvar como › XML). O .mpp não é lido.',
          campos: [
            { nome: 'arquivo_xml', rotulo: 'Arquivo XML', tipo: 'html', html: seguro('<input type="file" name="arquivo_xml" accept=".xml,application/xml,text/xml" required>') },
            ...(d.tarefas.length ? [{ nome: 'substituir', rotulo: `Substituir o cronograma atual (${d.tarefas.length} tarefas)`, tipo: 'checkbox' }] : []),
          ],
          botao: 'Importar',
          aoEnviar: async (dados, opId) => {
            const arq = document.querySelector('dialog[open] input[name="arquivo_xml"]')?.files?.[0];
            if (!arq) throw new Error('Escolha o arquivo XML.');
            return api(`/api/eng/projetos/${centroId}/msproject`, { metodo: 'POST', dados: { xml: await arq.text(), substituir: dados.substituir }, opId });
          },
        });
        avisar(`${r?.tarefas ?? ''} tarefas importadas.`);
        if (r?.avisos?.length) painel({ titulo: 'Confira a importação', corpo: h`<ul>${r.avisos.map((a) => h`<li>${a}</li>`)}</ul>`, largo: false });
        await carregar();
      },
    });
    await carregar();
    return { recarregar: carregar };
  },
};

// Gantt: tabela à esquerda e barras à direita, com dias de folga sombreados, hoje, linha de base,
// caminho crítico e as ligações desenhadas por cima.
function gantt(d, escala) {
  const L = escala === 'semana' ? 6 : 22; // largura de um dia
  const ALT = 34;
  const datas = d.tarefas.flatMap((t) => [t.inicio, t.fim, t.base_inicio, t.base_fim]).filter(Boolean).sort();
  const ini = diaN(datas[0]) - (escala === 'semana' ? 7 : 3);
  const fim = diaN(datas.at(-1)) + (escala === 'semana' ? 14 : 5);
  const total = fim - ini + 1;
  const largura = total * L;
  const trabalha = new Set(d.config.dias_semana.map(Number));
  const feriados = new Map(d.feriados.map((f) => [f.data, f.nome]));
  const hoje = diaN(hojeISO());
  const x = (iso) => (diaN(iso) - ini) * L;
  const nivel = (t) => { let n = 0; let p = t; const m = new Map(d.tarefas.map((o) => [o.id, o])); while (p?.pai_id && n < 10) { p = m.get(p.pai_id); n++; } return n; };
  // Cabeçalho: meses e dias (ou semanas).
  const meses = [];
  for (let n = ini; n <= fim; n++) {
    const iso = isoN(n);
    if (n === ini || iso.endsWith('-01')) meses.push({ n, rotulo: `${MESES[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}` });
  }
  const fundo = [];
  for (let n = ini; n <= fim; n++) {
    const iso = isoN(n);
    const folga = !trabalha.has(new Date(n * DIA_MS).getUTCDay()) || feriados.has(iso);
    if (folga) fundo.push(h`<i class="g-folga" style="left:${(n - ini) * L}px;width:${L}px" title="${feriados.get(iso) || 'Sem trabalho'}"></i>`);
  }
  const dias = escala === 'dia'
    ? Array.from({ length: total }, (_, k) => { const iso = isoN(ini + k); return h`<span style="left:${k * L}px;width:${L}px" class="${iso === hojeISO() ? 'hoje' : ''}">${Number(iso.slice(8))}</span>`; })
    : Array.from({ length: total }, (_, k) => { const iso = isoN(ini + k); return new Date((ini + k) * DIA_MS).getUTCDay() === 1 ? h`<span style="left:${k * L}px;width:${L * 7}px">${iso.slice(8)}/${iso.slice(5, 7)}</span>` : ''; });
  const linhaDe = new Map(d.tarefas.map((t, i) => [t.id, i]));
  // Dias de ausência de cada pessoa (qualquer decisão: a marca avisa mesmo quando as datas foram mantidas).
  const ausentes = new Map();
  for (const a of d.ausencias || []) {
    for (const dia of a.dias) ausentes.set(`${a.usuario_id}:${dia}`, `${a.nome}: ${a.tipo.toLowerCase()} (${ESTADO_AUSENCIA[a.estado][1].toLowerCase()})`);
  }
  const marcasAusencia = (t) => {
    if (!t.responsavel_id || t.resumo || !ausentes.size) return '';
    const marcas = [];
    for (let n = ini; n <= fim; n++) {
      const titulo = ausentes.get(`${t.responsavel_id}:${isoN(n)}`);
      if (titulo) marcas.push(h`<i class="g-ausencia" style="left:${(n - ini) * L}px;width:${L}px" title="${titulo}"></i>`);
    }
    return marcas;
  };
  const barras = d.tarefas.map((t, i) => {
    if (!t.inicio) return '';
    const left = x(t.inicio);
    const w = Math.max(L * (diaN(t.fim) - diaN(t.inicio) + 1), 4);
    const base = t.base_inicio ? h`<i class="g-base" style="left:${x(t.base_inicio)}px;width:${Math.max(L * (diaN(t.base_fim) - diaN(t.base_inicio) + 1), 4)}px" title="Linha de base: ${dataBR(t.base_inicio)} a ${dataBR(t.base_fim)}"></i>` : '';
    const titulo = `${t.nome}: ${dataBR(t.inicio)} a ${dataBR(t.fim)} · ${t.progresso}%${t.critica ? ' · caminho crítico' : ''}`;
    let barra;
    if (t.marco) barra = h`<button type="button" class="g-marco${t.critica ? ' critica' : ''}" style="left:${left + L / 2 - 8}px" data-acao="tarefa" data-id="${t.id}" title="${titulo}" aria-label="${titulo}"></button>`;
    else if (t.resumo) barra = h`<button type="button" class="g-resumo" style="left:${left}px;width:${w}px" data-acao="tarefa" data-id="${t.id}" title="${titulo}" aria-label="${titulo}"><i style="width:${t.progresso}%"></i></button>`;
    else barra = h`<button type="button" class="g-barra${t.critica ? ' critica' : ''}${t.atrasada ? ' atrasada' : ''}" style="left:${left}px;width:${w}px" data-acao="tarefa" data-id="${t.id}" title="${titulo}" aria-label="${titulo}"><i style="width:${t.progresso}%"></i>${escala === 'dia' && w > 60 ? h`<span>${t.responsavel_nome ? t.responsavel_nome.split(' ')[0] : ''}</span>` : ''}</button>`;
    return h`<div class="g-linha" style="top:${i * ALT}px">${marcasAusencia(t)}${base}${barra}</div>`;
  });
  // Ligações: da ponta da predecessora até a ponta da sucessora (conforme o tipo).
  const setas = d.dependencias.map((l) => {
    const a = d.tarefas[linhaDe.get(l.predecessora_id)];
    const b = d.tarefas[linhaDe.get(l.tarefa_id)];
    if (!a?.inicio || !b?.inicio) return '';
    const fimDe = (t) => x(t.fim) + L;
    const iniDe = (t) => x(t.inicio);
    const x1 = l.tipo === 'SS' || l.tipo === 'SF' ? iniDe(a) : fimDe(a);
    const x2 = l.tipo === 'FF' || l.tipo === 'SF' ? fimDe(b) : iniDe(b);
    const y1 = linhaDe.get(a.id) * ALT + ALT / 2;
    const y2 = linhaDe.get(b.id) * ALT + ALT / 2;
    const meio = x1 + 8;
    const caminho = x2 - 6 > meio
      ? `M${x1} ${y1} H${meio} V${y2} H${x2 - 2}`
      : `M${x1} ${y1} H${x1 + 8} V${(y1 + y2) / 2} H${x2 - 12} V${y2} H${x2 - 2}`;
    return `<path d="${caminho}" class="${a.critica && b.critica ? 'critica' : ''}" marker-end="url(#seta)"/>`;
  }).join('');
  const alturaTotal = d.tarefas.length * ALT;
  return h`<div class="filtros"><div class="segmentos"><div role="group" aria-label="Escala">${[['dia', 'Dias'], ['semana', 'Semanas']].map(([v, r]) => h`<button type="button" class="segmento" data-acao="escala" data-id="${v}" aria-pressed="${String(escala === v)}">${r}</button>`)}</div></div>
      <span class="legenda-gantt"><i class="lg-normal"></i>Tarefa <i class="lg-critica"></i>Caminho crítico <i class="lg-base"></i>Linha de base <i class="lg-folga"></i>Sem trabalho${d.ausencias?.length ? h` <i class="lg-ausencia"></i>Ausência do responsável` : ''}</span></div>
    <div class="gantt" style="--alt:${ALT}px">
      <div class="g-tabela">
        <div class="g-cab"><span>Tarefa</span><span>Dias</span><span>Início</span><span>Fim</span></div>
        ${d.tarefas.map((t) => h`<div class="g-lin${t.resumo ? ' resumo' : ''}${t.atrasada ? ' atrasada' : ''}">
          <a href="#" data-acao="tarefa" data-id="${t.id}" style="padding-left:${8 + nivel(t) * 16}px" title="${t.nome}">${t.nome}</a>
          <span class="num">${t.marco ? '◆' : t.duracao}</span><span>${t.inicio ? dataBR(t.inicio).slice(0, 5) : '—'}</span><span>${t.fim ? dataBR(t.fim).slice(0, 5) : '—'}</span></div>`)}
      </div>
      <div class="g-grafico" tabindex="0" aria-label="Gráfico de Gantt (role para os lados)">
        <div class="g-escala" style="width:${largura}px">
          <div class="g-meses">${meses.map((m) => h`<span style="left:${(m.n - ini) * L}px">${m.rotulo}</span>`)}</div>
          <div class="g-dias">${dias}</div>
        </div>
        <div class="g-corpo" style="width:${largura}px;height:${alturaTotal}px">
          ${fundo}
          ${hoje >= ini && hoje <= fim ? h`<i class="g-hoje" style="left:${(hoje - ini) * L + L / 2}px" title="Hoje"></i>` : ''}
          ${seguro(`<svg class="g-setas" width="${largura}" height="${alturaTotal}" aria-hidden="true"><defs><marker id="seta" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 L8 4 L0 8 z"/></marker></defs>${setas}</svg>`)}
          ${barras}
        </div>
      </div>
    </div>`;
}

function quadro(d) {
  const folhas = d.tarefas.filter((t) => !t.resumo);
  const pode = (t) => d.papeis.edita || t.responsavel_id === d.papeis.usuario_id;
  const ativo = d.projeto.ativo !== false;
  const fases = new Map(d.tarefas.filter((t) => t.resumo).map((t) => [t.id, t.nome]));
  return h`<p class="nota">Arraste o cartão para outra coluna (ou use os botões) para mudar a situação. Você move as suas tarefas; o Gerente, o Diretor e a Engenharia movem todas.</p>
    <div class="quadro">${Object.entries(SITUACAO).map(([s, rotulo]) => {
      const cartoes = folhas.filter((t) => t.situacao === s);
      return h`<section class="quadro-coluna" data-coluna="${s}" aria-label="${rotulo}"><h2>${rotulo} <span class="cont">${cartoes.length}</span></h2>
        ${cartoes.map((t) => {
          const mexe = ativo && pode(t);
          const outros = Object.keys(SITUACAO).filter((o) => o !== s);
          return h`<article class="cartao${t.atrasada ? ' atrasada' : ''}${t.critica ? ' critica' : ''}" ${mexe ? seguro('draggable="true"') : ''} data-id="${t.id}">
            <a href="#" data-acao="tarefa" data-id="${t.id}" class="forte">${t.nome}</a>
            ${t.pai_id && fases.get(t.pai_id) ? h`<span class="sub">${fases.get(t.pai_id)}</span>` : ''}
            <span class="sub">${t.responsavel_nome || 'Sem responsável'} · ${t.fim ? `até ${dataBR(t.fim)}` : 'sem data'}</span>
            <div class="cartao-pe">${seloConferencia(t.conferencia)}${t.atrasada ? h`<span class="selo vermelho">Atrasada</span>` : ''}${t.critica ? h`<span class="selo ambar">Crítica</span>` : ''}${t.comentarios ? h`<span class="sub">${t.comentarios} coment.</span>` : ''}${t.compras.some((c) => c.aviso) ? h`<span class="selo vermelho">Compra</span>` : ''}
              ${mexe ? outros.map((o) => h`<button type="button" class="btn btn-pequeno" data-acao="andar" data-id="${t.id}:${o}" title="Mover para ${SITUACAO[o]}">${SITUACAO[o]}</button>`) : ''}</div>
          </article>`;
        })}</section>`;
    })}</div>`;
}

function listaTarefas(d) {
  const edita = d.papeis.edita;
  const m = new Map(d.tarefas.map((o) => [o.id, o]));
  const nivel = (t) => { let n = 0; let p = t; while (p?.pai_id && n < 10) { p = m.get(p.pai_id); n++; } return n; };
  return tabela({
    linhas: d.tarefas,
    classeLinha: (t) => (t.atrasada ? 'atrasada' : t.resumo ? 'resumo' : ''),
    colunas: [
      { titulo: 'Tarefa', valor: (t) => h`<span style="padding-left:${nivel(t) * 16}px"><a href="#" data-acao="tarefa" data-id="${t.id}" class="forte">${t.nome}</a></span>${t.critica ? h` <span class="selo ambar">Crítica</span>` : ''}` },
      { titulo: 'Responsável', valor: (t) => t.responsavel_nome || '—' },
      { titulo: 'Dias', classe: 'num', valor: (t) => (t.marco ? 'Marco' : t.duracao) },
      { titulo: 'Início', valor: (t) => (t.inicio ? dataBR(t.inicio) : '—') },
      { titulo: 'Fim', valor: (t) => h`${t.fim ? dataBR(t.fim) : '—'}${t.base_fim && t.base_fim !== t.fim ? h`<span class="sub">base ${dataBR(t.base_fim)}</span>` : ''}` },
      { titulo: 'Situação', valor: (t) => h`${seloSituacao(t.situacao)} ${seloConferencia(t.conferencia)}<span class="sub">${t.progresso}%</span>` },
      { titulo: 'Horas', classe: 'num', valor: (t) => (Number(t.horas_aprovadas) || Number(t.horas_aguardando) ? h`${horas(t.horas_aprovadas)}${Number(t.horas_aguardando) ? h`<span class="sub">+${num(t.horas_aguardando)} aguardando</span>` : ''}` : '—') },
      edita && { titulo: '', valor: (t) => acoes([{ acao: 'editar', id: t.id, rotulo: 'Editar' }], [
        { acao: 'mover', id: `${t.id}:cima`, rotulo: 'Subir' }, { acao: 'mover', id: `${t.id}:baixo`, rotulo: 'Descer' },
        { acao: 'mover', id: `${t.id}:entrar`, rotulo: 'Pôr dentro da fase de cima' }, t.pai_id && { acao: 'mover', id: `${t.id}:sair`, rotulo: 'Tirar da fase' },
      ]) },
    ].filter(Boolean),
  });
}

function horasDoProjeto(d) {
  const folhas = d.tarefas.filter((t) => !t.resumo && (Number(t.horas_aprovadas) || Number(t.horas_aguardando) || t.horas_previstas));
  return h`<p class="nota">Horas lançadas pelas pessoas nas tarefas (Banco de Horas › Horas nos projetos). Quem aprova é o Gerente do projeto, em Aprovações › Horas.${d.papeis.ve_custo ? ' O custo usa o valor da hora de cada pessoa (salário ÷ 220), cadastrado pelo RH.' : ''}</p>
    ${tabela({
      linhas: folhas,
      vazio: 'Nenhuma hora lançada neste projeto.',
      colunas: [
        { titulo: 'Tarefa', valor: (t) => h`<a href="#" data-acao="tarefa" data-id="${t.id}">${t.nome}</a>` },
        { titulo: 'Previstas', classe: 'num', valor: (t) => (t.horas_previstas ? horas(t.horas_previstas) : '—') },
        { titulo: 'Aprovadas', classe: 'num', valor: (t) => horas(t.horas_aprovadas) },
        { titulo: 'Aguardando', classe: 'num', valor: (t) => (Number(t.horas_aguardando) ? horas(t.horas_aguardando) : '—') },
        d.papeis.ve_custo && { titulo: 'Custo de HH', classe: 'num', valor: (t) => moeda(t.custo) },
      ].filter(Boolean),
    })}`;
}

// ---------------- Horas nos projetos (Meu RH › Horas nos projetos) ----------------

export async function telaHoras(el, { tarefaInicial = null } = {}) {
  let mes = mesISO();
  const carregar = async () => {
    const { horas: lista } = await api(`/api/eng/horas?mes=${mes}`);
    const total = lista.filter((x) => x.estado !== 'RECUSADA').reduce((s, x) => s + Number(x.horas), 0);
    el.innerHTML = h`<div class="filtros"><label>Mês<input type="month" data-mes value="${mes}"></label><span class="espaco"></span>
        <button class="btn btn-principal" data-acao="lancar">Lançar horas</button></div>
      <p class="nota">Lance as horas trabalhadas em cada tarefa dos projetos. O Gerente do projeto aprova; as horas aprovadas viram o custo de HH do projeto.</p>
      ${numeros([['Horas no mês', horas(total)], ['Aguardando aprovação', String(lista.filter((x) => x.estado === 'AGUARDANDO').length)], ['Recusadas', String(lista.filter((x) => x.estado === 'RECUSADA').length)]])}
      ${tabela({
        linhas: lista,
        vazio: 'Nenhuma hora lançada neste mês.',
        colunas: [
          { titulo: 'Dia', ordem: (x) => x.data, valor: (x) => dataBR(x.data) },
          { titulo: 'Tarefa', valor: (x) => h`<a href="#/cronograma?id=${x.centro_id}&tarefa=${x.tarefa_id}">${x.tarefa}</a><span class="sub">${x.projeto}</span>` },
          { titulo: 'Horas', classe: 'num', valor: (x) => horas(x.horas) },
          { titulo: 'O que foi feito', valor: (x) => x.descricao || '—' },
          { titulo: 'Situação', valor: (x) => ({ AGUARDANDO: h`<span class="selo off">Aguardando</span>`, APROVADA: h`<span class="selo">Aprovada</span><span class="sub">${x.decidido_por_nome || ''}</span>`, RECUSADA: h`<span class="selo vermelho">Recusada</span><span class="sub">${x.motivo}</span>` }[x.estado]) },
          { titulo: '', valor: (x) => (x.estado !== 'APROVADA' ? acoes([{ acao: 'editar', id: x.id, rotulo: x.estado === 'RECUSADA' ? 'Corrigir e reenviar' : 'Editar' }], [{ acao: 'excluir', id: x.id, rotulo: 'Excluir', perigo: true }]) : '') },
        ],
      })}`.toString();
    el.querySelector('[data-mes]').addEventListener('change', async (ev) => { if (ev.target.value) { mes = ev.target.value; await carregar(); } });
    return lista;
  };
  const form = async (x = {}) => {
    const tarefas = await api('/api/eng/horas/tarefas');
    const opcoes = tarefas.map((t) => ({ valor: t.id, rotulo: `${t.nome}`, grupo: `${t.projeto}${t.minha ? '' : ''}` }));
    if (x.tarefa_id && !opcoes.some((o) => String(o.valor) === String(x.tarefa_id))) opcoes.unshift({ valor: x.tarefa_id, rotulo: x.tarefa, grupo: x.projeto });
    if (!opcoes.length) { avisar('Nenhuma tarefa aberta nos projetos que você acompanha.', 'erro'); return; }
    await pedir(formulario, {
      titulo: x.id ? 'Editar horas' : 'Lançar horas',
      campos: [
        { nome: 'tarefa_id', rotulo: 'Tarefa', tipo: 'select', opcoes, obrigatorio: true, largo: true },
        { nome: 'data', rotulo: 'Dia', tipo: 'data', obrigatorio: true },
        { nome: 'horas', rotulo: 'Horas', tipo: 'decimal', obrigatorio: true, ajuda: 'Ex.: 1,5 para uma hora e meia.' },
        { nome: 'descricao', rotulo: 'O que foi feito', tipo: 'textarea', max: 1000 },
      ],
      valores: { tarefa_id: x.tarefa_id || tarefaInicial || '', data: x.data || hojeISO(), horas: x.horas || '', descricao: x.descricao || '' },
      aoEnviar: (dados, opId) => api(x.id ? `/api/eng/horas/${x.id}` : '/api/eng/horas', { metodo: x.id ? 'PUT' : 'POST', dados: { ...dados, versao: x.versao }, opId }),
    });
    avisar(x.id ? 'Horas salvas e reenviadas para aprovação.' : 'Horas lançadas. O Gerente do projeto aprova.');
    await carregar();
  };
  let lista = await carregar();
  clicar(el, {
    lancar: () => form(),
    editar: async (hid) => { lista = await carregar(); return form(lista.find((x) => String(x.id) === String(hid))); },
    excluir: async (hid) => {
      await pedir(confirmar, { titulo: 'Excluir este lançamento de horas?', botao: 'Excluir', perigo: true, aoEnviar: (_m, opId) => api(`/api/eng/horas/${hid}`, { metodo: 'DELETE', dados: {}, opId }) });
      avisar('Lançamento excluído.');
      await carregar();
    },
  });
  if (tarefaInicial) form().catch(() => {});
  return { recarregar: carregar };
}

// ---------------- Aprovações › Horas ----------------

export async function aprovarHoras(el) {
  const carregar = async () => {
    const lista = await api('/api/eng/horas/aprovar');
    el.innerHTML = lista.length ? h`<div class="filtros"><span data-n class="sub">Marque as horas e decida de uma vez.</span><span class="espaco"></span>
        <button class="btn" data-acao="recusar">Recusar marcadas</button><button class="btn btn-principal" data-acao="aprovar">Aprovar marcadas</button></div>
      ${tabela({
        linhas: lista, selecionar: true,
        colunas: [
          { titulo: 'Pessoa', valor: (x) => h`<strong>${x.pessoa}</strong><span class="sub">você aprova como ${x.papel}</span>` },
          { titulo: 'Projeto e tarefa', valor: (x) => h`<a href="#/cronograma?id=${x.centro_id}&tarefa=${x.tarefa_id}">${x.tarefa}</a><span class="sub">${x.projeto}</span>` },
          { titulo: 'Dia', valor: (x) => dataBR(x.data) },
          { titulo: 'Horas', classe: 'num', valor: (x) => horas(x.horas) },
          { titulo: 'O que foi feito', valor: (x) => x.descricao || '—' },
        ],
      })}`.toString()
      : h`<div class="bloco vazio-grande"><strong>Nenhuma hora esperando por você.</strong><p>As horas lançadas nos projetos em que você é Gerente (ou Diretor, quando o Gerente lançou) aparecem aqui.</p></div>`.toString();
  };
  const decidir = async (aprovar) => {
    const ids = selecionados(el);
    if (!ids.length) { avisar('Marque as horas primeiro.', 'erro'); return; }
    if (aprovar) {
      await api('/api/eng/horas/decidir', { metodo: 'POST', dados: { ids, aprovar: true } });
      avisar(`${ids.length} ${ids.length === 1 ? 'lançamento aprovado' : 'lançamentos aprovados'}.`);
    } else {
      await pedir(formulario, { titulo: `Recusar ${ids.length} ${ids.length === 1 ? 'lançamento' : 'lançamentos'}`, descricao: 'A pessoa recebe o motivo e pode corrigir e reenviar.', campos: [{ nome: 'motivo', rotulo: 'Motivo', obrigatorio: true, largo: true, max: 500 }],
        botao: 'Recusar', perigo: true, aoEnviar: (dados, opId) => api('/api/eng/horas/decidir', { metodo: 'POST', dados: { ids, aprovar: false, motivo: dados.motivo }, opId }) });
      avisar('Horas recusadas.');
    }
    await carregar();
  };
  clicar(el, { aprovar: () => decidir(true), recusar: () => decidir(false) });
  await carregar();
  return { recarregar: carregar };
}

// ---------------- ADM › Feriados ----------------

const ABRANGENCIA = { NACIONAL: 'Nacional', ESTADUAL: 'Estadual (RJ)', MUNICIPAL: 'Municipal (São Gonçalo)', EMPRESA: 'Da empresa' };

export const feriados = {
  titulo: 'Feriados',
  adm: true,
  entidades: ['feriado'],
  async montar(el) {
    let ano = Number(hojeISO().slice(0, 4));
    let lista = [];
    const campos = (padrao) => [
      { nome: 'data', rotulo: 'Data', tipo: 'data', obrigatorio: true, desabilitado: padrao, ajuda: padrao ? 'A data dos feriados padrão vem da lei; para trocar, desligue e inclua outro.' : '' },
      { nome: 'nome', rotulo: 'Nome', obrigatorio: true },
      { nome: 'abrangencia', rotulo: 'Abrangência', tipo: 'select', vazio: false, opcoes: Object.entries(ABRANGENCIA).map(([valor, rotulo]) => ({ valor, rotulo })) },
      { nome: 'conta', rotulo: 'Conta como feriado (sem trabalho)', tipo: 'checkbox' },
      { nome: 'internacional', rotulo: 'Data mundial (também feriado aqui)', tipo: 'checkbox' },
      { nome: 'conferir', rotulo: 'Conferir (a lei não foi confirmada)', tipo: 'checkbox' },
      { nome: 'observacao', rotulo: 'Observação', largo: true, max: 300 },
    ];
    const carregar = async () => {
      lista = (await api(`/api/feriados?ano=${ano}`)).feriados;
      el.innerHTML = h`${cabecalho('Feriados', 'O calendário de feriados usado nos cronogramas (dias sem trabalho) e no banco de horas do RH. Já vem com os feriados nacionais, os do estado do Rio de Janeiro e os de São Gonçalo.',
        h`<button class="btn" data-acao="padroes">Preencher os padrões de ${ano}</button><button class="btn btn-principal" data-acao="novo">Incluir feriado</button>`)}
        <div class="filtros"><button class="btn" data-acao="ano" data-id="${ano - 1}">← ${ano - 1}</button><strong>${ano}</strong><button class="btn" data-acao="ano" data-id="${ano + 1}">${ano + 1} →</button></div>
        ${lista.some((f) => f.conferir && f.conta) ? h`<p class="nota alerta">Há datas marcadas "conferir": a pesquisa não confirmou a lei. Confira e desmarque (ou desligue a data).</p>` : ''}
        ${tabela({
          linhas: lista,
          vazio: 'Nenhum feriado neste ano. Use "Preencher os padrões".',
          classeLinha: (f) => (f.conta ? '' : 'off'),
          colunas: [
            { titulo: 'Data', ordem: (f) => f.data, valor: (f) => h`${dataBR(f.data)}<span class="sub">${['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'][new Date(`${f.data}T00:00:00Z`).getUTCDay()]}</span>` },
            { titulo: 'Feriado', valor: (f) => h`<strong>${f.nome}</strong>${f.observacao ? h`<span class="sub">${f.observacao}</span>` : ''}` },
            { titulo: 'Abrangência', valor: (f) => h`${ABRANGENCIA[f.abrangencia]}${f.internacional ? h` <span class="selo azul">Mundial</span>` : ''}` },
            { titulo: 'Situação', valor: (f) => h`${f.conta ? h`<span class="selo">Conta</span>` : h`<span class="selo off">Não conta</span>`}${f.conferir ? h` <span class="selo ambar">Conferir</span>` : ''}` },
            { titulo: '', valor: (f) => acoes([{ acao: 'editar', id: f.id, rotulo: 'Editar' }]) },
          ],
        })}`.toString();
    };
    clicar(el, {
      ano: async (a) => { ano = Number(a); await carregar(); },
      novo: async () => {
        await pedir(formulario, { titulo: 'Incluir feriado', campos: campos(false), valores: { abrangencia: 'EMPRESA', conta: true },
          aoEnviar: (dados, opId) => api('/api/feriados', { metodo: 'POST', dados, opId }) });
        avisar('Feriado incluído. Os cronogramas foram recalculados.');
        await carregar();
      },
      editar: async (fid) => {
        const f = lista.find((x) => String(x.id) === String(fid));
        await pedir(formulario, { titulo: `Editar: ${f.nome}`, campos: campos(f.padrao), valores: f,
          aoEnviar: (dados, opId) => api(`/api/feriados/${fid}`, { metodo: 'PUT', dados: { ...f, ...dados, versao: f.versao }, opId }) });
        avisar('Feriado salvo. Os cronogramas foram recalculados.');
        await carregar();
      },
      padroes: async () => {
        const r = await api('/api/feriados/padroes', { metodo: 'POST', dados: { ano } });
        avisar(r.novos ? `${r.novos} feriados incluídos.` : 'Os feriados padrão deste ano já estavam no calendário.');
        await carregar();
      },
    });
    await carregar();
    return { recarregar: carregar };
  },
};

// ---------------- Financeiro › HH dos projetos ----------------

export const finHH = {
  titulo: 'HH dos projetos',
  entidades: ['hh', 'eng_horas'],
  async montar(el) {
    let mes = mesISO();
    const carregar = async () => {
      const d = await api(`/api/fin/hh?mes=${mes}`);
      const total = d.linhas.reduce((s, l) => s + Number(l.valor || 0), 0);
      const grava = Boolean(estado.papeis?.fin_grava);
      el.innerHTML = h`${cabecalho('HH dos projetos', 'Custo das horas aprovadas nos projetos (horas × valor da hora de cada pessoa, salário ÷ 220). Fechar o mês lança um valor por projeto: débito em Mão de obra de projetos (HH), com o projeto, e crédito na redutora da despesa com pessoal. O salário e o total da DRE não mudam; o custo passa para o lucro do projeto.')}
        <div class="filtros"><label>Mês<input type="month" data-mes value="${mes}"></label><span class="espaco"></span>
          ${grava && d.linhas.length ? h`<button class="btn btn-principal" data-acao="fechar">Fechar o HH de ${mes.split('-').reverse().join('/')}</button>` : ''}</div>
        ${d.aguardando ? h`<p class="nota alerta">${d.aguardando} ${d.aguardando === 1 ? 'lançamento de horas ainda espera' : 'lançamentos de horas ainda esperam'} aprovação neste mês e não entram no fechamento.</p>` : ''}
        ${d.sem_valor.length ? h`<p class="nota alerta">Sem salário cadastrado no RH nas datas das horas: ${d.sem_valor.join(', ')}. O mês só fecha depois que o RH cadastrar.</p>` : ''}
        <section class="bloco"><h2>Para fechar (aprovadas e ainda abertas)</h2>
        ${tabela({
          linhas: d.linhas.map((l, i) => ({ ...l, id: i })),
          vazio: 'Nenhuma hora aprovada e aberta neste mês.',
          colunas: [
            { titulo: 'Projeto', valor: (l) => h`<strong>${l.projeto}</strong><span class="sub">${l.projeto_codigo || ''}</span>` },
            { titulo: 'Pessoa', valor: (l) => l.pessoa },
            { titulo: 'Horas', classe: 'num', valor: (l) => horas(l.horas) },
            { titulo: 'Valor', classe: 'num', valor: (l) => (l.sem_valor ? h`<span class="selo vermelho">sem salário</span>` : moeda(l.valor)) },
          ],
        })}
        ${d.linhas.length ? h`<p class="total">Total: <strong>${moeda(total)}</strong></p>` : ''}</section>
        <section class="bloco"><h2>Fechamentos do mês</h2>
        ${tabela({
          linhas: d.fechamentos,
          vazio: 'Nenhum fechamento neste mês.',
          colunas: [
            { titulo: 'Projeto', valor: (f) => f.projeto },
            { titulo: 'Horas', classe: 'num', valor: (f) => horas(f.horas) },
            { titulo: 'Valor', classe: 'num', valor: (f) => moeda(f.valor) },
            { titulo: 'Situação', valor: (f) => (f.estado === 'LANCADO' ? h`<span class="selo">Lançado</span><span class="sub">${f.criado_por_nome} · ${dataHora(f.criado_em)}</span>` : h`<span class="selo off">Estornado</span><span class="sub">${f.motivo_estorno}</span>`) },
            { titulo: '', valor: (f) => (grava && f.estado === 'LANCADO' ? acoes([], [{ acao: 'estornar', id: f.id, rotulo: 'Reabrir (estornar)', perigo: true }]) : '') },
          ],
        })}</section>
        <section class="bloco"><h2>Custo de HH por projeto (todos os meses lançados)</h2>
        ${tabela({ linhas: d.por_projeto, vazio: 'Nenhum HH lançado ainda.', colunas: [
          { titulo: 'Projeto', valor: (p) => h`${p.nome}<span class="sub">${p.codigo || ''}</span>` },
          { titulo: 'Horas', classe: 'num', valor: (p) => horas(p.horas) },
          { titulo: 'Custo de HH', classe: 'num', valor: (p) => moeda(p.valor) },
        ] })}</section>`.toString();
      el.querySelector('[data-mes]').addEventListener('change', async (ev) => { if (ev.target.value) { mes = ev.target.value; await carregar(); } });
    };
    clicar(el, {
      fechar: async () => {
        await pedir(confirmar, { titulo: `Fechar o HH de ${mes.split('-').reverse().join('/')}?`, descricao: 'Lança um valor por projeto no último dia do mês e congela o valor da hora de cada lançamento. Horas novas nesse mês e projeto ficam bloqueadas até reabrir.', botao: 'Fechar o mês',
          aoEnviar: (_m, opId) => api('/api/fin/hh/fechar', { metodo: 'POST', dados: { mes }, opId }) });
        avisar('HH do mês fechado.');
        await carregar();
      },
      estornar: async (fid) => {
        await pedir(confirmar, { titulo: 'Reabrir este fechamento?', descricao: 'O lançamento é estornado (nada é apagado) e as horas voltam a ficar abertas.', botao: 'Reabrir', perigo: true, motivo: 'Motivo do estorno',
          aoEnviar: (motivo, opId) => api(`/api/fin/hh/${fid}/estornar`, { metodo: 'POST', dados: { motivo }, opId }) });
        avisar('Fechamento estornado.');
        await carregar();
      },
    });
    await carregar();
    return { recarregar: carregar };
  },
};

