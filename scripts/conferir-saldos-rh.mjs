// Conferência somente de leitura: não configura virada, crédito inicial ou créditos.
import fs from 'node:fs';
import {obterBanco} from '../src/db/index.js';
import {dadosDoBanco} from '../src/routes/rh.js';
const normal=v=>String(v||'').replace(/^0+/,'');
const referencia=JSON.parse(fs.readFileSync('data/importacao-rh/saldos-referencia-2026-12-15.json','utf8'));
const fonte=JSON.parse(fs.readFileSync('data/importacao-rh/xlsx-novo-fontes.json','utf8'));
if(!fonte.Saldos?.values)throw Error('Extraia também a aba Saldos do XLSX de origem para conferir.');
const[h,...rs]=fonte.Saldos.values,originais=rs.map(r=>Object.fromEntries(h.map((k,i)=>[k,r[i]])));
const db=await obterBanco();
try{
  const pessoas=(await db.query("select f.*,coalesce(nullif(x.dados->>'nome_completo',''),u.nome) as nome,u.ativo,u.email,f.readmitido_em::text as readmitido_em from rh_funcionarios f join usuarios u on u.id=f.usuario_id left join rh_fichas x on x.usuario_id=f.usuario_id")).rows;
  const resultado=[];
  for(const r of referencia){
    const[horas,minutos]=r.saldo.split(':').map(Number),esperado=horas*60+minutos;
    const origem=originais.filter(s=>normal(s.Matricula)===normal(r.matricula));
    if(origem.length>1)throw Error(`Matrícula ${r.matricula}: saldo de origem ambíguo.`);
    const original=origem[0],decimal=original?Number(String(original.SaldoAtual).replace(',','.')):null;
    if(original&&!Number.isFinite(decimal))throw Error('Saldo de origem inválido.');
    const planilha=original?Math.round(decimal*60):null,pessoa=pessoas.find(p=>normal(p.matricula)===normal(r.matricula));
    const sistema=pessoa?await dadosDoBanco(db,pessoa,'2026-12-01','2026-12-15'):null;
    resultado.push({...r,esperado_min:esperado,planilha_min:planilha,confere_planilha:planilha==null?null:planilha===esperado,atualizado_origem:original?.UltimaAtualizacao||null,
      sistema_min:sistema?.saldo??null,confere_sistema:sistema?Math.abs(sistema.saldo-esperado)<.001:null,cadastro_no_sistema:Boolean(pessoa),ponto_vinculado:Boolean(pessoa?.ponto_id)});
  }
  fs.writeFileSync('data/importacao-rh/conferencia-saldos-2026-12-15.json',JSON.stringify({referencia:'2026-12-15',arquivo:fonte._arquivo,somente_leitura:true,resultado},null,2));
  console.log(JSON.stringify({referencia:'2026-12-15',confere_planilha:resultado.filter(r=>r.confere_planilha===true).length,sem_linha_planilha:resultado.filter(r=>r.confere_planilha===null).map(r=>r.matricula),diferem_sistema:resultado.filter(r=>r.confere_sistema===false).length,fora_do_cadastro:resultado.filter(r=>!r.cadastro_no_sistema).map(r=>r.matricula),resultado},null,2));
}finally{await db.fechar();}
