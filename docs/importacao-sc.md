# Importação da planilha de compras e reembolsos

Diagnóstico de 12/11/2026. Destino solicitado: banco de produção no servidor
`nabo@192.168.0.201`. Nenhuma alteração foi realizada nesse banco: o SSH respondeu,
mas recusou a autenticação disponível no ambiente (`publickey,password`).

Consulta executada pelo usuário no servidor em 12/11/2026: migrações `001` a
`007` aplicadas; `pedidos`, `pedido_itens`, `compras`, `reembolsos`, `pagamentos`
e `centros_custo` com zero registros. As demais tabelas não foram contadas nessa
consulta. Isso confirma que será necessário cadastrar os centros reais antes
  dos pedidos; não há centros existentes para associar aos identificadores legados.

## Fonte e extração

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
| Reembolsos | 128 | reembolsos e reembolso_despesas |
| Pagamentos | 214 | pagamentos, sujeito à conciliação |
| Recebimentos | 110 | recebimentos |
| Metadados de documentos | 115 | documentos, após recuperar os arquivos |
| Auditoria histórica | 618 | histórico legado com autoria original |

As abas visíveis não devem ser somadas ao histórico estruturado: incluem
projeções, revisões e dados externos que precisam ser conciliados por ID. Por
exemplo, `Itens` tem 464 linhas de dados, enquanto os pedidos estruturados têm
261 itens com IDs únicos. É necessário reconciliar os reembolsos externos das
abas de reembolso antes de considerar a cobertura completa.

## Pendências concretas

- Fazer backup do banco e dos anexos antes de qualquer gravação e conferir as
  tabelas ainda não contadas (usuários, fornecedores, documentos e estoque).
- Aplicar a carga de centros definida abaixo. A numeração foi fornecida pelo
  usuário após o diagnóstico; os projetos restantes receberam 100 a 105 com sua
  autorização. Os IDs legados continuam preservados no diagnóstico.
- Um pedido aponta para um projeto que não consta da coleção de projetos.
  Seu ID está em `data/importacao-sc/diagnostico.json`.
- Os vínculos de compras com pedidos, itens e fornecedores, recebimentos com
  compras e pagamentos com suas origens existem na extração. Isso valida os
  vínculos, mas não estabelece a completude dos campos ou a conciliação de valores.
- Todos os 214 pagamentos estruturados estão sem comprovante no próprio registro
  de pagamento; 162 estão sem data. O esquema novo exige data e comprovante.
  Conferir fontes complementares e documentos; não inventar datas, anexos ou pagamentos.
- Os documentos são metadados do Drive. O arquivo XLSX não contém os comprovantes
  binários. Recuperá-los, verificar o conteúdo e calcular o hash antes de cadastrar
  um documento local. Não criar um arquivo vazio como comprovante.
- Resolver identidades pelos e-mails e conferir os favorecidos. A planilha inclui
  contas compartilhadas e nomes diferentes vinculados ao mesmo e-mail. Não copiar
  senhas, hashes, tokens ou permissões antigas para o Authelia.
- Não executar os jobs antigos, reenviar solicitações ou e-mails, reutilizar tokens
  de aprovação, nem transformar recebimentos em novas entradas de estoque sem
  conciliar com o inventário existente.
- A futura importação deve usar transação, auditoria e uma associação persistente
  entre coleção/ID legado e ID novo para impedir duplicações em reexecuções.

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
