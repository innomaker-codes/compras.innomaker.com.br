import fs from 'node:fs/promises';
import path from 'node:path';
import {config} from '../config.js';
import {clienteGoogleRh} from './rh-google-cliente.js';
let processando=false;
export const credencialGoogleRh=()=>process.env.RH_GOOGLE_CREDENCIAL_ARQUIVO||path.resolve(config.pastaAnexos,'.integracoes/google-rh.json');
export async function googleRhConfigurado(){try{const c=JSON.parse(await fs.readFile(credencialGoogleRh(),'utf8'));return Boolean(c.client_id&&c.client_secret&&c.refresh_token);}catch{return false;}}
export async function processarGoogleRh(db,{cliente=null,limite=10}={}){
  if(processando)return{ocupado:true};
  if(!cliente){if(!await googleRhConfigurado())return{configurado:false,enviados:0};cliente=clienteGoogleRh(JSON.parse(await fs.readFile(credencialGoogleRh(),'utf8')));}
  processando=true;let enviados=0,erros=0;
  try{
    for(let i=0;i<limite;i++){
      const job=await db.tx(async q=>{
        const j=(await q.query("select * from rh_google_fila where estado='PENDENTE' or (estado='ERRO' and tentativas<8 and atualizado_em<now()-interval '15 minutes') or (estado='EXECUTANDO' and atualizado_em<now()-interval '10 minutes') order by id for update skip locked limit 1")).rows[0];
        if(j)await q.query("update rh_google_fila set estado='EXECUTANDO',tentativas=tentativas+1,atualizado_em=now() where id=$1",[j.id]);return j;
      });if(!job)break;
      try{
        const f=(await db.query(`select f.*,f.admissao::text as admissao,f.efetivacao::text as efetivacao,coalesce(nullif(x.dados->>'nome_completo',''),u.nome) as nome,u.email,u.ativo,u.excluido,x.dados,x.cpf from rh_funcionarios f join usuarios u on u.id=f.usuario_id left join rh_fichas x on x.usuario_id=f.usuario_id where f.usuario_id=$1`,[job.usuario_id])).rows[0];
        if(!f?.ativo||f.excluido)throw Error('O funcionário não está ativo. Confira o cadastro antes de sincronizar.');
        let resultado;
        if(job.tipo==='FUNCIONARIO')resultado=await cliente.anexarFuncionario(f);
        else{
          const d=(await db.query('select * from documentos where id=$1 and ativo',[job.documento_id])).rows[0];if(!d||d.mime!=='application/pdf')throw Error('O plano em PDF não está disponível.');
          if(!f.pasta_url)throw Error('Cadastre o link da pasta do funcionário para enviar o plano.');
          const raiz=path.resolve(config.pastaAnexos),arquivo=path.resolve(raiz,d.caminho);if(!arquivo.startsWith(raiz+path.sep))throw Error('O arquivo do plano precisa ser conferido pelo RH.');
          let googleId=job.resultado?.google_id;if(!googleId){googleId=await cliente.gerarId();if(!googleId)throw Error('O Google não confirmou o identificador do arquivo.');await db.query('update rh_google_fila set resultado=$2 where id=$1',[job.id,JSON.stringify({google_id:googleId})]);}
          resultado=await cliente.enviarPlano({id:googleId,pasta:f.pasta_url,nome:d.nome,conteudo:await fs.readFile(arquivo),documentoId:d.id});
          await db.query('update documentos set drive_id=$2,drive_url=$3 where id=$1',[d.id,resultado.id,resultado.url]);
        }
        await db.query("update rh_google_fila set estado='ENVIADO',erro='',resultado=$2,atualizado_em=now() where id=$1",[job.id,JSON.stringify(resultado)]);enviados++;
      }catch(e){
        const mensagem=e.code||! /^(O |A |As |Não |Cadastre |Configure |Mais )/.test(e.message||'')
          ?'Não foi possível concluir o envio. Confira o cadastro, o documento e a conexão do Google antes de repetir.'
          :e.message;
        await db.query("update rh_google_fila set estado='ERRO',erro=$2,atualizado_em=now() where id=$1",[job.id,mensagem.slice(0,450)]);erros++;
      }
    }
    return{configurado:true,enviados,erros};
  }finally{processando=false;}
}
