// Prévia por padrão: executa a importação em transação e desfaz tudo ao final.
// Executar em manutenção, após backup completo e configuração das contas bancárias.
import { obterBanco } from '../src/db/index.js';
import { ativarPreservando, inicioDoHistorico } from '../src/lib/fin-virada.js';

const args = process.argv.slice(2);
let inicio = args.find((a) => a.startsWith('--inicio='))?.slice(9);
const todoHistorico = args.includes('--todo-historico');
const aplicar = args.includes('--aplicar');
const manterLancamentos = args.includes('--manter-lancamentos');
const db = await obterBanco();
const previa = new Error('PREVIA');
let resultado;
try {
  if (args.some((a) => !a.startsWith('--inicio=') && !['--todo-historico', '--aplicar', '--manter-lancamentos'].includes(a))) throw new Error('Argumento desconhecido. Use --todo-historico ou --inicio=AAAA-MM-DD [--aplicar] [--manter-lancamentos].');
  if (todoHistorico && inicio) throw new Error('Escolha --todo-historico ou --inicio, sem combinar os dois.');
  await db.tx(async (q) => {
    if (todoHistorico) {
      await q.query('lock table compras, pagamentos, reembolsos, reembolso_despesas in share row exclusive mode');
      inicio = await inicioDoHistorico(q);
    }
    resultado = await ativarPreservando(q, inicio, { manterLancamentos });
    if (!aplicar) throw previa;
  });
  console.log('Financeiro oficial ativado. Fontes preservadas:', JSON.stringify(resultado, null, 2));
} catch (e) {
  if (e === previa) console.log('PRÉVIA: transação desfeita, nenhum lançamento foi confirmado.', JSON.stringify(resultado, null, 2));
  else { console.error(e.message); process.exitCode = 1; }
} finally { await db.fechar(); }
