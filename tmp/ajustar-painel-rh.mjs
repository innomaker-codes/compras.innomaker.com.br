import fs from 'node:fs';
const arquivo='public/js/telas/rh-painel.js';
let t=fs.readFileSync(arquivo,'utf8');
for(const [antes,depois] of [
 ['O saldo do mês inclui os lançamentos oficiais; o saldo acumulado aparece no Banco de Horas.','O saldo do mês inclui os lançamentos do período. O saldo atual acumula o fechamento oficial e os movimentos posteriores, até a apuração.'],
 ['<th>Resultado</th><th>Lançamentos</th><th>Saldo do mês</th>','<th>Saldo do mês</th><th>Lançamentos</th><th>Saldo atual</th>'],
 ['[p.previsto,p.trabalhado,p.abono,p.resultado,p.lancamentos_min,p.saldo_mensal]','[p.previsto,p.trabalhado,p.abono,p.saldo_mensal,p.lancamentos_min,p.saldo_atual]'],
 ["['previsto','trabalhado','abono','resultado','lancamentos_min','saldo_mensal']","['previsto','trabalhado','abono','saldo_mensal','lancamentos_min','saldo_atual']"],
]){if(!t.includes(antes))throw Error('Trecho ausente: '+antes);t=t.replace(antes,depois);}
fs.writeFileSync(arquivo,t);
const pdf='src/lib/rh-relatorio-mensal-pdf.js';t=fs.readFileSync(pdf,'utf8');
t=t.replace("['Resultado',p.resultado],['Lançamentos',p.lancamentos_min],['Saldo do mês',p.saldo_mensal]","['Saldo do mês',p.saldo_mensal],['Lançamentos',p.lancamentos_min],['Saldo atual',p.saldo_atual]");
t=t.replace("['Resultado','Lançamentos','Saldo do mês'].includes(label)","['Saldo do mês','Lançamentos','Saldo atual'].includes(label)");
fs.writeFileSync(pdf,t);
