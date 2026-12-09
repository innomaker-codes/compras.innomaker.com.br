// RH (docs/rh.md): a Central de RH trazida do "Sistema Innomaker".
//  - RH (só o grupo RH): funcionários, salário, jornada, ponto e banco de horas de cada pessoa, pedidos,
//    folha do mês e ajustes.
//  - Meu RH (cada pessoa): o próprio banco de horas, os pedidos (férias, folga, atestado, prova) e as
//    horas lançadas nos projetos.
//  - Aprovações › Folgas e férias e Aprovações › Folha do mês.
import {
  api, h, avisar, formulario, confirmar, painel, tabela, acoes, cabecalho, abas, numeros, dataBR, dataHora, moeda, num,
  hojeISO, mesISO, opcoesPessoas,
} from '../ui.js';
import { pedir, clicar, telaHoras } from './engenharia.js';

const VINCULO = { CLT: 'CLT', ESTAGIO: 'Estágio', PJ: 'PJ', BOLSISTA: 'Bolsista' };
const TIPO = { FERIAS: 'Férias', FOLGA: 'Folga do banco', ATESTADO: 'Atestado', PROVA: 'Dia de prova' };
const ESTADO = {
  PENDENTE_RH: ['Com o RH', 'off'], PENDENTE_GESTOR: ['Com o Gestor', 'off'], PENDENTE_DIRETOR: ['Com o Diretor', 'off'],
  APROVADO: ['Aprovado', ''], RECUSADO: ['Recusado', 'vermelho'], CANCELADO: ['Cancelado', 'off'],
};
const SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const DIAS = [['0', 'Dom'], ['1', 'Seg'], ['2', 'Ter'], ['3', 'Qua'], ['4', 'Qui'], ['5', 'Sex'], ['6', 'Sáb']];
const hm = (min) => {
  if (min == null) return '—';
  const a = Math.abs(Math.round(min));
  return `${min < 0 ? '−' : min > 0 ? '+' : ''}${Math.floor(a / 60)}h${String(a % 60).padStart(2, '0')}`;
};
const hmSemSinal = (min) => (min ? `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}` : '—');
const seloEstado = (e) => h`<span class="selo ${ESTADO[e][1]}">${ESTADO[e][0]}</span>`;
const periodo = (p) => `${dataBR(p.inicio)}${p.fim !== p.inicio ? ` a ${dataBR(p.fim)}` : ''}${p.horas ? ` · ${num(p.horas)} h` : ''}`;
const mesBR = (m) => m.split('-').reverse().join('/');

// ---------------- Banco de horas (o da pessoa ou, para o RH, o de qualquer funcionário) ----------------

async function telaBanco(el, { usuarioId = null } = {}) {
  let mes = mesISO();
  let d;
  const carregar = async () => {
    d = await api(`/api/rh/banco?mes=${mes}${usuarioId ? `&usuario_id=${usuarioId}` : ''}`);
    const altera = d.papeis.altera;
    el.innerHTML = h`<div class="filtros"><label>Mês<input type="month" data-mes value="${mes}"></label>
        <span class="sub">${d.funcionario.nome} · ${d.funcionario.cargo || 'sem cargo'} · ${VINCULO[d.funcionario.vinculo]}</span><span class="espaco"></span>
        ${altera ? h`<button class="btn" data-acao="ajuste">Ajuste no banco</button><button class="btn btn-principal" data-acao="ponto" data-id="${hojeISO()}">Lançar ponto</button>` : ''}</div>
      ${numeros([
        ['Saldo do banco', hm(d.saldo), d.inicio_banco ? `desde ${dataBR(d.inicio_banco)} até ${dataBR(d.ate)}` : 'ainda sem ponto lançado'],
        ['Saldo no mês', hm(d.periodo.saldo)],
        ['Previsto no mês', hmSemSinal(d.periodo.previsto)],
        ['Trabalhado', hmSemSinal(d.periodo.trabalhado), d.periodo.creditado !== d.periodo.trabalhado ? `${hmSemSinal(d.periodo.creditado)} com as horas em dobro` : ''],
        ['Abonado', hmSemSinal(d.periodo.abono), 'feriados, férias, folgas e atestados'],
      ])}
      ${d.creditos_lista.length ? h`<p class="nota">Créditos e débitos no mês: ${d.creditos_lista.map((c) => `${dataBR(c.data)} ${Number(c.horas) > 0 ? '+' : ''}${num(c.horas)} h (${c.motivo || c.tipo})`).join(' · ')}</p>` : ''}
      ${tabela({
        linhas: d.dias.map((x) => ({ ...x, id: x.data })),
        classeLinha: (x) => (x.feriado ? 'off' : x.saldo < 0 ? 'atrasada' : ''),
        colunas: [
          { titulo: 'Dia', valor: (x) => h`${dataBR(x.data).slice(0, 5)}<span class="sub">${SEMANA[new Date(`${x.data}T00:00:00Z`).getUTCDay()]}</span>` },
          { titulo: 'Marcações', valor: (x) => (x.marcacoes.length ? h`${x.marcacoes.map((m) => `${m.tipo === 'ENTRADA' ? '▸' : '◂'} ${m.hora}`).join('  ')}${x.observacao ? h`<span class="sub">${x.observacao}</span>` : ''}` : h`<span class="sub">—</span>`) },
          { titulo: 'Previsto', classe: 'num', valor: (x) => hmSemSinal(x.previsto) },
          { titulo: 'Trabalhado', classe: 'num', valor: (x) => h`${hmSemSinal(x.trabalhado)}${x.dobra && x.trabalhado ? h`<span class="sub">em dobro</span>` : ''}` },
          { titulo: 'Abono', valor: (x) => (x.abono ? h`${hmSemSinal(x.abono)}<span class="sub">${[x.feriado ? 'feriado' : '', ...x.pedidos.map((p) => TIPO[p].toLowerCase())].filter(Boolean).join(', ')}</span>` : '—') },
          { titulo: 'Saldo', classe: 'num', valor: (x) => (x.saldo == null ? h`<span class="sub">${x.data > hojeISO() || x.data === hojeISO() ? 'ainda não conta' : 'antes do banco'}</span>` : hm(x.saldo)) },
          altera && { titulo: '', valor: (x) => (x.data <= hojeISO() ? acoes([{ acao: 'ponto', id: x.data, rotulo: x.marcacoes.length ? 'Corrigir' : 'Lançar' }]) : '') },
        ].filter(Boolean),
      })}`.toString();
    el.querySelector('[data-mes]').addEventListener('change', async (ev) => { if (ev.target.value) { mes = ev.target.value; await carregar(); } });
  };
  clicar(el, {
    ponto: async (data) => {
      const dia = d.dias.find((x) => x.data === data) || { marcacoes: [], observacao: '' };
      // Até 4 pares de entrada e saída (o almoço é marcado: saída e nova entrada).
      const pares = [0, 1, 2, 3].map((k) => ({ e: dia.marcacoes.filter((m) => m.tipo === 'ENTRADA')[k]?.hora || '', s: dia.marcacoes.filter((m) => m.tipo === 'SAIDA')[k]?.hora || '' }));
      const campos = [{ nome: 'data', rotulo: 'Dia', tipo: 'data', obrigatorio: true }];
      pares.forEach((_, k) => campos.push({ nome: `e${k}`, rotulo: `Entrada ${k + 1}`, placeholder: 'HH:MM' }, { nome: `s${k}`, rotulo: `Saída ${k + 1}`, placeholder: 'HH:MM' }));
      campos.push({ nome: 'observacao', rotulo: 'Observação', largo: true, max: 300 });
      const valores = { data, observacao: dia.observacao };
      pares.forEach((p, k) => { valores[`e${k}`] = p.e; valores[`s${k}`] = p.s; });
      await pedir(formulario, {
        titulo: `Ponto de ${d.funcionario.nome}`, descricao: 'Deixe tudo vazio para apagar o ponto do dia. Saída antes da entrada conta como trabalho depois da meia-noite.',
        campos, valores, largo: true,
        aoEnviar: (dados, opId) => {
          const marcacoes = [];
          [0, 1, 2, 3].forEach((k) => {
            if (dados[`e${k}`]) marcacoes.push({ hora: dados[`e${k}`].trim(), tipo: 'ENTRADA' });
            if (dados[`s${k}`]) marcacoes.push({ hora: dados[`s${k}`].trim(), tipo: 'SAIDA' });
          });
          return api('/api/rh/ponto', { metodo: 'PUT', dados: { usuario_id: d.funcionario.usuario_id, data: dados.data, marcacoes, observacao: dados.observacao }, opId });
        },
      });
      avisar('Ponto salvo.');
      await carregar();
    },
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

// ---------------- Pedidos ----------------

function tabelaPedidos(lista, { mostraPessoa = false, decide = false } = {}) {
  return tabela({
    linhas: lista,
    vazio: 'Nenhum pedido.',
    colunas: [
      mostraPessoa && { titulo: 'Pessoa', ordem: (p) => p.pessoa, valor: (p) => h`<strong>${p.pessoa}</strong>` },
      { titulo: 'Pedido', valor: (p) => h`${TIPO[p.tipo]}<span class="sub">${periodo(p)}</span>` },
      { titulo: 'Situação', valor: (p) => h`${seloEstado(p.estado)}${p.estado === 'PENDENTE_GESTOR' && p.gestor_nome ? h`<span class="sub">${p.gestor_nome}</span>` : ''}${p.estado === 'PENDENTE_DIRETOR' ? h`<span class="sub">${p.diretor_nome || 'ADM'}</span>` : ''}` },
      { titulo: 'Observação', valor: (p) => h`${p.motivo || '—'}${p.documento_id ? h`<span class="sub"><a href="/api/documentos/${p.documento_id}" target="_blank" rel="noopener">Comprovante</a></span>` : ''}` },
      { titulo: 'Histórico', valor: (p) => h`<span class="sub">${(p.historico || []).map((x) => `${x.acao} (${x.quem}, ${dataHora(x.quando)})${x.motivo ? `: ${x.motivo}` : ''}`).join(' · ')}</span>` },
      { titulo: '', valor: (p) => acoes([
        decide && { acao: 'aprovarPedido', id: `${p.id}:${p.versao}`, rotulo: 'Aprovar', principal: true },
        decide && { acao: 'recusarPedido', id: `${p.id}:${p.versao}`, rotulo: 'Recusar' },
      ], [p.pode_cancelar && { acao: 'cancelarPedido', id: `${p.id}:${p.estado}`, rotulo: 'Cancelar pedido', perigo: true }]) },
    ].filter(Boolean),
  });
}

const acoesPedidos = (recarregar) => ({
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

export const meuRh = {
  titulo: 'Meu RH',
  entidades: ['rh', 'rh_pedido', 'eng_horas'],
  async montar(el, params) {
    let aba = params.get('aba') || 'banco';
    const tarefa = params.get('tarefa');
    let filho = null;
    const eu = await api('/api/rh/eu');
    const desenhar = async () => {
      const f = eu.funcionario;
      el.innerHTML = h`${cabecalho('Meu RH', f ? h`${f.cargo || 'Funcionário'}${f.setor ? ` · ${f.setor}` : ''} · ${VINCULO[f.vinculo]}${f.admissao ? ` · desde ${dataBR(f.admissao)}` : ''}${f.gestor ? ` · Gestor: ${f.gestor}` : ''}` : 'Seu banco de horas, seus pedidos e as horas nos projetos.')}
        ${abas([['banco', 'Banco de horas'], ['pedidos', 'Pedidos'], ['horas', 'Horas nos projetos']], aba)}<div data-aba></div>`.toString();
      const alvo = el.querySelector('[data-aba]');
      if (aba === 'horas') { filho = await telaHoras(alvo, { tarefaInicial: tarefa }); return; }
      if (!f) {
        alvo.innerHTML = h`<div class="bloco vazio-grande"><strong>Você ainda não tem cadastro no RH.</strong><p>Peça ao RH para cadastrar você como funcionário. Enquanto isso, você já pode lançar horas nos projetos.</p></div>`.toString();
        filho = null;
        return;
      }
      if (aba === 'banco') filho = await telaBanco(alvo);
      if (aba === 'pedidos') filho = await meusPedidos(alvo, eu);
    };
    clicar(el, { aba: async (a) => { if (a !== aba) { aba = a; await desenhar(); } } });
    await desenhar();
    return { recarregar: () => filho?.recarregar?.() };
  },
};

async function meusPedidos(el, eu) {
  const carregar = async () => {
    const lista = await api('/api/rh/pedidos?escopo=meus');
    const livre = (await api('/api/rh/eu')).saldo;
    el.innerHTML = h`<div class="filtros"><span class="sub">Saldo do banco: <strong>${hm(livre)}</strong>${eu.ferias.length ? ` · férias aprovadas: ${eu.ferias.map((f) => `${f.ano}: ${f.dias} dias`).join(', ')}` : ''}</span><span class="espaco"></span>
        <button class="btn" data-acao="novo" data-id="PROVA">Dia de prova</button>
        <button class="btn" data-acao="novo" data-id="ATESTADO">Enviar atestado</button>
        <button class="btn" data-acao="novo" data-id="FOLGA">Pedir folga</button>
        <button class="btn btn-principal" data-acao="novo" data-id="FERIAS">Pedir férias</button></div>
      <p class="nota">Férias: RH, Gestor e Diretor aprovam (15 dias seguidos, depois de 1 ano da admissão, sem passar de 31/12). Folga: RH e Gestor, e desconta do banco na aprovação. Atestado: o RH confere. Dia de prova: o Gestor aprova (até ${num(eu.limite_prova)} h).</p>
      ${tabelaPedidos(lista)}`.toString();
  };
  const formularios = {
    FERIAS: { titulo: 'Pedir férias', descricao: 'São 15 dias seguidos a partir do primeiro dia.', campos: [{ nome: 'inicio', rotulo: 'Primeiro dia', tipo: 'data', obrigatorio: true }, { nome: 'motivo', rotulo: 'Observação', tipo: 'textarea', max: 1000 }] },
    FOLGA: { titulo: 'Pedir folga do banco de horas', descricao: 'As horas saem do seu saldo quando o Gestor aprovar.', campos: [{ nome: 'inicio', rotulo: 'Dia', tipo: 'data', obrigatorio: true }, { nome: 'horas', rotulo: 'Horas (de meia em meia: 1, 1,5, 8)', tipo: 'decimal', obrigatorio: true }, { nome: 'motivo', rotulo: 'Observação', tipo: 'textarea', max: 1000 }] },
    ATESTADO: { titulo: 'Enviar atestado', descricao: 'Um dia só pode ser em horas; vários dias contam inteiros.', campos: [{ nome: 'inicio', rotulo: 'Primeiro dia', tipo: 'data', obrigatorio: true }, { nome: 'fim', rotulo: 'Último dia', tipo: 'data' }, { nome: 'horas', rotulo: 'Horas (vazio = dia inteiro)', tipo: 'decimal' }, { nome: 'documento_id', rotulo: 'Comprovante (PDF ou foto)', tipo: 'arquivo', docTipo: 'COMPROVANTE', obrigatorio: true }, { nome: 'motivo', rotulo: 'Observação', tipo: 'textarea', max: 1000 }] },
    PROVA: { titulo: 'Dia de prova ou exame', descricao: 'O Gestor aprova.', campos: [{ nome: 'inicio', rotulo: 'Dia', tipo: 'data', obrigatorio: true }, { nome: 'horas', rotulo: 'Horas', tipo: 'decimal', obrigatorio: true }, { nome: 'documento_id', rotulo: 'Comprovante', tipo: 'arquivo', docTipo: 'COMPROVANTE', obrigatorio: true }, { nome: 'motivo', rotulo: 'Observação', tipo: 'textarea', max: 1000 }] },
  };
  clicar(el, {
    novo: async (tipo) => {
      await pedir(formulario, { ...formularios[tipo], botao: 'Enviar pedido', aoEnviar: (dados, opId) => api('/api/rh/pedidos', { metodo: 'POST', dados: { ...dados, tipo }, opId }) });
      avisar('Pedido enviado. Você recebe um aviso a cada decisão.');
      await carregar();
    },
    ...acoesPedidos(() => carregar()),
  });
  await carregar();
  return { recarregar: carregar };
}

// ---------------- RH (grupo RH) ----------------

export const rh = {
  titulo: 'RH',
  entidades: ['rh', 'rh_pedido', 'rh_folha'],
  async montar(el, params) {
    let aba = params.get('aba') || 'funcionarios';
    let pessoa = params.get('pessoa') || '';
    let filho = null;
    const desenhar = async () => {
      el.innerHTML = h`${cabecalho('RH', 'Funcionários, salário, jornada, ponto e banco de horas, pedidos e a folha do mês. Só o grupo RH vê esta área.')}
        ${abas([['funcionarios', 'Funcionários'], ['banco', 'Ponto e banco de horas'], ['pedidos', 'Pedidos'], ['folha', 'Folha do mês'], ['ajustes', 'Ajustes']], aba)}<div data-aba></div>`.toString();
      const alvo = el.querySelector('[data-aba]');
      const telas = { funcionarios, banco: bancoDeTodos, pedidos: pedidosDeTodos, folha, ajustes };
      filho = await telas[aba](alvo, { pessoa, abrirBanco: async (uid) => { pessoa = uid; aba = 'banco'; await desenhar(); } });
    };
    clicar(el, { aba: async (a) => { if (a !== aba) { aba = a; await desenhar(); } } });
    await desenhar();
    return { recarregar: () => filho?.recarregar?.() };
  },
};

async function funcionarios(el, { abrirBanco }) {
  let lista = [];
  const camposCadastro = async (novo) => [
    ...(novo ? [{ nome: 'usuario_id', rotulo: 'Pessoa (quem já entrou no sistema)', tipo: 'select', obrigatorio: true, largo: true, opcoes: (await api('/api/rh/sem-cadastro')).map((p) => ({ valor: p.id, rotulo: `${p.nome} (${p.email})` })) }] : []),
    { nome: 'matricula', rotulo: 'Matrícula (crachá)' },
    { nome: 'cargo', rotulo: 'Cargo' },
    { nome: 'setor', rotulo: 'Setor' },
    { nome: 'vinculo', rotulo: 'Vínculo', tipo: 'select', vazio: false, opcoes: Object.entries(VINCULO).map(([valor, rotulo]) => ({ valor, rotulo })) },
    { nome: 'admissao', rotulo: 'Admissão', tipo: 'data' },
    ...(novo ? [] : [{ nome: 'desligamento', rotulo: 'Desligamento', tipo: 'data' }]),
    { nome: 'gestor_id', rotulo: 'Gestor (aprova folgas e férias)', tipo: 'select', opcoes: await opcoesPessoas(), vazio: 'Sem gestor' },
    { nome: 'diretor_id', rotulo: 'Diretor (aprova férias)', tipo: 'select', opcoes: await opcoesPessoas(), vazio: 'Sem diretor (o ADM aprova)' },
    { nome: 'banco_inicio', rotulo: 'Início do banco de horas', tipo: 'data', ajuda: 'Vazio: conta a partir do primeiro ponto lançado.' },
    ...(novo ? [{ nome: 'salario', rotulo: 'Salário mensal (R$)', tipo: 'moeda' }] : []),
    { nome: 'observacao', rotulo: 'Observação', largo: true, max: 500 },
  ];
  const carregar = async () => {
    lista = await api('/api/rh/funcionarios');
    el.innerHTML = h`<div class="filtros"><span class="sub">${lista.filter((f) => !f.desligamento).length} funcionários ativos</span><span class="espaco"></span>
        <button class="btn btn-principal" data-acao="novo">Incluir funcionário</button></div>
      ${tabela({
        linhas: lista.map((f) => ({ ...f, id: f.usuario_id })),
        vazio: 'Nenhum funcionário cadastrado. Inclua as pessoas que já entraram no sistema.',
        classeLinha: (f) => (f.desligamento ? 'off' : ''),
        colunas: [
          { titulo: 'Pessoa', ordem: (f) => f.nome, valor: (f) => h`<strong>${f.nome}</strong><span class="sub">${f.matricula ? `${f.matricula} · ` : ''}${f.email}</span>` },
          { titulo: 'Cargo', valor: (f) => h`${f.cargo || '—'}<span class="sub">${[f.setor, VINCULO[f.vinculo]].filter(Boolean).join(' · ')}</span>` },
          { titulo: 'Admissão', ordem: (f) => f.admissao || '', valor: (f) => h`${f.admissao ? dataBR(f.admissao) : '—'}${f.desligamento ? h`<span class="sub">desligado em ${dataBR(f.desligamento)}</span>` : ''}` },
          { titulo: 'Aprovam', valor: (f) => h`Gestor: ${f.gestor_nome || '—'}<span class="sub">Diretor: ${f.diretor_nome || 'ADM'}</span>` },
          { titulo: 'Salário', classe: 'num', ordem: (f) => Number(f.salario || 0), valor: (f) => (f.salario ? h`${moeda(f.salario)}<span class="sub">hora ${moeda(Number(f.salario) / 220)}</span>` : h`<span class="selo vermelho">sem salário</span>`) },
          { titulo: '', valor: (f) => acoes([{ acao: 'banco', id: f.usuario_id, rotulo: 'Ponto e banco' }], [
            { acao: 'editar', id: f.usuario_id, rotulo: 'Editar cadastro' }, { acao: 'salarios', id: f.usuario_id, rotulo: 'Salário' }, { acao: 'jornadas', id: f.usuario_id, rotulo: 'Jornada' },
          ]) },
        ],
      })}`.toString();
  };
  clicar(el, {
    banco: (uid) => abrirBanco(uid),
    novo: async () => {
      await pedir(formulario, { titulo: 'Incluir funcionário', descricao: 'A jornada começa como segunda a sexta, 08:00–18:00 com almoço das 12:00 às 13:00; ajuste em Jornada.', campos: await camposCadastro(true), valores: { vinculo: 'CLT' }, largo: true,
        aoEnviar: (dados, opId) => api('/api/rh/funcionarios', { metodo: 'POST', dados, opId }) });
      avisar('Funcionário incluído.');
      await carregar();
    },
    editar: async (uid) => {
      const { funcionario: f } = await api(`/api/rh/funcionarios/${uid}`);
      await pedir(formulario, { titulo: `Cadastro de ${f.nome}`, campos: await camposCadastro(false), valores: f, largo: true,
        aoEnviar: (dados, opId) => api(`/api/rh/funcionarios/${uid}`, { metodo: 'PUT', dados: { ...dados, versao: f.versao }, opId }) });
      avisar('Cadastro salvo.');
      await carregar();
    },
    salarios: async (uid) => {
      const x = await api(`/api/rh/funcionarios/${uid}`);
      await pedir(formulario, {
        titulo: `Salário de ${x.funcionario.nome}`, descricao: 'Cada valor vale a partir da data dele; um aumento não muda o passado. O valor da hora (custo de HH nos projetos) é o salário ÷ 220.',
        campos: [
          { nome: 'historico', tipo: 'html', html: x.salarios.length ? h`<ul class="lista-simples">${x.salarios.map((s) => h`<li>${moeda(s.salario)} desde ${dataBR(s.inicio)} <span class="sub">hora ${moeda(s.valor_hora)}${s.observacao ? ` · ${s.observacao}` : ''}</span></li>`)}</ul>` : h`<p class="sub">Nenhum salário cadastrado.</p>` },
          { nome: 'salario', rotulo: 'Novo salário mensal (R$)', tipo: 'moeda', obrigatorio: true },
          { nome: 'inicio', rotulo: 'Vale a partir de', tipo: 'data', obrigatorio: true },
          { nome: 'observacao', rotulo: 'Observação', largo: true, max: 300 },
        ],
        valores: { inicio: hojeISO() },
        aoEnviar: (dados, opId) => api(`/api/rh/funcionarios/${uid}/salarios`, { metodo: 'POST', dados, opId }),
      });
      avisar('Salário salvo.');
      await carregar();
    },
    jornadas: async (uid) => {
      const x = await api(`/api/rh/funcionarios/${uid}`);
      const atual = x.jornadas[0] || { dias_semana: [1, 2, 3, 4, 5], entrada: '08:00', intervalo_inicio: '12:00', intervalo_fim: '13:00', saida: '18:00' };
      await pedir(formulario, {
        titulo: `Jornada de ${x.funcionario.nome}`, descricao: 'O previsto de cada dia sai da jornada vigente nele (entrada a saída, menos o intervalo).',
        campos: [
          { nome: 'historico', tipo: 'html', html: h`<ul class="lista-simples">${x.jornadas.map((j) => h`<li>Desde ${dataBR(j.inicio)}: ${j.dias_semana.map((dd) => SEMANA[dd]).join(', ')} · ${j.entrada}–${j.saida}${j.intervalo_inicio ? ` (intervalo ${j.intervalo_inicio}–${j.intervalo_fim})` : ''}</li>`)}</ul>` },
          { nome: 'inicio', rotulo: 'Vale a partir de', tipo: 'data', obrigatorio: true },
          { nome: 'dias_semana', rotulo: 'Dias de trabalho', tipo: 'checks', opcoes: DIAS.map(([valor, rotulo]) => ({ valor, rotulo })) },
          { nome: 'entrada', rotulo: 'Entrada', placeholder: 'HH:MM', obrigatorio: true },
          { nome: 'intervalo_inicio', rotulo: 'Início do intervalo', placeholder: 'HH:MM' },
          { nome: 'intervalo_fim', rotulo: 'Fim do intervalo', placeholder: 'HH:MM' },
          { nome: 'saida', rotulo: 'Saída', placeholder: 'HH:MM', obrigatorio: true },
        ],
        valores: { ...atual, inicio: hojeISO(), dias_semana: atual.dias_semana.map(String) },
        aoEnviar: (dados, opId) => api(`/api/rh/funcionarios/${uid}/jornadas`, { metodo: 'POST', dados, opId }),
      });
      avisar('Jornada salva.');
      await carregar();
    },
  });
  await carregar();
  return { recarregar: carregar };
}

async function bancoDeTodos(el, { pessoa }) {
  const lista = (await api('/api/rh/funcionarios')).filter((f) => !f.desligamento);
  let atual = pessoa || lista[0]?.usuario_id || '';
  let filho = null;
  const desenhar = async () => {
    el.innerHTML = h`<div class="filtros"><label>Funcionário<select data-pessoa>${lista.map((f) => h`<option value="${f.usuario_id}" ${String(f.usuario_id) === String(atual) ? 'selected' : ''}>${f.nome}</option>`)}</select></label></div><div data-banco></div>`.toString();
    if (!lista.length) { el.querySelector('[data-banco]').innerHTML = h`<div class="bloco vazio-grande">Cadastre os funcionários primeiro.</div>`.toString(); return; }
    el.querySelector('[data-pessoa]').addEventListener('change', async (ev) => { atual = ev.target.value; await desenhar(); });
    filho = await telaBanco(el.querySelector('[data-banco]'), { usuarioId: atual });
  };
  await desenhar();
  return { recarregar: () => filho?.recarregar?.() };
}

async function pedidosDeTodos(el) {
  let ver = 'aprovar';
  const carregar = async () => {
    const lista = await api(`/api/rh/pedidos?escopo=${ver === 'aprovar' ? 'aprovar' : 'todos'}`);
    el.innerHTML = h`<div class="filtros"><div class="segmentos"><div role="group" aria-label="Pedidos">${[['aprovar', 'Esperando você'], ['todos', 'Todos']].map(([v, r]) => h`<button type="button" class="segmento" data-acao="ver" data-id="${v}" aria-pressed="${String(ver === v)}">${r}</button>`)}</div></div></div>
      ${tabelaPedidos(lista, { mostraPessoa: true, decide: ver === 'aprovar' })}`.toString();
  };
  clicar(el, { ver: async (v) => { ver = v; await carregar(); }, ...acoesPedidos(() => carregar()) });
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
      <p class="nota">No fim do mês o RH gera a folha com o salário vigente de cada funcionário ativo. ${previa.aprovador_id ? 'O Diretor escolhido em Ajustes aprova' : 'Sem Diretor escolhido em Ajustes, o ADM aprova'}; aprovada, o Financeiro recebe um título por pessoa em Contas a pagar, com vencimento no 5º dia útil do mês seguinte.</p>
      ${doMes ? '' : h`<section class="bloco"><h2>Prévia de ${mesBR(mes)}</h2>${tabela({
        linhas: previa.itens.map((x) => ({ ...x, id: x.usuario_id })),
        vazio: 'Nenhum funcionário ativo neste mês.',
        colunas: [
          { titulo: 'Pessoa', valor: (x) => h`${x.nome}<span class="sub">${VINCULO[x.vinculo]}</span>` },
          { titulo: 'Salário', classe: 'num', valor: (x) => (x.salario == null ? h`<span class="selo vermelho">sem salário</span>` : moeda(x.salario)) },
        ],
      })}<p class="total">Total: <strong>${moeda(previa.total)}</strong></p></section>`}
      <section class="bloco"><h2>Folhas geradas</h2>${tabela({
        linhas: lista,
        vazio: 'Nenhuma folha gerada ainda.',
        colunas: [
          { titulo: 'Mês', valor: (f) => mesBR(f.mes) },
          { titulo: 'Pessoas', classe: 'num', valor: (f) => f.itens.length },
          { titulo: 'Total', classe: 'num', valor: (f) => moeda(f.total) },
          { titulo: 'Situação', valor: (f) => ({ AGUARDANDO_DIRETOR: h`<span class="selo off">Com ${f.aprovador_nome || 'o ADM'}</span>`, APROVADA: h`<span class="selo">Aprovada</span><span class="sub">${f.decidido_por_nome} · ${dataHora(f.decidido_em)}</span>`, RECUSADA: h`<span class="selo vermelho">Recusada</span><span class="sub">${f.motivo}</span>` }[f.estado]) },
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
      await pedir(confirmar, { titulo: `Gerar a folha de ${mesBR(mes)}?`, descricao: 'Vai para o Diretor aprovar. Se ele recusar, você pode gerar de novo.', botao: 'Gerar folha',
        aoEnviar: (_m, opId) => api('/api/rh/folhas', { metodo: 'POST', dados: { mes }, opId }) });
      avisar('Folha gerada e enviada para aprovação.');
      lista = await carregar();
    },
    ver: async (fid) => {
      lista = await carregar();
      const f = lista.find((x) => String(x.id) === String(fid));
      painel({ titulo: `Folha de ${mesBR(f.mes)}`, descricao: `Total ${moeda(f.total)}`, corpo: tabela({ linhas: f.itens.map((x) => ({ ...x, id: x.usuario_id })), colunas: [
        { titulo: 'Pessoa', valor: (x) => x.nome }, { titulo: 'Vínculo', valor: (x) => VINCULO[x.vinculo] }, { titulo: 'Salário', classe: 'num', valor: (x) => moeda(x.salario) },
      ] }) });
    },
  });
  lista = await carregar();
  return { recarregar: carregar };
}

async function ajustes(el) {
  const carregar = async () => {
    const c = await api('/api/rh/config');
    const pessoas = await opcoesPessoas();
    el.innerHTML = h`<section class="bloco"><h2>Quem aprova a folha do mês</h2>
      <p class="sub">O Diretor que recebe a folha gerada pelo RH. Sem ninguém escolhido, o ADM aprova. Quem gera a folha nunca aprova a própria folha.</p>
      <div class="filtros"><label>Diretor<select data-aprovador><option value="">Ninguém (o ADM aprova)</option>${pessoas.map((p) => h`<option value="${p.valor}" ${String(p.valor) === String(c.aprovador_folha_id || '') ? 'selected' : ''}>${p.rotulo}</option>`)}</select></label>
      <button class="btn btn-principal" data-acao="salvar">Salvar</button></div></section>`.toString();
  };
  clicar(el, {
    salvar: async () => {
      await api('/api/rh/config', { metodo: 'PUT', dados: { aprovador_folha_id: el.querySelector('[data-aprovador]').value || null } });
      avisar('Ajuste salvo.');
    },
  });
  await carregar();
  return { recarregar: carregar };
}

// ---------------- Aprovações ----------------

export async function aprovarPedidosRh(el) {
  const carregar = async () => {
    const lista = await api('/api/rh/pedidos?escopo=aprovar');
    el.innerHTML = lista.length ? tabelaPedidos(lista, { mostraPessoa: true, decide: true }).toString()
      : h`<div class="bloco vazio-grande"><strong>Nenhum pedido esperando por você.</strong><p>Férias, folgas, atestados e dias de prova das pessoas de quem você é Gestor ou Diretor aparecem aqui.</p></div>`.toString();
  };
  clicar(el, acoesPedidos(() => carregar()));
  await carregar();
  return { recarregar: carregar };
}

export async function aprovarFolha(el) {
  const carregar = async () => {
    const lista = (await api('/api/rh/folhas')).filter((f) => f.decide);
    el.innerHTML = lista.length ? lista.map((f) => h`<section class="bloco"><h2>Folha de ${mesBR(f.mes)} · ${moeda(f.total)}</h2>
        <p class="sub">Gerada por ${f.criado_por_nome} em ${dataHora(f.criado_em)}. Aprovada, vira um título por pessoa em Contas a pagar (Financeiro).</p>
        ${tabela({ linhas: f.itens.map((x) => ({ ...x, id: x.usuario_id })), colunas: [
          { titulo: 'Pessoa', valor: (x) => x.nome }, { titulo: 'Vínculo', valor: (x) => VINCULO[x.vinculo] }, { titulo: 'Salário', classe: 'num', valor: (x) => moeda(x.salario) },
        ] })}
        <div class="acoes"><button class="btn" data-acao="recusar" data-id="${f.id}">Recusar</button><button class="btn btn-principal" data-acao="aprovar" data-id="${f.id}">Aprovar a folha</button></div></section>`).join('')
      : h`<div class="bloco vazio-grande"><strong>Nenhuma folha esperando por você.</strong><p>Quando o RH gerar a folha do mês, ela aparece aqui para aprovar.</p></div>`.toString();
  };
  clicar(el, {
    aprovar: async (fid) => {
      await pedir(confirmar, { titulo: 'Aprovar a folha?', descricao: 'O Financeiro recebe os salários em Contas a pagar.', botao: 'Aprovar',
        aoEnviar: (_m, opId) => api(`/api/rh/folhas/${fid}/decidir`, { metodo: 'POST', dados: { aprovar: true }, opId }) });
      avisar('Folha aprovada. Os salários estão em Contas a pagar.');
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

