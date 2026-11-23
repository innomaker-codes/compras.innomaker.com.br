-- O centro de custo deixa de ter "Responsável": quem cuida da lista de materiais é o Gerente e o
-- Diretor do projeto (e o ADM). A coluna fica vazia (o histórico guarda quem era).
insert into auditoria (usuario_email, usuario_nome, entidade, entidade_id, rotulo, acao, motivo, antes, depois)
select 'sistema', 'Atualização do sistema', 'centro_custo', c.id::text, c.nome, 'Responsável removido',
       'O cadastro do centro de custo não tem mais Responsável.',
       jsonb_build_object('responsavel', u.nome), jsonb_build_object('responsavel', null)
  from centros_custo c join usuarios u on u.id = c.responsavel_id;
update centros_custo set responsavel_id = null where responsavel_id is not null;
