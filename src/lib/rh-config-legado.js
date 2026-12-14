// Referências do CSV 01_Config_Links. Cadastrar uma referência não ativa sincronização automática.
export const CONFIGS_RH_LEGADO = Object.fromEntries([
  ['FUNCIONARIOS_SPREADSHEET_ID','Planilha de funcionários'],['FUNCIONARIOS_SHEET_NAME','Aba de funcionários'],
  ['FOLGAS_SPREADSHEET_ID','Planilha de solicitações'],['FOLGAS_SHEET_NAME','Aba de solicitações'],
  ['CALENDARIO_SPREADSHEET_ID','Planilha de calendário'],['CALENDARIO_SHEET_NAME','Aba de calendário'],
  ['RELATORIO_FOLDER_NAME','Pasta de relatórios do banco'],['ESCALA_WORK_COLOR','Cor de trabalho na escala'],
  ['ESCALA_RANGE','Intervalo da escala'],['HORAS_POR_CELULA','Horas por célula'],['ABA_DIAS_UTEIS','Aba de dias úteis'],
].map(([chave,rotulo])=>[chave,{rotulo:`RH · ${rotulo}`,tipo:'texto',ajuda:'Referência da planilha antiga para importações. Não ativa conexão automática com o Google.'}]));
export function validarReferenciaRh(chave, valor) {
  const s=String(valor ?? '').trim();
  if (!CONFIGS_RH_LEGADO[chave] || !s || s.length>160) throw new Error('Referência de RH inválida.');
  if (chave.endsWith('SPREADSHEET_ID') && !/^[\w-]{20,100}$/.test(s)) throw new Error('ID da planilha inválido.');
  if (chave==='ESCALA_WORK_COLOR' && !/^#[a-f\d]{6}$/i.test(s)) throw new Error('Cor da escala inválida.');
  if (chave==='ESCALA_RANGE' && !/^[A-Z]{1,3}[1-9]\d*:[A-Z]{1,3}[1-9]\d*$/.test(s)) throw new Error('Intervalo da escala inválido.');
  if (chave==='HORAS_POR_CELULA' && !(Number(s.replace(',','.'))>0 && Number(s.replace(',','.'))<=24)) throw new Error('Horas por célula inválidas.');
  return s;
}
