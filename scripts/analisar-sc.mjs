import fs from 'node:fs';
const source = JSON.parse(fs.readFileSync(process.argv[2] || 'data/importacao-sc/origem.json', 'utf8'));
const sheets = Object.fromEntries(source.abas.map(s => [s.nome, s.linhas.slice(1).map(r => Object.fromEntries(Object.entries(r.celulas).map(([k,v]) => [k.replace(/\d+$/, ''),v])))]));
const count = (rows, col) => Object.fromEntries([...new Set(rows.map(r => r[col] || '(vazio)'))].map(v => [v, rows.filter(r => (r[col] || '(vazio)') === v).length]));
for (const [name, cols] of Object.entries({Pedidos:['G','Q','Y','S'],Itens:['R','T','V','Z','O','P'],Aprovados:['Y'],COTACOES:['X','Y','AB'],Reembolso_Pedidos:['G','L','N'],Reembolso_Itens:['I'],ReembolsoGeral:['I','O']})) {
  console.log(name, JSON.stringify(Object.fromEntries(cols.map(c => [c,count(sheets[name],c)]))));
}
for (const name of ['Fluxo_Projetos','Projetos','CC']) console.log(name, JSON.stringify(sheets[name]));
const ids = new Set(sheets.Pedidos.map(r=>r.A));
console.log('Itens sem pedido', sheets.Itens.filter(r=>!ids.has(r.A)).length);
console.log('Aprovados sem pedido', sheets.Aprovados.filter(r=>!ids.has(r.F)).length);
console.log('Itens sem UID', sheets.Itens.filter(r=>!r.M && !r.Y).length);
console.log('UIDs únicos Itens', new Set(sheets.Itens.map(r=>r.Y||r.M).filter(Boolean)).size);
console.log('Aprovados com UID', sheets.Aprovados.filter(r=>r.Z).length);
console.log('Controle com UID', sheets.Controle_Aprovados.filter(r=>r.C).length);
console.log('Reembolsos IDs', new Set(sheets.Reembolso_Pedidos.map(r=>r.A)).size, 'Geral IDs', new Set(sheets.ReembolsoGeral.map(r=>r.A)).size);
console.log('Reembolso itens sem cabeçalho', sheets.Reembolso_Itens.filter(r=>!sheets.Reembolso_Pedidos.some(p=>p.A===r.A)).length);
console.log('Centros pedidos',JSON.stringify(count(sheets.Pedidos,'F')));
console.log('Itens nomes repetidos no pedido',sheets.Itens.filter((r,i,all)=>all.findIndex(x=>x.A===r.A&&x.B===r.B)!==i).length);
