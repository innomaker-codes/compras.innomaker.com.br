# Plano de finalização do ERP

Referência: 17/12/2026. Meta de planejamento: **17/06/2027**, sujeita à capacidade da equipe e à homologação. Gerentes e diretores de cada departamento validam as entregas. A revisão do planejamento será quinzenal.

Este plano cobre a construção do Comercial e do ciclo completo da Engenharia, além da homologação dos demais módulos. Não representa uma declaração de que o ERP já está pronto. As datas são janelas de trabalho; uma etapa só é liberada depois dos critérios de aceite.

## Situação inicial

| Frente | Evidência no repositório | Trabalho necessário |
|---|---|---|
| Comercial | Cadastros de clientes no Financeiro e projetos/centros de custo podem ser reaproveitados. Não foi identificado um módulo completo de CRM e vendas. | Marketing, campanhas, leads, clientes/contatos, oportunidades, criação de projeto em estudo, requisitos, propostas e passagem para Engenharia. |
| Engenharia | Existem cronogramas, tarefas, dependências, linha de base, horas e integração MS Project em `src/routes/engenharia.js`. | Anteprojeto, projeto, prototipagem, fabricação e teste, entrega e pós-venda, com documentos, revisões e aprovações próprias de cada etapa. |
| Suprimentos, estoque, Financeiro, RH, Manutenção e administração | Fluxos implementados e testes automatizados existentes. | Permanecem **em homologação**: executar cenários reais, corrigir falhas e registrar aceite departamental. |
| Acesso e operação | O endereço responde neste computador; o acesso de outros computadores continua sem resolução comprovada. | Validar DNS, autenticação, rede, publicação, backup e recuperação no ambiente utilizado pelas equipes. |

Aprovação comercial de uma compra não equivale a proposta de venda. Orçamento financeiro também não substitui o fluxo de proposta comercial. Cronograma e apontamento de horas serão aproveitados, mas não encerram o escopo da Engenharia.

## Fluxo integrado a entregar

Marketing/campanha → lead → qualificação → cliente e contatos → oportunidade/projeto em estudo → requisitos → anteprojeto e viabilidade → proposta revisada e aprovada → aceite/pedido → projeto executivo → protótipo → fabricação → testes e aceite → entrega → pós-venda.

Anteprojeto alimenta prazo e custo da proposta; o aceite comercial autoriza a execução conforme as alçadas definidas. O projeto em estudo deve ser distinguido do projeto liberado para executar. Projetos internos sem venda precisam de uma autorização própria, a definir na primeira etapa.

## Calendário de entregas

| Etapa | Janela | Entrega principal | Condição para concluir |
|---|---|---|---|
| 1 — Base e entrada comercial | 17/12/2026 a 16/01/2027 | Acesso nas máquinas das equipes, triagem dos testes, permissões, cliente/contatos, campanhas, leads, oportunidade/projeto em estudo e requisitos iniciais. | Comercial cadastra um caso completo até requisitos; Engenharia recebe esse caso; perfis indevidos são bloqueados. Pendências críticas dos módulos em teste têm responsável. |
| 2 — Anteprojeto e proposta | 17/01 a 16/02/2027 | Viabilidade técnica, alternativas, estimativa de materiais/horas/prazo, proposta com revisões, aprovação e aceite do cliente. | Um caso vai de lead a proposta aceita com histórico, custos de referência e passagem formal para execução. |
| 3 — Projeto e prototipagem | 17/02 a 16/03/2027 | Documentação técnica revisada, estrutura de materiais, vínculo ao cronograma e horas, protótipos, ensaios e mudanças. | Uma revisão aprovada gera um protótipo rastreável; mudanças de requisito identificam impacto e nova aprovação. |
| 4 — Fabricação e qualidade | 17/03 a 16/04/2027 | Ordens de fabricação, etapas, responsáveis, materiais, terceiros, inspeção e execução de testes. | Uma ordem percorre material reservado/consumido, execução e qualidade sem duplicar saldo ou custo. |
| 5 — Entrega e pós-venda | 17/04 a 16/05/2027 | Aceite final, entregas, documentação final, chamados, garantia e retorno para Engenharia/Comercial. | Uma entrega pode ser rastreada até requisitos e testes; um chamado pós-venda percorre abertura, atendimento e encerramento. |
| 6 — Homologação final e piloto | 17/05 a 17/06/2027 | Testes integrados, reconciliação, treinamento, restauração de backup, piloto e estabilização. | Todos os departamentos assinam o aceite de seu escopo; nenhuma falha bloqueadora aberta; operação e recuperação comprovadas. |

Em todos os meses: continuar os testes de RH, Financeiro, Suprimentos/estoque e Manutenção. Reservar capacidade para corrigir regressões e apoiar os usuários; a quantidade de pessoas e a disponibilidade ainda precisam ser registradas. O primeiro mês inclui recesso/férias e exige revisão de capacidade.

## Backlog de execução

As responsabilidades abaixo são por função. Os nomes dos executores e validadores serão registrados no início de cada quinzena. Estado inicial: **planejado**, exceto a inspeção técnica já realizada e a execução da bateria inicial de testes.

| ID | Entrega e critério de aceite | Dependência | Validação |
|---|---|---|---|
| BASE-01 | Reproduzir e resolver o acesso em pelo menos dois computadores de usuários; login e redirecionamento funcionam no endereço oficial. Registrar a rede testada. | Infraestrutura/DNS disponíveis | TI + usuários afetados |
| BASE-02 | Classificar cada falha da bateria inicial como produto, teste desatualizado ou ambiente; corrigir e repetir os testes afetados. | Inspeção inicial | Desenvolvimento + gerente do fluxo |
| BASE-03 | Matriz de permissões por ação, departamento e projeto; testar autenticação e autorização no servidor. | Definição das alçadas | Gerentes e diretores |
| BASE-04 | Ambiente de homologação isolado, dados de teste, backup, restauração e procedimento de atualização/reversão comprovados. | Infraestrutura | TI + responsável pelo sistema |
| COM-01 | Cliente e contatos únicos, busca e controle de duplicidade; aproveitar cadastro financeiro existente. | BASE-03 | Comercial + Financeiro |
| COM-02 | Campanhas e origem dos leads, responsável, estágio, próxima ação e motivos de perda; conversão preserva o histórico. | COM-01 | Comercial/Marketing |
| COM-03 | Oportunidade e projeto em estudo ligados ao cliente; requisitos versionados, prioridades e aceite identificados. | COM-01/02 | Comercial + Engenharia |
| ENG-01 | Anteprojeto com viabilidade, alternativas, premissas, riscos, estimativas e decisão de continuidade. | COM-03 | Engenharia + Comercial |
| COM-04 | Proposta versionada com escopo, exclusões, entregáveis, preço, prazo, condições, validade e aprovações; aceite preserva a revisão aceita. | ENG-01 | Comercial + Financeiro + diretoria |
| INT-01 | Aceite libera projeto sem recadastrar cliente/requisitos; cancelamento e alteração ficam auditados. Não duplicar efeitos ao repetir uma ação. | COM-04 | Comercial + Engenharia + Financeiro |
| ENG-02 | Projeto executivo com documentos/revisões, materiais e requisitos vinculados a tarefas e responsáveis. | INT-01 | Engenharia |
| ENG-03 | Protótipos por revisão, materiais/horas, ensaios, resultados, falhas e decisão de aprovar ou revisar. | ENG-02 | Engenharia + responsável pelos testes |
| ENG-04 | Ordens de fabricação e roteiro, capacidade/prazos, terceiros, reserva e consumo de materiais, perdas e retrabalho. | ENG-03 + estoque homologado | Engenharia + operação + Suprimentos |
| ENG-05 | Plano de testes por requisito, execução com evidências, não conformidades, correção e reteste; impedir liberação com teste obrigatório pendente. | ENG-02/04 | Engenharia + gerente/diretor |
| ENG-06 | Entrega parcial/final conforme regra aprovada, aceite, documentos finais e versão entregue. | ENG-05 | Engenharia + Comercial + cliente representado no teste |
| POS-01 | Chamados vinculados a cliente/projeto/entrega, garantia, prioridade, responsável, prazo e histórico; retorno de falhas ao projeto. | ENG-06 | Comercial + Engenharia |
| INT-02 | Custos de materiais, terceiros e horas conciliados com os módulos existentes; recebíveis apenas no evento autorizado, com reversões rastreáveis. | COM-04 + ENG-04 | Financeiro + Engenharia |
| HOM-01 | Executar e assinar a matriz de homologação dos módulos atuais e novos, inclusive casos de recusa, cancelamento e acesso indevido. | Cada entrega disponível | Gerente e diretor de cada departamento |
| GO-01 | Treinamento, piloto, suporte, restauração e decisão formal de entrada em produção. | BASE-04 + HOM-01 | Gerentes + diretores + TI |

## Primeiras duas semanas

1. TI reproduz BASE-01 nas máquinas afetadas. O diagnóstico anterior apontou resolução interna para `192.168.0.201` e pública para outro servidor; confirmar a resolução na máquina com falha antes de alterar DNS. Não expor diretamente a porta da aplicação para contornar o login.
2. Desenvolvimento conclui BASE-02 e registra os resultados. Falha de teste não deve ser automaticamente tratada como defeito de produção nem ignorada.
3. Gerentes e diretores nomeiam os validadores, informam disponibilidade e aprovam BASE-03 e os cenários de negócio de COM-01/03 e ENG-01.
4. Comercial e Engenharia definem, usando um caso representativo, campos obrigatórios, etapas, documentos, critérios de qualificação, aprovação de requisitos e passagem entre departamentos.
5. Desenvolvimento inicia COM-01/02 sobre os cadastros existentes; demonstra o fluxo na revisão quinzenal. Não gerar lançamentos financeiros a partir de lead ou proposta em rascunho.

## Decisões a fechar na etapa 1

Registrar no backlog a decisão, responsável e data: alçadas de preço/desconto e proposta; aprovação do requisito pelo cliente; orçamento e autorização de projeto interno; política de revisão; autorização para fabricar; critérios de qualidade e aceite; entrega parcial; garantia e prazos do pós-venda; escopo inicial de marketing (campanhas, origem, acompanhamento e indicadores) e integrações necessárias.

Automação de redes sociais, disparos de campanhas, assinatura digital, emissão fiscal, integração CAD e integrações externas exigem avaliação explícita de necessidade, acesso e esforço. Não estão implicitamente concluídas por existir cadastro ou anexo; priorizar e dimensionar durante a etapa 1 dentro do escopo completo pedido.

## Permissões e desenho técnico

Os grupos continuam vindo do LLDAP por meio do login do Authelia. Não reintroduzir concessões manuais de áreas em ADM. Manter `sac_admin`, `Grupo_Funcionarios`, `Grupo_RH`, `Grupo_Engenharia`, `Grupo_Financeiro`, `Grupo_Manutencao` e `Grupo_Suprimentos`; estoque pertence a Suprimentos. Manutenção gerencia o departamento; qualquer funcionário pode atuar como técnico conforme atribuição.

**Proposta de grupo novo:** `Grupo_Comercial`, para o trabalho comercial, ainda sem criação ou implementação neste plano. Validar suas ações na BASE-03. Marketing e pós-venda podem iniciar com atribuições internas desse fluxo; criar grupos adicionais somente se houver necessidade real de segregação. Gerentes e diretores mantêm a Consulta geral já acordada; isso não concede automaticamente edição do CRM, aprovação de proposta ou acesso financeiro irrestrito.

Reaproveitar clientes em `fin_pessoas`, projetos/centros em `centros_custo`, cronograma, tarefas, horas, documentos, auditoria e avisos. O vínculo e as migrações devem preservar os registros existentes. Cada mudança de etapa deve verificar permissão, revisão e pré-condições no servidor, salvar histórico e impedir processamento duplicado. Testar pelo fluxo público do módulo, incluindo recusa e concorrência; não criar abstrações ou um segundo ERP paralelo sem necessidade.

## Homologação, acompanhamento e saída

Usar [a matriz de homologação](homologacao-erp.md). A cada quinzena: demonstrar um fluxo executável, registrar evidências e defeitos, obter parecer dos validadores e replanejar dependências. Ao fim de cada mês: registrar o marco como aceito, aceito com ressalvas ou bloqueado. Não medir avanço apenas pela quantidade de telas.

Uma entrega pronta inclui persistência, autorização no servidor, validações, histórico, telas utilizáveis, testes proporcionais ao risco, documentação operacional e aceite departamental. Uma ressalva precisa de responsável, prazo e alternativa operacional; não pode ocultar perda de dados, erro de saldo/custo, acesso indevido ou impossibilidade de completar o fluxo.

Para produção: nenhum defeito bloqueador aberto; cenários essenciais aprovados; saldos e custos conciliados; backup restaurado em ambiente isolado; usuários treinados; responsável pelo suporte e procedimento de reversão definidos. Se um marco falhar, ajustar o calendário explicitamente com os diretores. A meta de junho não substitui esse aceite.

## Registro técnico inicial

Inspeção iniciada no commit `e93fb0c`. Linha de base de `npm test` concluída em 17/12/2026: **635 testes, 632 aprovados e 3 falhas**, sem cancelados ou ignorados, em aproximadamente 8min13s. O log local fica em `tmp/test-base-finalizacao-erp.log` e não contém o aceite dos usuários. A inspeção e o planejamento não implementam os novos fluxos de Comercial/Engenharia.

Triagem inicial para BASE-02:

| Caso | Evidência e encaminhamento |
|---|---|
| Correção de quantidade na chegada (`test/compra-quantidade.test.js:238`) | Esperava 403 e recebeu 201. O teste espera negar a ação ao usuário de teste Estoque, mas ele agora pertence ao mesmo `Grupo_Suprimentos` de Suprimentos em `src/db/seed.js`. Adequar o cenário à política atual e manter um caso de negação com funcionário sem esse grupo. |
| Baixa do inventário (`test/lista-nao-prevista.test.js:174`) | Esperava 403 e recebeu 400. O teste ainda espera que Suprimentos não possa baixar estoque; isso conflita com a decisão de que estoque pertence a Suprimentos. Investigar também o motivo do 400: a operação não teve sucesso. Atualizar o cenário e verificar resultado/saldo e bloqueio de funcionário comum. |
| Publicação por pacote (`test/deploy-rh.test.js:26`) | Git Bash falhou ao criar diretório: `mkdir: cannot create directory '/c/Users/rebec': Permission denied`. Reproduzir no ambiente de publicação; não concluir que o pacote funciona apenas porque a falha pode ser ambiental. |

Esses casos ficam visíveis no plano; alterar testes ou regras funcionais não faz parte desta entrega de planejamento.
