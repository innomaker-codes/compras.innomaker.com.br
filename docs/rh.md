# RH

**Diferença do dia** é exibida para os dias encerrados desde a primeira batida do vínculo, inclusive no histórico anterior ao fechamento oficial. Esse valor é separado da contribuição ao saldo acumulado: o histórico não é somado novamente ao fechamento. A tabela totaliza as diferenças exibidas; CSV e detalhamento diário do PDF usam os mesmos valores. Dia em andamento mostra **Em andamento**; planilha vencida mostra **Pendente de horário**; dias anteriores ao início mostram **Não apurado**. Não se inventa resultado para jornadas futuras ou sem horário válido. O saldo atual mantém as regras de fechamento, almoço, abonos e horas em dobro.

O calendário fica somente em **Minhas › Calendário**, para todos os funcionários. Tarefas mantém **Quadro** e **Planilha de Horas**, sem aba de calendário; o menu RH também não tem uma segunda entrada. Os endereços antigos do calendário do RH, de Tarefas e de Manutenção levam ao calendário único, preservando os registros e as permissões. O **Quadro** (incluindo sua visão Semana) lista somente tarefas e inspeções. A preferência anterior à unificação do filtro Eventos é migrada uma única vez, reativando esse filtro sem alterar as demais escolhas. Depois disso, a opção escolhida pela pessoa continua sendo respeitada. Se os filtros ocultarem todos os registros do período, a tela informa isso e oferece **Mostrar tudo**.

No calendário, eventos cadastrados, aniversariantes e feriados ficam no único filtro **Eventos**, com a contagem somada. O botão mostra ou oculta os três juntos, nas visões Mês, Semana e Lista. Datas, detalhes, cores e ações de cada registro são preservados.

O pop-up **Novo evento** segue o modelo enviado pelo RH: aviso de aprovação em destaque; e-mail do login; tipo; título; data única e horários; início, término e retorno; local; descrição; e envio em largura total. No desktop, os campos de datas e horários usam três colunas; no celular, uma coluna. Campos incompatíveis com o tipo escolhido ficam ocultos, sem ocupar espaço, tanto na criação quanto na edição. Os tipos vêm do cadastro, sem seletor adicional de modo de data ou participantes. A validação impede combinar data única e período, aceita apenas períodos completos e preserva o participante de um evento individual na edição. O aviso mostra o e-mail do aprovador cadastrado; quando a aprovação cabe a um administrador, informa isso.

Em **Minhas › Calendário**, as visões Mês, Semana, Lista e Agenda abrem os itens em um **pop-up**, sem redirecionar automaticamente. O pop-up mostra datas, horários, descrição, local e retorno disponíveis. Nos eventos e feriados gerenciáveis, RH e ADM veem **Editar** e **Excluir**, mantendo as regras de aprovação. Aniversários e demais itens de consulta abrem sem essas ações. Quando há uma tela de origem, **Abrir detalhes** é uma escolha explícita. Clicar em uma tarefa abre seu painel; clicar num dia permite criar uma tarefa pessoal ou passá-la a alguém, conforme as permissões existentes. Desde 18/12/2026, o ADM e o RH escolhem nesse clique entre **Novo evento** (com a data do dia, no campo de data única ou no início do período, conforme o tipo) e **Nova tarefa**; os demais vão direto para a tarefa. Os pedidos que aguardam aprovação não aparecem mais no Calendário: ficam em **Aprovações › Calendário**, com **Cancelar o pedido** para quem pediu e para o ADM.

**Excluir tipo de evento com eventos (18/12/2026).** Em Estrutura organizacional › Tipos de eventos, excluir um tipo que ainda tem eventos mostra a lista desses eventos e pede um tipo novo para todos. Eles passam de uma vez, e o tipo antigo é excluído. A troca vale na hora, pelo ADM, sem aprovação da Diretoria (o mesmo poder de editar as regras do tipo), e cada evento fica na auditoria. Só aparecem os tipos ativos em que cabem as datas, os horários, o local e o retorno de todos os eventos; tipos de feriado não recebem eventos. Os eventos já excluídos vão junto. Pedido do Calendário aguardando aprovação com o tipo bloqueia a troca até ser decidido ou cancelado.

**Painel do RH (18/12/2026).** Saíram os quadros "Fechamento oficial até 15/12" e "Atualização do ponto". Continuam os números do topo, a Visualização Global, "Quem trabalhou acima do previsto" e o Checklist de fechamento.

**Planilha antiga (18/12/2026).** O site não menciona mais a planilha antiga: saíram a aba "Histórico da planilha antiga" de Créditos de horas e as referências das planilhas do RH em ADM › Configurações; os avisos de Compras dizem só que o item está sem quantidade; o reembolso de antes do sistema aparece como "Anterior ao sistema". A migração 084 ajusta os textos já gravados (movimentos do inventário inicial, observações de itens e a categoria dos créditos avulsos). A auditoria continua como foi gravada.

Na Planilha de horários, **Horário** e **Histórico de versões** são abas. O histórico só aparece ao clicar no botão correspondente; alternar as abas preserva as alterações ainda não salvas. Clientes foi removido do menu ADM; o cadastro e seus dados permanecem disponíveis no endereço existente.

Os módulos do RH foram integrados a este sistema a partir do `HTML.RH`. Funcionários fica em RH;
Banco de Horas fica em Minhas. As decisões iniciais e as alterações posteriores ficam registradas aqui.

Regra atual do banco: cada pessoa consulta o próprio; gestores consultam todos; RH e ADM consultam e
editam todos, inclusive o próprio banco. Gestores são os gerentes/diretores dos centros ativos (o Gestor e
o Diretor de cada funcionário vêm do departamento dele, um centro de custo), considerando as substituições
autorizadas no sistema.

14/12/2026: Departamento = centro de custo marcado pelo ADM ("Também é departamento"); Gestor e Diretor
do funcionário são o Gerente e o Diretor desse centro (os campos Gestor e Diretor saíram da ficha).
Cargo e setor só da lista da Estrutura organizacional. Remuneração com uma ou mais fontes (nome livre +
valor); a soma é o salário bruto e, na folha, cada fonte vira uma conta a pagar. Planilha de horários sem
o botão "Novos totais por dia" e sem as notas sobre a versão.

## Decisões

09/12/2026:

| Assunto | Decisão |
|---|---|
| Quem cuida | Só o grupo Grupo_RH vê e altera o RH de todos. O grupo do login (Authelia) se chama `Grupo_RH`. |
| Funcionário | Cada pessoa vê as próprias horas e o próprio banco de horas e pede folga e férias. Quem aprova e altera é o grupo Grupo_RH. |
| Cadastro | O RH cadastra os funcionários e define o salário mensal de cada um. |
| Folha do mês | No fim do mês, a folha (salários daquele mês) vai para o Diretor aprovar. Depois de aprovada, o Financeiro recebe em Contas a pagar. |
| Valor da hora (HH) | O custo da hora de cada pessoa nos projetos sai do salário mensal cadastrado pelo RH. O Financeiro e o ADM não cadastram mais o valor da hora. |

## O que foi feito (09/12/2026)

- Valor da hora: salário mensal ÷ 220 (adotado). Aumento vale a partir da data dele e não muda o
  passado. O cálculo fica numa função do banco que não mostra o salário a quem não é do RH.
- Central de RH (grupo Grupo_RH): funcionários (vínculo, Gestor, Diretor, salário com data de início,
  pessoa no PontoFácil, ficha completa), banco de horas de todos (ajustes no saldo com motivo), todos
  os pedidos, os ajustes de ponto e a folha do mês.
- Banco de Horas (todos; era "Meu RH"): banco de horas do mês e as horas nos projetos. Os pedidos
  (férias de 15 dias depois de um ano, folga que usa o saldo, atestado e dia de prova com documento)
  ficam em Minhas › Solicitações › Férias e folgas.
- Pedidos: RH → Gestor → Diretor, sem aprovar o próprio pedido. Folga aprovada desconta do banco;
  cancelada, devolve.
- Folha: o RH gera, o Diretor aprova (Aprovações › Folha do mês), e cada salário vira um título em
  Contas a pagar (conta 4.21.01, ou 4.21.02 para estágio), com vencimento no 5º dia útil.
- Horas trabalhadas em sábado, domingo ou feriado contam em dobro para todos os vínculos. As condições não se acumulam: um domingo que também é feriado continua valendo 2x.

## Ponto pelo PontoFácil (09/12/2026)

| Assunto | Decisão |
|---|---|
| De onde vem o ponto | Do PontoFácil (o totem com QR, em innomaker.chronosagency.cloud). O sistema lê as batidas a cada 10 minutos (`PONTO_MINUTOS`) e o RH tem "Atualizar batidas". RH/ADM também podem registrar inclusões e correções diretamente no PontoFácil pela tela do banco. |
| Quem é quem | O RH liga cada funcionário à pessoa do PontoFácil (ficha do funcionário). Quem tem o mesmo e-mail já entra ligado. Sem vínculo, a pessoa aparece como "sem vínculo com o PontoFácil". |
| Ajuste do ponto | O botão "Incluir batida" e as ações da linha permitem incluir, corrigir ou solicitar exclusão, com motivo e comprovante opcional. Quem não é RH solicita somente para si; RH/ADM registram para qualquer funcionário vinculado. Sem data futura. |
| Quem decide | RH/ADM registram diretamente apenas para outras pessoas. O próprio ponto sempre fica pendente, inclusive para RH/Admin. Gerente ou diretor do departamento responsável pelo ponto (RH) aprova; o gerente pode aprovar o diretor. Nem o beneficiário nem o autor aprovam o próprio pedido. Falha na integração não marca o conjunto como aplicado. |
| Senha | O endereço, o usuário e a senha ficam só no .env do servidor (`PONTO_URL`, `PONTO_USUARIO`, `PONTO_SENHA`), nunca no repositório. Use um usuário administrador só para a integração. |

## O resto da Central de RH antiga (09/12/2026, tarde)

O HTML do site antigo (`HTML.RH`, fora do repositório) foi trazido inteiro, menos o ponto, que vem do PontoFácil.

| Tela antiga | Onde ficou | Decisão |
|---|---|---|
| Funcionários | RH › Funcionários | Todo login ativo já é funcionário (a lista vem dos logins; o ADM pré-cadastra quem ainda não entrou). O RH completa a ficha: dados pessoais, contato, endereço, formação, PIX, observações, foto (reduzida para 250 px), CPF (dígitos conferidos, único). Ver ficha, Editar ficha, crachá (85 × 54 mm, 10 por A4, QR com o CPF), Exportar resumo e Fichas completas (CSV, sem fotos), Relatório mensal do banco (com assinaturas). Busca de CEP pela internet não entrou (mandaria dado pessoal para fora). |
| Planilha de Horas | RH › Planilha de horários; consulta também em Tarefas | Substitui a jornada: totais por dia ou blocos de 30 min (06:00–24:00, domingo a sábado), Trabalho / Almoço / Aula. Versões com período (2026.1, 2026.2) e vigência; Atualizar corrige a última do período, exceto o histórico importado. Plano de estudo (linhas e um PDF). Só o RH (e o ADM) monta e gerencia as versões (15/12/2026); Gestor e Diretor consultam. A pessoa vê a dela. Sem planilha, vale a jornada antiga. |
| Banco de Horas | Banco de Horas (era "Meu RH") | O previsto sai da planilha vigente em cada dia. Planilha vencida não reativa a jornada antiga. O almoço previsto é excluído somente quando sobrepõe uma entrada/saída; uma pausa já marcada não é descontada de novo. Total diário sem horários não define almoço. Crédito inicial na ficha; eventos podem abonar o previsto ou dobrar o trabalhado. Sábado, domingo e feriado valem 2x, inclusive no estágio. |
| Folga e Férias | Minhas › Solicitações › Férias e folgas | Nova solicitação reúne folga e férias em abas. Todos solicitam somente para si, inclusive RH e Admin; o servidor também bloqueia solicitar e enviar comprovante por outra pessoa. Folga tem datas individuais e blocos de 30 minutos; férias têm início e término de 15 dias. Motivo e observação são separados. Comprovante por arquivo (PDF/JPG/PNG/DOCX, até 10 MB) ou link; atestado e prova exigem um deles. Documento de férias: aguardando o modelo da Rebeca. |
| Calendário | Tarefas › Calendário | Camadas novas para todos: Eventos da empresa e Férias e folgas da equipe (aprovadas; atestados e provas só com o RH). |
| Eventos e feriados | Tarefas › Calendário | Desde 17/12/2026: o ADM e o RH pedem (novo, editar, excluir) no próprio Calendário e só vale depois da aprovação do Diretor da Diretoria (Aprovações › Calendário; o pedido do Diretor vai para o ADM). Um evento vale para todos ou para uma pessoa. A visão Agenda mostra feriados, eventos e aniversários dos ativos (dia e mês, com a foto). |
| Estrutura organizacional | ADM › Configurações › Estrutura organizacional | Cargos, Setores, Departamentos (listas da ficha; nome repetido sem diferença de acento é recusado; renomear atualiza os funcionários; em uso não se exclui) e Tipos de eventos (modo de datas, permissão de local/retorno, feriado, abono, dobra, cor e ícone; com eventos, desativa). |

No Calendário há apenas **Novo evento**, visível e permitido somente para RH e ADM. O pop-up identifica o solicitante pelo login, informa quem aprova e carrega as regras de Tipos de eventos. Modos: dia inteiro, dia com horários, período ou data única/período com horários opcionais. Local e retorno dependem do tipo; o retorno deve ser posterior ao término. Não se aceita data única junto com período. A publicação continua dependendo da aprovação. Feriado é um tipo do mesmo formulário e é gravado como feriado após a aprovação, preservando sua integração com o banco de horas e os cronogramas. A migração 083 adiciona essas regras e os campos de local/retorno. O formulário é nativo do ERP, sem depender do Google Apps Script.
| Aprovações | Aprovações (já existia) | Folgas e férias, ajustes de ponto e a folha do mês. |
| Disponibilidade | Engenharia › Disponibilidade | Gerentes e Diretores dos centros, RH e ADM. Mapa de calor da semana (quem está na jornada em cada meia hora), filtros por departamento, projeto ou pessoas, painel com os melhores horários, CSV e impressão. Jornada prevista não é agenda livre. |

Folha do mês (mesma tarde): quem aprova é o centro de custo que o ADM marca como "Aprova a folha do mês"
(ADM › Centros de custo): primeiro o Gerente dele, depois o Diretor. Só entram as pessoas com salário
cadastrado. A antiga configuração "quem aprova a folha" saiu.

## Conferência antes de solicitar (14/12/2026)

### Ajustes de ponto e versões de horário (15/12/2026)

- Em ADM › Centros de custo, marque o departamento do RH em **Departamento responsável pelo ponto
  (RH)** e defina seu gerente e diretor. Apenas esses responsáveis decidem ajustes, sem aprovar o
  próprio ponto nem o próprio pedido. O gerente pode aprovar o diretor e vice-versa. Sem outro
  responsável ativo, o pedido permanece pendente; Admin não recebe exceção para se aprovar.
- RH/Admin registram diretamente apenas para outras pessoas. No próprio ponto, seguem o pedido
  pendente. Entrada e saída complementares podem ser informadas em um único conjunto, com motivo,
  comprovante opcional e prévia antes/depois. A aprovação confere novamente as batidas e os avisos.
- Os pedidos de ajuste da pessoa ficam em Solicitações › Ajustes de ponto (15/12/2026), não mais no
  Banco de Horas. O aviso da decisão leva para lá.
- Dias passados exigem pares completos. É possível completar uma batida existente, corrigir várias
  batidas ou excluir o par no mesmo pedido. Duplicatas, futuro (inclusive hora de hoje), sequência
  inválida, sobreposição e correções que deixem pares incompletos impedem o envio. Outro pedido
  pendente para um dos dias também impede o envio, para não aplicar conjuntos conflitantes.
- Na tabela do banco, a coluna Observação de cada dia mostra os problemas do ponto (15/12/2026: não há
  mais o quadro separado de conferência): entradas sem saída, saídas sem entrada, sequência incorreta e
  dias previstos sem batidas. Jornada de hoje pode permanecer aberta;
  feriados e ausências aprovadas com abono integral não geram aviso de dia sem batidas. A regra
  respeita a primeira batida do vínculo atual. Trabalhar fora do horário previsto não gera aviso nem
  pede conferência (15/12/2026). Jornadas acima de 12 horas exigem conferência e justificativa, mas
  não são descartadas automaticamente.
- Todas as batidas do conjunto precisam de confirmação do PontoFácil. Se uma etapa falha, o sistema
  tenta desfazer e conferir as anteriores. Sem confirmação da restauração, mantém o pedido pendente,
  exibe a falha, bloqueia novos pedidos conflitantes e oferece **Restaurar conjunto** ao responsável.
  Não declara a aplicação completa em uma falha parcial. Reenvio com a mesma operação não duplica.
- No histórico de Planilha de horários, RH/Admin podem usar **Editar versão** e **Excluir versão**,
  inclusive em versões importadas. A edição atua na versão selecionada; exclusão remove sua influência
  no previsto e mantém os dados na auditoria. Ambas exigem motivo e conferem alterações concorrentes.

### Solicitações de férias e folga

- Férias: cada ano completo desde a **efetivação** concede 1 ponto, equivalente a um pedido de 15 dias corridos. Pedidos aprovados consomem pontos; pendentes reservam; recusados e cancelados liberam. Sem efetivação, o sistema orienta procurar o RH.
- O formulário separa a disponibilidade de hoje dos pontos disponíveis na **data de início escolhida** e informa quando o próximo ponto estará disponível. Mantém a restrição de não atravessar 31/12 e impede conflito com férias já solicitadas.
- Folga do banco: considera o mesmo saldo usado no envio, inclusive os créditos e débitos futuros já registrados. Deduz as reservas em folgas pendentes, soma todas as datas selecionadas e mostra o saldo restante ou quantas horas faltam. Os pedidos usam blocos de 30 minutos.
- Cada dia oferece somente os blocos de trabalho da jornada vigente, sem almoço nem aulas, rotulados apenas pelo início (09:00, 09:30). Sem grade de horários, a seleção fica bloqueada até o RH cadastrar as faixas em Planilha de horários; o total diário sozinho não define entrada e saída. Essa conferência também é aplicada no servidor. Blocos já ocupados por solicitações pendentes ou aprovadas são recusados. Dia de prova também respeita o limite do vínculo; atestado e prova não exigem saldo do banco, mas exigem comprovante no envio.
- A consulta prévia não cria pedidos nem reservas. Respostas antigas são descartadas quando a seleção muda. Falha na consulta impede o envio até conferir novamente. O servidor recalcula os limites ao registrar o pedido, preservando as etapas de aprovação.

## Desligamento e readmissão (14/12/2026)

- Desligar: data e motivo na ficha (demitido pela empresa, pediu demissão, fim de contrato, outro). O cadastro continua, como Inativo.
- Readmitir (cartão de quem está inativo): nova data de admissão obrigatória, efetivação e comentário opcionais. A linha "Readmitido(a) em … Período anterior: … (motivo)." entra nas Observações do funcionário.
- Banco de horas e pontos de férias recomeçam: `banco_inicio` = nova admissão, crédito inicial zero, e créditos e pedidos de férias antes de `readmitido_em` não contam. Login desativado: o ADM é avisado (migração 071).

## Carta de férias (14/12/2026)

- Na aprovação final (Diretor), as férias geram a carta do RH em PDF, no visual do modelo ADM-TEMP-2026-010-V2, sem assinatura. Data = dia da aprovação final; setor = o da ficha.
- A pessoa recebe a carta por e-mail com o convite de calendário do período. O Gestor e o Diretor da ficha e a conta geral do RH (ADM › Configurações › Regras gerais) recebem só o convite, organizado pela conta geral do RH.
- O pedido mostra "Carta enviada por e-mail" e o histórico registra o envio. Recusa não gera carta. Código em `src/lib/rh-carta-ferias.js`; anexos e convite vão na fila de e-mails (migração 070).

## Virada da planilha antiga (15/12/2026)

- Na planilha "Solicitação de Folga", o RH fechava cada mês lançando créditos e mantinha o saldo atual de cada pessoa. O sistema calcula o banco pelas batidas. Decisão: até a véspera da virada vale o saldo fechado na planilha. Da virada em diante, o sistema calcula sozinho. A data fica em `configuracoes.rh_banco_virada`: 01/12/2026 (decidido em 15/12, porque o RH já tinha fechado novembro na planilha).
- O saldo da planilha entra em duas partes, sem mudar o total (decisão de 15/12):
  - **Créditos avulsos** viram lançamentos em `rh_creditos`, com a data, a competência, o tipo e o motivo da planilha (`origem_global` = `google-rh:Creditos:<ID>`). São os que não são fechamento mensal: hora extra autorizada, evento (Estaleiro Mauá), trabalho nas férias, atestado, ajuste, compensação. Somam no banco mesmo com data anterior à virada. Aparecem junto com o crédito inicial no período que contém o início do banco, e em Créditos de horas, no mês da competência.
  - **Banco acumulado** vira o crédito inicial: saldo da aba Saldos + folgas aprovadas a partir da virada (a planilha descontou na aprovação; o sistema desconta de novo no dia, pelo pedido importado) − créditos lançados a partir do mês seguinte ao da virada − créditos avulsos. Pode ficar negativo quando os avulsos são maiores que o saldo.
- Os **fechamentos mensais** ("Horas trabalhadas a mais no mês de…", "Trabalho extra referente a…", "Banco de Horas de Setembro", "Somatório") não entram como lançamento: ficam só dentro do crédito inicial (`FECHAMENTO_MENSAL` em `src/db/importar-rh-virada.js`). Um crédito lançado no mês M fecha o mês M−1 ou um anterior. Por isso o lote de 15/12/2026 ("trabalhadas de Outubro", mas que paga quem entrou em 11/11) é o fechamento de novembro e, com a virada em 01/12, fica no crédito inicial.
- No topo do Banco de Horas aparece "Saldo da planilha antiga até 30/11/2026" (crédito inicial + avulsos, o número da planilha). Os outros lançamentos do sistema com competência anterior à virada (ex.: folgas da planilha antes de 01/12) não somam de novo e aparecem em "Lançamentos antes de 01/12/2026, já no saldo da planilha". Folgas e férias da planilha entram como pedidos, sem duplicar a carga de 09/12.
- Calendário: segue o de Niterói. Entra São João Batista (24/06) e os feriados de São Gonçalo ficam registrados com "não conta". Os eventos de `deploy/importacao/calendario-innomaker.json` valem para todos: Carnaval, folgas dadas (Recesso) e férias coletivas abonam, sem gastar ponto de férias; os demais só aparecem no calendário. O Rio Innovation Weekend entra como Evento, sem dobra.
- Como aplicar: `node scripts/montar-pacote-virada-rh.mjs "<planilha .xlsx>" [--virada=AAAA-MM-DD]` gera o pacote privado em `data/importacao-rh/` e a prévia. No servidor, `sh deploy/importacao/importar-rh-virada.sh` mostra a conferência, pede APLICAR e faz backup antes de gravar. Repetir o mesmo pacote não muda nada, e um pacote novo não duplica lançamentos nem eventos. Depois, o RH ajusta o crédito inicial em Funcionários › Editar ficha › Crédito inicial.

## Ainda não trazido do Sistema Innomaker

- Desligamento com termos, documentos do funcionário e avaliações.
- Quem vê o custo de HH por pessoa: hoje o Gerente vê o custo das horas de cada tarefa (horas ×
  valor da hora), o que deixa deduzir o valor da hora. Se for preciso esconder, mostrar só o total.

## Como encaixa

### Matrícula, efetivação e férias (definição do cadastro oficial)

- Funcionários fica no menu RH; Banco de Horas fica em Minhas, visível para todos. Cada funcionário
  consulta o próprio banco; gestores consultam o de todos; RH e ADM consultam e editam o de todos.
  A tela abre na semana atual, com seletor de funcionário e modos Semanal/Mensal/Todos.
  O cartão Saldo atual usa o acumulado até hoje (`saldo_atual`), independentemente do intervalo.
  Só os totais e a variação do período mudam. A tabela diária, busca, navegação entre períodos
  e batidas expansíveis seguem o modelo enviado pelo RH. Os dias aparecem do mais recente para o mais antigo.
  Linhas de dias e batidas alteradas ficam em amarelo-claro. O histórico de ajustes aplicados mantém
  o destaque mesmo após excluir uma batida ou movê-la de data; pendentes e recusados não geram destaque.
  Os blocos de crédito inicial/histórico antigo permanecem ocultos.
  Os dados continuam disponíveis nas exportações e relatórios. Exportar registros (CSV), Ajuste no banco e Atualizar
  batidas ficam no início da tela, conforme o perfil. Há um único botão principal de inclusão.
  RH/ADM gravam diretamente para outras pessoas. O próprio ponto sempre exige aprovação de outro
  gerente/diretor do RH, sem exceção para Admin.
  O resumo mostra a carga prevista e o trabalho registrado de hoje mesmo com a jornada aberta;
  a variação e o saldo continuam usando somente dias apurados. Sem antecipar débitos de hoje ou de dias futuros.
  O seletor da equipe não entrega salários nem fichas pessoais aos gestores. Os cartões de funcionários mostram
  ficha, edição e crachá; os atalhos de banco, salário e planilha foram retirados dos cartões.
- O saldo diário do Banco de Horas começa na primeira batida registrada no PontoFácil, mesmo quando
  `banco_inicio` ou a admissão são anteriores. Sem batidas, não há débitos de jornada; créditos e ajustes
  explícitos continuam válidos. Dias sem batida depois do início seguem a apuração normal. Na readmissão,
  a primeira batida deve pertencer ao novo vínculo. A regra vale também nos relatórios e pedidos de folga.
- A Data da matrícula é guardada como `admissao`; a importação preserva essa referência em `banco_inicio`,
  sem usá-la para antecipar a apuração das jornadas.
  A Data de Efetivação é guardada separadamente em `efetivacao` e define a aquisição das férias.
- Cada ano completo desde a efetivação gera um ponto acumulável, equivalente a um pedido de 15 dias.
  A solicitação verifica os pontos adquiridos até seu início. Pedidos pendentes reservam pontos;
  aprovados os consomem; cancelados e recusados liberam a reserva. A efetivação não é inferida da matrícula.
- A preparação do CSV oficial considera somente os ativos. Os originais e a carga preparada ficam em
  `data/importacao-rh/`, fora do Git; a preparação não grava no banco e preserva todas as colunas de origem.
- As cargas abaixo já foram feitas. Em 18/12/2026 saíram do projeto `importar-rh.mjs`,
  `importar-rh-historico.mjs`, `importar-rh-horarios.mjs` e `importar-rh-grades.mjs`; voltam pelo
  histórico do git se for preciso repetir.
- A importação usa `scripts/importar-rh.mjs`: sem `--aplicar`, mostra a conciliação; com a opção, grava
  em uma transação. Concilia por e-mail, CPF ou matrícula, com nome exato normalizado como alternativa
  quando não há identificador correspondente. Ambiguidades e divergências de CPF interrompem a carga.
  Não altera grupos, permissões nem vínculos de ponto existentes. O histórico da fonte fica em
  `rh_importacoes`, restrito ao RH, e repetir a mesma carga não duplica cadastros.
- O CSV informa o salário atual, sem histórico de vigências. Para uma pessoa sem histórico salarial,
  o valor é registrado a partir do dia da importação; salários já existentes são preservados.
  Links de fotos, documentos e horários ficam preservados na fonte, sem presumir o conteúdo dos arquivos.
- O histórico das abas `Solicitacoes` e `ferias` é preparado por `scripts/importar-rh-historico.mjs`.
  A carga considera somente os funcionários ativos, preserva situação e comprovante original e usa
  o débito de cada item (sem repetir o total do pedido consolidado). Identificadores repetidos com
  conteúdo divergente ficam pendentes. As fontes completas, incluindo `Ferias_Aprovadas`, são
  preservadas em `rh_importacoes`; não são enviados e-mails nem se refazem aprovações antigas.
- As 11 referências de `01_Config_Links` ficam em ADM › Configurações › Regras gerais. São referências
  de importação, não uma sincronização automática com o Google. As batidas continuam vindo do PontoFácil.

### Planilha de horários no RH

- Fechamento confirmado pelo RH em 15/12/2026: os 13 saldos informados ficam preservados em
  `rh_saldos_oficiais`; 12 estão vinculados aos cadastros atuais e Guilherme permanece como histórico
  sem criar acesso. A referência vale até 15/12; novas movimentações contam a partir de 16/12.
  Os créditos anteriores não somam novamente. O fechamento completo aparece no Painel do RH.
  O pacote complementar inclui essa confirmação e os pedidos de David e Victor, ambos pendentes
  do gestor. A folga de Victor reserva 14h; 30h39 − 14h = 16h39 após aprovação, antes de outras
  movimentações posteriores.

- RH › Planilha de horários permite ao RH e ao ADM gerenciar os horários previstos, mantendo também
  a consulta existente em Tarefas › Planilha de Horas. Desde 15/12/2026 os gestores só consultam.
- A aba `Jornadas_Previstas` da planilha antiga informa minutos por dia, início e fim de vigência e
  links das planilhas individuais. Esses totais alimentam o previsto do Banco de Horas sem inventar
  entradas e saídas. A disponibilidade por faixa de relógio exige uma grade com horários definida.
- A tela permite editar totais diários (HH:MM), criar uma nova grade por horário, definir vigências,
  consultar versões anteriores, abrir a fonte original e exportar CSV. O histórico importado é
  preservado na auditoria. RH/Admin também podem editar ou excluir uma versão específica, inclusive
  importada, com motivo e conferência de versão. Exclusão é lógica e retira a versão do cálculo;
  as versões restantes ou a jornada antiga passam a valer.
- "Adicionar plano de estudo" usa o formulário do HTML antigo: PDF até 12 MB, horas semanais, início
  preferido, almoço, dias de trabalho, opção de limpar a grade e aulas para conferência (uma por linha).
  Texto informado tem prioridade sobre o PDF. PDFs em tabela são lidos localmente pelo PDF.js servido
  pelo próprio sistema; digitalizações sem texto exigem aulas manuais. Não há OCR nem serviço externo.
  A geração reserva as aulas e o almoço e distribui a carga exata em blocos de 30 minutos, entre 07h e
  21h. Preservar a grade contabiliza o trabalho já marcado. Falta de espaço ou linha inválida impede a
  aplicação da grade; nenhum horário anterior é alterado nesse caso. É necessário Salvar horário
  para persistir a versão e atualizar o previsto do banco.
  O PDF anexado tem limite e endpoint próprios, exclusivos do RH. Os
  demais anexos continuam com limite de 10 MB e as permissões de documentos existentes.
- Entre versões que abrangem o mesmo dia, vale a de início mais recente; empate usa a última gravada.
  Aplicam-se as decisões confirmadas: Antonio Davi com 20h semanais no início de 27/04/2026;
  Hugo e Pedro com a versão de início mais recente, preservando todas as versões anteriores.
- `scripts/importar-rh-horarios.mjs` confere a carga dos ativos; `--aplicar` grava em transação e
  repetir a mesma carga não duplica versões. A fonte e os ajustes confirmados ficam em `rh_importacoes`.
  `scripts/montar-pacote-rh.mjs` inclui os horários no pacote privado usado na implantação.
- As grades individuais do Google são preparadas por `scripts/preparar-rh-grades.mjs`, a partir do
  retrato privado `data/importacao-rh/grades-google.json`. A primeira coluna informa blocos de 30
  minutos; o cabeçalho informa os sete dias. Usa a aba mais recente (primeira da planilha), lendo
  trabalho por texto ou pela cor verde da legenda, e separando almoço e aulas. A carga diária deve
  coincidir com a vigência atual já importada; divergências interrompem a preparação.
- `scripts/importar-rh-grades.mjs` confere os vínculos existentes por matrícula; `--aplicar` grava as
  grades em uma transação e verifica se ficaram vigentes. Não cria funcionários nem concilia contas.
  Preserva versões anteriores, permissões, batidas e totais diários. Repetir a carga não duplica grades.
  O pacote completo inclui essas grades quando o arquivo privado `grades-preparadas.json` existe.
- Para aplicar somente as grades no servidor, execute `deploy/importar-grades.ps1` no PowerShell
  deste computador. O script prepara a carga, envia por SSH, faz backup e confere as 12 grades após
  gravar. `-Conferir` apenas prepara os arquivos locais. Não é uma sincronização contínua com o Google.

- A folha (Diretor aprova, Financeiro paga) e o rateio do HH por projeto são coisas diferentes. A
  folha paga o salário. O rateio só passa o custo das horas para o projeto (débito em custo de
  mão de obra do projeto, crédito na conta redutora da despesa de pessoal), sem mudar o salário
  nem o total da DRE.
- Enquanto o porte do RH não chega, o Engenharia precisa do valor da hora para mostrar o custo de
  HH. Esse cadastro provisório passa a ser do grupo Grupo_RH, já no formato de salário mensal com data
  de início.
