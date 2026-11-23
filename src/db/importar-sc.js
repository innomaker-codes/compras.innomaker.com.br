// Carga transacional do histórico SC. Não usa rotas, não gera notificações/estoque/e-mails.
import { createHash } from 'node:crypto';

const normal = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase().replace(/\s+/g,' ');
const dinheiro = v => Math.round(Number(v || 0)*100)/100;
const data = v => v ? String(v).slice(0,10) : null;
const instante = v => !v ? null : String(v).length===10 ? `${v}T00:00:00-03:00` : v;
const hash = v => createHash('sha256').update(v).digest('hex');
function linkWeb(v) {
  if(!v)return '';
  try{const u=new URL(v);return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password?u.href:'';}catch{return '';}
}
const TIPOS_PAGAMENTO = new Set(['PIX','BOLETO','CARTAO','TRANSFERENCIA','DINHEIRO']);
const ESTADOS = new Set(['RASCUNHO','AGUARDANDO_NECESSIDADE','AGUARDANDO_DIRETOR_NECESSIDADE','CORRECAO_SOLICITACAO','NAO_ENVIADO','NOVA_COTACAO','AGUARDANDO_GESTOR','AGUARDANDO_DIRETOR','APROVADO','RECUSADO','CANCELADO']);

export async function importarSC(db, pacote) {
  if(pacote.versao!==1 || !/^[a-f0-9]{64}$/.test(pacote.sha256))throw new Error('Pacote SC inválido.');
  const src=pacote.colecoes;
  return db.tx(async q=>{
    await q.query('select pg_advisory_xact_lock(20261112,1)');
    const previous=(await q.query('select resumo from importacoes_sc where sha256=$1',[pacote.sha256])).rows[0];
    if(previous)return {repetida:true,...previous.resumo};
    // Uma segunda fonte exige conciliação, não uma segunda inclusão do mesmo histórico.
    if((await q.query('select 1 from importacoes_sc limit 1')).rows.length)throw new Error('Já existe outra fonte importada. É necessária conciliação antes de atualizar.');
    for(const table of ['pedidos','pedido_itens','cotacoes','compras','reembolsos','pagamentos','recebimentos']) {
      if((await q.query(`select 1 from ${table} limit 1`)).rows.length)throw new Error(`A tabela ${table} já contém dados. A carga inicial não sobrescreve nem mistura históricos.`);
    }
    await q.query('insert into importacoes_sc(sha256,arquivo,resumo) values($1,$2,$3)',[pacote.sha256,pacote.arquivo,{}]);
    const counts={}, pending=[];
    const warn=(entidade,chave,motivo)=>pending.push({origem:pacote.sha256,entidade,chave,motivo});
    async function insert(table, values) {
      const entries=Object.entries(values).filter(([,v])=>v!==undefined);
      const result=(await q.query(`insert into ${table} (${entries.map(([k])=>k).join(',')}) values (${entries.map((_,i)=>`$${i+1}`).join(',')}) returning *`,entries.map(([,v])=>v))).rows[0];
      counts[table]=(counts[table]||0)+1;
      return result;
    }
    const userMap=new Map(), emailMap=new Map(), usersByName=new Map();
    for(const u of (await q.query('select * from usuarios')).rows)emailMap.set(u.email.toLowerCase(),u.id);
    async function person(ref,name,email,required=true) {
      if(ref && userMap.has(ref))return userMap.get(ref);
      email=String(email||'').trim().toLowerCase();
      if(!email && name) {
        const matches=usersByName.get(normal(name))||[];
        if(matches.length===1){if(ref)userMap.set(ref,matches[0]);return matches[0];}
      }
      if(!email&&!required&&!ref)return null;
      const knownEmail=/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
      if(!knownEmail)email=`sc-${hash(String(ref||name||'sem-identidade')).slice(0,24)}@legado.invalid`;
      let id=emailMap.get(email);
      if(!id){const u=await insert('usuarios',{email,nome:name||String(ref||'Identidade não informada'),grupos:[],permissoes:['solicitacao','minhas'],ativo:knownEmail});id=u.id;emailMap.set(email,id);}
      if(ref)userMap.set(ref,id);
      if(name){const n=normal(name),ids=usersByName.get(n)||[];if(!ids.includes(id))ids.push(id);usersByName.set(n,ids);}
      if(!knownEmail)warn('usuario',String(ref||name||''),'Identidade sem e-mail inequívoco; cadastro histórico inativo, sem acesso.');
      return id;
    }
    for(const u of pacote.identidades)await person(u.id,u.nome,u.email);
    const migrationUser=await person('SC-IMPORTACAO','Importação do histórico SC','');
    const centerByName=new Map(), centerByLegacy=new Map();
    for(const c of pacote.centros) {
      const existing=(await q.query('select * from centros_custo where lower(nome)=lower($1) or ($2::text is not null and codigo=$2)',[c.nome,c.codigo])).rows;
      if(existing.length>1||existing.some(r=>r.tipo!==c.tipo||r.numero!==(c.numero??null)||r.codigo!==(c.codigo??null)||normal(r.nome)!==normal(c.nome)))throw new Error(`Centro divergente: ${c.nome}`);
      const row=existing[0]||await insert('centros_custo',{tipo:c.tipo,numero:c.numero,codigo:c.codigo,nome:c.nome,ativo:c.ativo!==false,etiqueta_obrigatoria:c.tipo==='PROJETO'});
      for(const name of [c.nome,...(c.aliases||[])])centerByName.set(normal(name),row);
    }
    for(const p of src.projects) {
      const c=centerByName.get(normal(p.destino));
      if(!c)throw new Error(`Projeto sem destino: ${p.id}`);
      centerByLegacy.set(p.id,c);
      const gerente=p.managerId ? await person(p.managerId,'','',false):null;
      const diretor=p.directorId ? await person(p.directorId,'','',false):null;
      await q.query('update centros_custo set gerente_id=coalesce(gerente_id,$2),diretor_id=coalesce(diretor_id,$3) where id=$1',[c.id,gerente,diretor]);
    }
    centerByLegacy.set('OUTROS',centerByName.get('outros'));
    for(const c of (await q.query('select codigo,nome from centros_custo where ativo and (gerente_id is null or diretor_id is null)')).rows)warn('centro',c.codigo||c.nome,'Gerente ou diretor não informado na fonte para este centro; definir antes de iniciar novas aprovações.');
    async function center(id,name,allowUnassigned=false) {
      const c=centerByLegacy.get(id)||centerByName.get(normal(name));
      if(c)return c;
      if(!allowUnassigned)throw new Error(`Centro não conciliado: ${id||name}`);
      const key='historico sem centro';
      if(!centerByName.has(key)) {
        const found=(await q.query('select * from centros_custo where lower(nome)=$1',[key])).rows[0];
        centerByName.set(key,found||await insert('centros_custo',{tipo:'AREA',nome:'Histórico sem centro',ativo:false}));
      }
      warn('centro',String(id||name||''),'Registro excluído sem centro na origem; preservado em área histórica inativa.');
      return centerByName.get(key);
    }
    const supplierMap=new Map(), channelMap=new Map();
    for(const s of src.suppliers) {
      let r=(await q.query('select * from fornecedores where lower(nome)=lower($1)',[s.name])).rows[0];
      if(r && s.taxId && r.documento && r.documento!==s.taxId.replace(/\D/g,''))throw new Error(`Documento divergente do fornecedor ${s.name}`);
      r ||= await insert('fornecedores',{nome:s.name,razao_social:s.legalName||'',documento:String(s.taxId||'').replace(/\D/g,''),email:s.email||'',telefone:s.phone||'',contato:s.contact||'',categorias:s.categories||'',ativo:!s.deleted&&s.active!==false});
      supplierMap.set(s.id,r);
      for(const ch of s.channels||[]) {
        const values=[r.id,ch.name||'Canal legado',ch.seller||''];
        const existing=(await q.query('select * from fornecedor_canais where fornecedor_id=$1 and lower(canal)=lower($2) and lower(vendedor)=lower($3)',values)).rows[0];
        const canal=existing||await insert('fornecedor_canais',{fornecedor_id:r.id,canal:values[1],vendedor:values[2],url:linkWeb(ch.url),ativo:!ch.deleted&&ch.active!==false});
        channelMap.set(ch.id,canal);
      }
    }
    const listMap=new Map((await q.query('select * from listas')).rows.map(l=>[`${l.tipo}:${normal(l.valor)}`,l.valor]));
    async function list(tipo,valor) {
      valor=String(valor|| (tipo==='CATEGORIA'?'Sem categoria':'Não informada')).trim();
      // Unidade da planilha às vezes vem com a quantidade junto ("1un", "2un", "11"): fica só a unidade.
      if(tipo==='UNIDADE'){const u=valor.replace(/^[0-9]+([.,][0-9]+)?\s*/,'').trim();valor=!u||/^(un|und|unid|unidade|unidades|p[cç]|pe[cç]a|pe[cç]as)\.?$/i.test(u)?'un':u;}
      const key=`${tipo}:${normal(valor)}`;
      if(!listMap.has(key)){await insert('listas',{tipo,valor,sigla:tipo==='CATEGORIA'?'LEG':'',fracionavel:tipo==='UNIDADE'&&['m','kg','l'].includes(normal(valor))});listMap.set(key,valor);}
      return listMap.get(key);
    }
    const orders=new Map(),items=new Map(),quotes=new Map();
    for(const o of src.orders) {
      const c=await center(o.projectId,o.project,!!o.deleted);
      const requester=await person(o.requesterId,o.requester,o.email);
      const r=await insert('pedidos',{codigo:o.id,centro_id:c.id,origem:c.tipo,solicitante_id:requester,observacoes:[`Importado da SC. ID original: ${o.legacyId||o.id}.`,o.reason,o.cancelReason,o.deleted?'Excluído na origem; preservado como cancelado.':''].filter(Boolean).join('\n'),cancelado:!!o.deleted||o.approval==='CANCELADO',criado_em:instante(o.created)||undefined,legado_id:o.id});
      orders.set(o.id,r);
      for(const [index,i] of (o.items||[]).entries()) {
        const state=o.deleted||o.approval==='CANCELADO'||i.deleted?'CANCELADO':i.approvalState;
        if(!ESTADOS.has(state))throw new Error(`Estado de item desconhecido: ${i.id} ${state}`);
        if(!(i.qty>0))warn('item',i.id,'Quantidade zero/ausente na origem; quantidade fica não informada.');
        const item=await insert('pedido_itens',{pedido_id:r.id,seq:index+1,centro_id:c.id,tipo:c.tipo==='AREA'?'AREA':'NAO_PREVISTO',categoria:await list('CATEGORIA',i.category),nome:i.name||'Item sem nome na origem',descricao:[i.desc,i.approvalFeedback,!(i.qty>0)?'Quantidade não informada na origem; conferir antes de comprar.':'',`ID legado: ${i.id}.`].filter(Boolean).join('\n'),unidade:await list('UNIDADE',i.unit),quantidade:i.qty>0?i.qty:null,preco_estimado:dinheiro(i.estimateUnit),link_referencia:linkWeb(i.link),estado:state,revisao:i.approvalRevision||o.revision||0,criado_em:instante(o.created)||undefined,legado_id:i.id});
        if(items.has(i.id))throw new Error(`ID de item repetido: ${i.id}`);
        items.set(i.id,{...item,source:i,order:o});
        if((i.quotes||[]).filter(ct=>ct.selected&&!ct.deleted).length>1)throw new Error(`Mais de uma cotação escolhida: ${i.id}`);
        for(const ct of i.quotes||[]) {
          const supplier=supplierMap.get(ct.supplierId),channel=channelMap.get(ct.channelId);
          if(ct.supplierId&&!supplier)throw new Error(`Fornecedor da cotação não conciliado: ${ct.id}`);
          if(channel&&channel.fornecedor_id!==supplier?.id)throw new Error(`Canal da cotação pertence a outro fornecedor: ${ct.id}`);
          const quote=await insert('cotacoes',{item_id:item.id,fornecedor_id:supplier?.id,fornecedor_nome:supplier?.nome||'',canal_id:channel?.id,origem:ct.autoFromEstimate||ct.source==='SOLICITANTE'?'SOLICITANTE':'SUPRIMENTOS',unitario:dinheiro(ct.unit),frete:dinheiro(ct.freight),desconto:dinheiro(ct.discount),prazo_dias:ct.leadUnit==='corridos'&&Number.isInteger(ct.lead)?ct.lead:null,pagamento:ct.pay||'',validade:data(ct.validUntil),link:linkWeb(ct.url),observacoes:[ct.obs,ct.lead?`Prazo original: ${ct.lead} dias ${ct.leadUnit||'não especificados'}.`:''].filter(Boolean).join('\n'),escolhida:!!ct.selected&&!ct.deleted,justificativa:ct.why||'',ativo:!ct.deleted,criado_em:instante(ct.created)||undefined,legado_id:ct.id});
          if(quotes.has(ct.id))throw new Error(`ID de cotação repetido: ${ct.id}`);
          quotes.set(ct.id,quote);
        }
        for(const d of i.decisionHistory||[]) {
          if(!d.date){warn('decisao',i.id,'Decisão sem data preservada no arquivo histórico.');continue;}
          await insert('decisoes',{entidade:'item',entidade_id:item.id,etapa:d.stage||'LEGADO',resultado:d.state||'LEGADO',motivo:d.reason||'',usuario_id:await person(d.actorId,d.actorName,d.actorEmail),data:instante(d.date)});
        }
      }
    }
    for(const item of items.values())if(item.source.parentItemId&&items.has(item.source.parentItemId))await q.query('update pedido_itens set item_origem_id=$2 where id=$1',[item.id,items.get(item.source.parentItemId).id]);
    const purchases=new Map();
    for(const p of src.purchases) {
      const item=items.get(p.itemId), order=orders.get(p.orderId), supplier=supplierMap.get(p.supplierId);
      if(!item||item.pedido_id!==order?.id||p.supplierId&&!supplier)throw new Error(`Vínculos de compra inválidos: ${p.id}`);
      const chosen=[...quotes.values()].find(ct=>ct.item_id===item.id&&ct.escolhida&&ct.ativo);
      const received=src.receipts.filter(r=>r.purchaseId===p.id&&!r.voided).reduce((n,r)=>n+r.qty,0);
      if(!p.purchaseDate)warn('compra',p.id,'Data da compra não informada na origem.');
      if(!(p.quantity>0))warn('compra',p.id,'Quantidade zero/ausente na origem; quantidade fica não informada.');
      if(!TIPOS_PAGAMENTO.has(p.method))warn('compra',p.id,`Forma original: ${p.method||'não informada'}; preservada como Legado.`);
      const row=await insert('compras',{item_id:item.id,cotacao_id:chosen?.id,fornecedor_id:supplier?.id,fornecedor_nome:supplier?.nome||'',quem_paga:p.payer,funcionario_id:p.payer==='FUNCIONARIO'?await person(p.employeeId,'',''):null,quantidade:p.quantity>0?p.quantity:null,valor_total:dinheiro(p.amount),valor_aprovado:chosen?dinheiro(chosen.unitario*item.quantidade+chosen.frete-chosen.desconto):0,forma_pagamento:TIPOS_PAGAMENTO.has(p.method)?p.method:'LEGADO',data_compra:data(p.purchaseDate),previsao_entrega:data(p.expected),rastreio:p.tracking||'',observacoes:[p.notes,p.cancelReason,!(p.quantity>0)?'Quantidade não informada na origem.':'',`Histórico importado: ${p.id}.`].filter(Boolean).join('\n'),situacao:p.cancelled?'CANCELADO':p.quantity>0&&received>=p.quantity||p.quantity<=0&&src.receipts.some(r=>r.purchaseId===p.id&&!r.voided)?'ENTREGUE':received>0?'PARCIAL':p.transport?'EM_TRANSPORTE':'COMPRADO',criado_em:instante(p.created)||undefined,legado_id:p.id});
      purchases.set(p.id,row);
    }
    const documentSource=new Map(src.documents.map(d=>[d.id,d]));
    const attachedDocs=new Map();
    function driveUrl(value) {
      if(!value)return null;
      try{const url=new URL(value);if(url.protocol==='https:'&&url.hostname==='drive.google.com'&&/^\/file\/d\/[a-zA-Z0-9_-]+(?:\/|$)/.test(url.pathname))return url.href;}catch{}
      return null;
    }
    async function attach(reference,tipo,entidade,target,owner=migrationUser) {
      if(!reference)return null;
      const source=typeof reference==='string'?null:documentSource.get(reference.id);
      const url=typeof reference==='string'?driveUrl(reference):source?.driveId&&/^[a-zA-Z0-9_-]+$/.test(source.driveId)?`https://drive.google.com/file/d/${source.driveId}/view`:null;
      if(!url){warn('documento',String(reference?.id||reference),'Referência sem arquivo ou link do Drive verificável; metadados preservados no histórico.');return null;}
      const key=`${source?.id||url}:${entidade||'arquivo'}:${target||''}:${tipo}`;
      if(attachedDocs.has(key))return attachedDocs.get(key);
      const row=await insert('documentos',{entidade:entidade||null,entidade_id:target||null,tipo,nome:source?.name||reference.name||'Documento do histórico no Drive',mime:source?.type||'application/octet-stream',tamanho:source?.size||0,caminho:'',sha256:'',enviado_por:source?.ownerId?await person(source.ownerId,'',''):owner,enviado_em:instante(source?.date||source?.created)||undefined,origem_url:url,legado_id:key});
      attachedDocs.set(key,row.id);
      return row.id;
    }
    for(const p of src.purchases) {
      const id=purchases.get(p.id).id;
      await attach(p.invoice,'NFE','compra',id);
      await attach(p.billing,'BOLETO','compra',id);
      await attach(p.employeeProof,'COMPROVANTE','compra',id);
    }
    for(const item of items.values())for(const ct of item.source.quotes||[])await attach(ct.proposalDoc,'PROPOSTA','cotacao',quotes.get(ct.id).id);
    const refunds=new Map();
    for(const r of src.refunds) {
      const c=await center(r.projectId,r.projectName);
      const requester=await person(r.requesterId,r.requester,r.requesterEmail);
      const beneficiary=await person(r.beneficiaryId,r.beneficiaryName,r.beneficiaryEmail);
      const purchase=r.purchaseId?purchases.get(r.purchaseId):null;
      if(r.purchaseId&&!purchase)throw new Error(`Compra do reembolso não conciliada: ${r.id}`);
      const paid=dinheiro(src.payments.filter(p=>p.kind==='REEMBOLSO'&&p.sourceId===r.id&&!p.voided).reduce((n,p)=>n+p.amount,0));
      const state=r.deleted||r.cancelled?'CANCELADO':paid>=r.amount-.009?'PAGO':r.approval==='APROVADO'?'APROVADO':r.approval==='RECUSADO'?'RECUSADO':'AGUARDANDO_APROVACAO';
      const refund=await insert('reembolsos',{codigo:r.id,centro_id:c.id,solicitante_id:requester,favorecido_id:beneficiary,compra_id:purchase?.id,estado:state,observacoes:[`Histórico importado. ID original: ${r.legacyId||r.id}.`,r.beneficiaryName?`Nome do favorecido na origem: ${r.beneficiaryName}.`:'',r.description].filter(Boolean).join('\n'),criado_em:instante(r.date)||undefined,legado_id:r.id});
      refunds.set(r.id,refund);
      if(purchase?.situacao==='CANCELADO'&&state==='APROVADO')warn('reembolso',r.id,'A origem mantém reembolso aprovado ligado a compra cancelada. Conferir antes de pagar.');
      const expenses=r.expenses||[{id:`${r.id}:despesa`,date:r.date,description:r.description,category:r.category,amount:r.amount}];
      for(const e of expenses) {
        const expense=await insert('reembolso_despesas',{reembolso_id:refund.id,data:data(e.date),descricao:e.description||'Despesa do histórico',categoria:await list('CATEGORIA',e.category),valor:dinheiro(e.amount),legado_id:e.id});
        const doc=await attach(e.proofUrl||r.proof||r.invoice,'OUTRO','despesa',expense.id,requester);
        if(doc)await q.query('update reembolso_despesas set documento_id=$2 where id=$1',[expense.id,doc]);
      }
    }
    for(const p of src.payments) {
      const purchase=p.kind==='COMPRA'?purchases.get(p.sourceId):null;
      const refund=p.kind==='REEMBOLSO'?refunds.get(p.sourceId):null;
      if(!purchase&&!refund)throw new Error(`Origem do pagamento não conciliada: ${p.id}`);
      const payment=await insert('pagamentos',{compra_id:purchase?.id,reembolso_id:refund?.id,valor:dinheiro(p.amount),data:data(p.date),forma:p.method||'LEGADO',comprovante_id:null,anulado:!!p.voided,legado_id:p.id});
      const doc=await attach(p.proofUrl||p.proof,'COMPROVANTE','pagamento',payment.id);
      if(doc)await q.query('update pagamentos set comprovante_id=$2 where id=$1',[payment.id,doc]);
      else warn('pagamento',p.id,'Comprovante de quitação não consta no histórico fornecido.');
      if(!p.date)warn('pagamento',p.id,'Data de quitação não informada na origem.');
    }
    for(const p of src.purchases) {
      const payments=src.payments.filter(g=>g.kind==='COMPRA'&&g.sourceId===p.id&&!g.voided);
      if(payments.length&&dinheiro(payments.reduce((n,g)=>n+g.amount,0))>=p.amount-.009) {
        const dateKnown=payments.every(g=>g.date)?payments.map(g=>data(g.date)).sort().at(-1):null;
        await q.query('update compras set pago_legado=true,pago_em=$2 where id=$1',[purchases.get(p.id).id,dateKnown]);
      }
    }
    for(const r of src.receipts) {
      if(r.voided){warn('recebimento',r.id,'Recebimento anulado preservado apenas no arquivo histórico, sem alterar o recebido.');continue;}
      const purchase=purchases.get(r.purchaseId);
      if(!purchase)throw new Error(`Compra do recebimento não conciliada: ${r.id}`);
      await insert('recebimentos',{compra_id:purchase.id,quantidade:r.qty>0?r.qty:null,data:data(r.date),observacoes:[r.anotacoes,!(r.qty>0)?'Quantidade não informada na origem.':'',`Recebimento histórico ${r.id}. Integração original de estoque: ${r.stockStatus||'não informada'}. Não cria nova entrada de estoque.`].filter(Boolean).join('\n'),legado_id:r.id});
      if(!(r.qty>0))warn('recebimento',r.id,'Quantidade zero/ausente na origem; quantidade fica não informada.');
      if(!r.date)warn('recebimento',r.id,'Data do recebimento não informada na origem.');
    }
    for(const v of src.vouchers) {
      if(v.deleted)continue;
      const c=await center(v.projectId);
      if((await q.query('select 1 from vouchers where centro_id=$1',[c.id])).rows.length)throw new Error(`Voucher já existente: ${c.nome}`);
      await insert('vouchers',{centro_id:c.id,saldo_inicial:v.initial,inicio:data(v.start)});
      await insert('voucher_vigencias',{centro_id:c.id,inicio:`${v.firstMonth}-01`,credito_mensal:v.monthly});
      for(const rate of v.rates||[])throw new Error(`Vigência histórica adicional precisa ser conciliada: ${v.id}`);
    }
    // Metadados sem uso continuam disponíveis ao ADM; os arquivos permanecem no Drive.
    for(const d of src.documents)if(![...attachedDocs.keys()].some(key=>key.startsWith(`${d.id}:`)))await attach({id:d.id},'OUTRO',null,null);
    const entityMap={order:['pedido',orders],purchase:['compra',purchases],refund:['reembolso',refunds],item:['item',items]};
    for(const a of src.audit) {
      const mapping=entityMap[a.entity];
      await insert('auditoria',{data:instante(a.date)||undefined,usuario_id:userMap.get(a.actorId)||null,usuario_nome:a.actor||'',entidade:mapping?.[0]||`legado:${a.entity}`,entidade_id:String(mapping?.[1].get(a.entityId)?.id||a.entityId||a.id),rotulo:`Histórico SC ${a.entityId||a.id}`,acao:a.action||'Registro legado',motivo:a.reason||'',depois:{id_legado:a.id,origem:pacote.sha256,detalhes:'Conteúdo original preservado no arquivo histórico restrito ao ADM.'}});
    }
    for(let offset=0;offset<pacote.arquivoHistorico.length;offset+=200) {
      await q.query(`insert into importacao_registros_sc(origem,colecao,chave,dados)
        select $1,x.colecao,x.chave,x.dados from jsonb_to_recordset($2::jsonb) as x(colecao text,chave text,dados jsonb)`,[pacote.sha256,JSON.stringify(pacote.arquivoHistorico.slice(offset,offset+200))]);
    }
    if(pending.length)await q.query(`insert into importacao_pendencias_sc(origem,entidade,chave,motivo) select x.origem,x.entidade,x.chave,x.motivo from jsonb_to_recordset($1::jsonb) as x(origem text,entidade text,chave text,motivo text)`,[JSON.stringify(pending)]);
    const totals={};
    for(const table of ['compras','reembolso_despesas','pagamentos'])totals[table]=(await q.query(`select coalesce(sum(${table==='compras'?'valor_total':'valor'}),0)::text as total from ${table}`)).rows[0].total;
    const result={registros:counts,totais:totals,pendencias:pending.length,arquivoHistorico:pacote.arquivoHistorico.length};
    await insert('auditoria',{entidade:'importacao',entidade_id:pacote.sha256,rotulo:'Importação completa da planilha SC',acao:'Histórico importado',motivo:'Solicitação expressa do usuário; numeração dos projetos definida na conversa.',depois:result});
    await q.query('update importacoes_sc set resumo=$2 where sha256=$1',[pacote.sha256,result]);
    return {repetida:false,...result};
  });
}
