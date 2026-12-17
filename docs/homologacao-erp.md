# Matriz de homologação do ERP

Vinculada ao [plano de finalização](plano-finalizacao-erp.md), com meta em 17/06/2027. Todos os cenários começam **pendentes**. Testes automatizados auxiliam a validação, mas não substituem o uso e o aceite pelos gerentes e diretores de cada departamento.

Executar em ambiente isolado, com dados fictícios ou autorizados. Para cada cenário registrar: versão/commit, data, executor, perfil, entradas, resultado esperado, resultado observado, evidência, defeito relacionado e decisão do gerente/diretor. Não guardar senhas ou dados pessoais desnecessários nas evidências.

| ID | Área / cenário | Resultado esperado | Validador |
|---|---|---|---|
| H01 | Acesso em dois computadores de usuários | Endereço oficial, login, logout e retorno após autenticação funcionam; rede e DNS documentados. | TI + usuários afetados |
| H02 | Grupos e alçadas | Sem grupo obrigatório não entra; cada grupo acessa somente suas ações; gerente/diretor consulta sem ganhar edição indiscriminada; chamada direta ao servidor também é bloqueada. | Todos os gerentes/diretores |
| H03 | Suprimentos: solicitação até chegada | Cotação, aprovações, compra, documentação, recebimento parcial/excedente, inspeção, recusa e cancelamento mantêm histórico e quantidades corretas. | Suprimentos |
| H04 | Estoque sob Suprimentos | Entrada, reserva, saída, devolução, ajuste e inventário conciliam; repetição/concorrência não duplica saldo; consulta respeita visibilidade de valores. | Suprimentos |
| H05 | Financeiro | Contas a pagar/receber, aprovação, pagamento parcial, baixa, estorno, recorrência e conciliação mantêm saldos e trilha; perfis financeiros respeitados. | Financeiro |
| H06 | RH | Ponto, ajustes, banco de horas, folgas e férias com aprovação/recusa/cancelamento preservam saldos; aniversários não expõem data completa de nascimento. | RH |
| H07 | Manutenção | Solicitação, ordem, atribuição a funcionário/técnico, execução, materiais, preventiva e encerramento respeitam o grupo gestor e as atribuições. | Manutenção |
| H08 | Lembretes e calendário | Rotinas diárias começam no horário configurado (padrão 09h Brasília); semanais na periodicidade prevista; lote por destinatário/rotina, sem um e-mail por item; repetição não duplica execução. | ADM + gerentes |
| H09 | Marketing e leads | Campanha/origem, responsável, próxima ação, qualificação e perda ficam rastreáveis; conversão preserva origem e histórico. | Comercial/Marketing |
| H10 | Cliente, oportunidade e requisitos | Evita cliente duplicado; projeto em estudo tem escopo, requisitos revisados e responsáveis; alterações preservam revisão anterior. | Comercial + Engenharia |
| H11 | Anteprojeto e proposta | Viabilidade e estimativas alimentam proposta; alçadas, validade, revisão, recusa e aceite mantêm a versão efetivamente aceita. | Engenharia + Comercial + diretoria |
| H12 | Passagem para execução | Proposta aceita libera o projeto uma única vez; cliente, requisitos, prazo e orçamento acompanham o projeto; rascunho não gera cobrança. | Comercial + Engenharia + Financeiro |
| H13 | Projeto e protótipo | Documentos e materiais por revisão, cronograma e horas vinculados; ensaios verificam requisitos; falha gera correção/reteste. | Engenharia |
| H14 | Fabricação | Ordem usa revisão autorizada; materiais, terceiros, perdas e retrabalho conciliam com estoque e custos, inclusive execução parcial. | Engenharia + Suprimentos + Financeiro |
| H15 | Testes e entrega | Teste obrigatório pendente impede liberação; aceite identifica requisito, revisão, evidência e responsável; entrega possui documentação final. | Engenharia + Comercial |
| H16 | Pós-venda | Chamado referencia cliente/projeto/entrega; garantia, prazo e responsável são visíveis; solução e feedback técnico ficam registrados. | Comercial + Engenharia |
| H17 | Mudança ou cancelamento integrado | Alteração após aceite exige nova decisão; pedidos, reservas, custos e recebíveis afetados ficam conciliados, com reversões autorizadas. | Departamentos envolvidos |
| H18 | Backup, recuperação e atualização | Restaurar cópia em ambiente isolado, conferir registros/anexos e executar procedimento de atualização/reversão sem perder dados. | TI + responsável pelo sistema |
| H19 | Uso representativo | Pesquisas, tabelas ordenáveis, filtros, anexos e exportações funcionam com volume representativo e nos computadores usados pelas equipes; medir tempos e acordar limites. | Todos os departamentos |
| H20 | Piloto de ponta a ponta | Um caso completo percorre campanha até pós-venda, incluindo ao menos uma recusa/revisão, compra, material, custo, teste e entrega; cada departamento assina sua etapa. | Gerentes e diretores |

## Registro de execução

Copiar para cada execução, sem substituir o histórico anterior:

```text
Cenário:
Versão/commit e ambiente:
Data, executor e perfil:
Pré-condições e entradas:
Resultado esperado:
Resultado observado e evidência:
Situação: pendente / aprovado / reprovado / bloqueado
Defeito, gravidade, responsável e prazo:
Reexecução e resultado:
Aceite do gerente:
Aceite do diretor:
```

Bloqueador: perda/corrupção de dados, acesso indevido, saldo/custo incorreto sem controle ou impossibilidade de completar fluxo essencial. Impede a liberação do escopo afetado. Outros defeitos exigem classificação, responsável e prazo; uma limitação aceita precisa ter seu impacto e alternativa operacional registrados.

## Decisão de entrada em produção

Registrar a versão liberada, os cenários aprovados, as pendências aceitas, os responsáveis pelo suporte, a evidência de restauração, os usuários treinados, o plano do piloto e o procedimento de reversão. Gerentes e diretores aprovam o escopo de seus departamentos. Sem essas evidências, a situação permanece em homologação.
