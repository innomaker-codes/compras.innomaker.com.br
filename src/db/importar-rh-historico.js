import { createHash } from 'node:crypto';
import { dataISO } from '../lib/http.js';
import { validarReferenciaRh } from '../lib/rh-config-legado.js';
const normal = s=>String(s||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
const mat=s=>String(s||'').trim().replace(/^0+/,'');
const objetos=fonte=>{const [h,...rows]=fonte.values;return rows.map((r,i)=>({...Object.fromEntries(h.map((k,j)=>[k,r[j]??''])),_linha:i+2})).filter(r=>Object.entries(r).some(([k,v])=>k!=='_linha'&&v!==''&&v!==null));};
const data=s=>dataISO(/^\d{2}\/\d{2}\/\d{4}$/.test(s)?s.split('/').reverse().join('-'):String(s).slice(0,10),'Data da origem');
const numero=s=>{if(!/^\d+(?:[.,]\d+)?$/.test(String(s)))throw Error('Quantidade inválida');return Number(String(s).replace(',','.'));};
const link=s=>/^https?:\/\/\S+$/i.test(String(s))?String(s):null;
const estados={APROVADA:'APROVADO',APROVADO:'APROVADO',REPROVADA_RH:'RECUSADO',REPROVADA_GESTOR:'RECUSADO',REPROVADA_DIRETOR:'RECUSADO',CANCELADA:'CANCELADO',PENDENTE_RH:'PENDENTE_RH',PENDENTE_GESTOR:'PENDENTE_GESTOR',PENDENTE_DIRETOR:'PENDENTE_DIRETOR'};

export function prepararHistoricoRh(fontes, pessoas) {
  const pedidos=[],ignorados=[],pendencias=[];
  const vistos=new Map();
  const ambiguos=new Set();
  for(const aba of ['Solicitacoes','ferias']) for(const r of objetos(fontes[aba])) {
    const chave=aba==='ferias'?r.ID:`${r.IDSolicitacao}|${r.IDItem}`;
    if(!chave) {pendencias.push({aba,linha:r._linha,motivo:'Sem identificador'});continue;}
    const email=pessoas.filter(p=>[p.email,p.email_corporativo,...p.origem[16].split(/\s+/)].filter(Boolean).some(e=>normal(e)===normal(r.Email)));
    const matricula=pessoas.filter(p=>mat(r.Matricula)&&mat(p.matricula)===mat(r.Matricula));
    const nome=pessoas.filter(p=>normal(p.nome)===normal(r.Nome));
    // Nomes antigos abreviados só são aceitos quando todos os termos identificam uma única pessoa.
    const termos=normal(r.Nome).split(/\s+/).filter(Boolean);
    const abreviado=termos.length>=2?pessoas.filter(p=>termos.every(t=>normal(p.nome).split(/\s+/).includes(t))):[];
    const candidatos=email.length?email:matricula.length?matricula:nome.length?nome:abreviado;
    if(!candidatos.length){ignorados.push({aba,linha:r._linha,motivo:'Pessoa fora dos 12 ativos'});continue;}
    if(candidatos.length!==1 || (email.length && matricula.length && email[0]!==matricula[0])){pendencias.push({aba,linha:r._linha,motivo:'Identificação ambígua'});continue;}
    const pessoa=candidatos[0];
    if(!email.length && !nome.length && !abreviado.includes(pessoa)){pendencias.push({aba,linha:r._linha,motivo:'Matrícula diverge do nome'});continue;}
    try {
      const inicio=data(aba==='ferias'?r.DataInicio:r.DataFolga);
      const fim=aba==='ferias'?data(r.DataFim):inicio;
      const tipoOriginal=aba==='ferias'?'Férias':r.TipoFolgaItem;
      const tipos={'atestado medico':'ATESTADO','banco de horas':'FOLGA','dia de prova':'PROVA','ausencia particular':'FOLGA','folga compensatoria':'FOLGA'};
      const tipo=aba==='ferias'?'FERIAS':tipos[normal(tipoOriginal)];
      const estado=estados[r.Status];
      if(!tipo||!estado||fim<inicio)throw Error('Tipo, situação ou período não reconhecido');
      const horas=aba==='ferias'?null:numero(r.QuantidadeSolicitadaItem);
      const debito=aba==='ferias'?0:numero(r.QuantidadeDebitadaItem||'0');
      if(horas!==null && (horas<=0 || horas>24 || debito>horas))throw Error('Horas do item precisam ser conferidas');
      if(aba==='ferias' && (Date.parse(fim)-Date.parse(inicio))/86400000+1!==15)throw Error('Férias com duração diferente de 15 dias');
      const pedido={origem:`google-rh:${aba}:${chave}`,matricula:pessoa.matricula,tipo,tipoOriginal,inicio,fim,horas,debito,estado,
        motivo:[r.Motivo,r.Observacao,aba==='Solicitacoes'?`${r.HoraInicial}–${r.HoraFinal}`:''].filter(Boolean).join('\n'),
        comprovante:link(r.ComprovanteURL||r.LinkDocumento||r.LinkPDF),gestor:r.EmailGestor||r.GestorAprovador,diretor:r.DiretorAprovador,
        solicitacao:aba==='ferias'?r.DataSolicitacao:r.DataCriacao};
      if(vistos.has(pedido.origem)){
        if(JSON.stringify(vistos.get(pedido.origem))!==JSON.stringify(pedido)){ambiguos.add(pedido.origem);throw Error('Mesmo ID com dados divergentes');}
        continue;
      }
      vistos.set(pedido.origem,pedido);pedidos.push(pedido);
    }catch(e){pendencias.push({aba,linha:r._linha,motivo:e.message});}
  }
  return {pedidos:pedidos.filter(p=>!ambiguos.has(p.origem)),ignorados,pendencias};
}

export async function importarHistoricoRh(db,{fontes,pessoas,referencias},{aplicar=false}={}) {
  const pacote={fontes,pessoas,referencias};
  const digest=createHash('sha256').update(JSON.stringify(pacote)).digest('hex');
  const plano=prepararHistoricoRh(fontes,pessoas);
  const refs=referencias.map(([chave,valor])=>[chave,validarReferenciaRh(chave,valor)]);
  return db.tx(async q=>{
    const anterior=(await q.query('select resumo from rh_importacoes where digest=$1',[digest])).rows[0];
    if(anterior)return {...anterior.resumo,repetida:true};
    const usuarios=(await q.query('select u.id,u.email,f.matricula,f.gestor_id,f.diretor_id from usuarios u join rh_funcionarios f on f.usuario_id=u.id')).rows;
    const porEmail=s=>usuarios.find(u=>normal(u.email)===normal(s))?.id||null;
    const prontos=plano.pedidos.filter(p=>{
      const u=usuarios.find(u=>mat(u.matricula)===mat(p.matricula));
      if(!u)throw Error(`Funcionário da matrícula ${p.matricula} não está no banco.`);
      if(p.estado==='PENDENTE_GESTOR' && !(porEmail(p.gestor)||u.gestor_id)){
        plano.pendencias.push({origem:p.origem,matricula:p.matricula,gestor_origem:p.gestor,motivo:'Sem gestor identificado'});return false;
      }return true;
    });
    const resumo={referencias:refs.length,pedidos:plano.pedidos.length,ferias:plano.pedidos.filter(p=>p.tipo==='FERIAS').length,
      gravaveis:prontos.length,ignorados_inativos:plano.ignorados.length,pendencias:plano.pendencias,arquivo_aprovadas_preservado:true,aplicado:aplicar};
    if(!aplicar)return resumo;
    // Linhas inconsistentes ficam preservadas na fonte; nunca viram débitos ou decisões por suposição.
    for(const [chave,valor] of refs)await q.query(`insert into configuracoes (chave,valor) values ($1,$2) on conflict(chave) do update set valor=excluded.valor,atualizado_em=now()`,[chave,JSON.stringify(valor)]);
    for(const p of prontos){
      const u=usuarios.find(u=>mat(u.matricula)===mat(p.matricula));
      if(!u)throw Error(`Funcionário da matrícula ${p.matricula} não está no banco.`);
      const gestor=porEmail(p.gestor)||u.gestor_id;
      const diretor=porEmail(p.diretor)||u.diretor_id;
      if(p.estado==='PENDENTE_GESTOR'&&!gestor){plano.pendencias.push({origem:p.origem,motivo:'Sem gestor identificado'});continue;}
      const existe=(await q.query('select id from rh_pedidos where origem_legada=$1',[p.origem])).rows[0];
      if(existe)continue;
      const pid=(await q.query(`insert into rh_pedidos (usuario_id,tipo,inicio,fim,horas,motivo,estado,gestor_id,diretor_id,historico,origem_legada,tipo_legado,comprovante_url,horas_debito)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning id`,[u.id,p.tipo,p.inicio,p.fim,p.horas,p.motivo,p.estado,gestor,diretor,
        JSON.stringify([{quando:new Date().toISOString(),quem:'Importação do histórico',acao:`Situação original: ${p.estado}. Solicitado em ${p.solicitacao}.`}]),p.origem,p.tipoOriginal,p.comprovante,p.debito])).rows[0].id;
      if(p.tipo==='FOLGA' && p.estado==='APROVADO' && p.debito>0)await q.query(`insert into rh_creditos (usuario_id,data,horas,tipo,motivo,pedido_id) values ($1,$2,$3,'FOLGA',$4,$5)`,[u.id,p.inicio,-p.debito,`Folga importada: ${p.tipoOriginal}`,pid]);
    }
    resumo.pendencias=plano.pendencias;
    resumo.gravados=Number((await q.query("select count(*)::int as n from rh_pedidos where origem_legada like 'google-rh:%'")).rows[0].n);
    await q.query('insert into rh_importacoes(digest,resumo,origem) values($1,$2,$3)',[digest,JSON.stringify(resumo),JSON.stringify(pacote)]);
    await q.query("insert into auditoria(entidade,entidade_id,acao,motivo,depois) values('rh_importacao',$1,'IMPORTAR','Histórico e referências das planilhas antigas',$2)",[digest,JSON.stringify(resumo)]);
    return resumo;
  });
}
