// Virada da planilha antiga do RH (15/12/2026, docs/rh.md "Virada da planilha antiga"): até a véspera vale o
// saldo fechado na planilha; dali em diante o sistema calcula pelas batidas. Os créditos avulsos da planilha viram
// lançamentos, o resto vira o crédito inicial e os fechamentos mensais não entram. Roda num banco em memória.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync, crc32 } from 'node:zlib';

process.env.DB_DRIVER = 'pglite';
process.env.PGLITE_DIR = 'memory://';
const { obterBanco } = await import('../src/db/index.js');
const { migrar } = await import('../src/db/migrate.js');
const { prepararViradaRh, importarViradaRh, textoDaConferencia, inicioDosCreditosDepois } = await import('../src/db/importar-rh-virada.js');
const { dadosDoBanco } = await import('../src/routes/rh.js');
const { lerXlsx } = await import('../scripts/ler-xlsx.mjs');

const VIRADA = '2026-11-01';
const EMAIL = 'pessoa.virada@teste.test';
const aba = (registros) => [Object.keys(registros[0]), ...registros.map((r) => Object.values(r))];
const saldos = aba([
  { Matricula: '9', Nome: 'Pessoa Virada', SaldoAtual: '10.5', UltimaAtualizacao: '2026-12-15 09:16' },
  { Matricula: '77', Nome: 'Fora do Sistema', SaldoAtual: '3', UltimaAtualizacao: '2026-08-17 12:50' },
]);
const credito = (id, dataCredito, competencia, horas, motivo, criado, extra = {}) => ({
  IDCredito: id, Matricula: '9', DataCredito: dataCredito, Competencia: competencia, QuantidadeHoras: horas, TipoCredito: 'Banco de horas manual',
  Motivo: motivo, Observacao: '', LancadoPor: 'RH', Status: 'ATIVO', DataCriacao: criado, ComprovanteURL: '', ...extra,
});
const creditos = aba([
  // Fechamentos mensais: ficam só dentro do crédito inicial.
  credito('C1', '2026-10-13', '2026-09-01', '5.5', 'Banco de Horas de Setembro', '2026-10-23 10:00'),
  credito('C2', '2026-11-03', '2026-11-01', '1', 'Banco de horas Outubro', '2026-11-06 12:49'),
  // Avulsos: viram lançamentos.
  credito('C4', '2026-10-09', '2026-10-01', '3', 'Horas autorizadas pelo Wanderson', '2026-10-09 10:00', { TipoCredito: 'Hora extra autorizada' }),
  credito('C5', '2026-10-16', '2026-10-01', '-1', 'Engano nas anotações', '2026-10-16 10:00',
    { TipoCredito: 'Ajuste administrativo', Observacao: 'Corrige o dia 15', ComprovanteURL: 'https://exemplo.test/c5.pdf' }),
  credito('C6', '2026-10-17', '2026-10-01', '8', 'Evento cancelado', '2026-10-17 10:00', { TipoCredito: 'Hora Extra', Status: 'CANCELADO' }),
  // Lançado em dezembro: fecha novembro, que o sistema calcula pelas batidas.
  credito('C3', '2026-12-15', '2026-12-01', '1.5', 'Banco de horas trabalhadas de Outubro', '2026-12-15 09:16'),
  credito('', '2026-10-01', '2026-10-01', '2', 'Sem identificador', '2026-10-01 10:00'),
]);
const folga = (item, dia, debito, status) => ({
  IDItem: item, IDSolicitacao: `S${item}`, Nome: 'Pessoa Virada', Matricula: '9', Email: EMAIL, DataFolga: dia, HoraInicial: '08:00', HoraFinal: '12:00',
  QuantidadeSolicitadaItem: debito, QuantidadeDebitadaItem: debito, TipoFolgaItem: 'Banco de horas', Status: status, Motivo: 'Folga', DataCriacao: '2026-11-01 10:00',
});
const solicitacoes = aba([
  folga('1', '2026-11-12', '4', 'APROVADA'), // a planilha já descontou; o sistema desconta de novo no dia
  folga('2', '2026-10-30', '3', 'APROVADA'), // antes da virada: já está no saldo
  folga('3', '2026-11-20', '2', 'PENDENTE_RH'), // não aprovada: a planilha não descontou
]);

test('Crédito inicial = saldo da planilha + folgas a partir da virada − créditos de depois dela − créditos avulsos', () => {
  assert.equal(inicioDosCreditosDepois('2026-11-01'), '2026-12-01');
  assert.equal(inicioDosCreditosDepois('2026-12-01'), '2027-01-01');
  const plano = prepararViradaRh({ virada: VIRADA, saldos, creditos, solicitacoes });
  const a = plano.aberturas.find((x) => x.matricula === '9');
  assert.deepEqual([a.planilha_min, a.folgas_depois_min, a.creditos_depois_min, a.avulsos_min, a.abertura_min], [630, 240, 90, 120, 660]);
  assert.deepEqual(plano.avulsos, [
    { origem: 'google-rh:Creditos:C4', matricula: '9', nome: '', data: '2026-10-09', competencia: '2026-10-01', minutos: 180,
      categoria: 'Hora extra autorizada', motivo: 'Horas autorizadas pelo Wanderson' },
    { origem: 'google-rh:Creditos:C5', matricula: '9', nome: '', data: '2026-10-16', competencia: '2026-10-01', minutos: -60,
      categoria: 'Ajuste administrativo', motivo: 'Engano nas anotações — Corrige o dia 15 (comprovante: https://exemplo.test/c5.pdf)' },
  ]);
  assert.equal(plano.fechamentos_mensais, 2);
  assert.deepEqual(plano.creditos_depois.map((c) => [c.lancado, c.minutos]), [['2026-12-15', 90]]);
  assert.equal(plano.pendencias.length, 1);
  // Com a virada em 01/12, o lote de dezembro fica no crédito inicial e só a folga de 12/11 é anterior.
  const dezembro = prepararViradaRh({ virada: '2026-12-01', saldos, creditos, solicitacoes }).aberturas.find((x) => x.matricula === '9');
  assert.deepEqual([dezembro.folgas_depois_min, dezembro.creditos_depois_min, dezembro.avulsos_min, dezembro.abertura_min], [0, 0, 120, 510]);
  assert.throws(() => prepararViradaRh({ virada: '01/11/2026', saldos, creditos, solicitacoes }), /virada inválida/);
});

// Monta um .xlsx mínimo (zip) para conferir a leitura sem biblioteca externa.
function zip(arquivos) {
  const locais = [];
  const centrais = [];
  let pos = 0;
  for (const [nome, texto] of Object.entries(arquivos)) {
    const bruto = Buffer.from(texto, 'utf8');
    const dados = deflateRawSync(bruto);
    const n = Buffer.from(nome, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(bruto), 14); local.writeUInt32LE(dados.length, 18); local.writeUInt32LE(bruto.length, 22); local.writeUInt16LE(n.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc32(bruto), 16); central.writeUInt32LE(dados.length, 20); central.writeUInt32LE(bruto.length, 24); central.writeUInt16LE(n.length, 28);
    central.writeUInt32LE(pos, 42);
    locais.push(local, n, dados);
    centrais.push(central, n);
    pos += 30 + n.length + dados.length;
  }
  const dir = Buffer.concat(centrais);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(centrais.length / 2, 8); fim.writeUInt16LE(centrais.length / 2, 10);
  fim.writeUInt32LE(dir.length, 12); fim.writeUInt32LE(pos, 16);
  return Buffer.concat([...locais, dir, fim]);
}

test('Leitura do .xlsx: textos, datas, horas e números', () => {
  const buf = zip({
    'xl/workbook.xml': '<workbook><sheets><sheet name="Saldos &amp; Créditos" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/sharedStrings.xml': '<sst><si><t>Matricula</t></si><si><r><t>Sal</t></r><r><t>do</t></r></si></sst>',
    'xl/styles.xml': '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="dd/mm/yyyy hh:mm"/></numFmts>'
      + '<cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="20"/><xf numFmtId="164"/></cellXfs></styleSheet>',
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData>'
      + '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row>'
      + '<row r="3"><c r="A3"><v>10.5</v></c><c r="B3" s="1"><v>46327</v></c><c r="C3" s="2"><v>0.5</v></c><c r="D3" s="2"><v>10</v></c>'
      + '<c r="E3" s="3"><v>46371.385416666664</v></c><c r="F3" t="inlineStr"><is><t>A &amp; B</t></is></c><c r="G3" t="b"><v>1</v></c></row>'
      + '</sheetData></worksheet>',
  });
  assert.deepEqual(lerXlsx(buf), {
    'Saldos & Créditos': [['Matricula', '', 'Saldo'], [], ['10.5', '2026-11-01', '12:00', '10', '2026-12-15 09:15', 'A & B', 'TRUE']],
  });
  assert.throws(() => lerXlsx(Buffer.from('não é zip')), /não é um \.xlsx válido/);
});

async function pessoa(db) {
  const uid = (await db.query(`insert into usuarios (email, nome) values ($1, 'Pessoa Virada') returning id`, [EMAIL])).rows[0].id;
  await db.query(`insert into rh_funcionarios (usuario_id, matricula, ponto_id, admissao) values ($1, '009', 7001, '2025-01-27')`, [uid]);
  // Batidas em 27/10 (antes da virada) e em 03/11.
  let id = 9000;
  for (const [dia, entra, sai] of [['2026-10-27', '08:00', '12:00'], ['2026-11-03', '08:00', '13:00']]) {
    for (const [tipo, hora] of [['ENTRADA', entra], ['SAIDA', sai]]) {
      id += 1;
      await db.query(`insert into rh_batidas (id, pessoa_id, tipo, momento, data, hora, nota) values ($1, 7001, $2, $3, $4, $5, 'Via Leitor QR')`,
        [id, tipo, `${dia}T${hora}:00-03:00`, dia, hora]);
    }
  }
  return uid;
}
const ficha = async (db, uid) => (await db.query(
  `select f.*, f.admissao::text as admissao, f.banco_inicio::text as banco_inicio, f.readmitido_em::text as readmitido_em from rh_funcionarios f where usuario_id = $1`, [uid],
)).rows[0];

test('Importação e banco de horas: a virada vira o início do banco, os avulsos somam, o antes vira histórico e nada se duplica', async () => {
  await migrar({ silencioso: true });
  const db = await obterBanco();
  try {
    const uid = await pessoa(db);
    await db.query(`insert into rh_creditos (usuario_id, data, horas, tipo, motivo) values ($1, '2026-10-20', 2, 'AJUSTE', 'Ajuste de outubro')`, [uid]);
    await db.query(`insert into rh_creditos (usuario_id, data, horas, tipo, motivo, competencia) values ($1, '2026-11-05', 1, 'AJUSTE', 'Competência de outubro', '2026-10-01')`, [uid]);
    await db.query(`insert into rh_creditos (usuario_id, data, horas, tipo, motivo) values ($1, '2026-11-10', 0.5, 'AJUSTE', 'Ajuste de novembro')`, [uid]);
    // Sem virada nada muda: o banco começa na primeira batida e todos os lançamentos somam.
    let b = await dadosDoBanco(db, await ficha(db, uid), '2026-10-01', '2026-11-30');
    assert.equal(b.inicio_banco, '2026-10-27');
    assert.equal(b.virada, null);
    assert.deepEqual(b.creditos_lista.map((c) => c.motivo), ['Ajuste de outubro', 'Competência de outubro', 'Ajuste de novembro']);
    assert.deepEqual(b.historico_lista, []);

    const pacote = {
      versao: 1, tipo: 'virada-rh', virada: VIRADA, gerado_em: '2026-12-15T12:00:00Z',
      fontes: { Solicitacoes: { values: solicitacoes }, ferias: { values: [['ID']] }, Ferias_Aprovadas: { values: [['ID']] } },
      saldos, creditos, pessoas: [{ nome: 'Pessoa Virada', email: EMAIL, matricula: '009', origem: Array(64).fill('') }],
      calendario: { eventos: [
        { titulo: 'Carnaval', tipo: 'Carnaval', data: '2026-02-16', data_fim: '2026-02-18' },
        { titulo: 'Reunião Geral', tipo: 'Reunião', data: '2026-04-17', hora_inicio: '14:00', hora_fim: '15:00', descricao: 'Pauta' },
        { titulo: 'Feira', tipo: 'Tipo que não existe', data: '2026-05-01' },
      ] },
    };
    const previa = await importarViradaRh(db, pacote);
    assert.equal(previa.aplicado, false);
    const [a] = previa.aberturas;
    assert.deepEqual([a.usuario_id, a.abertura_min, a.credito_inicial_atual_min], [uid, 660, 0]);
    assert.deepEqual(a.antes_da_virada, { lancamentos: 2, minutos: 180, de_folgas_importadas: 0 });
    assert.deepEqual(previa.avulsos.map((c) => [c.usuario_id, c.nome, c.minutos]), [[uid, 'Pessoa Virada', 180], [uid, 'Pessoa Virada', -60]]);
    assert.deepEqual([previa.lancamentos_ja_existiam, previa.fechamentos_mensais], [0, 2]);
    assert.equal(previa.eventos.novos.length, 2);
    assert.ok(previa.pendencias.some((p) => p.matricula === '77' && /não está no sistema/.test(p.motivo)));
    assert.ok(previa.pendencias.some((p) => /Tipo que não existe/.test(p.motivo)));
    const texto = textoDaConferencia(previa);
    assert.match(texto, /Pessoa Virada \| 10h30 .* \| 4h00 \| 1h30 \| 2h00 \| 11h00 \| 0h00 \| 2 \(3h00\)/);
    assert.match(texto, /Pessoa Virada · 16\/10\/2026 · −1h00 · Ajuste administrativo · Engano nas anotações/);
    assert.match(texto, /Fechamentos mensais do banco que ficam só dentro do crédito inicial \(não entram como lançamento\): 2/);
    assert.match(texto, /15\/12\/2026 "Banco de horas trabalhadas de Outubro": 1 lançamento/);
    assert.match(texto, /Nada foi gravado\./);
    assert.equal((await db.query(`select count(*)::int as n from configuracoes where chave = 'rh_banco_virada'`)).rows[0].n, 0);
    assert.equal((await db.query('select count(*)::int as n from rh_creditos where origem_global is not null')).rows[0].n, 0);
    assert.equal((await db.query('select count(*)::int as n from rh_eventos where origem_legada is not null')).rows[0].n, 0);
    assert.equal((await db.query('select count(*)::int as n from rh_pedidos')).rows[0].n, 0);

    const feito = await importarViradaRh(db, pacote, { aplicar: true });
    assert.equal(feito.aplicado, true);
    assert.equal((await db.query(`select valor from configuracoes where chave = 'rh_banco_virada'`)).rows[0].valor, VIRADA);
    assert.equal((await ficha(db, uid)).credito_inicial_min, 660);
    assert.deepEqual((await db.query(`select origem_global, data::text as data, competencia::text as competencia, minutos, horas::float as horas, tipo, categoria
      from rh_creditos where origem_global is not null order by data`)).rows, [
      { origem_global: 'google-rh:Creditos:C4', data: '2026-10-09', competencia: '2026-10-01', minutos: 180, horas: 3, tipo: 'AJUSTE', categoria: 'Hora extra autorizada' },
      { origem_global: 'google-rh:Creditos:C5', data: '2026-10-16', competencia: '2026-10-01', minutos: -60, horas: -1, tipo: 'AJUSTE', categoria: 'Ajuste administrativo' },
    ]);
    const eventos = (await db.query('select titulo, data::text as data, data_fim::text as fim, hora_inicio from rh_eventos where origem_legada is not null order by data')).rows;
    assert.deepEqual(eventos, [{ titulo: 'Carnaval', data: '2026-02-16', fim: '2026-02-18', hora_inicio: null }, { titulo: 'Reunião Geral', data: '2026-04-17', fim: '2026-04-17', hora_inicio: '14:00:00' }]);
    // As folgas aprovadas entram como pedidos; a de 12/11 desconta no dia.
    const debitos = (await db.query(`select data::text as data, horas::float as horas from rh_creditos where tipo = 'FOLGA' order by data`)).rows;
    assert.deepEqual(debitos, [{ data: '2026-10-30', horas: -3 }, { data: '2026-11-12', horas: -4 }]);
    assert.ok((await db.query(`select 1 from auditoria where entidade = 'rh_funcionario' and entidade_id = $1 and motivo like 'Virada da planilha antiga%'`, [String(uid)])).rows.length);

    // O banco começa na virada, com o crédito inicial e os avulsos; o resto de antes fica como histórico, sem somar.
    b = await dadosDoBanco(db, await ficha(db, uid), '2026-10-01', '2026-11-30');
    assert.equal(b.inicio_banco, VIRADA);
    assert.equal(b.virada, VIRADA);
    assert.deepEqual(b.creditos_lista.map((c) => [c.data, c.tipo, Math.round(Number(c.horas) * 60), c.motivo]), [
      [VIRADA, 'INICIAL', 660, 'Banco acumulado na planilha antiga até 31/10/2026'],
      ['2026-10-09', 'AJUSTE', 180, 'Horas autorizadas pelo Wanderson'],
      ['2026-10-16', 'AJUSTE', -60, 'Engano nas anotações — Corrige o dia 15 (comprovante: https://exemplo.test/c5.pdf)'],
      ['2026-11-10', 'AJUSTE', 30, 'Ajuste de novembro'],
      ['2026-11-12', 'FOLGA', -240, 'Folga importada: Banco de horas'],
    ]);
    assert.equal(b.saldo_planilha_min, 780, 'crédito inicial + avulsos = saldo da planilha (10h30 + 4h00 da folga − 1h30 de depois)');
    assert.deepEqual(b.historico_lista.map((h) => [h.data, h.minutos, h.motivo]), [
      ['2026-10-20', 120, 'Ajuste de outubro'], ['2026-10-30', -180, 'Folga importada: Banco de horas'], ['2026-11-05', 60, 'Competência de outubro'],
    ]);
    const antes = b.dias.find((d) => d.data === '2026-10-27');
    assert.deepEqual([antes.conta, antes.saldo], [false, null], 'dia antes da virada não entra na apuração');
    assert.equal(b.dias.find((d) => d.data === '2026-11-03').conta, true);
    assert.equal(b.creditos, 660 + 180 - 60 + 30 - 240);
    // Num mês depois do início, os avulsos não se repetem na lista, mas continuam somando.
    const dez = await dadosDoBanco(db, await ficha(db, uid), '2026-12-01', '2026-12-10');
    assert.deepEqual(dez.creditos_lista, []);
    assert.equal(dez.creditos, 660 + 180 - 60 + 30 - 240);

    // Repetir o mesmo pacote não muda nada; um pacote novo da mesma planilha não duplica eventos nem pedidos.
    assert.equal((await importarViradaRh(db, pacote, { aplicar: true })).repetida, true);
    const outro = await importarViradaRh(db, { ...pacote, gerado_em: '2026-12-16T12:00:00Z' }, { aplicar: true });
    assert.deepEqual([outro.eventos.novos.length, outro.eventos.ja_existiam], [0, 2]);
    assert.equal(outro.aberturas[0].credito_inicial_atual_min, 660);
    assert.equal(outro.lancamentos_ja_existiam, 2);
    assert.deepEqual(outro.aberturas[0].antes_da_virada, { lancamentos: 3, minutos: 0, de_folgas_importadas: 1 });
    assert.equal((await db.query('select count(*)::int as n from rh_eventos where origem_legada is not null')).rows[0].n, 2);
    assert.equal((await db.query('select count(*)::int as n from rh_pedidos')).rows[0].n, 3);
    assert.equal((await db.query('select count(*)::int as n from rh_creditos where origem_global is not null')).rows[0].n, 2);
  } finally { await db.fechar(); }
});
