// Virada da planilha antiga do RH (15/12/2026, docs/rh.md "Virada da planilha antiga").
// Entrada: o pacote privado de scripts/montar-pacote-virada-rh.mjs, feito da planilha "Solicitação de Folga"
// (abas Saldos, Creditos, Solicitacoes, ferias e Ferias_Aprovadas), e o calendário da Innomaker
// (deploy/importacao/calendario-innomaker.json).
//  - Até a véspera da virada vale o que o RH fechou na planilha (saldo da aba Saldos). Ele entra em duas partes,
//    sem mudar o total: os créditos avulsos (hora extra autorizada, evento, atestado, ajuste...) viram
//    lançamentos no sistema, com data e motivo, e o resto (banco acumulado) vira o crédito inicial.
//  - Banco acumulado = saldo da planilha + folgas aprovadas a partir da virada que a planilha já descontou (o
//    sistema desconta de novo, no dia da folga, pelo pedido importado) − créditos de trabalho feito a partir da
//    virada (o sistema calcula esse período pelas batidas) − créditos avulsos.
//  - Os fechamentos mensais do banco ficam só dentro do crédito inicial: não são importados.
//  - Folgas e férias: a importação do histórico (importar-rh-historico.js) traz só o que ainda não entrou.
//  - Calendário: eventos para todos (rh_eventos), com chave para não duplicar.
// Sem --aplicar nada é gravado: o resumo serve para o RH conferir antes.
import { createHash } from 'node:crypto';
import { importarHistoricoRh } from './importar-rh-historico.js';

export const CHAVE_VIRADA = 'rh_banco_virada';
// Chave (origem_global) dos créditos avulsos da planilha em rh_creditos: somam no banco mesmo com data anterior
// à virada, porque saíram do crédito inicial.
export const ORIGEM_CREDITO_PLANILHA = 'google-rh:Creditos:';
// Fechamento mensal do banco na planilha ("Horas trabalhadas a mais no mês de Abril", "Banco de Horas de
// Setembro", "Somatório"...): fica só dentro do crédito inicial (decisão de 15/12/2026).
export const FECHAMENTO_MENSAL = /banco de horas|horas trabalhadas|trabalho extra (referente|necess)|somat[óo]rio/i;
const mat = (s) => String(s ?? '').trim().replace(/\.0+$/, '').replace(/^0+/, '');
const num = (s) => { const t = String(s ?? '').trim(); if (!t) return null; const n = Number(t.replace(',', '.')); return Number.isFinite(n) ? n : null; };
const iso = (s) => {
  const t = String(s ?? '').trim();
  if (/^\d{2}\/\d{2}\/\d{4}/.test(t)) return t.slice(0, 10).split('/').reverse().join('-');
  return /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : null;
};
const link = (s) => (/^https?:\/\/\S+$/i.test(String(s ?? '').trim()) ? String(s).trim() : null);
const hora = (s) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(s ?? '')) ? s : null);
const slug = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const limpo = (s) => String(s ?? '').trim();
// Linhas de uma aba (a primeira é o cabeçalho) viram objetos; linhas vazias ficam de fora.
export function objetosDaAba(linhas) {
  const [cab = [], ...resto] = (linhas || []).filter((l) => Array.isArray(l) && l.some((v) => String(v ?? '').trim() !== ''));
  return resto.map((r, i) => ({ ...Object.fromEntries(cab.map((k, j) => [String(k).trim(), r[j] ?? ''])), _linha: i + 2 }));
}

// Lançado no mês M, o crédito da planilha fecha o mês M−1 ou antes (assim foram todos os lotes de 2026; o de
// 15/12 diz "Outubro", mas paga quem entrou em 11/11: é novembro). Lançado a partir do mês seguinte ao da
// virada, é trabalho de depois dela.
export function inicioDosCreditosDepois(virada) {
  const [a, m] = virada.split('-').map(Number);
  return m === 12 ? `${a + 1}-01-01` : `${a}-${String(m + 1).padStart(2, '0')}-01`;
}

// Parte sem banco: separa os créditos avulsos e calcula o crédito inicial (banco acumulado).
export function prepararViradaRh({ virada, saldos, creditos, solicitacoes }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(virada || ''))) throw Error('Data da virada inválida.');
  const desde = inicioDosCreditosDepois(virada);
  const pendencias = [];
  const devolver = new Map();
  for (const s of objetosDaAba(solicitacoes)) {
    const dia = iso(s.DataFolga);
    const debito = num(s.QuantidadeDebitadaItem) || 0;
    if (s.Status === 'APROVADA' && dia && dia >= virada && debito > 0) devolver.set(mat(s.Matricula), (devolver.get(mat(s.Matricula)) || 0) + Math.round(debito * 60));
  }
  const avulsos = [];
  const depois = [];
  const retirar = new Map();
  const separar = new Map();
  let mensais = 0;
  const somar = (mapa, k, v) => mapa.set(k, (mapa.get(k) || 0) + v);
  for (const c of objetosDaAba(creditos)) {
    const matricula = mat(c.Matricula);
    const horas = num(c.QuantidadeHoras);
    const data = iso(c.DataCredito) || iso(c.DataCriacao);
    if (!c.IDCredito || !matricula || horas === null || !data) { pendencias.push({ aba: 'Creditos', linha: c._linha, motivo: 'Crédito sem identificador, matrícula, horas ou data' }); continue; }
    const minutos = Math.round(horas * 60);
    // Crédito cancelado na planilha não está no saldo.
    if (!minutos || limpo(c.Status || 'ATIVO') !== 'ATIVO') continue;
    const lancado = iso(c.DataCriacao) || data;
    if (lancado >= desde) {
      // Está no saldo da planilha, mas o sistema calcula esse trabalho pelas batidas: sai do crédito inicial.
      somar(retirar, matricula, minutos);
      depois.push({ matricula, lancado, minutos, motivo: limpo(c.Motivo) });
      continue;
    }
    if (FECHAMENTO_MENSAL.test(limpo(c.Motivo))) { mensais += 1; continue; }
    somar(separar, matricula, minutos);
    const comprovante = link(c.ComprovanteURL);
    avulsos.push({
      origem: `${ORIGEM_CREDITO_PLANILHA}${c.IDCredito}`, matricula, nome: limpo(c.Nome), data, competencia: iso(c.Competencia), minutos,
      categoria: limpo(c.TipoCredito).slice(0, 100) || 'Planilha antiga',
      motivo: [[limpo(c.Motivo), limpo(c.Observacao)].filter(Boolean).join(' — '), comprovante ? `(comprovante: ${comprovante})` : ''].filter(Boolean).join(' ').slice(0, 1000),
    });
  }
  const aberturas = [];
  for (const s of objetosDaAba(saldos)) {
    const matricula = mat(s.Matricula);
    const saldo = num(s.SaldoAtual);
    if (!matricula || saldo === null) { pendencias.push({ aba: 'Saldos', linha: s._linha, motivo: 'Matrícula ou saldo inválido' }); continue; }
    const planilha = Math.round(saldo * 60);
    const folgas = devolver.get(matricula) || 0;
    const tirar = retirar.get(matricula) || 0;
    const avulso = separar.get(matricula) || 0;
    aberturas.push({ matricula, nome: limpo(s.Nome), atualizado: limpo(s.UltimaAtualizacao), planilha_min: planilha, folgas_depois_min: folgas,
      creditos_depois_min: tirar, avulsos_min: avulso, abertura_min: planilha + folgas - tirar - avulso });
  }
  return { aberturas, avulsos, fechamentos_mensais: mensais, creditos_depois: depois, creditos_depois_desde: desde, pendencias };
}

// Texto da conferência, para o RH ler antes de gravar.
const hm = (min) => { const v = Math.abs(Math.round(min)); return `${min < 0 ? '−' : ''}${Math.floor(v / 60)}h${String(v % 60).padStart(2, '0')}`; };
const sinal = (min) => (min > 0 ? `+${hm(min)}` : hm(min));
const br = (d) => String(d).split('-').reverse().join('/');
export function textoDaConferencia(r) {
  const linhas = [];
  const vespera = br(new Date(Date.parse(`${r.virada}T00:00:00Z`) - 86400000).toISOString().slice(0, 10));
  linhas.push(`Virada: até ${vespera} vale a planilha; de ${br(r.virada)} em diante o sistema calcula pelas batidas.`);
  const desde = r.creditos_depois_desde || inicioDosCreditosDepois(r.virada);
  linhas.push('', 'O saldo da planilha entra em duas partes, sem mudar o total: os créditos avulsos viram lançamentos e o resto vira o crédito inicial.',
    'Crédito inicial = saldo na planilha + folgas a partir da virada já descontadas lá (o sistema desconta de novo no dia)'
    + ` − créditos lançados na planilha a partir de ${br(desde)} (o sistema calcula esse trabalho pelas batidas) − créditos avulsos.`);
  linhas.push('Pessoa | Saldo na planilha (atualizado em) | Folgas devolvidas | Créditos retirados | Créditos avulsos | Crédito inicial | Crédito inicial hoje | Lançamentos antes da virada que deixam de somar');
  for (const a of r.aberturas) {
    const antes = a.antes_da_virada ? `${a.antes_da_virada.lancamentos} (${hm(a.antes_da_virada.minutos)}${a.antes_da_virada.de_folgas_importadas ? `, ${a.antes_da_virada.de_folgas_importadas} de folgas da planilha` : ''})` : '—';
    linhas.push(`${a.nome}${a.ativo === false ? ' (inativo)' : ''} | ${hm(a.planilha_min)} (${a.atualizado}) | ${hm(a.folgas_depois_min)} | ${hm(a.creditos_depois_min || 0)} | ${hm(a.avulsos_min || 0)} | ${hm(a.abertura_min)} | ${a.credito_inicial_atual_min === undefined ? '—' : hm(a.credito_inicial_atual_min)} | ${antes}`);
  }
  if (r.avulsos?.length) {
    linhas.push('', `Créditos avulsos que viram lançamentos (${r.avulsos.length}${r.lancamentos_ja_existiam ? `; ${r.lancamentos_ja_existiam} já estavam no sistema` : ''}):`,
      ...r.avulsos.map((c) => `  ${c.nome} · ${br(c.data)} · ${sinal(c.minutos)} · ${c.categoria} · ${c.motivo.slice(0, 110)}`));
  }
  if (r.fechamentos_mensais !== undefined) linhas.push('', `Fechamentos mensais do banco que ficam só dentro do crédito inicial (não entram como lançamento): ${r.fechamentos_mensais}`);
  if (r.creditos_depois?.length) {
    const lotes = new Map();
    for (const c of r.creditos_depois) { const k = `${br(c.lancado)} "${c.motivo}"`; lotes.set(k, (lotes.get(k) || 0) + 1); }
    linhas.push('', 'Créditos da planilha retirados (trabalho de depois da virada):', ...[...lotes].map(([k, n]) => `  ${k}: ${n} lançamento(s)`));
  }
  if (r.pedidos) linhas.push('', `Folgas e férias novas a importar: ${r.pedidos.gravaveis ?? '—'} (já no sistema: ${r.pedidos.ja_gravados ?? 'confira após aplicar'}; fora do sistema por inatividade: ${r.pedidos.ignorados_inativos ?? 0}; a conferir: ${r.pedidos.pendencias})`);
  if (r.eventos) linhas.push('', `Eventos novos no calendário (${r.eventos.novos.length}; já existiam ${r.eventos.ja_existiam}):`, ...r.eventos.novos.map((e) => `  ${e}`));
  if (r.pendencias?.length) linhas.push('', `A conferir (${r.pendencias.length}):`, ...r.pendencias.map((p) => `  ${[p.aba || p.calendario, p.nome || p.matricula || '', p.linha ? `linha ${p.linha}` : '', p.motivo].filter(Boolean).join(' · ')}`));
  linhas.push('', r.repetida ? 'Este pacote já foi aplicado antes: nada mudou.' : r.aplicado ? 'Gravado.' : 'Nada foi gravado.');
  return linhas.join('\n');
}

// Eventos do calendário: tipo pelo nome (ADM › Configurações) e chave pela data e pelo título.
async function prepararEventos(q, lista) {
  const tipos = new Map((await q.query('select id, lower(nome) as nome from rh_tipos_evento')).rows.map((t) => [t.nome, t.id]));
  const eventos = [];
  const pendencias = [];
  for (const e of lista) {
    const tipoId = tipos.get(String(e.tipo || '').toLowerCase());
    const data = iso(e.data);
    const dataFim = iso(e.data_fim) || data;
    if (!tipoId || !data || dataFim < data || !e.titulo) { pendencias.push({ calendario: e.titulo || '(sem título)', motivo: tipoId ? 'Datas inválidas' : `Tipo de evento "${e.tipo}" não existe` }); continue; }
    const origem = `calendario-innomaker:${data}:${slug(e.titulo)}`;
    const ja = (await q.query(
      `select 1 from rh_eventos where origem_legada = $1 or (ativo and tipo_id = $2 and data = $3 and data_fim = $4 and usuario_id is null)`, [origem, tipoId, data, dataFim],
    )).rows.length > 0;
    eventos.push({ origem, titulo: String(e.titulo).slice(0, 200), tipo_id: tipoId, tipo: e.tipo, data, data_fim: dataFim,
      hora_inicio: hora(e.hora_inicio), hora_fim: hora(e.hora_fim), descricao: String(e.descricao || '').slice(0, 1000), existe: ja });
  }
  return { eventos, pendencias };
}

export async function importarViradaRh(db, pacote, { aplicar = false } = {}) {
  if (pacote?.versao !== 1 || pacote.tipo !== 'virada-rh') throw Error('Pacote da virada do RH inválido.');
  const oficial=(await db.query('select max(data)::text as data from rh_saldos_oficiais')).rows[0]?.data;
  if(oficial)throw Error(`Já existe fechamento oficial confirmado até ${oficial}. Use a carga de saldos oficiais; a virada antiga não pode substituir esse fechamento.`);
  const virada = pacote.virada;
  const plano = prepararViradaRh({ virada, saldos: pacote.saldos, creditos: pacote.creditos, solicitacoes: pacote.fontes?.Solicitacoes?.values });
  const digest = createHash('sha256').update(JSON.stringify(pacote)).digest('hex');
  const repetida = (await db.query('select resumo from rh_importacoes where digest = $1', [digest])).rows[0];
  if (repetida) return { ...repetida.resumo, repetida: true };
  // Folgas e férias: a chave de origem impede duplicar o que entrou na carga de 09/12/2026. As referências
  // de configuração não são regravadas (o ADM pode ter mudado alguma).
  const pedidos = await importarHistoricoRh(db, { fontes: pacote.fontes, pessoas: pacote.pessoas || [], referencias: [] }, { aplicar });
  return db.tx(async (q) => {
    const funcionarios = (await q.query(
      `select f.usuario_id, f.matricula, f.credito_inicial_min, f.registra_ponto, u.nome, u.ativo from rh_funcionarios f join usuarios u on u.id = f.usuario_id`,
    )).rows;
    const porMatricula = new Map(funcionarios.filter((f) => mat(f.matricula)).map((f) => [mat(f.matricula), f]));
    const pendencias = [...plano.pendencias];
    // Lançamentos já feitos no sistema com competência anterior à virada deixam de somar: o crédito inicial os
    // contém. Os créditos avulsos da planilha continuam somando.
    const antes = new Map((await q.query(
      `select c.usuario_id, count(*)::int as n, coalesce(sum(coalesce(c.minutos, round(c.horas*60))), 0)::int as minutos,
              count(*) filter (where p.origem_legada like 'google-rh:%')::int as importados
         from rh_creditos c left join rh_pedidos p on p.id = c.pedido_id
        where coalesce(c.competencia, c.data) < $1 and coalesce(c.origem_global, '') not like $2 group by c.usuario_id`, [virada, `${ORIGEM_CREDITO_PLANILHA}%`],
    )).rows.map((r) => [r.usuario_id, r]));
    const aberturas = [];
    const semBanco = new Set();
    for (const a of plano.aberturas) {
      const f = porMatricula.get(a.matricula);
      if (!f) { pendencias.push({ aba: 'Saldos', matricula: a.matricula, nome: a.nome, motivo: 'Matrícula não está no sistema' }); continue; }
      if (f.registra_ponto === false) { semBanco.add(a.matricula); pendencias.push({ aba: 'Saldos', matricula: a.matricula, nome: f.nome, motivo: 'Não registra ponto: não tem banco de horas' }); continue; }
      const x = antes.get(f.usuario_id);
      aberturas.push({ ...a, usuario_id: f.usuario_id, nome: f.nome, ativo: f.ativo, credito_inicial_atual_min: Number(f.credito_inicial_min || 0),
        antes_da_virada: x ? { lancamentos: x.n, minutos: x.minutos, de_folgas_importadas: x.importados } : null });
    }
    // Só entram os avulsos de quem recebe o crédito inicial: o total da pessoa fica igual ao da planilha.
    const comAbertura = new Set(aberturas.map((a) => a.matricula));
    const avulsos = [];
    for (const c of plano.avulsos) {
      const f = porMatricula.get(c.matricula);
      if (!f || !comAbertura.has(c.matricula)) {
        if (!semBanco.has(c.matricula)) pendencias.push({ aba: 'Creditos', matricula: c.matricula, nome: c.nome, motivo: f ? 'Pessoa sem saldo na aba Saldos' : 'Matrícula não está no sistema' });
        continue;
      }
      const existe = (await q.query('select 1 from rh_creditos where usuario_id = $1 and origem_global = $2', [f.usuario_id, c.origem])).rows.length > 0;
      avulsos.push({ ...c, usuario_id: f.usuario_id, nome: f.nome, existe });
    }
    const cal = await prepararEventos(q, pacote.calendario?.eventos || []);
    pendencias.push(...cal.pendencias);
    const novosEventos = cal.eventos.filter((e) => !e.existe);
    const resumo = {
      virada, aberturas, avulsos: avulsos.map(({ existe, ...c }) => c), lancamentos_ja_existiam: avulsos.filter((c) => c.existe).length,
      fechamentos_mensais: plano.fechamentos_mensais, creditos_depois: plano.creditos_depois, creditos_depois_desde: plano.creditos_depois_desde,
      eventos: { novos: novosEventos.map((e) => `${e.data}${e.data_fim !== e.data ? ` a ${e.data_fim}` : ''} ${e.titulo} (${e.tipo})`), ja_existiam: cal.eventos.length - novosEventos.length },
      pedidos: { gravaveis: pedidos.gravaveis, ja_gravados: pedidos.gravados, pendencias: pedidos.pendencias?.length || 0, ignorados_inativos: pedidos.ignorados_inativos },
      pendencias, aplicado: aplicar,
    };
    if (!aplicar) return resumo;
    await q.query(`insert into configuracoes (chave, valor) values ($1, $2) on conflict (chave) do update set valor = excluded.valor, atualizado_em = now()`, [CHAVE_VIRADA, JSON.stringify(virada)]);
    for (const a of aberturas) {
      await q.query('update rh_funcionarios set credito_inicial_min = $2, atualizado_em = now(), versao = versao + 1 where usuario_id = $1', [a.usuario_id, a.abertura_min]);
      await q.query(
        `insert into auditoria (entidade, entidade_id, rotulo, acao, motivo, antes, depois) values ('rh_funcionario', $1, $2, 'ALTERAR', $3, $4, $5)`,
        [String(a.usuario_id), a.nome, `Virada da planilha antiga: banco acumulado até a véspera de ${virada}`, JSON.stringify({ credito_inicial_min: a.credito_inicial_atual_min }),
          JSON.stringify({ credito_inicial_min: a.abertura_min, saldo_planilha_min: a.planilha_min, folgas_a_partir_da_virada_min: a.folgas_depois_min,
            creditos_depois_da_virada_min: a.creditos_depois_min, creditos_avulsos_min: a.avulsos_min })],
      );
    }
    for (const c of avulsos.filter((x) => !x.existe)) {
      await q.query(
        `insert into rh_creditos (usuario_id, data, horas, minutos, tipo, categoria, motivo, competencia, origem_global)
         values ($1, $2, $3, $4, 'AJUSTE', $5, $6, $7, $8)`,
        [c.usuario_id, c.data, Math.round((c.minutos / 60) * 100) / 100, c.minutos, c.categoria, c.motivo, c.competencia, c.origem],
      );
    }
    for (const e of novosEventos) {
      await q.query(
        `insert into rh_eventos (titulo, tipo_id, data, data_fim, hora_inicio, hora_fim, descricao, origem_legada)
         values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict do nothing`,
        [e.titulo, e.tipo_id, e.data, e.data_fim, e.hora_inicio, e.hora_fim, e.descricao, e.origem],
      );
    }
    await q.query('insert into rh_importacoes (digest, resumo, origem) values ($1, $2, $3)', [digest, JSON.stringify(resumo), JSON.stringify({ tipo: 'virada-rh', virada, gerado_em: pacote.gerado_em || null })]);
    await q.query(`insert into auditoria (entidade, entidade_id, acao, motivo, depois) values ('rh_importacao', $1, 'IMPORTAR', 'Virada da planilha antiga do RH', $2)`,
      [digest, JSON.stringify({ virada, aberturas: aberturas.length, lancamentos: avulsos.filter((c) => !c.existe).length, eventos: novosEventos.length })]);
    return resumo;
  });
}
