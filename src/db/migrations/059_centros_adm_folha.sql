-- Centros de custo no ADM e folha do mês pelo centro (decisões de 09/12/2026, tarde).
-- 1) "Aceita compras": desmarcado, o centro some de Solicitar compra e das solicitações do projeto;
--    os pedidos que já existem continuam. Reembolso não muda.
-- 2) "Aprova a folha do mês": o ADM marca um centro; o Gerente dele aprova a folha primeiro e o
--    Diretor depois. Sem centro marcado, o ADM aprova. Quem gera a folha nunca aprova (sobe um nível).
-- Só acrescenta colunas e amplia a lista de estados da folha: nada que já existe é apagado.
alter table centros_custo add column aceita_compras boolean not null default true;
alter table centros_custo add column aprova_folha boolean not null default false;
create unique index centros_custo_aprova_folha on centros_custo ((true)) where aprova_folha;

alter table rh_folhas drop constraint if exists rh_folhas_estado_check;
alter table rh_folhas add constraint rh_folhas_estado_check
  check (estado in ('AGUARDANDO_GERENTE', 'AGUARDANDO_DIRETOR', 'APROVADA', 'RECUSADA'));
alter table rh_folhas add column centro_id integer references centros_custo (id);
alter table rh_folhas add column gerente_id integer references usuarios (id);
alter table rh_folhas add column gerente_aprovou_por integer references usuarios (id);
alter table rh_folhas add column gerente_aprovou_em timestamptz;
