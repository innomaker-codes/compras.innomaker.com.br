# Lembretes automáticos por e-mail

Horários de Brasília. O sistema confere as rotinas a cada minuto. Para os lotes diários e semanais, se o servidor estiver desligado no horário, a rotina roda na primeira verificação posterior elegível. O registro de última execução evita a repetição normal na mesma data.

| Rotina | Quando é verificada | Conteúdo e destinatários |
| --- | --- | --- |
| Aprovações paradas | Diariamente a partir das 9h, por padrão | Itens e listas previstas aguardando decisão. O padrão é incluir a pendência a cada 2 dias úteis, até 5 lembretes; depois, avisa quem enviou e o ADM. O lembrete vai ao aprovador e substitutos; sem aprovador ativo, ao ADM. |
| Pendências semanais | Segunda-feira a partir das 9h | Aprovações, itens devolvidos para correção e pendências de Suprimentos, conforme os papéis da pessoa. Pode ser desativada. |
| Manutenção preventiva | Diariamente a partir das 9h | Abre as OMs preventivas previstas para os próximos 7 dias e avisa a gestão de manutenção. |
| Engenharia | Diariamente a partir das 9h | Tarefas atrasadas e compras que podem atrasar tarefas, para responsável e Gerente do projeto. Repete o aviso de atraso somente quando as datas voltam a torná-lo elegível. |
| Empréstimos LAVA | Devoluções próximas: a cada minuto. Cobranças de atraso: a partir das 9h | Avisa quando faltam até 30 minutos para a devolução; em atraso, uma vez por dia por empréstimo. O usuário recebe seus avisos; em atraso, os responsáveis pelo estoque e o ADM também recebem. |

## Como os lotes funcionam

Cada execução de cada rotina reúne seus avisos em **um único e-mail por destinatário**, com títulos, detalhes e links. Por exemplo, 20 aprovações elegíveis geram um e-mail com 20 entradas para o aprovador. Se a pessoa acumula papéis, o lote semanal reúne no mesmo e-mail suas aprovações, correções e pendências de Suprimentos.

Os lotes são separados por rotina, mas todas as rotinas diárias começam a partir do mesmo horário: 9h por padrão. Na segunda-feira, o semanal também usa esse horário. No LAVA, o lote reúne os avisos elegíveis naquela rodada de verificação; não se espera pelo horário diário para avisar de uma devolução próxima.

O sino do site continua recebendo cada notificação individual. Cada pessoa só recebe os itens destinados a ela; os destinatários não são colocados juntos em um e-mail coletivo. Rotinas sem avisos não geram e-mail vazio.

As notificações e o e-mail consolidado são gravados na mesma transação dos marcadores da rotina. Uma falha desfaz a gravação; o processamento da fila mantém as tentativas de envio existentes. O envio da fila a cada minuto, limitado a 30 mensagens por processamento, é apenas transporte; cada mensagem de lembrete já é um resumo em lote.

As notificações decorrentes de ações no sistema, como decisões de aprovação, pagamentos, mensagens e convites com anexos, seguem seus fluxos próprios; esta alteração agrupa os lembretes automáticos descritos na tabela.

## Configuração

Em ADM › Configurações › Regras gerais, o bloco **Lembretes e rotinas** destaca o horário comum. O botão **Alterar horário** abre a escolha entre 00:00 e 23:00, com motivo obrigatório e registro no histórico. O novo horário vale nas próximas verificações e não repete rotinas já executadas naquele dia. A migração 081 define o horário inicial como 9h também nas instalações existentes.

O mesmo bloco permite ajustar os dias úteis entre lembretes de aprovação, o máximo de lembretes e ativar/desativar o semanal. Os padrões são 2 dias úteis, 5 lembretes, 9h e semanal ativado. As datas dos lembretes de aprovação contam segunda a sexta; o cálculo atual não desconta feriados. A limpeza diária também respeita o horário comum; fila de e-mails, sincronização de ponto e processamento de integrações continuam periódicos.

Para entregar por e-mail, é necessário SMTP configurado no ambiente e rotinas ativas (`ROTINAS` diferente de `off`). Sem SMTP, a fila registra a mensagem como simulada; com SMTP, usa as tentativas existentes e permite ao ADM consultar falhas em Configurações › E-mails.
