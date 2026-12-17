import {dataISO} from '../lib/http.js';
const mat=v=>String(v||'').replace(/^0+/,'');
const normal=v=>String(v||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
export async function importarSaldosOficiaisRh(db,fechamento,{aplicar=false}={}){
  if(fechamento?.versao!==1||!Array.isArray(fechamento.saldos)||!fechamento.saldos.length)throw Error('Fechamento oficial inválido.');
  const data=dataISO(fechamento.data,'Fechamento'),virada=dataISO(fechamento.virada,'Início da apuração');
  if(Date.parse(virada)-Date.parse(data)!==86400000)throw Error('A apuração deve iniciar no dia seguinte ao fechamento.');
  return db.tx(async q=>{
    const pessoas=(await q.query("select f.usuario_id,f.matricula,f.registra_ponto,u.nome,u.email,coalesce(nullif(x.dados->>'nome_completo',''),u.nome) as nome_completo from rh_funcionarios f join usuarios u on u.id=f.usuario_id left join rh_fichas x on x.usuario_id=f.usuario_id")).rows;
    const vistos=new Set(),plano=[];
    for(const r of fechamento.saldos){
      const m=mat(r.matricula);if(!/^\d+$/.test(m)||vistos.has(m))throw Error('Matrícula inválida ou repetida no fechamento.');vistos.add(m);
      const h=/^(-?)(\d{1,5}):([0-5]\d)$/.exec(r.saldo||'');if(!h)throw Error(`Matrícula ${m}: saldo precisa estar em horas e minutos.`);
      const minutos=(Number(h[2])*60+Number(h[3]))*(h[1]?-1:1),ps=pessoas.filter(p=>mat(p.matricula)===m);
      const nomes=[r.nome,...(r.nomes_aceitos||[])].map(normal);
      if(ps.length>1||ps[0]&&(!nomes.includes(normal(ps[0].nome_completo))||r.email&&normal(ps[0].email)!==normal(r.email)))throw Error(`Matrícula ${m}: identidade divergente no fechamento.`);
      if(ps[0]?.registra_ponto===false&&minutos!==0)throw Error(`Matrícula ${m}: não registra ponto e não pode receber saldo de banco.`);
      const antes=(await q.query('select * from rh_saldos_oficiais where data=$1 and matricula=$2',[data,m])).rows[0];
      if(antes&&(antes.saldo_min!==minutos||normal(antes.nome)!==normal(r.nome)||antes.usuario_id!=null&&ps[0]&&antes.usuario_id!==ps[0].usuario_id))throw Error(`Matrícula ${m}: já há outro saldo oficial nessa data. Confira antes de substituir.`);
      plano.push({matricula:m,nome:r.nome,usuario_id:ps[0]?.usuario_id||null,minutos,antes});
    }
    const resumo={data,virada,saldos:plano.length,vinculados:plano.filter(p=>p.usuario_id).length,sem_cadastro:plano.filter(p=>!p.usuario_id).map(p=>({matricula:p.matricula,nome:p.nome,saldo_min:p.minutos})),aplicado:aplicar};
    if(!aplicar)return resumo;
    for(const p of plano)await q.query(`insert into rh_saldos_oficiais(data,virada,matricula,nome,usuario_id,saldo_min,origem) values($1,$2,$3,$4,$5,$6,$7)
      on conflict(data,matricula) do update set usuario_id=coalesce(rh_saldos_oficiais.usuario_id,excluded.usuario_id)`,[data,virada,p.matricula,p.nome,p.usuario_id,p.minutos,'Tabela de saldos confirmada pelo RH na conversa']);
    await q.query("insert into configuracoes(chave,valor) values('rh_banco_virada',$1) on conflict(chave) do update set valor=excluded.valor,atualizado_em=now()",[JSON.stringify(virada)]);
    if(plano.some(p=>!p.antes))await q.query("insert into auditoria(entidade,entidade_id,acao,motivo,depois) values('rh_fechamento',$1,'IMPORTAR','Saldos oficiais confirmados pelo RH; créditos anteriores já incluídos',$2)",[data,JSON.stringify(resumo)]);
    return resumo;
  });
}
