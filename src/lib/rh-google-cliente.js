import crypto from 'node:crypto';

export const CADASTRO_RH_GOOGLE={id:'1_gZ9iK6feO4mrlGL6ZwP2b7LyiS8MSZeYO-FvMiQTHY',gid:1940454314};
const normal=v=>String(v||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
const mat=v=>String(v||'').replace(/^0+/,'')||'0';
const coluna=n=>{let s='';for(n++;n;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s;};
export function clienteGoogleRh(credencial,{buscar=fetch}={}){
  if(!credencial?.client_id||!credencial.client_secret||!credencial.refresh_token)throw Error('Configure a conexão autorizada do Google no servidor.');
  let token='',vence=0;
  async function acesso(){
    if(token&&Date.now()<vence)return token;
    const r=await buscar('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:credencial.client_id,client_secret:credencial.client_secret,refresh_token:credencial.refresh_token,grant_type:'refresh_token'}),signal:AbortSignal.timeout(30000)});
    const d=await r.json().catch(()=>({}));if(!r.ok||!d.access_token)throw Error('A autorização do Google expirou ou foi recusada. Reconecte a conta do RH.');token=d.access_token;vence=Date.now()+Math.max(30,Number(d.expires_in||3600)-60)*1000;return token;
  }
  async function api(url,{method='GET',body,headers={},ausente=false}={}){
    let r;try{r=await buscar(url,{method,headers:{Authorization:`Bearer ${await acesso()}`,...headers},body,signal:AbortSignal.timeout(60000)});}catch(e){if(e.message.startsWith('A autorização'))throw e;throw Error('Não foi possível confirmar a comunicação com o Google. A operação permanece pendente.');}
    if(ausente&&r.status===404)return null;
    if(!r.ok)throw Error(`O Google não confirmou a operação (HTTP ${r.status}). Confira autorização e acesso à planilha/pasta.`);
    try{return await r.json();}catch{throw Error('O Google não confirmou uma resposta válida. Confira a fila antes de repetir.');}
  }
  const sheets=`https://sheets.googleapis.com/v4/spreadsheets/${CADASTRO_RH_GOOGLE.id}`;
  const drive='https://www.googleapis.com/drive/v3/files';
  async function anexarFuncionario(f){
    const meta=await api(`${sheets}?fields=sheets(properties(sheetId,title,gridProperties))`),aba=meta.sheets?.find(s=>s.properties.sheetId===CADASTRO_RH_GOOGLE.gid)?.properties;
    if(!aba)throw Error('A aba oficial de Registros não foi encontrada. Confira a conexão do RH.');
    const nome=`'${aba.title.replaceAll("'","''")}'`,head=(await api(`${sheets}/values/${encodeURIComponent(`${nome}!A1:BQ1`)}`)).values?.[0]||[];
    const idx=h=>head.findIndex(v=>normal(v)===normal(h)),iMat=idx('Matricula'),iNome=idx('Nome Completo'),iEmail=idx('E-mail');
    if([iMat,iNome,iEmail].some(i=>i<0))throw Error('As colunas obrigatórias do cadastro oficial mudaram. Confira a planilha antes de sincronizar.');
    const total=Number(aba.gridProperties?.rowCount||1);if(total>100000)throw Error('O cadastro oficial exige uma conferência do intervalo antes de sincronizar.');
    const ranges=[iMat,iNome,iEmail].map(i=>`${nome}!${coluna(i)}2:${coluna(i)}${Math.max(2,total)}`),params=new URLSearchParams();for(const r of ranges)params.append('ranges',r);
    const listas=(await api(`${sheets}/values:batchGet?${params}`)).valueRanges?.map(r=>r.values||[])||[];
    const candidatos=[];for(let i=0;i<Math.max(...listas.map(l=>l.length),0);i++){
      const m=listas[0]?.[i]?.[0],n=listas[1]?.[i]?.[0],e=listas[2]?.[i]?.[0];
      if(mat(m)===mat(f.matricula)||String(e||'').toLowerCase().split(/[\s,;]+/).includes(f.email.toLowerCase()))candidatos.push({linha:i+2,matricula:m,nome:n,email:e});
    }
    if(candidatos.length){
      if(candidatos.length!==1)throw Error('Mais de uma linha corresponde ao funcionário no cadastro oficial. Confira o vínculo antes de repetir.');
      const c=candidatos[0],mesmoEmail=String(c.email||'').toLowerCase().split(/[\s,;]+/).includes(f.email.toLowerCase());
      if(mat(c.matricula)!==mat(f.matricula)||(!mesmoEmail&&normal(c.nome)!==normal(f.nome)))throw Error('A matrícula corresponde a outro cadastro na planilha oficial. Resolva o vínculo antes de repetir.');
      return{existente:true,linha:c.linha,url:`https://docs.google.com/spreadsheets/d/${CADASTRO_RH_GOOGLE.id}/edit#gid=${CADASTRO_RH_GOOGLE.gid}`};
    }
    const row=Array(head.length).fill(''),d=f.dados||{},colocar=(h,v)=>{const i=idx(h);if(i>=0&&v!=null)row[i]=String(v);};
    for(const [h,v]of Object.entries({'Matricula':f.matricula,'Situação':'Ativo','Nome Completo':f.nome,'E-mail':f.email,'Email innomaker':f.email,'CPF':f.cpf,'Sexo':d.sexo,'Data Nascimento':d.nascimento,'Telefone de contato':d.telefone,'CEP':d.cep,'Endereço':d.logradouro,'Bairro':d.bairro,'Cidade':d.cidade,'Estado':d.uf,'Data da matrícula*':f.admissao,'Data de Efetivação':f.efetivacao,'Função':f.cargo,'Departamento':f.departamento,'Setor':f.setor,'Horário de trabalho':d.carga_semanal?`${d.carga_semanal} horas semanais`:'','DRIVE':f.pasta_url,'employeeIdChronos':f.ponto_id,'Curriculo lattes':d.lattes,'Grau de instrução':d.escolaridade,'Área de Formação':d.area_formacao,'Instituição de ensino':d.instituicao,'CR':d.coeficiente,'Matricula - UFF':d.matricula_academica,'Nº do PIX':d.pix_chave,'Banco do pix':d.pix_banco,'Observação do Funcionário':d.obs_funcionario,'Principais funções':d.principais_funcoes,'Resumo':d.resumo}))colocar(h,v);
    const r=await api(`${sheets}/values/${encodeURIComponent(`${nome}!A1:${coluna(head.length-1)}${Math.max(1,total)}`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({majorDimension:'ROWS',values:[row]})});
    if(!r.updates?.updatedRange)throw Error('O Google não confirmou a nova linha. Confira o cadastro antes de repetir.');
    const ver=(await api(`${sheets}/values/${encodeURIComponent(r.updates.updatedRange)}`)).values?.[0];
    if(!ver||mat(ver[iMat])!==mat(f.matricula)||normal(ver[iNome])!==normal(f.nome)||String(ver[iEmail]).toLowerCase()!==f.email.toLowerCase())throw Error('A conferência da nova linha falhou. Confira o cadastro oficial antes de repetir.');
    return{existente:false,intervalo:r.updates.updatedRange,url:`https://docs.google.com/spreadsheets/d/${CADASTRO_RH_GOOGLE.id}/edit#gid=${CADASTRO_RH_GOOGLE.gid}`};
  }
  async function gerarId(){return (await api(`${drive}/generateIds?count=1&space=drive`)).ids?.[0];}
  async function enviarPlano({id,pasta,nome,conteudo,documentoId}){
    const m=/\/folders\/([\w-]+)/.exec(pasta);if(!m)throw Error('Cadastre a pasta do funcionário antes de enviar o plano.');
    const folder=m[1],info=await api(`${drive}/${encodeURIComponent(folder)}?fields=id,mimeType,capabilities`);
    if(info.mimeType!=='application/vnd.google-apps.folder'||info.capabilities?.canAddChildren===false)throw Error('A conta do RH não pode gravar na pasta do funcionário. Confira o compartilhamento.');
    let existente=await api(`${drive}/${encodeURIComponent(id)}?fields=id,name,md5Checksum,parents,webViewLink,appProperties`,{ausente:true});
    if(!existente){
      const boundary=`compras_${crypto.randomUUID()}`,meta={id,name:nome,parents:[folder],appProperties:{comprasDocumentoRh:String(documentoId)}};
      const body=Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: application/pdf\r\n\r\n`),conteudo,Buffer.from(`\r\n--${boundary}--\r\n`)]);
      await api('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',{method:'POST',body,headers:{'Content-Type':`multipart/related; boundary=${boundary}`}});
      existente=await api(`${drive}/${encodeURIComponent(id)}?fields=id,name,md5Checksum,parents,webViewLink,appProperties`);
    }
    if(existente.md5Checksum!==crypto.createHash('md5').update(conteudo).digest('hex')||!existente.parents?.includes(folder)||existente.appProperties?.comprasDocumentoRh!==String(documentoId))throw Error('O arquivo do Google não corresponde ao plano enviado. Confira a integração antes de repetir.');
    return{id:existente.id,url:existente.webViewLink||`https://drive.google.com/file/d/${id}/view`,nome:existente.name};
  }
  return{anexarFuncionario,gerarId,enviarPlano};
}
