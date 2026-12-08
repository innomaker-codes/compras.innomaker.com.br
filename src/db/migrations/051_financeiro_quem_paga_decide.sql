-- Quem paga decide (08/12/2026):
--  - cada conta bancária guarda as formas de pagamento que aceita; no pagamento escolhe-se o banco e
--    depois a forma (a forma da compra vem de Suprimentos, quem paga pode trocar);
--  - a linha da DRE de compras e reembolsos é escolhida por quem paga (não sai mais da categoria do item):
--    fica em fin_classificacoes, uma por compra e uma por despesa de reembolso;
--  - bens e depreciação usam os itens do Inventário (os mesmos do Painel de ativos da Manutenção).
-- As configurações antigas conta_por_forma e categoria_dre ficam guardadas, sem uso.

-- ---------------- Formas aceitas por conta bancária ----------------
alter table fin_contas_bancarias add column formas text[] not null default '{}'
  check (formas <@ array['PIX', 'BOLETO', 'TRANSFERENCIA', 'CARTAO', 'DINHEIRO']::text[]);
update fin_contas_bancarias set formas = case tipo
    when 'CAIXA' then array['DINHEIRO']
    when 'CARTAO' then array['CARTAO']
    else array['PIX', 'BOLETO', 'TRANSFERENCIA'] end
  where formas = '{}';

-- ---------------- Linha da DRE escolhida por quem paga ----------------
-- origem 'compra' = compras.id; 'despesa' = reembolso_despesas.id.
create table fin_classificacoes (
  origem       text not null check (origem in ('compra', 'despesa')),
  origem_id    integer not null,
  conta_id     integer not null references fin_contas (id),
  definido_por integer references usuarios (id),
  definido_em  timestamptz not null default now(),
  primary key (origem, origem_id)
);
alter table fin_classificacoes enable row level security;
create policy financeiro on fin_classificacoes for all to compras_app
  using (app_tem_area('financeiro')) with check (app_tem_area('financeiro'));
select fin_auditar_tabela('fin_classificacoes');

-- Mudou a linha: a conta a pagar da compra (ou do reembolso) é refeita na mesma gravação.
create function fin_enfileirar_classificacao() returns trigger language plpgsql security definer set search_path = public as $$
declare origem text; origem_id integer; reg integer; ent text;
begin
  if not exists (select 1 from fin_real) then return null; end if;
  if tg_op = 'DELETE' then origem := old.origem; origem_id := old.origem_id;
  else origem := new.origem; origem_id := new.origem_id; end if;
  if origem = 'compra' then
    ent := 'compra'; reg := origem_id;
  else
    ent := 'reembolso'; select d.reembolso_id into reg from reembolso_despesas d where d.id = origem_id;
  end if;
  if reg is not null then
    insert into fin_sync_pendentes (entidade, registro_id) values (ent, reg)
      on conflict (entidade, registro_id) do update set erro = '', tentativas = 0, criado_tx = txid_current(), criado_em = now();
  end if;
  return null;
end $$;
create trigger fin_sync after insert or update or delete on fin_classificacoes
  for each row execute function fin_enfileirar_classificacao();

-- ---------------- Bens do Inventário ----------------
alter table fin_ativos add column estoque_item_id integer unique references estoque_itens (id);
