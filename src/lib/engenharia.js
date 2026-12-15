// Engenharia (docs/engenharia.md): quem vê e quem edita o cronograma de cada projeto, o recálculo das
// datas (src/lib/cronograma.js) e o que a tela do projeto recebe.
//  - Vê: a área Engenharia (todos os projetos), o grupo do projeto, o Gerente, o Diretor, o substituto e o ADM.
//  - Edita o cronograma (tarefas, ligações, dias de trabalho, linha de base, MS Project): o Gerente e o
//    Diretor do projeto, a área Engenharia e o ADM. Projeto desativado não muda mais.
//  - O responsável pela tarefa atualiza o andamento dela (situação, %), comenta e liga compras.
//  - Custo de HH (R$): só quem vê os números do projeto (veNumeros: Gerente, Diretor, substituto, Financeiro, ADM).
import { erro, hojeISO } from './http.js';
import { pode } from './auth.js';
import { editaLista, acessaProjeto, cuidaDoCentro, veNumeros, centroOu404, naEquipe } from './regras.js';
import { temVoucher } from './voucher.js';
import { agendar } from './cronograma.js';
import { datasDeFeriado } from './feriados.js';
import { diasAplicados, ausenciasDoProjeto, decideAusencia } from './ausencias.js';

export const SITUACOES_TAREFA = ['A_FAZER', 'FAZENDO', 'FEITO'];
export const DIAS_PADRAO = [1, 2, 3, 4, 5];

// A equipe do projeto (ou do departamento com voucher) também vê; projeto desativado, só quem cuida.
export const veCronograma = (user, c) => Boolean(pode(user, 'engenharia') || acessaProjeto(user, c) || cuidaDoCentro(user, c.id)
  || (c.ativo !== false && naEquipe(user, c)));
// Aba Disponibilidade do projeto: quem cuida do centro (Gerente, Diretor, substituto), o RH e o ADM.
export const veDisponibilidadeDoCentro = (user, c) => Boolean(user.adm || pode(user, 'rh') || cuidaDoCentro(user, c.id));
export const editaCronograma = (user, c) => c.ativo !== false && Boolean(editaLista(user, c) || pode(user, 'engenharia'));
export const atualizaTarefa = (user, c, t) => editaCronograma(user, c) || (c.ativo !== false && t.responsavel_id === user.id);

export function exigirVerCronograma(user, c) {
  if (!veCronograma(user, c)) {
    throw erro(403, `Você não está na equipe de ${c.nome}. O cronograma fica para a equipe, o Gerente, o Diretor e a Engenharia.`);
  }
}
export function exigirEditarCronograma(user, c) {
  exigirVerCronograma(user, c);
  if (c.ativo === false) throw erro(400, `O projeto ${c.nome} está desativado: o cronograma fica só para consulta.`);
  if (!editaCronograma(user, c)) throw erro(403, 'Só o Gerente, o Diretor do projeto e a Engenharia alteram o cronograma. Você atualiza o andamento das suas tarefas.');
}

// O cronograma existe para os projetos e, desde 15/12/2026, para os departamentos com voucher (aparecem em
// Engenharia › Projetos como um projeto, sem Lista de compras).
export async function projetoEng(q, centroId) {
  const c = await centroOu404(q, centroId);
  if (c.tipo === 'PROJETO') return c;
  if (c.departamento && await temVoucher(q, c.id)) return { ...c, departamento_voucher: true };
  throw erro(400, 'O cronograma existe para os projetos e para os departamentos com voucher.');
}

export async function configProjeto(q, centroId) {
  return (await q.query('select centro_id, inicio::text as inicio, dias_semana, linha_base_em, versao from eng_projetos where centro_id = $1', [centroId])).rows[0]
    || { centro_id: centroId, inicio: null, dias_semana: DIAS_PADRAO, linha_base_em: null, versao: 0 };
}

// Garante a configuração do projeto (na primeira tarefa): início hoje, segunda a sexta.
export async function garantirConfig(q, centroId, inicio = null) {
  await q.query(`insert into eng_projetos (centro_id, inicio) values ($1, $2) on conflict (centro_id) do nothing`, [centroId, inicio || hojeISO()]);
  return configProjeto(q, centroId);
}

// Situação que acompanha o progresso: 100% é Feito; algum progresso é Fazendo.
export function situacaoPeloProgresso(progresso, situacaoAtual = 'A_FAZER') {
  if (progresso >= 100) return 'FEITO';
  if (progresso > 0) return 'FAZENDO';
  return situacaoAtual === 'FEITO' ? 'FAZENDO' : situacaoAtual;
}

// Recalcula as datas de todas as tarefas do projeto e guarda as que mudaram. Erro do cronograma
// (ligações em ciclo, fase dentro de si mesma) volta como 400 e nada é gravado.
// Calcula as datas do projeto. As ausências que o Gerente aprovou (e, na simulação, uma ausência a mais:
// { usuario_id, dias }) tiram dias de trabalho só das tarefas da pessoa.
async function calcularAgenda(q, centroId, extra = null) {
  const tarefas = (await q.query(
    `select id, pai_id, nome, duracao, marco, inicio_fixo::text as inicio_fixo, progresso, situacao, responsavel_id,
            inicio::text as inicio, fim::text as fim, folga, critica, resumo
       from eng_tarefas where centro_id = $1 order by ordem, id`, [centroId],
  )).rows;
  if (!tarefas.length) return null;
  const deps = (await q.query('select tarefa_id, predecessora_id, tipo, defasagem from eng_dependencias where centro_id = $1', [centroId])).rows;
  const cfg = await configProjeto(q, centroId);
  const ausencias = await diasAplicados(q, centroId);
  if (extra) ausencias.set(extra.usuario_id, [...(ausencias.get(extra.usuario_id) || []), ...extra.dias]);
  try {
    const r = agendar({
      tarefas: tarefas.map((t) => ({ ...t, ausencias: ausencias.get(t.responsavel_id) || [] })),
      dependencias: deps, inicioProjeto: cfg.inicio || hojeISO(),
      calendario: { diasSemana: cfg.dias_semana?.length ? cfg.dias_semana : DIAS_PADRAO, feriados: await datasDeFeriado(q) },
    });
    return { tarefas, r };
  } catch (e) {
    throw erro(400, e.message);
  }
}

// O que muda nas datas se a ausência for aplicada (sem gravar nada): as tarefas que andam.
export async function simularAusencia(q, centroId, extra) {
  const x = await calcularAgenda(q, centroId, extra);
  if (!x) return [];
  const antes = new Map(x.tarefas.map((t) => [t.id, t]));
  return x.r.tarefas.filter((t) => !t.resumo && (antes.get(t.id).inicio !== t.inicio || antes.get(t.id).fim !== t.fim))
    .map((t) => ({ id: t.id, nome: t.nome, inicio_antes: antes.get(t.id).inicio, fim_antes: antes.get(t.id).fim, inicio: t.inicio, fim: t.fim }));
}

export async function recalcular(q, centroId) {
  const x = await calcularAgenda(q, centroId);
  if (!x) return null;
  const { tarefas, r } = x;
  const antes = new Map(tarefas.map((t) => [t.id, t]));
  for (const t of r.tarefas) {
    const a = antes.get(t.id);
    const situacao = t.resumo ? situacaoPeloProgresso(t.progresso, t.progresso > 0 ? 'FAZENDO' : 'A_FAZER') : a.situacao;
    const duracao = t.resumo ? t.duracao : a.duracao;
    const progresso = t.resumo ? t.progresso : a.progresso;
    if (a.inicio !== t.inicio || a.fim !== t.fim || a.folga !== t.folga || a.critica !== t.critica || a.resumo !== t.resumo
      || a.duracao !== duracao || a.progresso !== progresso || a.situacao !== situacao) {
      await q.query(
        `update eng_tarefas set inicio = $2, fim = $3, folga = $4, critica = $5, resumo = $6, duracao = $7, progresso = $8, situacao = $9
          where id = $1`, [t.id, t.inicio, t.fim, t.folga, t.critica, t.resumo, duracao, progresso, situacao],
      );
    }
  }
  return r;
}

// Recalcula todos os projetos com tarefas (depois de mudar os feriados).
export async function recalcularTodos(q) {
  const ids = (await q.query('select distinct centro_id from eng_tarefas')).rows.map((x) => x.centro_id);
  const erros = [];
  for (const cid of ids) {
    try { await recalcular(q, cid); } catch (e) { erros.push(`${cid}: ${e.message}`); }
  }
  return erros;
}

// Situação de entrega das compras ligadas às tarefas: a última compra não cancelada de cada item.
export const COMPRAS_DA_TAREFA_SQL = `
  select tc.tarefa_id, tc.item_id, i.nome as item_nome, i.estado as item_estado, p.id as pedido_id, p.codigo as pedido_codigo,
         co.situacao as compra_situacao, co.previsao_entrega::text as previsao_entrega
    from eng_tarefa_compras tc
    join pedido_itens i on i.id = tc.item_id
    join pedidos p on p.id = i.pedido_id
    left join lateral (select situacao, previsao_entrega from compras c2 where c2.item_id = i.id and c2.situacao <> 'CANCELADO'
                        order by c2.id desc limit 1) co on true`;

// Aviso de uma compra ligada: a entrega prevista passa do início da tarefa, ou ainda não foi comprada
// e a tarefa começa em até 7 dias. Entregue, cancelada ou recusada não avisa.
export function avisoCompra(t, x, hoje = hojeISO()) {
  if (!t.inicio || x.compra_situacao === 'ENTREGUE' || ['CANCELADO', 'RECUSADO'].includes(x.item_estado)) return null;
  if (x.previsao_entrega && x.previsao_entrega > t.inicio) {
    return `A entrega de "${x.item_nome}" está prevista para ${br(x.previsao_entrega)}, depois do início da tarefa "${t.nome}" (${br(t.inicio)}).`;
  }
  if (!x.compra_situacao) {
    const limite = new Date(`${hoje}T00:00:00Z`);
    limite.setUTCDate(limite.getUTCDate() + 7);
    if (t.inicio <= limite.toISOString().slice(0, 10)) return `"${x.item_nome}" ainda não foi comprado e a tarefa "${t.nome}" começa em ${br(t.inicio)}.`;
  }
  return null;
}
const br = (iso) => String(iso).slice(0, 10).split('-').reverse().join('/');

export const atrasada = (t, hoje = hojeISO()) => Boolean(!t.resumo && t.situacao !== 'FEITO' && t.fim && t.fim < hoje);

// Tudo o que a tela do cronograma precisa, já com o que a pessoa pode fazer.
export async function carregarCronograma(q, user, c) {
  const cfg = await configProjeto(q, c.id);
  const ve = veNumeros(user, c);
  const tarefas = (await q.query(
    `select t.id, t.pai_id, t.ordem, t.nome, t.descricao, t.duracao, t.marco, t.inicio_fixo::text as inicio_fixo, t.prazo::text as prazo,
            t.progresso, t.situacao, t.responsavel_id, u.nome as responsavel_nome, t.horas_previstas,
            t.inicio::text as inicio, t.fim::text as fim, t.folga, t.critica, t.resumo,
            t.base_inicio::text as base_inicio, t.base_fim::text as base_fim, t.base_duracao, t.conferencia, t.versao,
            (select count(*)::int from eng_comentarios x where x.tarefa_id = t.id) as comentarios,
            coalesce((select sum(h.horas) from eng_horas h where h.tarefa_id = t.id and h.estado = 'APROVADA'), 0) as horas_aprovadas,
            coalesce((select sum(h.horas) from eng_horas h where h.tarefa_id = t.id and h.estado = 'AGUARDANDO'), 0) as horas_aguardando
            ${ve ? `, coalesce((select sum(coalesce(h.custo, h.horas * eng_valor_hora(h.usuario_id, h.data))) from eng_horas h
                 where h.tarefa_id = t.id and h.estado = 'APROVADA'), 0) as custo` : ''}
       from eng_tarefas t left join usuarios u on u.id = t.responsavel_id
      where t.centro_id = $1 order by t.ordem, t.id`, [c.id],
  )).rows;
  const dependencias = (await q.query(
    'select id, tarefa_id, predecessora_id, tipo, defasagem from eng_dependencias where centro_id = $1 order by id', [c.id],
  )).rows;
  const compras = (await q.query(`${COMPRAS_DA_TAREFA_SQL} where tc.tarefa_id in (select id from eng_tarefas where centro_id = $1)`, [c.id])).rows;
  const hoje = hojeISO();
  const porId = new Map(tarefas.map((t) => [t.id, { ...t, compras: [], atrasada: atrasada(t, hoje) }]));
  const avisos = [];
  for (const x of compras) {
    const t = porId.get(x.tarefa_id);
    const aviso = avisoCompra(t, x, hoje);
    t.compras.push({ ...x, aviso });
    if (aviso) avisos.push({ tarefa_id: t.id, texto: aviso });
  }
  const datas = tarefas.flatMap((t) => [t.inicio, t.fim, t.base_inicio, t.base_fim]).filter(Boolean).sort();
  const de = datas[0] || cfg.inicio || hoje;
  const ate = datas.at(-1) || de;
  const feriados = (await q.query(
    `select data::text as data, nome from feriados where conta and data between ($1::date - 31) and ($2::date + 120) order by data`, [de, ate],
  )).rows;
  const lista = [...porId.values()];
  const folhas = lista.filter((t) => !t.resumo);
  // Ausências da equipe: o motivo (férias, folga) só para quem edita o cronograma; os outros veem "Ausente".
  const edita = editaCronograma(user, c);
  const ausencias = (await ausenciasDoProjeto(q, c.id)).map((a) => ({
    ...a, tipo: edita ? a.tipo : 'Ausente', motivo: edita ? a.motivo : '', decide: decideAusencia(user, c, a.usuario_id) && c.ativo !== false,
  }));
  const peso = folhas.reduce((s, t) => s + Math.max(1, t.duracao), 0);
  return {
    projeto: { id: c.id, nome: c.nome, codigo: c.codigo, ativo: c.ativo, gerente_id: c.gerente_id, diretor_id: c.diretor_id, departamento_voucher: Boolean(c.departamento_voucher) },
    config: { ...cfg, dias_semana: cfg.dias_semana?.length ? cfg.dias_semana : DIAS_PADRAO },
    tarefas: lista,
    dependencias,
    feriados,
    avisos,
    ausencias,
    resumo: {
      inicio: datas.length ? lista.filter((t) => t.inicio).map((t) => t.inicio).sort()[0] : null,
      fim: lista.filter((t) => t.fim).map((t) => t.fim).sort().at(-1) || null,
      base_fim: lista.filter((t) => t.base_fim).map((t) => t.base_fim).sort().at(-1) || null,
      tarefas: folhas.length,
      feitas: folhas.filter((t) => t.situacao === 'FEITO').length,
      atrasadas: folhas.filter((t) => t.atrasada).length,
      progresso: peso ? Math.round(folhas.reduce((s, t) => s + t.progresso * Math.max(1, t.duracao), 0) / peso) : 0,
      horas_aprovadas: folhas.reduce((s, t) => s + Number(t.horas_aprovadas), 0),
      custo: ve ? folhas.reduce((s, t) => s + Number(t.custo || 0), 0) : null,
    },
    papeis: {
      edita: editaCronograma(user, c),
      ve_custo: ve,
      ve_disponibilidade: veDisponibilidadeDoCentro(user, c),
      usuario_id: user.id,
    },
  };
}
