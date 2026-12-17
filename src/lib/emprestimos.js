import { obterBanco } from '../db/index.js';
import { comLoteDeAvisos, idsComArea } from './avisos.js';
import { emitirPara } from './realtime.js';

// LAVA: avisa 30 minutos antes e uma vez por dia de atraso em Brasília.
// O marcador e o aviso são gravados juntos para não repetir após reiniciar.
export async function enviarAvisosEmprestimos({ incluirAtrasados = true } = {}) {
  const db = await obterBanco();
  const avisados = new Set();
  await db.tx((q) => comLoteDeAvisos(q, 'Lembretes de empréstimos LAVA', async (avisar) => {
    const lista = (await q.query(`select *, prazo_em < now() as atrasado,
      (now() at time zone 'America/Sao_Paulo')::date as hoje
      from emprestimos_lava where devolvido_em is null and prazo_em <= now() + interval '30 minutes'
        and (prazo_em >= now() or $1)
      order by id for update`, [incluirAtrasados])).rows;
    const responsaveis = lista.some((e) => e.atrasado) ? [...await idsComArea(q, 'estoque'), ...await idsComArea(q, 'adm')] : [];
    for (const em of lista) {
      const hoje = String(em.hoje).slice(0, 10);
      if (em.atrasado ? String(em.atraso_ultimo_aviso || '').slice(0, 10) === hoje : em.aviso_prazo_enviado) continue;
      const ids = await avisar([em.usuario_id, ...(em.atrasado ? responsaveis : [])], {
        titulo: `${em.codigo}: ${em.atrasado ? 'devolução atrasada' : 'prazo de devolução próximo'}`,
        texto: 'Consulte os equipamentos em sua posse e registre a devolução no sistema.', link: `emprestimos-lava?aba=meus&id=${em.id}`,
      });
      ids.forEach((i) => avisados.add(i));
      await q.query(`update emprestimos_lava set aviso_prazo_enviado = true,
        atraso_ultimo_aviso = case when $2 then (now() at time zone 'America/Sao_Paulo')::date else atraso_ultimo_aviso end where id = $1`, [em.id, em.atrasado]);
    }
  }));
  avisados.forEach((u) => emitirPara(u, 'notificacao', {}));
}
