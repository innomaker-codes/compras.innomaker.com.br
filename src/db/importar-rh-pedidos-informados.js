import {dataISO} from '../lib/http.js';
import {normalizarPeriodosFolga,totalMinutosFolga} from '../../public/js/telas/solicitacao-rh-modelo.js';
const mat=v=>String(v||'').replace(/^0+/,'');
const normal=v=>String(v||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
export async function importarPedidosInformadosRh(db,pedidos,{aplicar=false}={}){
  return db.tx(async q=>{
    const pessoas=(await q.query("select f.*,u.nome,u.email,u.ativo,u.excluido,x.dados->>'nome_completo' as nome_completo from rh_funcionarios f join usuarios u on u.id=f.usuario_id left join rh_fichas x on x.usuario_id=f.usuario_id")).rows;
    const planos=[],vistos=new Set();
    const porMatricula=m=>mat(m)?pessoas.filter(p=>mat(p.matricula)===mat(m)):[];
    for(const p of pedidos){
      if(!/^(FER|FOL)-\d{14}-\d{4}$/.test(p.id)||!['FERIAS','FOLGA'].includes(p.tipo)||!['PENDENTE_RH','PENDENTE_GESTOR'].includes(p.estado))throw Error('Identificador, tipo ou etapa de pedido informado inválido.');
      if(vistos.has(p.id))throw Error(`Pedido ${p.id}: solicitação repetida no arquivo. Consolide os blocos antes de importar.`);
      vistos.add(p.id);
      const candidatas=porMatricula(p.matricula),f=candidatas[0];
      if(candidatas.length!==1||!f.ativo||f.excluido||normal(f.nome_completo||f.nome)!==normal(p.nome)||normal(f.email)!==normal(p.email))throw Error(`Pedido ${p.id}: confira a identidade do funcionário.`);
      const origem=p.tipo==='FERIAS'?`google-rh:ferias:${p.id}`:`google-rh:Solicitacoes:${p.id}`;
      const existentes=(await q.query('select * from rh_pedidos where origem_legada=$1 or origem_legada like $2 for update',[origem,origem+'|%'])).rows;
      if(existentes.length>1)throw Error(`Pedido ${p.id}: já há itens separados; confira a consolidação antes de importar.`);
      const existente=existentes[0],inicio=dataISO(p.inicio,'Início'),fim=dataISO(p.fim,'Término');
      if(fim<inicio||(p.tipo==='FERIAS'&&(Date.parse(fim)-Date.parse(inicio))/86400000!==14))throw Error(`Pedido ${p.id}: período inválido.`);
      const periodos=p.tipo==='FOLGA'?normalizarPeriodosFolga(p.periodos):[],horas=p.tipo==='FOLGA'?totalMinutosFolga(periodos)/60:null;
      if(p.tipo==='FOLGA'&&(horas!==p.horas||periodos[0]?.data!==inicio||periodos.at(-1)?.data!==fim))throw Error(`Pedido ${p.id}: confira o total e as datas dos blocos.`);
      if(existente&&(existente.usuario_id!==f.usuario_id||existente.tipo!==p.tipo||existente.inicio!==inicio||existente.fim!==fim))throw Error(`Pedido ${p.id}: os dados divergem do pedido existente.`);
      if(existente&&(existente.estado!==p.estado||existente.historico?.some(h=>h.quem!=='Importação do histórico'))){planos.push({p,existente,preservado:true});continue;}
      if(existente&&p.tipo==='FOLGA'&&(Number(existente.horas)!==horas||(existente.periodos?.length&&JSON.stringify(normalizarPeriodosFolga(existente.periodos))!==JSON.stringify(periodos))))throw Error(`Pedido ${p.id}: os horários divergem do pedido existente. Confira antes de alterar.`);
      const gestorAtual=existente?.gestor_id||f.gestor_id,gestor=pessoas.find(f=>f.usuario_id===gestorAtual&&f.ativo&&!f.excluido&&f.usuario_id!==candidatas[0].usuario_id)
        ||pessoas.find(g=>p.gestor_email&&normal(g.email)===normal(p.gestor_email)&&g.ativo&&!g.excluido&&g.usuario_id!==f.usuario_id)
        ||porMatricula(p.gestor_matricula).find(g=>g.ativo&&!g.excluido&&g.usuario_id!==f.usuario_id);
      const diretorAtual=existente?.diretor_id||f.diretor_id,diretor=pessoas.find(f=>f.usuario_id===diretorAtual&&f.ativo&&!f.excluido)||porMatricula(p.diretor_matricula)[0];
      if(!gestor&&p.estado==='PENDENTE_GESTOR')throw Error(`Pedido ${p.id}: falta identificar um gestor ativo diferente do solicitante.`);
      const conflitos=(await q.query("select id,tipo,periodos from rh_pedidos where usuario_id=$1 and estado not in ('RECUSADO','CANCELADO') and id<>$2 and inicio<=$4 and fim>=$3",[f.usuario_id,existente?.id||0,inicio,fim])).rows;
      if(conflitos.some(c=>c.tipo==='FERIAS'||p.tipo==='FERIAS'||c.periodos?.some(a=>periodos.some(b=>a.data===b.data&&a.blocos.some(h=>b.blocos.includes(h))))))throw Error(`Pedido ${p.id}: há outro pedido com ausência no mesmo período.`);
      const quando=new Date(p.solicitado_em);if(!Number.isFinite(quando.getTime()))throw Error(`Pedido ${p.id}: data da solicitação inválida.`);
      planos.push({p,f,origem,existente,inicio,fim,periodos,horas,gestor:gestor?.usuario_id||null,diretor:diretor?.usuario_id||null,quando:quando.toISOString()});
    }
    const resumo={pedidos:planos.length,novos:planos.filter(p=>!p.existente).length,ja_existiam:planos.filter(p=>p.existente).length,decididos_preservados:planos.filter(p=>p.preservado).length,aplicado:aplicar};
    if(!aplicar)return resumo;
    for(const x of planos){
      if(x.preservado)continue;
      const{p,f,existente}=x;
      const registros=[{quando:x.quando,quem:'Importação do histórico',acao:`Solicitação original ${p.id}; aguardando ${p.estado==='PENDENTE_RH'?'RH':'gestor'}.`}];
      if(p.rh_aprovou_em)registros.push({quando:p.rh_aprovou_em,quem:'Importação do histórico',acao:'RH aprovou na origem.',motivo:'Aprovado pela tela'});
      const observacao=p.observacao||'';
      let pid=existente?.id;
      if(existente){
        if(existente.historico?.some(h=>h.quem!=='Importação do histórico'))continue;
        const novos=registros.filter(r=>!existente.historico.some(h=>h.acao===r.acao&&h.quando===r.quando));
        if(!novos.length&&existente.gestor_id===x.gestor&&existente.diretor_id===x.diretor&&existente.observacao===observacao)continue;
        await q.query('update rh_pedidos set gestor_id=$2,diretor_id=$3,observacao=$4,periodos=$5,criado_em=$6,historico=historico||$7::jsonb,versao=versao+1,atualizado_em=now() where id=$1',[pid,x.gestor,x.diretor,observacao,JSON.stringify(x.periodos),x.quando,JSON.stringify(novos)]);
      }else{
        pid=(await q.query(`insert into rh_pedidos(usuario_id,tipo,inicio,fim,horas,horas_debito,motivo,estado,gestor_id,diretor_id,historico,observacao,periodos,criado_em,origem_legada,tipo_legado)
          values($1,$2,$3,$4,$5,$5,$6,$15,$7,$8,$9,$10,$11,$12,$13,$14) returning id`,[f.usuario_id,p.tipo,x.inicio,x.fim,x.horas,p.motivo||'',x.gestor,x.diretor,JSON.stringify(registros),observacao,JSON.stringify(x.periodos),x.quando,x.origem,p.tipo==='FERIAS'?'Férias':'Banco de Horas',p.estado])).rows[0].id;
      }
      await q.query("insert into auditoria(entidade,entidade_id,acao,motivo,depois) values('rh_pedido',$1,'IMPORTAR_PEDIDO','Pedido fornecido pelo RH; sem decisão nem débito de horas',$2)",[String(pid),JSON.stringify({origem:x.origem,estado:p.estado,horas:x.horas})]);
    }
    return resumo;
  });
}
