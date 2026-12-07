-- Aprovadores precisam ler os comprovantes das despesas do seu centro.
-- O mesmo arquivo pode aparecer em vários reembolsos, ligado à primeira despesa
-- ou à compra original. A permissão considera todas as referências ao arquivo.
create function app_participa_comprovante(p_documento integer) returns boolean
  language sql stable security definer set search_path = public as $$
    select exists (
      select 1 from reembolso_despesas x
        join reembolsos r on r.id = x.reembolso_id
        join centros_custo c on c.id = r.centro_id
      where x.documento_id = p_documento
        and app_usuario() in (r.solicitante_id, r.favorecido_id, c.gerente_id, c.diretor_id)
    )
  $$;
revoke all on function app_participa_comprovante(integer) from public;
grant execute on function app_participa_comprovante(integer) to compras_app;

create policy ver_comprovante_despesa on documentos for select to compras_app using (
  entidade in ('despesa', 'compra') and app_participa_comprovante(id)
);
