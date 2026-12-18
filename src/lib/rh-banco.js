// Banco de horas do RH (docs/rh.md). As regras vêm da Central de RH do "Sistema Innomaker":
//  - trabalhado: cada ENTRADA com a SAÍDA seguinte, excluindo apenas a sobreposição com o almoço previsto;
//  - previsto: a Planilha de Horas vigente no dia (blocos de 30 min marcados como Trabalho) ou, sem
//    planilha, a jornada vigente (entrada a saída, menos o intervalo), nos dias de trabalho dela;
//  - eventos (ADM › Configurações): o tipo do evento abona as horas previstas e/ou faz as horas
//    trabalhadas contarem em dobro; vale para a pessoa do evento ou para todos;
//  - abono: feriado do calendário (dia inteiro) e pedidos aprovados (férias e atestado: dia inteiro;
//    folga e prova: as horas pedidas). O abono nunca passa do previsto do dia;
//  - hora em dobro: trabalho no sábado, no domingo ou no feriado, para todos os vínculos;
//  - saldo do dia = trabalhado (com dobra) + abono − previsto; saldo do banco = soma dos dias desde o
//    início do banco + créditos e débitos (folga aprovada, ajuste do RH).
// Sem os erros que a auditoria achou lá: cada dia conta uma vez só, dia que ainda não chegou não vira
// dívida e o dia de hoje só conta depois da última saída.
// Módulo puro: não fala com o banco nem com a web. Datas AAAA-MM-DD, contas em UTC.

const DIA_MS = 86400000;
export const LIMITE_PROVA_HORAS = 6;

export function minutosDe(hhmm) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(hhmm ?? ''));
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}
export const horaDe = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
export const diaDaSemana = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay();
export const somarDias = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DIA_MS).toISOString().slice(0, 10);

// A apuração começa na primeira batida efetivamente registrada, nunca na admissão.
// Na readmissão, as batidas do vínculo anterior não iniciam o novo banco.
export function primeiraBatidaDoBanco(ponto, readmitidoEm = null) {
  return [...ponto.entries()].filter(([data, marcacoes]) => marcacoes.length > 0 && (!readmitidoEm || data >= readmitidoEm))
    .map(([data]) => data).sort()[0] || null;
}

// Marcações do dia em ordem de hora, com o tipo conferido.
export function normalizarMarcacoes(lista) {
  if (!Array.isArray(lista)) throw new Error('As marcações vieram em formato inválido.');
  if (lista.length > 16) throw new Error('Um dia aceita até 16 marcações.');
  const saida = lista.map((m) => {
    const min = minutosDe(m?.hora);
    if (min == null) throw new Error(`Hora inválida: "${m?.hora ?? ''}". Use HH:MM.`);
    if (!['ENTRADA', 'SAIDA'].includes(m?.tipo)) throw new Error('Cada marcação é Entrada ou Saída.');
    return { hora: horaDe(min), tipo: m.tipo };
  });
  return saida.sort((a, b) => (a.hora < b.hora ? -1 : a.hora > b.hora ? 1 : 0));
}

// Trabalhado no dia. Entrada repetida vale a primeira; saída sem entrada fica de fora;
// saída antes da entrada é trabalho que passou da meia-noite.
export function minutosTrabalhados(marcacoes = []) {
  let total = 0;
  let aberta = null;
  for (const m of marcacoes) {
    const t = minutosDe(m.hora);
    if (t == null) continue;
    if (m.tipo === 'ENTRADA') {
      if (aberta == null) aberta = t;
    } else if (m.tipo === 'SAIDA' && aberta != null) {
      total += t >= aberta ? t - aberta : t + 1440 - aberta;
      aberta = null;
    }
  }
  return total;
}
export const diaFechado = (marcacoes = []) => marcacoes.length > 0 && marcacoes[marcacoes.length - 1].tipo === 'SAIDA';

// Jornada vigente na data: a de maior início que não passa da data. Empate: vale a que vem depois na
// lista (as versões da Planilha de Horas vêm depois das jornadas antigas, em ordem de gravação).
export function jornadaNaData(jornadas = [], iso) {
  // Uma planilha substitui os horários anteriores. Vencida, não ressuscita a jornada antiga.
  const planilha = jornadas.filter((j) => j.planilha && j.inicio <= iso)
    .reduce((atual, j) => !atual || j.inicio >= atual.inicio ? j : atual, null);
  if (planilha) return !planilha.fim || iso <= planilha.fim ? planilha : null;
  let atual = null;
  for (const j of jornadas) if (j.inicio <= iso && (!j.fim || iso <= j.fim) && (!atual || j.inicio >= atual.inicio)) atual = j;
  return atual;
}

// Intervalos de trabalho previstos no dia, em minutos desde 00:00: da planilha (blocos de 30 min de
// Trabalho, chave "dia-HH:MM", dia 0 = domingo) ou da jornada (entrada a saída, menos o intervalo).
export function intervalosPrevistos(j, iso) {
  if (!j) return [];
  const dia = diaDaSemana(iso);
  if (j.blocos) {
    return Object.entries(j.blocos).filter(([k, v]) => v === 'T' && k.startsWith(`${dia}-`))
      .map(([k]) => minutosDe(k.slice(2))).filter((m) => m != null).sort((a, b) => a - b).map((m) => [m, m + 30]);
  }
  if (!(j.dias_semana || []).map(Number).includes(dia)) return [];
  const e = minutosDe(j.entrada);
  const s = minutosDe(j.saida);
  if (e == null || s == null || s <= e) return [];
  const ii = minutosDe(j.intervalo_inicio);
  const fi = minutosDe(j.intervalo_fim);
  if (ii != null && fi != null && fi > ii && ii < s && fi > e) return [[e, Math.max(e, ii)], [Math.min(s, fi), s]].filter(([a, b]) => b > a);
  return [[e, s]];
}

export const minutosPrevistos = (j, iso) => j?.minutos_dia
  ? Number(j.minutos_dia[diaDaSemana(iso)] || 0)
  : intervalosPrevistos(j, iso).reduce((t, [a, b]) => t + b - a, 0);

// Duração diária sem uma grade não define horários de relógio. Só oferece blocos
// inteiros de trabalho; almoço, aula e outros intervalos ficam fora da seleção.
export function ofertaAusenciaNaData(j,data) {
  const definido=Boolean(j&&!j.minutos_dia),blocos=[];
  if(definido)for(const [a,b] of intervalosPrevistos(j,data))for(let m=Math.ceil(a/30)*30;m+30<=b;m+=30)blocos.push(horaDe(m));
  return {previsto_minutos:minutosPrevistos(j,data),horario_definido:definido,blocos:[...new Set(blocos)].sort()};
}

// Minutos de um horário (início–fim) que caem dentro dos intervalos previstos.
export const sobreposicao = (intervalos, ini, fim) => intervalos.reduce((t, [a, b]) => t + Math.max(0, Math.min(b, fim) - Math.max(a, ini)), 0);

// Eventos que valem num dia (já filtrados pela pessoa): abono e dobra do tipo do evento.
export function efeitoEventos(eventos = [], iso, intervalos = [], previstoInformado = null) {
  const doDia = eventos.filter((e) => e.data <= iso && iso <= (e.data_fim || e.data));
  const previsto = previstoInformado ?? intervalos.reduce((t, [a, b]) => t + b - a, 0);
  let abono = 0;
  for (const e of doDia.filter((x) => x.abona)) {
    const ini = minutosDe(e.hora_inicio);
    const fim = minutosDe(e.hora_fim);
    abono += ini != null && fim != null ? sobreposicao(intervalos, ini, fim) : previsto;
  }
  return { abono: Math.min(previsto, abono), dobra: doDia.some((x) => x.dobra), titulos: doDia.map((x) => x.titulo) };
}

// Minutos previstos numa semana inteira da jornada (para o limite do dia de prova do estagiário).
// 04/01/2026 foi domingo: somar d dias dá o dia da semana d.
export const minutosDaSemana = (j) => [0, 1, 2, 3, 4, 5, 6].reduce((s, d) => s + minutosPrevistos(j, somarDias('2026-01-04', d)), 0);

// Limite de horas do dia de prova: 6 h; estagiário, um décimo das horas da semana.
export function limiteProva(vinculo, jornada) {
  if (vinculo !== 'ESTAGIO') return LIMITE_PROVA_HORAS;
  const semana = minutosDaSemana(jornada) / 60;
  return semana ? Math.round((semana / 10) * 2) / 2 : LIMITE_PROVA_HORAS;
}

export function calcularDia({ data, jornada, marcacoes = [], feriado = false, abonoPedidos = 0, estagiario = false, eventos = [] }) {
  const intervalos = intervalosPrevistos(jornada, data);
  const previsto = minutosPrevistos(jornada, data);
  const trabalhado = minutosLiquidos(marcacoes, jornada, data);
  const fds = [0, 6].includes(diaDaSemana(data));
  const ev = efeitoEventos(eventos, data, intervalos, previsto);
  const dobra = fds || feriado || ev.dobra;
  const creditado = dobra ? trabalhado * 2 : trabalhado;
  const abono = Math.min(previsto, (feriado ? previsto : 0) + abonoPedidos + ev.abono);
  return { previsto, trabalhado, creditado, abono, dobra, saldo: creditado + abono - previsto };
}

// Não desconta duas vezes o almoço já registrado nas saídas/entradas e não inventa
// um intervalo para planilhas com somente totais diários. Horas extras fora da grade contam.
export function minutosLiquidos(marcacoes, jornada, data) {
  const dia = diaDaSemana(data);
  let almocos = [];
  if (jornada?.blocos) {
    almocos = Object.entries(jornada.blocos).filter(([k, v]) => v === 'A' && k.startsWith(`${dia}-`))
      .map(([k]) => minutosDe(k.slice(2))).filter((m) => m != null).map((m) => [m, m + 30]);
  } else if (jornada && (jornada.dias_semana || []).map(Number).includes(dia)) {
    const a = minutosDe(jornada.intervalo_inicio), b = minutosDe(jornada.intervalo_fim);
    if (a != null && b > a) almocos = [[a, b]];
  }
  let aberta = null, desconto = 0;
  for (const m of marcacoes) {
    const min = minutosDe(m.hora);
    if (min == null) continue;
    if (m.tipo === 'ENTRADA' && aberta == null) aberta = min;
    else if (m.tipo === 'SAIDA' && aberta != null) {
      desconto += sobreposicao(almocos, aberta, min < aberta ? min + 1440 : min);
      aberta = null;
    }
  }
  return minutosTrabalhados(marcacoes) - desconto;
}

// Abono de cada dia vindo dos pedidos aprovados. Dia inteiro = previsto do dia (fica no teto do dia).
export function abonosDosPedidos(pedidos = []) {
  const mapa = new Map();
  for (const p of pedidos) {
    if (p.estado !== 'APROVADO') continue;
    for (const d of datasDoPedido(p)) {
      const atual = mapa.get(d) || { minutos: 0, inteiro: false, motivos: [] };
      if(p.periodos?.length)atual.minutos+=p.periodos.find(p=>p.data===d).blocos.length*30;
      else if (p.horas == null || ['FERIAS'].includes(p.tipo)) atual.inteiro = true;
      else atual.minutos += Math.round(Number(p.horas) * 60);
      atual.motivos.push(p.tipo);
      mapa.set(d, atual);
    }
  }
  return mapa;
}

export function datasDoPedido(p,de=p.inicio,ate=p.fim) {
  if(p.periodos?.length)return p.periodos.map(d=>d.data).filter(d=>d>=de&&d<=ate);
  const datas=[];for(let d=p.inicio<de ? de : p.inicio;d<=p.fim&&d<=ate;d=somarDias(d,1))datas.push(d);return datas;
}

// Fim da grade do dia, em minutos (0 quando o dia não tem horário previsto).
export function fimDaGrade(jornada, iso) {
  const intervalos = intervalosPrevistos(jornada, iso);
  return intervalos.length ? Math.max(...intervalos.map(([, f]) => f)) : 0;
}

// Banco de horas de uma pessoa. Devolve os dias do período (de..ate) e o saldo do banco até "ate"
// (ou até hoje, se "ate" ainda não chegou). Dias futuros aparecem só com o previsto.
// Regras de contagem, as mesmas no Banco de Horas, no Painel do RH e no relatório em PDF:
// - dias antes da virada (fechamento oficial) são "Período fechado": a diferença do dia aparece (desde a
//   primeira batida), mas fica fora da variação e do saldo, porque já está no saldo oficial;
// - hoje só conta depois da saída e depois do fim da grade (a saída do almoço não fecha o dia);
// - depois do desligamento os dias não contam mais.
// "calculo_fechado" soma os dias fechados; vale como total quando o período inteiro é fechado ("todo_fechado").
export function bancoDeHoras({
  de, ate, hoje, agora = null, inicioBanco, inicioHistorico = inicioBanco, virada = null, fim = null, jornadas = [], ponto = new Map(), feriados = new Set(), pedidos = [], creditos = [], vinculo = 'CLT', eventos = [],
}) {
  const estagiario = vinculo === 'ESTAGIO';
  const abonos = abonosDosPedidos(pedidos);
  const agoraMin = agora == null ? null : minutosDe(agora);
  const hojeFechado = (d) => diaFechado(ponto.get(d) || []) && (agoraMin == null || agoraMin >= fimDaGrade(jornadaNaData(jornadas, d), d));
  const conta = (d) => (!fim || d <= fim) && (d < hoje || (d === hoje && hojeFechado(d)));
  const dia = (d) => {
    const ab = abonos.get(d);
    const j = jornadaNaData(jornadas, d);
    const apuracaoPendente = !j && jornadas.some(x => x.planilha && x.inicio <= d);
    const abonoPedidos = ab ? (ab.inteiro ? 24 * 60 : ab.minutos) : 0;
    return { data: d, ...calcularDia({ data: d, jornada: j, marcacoes: ponto.get(d) || [], feriado: feriados.has(d), abonoPedidos, estagiario, eventos }),
      apuracao_pendente: apuracaoPendente, feriado: feriados.has(d), pedidos: ab ? ab.motivos : [], eventos: efeitoEventos(eventos, d).titulos, marcacoes: ponto.get(d) || [] };
  };
  const vale = (d, x) => Boolean(inicioBanco) && d >= inicioBanco && conta(d) && !x.apuracao_pendente;
  const fechadoCalculavel = (d, x) => Boolean(virada) && d < virada && Boolean(inicioHistorico) && d >= inicioHistorico
    && conta(d) && !x.apuracao_pendente && Boolean(jornadaNaData(jornadas, d));
  const dias = [];
  const periodo = { previsto: 0, trabalhado: 0, creditado: 0, abono: 0, saldo: 0 };
  const calculoFechado = { previsto: 0, trabalhado: 0, creditado: 0, abono: 0, saldo: 0 };
  for (let d = de; d <= ate; d = somarDias(d, 1)) {
    const x = dia(d);
    const v = vale(d, x);
    const f = !v && fechadoCalculavel(d, x);
    dias.push({ ...x, conta: v, fechado: Boolean(virada) && d < virada, desligado: Boolean(fim) && d > fim, diferenca_dia: v || f ? x.saldo : null, saldo: v ? x.saldo : null });
    if (v) for (const k of Object.keys(periodo)) periodo[k] += x[k];
    if (f) for (const k of Object.keys(calculoFechado)) calculoFechado[k] += x[k];
  }
  // Saldo do banco: os dias que contam desde o início do banco, mais os lançamentos até a mesma data.
  const limite = ate < hoje ? ate : hoje;
  let saldo = 0;
  if (inicioBanco) {
    for (let d = inicioBanco; d <= limite; d = somarDias(d, 1)) {
      const x = dia(d);
      if (vale(d, x)) saldo += x.saldo;
    }
  }
  const creditosMin = creditos.filter((c) => c.data <= limite).reduce((s, c) => s + Math.round(Number(c.horas) * 60), 0);
  return { dias, periodo, calculo_fechado: calculoFechado, todo_fechado: Boolean(virada) && ate < virada, creditos: creditosMin, saldo: saldo + creditosMin, ate: limite };
}
