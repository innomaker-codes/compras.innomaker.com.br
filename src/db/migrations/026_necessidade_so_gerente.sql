-- Antes da cotação, só o Gerente (ou Gestor) aprova a necessidade; o Diretor aprova só depois, na
-- cotação. Itens que estavam parados com o Diretor na necessidade já foram aprovados pelo Gerente:
-- seguem para a cotação (Suprimentos), com o registro no histórico do item.
create temp table itens_dir_nec on commit drop as
select i.id, i.nome, p.codigo
  from pedido_itens i join pedidos p on p.id = i.pedido_id
 where i.estado = 'AGUARDANDO_DIRETOR_NECESSIDADE';

update pedido_itens i
   set estado = 'NAO_ENVIADO', aguardando_desde = now(), lembretes = 0, atualizado_em = now(), versao = versao + 1
  from itens_dir_nec x where x.id = i.id;

insert into decisoes (entidade, entidade_id, etapa, resultado, motivo)
select 'item', id, 'NECESSIDADE_DIRETOR', 'DISPENSADA',
       'Regra nova: o Diretor não aprova mais a necessidade (só a cotação). O item segue para a cotação.'
  from itens_dir_nec;

insert into auditoria (usuario_email, usuario_nome, entidade, entidade_id, rotulo, acao, motivo, antes, depois)
select 'sistema', 'Atualização do sistema', 'item', id::text, codigo || ' ' || nome, 'Item enviado para a cotação',
       'O Diretor não aprova mais a necessidade, só a cotação.',
       jsonb_build_object('estado', 'AGUARDANDO_DIRETOR_NECESSIDADE'), jsonb_build_object('estado', 'NAO_ENVIADO')
  from itens_dir_nec;
