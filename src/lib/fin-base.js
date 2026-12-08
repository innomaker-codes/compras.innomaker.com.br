// Financeiro teste (simulação): peças comuns a todos os módulos /fin (docs/financeiro-erp.md).
// - Perfil simulado: quem testa "age como" Administrador, Financeiro, Aprovador, Solicitante ou Consulta.
// - Configuração (fin_cfg), datas de bloqueio, alçadas e aprovações (com ganchos por entidade).
// - Arquivos da simulação (fin_arquivos) e "Zerar simulação".
import { exigir } from './auth.js';
import { obterBanco } from '../db/index.js';
import { erro } from './http.js';
import { CONTAS_GENERICAS_SQL } from './fin-innomaker.js';

export const PERFIS = ['ADMINISTRADOR', 'FINANCEIRO', 'APROVADOR', 'SOLICITANTE', 'CONSULTA'];
export const NOME_PERFIL = {
  ADMINISTRADOR: 'Administrador', FINANCEIRO: 'Financeiro (operador)', APROVADOR: 'Aprovador / Diretoria',
  SOLICITANTE: 'Solicitante', CONSULTA: 'Consulta',
};

// O que cada perfil pode gravar (GET é livre para todos os perfis da simulação).
// Rotas de configuração usam exigirPerfil('ADMINISTRADOR') por cima disto.
const PODE_GRAVAR = {
  ADMINISTRADOR: () => true,
  FINANCEIRO: () => true,
  APROVADOR: (p) => p.startsWith('/fin/aprovacoes'),
  SOLICITANTE: (p) => p.startsWith('/fin/sim/'),
  CONSULTA: () => false,
};

// Cadastros que o ADM do sistema controla (menu ADM): só o ADM grava, seja qual for o perfil simulado.
// Quem testa só escolhe da lista.
const SO_ADM = ['/fin/pessoas'];

export async function perfilDe(db, usuarioId) {
  const r = (await db.query('select perfil from fin_cfg_perfis where usuario_id = $1', [usuarioId])).rows[0];
  return r?.perfil || 'ADMINISTRADOR';
}

export async function gravarPerfil(q, usuarioId, perfil) {
  await q.query(`insert into fin_cfg_perfis (usuario_id, perfil) values ($1, $2)
    on conflict (usuario_id) do update set perfil = excluded.perfil, atualizado_em = now()`, [usuarioId, perfil]);
}

// Middleware de todos os routers /fin: área teste_financeiro + perfil simulado em req.user.fin_perfil.
export function guardaFin(router) {
  router.use('/fin', exigir('teste_financeiro'), async (req, _res, next) => {
    try {
      if (!req.user.fin_perfil) req.user.fin_perfil = await perfilDe(await obterBanco(), req.user.id);
      const caminho = req.baseUrl.replace(/^\/api/, '') + req.path;
      if (req.method !== 'GET' && SO_ADM.some((c) => caminho.startsWith(c))) {
        if (!req.user.adm) throw erro(403, 'Só o ADM cadastra e altera clientes e fornecedores da simulação, no menu ADM › Clientes e fornecedores (teste).');
      } else if (req.method !== 'GET' && !caminho.startsWith('/fin/perfil') && !PODE_GRAVAR[req.user.fin_perfil](caminho)) {
        throw erro(403, `Agindo como ${NOME_PERFIL[req.user.fin_perfil]}, você não pode fazer isto. Troque o perfil no topo da tela.`);
      }
      next();
    } catch (e) {
      next(e);
    }
  });
}

export const exigirPerfil = (...perfis) => (req, _res, next) => {
  if (perfis.includes(req.user.fin_perfil)) return next();
  next(erro(403, `Só ${perfis.map((p) => NOME_PERFIL[p]).join(' ou ')} faz isto. Você está agindo como ${NOME_PERFIL[req.user.fin_perfil]}.`));
};

// ---------------- Configuração ----------------
export async function cfg(q, chave, padrao = null) {
  const r = (await q.query('select valor from fin_cfg where chave = $1', [chave])).rows[0];
  return r && r.valor !== null ? r.valor : padrao;
}
export async function gravarCfg(q, chave, valor) {
  await q.query(`insert into fin_cfg (chave, valor) values ($1, $2::jsonb)
    on conflict (chave) do update set valor = excluded.valor, atualizado_em = now()`, [chave, JSON.stringify(valor)]);
}

// Datas de bloqueio: até bloqueio_todos ninguém lança; até bloqueio_operador só o Administrador.
export async function conferirBloqueio(q, user, data) {
  const iso = String(data).slice(0, 10);
  const todos = await cfg(q, 'bloqueio_todos');
  if (todos && iso <= todos) throw erro(409, `Período fechado até ${todos.split('-').reverse().join('/')}: ninguém lança nessa data. Corrija por estorno com data posterior.`);
  const oper = await cfg(q, 'bloqueio_operador');
  if (oper && iso <= oper && (user?.fin_perfil || 'ADMINISTRADOR') !== 'ADMINISTRADOR') {
    throw erro(409, `Período fechado para operadores até ${oper.split('-').reverse().join('/')}: só o Administrador lança nessa data.`);
  }
}

// ---------------- Alçadas e aprovações ----------------
// Devolve a alçada que se aplica (a de maior valor_min ≤ valor, da conta ou geral) ou null.
export async function alcadaPara(q, tipo, valor, contaId = null) {
  return (await q.query(
    `select * from fin_cfg_alcadas where ativo and tipo = $1 and valor_min <= $2 and (conta_id is null or conta_id = $3)
     order by (conta_id is not null) desc, valor_min desc limit 1`, [tipo, valor, contaId],
  )).rows[0] || null;
}

// Abre (ou devolve) a aprovação de um documento, se a alçada exigir. Idempotente por (entidade, id).
export async function pedirAprovacao(q, user, { entidade, entidadeId, tipo, valor, descricao = '', contaId = null, aviso = '', forcar = false }) {
  const existe = (await q.query('select * from fin_aprovacoes where entidade = $1 and entidade_id = $2', [entidade, entidadeId])).rows[0];
  if (existe) return existe;
  if (!forcar && !(await alcadaPara(q, tipo, valor, contaId))) return null;
  return (await q.query(
    `insert into fin_aprovacoes (entidade, entidade_id, tipo, valor, descricao, aviso, solicitado_por) values ($1, $2, $3, $4, $5, $6, $7) returning *`,
    [entidade, entidadeId, tipo, valor, descricao, aviso, user?.id || null],
  )).rows[0];
}

// Situação da aprovação: null (não precisa), 'PENDENTE', 'APROVADO' ou 'RECUSADO'.
export async function situacaoAprovacao(q, entidade, entidadeId) {
  return (await q.query('select status from fin_aprovacoes where entidade = $1 and entidade_id = $2', [entidade, entidadeId])).rows[0]?.status || null;
}

// Cada módulo registra o que acontece quando uma aprovação da sua entidade é decidida.
const ganchos = new Map();
export function aoDecidirAprovacao(entidade, fn) { ganchos.set(entidade, fn); }
export function ganchoDecisao(entidade) { return ganchos.get(entidade); }

// ---------------- Arquivos ----------------
export const MAX_ARQUIVO = 10 * 1024 * 1024;
export function tipoArquivo(buf, nome = '') {
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buf[0] === 0x89 && buf.subarray(1, 4).toString('latin1') === 'PNG') return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  const ini = buf.subarray(0, 300).toString('utf8').replace(/^﻿/, '').trimStart();
  if (ini.startsWith('<?xml') || ini.startsWith('<nfeProc') || ini.startsWith('<NFe')) return 'application/xml';
  if (/^OFXHEADER|<OFX>/i.test(ini) || /\.ofx$/i.test(nome)) return 'application/x-ofx';
  if (/\.(csv|txt|rem|ret)$/i.test(nome)) return 'text/plain';
  return null;
}

// Grava um arquivo enviado em base64. Devolve { id, nome, mime, tamanho, sha256 }.
export async function gravarArquivo(q, user, { nome, conteudo, entidade = '', entidadeId = null }) {
  const buf = Buffer.from(String(conteudo || ''), 'base64');
  if (!buf.length) throw erro(400, 'Arquivo vazio.');
  if (buf.length > MAX_ARQUIVO) throw erro(413, 'Arquivo maior que 10 MB.');
  const mime = tipoArquivo(buf, nome);
  if (!mime) throw erro(400, 'Tipo de arquivo não aceito. Envie PDF, imagem, XML, OFX, CSV ou TXT.');
  const { createHash } = await import('node:crypto');
  const sha = createHash('sha256').update(buf).digest('hex');
  return (await q.query(
    `insert into fin_arquivos (nome, mime, tamanho, sha256, conteudo, entidade, entidade_id, criado_por)
     values ($1, $2, $3, $4, $5, $6, $7, $8) returning id, nome, mime, tamanho, sha256, entidade, entidade_id, criado_em`,
    [String(nome || 'arquivo').slice(0, 200), mime, buf.length, sha, buf, entidade, entidadeId, user?.id || null],
  )).rows[0];
}

// ---------------- Zerar simulação ----------------
// Apaga os dados de todas as tabelas fin_* que não são configuração (fin_cfg_*, fin_cfg) e volta o
// plano de contas ao inicial. Ordem descoberta tentando: o que falha por chave estrangeira tenta de novo.
export async function zerarSimulacao(q) {
  await q.query("select set_config('fin.zerando', 'on', true)");
  const tabelas = (await q.query(
    `select table_name as t from information_schema.tables
      where table_schema = current_schema() and table_type = 'BASE TABLE' and table_name like 'fin\\_%'
        and table_name not like 'fin\\_cfg%' and table_name <> 'fin_contas'`,
  )).rows.map((r) => r.t);
  await q.query("update fin_cfg_alcadas set conta_id = null where conta_id in (select id from fin_contas where not semente)");
  const apagados = {};
  let faltam = [...tabelas];
  for (let volta = 0; faltam.length && volta < 20; volta++) {
    const ainda = [];
    for (const t of faltam) {
      await q.query('savepoint zerar');
      try {
        apagados[t] = (await q.query(`delete from ${t}`)).rowCount;
        await q.query('release savepoint zerar');
      } catch {
        await q.query('rollback to savepoint zerar');
        ainda.push(t);
      }
    }
    faltam = ainda;
  }
  if (faltam.length) throw erro(500, `Não consegui zerar: ${faltam.join(', ')}.`);
  await q.query('delete from fin_contas where not semente');
  await q.query('update fin_contas set ativo = true where semente');
  // O plano genérico duplicado continua fora (migração 048): a simulação usa só a estrutura Innomaker.
  await q.query(`update fin_contas set ativo = false where semente and (${CONTAS_GENERICAS_SQL})`);
  await q.query("select set_config('fin.zerando', 'off', true)");
  return apagados;
}
