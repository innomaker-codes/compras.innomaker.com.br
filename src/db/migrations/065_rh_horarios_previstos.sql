-- O legado preserva duração por dia e vigência, sem necessariamente informar as faixas de relógio.
alter table rh_planilhas add column minutos_dia jsonb;
alter table rh_planilhas add column vigencia_fim date;
alter table rh_planilhas add column fonte_url text;
alter table rh_planilhas add column origem_legada text;
alter table rh_planilhas add constraint rh_planilhas_vigencia_fim check (vigencia_fim is null or vigencia_fim >= vigencia);
create unique index rh_planilhas_origem_legada on rh_planilhas(origem_legada) where origem_legada is not null;
