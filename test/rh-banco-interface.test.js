import {test} from 'node:test';
import assert from 'node:assert/strict';
import {marcarAlteracoesBanco} from '../src/lib/rh-banco-alteracoes.js';
globalThis.document={addEventListener(){}};
const {tabelaDiasBanco,observacaoBanco,duracaoBanco}=await import('../public/js/telas/rh-banco-tabela.js');
const dia={data:'2026-12-14',previsto:240,trabalhado:120,abono:0,saldo:-120,eventos:[],pedidos:[],marcacoes:[{id:42,hora:'08:00',tipo:'ENTRADA',nota:'Totem <script>alert(1)</script>',manual:false}]};

test('amarelo persiste no histórico aplicado, cobre exclusão e datas de origem/destino, e ignora pendências',()=>{
  const dias=['2026-12-14','2026-12-15','2026-12-16','2026-12-17'].map(data=>({...dia,data,marcacoes:[]}));
  dias[0].marcacoes=[{...dia.marcacoes[0]}];
  marcarAlteracoesBanco(dias,[{estado:'APLICADO',itens:[{acao:'ALTERAR',batida_id:42,data:'2026-12-15',antes:{data:'2026-12-14'}}]},{estado:'APLICADO',acao:'EXCLUIR',batida_id:77,data:'2026-12-16'},{estado:'PENDENTE',data:'2026-12-17'}]);
  assert.deepEqual(dias.map(d=>d.alterado),[true,true,true,false]);assert.equal(dias[0].marcacoes[0].alterada,true);
  const html=tabelaDiasBanco(dias,{hoje:'2026-12-18'}).toString();
  assert.match(html,/bank-day-row bank-row-alterada/);assert.match(html,/Alteração de ponto registrada/);
  assert.match(html,/data-dia-banco="2026-12-17"><tr class="bank-day-row">/);
});
test('Cada data controla suas próprias batidas; ações dependem do perfil e notas são escapadas',()=>{
  const html=tabelaDiasBanco([dia,{...dia,data:'2026-12-15',marcacoes:[]}],{hoje:'2026-12-15',abertos:new Set(['2026-12-14']),pede:true}).toString();
  assert.match(html,/aria-expanded="true" aria-controls="batidas-2026-12-14"/);
  assert.match(html,/aria-expanded="false" aria-controls="batidas-2026-12-15"/);
  assert.match(html,/id="batidas-2026-12-15" hidden/);
  assert.doesNotMatch(html,/id="batidas-2026-12-14" hidden/);
  assert.match(html,/Nenhuma batida neste dia/);
  assert.match(html,/data-id="2026-12-14\|ALTERAR:42"/);
  assert.match(html,/Totem &lt;script&gt;/);assert.doesNotMatch(html,/<script>/);
  const consulta=tabelaDiasBanco([dia],{hoje:'2026-12-15',pede:false}).toString();
  assert.doesNotMatch(consulta,/data-acao="pedirAjuste"/);
  assert.match(consulta,/2h 00m/);
});
test('Resumo não confunde jornada em aberto com zero e total considera só dias apurados',()=>{
  const aberto={...dia,saldo:null,marcacoes:[]};
  assert.match(observacaoBanco(aberto,'2026-12-14'),/em andamento/);
  assert.equal(duracaoBanco(null),'—');assert.equal(duracaoBanco(0),'0h 00m');assert.equal(duracaoBanco(-135),'−2h 15m');
  const html=tabelaDiasBanco([dia,{...aberto,data:'2026-12-15'}],{hoje:'2026-12-15'}).toString();
  assert.match(html,/<td>−2h 00m<\/td>/);assert.match(html,/2 dia\(s\) exibido\(s\)/);
});

test('Período fechado mostra a diferença com a observação e fica fora do total; zero aparece; pendentes informam o motivo',()=>{
  const fechado={...dia,data:'2026-12-15',conta:false,fechado:true,saldo:null,diferenca_dia:-60};
  const contado={...dia,data:'2026-12-16',conta:true,saldo:-120,diferenca_dia:-120};
  const zero={...dia,data:'2026-12-17',conta:true,saldo:0,diferenca_dia:0};
  const aberto={...dia,data:'2026-12-18',saldo:null,diferenca_dia:null};
  const pendente={...dia,data:'2026-12-19',saldo:null,diferenca_dia:null,apuracao_pendente:true};
  const html=tabelaDiasBanco([fechado,contado,zero,aberto,pendente],{hoje:'2026-12-18'}).toString();
  assert.match(html,/<td class="neg">−1h 00m<\/td>/,'diferença do dia fechado aparece');assert.match(html,/<td class="neg">−2h 00m<\/td>/);assert.match(html,/<td class="">0h 00m<\/td>/);
  assert.match(html,/Período fechado \(saldo oficial\)/);assert.doesNotMatch(observacaoBanco(fechado,'2026-12-18'),/Antes do início/);
  assert.match(html,/Em andamento/);assert.match(html,/Pendente de horário/);
  assert.match(html,/Total dos dias apurados da semana<\/th><td>−2h 00m<\/td>/,'total = −2h + 0h, sem o período fechado');
  assert.match(tabelaDiasBanco([fechado],{hoje:'2026-12-18',todoFechado:true}).toString(),/Total do período fechado da semana<\/th><td>−1h 00m<\/td>/);
  const desligado={...dia,data:'2026-12-20',desligado:true,saldo:null,diferenca_dia:null};
  assert.match(observacaoBanco(desligado,'2026-12-21'),/Após o desligamento/);assert.doesNotMatch(observacaoBanco(desligado,'2026-12-21'),/Antes do início/);
});

test('RH registra direto, sem pedir exclusão',()=>{
  const rh=tabelaDiasBanco([dia],{hoje:'2026-12-14',pede:true,direto:true}).toString();
  assert.match(rh,/>Excluir<\/button>/);assert.doesNotMatch(rh,/Pedir exclusão/);
});
