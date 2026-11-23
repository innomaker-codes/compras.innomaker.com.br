#!/bin/sh
# Diagnóstico dos e-mails de aprovação (só leitura: não altera nada).
# Uso, no servidor:
#   sh ~/apps/compras/deploy/importacao/diagnostico-emails.sh
# Mostra: se o SMTP está configurado, como está a fila de e-mails, os últimos erros de envio e os
# centros de custo sem Gerente/Diretor (ou com a pessoa desativada), que deixam itens sem aviso.
set -eu
cd "$HOME/apps/compras/deploy"
psql() { docker compose --env-file .env.producao exec -T db psql -U compras -d compras -v ON_ERROR_STOP=1 "$@"; }

echo "== SMTP (envio de e-mail) =="
host=$(grep -E '^SMTP_HOST=' .env.producao | cut -d= -f2- || true)
senha=$(grep -E '^SMTP_PASS=' .env.producao | cut -d= -f2- || true)
if [ -z "$host" ]; then
  echo "SMTP_HOST está vazio: os e-mails NÃO são enviados, ficam só registrados como SIMULADO."
else
  echo "SMTP_HOST=$host"
  [ -n "$senha" ] && echo "SMTP_PASS preenchida." || echo "SMTP_PASS vazia: o envio vai falhar."
fi
echo

echo "== Fila de e-mails nos últimos 30 dias =="
psql -c "select estado, count(*) as emails, max(criado_em)::timestamp(0) as ultimo from fila_emails where criado_em > now() - interval '30 days' group by 1 order by 1"
echo

echo "== Últimos erros de envio =="
psql -c "select id, para, left(assunto, 60) as assunto, tentativas, left(erro, 90) as erro from fila_emails where erro <> '' order by id desc limit 10"
echo

echo "== Últimos avisos de aprovação (para quem foram e como ficaram) =="
psql -c "select id, para, left(assunto, 70) as assunto, estado, criado_em::timestamp(0) from fila_emails where assunto ilike '%aprovação%' order by id desc limit 15"
echo

echo "== Centros de custo ativos sem Gerente/Diretor, ou com a pessoa desativada =="
psql -c "select c.nome as centro, c.tipo,
                case when c.gerente_id is null then 'SEM GERENTE' when not g.ativo then 'Gerente desativado: ' || g.email else g.email end as gerente,
                case when c.diretor_id is null then 'SEM DIRETOR' when not d.ativo then 'Diretor desativado: ' || d.email else d.email end as diretor
           from centros_custo c left join usuarios g on g.id = c.gerente_id left join usuarios d on d.id = c.diretor_id
          where c.ativo and (c.gerente_id is null or c.diretor_id is null or not g.ativo or not d.ativo)
          order by c.tipo, c.nome"
echo
echo "Itens aguardando aprovação há mais de 3 dias:"
psql -c "select p.codigo, left(i.nome, 40) as item, i.estado, c.nome as centro, i.aguardando_desde::date as desde
           from pedido_itens i join pedidos p on p.id = i.pedido_id join centros_custo c on c.id = i.centro_id
          where i.estado in ('AGUARDANDO_NECESSIDADE', 'AGUARDANDO_GESTOR', 'AGUARDANDO_DIRETOR_NECESSIDADE', 'AGUARDANDO_DIRETOR')
            and i.aguardando_desde < now() - interval '3 days'
          order by i.aguardando_desde limit 20"
