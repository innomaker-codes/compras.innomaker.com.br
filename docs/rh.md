# RH

A Central de RH hoje está no "Sistema Innomaker", outro sistema com login e banco próprios. Ela vem
para este sistema (decisão de 09/12/2026, ver [engenharia.md](engenharia.md)). O porte é um
projeto à parte: as decisões ficam aqui e o código só começa quando todas estiverem fechadas.

## Decisões

09/12/2026:

| Assunto | Decisão |
|---|---|
| Quem cuida | Só o grupo RH vê e altera o RH de todos. O grupo do login (Authelia) se chama `RH`. |
| Funcionário | Cada pessoa vê as próprias horas e o próprio banco de horas e pede folga e férias. Quem aprova e altera é o grupo RH. |
| Cadastro | O RH cadastra os funcionários e define o salário mensal de cada um. |
| Folha do mês | No fim do mês, a folha (salários daquele mês) vai para o Diretor aprovar. Depois de aprovada, o Financeiro recebe em Contas a pagar. |
| Valor da hora (HH) | O custo da hora de cada pessoa nos projetos sai do salário mensal cadastrado pelo RH. O Financeiro e o ADM não cadastram mais o valor da hora. |

## O que foi feito (09/12/2026)

- Valor da hora: salário mensal ÷ 220 (adotado). Aumento vale a partir da data dele e não muda o
  passado. O cálculo fica numa função do banco que não mostra o salário a quem não é do RH.
- Central de RH (grupo RH): funcionários (vínculo, Gestor, Diretor, jornada, salário com data de
  início, pessoa no PontoFácil), banco de horas de todos (ajustes no saldo com motivo), todos os
  pedidos, os ajustes de ponto, folha do mês e configurações (quem aprova a folha).
- Meu RH (todos): banco de horas do mês, pedidos (férias de 15 dias depois de um ano, folga que usa
  o saldo, atestado e dia de prova com documento) e as horas nos projetos.
- Pedidos: RH → Gestor → Diretor, sem aprovar o próprio pedido. Folga aprovada desconta do banco;
  cancelada, devolve.
- Folha: o RH gera, o Diretor aprova (Aprovações › Folha do mês), e cada salário vira um título em
  Contas a pagar (conta 4.21.01, ou 4.21.02 para estágio), com vencimento no 5º dia útil.
- Hora extra em fim de semana e feriado conta em dobro (menos para estagiário).

## Ponto pelo PontoFácil (09/12/2026)

| Assunto | Decisão |
|---|---|
| De onde vem o ponto | Do PontoFácil (o totem com QR, em innomaker.chronosagency.cloud). O sistema lê as batidas a cada 10 minutos (`PONTO_MINUTOS`) e o RH tem "Atualizar agora". Ninguém lança ponto à mão no sistema. |
| Quem é quem | O RH liga cada funcionário à pessoa do PontoFácil (cadastro do funcionário). Quem tem o mesmo e-mail já entra ligado. Sem vínculo, a pessoa aparece como "sem vínculo com o PontoFácil". |
| Ajuste do ponto | A própria pessoa pede no Meu RH (⋯ do dia › Pedir ajuste do ponto): incluir uma batida que faltou, corrigir hora ou tipo, ou tirar uma batida a mais, com motivo (e comprovante, se tiver). Um pedido pendente por batida; sem data futura. |
| Quem decide | O RH (o próprio pedido de alguém do RH, só o ADM). Aprovado, a correção vai para o PontoFácil com o motivo e quem aprovou, e a batida local é atualizada; se o PontoFácil não responder, o pedido continua pendente. Recusar pede motivo. A pessoa é avisada. |
| Senha | O endereço, o usuário e a senha ficam só no .env do servidor (`PONTO_URL`, `PONTO_USUARIO`, `PONTO_SENHA`), nunca no repositório. Use um usuário administrador só para a integração. |

## Ainda não trazido do Sistema Innomaker

- Desligamento com termos, documentos do funcionário e avaliações.
- Quem vê o custo de HH por pessoa: hoje o Gerente vê o custo das horas de cada tarefa (horas ×
  valor da hora), o que deixa deduzir o valor da hora. Se for preciso esconder, mostrar só o total.

## Como encaixa

- A folha (Diretor aprova, Financeiro paga) e o rateio do HH por projeto são coisas diferentes. A
  folha paga o salário. O rateio só passa o custo das horas para o projeto (débito em custo de
  mão de obra do projeto, crédito na conta redutora da despesa de pessoal), sem mudar o salário
  nem o total da DRE.
- Enquanto o porte do RH não chega, o Engenharia precisa do valor da hora para mostrar o custo de
  HH. Esse cadastro provisório passa a ser do grupo RH, já no formato de salário mensal com data
  de início.
