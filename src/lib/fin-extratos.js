// Leitura estrita, sem efeitos colaterais. A prévia e a importação usam o mesmo
// leitor; um arquivo com linha inválida nunca é importado parcialmente.
import crypto from 'node:crypto';
import { dataISO, decimal, erro } from './http.js';
import { cent, reais } from './financeiro.js';

export const normalizar = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

function csv(t, separador) {
  const linhas = [], primeira = t.split(/\r?\n/)[0];
  const sep = separador && separador !== 'auto' ? separador === 'tab' ? '\t' : separador
    : [';', '\t', ',', '|'].sort((a, b) => primeira.split(b).length - primeira.split(a).length)[0];
  let campo = '', linha = [], aspas = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === '"') {
      if (aspas && t[i + 1] === '"') { campo += '"'; i++; } else aspas = !aspas;
    } else if (!aspas && c === sep) { linha.push(campo); campo = ''; }
    else if (!aspas && (c === '\n' || c === '\r')) {
      if (c === '\r' && t[i + 1] === '\n') i++;
      linha.push(campo); linhas.push(linha); campo = ''; linha = [];
    } else campo += c;
  }
  if (aspas) throw erro(400, 'CSV com aspas não fechadas. Confira o arquivo.');
  if (campo || linha.length) { linha.push(campo); linhas.push(linha); }
  return linhas.filter((l) => l.some((c) => c.trim()));
}

function dataArquivo(v, formato = 'auto') {
  const s = String(v).trim();
  if (/^\d{8}/.test(s) && !s.includes('-')) return dataISO(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`, 'Data');
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return dataISO(s, 'Data');
  const partes = /^(\d{2})[/.\-](\d{2})[/.\-](\d{4})$/.exec(s);
  if (!partes) throw erro(400, `Data inválida: ${s}. Use DD/MM/AAAA ou AAAA-MM-DD.`);
  const [, a, b, ano] = partes;
  return dataISO(`${ano}-${formato === 'MM/DD/AAAA' ? a : b}-${formato === 'MM/DD/AAAA' ? b : a}`, 'Data');
}

export function lerExtrato({ nome, conteudo }, modelo = {}) {
  const buf = Buffer.from(String(conteudo || ''), 'base64');
  if (!buf.length) throw erro(400, 'Escolha um arquivo de extrato.');
  if (buf.length > 2 * 1024 * 1024) throw erro(413, 'O extrato deve ter até 2 MB.');
  let t = buf.toString('utf8');
  if (t.includes('\uFFFD')) t = new TextDecoder('windows-1252').decode(buf);
  t = t.replace(/^\uFEFF/, '');
  const formato = /\.ofx$/i.test(nome || '') || /<OFX>/i.test(t) ? 'OFX' : 'CSV';
  let itens = [], conta_arquivo = '', saldo_final = null, saldo_data = null;
  if (formato === 'OFX') {
    const tag = (bloco, n) => new RegExp(`<${n}>([^<\\r\\n]+)`, 'i').exec(bloco)?.[1]?.trim() || '';
    if ((t.match(/<BANKTRANLIST>/gi) || []).length > 1 || (t.match(/<CCSTMTRS>/gi) || []).length > 1) throw erro(400, 'Importe uma conta por arquivo OFX.');
    const moeda = tag(t, 'CURDEF');
    if (moeda && moeda !== 'BRL') throw erro(400, 'Este módulo usa reais. Envie um extrato em BRL.');
    conta_arquivo = tag(t, 'ACCTID');
    const blocos = [...t.matchAll(/<STMTTRN>([\s\S]*?)(?:<\/STMTTRN>|(?=<STMTTRN>|<\/BANKTRANLIST>))/gi)];
    itens = blocos.map(([, bloco], i) => {
      try {
        return { data: dataArquivo(tag(bloco, 'DTPOSTED')), valor: reais(cent(decimal(tag(bloco, 'TRNAMT'), 'Valor', { min: -999999999 }))),
          descricao: tag(bloco, 'MEMO') || tag(bloco, 'NAME'), documento: tag(bloco, 'CHECKNUM'), fitid: tag(bloco, 'FITID') || null };
      } catch (e) { throw erro(400, `Transação ${i + 1}: ${e.message}`); }
    });
    const saldo = /<LEDGERBAL>([\s\S]*?)(?:<\/LEDGERBAL>|$)/i.exec(t)?.[1];
    if (saldo && tag(saldo, 'BALAMT')) {
      saldo_final = decimal(tag(saldo, 'BALAMT'), 'Saldo do banco', { min: -999999999 });
      saldo_data = dataArquivo(tag(saldo, 'DTASOF'));
    }
  } else {
    const linhas = csv(t.split(/\r?\n/).slice(modelo.pular_linhas || 0).join('\n'), modelo.separador);
    const cab = modelo.cabecalho === false ? null : linhas.shift()?.map(normalizar);
    const col = (linha, chave, padrao) => {
      const nomeCol = modelo[chave] ?? padrao;
      if (!nomeCol) return '';
      const indice = /^\d+$/.test(nomeCol) ? Number(nomeCol) - 1 : cab?.indexOf(normalizar(nomeCol));
      return indice == null || indice < 0 ? '' : String(linha[indice] ?? '').trim();
    };
    itens = linhas.map((linha, i) => {
      try {
        const data = dataArquivo(col(linha, 'col_data', 'Data'), modelo.formato_data);
        const valorOriginal = col(linha, 'col_valor', 'Valor');
        let valor;
        if (modelo.col_credito || modelo.col_debito) {
          const credito = cent(decimal(col(linha, 'col_credito') || '0', 'Crédito'));
          const debito = cent(decimal(col(linha, 'col_debito') || '0', 'Débito'));
          if (credito && debito) throw erro(400, 'Crédito e débito preenchidos na mesma linha.');
          valor = credito - debito;
        } else valor = cent(decimal(valorOriginal, 'Valor', { min: -999999999 }));
        const sinal = normalizar(col(linha, 'col_sinal'));
        if (sinal && !['d', 'c', 'debito', 'credito'].includes(sinal)) throw erro(400, 'Sinal deve ser D ou C.');
        if (sinal) valor = Math.abs(valor) * (['d', 'debito'].includes(sinal) ? -1 : 1);
        if (modelo.inverter_sinal) valor *= -1;
        const saldo = col(linha, 'col_saldo', 'Saldo');
        if (saldo) { saldo_final = decimal(saldo, 'Saldo', { min: -999999999 }); saldo_data = data; }
        return { data, valor: reais(valor), descricao: col(linha, 'col_descricao', 'Descrição'), documento: col(linha, 'col_documento', 'Documento'), fitid: col(linha, 'col_id') || null };
      } catch (e) { throw erro(400, `Linha ${i + 2 + (modelo.pular_linhas || 0)}: ${e.message}`); }
    });
  }
  itens = itens.filter((it) => cent(it.valor) !== 0);
  if (!itens.length) throw erro(400, 'O arquivo não contém transações válidas com valor diferente de zero.');
  if (itens.length > 5000) throw erro(400, 'Importe até 5.000 transações por arquivo.');
  const ocorrencias = new Map();
  for (const it of itens) {
    it.descricao = it.descricao.slice(0, 1000); it.documento = it.documento.slice(0, 200);
    const hash = crypto.createHash('sha256').update(`${it.data}|${it.valor}|${normalizar(it.descricao)}|${it.documento}`).digest('hex');
    const n = (ocorrencias.get(hash) || 0) + 1;
    ocorrencias.set(hash, n);
    it.chave_dup = it.fitid ? `id:${it.fitid}` : `hash:${hash}:${n}`;
  }
  const datas = itens.map((it) => it.data).sort();
  return { formato, conta_arquivo, saldo_final, saldo_data, periodo_de: datas[0], periodo_ate: datas.at(-1), itens };
}
