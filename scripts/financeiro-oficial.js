// Prévia por padrão: executa a importação em transação e desfaz tudo ao final.
// Executar em manutenção, após backup completo e configuração das contas bancárias.
import { obterBanco } from '../src/db/index.js';
import { ativarPreservando } from '../src/lib/fin-virada.js';

const args = process.argv.slice(2);
const inicio = args.find((a) => a.startsWith('--inicio='))?.slice(9);
const aplicar = args.includes('--aplicar');
const manterLancamentos = args.includes('--manter-lancamentos');
const db = await obterBanco();
const previa = new Error('PREVIA');
let resultado;
try {
  if (args.some((a) => !a.startsWith('--inicio=') && !['--aplicar', '--manter-lancamentos'].includes(a))) throw new Error('Argumento desconhecido. Use --inicio=AAAA-MM-DD [--aplicar] [--manter-lancamentos].');
  await db.tx(async (q) => {
    resultado = await ativarPreservando(q, inicio, { manterLancamentos });
    if (!aplicar) throw previa;
  });
  console.log('Financeiro oficial ativado. Fontes preservadas:', JSON.stringify(resultado, null, 2));
} catch (e) {
  if (e === previa) console.log('PRÉVIA: transação desfeita, nenhum lançamento foi confirmado.', JSON.stringify(resultado, null, 2));
  else { console.error(e.message); process.exitCode = 1; }
} finally { await db.fechar(); }
