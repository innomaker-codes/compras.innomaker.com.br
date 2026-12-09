// Calendário de feriados (docs/engenharia.md, "Feriados" e "Pesquisa de feriados", 09/12/2026).
// Os padrões entram com uma chave (abrangência:nome:ano), então incluir o mesmo ano de novo não duplica
// nada e não desfaz o que o ADM mudou (nome, "conta" ou observação). Nada é apagado.
//  - Nacionais: Lei 662/1949 e alterações, Lei 6.802/1980 (Aparecida), Lei 14.759/2023 (Consciência Negra).
//  - "Internacionais": não há lista oficial; são as datas mundiais que já são feriado aqui.
//  - Estado do Rio de Janeiro: São Jorge, 23/04 (Lei Estadual 5.198/2008).
//  - São Gonçalo: aniversário da cidade, 22/09 (emancipação em 1890).
//  - Sem confirmação na pesquisa (entram marcados "conferir" e contando como feriado, para o ADM decidir):
//    Carnaval e Corpus Christi (ponto facultativo por decreto a cada ano) e São Gonçalo do Amarante, 10/01
//    (só aparece no calendário dos bancos).

// Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher, calendário gregoriano).
export function pascoa(ano) {
  const a = ano % 19;
  const b = Math.floor(ano / 100);
  const c = ano % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dia = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(ano, mes - 1, dia));
}

const iso = (d) => d.toISOString().slice(0, 10);
const deslocar = (d, dias) => new Date(d.getTime() + dias * 86400000);
const fixo = (ano, mes, dia) => `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;

const CONFERIR_FACULTATIVO = 'Ponto facultativo por decreto a cada ano: confira o decreto e desmarque "conta como feriado" se a empresa trabalhar.';

export function feriadosDoAno(ano) {
  const p = pascoa(ano);
  const f = (chave, data, nome, abrangencia, extra = {}) => ({
    chave: `${abrangencia.toLowerCase()}:${chave}:${ano}`, data, nome, abrangencia,
    internacional: false, conferir: false, observacao: '', ...extra,
  });
  const lista = [
    f('ano-novo', fixo(ano, 1, 1), 'Confraternização Universal (Ano-Novo)', 'NACIONAL', { internacional: true }),
    f('sexta-santa', iso(deslocar(p, -2)), 'Sexta-feira Santa (Paixão de Cristo)', 'NACIONAL', { internacional: true }),
    f('tiradentes', fixo(ano, 4, 21), 'Tiradentes', 'NACIONAL'),
    f('trabalho', fixo(ano, 5, 1), 'Dia do Trabalho', 'NACIONAL', { internacional: true }),
    f('independencia', fixo(ano, 9, 7), 'Independência do Brasil', 'NACIONAL'),
    f('aparecida', fixo(ano, 10, 12), 'Nossa Senhora Aparecida', 'NACIONAL'),
    f('finados', fixo(ano, 11, 2), 'Finados', 'NACIONAL'),
    f('republica', fixo(ano, 11, 15), 'Proclamação da República', 'NACIONAL'),
    f('natal', fixo(ano, 12, 25), 'Natal', 'NACIONAL', { internacional: true }),
    f('sao-jorge', fixo(ano, 4, 23), 'Dia de São Jorge', 'ESTADUAL', { observacao: 'Estado do Rio de Janeiro (Lei Estadual 5.198/2008).' }),
    f('carnaval-segunda', iso(deslocar(p, -48)), 'Carnaval (segunda-feira)', 'ESTADUAL', { conferir: true, observacao: CONFERIR_FACULTATIVO }),
    f('carnaval-terca', iso(deslocar(p, -47)), 'Carnaval (terça-feira)', 'ESTADUAL', { conferir: true, observacao: CONFERIR_FACULTATIVO }),
    f('corpus-christi', iso(deslocar(p, 60)), 'Corpus Christi', 'ESTADUAL', { conferir: true, observacao: CONFERIR_FACULTATIVO }),
    f('aniversario-sao-goncalo', fixo(ano, 9, 22), 'Aniversário de São Gonçalo', 'MUNICIPAL', { observacao: 'São Gonçalo (emancipação em 1890).' }),
    f('sao-goncalo-amarante', fixo(ano, 1, 10), 'São Gonçalo do Amarante (padroeiro)', 'MUNICIPAL', {
      conferir: true, observacao: 'Aparece no calendário dos bancos (Febraban); confira a lei municipal de São Gonçalo.',
    }),
  ];
  // Consciência Negra é feriado nacional desde 2024 (Lei 14.759/2023).
  if (ano >= 2024) lista.push(f('consciencia-negra', fixo(ano, 11, 20), 'Dia Nacional de Zumbi e da Consciência Negra', 'NACIONAL'));
  return lista.sort((a, b) => a.data.localeCompare(b.data));
}

// Inclui os feriados padrão dos anos pedidos. Devolve quantos entraram (os que já existiam ficam como estão).
export async function semearFeriados(q, anos, usuarioId = null) {
  let novos = 0;
  for (const ano of anos) {
    for (const x of feriadosDoAno(ano)) {
      const r = await q.query(
        `insert into feriados (data, nome, abrangencia, internacional, conferir, observacao, chave, criado_por)
         values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict (chave) do nothing returning id`,
        [x.data, x.nome, x.abrangencia, x.internacional, x.conferir, x.observacao, x.chave, usuarioId],
      );
      novos += r.rows.length;
    }
  }
  return novos;
}

// Anos que o sistema mantém preenchidos sozinho: o atual e os dois seguintes.
export const anosAutomaticos = (hoje = new Date()) => {
  const a = hoje.getUTCFullYear();
  return [a, a + 1, a + 2];
};

// Garante os feriados padrão dos anos automáticos (só inclui o ano que ainda não tem nenhum padrão).
export async function feriadosEmDia(q, hoje = new Date()) {
  const anos = anosAutomaticos(hoje);
  const tem = new Set((await q.query(
    `select distinct extract(year from data)::int as ano from feriados where chave is not null and extract(year from data) = any($1)`, [anos],
  )).rows.map((r) => r.ano));
  const faltam = anos.filter((a) => !tem.has(a));
  return faltam.length ? semearFeriados(q, faltam) : 0;
}

// Datas que contam como feriado num intervalo (para o cronograma).
export async function datasDeFeriado(q, de = null, ate = null) {
  const r = await q.query(
    `select distinct data::text as data from feriados where conta
       and ($1::date is null or data >= $1) and ($2::date is null or data <= $2) order by 1`, [de, ate],
  );
  return r.rows.map((x) => x.data);
}
