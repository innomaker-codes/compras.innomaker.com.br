-- RLS (segurança por linha) em todas as tabelas.
--
-- Como funciona: em cada requisição de alguém logado, o sistema troca para o papel limitado
-- "compras_app" e grava na transação quem é a pessoa (app.usuario_id) e as áreas dela
-- (app.areas, ex.: "solicitacao,minhas,financeiro"). As políticas abaixo usam esses valores.
-- Sem identidade, o papel compras_app não vê nem altera nada.
-- Rotinas agendadas e migrações rodam como o dono do banco (sistema) e não passam pelo RLS.
--
-- Camadas:
--   1. Toda tabela: só com pessoa identificada.
--   2. Leitura pessoal: notificações (só as suas), fila de e-mails (só ADM), anexos (dono do
--      anexo, áreas ou quem participa do registro), operações (só as suas).
--   3. Gravação por área: cadastros, pagamentos, vouchers, configurações etc. só pela área dona.
-- Tabelas com somas de outras pessoas (saldos, realizado do centro) continuam legíveis por
-- quem está logado, porque as regras de negócio dependem desses totais; quem pode ver cada
-- registro é conferido nas rotas.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'compras_app') then
    create role compras_app nologin nosuperuser nobypassrls;
  end if;
end $$;

grant usage on schema public to compras_app;
grant select, insert, update, delete on all tables in schema public to compras_app;
grant usage, select, update on all sequences in schema public to compras_app;
revoke all on schema_migrations from compras_app;
alter default privileges in schema public grant select, insert, update, delete on tables to compras_app;
alter default privileges in schema public grant usage, select, update on sequences to compras_app;

-- ---- Funções auxiliares ----
create or replace function app_usuario() returns integer
  language sql stable as $$ select nullif(current_setting('app.usuario_id', true), '')::integer $$;

create or replace function app_logado() returns boolean
  language sql stable as $$ select app_usuario() is not null $$;

-- Tem alguma das áreas informadas? ADM pode tudo.
create or replace function app_tem_area(variadic areas text[]) returns boolean
  language sql stable as $$
    select app_logado() and (
      string_to_array(coalesce(current_setting('app.areas', true), ''), ',') && (areas || array['adm'])
    )
  $$;

-- Participa do registro ao qual o anexo pertence (solicitante, aprovador, favorecido).
-- security definer: consulta as tabelas ligadas sem esbarrar nas políticas delas.
create or replace function app_participa_documento(p_entidade text, p_id integer) returns boolean
  language sql stable security definer set search_path = public as $$
    select case p_entidade
      when 'compra' then exists (
        select 1 from compras co join pedido_itens i on i.id = co.item_id join pedidos p on p.id = i.pedido_id
          join centros_custo c on c.id = i.centro_id
        where co.id = p_id and app_usuario() in (p.solicitante_id, c.gerente_id, c.diretor_id))
      when 'cotacao' then exists (
        select 1 from cotacoes ct join pedido_itens i on i.id = ct.item_id join pedidos p on p.id = i.pedido_id
          join centros_custo c on c.id = i.centro_id
        where ct.id = p_id and app_usuario() in (p.solicitante_id, c.gerente_id, c.diretor_id))
      when 'despesa' then exists (
        select 1 from reembolso_despesas x join reembolsos r on r.id = x.reembolso_id
        where x.id = p_id and app_usuario() in (r.solicitante_id, r.favorecido_id))
      when 'pagamento' then exists (
        select 1 from pagamentos pg join reembolsos r on r.id = pg.reembolso_id
        where pg.id = p_id and app_usuario() in (r.solicitante_id, r.favorecido_id))
      when 'reembolso' then exists (
        select 1 from reembolsos r where r.id = p_id and app_usuario() in (r.solicitante_id, r.favorecido_id))
      else false
    end
  $$;

-- Dono (solicitante) do reembolso.
create or replace function app_dono_reembolso(p_id integer) returns boolean
  language sql stable security definer set search_path = public as $$
    select exists (select 1 from reembolsos r where r.id = p_id and r.solicitante_id = app_usuario())
  $$;

revoke all on function app_participa_documento(text, integer) from public;
revoke all on function app_dono_reembolso(integer) from public;
grant execute on function app_participa_documento(text, integer) to compras_app;
grant execute on function app_dono_reembolso(integer) to compras_app;

-- ---- Camada 1: toda tabela liga o RLS e exige pessoa identificada ----
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' and tablename <> 'schema_migrations' loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy logado on %I for all to compras_app using (app_logado()) with check (app_logado())', t);
  end loop;
end $$;

-- ---- Camada 2: leitura pessoal ----

-- Notificações: cada pessoa vê e marca só as suas; qualquer ação pode avisar outra pessoa.
drop policy logado on notificacoes;
create policy ver_suas on notificacoes for select to compras_app using (usuario_id = app_usuario());
create policy marcar_suas on notificacoes for update to compras_app using (usuario_id = app_usuario()) with check (usuario_id = app_usuario());
create policy apagar_suas on notificacoes for delete to compras_app using (usuario_id = app_usuario());
create policy avisar on notificacoes for insert to compras_app with check (app_logado());

-- Fila de e-mails: qualquer ação pode enfileirar; só o ADM lê e reenvia.
drop policy logado on fila_emails;
create policy enfileirar on fila_emails for insert to compras_app with check (app_logado());
create policy adm_ve on fila_emails for select to compras_app using (app_tem_area('adm'));
create policy adm_altera on fila_emails for update to compras_app using (app_tem_area('adm')) with check (app_tem_area('adm'));
create policy adm_apaga on fila_emails for delete to compras_app using (app_tem_area('adm'));

-- Operações (proteção contra envio duplicado): cada pessoa só as suas.
drop policy logado on operacoes;
create policy suas on operacoes for all to compras_app
  using (usuario_id = app_usuario()) with check (usuario_id = app_usuario());

-- Anexos: quem enviou, as áreas que trabalham com eles, ou quem participa do registro.
drop policy logado on documentos;
create policy ver on documentos for select to compras_app using (
  enviado_por = app_usuario()
  or app_tem_area('suprimentos', 'financeiro', 'consulta', 'estoque')
  or app_participa_documento(entidade, entidade_id)
);
create policy enviar on documentos for insert to compras_app with check (enviado_por = app_usuario());
create policy vincular on documentos for update to compras_app
  using (enviado_por = app_usuario() or app_tem_area('suprimentos', 'financeiro'))
  with check (enviado_por = app_usuario() or app_tem_area('suprimentos', 'financeiro'));

-- ---- Camada 3: gravação por área (leitura continua para quem está logado) ----
do $$
declare
  r record;
begin
  for r in select * from (values
    ('usuarios',          array['adm']),
    ('configuracoes',     array['adm']),
    ('listas',            array['adm']),
    ('locais',            array['estoque']),
    ('fornecedores',      array['suprimentos']),
    ('fornecedor_canais', array['suprimentos']),
    ('vouchers',          array['financeiro']),
    ('voucher_vigencias', array['financeiro']),
    ('pagamentos',        array['financeiro'])
  ) as x(tabela, areas) loop
    execute format('drop policy logado on %I', r.tabela);
    execute format('create policy ler on %I for select to compras_app using (app_logado())', r.tabela);
    execute format('create policy incluir on %I for insert to compras_app with check (app_tem_area(variadic %L::text[]))', r.tabela, r.areas);
    execute format('create policy alterar on %I for update to compras_app using (app_tem_area(variadic %L::text[])) with check (app_tem_area(variadic %L::text[]))', r.tabela, r.areas, r.areas);
    execute format('create policy apagar on %I for delete to compras_app using (app_tem_area(variadic %L::text[]))', r.tabela, r.areas);
  end loop;
end $$;

-- Centros de custo: o Financeiro cria e altera; Responsável, Gerente e Diretor do projeto
-- também atualizam o próprio centro (ex.: travar o número ao incluir o primeiro material).
drop policy logado on centros_custo;
create policy ler on centros_custo for select to compras_app using (app_logado());
create policy incluir on centros_custo for insert to compras_app with check (app_tem_area('financeiro'));
create policy alterar on centros_custo for update to compras_app
  using (app_tem_area('financeiro') or app_usuario() in (gerente_id, diretor_id, responsavel_id))
  with check (app_tem_area('financeiro') or app_usuario() in (gerente_id, diretor_id, responsavel_id));
create policy apagar on centros_custo for delete to compras_app using (app_tem_area('financeiro'));

-- Pedidos: cada pessoa cria os seus; altera quem pediu ou Suprimentos.
drop policy logado on pedidos;
create policy ler on pedidos for select to compras_app using (app_logado());
create policy incluir on pedidos for insert to compras_app with check (solicitante_id = app_usuario());
create policy alterar on pedidos for update to compras_app
  using (solicitante_id = app_usuario() or app_tem_area('suprimentos'))
  with check (solicitante_id = app_usuario() or app_tem_area('suprimentos'));
create policy apagar on pedidos for delete to compras_app using (app_tem_area('adm'));

-- Reembolsos: quem pede cria e cancela os seus; Financeiro e Suprimentos (compra paga por
-- funcionário) criam e atualizam.
drop policy logado on reembolsos;
create policy ler on reembolsos for select to compras_app using (app_logado());
create policy incluir on reembolsos for insert to compras_app
  with check (solicitante_id = app_usuario() or app_tem_area('financeiro', 'suprimentos'));
create policy alterar on reembolsos for update to compras_app
  using (solicitante_id = app_usuario() or app_tem_area('financeiro', 'suprimentos'))
  with check (solicitante_id = app_usuario() or app_tem_area('financeiro', 'suprimentos'));
create policy apagar on reembolsos for delete to compras_app using (app_tem_area('adm'));

drop policy logado on reembolso_despesas;
create policy ler on reembolso_despesas for select to compras_app using (app_logado());
create policy gravar on reembolso_despesas for all to compras_app
  using (app_dono_reembolso(reembolso_id) or app_tem_area('financeiro', 'suprimentos'))
  with check (app_dono_reembolso(reembolso_id) or app_tem_area('financeiro', 'suprimentos'));

-- Auditoria: ninguém altera nem apaga o histórico pelo sistema.
drop policy logado on auditoria;
create policy ler on auditoria for select to compras_app using (app_logado());
create policy registrar on auditoria for insert to compras_app with check (app_logado());
