// Cronograma das tarefas de um projeto, no jeito do MS Project: dias úteis, ligações e caminho crítico.
// Tudo em dias inteiros: uma tarefa de d dias que começa no dia útil S termina no d-ésimo dia útil
// contado a partir de S. Marco tem duração zero: começa e termina no mesmo dia.
// As datas são textos AAAA-MM-DD; as contas são feitas em UTC para o horário de verão não atrapalhar.
// Módulo puro: não fala com o banco nem com a web.

const DIA_MS = 86400000;
const TIPOS = ['FS', 'SS', 'FF', 'SF'];
// Dez anos seguidos sem dia útil só acontece com calendário quebrado.
const LIMITE_BUSCA = 3660;

const paraIso = (n) => new Date(n * DIA_MS).toISOString().slice(0, 10);

// Número de dias desde 01/01/1970. Recusa datas que não existem (ex.: 2026-02-30).
function paraDia(iso, onde) {
  const m = typeof iso === 'string' ? /^(\d{4})-(\d{2})-(\d{2})/.exec(iso) : null;
  if (m) {
    const n = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DIA_MS;
    if (paraIso(n) === m[0]) return n;
  }
  throw new Error(`Data inválida em ${onde}: "${iso}". Use o formato AAAA-MM-DD.`);
}

// 01/01/1970 foi uma quinta-feira (4).
const diaDaSemana = (n) => (((n + 4) % 7) + 7) % 7;

export function calendarioDeTrabalho({ diasSemana, feriados = [] } = {}) {
  const dias = new Set();
  for (const d of diasSemana || []) {
    const n = Number(d);
    if (!Number.isInteger(n) || n < 0 || n > 6) {
      throw new Error(`Dia da semana inválido: "${d}". Use de 0 (domingo) a 6 (sábado).`);
    }
    dias.add(n);
  }
  if (!dias.size) throw new Error('O calendário precisa de pelo menos um dia de trabalho na semana.');
  // Feriado nunca é dia útil, mesmo caindo num dia de trabalho da semana.
  const folgas = new Set((feriados || []).map((f) => paraDia(f, 'feriado')));
  const util = (n) => dias.has(diaDaSemana(n)) && !folgas.has(n);

  const andarAteUtil = (n, passo) => {
    for (let i = 0; i < LIMITE_BUSCA; i++, n += passo) if (util(n)) return n;
    throw new Error('O calendário não tem nenhum dia útil em dez anos. Confira os feriados.');
  };
  const somar = (n, qtd) => {
    const passo = qtd < 0 ? -1 : 1;
    for (let falta = Math.abs(qtd); falta > 0; falta--) n = andarAteUtil(n + passo, passo);
    return n;
  };
  const entre = (a, b) => {
    if (b < a) return -entre(b, a);
    let total = 0;
    for (let n = a; n < b; n++) if (util(n)) total++;
    return total;
  };

  return {
    util: (iso) => util(paraDia(iso, 'calendário')),
    proximoUtil: (iso) => paraIso(andarAteUtil(paraDia(iso, 'calendário'), 1)),
    anteriorUtil: (iso) => paraIso(andarAteUtil(paraDia(iso, 'calendário'), -1)),
    somarDiasUteis(iso, n) {
      if (!Number.isInteger(n)) throw new Error(`Quantidade de dias úteis inválida: "${n}". Use um número inteiro.`);
      return paraIso(somar(paraDia(iso, 'calendário'), n));
    },
    // Dias úteis d com a <= d < b; negativo quando b vem antes de a.
    diasUteisEntre: (a, b) => entre(paraDia(a, 'calendário'), paraDia(b, 'calendário')),
  };
}

const maior = (a, b) => (b > a ? b : a);
const menor = (a, b) => (b < a ? b : a);
const nome = (no) => `"${no.t.nome || `#${no.t.id}`}"`;

export function agendar({ tarefas = [], dependencias = [], calendario, inicioProjeto } = {}) {
  if (!tarefas.length) return { tarefas: [], fim: null };
  // Aceita o calendário pronto ou só a configuração dele ({ diasSemana, feriados }).
  const cal = typeof calendario?.somarDiasUteis === 'function' ? calendario : calendarioDeTrabalho(calendario);
  const inicioBase = paraIso(paraDia(inicioProjeto, 'início do projeto'));
  const somar = (iso, n) => cal.somarDiasUteis(iso, n);
  // Ausências do responsável aprovadas pelo Gerente (t.ausencias: datas AAAA-MM-DD): só para aquela
  // tarefa, esses dias não contam como dia de trabalho. As defasagens das ligações seguem o calendário
  // do projeto. Só vale quando o calendário vem como configuração ({ diasSemana, feriados }).
  const config = typeof calendario?.somarDiasUteis === 'function' ? null : calendario;
  const calendarios = new Map();
  const calendarioDa = (t) => {
    const extra = Array.isArray(t.ausencias) ? t.ausencias.filter(Boolean) : [];
    if (!extra.length || !config) return cal;
    const chave = [...new Set(extra)].sort().join(',');
    if (!calendarios.has(chave)) calendarios.set(chave, calendarioDeTrabalho({ ...config, feriados: [...(config.feriados || []), ...extra] }));
    return calendarios.get(chave);
  };
  const fimPeloInicio = (no, inicio) => (no.d >= 1 ? no.cal.somarDiasUteis(inicio, no.d - 1) : inicio);
  const inicioPeloFim = (no, fim) => (no.d >= 1 ? no.cal.somarDiasUteis(fim, -(no.d - 1)) : fim);

  // Ids comparados como texto: 7 e "7" são a mesma tarefa.
  const nos = new Map();
  tarefas.forEach((t, i) => {
    const chave = String(t.id);
    if (nos.has(chave)) throw new Error(`A tarefa ${nome({ t })} aparece duas vezes (id ${t.id}).`);
    nos.set(chave, { t, i, pai: null, filhos: [], preds: [], succs: [] });
  });
  const lista = [...nos.values()];

  // Fases: o pai precisa existir e ninguém pode estar dentro de si mesmo.
  for (const no of lista) {
    if (no.t.pai_id == null) continue;
    const pai = nos.get(String(no.t.pai_id));
    if (!pai) throw new Error(`A tarefa ${nome(no)} está dentro de uma fase que não existe (id ${no.t.pai_id}).`);
    no.pai = pai;
    pai.filhos.push(no);
  }
  for (const no of lista) {
    const caminho = [no];
    for (let p = no.pai; p; p = p.pai) {
      const k = caminho.indexOf(p);
      if (k >= 0) {
        const volta = [...caminho.slice(k), p].map(nome).join(' → ');
        throw new Error(`As fases formam um ciclo: ${volta} (cada uma está dentro da seguinte).`);
      }
      caminho.push(p);
    }
    no.nivel = caminho.length - 1;
  }

  // Tarefa com filhos é resumo (fase): a duração e o início fixo dela são ignorados.
  const folhas = lista.filter((no) => !no.filhos.length);
  for (const no of folhas) {
    const { t } = no;
    const d = t.marco ? 0 : Number(t.duracao ?? 0);
    if (!Number.isInteger(d) || d < 0) {
      throw new Error(`A duração de ${nome(no)} deve ser um número inteiro de dias úteis (zero ou mais).`);
    }
    no.d = d;
    no.cal = calendarioDa(t);
    no.fixo = t.inicio_fixo ? paraIso(paraDia(t.inicio_fixo, `início fixo de ${nome(no)}`)) : null;
    no.progresso = Math.min(100, Math.max(0, Number(t.progresso) || 0));
  }

  // Ligações só entre tarefas de verdade (folhas), nunca de uma tarefa com ela mesma.
  for (const dep of dependencias) {
    const suc = nos.get(String(dep.tarefa_id));
    const pre = nos.get(String(dep.predecessora_id));
    if (!suc) throw new Error(`Há uma ligação para uma tarefa que não existe (id ${dep.tarefa_id}).`);
    if (!pre) throw new Error(`A tarefa ${nome(suc)} depende de uma tarefa que não existe (id ${dep.predecessora_id}).`);
    if (suc === pre) throw new Error(`A tarefa ${nome(suc)} não pode depender dela mesma.`);
    const fases = [pre, suc].filter((no) => no.filhos.length);
    if (fases.length === 2) throw new Error(`Ligue as tarefas, não as fases ${nome(pre)} e ${nome(suc)}.`);
    if (fases.length === 1) throw new Error(`Ligue as tarefas, não a fase ${nome(fases[0])}.`);
    const tipo = String(dep.tipo ?? 'FS').toUpperCase();
    if (!TIPOS.includes(tipo)) {
      throw new Error(`Tipo de ligação inválido entre ${nome(pre)} e ${nome(suc)}: "${dep.tipo}". Use FS, SS, FF ou SF.`);
    }
    const lag = Number(dep.defasagem ?? 0);
    if (!Number.isInteger(lag)) {
      throw new Error(`A defasagem entre ${nome(pre)} e ${nome(suc)} deve ser um número inteiro de dias úteis.`);
    }
    const ligacao = { pre, suc, tipo, lag };
    pre.succs.push(ligacao);
    suc.preds.push(ligacao);
  }

  // Ordem de cálculo: cada tarefa depois de todas as suas predecessoras (ordenação topológica).
  const faltam = new Map(folhas.map((no) => [no, no.preds.length]));
  const ordem = folhas.filter((no) => !no.preds.length);
  for (let k = 0; k < ordem.length; k++) {
    for (const { suc } of ordem[k].succs) {
      faltam.set(suc, faltam.get(suc) - 1);
      if (!faltam.get(suc)) ordem.push(suc);
    }
  }
  if (ordem.length < folhas.length) throw new Error(`As ligações formam um ciclo: ${descreverCiclo(folhas, faltam)}.`);

  // Ida: a tarefa começa no último dos limites (início do projeto, início fixo, ligações),
  // sempre num dia útil.
  for (const no of ordem) {
    let cedo = no.fixo ? maior(inicioBase, no.fixo) : inicioBase;
    for (const { pre, tipo, lag } of no.preds) {
      let limite;
      if (tipo === 'FS') {
        // Depois de um marco, conta a partir do dia do marco; senão, do dia seguinte ao fim.
        limite = pre.d >= 1 ? somar(pre.fim, 1 + lag) : somar(pre.inicio, lag);
      } else if (tipo === 'SS') {
        limite = somar(pre.inicio, lag);
      } else if (tipo === 'FF') {
        limite = inicioPeloFim(no, somar(pre.fim, lag));
      } else {
        // SF: termina até a véspera (em dias úteis) do início da predecessora, mais a defasagem.
        limite = inicioPeloFim(no, somar(pre.inicio, lag - 1));
      }
      cedo = maior(cedo, limite);
    }
    no.inicio = no.cal.proximoUtil(cedo);
    no.fim = fimPeloInicio(no, no.inicio);
  }
  const fim = folhas.map((no) => no.fim).reduce(maior);

  // Volta: a data mais tarde que cada tarefa pode terminar sem atrasar o fim do projeto.
  // Ninguém termina depois do fim do projeto, mesmo ligada só pelo início (SS) a uma tarefa curta.
  for (const no of [...ordem].reverse()) {
    let tarde = fim;
    for (const { suc, tipo, lag } of no.succs) {
      let limite;
      if (tipo === 'FS') limite = no.d >= 1 ? somar(suc.inicioTarde, -(1 + lag)) : somar(suc.inicioTarde, -lag);
      else if (tipo === 'SS') limite = fimPeloInicio(no, somar(suc.inicioTarde, -lag));
      else if (tipo === 'FF') limite = somar(suc.fimTarde, -lag);
      else limite = fimPeloInicio(no, somar(suc.fimTarde, 1 - lag));
      tarde = menor(tarde, limite);
    }
    no.fimTarde = no.cal.anteriorUtil(tarde);
    no.inicioTarde = inicioPeloFim(no, no.fimTarde);
    // Folga total em dias úteis; sem folga, a tarefa está no caminho crítico.
    no.folga = cal.diasUteisEntre(no.inicio, no.inicioTarde);
    no.critica = no.folga <= 0;
  }

  // Fases resumem as tarefas de dentro: do primeiro início ao último fim, progresso pesado pela duração.
  const folhasDe = (no) => (no.filhos.length ? no.filhos.flatMap(folhasDe) : [no]);
  for (const no of lista) {
    if (!no.filhos.length) continue;
    const dentro = folhasDe(no);
    no.inicio = dentro.map((f) => f.inicio).reduce(menor);
    no.fim = dentro.map((f) => f.fim).reduce(maior);
    // Fase só de marcos não ocupa dia: a duração é só o intervalo entre eles.
    const soMarcos = dentro.every((f) => f.d === 0);
    no.d = cal.diasUteisEntre(no.inicio, no.fim) + (soMarcos ? 0 : 1);
    const peso = (f) => (soMarcos ? 1 : f.d);
    const total = dentro.reduce((s, f) => s + peso(f), 0);
    no.progresso = Math.round(dentro.reduce((s, f) => s + f.progresso * peso(f), 0) / total);
    no.critica = dentro.some((f) => f.critica);
  }

  return {
    tarefas: lista.map((no) => {
      const resumo = no.filhos.length > 0;
      return {
        ...no.t,
        inicio: no.inicio,
        fim: no.fim,
        duracao: no.d,
        progresso: no.progresso,
        folga: resumo ? null : no.folga,
        critica: no.critica,
        resumo,
        nivel: no.nivel,
        inicio_tarde: resumo ? null : no.inicioTarde,
        fim_tarde: resumo ? null : no.fimTarde,
      };
    }),
    fim,
  };
}

// Acha um ciclo entre as tarefas que sobraram na ordenação: cada uma tem uma predecessora que também
// sobrou, então andando para trás uma hora se repete. O texto começa pela tarefa que vem primeiro na lista.
function descreverCiclo(folhas, faltam) {
  const presa = (no) => faltam.get(no) > 0;
  const caminho = [folhas.find(presa)];
  let ciclo;
  while (!ciclo) {
    const anterior = caminho.at(-1).preds.map((l) => l.pre).find(presa);
    const k = caminho.indexOf(anterior);
    if (k >= 0) ciclo = caminho.slice(k).reverse();
    else caminho.push(anterior);
  }
  const primeira = ciclo.reduce((a, b) => (b.i < a.i ? b : a));
  const ini = ciclo.indexOf(primeira);
  return [...ciclo.slice(ini), ...ciclo.slice(0, ini), primeira].map(nome).join(' → ');
}
