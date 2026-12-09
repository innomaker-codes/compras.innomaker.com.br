-- Ausências da equipe no cronograma (decisões de 09/12/2026): férias, folga e atestado de dia inteiro,
-- já aprovados no RH, de quem tem tarefa no projeto aparecem no calendário e no cronograma do projeto.
-- O sistema propõe as novas datas das tarefas da pessoa; as datas só mudam quando o Gerente aprova.
-- Sem decisão, a ausência fica como aviso. Aqui fica a decisão de cada projeto para cada ausência.
-- Só cria uma tabela: nada que já existe é apagado.
create table eng_ausencias (
  id           integer generated always as identity primary key,
  centro_id    integer not null references centros_custo (id),
  pedido_id    integer not null references rh_pedidos (id),
  estado       text not null check (estado in ('APLICADA', 'IGNORADA')),
  motivo       text not null default '',
  decidido_por integer references usuarios (id),
  decidido_em  timestamptz not null default now(),
  unique (centro_id, pedido_id)
);

alter table eng_ausencias enable row level security;
create policy logado on eng_ausencias for all to compras_app using (app_logado()) with check (app_logado());
