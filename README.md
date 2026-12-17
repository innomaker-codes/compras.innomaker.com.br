# Sistema Integrado Innomaker

O [plano de finalização do ERP](docs/plano-finalizacao-erp.md) organiza as entregas de Comercial e Engenharia até junho de 2027 e a homologação dos demais módulos. A validação departamental segue a [matriz de homologação](docs/homologacao-erp.md).

Aplicativo local que integra a Central de Suprimentos, as listas de materiais dos projetos e o Inventário.
Inclui navegação por perfil, aprovação de listas e pedidos, cotações, compras, pagamentos, reembolsos,
recebimento e inspeção, estoque, etiquetas, indicadores, avisos e cadastros.
Os arquivos Apps Script enviados servem como referência; o aplicativo usa Node.js e PostgreSQL/PGlite.

As decisões do projeto estão em [`docs/decisoes.md`](docs/decisoes.md).

## Testar no seu computador

Não precisa instalar banco de dados nem Docker para testar: o sistema usa um PostgreSQL embutido.

### 1. Instale o Node.js (uma vez só)

Baixe o **Node.js 22 LTS** em https://nodejs.org e instale com as opções padrão.
Para conferir, abra um terminal e digite `node -v`. Deve aparecer `v22.12` ou mais novo.

### 2. Abra o projeto no VS Code

Descompacte o arquivo `.zip`, abra o VS Code e use **Arquivo > Abrir pasta** na pasta `compras-innomaker`.

### 3. Rode três comandos

Abra o terminal do VS Code (**Terminal > Novo terminal**) e digite, um de cada vez:

```
npm install
npm run setup
npm run dev
```

- `npm install` baixa as bibliotecas (só na primeira vez).
- `npm run setup` cria o arquivo `.env` e o banco de teste com dados de exemplo.
- `npm run dev` liga o sistema. Ele reinicia sozinho quando você altera um arquivo.

### 4. Abra no navegador

Acesse o endereço exibido no terminal. A porta padrão é **3000**; o `.env` deste computador pode definir outra porta (por exemplo, **3080**).

No topo aparece a faixa amarela **Modo de teste**. Nela você escolhe quem está usando o sistema,
para ver o que cada pessoa enxerga e pode fazer:

| Pessoa de teste | Áreas |
| --- | --- |
| Rebeca Carvalho | ADM (pode tudo) |
| Gerente de Teste | Gerente de todos os projetos e áreas de teste |
| Diretora de Teste | Diretora de todos os projetos e áreas de teste |
| Suprimentos de Teste | Suprimentos e Consulta |
| Financeiro de Teste | Financeiro e Consulta |
| Estoque de Teste | Estoque |
| Solicitante de Teste | Só Solicitação e Minhas solicitações |

Os nomes dos projetos são os reais (LAVA, NAB, NITEE…), mas **os números 101 a 109 são fictícios**.

Para parar o sistema, clique no terminal e aperte **Ctrl + C**.

## O que testar

- [ ] Em ADM > Acessos, ver os grupos do Authelia de cada pessoa. No modo de teste, editar os grupos simulados e conferir no seletor o que muda (sem `funcionarios`, a pessoa não entra).
- [ ] Abrir Inventário e trocar o tema claro/escuro para ver o ícone da aba mudar.

- [ ] Conferir o menu lateral de cada pessoa de teste: Minhas, Suprimentos, Financeiro, ADM e Consulta.
- [ ] Em Minhas > Solicitações, usar "Solicitar", salvar um rascunho e achá-lo na aba Rascunhos salvos.
- [ ] Como Financeiro, alterar um centro de custo; como ADM, aprovar ou recusar em Financeiro > Centros de custo.
- [ ] Em Consulta, ver todos os pedidos, inclusive cancelados, recusados e em aprovação.

- [ ] Em **Projetos**, conferir previstos, não previstos, pedidos, revisões, resumo, visão do cliente e subprodutos.
- [ ] Fechar uma lista prevista e aprová-la como Gerente e depois Diretora.
- [ ] Solicitar materiais, cotar, aprovar comercialmente e registrar a compra.
- [ ] Registrar pagamento com comprovante e acompanhar entregas e inspeções.
- [ ] Registrar chegada avulsa, incluindo modelo, responsável e manual; conferir as séries por unidade.
- [ ] Dar baixa, conferir a exigência de etiqueta e estornar uma baixa com motivo.
- [ ] Imprimir etiquetas A4 e exportar os dados para CSV compatível com Excel.
- [ ] Solicitar e pagar reembolso com pessoas diferentes, respeitando o conflito de interesse.
- [ ] Consultar indicadores, vigências dos vouchers e o manual **Como usar**.

- [ ] Criar um projeto: o código vira `PRJ-023` a partir do número 23.
- [ ] Tentar criar outro projeto com o mesmo número: o sistema recusa.
- [ ] Editar um projeto: o motivo é obrigatório e aparece no **Histórico**.
- [ ] Desativar e reativar um fornecedor.
- [ ] Cadastrar um fornecedor com CNPJ errado: o sistema avisa.
- [ ] Cadastrar o site e os canais de compra de um fornecedor, na própria tela de Fornecedores (incluir, editar com motivo e desativar).
- [ ] Numa cotação, escolher o fornecedor e o canal de compra da proposta.
- [ ] Em **Acessos**, mudar as áreas de uma pessoa e conferir no seletor de teste o que muda para ela.
- [ ] Tentar tirar o ADM da única administradora: o sistema recusa.
- [ ] Tentar desativar o Gerente de Teste: o sistema avisa em quais projetos ele aprova.
- [ ] Trocar para "Solicitante de Teste": os botões de editar e o menu Administração somem.
- [ ] Abrir o sistema em duas janelas e alterar algo numa: a outra atualiza sozinha.
- [ ] Em **Auditoria**, ver tudo o que foi feito, por quem e com qual motivo.
- [ ] Abrir no celular (mesma rede): troque `HOST=127.0.0.1` por `HOST=0.0.0.0` no `.env` e acesse pelo IP do computador.

## Comandos úteis

| Comando | O que faz |
| --- | --- |
| `npm run dev` | Liga o sistema para teste |
| `npm test` | Roda os testes automáticos das regras (banco em memória, não mexe nos seus dados) |
| `npm run setup` | Recria o `.env` (se não existir) e inclui os dados de teste que faltarem |

**Começar do zero:** pare o sistema, apague a pasta `data` e rode `npm run setup` de novo.

No VS Code, a aba **Executar e depurar** tem duas opções prontas: rodar o sistema e rodar os testes.

## Como o projeto está organizado

```
src/
  server.js            servidor: segurança, rotas, tempo real
  config.js            leitura do .env
  db/                  banco: conexão, migrações, dados de teste
    migrations/        estrutura das tabelas (uma migração por fase)
  lib/
    auth.js            identidade (Authelia) e permissões por área
    mutacao.js         toda gravação: transação, envio único, versão, auditoria
    http.js            validações (texto, e-mail, CPF/CNPJ, links…)
    realtime.js        avisos em tempo real (Socket.IO)
  routes/              uma rota por assunto
public/                telas (HTML, CSS e JavaScript, sem framework)
test/                  testes automáticos
deploy/                instalação no servidor (Docker, proxy, backup)
docs/                  decisões do projeto
```

## Segurança já incluída

- Sem senha no sistema: o Authelia identifica a pessoa.
- Permissão conferida no servidor em toda ação.
- RLS no banco (migração 007): cada requisição roda com o papel limitado `compras_app` e a identidade da pessoa; notificações, fila de e-mails, anexos e cadastros têm políticas próprias. Testes em `test/rls.test.js`.
- Gravações só aceitas do próprio site (bloqueia ações disparadas por outro site).
- Limite de requisições por minuto, cabeçalhos de segurança e política de conteúdo restrita.
- Toda gravação com transação, auditoria e proteção contra envio duplicado.
- Nada é apagado; registros são desativados com motivo.

## Colocar no servidor

Veja [`deploy/LEIA-ME.md`](deploy/LEIA-ME.md): passo a passo para o naboserver (Traefik + Authelia), com os comandos para o PowerShell.

## Empréstimos de equipamentos LAVA

Em **Minhas > Empréstimos LAVA**, funcionários escolhem equipamentos e registram sua retirada
por 2 ou 6 horas, 1 ou 3 dias, ou 1 semana. A confirmação inicia o prazo e registra os itens em posse.
O empréstimo permite devoluções parciais, informa atrasos e preserva o histórico de cada devolução.

O **Estoque** monta o catálogo com **Disponibilizar equipamento** ou pela opção
**Disponibilizar para empréstimos de equipamentos LAVA** ao cadastrar/editar um ativo ou equipamento técnico.
Os registros existentes não entram automaticamente no catálogo. Não é necessário cadastrar senhas novas.

As quantidades emprestadas e as devolvidas com problema são descontadas do disponível para novas
retiradas e baixas, sem virar consumo ou custo de projeto. A quantidade total e o valor dos equipamentos
permanecem no inventário. Estoque/Suprimentos libera unidades após reparo ou reposição, com justificativa.

Uma devolução atrasada impede novas retiradas por padrão. O ADM pode permitir a exceção em Configurações.
Com as rotinas habilitadas, o sistema avisa 30 minutos antes do prazo e uma vez por dia de atraso.
O envio por e-mail depende do SMTP; sem SMTP, os e-mails ficam como simulados.
O fluxo é local ao novo sistema; não sincroniza automaticamente os Apps Script ou o aplicativo externo de manutenção.

## Engenharia e RH

Em **Engenharia > Cronogramas** cada projeto tem Gantt (ligações, caminho crítico, linha de base,
feriados, ausências da equipe), quadro e lista de tarefas, com importação e exportação do MS Project (XML).
A aba **Tarefas** (no alto do menu) reúne as tarefas do cronograma e as avulsas, com conferência de quem passou. As horas são lançadas no **Meu RH**, aprovadas em **Aprovações > Horas**
e fechadas por mês pelo Financeiro em **HH dos projetos**. Decisões em [`docs/engenharia.md`](docs/engenharia.md).

A **Central de RH** (só o grupo `RH`, variável `GRUPO_RH`) cadastra funcionários, jornada, salário e
banco de horas, decide pedidos e ajustes de ponto e gera a folha do mês; o Diretor aprova e o Financeiro recebe
em Contas a pagar. O ponto vem do PontoFácil (variáveis `PONTO_URL`, `PONTO_USUARIO` e `PONTO_SENHA` no
.env do servidor). Cada pessoa vê o seu banco de horas, pede ajuste do ponto e faz pedidos no **Meu RH**. Decisões em
[`docs/rh.md`](docs/rh.md).

## Próximas melhorias

[`docs/melhorias-mercado.md`](docs/melhorias-mercado.md): o que os sistemas de compras e inventário do mercado fazem e o que dá para trazer, por prioridade.

Os dados locais de demonstração continuam sendo exemplos de teste. A carga real da planilha de compras e reembolsos tem preparação, backup, importação e conferência documentados em [`docs/importacao-sc.md`](docs/importacao-sc.md). Os testes em memória não confirmam a aplicação no servidor.

`npm test` verifica as regras e os renderizadores das telas contra um servidor e banco isolados.
Esses testes não substituem a revisão visual no navegador, especialmente da impressão A4 e do uso no celular.
