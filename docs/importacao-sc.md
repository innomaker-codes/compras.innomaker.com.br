# Importação da planilha de compras e reembolsos

> Carga concluída. Em 18/12/2026 saíram do projeto os scripts de preparação e conferência citados aqui:
> `inspecionar-registros-sc`, `preparar-importacao-sc`, `gerar-pacote-sc`, `verificar-carga-sc` e `analisar-sc`.
> Se for preciso repetir a carga, eles voltam pelo histórico do git.

Diagnóstico e carga preparada em 12/11/2026. Destino solicitado: banco de produção no servidor
`nabo@192.168.0.201`. Nenhuma alteração foi realizada nesse banco: o SSH respondeu,
mas recusou a autenticação disponível no ambiente (`publickey,password`).

Consulta executada pelo usuário no servidor em 12/11/2026: migrações `001` a
`007` aplicadas; `pedidos`, `pedido_itens`, `compras`, `reembolsos`, `pagamentos`
e `centros_custo` com zero registros. As demais tabelas não foram contadas nessa
consulta. Isso confirma que será necessário cadastrar os centros reais antes
  dos pedidos; não há centros existentes para associar aos identificadores legados.

## Fonte e extração

**Estado atual:** a carga completa foi executada e conferida em um banco isolado
em memória. Ainda não foi aplicada pelo agente em produção: o SSH disponível
não autenticou. Os testes locais não confirmam gravação no naboserver. Use a
seção **Aplicar a carga completa** abaixo, em vez da carga avulsa de centros.

A planilha fornecida tem 23 abas. A aba oculta `_S9_Registros` contém versões
compactadas em gzip/base64, com marcadores `__COMMIT`. Foram conferidas 4.861
transações confirmadas e recuperadas 7.804 versões, sem erros de descompactação
ou registros sem confirmação. A extração seleciona a maior revisão por coleção
e identificador; preserva registros desativados, cancelados e excluídos.

SHA-256 da fonte: `3fd66a97dae5ee81f067ce21228d010a023a2bc72fc92937aa235cd30bc389bb`.

| Entidade | Registros mais recentes | Destino previsto |
|---|---:|---|
| Pedidos | 149 | pedidos |
| Itens dos pedidos | 261 | pedido_itens |
| Cotações dos itens | 305 | cotacoes |
| Centros/projetos legados | 19 | centros_custo |
| Fornecedores | 10 | fornecedores e fornecedor_canais |
| Vouchers | 3 | vouchers e voucher_vigencias |
| Compras | 124 | compras |
| Reembolsos estruturados + externos adicionais | 128 + 9 | reembolsos e reembolso_despesas |
| Quitações estruturadas + externas explícitas | 214 + 7 | pagamentos históricos |
| Recebimentos | 110 | recebimentos |
| Metadados de documentos | 115 | documentos, com referências ao Drive |
| Auditoria histórica | 618 | histórico legado com autoria original |

As abas visíveis não devem ser somadas ao histórico estruturado: incluem
projeções, revisões e dados externos que precisam ser conciliados por ID. Por
exemplo, `Itens` tem 464 linhas de dados, enquanto os pedidos estruturados têm
261 itens com IDs únicos. A preparação completa conciliou as abas de reembolso
e acrescentou nove reembolsos externos e sete quitações explícitas adicionais.

## Pendências concretas

- O instalador completo faz backup de código, banco e anexos antes da carga.
- Aplicar a carga de centros definida abaixo. A numeração foi fornecida pelo
  usuário após o diagnóstico; os projetos restantes receberam 100 a 105 com sua
  autorização. Os IDs legados continuam preservados no diagnóstico.
- O centro legado `OUTROS` foi associado à área Outros. Um rascunho excluído
  sem centro fica cancelado numa área inativa Histórico sem centro.
- Os vínculos de compras com pedidos, itens e fornecedores, recebimentos com
  compras e pagamentos com suas origens existem na extração. Isso valida os
  vínculos, mas não estabelece a completude dos campos ou a conciliação de valores.
- Datas e comprovantes ausentes ficam nulos e marcados como histórico pela
  migração 009. Novos pagamentos continuam exigindo data e comprovante; o app
  não pode forjar uma identidade de importação para contornar essa regra.
- Os documentos continuam no Drive. O app confere a permissão do registro antes
  de redirecionar ao arquivo original. Não há arquivo vazio nem hash fictício.
- Resolver identidades pelos e-mails e conferir os favorecidos. A planilha inclui
  contas compartilhadas e nomes diferentes vinculados ao mesmo e-mail. Não copiar
  senhas, hashes, tokens ou permissões antigas para o Authelia.
- Não executar os jobs antigos, reenviar solicitações ou e-mails, reutilizar tokens
  de aprovação, nem transformar recebimentos em novas entradas de estoque sem
  conciliar com o inventário existente.
- A carga implementada usa transação, auditoria e identificadores persistentes.
  A mesma fonte não duplica registros; outra fonte ou tabelas operacionais já
  preenchidas sem essa importação exigem conciliação e interrompem a carga inicial.

## Reproduzir a preparação local

Os comandos abaixo leem a fonte e geram JSONs locais. Não conectam ao banco.
Os JSONs contêm dados pessoais e financeiros e ficam em `data/`, já ignorado pelo Git.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/extrair-planilha.ps1 -Arquivo 'C:\Users\rebec\Downloads\ADM-PROC-2025-001-V1 - SC - Solicitações de Compra e Reembolso (1).xlsx' -Saida data/importacao-sc/origem.json
node scripts/inspecionar-registros-sc.mjs
node scripts/preparar-importacao-sc.mjs
```

`registros.json` preserva as coleções extraídas para análise. `carga-legada.json`
seleciona as coleções de negócio e auditoria; é uma base de preparação, não uma
carga pronta para o esquema atual. `diagnostico.json` contém contagens, referências
ausentes e um modelo de associação dos projetos ao banco de destino.

Para consultar a estrutura e os centros do servidor usando a autenticação do
seu próprio terminal, execute na raiz do projeto e forneça a senha somente ao SSH:

```powershell
Get-Content -Raw scripts/inspecionar-importacao.sql | ssh nabo@192.168.0.201 "cd ~/apps/compras/deploy && docker compose --env-file .env.producao exec -T db psql -X -v ON_ERROR_STOP=1 -U compras -d compras"
```

Essa consulta usa uma transação somente de leitura e não mostra senhas ou dados
bancários. O resultado permite conferir os centros reais e os registros existentes.

## Carga de centros com a numeração definida

`deploy/importacao/centros-sc.json` registra os onze projetos informados pelo
usuário, de `000 Basal` a `029 Adaptações Mesa André Belem`, preservando seus números.
Os demais projetos históricos recebem:

| Número | Projeto histórico |
|---|---|
| 100 | NAB |
| 101 | Adaptações da SABESP |
| 102 | Linave |
| 103 | Bike Innomaker (inativo na origem) |
| 104 | Innoboat V3 (inativo na origem) |
| 105 | (LAVA) Adaptações da SABESP (inativo na origem) |

O nome antigo `Sailwing - Fboat` está associado a `021 Vela F-Boat`.
`024 SAILWING-DHITEC` permanece um projeto separado, assim como `020 Bicicleta
FINEP Daniel` e o histórico `103 Bike Innomaker`. Os nove centros operacionais
continuam como áreas, sem número de projeto. Os 19 centros da origem têm associação
definida. Gerentes e diretores não são atribuídos nessa etapa: dependem da
conciliação dos usuários pelo e-mail na carga de identidades.

Gerar e verificar localmente:

```powershell
node scripts/gerar-centros-sc.mjs
node scripts/preparar-importacao-sc.mjs
node --test test/importacao-centros.test.js
```

O SQL gerado é `deploy/importacao/001-centros-sc.sql`, contendo 17 projetos e 9
áreas. Ele roda em transação, registra auditoria dos novos centros, preserva
registros existentes e não duplica cadastros/auditoria em reexecuções. Um conflito
entre nome, tipo ou código interrompe toda a carga antes de inserir centros.

**No PowerShell do computador**, na pasta do projeto, envie os dois arquivos:

```powershell
scp deploy/importacao/001-centros-sc.sql deploy/importacao/importar-centros-sc.sh nabo@192.168.0.201:/tmp/
```

**No terminal Linux do servidor**, onde o usuário já está conectado:

```bash
sh /tmp/importar-centros-sc.sh
```

O script salva um backup PostgreSQL em `~/backups/compras`, exige sucesso no
backup e aplica o SQL com `ON_ERROR_STOP`. Não depende de publicar código no
GitHub ou reiniciar o app. Essa carga cadastra somente centros: pedidos, compras,
reembolsos, pagamentos, documentos e usuários ainda exigem a carga histórica.

## Aplicar a carga completa

Esta opção instala o código necessário e importa todo o histórico conciliado.
Não é necessário aplicar o SQL de centros separadamente. O `.env.producao`
existente é preservado.

Preparar e conferir no computador:

```powershell
node scripts/gerar-pacote-sc.mjs
node scripts/verificar-carga-sc.mjs
node scripts/montar-implantacao-sc.mjs
```

O pacote privado fica em `data/importacao-sc/implantacao-sc.tar.gz`, fora do Git.
Contém código e dados preparados; não contém `.env`, senhas, hashes de senha,
cookies ou tokens antigos. Contém dados pessoais e financeiros legítimos do
histórico: não publicar esse pacote.

**No PowerShell do computador, fora da sessão SSH**, executar:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Users\rebec\Music\compras-innomaker\deploy\importacao\aplicar-sc.ps1"
```

O SSH/SCP solicita a senha no próprio terminal. O instalador cria uma pasta
privada no servidor, transfere o pacote, confere hashes e alterações locais,
para o app durante a carga, faz backups de código/banco/anexos, reconstrói a
imagem, aplica as migrações 008/009, importa, confere contagens e totais em
centavos e sobe o app com verificação de saúde. Não exige `git push` ou senha
na conversa. A reexecução não reinsere os registros da mesma fonte.

O sucesso no servidor termina com `IMPORTAÇÃO COMPLETA APLICADA E CONFERIDA`.
Backups e logs ficam em `~/backups/compras/importacao-sc-...`. Se houver falha,
o script mostra esse caminho e tenta manter o app ligado. Não apaga nem
restaura automaticamente o banco. Migrações podem permanecer aplicadas após
uma falha, mas os registros da carga são transacionais.

## Resultado conferido localmente

| Registro | Quantidade |
|---|---:|
| Projetos e áreas, incluindo área inativa para o rascunho sem centro | 27 |
| Pedidos / itens únicos / cotações | 149 / 261 / 305 |
| Compras | 124 |
| Reembolsos / despesas | 137 / 161 |
| Quitações | 221 |
| Recebimentos | 110 |
| Fornecedores / canais | 10 / 10 |
| Vouchers / vigências | 3 / 3 |
| Decisões históricas | 240 |
| Eventos antigos de auditoria | 618 |
| Anexos vinculados, com contextos de permissão separados | 184 |
| Registros do arquivo histórico restrito ao ADM | 4.030 |

Totais conferidos: compras **R$ 12.543,42**, despesas de reembolso
**R$ 167.006,35**, quitações **R$ 178.545,46**. Compras e reembolsos vinculados
não são despesas independentes: o sistema usa o vínculo da compra para evitar
dupla contagem do custo realizado.

São 637 apontamentos de informações ausentes/a conferir, não registros recusados.
Incluem 163 quitações sem data, comprovantes ausentes, identidades sem e-mail
inequívoco, quantidades zero na origem, formas de pagamento não especificadas e
aprovadores ausentes para novos projetos. Identidades sem e-mail ficam inativas;
grupos e privilégios antigos não são copiados. O ADM consulta os apontamentos e
o arquivo de dados em **ADM > Importações**. Os arquivos originais permanecem
no Drive. Recebimentos antigos não geram novas movimentações de estoque.

Validação: primeira suite completa aprovada com 113 testes; após adicionar a
tela e as rotas de importação, 47 testes de importação/interface aprovados.
A reconciliação integral da fonte em memória conferiu valores em centavos,
contagens, datas ausentes, restrição de acesso e reexecução sem duplicação.
`data/importacao-sc/verificacao.json` contém o relatório local.
`scripts/conferir-sc-servidor.mjs` confere a carga no servidor.
