-- Correções da revisão geral.

-- 1) Custo unitário do estoque com mais casas: 1000 parafusos por R$ 4,00 custam R$ 0,004 cada
--    (antes ficava R$ 0,00 e a baixa para outro centro de custo saía de graça).
alter table estoque_itens alter column unitario type numeric(18, 6);

-- 2) Materiais não previstos trazidos de pedidos já cancelados (migrações 018 e 019): o item foi
--    cancelado, então o material também fica cancelado e deixa de contar no "não previsto".
create temp table mat_cancelar on commit drop as
select m.id, m.codigo, m.nome
  from materiais m
 where m.ativo and m.lista = 'NAO_PREVISTA'
   and exists (select 1 from pedido_itens i join pedidos p on p.id = i.pedido_id
                where i.material_id = m.id and p.cancelado and i.estado in ('CANCELADO', 'RECUSADO'))
   and not exists (select 1 from pedido_itens i where i.material_id = m.id and i.estado not in ('CANCELADO', 'RECUSADO'));
update materiais m set ativo = false, atualizado_em = now(), versao = versao + 1 from mat_cancelar x where x.id = m.id;
insert into auditoria (usuario_email, usuario_nome, entidade, entidade_id, rotulo, acao, motivo, antes, depois)
select 'sistema', 'Atualização do sistema', 'material', id::text, codigo || ' ' || nome, 'Material cancelado',
       'O pedido de origem já estava cancelado.', jsonb_build_object('ativo', true), jsonb_build_object('ativo', false)
  from mat_cancelar;
