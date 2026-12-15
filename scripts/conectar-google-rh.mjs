// Autorização local. Tokens ficam em arquivo privado; nunca são impressos no terminal.
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
const origem=process.argv[2];
if(!origem)throw Error('Informe o arquivo JSON do cliente OAuth Desktop criado no Google Cloud.');
const bruto=JSON.parse(await fs.readFile(origem,'utf8')),c=bruto.installed;
if(!c?.client_id?.endsWith('.apps.googleusercontent.com')||!c.client_secret)throw Error('Use o JSON de um cliente OAuth do tipo Aplicativo para computador.');
const pasta=path.resolve('deploy/google-rh'),destino=path.join(pasta,'credencial.json');
await fs.mkdir(pasta,{recursive:true});
try{await fs.access(destino);if(!process.argv.includes('--substituir'))throw Error('Já existe uma conexão privada. Use --substituir somente se quiser reconectar a conta.');}catch(e){if(e.code!=='ENOENT')throw e;}
const state=crypto.randomBytes(32).toString('base64url'),verifier=crypto.randomBytes(48).toString('base64url'),challenge=crypto.createHash('sha256').update(verifier).digest('base64url');
let concluir,falhar;const pronto=new Promise((r,j)=>{concluir=r;falhar=j;});
const servidor=http.createServer(async(req,res)=>{
  const u=new URL(req.url,'http://127.0.0.1');
  if(u.pathname!=='/callback'||u.searchParams.get('state')!==state){res.writeHead(400);res.end('Solicitacao invalida.');return;}
  if(u.searchParams.get('error')||!u.searchParams.get('code')){res.end('Autorizacao cancelada. Volte ao terminal.');falhar(Error('A autorização do Google não foi concluída.'));return;}
  try{
    const redirect=`http://127.0.0.1:${servidor.address().port}/callback`;
    const r=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:c.client_id,client_secret:c.client_secret,code:u.searchParams.get('code'),code_verifier:verifier,grant_type:'authorization_code',redirect_uri:redirect}),signal:AbortSignal.timeout(30000)});
    const token=await r.json();if(!r.ok||!token.refresh_token)throw Error('O Google não confirmou a autorização permanente. Revogue a autorização anterior e tente conectar novamente.');
    await fs.writeFile(destino,JSON.stringify({type:'authorized_user',client_id:c.client_id,client_secret:c.client_secret,refresh_token:token.refresh_token}),{mode:0o600});
    res.setHeader('Content-Type','text/plain; charset=utf-8');res.end('Conta conectada para o RH. Você pode fechar esta aba e voltar ao terminal.');concluir();
  }catch(e){res.end('Nao foi possivel concluir. Volte ao terminal.');falhar(Error(e.message.startsWith('O Google')?e.message:'Não foi possível concluir a conexão. Nenhum token foi exibido.'));}
});
await new Promise(r=>servidor.listen(0,'127.0.0.1',r));
const url=new URL('https://accounts.google.com/o/oauth2/v2/auth');
for(const[k,v]of Object.entries({client_id:c.client_id,redirect_uri:`http://127.0.0.1:${servidor.address().port}/callback`,response_type:'code',scope:'https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/spreadsheets',access_type:'offline',prompt:'consent',state,code_challenge:challenge,code_challenge_method:'S256'}))url.searchParams.set(k,v);
console.log('Abra este link no navegador e entre na conta que pode editar a planilha e as pastas dos funcionários:\n'+url.toString());
try{await pronto;console.log('Conexão autorizada. Arquivo privado salvo em deploy/google-rh/credencial.json.');}
finally{servidor.close();}
