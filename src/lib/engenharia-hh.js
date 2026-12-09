// Horas trabalhadas (HH) da Engenharia e o custo delas no Financeiro (docs/engenharia.md).
//  - Cada pessoa lança as próprias horas numa tarefa. Quem aprova: o Gerente do projeto (ou o substituto);
//    quem lança nunca aprova as próprias horas (sobe um nível: Diretor; sem Diretor livre, o ADM).
//  - Valor da hora: por pessoa, com data de início (Financeiro e ADM cadastram). O custo de uma hora é o
//    valor vigente na data dela; no fechamento ele fica congelado na própria hora.
//  - Fechamento do mês (Financeiro › HH dos projetos): um lançamento por projeto no razão, no último dia do
//    mês: D 4.10.04 Mão de obra de projetos (HH), com o projeto; C 4.21.10 (-) Mão de obra apropriada a
//    projetos (HH). O salário não muda e o total da DRE também não: o custo passa para o lucro do projeto.
//    Reabrir estorna o lançamento (nada é apagado) e as horas voltam a ficar abertas.
import { erro } from './http.js';
import { cent, lancar, estornarLancamento } from './financeiro.js';
import { CONTA_HH_CUSTO, CONTA_HH_REDUTORA, centroLigado, colaboradorLigado, finReal, INICIO_PADRAO } from './fin-real.js';

// Quem aprova a hora h do centro c (aliases h = eng_horas, c = centros_custo): o titular; null = ADM.
export const APROVADOR_HORAS_SQL = `(case
  when c.gerente_id is not null and c.gerente_id <> h.usuario_id then c.gerente_id
  when c.diretor_id is not null and c.diretor_id <> h.usuario_id then c.diretor_id end)`;
// A pessoa ($1 = id, $2 = é ADM) decide a hora: é o aprovador (ou o substituto dele hoje) ou, sem aprovador, o ADM.
export const DECIDE_HORAS_SQL = (uid = '$1', adm = '$2') => `(h.usuario_id <> ${uid} and (pode_aprovar_por(${APROVADOR_HORAS_SQL}, ${uid})
  or (${APROVADOR_HORAS_SQL} is null and ${adm})))`;

export function aprovadorHoras(c, usuarioId) {
  if (c.gerente_id && c.gerente_id !== usuarioId) return { id: c.gerente_id, papel: 'Gerente' };
  if (c.diretor_id && c.diretor_id !== usuarioId) return { id: c.diretor_id, papel: 'Diretor' };
  return { id: null, papel: 'ADM' };
}

export const CUSTO_HORA_SQL = 'coalesce(h.custo, h.horas * eng_valor_hora(h.usuario_id, h.data))';

const primeiroDia = (mes) => `${mes}-01`;
function ultimoDia(mes) {
  const [a, m] = mes.split('-').map(Number);
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
}
export function mesValido(v) {
  const s = String(v || '').trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(s)) throw erro(400, 'Escolha o mês (AAAA-MM).');
  return s;
}

async function contaHH(q, alvo) {
  const k = (await q.query('select id, codigo, nome, ativo from fin_contas where codigo = $1', [alvo.codigo])).rows[0];
  if (!k || k.nome !== alvo.nome || !k.ativo) {
    throw erro(409, `A conta ${alvo.codigo} do plano não é a "${alvo.nome}" (ou está desativada). Confira o plano de contas em Financeiro › Ajustes antes de fechar o HH.`);
  }
  return k;
}

// O que o mês tem de horas aprovadas ainda não fechadas, por projeto e por pessoa, com o custo do dia de cada hora.
export async function previaMes(q, mes) {
  const linhas = (await q.query(
    `select h.centro_id, c.nome as projeto, c.codigo as projeto_codigo, h.usuario_id, u.nome as pessoa,
            sum(h.horas)::numeric as horas, count(*)::int as lancamentos,
            sum(h.horas * eng_valor_hora(h.usuario_id, h.data))::numeric as valor,
            bool_or(eng_valor_hora(h.usuario_id, h.data) is null) as sem_valor
       from eng_horas h join centros_custo c on c.id = h.centro_id join usuarios u on u.id = h.usuario_id
      where h.estado = 'APROVADA' and h.fechamento_id is null and h.data between $1 and $2
      group by h.centro_id, c.nome, c.codigo, h.usuario_id, u.nome
      order by c.nome, u.nome`, [primeiroDia(mes), ultimoDia(mes)],
  )).rows;
  const aguardando = Number((await q.query(
    `select count(*)::int as n from eng_horas where estado = 'AGUARDANDO' and data between $1 and $2`, [primeiroDia(mes), ultimoDia(mes)],
  )).rows[0].n);
  return { mes, linhas, aguardando, sem_valor: [...new Set(linhas.filter((l) => l.sem_valor).map((l) => l.pessoa))] };
}

// Fecha o mês: um lançamento por projeto com horas aprovadas ainda abertas. Sem valor da hora de alguém, não fecha.
export async function fecharMes(q, user, mes) {
  const real = await finReal(q);
  const inicio = String(real?.inicio || INICIO_PADRAO).slice(0, 7);
  if (mes < inicio) throw erro(400, `O Financeiro começa em ${inicio.split('-').reverse().join('/')}: o HH de meses anteriores não entra.`);
  const previa = await previaMes(q, mes);
  if (!previa.linhas.length) throw erro(400, 'Nenhuma hora aprovada e ainda não fechada neste mês.');
  if (previa.sem_valor.length) {
    throw erro(400, `Cadastre o valor da hora de ${previa.sem_valor.join(', ')} (vigente nas datas das horas) antes de fechar o mês.`);
  }
  const custo = await contaHH(q, CONTA_HH_CUSTO);
  const redutora = await contaHH(q, CONTA_HH_REDUTORA);
  const data = ultimoDia(mes);
  const porProjeto = new Map();
  for (const l of previa.linhas) {
    if (!porProjeto.has(l.centro_id)) porProjeto.set(l.centro_id, []);
    porProjeto.get(l.centro_id).push(l);
  }
  const criados = [];
  for (const [centroId, pessoas] of porProjeto) {
    // Congela o valor da hora em cada lançamento de horas (o de cada dia).
    const horas = (await q.query(
      `update eng_horas h set valor_hora = eng_valor_hora(h.usuario_id, h.data), custo = round(h.horas * eng_valor_hora(h.usuario_id, h.data), 2)
        where h.centro_id = $1 and h.estado = 'APROVADA' and h.fechamento_id is null and h.data between $2 and $3
        returning h.id, h.usuario_id, h.horas, h.custo`, [centroId, primeiroDia(mes), data],
    )).rows;
    const totalCent = horas.reduce((s, h) => s + cent(h.custo), 0);
    const totalHoras = horas.reduce((s, h) => s + Number(h.horas), 0);
    const detalhe = pessoas.map((p) => {
      const minhas = horas.filter((h) => h.usuario_id === p.usuario_id);
      return { usuario_id: p.usuario_id, pessoa: p.pessoa, horas: minhas.reduce((s, h) => s + Number(h.horas), 0),
        valor: minhas.reduce((s, h) => s + cent(h.custo), 0) / 100 };
    });
    const f = (await q.query(
      `insert into hh_fechamentos (mes, centro_id, horas, valor, detalhe, chave, criado_por)
       values ($1, $2, $3, $4, $5, 'pendente:' || gen_random_uuid(), $6) returning *`,
      [primeiroDia(mes), centroId, totalHoras, totalCent / 100, JSON.stringify(detalhe), user.id],
    )).rows[0];
    const chave = `hh:${mes}:${centroId}:${f.id}`;
    await q.query('update hh_fechamentos set chave = $2 where id = $1', [f.id, chave]);
    await q.query('update eng_horas set fechamento_id = $1 where id = any($2)', [f.id, horas.map((h) => h.id)]);
    if (totalCent > 0) {
      const projeto = await centroLigado(q, centroId);
      const linhas = [{ conta_id: custo.id, debito: totalCent, projeto_id: projeto.id }];
      // A redutora sai por pessoa (colaborador), para o Financeiro ver de quem é a hora apropriada.
      for (const d of detalhe) {
        const c = Math.round(d.valor * 100);
        if (c > 0) linhas.push({ conta_id: redutora.id, credito: c, colaborador_id: await colaboradorLigado(q, d.usuario_id) });
      }
      const soma = linhas.slice(1).reduce((s, l) => s + l.credito, 0);
      if (soma !== totalCent) linhas[1].credito += totalCent - soma; // arredondamento por pessoa
      await lancar(q, user, {
        data, evento: 'HH_PROJETO', origem: 'hh_fechamento', origemId: f.id, chave,
        historico: `HH ${mes.split('-').reverse().join('/')} · ${pessoas[0].projeto} · ${totalHoras.toLocaleString('pt-BR')} h`,
        linhas,
      });
    }
    criados.push({ ...f, chave });
  }
  return criados;
}

// Reabre um fechamento: estorna o lançamento (com data de hoje ou a informada) e solta as horas.
export async function estornarFechamento(q, user, fechamentoId, motivo, data) {
  const f = (await q.query('select * from hh_fechamentos where id = $1', [fechamentoId])).rows[0];
  if (!f) throw erro(404, 'Fechamento não encontrado.');
  if (f.estado !== 'LANCADO') throw erro(400, 'Este fechamento já foi estornado.');
  if (Number(f.valor) > 0) await estornarLancamento(q, user, f.chave, { data, historico: `Estorno HH: ${motivo}` });
  await q.query(`update hh_fechamentos set estado = 'ESTORNADO', estornado_por = $2, estornado_em = now(), motivo_estorno = $3 where id = $1`,
    [f.id, user.id, motivo]);
  await q.query('update eng_horas set fechamento_id = null, valor_hora = null, custo = null where fechamento_id = $1', [f.id]);
  return f;
}
