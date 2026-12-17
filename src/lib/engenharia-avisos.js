// Avisos diários da Engenharia (horário comum das rotinas; 9h por padrão): tarefa que passou do fim sem estar feita e compra ligada
// à tarefa que não chega a tempo. Cada aviso vai uma vez (de novo só se a data mudar), para o responsável
// e o Gerente do projeto. Também mantém o calendário de feriados preenchido (ano atual e os dois seguintes).
import { obterBanco } from '../db/index.js';
import { hojeISO } from './http.js';
import { comLoteDeAvisos } from './avisos.js';
import { emitirPara } from './realtime.js';
import { feriadosEmDia } from './feriados.js';
import { avisoCompra, COMPRAS_DA_TAREFA_SQL } from './engenharia.js';

export async function avisosEngenharia(db = null) {
  const banco = db || await obterBanco();
  const hoje = hojeISO();
  const avisados = [];
  await banco.tx((q) => comLoteDeAvisos(q, 'Lembretes de Engenharia', async (avisar) => {
    await feriadosEmDia(q);
    const atrasadas = (await q.query(
      `select t.id, t.nome, t.fim::text as fim, t.responsavel_id, t.centro_id, c.nome as projeto, c.gerente_id
         from eng_tarefas t join centros_custo c on c.id = t.centro_id
        where c.ativo and not t.resumo and t.situacao <> 'FEITO' and t.fim < $1
          and (t.atraso_avisado_em is null or t.atraso_avisado_em <= t.fim)`, [hoje],
    )).rows;
    for (const t of atrasadas) {
      avisados.push(...await avisar([t.responsavel_id, t.gerente_id], {
        titulo: `Tarefa atrasada: ${t.nome}`, texto: `Projeto ${t.projeto}. O fim previsto era ${t.fim.split('-').reverse().join('/')}.`,
        link: `cronograma?id=${t.centro_id}&tarefa=${t.id}`,
      }));
      await q.query('update eng_tarefas set atraso_avisado_em = $2 where id = $1', [t.id, hoje]);
    }
    const compras = (await q.query(
      `${COMPRAS_DA_TAREFA_SQL} where tc.avisado_em is null`,
    )).rows;
    for (const x of compras) {
      const t = (await q.query(
        `select t.id, t.nome, t.inicio::text as inicio, t.responsavel_id, t.centro_id, c.gerente_id, c.ativo
           from eng_tarefas t join centros_custo c on c.id = t.centro_id where t.id = $1`, [x.tarefa_id],
      )).rows[0];
      if (!t?.ativo) continue;
      const aviso = avisoCompra(t, x, hoje);
      if (!aviso) continue;
      avisados.push(...await avisar([t.responsavel_id, t.gerente_id], { titulo: 'Compra pode atrasar uma tarefa', texto: aviso, link: `cronograma?id=${t.centro_id}&tarefa=${t.id}` }));
      await q.query('update eng_tarefa_compras set avisado_em = $3 where tarefa_id = $1 and item_id = $2', [x.tarefa_id, x.item_id, hoje]);
    }
  }));
  new Set(avisados).forEach((u) => emitirPara(u, 'notificacao', {}));
  return avisados.length;
}
