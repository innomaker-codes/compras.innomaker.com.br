// Código atual e carga privada do RH, sem .env, credenciais, anexos ou dados de teste.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const pasta=path.resolve('data/importacao-rh');
fs.mkdirSync(pasta,{recursive:true});
const somenteCodigo=process.argv.includes('--somente-codigo');
const etapa=fs.mkdtempSync(path.join(pasta,'implantacao-'));
const codigo=path.join(etapa,'codigo');fs.mkdirSync(codigo);
for(const nome of ['src','public','scripts','package.json','package-lock.json','deploy/Dockerfile']) {
  const destino=path.join(codigo,nome);fs.mkdirSync(path.dirname(destino),{recursive:true});fs.cpSync(nome,destino,{recursive:true});
}
if(!somenteCodigo)for(const nome of ['pacote-rh.json','verificar-servidor.mjs'])fs.copyFileSync(path.join(pasta,nome),path.join(etapa,nome));
fs.writeFileSync(path.join(etapa,'aplicar-rh.sh'),fs.readFileSync('deploy/importacao/aplicar-rh.sh','utf8').replaceAll('\r\n','\n'));
const manifesto=[];
const sha=arquivo=>createHash('sha256').update(fs.readFileSync(arquivo)).digest('hex');
function visitar(dir){for(const entrada of fs.readdirSync(dir,{withFileTypes:true})){
  const arquivo=path.join(dir,entrada.name);
  if(entrada.isSymbolicLink())throw Error('Link simbólico inesperado no pacote.');
  if(entrada.isDirectory())visitar(arquivo);
  else if(entrada.isFile())manifesto.push(`${sha(arquivo)}  ${path.relative(etapa,arquivo).replaceAll('\\','/')}`);
}}
visitar(etapa);fs.writeFileSync(path.join(etapa,'SHA256SUMS'),manifesto.join('\n')+'\n');
const temporario=path.join(etapa,'implantacao-rh.tar.gz'),destino=path.join(pasta,'implantacao-rh.tar.gz');
execFileSync('tar',['-czf',temporario,'-C',etapa,'codigo',...(!somenteCodigo ? ['pacote-rh.json','verificar-servidor.mjs'] : []),'aplicar-rh.sh','SHA256SUMS']);
fs.renameSync(temporario,destino);
console.log(JSON.stringify({pacote:destino,somente_codigo:somenteCodigo,bytes:fs.statSync(destino).size,arquivos:manifesto.length,sha256:sha(destino)}));
