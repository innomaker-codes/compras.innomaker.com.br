# Virada do Financeiro para os registros reais

Depois da virada, cada compra e cada reembolso aprovado vira uma conta a pagar no Financeiro.
Os pagamentos continuam sendo feitos em **Contas a pagar** (`#/pagamentos`) e **Reembolsos**
(`#/reembolsos`), como hoje (comprovante, anular, estorno). Cada pagamento entra sozinho no caixa,
na conciliação e na DRE, pelo banco e pela linha da DRE escolhidos por quem paga.

Quem usa: a área Financeiro e o ADM. O perfil de cada pessoa (Administrador, Financeiro, Aprovador,
Consulta) é definido pelo ADM em **ADM › Acessos**.

## Quem decide o quê

| O quê | Quem escolhe | Onde |
| --- | --- | --- |
| Forma de pagamento (Pix, boleto…) | Quem compra (Suprimentos) | Na compra. Quem paga pode trocar. |
| Banco de onde sai o dinheiro | Quem paga (Financeiro) | No formulário de pagamento: primeiro o banco, depois a forma. Só aparecem as formas que o banco aceita. |
| Formas que cada banco aceita | Financeiro | Caixa e bancos › editar a conta. Uma forma pode estar em vários bancos. |
| Categoria do item | Quem compra | Na compra. Não decide a DRE. |
| Linha da DRE | Quem paga | No formulário de pagamento. Projeto já vem em Custos de projetos (4.10.01), dá para trocar. No reembolso, cada despesa tem a sua linha. |
| Bem (ativo) | Inventário | Itens "Ativo / Bem permanente" e equipamentos de manutenção. O Financeiro completa valor, data e vida útil. |

Enquanto ninguém escolhe a linha, a conta fica em **A classificar** (4.99.01) e aparece em Acertos.
Bem comprado em 2026: quem paga escolhe uma linha de imobilizado (1.50.x) e depois o Financeiro completa
os dados em **Bens e depreciação**, ligando à conta a pagar da compra.

## Acertos (Financeiro › Acertos)

Lista o que falta para o caixa e a DRE ficarem certos, com ações em lote (marque vários e resolva de uma vez):

- **Pagamentos sem banco**: os pagamentos já feitos desde 01/01/2026 sem dizer de qual banco saiu o
  dinheiro. Filtra por forma e mês; o banco escolhido precisa aceitar a forma de todos os marcados.
  Eles só entram no caixa depois de ter o banco.
- **Contas sem linha da DRE**: compras e despesas de reembolsos de áreas ainda "a classificar". A
  categoria do item aparece só como pista.
- **Não entraram no Financeiro**: o motivo e o botão **Tentar de novo**.

O número ao lado de Acertos no menu soma os três.

## O que nunca é apagado

- Compras, pagamentos, reembolsos, despesas e documentos (são só lidos; o script confere antes e depois).
- Plano de contas (inclusive as contas criadas nos testes), contas bancárias, clientes, fornecedores,
  áreas, projetos, contas recorrentes, orçamentos, regras do extrato, bens, arquivos e comprovantes
  enviados, todas as configurações e o histórico de alterações.
- Bens cadastrados só no Financeiro antes desta regra continuam guardados; em Bens e depreciação há o
  botão **Ligar a item do Inventário**.

A limpeza tira só os **lançamentos feitos durante os testes**: contas a pagar e a receber, pagamentos e
recebimentos, movimentos de caixa, razão, extratos, conciliações, transferências, aprovações e as
tabelas da simulação antiga. Antes de gravar, o script salva um backup completo do banco e uma cópia em
JSON de todas as tabelas do Financeiro em `~/backups/compras`.

## Regras do histórico (início em 01/01/2026)

- Compras e reembolsos ainda em aberto entram como contas a pagar, seja qual for a data.
- Pagamentos feitos a partir de 01/01/2026 entram no caixa quando têm banco. Os que não têm ficam em
  Acertos até alguém escolher o banco (não impedem a ligação).
- Pagamentos de antes de 01/01/2026 só abatem a dívida; não entram no caixa de 2026.
- Linha da DRE: compras e reembolsos de projeto vêm em **Custos de projetos** (4.10.01). Os de áreas
  ficam em **A classificar** (4.99.01) até a linha ser escolhida em Acertos.
- Compras para estoque são despesa na data da compra.
- Receitas, salários, aluguel, impostos etc. de 2026 entram depois, pela planilha.

## Passo a passo no servidor

1. **Publicar esta versão** como de costume (as migrações 049 a 051 rodam sozinhas). Não usar
   `docker compose down -v` nem a carga de demonstração.

2. **Conferir** (não grava nada; pode repetir quantas vezes quiser):

   ```sh
   sh ~/apps/compras/deploy/importacao/financeiro-real.sh conferir
   ```

   Mostra: (1) os lançamentos de teste que a limpeza tiraria, com exemplos, e o que fica;
   (2) as contas bancárias, a data do saldo inicial e as formas que cada uma aceita; (3) os pagamentos de
   2026 sem banco (vão para Acertos); (4) o que entra no Financeiro, mês a mês; (5) o que ainda impede a ligação.

3. **Limpar os testes** (uma vez). Confira o item 1 da conferência: se houver lá algo real, avise antes.

   ```sh
   sh ~/apps/compras/deploy/importacao/financeiro-real.sh limpar
   ```

   Pede `SIM`, faz o backup e a cópia, e só então limpa. No fim, mostra o comando para desfazer.

4. **Ajustar na tela** (Financeiro, com o perfil Administrador), em Caixa e bancos:
   - o saldo inicial de cada conta em **31/12/2025**;
   - as formas de pagamento que cada conta aceita.

5. **Conferir de novo** (passo 2) até aparecer `Resultado: pronto para ligar`.

6. **Ligar** (uma vez):

   ```sh
   sh ~/apps/compras/deploy/importacao/financeiro-real.sh ligar 2026-01-01
   ```

   Se, entre a limpeza e a ligação, alguém lançou à mão contas reais no Financeiro (por exemplo,
   receitas), use `ligar 2026-01-01 manter` para mantê-las. Sem `manter`, o script para e não grava nada.

7. **Acertar o histórico** em Financeiro › Acertos: o banco dos pagamentos de 2026 e a linha da DRE das
   contas de áreas. Depois, confira Contas a pagar, Reembolsos, Caixa e bancos, DRE e relatórios.

Guarde os arquivos de `~/backups/compras` também fora do servidor.

## Depois de ligado

- Pagamento novo pede o banco (que precisa aceitar a forma) e a linha da DRE. Sem eles, não grava.
- Anular um pagamento estorna o caixa; a devolução do fornecedor e o estorno de reembolso entram como
  dinheiro recebido. Trocar o banco, a data ou o valor de um pagamento estorna a baixa anterior e lança
  outra. Nada é apagado: correções são sempre por estorno.
- Não existe limpeza nem botão de zerar depois de ligado.
- Por enquanto o ADM pode registrar o pagamento de um reembolso dele mesmo; aprovar ou pedir correção
  do próprio reembolso continua bloqueado.
- Não há integração com bancos, mensagens ou Open Finance: a tela de integrações foi retirada.
