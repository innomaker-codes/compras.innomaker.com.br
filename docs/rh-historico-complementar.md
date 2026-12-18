# Histórico complementar do RH

O arquivo enviado em 15/12/2026 foi lido com `openpyxl` sem alterar a planilha. Somente as abas `Solicitacoes`, `ferias`, `Ferias_Aprovadas`, `Creditos`, `Calendario` e `Saldos` são extraídas. As abas de senhas e auditoria do sistema antigo não entram na carga. O arquivo de origem e seu SHA-256 ficam registrados no pacote privado em `data/importacao-rh/`.

## Conteúdo conferido

- 139 pedidos dos 12 funcionários ativos: 125 folgas/ausências e 14 férias. Destes, 135 já existiam; quatro foram acrescentados e cinco tiveram o status atualizado conforme a nova fonte. Pedidos alterados por alguém no sistema são sinalizados e preservados.
- 56 lançamentos da aba Créditos, incluindo nove valores negativos. O valor numérico original, o motivo, a observação, o responsável, a competência, o identificador e o comprovante são preservados.
- 11 feriados e 12 eventos fornecidos na mensagem: Carnaval de 2026/2027, folgas concedidas, férias coletivas, período letivo, reuniões e trabalho normal. A linha vazia não vira evento. Não se presume um horário de término para o aniversário cuja origem informa somente 14h.
- A lista de férias aprovadas foi conferida com a aba principal. O único registro aprovado sem pedido principal pertence a uma matrícula fora dos ativos selecionados e não foi importado.

## Créditos: histórico sem alterar o saldo

Os créditos antigos estão em `rh_creditos_legados`, fora das consultas de apuração e de fechamento. Desde 18/12/2026 não aparecem em nenhuma tela (o RH pediu para tirar do site qualquer menção à planilha antiga); os dados continuam guardados no banco. O saldo de abertura oficial confirmado pelo RH já reúne os valores fechados até 15/12; esses lançamentos não são adicionados uma segunda vez.

As indicações “possível fechamento mensal” e “possível crédito especial” são sugestões para conferência. A origem mistura fechamentos, bônus e estornos. O RH confirmou explicitamente os 13 saldos em horas e minutos como oficiais até **15/12/2026**, com apuração nova a partir de **16/12/2026**. Não é necessário reinterpretar cada quantidade antiga para aplicar esse fechamento; o valor original continua preservado para consulta.

O fechamento é gravado em `rh_saldos_oficiais`. A carga configura `rh_banco_virada=2026-12-16`, preserva os registros anteriores e evita somá-los novamente. Créditos novos são incluídos pela data da ocorrência, mesmo se a competência for o primeiro dia do mês. Os pedidos aprovados após a virada seguem seus débitos por data. Repetir o fechamento não duplica o saldo e divergências em um fechamento já confirmado exigem conferência.

Há 13 saldos preservados e 12 vinculados aos cadastros atuais. Guilherme (matrícula 7, 57h33) ficou fora da importação anterior dos ativos: seu saldo aparece no fechamento do Painel do RH, sem criar conta ou liberar acesso. A importação antiga de virada é bloqueada quando já existe fechamento oficial, para não substituir a referência confirmada.

## Repetição e preservação

Pedidos usam os IDs originais de solicitação/item. Créditos usam o ID original da aba Créditos. Eventos usam tipo, título e período: os IDs repetidos do calendário antigo não bastam para identificar um evento. A carga não duplica essas informações. Regras e edições existentes do calendário são preservadas quando já há um evento equivalente ou um feriado configurado.

Carnaval, folgas concedidas e férias coletivas abonam a grade prevista. Período letivo, reuniões e trabalho normal não geram abono ou dobra por serem eventos. Os feriados usam o calendário do sistema. Os padrões anuais que o sistema já mantém são completados sem duplicar os feriados fornecidos.

## Publicar no servidor

### Somente os eventos e feriados fornecidos

Para carregar apenas os 12 eventos e 11 feriados, sem reaplicar o histórico de pedidos ou o fechamento, prepare `node scripts/montar-carga-eventos-rh.mjs`. A fonte é `data/importacao-rh/eventos-fornecidos.json` e a saída privada é `data/importacao-rh/carga-eventos-rh.mjs`. Essa carga não publica telas nem executa migrações. Ela preserva registros já existentes e é atômica; a simulação não grava. Os períodos antigos aparecem ao navegar para os respectivos meses.

Copie novamente o arquivo pelo PowerShell local:

```powershell
scp "C:\Users\rebec\Music\compras-innomaker\data\importacao-rh\carga-eventos-rh.mjs" nabo@192.168.0.201:~/carga-eventos-rh.mjs
```

No servidor, com o serviço confirmado `compras`:

```bash
cd ~/apps/compras &&
umask 077 &&
docker compose exec -T compras node --input-type=module - < ~/carga-eventos-rh.mjs &&
mkdir -p ~/backups/compras &&
docker compose exec -T db pg_dump -U compras -d compras -Fc > ~/backups/compras/antes-eventos-$(date +%Y%m%d-%H%M%S).dump &&
docker compose exec -T compras node --input-type=module - --aplicar < ~/carga-eventos-rh.mjs
```

A última saída deve indicar `aplicado: true` e os 23 registros com `ja_existe: true`. Os números `eventos: 12` e `feriados: 11` são o conteúdo da fonte, e não uma afirmação de que todos são novos. `novos` e `ja_existiam` distinguem o que foi incluído do que já estava cadastrado. A execução em produção só está confirmada após conferir essa saída.

### Carga complementar completa (procedimento anterior)

O procedimento abaixo inclui também pedidos e saldos do pacote antigo. Não é necessário para publicar somente o calendário; use a carga específica acima nesse caso.

No PowerShell deste computador:

```powershell
cd C:\Users\rebec\Music\compras-innomaker
.\deploy\importar-historico-complementar.ps1 -Conferir
.\deploy\importar-historico-complementar.ps1
```

O primeiro comando prepara os arquivos, sem acessar produção. O segundo publica o código atual, faz backup do banco e envia a carga privada por SSH, com conferência SHA-256. Senhas são digitadas somente no terminal. Não envie credenciais pelo chat. A carga não depende da autorização Google porque usa a exportação recebida.

Para preparar novamente a partir do XLSX original, execute `scripts/extrair-rh-xlsx.py` com Python e `openpyxl`, passando o caminho da planilha, e depois `node scripts/preparar-complemento-rh.mjs`. Os JSONs com dados pessoais ficam fora do Git. O calendário fornecido é preservado no arquivo privado `data/importacao-rh/eventos-fornecidos.json`.

## Conferência dos saldos e pedidos informados

`scripts/conferir-saldos-rh.mjs` (removido em 18/12/2026, conferência já feita; está no histórico do git) comparava a referência fornecida de 15/12/2026 com a aba Saldos do próprio XLSX e com a apuração da base consultada. É uma leitura: não executa a virada nem altera créditos. A aba guarda horas decimais; a conferência converte `SaldoAtual × 60` e arredonda ao minuto mais próximo. Os 11 valores existentes conferem. André e Wanderson não têm linha nessa aba; o sistema local mostra zero para ambos. O saldo de Guilherme consta como 57h33, com última atualização de 06/11/2026; seu cadastro ficou fora da importação dos ativos. Os demais saldos da planilha têm atualização na manhã de 15/12, não um fechamento do dia inteiro.

O arquivo privado `pedidos-informados.json` complementa a carga com os pedidos explicitamente enviados pelo RH. O de David (`FER-20261211125127-2355`) já existe e é conferido sem duplicação. Fica pendente de Henrique, com o diretor identificado para a etapa seguinte e a aprovação anterior do RH preservada no histórico. O de Victor (`FOL-20261215160729-5854`) entra pendente de Rebeca, conforme a tabela de gestores por departamento da origem. Guarda os dois períodos de sete horas, sem almoço, e não cria débito enquanto estiver pendente. A projeção de 16h39 usa o saldo informado de 30h39; não substitui o saldo apurado pelo sistema.

Pedidos já decididos ou alterados por alguém no sistema são preservados. Repetir a carga não duplica os pedidos. Se uma exportação futura apresentar itens separados de um pedido que já entrou consolidado, o importador sinaliza a conciliação e evita inserir ou debitar novamente.
