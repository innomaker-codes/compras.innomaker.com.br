import fs from 'node:fs';
const arquivo='public/js/telas/calendario-edicao.js';let t=fs.readFileSync(arquivo,'utf8');
const a=t.indexOf('export async function formEvento('),b=t.indexOf('export async function excluirItem',a);
if(a<0||b<0)throw Error('Formulário não encontrado.');
t=t.slice(0,a)+"export {formEvento} from './calendario-evento-form.js';\n\n"+t.slice(b);
t="import {formEvento} from './calendario-evento-form.js';\n"+t;
t=t.replace("export async function formFeriado(f = null, dataInicial = '') {","export async function formFeriado(f = null, dataInicial = '') {\n  if(!f)return formEvento(null,dataInicial);");
t=t.replace("titulo: f ? `Editar feriado: ${f.nome}` : 'Novo feriado'","titulo: `Editar feriado: ${f.nome}`");
fs.writeFileSync(arquivo,t);
