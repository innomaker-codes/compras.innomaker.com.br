-- Lista não prevista: nos projetos criados a partir de agora, só é liberada depois que a lista
-- prevista for aprovada. Nos projetos que já existiam (até 11/2026) ela fica sempre liberada.
alter table centros_custo add column nao_prevista_livre boolean not null default false;
update centros_custo set nao_prevista_livre = true;

-- Os itens digitados nas solicitações de compra desses projetos (não previstos, sem material da
-- lista) passam a aparecer na aba "Não previstos": cada um vira um material da lista não prevista,
-- ligado ao item do pedido (a situação da compra aparece na lista). Rascunhos ficam de fora.
-- Itens recusados ou cancelados entram como materiais cancelados (ficam no histórico da lista).
-- ID do material no padrão de sempre: PRJ-023-ELE-NAC-001, continuando a numeração do projeto.
create temp table nao_prev_novos on commit drop as
select i.id as item_id, i.centro_id, c.codigo as centro_codigo, i.categoria, i.nome, i.descricao, i.unidade,
       i.quantidade, i.preco_estimado, i.frete, i.link_referencia, i.prioridade, i.estado, i.criado_em,
       coalesce((select l.sigla from listas l where l.tipo = 'CATEGORIA' and lower(l.valor) = lower(i.categoria) and l.sigla <> '' limit 1), 'OUT') as sigla,
       (select s.solicitante_id from pedidos s where s.id = i.pedido_id) as criado_por
  from pedido_itens i
  join centros_custo c on c.id = i.centro_id and c.tipo = 'PROJETO'
 where i.material_id is null and i.tipo = 'NAO_PREVISTO' and i.estado <> 'RASCUNHO';

alter table nao_prev_novos add column seq integer;
update nao_prev_novos n set seq = x.base + x.ordem
  from (
    select item_id,
           row_number() over (partition by centro_id, sigla order by criado_em, item_id) as ordem,
           greatest(
             coalesce((select valor from contadores where chave = 'mat:' || centro_id || ':' || sigla || ':NAC'), 0),
             coalesce((select max(substring(m.codigo from '-([0-9]+)$')::int) from materiais m
                        where m.codigo like centro_codigo || '-' || sigla || '-NAC-%'), 0)
           ) as base
      from nao_prev_novos
  ) x
 where x.item_id = n.item_id;

-- Contador de cada projeto/categoria passa a continuar depois dos IDs criados aqui.
insert into contadores (chave, valor)
select 'mat:' || centro_id || ':' || sigla || ':NAC', max(seq) from nao_prev_novos group by centro_id, sigla
on conflict (chave) do update set valor = greatest(contadores.valor, excluded.valor);

create temp table nao_prev_criados (item_id integer, material_id integer) on commit drop;
with ins as (
  insert into materiais (centro_id, lista, codigo, importacao, categoria, nome, descricao, observacoes, link,
                         quantidade, unidade, preco, frete, prioridade, ativo, criado_por, criado_em)
  -- lpad corta números com mais de 3 dígitos (1000 -> 100): acima de 999 usa o número inteiro.
  select n.centro_id, 'NAO_PREVISTA', n.centro_codigo || '-' || n.sigla || '-NAC-'
           || case when n.seq > 999 then n.seq::text else lpad(n.seq::text, 3, '0') end, 'NAC',
         n.categoria, n.nome, n.descricao,
         'Trazido da solicitação de compra.' || case when n.quantidade is null then ' Quantidade não informada na origem.' else '' end
           || ' [item ' || n.item_id || ']',
         n.link_referencia, coalesce(n.quantidade, 1), n.unidade, greatest(n.preco_estimado, 0), greatest(n.frete, 0),
         -- A lista de materiais não tem URGENTE (só o pedido): vira ALTA.
         case when n.prioridade in ('ALTA', 'MEDIA', 'BAIXA') then n.prioridade when n.prioridade = 'URGENTE' then 'ALTA' else 'MEDIA' end,
         n.estado not in ('RECUSADO', 'CANCELADO'), n.criado_por, n.criado_em
    from nao_prev_novos n
  returning id, observacoes
)
insert into nao_prev_criados (item_id, material_id)
select substring(observacoes from '\[item ([0-9]+)\]$')::int, id from ins;

-- Tira a marca técnica do texto e liga o item do pedido ao material.
update materiais m set observacoes = regexp_replace(m.observacoes, ' \[item [0-9]+\]$', '')
  from nao_prev_criados x where x.material_id = m.id;
update pedido_itens i set material_id = x.material_id from nao_prev_criados x where x.item_id = i.id;

-- O número do projeto fica travado quando existe o primeiro ID.
update centros_custo c set numero_travado = true
 where exists (select 1 from nao_prev_criados x join materiais m on m.id = x.material_id where m.centro_id = c.id);

insert into auditoria (usuario_email, usuario_nome, entidade, entidade_id, rotulo, acao, motivo, depois)
select 'sistema', 'Atualização do sistema', 'material', m.id::text, m.codigo || ' ' || m.nome,
       'Material não previsto trazido da solicitação', 'Itens não previstos dos pedidos passam a aparecer na lista do projeto.',
       jsonb_build_object('item_pedido', x.item_id, 'lista', 'NAO_PREVISTA')
  from nao_prev_criados x join materiais m on m.id = x.material_id;
