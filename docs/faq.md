# FAQ e Manual do site

## Onde ficam
- No pé do menu lateral, para todos: **Manual** em cima e **FAQ** logo abaixo.
- O livro do topo saiu. Os itens FAQ e Manual do menu Manutenção também saíram. Os endereços
  antigos (`#/manutencao-faq` e `#/manutencao-manual`) continuam abrindo o FAQ e o Manual.
- Há um manual só (`#/manual`). As seções de Manutenção fazem parte dele.

## Assuntos e quem cuida
"Quem cuida" inclui e edita as perguntas do assunto e responde as perguntas enviadas sobre ele.
O ADM cuida de todos os assuntos.

| Assunto          | Quem cuida                                               |
|------------------|----------------------------------------------------------|
| Compras          | Suprimentos                                              |
| Estoque          | Estoque e Suprimentos                                    |
| Empréstimos LAVA | Estoque e Suprimentos                                    |
| Reembolso        | Financeiro                                               |
| Financeiro       | Financeiro                                               |
| Manutenção       | gestão de manutenção (grupo Grupo_Manutencao recebido no login) |
| Geral            | ADM                                                      |

- As perguntas de manutenção que já existiam viraram o assunto Manutenção.
- Equipamento e categoria só existem no assunto Manutenção. Essas perguntas continuam aparecendo
  na OM e na ficha do equipamento (QR).
- Quem atendeu uma OM finalizada pode usar "Transformar em FAQ", mesmo fora do grupo de técnicos.

## Não achei: enviar pergunta
- Qualquer pessoa escolhe o assunto e escreve a dúvida, com detalhes opcionais.
- Quem cuida do assunto recebe o aviso no sino e vê a pergunta na aba **Para responder**.
  Se ninguém cuida do assunto, a pergunta vai para o ADM.
- A resposta vai para quem perguntou: aviso no sino e aba **Minhas perguntas**.
- Quem responde pode também **publicar no FAQ** (é opcional). Pode reescrever a pergunta e a
  resposta antes de publicar.
- Se a pergunta chegou no assunto errado, quem cuida usa **Mudar assunto**. Quem cuida do novo
  assunto é avisado.
- O item FAQ do menu mostra quantas perguntas estão sem resposta nos assuntos de que a pessoa cuida.

## Banco
- Migração `036_faq_geral.sql`:
  - a tabela `manutencao_faq` passa a se chamar `faq` e ganha a coluna `assunto`;
  - a tabela nova `faq_perguntas` guarda as perguntas enviadas.
- Rotas: `GET /api/faq/papel`, `GET/POST /api/faq`, `PUT /api/faq/:id`,
  `GET/POST /api/faq/perguntas`, `POST /api/faq/perguntas/:id/responder` e
  `POST /api/faq/perguntas/:id/assunto`.
