# Revisão de duplicidades de navegação e cadastros

Escopo: registro de páginas, menu lateral, formulários e rotas do repositório.
Esta revisão não consulta nem mescla os registros do banco de produção.

## Páginas únicas por tarefa

- Contas a pagar (`#/pagamentos`): um seletor alterna compras, contas avulsas/recorrentes e a visão consolidada. Não existe mais uma aba ou item de navegação independente para Títulos a pagar.
- Reembolsos (`#/reembolsos`): acesso único na lateral, sem repetir a entrada nas abas de Contas a pagar.
- Aprovações (`#/aprovacoes`): central de compras, reembolsos e alçadas de pagamentos. A opção Pagamentos só aparece para quem tem acesso ao Financeiro. A página financeira de aprovações foi incorporada à central, preservando os pedidos pendentes e decisões.
- Caixa e bancos (`#/fin-bancos`): contas/movimentos, histórico de liquidações e arquivos de pagamentos são visões da mesma página.
- Endereços antigos `fin-pagar`, `fin-aprovacoes`, `fin-baixas` e `fin-comprovantes` abrem essas páginas nas respectivas visões. Não aparecem na navegação como páginas separadas.

Compras e reembolsos aparecem na visão consolidada por vínculo, mas o pagamento, cancelamento e renegociação continuam na origem. Não podem ser selecionados para outra baixa em lote no consolidado.

| Área | Constatação | Tratamento |
| --- | --- | --- |
| Fornecedores | Havia criação independente em Suprimentos e no cadastro de pessoas do Financeiro. | Suprimentos é o cadastro de identificação. Ao lançar uma conta, a lista usa os fornecedores dessa origem. O vínculo financeiro é criado na mesma transação, mantendo os IDs históricos. A API antiga de criação financeira também reutiliza ou cria o fornecedor no cadastro central, em vez de criar uma identidade isolada. |
| Clientes | A página misturava clientes, fornecedores e colaboradores sob o mesmo título. | O acesso principal passa a ser Clientes. Dados de pagamento e histórico dos demais favorecidos ficam como opções secundárias, sem outro botão de cadastro de fornecedor/colaborador. A legenda solicitada foi removida. |
| Contato de fornecedores | O formulário financeiro exibia campos cuja alteração o servidor ignorava por pertencerem à origem. | Retirados da edição financeira de registros vinculados. Nome, documento, contato e situação exibidos vêm da origem. Dados bancários e padrões financeiros continuam no complemento financeiro. |
| Colaboradores | A identificação já existe em ADM › Acessos. | Não há criação de colaborador na interface de Clientes. Registros financeiros anteriores e vínculos de pagamentos são preservados. |
| Áreas e projetos | O Financeiro exibia botões para criar outra área ou projeto, paralelos a Centros de custo. | Criação direcionada ao cadastro central. No Financeiro, projetos vinculados oferecem somente o padrão financeiro; cadastros antigos permanecem editáveis para não perder dados. As rotas antigas de criação financeira continuam disponíveis por compatibilidade, sem botões na interface. |
| Cobranças | Aba chamava uma rota ainda sem implementação, mascarando o erro como lista vazia. | Aba removida até existir funcionalidade real. |
| Contas a pagar e títulos | Compras a pagar, reembolsos e títulos consolidados apresentam registros relacionados. | Visões com finalidades distintas: as telas de origem pagam compras/reembolsos; os títulos consolidam dívidas e permitem lançamentos diretos. Não duplicar pagamentos nem apagar registros para simplificar o menu. |
| DRE, caixa, gastos e orçamento | Relatórios compartilham lançamentos, mas apuram competência, movimentação bancária, despesas e metas de formas diferentes. | Mantidos, organizados em seções. Não representam cadastros ou pagamentos duplicados. |
| Configurações e indicadores | Existem opções gerais, financeiras e de manutenção. | Mantidas por responsabilidade e permissão: parâmetros do sistema, fechamento financeiro e regras de manutenção têm efeitos diferentes. Os nomes no menu identificam a área. |
| Projetos e ativos | Serviços/inventário/manutenção e resultados/imobilizado financeiros usam nomes relacionados. | Mantidos: execução do serviço, controle físico, ordens de manutenção e depreciação são responsabilidades diferentes. |
| Calendários | Havia o calendário único do ADM e os de Compras e Manutenção. | Desde 08/12/2026 um só (`#/calendario`), para todos, em camadas por pessoa. `calendario-geral` e `manutencao-calendario` levam a ele. |
| Inspeções | Havia Minhas inspeções, Suprimentos › Inspeções e a única do ADM. | Desde 08/12/2026 uma só (`#/inspecoes`): aba Minhas para todos e Todas para Suprimentos e Estoque. `minhas-inspecoes` e `inspecoes-geral` levam a ela. |
| Centros de custo e Vouchers | O ADM via Centros de custo e Vouchers no menu ADM; o Financeiro via Centros de custo (gastos). | Desde 08/12/2026 um item só (`#/centros-gastos`, abas Gastos, vouchers e tetos / Cadastro) para Financeiro e ADM; `vouchers` leva a ele, com Ver vigências do voucher. |
| Endereços antigos | Financeiro teste, clientes-fornecedores, FAQ/manual de manutenção e meus-reembolsos apontam para telas atuais. | Aliases de compatibilidade, sem outro item no menu. Favoritos antigos continuam funcionando. |

Não foram apagados fornecedores, clientes, colaboradores, títulos, centros de custo ou comprovantes.
Registros antigos sem vínculo podem conter duplicidades reais; identificá-las exige consultar os dados,
conferir documentos e referências e planejar a associação. Não é seguro mesclar apenas pelo nome.
