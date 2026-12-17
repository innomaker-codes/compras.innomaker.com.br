# Grupos e permissões

Levantamento do código e da configuração local em 17/12/2026. Não é um inventário do diretório Authelia/lldap em produção. Os nomes abaixo são os padrões; `GRUPO_*` pode alterá-los no ambiente do servidor.

Nomes definidos para o login:

| Nome anterior | Nome definido | Grupo no diretório |
| --- | --- | --- |
| `RH` | `Grupo_RH` | [53](https://lldap.innomaker.com.br/group/53) |
| `sac_admin` | `sac_admin` (ADM) | [15](https://lldap.innomaker.com.br/group/15) |
| `Compras_Engenharia` | `Grupo_Engenharia` | [62](https://lldap.innomaker.com.br/group/62) |
| `Compras_Financeiro` | `Grupo_Financeiro` | [49](https://lldap.innomaker.com.br/group/49) |
| `Compras_Manutencao` | `Grupo_Manutencao` | [57](https://lldap.innomaker.com.br/group/57) |
| `Compras_Suprimentos` | `Grupo_Suprimentos` | [50](https://lldap.innomaker.com.br/group/50) |
| `funcionarios` | `Grupo_Funcionarios` | [14](https://lldap.innomaker.com.br/group/14) |

Os identificadores e nomes foram fornecidos pela usuária; o diretório não foi alterado por este trabalho. A migração 080 atualiza os nomes antigos apenas no cache de grupos do banco local. Em produção, o login continua sendo a fonte dos grupos. Atualizar também as variáveis `GRUPO_*` do ambiente e a regra do Authelia que exige o grupo de funcionários ao realizar a renomeação no diretório. O código converte configurações com os nomes padrão antigos para os atuais ao iniciar, mas continua exigindo os novos grupos recebidos do login. Depois de atualizar código/configuração é preciso reconstruir e recriar o container do app, conforme `deploy/LEIA-ME.md`.

| Grupo | Áreas e alcance |
| --- | --- |
| `Grupo_Funcionarios` | Obrigatório para entrar, inclusive para administradores. Solicitação e Minhas solicitações; tarefas pessoais, calendário e aniversariantes, solicitações ao RH e demais recursos pessoais. Inventário consultável sem valores. Não libera gestão dos outros funcionários. |
| `sac_admin` | ADM e acesso geral às áreas, com as regras específicas de aprovação, impedimento de aprovar o próprio pedido e perfis financeiros ainda aplicáveis. Administra acessos, configurações e cadastros. |
| `Grupo_Financeiro` | Financeiro e Consulta. O perfil configurado em ADM › Acessos limita as ações financeiras: Administrador, Financeiro (operador), Aprovador / Diretoria ou Só leitura. |
| `Grupo_Suprimentos` | Suprimentos, Estoque e Consulta; operação das compras e gestão do estoque e empréstimos, incluindo valores, entradas e movimentações. O estoque fica sob responsabilidade de Suprimentos, sem grupo separado. |
| `Grupo_Consulta` | Consulta geral a pedidos, compras e números, sem conceder operação de compras ou pagamentos. Reconhecido pelo código; precisa existir e ser atribuído no diretório do login. |
| `Grupo_Manutencao` | Gestão de manutenção: ativos, triagem e distribuição de OMs, planos preventivos, calendário, indicadores, FAQ e manual. Qualquer funcionário pode ser técnico das OMs atribuídas, sem este grupo. |
| `Grupo_Engenharia` | Engenharia; acesso aos cronogramas e tarefas de todos os projetos. |
| `Grupo_RH` | Gestão do RH: funcionários, fichas, salários, ponto, banco de horas, pedidos e folha. Propõe criação, edição e exclusão de eventos e feriados no calendário; a mudança depende de aprovação. |
| `Projeto_<nome do projeto>` ou grupo definido no projeto | Acesso ao projeto e à lista prevista, incluindo preços dos materiais; permite incluir/importar materiais e alterar/cancelar os próprios, com as aprovações previstas. Não concede por si só acesso aos números financeiros gerais e à gestão do projeto. Qualquer funcionário pode fazer pedidos avulsos. |

Os grupos vêm do Authelia/lldap quando a pessoa faz login; não são criados nem configurados pelo ADM deste sistema. No modo de teste os grupos vêm das contas de teste. Consulta também é liberada automaticamente para gerentes, diretores e substitutos de centros ativos. ADM › Acessos permite consultar os grupos e suas áreas, sem editar grupos ou conceder áreas extras. Permissões extras antigas guardadas no banco não concedem mais acesso. Os nomes dos grupos são configuráveis no ambiente.

## Papéis atribuídos no sistema

- Gerente/Gestor, Diretor e substituto: definidos por centro de custo. Ser responsável por qualquer centro ativo libera automaticamente a área Consulta geral de pedidos e compras, sem grupo adicional. As aprovações e a gestão dos centros continuam seguindo seus vínculos; os números financeiros dos projetos continuam sujeitos às regras próprias de cada projeto.
- Gestão de manutenção: concedida pelo grupo de login `Grupo_Manutencao`, além do acesso administrativo geral. O cadastro como Gerente/Diretor do centro Manutenção continua definindo as aprovações de compras desse centro, sem conceder gestão operacional de manutenção.
- Aprovação do calendário: Diretor ativo do centro Diretoria; se não houver Diretor ativo ou se o pedido for dele próprio, encaminha ao ADM. Quem pediu não aprova a própria mudança.
- Perfil financeiro: complementa a área Financeiro; o grupo de login sozinho não define separação entre operador, aprovador e consulta.

## Impacto da retirada de áreas extras do ADM

| Situação anterior | Efeito e providência |
| --- | --- |
| Área Estoque dada individualmente | A gestão do estoque passa pelo `Grupo_Suprimentos`. `Grupo_Estoque` não é reconhecido como grupo de acesso. |
| Área Consulta dada individualmente | Gerentes, diretores e substitutos de centros ativos recebem Consulta automaticamente. Para outras pessoas, pode vir de `Grupo_Consulta`, Financeiro ou Suprimentos. |
| RH, Engenharia, Financeiro, Suprimentos ou Manutenção concedidos como extra | É necessário atribuir o grupo correspondente no diretório de login. Sem ele, a área deixa de ser concedida. |
| ADM concedido como extra ou por `ADMIN_EMAILS` | É necessário o grupo `sac_admin` (ou o nome configurado). A lista de e-mails não concede mais ADM. Todos continuam precisando de `Grupo_Funcionarios`. |
| Pré-cadastro e edição de pessoa no ADM | Continuam disponíveis para o cadastro, situação de acesso e vínculos operacionais. Não permitem conceder áreas ou alterar os grupos recebidos do login. |
| Gerente, Diretor e substituto | Permanecem definidos por centro de custo e passam a receber Consulta geral quando há vínculo ativo; as aprovações continuam vinculadas aos seus centros. |
| Antigo acesso técnico por `Grupo_Manutencao` | Esse grupo passa a conceder gestão operacional completa. Para atender apenas às próprias OMs, basta ser funcionário; não atribuir o grupo de gestão a todos os técnicos. |
| Gerente/Diretor do centro Manutenção sem o grupo | Mantém seu papel nas aprovações de compras do centro; deixa de ter gestão operacional de manutenção somente por esse vínculo. |
| Avisos e pendências de gestão de manutenção | A triagem é direcionada às pessoas com a área Manutenção pelo grupo do login; sem nenhuma, os avisos vão para o ADM. |

Esses efeitos descrevem as regras; não foi consultado o diretório de produção nem identificado quais pessoas dependem de extras. Antes de publicar esta alteração, conferir os grupos das pessoas que precisam manter cada área. Nenhum grupo foi criado ou atribuído no Authelia/lldap por esta alteração.

O grupo `sac_admin` continua existindo. A retirada é da concessão manual de áreas pelo ADM. O perfil interno do Financeiro (operador, aprovador ou leitura) é uma restrição adicional já existente e continua preservado, inclusive para não transformar usuários de leitura em operadores. Retirar também essa configuração exige mapear esses perfis para grupos de login, como sugerido abaixo.

## Outros grupos sugeridos

1. **`Grupo_Consulta`**, somente se houver pessoas sem papel de gerente/diretor que precisem de consulta geral sem operar compras. Para gerentes e diretores, nenhum grupo adicional é necessário. Não criar grupo de Estoque: a responsabilidade fica com `Grupo_Suprimentos`.
2. **`Grupo_Financeiro_Aprovador` e `Grupo_Financeiro_Consulta`**: permitir que também o perfil interno do Financeiro venha do login. Exige implementar o mapeamento dos perfis e migrar quem hoje tem perfil Aprovador ou Só leitura antes de retirar a configuração interna. Esses nomes ainda não concedem permissões no código.
3. **`RH_Cadastros` e `RH_Folha`**: úteis se pessoas diferentes cuidam de cadastro/eventos e de salário/folha. Exige separar permissões no código antes de criar os grupos; apontar ambos para a atual área `rh` continuaria dando o mesmo acesso amplo. Esses nomes ainda não concedem permissões no código.

Não é necessário um grupo especial de técnico de manutenção: qualquer funcionário pode receber uma OM. Gerentes, diretores e substitutos continuam vinculados aos seus centros no sistema.

## Aniversariantes

O calendário usa `nascimento` da ficha do funcionário no RH, nos formatos `AAAA-MM-DD` ou `DD/MM/AAAA`, e o nome social quando preenchido. Agenda, Mês, Semana e Lista mostram os aniversários dos funcionários ativos, não excluídos e sem desligamento, sem divulgar ano de nascimento, idade ou demais dados da ficha. Datas ausentes ou inválidas não geram evento. O aniversário se repete anualmente; 29/02 aparece nos anos bissextos. Nas visões Mês, Semana e Lista há a camada Aniversariantes para mostrar ou ocultar.
