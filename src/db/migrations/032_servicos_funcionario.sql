-- Serviços para o funcionário do projeto (grupo do projeto no login da Innomaker):
-- ele também pede cotação da lista. O pedido dele fica com o Gerente (AGUARDANDO_GERENTE), que
-- pode tirar materiais e mudar as observações antes de mandar para Suprimentos (ou recusar).
-- O pedido de cotação passa a ter os seus materiais (não mais a lista inteira) e a trava é por
-- material: um material que está sendo cotado não entra em outro pedido até este terminar.

create table cotacao_lista_materiais (
  cotacao_lista_id integer not null references cotacoes_lista (id),
  material_id      integer not null references materiais (id),
  primary key (cotacao_lista_id, material_id)
);
create index cotacao_lista_materiais_material on cotacao_lista_materiais (material_id);

-- Pedidos já existentes: os materiais da lista pedida (os abertos, todos os ativos de agora;
-- os encerrados, os que existiam até o encerramento ou que chegaram a ser cotados).
insert into cotacao_lista_materiais (cotacao_lista_id, material_id)
select cl.id, m.id
  from cotacoes_lista cl
  join materiais m on m.centro_id = cl.centro_id and (cl.lista = 'TODAS' or m.lista = cl.lista)
 where (m.ativo and (cl.estado = 'ABERTA' or m.criado_em <= coalesce(cl.concluido_em, cl.atualizado_em)))
    or exists (select 1 from cotacao_lista_itens x where x.cotacao_lista_id = cl.id and x.material_id = m.id)
on conflict do nothing;

alter table cotacoes_lista drop constraint cotacoes_lista_estado_check;
alter table cotacoes_lista add constraint cotacoes_lista_estado_check
  check (estado in ('AGUARDANDO_GERENTE', 'ABERTA', 'CONCLUIDA', 'CANCELADA', 'RECUSADA'));
-- A trava agora é por material (conferida pelo servidor), não mais um pedido aberto por projeto.
drop index if exists cotacoes_lista_aberta_uk;

alter table cotacoes_lista add column decidido_por integer references usuarios (id);
alter table cotacoes_lista add column decidido_em timestamptz;
alter table cotacoes_lista add column motivo_decisao text not null default '';
-- Quando o pedido chegou a Suprimentos (o que ficou só no Gerente não aparece para Suprimentos).
alter table cotacoes_lista add column enviado_em timestamptz;
update cotacoes_lista set enviado_em = solicitado_em;

-- Pede: qualquer pessoa (o servidor confere o acesso ao projeto). Altera: Suprimentos, ADM,
-- Gerente/Diretor do projeto ou quem pediu (para cancelar o próprio pedido em espera).
drop policy gravar on cotacoes_lista;
create policy gravar on cotacoes_lista for all to compras_app
  using (app_tem_area('suprimentos') or solicitado_por = app_usuario()
    or exists (select 1 from centros_custo c where c.id = centro_id and app_usuario() in (c.gerente_id, c.diretor_id)))
  with check (app_tem_area('suprimentos') or solicitado_por = app_usuario()
    or exists (select 1 from centros_custo c where c.id = centro_id and app_usuario() in (c.gerente_id, c.diretor_id)));

alter table cotacao_lista_materiais enable row level security;
create policy ler on cotacao_lista_materiais for select to compras_app using (app_logado());
create policy gravar on cotacao_lista_materiais for all to compras_app
  using (exists (select 1 from cotacoes_lista cl join centros_custo c on c.id = cl.centro_id where cl.id = cotacao_lista_id
    and (app_tem_area('suprimentos') or cl.solicitado_por = app_usuario() or app_usuario() in (c.gerente_id, c.diretor_id))))
  with check (exists (select 1 from cotacoes_lista cl join centros_custo c on c.id = cl.centro_id where cl.id = cotacao_lista_id
    and (app_tem_area('suprimentos') or cl.solicitado_por = app_usuario() or app_usuario() in (c.gerente_id, c.diretor_id))));
