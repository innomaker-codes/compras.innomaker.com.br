-- Locais de estoque no menu de Suprimentos (14/12/2026): além do Estoque, Suprimentos cria, altera, desativa
-- e exclui locais (mesma regra de src/lib/estoque.js, AREAS_GEREM_ESTOQUE). A leitura continua para todos.
-- Substitui as políticas de gravação criadas na migração 007, que só aceitavam o Estoque.
drop policy incluir on locais;
drop policy alterar on locais;
drop policy apagar on locais;
create policy incluir on locais for insert to compras_app with check (app_tem_area('estoque', 'suprimentos'));
create policy alterar on locais for update to compras_app
  using (app_tem_area('estoque', 'suprimentos')) with check (app_tem_area('estoque', 'suprimentos'));
create policy apagar on locais for delete to compras_app using (app_tem_area('estoque', 'suprimentos'));
