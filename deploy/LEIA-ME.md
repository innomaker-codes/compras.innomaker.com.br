# Instalação no servidor da empresa

Para depois dos testes no computador. Quem for instalar precisa de acesso ao servidor
e ao Authelia que vocês já usam.

## O que vai rodar

- **app**: o sistema, só acessível pela própria máquina (`127.0.0.1:3000`).
- **db**: PostgreSQL 16, com os dados num volume do Docker.
- O **Authelia** e o **lldap** já existem e não fazem parte desta instalação.
- O **proxy** (Caddy, Nginx ou Traefik) que já protege os outros sites recebe mais um endereço.

## Passo a passo

1. Baixe o projeto no servidor (uma vez só):
   ```
   cd ~/apps
   git clone https://github.com/Inno-Processos/compras.innomaker.com.br.git compras
   cd compras/deploy
   ```
   Todos os comandos `docker compose` rodam **dentro da pasta `deploy`**.
2. Crie o arquivo de configuração a partir do exemplo e preencha:
   ```
   cp .env.producao.exemplo .env.producao
   openssl rand -hex 24   # senha do banco
   openssl rand -hex 32   # segredo do proxy
   nano .env.producao
   ```
   - `POSTGRES_PASSWORD` e `DATABASE_URL`: a **mesma** senha nas duas linhas;
   - `PROXY_SHARED_SECRET`: o segredo do proxy.
   O `.env.producao` nunca vai para o GitHub (está no `.gitignore`). Não coloque senhas no `.env.producao.exemplo`.
3. Suba o sistema:
   ```
   docker compose --env-file .env.producao up -d --build
   ```
4. Confira: `curl http://127.0.0.1:3000/healthz` deve responder `{"ok":true}`.
5. No DNS de `innomaker.com.br`, crie o endereço `compras` apontando para o servidor
   (ou para o Cloudflare Tunnel, se for esse o caminho escolhido).
6. Descubra qual proxy vocês usam e copie a configuração correspondente de `deploy/proxy/`:
   - `Caddyfile` para Caddy (o Caddy precisa da variável de ambiente `PROXY_SHARED_SECRET`);
   - `nginx.conf` para Nginx;
   - `traefik.yml` para Traefik.
   Troque `authelia:9091` pelo endereço do Authelia de vocês e cole o segredo onde indicado.
7. Peça a quem administra o Authelia para incluir a regra de `deploy/proxy/authelia-regra.yml`.
8. Acesse https://compras.innomaker.com.br. As áreas vêm dos grupos do Authelia: `funcionarios` (obrigatório),
   `sac_admin`, `Compras_Financeiro` e `Compras_Suprimentos`. Áreas extras, como Estoque, são dadas em **ADM > Acessos**.

## Por que o segredo do proxy

O app confia no e-mail que o proxy envia. Se alguém conseguisse falar direto com o app,
poderia mandar um e-mail falso. O app já escuta só na própria máquina; o segredo é uma segunda trava:
sem ele, o app recusa qualquer requisição.

## Backup

`deploy/backup.sh` salva o banco e os anexos todo dia e apaga cópias com mais de 30 dias.
Agende no servidor com `crontab -e`:

```
30 2 * * * /caminho/para/deploy/backup.sh >> /var/log/backup-compras.log 2>&1
```

Depois, copie a pasta de backup para fora da empresa (Google Drive ou disco remoto)
e faça um teste de restauração por mês.

## Atualizar para uma versão nova

```
cd ~/apps/compras
git pull
cd deploy
docker compose --env-file .env.producao up -d --build
```

As migrações do banco rodam sozinhas quando o app inicia.
