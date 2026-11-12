// Acesso ao banco. No computador de teste usa o PGlite (PostgreSQL embutido, nada para instalar);
// no servidor usa um PostgreSQL de verdade. As rotas usam a mesma interface nos dois casos:
//   db.query(sql, params) · db.exec(sql) · db.tx(async (q) => { q.query(...) })
//
// RLS (segurança por linha): dentro de uma requisição de alguém logado, toda consulta roda numa
// transação com o papel limitado "compras_app" e com a identidade da pessoa (app.usuario_id e
// app.areas). As políticas de cada tabela (migração 007) decidem o que ela vê e altera.
// Fora de requisição (migrações, rotinas agendadas, carga inicial) o acesso é o do sistema.
import fs from 'node:fs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { config } from '../config.js';

// numeric vira número e date fica como texto AAAA-MM-DD (sem conversão de fuso).
const NUMERIC = 1700;
const DATE = 1082;
const parseNumeric = (v) => (v == null ? v : Number(v));

const identidade = new AsyncLocalStorage();

// Roda fn com a identidade da pessoa: todas as consultas feitas dentro dela passam pelo RLS.
export function comoUsuario({ usuarioId, areas }, fn) {
  if (!Number.isInteger(usuarioId) || usuarioId <= 0) throw new Error('Identidade inválida para o banco.');
  const lista = (areas || []).filter((a) => /^[a-z_]+$/.test(a));
  return identidade.run({ usuarioId, areas: lista }, fn);
}

// Comando que abre o contexto da pessoa na transação (valores já validados acima).
function prefixo() {
  const ctx = identidade.getStore();
  if (!ctx) return null;
  return `set local role compras_app;
    select set_config('app.usuario_id', '${ctx.usuarioId}', true), set_config('app.areas', '${ctx.areas.join(',')}', true)`;
}

let banco;

export async function obterBanco() {
  if (banco) return banco;
  banco = config.banco.driver === 'postgres' ? await abrirPostgres() : await abrirPglite();
  return banco;
}

async function abrirPglite() {
  const { PGlite } = await import('@electric-sql/pglite');
  const pasta = config.banco.pastaPglite;
  let pg;
  if (pasta === 'memory://') {
    pg = new PGlite({ parsers: { [NUMERIC]: parseNumeric, [DATE]: (v) => v } });
  } else {
    fs.mkdirSync(pasta, { recursive: true });
    pg = new PGlite(pasta, { parsers: { [NUMERIC]: parseNumeric, [DATE]: (v) => v } });
  }
  await pg.waitReady;
  const embrulhar = (alvo) => ({
    query: (sql, params = []) => alvo.query(sql, params),
    exec: (sql) => alvo.exec(sql),
  });
  const tx = (fn, pre = prefixo()) => pg.transaction(async (t) => {
    if (pre) await t.exec(pre);
    return fn(embrulhar(t));
  });
  return {
    driver: 'pglite',
    query: (sql, params = []) => {
      const pre = prefixo();
      return pre ? tx((q) => q.query(sql, params), pre) : pg.query(sql, params);
    },
    exec: (sql) => {
      const pre = prefixo();
      return pre ? tx((q) => q.exec(sql), pre) : pg.exec(sql);
    },
    tx: (fn) => tx(fn),
    fechar: () => pg.close(),
  };
}

async function abrirPostgres() {
  const { default: pgmod } = await import('pg');
  if (!config.banco.url) throw new Error('DATABASE_URL não informado.');
  pgmod.types.setTypeParser(NUMERIC, parseNumeric);
  pgmod.types.setTypeParser(DATE, (v) => v);
  const pool = new pgmod.Pool({ connectionString: config.banco.url, max: 10 });
  const embrulhar = (alvo) => ({
    query: (sql, params = []) => alvo.query(sql, params),
    exec: (sql) => alvo.query(sql),
  });
  async function tx(fn, pre = prefixo()) {
    const cliente = await pool.connect();
    try {
      await cliente.query(pre ? `BEGIN; ${pre}` : 'BEGIN');
      const r = await fn(embrulhar(cliente));
      await cliente.query('COMMIT');
      return r;
    } catch (e) {
      await cliente.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      cliente.release();
    }
  }
  return {
    driver: 'postgres',
    query: (sql, params = []) => {
      const pre = prefixo();
      return pre ? tx((q) => q.query(sql, params), pre) : pool.query(sql, params);
    },
    exec: (sql) => {
      const pre = prefixo();
      return pre ? tx((q) => q.exec(sql), pre) : pool.query(sql);
    },
    tx: (fn) => tx(fn),
    fechar: () => pool.end(),
  };
}

// Roda fn como sistema, sem a identidade da requisição (ex.: envio da fila de e-mails
// disparado depois de uma gravação, que precisa ler a fila inteira).
export function comoSistema(fn) {
  return identidade.exit(fn);
}
