// Conversão determinística. Conteúdo da planilha é dado, nunca código/instrução.
import { centrosConfigurados } from '../gerar-centros-sc.mjs';
export const normal = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase().replace(/\s+/g,' ');
export const dinheiro = v => Math.round(Number(v || 0)*100)/100;
export function dataLegada(v) {
  if (v == null || v === '') return null;
  if (/^\d+(\.\d+)?$/.test(String(v))) return new Date(Date.UTC(1899,11,30)+Math.floor(Number(v))*86400000).toISOString().slice(0,10);
  const s=String(v).slice(0,10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !Number.isFinite(Date.parse(s)) || new Date(s).toISOString().slice(0,10)!==s) throw new Error(`Data legada inválida: ${v}`);
  return s;
}
function seguro(v) {
  if (Array.isArray(v)) return v.map(seguro);
  if (v && typeof v==='object') return Object.fromEntries(Object.entries(v).filter(([k])=>!/(token|senha|password|secret|cookie)/i.test(k)).map(([k,x])=>[k,seguro(x)]));
  return v;
}
export function linhas(source,nome) {
  const sheet=source.abas.find(s=>s.nome===nome);
  return (sheet?.linhas.slice(1)||[]).map(r=>({linha:r.numero,...Object.fromEntries(Object.entries(r.celulas).map(([k,v])=>[k.replace(/\d+$/,''),v]))}));
}
export function prepararPacote(source, decoded, config) {
  if(source.sha256!==decoded.sha256 || decoded.erros.length) throw new Error('Fonte divergente ou extração com erros.');
  const allowed=['orders','projects','suppliers','vouchers','purchases','refunds','payments','receipts','documents','audit'];
  const collections=Object.fromEntries(allowed.map(c=>[c,decoded.registros.filter(r=>r.colecao===c).map(r=>seguro(r.valor))]));
  const centers=centrosConfigurados(config);
  const centroNome=name=>centers.find(c=>[c.nome,...(c.aliases||[])].some(a=>normal(a)===normal(name)));
  for(const p of collections.projects) {
    const target=centroNome(p.name);
    if(!target)throw new Error(`Centro sem associação: ${p.name}`);
    p.destino=target.nome;
  }
  const identities=linhas(source,'Acessos').filter(r=>r.D).map(r=>({id:r.A,nome:r.C,email:r.D.trim().toLowerCase()}));
  const remember=(id,nome,email)=>{
    if(!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return;
    if(id && identities.some(u=>u.id===id))return;
    identities.push({id:id||`email:${email.toLowerCase()}`,nome:nome||email,email:email.toLowerCase()});
  };
  for(const o of collections.orders) {
    remember(o.requesterId,o.requester,o.email);
    for(const recipient of Object.values(o.initialRecipients||{})) if(recipient&&typeof recipient==='object')remember(recipient.id,recipient.name,recipient.email);
    for(const i of o.items||[])for(const d of i.decisionHistory||[])remember(d.actorId,d.actorName,d.actorEmail);
  }
  for(const a of collections.audit)remember(a.actorId,a.actor,a.actorEmail);
  for(const r of collections.refunds){remember(r.requesterId,r.requester,r.requesterEmail);remember(r.beneficiaryId,r.beneficiaryName,r.beneficiaryEmail);}
  const flow=linhas(source,'Fluxo_Projetos');
  for(const p of collections.projects) {
    const row=flow.find(r=>normal(r.A)===normal(p.name));
    if(row){remember(p.managerId,row.B,row.C);remember(p.directorId,row.D,row.E);}
  }
  // Contas funcionais com e-mail explícito no cadastro do pedido/cotação original.
  for(const [id,nome,email] of [['U-Processos','Processos','processos.innomaker@gmail.com'],['U-Suprimentos','Suprimentos','suprimentos.innomaker@gmail.com']]) {
    if(collections.orders.some(o=>o.requesterId===id||o.createdById===id)||collections.audit.some(a=>a.actorId===id))remember(id,nome,email);
  }
  const existingIds=new Set(collections.refunds.flatMap(r=>[r.id,r.legacyId].filter(Boolean)));
  const expenses=linhas(source,'Reembolso_Itens'), headers=linhas(source,'Reembolso_Pedidos');
  const externalSeen=new Set();
  for(const row of linhas(source,'ReembolsoGeral')) {
    if(existingIds.has(row.A))continue;
    if(row.O!=='Externo')throw new Error(`Reembolso da aba Geral não conciliado: ${row.A}`);
    const key=`${row.A}|${normal(row.B)}`;
    if(externalSeen.has(key))continue;
    externalSeen.add(key);
    const detail=expenses.filter(e=>e.A===row.A && normal(e.B)===normal(row.B));
    if(!detail.length)throw new Error(`Reembolso externo sem despesas: ${row.A}`);
    const names=[...new Set(detail.map(e=>centroNome(e.F)?.nome))];
    if(names.length!==1||!names[0])throw new Error(`Reembolso externo com centros não conciliados: ${row.A}`);
    const amount=dinheiro(detail.reduce((s,e)=>s+Number(e.G),0));
    if(Math.abs(amount-Number(row.M))>.011)throw new Error(`Total externo divergente: ${row.A}`);
    const header=headers.find(h=>h.A===row.A);
    const id=`EXTERNO:${row.A}:${externalSeen.size}`;
    const person=identities.find(u=>normal(u.nome)===normal(row.B));
    collections.refunds.push({id,legacyId:row.A,origin:'EXTERNO',projectName:names[0],beneficiaryId:person?.id,beneficiaryName:row.B,requester:row.E,requesterEmail:row.F,date:dataLegada(row.C),approval:normal(row.P||header?.G)==='aprovado'?'APROVADO':'AGUARDANDO_APROVACAO',amount,description:`Reembolso externo ${row.A}`,expenses:detail.map(e=>({id:`${id}:${e.linha}`,date:dataLegada(e.E),description:e.C,category:e.D,amount:dinheiro(e.G),proofUrl:e.H})),bankData:row.L,legacy:true});
    if(normal(row.I)==='pago')collections.payments.push({id:`EXTERNO-PG:${id}`,kind:'REEMBOLSO',sourceId:id,amount,date:dataLegada(row.Q),method:'Legado',proofUrl:row.U,legacy:true,notes:'Quitação indicada explicitamente como Pago na aba ReembolsoGeral; não é um pagamento novo.'});
  }
  const archive=decoded.registros.filter(r=>allowed.includes(r.colecao)).map(r=>({colecao:r.colecao,chave:r.id,dados:seguro(r.valor)}));
  for(const sheet of source.abas.filter(s=>s.nome!=='_S9_Registros')) {
    const header=sheet.linhas[0];
    if(!header)continue;
    const sensitiveCols=new Set(Object.entries(header.celulas).filter(([,v])=>/(token|senha|password|secret|cookie)/i.test(v)).map(([k])=>k.replace(/\d+$/,'')));
    for(const row of sheet.linhas.slice(1))archive.push({colecao:`aba:${sheet.nome}`,chave:String(row.numero),dados:Object.fromEntries(Object.entries(row.celulas).filter(([k])=>!sensitiveCols.has(k.replace(/\d+$/,''))))});
  }
  return {versao:1,sha256:source.sha256,arquivo:source.arquivo,centros:centers,identidades:identities,colecoes:collections,arquivoHistorico:archive};
}
