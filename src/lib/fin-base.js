// Financeiro: peças comuns a todos os módulos /fin (docs/financeiro-erp.md).
// - Acesso: área financeiro (grupo Compras_Financeiro) e ADM. Dentro dele, o perfil de cada pessoa
//   (ADM › Acessos) diz o que ela pode gravar: Administrador, Financeiro, Aprovador ou Só leitura.
// - Configuração (fin_cfg), datas de bloqueio, alçadas e aprovações (com ganchos por entidade).
// - Arquivos enviados ao Financeiro (fin_arquivos).
import { exigir } from './auth.js';
import { obterBanco } from '../db/index.js';
import { erro } from './http.js';

export const PERFIS = ['ADMINISTRADOR', 'FINANCEIRO', 'APROVADOR', 'CONSULTA'];
export const NOME_PERFIL = {
  ADMINISTRADOR: 'Administrador', FINANCEIRO: 'Financeiro (operador)', APROVADOR: 'Aprovador / Diretoria', CONSULTA: 'Só leitura',
  // Perfil antigo, guardado em alguns cadastros: vale como Só leitura.
  SOLICITANTE: 'Só leitura',
};

// O que cada perfil pode gravar (consultar é livre para todos os perfis).
// Rotas de configuração usam exigirPerfil('ADMINISTRADOR') por cima disto.
const PODE_GRAVAR = {
  ADMINISTRADOR: () => true,
  FINANCEIRO: () => true,
  APROVADOR: (p) => p.startsWith('/fin/aprovacoes'),
  CONSULTA: () => false,
};

// Cadastros que o ADM do sistema controla (menu ADM): só o ADM grava, seja qual for o perfil.
const SO_ADM = ['/fin/pessoas'];

// Sem perfil escolhido em ADM › Acessos: o ADM é Administrador; quem é do Financeiro é operador.
export const perfilPadrao = (adm) => (adm ? 'ADMINISTRADOR' : 'FINANCEIRO');

export async function perfilDe(db, usuarioId, adm = false) {
  const r = (await db.query('select perfil from fin_cfg_perfis where usuario_id = $1', [usuarioId])).rows[0];
  const p = r?.perfil === 'SOLICITANTE' ? 'CONSULTA' : r?.perfil;
  return PERFIS.includes(p) ? p : perfilPadrao(adm);
}

export async function gravarPerfil(q, usuarioId, perfil) {
  await q.query(`insert into fin_cfg_perfis (usuario_id, perfil) values ($1, $2)
    on conflict (usuario_id) do update set perfil = excluded.perfil, atualizado_em = now()`, [usuarioId, perfil]);
}

// Middleware de todos os routers /fin: área financeiro (ou ADM) + perfil em req.user.fin_perfil.
export function guardaFin(router) {
  router.use('/fin', exigir('financeiro'), async (req, _res, next) => {
    try {
      if (!req.user.fin_perfil) req.user.fin_perfil = await perfilDe(await obterBanco(), req.user.id, req.user.adm);
      const caminho = req.baseUrl.replace(/^\/api/, '') + req.path;
      if (req.method !== 'GET' && SO_ADM.some((c) => caminho.startsWith(c))) {
        if (!req.user.adm) throw erro(403, 'Só o ADM cadastra e altera clientes e fornecedores, no menu ADM › Clientes e fornecedores.');
      } else if (req.method !== 'GET' && !PODE_GRAVAR[req.user.fin_perfil](caminho)) {
        throw erro(403, `Seu perfil no Financeiro é ${NOME_PERFIL[req.user.fin_perfil]}: você pode consultar, mas não fazer isto. O ADM muda o perfil em ADM › Acessos.`);
      }
      next();
    } catch (e) {
      next(e);
    }
  });
}

export const exigirPerfil = (...perfis) => (req, _res, next) => {
  if (perfis.includes(req.user.fin_perfil)) return next();
  next(erro(403, `Só quem tem o perfil ${perfis.map((p) => NOME_PERFIL[p]).join(' ou ')} no Financeiro faz isto. O seu é ${NOME_PERFIL[req.user.fin_perfil]}.`));
};

// Perfil da pessoa no Financeiro (guardado em req.user na primeira consulta). Dentro de uma gravação
// (mutacao), passe a transação q: uma consulta por fora dela esperaria a própria transação terminar.
export async function perfilDoUsuario(user, q = null) {
  if (!user.fin_perfil) user.fin_perfil = await perfilDe(q || await obterBanco(), user.id, user.adm);
  return user.fin_perfil;
}
// Perfis que pagam, anulam e estornam em Contas a pagar e Reembolsos (Aprovador e Só leitura só olham).
export const PERFIS_QUE_GRAVAM = ['ADMINISTRADOR', 'FINANCEIRO'];
export async function gravaNoFinanceiro(user) {
  return user.permissoes.includes('financeiro') || user.adm ? PERFIS_QUE_GRAVAM.includes(await perfilDoUsuario(user)) : false;
}

// Rotas do Financeiro fora de /fin (Contas a pagar, Reembolsos, vouchers, propostas de centros de custo):
// área financeiro com perfil que grava. Quem tem uma das outras áreas informadas (ex.: Suprimentos) passa por ela.
export function gravaFinanceiro(...outrasAreas) {
  return async (req, _res, next) => {
    try {
      if (outrasAreas.some((a) => req.user.permissoes.includes(a))) return next();
      if (!req.user.adm && !req.user.permissoes.includes('financeiro')) throw erro(403, 'Você não tem permissão para esta ação.');
      const perfil = await perfilDoUsuario(req.user);
      if (!PERFIS_QUE_GRAVAM.includes(perfil)) {
        throw erro(403, `Seu perfil no Financeiro é ${NOME_PERFIL[perfil]}: você pode consultar, mas não pagar, anular nem alterar. O ADM muda o perfil em ADM › Acessos.`);
      }
      next();
    } catch (e) {
      next(e);
    }
  };
}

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
