// Regras do estoque usadas pela inspeção (compra) e pela chegada avulsa.
// Item passível de manutenção vira uma linha por unidade, com ID e série próprios;
// sem manutenção, uma linha só com a quantidade. O saldo é sempre a soma das movimentações.
import { erro, texto } from './http.js';
import { proximo, codigoCurto, pad } from './codigos.js';

// Inventário (decidido em 09/12/2026): todos veem o que há, onde está e para qual projeto vai. O valor
// e as alterações ficam com Estoque e Suprimentos (e o ADM). O valor unitário é o único valor do item.
export const AREAS_GEREM_ESTOQUE = ['estoque', 'suprimentos'];
export const semValor = ({ unitario: _u, unitario_custo: _c, ...resto }) => ({
  ...resto, ...(resto.movimentos ? { movimentos: resto.movimentos.map(semValor) } : {}),
});

export const CLASSIFICACOES = {
  ATI: 'Ativo / Bem Permanente',
  TEC: 'Componente / Equipamento Técnico',
  CON: 'Consumível / Uso e Consumo',
};

// Disponível para retirada/baixa: movimentos físicos menos itens em posse e
// devoluções com problema ainda não liberadas. Empréstimos não geram custo.
export const SALDO_TOTAL_SQL = `(select coalesce(sum(case when mv.tipo = 'BAIXA' then -mv.quantidade else mv.quantidade end), 0)
                             from estoque_movimentos mv where mv.item_id = e.id)`;
export const SALDO_SQL = `(${SALDO_TOTAL_SQL}
  - (select coalesce(sum(li.quantidade - li.devolvida), 0) from emprestimo_lava_itens li where li.estoque_id = e.id)
  - (select coalesce(sum(lm.quantidade), 0) from emprestimo_lava_manutencoes lm where lm.estoque_id = e.id and lm.concluida_em is null))`;

export async function saldoItem(q, itemId) {
  const r = await q.query(
    `select ${SALDO_SQL} as saldo from estoque_itens e where e.id = $1`, [itemId],
  );
  return Number(r.rows[0].saldo);
}

// Define se as unidades viram linhas próprias: TEC sempre, CON nunca, ATI conforme informado.
export function manutencaoDe(prefixo, informado) {
  if (prefixo === 'TEC') return true;
  if (prefixo === 'CON') return false;
  return Boolean(informado);
}

export function lerSeries(lista, quantidade) {
  const series = Array.isArray(lista) ? lista : [];
  const out = [];
  for (let i = 0; i < quantidade; i++) out.push(texto(series[i], `Série da unidade ${i + 1}`, { max: 80 }));
  const preenchidas = out.filter(Boolean).map((s) => s.toLowerCase());
  const repetida = preenchidas.find((s, i) => preenchidas.indexOf(s) !== i);
  if (repetida) throw erro(400, `O número de série "${repetida}" foi informado duas vezes.`);
  return out;
}

export async function criarItensEstoque(q, d) {
  const manutencao = manutencaoDe(d.prefixo, d.manutencao);
  if (manutencao && !Number.isInteger(d.quantidade)) throw erro(400, 'Item com manutenção entra por unidade: a quantidade deve ser inteira.');
  if (manutencao && d.quantidade > 200) throw erro(400, 'No máximo 200 unidades por entrada de item com manutenção.');
  const series = manutencao ? lerSeries(d.series, d.quantidade) : [];
  for (const s of series.filter(Boolean)) {
    const dup = (await q.query('select codigo from estoque_itens where lower(serie) = lower($1)', [s])).rows[0];
    if (dup) throw erro(409, `O número de série "${s}" já pertence ao item ${dup.codigo}. Uma série nunca se repete.`);
  }
  const curto = codigoCurto(d.nome);
  const linhas = manutencao ? series.map((serie) => ({ quantidade: 1, serie })) : [{ quantidade: d.quantidade, serie: '' }];
  const criados = [];
  for (const l of linhas) {
    const seq = await proximo(q, `est:${d.prefixo}:${curto}`);
    const codigo = `${d.prefixo}-${curto}-${pad(seq, 4)}`;
    const item = (await q.query(
      `insert into estoque_itens (codigo, prefixo, curto, seq, nome, descricao, categoria, unidade, manutencao, serie, local_id,
         centro_id, centro_origem_id, inspecao_id, unitario, origem, observacoes, criado_por, referencia, responsavel, manual)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21) returning *`,
      [codigo, d.prefixo, curto, seq, d.nome, d.descricao || '', d.categoria || '', d.unidade || 'un', manutencao, l.serie,
        d.local_id, d.centro_id || null, d.centro_origem_id || null, d.inspecao_id || null, d.unitario || 0, d.origem,
        d.observacoes || '', d.usuarioId, d.referencia || '', d.responsavel || '', d.manual || ''],
    )).rows[0];
    await q.query(
      `insert into estoque_movimentos (item_id, tipo, quantidade, data, observacao, usuario_id) values ($1, 'ENTRADA', $2, $3, $4, $5)`,
      [item.id, l.quantidade, d.data, d.observacaoMovimento || (d.origem === 'COMPRA' ? 'Entrada após inspeção' : 'Chegada avulsa'), d.usuarioId],
    );
    criados.push(item);
  }
  return { criados, semSerie: manutencao ? series.filter((s) => !s).length : 0 };
}
