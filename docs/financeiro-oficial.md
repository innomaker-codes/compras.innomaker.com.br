# Virada do Financeiro para os registros reais

Depois da virada, cada compra e cada reembolso aprovado vira uma conta a pagar no Financeiro.
Os pagamentos continuam sendo feitos em **Contas a pagar** (`#/pagamentos`) e **Reembolsos**
(`#/reembolsos`), como hoje (comprovante, anular, estorno). Cada pagamento entra sozinho no caixa,
na conciliação e na DRE, pela conta bancária escolhida no formulário.

Quem usa: a área Financeiro e o ADM. O perfil de cada pessoa (Administrador, Financeiro, Aprovador,
Consulta) é definido pelo ADM em **ADM › Acessos**.

## O que nunca é apagado

- Compras, pagamentos, reembolsos, despesas e documentos (são só lidos; o script confere antes e depois).
- Plano de contas (inclusive as contas criadas nos testes), contas bancárias, clientes, fornecedores,
  áreas, projetos, contas recorrentes, orçamentos, regras do extrato, bens, arquivos e comprovantes
  enviados, todas as configurações e o histórico de alterações.

A limpeza tira só os **lançamentos feitos durante os testes**: contas a pagar e a receber, pagamentos e
recebimentos, movimentos de caixa, razão, extratos, conciliações, transferências, aprovações e as
tabelas da simulação antiga. Antes de gravar, o script salva um backup completo do banco e uma cópia em
JSON de todas as tabelas do Financeiro em `~/backups/compras`.

## Regras do histórico (início em 01/01/2026)

- Compras e reembolsos ainda em aberto entram como contas a pagar, seja qual for a data.
- Pagamentos feitos a partir de 01/01/2026 entram no caixa, na conta bancária da forma de pagamento
  (Pix → conta X, Boleto → conta Y…), definida em Financeiro › Ajustes › Compras e reembolsos.
- Pagamentos de antes de 01/01/2026 só abatem a dívida; não entram no caixa de 2026.
- Linha da DRE: compras e reembolsos de projeto vão para **Custos de projetos** (4.10.01). Os de áreas
  seguem a tabela de categorias (Eletrônica → Materiais…), que pode ser mudada a qualquer momento. Sem
  linha definida, ficam em **A classificar** (4.99.01). O Financeiro ainda pode trocar a linha de uma conta.
- Compras para estoque são despesa na data da compra.
- Receitas, salários, aluguel, impostos etc. de 2026 entram depois, pela planilha.

## Passo a passo no servidor

1. **Publicar esta versão** como de costume (as migrações 049 e 050 rodam sozinhas). Não usar
   `docker compose down -v` nem a carga de demonstração.

2. **Conferir** (não grava nada; pode repetir quantas vezes quiser):

   ```sh
   sh ~/apps/compras/deploy/importacao/financeiro-real.sh conferir
   ```

   Mostra: (1) os lançamentos de teste que a limpeza tiraria, com exemplos, e o que fica;
   (2) as contas bancárias e a data do saldo inicial; (3) de qual conta saem os pagamentos de 2026;
   (4) o que entra no Financeiro, mês a mês; (5) o que ainda impede a ligação.

3. **Limpar os testes** (uma vez). Confira o item 1 da conferência: se houver lá algo real, avise antes.

   ```sh
   sh ~/apps/compras/deploy/importacao/financeiro-real.sh limpar
   ```

   Pede `SIM`, faz o backup e a cópia, e só então limpa. No fim, mostra o comando para desfazer.

4. **Ajustar na tela** (Financeiro, com o perfil Administrador):
   - Caixa e bancos: saldo inicial de cada conta em **31/12/2025**.
   - Ajustes › Compras e reembolsos: a conta bancária de cada forma de pagamento e a linha da DRE de
     cada categoria.

5. **Conferir de novo** (passo 2) até aparecer `Resultado: pronto para ligar`.

6. **Ligar** (uma vez):

   ```sh
   sh ~/apps/compras/deploy/importacao/financeiro-real.sh ligar 2026-01-01
   ```

   Se, entre a limpeza e a ligação, alguém lançou à mão contas reais no Financeiro (por exemplo,
   receitas), use `ligar 2026-01-01 manter` para mantê-las. Sem `manter`, o script para e não grava nada.

7. **Conferir nas telas**: Contas a pagar, Reembolsos, Caixa e bancos, DRE e relatórios. Pendências aparecem em
   Financeiro › Ajustes › Compras e reembolsos, com o motivo e o botão **Tentar de novo**.

Guarde os arquivos de `~/backups/compras` também fora do servidor.

## Depois de ligado

- Pagamento novo pede a conta bancária (vem marcada a da forma de pagamento). Sem conta, não grava.
- Anular um pagamento estorna o caixa; a devolução do fornecedor e o estorno de reembolso entram como
  dinheiro recebido. Nada é apagado: correções são sempre por estorno.
- Não existe limpeza nem botão de zerar depois de ligado.
- Por enquanto o ADM pode registrar o pagamento de um reembolso dele mesmo; aprovar ou pedir correção
  do próprio reembolso continua bloqueado.
- Integrações com bancos, mensagens e Open Finance continuam demonstrativas: nada é enviado de verdade.
