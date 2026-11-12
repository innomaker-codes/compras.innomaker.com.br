-- Histórico importado: faltas da origem permanecem explícitas, sem datas/anexos fictícios.
create table importacoes_sc (
  sha256 text primary key,
  arquivo text not null,
  aplicado_em timestamptz not null default now(),
  resumo jsonb not null
);
create table importacao_registros_sc (
  origem text not null references importacoes_sc(sha256),
  colecao text not null,
  chave text not null,
  dados jsonb not null,
  primary key(origem, colecao, chave)
);
create table importacao_pendencias_sc (
  id integer generated always as identity primary key,
  origem text not null references importacoes_sc(sha256),
  entidade text not null,
  chave text not null,
  motivo text not null
);
alter table importacoes_sc enable row level security;
alter table importacao_registros_sc enable row level security;
alter table importacao_pendencias_sc enable row level security;
create policy ver on importacoes_sc for select to compras_app using(app_tem_area('adm'));
create policy ver on importacao_registros_sc for select to compras_app using(app_tem_area('adm'));
create policy ver on importacao_pendencias_sc for select to compras_app using(app_tem_area('adm'));

alter table pedidos add column legado_id text unique;
alter table pedido_itens add column legado_id text unique;
alter table cotacoes add column legado_id text unique;
alter table compras add column legado_id text unique;
alter table reembolsos add column legado_id text unique;
alter table reembolso_despesas add column legado_id text unique;
alter table pagamentos add column legado_id text unique;
alter table recebimentos add column legado_id text unique;
alter table documentos add column legado_id text unique;
alter table documentos add column origem_url text not null default '';
alter table compras add column pago_legado boolean not null default false;

alter table pagamentos alter column data drop not null;
alter table pagamentos alter column comprovante_id drop not null;
alter table pagamentos add constraint pagamentos_dados_novos check
  (legado_id is not null or (data is not null and comprovante_id is not null));

alter table compras alter column data_compra drop not null;
alter table compras add constraint compras_data_nova check(legado_id is not null or data_compra is not null);
alter table compras alter column quantidade drop not null;
alter table compras add constraint compras_quantidade_nova check(legado_id is not null or quantidade is not null);
alter table compras drop constraint compras_forma_pagamento_check;
alter table compras add constraint compras_forma_pagamento_check check
  (forma_pagamento in ('PIX','BOLETO','CARTAO','TRANSFERENCIA','DINHEIRO') or (legado_id is not null and forma_pagamento='LEGADO'));

alter table recebimentos alter column data drop not null;
alter table recebimentos add constraint recebimentos_data_nova check(legado_id is not null or data is not null);
alter table recebimentos alter column quantidade drop not null;
alter table recebimentos add constraint recebimentos_quantidade_nova check(legado_id is not null or quantidade is not null);
alter table reembolso_despesas alter column data drop not null;
alter table reembolso_despesas add constraint despesas_data_nova check(legado_id is not null or data is not null);
alter table pedido_itens alter column quantidade drop not null;
alter table pedido_itens add constraint itens_quantidade_nova check(legado_id is not null or quantidade is not null);

-- Só a carga como dono do banco pode criar/alterar a identidade de origem.
create function proteger_identidade_legada_sc() returns trigger language plpgsql as $$
begin
  if current_user = 'compras_app' then
    if TG_OP = 'INSERT' and (new.legado_id is not null) then
      raise exception 'Identidade legada só pode ser criada pela importação';
    end if;
    if TG_OP = 'UPDATE' and (new.legado_id is distinct from old.legado_id) then
      raise exception 'Identidade legada não pode ser alterada pelo aplicativo';
    end if;
    if TG_TABLE_NAME = 'documentos' then
      if TG_OP = 'INSERT' and new.origem_url <> '' then raise exception 'Link legado só pode ser criado pela importação'; end if;
      if TG_OP = 'UPDATE' and new.origem_url is distinct from old.origem_url then raise exception 'Link legado não pode ser alterado pelo aplicativo'; end if;
    end if;
    if TG_TABLE_NAME = 'compras' then
      if TG_OP = 'INSERT' and new.pago_legado then raise exception 'Quitação legada só pode ser criada pela importação'; end if;
      if TG_OP = 'UPDATE' and new.pago_legado and not old.pago_legado then raise exception 'Quitação legada só pode ser criada pela importação'; end if;
    end if;
  end if;
  return new;
end $$;
do $$ declare t text; begin
  foreach t in array array['pedidos','pedido_itens','cotacoes','compras','reembolsos','reembolso_despesas','pagamentos','recebimentos','documentos'] loop
    execute format('create trigger identidade_legada_sc before insert or update on %I for each row execute function proteger_identidade_legada_sc()',t);
  end loop;
end $$;
