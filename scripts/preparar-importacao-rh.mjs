// Prepara a carga sem conectar ao banco. Dados pessoais ficam em data/ (fora do Git).
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { lerCsv } from './inspecionar-csv-rh.mjs';

export function dataBrasileira(valor) {
  const s = valor.trim();
  if (!s || /^\.{2,}$/.test(s)) return null;
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  if (!m) throw new Error('Data fora do formato DD/MM/AAAA.');
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  const n = Date.parse(`${iso}T00:00:00Z`);
  if (!Number.isFinite(n) || new Date(n).toISOString().slice(0, 10) !== iso) throw new Error('Data inexistente.');
  return iso;
}
export function valorBrasileiro(valor) {
  const s = valor.trim().replace(/^R\$\s*/, '').replace(/\s/g, '');
  if (!s) return null;
  if (!/^-?(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(s)) throw new Error('Valor monetário não reconhecido.');
  return Number(s.replaceAll('.', '').replace(',', '.'));
}
const normal = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
// Índices explícitos: existem três colunas com o mesmo título de órgão expedidor.
const TEXTO = { rg:9, rg_orgao:10, cnh:11, cnh_orgao:12, ctps:13, telefone:15, email_pessoal:16,
  cep:18, logradouro:19, bairro:20, cidade:21, uf:22, obs_salario:33, funcao:35, obs_funcionario:41,
  lattes:42, escolaridade:43, area_formacao:44, instituicao:45, coeficiente:46, matricula_academica:49,
  pix_chave:53, pix_banco:54, principais_funcoes:60, resumo:62 };

export function prepararFuncionarios(texto, ajustes = {}) {
  const { cabecalho, registros } = lerCsv(texto);
  const esperadas = { 0:'Matricula', 2:'Situação', 3:'Nome Completo', 8:'CPF', 24:'Data da matrícula*', 32:'SALÁRIO BRUTO', 38:'Horário de trabalho', 39:'Data de Efetivação', 50:'Email innomaker', 63:'employeeIdChronos' };
  for (const [i, nome] of Object.entries(esperadas)) if (cabecalho[i] !== nome) throw new Error(`Coluna ${Number(i) + 1}: esperado ${nome}. Confira o modelo do CSV.`);
  const pendencias = [];
  const vistos = new Map();
  const funcionarios = registros.map((r, i) => {
    if (normal(r[2]) === 'inativo') return null;
    const matricula = r[0].trim();
    const anotar = (campo, motivo) => pendencias.push({ linha:i + 2, matricula, campo, motivo });
    const ler = (campo, valor, fn) => { try { return fn(valor); } catch (e) { anotar(campo, e.message); return null; } };
    if (!matricula) anotar('matricula', 'Sem matrícula.');
    if (!r[3].trim()) anotar('nome', 'Sem nome.');
    const estado = normal(r[2]);
    if (!['ativo','inativo'].includes(estado)) anotar('situacao', 'Situação não reconhecida.');
    const emailCorporativo = r[50].trim().toLowerCase();
    const emailPessoal = r[16].trim().toLowerCase();
    const ajuste = ajustes[matricula] || {};
    const email = String(ajuste.email || emailCorporativo || emailPessoal).trim().toLowerCase();
    if (!email) anotar('email', 'Sem e-mail: manter histórico sem criar login fictício.');
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) anotar('email', 'Formato de e-mail inválido.');
    for (const [campo, valor] of [['matricula',matricula],['email',email],['cpf',r[8].replace(/\D/g,'')]]) {
      if (!valor) continue;
      const chave = `${campo}:${valor}`;
      if (vistos.has(chave)) anotar(campo, `Valor repetido na linha ${vistos.get(chave)}.`);
      else vistos.set(chave, i + 2);
    }
    const dados = Object.fromEntries(Object.entries(TEXTO).filter(([,indice]) => r[indice].trim()).map(([campo,indice]) => [campo,r[indice].trim()]));
    dados.nascimento = ler('nascimento', r[5], dataBrasileira);
    dados.fim_contrato = ler('fim_contrato', r[40], dataBrasileira);
    if (r[38].trim()) {
      const carga = /^(\d+)\s*horas?\s+(?:semanais|por\s+sem(?:ana|na))\s*$/i.exec(r[38].trim());
      if (carga && Number(carga[1]) <= 60) dados.carga_semanal = Number(carga[1]);
      else anotar('horario', 'Não representa carga semanal; não usar como jornada ou data de admissão.');
    }
    const auxilio = normal(r[25]);
    const vinculoSugerido = ajuste.vinculo || (/estagio|estagiario/.test(auxilio + ' ' + normal(r[35])) ? 'ESTAGIO' : /bolsa|bolsista/.test(auxilio) ? 'BOLSISTA' : null);
    if (vinculoSugerido && !['CLT','ESTAGIO','BOLSISTA','PJ'].includes(vinculoSugerido)) throw new Error(`Vínculo inválido no ajuste da matrícula ${matricula}.`);
    if (!vinculoSugerido) anotar('vinculo', 'Vínculo não definido pela coluna Auxílio; não assumir CLT.');
    const salario = ler('salario', r[32], valorBrasileiro);
    if (estado === 'inativo') anotar('desligamento', 'Situação inativa sem coluna de data de desligamento; não usar o fim previsto do contrato como desligamento.');
    return { linha:i + 2, matricula, nome:r[3].trim(), situacao:r[2].trim(), email, email_corporativo:emailCorporativo,
      cpf:r[8].trim(), departamento:r[36].trim(), setor:r[37].trim(), vinculo_sugerido:vinculoSugerido,
      admissao:ler('data_matricula',r[24],dataBrasileira), banco_inicio:ler('data_matricula',r[24],dataBrasileira),
      efetivacao:ler('data_efetivacao',r[39],dataBrasileira),
      salario, dados, referencias:{ drive:r[47], horario:r[48], registros:r[51], foto:r[55], termo:r[56], imagem:r[57], chronos:r[63] },
      // Mantém integralmente todos os campos, inclusive os repetidos ou ainda sem equivalente no cadastro.
      origem:r };
  }).filter(Boolean);
  const contagem = (fn) => funcionarios.filter(fn).length;
  return { versao:1, sha256:createHash('sha256').update(texto).digest('hex'), cabecalho, funcionarios, pendencias,
    resumo:{ total_origem:registros.length, total:funcionarios.length, ativos:contagem(f=>normal(f.situacao)==='ativo'), inativos_ignorados:registros.filter(r=>normal(r[2])==='inativo').length,
      sem_email:contagem(f=>!f.email), horarios_invalidos:pendencias.filter(p=>p.campo==='horario').length,
      pendencias:pendencias.length, gravado_no_banco:false } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [arquivo, pasta = 'data/importacao-rh'] = process.argv.slice(2);
  if (!arquivo) throw new Error('Uso: node scripts/preparar-importacao-rh.mjs <funcionarios.csv> [pasta de saída]');
  let ajustes = {};
  try { ajustes = JSON.parse(await readFile(path.join(pasta, 'ajustes.json'),'utf8')); }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
  const carga = prepararFuncionarios(await readFile(arquivo,'utf8'), ajustes);
  await mkdir(pasta,{recursive:true});
  await writeFile(path.join(pasta,'funcionarios-preparados.json'), JSON.stringify(carga,null,2));
  console.log(JSON.stringify(carga.resumo,null,2));
}
