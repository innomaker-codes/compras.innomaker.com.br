// Prepara a carga do inventário antigo a partir do texto copiado da planilha.
// Uso: node scripts/preparar-inventario.mjs "deploy/Banco de dados.txt"
// Gera data/importacao-inventario/inventario.json (fora do Git: tem nomes de responsáveis).
// Não conecta em banco nenhum.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { lerTSV, blocosInventario, montarInventario } from './lib/inventario-txt.mjs';

const arquivo = process.argv[2] || 'deploy/Banco de dados.txt';
const bruto = fs.readFileSync(arquivo);
const { itens, apontamentos, fora } = montarInventario(blocosInventario(lerTSV(bruto.toString('utf8'))));

// Número de série que aparece em dois itens: o segundo fica sem série e é apontado.
const vistas = new Map();
for (const it of itens) {
  it.series = it.series.filter((s) => {
    const k = s.toLowerCase();
    if (!vistas.has(k)) { vistas.set(k, it.codigo_antigo); return true; }
    apontamentos.push({ codigo: it.codigo_antigo, motivo: `Número de série "${s}" também está em ${vistas.get(k)}: entrou sem série.` });
    return false;
  });
}

const pacote = {
  sha256: crypto.createHash('sha256').update(bruto).digest('hex'),
  arquivo: path.basename(arquivo),
  gerado_em: new Date().toISOString(),
  itens,
  apontamentos,
  fora,
};
const saida = 'data/importacao-inventario/inventario.json';
fs.mkdirSync(path.dirname(saida), { recursive: true });
fs.writeFileSync(saida, JSON.stringify(pacote, null, 1));
const linhas = itens.reduce((n, i) => n + (i.manutencao ? i.quantidade : 1), 0);
console.log(`Inventário preparado em ${saida}`);
console.log(`${itens.length} itens (${linhas} linhas no estoque), ${apontamentos.length} apontamentos para conferir, ${fora.excluidos} excluídos fora da carga.`);
