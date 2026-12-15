# RH: painel mensal, arquivos e Google

O Painel do RH reúne a competência, a atualização do Chronos, os alertas, o total previsto pela grade vigente, o trabalho realizado, os abonos e os lançamentos oficiais. O relatório mensal contém uma página por funcionário e um resumo geral ao final. Funcionários sem registro de ponto aparecem identificados e ficam fora dos totais do banco. Seus avisos de ausência passam somente pela ciência do RH; suas férias continuam seguindo a aquisição de um ponto de 15 dias por ano completo desde a efetivação.

As regras de cálculo usam a Planilha de Horários vigente de cada pessoa e as ausências aprovadas. Não existe faixa neutra baseada em uma média contratual importada do sistema antigo. Revise os alertas antes de usar o PDF como fechamento definitivo. O relatório não bloqueia edições futuras da competência.

## Publicar e vincular as pastas fornecidas

No PowerShell deste computador, com o projeto aberto:

```powershell
cd C:\Users\rebec\Music\compras-innomaker
.\deploy\atualizar-rh-painel.ps1 -Conferir
.\deploy\atualizar-rh-painel.ps1
```

O primeiro comando prepara e confere os arquivos sem acessar o servidor. O segundo publica o código com backup e aplica a carga privada das 12 pastas. A matrícula e a identidade de todos os funcionários são conferidas antes de alterar os vínculos; uma divergência interrompe a carga. Digite a senha SSH apenas no terminal. O arquivo privado `data/importacao-rh/pastas-rh.json` fica fora do Git.

## Autorizar o Google uma vez

A conexão Google usada nesta conversa não fornece credenciais ao servidor do sistema. O servidor precisa de uma autorização própria. Nenhuma senha de Google deve ser colocada no `.env`.

1. Abra um projeto da sua organização no [Google Cloud Console](https://console.cloud.google.com/). Ative **Google Drive API** e **Google Sheets API**.
2. Em **Google Auth Platform**, configure o público e a tela de consentimento. Se estiver em teste, inclua a conta que fará a autorização como usuária de teste. Para uso contínuo, conclua a configuração de produção apropriada à organização: autorizações externas em teste podem expirar.
3. Crie um cliente OAuth do tipo **Aplicativo para computador** e baixe o JSON. Guarde esse arquivo no computador; não o envie pelo chat nem o adicione ao Git.
4. Execute o comando abaixo, trocando o caminho pelo arquivo que baixou:

```powershell
cd C:\Users\rebec\Music\compras-innomaker
.\deploy\conectar-google-rh.ps1 -ClienteOAuth "C:\Users\rebec\Downloads\cliente-google-rh.json"
```

5. Abra o endereço mostrado pelo comando, entre com uma conta que possa **editar** a planilha oficial e as pastas dos funcionários e autorize os acessos. Conclua o comando no PowerShell, informando a senha SSH quando solicitada.
6. No sistema, abra **RH › Painel do RH › Conexão com Google e arquivos pendentes** e processe as pendências. Confira se cada registro ficou como **ENVIADO**.

A credencial fica em arquivo privado no volume dos anexos, com acesso restrito. O script local usa consentimento OAuth com PKCE e não imprime tokens. Para trocar uma autorização existente, use o parâmetro `-Substituir`. Os acessos Drive e Sheets permitem os envios solicitados; a conta autorizada determina quais arquivos o servidor consegue acessar.

Referências: [OAuth para aplicações com servidor](https://developers.google.com/identity/protocols/oauth2/web-server), [inserção de linhas em Sheets](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/append) e [criação de arquivos Drive](https://developers.google.com/workspace/drive/api/guides/create-file).

## O que é enviado

- **Funcionário novo:** o servidor procura a matrícula, o e-mail e o nome na aba `Registros` da planilha oficial (`gid=1940454314`). Acrescenta uma linha somente se a pessoa não existir. Um vínculo ambíguo exige conferência. Não substitui os registros antigos nem replica toda edição posterior do cadastro.
- **Plano de estudo:** o PDF é guardado no sistema como `Nome do plano _ Nome completo do funcionário.pdf`. Ao salvar a grade com esse documento, uma tarefa envia a cópia à pasta cadastrada. O servidor confirma o arquivo no Drive antes de marcar o envio como concluído.
- **Sem autorização ou com erro:** o registro continua na fila; o sistema não informa que o envio foi concluído. Os identificadores persistidos e a conferência da planilha evitam duplicar arquivos e linhas após uma resposta interrompida.

O campo **Pasta do funcionário** pode ser alterado na ficha. A matrícula é sugerida pelo maior número existente mais um e pode ser editada; o banco impede dois números equivalentes, inclusive `001` e `1`.

## Lançamentos em lote

Em **RH › Créditos de Horas**, selecione os funcionários e informe os dados comuns. Ative **Personalizar por funcionário** para definir quais campos serão individuais. As quantidades aceitam minutos exatos, por exemplo `+9h48` ou `-1h30`. Motivo e responsável ficam no histórico. A importação da Visualização Global leva a seleção e a competência; não transforma o saldo calculado em outro crédito.

No Painel, **Incluir batidas em lote** permite enviar as mesmas entradas e saídas para várias pessoas. Todos os conjuntos são conferidos antes do envio, e o resultado informa a situação de cada funcionário. Falhas de uma pessoa não apagam os registros confirmados de outra. Batidas próprias, inclusive de RH/Admin, ficam pendentes para outro gerente ou diretor responsável do RH. Cada par complementar é aplicado junto após aprovação.

O **Termo de Horas Extras** utiliza a configuração `rh_termo_horas_extras_url`. Sem um endereço institucional cadastrado, a tela informa que o documento ainda não foi configurado.
