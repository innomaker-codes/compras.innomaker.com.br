import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

process.env.DB_DRIVER = 'pglite';
process.env.PGLITE_DIR = 'memory://';
process.env.ROTINAS = 'off';
const { obterBanco, comoUsuario } = await import('../src/db/index.js');
const { migrar } = await import('../src/db/migrate.js');

test('atualiza a 037 publicada originalmente sem perder registros ou misturar IDs', async () => {
  const db = await obterBanco();
  try {
    await db.exec('create table schema_migrations (nome text primary key, aplicada_em timestamptz not null default now())');
    const pasta = new URL('../src/db/migrations/', import.meta.url);
    for (const nome of fs.readdirSync(pasta).filter((n) => n.endsWith('.sql') && n < '037').sort()) {
      await db.tx(async (q) => {
        await q.exec(fs.readFileSync(new URL(nome, pasta), 'utf8'));
        await q.query('insert into schema_migrations (nome) values ($1)', [nome]);
      });
    }
    await db.exec(fs.readFileSync(new URL('fixtures/037_financeiro_original.sql', import.meta.url), 'utf8'));
    await db.query("insert into schema_migrations (nome) values ('037_financeiro_nucleo.sql')");
    // Todas as origens têm ID 1. As novas pessoas precisam de IDs distintos.
    await db.exec(`
      insert into usuarios (email, nome) values ('legado@test.local', 'Colaborador legado');
      insert into fornecedores (nome) values ('Fornecedor legado');
      insert into clientes (nome) values ('Cliente legado');
      insert into centros_custo (tipo, nome) values ('AREA', 'Área legada');
      insert into fin_titulos (codigo, tipo, fornecedor_id, descricao, emissao, competencia, vencimento, valor, conta_id)
        values ('TESTE-1', 'PAGAR', 1, 'Preservar título', '2026-01-01', '2026-01-01', '2026-01-02', 100,
          (select id from fin_contas where codigo = '4.1.01'));
      insert into fin_titulo_rateios (titulo_id, area_id, valor) values (1, 1, 100);
      insert into fin_recorrencias (tipo, descricao, cliente_id, valor, conta_id, dia, inicio)
        values ('RECEBER', 'Cliente legado', 1, 100, (select id from fin_contas where codigo = '4.1.01'), 1, '2026-01-01');
      insert into documentos (tipo, nome, mime, tamanho, caminho, sha256, enviado_por)
        values ('COMPROVANTE', 'legado.pdf', 'application/pdf', 1, 'legado.pdf', 'legado', 1);
      insert into fin_contas_bancarias (nome, tipo, conta_contabil_id, abertura_data)
        values ('Banco legado', 'CORRENTE', (select id from fin_contas where codigo = '1.1.01'), '2026-01-01');
      insert into fin_baixas (codigo, sentido, data, conta_bancaria_id, valor, comprovante_id)
        values ('BAIXA-LEGADA', 'PAGAMENTO', '2026-01-01', 1, 100, 1);
      insert into fin_lancamentos (data, evento, origem, chave) values ('2026-01-01', 'TESTE', 'MANUAL', 'legado');
      insert into fin_lancamento_linhas (lancamento_id, conta_id, debito, credito, usuario_id, area_id)
        values (1, (select id from fin_contas where codigo = '4.1.01'), 100, 0, 1, 1),
               (1, (select id from fin_contas where codigo = '4.1.01'), 0, 100, 1, 1);
    `);
    await migrar({ silencioso: true });
    await migrar({ silencioso: true });
    const pessoas = (await db.query('select tipo, nome, id from fin_pessoas order by tipo')).rows;
    assert.equal(pessoas.length, 3);
    assert.equal(new Set(pessoas.map((p) => p.id)).size, 3);
    const pessoa = (tipo) => pessoas.find((p) => p.tipo === tipo).id;
    assert.equal((await db.query('select fornecedor_id, valor from fin_titulos')).rows[0].fornecedor_id, pessoa('FORNECEDOR'));
    assert.equal((await db.query('select cliente_id from fin_recorrencias')).rows[0].cliente_id, pessoa('CLIENTE'));
    const linhas = (await db.query('select colaborador_id, debito, credito from fin_lancamento_linhas')).rows;
    assert.deepEqual(linhas.map((l) => l.colaborador_id), [pessoa('COLABORADOR'), pessoa('COLABORADOR')]);
    assert.equal(linhas.reduce((s, l) => s + l.debito, 0), 100);
    assert.equal(linhas.reduce((s, l) => s + l.credito, 0), 100);
    assert.equal((await db.query('select nome from fornecedores')).rows[0].nome, 'Fornecedor legado');
    assert.equal((await db.query('select nome from centros_custo')).rows[0].nome, 'Área legada');
    assert.equal((await db.query('select nome from clientes')).rows[0].nome, 'Cliente legado');
    assert.deepEqual((await db.query('select valor, comprovante_id, comprovante_legado_id from fin_baixas')).rows[0],
      { valor: 100, comprovante_id: null, comprovante_legado_id: 1 });
    await assert.rejects(db.query('update fin_lancamento_linhas set debito = 0'), /imutável/);
    const real = await comoUsuario({ usuarioId: 1, areas: ['financeiro'] }, () => db.query('select * from fin_pessoas'));
    assert.equal(real.rows.length, 3);
    const teste = await comoUsuario({ usuarioId: 1, areas: ['teste_financeiro'] }, () => db.query('select * from fin_pessoas'));
    assert.equal(teste.rows.length, 0);
  } finally {
    await db.fechar();
  }
});
