import {createHash} from 'node:crypto';
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const normalizarMatricula=v=>String(v??'').trim().replace(/^0+/,'')||'0';
const dataValida=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
export function validarGradesRh(pacote){
  if(pacote?.versao!==1||!Array.isArray(pacote.grades)||!pacote.grades.length||!Array.isArray(pacote.pendencias)||pacote.pendencias.length)throw Error('Resolva as pendências das grades antes de importar.');
  const matriculas=new Set();
  return pacote.grades.map(g=>{
    const matricula=normalizarMatricula(g.matricula);
    if(!/^[1-9]\d*$/.test(matricula)||matriculas.has(matricula))throw Error('Matrícula inválida ou repetida nas grades.');matriculas.add(matricula);
    if(!dataValida(g.inicio)||g.fim!=null&&(!dataValida(g.fim)||g.fim<g.inicio))throw Error(`Matrícula ${g.matricula}: vigência inválida.`);
    if(!dataValida(g.referencia)||g.inicio>g.referencia||g.fim&&g.fim<g.referencia)throw Error(`Matrícula ${g.matricula}: a grade não está vigente na data de referência.`);
    if(!/^https:\/\/docs\.google\.com\/spreadsheets\/d\/[\w-]+\/edit#gid=\d+$/.test(g.fonte_url))throw Error(`Matrícula ${g.matricula}: fonte da grade inválida.`);
    if(!g.blocos||Array.isArray(g.blocos)||typeof g.blocos!=='object'||Object.keys(g.blocos).length>336)throw Error('Grade inválida.');
    const minutos=Object.fromEntries([0,1,2,3,4,5,6].map(d=>[d,0]));
    for(const[k,tipo]of Object.entries(g.blocos)){
      if(!/^[0-6]-([01]\d|2[0-3]):(00|30)$/.test(k)||!['T','A','E'].includes(tipo))throw Error(`Matrícula ${g.matricula}: bloco inválido.`);
      if(tipo==='T')minutos[k[0]]+=30;
    }
    if(!Object.values(minutos).some(m=>m>0)||![0,1,2,3,4,5,6].every(d=>Number.isInteger(g.minutos?.[d])&&g.minutos[d]===minutos[d]))throw Error(`Matrícula ${g.matricula}: grade diverge dos totais por dia.`);
    const assinatura={matricula:g.matricula,inicio:g.inicio,fim:g.fim,blocos:Object.fromEntries(Object.entries(g.blocos).sort(([a],[b])=>a.localeCompare(b))),fonte_url:g.fonte_url};
    return{...g,blocos:assinatura.blocos,origem:`google-rh:grade:${hash(assinatura)}`};
  });
}

export async function importarGradesRh(db,pacote,{aplicar=false}={}){
  const grades=validarGradesRh(pacote),digest=hash({tipo:'grades-relogio',grades});
  return db.tx(async q=>{
    const pessoas=(await q.query('select f.usuario_id,f.matricula,u.ativo,u.excluido from rh_funcionarios f join usuarios u on u.id=f.usuario_id')).rows;
    const plano=[];
    for(const g of grades){
      const candidatos=pessoas.filter(p=>normalizarMatricula(p.matricula)===normalizarMatricula(g.matricula));
      if(candidatos.length!==1||!candidatos[0].ativo||candidatos[0].excluido)throw Error(`Matrícula ${g.matricula}: falta vínculo único com um funcionário ativo. Nenhum cadastro será criado ou conciliado automaticamente.`);
      const uid=candidatos[0].usuario_id;
      const existente=(await q.query("select id,usuario_id,vigencia::text as inicio,vigencia_fim::text as fim,blocos,minutos_dia,to_jsonb(rh_planilhas)->>'excluido_em' as excluido_em from rh_planilhas where origem_legada=$1",[g.origem])).rows[0];
      if(existente?.excluido_em)throw Error('Esta grade foi excluída pelo RH. A importação não pode restaurá-la automaticamente.');
      if(existente&&(existente.usuario_id!==uid||existente.inicio!==g.inicio||existente.fim!==g.fim||existente.minutos_dia!=null||JSON.stringify(Object.entries(existente.blocos).sort())!==JSON.stringify(Object.entries(g.blocos).sort())))throw Error('Uma grade já importada diverge do pacote. Confira antes de substituir.');
      // Não deixa uma grade manual mais recente esconder silenciosamente a importação.
      const posteriores=(await q.query("select id from rh_planilhas where usuario_id=$1 and vigencia>$2 and vigencia<=$3 and (vigencia_fim is null or vigencia_fim>=$3) and origem_legada is distinct from $4 and to_jsonb(rh_planilhas)->>'excluido_em' is null limit 1",[uid,g.inicio,g.referencia,g.origem])).rows;
      if(posteriores.length)throw Error(`Matrícula ${g.matricula}: existe uma versão com início mais recente. Confira a vigência antes de importar.`);
      plano.push({g,uid,existente});
    }
    const resumo={funcionarios:plano.length,grades_novas:plano.filter(p=>!p.existente).length,ja_importadas:plano.filter(p=>p.existente).length,aplicado:aplicar};
    if(!aplicar)return resumo;
    for(const {g,uid,existente}of plano){
      if(existente)continue;
      await q.query(`insert into rh_planilhas(usuario_id,periodo,vigencia,vigencia_fim,blocos,minutos_dia,rotulo,plano,fonte_url,origem_legada)
        values($1,$2,$3,$4,$5,null,$6,'[]',$7,$8)`,[uid,`${g.inicio.slice(0,4)}.${Number(g.inicio.slice(5,7))<=6?1:2}`,g.inicio,g.fim,JSON.stringify(g.blocos),`Grade importada · ${g.aba}`,g.fonte_url,g.origem]);
    }
    for(const {g,uid}of plano){
      const atual=(await q.query("select origem_legada from rh_planilhas where usuario_id=$1 and vigencia<=$2 and (vigencia_fim is null or vigencia_fim>=$2) and to_jsonb(rh_planilhas)->>'excluido_em' is null order by vigencia desc,id desc limit 1",[uid,g.referencia])).rows[0];
      if(atual?.origem_legada!==g.origem)throw Error(`Matrícula ${g.matricula}: outra versão está vigente. A grade importada não pode ficar escondida por uma versão mais recente.`);
    }
    resumo.grades_conferidas=plano.length;
    await q.query('insert into rh_importacoes(digest,resumo,origem) values($1,$2,$3) on conflict(digest) do nothing',[digest,JSON.stringify(resumo),JSON.stringify(pacote)]);
    if(resumo.grades_novas)await q.query("insert into auditoria(entidade,entidade_id,acao,motivo,depois) values('rh_importacao',$1,'IMPORTAR','Grades semanais individuais mais recentes, conciliadas com os totais e vigências existentes',$2)",[digest,JSON.stringify(resumo)]);
    return resumo;
  });
}
