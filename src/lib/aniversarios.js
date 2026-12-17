import { obterBanco, comoSistema } from '../db/index.js';

// Projeção pública da ficha protegida do RH: só nome, dia/mês e indicação de foto.
// O ano de nascimento e os demais dados da ficha nunca saem desta consulta.
export async function aniversariantes() {
  const lista = await comoSistema(async () => (await (await obterBanco()).query(
    `select f.usuario_id, coalesce(nullif(trim(x.dados->>'nome_social'), ''), u.nome) as nome,
            case when x.dados->>'nascimento' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then substr(x.dados->>'nascimento', 6, 5)
                 else substr(x.dados->>'nascimento', 4, 2) || '-' || substr(x.dados->>'nascimento', 1, 2) end as dia, (x.foto <> '') as foto
       from rh_funcionarios f join usuarios u on u.id = f.usuario_id join rh_fichas x on x.usuario_id = f.usuario_id
      where u.ativo and not u.excluido and f.desligamento is null
        and coalesce(x.dados->>'nascimento', '') ~ '^([0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{2}/[0-9]{2}/[0-9]{4})$'
      order by 3, 2`,
  )).rows);
  // Usa um ano bissexto para aceitar 29/02; rejeita datas impossíveis sem abortar o calendário.
  return lista.filter(({ dia }) => {
    const data = new Date(`2000-${dia}T00:00:00Z`);
    return !Number.isNaN(data.getTime()) && data.toISOString().slice(5, 10) === dia;
  });
}
