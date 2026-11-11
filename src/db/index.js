// Acesso ao banco. No computador de teste usa o PGlite (PostgreSQL embutido, nada para instalar);
// no servidor usa um PostgreSQL de verdade. As rotas usam a mesma interface nos dois casos:
//   db.query(sql, params) · db.exec(sql) · db.tx(async (q) => { q.query(...) })
import fs from 'node:fs';
import { config } from '../config.js';

// numeric vira número e date fica como texto AAAA-MM-DD (sem conversão de fuso).
const NUMERIC = 1700;
const DATE = 1082;
const parseNumeric = (v) => (v == null ? v : Number(v));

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
  return {
    driver: 'pglite',
    ...embrulhar(pg),
    tx: (fn) => pg.transaction((t) => fn(embrulhar(t))),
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
  return {
    driver: 'postgres',
    ...embrulhar(pool),
    async tx(fn) {
      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        const r = await fn(embrulhar(cliente));
        await cliente.query('COMMIT');
        return r;
      } catch (e) {
        await cliente.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        cliente.release();
      }
    },
    fechar: () => pool.end(),
  };
}
