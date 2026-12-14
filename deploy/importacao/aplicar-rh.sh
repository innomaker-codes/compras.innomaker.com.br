#!/bin/sh
# Atualiza o app e importa o RH a partir do pacote privado preparado no computador.
set -eu
umask 077
bundle=$(CDPATH= cd -- "${1:?Informe a pasta privada do pacote}" && pwd)
modo=${2:-completo}
case "$modo" in completo|somente-codigo) ;; *) echo 'Modo de atualizacao invalido.' >&2; exit 1 ;; esac
repo="${RH_REPO:-$HOME/apps/compras}"
test -d "$repo/.git"
test -s "$repo/deploy/.env.producao"
if [ "$modo" = completo ]; then
  test -s "$bundle/pacote-rh.json"
  test -s "$bundle/verificar-servidor.mjs"
fi
(cd "$bundle" && sha256sum -c SHA256SUMS > verificacao-arquivos.log)
if ! git -C "$repo" diff --quiet --cached; then echo 'Ha alteracoes preparadas para commit no servidor. Resolva antes de atualizar.' >&2; exit 1; fi
git -C "$repo" diff --name-only > "$bundle/alteracoes-servidor.txt"
git -C "$repo" ls-files --others --exclude-standard >> "$bundle/alteracoes-servidor.txt"
while IFS= read -r file; do
  if [ -f "$bundle/codigo/$file" ] && ! cmp -s "$repo/$file" "$bundle/codigo/$file"; then
    echo "Existe uma alteracao diferente no servidor: $file. Nenhum dado foi importado." >&2; exit 1
  fi
done < "$bundle/alteracoes-servidor.txt"
cd "$repo/deploy"
# O contexto do build e isolado: uma publicacao por pacote nao modifica o checkout do Git.
printf 'services:\n  app:\n    build:\n      context: "%s"\n      dockerfile: deploy/Dockerfile\n' "$bundle/codigo" > "$bundle/compose-pacote.yml"
dc() { docker compose --env-file .env.producao -f "$repo/deploy/docker-compose.yml" -f "$bundle/compose-pacote.yml" "$@"; }
dc ps --status running --services | grep -qx app || { echo 'O app precisa estar em execucao.' >&2; exit 1; }
backup="${RH_BACKUPS:-$HOME/backups/compras}/rh-$(TZ=America/Sao_Paulo date +%Y%m%d-%H%M%S)-$$"
mkdir -p "$backup"
tar -czf "$backup/codigo-antes.tgz" -C "$repo" src public scripts package.json package-lock.json deploy/Dockerfile
app_stopped=0
on_exit() {
  code=$?
  trap - EXIT
  if [ "$app_stopped" = 1 ]; then dc start app || true; fi
  if [ "$code" != 0 ]; then echo "Operacao interrompida. Backup e logs: $backup. Confira a falha antes de repetir; o banco nao foi restaurado automaticamente." >&2; fi
  exit "$code"
}
trap on_exit EXIT
# A imagem usa os arquivos do pacote sem copiar sobre src/public/scripts do servidor.
dc build app
dc stop app
app_stopped=1
dc exec -T db pg_dump -U compras -d compras -Fc > "$backup/banco-antes.dump"
test -s "$backup/banco-antes.dump"
if [ "$modo" = somente-codigo ]; then
  if ! dc run --rm -T --no-deps -e ROTINAS=off app node src/db/migrate.js > "$backup/migracoes.log" 2>&1; then cat "$backup/migracoes.log"; exit 1; fi
  cat "$backup/migracoes.log"
else
  if ! dc run --rm -T --no-deps -e ROTINAS=off app node scripts/importar-pacote-rh.mjs - --aplicar < "$bundle/pacote-rh.json" > "$backup/importacao.log" 2>&1; then cat "$backup/importacao.log"; exit 1; fi
  cat "$backup/importacao.log"
  if ! dc run --rm -T --no-deps -e ROTINAS=off app node --input-type=module - < "$bundle/verificar-servidor.mjs" > "$backup/conferencia.log" 2>&1; then cat "$backup/conferencia.log"; exit 1; fi
  cat "$backup/conferencia.log"
fi
dc up -d --no-build app
app_stopped=0
healthy=0
for attempt in 1 2 3 4 5 6 7 8 9 10; do
  if dc exec -T app wget -q -O /dev/null http://127.0.0.1:3000/healthz; then healthy=1; break; fi
  sleep 2
done
if [ "$healthy" != 1 ]; then echo 'Dados conferidos, mas o app nao respondeu a verificacao de saude. Confira os logs.' >&2; exit 1; fi
if [ "$modo" = somente-codigo ]; then
  echo "TELAS E CODIGO ATUALIZADOS. A importacao dos cadastros do RH nao foi executada. Backup anterior: $backup"
else
  echo "RH ATUALIZADO E IMPORTADO NO SERVIDOR. Backup anterior: $backup"
fi
