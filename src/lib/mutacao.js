// Toda gravação passa por aqui:
//  1. exige um identificador único da operação (X-Request-Id), para que repetir o envio
//     (duplo clique, falha de rede) devolva o mesmo resultado sem gravar de novo;
//  2. roda tudo numa transação: ou grava tudo, ou nada;
//  3. registra auditoria com o antes e o depois;
//  4. leva ao Financeiro o que mudou em compras, reembolsos e pagamentos (src/lib/fin-real.js);
//  5. depois de gravar, avisa as telas abertas (tempo real).
import crypto from 'node:crypto';
import { obterBanco } from '../db/index.js';
import { erro } from './http.js';
import { emitir, emitirPara } from './realtime.js';
import { notificar } from './avisos.js';
import { acordarFilaEmails } from './email.js';
import { conferirTetos } from './teto.js';
import { sincronizarPendentes } from './fin-real.js';

const IGNORAR_NA_AUDITORIA = new Set(['atualizado_em', 'versao', 'criado_em']);

export function mutacao(handler) {
  return async (req, res) => {
    const opId = req.get('x-request-id') || '';
    if (!/^[\w-]{8,100}$/.test(opId)) throw erro(400, 'Identificador da operação ausente. Atualize a página e tente de novo.');
    const hash = crypto.createHash('sha256')
      .update(`${req.method} ${req.originalUrl} ${JSON.stringify(req.body ?? {})}`)
      .digest('hex');
    const db = await obterBanco();
    const eventos = [];
    const avisados = [];

    const saida = await db.tx(async (q) => {
      const anterior = (await q.query('select usuario_id, hash, status, resposta from operacoes where id = $1', [opId])).rows[0];
      if (anterior) {
        if (anterior.usuario_id !== req.user.id || anterior.hash !== hash) {
          throw erro(409, 'Esta operação já foi registrada com outros dados. Atualize a página.');
        }
        return { status: anterior.status, corpo: anterior.resposta, repetida: true };
      }
      const ctx = {
        q,
        user: req.user,
        auditar: (entidade, entidadeId, acao, antes, depois, motivoTxt = '') =>
          auditar(q, req.user, entidade, entidadeId, acao, antes, depois, motivoTxt),
        avisar: (entidade, entidadeId) => eventos.push({ entidade, id: entidadeId }),
        notificar: async (ids, msg) => { avisados.push(...await notificar(q, ids, { excetoId: req.user.id, ...msg })); },
      };
      const r = (await handler(ctx, req)) || {};
      // Financeiro: compras, reembolsos e pagamentos que esta gravação mudou entram nas contas e no caixa.
      await sincronizarPendentes(ctx);
      // Teto de gastos: se esta gravação fez algum projeto passar do teto, avisa (não bloqueia).
      avisados.push(...await conferirTetos(q));
      const status = r.status || 200;
      const corpo = r.corpo ?? { ok: true };
      await q.query(
        'insert into operacoes (id, usuario_id, hash, status, resposta) values ($1, $2, $3, $4, $5)',
        [opId, req.user.id, hash, status, JSON.stringify(corpo)],
      );
      return { status, corpo };
    });

    if (!saida.repetida) {
      eventos.forEach((e) => emitir('mudou', e));
      new Set(avisados).forEach((u) => emitirPara(u, 'notificacao', {}));
      // Tenta enviar na hora tudo o que a gravação colocou na fila (inclui a caixa de Suprimentos).
      acordarFilaEmails();
    }
    res.status(saida.status).json(saida.corpo);
  };
}

function rotuloDe(o) {
  if (!o) return '';
  if (o.codigo && o.nome) return `${o.codigo} ${o.nome}`;
  return String(o.rotulo || o.nome || o.valor || o.canal || o.email || '');
}

export async function auditar(q, user, entidade, entidadeId, acao, antes, depois, motivoTxt = '') {
  const rotulo = rotuloDe(depois) || rotuloDe(antes);
  let a = antes ? { ...antes } : null;
  let d = depois ? { ...depois } : null;
  if (a && d) {
    // Guarda só os campos que mudaram.
    const chaves = new Set([...Object.keys(a), ...Object.keys(d)]);
    const na = {};
    const nd = {};
    for (const k of chaves) {
      if (IGNORAR_NA_AUDITORIA.has(k)) continue;
      if (JSON.stringify(a[k]) !== JSON.stringify(d[k])) {
        na[k] = a[k] ?? null;
        nd[k] = d[k] ?? null;
      }
    }
    a = na;
    d = nd;
  }
  await q.query(
    `insert into auditoria (usuario_id, usuario_email, usuario_nome, entidade, entidade_id, rotulo, acao, motivo, antes, depois)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [user.id, user.email, user.nome, entidade, String(entidadeId), rotulo.slice(0, 200), acao, motivoTxt || '',
      a ? JSON.stringify(a) : null, d ? JSON.stringify(d) : null],
  );
}

// Atualiza um registro só se ninguém o alterou desde que a pessoa abriu a tela.
// "tabela" e as chaves de "campos" vêm sempre do código, nunca da requisição.
export async function atualizarComVersao(q, tabela, id, versaoLida, campos) {
  const chaves = Object.keys(campos);
  const sets = chaves.map((k, i) => `${k} = $${i + 3}`);
  const r = await q.query(
    `update ${tabela} set ${sets.join(', ')}, atualizado_em = now(), versao = versao + 1
     where id = $1 and versao = $2 returning *`,
    [id, versaoLida, ...chaves.map((k) => campos[k])],
  );
  if (r.rows[0]) return r.rows[0];
  const existe = (await q.query(`select 1 from ${tabela} where id = $1`, [id])).rows[0];
  if (!existe) throw erro(404, 'Registro não encontrado.');
  throw erro(409, 'Outra pessoa alterou este registro enquanto você editava. A tela foi atualizada; confira e repita.');
}

export async function buscarOu404(q, tabela, id) {
  const r = (await q.query(`select * from ${tabela} where id = $1`, [id])).rows[0];
  if (!r) throw erro(404, 'Registro não encontrado.');
  return r;
}
