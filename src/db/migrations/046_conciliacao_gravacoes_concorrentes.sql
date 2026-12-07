-- A gravação de um movimento e o fechamento da sua conta devem conferir o mesmo
-- estado: o bloqueio da conta é adquirido antes de consultar os fechamentos.
create or replace function fin_trava_conciliacao() returns trigger language plpgsql as $$
declare v_ate date; v_orig record; v_ate_orig date;
begin
  perform 1 from fin_contas_bancarias where id = new.conta_bancaria_id for no key update;
  select max(ate) into v_ate from fin_conciliacao_fechamentos where conta_bancaria_id = new.conta_bancaria_id and reaberto_em is null;
  if v_ate is not null and new.data <= v_ate then
    raise exception 'A conciliação desta conta está fechada até %: nenhum movimento entra nessa data. Use uma data posterior ou peça ao Administrador para reabrir o fechamento.',
      to_char(v_ate, 'DD/MM/YYYY');
  end if;
  if new.estorno_de is not null then
    select m.id, m.data, m.conta_bancaria_id into v_orig from fin_movimentos m where m.id = new.estorno_de;
    select max(ate) into v_ate_orig from fin_conciliacao_fechamentos where conta_bancaria_id = v_orig.conta_bancaria_id and reaberto_em is null;
    if v_ate_orig is not null and v_orig.data <= v_ate_orig
       and exists (select 1 from fin_conciliacoes c where c.movimento_id = v_orig.id and c.desfeita_em is null) then
      raise exception 'Este movimento foi conciliado com o extrato num período fechado (até %): não pode ser estornado. Peça ao Administrador para reabrir o fechamento.',
        to_char(v_ate_orig, 'DD/MM/YYYY');
    end if;
  end if;
  return new;
end $$;
