// Monta o pacote privado da virada do RH (docs/rh.md "Virada da planilha antiga") a partir da planilha antiga
// baixada do Google em .xlsx. Roda neste computador e não acessa o servidor.
// Uso: node scripts/montar-pacote-virada-rh.mjs "C:\Users\...\Solicitação de Folga - 2026.xlsx" [--virada=AAAA-MM-DD]
// Gera data/importacao-rh/pacote-rh-virada.json (fora do Git) e mostra a prévia dos saldos de abertura.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { lerXlsx } from './ler-xlsx.mjs';
import { prepararViradaRh, textoDaConferencia } from '../src/db/importar-rh-virada.js';

// Primeiro dia que o sistema calcula pelas batidas (decisão de 15/12/2026: planilha até novembro, que o RH fechou em 15/12).
const VIRADA = process.argv.find((a) => a.startsWith('--virada='))?.slice(9) || '2026-12-01';
const SAIDA = 'data/importacao-rh/pacote-rh-virada.json';
try {
  const arquivo = process.argv.slice(2).find((a) => !a.startsWith('--'));
  if (!arquivo) throw Error('Informe o caminho da planilha .xlsx.');
  const abas = lerXlsx(await readFile(arquivo));
  for (const aba of ['Saldos', 'Creditos', 'Solicitacoes', 'ferias', 'Ferias_Aprovadas']) if (!abas[aba]) throw Error(`A planilha não tem a aba ${aba}.`);
  // Números inteiros vêm como "10.0" no .xlsx; a carga de 09/12 usava "10" (matrícula, quantidade de dias).
  const limpar = (linhas) => linhas.filter((l) => l.some((v) => String(v).trim() !== '')).map((l) => l.map((v) => (/^-?\d+\.0+$/.test(v) ? v.replace(/\.0+$/, '') : v)));
  const pessoas = JSON.parse(await readFile('data/importacao-rh/funcionarios-preparados.json', 'utf8')).funcionarios;
  const calendario = JSON.parse(await readFile('deploy/importacao/calendario-innomaker.json', 'utf8'));
  const pacote = {
    versao: 1, tipo: 'virada-rh', virada: VIRADA, gerado_em: new Date().toISOString(),
    fontes: Object.fromEntries(['Solicitacoes', 'ferias', 'Ferias_Aprovadas'].map((aba) => [aba, { values: limpar(abas[aba]) }])),
    saldos: limpar(abas.Saldos), creditos: limpar(abas.Creditos), pessoas, calendario,
  };
  await mkdir('data/importacao-rh', { recursive: true });
  await writeFile(SAIDA, JSON.stringify(pacote), { mode: 0o600 });
  const plano = prepararViradaRh({ virada: VIRADA, saldos: pacote.saldos, creditos: pacote.creditos, solicitacoes: pacote.fontes.Solicitacoes.values });
  console.log(textoDaConferencia({ virada: VIRADA, ...plano }));
  console.log(`\nPrévia feita só com a planilha. O servidor confere de novo com os dados do sistema antes de gravar.\nPacote: ${SAIDA}`);
} catch (e) { console.error(`[RH] ${e.message}`); process.exitCode = 1; }
