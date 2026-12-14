import {aulasDaTabelaPdf,lerAulasManuais} from './plano-estudo-grade.js';
export const MAX_PLANO_PDF=12*1024*1024;
export async function dadosPdfPlano(arquivo) {
  if(arquivo.size>MAX_PLANO_PDF)throw Error('Selecione um PDF de até 12 MB.');
  if(!/\.pdf$/i.test(arquivo.name)&&arquivo.type!=='application/pdf')throw Error('Selecione um arquivo PDF.');
  const bytes=new Uint8Array(await arquivo.arrayBuffer());
  if(new TextDecoder('ascii').decode(bytes.subarray(0,5))!=='%PDF-')throw Error('O arquivo selecionado não é um PDF válido.');
  return bytes;
}
async function carregarPdf() {
  const pdf=await import('/vendor/pdfjs/pdf.min.mjs');
  pdf.GlobalWorkerOptions.workerSrc='/vendor/pdfjs/pdf.worker.min.mjs';
  return pdf;
}
export async function lerAulasPdf(arquivo,{biblioteca=carregarPdf}={}) {
  const dados=await dadosPdfPlano(arquivo),{getDocument}=await biblioteca();
  const tarefa=getDocument({data:dados,isEvalSupported:false,disableFontFace:true,verbosity:0});
  let pdf;
  try {
    pdf=await tarefa.promise;
    if(pdf.numPages>15)throw Error('O PDF tem mais de 15 páginas. Envie apenas as páginas do horário ou informe as aulas manualmente.');
    const aulas=[];
    for(let n=1;n<=pdf.numPages;n++)aulas.push(...aulasDaTabelaPdf((await (await pdf.getPage(n)).getTextContent()).items));
    if(!aulas.length)throw Error('Não identifiquei horários no PDF. Digite as aulas no campo de conferência, uma por linha.');
    return aulas;
  } catch(e) {
    if(e.name==='PasswordException')throw Error('O PDF está protegido por senha. Envie um PDF sem senha ou informe as aulas manualmente.');
    if(e.name==='InvalidPDFException')throw Error('Não foi possível ler este PDF. Confira o arquivo ou informe as aulas manualmente.');
    throw e;
  } finally { await tarefa.destroy(); }
}
export async function lerPlanoEstudo({texto='',arquivo,biblioteca}) {
  if(texto.trim())return lerAulasManuais(texto);
  if(arquivo)return lerAulasPdf(arquivo,{biblioteca});
  throw Error('Selecione o PDF do plano de estudo ou digite as aulas no campo de conferência.');
}
