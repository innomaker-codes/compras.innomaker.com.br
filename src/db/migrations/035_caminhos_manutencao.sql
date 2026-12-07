-- Três caminhos da OM (docs/manutencao.md): depois da triagem, o técnico faz o diagnóstico e escolhe
--   INTERNO  = resolve sem comprar nada;
--   COMPRA   = resolve, mas precisa comprar peça (pedido de material no centro Manutenção);
--   TERCEIRO = precisa contratar alguém (pedido de serviço no centro Manutenção).
-- O caminho pode mudar depois; cada troca fica na linha do tempo (decisoes, etapa CAMINHO).
alter table manutencoes add column caminho text check (caminho in ('INTERNO', 'COMPRA', 'TERCEIRO'));
alter table manutencoes add column diagnostico text not null default '';

-- Novo estado: esperando o serviço contratado (caminho TERCEIRO).
alter table manutencoes drop constraint if exists manutencoes_estado_check;
alter table manutencoes add constraint manutencoes_estado_check
  check (estado in ('EM_ANALISE', 'EM_ANDAMENTO', 'AGUARDANDO_PECA', 'AGUARDANDO_TERCEIRO', 'FINALIZADA', 'CANCELADA'));

-- Serviço comprado não entra no estoque: no lugar da chegada e da inspeção, quem pediu (ou o técnico
-- da OM) confirma que o serviço foi prestado. Fica como um recebimento marcado "servico".
alter table recebimentos add column servico boolean not null default false;
alter table recebimentos add column garantia text not null default '';
