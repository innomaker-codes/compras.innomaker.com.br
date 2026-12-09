// Financeiro › HH dos projetos: fecha o mês das horas aprovadas (um lançamento por projeto no razão) e
// reabre (estorna) quando precisa. Regras em src/lib/engenharia-hh.js. Gravar segue o perfil (guardaFin).
import { Router } from 'express';
import { mutacao } from '../lib/mutacao.js';
import { obterBanco } from '../db/index.js';
import { id, motivo, dataISO, hojeISO } from '../lib/http.js';
import { guardaFin } from '../lib/fin-base.js';
import { previaMes, fecharMes, estornarFechamento, mesValido } from '../lib/engenharia-hh.js';

export const rotasFinHH = Router();
guardaFin(rotasFinHH);

rotasFinHH.get('/fin/hh', async (req, res) => {
  const db = await obterBanco();
  const mes = /^\d{4}-\d{2}$/.test(String(req.query.mes || '')) ? req.query.mes : hojeISO().slice(0, 7);
  const previa = await previaMes(db, mes);
  const fechamentos = (await db.query(
    `select f.id, to_char(f.mes, 'YYYY-MM') as mes, f.centro_id, c.nome as projeto, c.codigo as projeto_codigo, f.horas, f.valor,
            f.detalhe, f.estado, f.criado_em, u.nome as criado_por_nome, f.estornado_em, e.nome as estornado_por_nome, f.motivo_estorno
       from hh_fechamentos f join centros_custo c on c.id = f.centro_id
       left join usuarios u on u.id = f.criado_por left join usuarios e on e.id = f.estornado_por
      where to_char(f.mes, 'YYYY-MM') = $1 order by c.nome, f.id`, [mes],
  )).rows;
  // Custo de HH por projeto em todos os meses (lançado e não estornado), para o lucro do projeto.
  const porProjeto = (await db.query(
    `select c.id, c.nome, c.codigo, sum(f.horas) as horas, sum(f.valor) as valor
       from hh_fechamentos f join centros_custo c on c.id = f.centro_id where f.estado = 'LANCADO'
      group by c.id order by c.nome`,
  )).rows;
  res.json({ ...previa, fechamentos, por_projeto: porProjeto });
});

rotasFinHH.post('/fin/hh/fechar', mutacao(async ({ q, user, auditar, avisar }, req) => {
  const mes = mesValido(req.body.mes);
  const criados = await fecharMes(q, user, mes);
  for (const f of criados) await auditar('hh_fechamento', f.id, 'FECHAR', null, { mes, centro_id: f.centro_id, horas: f.horas, valor: f.valor });
  avisar('hh', 0);
  return { corpo: { fechamentos: criados.length } };
}));

rotasFinHH.post('/fin/hh/:id/estornar', mutacao(async ({ q, user, auditar, avisar }, req) => {
  const m = motivo(req.body.motivo);
  const data = dataISO(req.body.data, 'Data do estorno', { obrigatorio: false }) || hojeISO();
  const f = await estornarFechamento(q, user, id(req.params.id), m, data);
  await auditar('hh_fechamento', f.id, 'ESTORNAR', { estado: f.estado }, { estado: 'ESTORNADO' }, m);
  avisar('hh', 0);
}));
