-- O custo pertence ao movimento; editar o preço do cadastro só afeta novas movimentações.
-- Para o legado, o preço disponível na migração é a referência inicial.
alter table estoque_movimentos add column unitario_custo numeric(18, 6);
update estoque_movimentos m set unitario_custo = e.unitario from estoque_itens e where e.id = m.item_id;
update estoque_movimentos m set unitario_custo = b.unitario_custo from estoque_movimentos b where b.id = m.estorno_de;
alter table estoque_movimentos alter column unitario_custo set not null;
alter table estoque_movimentos add constraint estoque_custo_nao_negativo check (unitario_custo >= 0);

create function fixar_custo_movimento() returns trigger language plpgsql as $$
begin
  if TG_OP = 'UPDATE' then
    if NEW.unitario_custo is distinct from OLD.unitario_custo or NEW.item_id is distinct from OLD.item_id then
      raise exception 'O custo histórico do movimento de estoque não pode ser alterado.';
    end if;
    return NEW;
  end if;
  if NEW.estorno_de is not null then
    select unitario_custo into NEW.unitario_custo from estoque_movimentos where id = NEW.estorno_de;
  else
    select unitario into NEW.unitario_custo from estoque_itens where id = NEW.item_id for share;
  end if;
  return NEW;
end;
$$;
create trigger estoque_custo_historico before insert or update on estoque_movimentos
for each row execute function fixar_custo_movimento();
