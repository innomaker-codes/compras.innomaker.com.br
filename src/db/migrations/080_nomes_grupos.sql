-- Atualiza somente o cache de grupos já conhecido pelo sistema, inclusive no ambiente dev.
-- Em produção os grupos continuam sendo recebidos e sincronizados do login.
-- Não cria grupos no Authelia/lldap e não converte permissões extras em grupos.
update usuarios u
   set grupos = array(
     select case lower(g)
       when 'funcionarios' then 'Grupo_Funcionarios'
       when 'rh' then 'Grupo_RH'
       when 'compras_engenharia' then 'Grupo_Engenharia'
       when 'compras_financeiro' then 'Grupo_Financeiro'
       when 'compras_manutencao' then 'Grupo_Manutencao'
       when 'compras_suprimentos' then 'Grupo_Suprimentos'
       when 'compras_estoque' then 'Grupo_Estoque'
       when 'compras_consulta' then 'Grupo_Consulta'
       else g end
       from unnest(u.grupos) as g
   )
 where exists (
   select 1 from unnest(u.grupos) as g
    where lower(g) in ('funcionarios', 'rh', 'compras_engenharia', 'compras_financeiro',
                      'compras_manutencao', 'compras_suprimentos', 'compras_estoque', 'compras_consulta')
 );
