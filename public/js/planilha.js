// Leitura de planilhas no navegador: CSV (separado por ; , ou tab) e Excel .xlsx.
// Devolve a primeira aba como uma lista de linhas, cada linha uma lista de textos.
// O .xlsx é um zip com XML dentro: lido aqui mesmo, sem biblioteca externa.

export async function lerPlanilha(arquivo) {
  const nome = arquivo.name.toLowerCase();
  if (nome.endsWith('.xlsx') || nome.endsWith('.xlsm')) return lerXlsx(await arquivo.arrayBuffer());
  if (nome.endsWith('.xls')) throw new Error('Arquivo .xls (Excel antigo) não é aceito. No Excel, use "Salvar como" .xlsx ou .csv.');
  return lerCsv(textoDoArquivo(await arquivo.arrayBuffer()));
}

// CSV do Excel no Brasil costuma vir em Windows-1252; se o UTF-8 falhar, tenta esse.
function textoDoArquivo(buf) {
  const utf8 = new TextDecoder('utf-8').decode(buf);
  const texto = utf8.includes('�') ? new TextDecoder('windows-1252').decode(buf) : utf8;
  return texto.replace(/^﻿/, '');
}

export function lerCsv(texto) {
  const primeiras = texto.split(/\r?\n/).slice(0, 20).join('\n');
  const conta = (c) => primeiras.split(c).length;
  const sep = [';', '\t', ','].sort((a, b) => conta(b) - conta(a))[0];
  const linhas = [];
  let linha = [];
  let campo = '';
  let aspas = false;
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i];
    if (aspas) {
      if (ch === '"' && texto[i + 1] === '"') { campo += '"'; i++; } else if (ch === '"') aspas = false; else campo += ch;
    } else if (ch === '"') aspas = true;
    else if (ch === sep) { linha.push(campo); campo = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && texto[i + 1] === '\n') i++;
      linha.push(campo); linhas.push(linha); linha = []; campo = '';
    } else campo += ch;
  }
  if (campo || linha.length) { linha.push(campo); linhas.push(linha); }
  return linhas;
}

// ---------- .xlsx ----------
async function lerXlsx(buf) {
  const arquivos = await abrirZip(buf);
  const xml = async (caminho) => {
    const bytes = arquivos.get(caminho);
    return bytes ? new DOMParser().parseFromString(new TextDecoder('utf-8').decode(await bytes()), 'application/xml') : null;
  };
  // Primeira aba do livro.
  const livro = await xml('xl/workbook.xml');
  if (!livro) throw new Error('Não foi possível ler o arquivo Excel.');
  const aba = livro.getElementsByTagNameNS('*', 'sheet')[0];
  const rid = aba?.getAttribute('r:id') || aba?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
  const rels = await xml('xl/_rels/workbook.xml.rels');
  let alvo = 'worksheets/sheet1.xml';
  for (const r of rels ? [...rels.getElementsByTagNameNS('*', 'Relationship')] : []) {
    if (r.getAttribute('Id') === rid) alvo = r.getAttribute('Target');
  }
  const caminhoAba = alvo.startsWith('/') ? alvo.slice(1) : `xl/${alvo.replace(/^\.\//, '')}`;
  const textos = [];
  const comp = await xml('xl/sharedStrings.xml');
  for (const si of comp ? [...comp.getElementsByTagNameNS('*', 'si')] : []) {
    textos.push([...si.getElementsByTagNameNS('*', 't')].map((t) => t.textContent).join(''));
  }
  const folha = await xml(caminhoAba);
  if (!folha) throw new Error('Não foi possível ler a primeira aba do Excel.');
  const linhas = [];
  for (const row of folha.getElementsByTagNameNS('*', 'row')) {
    const n = Number(row.getAttribute('r')) - 1;
    const linha = [];
    let col = 0;
    for (const c of row.getElementsByTagNameNS('*', 'c')) {
      const ref = c.getAttribute('r');
      if (ref) col = colunaDe(ref);
      const tipo = c.getAttribute('t');
      const v = c.getElementsByTagNameNS('*', 'v')[0]?.textContent ?? '';
      let valor = v;
      if (tipo === 's') valor = textos[Number(v)] ?? '';
      else if (tipo === 'inlineStr') valor = [...c.getElementsByTagNameNS('*', 't')].map((t) => t.textContent).join('');
      else if (tipo === 'b') valor = v === '1' ? 'VERDADEIRO' : 'FALSO';
      linha[col] = valor;
      col += 1;
    }
    linhas[n >= 0 ? n : linhas.length] = [...linha].map((x) => x ?? '');
  }
  return [...linhas].map((l) => l || []);
}

const colunaDe = (ref) => {
  const letras = ref.match(/^[A-Z]+/)[0];
  let n = 0;
  for (const ch of letras) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

// Zip: lê o diretório central e devolve { caminho -> função que descompacta }.
async function abrirZip(buf) {
  const dv = new DataView(buf);
  let fim = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { fim = i; break; }
  }
  if (fim < 0) throw new Error('O arquivo não parece ser um Excel .xlsx válido.');
  const total = dv.getUint16(fim + 10, true);
  let p = dv.getUint32(fim + 16, true);
  const mapa = new Map();
  const dec = new TextDecoder('utf-8');
  for (let k = 0; k < total; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const metodo = dv.getUint16(p + 10, true);
    const tamanho = dv.getUint32(p + 20, true);
    const nomeLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const comentLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const nome = dec.decode(new Uint8Array(buf, p + 46, nomeLen));
    mapa.set(nome, async () => {
      const ini = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
      const dados = new Uint8Array(buf, ini, tamanho);
      if (metodo === 0) return dados;
      if (metodo !== 8) throw new Error('Compactação do Excel não suportada.');
      const fluxo = new Blob([dados]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return new Uint8Array(await new Response(fluxo).arrayBuffer());
    });
    p += 46 + nomeLen + extraLen + comentLen;
  }
  return mapa;
}
