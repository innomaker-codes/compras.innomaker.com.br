// Verifica login e leitura no PontoFácil. Não altera nenhuma batida nem expõe a senha.
import {clientePontoFacil} from '../src/lib/pontofacil-cliente.js';
try{
  const {PONTO_URL:url,PONTO_USUARIO:usuario,PONTO_SENHA:senha}=process.env;
  if(!url||!usuario||!senha)throw Error('Preencha PONTO_URL, PONTO_USUARIO e PONTO_SENHA no arquivo de ambiente.');
  const cliente=clientePontoFacil({url:url.replace(/\/+$/,''),usuario,senha});
  const pessoas=await cliente.pessoas();
  const batidas=await cliente.batidas();
  console.log(JSON.stringify({conexao:'OK',pessoas:Array.isArray(pessoas)?pessoas.length:null,batidas:Array.isArray(batidas)?batidas.length:null}));
}catch(e){console.error(`[Ponto] ${e.message}`);process.exitCode=1;}
