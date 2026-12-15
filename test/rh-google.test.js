import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {clienteGoogleRh,CADASTRO_RH_GOOGLE} from '../src/lib/rh-google-cliente.js';
import {importarPastasRh} from '../src/db/importar-rh-pastas.js';
process.env.DB_DRIVER='pglite';process.env.PGLITE_DIR='memory://';process.env.ANEXOS_DIR='./data/anexos-teste-google';
const {obterBanco}=await import('../src/db/index.js'),{migrar}=await import('../src/db/migrate.js'),{processarGoogleRh}=await import('../src/lib/rh-google.js');
const credencial={client_id:'teste.apps.googleusercontent.com',client_secret:'segredo-ficticio',refresh_token:'token-ficticio'};
const nome='Pessoa Google',email='pessoa-google@teste.test',pasta='https://drive.google.com/drive/folders/pasta-exemplo';
const pdf=Buffer.from('%PDF-1.4\nfixture de teste'),md5=crypto.createHash('md5').update(pdf).digest('hex');
function googleFalso(){
  const mem={rows:[],append:0,uploads:0,arquivo:null,falharDepoisAppend:false},header=Array(64).fill('vazio');header[0]='Matricula';header[2]='Situação';header[3]='Nome Completo';header[16]='E-mail';header[47]='DRIVE';
  const resposta=(b,s=200)=>new Response(JSON.stringify(b),{status:s,headers:{'Content-Type':'application/json'}});
  const buscar=async(url,op={})=>{
    const u=new URL(url),p=decodeURIComponent(u.pathname);
    if(u.hostname==='oauth2.googleapis.com')return resposta({access_token:'acesso-ficticio',expires_in:3600});
    if(u.hostname==='sheets.googleapis.com'){
      if(p.endsWith(CADASTRO_RH_GOOGLE.id))return resposta({sheets:[{properties:{sheetId:CADASTRO_RH_GOOGLE.gid,title:'Registros',gridProperties:{rowCount:30}}}]});
      if(p.endsWith('values:batchGet'))return resposta({valueRanges:[0,3,16].map(i=>({values:mem.rows.map(r=>[r[i]])}))});
      if(p.endsWith(':append')){assert.equal(u.searchParams.get('valueInputOption'),'RAW');const row=JSON.parse(op.body).values[0];mem.rows.push(row);mem.append++;if(mem.falharDepoisAppend){mem.falharDepoisAppend=false;throw Error('Resposta perdida depois da gravação');}return resposta({updates:{updatedRange:`Registros!A${mem.rows.length+1}:BL${mem.rows.length+1}`}});}
      if(p.includes('A1:BQ1'))return resposta({values:[header]});
      return resposta({values:[mem.rows.at(-1)]});
    }
    if(p.endsWith('/generateIds'))return resposta({ids:['arquivo-exemplo']});
    if(p.endsWith('/pasta-exemplo'))return resposta({id:'pasta-exemplo',mimeType:'application/vnd.google-apps.folder',capabilities:{canAddChildren:true}});
    if(p==='/upload/drive/v3/files'){
      const meta=JSON.parse(Buffer.from(op.body).toString('utf8').match(/\r\n\r\n(.*?)\r\n--/s)[1]);
      mem.arquivo={...meta,md5Checksum:md5,webViewLink:'https://drive.google.com/file/d/arquivo-exemplo/view'};mem.uploads++;return resposta({id:meta.id});
    }
    if(p.endsWith('/arquivo-exemplo'))return mem.arquivo?resposta(mem.arquivo):resposta({},404);
    throw Error(`Rota simulada ausente: ${p}`);
  };
  return {mem,cliente:clienteGoogleRh(credencial,{buscar})};
}
test('Cadastro confirma a nova linha e reconhece gravação com resposta perdida sem duplicar',async()=>{
  const {mem,cliente}=googleFalso(),f={nome,email,matricula:'088',pasta_url:pasta,dados:{}};
  mem.falharDepoisAppend=true;await assert.rejects(cliente.anexarFuncionario(f),/pendente|Google/);
  assert.equal(mem.append,1);const r=await cliente.anexarFuncionario(f);assert.equal(r.existente,true);assert.equal(mem.append,1);
  await assert.rejects(cliente.anexarFuncionario({...f,email:'outro@teste.test',nome:'Outra Pessoa'}),/outro cadastro/);
});
test('PDF usa identificador persistente, confere pasta/conteúdo e não repete upload',async()=>{
  const{mem,cliente}=googleFalso(),id=await cliente.gerarId();
  const p={id,pasta,nome:'Plano 2026 _ Pessoa Google.pdf',conteudo:pdf,documentoId:5};
  const r=await cliente.enviarPlano(p);assert.equal(r.id,id);assert.equal(mem.arquivo.name,p.nome);assert.equal(mem.uploads,1);
  await cliente.enviarPlano(p);assert.equal(mem.uploads,1);
  await assert.rejects(cliente.enviarPlano({...p,conteudo:Buffer.from('%PDF-alterado')}),/não corresponde/);
});
test('Carga de pastas confere identidade antes de gravar; fila persiste confirmação do plano',async()=>{
  await migrar({silencioso:true});const db=await obterBanco();
  const uid=(await db.query('insert into usuarios(nome,email) values($1,$2) returning id',[nome,email])).rows[0].id;
  await db.query("insert into rh_funcionarios(usuario_id,matricula) values($1,'088')",[uid]);
  const pacote={versao:1,pastas:[{matricula:'088',nome,email,pasta_url:pasta}]};
  await assert.rejects(importarPastasRh(db,{...pacote,pastas:[pacote.pastas[0],{matricula:'999',nome,email,pasta_url:pasta}]},{aplicar:true}),/vínculo/);
  assert.equal((await db.query('select pasta_url from rh_funcionarios where usuario_id=$1',[uid])).rows[0].pasta_url,'');
  assert.equal((await importarPastasRh(db,pacote,{aplicar:true})).pastas_conferidas,1);
  fs.mkdirSync(process.env.ANEXOS_DIR,{recursive:true});fs.writeFileSync(`${process.env.ANEXOS_DIR}/plano.pdf`,pdf);
  const doc=(await db.query("insert into documentos(tipo,nome,mime,tamanho,caminho,sha256,enviado_por) values('OUTRO','Plano 2026 _ Pessoa Google.pdf','application/pdf',$1,'plano.pdf',$2,$3) returning id",[pdf.length,crypto.createHash('sha256').update(pdf).digest('hex'),uid])).rows[0];
  await db.query("insert into rh_google_fila(tipo,usuario_id,documento_id,chave) values('PLANO_ESTUDO',$1,$2,'teste-plano')",[uid,doc.id]);
  const {cliente,mem}=googleFalso(),r=await processarGoogleRh(db,{cliente});assert.equal(r.enviados,2);assert.equal(mem.uploads,1);
  assert.equal((await db.query('select estado from rh_google_fila')).rows[0].estado,'ENVIADO');
  assert.ok((await db.query('select drive_url from documentos where id=$1',[doc.id])).rows[0].drive_url);
});
after(async()=>{await(await obterBanco()).fechar();});
