-- Reembolso passa a ser aprovado pelo Gerente do centro de custo (ou pelo Diretor, quando o
-- Gerente pediu ou vai receber). Eles precisam poder gravar a decisão no reembolso.
drop policy alterar on reembolsos;
create policy alterar on reembolsos for update to compras_app
  using (
    solicitante_id = app_usuario() or app_tem_area('financeiro', 'suprimentos')
    or exists (select 1 from centros_custo c where c.id = centro_id and app_usuario() in (c.gerente_id, c.diretor_id))
  )
  with check (
    solicitante_id = app_usuario() or app_tem_area('financeiro', 'suprimentos')
    or exists (select 1 from centros_custo c where c.id = centro_id and app_usuario() in (c.gerente_id, c.diretor_id))
  );
