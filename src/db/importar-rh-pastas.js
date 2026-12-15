// Carga privada de vínculos fornecidos pelo RH. Não altera usuários nem permissões.
const normal=v=>String(v||'').normalize('NFD').replace(/\p{M}/gu,'').trim().toLowerCase();
const mat=v=>String(v||'').replace(/^0+/,'')||'0';
export async function importarPastasRh(db,pacote,{aplicar=false}={}){
  if(pacote?.versao!==1||!Array.isArray(pacote.pastas)||!pacote.pastas.length)throw Error('Carga de pastas inválida.');
  return db.tx(async q=>{
    const pessoas=(await q.query("select f.usuario_id,f.matricula,f.pasta_url,u.nome,u.email,u.ativo,u.excluido,x.dados->>'nome_completo' as nome_completo from rh_funcionarios f join usuarios u on u.id=f.usuario_id left join rh_fichas x on x.usuario_id=f.usuario_id")).rows,plano=[],usados=new Set();
    for(const p of pacote.pastas){
      if(usados.has(mat(p.matricula)))throw Error('Matrícula repetida na carga de pastas.');usados.add(mat(p.matricula));
      if(!/^https:\/\/drive\.google\.com\/drive\/folders\/[\w-]+$/.test(p.pasta_url))throw Error('Link de pasta inválido.');
      const achados=pessoas.filter(f=>mat(f.matricula)===mat(p.matricula));
      if(achados.length!==1||!achados[0].ativo||achados[0].excluido)throw Error(`Matrícula ${p.matricula}: resolva o vínculo com um cadastro ativo antes de importar a pasta.`);
      const f=achados[0];
      if(normal(f.email)!==normal(p.email)&&normal(f.nome_completo||f.nome)!==normal(p.nome))throw Error(`Matrícula ${p.matricula}: o nome/e-mail não confirma o funcionário. Nenhuma pasta foi alterada.`);
      if(f.pasta_url&&f.pasta_url!==p.pasta_url)throw Error(`Matrícula ${p.matricula}: já existe outra pasta cadastrada. Confira antes de substituir.`);
      plano.push({p,f});
    }
    if(aplicar)for(const{p,f}of plano){
      await q.query('update rh_funcionarios set pasta_url=$2,atualizado_em=now(),versao=versao+1 where usuario_id=$1 and pasta_url is distinct from $2',[f.usuario_id,p.pasta_url]);
      await q.query("insert into rh_fichas(usuario_id,dados) values($1,$2) on conflict(usuario_id) do update set dados=rh_fichas.dados||excluded.dados",[f.usuario_id,JSON.stringify({nome_completo:p.nome})]);
      await q.query("update rh_google_fila set estado='PENDENTE',tentativas=0 where usuario_id=$1 and tipo='PLANO_ESTUDO' and estado='ERRO'",[f.usuario_id]);
    }
    const resumo={funcionarios:plano.length,pastas_conferidas:plano.length,aplicado:aplicar};
    if(aplicar)await q.query("insert into auditoria(entidade,entidade_id,acao,motivo,depois) values('rh_pastas','carga','IMPORTAR','Vínculos de pastas e nomes completos fornecidos pelo RH',$1)",[JSON.stringify(resumo)]);
    return resumo;
  });
}
