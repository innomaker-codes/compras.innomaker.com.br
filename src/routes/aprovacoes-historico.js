import { Router } from 'express';
import { obterBanco, comoSistema } from '../db/index.js';
import { pode } from '../lib/auth.js';
import { erro, opcao } from '../lib/http.js';

export const rotasHistoricoAprovacoes = Router();
const ENTIDADES = { horas: ['eng_horas'], rh: ['rh_pedido', 'rh_ajuste_ponto'], folha: ['rh_folha'], calendario: ['calendario_mudanca'] };

// Recibos de decisões da própria pessoa, sem expor o conteúdo completo da auditoria.
// A identidade vem do login; decisões de etapas anteriores permanecem no histórico.
rotasHistoricoAprovacoes.get('/aprovacoes/historico', async (req, res) => {
  const tipo = opcao(req.query.tipo, [...Object.keys(ENTIDADES), 'pagamentos'], 'Tipo de aprovação');
  if (tipo === 'pagamentos' && !pode(req.user, 'financeiro')) throw erro(403, 'O histórico de pagamentos exige acesso ao Financeiro.');
  const db = await obterBanco();
  const lista = await comoSistema(async () => {
    if (tipo === 'pagamentos') return (await db.query(`
      select a.id, a.decidido_em as data, a.descricao as item, u.nome as pessoa,
        a.status as decisao, a.justificativa as motivo, a.status as estado, '' as etapa
      from fin_aprovacoes a left join usuarios u on u.id=a.solicitado_por
      where a.decidido_por=$1 and a.status in ('APROVADO','RECUSADO')
      order by a.decidido_em desc, a.id desc`, [req.user.id])).rows;
    return (await db.query(`
      select a.id, a.data, a.acao, a.motivo,
        coalesce(nullif(a.rotulo,''),
          case when a.entidade='rh_pedido' then concat(case p.tipo when 'FERIAS' then 'Férias' when 'FOLGA' then 'Folga' when 'ATESTADO' then 'Atestado' when 'PROVA' then 'Dia de prova' else 'Pedido ao RH' end,' · ',to_char(p.inicio,'DD/MM/YYYY'))
            when a.entidade='rh_ajuste_ponto' then concat('Ajuste de ponto · ',to_char(aj.data,'DD/MM/YYYY'))
            when a.entidade='rh_folha' then concat('Folha de ',to_char(fo.mes,'MM/YYYY'))
            when a.entidade='eng_horas' then concat(c.nome,' · ',t.nome,' · ',to_char(h.data,'DD/MM/YYYY'))
            when a.entidade='calendario_mudanca' then coalesce(m.resumo,'Mudança no calendário') end) as item,
        u.nome as pessoa,
        case when lower(a.acao) in ('recusar','recusado') then 'RECUSADO' else 'APROVADO' end as decisao,
        case when a.acao='APROVAR_GERENTE' then 'Gerente' else coalesce(a.antes->>'estado','') end as etapa,
        coalesce(p.estado,aj.estado,fo.estado,h.estado,m.estado,a.depois->>'estado','') as estado
      from auditoria a
      left join rh_pedidos p on a.entidade='rh_pedido' and p.id::text=a.entidade_id
      left join rh_ajustes_ponto aj on a.entidade='rh_ajuste_ponto' and aj.id::text=a.entidade_id
      left join rh_folhas fo on a.entidade='rh_folha' and fo.id::text=a.entidade_id
      left join eng_horas h on a.entidade='eng_horas' and h.id::text=a.entidade_id
      left join eng_tarefas t on t.id=h.tarefa_id
      left join centros_custo c on c.id=h.centro_id
      left join calendario_mudancas m on a.entidade='calendario_mudanca' and m.id::text=a.entidade_id
      left join usuarios u on u.id=coalesce(p.usuario_id,aj.usuario_id,h.usuario_id,m.solicitado_por)
      where a.usuario_id=$1 and a.entidade=any($2::text[])
        and lower(a.acao) in ('aprovar','recusar','aprovar_gerente','aprovado','recusado')
      order by a.data desc,a.id desc`, [req.user.id, ENTIDADES[tipo]])).rows;
  });
  res.json(lista);
});
