-- Carta de férias (decisão de 14/12/2026): férias aprovadas geram a carta em PDF, enviada por e-mail
-- à pessoa com o convite de calendário; Gestor, Diretor e a conta geral do RH recebem só o convite.
-- anexos: [{ nome, tipo, conteudo (base64) }]; convite: o texto do .ics (METHOD:REQUEST).
alter table fila_emails add column anexos jsonb not null default '[]';
alter table fila_emails add column convite text not null default '';
-- Quando a carta entrou na fila de e-mail (a tela do pedido mostra "Carta enviada por e-mail").
alter table rh_pedidos add column carta_em timestamptz;
