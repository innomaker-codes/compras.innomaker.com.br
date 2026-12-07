-- FAQ do site inteiro (docs/faq.md): sai do módulo Manutenção e ganha assuntos. As perguntas que já
-- existiam viram assunto Manutenção e continuam ligadas ao equipamento (aparecem na OM e no QR).
alter table manutencao_faq rename to faq;
alter table faq add column assunto text not null default 'MANUTENCAO'
  check (assunto in ('COMPRAS', 'ESTOQUE', 'LAVA', 'REEMBOLSO', 'FINANCEIRO', 'MANUTENCAO', 'GERAL'));
create index faq_assunto on faq (assunto) where ativo;

-- "Não achei: enviar pergunta": vai para quem cuida do assunto; a resposta volta para quem perguntou
-- e, se quem respondeu quiser, vira uma pergunta do FAQ (faq_id).
create table faq_perguntas (
  id              integer generated always as identity primary key,
  assunto         text not null check (assunto in ('COMPRAS', 'ESTOQUE', 'LAVA', 'REEMBOLSO', 'FINANCEIRO', 'MANUTENCAO', 'GERAL')),
  pergunta        text not null,
  detalhe         text not null default '',
  autor_id        integer not null references usuarios (id),
  estado          text not null default 'ABERTA' check (estado in ('ABERTA', 'RESPONDIDA')),
  resposta        text not null default '',
  respondida_por  integer references usuarios (id),
  respondida_em   timestamptz,
  faq_id          integer references faq (id),
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now(),
  versao          integer not null default 1
);
create index faq_perguntas_abertas on faq_perguntas (assunto) where estado = 'ABERTA';
create index faq_perguntas_autor on faq_perguntas (autor_id);

alter table faq_perguntas enable row level security;
create policy logado on faq_perguntas for all to compras_app using (app_logado()) with check (app_logado());
