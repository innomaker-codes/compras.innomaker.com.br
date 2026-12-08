# Virada para o Financeiro oficial

Contas a pagar (`#/pagamentos`) e Reembolsos (`#/reembolsos`) continuam nos mesmos endereços,
com os registros e comprovantes originais. As novas telas ficam na seção Financeiro.
O grupo Compras_Financeiro e o ADM acessam o módulo; o ADM define o perfil em Acessos.
Favoritos antigos de Financeiro teste continuam funcionando como aliases, com as permissões oficiais.

## O que acontece com os registros

A migração 049 prepara os vínculos, mas não ativa a importação por conta própria.
Quando ativada, a integração cria títulos e baixas em `fin_*`, identificados pela origem
(`compra:ID`, `reembolso:ID:categoria`, `pagamento:ID`). Reprocessar não cria outra cópia.
As telas de compras e reembolsos continuam sendo a origem de seus pagamentos.
Um título vinculado deve ser pago na tela de origem, evitando baixa dupla.

A data de início determina quais pagamentos entram no caixa. Pagamentos anteriores continuam
no histórico original e são abatidos das dívidas importadas. Dívidas antigas ainda em aberto
também entram. Assim, escolher uma data recente não importa toda a movimentação passada para
a DRE e o fluxo daquele período. O saldo inicial bancário precisa corresponder à data de corte.

## Procedimento no servidor

Para incluir **todo o histórico disponível**, use `--todo-historico` no lugar de `--inicio=AAAA-MM-DD`.
O script escolhe automaticamente a data mais antiga das compras, pagamentos e despesas de reembolso.
Pagamentos legados sem data continuam preservados no histórico original e abatem a dívida; não se inventa
uma data para incluí-los no caixa. Confira os saldos iniciais das contas para não contar novamente um
saldo que já inclui essas movimentações históricas.

Prévia de todo o histórico:

```sh
docker compose exec app node scripts/financeiro-oficial.js --todo-historico
```

Depois de conferir a prévia, os saldos e o backup:

```sh
docker compose exec app node scripts/financeiro-oficial.js --todo-historico --aplicar
```

1. Programar uma janela de manutenção e parar as gravações de usuários. Fazer backup completo
   do PostgreSQL **e dos arquivos de documentos**, e guardar uma cópia recuperável fora do servidor.
   Conferir o procedimento de restauração antes de prosseguir.
2. Publicar o código e aplicar as migrações normalmente, preservando o volume do PostgreSQL.
   Não usar `docker compose down -v`, seed de demonstração ou rotinas de limpeza.
3. Em Financeiro › Ajustes › Compras e reembolsos, definir a conta bancária de
   cada forma de pagamento e revisar as categorias da DRE. Cadastrar as contas e saldos de abertura.
4. Identificar lançamentos já existentes no antigo módulo de teste. **Nada é apagado automaticamente.**
   O procedimento bloqueia por padrão se já houver títulos; revisar sua origem e possíveis
   duplicidades manuais. Só acrescentar `--manter-lancamentos` se eles devem fazer parte do oficial.
5. Escolher a data de corte e executar a prévia (substituir AAAA-MM-DD pela data escolhida):

   ```sh
   docker compose exec app node scripts/financeiro-oficial.js --inicio=AAAA-MM-DD
   ```

   A prévia executa dentro de uma transação e desfaz tudo ao final. Ela confere as assinaturas dos
   registros de compras, pagamentos, reembolsos, despesas e documentos. Erros ou pendências
   também desfazem a transação. Não cria backup: ele é obrigatório no passo 1.
6. Conferir a prévia, os saldos e a data. Para confirmar, repetir com `--aplicar`:

   ```sh
   docker compose exec app node scripts/financeiro-oficial.js --inicio=AAAA-MM-DD --aplicar
   ```

7. Conferir quantidades, valores em aberto, pagamentos parciais, cancelamentos e comprovantes
   nas duas telas originais e nos títulos vinculados. Conferir saldos bancários, caixa e DRE.
   Resolver as classificações pendentes antes de usar os relatórios para fechamento.

Após ativado, novos eventos são sincronizados na transação da gravação. Pagamento sem conta bancária
válida é recusado; outros erros ficam em Configurações › Compras e reembolsos para correção e
reprocessamento. A ativação não deve ser repetida; não existe botão de zerar o módulo oficial.

Integrações externas de bancos, mensagens e Open Finance permanecem demonstrativas.
Promover o módulo não cria uma conexão bancária nem habilita envio externo.
