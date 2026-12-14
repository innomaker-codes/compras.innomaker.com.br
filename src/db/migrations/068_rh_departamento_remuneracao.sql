-- RH: departamento é centro de custo e remuneração com várias fontes (decisões de 14/12/2026).
-- 1) O ADM marca em ADM › Centros de custo quais centros também são departamento. Na ficha, o RH escolhe
--    o departamento entre eles; o Gestor do funcionário passa a ser o Gerente do centro e o Diretor, o
--    Diretor do centro (aprovam folgas e férias). As colunas gestor_id e diretor_id da ficha continuam,
--    mas agora são copiadas do centro: o gatilho abaixo as mantém iguais quando o ADM muda o centro.
--    Funcionário sem centro ligado continua como estava até o RH escolher o departamento.
-- 2) Cada salário (com a data em que passa a valer) pode ter várias partes, cada uma com o nome da fonte
--    (ex.: Innomaker CLT, Bolsa do projeto X). salario continua sendo o total (salário bruto), então folha,
--    valor da hora e relatórios seguem iguais. Vazio [] = salário antigo, de uma parte só.
-- Só acrescenta colunas: nada que já existe é apagado.
alter table centros_custo add column departamento boolean not null default false;
alter table rh_funcionarios add column centro_id integer references centros_custo (id);
alter table rh_salarios add column partes jsonb not null default '[]';

-- Liga pelo nome o departamento já digitado na ficha ao centro de custo de mesmo nome (e marca o centro).
update rh_funcionarios f set centro_id = c.id
  from centros_custo c
 where f.centro_id is null and coalesce(f.departamento, '') <> '' and lower(trim(c.nome)) = lower(trim(f.departamento));
update centros_custo c set departamento = true where exists (select 1 from rh_funcionarios f where f.centro_id = c.id);
update rh_funcionarios f set departamento = c.nome, gestor_id = c.gerente_id, diretor_id = c.diretor_id
  from centros_custo c where c.id = f.centro_id;

create function rh_departamento_do_centro() returns trigger language plpgsql as $$
begin
  if new.nome is distinct from old.nome or new.gerente_id is distinct from old.gerente_id or new.diretor_id is distinct from old.diretor_id then
    update rh_funcionarios set departamento = new.nome, gestor_id = new.gerente_id, diretor_id = new.diretor_id, atualizado_em = now()
     where centro_id = new.id;
  end if;
  return new;
end $$;
create trigger rh_departamento after update of nome, gerente_id, diretor_id on centros_custo
  for each row execute function rh_departamento_do_centro();
