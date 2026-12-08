#!/bin/sh
# Virada do Financeiro para os registros reais. Rodar no servidor, depois do deploy desta versão.
#
# 1) Conferir (não grava nada; pode rodar quantas vezes quiser):
#      sh ~/apps/compras/deploy/importacao/financeiro-real.sh conferir
#
# 2) Limpar os lançamentos de teste (só uma vez, antes de ligar):
#      sh ~/apps/compras/deploy/importacao/financeiro-real.sh limpar
#    Tira contas, pagamentos, movimentos, razão, extratos, conciliações e transferências lançados nos testes.
#    NÃO apaga: plano de contas, contas bancárias, clientes, fornecedores, áreas, projetos, recorrências,
#    orçamentos, regras, bens, arquivos, comprovantes, configurações e o histórico de alterações.
#    Também não toca em compras, pagamentos, reembolsos e documentos.
#
# 3) Ligar (só uma vez; a data é o início do Financeiro real):
#      sh ~/apps/compras/deploy/importacao/financeiro-real.sh ligar 2026-01-01
#    Se já houver contas reais lançadas à mão depois da limpeza: ... ligar 2026-01-01 manter
#
# Limpar e ligar pedem confirmação e, antes de gravar, salvam em ~/backups/compras:
#   - um backup completo do banco (.dump), com o comando para desfazer;
#   - uma cópia de todas as tabelas do Financeiro em JSON (.json).
# Cada etapa roda numa transação só: se algo der errado, nada é gravado.
set -eu
umask 077
cd "$HOME/apps/compras/deploy"
dc() { docker compose --env-file .env.producao "$@"; }
node_fin() { dc exec -T app node scripts/financeiro-real.js "$@"; }

etapa=${1:-conferir}
data=${2:-2026-01-01}
opcao=${3:-}

case "$etapa" in
  conferir)
    node_fin conferir "$data"
    exit 0 ;;
  limpar) ;;
  ligar)
    [ -n "${2:-}" ] || { echo "Informe a data de início. Exemplo: sh $0 ligar 2026-01-01"; exit 1; }
    case "$opcao" in ''|manter) ;; *) echo "Opção desconhecida: $opcao (use manter ou nada)."; exit 1 ;; esac ;;
  *)
    echo "Etapa desconhecida: $etapa. Use conferir, limpar ou ligar."; exit 1 ;;
esac

echo "Conferência antes de $etapa:"
node_fin conferir "$data" || true
echo
if [ "$etapa" = limpar ]; then
  printf 'Tirar os lançamentos de teste listados no item 1? Os cadastros ficam. Digite SIM: '
else
  printf 'Ligar o Financeiro aos registros reais a partir de %s? Digite SIM: ' "$data"
fi
read -r resp
[ "$resp" = "SIM" ] || { echo "Nada foi alterado."; exit 0; }

pasta="$HOME/backups/compras"
mkdir -p "$pasta"
quando=$(TZ=America/Sao_Paulo date +%Y%m%d-%H%M%S)
backup="$pasta/antes-financeiro-$etapa-$quando.dump"
copia="$pasta/financeiro-copia-$etapa-$quando.json"
dc exec -T db pg_dump -U compras -d compras -Fc > "$backup"
test -s "$backup" || { echo "O backup saiu vazio. Nada foi alterado." >&2; exit 1; }
echo "Backup do banco: $backup"
node_fin copia > "$copia"
test -s "$copia" || { echo "A cópia do Financeiro saiu vazia. Nada foi alterado." >&2; exit 1; }
echo "Cópia do Financeiro: $copia"
echo

if [ "$etapa" = limpar ]; then
  node_fin limpar --confirmado
else
  if [ "$opcao" = manter ]; then node_fin ligar "$data" --confirmado --manter; else node_fin ligar "$data" --confirmado; fi
fi

echo
echo "Pronto. Guarde uma cópia destes dois arquivos fora do servidor."
echo "Para desfazer (volta o banco inteiro para antes desta etapa):"
echo "  cd ~/apps/compras/deploy && docker compose --env-file .env.producao exec -T db pg_restore -U compras -d compras --clean --if-exists < $backup"
