-- Comprovante de pagamento de reembolso mostra os dados bancários (pix, conta) de quem recebeu.
-- Fora do Financeiro, só o favorecido vê; quem pediu o reembolso para outra pessoa não vê.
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
        where pg.id = p_id and app_usuario() = r.favorecido_id)
      when 'reembolso' then exists (
        select 1 from reembolsos r where r.id = p_id and app_usuario() in (r.solicitante_id, r.favorecido_id))
      else false
    end
  $$;

-- O comprovante entra na política de anexos por "quem enviou" ou pelas áreas. Para o pagamento de
-- reembolso, a área Suprimentos/Consulta/Estoque não precisa ver: só Financeiro (e ADM).
drop policy ver on documentos;
create policy ver on documentos for select to compras_app using (
  enviado_por = app_usuario()
  or app_participa_documento(entidade, entidade_id)
  or app_tem_area('financeiro')
  or (app_tem_area('suprimentos', 'consulta', 'estoque')
      and not (entidade = 'pagamento' and exists (
        select 1 from pagamentos pg where pg.id = documentos.entidade_id and pg.reembolso_id is not null)))
);
