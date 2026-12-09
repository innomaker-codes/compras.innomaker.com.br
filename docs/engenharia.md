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

A fechar antes de implementar.
