# Folgas e férias: consulta do RH e aprovação

**RH › Folgas e férias** reúne todos os pedidos, inclusive os importados. A tela filtra funcionário, departamento, tipo, situação e período da ausência. Há paginação de 50 registros, histórico por pedido e ações conforme a permissão e a etapa atual. A consulta de todos os pedidos permanece exclusiva do RH/Admin; os funcionários solicitam somente para si.

## Etapas

- Folga com banco: RH → gerente do departamento → aprovação final.
- Férias: RH → gerente do departamento → diretor do departamento → aprovação final.
- Aviso de ausência de quem não registra ponto: somente ciência de outra pessoa do RH, conforme a regra específica desse cadastro. Não há banco nem débito de horas.

As etapas do próprio solicitante são dispensadas: quem solicita como RH/Admin não decide a própria etapa RH; o gerente não aprova como gerente o próprio pedido; o diretor não aprova como diretor as próprias férias. A dispensa é registrada no histórico. Quando todos os papéis de uma folga pertencem ao solicitante, não sobra etapa de aprovação: o pedido é concluído automaticamente e os efeitos são aplicados uma única vez. Uma pessoa que acumula gerente e diretor também não precisa aprovar duas vezes o mesmo pedido.

O gerente e o diretor vêm do centro marcado como departamento na ficha. Cadastros legados sem esse vínculo usam os responsáveis já cadastrados. Falta de responsável não é uma aprovação: a etapa permanece pendente. Depois de corrigir o departamento, o RH usa **Atualizar responsáveis** no pedido. Essa ação lê o cadastro do departamento; não permite escolher um aprovador arbitrário.

## Cancelamento

O solicitante pode cancelar em qualquer etapa pendente, inclusive após as aprovações intermediárias. Após a decisão final ele não pode mais cancelar por conta própria, mesmo sendo RH/Admin. Outra pessoa do RH pode tratar um cancelamento administrativo de pedido aprovado, com justificativa. A transação impede aprovar um pedido já cancelado ou aplicar metade dos seus efeitos.

## Calendários e horas

Antes da aprovação final não há evento no calendário pessoal nem convite. Depois da aprovação:

- Folga: solicitante, RH e gerente.
- Férias: solicitante, RH, gerente e diretor.

Os calendários pessoais internos usam os participantes do pedido. Pessoas que acumulam papéis aparecem uma única vez. A visão compartilhada da equipe e a consulta geral do RH continuam disponíveis conforme as permissões existentes.

Os convites externos entram na fila de e-mail. O endereço `rh_email_geral`, configurado pelo Admin em Regras gerais, representa o calendário do RH; sem esse endereço, usa-se o e-mail de quem aprovou como RH quando ele é conhecido. A entrega depende do SMTP configurado. Folgas com blocos geram eventos por faixa real, sem incluir almoço ou intervalos. Férias geram o período completo e a carta já existente. Cancelamento administrativo de pedido aprovado envia `METHOD:CANCEL` para retirar os mesmos eventos.

Os blocos de uma folga usam uma série com o mesmo UID, `RDATE` e exceções `RECURRENCE-ID`, conforme o [protocolo iTIP (RFC 5546)](https://www.rfc-editor.org/rfc/rfc5546.html). Assim, há um convite por destinatário; o cancelamento da série retira todas as faixas.

As horas de uma folga pendente ficam reservadas, sem débito definitivo. O débito é criado na aprovação final e respeita cada data/bloco. Cancelamento administrativo estorna os débitos. Duplicar uma requisição não repete as horas, o convite ou as marcações.

## Publicação

O pacote de código inclui a migração `078_rh_fluxo_pedidos.sql`. Para atualizar o servidor sem reimportar os arquivos antigos, use `deploy/importar-rh.ps1 -SomenteCodigo`. A atualização faz backup e mantém os dados existentes.
