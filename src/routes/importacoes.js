import { Router } from 'express';
import { exigir } from '../lib/auth.js';
import { obterBanco } from '../db/index.js';
import { erro } from '../lib/http.js';

export const rotasImportacoes=Router();
rotasImportacoes.use(exigir('adm'));
rotasImportacoes.get('/',async(_req,res)=>{
  res.json((await (await obterBanco()).query('select * from importacoes_sc order by aplicado_em desc')).rows);
});
rotasImportacoes.get('/:origem/:tipo',async(req,res)=>{
  const {origem,tipo}=req.params;
  if(!/^[a-f0-9]{64}$/.test(origem)||!['pendencias','historico'].includes(tipo))throw erro(400,'Consulta de importação inválida.');
  const db=await obterBanco();
  const offset=Math.max(0,Math.min(100000,Number.parseInt(req.query.inicio,10)||0));
  const query=String(req.query.q||'').slice(0,150);
  if(tipo==='pendencias') {
    res.json((await db.query(`select entidade,chave,motivo from importacao_pendencias_sc where origem=$1 and ($2='' or chave ilike '%'||$2||'%' or motivo ilike '%'||$2||'%') order by id limit 100 offset $3`,[origem,query,offset])).rows);
  } else {
    const colecao=String(req.query.colecao||'').slice(0,100);
    res.json((await db.query(`select colecao,chave,dados from importacao_registros_sc where origem=$1 and ($2='' or colecao=$2) and ($3='' or chave ilike '%'||$3||'%' or dados::text ilike '%'||$3||'%') order by colecao,chave limit 50 offset $4`,[origem,colecao,query,offset])).rows);
  }
});
