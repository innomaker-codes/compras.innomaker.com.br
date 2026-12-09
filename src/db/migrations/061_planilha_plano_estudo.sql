-- Planilha de Horas (Tarefas): plano de estudo de cada versão (09/12/2026), como na Central de RH antiga.
-- Linhas de texto (disciplina, horário, observação) e, se quiser, um PDF (grade da faculdade).
alter table rh_planilhas add column plano jsonb not null default '[]';
alter table rh_planilhas add column documento_id integer references documentos (id);
