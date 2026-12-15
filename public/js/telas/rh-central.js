// O resto da Central de RH antiga (HTML.RH), decisões de 09/12/2026 (tarde). Servidor: src/routes/rh-central.js
// e src/routes/rh.js.
//  - ADM › Configurações › Estrutura organizacional: cargos, setores e tipos de evento. Os departamentos são os
//    centros de custo marcados como departamento em ADM › Centros de custo (14/12/2026).
//  - ADM › Configurações › Eventos: o ADM cadastra direto, sem aprovação; aparecem no Calendário de todos.
//  - RH › Funcionários: ficha completa (como a antiga, sem o ponto), crachá, CSV e relatório mensal do banco.
//    Cargo, setor e departamento são menus; a remuneração tem uma ou mais fontes (a soma é o salário bruto).
import {
  api, h, seguro, avisar, formulario, confirmar, painel, tabela, acoes, numeros, dataBR, dataHora, moeda, num, hojeISO,
  normal, opcoesPessoas,
} from '../ui.js';
import { pedir, clicar } from './engenharia.js';
import { svgQr } from '../qr.js';
import { visualRh, cabecalhoRh } from '../rh-visual.js';

const MODO = { DIA: 'Só o dia inteiro', PERIODO: 'Período (datas, sem horas)', HORAS: 'Dia e horas' };
const CORES = [['#4caf50', 'Verde (padrão)'], ['#22c55e', 'Verde-claro'], ['#64748b', 'Cinza'], ['#dc2626', 'Vermelho'], ['#f59e0b', 'Laranja'],
  ['#2563eb', 'Azul'], ['#8b5cf6', 'Roxo'], ['#0ea5e9', 'Azul-claro'], ['#14b8a6', 'Verde-água']];
const ICONES = ['📌', '🎉', '🎓', '🏖️', '🎭', '🛑', '👥', '🛠️', '🎂', '📅', '✈️', '🏥', '📚', '⭐'];
const VINCULO = { CLT: 'Funcionário (CLT)', ESTAGIO: 'Estagiário', BOLSISTA: 'Bolsista', PJ: 'Prestador (PJ)' };
export const MOTIVO_DESLIGAMENTO = { DEMITIDO: 'Demitido(a) pela empresa', PEDIU_DEMISSAO: 'Pediu demissão', FIM_CONTRATO: 'Fim de contrato', OUTRO: 'Outro' };
const hm = (min) => `${min < 0 ? '−' : ''}${Math.floor(Math.abs(min) / 60)}h${String(Math.abs(min) % 60).padStart(2, '0')}`;

// Cor vinda do cadastro: aplicada por JavaScript (a política de segurança não deixa estilo escrito no HTML).
export function pintar(el) {
  el.querySelectorAll('[data-cor]').forEach((s) => { if (/^#[0-9a-f]{6}$/i.test(s.dataset.cor)) s.style.setProperty('--cor', s.dataset.cor); });
}
const chipTipo = (t) => h`<span class="chip-tipo" data-cor="${t.cor}"><i></i>${t.icone} ${t.nome || t.tipo_nome}</span>`;

// Planilha no formato do Excel brasileiro: separador ";", BOM e proteção contra fórmulas.
export function baixarCsv(nome, linhas) {
  const cel = (v) => { let s = String(v ?? ''); if (/^[=+\-@]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
  const url = URL.createObjectURL(new Blob([`﻿${linhas.map((l) => l.map(cel).join(';')).join('\r\n')}`], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = nome;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// Página para imprimir (crachás, relatório): usa a área #impressao e volta ao normal depois.
function imprimir(html, classe) {
  const destino = document.getElementById('impressao');
  destino.innerHTML = html;
  pintar(destino);
  document.body.classList.add('imprimindo-etiquetas', classe);
  window.addEventListener('afterprint', () => { document.body.classList.remove('imprimindo-etiquetas', classe); destino.replaceChildren(); }, { once: true });
  // Espera as imagens (fundo do crachá, fotos) antes de abrir a impressão.
  Promise.all([...destino.querySelectorAll('img')].map((i) => (i.complete ? null : new Promise((r) => { i.onload = r; i.onerror = r; }))))
    .then(() => window.print());
}

// =====================================================================
// ADM › Configurações › Estrutura organizacional
const SUBS = [['CARGO', 'Cargos', 'cargo'], ['SETOR', 'Setores', 'setor'], ['TIPOS', 'Tipos de eventos', 'tipo de evento']];

export async function estruturaAdm(el) {
  visualRh(el);
  let sub = 'CARGO';
  let lista = [];
  let tipos = [];
  const desenhar = () => {
    const [, rotulo, singular] = SUBS.find(([v]) => v === sub);
    el.innerHTML = h`${cabecalhoRh('Estrutura Organizacional', 'Cargos, setores e tipos de eventos da empresa. Departamentos: ADM › Centros de custo, marcando "Também é departamento".')}
      <div class="filtros"><div class="segmentos"><div role="group" aria-label="Estrutura">${SUBS.map(([v, r]) => h`<button type="button" class="segmento" data-acao="sub" data-id="${v}" aria-pressed="${String(sub === v)}">${r}</button>`)}</div></div>
        <span class="espaco"></span><button class="btn btn-principal" data-acao="novo">${sub === 'TIPOS' ? 'Novo tipo de evento' : `Cadastrar ${singular}`}</button></div>
      ${sub === 'TIPOS' ? tabela({
        linhas: tipos,
        vazio: 'Nenhum tipo de evento.',
        classeLinha: (t) => (t.ativo ? '' : 'inativo'),
        colunas: [
          { titulo: 'Tipo', ordem: (t) => t.nome, valor: (t) => h`${chipTipo(t)}${t.descricao ? h`<span class="sub">${t.descricao}</span>` : ''}` },
          { titulo: 'Organizador', valor: (t) => t.organizador || '—' },
          { titulo: 'Datas', valor: (t) => MODO[t.modo] },
          { titulo: 'Abono', valor: (t) => (t.abona ? 'Abona horas' : 'Não abona') },
          { titulo: 'Multiplicador', valor: (t) => (t.dobra ? 'Horas em dobro' : 'Normal') },
          { titulo: 'Situação', valor: (t) => h`${t.ativo ? h`<span class="selo">Ativo</span>` : h`<span class="selo off">Inativo</span>`}<span class="sub">${t.eventos} evento(s)</span>` },
          { titulo: '', valor: (t) => acoes([{ acao: 'editarTipo', id: t.id, rotulo: 'Editar' }], [
            { acao: 'ativarTipo', id: t.id, rotulo: t.ativo ? 'Desativar' : 'Ativar' },
            { acao: 'excluirTipo', id: t.id, rotulo: 'Excluir', perigo: true },
          ]) },
        ],
      }) : tabela({
        linhas: lista.filter((x) => x.tipo === sub),
        vazio: `Nenhum ${singular} cadastrado.`,
        colunas: [
          { titulo: 'Nome', ordem: (x) => x.nome, valor: (x) => h`<strong>${x.nome}</strong>` },
          { titulo: 'Descrição', valor: (x) => x.descricao || '—' },
          { titulo: 'Funcionários vinculados', classe: 'num', ordem: (x) => x.funcionarios, valor: (x) => String(x.funcionarios) },
          { titulo: '', valor: (x) => acoes([{ acao: 'editar', id: x.id, rotulo: 'Editar' }], [{ acao: 'excluir', id: x.id, rotulo: 'Excluir', perigo: true }]) },
        ],
      })}
      <p class="contagem">${rotulo}: ${sub === 'TIPOS' ? tipos.length : lista.filter((x) => x.tipo === sub).length}</p>`.toString();
    pintar(el);
  };
  const carregar = async () => {
    [lista, tipos] = await Promise.all([api('/api/rh/estrutura'), api('/api/rh/tipos-evento')]);
    desenhar();
  };
  const camposTipo = (t = {}) => {
    const cores = CORES.some(([c]) => c === t.cor) || !t.cor ? CORES : [[t.cor, `Cor atual (${t.cor})`], ...CORES];
    const icones = ICONES.includes(t.icone) || !t.icone ? ICONES : [t.icone, ...ICONES];
    return [
      { nome: 'nome', rotulo: 'Nome do tipo', obrigatorio: true, max: 100, placeholder: 'Evento / Feira' },
      { nome: 'organizador', rotulo: 'Quem organiza', obrigatorio: true, max: 100 },
      { nome: 'descricao', rotulo: 'Breve descrição', tipo: 'textarea', max: 500 },
      { nome: 'modo', rotulo: 'Como as datas serão preenchidas?', tipo: 'select', vazio: false, largo: true, opcoes: Object.entries(MODO).map(([valor, rotulo]) => ({ valor, rotulo })) },
      { tipo: 'html', html: h`<strong>Regras no banco de horas</strong>` },
      { nome: 'abona', rotulo: 'Abona as horas previstas no período do evento', tipo: 'checkbox', largo: true },
      { nome: 'dobra', rotulo: 'Horas trabalhadas no evento contam em dobro (exceto estagiários)', tipo: 'checkbox', largo: true },
      { nome: 'ativo', rotulo: 'Tipo ativo (disponível para novos eventos)', tipo: 'checkbox', largo: true },
      { tipo: 'html', html: h`<strong>Aparência no calendário</strong>` },
      { nome: 'cor', rotulo: 'Cor', tipo: 'select', vazio: false, opcoes: cores.map(([valor, rotulo]) => ({ valor, rotulo })) },
      { nome: 'icone', rotulo: 'Ícone', tipo: 'select', vazio: false, opcoes: icones.map((i) => ({ valor: i, rotulo: i })) },
      { nome: 'icone_outro', rotulo: 'Ou outro ícone (até 4 caracteres)', max: 8 },
    ];
  };
  const salvarTipo = (t) => (d, opId) => api(t ? `/api/rh/tipos-evento/${t.id}` : '/api/rh/tipos-evento', {
    metodo: t ? 'PUT' : 'POST', opId, dados: { ...d, icone: d.icone_outro?.trim() || d.icone, ...(t ? { versao: t.versao } : {}) },
  });
  clicar(el, {
    sub: (v) => { sub = v; desenhar(); },
    novo: async () => {
      if (sub === 'TIPOS') {
        await pedir(formulario, { titulo: 'Criar tipo de evento', campos: camposTipo(), valores: { modo: 'DIA', ativo: true, cor: '#4caf50', icone: '📌' }, largo: true, aoEnviar: salvarTipo(null) });
        avisar('Tipo de evento criado.');
      } else {
        const [, , singular] = SUBS.find(([v]) => v === sub);
        await pedir(formulario, { titulo: `Cadastrar ${singular}`, campos: [{ nome: 'nome', rotulo: 'Nome', obrigatorio: true, max: 100 }, { nome: 'descricao', rotulo: 'Descrição', tipo: 'textarea', max: 500 }],
          aoEnviar: (d, opId) => api('/api/rh/estrutura', { metodo: 'POST', opId, dados: { ...d, tipo: sub } }) });
        avisar('Cadastrado.');
      }
      await carregar();
    },
    editar: async (xid) => {
      const x = lista.find((y) => String(y.id) === xid);
      await pedir(formulario, { titulo: `Editar ${x.nome}`, descricao: 'Renomear atualiza também os funcionários vinculados.', campos: [{ nome: 'nome', rotulo: 'Nome', obrigatorio: true, max: 100 }, { nome: 'descricao', rotulo: 'Descrição', tipo: 'textarea', max: 500 }],
        valores: x, aoEnviar: (d, opId) => api(`/api/rh/estrutura/${x.id}`, { metodo: 'PUT', opId, dados: { ...d, versao: x.versao } }) });
      avisar('Alteração salva.');
      await carregar();
    },
    excluir: async (xid) => {
      const x = lista.find((y) => String(y.id) === xid);
      await pedir(confirmar, { titulo: `Excluir ${x.nome}?`, descricao: x.funcionarios ? `Há ${x.funcionarios} funcionário(s) vinculado(s): troque na ficha deles antes.` : 'Some da lista da ficha.', perigo: true, botao: 'Excluir',
        aoEnviar: (_m, opId) => api(`/api/rh/estrutura/${x.id}`, { metodo: 'DELETE', opId, dados: {} }) });
      avisar('Excluído.');
      await carregar();
    },
    editarTipo: async (tid) => {
      const t = tipos.find((y) => String(y.id) === tid);
      await pedir(formulario, { titulo: `Editar tipo de evento: ${t.nome}`, descricao: t.eventos ? `${t.eventos} evento(s) usam este tipo. Mudanças nas regras passam a valer para todos eles.` : '',
        campos: camposTipo(t), valores: t, largo: true, aoEnviar: salvarTipo(t) });
      avisar('Tipo de evento salvo.');
      await carregar();
    },
    ativarTipo: async (tid) => {
      const t = tipos.find((y) => String(y.id) === tid);
      await api(`/api/rh/tipos-evento/${t.id}`, { metodo: 'PUT', dados: { ...t, ativo: !t.ativo, versao: t.versao } });
      avisar(t.ativo ? 'Tipo desativado: não aparece para novos eventos.' : 'Tipo ativado.');
      await carregar();
    },
    excluirTipo: async (tid) => {
      const t = tipos.find((y) => String(y.id) === tid);
      await pedir(confirmar, { titulo: `Excluir o tipo ${t.nome}?`, descricao: t.eventos ? 'Há eventos deste tipo: desative o tipo em vez de excluí-lo.' : '', perigo: true, botao: 'Excluir',
        aoEnviar: (_m, opId) => api(`/api/rh/tipos-evento/${t.id}`, { metodo: 'DELETE', opId, dados: {} }) });
      avisar('Tipo excluído.');
      await carregar();
    },
  });
  await carregar();
  return { recarregar: carregar };
}

// =====================================================================
// ADM › Configurações › Eventos
export const periodoEvento = (e) => `${dataBR(e.data)}${e.data_fim && e.data_fim !== e.data ? ` a ${dataBR(e.data_fim)}` : ''}`;
export const horarioEvento = (e) => (e.hora_inicio ? `${e.hora_inicio}–${e.hora_fim}` : 'Dia inteiro');

export async function eventosAdm(el) {
  visualRh(el);
  const f = { busca: '', tipo: '', mes: '' };
  let lista = [];
  let tipos = [];
  const desenhar = () => {
    const hoje = hojeISO();
    const b = normal(f.busca);
    const linhas = lista.filter((e) => (!f.tipo || String(e.tipo_id) === f.tipo)
      && (!f.mes || (e.data.slice(0, 7) <= f.mes && e.data_fim.slice(0, 7) >= f.mes))
      && (!b || normal(`${e.titulo} ${e.tipo_nome} ${e.organizador} ${e.descricao} ${e.pessoa_nome || ''}`).includes(b)));
    el.querySelector('[data-kpis]').innerHTML = numeros([
      ['Eventos cadastrados', String(lista.length)],
      ['Tipos ativos', String(tipos.filter((t) => t.ativo).length)],
      ['Próximos eventos', String(lista.filter((e) => e.data_fim >= hoje).length)],
    ]).toString();
    el.querySelector('[data-lista]').innerHTML = tabela({
      linhas,
      vazio: 'Nenhum evento com esses filtros.',
      colunas: [
        { titulo: 'Evento', ordem: (e) => e.titulo, valor: (e) => h`<strong>${e.titulo}</strong>${e.descricao ? h`<span class="sub">${e.descricao}</span>` : ''}` },
        { titulo: 'Tipo', valor: (e) => h`${chipTipo(e)}<span class="sub">${e.abona ? 'abona horas' : ''}${e.abona && e.dobra ? ' · ' : ''}${e.dobra ? 'horas em dobro' : ''}</span>` },
        { titulo: 'Data / período', ordem: (e) => e.data, valor: (e) => periodoEvento(e) },
        { titulo: 'Horário', valor: (e) => horarioEvento(e) },
        { titulo: 'Organizado por', valor: (e) => e.organizador || '—' },
        { titulo: 'Funcionário', valor: (e) => e.pessoa_nome || 'Todos' },
        { titulo: '', valor: (e) => acoes([{ acao: 'editar', id: e.id, rotulo: 'Editar' }], [{ acao: 'excluir', id: e.id, rotulo: 'Excluir', perigo: true }]) },
      ],
    }).toString();
    pintar(el);
  };
  el.innerHTML = h`${cabecalhoRh('Eventos', 'Lista e gerenciamento dos eventos da empresa.', h`<button class="btn primary" data-acao="novo">Novo evento</button>`)}
    <div data-kpis></div>
    <div class="filtros">
      <label>Pesquisar evento<input type="search" data-filtro="busca" placeholder="Título, tipo, organizador ou pessoa"></label>
      <label>Tipo<select data-filtro="tipo" data-tipos><option value="">Todos os tipos</option></select></label>
      <label>Mês<input type="month" data-filtro="mes"></label>
    </div>
    <div data-lista></div>`.toString();
  el.addEventListener('input', (ev) => { const c = ev.target.dataset.filtro; if (c) { f[c] = ev.target.value; desenhar(); } });
  const carregar = async () => {
    [lista, tipos] = await Promise.all([api('/api/rh/eventos'), api('/api/rh/tipos-evento')]);
    const sel = el.querySelector('[data-tipos]');
    sel.innerHTML = h`<option value="">Todos os tipos</option>${tipos.map((t) => h`<option value="${t.id}" ${String(t.id) === f.tipo ? seguro('selected') : ''}>${t.icone} ${t.nome}</option>`)}`.toString();
    desenhar();
  };
  const formEvento = async (e = null) => {
    const ativos = tipos.filter((t) => t.ativo || (e && t.id === e.tipo_id));
    if (!ativos.length) { avisar('Nenhum tipo de evento ativo. Cadastre ou ative um tipo em Estrutura organizacional.', 'erro'); return null; }
    const pessoas = await opcoesPessoas();
    return formulario({
      titulo: e ? 'Editar evento' : 'Novo evento',
      largo: true,
      campos: [
        { nome: 'titulo', rotulo: 'Título', obrigatorio: true, max: 140, largo: true },
        { nome: 'tipo_id', rotulo: 'Tipo', tipo: 'select', obrigatorio: true, opcoes: ativos.map((t) => ({ valor: t.id, rotulo: `${t.icone} ${t.nome}` })) },
        { nome: 'usuario_id', rotulo: 'Funcionário vinculado (opcional)', tipo: 'select', vazio: 'Todos os funcionários', opcoes: pessoas },
        { nome: 'data', rotulo: 'Data', tipo: 'data', obrigatorio: true },
        { nome: 'data_fim', rotulo: 'Data final', tipo: 'data' },
        { nome: 'hora_inicio', rotulo: 'Início', placeholder: 'HH:MM', max: 5 },
        { nome: 'hora_fim', rotulo: 'Término', placeholder: 'HH:MM', max: 5 },
        { nome: 'descricao', rotulo: 'Descrição', tipo: 'textarea', max: 1000 },
        { tipo: 'html', html: h`<p class="sub" data-regras></p>` },
      ],
      valores: e || { data: hojeISO() },
      aoMontar: (_dlg, form) => {
        const mostrar = (nome, sim) => { form.elements[nome].closest('.campo').hidden = !sim; };
        const atualizar = () => {
          const t = tipos.find((x) => String(x.id) === form.elements.tipo_id.value);
          const modo = t?.modo || 'DIA';
          mostrar('data_fim', modo === 'PERIODO');
          mostrar('hora_inicio', modo === 'HORAS');
          mostrar('hora_fim', modo === 'HORAS');
          form.elements.data.closest('.campo').querySelector('span').textContent = modo === 'PERIODO' ? 'Data inicial *' : 'Data *';
          form.querySelector('[data-regras]').textContent = t ? `Modo: ${MODO[modo].toLowerCase()}. ${t.abona ? 'Abona horas no banco.' : 'Não abona horas.'}${t.dobra ? ' Horas trabalhadas contam em dobro.' : ''}` : '';
        };
        form.elements.tipo_id.addEventListener('change', atualizar);
        atualizar();
      },
      botao: 'Salvar evento',
      aoEnviar: (d, opId) => api(e ? `/api/rh/eventos/${e.id}` : '/api/rh/eventos', { metodo: e ? 'PUT' : 'POST', opId, dados: { ...d, ...(e ? { versao: e.versao } : {}) } }),
    });
  };
  clicar(el, {
    novo: async () => { if (await formEvento()) { avisar('Evento cadastrado. Já aparece no Calendário.'); await carregar(); } },
    editar: async (eid) => { if (await formEvento(lista.find((x) => String(x.id) === eid))) { avisar('Evento salvo.'); await carregar(); } },
    excluir: async (eid) => {
      const e = lista.find((x) => String(x.id) === eid);
      await pedir(confirmar, { titulo: 'Excluir evento?', descricao: `"${e.titulo}" será removido do calendário e do banco de horas.`, perigo: true, botao: 'Excluir',
        aoEnviar: (_m, opId) => api(`/api/rh/eventos/${e.id}`, { metodo: 'DELETE', opId, dados: {} }) });
      avisar('Evento excluído.');
      await carregar();
    },
  });
  await carregar();
  return { recarregar: carregar };
}

// =====================================================================
// RH › Funcionários: ficha completa, crachá e planilhas (CSV)

const SECOES_FICHA = [
  ['Vínculo e trabalho', [['matricula', 'Matrícula (crachá)'], ['departamento', 'Departamento'], ['cargo', 'Cargo'], ['setor', 'Setor'], ['vinculo', 'Tipo de vínculo'],
    ['funcao', 'Função'], ['admissao', 'Data da matrícula (início do ponto)'], ['efetivacao', 'Data de efetivação (férias)'], ['desligamento', 'Desligamento'], ['motivo_desligamento', 'Motivo do desligamento'], ['fim_contrato', 'Fim do contrato'], ['carga_semanal', 'Carga horária semanal (h)'],
    ['espaco_nuvem', 'Espaço na nuvem (GB)'], ['gestor_nome', 'Gestor'], ['diretor_nome', 'Diretor'], ['principais_funcoes', 'Principais funções'], ['resumo', 'Resumo profissional']]],
  ['Contato e endereço', [['email', 'E-mail (login)'], ['telefone', 'Telefone'], ['email_pessoal', 'E-mail pessoal'], ['cep', 'CEP'], ['logradouro', 'Logradouro'], ['numero', 'Número'],
    ['complemento', 'Complemento'], ['bairro', 'Bairro'], ['cidade', 'Cidade'], ['uf', 'Estado (UF)']]],
  ['Dados pessoais', [['nome', 'Nome completo'], ['nome_social', 'Nome social'], ['cpf', 'CPF'], ['nascimento', 'Data de nascimento'], ['sexo', 'Sexo'], ['rg', 'RG'],
    ['rg_orgao', 'Órgão expedidor / UF'], ['cnh', 'CNH'], ['cnh_orgao', 'Órgão expedidor da CNH'], ['ctps', 'CTPS'], ['tipo_sanguineo', 'Tipo sanguíneo'], ['alergias', 'Alergias e observações de saúde']]],
  ['Formação acadêmica', [['escolaridade', 'Grau de instrução'], ['area_formacao', 'Área de formação'], ['instituicao', 'Instituição'], ['matricula_academica', 'Matrícula acadêmica'],
    ['coeficiente', 'Coeficiente de rendimento'], ['lattes', 'Currículo Lattes']]],
  ['Dados financeiros', [['salario', 'Salário bruto'], ['fontes_salario', 'Fontes da remuneração'], ['pix_chave', 'Chave PIX'], ['pix_banco', 'Banco do PIX'], ['obs_salario', 'Observações sobre salário ou bolsa']]],
  ['Banco de horas', [['banco_inicio', 'Data de referência'], ['credito_inicial', 'Crédito inicial']]],
  ['Outras informações', [['obs_funcionario', 'Observações do funcionário'], ['observacao', 'Observação do RH']]],
];
const DATAS = ['admissao', 'efetivacao', 'desligamento', 'fim_contrato', 'nascimento', 'banco_inicio'];

// Junta cadastro + ficha num objeto só (para mostrar e para o CSV).
function juntar(f, ficha = {}) {
  return { ...f, ...(ficha.dados || f.dados || {}), cpf: ficha.cpf ?? f.cpf ?? '', foto: ficha.foto ?? f.foto ?? '' };
}
function valorFicha(x, k) {
  const v = x[k];
  if (k === 'vinculo') return VINCULO[v] || v;
  if (k === 'motivo_desligamento') return MOTIVO_DESLIGAMENTO[v] || '';
  if (k === 'salario') return v ? moeda(v) : '';
  if (k === 'fontes_salario') return (x.partes_salario || []).map((p) => `${p.fonte}: ${moeda(p.valor)}`).join(' · ');
  if (k === 'credito_inicial') return hm(Number(x.credito_inicial_min || 0));
  if (k === 'carga_semanal' && v != null && v !== '') return `${num(v)} h`;
  if (DATAS.includes(k)) return v ? dataBR(v) : '';
  return v ?? '';
}
const iniciais = (nome) => String(nome || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('');
export const fotoOuIniciais = (x, classe = 'avatar') => (x.foto ? h`<img class="${classe}" src="${x.foto}" alt="">` : h`<span class="${classe} iniciais">${iniciais(x.nome_social || x.nome)}</span>`);

export async function verFicha(uid) {
  const r = await api(`/api/rh/funcionarios/${uid}`);
  const vigente = r.salarios.find((s) => s.inicio <= hojeISO()) || r.salarios[0];
  const x = juntar({ ...r.funcionario, salario: vigente?.salario, partes_salario: vigente?.partes }, r.ficha);
  painel({
    titulo: 'Ficha do funcionário',
    corpo: h`<div class="ficha-topo">${fotoOuIniciais(x, 'foto-ficha')}<div><h3>${x.nome_social || x.nome}</h3><p class="sub">${x.email || 'E-mail não informado'}</p>
        <p>${x.desligamento ? h`<span class="selo off">Inativo</span>` : h`<span class="selo">Ativo</span>`} ${x.cargo ? h`<span class="selo info">${x.cargo}</span>` : ''}</p></div></div>
      ${SECOES_FICHA.map(([titulo, campos]) => h`<h3>${titulo}</h3><dl class="ficha">${campos.map(([k, rot]) => h`<div class="def"><dt>${rot}</dt><dd>${k === 'lattes' && x.lattes ? h`<a href="${x.lattes}" target="_blank" rel="noopener noreferrer">${x.lattes}</a>` : valorFicha(x, k) || h`<span class="sub">Não informado</span>`}</dd></div>`)}</dl>`)}`,
  });
}

// Reduz a foto para até 250 px (JPEG), como na ficha antiga.
// Lê o arquivo como data: (FileReader): a política de segurança do site só deixa carregar imagens do
// próprio site e data:, então um blob: (URL.createObjectURL) era bloqueado e a foto nunca entrava.
// O original pode ser grande (foto de celular): só a versão reduzida é enviada.
function reduzirFoto(arquivo) {
  return new Promise((resolve, reject) => {
    if (!/^image\/(jpeg|png|webp)$/.test(arquivo.type)) { reject(new Error('A foto precisa ser JPG, PNG ou WebP.')); return; }
    if (arquivo.size > 15 * 1024 * 1024) { reject(new Error('A foto pode ter até 15 MB.')); return; }
    const leitor = new FileReader();
    leitor.onerror = () => reject(new Error('Não foi possível ler a imagem.'));
    leitor.onload = () => {
      const img = new Image();
      img.onload = () => {
        const escala = Math.min(1, 250 / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * escala);
        c.height = Math.round(img.height * escala);
        const ctx = c.getContext('2d');
        // Fundo branco: PNG transparente não fica preto no JPEG.
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', 0.75));
      };
      img.onerror = () => reject(new Error('Não foi possível ler a imagem.'));
      img.src = leitor.result;
    };
    leitor.readAsDataURL(arquivo);
  });
}

// Formulário da ficha completa (RH). opcoesPonto: pessoas do PontoFácil livres (vem de rh.js).
// Cargo e setor: da Estrutura organizacional. O valor que a ficha já tinha continua no menu para não se perder.
export function opcoesEstrutura(estrutura, tipo, atual) {
  const nomes = estrutura.filter((e) => e.tipo === tipo).map((e) => e.nome);
  if (atual && !nomes.includes(atual)) nomes.unshift(atual);
  return nomes.map((n) => ({ valor: n, rotulo: n }));
}
// Departamento: centros de custo marcados como departamento (e o que a ficha já tem, mesmo desmarcado).
export const opcoesDepartamento = (centros, atualId = null) => centros
  .filter((c) => (c.departamento && c.ativo) || (atualId && c.id === atualId)).map((c) => ({ valor: c.id, rotulo: c.nome }));

// Valor digitado no formato brasileiro (1.234,56) para número.
export function lerValor(s) {
  let t = String(s ?? '').trim().replace(/\s|R\$/g, '');
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  const n = Number(t);
  return Number.isFinite(n) ? n : 0;
}
const linhaParte = (p = {}) => h`<div class="parte-remuneracao" data-parte>
  <label class="campo"><span>Fonte</span><input data-fonte maxlength="80" value="${p.fonte || ''}" placeholder="Ex.: Innomaker CLT"></label>
  <label class="campo"><span>Valor mensal (R$)</span><input data-valor inputmode="decimal" maxlength="20" value="${p.valor != null && p.valor !== '' ? String(p.valor).replace('.', ',') : ''}"></label>
  <button type="button" class="btn btn-pequeno" data-remover-parte>Remover</button></div>`;

export async function editarFicha(uid, opcoesPonto) {
  const [r, estrutura, centros] = await Promise.all([api(`/api/rh/funcionarios/${uid}`), api('/api/rh/estrutura'), api('/api/centros')]);
  const f = r.funcionario;
  const valores = { ...f, ...r.ficha.dados, cpf: r.ficha.cpf };
  const sec = (t) => ({ tipo: 'html', html: h`<h3 class="secao-form">${t}</h3>` });
  // Remuneração: parte da última gravada (salário antigo, sem fontes, vira uma linha sem nome).
  const ultima = r.salarios[0];
  const partes = ultima ? (ultima.partes?.length ? ultima.partes : [{ fonte: '', valor: ultima.salario }]) : [{}];
  let fotoNova;
  let caixaRem;
  const campos = [
    { tipo: 'html', html: h`<div class="ficha-topo"><span data-foto>${fotoOuIniciais({ ...f, foto: r.ficha.foto }, 'foto-ficha')}</span><div><strong>${f.nome}</strong><p class="sub">${f.email}</p>
      <label class="btn btn-pequeno">Trocar foto<input type="file" accept="image/jpeg,image/png,image/webp" data-arquivo-foto hidden></label>
      <button type="button" class="btn btn-pequeno" data-remover-foto>Remover foto</button><small>JPG, PNG ou WebP até 15 MB.</small></div></div>` },
    sec('Vínculo e trabalho'),
    { nome: 'matricula', rotulo: 'Matrícula (crachá)', max: 30 },
    {nome:'nome_completo',rotulo:'Nome completo',max:160},
    {nome:'pasta_url',rotulo:'Pasta do funcionário no Google Drive',tipo:'url',largo:true,max:500},
    { nome: 'centro_id', rotulo: 'Departamento', tipo: 'select', opcoes: opcoesDepartamento(centros, f.centro_id),
      vazio: !f.centro_id && f.departamento ? `${f.departamento} (sem centro de custo)` : 'Sem departamento' },
    { nome: 'cargo', rotulo: 'Cargo', tipo: 'select', opcoes: opcoesEstrutura(estrutura, 'CARGO', f.cargo), vazio: 'Sem cargo' },
    { nome: 'setor', rotulo: 'Setor', tipo: 'select', opcoes: opcoesEstrutura(estrutura, 'SETOR', f.setor), vazio: 'Sem setor' },
    { nome: 'vinculo', rotulo: 'Tipo de vínculo', tipo: 'select', vazio: false, opcoes: Object.entries(VINCULO).map(([valor, rotulo]) => ({ valor, rotulo })) },
    { nome: 'funcao', rotulo: 'Função', max: 120 },
    { nome: 'admissao', rotulo: 'Data da matrícula (início do ponto)', tipo: 'data' },
    { nome: 'efetivacao', rotulo: 'Data de efetivação (aquisição de férias)', tipo: 'data', ajuda: 'Cada ano completo concede 1 ponto: um pedido de 15 dias de férias.' },
    { nome: 'desligamento', rotulo: 'Desligamento (deixa a pessoa inativa)', tipo: 'data' },
    { nome: 'motivo_desligamento', rotulo: 'Motivo do desligamento', tipo: 'select', vazio: 'Sem desligamento', opcoes: Object.entries(MOTIVO_DESLIGAMENTO).map(([valor, rotulo]) => ({ valor, rotulo })) },
    { nome: 'fim_contrato', rotulo: 'Fim do contrato', tipo: 'data' },
    { nome: 'carga_semanal', rotulo: 'Carga horária semanal (h)', tipo: 'decimal' },
    { nome: 'espaco_nuvem', rotulo: 'Espaço na nuvem (GB)', tipo: 'decimal' },
    { nome: 'principais_funcoes', rotulo: 'Principais funções', tipo: 'textarea', max: 2000 },
    { nome: 'resumo', rotulo: 'Resumo profissional', tipo: 'textarea', max: 2000 },
    sec('Ponto e banco de horas'),
    {nome:'registra_ponto',rotulo:'Registra ponto e possui banco de horas',tipo:'checkbox',largo:true,ajuda:'Desmarcado: férias normais e avisos de ausência para ciência do RH, sem banco ou débitos de ponto.'},
    { nome: 'ponto_id', rotulo: 'Pessoa no PontoFácil (de onde vêm as batidas)', tipo: 'select', largo: true, opcoes: await opcoesPonto(uid), vazio: 'Sem vínculo (com o mesmo e-mail, liga sozinho)' },
    { nome: 'banco_inicio', rotulo: 'Data de referência do banco', tipo: 'data', ajuda: 'A apuração começa na primeira batida no PontoFácil. Esta data não gera débitos anteriores às batidas.' },
    { nome: 'credito_inicial_horas', rotulo: 'Crédito inicial (horas)', tipo: 'decimal', ajuda: 'Saldo de abertura do banco (ex.: 12,5 ou -3). Entra no primeiro dia da apuração.' },
    sec('Contato'),
    { nome: 'telefone', rotulo: 'Telefone', max: 20 },
    { nome: 'email_pessoal', rotulo: 'E-mail pessoal', tipo: 'email', max: 160 },
    sec('Dados pessoais'),
    { nome: 'nome_social', rotulo: 'Nome social', max: 140 },
    { nome: 'cpf', rotulo: 'CPF', max: 14, placeholder: '000.000.000-00' },
    { nome: 'nascimento', rotulo: 'Data de nascimento', tipo: 'data' },
    { nome: 'sexo', rotulo: 'Sexo', tipo: 'select', vazio: 'Não informado', opcoes: ['Feminino', 'Masculino', 'Outro', 'Prefiro não informar'].map((v) => ({ valor: v, rotulo: v })) },
    { nome: 'rg', rotulo: 'RG', max: 30 },
    { nome: 'rg_orgao', rotulo: 'Órgão expedidor / UF', max: 40 },
    { nome: 'cnh', rotulo: 'CNH', max: 30 },
    { nome: 'cnh_orgao', rotulo: 'Órgão expedidor da CNH', max: 40 },
    { nome: 'ctps', rotulo: 'CTPS', max: 40 },
    { nome: 'tipo_sanguineo', rotulo: 'Tipo sanguíneo', tipo: 'select', vazio: 'Não informado', opcoes: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((v) => ({ valor: v, rotulo: v })) },
    { nome: 'alergias', rotulo: 'Alergias e observações de saúde', tipo: 'textarea', max: 1000 },
    sec('Endereço'),
    { nome: 'cep', rotulo: 'CEP', max: 9, placeholder: '00000-000' },
    { nome: 'logradouro', rotulo: 'Logradouro', max: 120 },
    { nome: 'numero', rotulo: 'Número', max: 20 },
    { nome: 'complemento', rotulo: 'Complemento', max: 120 },
    { nome: 'bairro', rotulo: 'Bairro', max: 120 },
    { nome: 'cidade', rotulo: 'Cidade', max: 120 },
    { nome: 'uf', rotulo: 'Estado (UF)', max: 2 },
    sec('Formação'),
    { nome: 'escolaridade', rotulo: 'Grau de instrução', max: 80 },
    { nome: 'area_formacao', rotulo: 'Área de formação', max: 120 },
    { nome: 'instituicao', rotulo: 'Instituição', max: 160 },
    { nome: 'matricula_academica', rotulo: 'Matrícula acadêmica', max: 40 },
    { nome: 'coeficiente', rotulo: 'Coeficiente de rendimento', max: 20 },
    { nome: 'lattes', rotulo: 'Currículo Lattes (link)', tipo: 'url', max: 300 },
    sec('Remuneração e pagamento'),
    { tipo: 'html', html: h`<div class="remuneracao" data-remuneracao>
      <div data-partes>${partes.map(linhaParte)}</div>
      <button type="button" class="btn btn-pequeno" data-adicionar-parte>Adicionar fonte</button>
      <p class="total">Salário bruto: <strong data-total-bruto></strong></p>
      <label class="campo"><span>Vale a partir de</span><input type="date" data-rem-inicio value="${hojeISO()}"></label>
      ${r.salarios.length ? h`<details><summary>Histórico</summary><ul class="lista-simples">${r.salarios.map((x) => h`<li>${moeda(x.salario)} desde ${dataBR(x.inicio)}${x.partes?.length ? h`<span class="sub">${x.partes.map((p) => `${p.fonte}: ${moeda(p.valor)}`).join(' · ')}</span>` : ''}</li>`)}</ul></details>` : ''}
    </div>` },
    { nome: 'pix_chave', rotulo: 'Chave PIX', max: 140 },
    { nome: 'pix_banco', rotulo: 'Banco do PIX', max: 80 },
    { nome: 'obs_salario', rotulo: 'Observações sobre salário ou bolsa', tipo: 'textarea', max: 1000 },
    { nome: 'obs_funcionario', rotulo: 'Observações do funcionário', tipo: 'textarea', max: 2000 },
    { nome: 'observacao', rotulo: 'Observação do RH', tipo: 'textarea', max: 500 },
  ];
  return formulario({
    titulo: `Ficha de ${f.nome}`,
    descricao: 'Só o RH vê a ficha.',
    campos,
    valores,
    largo: true,
    botao: 'Salvar ficha',
    aoMontar: (dlg) => {
      caixaRem = dlg.querySelector('[data-remuneracao]');
      const somar = () => {
        const total = [...caixaRem.querySelectorAll('[data-valor]')].reduce((t, i) => t + Math.round(lerValor(i.value) * 100), 0) / 100;
        caixaRem.querySelector('[data-total-bruto]').textContent = moeda(total);
      };
      caixaRem.addEventListener('input', somar);
      caixaRem.addEventListener('click', (ev) => {
        if (ev.target.closest('[data-adicionar-parte]')) {
          caixaRem.querySelector('[data-partes]').insertAdjacentHTML('beforeend', linhaParte().toString());
          caixaRem.querySelector('[data-parte]:last-child [data-fonte]').focus();
        } else if (ev.target.closest('[data-remover-parte]')) {
          ev.target.closest('[data-parte]').remove();
          somar();
        }
      });
      somar();
      const caixa = dlg.querySelector('[data-foto]');
      dlg.querySelector('[data-arquivo-foto]').addEventListener('change', async (ev) => {
        const arq = ev.target.files[0];
        if (!arq) return;
        try {
          fotoNova = await reduzirFoto(arq);
          caixa.innerHTML = h`<img class="foto-ficha" src="${fotoNova}" alt="">`.toString();
        } catch (e) { avisar(e.message, 'erro'); }
      });
      dlg.querySelector('[data-remover-foto]').addEventListener('click', () => {
        fotoNova = '';
        caixa.innerHTML = fotoOuIniciais({ ...f, foto: '' }, 'foto-ficha').toString();
      });
    },
    aoEnviar: (d, opId) => api(`/api/rh/funcionarios/${uid}`, { metodo: 'PUT', opId, dados: { ...d, ficha: true, ...(fotoNova !== undefined ? { foto: fotoNova } : {}), versao: f.versao,
      remuneracao: {
        partes: [...caixaRem.querySelectorAll('[data-parte]')].map((l) => ({ fonte: l.querySelector('[data-fonte]').value, valor: l.querySelector('[data-valor]').value })),
        inicio: caixaRem.querySelector('[data-rem-inicio]').value,
      } } }),
  });
}

// Crachás: 85 × 54 mm, 10 por folha A4 (2 × 5). QR com os 11 dígitos do CPF (como no crachá antigo).
export async function imprimirCrachas(uid = null) {
  const todas = await api('/api/rh/fichas');
  const lista = uid ? todas.filter((x) => String(x.usuario_id) === String(uid)) : todas.filter((x) => !x.desligamento);
  if (!lista.length) { avisar('Nenhum funcionário para imprimir.', 'erro'); return; }
  const cartao = (x) => {
    const nome = String(x.dados?.nome_social || x.nome || 'Funcionário').trim();
    const cpf = String(x.cpf || '').replace(/\D/g, '');
    const tam = nome.length > 40 ? 'p' : nome.length > 28 ? 'm' : 'g';
    return h`<article class="cracha"><img class="cracha-fundo" src="/img/cracha-fundo.svg" alt="">
      <div class="cracha-foto">${x.foto ? h`<img src="${x.foto}" alt="">` : h`<span>SEM FOTO</span>`}</div>
      <div class="cracha-pessoa nome-${tam}"><strong>${nome}</strong><span>${x.cargo || x.departamento || 'Funcionário'}</span>${x.matricula ? h`<small>Matrícula: ${x.matricula}</small>` : ''}</div>
      ${cpf.length === 11 ? h`<div class="cracha-qr">${seguro(svgQr(cpf, { margem: 3 }))}</div>` : h`<div class="cracha-qr vazio">CPF não informado</div>`}</article>`;
  };
  const folhas = [];
  for (let i = 0; i < lista.length; i += 10) folhas.push(h`<section class="folha-crachas">${lista.slice(i, i + 10).map(cartao)}</section>`);
  imprimir(h`${folhas}`.toString(), 'imprimindo-crachas');
}

// Planilhas (CSV) do RH: resumo da equipe e dos pedidos, e as fichas completas.
export async function exportarResumo() {
  const [lista, pedidos] = await Promise.all([api('/api/rh/fichas'), api('/api/rh/pedidos?escopo=todos')]);
  const TIPO = { FERIAS: 'Férias', FOLGA: 'Folga do banco', ATESTADO: 'Atestado', PROVA: 'Dia de prova' };
  const linhas = [['FUNCIONÁRIOS'], ['ID', 'Nome', 'E-mail', 'Departamento', 'Cargo', 'Situação', 'Carga semanal (h)', 'Data de referência do banco', 'Crédito inicial (min)'],
    ...lista.map((x) => [x.usuario_id, x.nome, x.email, x.departamento, x.cargo, x.desligamento ? 'Inativo' : 'Ativo', x.dados?.carga_semanal ?? '', x.banco_inicio ? dataBR(x.banco_inicio) : '', x.credito_inicial_min || 0]),
    [], ['SOLICITAÇÕES'], ['Funcionário', 'Tipo', 'Início', 'Fim', 'Horas', 'Situação', 'Motivo'],
    ...pedidos.map((p) => [p.pessoa, TIPO[p.tipo] || p.tipo, dataBR(p.inicio), dataBR(p.fim), p.horas ?? '', p.estado, p.motivo || ''])];
  baixarCsv('innomaker-dados-rh.csv', linhas);
  avisar('Planilha gerada. As fotos não são incluídas.');
}

export async function exportarFichas() {
  const lista = await api('/api/rh/fichas');
  const campos = SECOES_FICHA.flatMap(([, c]) => c).filter(([k]) => !['gestor_nome', 'diretor_nome'].includes(k));
  baixarCsv('innomaker_funcionarios_dados_completos.csv', [['ID', ...campos.map(([, r]) => r)],
    ...lista.map((x) => { const j = juntar(x); return [x.usuario_id, ...campos.map(([k]) => valorFicha(j, k))]; })]);
  avisar('Fichas completas exportadas (sem as fotos).');
}

// Relatório mensal do banco de horas (todos os funcionários), para imprimir ou salvar em PDF.
export async function relatorioMensal() {
  const r = await formulario({
    titulo: 'Relatório mensal do banco de horas', descricao: 'Todos os funcionários ativos no mês, com o dia a dia e o saldo. Abre a impressão (dá para salvar em PDF).',
    campos: [{ nome: 'mes', rotulo: 'Mês', tipo: 'texto', placeholder: 'AAAA-MM', obrigatorio: true }], valores: { mes: hojeISO().slice(0, 7) }, botao: 'Gerar',
    aoEnviar: (d) => api(`/api/rh/relatorio-mensal?mes=${encodeURIComponent(d.mes)}`),
  });
  if (!r) return;
  const mesBR = r.mes.split('-').reverse().join('/');
  const obs = (d) => [d.feriado && 'feriado', d.dobra && 'horas em dobro', ...(d.pedidos || []).map((p) => ({ FERIAS: 'férias', FOLGA: 'folga', ATESTADO: 'atestado', PROVA: 'prova' }[p] || p)), ...(d.eventos || [])].filter(Boolean).join(', ');
  const html = h`<section class="relatorio-banco"><h1>Relatório mensal de banco de horas</h1><p>Competência ${mesBR} · Apuração até ${dataBR(r.ate)}</p>
    ${r.pessoas.map((p) => h`<article><h2>${p.nome}</h2><p class="sub">${[p.departamento, p.cargo].filter(Boolean).join(' · ') || '—'} · Saldo atual: <strong>${hm(p.saldo)}</strong> · Crédito inicial: ${hm(p.credito_inicial_min)} · Desde ${p.inicio_banco ? dataBR(p.inicio_banco) : '—'}</p>
      <table><thead><tr><th>Data</th><th>Trabalhado</th><th>Previsto</th><th>Abono</th><th>Diferença*</th><th>Observações</th></tr></thead>
      <tbody>${p.dias.map((d) => h`<tr><td>${dataBR(d.data)}</td><td>${hm(d.creditado)}</td><td>${hm(d.previsto)}</td><td>${hm(d.abono)}</td><td>${hm(d.saldo)}</td><td>${obs(d)}</td></tr>`)}
      <tr class="soma"><td>Total</td><td>${hm(p.periodo.creditado)}</td><td>${hm(p.periodo.previsto)}</td><td>${hm(p.periodo.abono)}</td><td>${hm(p.periodo.saldo)}</td><td></td></tr></tbody></table></article>`)}
    <h2>Resumo consolidado</h2>
    <table><thead><tr><th>Funcionário</th><th>Trabalhado</th><th>Previsto</th><th>Abono</th><th>Diferença do mês</th><th>Saldo atual</th></tr></thead>
    <tbody>${r.pessoas.map((p) => h`<tr><td>${p.nome}</td><td>${hm(p.periodo.creditado)}</td><td>${hm(p.periodo.previsto)}</td><td>${hm(p.periodo.abono)}</td><td>${hm(p.periodo.saldo)}</td><td>${hm(p.saldo)}</td></tr>`)}</tbody></table>
    <p class="sub">* Diferença: trabalhado contabilizado (com as horas em dobro) + abonos − previsto. Créditos e débitos (folga aprovada, ajuste do RH, crédito inicial) entram só no saldo.</p>
    <div class="assinaturas"><span>Elaboração / RH</span><span>Conferência / Gestor</span><span>Aprovação / Direção</span></div></section>`;
  imprimir(html.toString(), 'imprimindo-relatorio');
  avisar(`Relatório de ${mesBR} pronto para imprimir (${r.pessoas.length} funcionários).`);
}

export { dataHora, juntar };
