# Central de Aprovações

Todas as abas usam **Para aprovar** e **Já decidi**: Compras, Reembolsos, Horas, Folgas e férias (incluindo ajustes de ponto), Folha do mês, Calendário e Pagamentos. Pagamentos continua condicionado ao acesso ao Financeiro. Folha e Calendário permanecem no seletor mesmo quando não há pendências, permitindo consultar o histórico.

**Para aprovar** mantém os fluxos e as permissões existentes. **Já decidi** é uma consulta sem ações de aprovação ou recusa. Mostra data, item, pessoa, decisão, etapa, situação atual e motivo. A decisão de uma etapa permanece no histórico mesmo quando a solicitação aguarda outra aprovação.

Compras e Reembolsos mantêm os históricos já existentes. As outras categorias consultam `/api/aprovacoes/historico?tipo=...`. Horas, RH, folha e calendário usam as decisões registradas na auditoria pelo ID do usuário conectado; pagamentos usam `fin_aprovacoes.decidido_por`. Consultas, solicitações, cancelamentos e registros automáticos sem decisão identificada não são atribuídos ao usuário como decisões. Nomes iguais não dão acesso ao histórico de outra pessoa. Não são retornados os documentos completos de antes/depois da auditoria.

A leitura da auditoria usa contexto de sistema apenas após restringir os tipos aceitos e sempre fixa o usuário pelo login. A resposta contém somente os campos necessários ao histórico pessoal. Não recebe um aprovador arbitrário por parâmetro. Não altera os registros, a aprovação ou os efeitos financeiros dos pedidos.
