import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calcularDia, jornadaNaData, bancoDeHoras } from '../src/lib/rh-banco.js';
import { instalarRetomada, temEdicaoPendente } from '../public/js/retomada.js';

const jornada = { inicio: '2026-01-01', dias_semana: [1,2,3,4,5,6], entrada: '08:00', intervalo_inicio: '12:00', intervalo_fim: '13:00', saida: '17:00' };
const batidas = (...horas) => horas.map((hora, i) => ({ hora, tipo: i % 2 ? 'SAIDA' : 'ENTRADA' }));

test('dias antes da virada ficam como Período fechado: a diferença aparece, mas fica fora da soma do fechamento', () => {
  const banco=bancoDeHoras({de:'2026-12-14',ate:'2026-12-20',hoje:'2026-12-18',inicioBanco:'2026-12-16',inicioHistorico:'2026-12-14',virada:'2026-12-16',jornadas:[jornada],
    ponto:new Map([['2026-12-14',batidas('08:00','16:00')],['2026-12-16',batidas('08:00','17:00')],['2026-12-18',[{hora:'08:00',tipo:'ENTRADA'}]]]),
    creditos:[{data:'2026-12-15',horas:10}]});
  assert.deepEqual(banco.dias.map(d=>d.fechado),[true,true,false,false,false,false,false]);
  assert.deepEqual(banco.dias.map(d=>d.diferenca_dia),[-60,-480,0,-480,null,null,null]);
  assert.equal(banco.calculo_fechado.saldo,-540);assert.equal(banco.todo_fechado,false);
  assert.deepEqual(banco.dias.map(d=>d.saldo),[null,null,0,-480,null,null,null]);
  assert.equal(banco.periodo.saldo,-480);assert.equal(banco.saldo,120,'o fechamento de 10h recebe só a variação posterior');
});

test('almoço: só desconta minutos sobrepostos, sem descontar novamente a pausa registrada', () => {
  const dia = (marcacoes, j = jornada) => calcularDia({ data: '2026-12-14', jornada: j, marcacoes });
  assert.equal(dia(batidas('08:00','17:00')).trabalhado, 480);
  assert.equal(dia(batidas('08:00','12:00','13:00','17:00')).trabalhado, 480);
  assert.equal(dia(batidas('08:00','12:30','13:00','17:00')).trabalhado, 480);
  assert.equal(dia(batidas('07:00','18:00')).trabalhado, 600, 'hora extra fora da grade conta');
  assert.equal(dia(batidas('08:00','17:00'), {blocos:{'1-12:00':'A','1-12:30':'A'}}).trabalhado,480);
  assert.equal(dia(batidas('08:00','17:00'), {minutos_dia:{1:480}}).trabalhado,540,'total diário não inventa almoço');
});

test('sábado previsto, domingo e feriado dobram uma única vez, inclusive no estágio', () => {
  for (const estagiario of [false,true]) {
    const sabado = calcularDia({data:'2026-12-19',jornada,marcacoes:batidas('08:00','17:00'),estagiario});
    assert.deepEqual([sabado.previsto,sabado.trabalhado,sabado.creditado,sabado.saldo],[480,480,960,480]);
    const domingo = calcularDia({data:'2026-12-20',jornada,marcacoes:batidas('08:00','12:00'),feriado:true,estagiario,eventos:[{data:'2026-12-20',dobra:true}]});
    assert.equal(domingo.creditado,480);assert.equal(domingo.saldo,480);
    const feriado = calcularDia({data:'2026-12-14',jornada,marcacoes:batidas('08:00','17:00'),feriado:true,estagiario});
    assert.deepEqual([feriado.creditado,feriado.abono,feriado.saldo],[960,480,960]);
  }
});

test('planilha vencida não volta à jornada antiga nem à planilha anterior; vigência final é inclusiva', () => {
  const antiga = {...jornada};
  const p1 = {inicio:'2026-02-01',fim:null,planilha:true};
  const p2 = {inicio:'2026-07-01',fim:'2026-12-15',planilha:true};
  assert.equal(jornadaNaData([antiga,p1,p2],'2026-01-20'),antiga);
  assert.equal(jornadaNaData([antiga,p1,p2],'2026-12-15'),p2);
  assert.equal(jornadaNaData([antiga,p1,p2],'2026-12-16'),null);
  const p3 = {inicio:'2027-01-01',planilha:true};
  assert.equal(jornadaNaData([antiga,p1,p2,p3],'2027-01-01'),p3);
  const banco=bancoDeHoras({de:'2026-12-16',ate:'2026-12-16',hoje:'2026-12-17',inicioBanco:'2026-12-16',jornadas:[antiga,p1,p2],ponto:new Map([['2026-12-16',batidas('08:00','17:00')]]),creditos:[{data:'2026-12-15',horas:10}]});
  assert.equal(banco.dias[0].apuracao_pendente,true);assert.equal(banco.dias[0].saldo,null);assert.equal(banco.dias[0].diferenca_dia,null);assert.equal(banco.saldo,600,'sem inventar crédito ou dívida com a grade vencida');
});

test('atualização preserva textos, seleções, caixas marcadas e anexos ainda não enviados', () => {
  const tem = (...campos) => temEdicaoPendente({querySelectorAll:()=>campos});
  assert.equal(tem({tagName:'INPUT',type:'text',value:'novo',defaultValue:''}),true);
  assert.equal(tem({tagName:'INPUT',type:'text',value:'igual',defaultValue:'igual'}),false);
  assert.equal(tem({type:'checkbox',checked:true,defaultChecked:false}),true);
  assert.equal(tem({type:'file',files:[{}]}),true);
  const a={defaultSelected:true,selected:false},b={selected:true};
  assert.equal(tem({tagName:'SELECT',options:[a,b]}),true);
  assert.equal(tem({type:'hidden',value:'novo'}),false);
});

test('desbloqueio, rede e volta do navegador sincronizam uma vez; escondido não sincroniza', async () => {
  const janela=new EventTarget(),documento=new EventTarget();documento.visibilityState='hidden';let chamadas=0;
  const desligar=instalarRetomada({janela,documento,atualizar:()=>{chamadas++;},atraso:5});
  janela.dispatchEvent(new Event('focus'));await new Promise(r=>setTimeout(r,20));assert.equal(chamadas,0);
  documento.visibilityState='visible';
  documento.dispatchEvent(new Event('visibilitychange'));janela.dispatchEvent(new Event('online'));janela.dispatchEvent(new Event('pageshow'));
  await new Promise(r=>setTimeout(r,20));assert.equal(chamadas,1);
  desligar();janela.dispatchEvent(new Event('focus'));await new Promise(r=>setTimeout(r,20));assert.equal(chamadas,1);
});
