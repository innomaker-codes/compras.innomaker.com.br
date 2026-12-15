alter table rh_funcionarios add column registra_ponto boolean not null default true;
alter table rh_funcionarios add column pasta_url text not null default '';
alter table rh_pedidos add column aviso_ausencia boolean not null default false;
alter table rh_creditos add column minutos integer;
alter table rh_creditos add column competencia date;
alter table rh_creditos add column categoria text not null default 'Banco de horas manual';
alter table rh_creditos add column documento_id integer references documentos(id);
alter table rh_creditos add column lote_id text;
alter table rh_creditos add column origem_global text;
create unique index rh_credito_origem_global on rh_creditos(usuario_id,origem_global) where origem_global is not null;
alter table documentos add column drive_id text;
alter table documentos add column drive_url text;
create table rh_google_fila(
  id integer generated always as identity primary key,
  tipo text not null check(tipo in ('FUNCIONARIO','PLANO_ESTUDO')),
  usuario_id integer not null references usuarios(id),documento_id integer references documentos(id),
  chave text not null unique,estado text not null default 'PENDENTE' check(estado in ('PENDENTE','EXECUTANDO','ENVIADO','ERRO')),
  tentativas integer not null default 0,erro text not null default '',resultado jsonb,
  criado_em timestamptz not null default now(),atualizado_em timestamptz not null default now()
);
alter table rh_google_fila enable row level security;
create policy rh_google_fila_rh on rh_google_fila for all to compras_app using(app_tem_area('rh')) with check(app_tem_area('rh'));
create function rh_enfileirar_cadastro_google() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  insert into public.rh_google_fila(tipo,usuario_id,chave) values('FUNCIONARIO',new.usuario_id,'funcionario:'||new.usuario_id::text) on conflict(chave) do nothing;
  return new;
end $$;
create trigger rh_novo_cadastro_google after insert on rh_funcionarios for each row execute function rh_enfileirar_cadastro_google();
create table rh_matricula_trava(id integer primary key check(id=1));
insert into rh_matricula_trava values(1);
create function rh_atribuir_matricula() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare numero numeric;
begin
  perform id from public.rh_matricula_trava where id=1 for update;
  if trim(coalesce(new.matricula,''))='' then
    select coalesce(max(matricula::numeric),0)+1 into numero from public.rh_funcionarios where matricula ~ '^[0-9]+$';
    new.matricula:=case when numero<1000 then lpad(numero::text,3,'0') else numero::text end;
  elsif new.matricula ~ '^[0-9]+$' and exists(select 1 from public.rh_funcionarios f where f.usuario_id<>new.usuario_id and f.matricula ~ '^[0-9]+$' and f.matricula::numeric=new.matricula::numeric) then
    raise unique_violation using message='Esta matrícula já está em uso.',constraint='rh_funcionarios_matricula';
  end if;
  return new;
end $$;
create trigger rh_matricula_automatica before insert or update of matricula on rh_funcionarios for each row execute function rh_atribuir_matricula();
create policy ver_credito_rh on documentos for select to compras_app using(entidade='rh_credito' and (app_tem_area('rh') or exists(select 1 from rh_creditos c where c.documento_id=documentos.id and c.usuario_id=app_usuario())));
