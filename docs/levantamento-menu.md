# Levantamento do menu (09/12/2026)

> Documento histórico de 09/12/2026. As descrições de implementação e permissões abaixo não são o estado atual: já existem cronogramas/tarefas de Engenharia e as concessões manuais de áreas em ADM foram removidas. A palavra “completo” neste levantamento não significa homologado. Para o planejamento vigente, consulte o [plano de finalização](plano-finalizacao-erp.md) e a [matriz de homologação](homologacao-erp.md).

Comparação entre o que o site tem hoje e a estrutura de menu pedida:
Comercial, Solicitações, Aprovações, Engenharia, Operação, Suprimentos, Financeiro, Sua conta,
Administração do sistema e Configuração.

Hoje o menu tem os grupos Minhas, Manutenção, Suprimentos, Financeiro e ADM, com Consulta solta
no alto e Manual e FAQ no pé.

## Quem vê o Financeiro

**O menu Financeiro inteiro** (Visão geral, Contas a pagar, Reembolsos, Acertos, Contas a receber,
Caixa e bancos, Planejamento, DRE e relatórios, Ajustes, Centros de custo) abre para quem tem a área
Financeiro. A área vem de três jeitos:

- grupo **Grupo_Financeiro** do login;
- **ADM** (grupo sac_admin);
- área extra dada em **ADM › Acessos**.

O servidor também exige a área: sem ela, nenhuma rota do Financeiro responde.

**Dentro do Financeiro, o perfil decide o que a pessoa faz** (escolhido em ADM › Acessos):

| Perfil | O que faz |
|---|---|
| Administrador | Tudo, inclusive Ajustes. Padrão do ADM. |
| Financeiro (operador) | Paga, anula, estorna e lança. Padrão de quem tem a área. |
| Aprovador / Diretoria | Olha tudo e só aprova pagamentos. |
| Só leitura | Só olha. |

Cadastro de clientes e fornecedores e a decisão sobre vouchers ficam só com o ADM.

**Quem não tem a área vê só pedaços de dinheiro:**

- Todos: os próprios reembolsos (Solicitações › Reembolsos).
- Gerente, Diretor e substituto: aprovam reembolsos; veem os números do projeto e a Consulta
  (valores e pagamento) só dos centros de que cuidam.
- Suprimentos e Consulta: veem os valores de todas as compras na Consulta, mas não os números dos
  projetos.
- A aba Pagamentos de Aprovações: só quem tem a área Financeiro.

Ponto de atenção: o perfil **Aprovador / Diretoria** só vale para quem também tem a área
Financeiro. Um Diretor fora do grupo Grupo_Financeiro não vê a fila de pagamentos para aprovar.

Os nomes de cada pessoa, com áreas e perfil, ficam em ADM › Acessos.

## O que existe e o que falta

| Grupo pedido | O que já existe (e onde está hoje) | O que falta ou está espalhado |
|---|---|---|
| **Comercial** | Clientes (no ADM), Contas a receber (no Financeiro), aba Visão do cliente dentro do projeto | Não existe grupo. Não há propostas, orçamentos, oportunidades nem contratos. |
| **Solicitações** | Solicitações (compras, rascunhos, reembolsos), Nova solicitação, pedir manutenção (Minhas › Manutenção), pedir empréstimo (Empréstimos LAVA) | Tudo existe, mas em três itens diferentes do menu. |
| **Aprovações** | Aprovações, com as abas Compras, Reembolsos e Pagamentos | Mudanças de centro de custo e voucher que o ADM decide ficam em Centros de custo, fora de Aprovações. |
| **Engenharia** | Serviços (projetos): lista de materiais prevista e não prevista, revisões, subprodutos, cotações da lista, dashboard | Não existe grupo; Serviços está em Minhas. Não há cronograma, tarefas, documentos técnicos nem desenhos. Pesquisa em [engenharia.md](engenharia.md). |
| **Operação** | Inventário (com Etiquetas e Locais), Empréstimos LAVA, Inspeções, Calendário, Manutenção (Painel de ativos, Ordens, Planos preventivos, Indicadores) | Não existe grupo; está dividido entre Minhas e Manutenção. |
| **Suprimentos** | Cotações, Comprar, Acompanhamento, Fornecedores; Consulta (solta no alto) | Completo. Falta decidir se Consulta e Inventário voltam para cá. |
| **Financeiro** | Os 10 itens acima | Completo. |
| **Sua conta** | Nome e e-mail no topo, tema claro ou escuro, som | Não existe tela. Não há botão Sair (o servidor tem a saída em /sair, mas nenhum botão leva até ela). Não dá para ver as próprias áreas nem escolher os avisos por e-mail. |
| **Administração do sistema** | ADM: Indicadores, Acessos, Importações; dentro de Configurações: E-mails, Auditoria | Existe, misturado com Configuração e com Clientes. |
| **Configuração** | Configurações (regras gerais, Categorias e unidades, Locais de estoque); Financeiro › Ajustes; Plano de contas e recorrências; Centros de custo › Cadastro | Está em três lugares: ADM, Financeiro e Centros de custo. |

Manual, FAQ, Início, busca e sino de avisos não estão na lista pedida: continuam no pé e no topo.

## Decisões pendentes

1. Comercial: só reunir o que existe (Clientes, Contas a receber) ou criar telas novas (propostas,
   orçamentos, contratos)?
2. Engenharia e Operação: quais telas vão em cada um?
3. Sua conta: o que entra (sugestão: Sair, áreas e perfil da pessoa, tema e som)?
4. Configuração: uma tela só ou cada área com os próprios ajustes, com um índice em Configuração?
5. Grupos do menu: cada grupo só para quem usa, ou todos veem todos os grupos e só as telas
   permitidas?
