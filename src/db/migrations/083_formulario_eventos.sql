-- Uma entrada de criação no Calendário, orientada pelo cadastro de tipos.
alter table rh_tipos_evento drop constraint rh_tipos_evento_modo_check;
alter table rh_tipos_evento add constraint rh_tipos_evento_modo_check check(modo in ('DIA','HORAS','PERIODO','FLEXIVEL'));
alter table rh_tipos_evento add column permite_local boolean not null default false;
alter table rh_tipos_evento add column permite_retorno boolean not null default false;
alter table rh_tipos_evento add column feriado boolean not null default false;
update rh_tipos_evento set permite_local=true where modo='HORAS';
update rh_tipos_evento set permite_retorno=true where lower(nome) in ('férias coletivas','carnaval');
update rh_tipos_evento set modo='FLEXIVEL' where lower(nome) in ('evento','trabalho','outros');
insert into rh_tipos_evento(nome,organizador,descricao,modo,abona,dobra,feriado,icone,cor)
values('Feriado','RH','Data única, sem horários. Publicado como feriado após aprovação.','DIA',true,true,true,'📅','#dc2626')
on conflict do nothing;
update rh_tipos_evento set feriado=true,modo='DIA',permite_local=false,permite_retorno=false where lower(nome)='feriado';
insert into rh_tipos_evento(nome,organizador,descricao,modo,permite_local,icone)
values('Outros','Innomaker','Data única ou período completo.','FLEXIVEL',true,'📌') on conflict do nothing;
alter table rh_eventos add column local text not null default '';
alter table rh_eventos add column retorno date;
alter table rh_eventos add constraint rh_eventos_retorno_check check(retorno is null or retorno>data_fim);
