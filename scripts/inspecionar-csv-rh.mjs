import { readFile } from 'node:fs/promises';
export function lerCsv(texto) {
  const linhas = []; let linha = [], valor = '', aspas = false;
  const s = texto.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"') {
      if (aspas && s[i + 1] === '"') { valor += '"'; i++; }
      else if (aspas || !valor) aspas = !aspas;
      else throw new Error('Aspas em posição inválida no CSV.');
    } else if (c === ',' && !aspas) { linha.push(valor); valor = ''; }
    else if ((c === '\r' || c === '\n') && !aspas) {
      if (c === '\r' && s[i + 1] === '\n') i++;
      linha.push(valor); if (linha.some((x) => x.trim())) linhas.push(linha);
      linha = []; valor = '';
    } else valor += c;
  }
  if (aspas) throw new Error('Campo entre aspas não foi fechado.');
  linha.push(valor); if (linha.some((x) => x.trim())) linhas.push(linha);
  if (!linhas.length) throw new Error('CSV vazio.');
  const [cabecalho, ...registros] = linhas;
  if (registros.some((r) => r.length !== cabecalho.length)) throw new Error('Há linhas com quantidade de colunas diferente do cabeçalho.');
  return { cabecalho, registros };
}
if (process.argv[1]?.endsWith('inspecionar-csv-rh.mjs')) {
  for (const arquivo of process.argv.slice(2)) {
    const { cabecalho, registros } = lerCsv(await readFile(arquivo, 'utf8'));
    console.log(JSON.stringify({ arquivo, registros: registros.length, colunas: cabecalho.map((nome, indice) => ({ indice, nome, preenchidos: registros.filter((r) => r[indice].trim()).length })) }, null, 2));
  }
}
