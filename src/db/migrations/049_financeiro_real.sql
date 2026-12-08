-- Financeiro de verdade (docs/financeiro-erp.md, "Como ligar o Financeiro de verdade").
-- O que era a simulação "Financeiro teste" passa a ser o Financeiro:
--  - acesso: área financeiro (grupo Compras_Financeiro) e ADM; o grupo TesteFinanceiro deixa de entrar;
--  - cadastros ligados aos reais: fornecedores de Suprimentos, usuários (colaboradores) e centros de custo;
--  - compras e reembolsos viram contas a pagar; os pagamentos registrados em Contas a pagar e
--    Reembolsos viram baixas (caixa, conciliação, DRE). Tudo a partir da data de início (fin_real).
-- Enquanto fin_real estiver vazia, nada muda no sistema: os gatilhos só anotam quando ela existe.

-- ---------------- Acesso: área financeiro (e ADM) ----------------
do $$
declare p record;
begin
  for p in select tablename from pg_policies
            where schemaname = current_schema() and policyname = 'financeiro'
              and (qual like '%teste_financeiro%' or with_check like '%teste_financeiro%') loop
    execute format('drop policy financeiro on %I', p.tablename);
    execute format($q$create policy financeiro on %I for all to compras_app using (app_tem_area('financeiro')) with check (app_tem_area('financeiro'))$q$, p.tablename);
  end loop;
end $$;
update usuarios set permissoes = array_remove(permissoes, 'teste_financeiro') where 'teste_financeiro' = any (permissoes);

-- Perfis: "Solicitante" era só da simulação (registrava documentos fictícios). Quem tinha vira Consulta.
update fin_cfg_perfis set perfil = 'CONSULTA', atualizado_em = now() where perfil = 'SOLICITANTE';

-- ---------------- Ligação com os cadastros reais ----------------
alter table fin_pessoas
  add column fornecedor_ref integer unique references fornecedores (id),
  add column usuario_ref integer unique references usuarios (id);
alter table fin_centros add column centro_ref integer unique references centros_custo (id);

-- Categoria calculada pela regra (projeto → Custos de projetos; área → tabela de categorias).
-- Se o Financeiro reclassificar o título (conta_id diferente desta), a escolha dele é mantida.
alter table fin_titulos add column conta_origem_id integer references fin_contas (id);

-- Baixa e movimento gerados por um pagamento real: chave de idempotência (pagamento:ID, devolucao:…).
alter table fin_baixas add column chave text unique;
alter table fin_baixas add column if not exists comprovante_legado_id integer references documentos (id);
alter table fin_movimentos add column chave text unique;

-- Conta bancária de onde saiu cada pagamento (Contas a pagar e Reembolsos).
alter table pagamentos add column conta_bancaria_id integer references fin_contas_bancarias (id);

-- ---------------- Liga/desliga ----------------
-- Uma linha só. Existe = o Financeiro está ligado aos registros reais desde "inicio".
create table fin_real (
  id          boolean primary key default true check (id),
  inicio      date not null,
  ativado_em  timestamptz not null default now()
);

-- ---------------- Fila de sincronização ----------------
-- Os gatilhos anotam o que mudou; a gravação (src/lib/mutacao.js) processa a fila no fim da mesma
-- transação. Erro de um pagamento da própria gravação impede a gravação; os demais ficam como
-- pendência (erro preenchido) em Financeiro › Configurações › Compras e reembolsos.
create table fin_sync_pendentes (
  entidade    text not null check (entidade in ('compra', 'item', 'reembolso', 'pagamento', 'centro', 'fornecedor', 'usuario')),
  registro_id integer not null,
  erro        text not null default '',
  tentativas  integer not null default 0,
  criado_tx   bigint not null default txid_current(),
  criado_em   timestamptz not null default now(),
  primary key (entidade, registro_id)
);

create function fin_enfileirar() returns trigger language plpgsql as $$
declare novo integer; velho integer;
begin
  if not exists (select 1 from fin_real) then return null; end if;
  if tg_op <> 'DELETE' then novo := (to_jsonb(new) ->> tg_argv[1])::integer; end if;
  if tg_op <> 'INSERT' then velho := (to_jsonb(old) ->> tg_argv[1])::integer; end if;
  if novo is not null then
    insert into fin_sync_pendentes (entidade, registro_id) values (tg_argv[0], novo)
      on conflict (entidade, registro_id) do update set erro = '', tentativas = 0, criado_tx = txid_current(), criado_em = now();
  end if;
  if velho is not null and velho is distinct from novo then
    insert into fin_sync_pendentes (entidade, registro_id) values (tg_argv[0], velho)
      on conflict (entidade, registro_id) do update set erro = '', tentativas = 0, criado_tx = txid_current(), criado_em = now();
  end if;
  return null;
end $$;

create trigger fin_sync after insert or update of fornecedor_id, fornecedor_nome, quem_paga, valor_total, situacao, data_compra, vencimento, item_id
  on compras for each row execute function fin_enfileirar('compra', 'id');
create trigger fin_sync after insert or update or delete on compra_despesas for each row execute function fin_enfileirar('compra', 'compra_id');
create trigger fin_sync after insert or update or delete on devolucoes_fornecedor for each row execute function fin_enfileirar('compra', 'compra_id');
create trigger fin_sync after update of nome, categoria, centro_id on pedido_itens for each row execute function fin_enfileirar('item', 'id');
create trigger fin_sync after insert or update of estado, centro_id, favorecido_id, compra_id, despesa_extra, estorno_valor, estorno_recebido_em
  on reembolsos for each row execute function fin_enfileirar('reembolso', 'id');
create trigger fin_sync after insert or update or delete on reembolso_despesas for each row execute function fin_enfileirar('reembolso', 'reembolso_id');
create trigger fin_sync after insert or update of valor, data, forma, anulado, conta_bancaria_id
  on pagamentos for each row execute function fin_enfileirar('pagamento', 'id');
create trigger fin_sync after update of nome, codigo, ativo on centros_custo for each row execute function fin_enfileirar('centro', 'id');
create trigger fin_sync after update of nome, razao_social, documento, email, telefone, ativo
  on fornecedores for each row execute function fin_enfileirar('fornecedor', 'id');
create trigger fin_sync after update of nome, email on usuarios for each row execute function fin_enfileirar('usuario', 'id');
create trigger fin_sync after insert or update on dados_bancarios for each row execute function fin_enfileirar('usuario', 'usuario_id');

-- ---------------- Configuração ----------------
-- Conta bancária de cada forma de pagamento (histórico e preenchimento do formulário de pagamento):
-- { "PIX": id, "BOLETO": id, ... }. Categoria (DRE) de cada categoria de material para compras e
-- reembolsos de ÁREA: { "Eletrônica": "4.23.05", ... } (código da conta do plano).
insert into fin_cfg (chave, valor) values
  ('conta_por_forma', '{}'),
  ('categoria_dre', '{"Eletrônica": "4.23.05", "Mecânica": "4.23.05", "Ferramentas": "4.23.05", "Elétrica": "4.23.03", "Consumíveis": "4.23.03", "Serviços": "4.22.06", "Transporte": "4.20.08", "Alimentação": "4.20.08", "Outros": "4.20.08"}')
on conflict (chave) do nothing;

-- Conta para o que ainda não tem categoria (área sem categoria na tabela). Aparece na DRE como
-- "Despesas fora do plano · trocar a categoria" até o Financeiro reclassificar ou completar a tabela.
insert into fin_contas (codigo, nome, pai_id, tipo, natureza, analitica, linha_dre, sistema, semente)
select '4.99', 'Despesas a classificar', id, 'DESPESA', 'D', false, 'DO', true, true from fin_contas where codigo = '4'
on conflict (codigo) do nothing;
insert into fin_contas (codigo, nome, pai_id, tipo, natureza, analitica, linha_dre, sistema, semente)
select '4.99.01', 'Compras e reembolsos a classificar', id, 'DESPESA', 'D', true, 'DO', true, true from fin_contas where codigo = '4.99'
on conflict (codigo) do nothing;
