import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
const bash=process.platform==='win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash';
const shellPath=p=>process.platform==='win32' ? '/'+p[0].toLowerCase()+p.slice(2).replaceAll('\\','/') : p;
const git=(cwd,...args)=>execFileSync('git',['-c','user.name=Teste','-c','user.email=teste@exemplo.test',...args],{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
function escrever(base,nome,conteudo){const destino=path.join(base,nome);fs.mkdirSync(path.dirname(destino),{recursive:true});fs.writeFileSync(destino,conteudo);return destino;}
function prepararRepo(repo){
  fs.mkdirSync(repo,{recursive:true});git(repo,'init','-b','main');
  for(const [nome,texto] of Object.entries({'.gitignore':'data/\ndeploy/.env.producao\n','src/versao.txt':'anterior','public/base.js':'base','scripts/base.js':'base','package.json':'{}','package-lock.json':'{}','deploy/Dockerfile':'FROM node:22-alpine','deploy/docker-compose.yml':'name: compras\nservices: {}','compose.yaml':'name: compras\n'}))escrever(repo,nome,texto);
  git(repo,'add','.');git(repo,'commit','-m','base');
}
test('Publicação por pacote mantém o checkout intacto e constrói pelo contexto isolado',()=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'compras-pacote-')),repo=path.join(home,'apps/compras'),bundle=path.join(home,'pacote'),bin=path.join(home,'bin');
  prepararRepo(repo);escrever(repo,'deploy/.env.producao','SENHA_FICTICIA=preservada\n');
  const arquivos={'codigo/src/versao.txt':'novo','codigo/package.json':'{}','codigo/package-lock.json':'{}','codigo/deploy/Dockerfile':'FROM node:22-alpine'};
  for(const [nome,conteudo] of Object.entries(arquivos))escrever(bundle,nome,conteudo);
  escrever(bundle,'SHA256SUMS',Object.entries(arquivos).map(([n,c])=>`${createHash('sha256').update(c).digest('hex')}  ${n}`).join('\n')+'\n');
  const docker=escrever(bin,'docker',`#!/bin/sh\nprintf '%s\\n' "$*" >> "$MOCK_DOCKER_LOG"\ncase "$*" in *'ps --status running --services'*) echo app ;; *'exec -T db pg_dump'*) echo backup-ficticio ;; esac\nexit 0\n`);
  fs.chmodSync(docker,0o755);
  const log=path.join(home,'docker.log'),backups=path.join(home,'backups/compras');fs.mkdirSync(backups,{recursive:true});
  execFileSync(bash,[shellPath(path.resolve('deploy/importacao/aplicar-rh.sh')),shellPath(bundle),'somente-codigo'],{
    env:{...process.env,RH_REPO:shellPath(repo),RH_BACKUPS:shellPath(backups),PATH:`${shellPath(bin)}:/mingw64/bin:/usr/bin:/bin`,MOCK_DOCKER_LOG:shellPath(log)},stdio:['ignore','pipe','pipe'],
  });
  assert.equal(fs.readFileSync(path.join(repo,'src/versao.txt'),'utf8'),'anterior');
  assert.equal(fs.readFileSync(path.join(repo,'deploy/.env.producao'),'utf8'),'SENHA_FICTICIA=preservada\n');
  assert.equal(git(repo,'status','--porcelain'),'');
  const comandos=fs.readFileSync(log,'utf8');assert.match(comandos,/compose-pacote.yml.*build app/);assert.match(comandos,/node src\/db\/migrate.js/);assert.doesNotMatch(comandos,/importar-pacote-rh/);
  assert.ok(fs.readFileSync(path.join(bundle,'compose-pacote.yml'),'utf8').includes(shellPath(bundle)+'/codigo'));
});
test('Recuperação com stash dos caminhos de código permite pull e preserva configurações e dados',()=>{
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'compras-git-')),repo=path.join(base,'servidor'),remote=path.join(base,'remote.git'),origem=path.join(base,'origem');
  prepararRepo(repo);fs.mkdirSync(remote);git(remote,'init','--bare');git(repo,'remote','add','origin',remote);git(repo,'push','--set-upstream','origin','main');
  git(base,'clone','--branch','main',remote,origem);
  escrever(origem,'src/versao.txt','oficial novo');escrever(origem,'public/novo-modulo.js','oficial');git(origem,'add','.');git(origem,'commit','-m','atualizar');git(origem,'push');
  escrever(repo,'src/versao.txt','copia do pacote');escrever(repo,'public/novo-modulo.js','copia nao rastreada');
  escrever(repo,'deploy/.env.producao','configuracao preservada');escrever(repo,'data/carga.json','dados privados ficticios');
  git(repo,'stash','push','--include-untracked','-m','codigo antes da atualizacao','--','package.json','package-lock.json','src','public','scripts','deploy/Dockerfile');
  git(repo,'pull','--ff-only');
  assert.equal(fs.readFileSync(path.join(repo,'src/versao.txt'),'utf8'),'oficial novo');assert.equal(fs.readFileSync(path.join(repo,'public/novo-modulo.js'),'utf8'),'oficial');
  assert.equal(fs.readFileSync(path.join(repo,'deploy/.env.producao'),'utf8'),'configuracao preservada');assert.equal(fs.readFileSync(path.join(repo,'data/carga.json'),'utf8'),'dados privados ficticios');
  assert.equal(git(repo,'show','stash@{0}:src/versao.txt'),'copia do pacote');assert.equal(git(repo,'show','stash@{0}^3:public/novo-modulo.js'),'copia nao rastreada');
  assert.equal(git(repo,'status','--porcelain'),'');assert.ok(fs.existsSync(path.join(repo,'compose.yaml')));
});
