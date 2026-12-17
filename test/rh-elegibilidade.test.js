import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {avaliarSolicitacaoRh} from '../src/lib/rh-pedido-elegibilidade.js';

process.env.AUTH_MODE='dev';process.env.DB_DRIVER='pglite';process.env.PGLITE_DIR='memory://';
process.env.ADMIN_EMAILS='rebecacarvalho.innomaker@gmail.com';process.env.ROTINAS='off';delete process.env.PONTO_URL;
const {criarServidor}=await import('../src/server.js');
const {semear}=await import('../src/db/seed.js');
const {obterBanco}=await import('../src/db/index.js');
const {hojeISO}=await import('../src/lib/http.js');
const F='solicitante.teste@innomaker.test',R='estoque.teste@innomaker.test',A='rebecacarvalho.innomaker@gmail.com';
let db,servidor,base,uid;
const ano=Number(hojeISO().slice(0,4));
const inicioFerias=`${ano}-07-01`,fimFerias=`${ano}-07-15`,dia=n=>`${ano+2}-06-${String(n).padStart(2,'0')}`;
const blocos=['08:00','08:30','09:00','09:30','10:00','10:30','11:00','11:30'];
const pedido=extra=>({formato:'DETALHADO',tipo:'FOLGA',motivo:'Teste de elegibilidade',...extra});
async function chamar(email,metodo,url,dados){
  const r=await fetch(base+url,{method:metodo,headers:{Cookie:`dev_email=${email}`,Accept:'application/json','Content-Type':'application/json','X-Request-Id':crypto.randomUUID()},body:metodo==='GET'?undefined:JSON.stringify(dados||{})});
  return {status:r.status,corpo:await r.json()};
}
const ok=(r,status=200)=>{assert.equal(r.status,status,JSON.stringify(r.corpo));return r.corpo;};
const conferir=async dados=>ok(await chamar(F,'POST','/api/rh/pedidos/conferir',dados));
before(async()=>{
  await semear();db=await obterBanco();
  await db.query("update usuarios set grupos=array_append(grupos, 'Grupo_RH') where email=$1",[R]);
  ({server:servidor}=await criarServidor());await new Promise(r=>servidor.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${servidor.address().port}`;
  uid=ok(await chamar(F,'GET','/api/me')).usuario.id;
  await chamar(F,'GET','/api/rh/eu');
  await db.query("update rh_funcionarios set banco_inicio=current_date,credito_inicial_min=360,efetivacao=$2,centro_id=null,gestor_id=null,diretor_id=null where usuario_id=$1",[uid,`${ano-1}-01-01`]);
  await db.query('delete from rh_jornadas where usuario_id=$1',[uid]);
  await db.query("insert into rh_jornadas(usuario_id,inicio,dias_semana,entrada,saida) values($1,'2020-01-01','{0,1,2,3,4,5,6}','08:00','12:00')",[uid]);
});
after(async()=>{if(servidor)await new Promise(r=>servidor.close(r));});

test('Direito de férias distingue hoje do início escolhido, efetivação ausente e próximo aniversário',()=>{
  const dados={funcionario:{usuario_ativo:true,efetivacao:'2025-12-15'},hoje:'2026-12-14',saldo:0,pendente:0,tipo:'FERIAS',inicio:'2026-12-15',fim:'2026-12-29'};
  const r=avaliarSolicitacaoRh(dados);
  assert.equal(r.ferias.pode_hoje,false);assert.equal(r.ferias.disponiveis,0);assert.equal(r.ferias.proxima_liberacao,'2026-12-15');
  assert.equal(r.ferias.disponiveis_na_data,1);assert.equal(r.pode_solicitar,true,'ponto disponível no início escolhido');
  const semData=avaliarSolicitacaoRh({...dados,funcionario:{efetivacao:null}});assert.equal(semData.pode_solicitar,false);assert.match(semData.motivos.join(' '),/efetivação/);assert.equal(semData.ferias.proxima_liberacao,null);
  const bissexto=avaliarSolicitacaoRh({...dados,funcionario:{efetivacao:'2024-02-29'},hoje:'2026-02-28',tipo:null});assert.equal(bissexto.ferias.proxima_liberacao,'2026-03-01');
  const inativo=avaliarSolicitacaoRh({...dados,funcionario:{efetivacao:'2020-01-01',desligamento:'2026-01-01'}});assert.equal(inativo.pode_solicitar,false);assert.equal(inativo.ferias.pode_hoje,false);assert.match(inativo.motivos.join(' '),/desligado/);
});

test('Consulta é pessoal, não cria pedidos nem operações e informa saldo e pontos reais',async()=>{
  const contagem=async()=>(await db.query('select (select count(*)::int from rh_pedidos) as pedidos,(select count(*)::int from operacoes) as operacoes,(select count(*)::int from rh_creditos) as creditos,(select count(*)::int from documentos) as documentos')).rows[0];
  const antes=await contagem(),r=await conferir({saldo:99999,hoje:'2099-01-01'});
  assert.equal(r.referencia,hojeISO());assert.equal(r.ferias.adquiridos,1);assert.equal(r.ferias.disponiveis,1);assert.equal(r.ferias.dias_disponiveis,15);assert.equal(r.ferias.pode_hoje,true);
  assert.equal(r.folga.livre_minutos,360);assert.equal(r.folga.reservado_minutos,0);assert.equal(r.folga.maximo_solicitavel_minutos,360);
  assert.equal(r.pode_solicitar,null);assert.deepEqual(await contagem(),antes);
  for(const email of [R,A])assert.equal((await chamar(email,'POST','/api/rh/pedidos/conferir',{usuario_id:uid,tipo:'FERIAS',inicio:inicioFerias,fim:fimFerias})).status,403);
  assert.ok(!JSON.stringify(r).includes('salario'));assert.ok(!JSON.stringify(r).includes('cpf'));
});

test('Folga compara todo o selecionado com saldo livre, reservas, jornada e horários já pedidos',async()=>{
  const primeira=pedido({periodos:[{data:dia(3),blocos:blocos.slice(0,4)}]});
  let r=await conferir(primeira);assert.equal(r.pode_solicitar,true);assert.equal(r.folga.solicitado_minutos,120);assert.equal(r.folga.restante_minutos,240);
  const p=ok(await chamar(F,'POST','/api/rh/pedidos',primeira),201);
  r=await conferir(primeira);assert.equal(r.pode_solicitar,false);assert.match(r.motivos.join(' '),/Já existe uma solicitação/);
  const excesso=pedido({periodos:[{data:dia(4),blocos},{data:dia(5),blocos:blocos.slice(0,2)}],horas:0,saldo:999999});
  r=await conferir(excesso);assert.equal(r.folga.reservado_minutos,120);assert.equal(r.folga.livre_minutos,240);assert.equal(r.folga.solicitado_minutos,300);assert.equal(r.folga.faltam_minutos,60);assert.equal(r.pode_solicitar,false);assert.match(r.motivos.join(' '),/Saldo insuficiente/);
  assert.equal((await chamar(F,'POST','/api/rh/pedidos',excesso)).status,400,'mesma regra no envio');
  const exata=pedido({periodos:[{data:dia(4),blocos}]});r=await conferir(exata);assert.equal(r.pode_solicitar,true);assert.equal(r.folga.restante_minutos,0);
  const p2=ok(await chamar(F,'POST','/api/rh/pedidos',exata),201);
  r=await conferir(pedido({periodos:[{data:dia(6),blocos:['08:00']}]}));assert.equal(r.folga.pode,false);assert.equal(r.folga.maximo_solicitavel_minutos,0);assert.equal(r.pode_solicitar,false);
  for(const p0 of [p,p2])ok(await chamar(F,'POST',`/api/rh/pedidos/${p0.id}/cancelar`,{}));
  const fora=pedido({periodos:[{data:dia(7),blocos:['12:00']}]});r=await conferir(fora);assert.equal(r.folga.livre_minutos,360);assert.equal(r.pode_solicitar,false);assert.match(r.motivos.join(' '),/jornada de trabalho/);assert.equal((await chamar(F,'POST','/api/rh/pedidos',fora)).status,400);
  const diaria=pedido({periodos:[{data:dia(8),blocos:[...blocos,'12:00']}]});r=await conferir(diaria);assert.equal(r.pode_solicitar,false);assert.match(r.motivos.join(' '),/excedem a jornada/);
});

test('Pedidos de férias reservam o ponto, recusas e cancelamentos liberam e datas inválidas explicam o bloqueio',async()=>{
  const dados=pedido({tipo:'FERIAS',inicio:inicioFerias,fim:fimFerias});
  assert.equal((await conferir(dados)).pode_solicitar,true);
  const p=ok(await chamar(F,'POST','/api/rh/pedidos',dados),201);
  let r=await conferir(dados);assert.equal(r.ferias.usados,0);assert.equal(r.ferias.reservados,1);assert.equal(r.ferias.disponiveis,0);assert.equal(r.pode_solicitar,false);assert.match(r.motivos.join(' '),/ponto de férias disponível/);assert.match(r.motivos.join(' '),/Já existe pedido de férias/);
  ok(await chamar(R,'POST',`/api/rh/pedidos/${p.id}/decidir`,{versao:1,aprovar:false,motivo:'Outra data necessária'}));
  assert.equal((await conferir(dados)).pode_solicitar,true);
  const p2=ok(await chamar(F,'POST','/api/rh/pedidos',dados),201);ok(await chamar(F,'POST',`/api/rh/pedidos/${p2.id}/cancelar`,{}));
  assert.equal((await conferir(dados)).ferias.disponiveis,1);
  const curto=await conferir({...dados,fim:`${ano}-07-05`});assert.equal(curto.pode_solicitar,false);assert.match(curto.motivos.join(' '),/15 dias/);
  const virada=await conferir({...dados,inicio:`${ano}-12-25`,fim:`${ano+1}-01-08`});assert.equal(virada.pode_solicitar,false);assert.match(virada.motivos.join(' '),/31\/12/);
  await db.query('update rh_funcionarios set efetivacao=null where usuario_id=$1',[uid]);r=await conferir(dados);assert.equal(r.pode_solicitar,false);assert.match(r.motivos.join(' '),/efetivação/);
  await db.query('update rh_funcionarios set efetivacao=$2 where usuario_id=$1',[uid,`${ano-1}-01-01`]);
});

test('Envio reconfere o saldo após a prévia e atestado não usa o saldo da folga',async()=>{
  const dados=pedido({periodos:[{data:dia(9),blocos:blocos.slice(0,4)}]});
  assert.equal((await conferir(dados)).pode_solicitar,true);
  await db.query('update rh_funcionarios set credito_inicial_min=-60 where usuario_id=$1',[uid]);
  assert.equal((await chamar(F,'POST','/api/rh/pedidos',dados)).status,400,'não aceita uma prévia antiga depois da mudança de saldo');
  await db.query("update rh_funcionarios set vinculo='ESTAGIO' where usuario_id=$1",[uid]);
  const prova=await conferir({...dados,tipo:'PROVA',periodos:[{data:dia(10),blocos}]});
  assert.equal(prova.pode_solicitar,false);assert.match(prova.motivos.join(' '),/limite de 3h/);
  const r=await conferir({...dados,tipo:'ATESTADO'});assert.equal(r.folga.pode,false);assert.equal(r.pode_solicitar,true,'atestado não exige saldo do banco');
  ok(await chamar(F,'POST','/api/rh/pedidos',{...dados,tipo:'ATESTADO',comprovante_url:'https://example.com/comprovante'}),201);
});

test('Mensagens mostram Sim/Não, horas faltantes e pontos na data escolhida; falha de consulta nunca indica liberação',async()=>{
  globalThis.document={addEventListener(){}};
  const {resumoDireitosRh,parecerSolicitacaoRh}=await import('../public/js/telas/solicitacao-rh-limites.js');
  const consulta=await conferir(pedido({periodos:[{data:dia(12),blocos:['08:00']}]}));
  const resumo=resumoDireitosRh(consulta).toString(),parecer=parecerSolicitacaoRh(consulta).toString();
  assert.match(resumo,/Pode pedir férias hoje\? Sim/);assert.match(resumo,/Pode pedir folga do banco\? Não/);assert.match(resumo,/Saldo livre: −1h 00m/);
  assert.match(parecer,/Pode pedir todas estas horas de folga\? Não/);assert.match(parecer,/Faltam 1h 30m/);
  const ferias=await conferir(pedido({tipo:'FERIAS',inicio:inicioFerias,fim:fimFerias}));
  assert.match(parecerSolicitacaoRh(ferias).toString(),/Pode pedir férias nestas datas\? Sim/);
  assert.match(parecerSolicitacaoRh(ferias).toString(),/ainda depende das aprovações/);
  assert.doesNotMatch(parecerSolicitacaoRh(ferias,{consultando:true}).toString(),/nestas datas\? Sim/);
  const falha=parecerSolicitacaoRh(ferias,{erro:'Sem conexão'}).toString();assert.match(falha,/Não foi possível confirmar/);assert.match(falha,/Consultar novamente/);assert.doesNotMatch(falha,/nestas datas\? Sim/);
});

test('Resposta perdida depois de gravar não bloqueia a confirmação do próprio pedido nem duplica a reserva',async()=>{
  globalThis.document={addEventListener(){}};
  const {registrarPedido}=await import('../public/js/telas/solicitacao-rh-dialogo.js');
  const dados=pedido({tipo:'FERIAS',inicio:inicioFerias,fim:fimFerias});
  const tentativa={opId:crypto.randomUUID(),dados,assinatura:JSON.stringify(dados)},estado={};
  const fetchOriginal=globalThis.fetch;let perder=true;
  try{
    globalThis.fetch=async(url,init={})=>{
      const r=await fetchOriginal(new URL(url,base),{...init,headers:{...init.headers,Cookie:`dev_email=${F}`}});
      if(perder&&url==='/api/rh/pedidos'&&r.status===201){perder=false;await r.arrayBuffer();throw new TypeError('Resposta perdida após a gravação');}
      return r;
    };
    await assert.rejects(registrarPedido(tentativa,estado),e=>e.rede===true);
    assert.equal(estado.envioIncerto,tentativa);
    const previa=await conferir(dados);assert.equal(previa.pode_solicitar,false,'a reserva do primeiro envio já existe');
    const confirmado=await registrarPedido(estado.envioIncerto,estado);
    assert.ok(confirmado.id);assert.equal(estado.envioIncerto,null);
    assert.equal((await db.query("select count(*)::int as n from rh_pedidos where usuario_id=$1 and tipo='FERIAS' and estado like 'PENDENTE%'",[uid])).rows[0].n,1);
  }finally{globalThis.fetch=fetchOriginal;}
});
