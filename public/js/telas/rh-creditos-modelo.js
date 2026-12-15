export const TIPOS_CREDITO_RH=['Banco de horas manual','Trabalho em final de semana','Trabalho em feriado','Hora extra autorizada','Compensação autorizada','Ajuste administrativo','Outro'];
export function minutosCredito(v){
  const m=/^\s*([+-]?)(\d{1,5})(?:h|:)([0-5]\d)\s*$/i.exec(String(v??''));
  if(!m)throw Error('Informe as horas como +9h48 ou -1h30.');
  const n=(Number(m[2])*60+Number(m[3]))*(m[1]==='-'?-1:1);
  if(Math.abs(n)>600000)throw Error('O lançamento ultrapassa o limite de horas.');
  return n;
}
export const quantidadeCredito=m=>`${m<0?'-':'+'}${Math.floor(Math.abs(m)/60)}h${String(Math.abs(m)%60).padStart(2,'0')}`;
