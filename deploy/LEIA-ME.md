# Instalação no servidor da empresa

Para depois dos testes no computador. Quem for instalar precisa de acesso ao servidor
e ao Authelia que vocês já usam.

## O que vai rodar

- **app**: o sistema, só acessível pela própria máquina (`127.0.0.1:3000`).
- **db**: PostgreSQL 16, com os dados num volume do Docker.
- O **Authelia** e o **lldap** já existem e não fazem parte desta instalação.
- O **proxy** (Caddy, Nginx ou Traefik) que já protege os outros sites recebe mais um endereço.

## Passo a passo

1. Copie a pasta do projeto para o servidor.
2. Em `deploy/`, copie `.env.producao.exemplo` para `.env.producao` e preencha:
   - `POSTGRES_PASSWORD` e a mesma senha dentro de `DATABASE_URL`;
   - `PROXY_SHARED_SECRET` (gere com `openssl rand -hex 32`).
3. Suba o sistema:
   ```
   cd deploy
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
8. Acesse https://compras.innomaker.com.br com a conta da Rebeca: ela entra como ADM
   (definido em `ADMIN_EMAILS`) e libera as áreas das outras pessoas em **Acessos**.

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
cd deploy
docker compose --env-file .env.producao up -d --build
```

As migrações do banco rodam sozinhas quando o app inicia.
