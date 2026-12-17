# Colocar o sistema no ar (servidor naboserver)

## Acesso e carga do RH

A atualização de 15/12/2026 inclui a migração 072. Para publicar o código e as regras de ponto sem
reimportar cadastros, use `deploy/importar-rh.ps1 -SomenteCodigo`. Depois, em ADM › Centros de custo,
confira **Departamento responsável pelo ponto (RH)**, gerente e diretor. A migração marca
automaticamente somente um departamento RH com nome inequívoco; sem responsável, os pedidos
permanecem pendentes. Gerente/diretor do RH aprovam o ponto uns dos outros, nunca o próprio.

Para importar apenas as grades semanais individuais já conferidas, no PowerShell do Windows execute:

```powershell
& "C:\Users\rebec\Music\compras-innomaker\deploy\importar-grades.ps1"
```

Digite a senha do SSH no terminal quando solicitada. Esse comando usa os arquivos privados já
preparados neste computador, faz backup do banco e importa somente as grades nos funcionários
existentes. Confere todas as matrículas antes de gravar e verifica se as grades ficaram vigentes.
Preserva históricos, permissões e batidas; repetir a mesma carga não duplica registros. Não exige
reconstruir a imagem do app. Com `-Conferir`, apenas valida e prepara os arquivos locais.

Para enviar a carga privada preparada neste computador e importar no site, no PowerShell execute:

```powershell
cd C:\Users\rebec\Music\compras-innomaker
powershell -NoProfile -File .\deploy\importar-rh.ps1
```

Digite a senha do servidor no próprio terminal quando solicitada. O comando valida a carga,
envia os arquivos para uma pasta privada, confere SHA256, faz backup, importa e verifica se todos
os funcionários, fichas, pedidos e horários esperados existem no banco do servidor. Não altera
credenciais nem configura chaves de acesso. Para conferir somente os arquivos locais, acrescente `-Conferir`.

Para aplicar também as telas e regras atuais, use `-AtualizarApp`. Esse modo envia um pacote privado
com o código atual e os dados preparados, faz backup do código e do banco, reconstrói o app, importa
os dados e confere as durações diárias e vigências dos horários. Preserva o `.env.producao` e os volumes;
alterações conflitantes no código do servidor interrompem a operação. A aplicação fica brevemente
parada durante a importação. Exemplo: `powershell -NoProfile -File .\deploy\importar-rh.ps1 -AtualizarApp`.
O build usa um contexto isolado dentro do pacote privado; os arquivos do checkout Git no servidor
não são sobrescritos, permitindo continuar atualizando normalmente por `git pull`.

Se os vínculos dos funcionários ainda estiverem em conferência, publique as telas separadamente:
`powershell -NoProfile -File .\deploy\importar-rh.ps1 -SomenteCodigo`.
Esse modo envia somente o código, faz backup, aplica as migrações necessárias e reinicia o app;
não envia o pacote de dados pessoais nem executa a importação dos cadastros do RH.

Se a importação apontar mais de um cadastro para uma matrícula, consulte os candidatos sem gravar:

```powershell
powershell -NoProfile -File .\deploy\importar-rh.ps1 -Diagnosticar
```

Esse modo usa uma conexão SSH, sem atualizar código nem executar migrações. O bloco `conflitos`
mostra os IDs, nomes, e-mails, identificadores correspondentes, situação, vínculo de ponto, permissões
e quantidades de registros no RH. Não mostra o CPF completo nem mescla, desativa ou apaga usuários.
Confira o vínculo correto antes de importar novamente; conflitos de matrícula e identidade não são
resolvidos automaticamente pela preferência de e-mail ou pelo número do ID.

O endereço registrado para este servidor é `192.168.0.201`, usuário `nabo`. Se o apelido
`naboserver` não resolver, no PowerShell use:

```powershell
ssh nabo@192.168.0.201
```

A senha solicitada é a do usuário `nabo` no servidor, digitada no terminal. Para permitir a
atualização sem digitar essa senha a cada comando, instale sua chave pública. Se ainda não
tiver uma chave SSH, execute `ssh-keygen -t ed25519` e siga as perguntas do comando. Depois:

```powershell
Get-Content "$env:USERPROFILE\.ssh\id_ed25519.pub" | ssh nabo@192.168.0.201 "umask 077; mkdir -p ~/.ssh; cat >> ~/.ssh/authorized_keys"
ssh -o BatchMode=yes nabo@192.168.0.201 "echo SSH_OK"
```

O segundo comando deve mostrar `SSH_OK`. Se a chave tiver senha, ela precisa estar carregada
no agente SSH desta sessão para funcionar com `BatchMode=yes`.

O arquivo local `deploy/.env.producao`, quando recém-copiado do modelo, ainda contém exemplos
para banco e e-mail. Preserve a configuração já usada pelo servidor. Para o ponto, preencha
somente as linhas abaixo no `.env.producao` existente no servidor:

```dotenv
PONTO_URL=https://innomaker.chronosagency.cloud
PONTO_USUARIO='USUARIO_ADMINISTRADOR_DO_PONTO'
PONTO_SENHA='SENHA_DO_PONTO'
PONTO_MINUTOS=10
```

Depois de atualizar o código, recrie o app para carregar as variáveis novas e teste a leitura:

```bash
cd ~/apps/compras/deploy
docker compose --env-file .env.producao up -d --build --force-recreate app
docker compose --env-file .env.producao exec -T app node scripts/verificar-ponto.mjs
```

Para preparar os dados no computador, use `scripts/montar-pacote-rh.mjs` com o caminho do CSV
`01_Config_Links`. O pacote fica em `data/importacao-rh/pacote-rh.json`, fora do Git. Envie-o:

```powershell
ssh nabo@192.168.0.201 "mkdir -p ~/.compras-importacao && chmod 700 ~/.compras-importacao"
scp data/importacao-rh/pacote-rh.json nabo@192.168.0.201:~/.compras-importacao/pacote-rh.json
ssh nabo@192.168.0.201 "sh ~/apps/compras/deploy/importacao/importar-rh.sh"
```

O importador faz backup antes da carga, concilia os funcionários existentes e reconhece
registros já importados. Importação no computador não confirma importação no servidor.
O pacote inclui também os horários previstos de `Jornadas_Previstas` e os ajustes confirmados,
com os arquivos privados `google-Jornadas_Previstas.json` e `ajustes-horarios.json` na preparação.

Tudo aqui é feito **do seu computador, pelo PowerShell**. Há dois jeitos de rodar os comandos do servidor:

- **Entrar no servidor** e digitar lá:
  ```powershell
  ssh nabo@naboserver
  ```
  (se o nome não funcionar, use o IP: `ssh nabo@192.168.x.x`). Para sair do servidor: `exit`.
- **Mandar um comando só**, sem entrar, direto do PowerShell:
  ```powershell
  ssh nabo@naboserver "docker ps"
  ```

Nos blocos abaixo, os marcados com `powershell` rodam no seu computador e os marcados com `bash` rodam **dentro do servidor**, depois do `ssh`.

O que vai rodar: **app** (o sistema) e **db** (PostgreSQL 16), num grupo Docker chamado `compras`.
O **Traefik**, o **Authelia** e o **lldap** já existem no servidor e não são reinstalados.

---

## 1. Descobrir como o servidor está montado (só olhar, não muda nada)

O jeito mais seguro é copiar a configuração de um app que já funciona com login pelo Authelia, como o **vagas**.

```bash
cd ~/apps

# Containers rodando e redes do Docker
docker ps --format "table {{.Names}}\t{{.Image}}\t{{.Status}}"
docker network ls

# Como o "vagas" está ligado ao Traefik (rede, entrypoint, certresolver e middleware do Authelia)
ls vagas
grep -n "traefik\|networks\|external\|name:" vagas/docker-compose.y*ml

# Labels do container do vagas já rodando (mostra tudo que o Traefik usa)
docker inspect $(docker ps -q --filter "name=vagas" | head -1) --format '{{range $k, $v := .Config.Labels}}{{$k}} = {{$v}}{{println}}{{end}}' | grep traefik

# Configuração do Traefik: entrypoints e certresolver
ls Traefik
grep -rn "entryPoints\|entrypoints\|certResolver\|certresolver\|websecure" Traefik --include=*.yml --include=*.yaml --include=*.toml

# Middleware do Authelia (nome e se repassa Remote-Groups)
grep -rn "forwardAuth\|forwardauth\|authResponseHeaders\|authresponseheaders" Traefik Authelia
docker inspect $(docker ps -q --filter "name=authelia" | head -1) --format '{{range $k, $v := .Config.Labels}}{{$k}} = {{$v}}{{println}}{{end}}' | grep -i middleware

# Versão do Authelia (4.38 ou mais nova usa /api/authz/forward-auth)
docker exec $(docker ps -q --filter "name=authelia" | head -1) authelia --version

# Regras de acesso do Authelia (onde entra a regra do compras)
grep -rln "access_control" Authelia
```

Anote:

| O que | Onde aparece | Vai para o `.env.producao` |
|---|---|---|
| Rede do Traefik | `traefik.docker.network` do vagas, ou a rede `external` do compose | `TRAEFIK_REDE` |
| Entrada HTTPS | `routers.*.entrypoints` (geralmente `websecure`) | `TRAEFIK_ENTRYPOINT` |
| Certificado | `routers.*.tls.certresolver` (ex.: `letsencrypt`, `cloudflare`) | `TRAEFIK_CERTRESOLVER` |

**Login como o vagas.** Com `AUTH_MODE=authelia`, o próprio sistema pergunta ao Authelia (`AUTHELIA_URL`) quem é a pessoa,
usando o cookie de sessão. Não há middleware no Traefik e a configuração do Authelia **não muda**.
No naboserver: rede `proxy`, entrada `https`, certresolver `cloudflare`.

**Confira os grupos no lldap.** Os grupos `Grupo_Funcionarios`, `sac_admin`, `Grupo_Financeiro` e `Grupo_Suprimentos`
precisam existir, com as pessoas certas. Os grupos de cada pessoa vêm do lldap pelo Authelia;
os nomes de acesso são reconhecidos pelo código, sem definições de grupo no `.env.producao`.

Se o erro de entrada ainda mencionar o grupo antigo `funcionarios`, confira o código e a configuração
do container em execução. O `.env.producao` real não é atualizado por `git pull` nem por alterações
no arquivo de exemplo. Para receber a identidade e os grupos do login, use:

```dotenv
AUTH_MODE=authelia
AUTHELIA_URL=https://auth.innomaker.com.br
```

Retire as linhas `GRUPO_*`, `ADMIN_EMAILS` e `DEV_EMAIL` desse arquivo. A pessoa precisa pertencer
a `Grupo_Funcionarios` no lldap; `sac_admin` concede ADM. Mantenha as configurações de banco,
domínio, rede e integrações. Depois de atualizar o código e a configuração, na raiz do projeto:

```bash
docker compose up -d --build --force-recreate --no-deps app
```

Um simples `docker compose restart` não carrega alterações do arquivo de ambiente. Se o Authelia
ainda estiver com uma sessão anterior à renomeação, sair e entrar novamente atualiza a sessão.

## 2. Baixar o projeto (uma vez só)

```bash
cd ~/apps
git clone https://github.com/Inno-Processos/compras.innomaker.com.br.git compras
cd compras/deploy
```

Se a pasta `compras` já existe com uma cópia antiga: `cd ~/apps/compras && git pull && cd deploy`.

Todos os comandos `docker compose` rodam **dentro de `~/apps/compras/deploy`**.

## 3. Criar o `.env.producao`

```bash
cd ~/apps/compras/deploy
cp .env.producao.exemplo .env.producao
openssl rand -hex 24   # senha do banco: copie
openssl rand -hex 32   # segredo do proxy: copie
nano .env.producao
```

Preencha tudo que diz `TROQUE`:

- `POSTGRES_PASSWORD` e `DATABASE_URL`: a **mesma** senha do banco nas duas linhas;
- `AUTH_MODE=authelia` (login como o vagas; `PROXY_SHARED_SECRET` pode ficar vazio);
- `TRAEFIK_REDE`, `TRAEFIK_CERTRESOLVER` e `TRAEFIK_ENTRYPOINT`: o que você anotou no passo 1;
- `SMTP_PASS`: a senha de app do Gmail de processos.innomaker@gmail.com
  (Conta Google > Segurança > Verificação em duas etapas > Senhas de app). Sem ela, deixe `SMTP_HOST=` vazio e os e-mails ficam só registrados;
- `PORTA_LOCAL`: uma porta livre. Para ver as portas em uso: `ss -tlnp | grep 127.0.0.1`.

Salvar no nano: **Ctrl+O**, **Enter**, **Ctrl+X**.

Se faltar alguma coisa, o sistema não sobe e diz o que falta (veja o passo 6).

## 4. Liberar o endereço no DNS

O Authelia **não muda**: o sistema confere o login sozinho e só deixa entrar quem está no grupo `Grupo_Funcionarios`.

**DNS do escritório (Pi-hole): obrigatório.** Os computadores do escritório usam como DNS o Pi-hole
do próprio servidor (`192.168.0.201`). Cada endereço do sistema precisa de uma linha no Pi-hole que aponte
para `192.168.0.201`, como a do vagas. Sem essa linha, o DNS público manda o endereço para outro servidor
(35.215.226.62), e o navegador mostra **"fechou a conexão"**. Isso aconteceu em 17/12/2026 com o gestao.

**DNS público** (Cloudflare): `gestao.innomaker.com.br` igual ao do vagas.

O `compras.innomaker.com.br` (endereço antigo) **não** tem linha no Pi-hole, por decisão de 17/12/2026.
Dentro do escritório ele não abre, nem pelas etiquetas com QR impressas antes de 15/12/2026.
`sistema.innomaker.com.br` é de outro sistema (ponto e RH em desenvolvimento): não use.

### Conferir e adicionar endereços no Pi-hole

Use o terminal do servidor. A página do Pi-hole (`dns.innomaker.com.br/admin`) responde 403
a partir dos computadores do escritório.

```bash
# 1. Conferir: cada endereço deve responder 192.168.0.201
for n in gestao vagas; do echo "$n: $(docker exec pihole dig +short $n.innomaker.com.br @127.0.0.1 | tr '\n' ' ')"; done
```

Se algum responder `innomaker.com.br. 35.215.226.62`, falta a linha dele no Pi-hole. Para adicionar,
ponha entre os colchetes só os nomes que faltam, como `["gestao"]`:

```bash
# 2. Adicionar: guarda uma cópia da configuração, mantém as linhas atuais e acrescenta as que faltam
docker exec pihole cat /etc/pihole/pihole.toml > ~/pihole.toml.backup
NOVO=$(python3 - ~/pihole.toml.backup <<'EOF'
import json, sys, tomllib
h = tomllib.load(open(sys.argv[1], "rb"))["dns"]["hosts"]
for n in ["gestao"]:
    l = "192.168.0.201 " + n + ".innomaker.com.br"
    if l not in h: h.append(l)
print(json.dumps(h))
EOF
) && echo "$NOVO" && docker exec pihole pihole-FTL --config dns.hosts "$NOVO"
```

Depois, repita o passo 1. Se o endereço ainda não responder `192.168.0.201`, rode
`docker exec pihole pihole reloaddns` e confira de novo.

Nos computadores, a mudança vale em alguns minutos. Para valer na hora, abra o PowerShell
**como administrador**, rode `ipconfig /flushdns` e depois feche e abra o navegador.

Não troque os colchetes por parênteses quando houver um nome só, como em `("gestao")`: o Python lê a palavra
letra por letra e cria linhas erradas.

## 5. Subir o sistema

```bash
cd ~/apps/compras/deploy
docker compose --env-file .env.producao up -d --build
```

## 6. Conferir

```bash
cd ~/apps/compras/deploy
docker compose --env-file .env.producao ps                 # app e db "running" / "healthy"
docker compose --env-file .env.producao logs --tail=50 app  # deve aparecer "Sistema Innomaker em ..."
curl -s http://127.0.0.1:3080/healthz                       # {"ok":true}  (troque 3080 pela sua PORTA_LOCAL)
```

Abra https://gestao.innomaker.com.br: o Authelia pede o login e o sistema abre.
O banco de produção começa **vazio**. Para preencher com o histórico da planilha SC, veja a **carga completa** em [`../docs/importacao-sc.md`](../docs/importacao-sc.md). O instalador inclui os centros definidos, pedidos, compras, reembolsos, quitações e demais vínculos, com backup e conferência. Cadastros novos continuam pelo ADM (grupo `sac_admin`).

### Se algo der errado

| Sintoma | O que fazer |
|---|---|
| `couldn't find env file` | Você não está em `~/apps/compras/deploy`, ou o `.env.producao` não foi criado (passo 3). |
| `defina XXX no .env.producao` | Falta a variável XXX no `.env.producao`. |
| Log: `Configuração de produção incompleta` | O log diz o que falta. Corrija o `.env.producao` e suba de novo (passo 5). |
| `network ... not found` | `TRAEFIK_REDE` errada. Veja `docker network ls`. |
| Site responde 404 | Traefik não achou o app: confira `TRAEFIK_REDE`, `TRAEFIK_ENTRYPOINT` e os logs do Traefik: `docker logs --tail=50 $(docker ps -q --filter "name=traefik" | head -1)` |
| Entra no Authelia e o sistema diz "não está no grupo Grupo_Funcionarios" | Inclua a pessoa no grupo no lldap, ou confira se o middleware repassa `Remote-Groups`. |
| Fica voltando para o login do Authelia | Confira `AUTH_MODE=authelia` e `AUTHELIA_URL` no `.env.producao` e veja o log do app. |
| "Não foi possível falar com o servidor de login" | O container não alcança `AUTHELIA_URL`. Veja o log do app e se `https://auth.innomaker.com.br` abre no servidor (`curl -sI https://auth.innomaker.com.br`). |
| `port is already allocated` | Troque `PORTA_LOCAL` por outra porta livre. |

## Comandos do dia a dia

```bash
cd ~/apps/compras/deploy
docker compose --env-file .env.producao logs -f app       # ver o que está acontecendo (Ctrl+C sai)
docker compose --env-file .env.producao restart app       # reiniciar o sistema
docker compose --env-file .env.producao down              # parar tudo (os dados ficam)
docker compose --env-file .env.producao exec db psql -U compras -d compras   # abrir o banco (\q sai)
nano .env.producao                                          # mudar configurações (depois: up -d)
```

Do seu computador, sem entrar no servidor:

```powershell
ssh nabo@naboserver "cd ~/apps/compras/deploy && docker compose --env-file .env.producao ps"
ssh nabo@naboserver "cd ~/apps/compras/deploy && docker compose --env-file .env.producao logs --tail=100 app"
```

## Atualizar para uma versão nova

No computador, altere o código no VS Code e envie para o GitHub (Controle de Código-Fonte: Commit e Push).
Depois, no servidor:

```bash
cd ~/apps/compras
git pull --ff-only && docker compose up -d --build
```

O `compose.yaml` da raiz aponta para `deploy/docker-compose.yml` e lê as senhas de `deploy/.env.producao`.
Conferir: `docker compose ps` (app "healthy") e `docker compose logs --tail=20 app`.
Planilhas e exportações com dados de pessoas nunca vão para o Git (`deploy/*.txt`, `*.xlsx`, `*.csv` e `data/` são ignorados).

Se o Git informar que alterações locais ou arquivos não rastreados seriam sobrescritos (por exemplo,
após uma publicação antiga por pacote), guarde somente os diretórios de código e atualize:

```bash
cd ~/apps/compras &&
git stash push --include-untracked -m "codigo antes da atualizacao" -- package.json package-lock.json src public scripts deploy/Dockerfile &&
git pull --ff-only &&
docker compose up -d --build &&
docker compose ps
```

Os arquivos anteriores ficam preservados no stash (`git stash list`). Esse comando não inclui
`deploy/.env.producao`, o `compose.yaml` da raiz nem os volumes do banco e dos anexos. O encadeamento
com `&&` impede reconstruir o app quando a atualização do Git falha.

As migrações do banco rodam sozinhas quando o app inicia. Ou, direto do PowerShell:

```powershell
ssh nabo@naboserver "cd ~/apps/compras && git pull && cd deploy && docker compose --env-file .env.producao up -d --build"
```

## Backup

`deploy/backup.sh` salva o banco e os anexos em `~/backups/compras` e apaga cópias com mais de 30 dias.

```bash
chmod +x ~/apps/compras/deploy/backup.sh
~/apps/compras/deploy/backup.sh            # testar uma vez
crontab -e                                  # agendar: cole a linha abaixo
```

```
30 2 * * * /home/nabo/apps/compras/deploy/backup.sh >> /home/nabo/backup-compras.log 2>&1
```

Trazer os backups para o seu computador (PowerShell):

```powershell
scp -r nabo@naboserver:~/backups/compras "$env:USERPROFILE\Documents\backup-compras"
```

Restaurar um backup do banco (cuidado: substitui os dados atuais):

```bash
cd ~/apps/compras/deploy
docker compose --env-file .env.producao exec -T db pg_restore -U compras -d compras --clean --if-exists < ~/backups/compras/banco-AAAA-MM-DD.dump
```

Copie a pasta de backup para fora da empresa (Google Drive, Nextcloud de outro local) e teste uma restauração por mês.

---

## No seu computador (PowerShell): achar e mudar as coisas no código

```powershell
cd C:\Users\rebec\Music\compras-innomaker

npm run dev          # liga o sistema de teste (http://localhost:3080)
npm test             # roda os testes automáticos

# Achar onde um texto aparece no código (ex.: um rótulo de tela)
Select-String -Path public\js\*.js, public\js\telas\*.js -Pattern "Contas a pagar"
Select-String -Path src\**\*.js -Pattern "funcionarios"

# Onde fica cada coisa
code public\js\app.js                 # menu lateral
code public\js\telas\compras.js       # telas de Compras (solicitação, aprovações, cotações…)
code public\js\telas\cadastros.js     # fornecedores, centros de custo, acessos, configurações
code public\css\app.css               # cores e aparência
code src\routes                       # regras do servidor
code deploy\.env.producao.exemplo     # modelo da configuração do servidor

# Mandar suas mudanças para o GitHub
git status
git add -A
git commit -m "Descreva a mudança"
git push

# Banco de teste do zero
Remove-Item -Recurse -Force data\pglite; npm run setup

# Quem está usando a porta 3080
Get-NetTCPConnection -LocalPort 3080 -State Listen | Select-Object OwningProcess
```

Depois do `git push`, atualize o servidor com o comando de **Atualizar para uma versão nova**.
