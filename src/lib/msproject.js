// Cronograma no XML do MS Project (MSPDI): o arquivo que o MS Project e o ProjectLibre gravam em
// "Salvar como › XML". Exporta o cronograma do sistema e lê esse arquivo de volta para importar.
// O formato .mpp (binário) fica de fora.
// No sistema tudo é contado em dias de trabalho inteiros; no arquivo, cada dia tem 8 horas
// (08:00–12:00 e 13:00–17:00). As datas são textos AAAA-MM-DD e as contas são feitas em UTC.
// Módulo puro: não fala com o banco nem com a web e não usa pacotes de fora.

const NAMESPACE = 'http://schemas.microsoft.com/project';
const MINUTOS_DIA = 480;
const MINUTOS_DIA_CORRIDO = 1440;
const DIA_MS = 86400000;
const DIAS_PADRAO = [1, 2, 3, 4, 5];
// Uma exceção do calendário vira no máximo um ano de feriados.
const LIMITE_DIAS_EXCECAO = 366;
// Dez anos é mais que qualquer obra: evita laço sem fim com datas quebradas.
const LIMITE_CONTAGEM = 3660;
const NAO_E_PROJETO = 'O arquivo não é um projeto do MS Project em XML. No MS Project ou no ProjectLibre, use "Salvar como" e escolha o formato XML.';
const SEM_TAREFAS = 'O arquivo do MS Project não tem nenhuma tarefa para importar.';

// Códigos do MSPDI para o tipo de ligação.
const CODIGO_DO_TIPO = { FF: 0, FS: 1, SF: 2, SS: 3 };
const TIPO_DO_CODIGO = { 0: 'FF', 1: 'FS', 2: 'SF', 3: 'SS' };
// Formatos de duração do MSPDI. Os "decorridos" contam o relógio corrido (24 horas por dia);
// os de porcentagem só servem para defasagem.
const FORMATOS_DECORRIDOS = new Set([4, 6, 8, 10, 12, 20, 36, 38, 40, 42, 44, 52]);
const FORMATOS_PORCENTAGEM = new Set([19, 20, 51, 52]);

// ---------- datas ----------

const paraIso = (n) => new Date(n * DIA_MS).toISOString().slice(0, 10);

// Número de dias desde 01/01/1970, ou null quando não há data válida (ex.: 2027-02-30).
function paraDia(valor) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(valor ?? '').trim());
  if (!m) return null;
  const n = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DIA_MS;
  return paraIso(n) === `${m[1]}-${m[2]}-${m[3]}` ? n : null;
}

// Só a parte da data (AAAA-MM-DD) de um texto como 2027-03-01T08:00:00.
function parteData(valor) {
  const n = paraDia(valor);
  return n === null ? null : paraIso(n);
}

// Último dia de uma faixa do calendário. Fim gravado como meia-noite do dia seguinte
// (2027-04-22T00:00:00) quer dizer que a folga acabou no dia 21.
function fimDaFaixa(valor, de) {
  const ate = parteData(valor);
  if (!ate) return de;
  if (ate > de && /T00:00(:00)?$/.test(String(valor).trim())) return paraIso(paraDia(ate) - 1);
  return ate < de ? de : ate;
}

// 01/01/1970 foi uma quinta-feira (4).
const diaDaSemana = (n) => (((n + 4) % 7) + 7) % 7;
const dataBr = (iso) => iso.split('-').reverse().join('/');

// ---------- números ----------

function inteiro(valor) {
  const s = String(valor ?? '').trim();
  if (!/^-?\d+$/.test(s)) return null;
  return Number(s);
}

function numero(valor) {
  const s = String(valor ?? '').trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// Arredonda sem devolver -0.
function arredondar(n) {
  const r = Math.round(n);
  return r === 0 ? 0 : r;
}

// ---------- escrita do XML ----------

function escapar(valor) {
  return String(valor ?? '')
    // Caracteres de controle não cabem em XML: saem do texto.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const campo = (nome, valor) => `<${nome}>${escapar(valor)}</${nome}>`;
const horas = (dias) => `PT${8 * dias}H0M0S`;

function calendarioDoProjeto(projeto) {
  const lista = Array.isArray(projeto.diasSemana) ? projeto.diasSemana : DIAS_PADRAO;
  let dias = [...new Set(lista.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b);
  if (!dias.length) dias = [...DIAS_PADRAO];
  const feriados = new Map();
  for (const f of projeto.feriados || []) {
    const data = parteData(f && f.data);
    if (data && !feriados.has(data)) feriados.set(data, String(f.nome ?? '').trim() || 'Feriado');
  }
  const semana = new Set(dias);
  const folgas = new Set([...feriados.keys()].map(paraDia));
  return {
    dias,
    feriados: [...feriados].sort(([a], [b]) => (a < b ? -1 : 1)),
    util: (n) => semana.has(diaDaSemana(n)) && !folgas.has(n),
  };
}

// Dias de trabalho de inicio a fim, contando os dois.
function contarDiasUteis(inicio, fim, cal) {
  const a = paraDia(inicio);
  const b = paraDia(fim);
  if (a === null || b === null || b < a) return 0;
  let total = 0;
  for (let n = a; n <= b && n - a < LIMITE_CONTAGEM; n++) if (cal.util(n)) total++;
  return total;
}

// Pai antes dos filhos, irmãos pela ordem. Devolve também o número do tópico (1, 1.1, 1.2, 2...).
function ordenarArvore(tarefas) {
  const chave = (id) => String(id);
  const ids = new Set(tarefas.map((t) => chave(t.id)));
  const filhosDe = new Map();
  tarefas.forEach((t, i) => {
    const pai = t.pai_id != null && ids.has(chave(t.pai_id)) && chave(t.pai_id) !== chave(t.id) ? chave(t.pai_id) : '';
    if (!filhosDe.has(pai)) filhosDe.set(pai, []);
    filhosDe.get(pai).push({ t, i });
  });
  for (const lista of filhosDe.values()) {
    lista.sort((x, y) => (Number(x.t.ordem) || 0) - (Number(y.t.ordem) || 0) || x.i - y.i);
  }
  const saida = [];
  const vistos = new Set();
  const descer = (t, nivel, topico) => {
    vistos.add(chave(t.id));
    const filhos = (filhosDe.get(chave(t.id)) || []).filter(({ t: f }) => !vistos.has(chave(f.id)));
    filhos.forEach(({ t: f }) => vistos.add(chave(f.id)));
    saida.push({ t, nivel, topico, resumo: filhos.length > 0 });
    filhos.forEach(({ t: f }, k) => descer(f, nivel + 1, `${topico}.${k + 1}`));
  };
  let raizes = 0;
  for (const { t } of filhosDe.get('') || []) descer(t, 1, String(++raizes));
  // Pai apontando em roda (A filho de B e B filho de A): quem sobrou vai para a raiz.
  for (const t of tarefas) if (!vistos.has(chave(t.id))) descer(t, 1, String(++raizes));
  return saida;
}

export function exportarMspdi({ projeto = {}, tarefas = [], dependencias = [] } = {}) {
  const cal = calendarioDoProjeto(projeto);
  const arvore = ordenarArvore(tarefas);
  const inicios = arvore.map(({ t }) => parteData(t.inicio)).filter(Boolean).sort();
  const inicioProjeto = parteData(projeto.inicio) || inicios[0] || new Date().toISOString().slice(0, 10);

  const linhas = arvore.map((item, i) => {
    const { t } = item;
    const inicio = parteData(t.inicio) || inicioProjeto;
    const fimInformado = parteData(t.fim);
    const fim = fimInformado && fimInformado >= inicio ? fimInformado : inicio;
    const marco = Boolean(t.marco);
    const duracao = marco ? 0 : Math.max(0, Math.round(Number(t.duracao) || 0));
    const pontual = marco || duracao === 0;
    const responsavel = String(t.responsavel_nome ?? '').trim();
    return { ...item, id: i + 1, uid: String(t.id), inicio, fim, marco, duracao, pontual, responsavel };
  });
  const fimProjeto = linhas.reduce((maior, l) => (l.fim > maior ? l.fim : maior), inicioProjeto);
  const folhas = linhas.filter((l) => !l.resumo);
  const peso = folhas.reduce((s, l) => s + Math.max(l.duracao, 1), 0);
  const progressoProjeto = peso
    ? Math.round(folhas.reduce((s, l) => s + Math.max(l.duracao, 1) * limitarProgresso(l.t.progresso), 0) / peso)
    : 0;

  const uids = new Set(linhas.map((l) => l.uid));
  const ligacoesDe = new Map();
  for (const d of dependencias) {
    const suc = String(d.tarefa_id);
    const pre = String(d.predecessora_id);
    if (!uids.has(suc) || !uids.has(pre) || suc === pre) continue;
    if (!ligacoesDe.has(suc)) ligacoesDe.set(suc, []);
    ligacoesDe.get(suc).push(d);
  }

  const recursos = [];
  const recursoDe = new Map();
  for (const l of linhas) {
    if (l.responsavel && !recursoDe.has(l.responsavel)) {
      recursoDe.set(l.responsavel, recursos.length + 1);
      recursos.push(l.responsavel);
    }
  }

  const x = [];
  const add = (nivel, texto) => x.push('  '.repeat(nivel) + texto);
  add(0, '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>');
  add(0, `<Project xmlns="${NAMESPACE}">`);
  const nome = String(projeto.nome ?? '').trim() || 'Projeto';
  add(1, campo('Name', nome));
  add(1, campo('Title', nome));
  add(1, campo('ScheduleFromStart', 1));
  add(1, campo('StartDate', `${inicioProjeto}T08:00:00`));
  add(1, campo('FinishDate', `${fimProjeto}T17:00:00`));
  add(1, campo('CalendarUID', 1));
  add(1, campo('DefaultStartTime', '08:00:00'));
  add(1, campo('DefaultFinishTime', '17:00:00'));
  add(1, campo('MinutesPerDay', MINUTOS_DIA));
  add(1, campo('MinutesPerWeek', MINUTOS_DIA * cal.dias.length));
  add(1, campo('DaysPerMonth', 20));

  add(1, '<Calendars>');
  add(2, '<Calendar>');
  add(3, campo('UID', 1));
  add(3, campo('Name', 'Padrão'));
  add(3, campo('IsBaseCalendar', 1));
  add(3, '<WeekDays>');
  for (let tipo = 1; tipo <= 7; tipo++) {
    const trabalha = cal.dias.includes(tipo - 1);
    add(4, '<WeekDay>');
    add(5, campo('DayType', tipo));
    add(5, campo('DayWorking', trabalha ? 1 : 0));
    if (trabalha) {
      add(5, '<WorkingTimes>');
      add(6, `<WorkingTime>${campo('FromTime', '08:00:00')}${campo('ToTime', '12:00:00')}</WorkingTime>`);
      add(6, `<WorkingTime>${campo('FromTime', '13:00:00')}${campo('ToTime', '17:00:00')}</WorkingTime>`);
      add(5, '</WorkingTimes>');
    }
    add(4, '</WeekDay>');
  }
  add(3, '</WeekDays>');
  if (cal.feriados.length) {
    add(3, '<Exceptions>');
    for (const [data, nomeFeriado] of cal.feriados) {
      add(4, '<Exception>');
      add(5, campo('EnteredByOccurrences', 0));
      add(5, `<TimePeriod>${campo('FromDate', `${data}T00:00:00`)}${campo('ToDate', `${data}T23:59:00`)}</TimePeriod>`);
      add(5, campo('Occurrences', 1));
      add(5, campo('Name', nomeFeriado));
      add(5, campo('Type', 1));
      add(5, campo('DayWorking', 0));
      add(4, '</Exception>');
    }
    add(3, '</Exceptions>');
  }
  add(2, '</Calendar>');
  add(1, '</Calendars>');

  add(1, '<Tasks>');
  // Tarefa 0: o resumo do projeto inteiro, como o MS Project grava.
  add(2, '<Task>');
  add(3, campo('UID', 0));
  add(3, campo('ID', 0));
  add(3, campo('Name', nome));
  add(3, campo('WBS', 0));
  add(3, campo('OutlineNumber', 0));
  add(3, campo('OutlineLevel', 0));
  add(3, campo('Start', `${inicioProjeto}T08:00:00`));
  add(3, campo('Finish', `${fimProjeto}T17:00:00`));
  add(3, campo('Duration', horas(contarDiasUteis(inicioProjeto, fimProjeto, cal))));
  add(3, campo('DurationFormat', 7));
  add(3, campo('Milestone', 0));
  add(3, campo('Summary', 1));
  add(3, campo('PercentComplete', progressoProjeto));
  add(3, campo('ConstraintType', 0));
  add(2, '</Task>');
  for (const l of linhas) {
    const { t } = l;
    const inicio = `${l.inicio}T08:00:00`;
    const fim = l.pontual ? `${l.inicio}T08:00:00` : `${l.fim}T17:00:00`;
    add(2, '<Task>');
    add(3, campo('UID', l.uid));
    add(3, campo('ID', l.id));
    add(3, campo('Name', t.nome));
    add(3, campo('WBS', l.topico));
    add(3, campo('OutlineNumber', l.topico));
    add(3, campo('OutlineLevel', l.nivel));
    add(3, campo('Start', inicio));
    add(3, campo('Finish', fim));
    add(3, campo('Duration', horas(l.duracao)));
    add(3, campo('DurationFormat', 7));
    add(3, campo('Milestone', l.marco ? 1 : 0));
    add(3, campo('Summary', l.resumo ? 1 : 0));
    add(3, campo('PercentComplete', limitarProgresso(t.progresso)));
    if (l.resumo) {
      add(3, campo('ConstraintType', 0));
    } else {
      // "Não iniciar antes de": segura a data que o sistema calculou.
      add(3, campo('ConstraintType', 4));
      add(3, campo('ConstraintDate', inicio));
    }
    const notas = String(t.notas ?? '');
    if (notas.trim()) add(3, campo('Notes', notas));
    for (const d of ligacoesDe.get(l.uid) || []) {
      const tipo = String(d.tipo || 'FS').toUpperCase();
      add(3, '<PredecessorLink>');
      add(4, campo('PredecessorUID', d.predecessora_id));
      add(4, campo('Type', CODIGO_DO_TIPO[tipo] ?? 1));
      add(4, campo('CrossProject', 0));
      // A defasagem vai em décimos de minuto.
      add(4, campo('LinkLag', Math.round(Number(d.defasagem) || 0) * MINUTOS_DIA * 10));
      add(4, campo('LagFormat', 7));
      add(3, '</PredecessorLink>');
    }
    const baseInicio = parteData(t.base_inicio);
    const baseFimInformado = parteData(t.base_fim);
    if (baseInicio && baseFimInformado) {
      const baseFim = baseFimInformado >= baseInicio ? baseFimInformado : baseInicio;
      const baseDias = l.marco ? 0 : contarDiasUteis(baseInicio, baseFim, cal);
      add(3, '<Baseline>');
      add(4, campo('Number', 0));
      add(4, campo('Start', `${baseInicio}T08:00:00`));
      add(4, campo('Finish', baseDias ? `${baseFim}T17:00:00` : `${baseInicio}T08:00:00`));
      add(4, campo('Duration', horas(baseDias)));
      add(3, '</Baseline>');
    }
    add(2, '</Task>');
  }
  add(1, '</Tasks>');

  if (recursos.length) {
    add(1, '<Resources>');
    recursos.forEach((nomeRecurso, i) => {
      add(2, `<Resource>${campo('UID', i + 1)}${campo('ID', i + 1)}${campo('Name', nomeRecurso)}${campo('Type', 1)}</Resource>`);
    });
    add(1, '</Resources>');
    const alocadas = linhas.filter((l) => !l.resumo && l.responsavel);
    if (alocadas.length) {
      add(1, '<Assignments>');
      alocadas.forEach((l, i) => {
        add(2, `<Assignment>${campo('UID', i + 1)}${campo('TaskUID', l.uid)}${campo('ResourceUID', recursoDe.get(l.responsavel))}${campo('Units', 1)}</Assignment>`);
      });
      add(1, '</Assignments>');
    }
  }
  add(0, '</Project>');
  return `${x.join('\n')}\n`;
}

function limitarProgresso(valor) {
  const n = Math.round(Number(valor) || 0);
  return Math.min(100, Math.max(0, n));
}

// ---------- leitura do XML ----------

const ENTIDADES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodificar(texto) {
  if (!texto.includes('&')) return texto;
  return texto.replace(/&(#[xX][0-9a-fA-F]+|#\d+|[A-Za-z]+);/g, (todo, ent) => {
    if (ent[0] === '#') {
      const hexa = ent[1] === 'x' || ent[1] === 'X';
      const codigo = hexa ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
      return codigo > 0 && codigo <= 0x10ffff ? String.fromCodePoint(codigo) : todo;
    }
    return ENTIDADES[ent] ?? todo;
  });
}

// Leitor pequeno e tolerante: monta só a árvore de elementos com o texto de cada um.
// Ignora atributos, prefixos de namespace, comentários, <?...?> e DOCTYPE; entende CDATA.
// Tag de fechamento sem par é ignorada; elemento não fechado termina no fim do arquivo.
const RE_MARCACAO = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<![A-Za-z][^>[]*(?:\[[\s\S]*?\])?\s*>|<(\/?)([A-Za-z_][^\s/>]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;

function lerXml(fonte) {
  const texto = fonte.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const documento = { nome: '#documento', filhos: [], texto: '' };
  const pilha = [documento];
  const re = new RegExp(RE_MARCACAO.source, 'g');
  let ultimo = 0;
  let m;
  while ((m = re.exec(texto))) {
    const atual = pilha[pilha.length - 1];
    if (m.index > ultimo) atual.texto += decodificar(texto.slice(ultimo, m.index));
    ultimo = re.lastIndex;
    if (m[1] !== undefined) {
      atual.texto += m[1];
      continue;
    }
    if (m[3] === undefined) continue;
    const nome = m[3].slice(m[3].lastIndexOf(':') + 1);
    if (m[2] === '/') {
      let i = pilha.length - 1;
      while (i > 0 && pilha[i].nome !== nome) i--;
      if (i > 0) pilha.length = i;
      continue;
    }
    const el = { nome, filhos: [], texto: '' };
    atual.filhos.push(el);
    if (!m[4].trimEnd().endsWith('/')) pilha.push(el);
  }
  if (ultimo < texto.length) pilha[pilha.length - 1].texto += decodificar(texto.slice(ultimo));
  return documento;
}

const filho = (el, nome) => (el ? el.filhos.find((f) => f.nome === nome) || null : null);
const filhos = (el, nome) => (el ? el.filhos.filter((f) => f.nome === nome) : []);
const textoDe = (el, nome) => {
  const f = filho(el, nome);
  return f ? f.texto.trim() : '';
};

// Duração ISO do MSPDI (PT40H0M0S, às vezes com dias: P1DT4H) em minutos; null se não der para ler.
function minutosDaDuracao(valor) {
  const num = '(\\d+(?:\\.\\d+)?)';
  const re = new RegExp(`^(-)?P(?:${num}D)?(?:T(?:${num}H)?(?:${num}M)?(?:${num}S)?)?$`);
  const m = re.exec(String(valor ?? '').trim());
  if (!m || m[0] === 'P' || m[0] === '-P') return null;
  const [, menos, d, h, mi, s] = m;
  const total = Number(d || 0) * MINUTOS_DIA_CORRIDO + Number(h || 0) * 60 + Number(mi || 0) + Number(s || 0) / 60;
  return menos ? -total : total;
}

// Lê um calendário: dias da semana e feriados. Calendário derivado herda do calendário base.
function lerCalendario(cal, porUid, avisar, profundidade = 0) {
  const uidBase = textoDe(cal, 'BaseCalendarUID');
  const base = uidBase && uidBase !== textoDe(cal, 'UID') && profundidade < 5 ? porUid.get(uidBase) : null;
  const herdado = base ? lerCalendario(base, porUid, avisar, profundidade + 1) : null;
  const dias = new Set(herdado ? herdado.dias : DIAS_PADRAO);
  const feriados = new Map(herdado ? herdado.feriados : []);
  const nomeCal = textoDe(cal, 'Name') || 'sem nome';

  const diaExtra = (data) => avisar(`O calendário "${nomeCal}" tem ${dataBr(data)} como dia de trabalho extra; o sistema não guarda dia extra e ele ficou de fora.`);
  const juntarFaixa = (de, ate, nome, passo = 1) => {
    const a = paraDia(de);
    const b = Math.max(a, paraDia(ate));
    if (b - a >= LIMITE_DIAS_EXCECAO) {
      avisar(`A folga "${nome}" do calendário passa de um ano; só entraram os dias até ${dataBr(paraIso(a + LIMITE_DIAS_EXCECAO - 1))}.`);
    }
    for (let n = a; n <= b && n - a < LIMITE_DIAS_EXCECAO; n += passo) {
      const data = paraIso(n);
      if (!feriados.has(data)) feriados.set(data, nome);
    }
  };

  const antigas = [];
  for (const wd of filhos(filho(cal, 'WeekDays'), 'WeekDay')) {
    const tipo = inteiro(textoDe(wd, 'DayType'));
    const trabalha = textoDe(wd, 'DayWorking') === '1';
    if (tipo >= 1 && tipo <= 7) {
      if (trabalha) dias.add(tipo - 1);
      else dias.delete(tipo - 1);
    } else if (tipo === 0) {
      // Jeito antigo (antes do Project 2007) de gravar feriado: dia "tipo 0" com período.
      const periodo = filho(wd, 'TimePeriod');
      const de = parteData(textoDe(periodo, 'FromDate'));
      if (de) antigas.push({ de, ate: fimDaFaixa(textoDe(periodo, 'ToDate'), de), trabalha });
    }
  }

  for (const ex of filhos(filho(cal, 'Exceptions'), 'Exception')) {
    const periodo = filho(ex, 'TimePeriod');
    const de = parteData(textoDe(periodo, 'FromDate'));
    if (!de) continue;
    const ate = fimDaFaixa(textoDe(periodo, 'ToDate'), de);
    const nome = textoDe(ex, 'Name') || 'Feriado';
    if (textoDe(ex, 'DayWorking') === '1') {
      diaExtra(de);
      continue;
    }
    const tipo = inteiro(textoDe(ex, 'Type'));
    if (tipo === null || tipo === 1) {
      juntarFaixa(de, ate, nome, Math.max(1, inteiro(textoDe(ex, 'Period')) || 1));
      continue;
    }
    // Repetição anual (ex.: Natal todo ano): o mesmo dia e mês de cada ano da faixa,
    // quando a conta bate com o número de ocorrências do arquivo.
    const anos = [];
    for (let ano = Number(de.slice(0, 4)); ano <= Number(ate.slice(0, 4)); ano++) {
      const data = parteData(`${ano}${de.slice(4)}`);
      if (data && data <= ate) anos.push(data);
    }
    const ocorrencias = inteiro(textoDe(ex, 'Occurrences'));
    if (anos.length > 1 && (ocorrencias === null || ocorrencias === anos.length)) {
      for (const data of anos) if (!feriados.has(data)) feriados.set(data, nome);
    } else {
      juntarFaixa(de, de, nome);
      if (de !== ate) {
        avisar(`A folga "${nome}" do calendário se repete de um jeito que o sistema não lê; só entrou o dia ${dataBr(de)}. Confira os feriados.`);
      }
    }
  }

  for (const { de, ate, trabalha } of antigas) {
    if (trabalha) diaExtra(de);
    else juntarFaixa(de, ate, 'Feriado');
  }
  return { dias, feriados };
}

export function importarMspdi(xml) {
  if (typeof xml !== 'string' || !xml.trim()) throw new Error(NAO_E_PROJETO);
  const raiz = lerXml(xml).filhos[0];
  if (!raiz || raiz.nome !== 'Project') throw new Error(NAO_E_PROJETO);

  const avisos = [];
  const avisar = (frase) => {
    if (!avisos.includes(frase)) avisos.push(frase);
  };
  const minutosLidos = numero(textoDe(raiz, 'MinutesPerDay'));
  const minutosDia = minutosLidos > 0 ? minutosLidos : MINUTOS_DIA;

  // Tarefas, na ordem do arquivo. A tarefa 0 (resumo do projeto) e as linhas em branco ficam de fora.
  const lidas = [];
  const porUid = new Map();
  for (const el of filhos(filho(raiz, 'Tasks'), 'Task')) {
    const uid = inteiro(textoDe(el, 'UID'));
    const nome = textoDe(el, 'Name');
    const nivelLido = inteiro(textoDe(el, 'OutlineLevel'));
    if (uid === null || uid === 0 || nivelLido === 0 || textoDe(el, 'IsNull') === '1' || !nome) continue;
    if (porUid.has(uid)) {
      avisar(`Duas tarefas do arquivo usam o mesmo número (UID ${uid}); só a primeira, "${porUid.get(uid).nome}", entrou.`);
      continue;
    }
    const marco = textoDe(el, 'Milestone') === '1';
    let duracao = 0;
    if (!marco) {
      const minutos = minutosDaDuracao(textoDe(el, 'Duration'));
      const formato = inteiro(textoDe(el, 'DurationFormat'));
      const corrido = FORMATOS_DECORRIDOS.has(formato);
      if (minutos === null) {
        if (textoDe(el, 'Duration')) avisar(`Não deu para ler a duração de "${nome}"; ela entrou com 0 dia.`);
      } else {
        duracao = Math.max(0, arredondar(minutos / (corrido ? MINUTOS_DIA_CORRIDO : minutosDia)));
        if (corrido) avisar(`A duração de "${nome}" estava em dias corridos; entrou como ${duracao} ${duracao === 1 ? 'dia' : 'dias'} de trabalho.`);
      }
    }
    const progresso = numero(textoDe(el, 'PercentComplete'));
    const notas = textoDe(el, 'Notes');
    const tarefa = {
      uid,
      pai_uid: null,
      ordem: 0,
      nome,
      inicio: parteData(textoDe(el, 'Start')),
      duracao,
      marco,
      progresso: progresso === null ? 0 : Math.min(100, Math.max(0, arredondar(progresso))),
      responsavel_nome: null,
      notas: notas || null,
    };
    lidas.push({ tarefa, el, nivel: nivelLido ?? 1 });
    porUid.set(uid, tarefa);
  }
  if (!lidas.length) throw new Error(SEM_TAREFAS);

  // Pai pelo nível do tópico; ordem é a posição entre os irmãos.
  const pilha = [];
  const contagem = new Map();
  const resumos = new Set();
  for (const item of lidas) {
    while (pilha.length && pilha[pilha.length - 1].nivel >= item.nivel) pilha.pop();
    const pai = pilha.length ? pilha[pilha.length - 1].tarefa.uid : null;
    item.tarefa.pai_uid = pai;
    if (pai !== null) resumos.add(pai);
    const chave = pai ?? '';
    contagem.set(chave, (contagem.get(chave) || 0) + 1);
    item.tarefa.ordem = contagem.get(chave);
    pilha.push(item);
  }

  // Responsável: o primeiro recurso alocado na tarefa.
  const recursos = new Map();
  for (const r of filhos(filho(raiz, 'Resources'), 'Resource')) {
    const uid = inteiro(textoDe(r, 'UID'));
    const nome = textoDe(r, 'Name');
    if (uid !== null && uid >= 0 && nome && textoDe(r, 'IsNull') !== '1' && !recursos.has(uid)) recursos.set(uid, nome);
  }
  for (const a of filhos(filho(raiz, 'Assignments'), 'Assignment')) {
    const tarefa = porUid.get(inteiro(textoDe(a, 'TaskUID')));
    const recurso = inteiro(textoDe(a, 'ResourceUID'));
    if (!tarefa || recurso === null || recurso < 0 || !recursos.has(recurso)) continue;
    if (tarefa.responsavel_nome === null) tarefa.responsavel_nome = recursos.get(recurso);
  }

  // Ligações: ficam de fora as que apontam para tarefa ausente ou mexem com tarefa-resumo.
  const dependencias = [];
  const pares = new Set();
  for (const { tarefa, el } of lidas) {
    for (const link of filhos(el, 'PredecessorLink')) {
      const uidPred = inteiro(textoDe(link, 'PredecessorUID'));
      const pred = porUid.get(uidPred);
      if (!pred) {
        avisar(`"${tarefa.nome}" dependia de uma tarefa que não está no arquivo (UID ${uidPred ?? 'vazio'}); essa ligação ficou de fora.`);
        continue;
      }
      if (pred === tarefa) continue;
      if (resumos.has(tarefa.uid) || resumos.has(pred.uid)) {
        avisar(`A ligação de "${pred.nome}" para "${tarefa.nome}" ficou de fora: no sistema, tarefa-resumo (que tem subtarefas) não tem ligação.`);
        continue;
      }
      const par = `${pred.uid}>${tarefa.uid}`;
      if (pares.has(par)) {
        avisar(`A ligação de "${pred.nome}" para "${tarefa.nome}" estava repetida; ficou só a primeira.`);
        continue;
      }
      pares.add(par);
      const tipo = TIPO_DO_CODIGO[inteiro(textoDe(link, 'Type'))] || 'FS';
      const lag = numero(textoDe(link, 'LinkLag')) || 0;
      const formato = inteiro(textoDe(link, 'LagFormat'));
      let defasagem = 0;
      if (FORMATOS_PORCENTAGEM.has(formato)) {
        if (lag) avisar(`A defasagem da ligação de "${pred.nome}" para "${tarefa.nome}" estava em porcentagem; entrou como 0. Confira.`);
      } else if (FORMATOS_DECORRIDOS.has(formato)) {
        defasagem = arredondar(lag / 10 / MINUTOS_DIA_CORRIDO);
        if (lag) avisar(`A defasagem da ligação de "${pred.nome}" para "${tarefa.nome}" estava em dias corridos; entrou como ${defasagem} em dias de trabalho.`);
      } else {
        defasagem = arredondar(lag / 10 / minutosDia);
      }
      dependencias.push({ tarefa_uid: tarefa.uid, predecessora_uid: pred.uid, tipo, defasagem });
    }
  }

  // Calendário do projeto; sem ele, segunda a sexta e nenhum feriado.
  const calendarios = filhos(filho(raiz, 'Calendars'), 'Calendar');
  const calPorUid = new Map(calendarios.map((c) => [textoDe(c, 'UID'), c]));
  const uidCal = textoDe(raiz, 'CalendarUID');
  const calEl = (uidCal && calPorUid.get(uidCal))
    || calendarios.find((c) => textoDe(c, 'IsBaseCalendar') === '1')
    || calendarios[0];
  const lido = calEl ? lerCalendario(calEl, calPorUid, avisar) : { dias: new Set(DIAS_PADRAO), feriados: new Map() };
  let diasSemana = [...lido.dias].sort((a, b) => a - b);
  if (!diasSemana.length) {
    avisar('O calendário do arquivo não tem nenhum dia de trabalho na semana; entrou segunda a sexta.');
    diasSemana = [...DIAS_PADRAO];
  }
  const feriados = [...lido.feriados]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([data, nome]) => ({ data, nome }));

  const titulo = textoDe(raiz, 'Title');
  const arquivo = textoDe(raiz, 'Name').replace(/\.(xml|mpp)$/i, '').trim();
  const inicios = lidas.map(({ tarefa }) => tarefa.inicio).filter(Boolean).sort();
  return {
    projeto: {
      nome: titulo || arquivo || 'Projeto importado',
      inicio: parteData(textoDe(raiz, 'StartDate')) || inicios[0] || null,
      diasSemana,
      feriados,
    },
    tarefas: lidas.map(({ tarefa }) => tarefa),
    dependencias,
    avisos,
  };
}
