// Lê um .xlsx (zip de XMLs) sem biblioteca externa: devolve { nomeDaAba: [[célula, ...], ...] }.
// Datas viram AAAA-MM-DD (com HH:MM quando têm hora) e horas viram HH:MM; o resto fica como texto.
import { inflateRawSync } from 'node:zlib';

function arquivosDoZip(buf) {
  let fim = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i -= 1) if (buf.readUInt32LE(i) === 0x06054b50) { fim = i; break; }
  if (fim < 0) throw Error('O arquivo não é um .xlsx válido.');
  const total = buf.readUInt16LE(fim + 10);
  let p = buf.readUInt32LE(fim + 16);
  const arquivos = new Map();
  for (let n = 0; n < total; n += 1) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw Error('O .xlsx está corrompido.');
    const metodo = buf.readUInt16LE(p + 10);
    const comprimido = buf.readUInt32LE(p + 20);
    const tamNome = buf.readUInt16LE(p + 28);
    const tamExtra = buf.readUInt16LE(p + 30);
    const tamComentario = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const nome = buf.toString('utf8', p + 46, p + 46 + tamNome);
    const inicio = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const dados = buf.subarray(inicio, inicio + comprimido);
    arquivos.set(nome, () => {
      if (metodo === 0) return dados.toString('utf8');
      if (metodo === 8) return inflateRawSync(dados).toString('utf8');
      throw Error(`Compressão ${metodo} não suportada em ${nome}.`);
    });
    p += 46 + tamNome + tamExtra + tamComentario;
  }
  return arquivos;
}

const entidades = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#x([0-9a-f]+);/gi, (_, x) => String.fromCodePoint(parseInt(x, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&amp;/g, '&');
const textoDe = (xml) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => entidades(m[1])).join('');
const coluna = (ref) => ref.replace(/\d+/g, '').split('').reduce((s, c) => s * 26 + c.charCodeAt(0) - 64, 0) - 1;
const dataDoSerial = (n) => new Date(Math.round((Number(n) - 25569) * 86400000)).toISOString().slice(0, 10);
const horaDoSerial = (n) => { const m = Math.round((Number(n) % 1) * 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };

export function lerXlsx(buf) {
  const zip = arquivosDoZip(buf);
  const ler = (nome) => { const f = zip.get(nome); if (!f) throw Error(`Falta ${nome} no .xlsx.`); return f(); };
  const compartilhadas = zip.has('xl/sharedStrings.xml') ? [...ler('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textoDe(m[1])) : [];
  const estilos = zip.has('xl/styles.xml') ? ler('xl/styles.xml') : '';
  const formatos = Object.fromEntries([...estilos.matchAll(/<numFmt numFmtId="(\d+)" formatCode="([^"]*)"/g)].map((m) => [m[1], entidades(m[2])]));
  const xfs = (estilos.match(/<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/)?.[1] || '').match(/<xf [^>]*>/g) || [];
  const tipoDoEstilo = xfs.map((x) => {
    const id = x.match(/numFmtId="(\d+)"/)?.[1] || '0';
    const f = formatos[id] || '';
    if ((Number(id) >= 14 && Number(id) <= 17) || Number(id) === 22 || (/[dy]/i.test(f.replace(/\[[^\]]*\]|"[^"]*"/g, '')))) return 'data';
    if ((Number(id) >= 18 && Number(id) <= 21) || Number(id) === 45 || Number(id) === 46 || /h/i.test(f.replace(/\[[^\]]*\]|"[^"]*"/g, ''))) return 'hora';
    return '';
  });
  const rels = Object.fromEntries([...ler('xl/_rels/workbook.xml.rels').matchAll(/<Relationship [^>]*?Id="([^"]+)"[^>]*?Target="([^"]+)"/g)].map((m) => [m[1], m[2]]));
  const abas = {};
  for (const m of ler('xl/workbook.xml').matchAll(/<sheet [^>]*?name="([^"]+)"[^>]*?r:id="([^"]+)"/g)) {
    const alvo = rels[m[2]].replace(/^\/?xl\//, '');
    const xml = ler(`xl/${alvo}`);
    const linhas = [];
    for (const r of xml.matchAll(/<row [^>]*?r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g)) {
      const linha = [];
      for (const c of r[2].matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const at = c[1];
        const corpo = c[2] || '';
        const ref = at.match(/r="([A-Z]+\d+)"/)?.[1];
        if (!ref) continue;
        const t = at.match(/t="(\w+)"/)?.[1];
        const estilo = tipoDoEstilo[Number(at.match(/s="(\d+)"/)?.[1] || 0)];
        const v = corpo.match(/<v>([\s\S]*?)<\/v>/)?.[1];
        let valor = '';
        if (t === 's') valor = compartilhadas[Number(v)] ?? '';
        else if (t === 'inlineStr') valor = textoDe(corpo);
        else if (t === 'b') valor = v === '1' ? 'TRUE' : 'FALSE';
        else if (t === 'str' || t === 'e') valor = v != null ? entidades(v) : '';
        else if (v != null) {
          if (estilo === 'data' && Number(v) >= 1) valor = dataDoSerial(v) + (Number(v) % 1 ? ` ${horaDoSerial(v)}` : '');
          // Formato de hora num número de 1 ou mais (ex.: 10 horas digitadas numa célula de hora) perderia o
          // valor: fica o número.
          else if ((estilo === 'hora' || estilo === 'data') && Number(v) < 1) valor = horaDoSerial(v);
          else valor = v;
        }
        linha[coluna(ref)] = valor;
      }
      linhas[Number(r[1]) - 1] = Array.from(linha, (x) => x ?? '');
    }
    abas[entidades(m[1])] = Array.from(linhas, (x) => x ?? []);
  }
  return abas;
}
