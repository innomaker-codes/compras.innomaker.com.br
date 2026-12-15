import {erro,texto} from './http.js';
export async function proximaMatricula(q){
  const n=(await q.query("select coalesce(max(matricula::numeric),0)+1 as numero from rh_funcionarios where matricula ~ '^[0-9]+$'")).rows[0].numero;
  return String(n).padStart(3,'0');
}
export function pastaFuncionario(v){
  const s=texto(v,'Pasta do funcionário',{max:500});if(!s)return '';
  if(!/^https:\/\/drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\/[\w-]+(?:[?#].*)?$/.test(s))throw erro(400,'Informe o link de uma pasta do Google Drive.');
  return s;
}
export async function enfileirarCadastroRh(q,usuarioId){
  await q.query("insert into rh_google_fila(tipo,usuario_id,chave) values('FUNCIONARIO',$1,$2) on conflict(chave) do update set estado=case when rh_google_fila.estado='ENVIADO' then 'ENVIADO' else 'PENDENTE' end",[usuarioId,`funcionario:${usuarioId}`]);
}
export function nomePlanoRh(plano,arquivo,nome){
  const limpar=s=>String(s||'').replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').trim();
  return `${limpar(plano||String(arquivo).replace(/\.pdf$/i,'')||'Plano de estudo').slice(0,80)} _ ${limpar(nome).slice(0,160)}.pdf`;
}
export async function enfileirarPlanoRh(q,usuarioId,documentoId){
  await q.query("insert into rh_google_fila(tipo,usuario_id,documento_id,chave) values('PLANO_ESTUDO',$1,$2,$3) on conflict(chave) do nothing",[usuarioId,documentoId,`plano:${documentoId}`]);
}
