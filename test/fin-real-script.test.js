// Script da virada (scripts/financeiro-real.js), rodado como no servidor: conferir não grava nada,
// limpar exige confirmação e mantém os cadastros, a cópia sai em JSON e ligar importa o histórico.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'fin-real-'));
const ambiente = { AUTH_MODE: 'dev', DB_DRIVER: 'pglite', PGLITE_DIR: pasta, ROTINAS: 'off', ADMIN_EMAILS: 'rebecacarvalho.innomaker@gmail.com' };
Object.assign(process.env, ambiente);
after(() => fs.rmSync(pasta, { recursive: true, force: true }));

const rodar = (...args) => {
  const r = spawnSync(process.execPath, ['scripts/financeiro-real.js', ...args], { env: { ...process.env, ...ambiente }, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { codigo: r.status, saida: r.stdout, erro: r.stderr };
};

test('conferir, limpar, copiar e ligar pelo script, sem perder cadastros nem histórico', async () => {
  const { semear } = await import('../src/db/seed.js');
  const { obterBanco } = await import('../src/db/index.js');
  const { lancarAbertura } = await import('../src/lib/financeiro.js');
  await semear();
  const db = await obterBanco();
  const usuario = (await db.query('select id from usuarios order by id limit 1')).rows[0].id;
  const centro = (await db.query("select id from centros_custo where tipo = 'AREA' order by id limit 1")).rows[0].id;
  const pedido = (await db.query("insert into pedidos (codigo, centro_id, origem, solicitante_id) values ('PED-SCRIPT', $1, 'AREA', $2) returning id", [centro, usuario])).rows[0].id;
  const item = (await db.query("insert into pedido_itens (pedido_id, seq, centro_id, tipo, categoria, nome, unidade, quantidade, estado) values ($1, 1, $2, 'AREA', 'Outros', 'Compra de 2026', 'un', 1, 'APROVADO') returning id", [pedido, centro])).rows[0].id;
  const compra = (await db.query("insert into compras (item_id, fornecedor_nome, quem_paga, quantidade, valor_total, forma_pagamento, data_compra) values ($1, 'Fornecedor real', 'EMPRESA', 1, 350, 'PIX', '2026-02-03') returning id", [item])).rows[0].id;
  const documento = (await db.query("insert into documentos (tipo, nome, mime, tamanho, caminho, sha256, enviado_por) values ('COMPROVANTE', 'pix.pdf', 'application/pdf', 10, 'pix.pdf', 'assinatura', $1) returning id", [usuario])).rows[0].id;
  const contabil = (await db.query("insert into fin_contas (codigo, nome, pai_id, tipo, natureza, analitica) select '1.1.01.98', 'Banco do script', id, 'ATIVO', 'D', true from fin_contas where codigo = '1.1.01' returning id")).rows[0].id;
  const banco = (await db.query("insert into fin_contas_bancarias (nome, tipo, conta_contabil_id, abertura_data, saldo_inicial, formas) values ('Banco do script', 'CORRENTE', $1, '2025-12-31', 1000, '{PIX}') returning *", [contabil])).rows[0];
  // Um pagamento com o banco escolhido por quem pagou e outro antigo, sem banco (fica para Financeiro › Acertos).
  await db.query("insert into pagamentos (compra_id, valor, data, forma, comprovante_id, conta_bancaria_id) values ($1, 300, '2026-02-10', 'PIX', $2, $3)", [compra, documento, banco.id]);
  const documento2 = (await db.query("insert into documentos (tipo, nome, mime, tamanho, caminho, sha256, enviado_por) values ('COMPROVANTE', 'pix2.pdf', 'application/pdf', 10, 'pix2.pdf', 'assinatura2', $1) returning id", [usuario])).rows[0].id;
  await db.query("insert into pagamentos (compra_id, valor, data, forma, comprovante_id) values ($1, 50, '2026-03-05', 'PIX', $2)", [compra, documento2]);
  const despesa = (await db.query("select id from fin_contas where codigo = '4.20.08'")).rows[0].id;
  await db.tx(async (q) => {
    await lancarAbertura(q, null, banco, 'v1');
    // Uma conta lançada à mão durante os testes.
    await q.query("insert into fin_titulos (codigo, tipo, descricao, emissao, competencia, vencimento, valor, conta_id) values ('PAG-TESTE', 'PAGAR', 'Conta de teste do script', '2026-11-01', '2026-11-01', '2026-11-30', 77, $1)", [despesa]);
  });
  const contas = (await db.query('select count(*)::int as n from fin_contas')).rows[0].n;
  await db.fechar();

  const previa = rodar('conferir');
  assert.equal(previa.codigo, 0, previa.erro);
  assert.match(previa.saida, /CONFERÊNCIA: nada é gravado/);
  assert.match(previa.saida, /Conta de teste do script/);
  assert.match(previa.saida, /aceita: Pix/);
  assert.match(previa.saida, /Pix: 1 pagamento\(s\), R\$\s50,00/);
  assert.match(previa.saida, /Financeiro › Acertos/);
  assert.match(previa.saida, /fev\/2026: 1 \(R\$\s300,00\)/);
  assert.match(previa.saida, /pronto para limpar e depois ligar/);

  // A conferência não gravou nada; sem a confirmação do .sh (que faz o backup), não limpa.
  const semConfirmar = rodar('limpar');
  assert.equal(semConfirmar.codigo, 1);
  assert.match(semConfirmar.erro, /backup/);
  assert.match(rodar('conferir').saida, /Conta de teste do script/);

  const limpo = rodar('limpar', '--confirmado');
  assert.equal(limpo.codigo, 0, limpo.erro);
  assert.match(limpo.saida, /contas a pagar e a receber: 1/);
  assert.match(limpo.saida, new RegExp(`plano de contas: ${contas}`));

  const copia = rodar('copia');
  assert.equal(copia.codigo, 0, copia.erro);
  const json = JSON.parse(copia.saida);
  assert.equal(json.tabelas.fin_titulos.length, 0);
  assert.equal(json.tabelas.fin_contas.length, contas);
  assert.equal(json.tabelas.fin_contas_bancarias.length, 1);

  assert.equal(rodar('ligar', '--confirmado').codigo, 1, 'sem data não liga');
  const ligado = rodar('ligar', '2026-01-01', '--confirmado');
  assert.equal(ligado.codigo, 0, ligado.erro);
  assert.match(ligado.saida, /Financeiro ligado aos registros reais desde 01\/01\/2026/);
  assert.match(ligado.saida, /Contas a pagar de compras: 1 \(R\$\s350,00\)/);
  assert.match(rodar('conferir').saida, /já está ligado/);
  const depois = JSON.parse(rodar('copia').saida);
  assert.equal(depois.tabelas.fin_baixas.length, 1);
  assert.equal(depois.tabelas.fin_baixas[0].conta_bancaria_id, banco.id);
  assert.equal(depois.tabelas.fin_titulos[0].chave, `compra:${compra}`);
});
