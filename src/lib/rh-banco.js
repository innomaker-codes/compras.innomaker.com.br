// Banco de horas do RH (docs/rh.md). As regras vêm da Central de RH do "Sistema Innomaker":
//  - trabalhado: cada ENTRADA com a SAÍDA seguinte (o almoço é marcado, não descontado sozinho);
//  - previsto: a jornada vigente no dia (entrada a saída, menos o intervalo), nos dias de trabalho dela;
//  - abono: feriado do calendário (dia inteiro) e pedidos aprovados (férias e atestado: dia inteiro;
//    folga e prova: as horas pedidas). O abono nunca passa do previsto do dia;
//  - hora em dobro: trabalho no sábado, no domingo ou no feriado (estagiário não tem dobra);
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

// Jornada vigente na data: a de maior início que não passa da data.
export function jornadaNaData(jornadas = [], iso) {
  let atual = null;
  for (const j of jornadas) if (j.inicio <= iso && (!atual || j.inicio > atual.inicio)) atual = j;
  return atual;
}

export function minutosPrevistos(j, iso) {
  if (!j || !(j.dias_semana || []).map(Number).includes(diaDaSemana(iso))) return 0;
  const e = minutosDe(j.entrada);
  const s = minutosDe(j.saida);
  if (e == null || s == null || s <= e) return 0;
  let total = s - e;
  const ii = minutosDe(j.intervalo_inicio);
  const fi = minutosDe(j.intervalo_fim);
  if (ii != null && fi != null && fi > ii) total -= Math.max(0, Math.min(s, fi) - Math.max(e, ii));
  return Math.max(0, total);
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

export function calcularDia({ data, jornada, marcacoes = [], feriado = false, abonoPedidos = 0, estagiario = false }) {
  const previsto = minutosPrevistos(jornada, data);
  const trabalhado = minutosTrabalhados(marcacoes);
  const fds = [0, 6].includes(diaDaSemana(data));
  const dobra = !estagiario && (fds || feriado);
  const creditado = dobra ? trabalhado * 2 : trabalhado;
  const abono = Math.min(previsto, (feriado ? previsto : 0) + abonoPedidos);
  return { previsto, trabalhado, creditado, abono, dobra, saldo: creditado + abono - previsto };
}

// Abono de cada dia vindo dos pedidos aprovados. Dia inteiro = previsto do dia (fica no teto do dia).
export function abonosDosPedidos(pedidos = []) {
  const mapa = new Map();
  for (const p of pedidos) {
    if (p.estado !== 'APROVADO') continue;
    for (let d = p.inicio; d <= p.fim; d = somarDias(d, 1)) {
      const atual = mapa.get(d) || { minutos: 0, inteiro: false, motivos: [] };
      if (p.horas == null || ['FERIAS'].includes(p.tipo)) atual.inteiro = true;
      else atual.minutos += Math.round(Number(p.horas) * 60);
      atual.motivos.push(p.tipo);
      mapa.set(d, atual);
    }
  }
  return mapa;
}

// Banco de horas de uma pessoa. Devolve os dias do período (de..ate) e o saldo do banco até "ate"
// (ou até hoje, se "ate" ainda não chegou). Dias futuros aparecem só com o previsto.
export function bancoDeHoras({
  de, ate, hoje, inicioBanco, jornadas = [], ponto = new Map(), feriados = new Set(), pedidos = [], creditos = [], vinculo = 'CLT',
}) {
  const estagiario = vinculo === 'ESTAGIO';
  const abonos = abonosDosPedidos(pedidos);
  const conta = (d) => d < hoje || (d === hoje && diaFechado(ponto.get(d) || []));
  const dia = (d) => {
    const ab = abonos.get(d);
    const j = jornadaNaData(jornadas, d);
    const abonoPedidos = ab ? (ab.inteiro ? 24 * 60 : ab.minutos) : 0;
    return { data: d, ...calcularDia({ data: d, jornada: j, marcacoes: ponto.get(d) || [], feriado: feriados.has(d), abonoPedidos, estagiario }),
      feriado: feriados.has(d), pedidos: ab ? ab.motivos : [], marcacoes: ponto.get(d) || [] };
  };
  const dias = [];
  const periodo = { previsto: 0, trabalhado: 0, creditado: 0, abono: 0, saldo: 0 };
  for (let d = de; d <= ate; d = somarDias(d, 1)) {
    const x = dia(d);
    const vale = conta(d) && (!inicioBanco || d >= inicioBanco) && Boolean(inicioBanco);
    dias.push({ ...x, conta: vale, saldo: vale ? x.saldo : null });
    if (vale) for (const k of Object.keys(periodo)) periodo[k] += x[k];
  }
  // Saldo do banco: do início do banco até o último dia que conta.
  const limite = ate < hoje ? ate : hoje;
  let saldo = 0;
  if (inicioBanco) {
    for (let d = inicioBanco; d <= limite; d = somarDias(d, 1)) if (conta(d)) saldo += dia(d).saldo;
  }
  const creditosMin = creditos.filter((c) => c.data <= limite).reduce((s, c) => s + Math.round(Number(c.horas) * 60), 0);
  return { dias, periodo, creditos: creditosMin, saldo: saldo + creditosMin, ate: limite };
}
