-- Tira o "ID legado: IT-..." que a importação da SC colocou na descrição dos itens (e que passou
-- para os materiais não previstos nas migrações 018 e 019). A identidade de origem continua
-- guardada em legado_id; na descrição ela só atrapalhava.
update pedido_itens
   set descricao = btrim(regexp_replace(descricao, '\s*ID legado:\s*\S+', '', 'gi'), E' \t\r\n'),
       atualizado_em = now(), versao = versao + 1
 where descricao ~* 'ID legado:';

update materiais
   set descricao = btrim(regexp_replace(descricao, '\s*ID legado:\s*\S+', '', 'gi'), E' \t\r\n'),
       atualizado_em = now(), versao = versao + 1
 where descricao ~* 'ID legado:';
