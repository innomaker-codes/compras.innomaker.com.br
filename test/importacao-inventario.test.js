// Carga do inventário antigo: leitura do texto da planilha, junção da planilha de estoque com o
// estoque do LAVA, itens que ficam de fora e gravação sem duplicar. Dados fictícios.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { lerTSV, blocosInventario, montarInventario, dataPlanilha } from '../scripts/lib/inventario-txt.mjs';
import { importarInventario } from '../src/db/importar-inventario.js';

const T = '\t';
const linha = (...c) => c.join(T);
const CAB = linha('Nº ', 'ID', 'Local', 'Tipo', 'Produto', 'Tipo', 'Unidade', 'Quantidade', 'Número de série', 'Descrição', 'Responsável',
  'Data Chegada', 'Anotações', 'Passivel de Manutenção ', 'Manual se houver', 'Centro de Custo', 'Baixa', 'Disponibilidade Estoque');
const CAB_LAVA = linha('ID_ITEM', 'FOTO', 'NOME_ITEM', 'DESCRICAO', 'ID_CATEGORIA', 'CATEGORIA', 'ID_UNIDADE', 'UNIDADE', 'ID_LOCAL', 'NOME_LOCAL',
  'TIPO_LOCAL', 'AREA', 'CODIGO_QR', 'CONTEUDO_QR', 'URL_QR', 'QUANTIDADE_TOTAL', 'QUANTIDADE_DISPONIVEL', 'QUANTIDADE_EM_POSSE',
  'QUANTIDADE_MANUTENCAO', 'STATUS', 'CONTROLAR_MANUTENCAO', 'IMAGEM_URL', 'IMAGEM_DRIVE_ID', 'IMAGEM_NOME_ARQUIVO', 'STATUS_MANUTENCAO',
  'MOTIVO_MANUTENCAO', 'OBSERVACOES', 'ATIVO', 'DATA_CADASTRO', 'DATA_ATUALIZACAO', 'ID_ESTOQUE_ORIGEM', 'NUMERO_SERIE');
const lava = (id, nome, local, qtd, status, manut, serie = '') => linha(id, '', nome, 'Fabricante:  | Modelo: ', 'CAT-1', 'Ferramentas', 'UND-1', 'UN',
  'LOC-1', local, 'LOCAL', 'LAVA', '', '', '', qtd, qtd, '0', '0', status, manut, '', '', '', '', '', '', 'SIM', '24/07/2026', '', '', serie);

const TEXTO = [
  linha('', '', ' Planilha de Estoque: Inventário'),
  CAB,
  linha('1', 'FITA_ISO', 'LAVA', 'Consumível', 'Fita isolante', 'Fixo', 'un', '6', '', '"Fita preta\ncom 20 m"', 'Ana', '45915', '', 'SIM', '', 'Sailwing F-boat', 'Não', ''),
  linha('2', 'MULT_01', 'NAB', 'Componente', 'Multímetro', 'Fixo', 'un', '2', 'SN-123', '', 'Bia', '17/09/2026', '', 'SIM', '', 'UFRJ', '', ''),
  linha('3', 'NOTE_01', 'NAB', 'Ativo', 'Notebook', 'Fixo', 'un', '', '', 'i7', 'Caio', '', '', 'NÃO', '', '', '', ''),
  linha('4', 'CORT_01', 'NAB', 'Consumível', 'Cortina', 'Fixo', 'un', '5', '', '', '', '', '', 'NÃO', '', 'Outros', '15/07/2026 11:43', ''),
  '',
  linha('       ', 'estoque do lava'),
  CAB_LAVA,
  lava('MULT_01', 'Multímetro digital', 'Gaveta 04', '3', 'DISPONIVEL', 'SIM', 'SN-999'),
  lava('CHAVE_01', 'Chave inglesa', 'Gaveta 03', '4', 'DISPONIVEL', 'NAO'),
  lava('VELHO_01', 'Item excluído', 'LAVA', '1', 'EXCLUIDO', 'NAO'),
  linha('CONFIG', 'CFG-0001', 'NOME_SISTEMA', 'Estoque LAVA', '', 'Nome exibido'),
  linha('LOC-000001', 'Armário 01', 'ARMARIO', 'LAVA', 'Itens de mecânica', 'QR-LOC-000001', 'LOCAL:LOC-000001', '', 'SIM', '24/07/2026'),
].join('\r\n');

test('lê o texto da planilha e junta os blocos num inventário único', () => {
  const { itens, apontamentos, fora } = montarInventario(blocosInventario(lerTSV(TEXTO)));
  const por = Object.fromEntries(itens.map((i) => [i.codigo_antigo, i]));
  assert.deepEqual(Object.keys(por).sort(), ['CHAVE_01', 'FITA_ISO', 'MULT_01', 'NOTE_01']);
  assert.equal(por.FITA_ISO.descricao, 'Fita preta com 20 m', 'descrição com quebra de linha');
  assert.equal(por.FITA_ISO.prefixo, 'CON');
  assert.equal(por.FITA_ISO.manutencao, false, 'consumível nunca tem manutenção');
  assert.equal(por.FITA_ISO.data, dataPlanilha('45915'));
  assert.equal(por.MULT_01.prefixo, 'TEC');
  assert.equal(por.MULT_01.quantidade, 2, 'vale a quantidade da planilha de estoque');
  assert.deepEqual(por.MULT_01.series, ['SN-123'], 'série da planilha de estoque é mantida');
  assert.equal(por.MULT_01.emprestavel_lava, true, 'está no estoque do LAVA');
  assert.equal(por.NOTE_01.quantidade, 1);
  assert.ok(apontamentos.some((a) => a.codigo === 'NOTE_01' && /Quantidade vazia/.test(a.motivo)));
  assert.ok(apontamentos.some((a) => a.codigo === 'MULT_01' && /Quantidade 2/.test(a.motivo)));
  assert.equal(por.CHAVE_01.local, 'Gaveta 03');
  assert.equal(fora.excluidos, 1);
  assert.ok(!por.CORT_01, 'item com baixa fica de fora');
});

test('grava no estoque com código antigo, local, projeto e entrada inicial; não duplica', async () => {
  const { itens, apontamentos, fora } = montarInventario(blocosInventario(lerTSV(TEXTO)));
  const pacote = { sha256: 'teste-inventario', arquivo: 'teste.txt', itens, apontamentos, fora };
  const pg = new PGlite({ parsers: { 1700: (v) => Number(v), 1082: (v) => v } });
  const db = { tx: (fn) => pg.transaction((t) => fn({ query: (...a) => t.query(...a), exec: (s) => t.exec(s) })) };
  await pg.exec('create table schema_migrations(nome text primary key)');
  const pasta = new URL('../src/db/migrations/', import.meta.url);
  for (const f of fs.readdirSync(pasta).filter((x) => x.endsWith('.sql')).sort()) await pg.exec(fs.readFileSync(new URL(f, pasta), 'utf8'));
  await pg.query(`insert into centros_custo (tipo, numero, codigo, nome) values ('PROJETO', '021', 'PRJ-021', 'Vela F-Boat'), ('PROJETO', '023', 'PRJ-023', 'UFRJ Painel Elétrico LAFAE')`);

  const r = await importarInventario(db, pacote);
  assert.equal(r.itens, 4);
  assert.equal(r.linhas, 5, 'multímetro com manutenção vira uma linha por unidade');
  const linhas = (await pg.query(`select e.codigo, e.codigo_antigo, e.prefixo, e.serie, e.emprestavel_lava, l.nome as local, c.nome as centro,
      (select sum(quantidade) from estoque_movimentos m where m.item_id = e.id) as saldo
    from estoque_itens e join locais l on l.id = e.local_id left join centros_custo c on c.id = e.centro_id order by e.codigo`)).rows;
  const fita = linhas.find((x) => x.codigo_antigo === 'FITA_ISO');
  assert.match(fita.codigo, /^CON-/);
  assert.equal(fita.saldo, 6);
  assert.equal(fita.centro, 'Vela F-Boat', 'apelido "Sailwing F-boat"');
  const mult = linhas.filter((x) => x.codigo_antigo === 'MULT_01');
  assert.equal(mult.length, 2);
  assert.deepEqual(mult.map((x) => x.serie).sort(), ['', 'SN-123']);
  assert.ok(mult.every((x) => x.emprestavel_lava && x.centro === 'UFRJ Painel Elétrico LAFAE'));
  assert.equal(linhas.find((x) => x.codigo_antigo === 'CHAVE_01').local, 'Gaveta 03');
  assert.equal((await pg.query(`select count(*)::int as n from estoque_movimentos where observacao = 'Inventário inicial (planilha antiga)'`)).rows[0].n, 5);

  const de_novo = await importarInventario(db, pacote);
  assert.equal(de_novo.repetida, true);
  assert.equal((await pg.query('select count(*)::int as n from estoque_itens')).rows[0].n, 5);
  // Outra fonte com os mesmos códigos antigos também não duplica.
  const outra = await importarInventario(db, { ...pacote, sha256: 'outra-fonte' });
  assert.equal(outra.itens, 0);
  assert.equal(outra.pulados, 4);
  await pg.close();
});
