// Prepara os dados para conciliação. Não conecta nem grava no banco.
import fs from 'node:fs';
import { centrosConfigurados } from './gerar-centros-sc.mjs';
const folder = process.argv[2] || 'data/importacao-sc';
const source = JSON.parse(fs.readFileSync(`${folder}/registros.json`, 'utf8'));
if (source.erros.length) throw new Error('A extração tem erros; corrija antes de preparar a carga.');
const all = source.registros;
const collection = name => all.filter(r => r.colecao === name).map(r => r.valor);
const business = new Set(['orders','suppliers','projects','vouchers','purchases','refunds','payments','receipts','documents','audit']);
const counts = Object.fromEntries([...business].map(name => [name, collection(name).length]));
const orders = collection('orders');
const items = orders.flatMap(o => o.items.map(i => ({...i, orderId: o.id})));
const centers = centrosConfigurados(JSON.parse(fs.readFileSync('deploy/importacao/centros-sc.json', 'utf8')));
const targetCenter = name => centers.find(c => [c.nome,...(c.aliases || [])].some(alias=>alias.toLowerCase()===String(name || '').toLowerCase()));
const duplicates = values => values.length - new Set(values).size;
const ids = name => new Set(collection(name).map(r => r.id));
const missing = (name, field, target) => collection(name).filter(r => r[field] && !ids(target).has(r[field])).map(r => r.id);
const summary = {
  sha256: source.sha256,
  registros: counts,
  itens: items.length,
  cotacoes: items.reduce((n,i) => n+(i.quotes || []).length,0),
  idsItensRepetidos: duplicates(items.map(i => i.id)),
  referenciasAusentes: {
    projetoPedido: missing('orders','projectId','projects'),
    pedidoCompra: missing('purchases','orderId','orders'),
    itemCompra: collection('purchases').filter(p => !items.some(i=>i.id===p.itemId && i.orderId===p.orderId)).map(p=>p.id),
    fornecedorCompra: missing('purchases','supplierId','suppliers'),
    compraRecebimento: missing('receipts','purchaseId','purchases'),
    origemPagamento: collection('payments').filter(p=>!ids('purchases').has(p.sourceId)&&!ids('refunds').has(p.sourceId)).map(p=>p.id),
  },
  estados: Object.fromEntries(['orders','refunds'].map(name=>[name,Object.fromEntries([...new Set(collection(name).map(r=>r.approval))].map(state=>[state,collection(name).filter(r=>r.approval===state).length]))])),
  pagamentosSemComprovante: collection('payments').filter(p=>!p.proof || !Object.keys(p.proof).length).length,
  pagamentosSemData: collection('payments').filter(p=>!p.date).length,
  projetos: collection('projects').map(p=>{
    const center=targetCenter(p.name);
    return {idLegado:p.id,nome:p.name,ativo:p.active,excluido:p.deleted,numeroReal:center?.numero??null,tipo:center?.tipo??null,nomeDestino:center?.nome??null,codigoDestino:center?.codigo??null,idDestino:null};
  }),
};
fs.writeFileSync(`${folder}/diagnostico.json`, JSON.stringify(summary,null,2));
fs.writeFileSync(`${folder}/carga-legada.json`, JSON.stringify({sha256:source.sha256,registros:all.filter(r=>business.has(r.colecao))},null,2));
console.log(JSON.stringify({...summary,projetos:summary.projetos.length},null,2));
