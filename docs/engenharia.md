# Engenharia: pesquisa e decisões

Módulo pedido em 09/12/2026: cronograma e tarefas dos projetos, no estilo MS Project ou ClickUp.
O levantamento do menu está em [levantamento-menu.md](levantamento-menu.md).

## Pesquisa de referência

Feita em outra conversa, sem acesso à web nem ao GitHub, com conhecimento até meados de 2026.
Antes de usar qualquer projeto ou biblioteca, conferir no GitHub a licença e se ainda recebe
atualizações.

### 1. Plataformas completas para usar como base ou referência

| Projeto | Parece com | Gantt | Stack | Licença |
|---|---|---|---|---|
| OpenProject (opf/openproject) | MS Project na web | Sim, com dependências e linha de base | Ruby on Rails + Angular | GPL-3.0 (alguns recursos só na versão Enterprise) |
| Plane (makeplane/plane) | ClickUp, Jira, Linear | Visão de linha do tempo | Next.js + Django | AGPL-3.0 |
| Leantime (leantime/leantime) | ClickUp simplificado | Sim | PHP | AGPL-3.0 |
| Vikunja (go-vikunja/vikunja) | ClickUp leve | Sim, simples | Go + Vue | AGPL-3.0 |
| Redmine (redmine/redmine) | Clássico e robusto | Sim | Ruby on Rails | GPL-2.0 |
| Huly (hcengineering/platform) | Linear + Notion + chat | Não tem foco em Gantt | TypeScript/Svelte | EPL-2.0 |
| Taiga | Ágil (Scrum e Kanban) | Não | Django + Angular | MPL-2.0 |

Os programas de desktop mais próximos do MS Project são o ProjectLibre (Java, CPAL) e o
GanttProject (Java, GPL-3.0). Servem de referência para as funções (caminho crítico, recursos,
linha de base), não de base para um site.

### 2. Bibliotecas de Gantt, para construir do zero

| Biblioteca | Licença | Observação |
|---|---|---|
| SVAR Gantt (React, Svelte, Vue) | MIT no núcleo | Bonita e moderna. Alguns recursos avançados são pagos (PRO). |
| Frappe Gantt | MIT | Simples e leve (SVG). Boa para um MVP. |
| DHTMLX Gantt Standard | GPL-2.0 | Muito completa, mas a GPL obriga a abrir o código. Caminho crítico e agendamento automático só na versão PRO, paga. |
| ngx-gantt (worktile) | MIT | Para quem usa Angular. |
| gantt-task-react | MIT | Simples e pouco mantida. |

Evitar Bryntum, Syncfusion e Highcharts Gantt: são comerciais, não open source.

### 3. Compatibilidade com MS Project e ProjectLibre

MPXJ (LGPL) é a biblioteca que o ProjectLibre usa para ler arquivos .mpp do MS Project. Lê e grava
MPP, MPX, XML (MSPDI) e outros formatos, com versões para Java, .NET e Python (`pip install mpxj`).
Com ela, o site importa e exporta projetos do MS Project.

### 4. Recomendação da pesquisa

- **Caminho A, adaptar uma plataforma pronta (mais rápido).** Cronograma no estilo MS Project:
  OpenProject. Tarefas no estilo ClickUp: Plane. Com GPL ou AGPL, quem oferece o site como serviço
  e modifica o código precisa publicar as modificações.
- **Caminho B, construir do zero (controle total e licença livre).** Next.js/React + PostgreSQL;
  SVAR Gantt ou Frappe Gantt (MIT) para o Gantt; dnd-kit para o Kanban; MPXJ num serviço separado
  para .mpp; motor próprio de agendamento (dependências término-início, início-início etc., folga
  e caminho crítico).

## Como isso encaixa no sistema atual

- O sistema é Node.js + Express + PostgreSQL, com telas em JavaScript puro, sem React e sem etapa
  de build. As bibliotecas de tela ficam copiadas em `public/js/vendor` (como o gerador de QR).
  O Caminho B da pesquisa (Next.js/React, dnd-kit) teria de ser adaptado a isso.
- **Frappe Gantt** é JavaScript puro, MIT, em SVG: dá para copiar em `public/js/vendor` como o QR.
  Outra opção é desenhar o Gantt no próprio sistema, que já desenha os gráficos dele mesmo.
  SVAR, ngx-gantt e gantt-task-react dependem de React, Svelte, Vue ou Angular.
- **MS Project:** o MS Project e o ProjectLibre salvam em XML (MSPDI). Ler e gravar esse XML dá
  para fazer no próprio Node, sem serviço extra. O arquivo .mpp só com o MPXJ, que pede um serviço
  em Java, .NET ou Python rodando ao lado do sistema no servidor.
- **Ligações com o que já existe:** o projeto em Serviços (centro de custo PRJ-xxx), Gerente,
  Diretor e grupo do projeto, lista de materiais, solicitações de compra e prazos das compras
  (Calendário). Uma plataforma separada (Caminho A) teria login e cadastro de projetos próprios,
  sem essas ligações.

## Decisões

09/12/2026:

| Assunto | Decisão |
|---|---|
| Caminho | Construir dentro do sistema: mesmo login, ligado aos projetos de Serviços, ao grupo do projeto, à lista de materiais e às compras. Nada de plataforma separada. |
| Foco | Cronograma e tarefas juntos: as mesmas tarefas em Gantt (datas, dependências, caminho crítico, linha de base) e em quadro (a fazer, fazendo, feito), com responsável, prazo e comentários. |
| MS Project | Importar e exportar o XML (MSPDI) que o MS Project e o ProjectLibre salvam, no próprio sistema. Sem .mpp e sem serviço extra. |
| Quem edita | Gerente e Diretor do projeto, mais a nova área Engenharia (grupo do login ou extra em ADM › Acessos). O grupo do projeto vê o cronograma e atualiza só as próprias tarefas. |
| Menu | Novo grupo Engenharia com Serviços (sai de Minhas) e Cronogramas. Minhas tarefas virou a aba Tarefas, no alto do menu (09/12/2026, ver abaixo). Cada projeto ganha a parte Engenharia, que reúne a lista de compras (tudo o que já existe em Serviços), o cronograma (estilo MS Project) e as tarefas (estilo ClickUp). |
| Centros | Todos os projetos (PRJ). Manutenção e Suprimentos continuam com o Calendário que já têm. |
| Ligações | Compras (solicitações ligadas à tarefa; aviso quando a entrega passa do início da tarefa), Calendário (camada Engenharia), Avisos (sino e e-mail ao receber tarefa e quando ela atrasa) e Horas. |
| Dias de trabalho | O Gerente escolhe os dias da semana de trabalho do projeto (padrão: segunda a sexta; pode incluir sábado e domingo). Os feriados vêm do calendário de feriados e o Gerente não os altera. |
| Feriados | Calendário de feriados cuidado pelo ADM, já preenchido com os nacionais, os do estado do Rio de Janeiro e os de São Gonçalo. "Internacionais" = as datas mundiais que já são feriado aqui (Ano-Novo, Sexta-feira Santa, Dia do Trabalho, Natal), marcadas também como internacionais. Datas sem confirmação na pesquisa (Carnaval, Corpus Christi, 10/01 em São Gonçalo) entram marcadas "conferir", para o ADM decidir. |
| Horas e HH | As horas têm custo (HH). O valor da hora vem do salário cadastrado no RH: salário do mês ÷ 220 (aumento vale da data dele e não muda o passado). O salário fica só com o RH; o Gerente vê o custo de HH das tarefas e o total do projeto, sem ver o salário. As horas são lançadas no Meu RH (aba Horas nos projetos). |
| HH no Financeiro | Rateio automático por projeto: débito em custo de mão de obra do projeto e crédito numa conta redutora da despesa de pessoal (contas escolhidas em Financeiro › Ajustes). O salário não muda e o total da DRE também não; o custo passa para o projeto e entra no lucro. Proposta: fechamento mensal (um lançamento por projeto no mês), a confirmar. |
| Apontamento de horas | A Central de RH vem para este sistema (hoje está no "Sistema Innomaker", outro sistema, com login e banco próprios). As horas são lançadas no RH e ligadas ao projeto e à tarefa. O porte do RH é um projeto à parte, com decisões próprias. |

### Pesquisa de feriados (09/12/2026)

- Estado do Rio de Janeiro: São Jorge, 23/04 (Lei Estadual 5.198/2008), confirmado. Carnaval: as
  fontes tratam como ponto facultativo (decreto estadual a cada ano). Corpus Christi: notícias de
  2025 falam em feriado estadual e de 2026 em ponto facultativo; conferir.
- São Gonçalo: aniversário da cidade, 22/09 (emancipação em 1890), confirmado. São Gonçalo do
  Amarante, 10/01: só aparece no calendário dos bancos (Febraban); conferir a lei municipal.
- Feriados "internacionais": não há lista oficial; ficou decidido usar as datas mundiais que já são
  feriado nacional.

### Tarefas e ausências (09/12/2026)

| Assunto | Decisão |
|---|---|
| Aba Tarefas | No alto do menu, junto do Banco de Horas (era Meu RH), no lugar de Minhas tarefas (o endereço antigo leva para ela). Reúne as tarefas do cronograma e as avulsas, em Comigo, Para conferir, Que passei e Concluídas. |
| Tarefa avulsa | Quem cuida de alguma área ou projeto (Gerente, Gestor, Diretor ou substituto) e o ADM passam para outra pessoa. Quem passou confere; o ADM também pode. |
| Conferência | Concluir deixa a tarefa esperando conferência e avisa quem confere: no cronograma, o Gerente do projeto (se ele for o responsável, o Diretor); quem edita o cronograma também pode conferir. Devolver volta para Fazendo com o motivo. Ninguém confere a própria tarefa. O cronograma mostra o selo (esperando conferência, devolvida, conferida). |
| Anotações e conversa | Só quem recebeu escreve anotações; quem confere lê. A conversa é entre quem recebeu e quem confere, com aviso a cada mensagem. No cronograma, a conversa é a mesma dos comentários da tarefa. |
| Ausências | Férias, folga e atestado de dia inteiro, já aprovados no RH, de quem tem tarefa aberta no projeto: aviso no alto do cronograma, dias riscados no Gantt e a camada Engenharia do Calendário. Folga de poucas horas não mexe nas datas. |
| Quem decide as datas | O Gerente do projeto (o Diretor, se o ausente for o Gerente; o ADM sempre; nunca a própria pessoa). "Mudar as datas" recalcula as tarefas da pessoa e as que dependem delas e avisa a pessoa; "Manter as datas" deixa só o aviso. Dá para desfazer. A equipe vê "Ausente", sem o motivo. |

### Projetos, quadro de Tarefas e Disponibilidade (09/12/2026, tarde)

| Assunto | Decisão |
|---|---|
| Projetos | Engenharia › Projetos lista os projetos; entra-se pelo nome e o projeto tem as abas Lista de compras e Cronograma. Cronogramas saiu do menu (o endereço antigo leva a Projetos). |
| Quadro de Tarefas | Tarefas virou um quadro (kanban) com A fazer, Fazendo, Esperando conferência e Concluídas. Arrastar faz o mesmo que os botões: começar, concluir, conferir, devolver. Biblioteca SortableJS (MIT, em `public/js/vendor`), carregada só no navegador. A tabela continua em Ver como › Lista. |
| Inspeções | As inspeções pendentes de quem vai conferir são cartões em A fazer (clique abre a inspeção; não se arrastam). Suprimentos e Estoque têm o filtro Inspeções de todos. Inspeções saiu do menu; a tela completa continua, aberta pelo quadro. |
| Calendário | Fica somente em Minhas › Calendário. Não há aba de calendário em Tarefas nem uma segunda entrada no RH; os endereços antigos levam à tela única. |
| Disponibilidade | Engenharia › Disponibilidade, para Gerentes e Diretores dos centros, RH e ADM: quantas pessoas estão na jornada (Planilha de Horas) em cada meia hora da semana. Ver `docs/rh.md`. |

### Equipe dos projetos, Tarefas e Calendário (15/12/2026)

| Assunto | Decisão |
|---|---|
| Equipe do projeto | Cada projeto tem a aba Funcionários. O Gerente e o Diretor do projeto (e o ADM) incluem e tiram pessoas, sem a pessoa precisar do grupo do login. Quem está no grupo do login (`Projeto_<nome>`) continua valendo e aparece junto, marcado "Grupo do login" (sai pelo login). Tabela `centro_equipe`; servidor em `src/routes/equipe.js` e `src/lib/equipe.js`. |
| O que a equipe vê | O mesmo que o grupo do projeto via: lista de compras (com o preço dos materiais), cronograma e as suas tarefas. Nada de valores do projeto (teto, Dashboard, voucher, orçado, realizado): esses continuam com quem cuida do centro, Financeiro e ADM. |
| Departamento com voucher | Aparece em Engenharia › Projetos como um projeto, com Cronograma e Funcionários (sem Lista de compras). A equipe é só quem foi incluído (não vem da ficha do RH). |
| Disponibilidade | O menu Engenharia › Disponibilidade aparece para quem é Gerente ou Diretor de algum projeto ou departamento com voucher, o RH e o ADM. O Gerente e o Diretor veem só as equipes dos seus centros; o RH e o ADM, todos. Cada projeto também tem a aba Disponibilidade, só com a equipe dele (`GET /api/rh/disponibilidade?centro=`). |
| Tarefa pessoal | Qualquer pessoa cria uma tarefa para si (Nova tarefa sem "Para quem", ou a linha rápida no alto de A fazer, que lê o prazo da última palavra: hoje, amanhã, sexta, 18/12). Só a dona vê (nem o ADM); não tem conversa nem conferência; concluir encerra. Tarefa passada a alguém continua como antes: quem passou vê e confere. |
| Quadro | Filtros (busca, área ou projeto, prazo, pessoa) guardados no navegador; prazo por extenso (Hoje, Amanhã, sexta, Atrasada há 3 dias); ponto de mensagem nova; modo compacto; progresso do checklist no cartão. Visão Semana: Atrasadas, Hoje, Amanhã, Esta semana, Próxima semana, Depois, Sem prazo (em Comigo, também inspeções). Eventos, feriados e demais datas ficam em Minhas › Calendário. |
| Checklist | Cada tarefa (avulsa, pessoal ou do cronograma) tem itens para marcar, incluir, tirar e reordenar. Mexe quem recebeu e quem passou (no cronograma, quem edita). Tabela `tarefa_itens`. |
| Calendário | Desenhado com o EventCalendar (MIT, `public/js/vendor/event-calendar.esm.js`, estudado contra FullCalendar, TOAST UI e Schedule-X): Mês, Semana e Lista, com as mesmas camadas. Tarefas do cronograma aparecem do início ao fim. Clicar numa tarefa abre o painel; clicar num dia cria uma tarefa com esse prazo. Arrastar muda o prazo da avulsa (quem passou e o ADM) e da pessoal (a dona); as do cronograma não arrastam (a data é do Gerente). O servidor aceita `?de=&ate=` (até 62 dias). |
