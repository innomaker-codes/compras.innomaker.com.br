-- Ponto pelo PontoFácil (decisões de 09/12/2026): o "Lançar ponto" do RH sai do sistema. As batidas vêm
-- sozinhas do PontoFácil (o totem com QR em innomaker.chronosagency.cloud), a cada 10 minutos.
-- Correção de batida: a pessoa pede no Meu RH, o RH aprova aqui e o sistema grava a correção no
-- PontoFácil, com o motivo. A tabela rh_ponto (ponto lançado à mão) fica sem uso e não é apagada.

-- 1) Quem é a pessoa no PontoFácil (o RH liga no cadastro; com o mesmo e-mail, liga sozinho).
alter table rh_funcionarios add column ponto_id integer unique;

-- 2) Cópia das pessoas e das batidas do PontoFácil (o id é o de lá). Regravadas a cada sincronização.
create table rh_ponto_pessoas (
  id            integer primary key,
  nome          text not null,
  email         text not null default '',
  cargo         text not null default '',
  ativo         boolean not null default true,    -- saiu do PontoFácil: false
  atualizado_em timestamptz not null default now()
);

create table rh_batidas (
  id              integer primary key,
  pessoa_id       integer not null,               -- rh_ponto_pessoas.id
  tipo            text not null check (tipo in ('ENTRADA', 'SAIDA')),
  momento         timestamptz not null,
  data            date not null,                  -- dia em Brasília
  hora            text not null,                  -- HH:MM em Brasília
  nota            text not null default '',       -- "Via Leitor QR", "Inclusão manual por ..."
  editado_por     text,
  editado_em      timestamptz,
  registrado_em   timestamptz,
  sincronizado_em timestamptz not null default now()
);
create index rh_batidas_pessoa_data on rh_batidas (pessoa_id, data);

-- 3) Pedidos de ajuste de batida: incluir a que faltou, corrigir ou apagar.
create table rh_ajustes_ponto (
  id            integer generated always as identity primary key,
  usuario_id    integer not null references rh_funcionarios (usuario_id),
  acao          text not null check (acao in ('INCLUIR', 'ALTERAR', 'EXCLUIR')),
  batida_id     integer,                          -- no PontoFácil (corrigir e apagar)
  antes         jsonb,                            -- a batida como estava: { data, hora, tipo }
  data          date not null,
  hora          text,                             -- HH:MM (incluir e corrigir)
  tipo          text check (tipo in ('ENTRADA', 'SAIDA')),
  motivo        text not null,
  documento_id  integer references documentos (id),
  estado        text not null default 'PENDENTE' check (estado in ('PENDENTE', 'APLICADO', 'RECUSADO', 'CANCELADO')),
  decidido_por  integer references usuarios (id),
  decidido_em   timestamptz,
  motivo_recusa text not null default '',
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  versao        integer not null default 1
);
create index rh_ajustes_ponto_usuario on rh_ajustes_ponto (usuario_id);

-- 4) Segurança por linha: quem está logado (as rotas decidem: cada pessoa vê o seu; o RH vê todos).
alter table rh_ponto_pessoas enable row level security;
alter table rh_batidas enable row level security;
alter table rh_ajustes_ponto enable row level security;
create policy logado on rh_ponto_pessoas for all to compras_app using (app_logado()) with check (app_logado());
create policy logado on rh_batidas for all to compras_app using (app_logado()) with check (app_logado());
create policy logado on rh_ajustes_ponto for all to compras_app using (app_logado()) with check (app_logado());

-- Comprovante do ajuste: o RH abre, além de quem enviou.
create policy ver_rh_ajuste on documentos for select to compras_app using (entidade = 'rh_ajuste_ponto' and app_tem_area('rh'));
