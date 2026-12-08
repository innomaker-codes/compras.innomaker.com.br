-- Desde 08/12/2026 ser Gerente, Diretor ou substituto não dá mais a área Consulta: cada um vê os
-- pedidos, as compras e os números só dos centros de que cuida. Os anexos seguem a mesma regra no
-- banco: o substituto (delegação ativa) lê o que o titular lê. Nada é apagado: só as funções mudam.

-- Anexos de compra e de cotação: quem pediu e quem cuida do centro (Gerente, Diretor ou substituto).
create or replace function app_participa_documento(p_entidade text, p_id integer) returns boolean
  language sql stable security definer set search_path = public as $$
    select case p_entidade
      when 'compra' then exists (
        select 1 from compras co join pedido_itens i on i.id = co.item_id join pedidos p on p.id = i.pedido_id
          join centros_custo c on c.id = i.centro_id
        where co.id = p_id and (app_usuario() = p.solicitante_id
          or pode_aprovar_por(c.gerente_id, app_usuario()) or pode_aprovar_por(c.diretor_id, app_usuario())))
      when 'cotacao' then exists (
        select 1 from cotacoes ct join pedido_itens i on i.id = ct.item_id join pedidos p on p.id = i.pedido_id
          join centros_custo c on c.id = i.centro_id
        where ct.id = p_id and (app_usuario() = p.solicitante_id
          or pode_aprovar_por(c.gerente_id, app_usuario()) or pode_aprovar_por(c.diretor_id, app_usuario())))
      when 'despesa' then exists (
        select 1 from reembolso_despesas x join reembolsos r on r.id = x.reembolso_id
        where x.id = p_id and app_usuario() in (r.solicitante_id, r.favorecido_id))
      when 'pagamento' then exists (
        select 1 from pagamentos pg join reembolsos r on r.id = pg.reembolso_id
        where pg.id = p_id and app_usuario() = r.favorecido_id)
      when 'reembolso' then exists (
        select 1 from reembolsos r where r.id = p_id and app_usuario() in (r.solicitante_id, r.favorecido_id))
      else false
    end
  $$;

-- Comprovantes das despesas de reembolso: também para o substituto de quem aprova.
create or replace function app_participa_comprovante(p_documento integer) returns boolean
  language sql stable security definer set search_path = public as $$
    select exists (
      select 1 from reembolso_despesas x
        join reembolsos r on r.id = x.reembolso_id
        join centros_custo c on c.id = r.centro_id
      where x.documento_id = p_documento
        and (app_usuario() in (r.solicitante_id, r.favorecido_id)
          or pode_aprovar_por(c.gerente_id, app_usuario()) or pode_aprovar_por(c.diretor_id, app_usuario()))
    )
  $$;
