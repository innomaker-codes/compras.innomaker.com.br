// Teto de gastos por projeto. Não bloqueia compra nenhuma: quando o realizado passa do teto,
// Gerente, Diretor e ADM recebem um alerta. Conferido ao fim de toda gravação (mutacao.js), assim
// vale para qualquer caminho que lance gasto: compra, reembolso, estoque, devolução, cancelamento.
import { CUSTOS_SQL } from './regras.js';
import { notificar, idsComArea } from './avisos.js';

const fmt = (v) => `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Realizado de cada projeto que tem teto.
export async function tetosComRealizado(q, centroIds = null) {
  return (await q.query(`
    with custos as (${CUSTOS_SQL})
    select t.centro_id, t.valor, t.avisado, t.versao, c.nome, c.gerente_id, c.diretor_id,
           (select coalesce(sum(valor), 0) from custos where custos.centro_id = t.centro_id) as realizado
      from tetos_gastos t join centros_custo c on c.id = t.centro_id
     where $1::int[] is null or t.centro_id = any($1::int[])`, [centroIds])).rows;
}

// Resumo do teto para as telas (null = projeto sem teto).
export const resumoTeto = (t) => (t ? {
  valor: Number(t.valor), realizado: Number(t.realizado),
  passou: Number(t.realizado) > Number(t.valor) + 0.009, acima: Math.max(0, Number(t.realizado) - Number(t.valor)), versao: t.versao,
} : null);

// Marca e avisa quem passou do teto agora. Devolve quem foi avisado (para o aviso em tempo real).
export async function conferirTetos(q) {
  const avisados = [];
  const tetos = await tetosComRealizado(q);
  if (!tetos.length) return avisados;
  let adms = null;
  for (const t of tetos) {
    const passou = Number(t.realizado) > Number(t.valor) + 0.009;
    if (passou === t.avisado) continue;
    await q.query('update tetos_gastos set avisado = $2 where centro_id = $1', [t.centro_id, passou]);
    if (!passou) continue;
    adms ??= await idsComArea(q, 'adm');
    avisados.push(...await notificar(q, [t.gerente_id, t.diretor_id, ...adms], {
      titulo: `${t.nome}: gastos passaram do teto`,
      texto: `Realizado ${fmt(t.realizado)} para um teto de ${fmt(t.valor)} (${fmt(Number(t.realizado) - Number(t.valor))} acima). O sistema não bloqueia novas compras: este é só um alerta.`,
      link: `dashboard?id=${t.centro_id}`,
    }));
  }
  return avisados;
}
