// Gera apenas consultas de leitura. O código privado é enviado pelo SSH para stdin do Node no container.
import {readFile,writeFile} from 'node:fs/promises';
const pacote=JSON.parse(await readFile('data/importacao-rh/pacote-rh.json','utf8'));
if(pacote.versao!==1 || !pacote.funcionarios?.funcionarios?.length)throw Error('Pacote de RH inválido.');
const pessoas=pacote.funcionarios.funcionarios.map(p=>({matricula:p.matricula,nome:p.nome,email:p.email,cpf:p.cpf}));
const candidatosImportacaoRh=(await readFile('src/lib/rh-conciliacao.js','utf8')).replace(/^export /gm,'');
const literal=JSON.stringify(pessoas).replace(/[\u007f-\uffff]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
const codigo=`import {obterBanco} from './src/db/index.js';
${candidatosImportacaoRh}
const pessoas=${literal};
const db=await obterBanco();
try {
  const existentes=(await db.query(\`select u.id,u.nome,u.email,u.ativo,u.excluido,u.grupos,u.permissoes,f.matricula,f.ponto_id,x.cpf,
    (select count(*)::int from rh_pedidos p where p.usuario_id=u.id) as pedidos,
    (select count(*)::int from rh_planilhas p where p.usuario_id=u.id) as horarios,
    (select count(*)::int from rh_creditos c where c.usuario_id=u.id) as creditos,
    (select count(*)::int from rh_salarios s where s.usuario_id=u.id) as salarios
    from usuarios u left join rh_funcionarios f on f.usuario_id=u.id left join rh_fichas x on x.usuario_id=u.id\`)).rows;
  const planos=pessoas.map(p=>({p,candidatos:candidatosImportacaoRh(existentes,p,p.cpf)}));
  const ambiguos=planos.filter(p=>p.candidatos.length>1);
  console.log(JSON.stringify({somente_leitura:true,total_ativos:pessoas.length,sem_cadastro:planos.filter(p=>!p.candidatos.length).length,
    correspondencia_unica:planos.filter(p=>p.candidatos.length===1).length,conflitos:ambiguos.map(({p,candidatos})=>({matricula:p.matricula,nome_origem:p.nome,
      candidatos:candidatos.map(u=>({id:u.id,nome:u.nome,email:u.email,matricula:u.matricula,corresponde_por:u.correspondencias,
        ativo:u.ativo,excluido:u.excluido,cpf_confere:p.cpf&&u.cpf ? cpfChave(p.cpf)===cpfChave(u.cpf) : null,ponto_vinculado:Boolean(u.ponto_id),grupos:u.grupos,permissoes:u.permissoes,
        registros_rh:{pedidos:u.pedidos,horarios:u.horarios,creditos:u.creditos,salarios:u.salarios}}))}))},null,2));
} catch(e) {console.error(e.message);process.exitCode=1;} finally {await db.fechar();}
`;
await writeFile('data/importacao-rh/diagnosticar-servidor.mjs',codigo);
console.log('Diagnostico somente de leitura preparado. Nenhum cadastro foi alterado.');
