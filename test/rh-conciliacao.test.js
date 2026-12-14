import {test} from 'node:test';
import assert from 'node:assert/strict';
import {candidatosImportacaoRh,descreverConflitoRh} from '../src/lib/rh-conciliacao.js';
const pessoa={matricula:'001',email:'pessoa@exemplo.test',nome:'Pessoa Teste'};
test('Conflito informa qual identificador corresponde a cada cadastro sem escolher nem revelar CPF',()=>{
  const candidatos=candidatosImportacaoRh([
    {id:7,nome:'Pessoa Teste',email:pessoa.email,matricula:'',cpf:'',ativo:true},
    {id:9,nome:'Outro Nome',email:'outra@exemplo.test',matricula:'001',cpf:'',ativo:true},
  ],pessoa,'529.982.247-25');
  assert.deepEqual(candidatos.map(u=>[u.id,u.correspondencias]),[[7,['email']],[9,['matricula']]]);
  const mensagem=descreverConflitoRh('001',candidatos);
  assert.match(mensagem,/ID 7/);assert.match(mensagem,/ID 9/);assert.doesNotMatch(mensagem,/529\.982/);
});
test('Vários identificadores da mesma conta não criam conflito; nome só serve como alternativa',()=>{
  const existentes=[{id:1,...pessoa,cpf:'529.982.247-25'}, {id:2,nome:pessoa.nome,email:'homonimo@exemplo.test',cpf:''}];
  const candidatos=candidatosImportacaoRh(existentes,pessoa,'529.982.247-25');
  assert.equal(candidatos.length,1);assert.deepEqual(candidatos[0].correspondencias,['email','matricula','CPF']);
  assert.deepEqual(candidatosImportacaoRh(existentes,{nome:'Outro',email:'cpf@exemplo.test',matricula:'999'},'52998224725').map(u=>u.id),[1]);
  assert.equal(candidatosImportacaoRh(existentes,{...pessoa,email:'nova@exemplo.test',matricula:'099'},'').length,2);
  assert.equal(candidatosImportacaoRh(existentes,{nome:'Ausente',email:'sem@exemplo.test',matricula:'999'},'').length,0);
});
