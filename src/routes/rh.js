// RH (docs/rh.md): funcionários, salário, jornada, ponto, banco de horas, pedidos (férias, folga,
// atestado, prova) e a folha do mês.
//  - RH e ADM editam o banco de todos. Gestores consultam todos; funcionários consultam o próprio.
//    Aprovações de ponto e de pedidos mantêm a regra de não aprovar o próprio pedido.
//  - Ponto: as batidas vêm do PontoFácil (src/lib/ponto.js). RH/ADM registram por outras pessoas;
//    o próprio ponto sempre exige outro gerente/diretor do RH, inclusive para RH e Admin.
//  - Banco de Horas fica em Minhas: cada pessoa vê o próprio, gestores veem todos e RH/ADM editam todos.
//    Os pedidos continuam com seu fluxo de aprovação.
//  - Pedidos: Férias RH → Gestor → Diretor; Folga RH → Gestor (desconta do banco na aprovação final);
//    Atestado só o RH; Prova só o Gestor. Em férias/folga, a etapa do próprio solicitante é dispensada;
//    a falta de gerente/diretor configurado mantém a etapa pendente.
//    Gestor e Diretor são o Gerente e o Diretor do departamento (centro de custo marcado como departamento
//    pelo ADM, decisão de 14/12/2026); a mesma pessoa nos dois aprova uma vez só.
//  - Remuneração: uma ou mais fontes (nome + valor); a soma é o salário bruto. Na folha, cada fonte vira
//    uma conta a pagar no Financeiro.
//  - Folha: o RH gera no fim do mês; aprova o centro de custo marcado em ADM › Centros de custo: o Gerente
//    primeiro e o Diretor depois (sem centro marcado, o ADM). Aprovada, o Financeiro recebe um título por
//    pessoa em Contas a pagar. Só entra quem tem salário cadastrado.
import { Router } from 'express';
import { obterBanco, comoSistema } from '../db/index.js';
import { mutacao } from '../lib/mutacao.js';
import {
  erro, texto, textoLongo, id, idOpcional, bool, decimal, dataISO, opcao, versao, hojeISO,
} from '../lib/http.js';
import { pode, exigir, idsComArea } from '../lib/auth.js';
import {
  bancoDeHoras, minutosDe, somarDias, jornadaNaData, minutosPrevistos, limiteProva,ofertaAusenciaNaData, primeiraBatidaDoBanco,
} from '../lib/rh-banco.js';
import { marcacoesDoPonto, sincronizarPonto, statusPonto } from '../lib/ponto.js';
import {rotasRHPonto,AJUSTE_SQL} from './rh-ponto.js';
import {conferirDiaPonto} from '../lib/rh-ponto-conferencia.js';
import {marcarAlteracoesBanco} from '../lib/rh-banco-alteracoes.js';
import {emBrasilia} from '../lib/pontofacil.js';
import {proximaMatricula,pastaFuncionario,enfileirarCadastroRh} from '../lib/rh-cadastro.js';
import { emitir } from '../lib/realtime.js';
import { datasDeFeriado } from '../lib/feriados.js';
import { calendarioDeTrabalho } from '../lib/cronograma.js';
import { garantirTituloFolha } from '../lib/fin-real.js';
import { projetosAtingidos, TIPO_AUSENCIA } from '../lib/ausencias.js';
import { recalcular } from '../lib/engenharia.js';
import { garantirFuncionarios } from '../lib/rh-funcionarios.js';
import { jornadasDaPessoa, eventosNoPeriodo, eventosDaPessoa } from '../lib/rh-jornadas.js';
import { pontosDeFerias } from '../lib/rh-ferias.js';
import {podeSolicitarPor} from '../lib/rh-solicitante.js';
import {avaliarSolicitacaoRh} from '../lib/rh-pedido-elegibilidade.js';
import { enviarCartaFerias } from '../lib/rh-carta-ferias.js';
import {proximoEstadoPedido,responsaveisPedidoRh} from '../lib/rh-pedidos-fluxo.js';
import {destinatariosCalendarioRh} from '../lib/rh-destinatarios-calendario.js';
import {enviarConviteAusenciaRh} from '../lib/rh-convite-folga.js';
import { config } from '../config.js';
import {normalizarPeriodosFolga,totalMinutosFolga,linkComprovante} from '../../public/js/telas/solicitacao-rh-modelo.js';

// Ausência aprovada que atinge tarefas abertas da pessoa: o Gerente de cada projeto (o Diretor, se o
// ausente for o Gerente) é avisado para aprovar ou não a mudança das datas no cronograma.
async function avisarAusenciaNosProjetos(q, notificar, pedidoId) {
  for (const c of await projetosAtingidos(q, pedidoId)) {
    if (!c.decide_id) continue;
    const p = c.pedido;
    await notificar([c.decide_id], {
      titulo: `${TIPO_AUSENCIA[p.tipo]} de ${c.pessoa} atinge tarefas de ${c.nome}`,
      texto: `${br(p.inicio)}${p.fim !== p.inicio ? ` a ${br(p.fim)}` : ''}. Veja as novas datas e decida se o cronograma muda.`,
      link: `cronograma?id=${c.id}&ausencias=1`,
    });
  }
}

export const rotasRH = Router();

export const VINCULOS = ['CLT', 'ESTAGIO', 'PJ', 'BOLSISTA'];
export const MOTIVOS_DESLIGAMENTO = { DEMITIDO: 'demitido(a) pela empresa', PEDIU_DEMISSAO: 'pediu demissão', FIM_CONTRATO: 'fim de contrato', OUTRO: 'outro motivo' };
export const TIPOS_PEDIDO = { FERIAS: 'Férias', FOLGA: 'Folga do banco de horas', ATESTADO: 'Atestado', PROVA: 'Dia de prova' };
const DIAS_FERIAS = 15;
const ehRH = (user) => pode(user, 'rh');
const exigirRH = exigir('rh');
const br = (iso) => String(iso).slice(0, 10).split('-').reverse().join('/');
const horasTxt = (min) => `${min < 0 ? '−' : ''}${Math.floor(Math.abs(min) / 60)}h${String(Math.abs(min) % 60).padStart(2, '0')}`;

async function funcionarioOu404(q, usuarioId) {
  const f = (await q.query(
    `select f.*, f.admissao::text as admissao, f.efetivacao::text as efetivacao, f.desligamento::text as desligamento, f.banco_inicio::text as banco_inicio, f.readmitido_em::text as readmitido_em,
            u.nome, u.email, (u.ativo and not u.excluido) as usuario_ativo
       from rh_funcionarios f join usuarios u on u.id = f.usuario_id where f.usuario_id = $1`, [usuarioId],
  )).rows[0];
  if (!f) throw erro(404, 'Esta pessoa não tem cadastro de funcionário no RH.');
  return f;
}

// Gestores consultam o banco da empresa; RH e ADM também podem editar.
async function veBancoDaEquipe(q, user) {
  if (ehRH(user)) return true;
  return Boolean((await q.query(`select 1 where
    exists (select 1 from centros_custo where ativo and (pode_aprovar_por(gerente_id,$1) or pode_aprovar_por(diretor_id,$1)))
    or exists (select 1 from rh_funcionarios where pode_aprovar_por(gestor_id,$1) or pode_aprovar_por(diretor_id,$1))`, [user.id])).rows[0]);
}
async function exigirVerPessoa(q, user, usuarioId) {
  if (usuarioId !== user.id && !(await veBancoDaEquipe(q, user))) throw erro(403, 'Você pode consultar somente o seu banco de horas.');
}
function exigirAlterarPessoa(user) {
  if (!ehRH(user)) throw erro(403, 'Só o grupo Grupo_RH altera o RH.');
}

// Pessoa do PontoFácil escolhida no cadastro: precisa existir na cópia e não estar ligada a outro funcionário.
async function conferirPontoId(q, pontoId, usuarioId) {
  if (!pontoId) return;
  const p = (await q.query('select nome from rh_ponto_pessoas where id = $1', [pontoId])).rows[0];
  if (!p) throw erro(400, 'Essa pessoa não está no PontoFácil. Clique em "Atualizar agora" no Ponto e escolha de novo.');
  const outro = (await q.query(
    'select u.nome from rh_funcionarios f join usuarios u on u.id = f.usuario_id where f.ponto_id = $1 and f.usuario_id <> $2', [pontoId, usuarioId],
  )).rows[0];
  if (outro) throw erro(409, `${p.nome}, no PontoFácil, já está ligado a ${outro.nome}.`);
}

// ---------------- Funcionários ----------------

// Ficha do funcionário (como na Central de RH antiga; só o RH vê). Lista fechada de campos.
const CAMPOS_FICHA = {
  nome_social: ['Nome social', 140], telefone: ['Telefone', 20], email_pessoal: ['E-mail pessoal', 160],
  nascimento: ['Data de nascimento', 'data'], sexo: ['Sexo', ['Feminino', 'Masculino', 'Outro', 'Prefiro não informar']],
  rg: ['RG', 30], rg_orgao: ['Órgão expedidor / UF', 40], cnh: ['CNH', 30], cnh_orgao: ['Órgão expedidor da CNH', 40], ctps: ['CTPS', 40],
  tipo_sanguineo: ['Tipo sanguíneo', ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']], alergias: ['Alergias e observações de saúde', 1000],
  cep: ['CEP', 9], logradouro: ['Logradouro', 120], numero: ['Número', 20], complemento: ['Complemento', 120], bairro: ['Bairro', 120],
  cidade: ['Cidade', 120], uf: ['Estado (UF)', 2],
  funcao: ['Função', 120], fim_contrato: ['Fim do contrato', 'data'], carga_semanal: ['Carga horária semanal (h)', 'horas'],
  espaco_nuvem: ['Espaço na nuvem (GB)', 'numero'], principais_funcoes: ['Principais funções', 2000], resumo: ['Resumo profissional', 2000],
  escolaridade: ['Grau de instrução', 80], area_formacao: ['Área de formação', 120], instituicao: ['Instituição', 160],
  matricula_academica: ['Matrícula acadêmica', 40], coeficiente: ['Coeficiente de rendimento', 20], lattes: ['Currículo Lattes (link)', 'url'],
  nome_completo:['Nome completo',160],
  pix_chave: ['Chave PIX', 140], pix_banco: ['Banco do PIX', 80], obs_salario: ['Observações sobre salário ou bolsa', 1000],
  obs_funcionario: ['Observações do funcionário', 2000],
};
export const ROTULOS_FICHA = Object.fromEntries(Object.entries(CAMPOS_FICHA).map(([k, [r]]) => [k, r]));

function lerFicha(b) {
  const dados = {};
  for (const [k, [rotulo, regra]] of Object.entries(CAMPOS_FICHA)) {
    const v = b[k];
    if (v === undefined || v === null || v === '') continue;
    if (regra === 'data') dados[k] = dataISO(v, rotulo);
    else if (regra === 'horas') dados[k] = decimal(v, rotulo, { min: 0, max: 60 });
    else if (regra === 'numero') dados[k] = decimal(v, rotulo, { min: 0, max: 100000 });
    else if (regra === 'url') {
      const s = texto(v, rotulo, { max: 300 });
      if (!/^https?:\/\/\S+$/i.test(s)) throw erro(400, `"${rotulo}" precisa ser um link que começa com https://.`);
      dados[k] = s;
    } else if (Array.isArray(regra)) dados[k] = opcao(v, regra, rotulo);
    else dados[k] = regra > 200 ? textoLongo(v, rotulo, { max: regra }) : texto(v, rotulo, { max: regra });
  }
  if (dados.email_pessoal && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(dados.email_pessoal)) throw erro(400, 'E-mail pessoal inválido.');
  if (dados.uf) dados.uf = dados.uf.toUpperCase();
  return dados;
}

// CPF: dígitos verificadores (módulo 11); guarda no formato 000.000.000-00.
export function lerCpf(valor) {
  const d = String(valor || '').replace(/\D/g, '');
  if (!d) return '';
  const ok = d.length === 11 && !/^(\d)\1{10}$/.test(d) && [9, 10].every((n) => {
    const soma = [...d.slice(0, n)].reduce((s, c, i) => s + Number(c) * (n + 1 - i), 0);
    return ((soma * 10) % 11) % 10 === Number(d[n]);
  });
  if (!ok) throw erro(400, 'CPF inválido. Confira os dígitos.');
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

// Foto: imagem pequena (o navegador reduz para até 250 px antes de enviar). '' remove.
function lerFoto(valor) {
  if (valor === undefined) return undefined;
  const s = String(valor || '');
  if (!s) return '';
  if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s)) throw erro(400, 'A foto precisa ser JPG, PNG ou WebP.');
  if (s.length > 400000) throw erro(400, 'A foto ficou grande demais. Use uma imagem menor.');
  return s;
}

async function gravarFicha(q, usuarioId, b, userId) {
  const dados = lerFicha(b);
  const cpf = lerCpf(b.cpf);
  const foto = lerFoto(b.foto);
  if (cpf) {
    const outro = (await q.query('select u.nome from rh_fichas x join usuarios u on u.id = x.usuario_id where x.cpf = $1 and x.usuario_id <> $2', [cpf, usuarioId])).rows[0];
    if (outro) throw erro(409, `CPF já cadastrado (${outro.nome}).`);
  }
  await q.query(
    `insert into rh_fichas (usuario_id, cpf, foto, dados, atualizado_por) values ($1, $2, coalesce($3, ''), $4, $5)
     on conflict (usuario_id) do update set cpf = $2, foto = coalesce($3, rh_fichas.foto), dados = $4, atualizado_por = $5,
       atualizado_em = now(), versao = rh_fichas.versao + 1`,
    [usuarioId, cpf, foto === undefined ? null : foto, JSON.stringify(dados), userId],
  );
  return { cpf, dados, foto_alterada: foto !== undefined };
}

function lerFuncionario(b) {
  return {
    matricula: texto(b.matricula, 'Matrícula', { max: 30 }),
    registra_ponto:b.registra_ponto===undefined?undefined:bool(b.registra_ponto),
    pasta_url:b.pasta_url===undefined?undefined:pastaFuncionario(b.pasta_url),
    cargo: texto(b.cargo, 'Cargo', { max: 120 }),
    setor: texto(b.setor, 'Setor', { max: 120 }),
    centro_id: b.centro_id === undefined ? undefined : idOpcional(b.centro_id, 'Departamento'),
    credito_inicial_min: (() => {
      const h = decimal(b.credito_inicial_horas, 'Crédito inicial (horas)', { obrigatorio: false, min: -100000, max: 100000 });
      return h == null ? undefined : Math.round(h * 60);
    })(),
    vinculo: opcao(b.vinculo || 'CLT', VINCULOS, 'Vínculo'),
    admissao: dataISO(b.admissao, 'Admissão', { obrigatorio: false }),
    efetivacao: b.efetivacao === undefined ? undefined : dataISO(b.efetivacao, 'Data de efetivação', { obrigatorio: false }),
    desligamento: dataISO(b.desligamento, 'Desligamento', { obrigatorio: false }),
    motivo_desligamento: b.motivo_desligamento === undefined ? undefined : opcao(b.motivo_desligamento || '', ['', ...Object.keys(MOTIVOS_DESLIGAMENTO)], 'Motivo do desligamento'),
    banco_inicio: dataISO(b.banco_inicio, 'Início do banco de horas', { obrigatorio: false }),
    observacao: texto(b.observacao, 'Observação', { max: 500 }),
    ponto_id: idOpcional(b.ponto_id, 'Pessoa no PontoFácil'),
  };
}

// Desligamento (decisão de 14/12/2026): uma data nova pede o motivo. Desligamento que já aconteceu não se
// apaga no Editar: a pessoa volta pelo Readmitir, que pede a nova data de admissão. Devolve o motivo a gravar.
function desligamentoDaFicha(f, d) {
  if (!d.desligamento) {
    if (f.desligamento && f.desligamento <= hojeISO()) throw erro(400, 'Para a pessoa voltar, use Readmitir: ele pede a nova data de admissão.');
    return '';
  }
  const motivo = d.motivo_desligamento === undefined ? f.motivo_desligamento || '' : d.motivo_desligamento;
  if (!motivo && d.desligamento !== f.desligamento) throw erro(400, 'Escolha o motivo do desligamento.');
  return motivo;
}

// Departamento = centro de custo marcado como departamento pelo ADM. O Gestor e o Diretor do funcionário são
// o Gerente e o Diretor do centro (o gatilho da migração 068 os mantém iguais quando o ADM muda o centro).
// Sem o campo, ou vazio numa ficha que ainda não tem centro, fica tudo como está (ficha antiga não muda).
async function departamentoDaFicha(q, centroId, atual = null) {
  const manter = { centro_id: atual?.centro_id ?? null, departamento: atual?.departamento || '', gestor_id: atual?.gestor_id ?? null, diretor_id: atual?.diretor_id ?? null };
  if (centroId === undefined || (!centroId && !atual?.centro_id)) return manter;
  if (!centroId) return { centro_id: null, departamento: '', gestor_id: null, diretor_id: null };
  const c = (await q.query('select id, nome, gerente_id, diretor_id, departamento, ativo from centros_custo where id = $1', [centroId])).rows[0];
  if (!c || (c.id !== atual?.centro_id && !(c.departamento && c.ativo))) {
    throw erro(400, 'Escolha o departamento da lista: são os centros de custo marcados como departamento em ADM › Centros de custo.');
  }
  return { centro_id: c.id, departamento: c.nome, gestor_id: c.gerente_id, diretor_id: c.diretor_id };
}

// Cargo e setor: só da lista da Estrutura organizacional (o ADM cadastra). O valor que a ficha já tinha continua.
async function conferirEstrutura(q, d, atual = null) {
  for (const [tipo, campo] of [['CARGO', 'cargo'], ['SETOR', 'setor']]) {
    const nome = d[campo];
    if (!nome || (atual && String(atual[campo] || '').toLowerCase() === nome.toLowerCase())) continue;
    const achado = (await q.query('select nome from rh_estrutura where tipo = $1 and lower(nome) = lower($2)', [tipo, nome])).rows[0];
    if (!achado) throw erro(400, `Escolha o ${campo} da lista. Um ${campo} novo é cadastrado pelo ADM em Estrutura organizacional.`);
    d[campo] = achado.nome;
  }
}

// Remuneração: uma ou mais partes (nome da fonte + valor mensal); a soma é o salário bruto.
// Salário antigo, sem partes, conta como uma parte só, sem nome.
export const partesDoSalario = (s) => (s?.partes?.length ? s.partes.map((x) => ({ fonte: x.fonte, valor: Number(x.valor) }))
  : s?.salario != null ? [{ fonte: '', valor: Number(s.salario) }] : []);
const somaPartes = (partes) => Math.round(partes.reduce((t, x) => t + Math.round(x.valor * 100), 0)) / 100;
const mesmasPartes = (a, b) => a.length === b.length && a.every((x, i) => x.fonte === b[i].fonte && Math.round(x.valor * 100) === Math.round(b[i].valor * 100));

function lerPartes(lista) {
  if (!Array.isArray(lista)) throw erro(400, 'Informe as fontes da remuneração.');
  return lista.filter((x) => x && (String(x.fonte ?? '').trim() || String(x.valor ?? '').trim()))
    .map((x, i) => ({ fonte: String(x.fonte ?? '').trim(), valor: decimal(x.valor, `Valor da fonte ${i + 1}`, { min: 0.01, max: 9999999 }) }));
}

// Grava a remuneração da ficha com a data em que passa a valer. Igual à última gravada: não muda nada.
async function gravarRemuneracao(q, f, r, user) {
  const partes = lerPartes(r?.partes);
  const ultima = (await q.query('select salario, partes from rh_salarios where usuario_id = $1 order by inicio desc limit 1', [f.usuario_id])).rows[0];
  if (mesmasPartes(partes, partesDoSalario(ultima))) return null;
  if (!partes.length) throw erro(400, 'Informe ao menos uma fonte da remuneração.');
  if (partes.length > 10) throw erro(400, 'A remuneração pode ter até 10 fontes.');
  partes.forEach((x, i) => { x.fonte = texto(x.fonte, `Fonte ${i + 1}`, { max: 80, obrigatorio: true }); });
  if (f.usuario_id === user.id && !user.adm) throw erro(403, 'Você não altera a sua própria remuneração: outra pessoa do RH faz isso.');
  const inicio = dataISO(r.inicio, 'Remuneração vale a partir de');
  const s = (await q.query(
    `insert into rh_salarios (usuario_id, salario, inicio, criado_por, partes) values ($1, $2, $3, $4, $5)
     on conflict (usuario_id, inicio) do update set salario = $2, criado_por = $4, partes = $5 returning id`,
    [f.usuario_id, somaPartes(partes), inicio, user.id, JSON.stringify(partes)],
  )).rows[0];
  return { id: s.id, inicio, fontes: partes.length };
}

function lerJornada(b) {
  const dias = [...new Set((Array.isArray(b.dias_semana) ? b.dias_semana : []).map(Number))]
    .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort((x, y) => x - y);
  if (!dias.length) throw erro(400, 'Escolha os dias de trabalho da jornada.');
  const hora = (v, campo, obrigatorio = true) => {
    if ((v === '' || v == null) && !obrigatorio) return null;
    if (minutosDe(v) == null) throw erro(400, `"${campo}" deve ser uma hora (HH:MM).`);
    return String(v).slice(0, 5);
  };
  const j = {
    inicio: dataISO(b.inicio, 'Vale a partir de'),
    dias_semana: dias,
    entrada: hora(b.entrada, 'Entrada'),
    intervalo_inicio: hora(b.intervalo_inicio, 'Início do intervalo', false),
    intervalo_fim: hora(b.intervalo_fim, 'Fim do intervalo', false),
    saida: hora(b.saida, 'Saída'),
    observacao: texto(b.observacao, 'Observação', { max: 300 }),
  };
  if (minutosDe(j.saida) <= minutosDe(j.entrada)) throw erro(400, 'A saída precisa ser depois da entrada.');
  if (Boolean(j.intervalo_inicio) !== Boolean(j.intervalo_fim)) throw erro(400, 'Preencha o início e o fim do intervalo (ou deixe os dois vazios).');
  return j;
}

rotasRH.get('/rh/funcionarios', exigirRH, async (req, res) => {
  const db = await obterBanco();
  await garantirFuncionarios(db); // todo login ativo é funcionário (ficha em branco para o RH preencher)
  const r = (await db.query(
    `select f.usuario_id, u.nome, u.email, u.ativo as usuario_ativo, f.matricula, f.cargo, f.setor, f.departamento, f.vinculo,f.registra_ponto,f.pasta_url,
            (select x.foto from rh_fichas x where x.usuario_id = f.usuario_id) as foto,
            (select x.dados->>'nome_social' from rh_fichas x where x.usuario_id = f.usuario_id) as nome_social,
            f.admissao::text as admissao, f.desligamento::text as desligamento, f.motivo_desligamento, g.nome as gestor_nome, d.nome as diretor_nome,
            (select s.salario from rh_salarios s where s.usuario_id = f.usuario_id and s.inicio <= current_date order by s.inicio desc limit 1) as salario,
            (select count(*)::int from rh_jornadas j where j.usuario_id = f.usuario_id) as jornadas,
            f.ponto_id, (select pp.nome from rh_ponto_pessoas pp where pp.id = f.ponto_id) as ponto_nome
       from rh_funcionarios f join usuarios u on u.id = f.usuario_id
       left join usuarios g on g.id = f.gestor_id left join usuarios d on d.id = f.diretor_id
      order by (f.desligamento is not null), u.nome`,
  )).rows;
  res.json(r);
});

// Pessoas do sistema ainda sem cadastro de funcionário (para o RH incluir).
rotasRH.get('/rh/sem-cadastro', exigirRH, async (req, res) => {
  const db = await obterBanco();
  res.json((await db.query(
    `select id, nome, email from usuarios u where ativo and not exists (select 1 from rh_funcionarios f where f.usuario_id = u.id) order by nome`,
  )).rows);
});

rotasRH.get('/rh/funcionarios/proxima-matricula',exigirRH,async(_req,res)=>res.json({matricula:await proximaMatricula(await obterBanco())}));
rotasRH.get('/rh/funcionarios/:id', exigirRH, async (req, res) => {
  const db = await obterBanco();
  const f = await funcionarioOu404(db, id(req.params.id));
  const salarios = (await db.query(
    `select s.id, s.salario, s.partes, s.inicio::text as inicio, s.observacao, round(s.salario / 220, 2) as valor_hora, u.nome as criado_por_nome
       from rh_salarios s left join usuarios u on u.id = s.criado_por where s.usuario_id = $1 order by s.inicio desc`, [f.usuario_id],
  )).rows;
  const jornadas = (await db.query(
    `select id, inicio::text as inicio, dias_semana, to_char(entrada, 'HH24:MI') as entrada, to_char(intervalo_inicio, 'HH24:MI') as intervalo_inicio,
            to_char(intervalo_fim, 'HH24:MI') as intervalo_fim, to_char(saida, 'HH24:MI') as saida, observacao
       from rh_jornadas where usuario_id = $1 order by inicio desc`, [f.usuario_id],
  )).rows;
  const ficha = (await db.query('select cpf, foto, dados, versao from rh_fichas where usuario_id = $1', [f.usuario_id])).rows[0] || { cpf: '', foto: '', dados: {} };
  const nomes = (await db.query('select (select nome from usuarios where id = $1) as gestor_nome, (select nome from usuarios where id = $2) as diretor_nome', [f.gestor_id, f.diretor_id])).rows[0];
  res.json({ funcionario: { ...f, ...nomes, credito_inicial_horas: Number(f.credito_inicial_min || 0) / 60 }, ficha, salarios, jornadas });
});

// Fichas completas (exportação em CSV e crachás): só o RH.
rotasRH.get('/rh/fichas', exigirRH, async (req, res) => {
  const db = await obterBanco();
  await garantirFuncionarios(db);
  res.json((await db.query(
    `select f.usuario_id, u.nome, u.email, f.matricula, f.cargo, f.setor, f.departamento, f.vinculo,f.registra_ponto,f.pasta_url,
            f.admissao::text as admissao, f.efetivacao::text as efetivacao, f.desligamento::text as desligamento, f.banco_inicio::text as banco_inicio, f.credito_inicial_min,
            coalesce(x.cpf, '') as cpf, coalesce(x.foto, '') as foto, coalesce(x.dados, '{}') as dados,
            s.salario, s.partes as partes_salario
       from rh_funcionarios f join usuarios u on u.id = f.usuario_id left join rh_fichas x on x.usuario_id = f.usuario_id
       left join lateral (select s.salario, s.partes from rh_salarios s where s.usuario_id = f.usuario_id and s.inicio <= current_date order by s.inicio desc limit 1) s on true
      order by (f.desligamento is not null), u.nome`,
  )).rows);
});

rotasRH.post('/rh/funcionarios', exigirRH, mutacao(async ({ q, user, auditar, avisar }, req) => {
  const usuarioId = id(req.body.usuario_id, 'Pessoa');
  const u = (await q.query('select id, nome from usuarios where id = $1 and ativo', [usuarioId])).rows[0];
  if (!u) throw erro(400, 'Escolha uma pessoa ativa do sistema.');
  const d = lerFuncionario(req.body);
  if(req.body.matricula_automatica===true)d.matricula='';
  await conferirPontoId(q, d.ponto_id, usuarioId);
  await conferirEstrutura(q, d);
  const dep = await departamentoDaFicha(q, d.centro_id);
  await q.query(
    `insert into rh_funcionarios (usuario_id, matricula, cargo, setor, vinculo, admissao, desligamento, gestor_id, diretor_id, banco_inicio, observacao, ponto_id, criado_por, departamento, credito_inicial_min, efetivacao, centro_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
    [usuarioId, d.matricula, d.cargo, d.setor, d.vinculo, d.admissao, d.desligamento, dep.gestor_id, dep.diretor_id, d.banco_inicio || d.admissao, d.observacao, d.ponto_id, user.id, dep.departamento, d.credito_inicial_min || 0, d.efetivacao || null, dep.centro_id],
  );
  // Jornada padrão (segunda a sexta, 08:00–18:00 com almoço das 12:00 às 13:00) desde a admissão.
  await q.query('update rh_funcionarios set registra_ponto=$2,pasta_url=$3 where usuario_id=$1',[usuarioId,d.registra_ponto!==false,d.pasta_url||'']);
  await enfileirarCadastroRh(q,usuarioId);
  const inicio = d.admissao || hojeISO();
  await q.query(
    `insert into rh_jornadas (usuario_id, inicio, dias_semana, entrada, intervalo_inicio, intervalo_fim, saida, criado_por)
     values ($1, $2, '{1,2,3,4,5}', '08:00', '12:00', '13:00', '18:00', $3)`, [usuarioId, inicio, user.id],
  );
  const salario = decimal(req.body.salario, 'Salário mensal', { obrigatorio: false, min: 0.01, max: 9999999 });
  if (salario) {
    await q.query('insert into rh_salarios (usuario_id, salario, inicio, criado_por) values ($1, $2, $3, $4)',
      [usuarioId, salario, dataISO(req.body.salario_inicio, 'Salário vale a partir de', { obrigatorio: false }) || inicio, user.id]);
  }
  await auditar('rh_funcionario', usuarioId, 'CRIAR', null, { nome: u.nome, ...d, departamento: dep.departamento });
  avisar('rh', usuarioId);
  return { status: 201, corpo: { usuario_id: usuarioId } };
}));

rotasRH.put('/rh/funcionarios/:id', exigirRH, mutacao(async ({ q, user, auditar, avisar }, req) => {
  const f = await funcionarioOu404(q, id(req.params.id));
  const d = lerFuncionario(req.body);
  await conferirPontoId(q, d.ponto_id, f.usuario_id);
  await conferirEstrutura(q, d, f);
  const dep = await departamentoDaFicha(q, d.centro_id, f);
  const motivoDesl = desligamentoDaFicha(f, d);
  // Crédito inicial (saldo de abertura): RH e ADM podem editar o de qualquer pessoa.
  const credito = d.credito_inicial_min === undefined ? f.credito_inicial_min : d.credito_inicial_min;
  const r = await q.query(
    `update rh_funcionarios set matricula = $3, cargo = $4, setor = $5, vinculo = $6, admissao = $7, desligamento = $8, gestor_id = $9,
            diretor_id = $10, banco_inicio = $11, observacao = $12, ponto_id = $13, departamento = $14, credito_inicial_min = $15,
            efetivacao = $16, centro_id = $17, motivo_desligamento = $18, atualizado_em = now(), versao = versao + 1
      where usuario_id = $1 and versao = $2 returning usuario_id`,
    [f.usuario_id, versao(req.body.versao), d.matricula, d.cargo, d.setor, d.vinculo, d.admissao, d.desligamento, dep.gestor_id, dep.diretor_id, d.banco_inicio || d.admissao, d.observacao, d.ponto_id, dep.departamento, credito, d.efetivacao === undefined ? f.efetivacao : d.efetivacao, dep.centro_id, motivoDesl],
  );
  if (!r.rows.length) throw erro(409, 'Outra pessoa alterou este cadastro enquanto você editava. A tela foi atualizada; confira e repita.');
  await q.query('update rh_funcionarios set registra_ponto=$2,pasta_url=$3 where usuario_id=$1',[f.usuario_id,d.registra_ponto===undefined?f.registra_ponto:d.registra_ponto,d.pasta_url===undefined?f.pasta_url:d.pasta_url]);
  // A ficha (dados pessoais) vem no mesmo formulário quando o RH abre a ficha completa.
  let ficha = null;
  if (req.body.ficha === true) ficha = await gravarFicha(q, f.usuario_id, req.body, user.id);
  // Remuneração (fontes e data em que vale) vem no mesmo formulário da ficha.
  const rem = req.body.remuneracao === undefined ? null : await gravarRemuneracao(q, f, req.body.remuneracao, user);
  await enfileirarCadastroRh(q,f.usuario_id);
  if (rem) await auditar('rh_salario', rem.id, 'SALARIO', null, { pessoa: f.nome, inicio: rem.inicio, fontes: rem.fontes });
  // Na auditoria da ficha vão só os nomes dos campos mudados (sem os dados pessoais).
  await auditar('rh_funcionario', f.usuario_id, 'ALTERAR', f, { ...d, ...dep, motivo_desligamento: motivoDesl, credito_inicial_min: credito, ...(ficha ? { ficha: 'dados pessoais atualizados' } : {}) });
  avisar('rh', f.usuario_id);
}));

// Readmissão (decisão de 14/12/2026): o mesmo cadastro volta a ficar ativo com a nova data de admissão.
// O período anterior (e o comentário do RH) vai para as Observações do funcionário; o banco de horas e os
// pontos de férias recomeçam (créditos e pedidos de férias antes da readmissão deixam de contar).
// Login desativado: o ADM é avisado para reativar em Acessos (o RH não mexe em logins).
rotasRH.post('/rh/funcionarios/:id/readmitir', exigirRH, mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const f = await funcionarioOu404(q, id(req.params.id));
  if (f.versao !== versao(req.body.versao)) throw erro(409, 'Outra pessoa alterou este cadastro. A tela foi atualizada; confira e repita.');
  if (!f.desligamento) throw erro(400, `${f.nome} está ativo(a): não há o que readmitir.`);
  if (f.usuario_id === user.id) throw erro(403, 'Outra pessoa do RH faz a sua readmissão.');
  const admissao = dataISO(req.body.admissao, 'Nova data de admissão');
  if (admissao <= f.desligamento) throw erro(400, `A nova admissão precisa ser depois do desligamento (${br(f.desligamento)}).`);
  const efetivacao = dataISO(req.body.efetivacao, 'Nova data de efetivação', { obrigatorio: false }) || null;
  if (efetivacao && efetivacao < admissao) throw erro(400, 'A efetivação não pode ser antes da nova admissão.');
  const comentario = texto(req.body.comentario, 'Comentário', { max: 500 });
  const motivo = MOTIVOS_DESLIGAMENTO[f.motivo_desligamento];
  const linha = `Readmitido(a) em ${br(admissao)}. Período anterior: ${f.admissao ? br(f.admissao) : 'sem data de admissão'} a ${br(f.desligamento)}${motivo ? ` (${motivo})` : ''}.${comentario ? ` ${comentario}` : ''}`;
  const ficha = (await q.query('select dados from rh_fichas where usuario_id = $1 for update', [f.usuario_id])).rows[0];
  const obsAntes = String(ficha?.dados?.obs_funcionario || '').trim();
  const obs = obsAntes ? `${obsAntes}\n${linha}` : linha;
  if (obs.length > 2000) throw erro(400, 'As Observações do funcionário passariam de 2000 caracteres: encurte o texto atual no Editar e repita.');
  await q.query(
    `insert into rh_fichas (usuario_id, dados, atualizado_por) values ($1, jsonb_build_object('obs_funcionario', $2::text), $3)
     on conflict (usuario_id) do update set dados = rh_fichas.dados || jsonb_build_object('obs_funcionario', $2::text),
       atualizado_por = $3, atualizado_em = now(), versao = rh_fichas.versao + 1`, [f.usuario_id, obs, user.id],
  );
  await q.query(
    `update rh_funcionarios set admissao = $2, desligamento = null, motivo_desligamento = '', efetivacao = $3, banco_inicio = $2,
       credito_inicial_min = 0, readmitido_em = $2, atualizado_em = now(), versao = versao + 1 where usuario_id = $1`,
    [f.usuario_id, admissao, efetivacao],
  );
  await auditar('rh_funcionario', f.usuario_id, 'READMITIR',
    { pessoa: f.nome, admissao: f.admissao, desligamento: f.desligamento, motivo_desligamento: f.motivo_desligamento, efetivacao: f.efetivacao },
    { admissao, efetivacao, banco_inicio: admissao }, comentario);
  if (!f.usuario_ativo) {
    await notificar((await idsComArea(q, 'adm')).filter((x) => x !== user.id), {
      titulo: `${f.nome} foi readmitido(a): reative o login`,
      texto: `O RH readmitiu ${f.nome} a partir de ${br(admissao)}. O login está desativado: reative em ADM › Acessos.`, link: 'acessos',
    });
  }
  avisar('rh', f.usuario_id);
  return { corpo: { ok: true, login_desativado: !f.usuario_ativo } };
}));

// Salário mensal com data de início (só o RH vê). Um aumento vale da data dele em diante.
rotasRH.post('/rh/funcionarios/:id/salarios', exigirRH, mutacao(async ({ q, user, auditar, avisar }, req) => {
  const f = await funcionarioOu404(q, id(req.params.id));
  if (f.usuario_id === user.id && !user.adm) throw erro(403, 'Você não altera o seu próprio salário: outra pessoa do RH faz isso.');
  let partes = [];
  if (req.body.partes !== undefined) {
    partes = lerPartes(req.body.partes);
    if (!partes.length || partes.length > 10) throw erro(400, 'Informe de 1 a 10 fontes da remuneração.');
    partes.forEach((x, i) => { x.fonte = texto(x.fonte, `Fonte ${i + 1}`, { max: 80, obrigatorio: true }); });
  }
  const salario = partes.length ? somaPartes(partes) : decimal(req.body.salario, 'Salário mensal', { min: 0.01, max: 9999999 });
  const inicio = dataISO(req.body.inicio, 'Vale a partir de');
  const s = (await q.query(
    `insert into rh_salarios (usuario_id, salario, inicio, observacao, criado_por, partes) values ($1, $2, $3, $4, $5, $6)
     on conflict (usuario_id, inicio) do update set salario = $2, observacao = $4, criado_por = $5, partes = $6 returning id`,
    [f.usuario_id, salario, inicio, texto(req.body.observacao, 'Observação', { max: 300 }), user.id, JSON.stringify(partes)],
  )).rows[0];
  await auditar('rh_salario', s.id, 'SALARIO', null, { pessoa: f.nome, inicio });
  avisar('rh', f.usuario_id);
  return { status: 201, corpo: { id: s.id } };
}));

rotasRH.post('/rh/funcionarios/:id/jornadas', exigirRH, mutacao(async ({ q, user, auditar, avisar }, req) => {
  const f = await funcionarioOu404(q, id(req.params.id));
  const j = lerJornada(req.body);
  const r = (await q.query(
    `insert into rh_jornadas (usuario_id, inicio, dias_semana, entrada, intervalo_inicio, intervalo_fim, saida, observacao, criado_por)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     on conflict (usuario_id, inicio) do update set dias_semana = $3, entrada = $4, intervalo_inicio = $5, intervalo_fim = $6, saida = $7, observacao = $8
     returning id`,
    [f.usuario_id, j.inicio, j.dias_semana, j.entrada, j.intervalo_inicio, j.intervalo_fim, j.saida, j.observacao, user.id],
  )).rows[0];
  await auditar('rh_jornada', r.id, 'JORNADA', null, { pessoa: f.nome, ...j });
  avisar('rh', f.usuario_id);
  return { status: 201, corpo: { id: r.id } };
}));

// ---------------- Banco de horas e ponto ----------------

// Virada da planilha antiga (15/12/2026, docs/rh.md): antes da data vale o saldo que o RH fechou na planilha,
// em duas partes: os créditos avulsos dela (rh_creditos com origem_global 'google-rh:Creditos:…', que somam
// mesmo com data anterior) e o banco acumulado (crédito inicial). Os outros lançamentos com competência anterior
// não somam de novo e só aparecem como histórico. Sem a data, nada muda.
export const CHAVE_VIRADA_BANCO = 'rh_banco_virada';
const CREDITO_DA_PLANILHA = 'google-rh:Creditos:%';
export async function viradaDoBanco(db) {
  const v = (await db.query('select valor from configuracoes where chave = $1', [CHAVE_VIRADA_BANCO])).rows[0]?.valor;
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}
const dataBr = (iso) => iso.split('-').reverse().join('/');

export async function dadosDoBanco(db, f, de, ate) {
  // Previsto: a Planilha de Horas vigente (sem ela, a jornada antiga).
  const jornadas = await jornadasDaPessoa(db, f.usuario_id);
  if(f.registra_ponto===false)return{dias:[],periodo:{previsto:0,trabalhado:0,creditado:0,abono:0,saldo:0},saldo:0,creditos:0,futuros:0,inicio_banco:null,creditos_lista:[],historico_lista:[],virada:null,saldo_planilha_min:null,jornadas,ate:ate<hojeISO()?ate:hojeISO(),sem_banco:true};
  // Batidas do PontoFácil, por dia (sem vínculo com o PontoFácil, o banco fica sem marcações).
  const ponto = await marcacoesDoPonto(db, f.ponto_id);
  const ultimoFechamento=(await db.query(`select data::text,virada::text,saldo_min from rh_saldos_oficiais where usuario_id=$1 and ($2::date is null or data>=$2) order by data desc limit 1`,[f.usuario_id,f.readmitido_em||null])).rows[0];
  const oficial=ultimoFechamento&&ultimoFechamento.data<=ate?ultimoFechamento:null;
  const virada = oficial?.virada || (ultimoFechamento?null:await viradaDoBanco(db));
  const primeira = primeiraBatidaDoBanco(ponto, f.readmitido_em);
  const inicioBanco = primeira && virada && primeira < virada ? virada : primeira;
  const pedidos = (await db.query(
    `select tipo, inicio::text as inicio, fim::text as fim, horas, estado,periodos from rh_pedidos where usuario_id = $1 and estado = 'APROVADO'`, [f.usuario_id],
  )).rows;
  const creditos = (await db.query(
    `select c.id, c.data::text as data, coalesce(c.minutos,round(c.horas*60))::numeric/60 as horas, c.tipo, c.motivo, u.nome as criado_por_nome,
            coalesce(c.origem_global like $4, false) as planilha
       from rh_creditos c left join usuarios u on u.id = c.criado_por
      where c.usuario_id = $1 and ($2::date is null or c.data >= $2)
        and ($3::date is null or (case when $5 then c.data >= $3 else coalesce(c.competencia, c.data) >= $3 or c.origem_global like $4 end))
      order by c.data, c.id`, [f.usuario_id, f.readmitido_em || null, virada, CREDITO_DA_PLANILHA,Boolean(oficial)],
  )).rows;
  const historico = virada ? (await db.query(
    `select c.data::text as data, coalesce(c.minutos, round(c.horas*60))::int as minutos, coalesce(nullif(c.motivo, ''), c.categoria, c.tipo) as motivo
       from rh_creditos c where c.usuario_id = $1 and ($2::date is null or c.data >= $2) and (case when $5 then c.data<$3 else coalesce(c.competencia, c.data) < $3 and coalesce(c.origem_global, '') not like $4 end) order by c.data, c.id`,
    [f.usuario_id, f.readmitido_em || null, virada, CREDITO_DA_PLANILHA,Boolean(oficial)],
  )).rows : [];
  const abreNaVirada = Boolean(virada && inicioBanco === virada);
  // Saldo de abertura é um lançamento explícito: continua disponível sem batidas.
  // Sua data de referência não antecipa a apuração dos dias de trabalho.
  const abertura=oficial?oficial.saldo_min:Number(f.credito_inicial_min);
  if (abertura) {
    creditos.unshift({ id: 0, data: oficial?.data || inicioBanco || f.readmitido_em || f.banco_inicio || f.admissao || hojeISO(), horas: abertura / 60, tipo: 'INICIAL',
      motivo: oficial?`Saldo oficial fechado até ${dataBr(oficial.data)}`:abreNaVirada ? `Banco acumulado na planilha antiga até ${dataBr(somarDias(virada, -1))}` : 'Crédito inicial (saldo de abertura)', criado_por_nome: 'RH' });
  }
  // Saldo da planilha antiga = banco acumulado + créditos avulsos: o número que o RH conhece da planilha.
  const daPlanilha = creditos.filter((c) => c.planilha);
  const saldoPlanilha = oficial?oficial.saldo_min:abreNaVirada ? Number(f.credito_inicial_min || 0) + daPlanilha.reduce((s, c) => s + Math.round(Number(c.horas) * 60), 0) : null;
  const deFeriados = [inicioBanco, de].filter(Boolean).sort()[0];
  const feriados = new Set(await datasDeFeriado(db, deFeriados, ate));
  const eventos = eventosDaPessoa(await eventosNoPeriodo(db, deFeriados, ate), f.usuario_id);
  const banco = bancoDeHoras({
    de, ate, hoje: hojeISO(), inicioBanco, inicioHistorico: primeira, jornadas, feriados, pedidos, creditos, vinculo: f.vinculo, ponto, eventos,
  });
  // Créditos e débitos com data futura (folga aprovada que ainda vai acontecer) já ocupam o saldo livre.
  const futuros = creditos.filter((c) => c.data > banco.ate).reduce((s, c) => s + Math.round(Number(c.horas) * 60), 0);
  // Os créditos avulsos da planilha aparecem junto com o crédito inicial, no período que contém o início do banco.
  const comInicio = inicioBanco && inicioBanco >= de && inicioBanco <= ate;
  return { ...banco, futuros, inicio_banco: inicioBanco, virada, saldo_planilha_min: saldoPlanilha,fechamento_oficial:oficial,
    creditos_lista: creditos.filter((c) => (c.data >= de && c.data <= ate) || (c.planilha && comInicio)),
    historico_lista: historico.filter((c) => c.data >= de && c.data <= ate), jornadas };
}

function periodoDe(req) {
  const mes = /^\d{4}-\d{2}$/.test(String(req.query.mes || '')) ? req.query.mes : hojeISO().slice(0, 7);
  const [a, m] = mes.split('-').map(Number);
  return { mes, de: `${mes}-01`, ate: new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10) };
}

// Relatório mensal do banco de horas (como na Central de RH antiga): todos os funcionários ativos no mês,
// com o dia a dia, o total do mês e o saldo. Só o RH. O navegador monta a página para imprimir.
rotasRH.get('/rh/relatorio-mensal', exigirRH, async (req, res) => {
  const db = await obterBanco();
  const p = periodoDe(req);
  const ate = p.ate < hojeISO() ? p.ate : hojeISO();
  if (p.de > ate) throw erro(400, 'Escolha um mês que já começou.');
  const lista = (await db.query(
    `select f.usuario_id from rh_funcionarios f join usuarios u on u.id = f.usuario_id
      where (f.admissao is null or f.admissao <= $2) and (f.desligamento is null or f.desligamento >= $1) order by u.nome`, [p.de, ate],
  )).rows;
  const pessoas = [];
  for (const { usuario_id: uid } of lista) {
    const f = await funcionarioOu404(db, uid);
    const b = await dadosDoBanco(db, f, p.de, ate);
    pessoas.push({
      usuario_id: uid, nome: f.nome, departamento: f.departamento, cargo: f.cargo, saldo: b.saldo, inicio_banco: b.inicio_banco,
      credito_inicial_min: Number(f.credito_inicial_min || 0), periodo: b.periodo,
      dias: b.dias.filter((d) => d.conta).map((d) => ({ data: d.data, previsto: d.previsto, trabalhado: d.trabalhado, creditado: d.creditado, abono: d.abono, saldo: d.saldo, dobra: d.dobra, feriado: d.feriado, pedidos: d.pedidos, eventos: d.eventos })),
    });
  }
  res.json({ mes: p.mes, ate, pessoas });
});

// Lista exclusiva do banco: não entrega salários, CPF nem fichas pessoais aos gestores.
rotasRH.get('/rh/banco/pessoas', async (req, res) => {
  const db = await obterBanco();
  await garantirFuncionarios(db, req.user.id);
  const veTodos = await veBancoDaEquipe(db, req.user);
  const pessoas = (await db.query(`select f.usuario_id, u.nome, f.cargo, f.departamento,
    f.desligamento::text as desligamento, u.ativo from rh_funcionarios f join usuarios u on u.id=f.usuario_id
    where not u.excluido and ($2 or f.usuario_id=$1) order by u.nome`, [req.user.id, veTodos])).rows;
  res.json({ ve_todos: veTodos, altera: ehRH(req.user), pessoas });
});

// Todos consultam o próprio banco; gestores, RH e ADM consultam qualquer pessoa.
rotasRH.get('/rh/banco/creditos-legados',async(req,res)=>{
  const db=await obterBanco(),uid=req.query.usuario_id?id(req.query.usuario_id):req.user.id;
  await exigirVerPessoa(db,req.user,uid);
  res.json((await db.query(`select id,data::text as data,competencia::text as competencia,quantidade_original,tipo_original,classificacao,motivo,observacao,responsavel,comprovante_url,status_original
    from rh_creditos_legados where usuario_id=$1 order by data,id`,[uid])).rows);
});
rotasRH.get('/rh/banco', async (req, res) => {
  const db = await obterBanco();
  const usuarioId = req.query.usuario_id ? id(req.query.usuario_id) : req.user.id;
  await exigirVerPessoa(db, req.user, usuarioId);
  const f = await funcionarioOu404(db, usuarioId);
  const p = periodoDe(req);
  if (req.query.todos === '1') {
    const batidas = await marcacoesDoPonto(db, f.ponto_id);
    p.de = primeiraBatidaDoBanco(batidas, f.readmitido_em) || `${hojeISO().slice(0, 7)}-01`;
    p.ate = hojeISO();
    if (p.de > p.ate) p.de = p.ate;
  } else if (req.query.de || req.query.ate) {
    p.de = dataISO(req.query.de, 'Início');
    p.ate = dataISO(req.query.ate, 'Fim');
    if (p.ate < p.de || Date.parse(p.ate) - Date.parse(p.de) > 366 * 86400000) throw erro(400, 'Escolha um período de até um ano.');
  }
  const banco = await dadosDoBanco(db, f, p.de, p.ate);
  // O saldo atual tem referência fixa em hoje. O intervalo selecionado afeta
  // somente a variação e os totais do período, inclusive quando se consulta o passado.
  const hojeSaldo = hojeISO();
  const acumuladoAtual = await dadosDoBanco(db, f, hojeSaldo, hojeSaldo);
  const agoraPonto=emBrasilia(new Date().toISOString());
  for(const dia of banco.dias)dia.avisos=conferirDiaPonto({data:dia.data,marcacoes:dia.marcacoes,hoje:hojeISO(),agora:agoraPonto.hora,
    jornada:jornadaNaData(banco.jornadas,dia.data),previsto:dia.previsto,abono:dia.abono,inicioBanco:banco.inicio_banco}).map(a=>({...a,funcionario:f.nome}));
  const ajustes = (await db.query(`${AJUSTE_SQL} where a.usuario_id = $1 and a.data between $2 and $3 order by a.id desc`, [f.usuario_id, p.de, p.ate])).rows;
  const aplicados=(await db.query("select estado,data::text as data,batida_id,antes,itens from rh_ajustes_ponto where usuario_id=$1 and estado='APLICADO'",[f.usuario_id])).rows;
  marcarAlteracoesBanco(banco.dias,aplicados);
  const st = await statusPonto(db);
  res.json({
    mes: p.mes,
    funcionario: { usuario_id: f.usuario_id, nome: f.nome, cargo: f.cargo, vinculo: f.vinculo, admissao: f.admissao, ponto_id: f.ponto_id },
    credito_inicial_min: Number(f.credito_inicial_min || 0),
    ...banco,
    saldo_atual: acumuladoAtual.saldo,
    saldo_atual_em: hojeSaldo,
    ajustes,
    ponto: { ligado: st.ligado, vinculado: Boolean(f.ponto_id), atualizado_em: st.em || null, erro: st.erro || null },
    papeis: { altera: ehRH(req.user),registra_direto:f.registra_ponto&&ehRH(req.user)&&f.usuario_id!==req.user.id, pede_ajuste: f.registra_ponto&&f.usuario_id === req.user.id && Boolean(f.ponto_id),
      registra_ponto: f.registra_ponto&&Boolean(f.ponto_id) && (ehRH(req.user) || f.usuario_id === req.user.id) },
  });
});

// ---------------- Ponto (PontoFácil) ----------------

// Situação da cópia: ligada ou não (.env), última atualização, erro e quem ainda não está ligado.
rotasRH.get('/rh/ponto/status', exigirRH, async (req, res) => {
  const db = await obterBanco();
  const sem = (await db.query(
    `select u.nome from rh_funcionarios f join usuarios u on u.id = f.usuario_id
      where f.ponto_id is null and f.registra_ponto and (f.desligamento is null or f.desligamento >= current_date) order by u.nome`,
  )).rows.map((x) => x.nome);
  res.json({ ...(await statusPonto(db)), sem_vinculo: sem });
});

// "Atualizar agora" do RH: copia já as pessoas e as batidas (a rotina faz isso a cada 10 minutos).
// Roda como sistema (o status fica em configuracoes) e fora de transação longa (a leitura é pela internet).
rotasRH.post('/rh/ponto/sincronizar', exigirRH, async (req, res) => {
  const r = await comoSistema(async () => sincronizarPonto(await obterBanco()));
  if (!r.ligado) throw erro(503, 'A ligação com o PontoFácil está desligada: falta PONTO_URL, PONTO_USUARIO e PONTO_SENHA no .env do servidor.');
  if (r.ok) emitir('mudou', { entidade: 'rh', id: null });
  res.status(r.ok ? 200 : 502).json(r.ok ? r : { erro: r.erro });
});

// Pessoas do PontoFácil, para o RH ligar ao cadastro do funcionário.
rotasRH.get('/rh/ponto/pessoas', exigirRH, async (req, res) => {
  const db = await obterBanco();
  res.json((await db.query(
    `select p.id, p.nome, p.email, p.cargo, p.ativo, f.usuario_id, u.nome as funcionario_nome
       from rh_ponto_pessoas p left join rh_funcionarios f on f.ponto_id = p.id left join usuarios u on u.id = f.usuario_id
      order by p.ativo desc, p.nome`,
  )).rows);
});

rotasRH.use(rotasRHPonto);

// Ajuste do banco (crédito ou débito em horas) com motivo.
rotasRH.post('/rh/creditos', mutacao(async ({ q, user, auditar, avisar }, req) => {
  const usuarioId = id(req.body.usuario_id, 'Pessoa');
  exigirAlterarPessoa(user);
  const f = await funcionarioOu404(q, usuarioId);
  const horas = decimal(req.body.horas, 'Horas', { min: -999, max: 999 });
  if(!f.registra_ponto)throw erro(400,'Este funcionário não possui banco de horas.');
  if (!horas) throw erro(400, 'Informe as horas do ajuste (negativo desconta).');
  const motivoTxt = texto(req.body.motivo, 'Motivo', { max: 300, obrigatorio: true });
  const dataCredito=dataISO(req.body.data,'Data'),fechado=(await q.query('select max(data)::text as data from rh_saldos_oficiais where usuario_id=$1',[usuarioId])).rows[0]?.data;
  if(fechado&&dataCredito<=fechado)throw erro(400,`O banco está fechado até ${br(fechado)}. Informe uma ocorrência posterior ao fechamento.`);
  const c = (await q.query(
    `insert into rh_creditos (usuario_id, data, horas, tipo, motivo, criado_por) values ($1, $2, $3, 'AJUSTE', $4, $5) returning id`,
    [usuarioId, dataCredito, horas, motivoTxt, user.id],
  )).rows[0];
  await auditar('rh_credito', c.id, 'AJUSTE', null, { pessoa: f.nome, horas }, motivoTxt);
  avisar('rh', usuarioId);
  return { status: 201, corpo: { id: c.id } };
}));

// ---------------- Pedidos ----------------

const PEDIDO_SQL = `select p.id, p.usuario_id, coalesce(nullif(x.dados->>'nome_completo',''),u.nome) as pessoa,f.matricula,f.departamento,f.setor,p.tipo, p.inicio::text as inicio, p.fim::text as fim, p.horas, p.motivo,
    p.tipo_legado, p.origem_legada,p.comprovante_url, p.horas_debito,p.observacao,p.periodos,p.aviso_ausencia,p.solicitante_rh,p.rh_aprovador_id,p.calendario_usuarios,p.calendario_em,
    p.documento_id, p.estado, p.gestor_id, g.nome as gestor_nome, p.diretor_id, d.nome as diretor_nome, p.historico, p.criado_em, p.versao, p.carta_em
  from rh_pedidos p join usuarios u on u.id = p.usuario_id join rh_funcionarios f on f.usuario_id=p.usuario_id left join rh_fichas x on x.usuario_id=p.usuario_id left join usuarios g on g.id = p.gestor_id left join usuarios d on d.id = p.diretor_id`;

// O pedido espera esta pessoa ($1 id, $2 é do RH, $3 é ADM)?
export const DECIDE_PEDIDO_SQL = `(p.usuario_id <> $1 and (
    (p.estado = 'PENDENTE_RH' and $2)
    or (p.estado = 'PENDENTE_GESTOR' and pode_aprovar_por(p.gestor_id, $1))
    or (p.estado = 'PENDENTE_DIRETOR' and (pode_aprovar_por(p.diretor_id, $1) or (p.diretor_id is null and $3 and p.tipo not in ('FERIAS','FOLGA'))))))`;

// Próximo passo depois de "atual" (null = começo). Etapas próprias são dispensadas; responsáveis ausentes não aprovam.
// Gestor e Diretor iguais (mesma pessoa no departamento): quem aprovou como Gestor não aprova de novo como Diretor.
export const proximoEstado=proximoEstadoPedido;

async function saldoMinutos(q, f) {
  const hoje = hojeISO();
  const b = await dadosDoBanco(q, f, hoje, hoje);
  // Folgas ainda em aprovação já ocupam o saldo.
  const pend = Number((await q.query(
    `select coalesce(sum(coalesce(horas_debito, horas)), 0) as h from rh_pedidos where usuario_id = $1 and tipo = 'FOLGA' and estado like 'PENDENTE%'`, [f.usuario_id],
  )).rows[0].h);
  return { saldo: b.saldo + b.futuros, pendente: Math.round(pend * 60) };
}

async function conferirSolicitacao(q,f,entrada,jornadas=null) {
  const saldo=await saldoMinutos(q,f);
  const pedidos=(await q.query(`select tipo,estado,inicio::text as inicio,fim::text as fim,periodos
    from rh_pedidos where usuario_id=$1 and estado not in ('RECUSADO','CANCELADO') and ($2::date is null or inicio>=$2)`,[f.usuario_id,f.readmitido_em||null])).rows;
  return avaliarSolicitacaoRh({funcionario:f,hoje:hojeISO(),...saldo,pedidos,jornadas:jornadas||await jornadasDaPessoa(q,f.usuario_id),...entrada});
}

// Quem é avisado quando o pedido chega num passo.
async function idsDoPasso(q, p) {
  if (p.estado === 'PENDENTE_RH') return (await idsComArea(q, 'rh')).filter((x) => x !== p.usuario_id);
  if (p.estado === 'PENDENTE_GESTOR') return [p.gestor_id];
  if (p.estado === 'PENDENTE_DIRETOR') return p.diretor_id ? [p.diretor_id] : ['FERIAS','FOLGA'].includes(p.tipo)?[]:(await idsComArea(q, 'adm')).filter((x) => x !== p.usuario_id);
  return [];
}

async function debitarFolgaAprovada({q,user},p){
  if(p.tipo!=='FOLGA'||p.aviso_ausencia||Number(p.horas_debito??p.horas)<=0)return;
  await q.query('select usuario_id from rh_funcionarios where usuario_id=$1 for update',[p.usuario_id]);
  const f=await funcionarioOu404(q,p.usuario_id),s=await saldoMinutos(q,f),minutos=Math.round(Number(p.horas_debito??p.horas)*60);
  const livre=s.saldo-s.pendente+(p.estado.startsWith('PENDENTE')?minutos:0);
  if(livre<minutos)throw erro(400,`${f.nome} não tem saldo disponível para esta folga (${horasTxt(livre)} livres).`);
  const debitos=p.periodos?.length?p.periodos.map(d=>({data:d.data,horas:d.blocos.length/2})):[{data:p.inicio,horas:Number(p.horas_debito??p.horas)}];
  for(const d of debitos)await q.query("insert into rh_creditos(usuario_id,data,horas,tipo,motivo,pedido_id,criado_por) values($1,$2,$3,'FOLGA',$4,$5,$6)",[p.usuario_id,d.data,-d.horas,`Folga de ${br(d.data)}`,p.id,user.id]);
}
async function publicarPedidoAprovado(ctx,p){
  const {q,notificar,avisar}=ctx;
  if(['FERIAS','FOLGA'].includes(p.tipo)){
    const calendario=await destinatariosCalendarioRh(q,p,{remetente:config.smtp.remetente});
    await q.query('update rh_pedidos set calendario_usuarios=$2,calendario_em=now() where id=$1',[p.id,calendario.ids]);
    if(p.tipo==='FERIAS')await enviarCartaFerias(q,p,{remetente:config.smtp.remetente,calendario});
    else await enviarConviteAusenciaRh(q,p,{remetente:config.smtp.remetente,calendario});
  }
  await avisarAusenciaNosProjetos(q,notificar,p.id);avisar('calendario',p.id);
}

rotasRH.get('/rh/pedidos', async (req, res) => {
  const db = await obterBanco();
  const escopo = ['meus', 'aprovar', 'todos'].includes(req.query.escopo) ? req.query.escopo : 'meus';
  if (escopo === 'todos' && !ehRH(req.user)) throw erro(403, 'A lista de todos os pedidos fica para o grupo Grupo_RH.');
  const onde = { meus: 'p.usuario_id = $1', aprovar: `p.estado like 'PENDENTE%' and ${DECIDE_PEDIDO_SQL}`, todos: 'true' }[escopo];
  const params = escopo === 'aprovar' ? [req.user.id, ehRH(req.user), req.user.adm] : escopo === 'meus' ? [req.user.id] : [];
  const r = (await db.query(`${PEDIDO_SQL} where ${onde} order by p.criado_em desc limit 500`, params)).rows;
  res.json(r.map((p) => ({ ...p, pode_cancelar: p.estado.startsWith('PENDENTE') ? p.usuario_id === req.user.id || ehRH(req.user) : p.estado === 'APROVADO' && ehRH(req.user)&&p.usuario_id!==req.user.id })));
});

rotasRH.get('/rh/pedidos/gestao',exigirRH,async(req,res)=>{
  const db=await obterBanco(),params=[],where=['true'],add=(sql,v)=>{params.push(v);where.push(sql.replace('?',`$${params.length}`));};
  if(req.query.pessoa)add('p.usuario_id=?',id(req.query.pessoa,'Funcionário'));
  if(req.query.departamento)add('f.departamento=?',texto(req.query.departamento,'Departamento',{max:200}));
  if(req.query.tipo)add('p.tipo=?',opcao(req.query.tipo,['FERIAS','FOLGA','ATESTADO','PROVA'],'Tipo'));
  if(req.query.estado==='PENDENTES')where.push("p.estado like 'PENDENTE%'");
  else if(req.query.estado)add('p.estado=?',opcao(req.query.estado,['PENDENTE_RH','PENDENTE_GESTOR','PENDENTE_DIRETOR','APROVADO','RECUSADO','CANCELADO'],'Situação'));
  if(req.query.de)add('p.fim>=?::date',dataISO(req.query.de,'Início do período'));
  if(req.query.ate)add('p.inicio<=?::date',dataISO(req.query.ate,'Fim do período'));
  if(req.query.de&&req.query.ate&&req.query.ate<req.query.de)throw erro(400,'Confira o período da ausência.');
  const pagina=Number(req.query.pagina||1);if(!Number.isInteger(pagina)||pagina<1||pagina>100000)throw erro(400,'Página inválida.');
  const alfabetica=sql=>`translate(lower(${sql}), 'áàäâãéèëêíìïîóòöôõúùüûç', 'aaaaaeeeeiiiiooooouuuuc')`;
  const ordens={pessoa:alfabetica("coalesce(nullif(x.dados->>'nome_completo',''),u.nome)"),departamento:alfabetica('f.departamento'),tipo:alfabetica("coalesce(nullif(p.tipo_legado,''), case p.tipo when 'FERIAS' then 'Férias' when 'FOLGA' then 'Folga' when 'ATESTADO' then 'Atestado' else 'Dia de prova' end)"),estado:'p.estado',motivo:alfabetica('p.motivo'),historico:'p.criado_em'};
  const campoOrdem=req.query.ordem?ordens[opcao(req.query.ordem,Object.keys(ordens),'Coluna')]:null;
  const direcao=req.query.direcao?opcao(req.query.direcao,['asc','desc'],'Ordenação'):'asc';
  const ordenar=campoOrdem?`${campoOrdem} ${direcao} nulls last, p.id ${direcao}`:'p.criado_em desc,p.id desc';
  const filtro=where.join(' and '),resumo=(await db.query(`select count(*)::int as total,count(*) filter(where p.estado like 'PENDENTE%')::int as pendentes,count(*) filter(where p.estado='APROVADO')::int as aprovados,count(*) filter(where p.estado='RECUSADO')::int as recusados,count(*) filter(where p.estado='CANCELADO')::int as cancelados from rh_pedidos p join rh_funcionarios f on f.usuario_id=p.usuario_id where ${filtro}`,params)).rows[0];
  const lista=(await db.query(`${PEDIDO_SQL} where ${filtro} order by ${ordenar} limit 50 offset $${params.length+1}`,[...params,(pagina-1)*50])).rows;
  const permitidos=new Set((await db.query(`select p.id from rh_pedidos p where p.id=any($4::int[]) and ${DECIDE_PEDIDO_SQL}`,[req.user.id,ehRH(req.user),req.user.adm,lista.map(p=>p.id)])).rows.map(p=>p.id));
  const pessoas=(await db.query("select distinct f.usuario_id,coalesce(nullif(x.dados->>'nome_completo',''),u.nome) as nome,f.departamento from rh_funcionarios f join usuarios u on u.id=f.usuario_id left join rh_fichas x on x.usuario_id=f.usuario_id where exists(select 1 from rh_pedidos p where p.usuario_id=f.usuario_id) order by nome")).rows;
  res.json({pagina,paginas:Math.max(1,Math.ceil(resumo.total/50)),resumo,pessoas,lista:lista.map(p=>({...p,pode_decidir:permitidos.has(p.id),pode_atualizar_responsaveis:p.estado.startsWith('PENDENTE'),pode_cancelar:p.estado.startsWith('PENDENTE')||p.estado==='APROVADO'&&p.usuario_id!==req.user.id}))});
});

rotasRH.get('/rh/pedidos/pessoas',async(req,res)=>{
  const db=await obterBanco();await garantirFuncionarios(db,req.user.id);
  res.json((await db.query(`select f.usuario_id,u.nome from rh_funcionarios f join usuarios u on u.id=f.usuario_id
    where u.ativo and not u.excluido and (f.desligamento is null or f.desligamento>=current_date) and f.usuario_id=$1 order by u.nome`,[req.user.id])).rows);
});
rotasRH.get('/rh/pedidos/horarios',async(req,res)=>{
  const db=await obterBanco(),uid=req.query.usuario_id ? id(req.query.usuario_id) : req.user.id;
  if(!podeSolicitarPor(req.user,uid))throw erro(403,'Você só pode consultar horários para a sua solicitação.');
  const data=dataISO(req.query.data,'Data'),f=await funcionarioOu404(db,uid);
  const j=jornadaNaData(await jornadasDaPessoa(db,uid),data);
  res.json({data,...ofertaAusenciaNaData(j,data),limite_prova:limiteProva(f.vinculo,j)});
});

// Consulta pessoal, sem gravar pedidos, reservas, anexos ou operações.
rotasRH.post('/rh/pedidos/conferir',async(req,res)=>{
  const uid=req.body.usuario_id ? id(req.body.usuario_id,'Funcionário') : req.user.id;
  if(!podeSolicitarPor(req.user,uid))throw erro(403,'Você só pode conferir solicitações para si mesmo.');
  const db=await obterBanco(),f=await funcionarioOu404(db,uid);
  const tipo=req.body.tipo ? opcao(req.body.tipo,Object.keys(TIPOS_PEDIDO),'Tipo do pedido') : null;
  const inicio=dataISO(req.body.inicio,'Início',{obrigatorio:false})||'';
  const fim=dataISO(req.body.fim,'Término',{obrigatorio:false})||'';
  let periodos=[];
  try{if(req.body.periodos?.length)periodos=normalizarPeriodosFolga(req.body.periodos);else if(req.body.periodos!=null&&!Array.isArray(req.body.periodos))throw Error('Informe as datas e horários da ausência.');}catch(e){throw erro(400,e.message);}
  if(tipo==='FERIAS'&&periodos.length)throw erro(400,'Férias usam início e término, sem blocos de horários.');
  res.json(await conferirSolicitacao(db,f,{tipo,inicio,fim,periodos}));
});

rotasRH.post('/rh/avisos-ausencia',mutacao(async({q,user,auditar,avisar,notificar},req)=>{
  if(req.body.usuario_id&&id(req.body.usuario_id)!==user.id)throw erro(403,'Você só pode comunicar sua própria ausência.');
  const f=await funcionarioOu404(q,user.id);
  if(f.registra_ponto)throw erro(400,'Quem possui banco de horas deve usar a solicitação de folga.');
  const inicio=dataISO(req.body.inicio,'Início da ausência'),fim=dataISO(req.body.fim||req.body.inicio,'Fim da ausência');
  if(fim<inicio||Date.parse(fim)-Date.parse(inicio)>366*86400000)throw erro(400,'Confira o período da ausência.');
  const motivo=texto(req.body.motivo,'Motivo',{obrigatorio:true,max:300});
  const repetido=(await q.query("select id from rh_pedidos where usuario_id=$1 and estado not in ('RECUSADO','CANCELADO') and inicio<=$3 and fim>=$2",[user.id,inicio,fim])).rows[0];
  if(repetido)throw erro(409,'Já existe uma solicitação ou aviso para esse período.');
  const p=(await q.query(`insert into rh_pedidos(usuario_id,tipo,inicio,fim,motivo,observacao,estado,criado_por,aviso_ausencia,tipo_legado,historico)
    values($1,'FOLGA',$2,$3,$4,$5,'PENDENTE_RH',$1,true,'Aviso de ausência',$6) returning id`,[user.id,inicio,fim,motivo,textoLongo(req.body.observacao,'Observação',{max:1000}),JSON.stringify([{quando:new Date().toISOString(),quem:user.nome,acao:'Comunicou ausência para ciência do RH'}])])).rows[0];
  await notificar((await idsComArea(q,'rh')).filter(uid=>uid!==user.id),{titulo:`Ausência de ${f.nome} para ciência do RH`,texto:`${br(inicio)} a ${br(fim)}. ${motivo}`,link:'aprovacoes?tipo=rh'});
  await auditar('rh_pedido',p.id,'AVISAR_AUSENCIA',null,{inicio,fim,sem_banco:true},motivo);avisar('rh_pedido',p.id);
  return{status:201,corpo:{id:p.id,estado:'PENDENTE_RH'}};
}));
rotasRH.post('/rh/pedidos', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  await garantirFuncionarios(q, user.id);
  const usuarioId=req.body.usuario_id ? id(req.body.usuario_id,'Funcionário') : user.id;
  if(!podeSolicitarPor(user,usuarioId))throw erro(403,'Você só pode enviar solicitações para si mesmo.');
  const f = await funcionarioOu404(q, usuarioId);
  if(f.registra_ponto===false&&req.body.tipo!=='FERIAS')throw erro(400,'Você não possui banco de horas. Use Comunicar ausência para ciência do RH.');
  if (!f.usuario_ativo) throw erro(400, 'Selecione um funcionário ativo.');
  if (f.desligamento && f.desligamento < hojeISO()) throw erro(400, 'Seu cadastro no RH está desligado.');
  // Impede reservas e blocos sobrepostos em solicitações concorrentes.
  await q.query('select usuario_id from rh_funcionarios where usuario_id=$1 for update',[f.usuario_id]);
  const tipo = opcao(req.body.tipo, Object.keys(TIPOS_PEDIDO), 'Tipo do pedido');
  let periodos=[];
  try{if(req.body.periodos!=null)periodos=normalizarPeriodosFolga(req.body.periodos);}catch(e){throw erro(400,e.message);}
  if(tipo==='FERIAS'&&periodos.length)throw erro(400,'Férias usam início e término, sem blocos de horários.');
  const detalhado=req.body.formato==='DETALHADO'||periodos.length>0;
  if(detalhado&&tipo!=='FERIAS'&&!periodos.length)throw erro(400,'Adicione as datas e selecione os horários da ausência.');
  const motivoPedido=detalhado ? texto(req.body.motivo,'Motivo',{max:300,obrigatorio:true}) : textoLongo(req.body.motivo,'Observação',{max:1000});
  const observacao=textoLongo(req.body.observacao,'Observação',{max:1000});
  let comprovanteUrl;try{comprovanteUrl=linkComprovante(req.body.comprovante_url);}catch(e){throw erro(400,e.message);}
  const inicio = periodos[0]?.data || dataISO(req.body.inicio, tipo === 'FERIAS' ? 'Primeiro dia das férias' : 'Data');
  let fim = inicio;
  let horas = null;
  const jornadas = await jornadasDaPessoa(q, f.usuario_id);
  const jornada = jornadaNaData(jornadas, inicio);
  if(detalhado){
    fim=tipo==='FERIAS' ? dataISO(req.body.fim,'Término das férias',{obrigatorio:false})||'' : periodos.at(-1).data;
    const conferencia=await conferirSolicitacao(q,f,{tipo,inicio,fim,periodos},jornadas);
    if(!conferencia.pode_solicitar)throw erro(400,conferencia.motivos.join(' '));
    horas=tipo==='FERIAS'?null:totalMinutosFolga(periodos)/60;
  } else if (tipo === 'FERIAS') {
    fim = somarDias(inicio, DIAS_FERIAS - 1);
    if(req.body.fim && dataISO(req.body.fim,'Término das férias')!==fim)throw erro(400,'Cada pedido de férias corresponde a 15 dias corridos. Confira o término.');
    // Serializa as reservas da pessoa para dois pedidos simultâneos não consumirem o mesmo ponto.
    await q.query('select usuario_id from rh_funcionarios where usuario_id = $1 for update', [f.usuario_id]);
    if (!f.efetivacao) throw erro(400, 'Peça ao RH para preencher a data de efetivação antes de solicitar férias.');
    const pontos = pontosDeFerias(f.efetivacao, inicio);
    const usados = Number((await q.query(`select count(*)::int as n from rh_pedidos where usuario_id = $1 and tipo = 'FERIAS' and estado not in ('RECUSADO', 'CANCELADO')
      and ($2::date is null or inicio >= $2)`, [f.usuario_id, f.readmitido_em || null])).rows[0].n);
    if (pontos <= usados) throw erro(400, 'Sem pontos de férias disponíveis: cada ano completo desde a efetivação concede um pedido de 15 dias. Pedidos pendentes também reservam um ponto.');
    if (fim.slice(0, 4) !== inicio.slice(0, 4)) throw erro(400, 'As férias não podem passar de 31/12: escolha outro início.');
  } else if (tipo === 'ATESTADO') {
    fim = dataISO(req.body.fim, 'Último dia', { obrigatorio: false }) || inicio;
    if (fim < inicio) throw erro(400, 'O último dia precisa ser igual ou depois do primeiro.');
    if (fim === inicio) horas = decimal(req.body.horas, 'Horas (vazio = dia inteiro)', { obrigatorio: false, min: 0.5, max: 24 });
  } else {
    const previsto = minutosPrevistos(jornada, inicio) / 60;
    if (!previsto) throw erro(400, `${br(inicio)} não é dia de trabalho na sua jornada.`);
    horas = decimal(req.body.horas, 'Horas', { min: 0.5, max: previsto });
    if (Math.round(horas * 2) !== horas * 2) throw erro(400, 'As horas vão de meia em meia hora (ex.: 1,5).');
    if (tipo === 'PROVA') {
      const limite = limiteProva(f.vinculo, jornada);
      if (horas > limite) throw erro(400, `O dia de prova vai até ${String(limite).replace('.', ',')} h.`);
    } else {
      const s = await saldoMinutos(q, f);
      if (s.saldo - s.pendente < horas * 60) {
        throw erro(400, `Saldo do banco insuficiente: você tem ${horasTxt(s.saldo - s.pendente)} livres${s.pendente ? ` (${horasTxt(s.pendente)} já em folgas pedidas)` : ''}.`);
      }
    }
  }
  const documentoId = idOpcional(req.body.documento_id, 'Comprovante');
  if (['ATESTADO', 'PROVA'].includes(tipo) && !documentoId&&!comprovanteUrl) throw erro(400, 'Anexe o comprovante ou informe o link.');
  if (documentoId) {
    const doc = (await q.query('select enviado_por, entidade from documentos where id = $1 and ativo', [documentoId])).rows[0];
    if (!doc || doc.enviado_por !== user.id || doc.entidade) throw erro(400, 'Envie o comprovante de novo.');
  }
  const conflitos = (await q.query(
    `select tipo, inicio::text as inicio,fim::text as fim from rh_pedidos where usuario_id = $1 and estado not in ('RECUSADO', 'CANCELADO')
       and tipo = 'FERIAS' and daterange(inicio, fim, '[]') && daterange($2::date, $3::date, '[]')`, [f.usuario_id, inicio, fim],
  )).rows;
  const conflito=conflitos.find(c=>!periodos.length||periodos.some(p=>p.data>=c.inicio&&p.data<=c.fim));
  if (conflito) throw erro(400, `Já existe pedido de férias que começa em ${br(conflito.inicio)} nesse período.`);
  if(periodos.length){
    const existentes=(await q.query("select periodos from rh_pedidos where usuario_id=$1 and estado not in ('RECUSADO','CANCELADO') and inicio<=$3 and fim>=$2",[f.usuario_id,inicio,fim])).rows;
    if(existentes.some(p=>p.periodos?.some(a=>periodos.some(b=>a.data===b.data&&a.blocos.some(h=>b.blocos.includes(h))))))throw erro(400,'Já existe uma solicitação para um dos horários selecionados.');
  }
  const {gestor_id:gestor,diretor_id:diretor}=await responsaveisPedidoRh(q,f);
  const solicitanteRh=ehRH(user),estado = proximoEstado(tipo, null, { usuario_id:f.usuario_id,solicitante_rh:solicitanteRh,gestor_id: gestor, diretor_id: diretor });
  const dispensadas=['FERIAS','FOLGA'].includes(tipo)?[solicitanteRh&&'RH',gestor===f.usuario_id&&'gerente',tipo==='FERIAS'&&diretor===f.usuario_id&&'diretor'].filter(Boolean):[];
  const historicoInicial=[{quando:new Date().toISOString(),quem:user.nome,acao:'Pediu'},...(dispensadas.length?[{quando:new Date().toISOString(),quem:'Sistema',acao:`Dispensou as etapas do próprio solicitante: ${dispensadas.join(', ')}.`}]:[])];
  const p = (await q.query(
    `insert into rh_pedidos (usuario_id, tipo, inicio, fim, horas, motivo, documento_id, estado, gestor_id, diretor_id, historico,observacao,periodos,comprovante_url,criado_por,solicitante_rh)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,$12,$13,$14,$15,$16) returning *`,
    [f.usuario_id, tipo, inicio, fim, horas, motivoPedido, documentoId, estado, gestor, diretor,
      JSON.stringify(historicoInicial),observacao,JSON.stringify(periodos),comprovanteUrl,user.id,solicitanteRh],
  )).rows[0];
  if (documentoId) await q.query(`update documentos set entidade = 'rh_pedido', entidade_id = $2 where id = $1`, [documentoId, p.id]);
  if(estado==='APROVADO'){const ctx={q,user,auditar,avisar,notificar};await debitarFolgaAprovada(ctx,p);await publicarPedidoAprovado(ctx,p);}
  await notificar(await idsDoPasso(q, p), {
    titulo: `${TIPOS_PEDIDO[tipo]} de ${f.nome} para aprovar`, texto: `${br(inicio)}${fim !== inicio ? ` a ${br(fim)}` : ''}${horas ? ` · ${String(horas).replace('.', ',')} h` : ''}`,
    link: estado === 'PENDENTE_RH' ? 'rh-pedidos' : 'aprovacoes?tipo=rh',
  });
  await auditar('rh_pedido', p.id, 'CRIAR', null, { tipo, inicio, fim, horas });
  avisar('rh_pedido', p.id);
  return { status: 201, corpo: { id: p.id, estado } };
}));

rotasRH.post('/rh/pedidos/:id/decidir', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const pid = id(req.params.id);
  const p = (await q.query(`${PEDIDO_SQL} where p.id = $4 and p.estado like 'PENDENTE%' and ${DECIDE_PEDIDO_SQL} for update of p`,
    [user.id, ehRH(user), user.adm, pid])).rows[0];
  if (!p) throw erro(403, 'Este pedido já foi decidido ou não espera a sua decisão. A tela foi atualizada.');
  if (Number(req.body.versao) !== p.versao) throw erro(409, 'Outra pessoa mexeu neste pedido. A tela foi atualizada; confira e repita.');
  const aprovar = bool(req.body.aprovar);
  const motivoTxt = texto(req.body.motivo, 'Motivo', { max: 500, obrigatorio: !aprovar });
  const f = await funcionarioOu404(q, p.usuario_id);
  const responsaveis=await responsaveisPedidoRh(q,f,p);
  const novo={...p,...responsaveis,rh_aprovador_id:p.estado==='PENDENTE_RH'?user.id:p.rh_aprovador_id};
  if(p.estado==='PENDENTE_GESTOR'&&responsaveis.gestor_id!==p.gestor_id||p.estado==='PENDENTE_DIRETOR'&&responsaveis.diretor_id!==p.diretor_id)throw erro(409,'Os responsáveis do departamento mudaram. Peça ao RH para atualizar os responsáveis deste pedido.');
  const estado = aprovar ? proximoEstado(p.tipo, p.estado, novo) : 'RECUSADO';
  if(estado==='APROVADO')await debitarFolgaAprovada({q,user},novo);
  const historico = [...(p.historico || []), { quando: new Date().toISOString(), quem: user.nome, acao: aprovar ? 'Aprovou' : 'Recusou', motivo: motivoTxt }];
  await q.query('update rh_pedidos set estado = $2, historico = $3, gestor_id=$4,diretor_id=$5,rh_aprovador_id=$6,atualizado_em = now(), versao = versao + 1 where id = $1', [p.id, estado, JSON.stringify(historico),novo.gestor_id,novo.diretor_id,novo.rh_aprovador_id]);
  const rotulo = `${TIPOS_PEDIDO[p.tipo]} de ${br(p.inicio)}${p.fim !== p.inicio ? ` a ${br(p.fim)}` : ''}`;
  if (estado === 'APROVADO') await publicarPedidoAprovado({q,user,auditar,avisar,notificar},novo);
  if (estado === 'APROVADO' || estado === 'RECUSADO') {
    await notificar([p.usuario_id], { titulo: `${rotulo}: ${estado === 'APROVADO' ? 'aprovado' : 'recusado'}`, texto: motivoTxt ? `Motivo: ${motivoTxt}` : '', link: 'meu-rh?aba=pedidos' });
  } else {
    await notificar(await idsDoPasso(q, { ...novo, estado }), { titulo: `${TIPOS_PEDIDO[p.tipo]} de ${p.pessoa} para aprovar`, texto: rotulo, link: 'aprovacoes?tipo=rh' });
  }
  await auditar('rh_pedido', p.id, aprovar ? 'APROVAR' : 'RECUSAR', { estado: p.estado }, { estado }, motivoTxt);
  avisar('rh_pedido', p.id);
  return { corpo: { estado } };
}));

rotasRH.post('/rh/pedidos/:id/responsaveis',exigirRH,mutacao(async(ctx,req)=>{
  const {q,user,auditar,avisar,notificar}=ctx;
  const p=(await q.query(`${PEDIDO_SQL} where p.id=$1 for update of p`,[id(req.params.id)])).rows[0];
  if(!p||!p.estado.startsWith('PENDENTE'))throw erro(409,'O pedido não está mais pendente. Atualize a tela.');
  if(versao(req.body.versao)!==p.versao)throw erro(409,'O pedido mudou. Atualize a tela.');
  const novo={...p,...await responsaveisPedidoRh(q,await funcionarioOu404(q,p.usuario_id),p)};
  let estado=p.estado;
  if(p.estado==='PENDENTE_GESTOR'&&novo.gestor_id===p.usuario_id||p.estado==='PENDENTE_DIRETOR'&&(novo.diretor_id===p.usuario_id||novo.gestor_id&&novo.gestor_id===novo.diretor_id))estado=proximoEstado(p.tipo,p.estado,novo);
  if(estado==='APROVADO')await debitarFolgaAprovada(ctx,novo);
  const historico=[...p.historico,{quando:new Date().toISOString(),quem:user.nome,acao:'Atualizou responsáveis conforme o departamento',motivo:estado!==p.estado?'Etapa do próprio solicitante dispensada.':''}];
  await q.query('update rh_pedidos set gestor_id=$2,diretor_id=$3,estado=$4,historico=$5,versao=versao+1,atualizado_em=now() where id=$1',[p.id,novo.gestor_id,novo.diretor_id,estado,JSON.stringify(historico)]);
  if(estado==='APROVADO')await publicarPedidoAprovado(ctx,novo);
  else await notificar(await idsDoPasso(q,{...novo,estado}),{titulo:'Pedido aguardando sua aprovação',texto:`${TIPOS_PEDIDO[p.tipo]} de ${p.pessoa}.`,link:'aprovacoes?tipo=rh'});
  await auditar('rh_pedido',p.id,'ATUALIZAR_RESPONSAVEIS',{gestor_id:p.gestor_id,diretor_id:p.diretor_id},{gestor_id:novo.gestor_id,diretor_id:novo.diretor_id,estado});avisar('rh_pedido',p.id);
  return{corpo:{estado}};
}));

// Cancelar: quem pediu (ainda em aprovação) ou o RH. Folga já aprovada devolve as horas ao banco.
rotasRH.post('/rh/pedidos/:id/cancelar', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const p = (await q.query(`${PEDIDO_SQL} where p.id = $1 for update of p`, [id(req.params.id)])).rows[0];
  if (!p) throw erro(404, 'Pedido não encontrado.');
  const pendente = p.estado.startsWith('PENDENTE');
  if (!(pendente && (p.usuario_id === user.id || ehRH(user))) && !(p.estado === 'APROVADO' && ehRH(user))) {
    throw erro(403, pendente ? 'Só quem pediu ou o RH cancela este pedido.' : 'Só o RH cancela um pedido já aprovado.');
  }
  if (p.estado === 'APROVADO' && p.usuario_id === user.id) throw erro(403, 'Após a aprovação final, outra pessoa do RH precisa tratar o cancelamento.');
  const motivoTxt = texto(req.body.motivo, 'Motivo', { max: 500, obrigatorio: p.estado === 'APROVADO' });
  if (p.estado === 'APROVADO' && p.tipo === 'FOLGA' && !p.aviso_ausencia) {
    const estornos=p.periodos?.length ? p.periodos.map(d=>({data:d.data,horas:d.blocos.length/2})) : [{data:p.inicio,horas:Number(p.horas_debito??p.horas)}];
    for(const estorno of estornos)await q.query(
      `insert into rh_creditos (usuario_id, data, horas, tipo, motivo, pedido_id, criado_por) values ($1, $2, $3, 'ESTORNO_FOLGA', $4, $5, $6)`,
      [p.usuario_id, estorno.data, estorno.horas, `Folga de ${br(estorno.data)} cancelada: ${motivoTxt}`, p.id, user.id],
    );
  }
  const historico = [...(p.historico || []), { quando: new Date().toISOString(), quem: user.nome, acao: 'Cancelou', motivo: motivoTxt }];
  await q.query(`update rh_pedidos set estado = 'CANCELADO', historico = $2, atualizado_em = now(), versao = versao + 1 where id = $1`, [p.id, JSON.stringify(historico)]);
  if(p.estado==='APROVADO'&&['FERIAS','FOLGA'].includes(p.tipo)){await enviarConviteAusenciaRh(q,p,{remetente:config.smtp.remetente,cancelado:true});avisar('calendario',p.id);}
  // Ausência que já tinha mudado as datas de algum cronograma: as datas voltam e o Gerente é avisado.
  for (const c of (await q.query(
    `select c.id, c.nome, c.gerente_id, c.diretor_id from eng_ausencias a join centros_custo c on c.id = a.centro_id where a.pedido_id = $1 and a.estado = 'APLICADA'`, [p.id],
  )).rows) {
    await recalcular(q, c.id);
    avisar('cronograma', c.id);
    const quem = c.gerente_id && c.gerente_id !== p.usuario_id ? c.gerente_id : c.diretor_id;
    if (quem) await notificar([quem], { titulo: `${TIPOS_PEDIDO[p.tipo]} de ${p.pessoa} cancelada: as datas de ${c.nome} voltaram`, texto: motivoTxt ? `Motivo: ${motivoTxt}` : '', link: `cronograma?id=${c.id}`, email: false });
  }
  if (p.usuario_id !== user.id) {
    await notificar([p.usuario_id], { titulo: `${TIPOS_PEDIDO[p.tipo]} de ${br(p.inicio)} cancelado pelo RH`, texto: motivoTxt ? `Motivo: ${motivoTxt}` : '', link: 'meu-rh?aba=pedidos' });
  }
  await auditar('rh_pedido', p.id, 'CANCELAR', { estado: p.estado }, { estado: 'CANCELADO' }, motivoTxt);
  avisar('rh_pedido', p.id);
}));

// Meu RH: cadastro, saldo do banco e férias por ano.
rotasRH.get('/rh/eu', async (req, res) => {
  const db = await obterBanco();
  await garantirFuncionarios(db, req.user.id);
  const f = (await db.query('select usuario_id from rh_funcionarios where usuario_id = $1', [req.user.id])).rows[0];
  if (!f) return res.json({ funcionario: null });
  const ff = await funcionarioOu404(db, req.user.id);
  const hoje = hojeISO();
  const b = await dadosDoBanco(db, ff, hoje, hoje);
  const jornada = jornadaNaData(b.jornadas, hoje);
  const ferias = (await db.query(
    `select extract(year from inicio)::int as ano, sum(fim - inicio + 1)::int as dias from rh_pedidos
      where usuario_id = $1 and tipo = 'FERIAS' and estado = 'APROVADO' group by 1 order by 1 desc`, [req.user.id],
  )).rows;
  const consumoFerias = (await db.query(`select
    count(*) filter (where estado = 'APROVADO')::int as usados,
    count(*) filter (where estado like 'PENDENTE%')::int as reservados
    from rh_pedidos where usuario_id = $1 and tipo = 'FERIAS' and ($2::date is null or inicio >= $2)`, [req.user.id, ff.readmitido_em || null])).rows[0];
  const adquiridos = pontosDeFerias(ff.efetivacao, hoje);
  res.json({
    funcionario: {
      nome: ff.nome, cargo: ff.cargo, setor: ff.setor, vinculo: ff.vinculo, admissao: ff.admissao, efetivacao: ff.efetivacao, matricula: ff.matricula,registra_ponto:ff.registra_ponto,pasta_url:ff.pasta_url,
      gestor: ff.gestor_id ? (await db.query('select nome from usuarios where id = $1', [ff.gestor_id])).rows[0]?.nome : null,
      diretor: ff.diretor_id ? (await db.query('select nome from usuarios where id = $1', [ff.diretor_id])).rows[0]?.nome : null,
    },
    saldo: b.saldo, futuros: b.futuros, jornada, ferias, limite_prova: limiteProva(ff.vinculo, jornada),
    pontos_ferias: { adquiridos, usados: consumoFerias.usados, reservados: consumoFerias.reservados,
      disponiveis: Math.max(0, adquiridos - consumoFerias.usados - consumoFerias.reservados), efetivacao: ff.efetivacao },
  });
});

// ---------------- Folha do mês ----------------

const FOLHA_SQL = `select fo.id, to_char(fo.mes, 'YYYY-MM') as mes, fo.estado, fo.aprovador_id, a.nome as aprovador_nome,
    fo.gerente_id, g.nome as gerente_nome, fo.centro_id, cc.nome as centro_nome, fo.gerente_aprovou_por, ga.nome as gerente_aprovou_nome, fo.gerente_aprovou_em,
    fo.total, fo.itens, fo.criado_por, c.nome as criado_por_nome, fo.criado_em, fo.decidido_em, d.nome as decidido_por_nome, fo.motivo, fo.versao
  from rh_folhas fo left join usuarios a on a.id = fo.aprovador_id left join usuarios c on c.id = fo.criado_por left join usuarios d on d.id = fo.decidido_por
  left join usuarios g on g.id = fo.gerente_id left join usuarios ga on ga.id = fo.gerente_aprovou_por left join centros_custo cc on cc.id = fo.centro_id`;
// Quem decide agora: 1º o Gerente do centro que aprova a folha; 2º o Diretor (sem Diretor, o ADM).
// Quem gerou a folha nunca aprova, e quem aprovou como Gerente não aprova de novo como Diretor.
export const DECIDE_FOLHA_SQL = `(fo.criado_por <> $1 and (
  (fo.estado = 'AGUARDANDO_GERENTE' and pode_aprovar_por(fo.gerente_id, $1))
  or (fo.estado = 'AGUARDANDO_DIRETOR' and coalesce(fo.gerente_aprovou_por, 0) <> $1
      and (pode_aprovar_por(fo.aprovador_id, $1) or (fo.aprovador_id is null and $2)))))`;

// Aprovadores da folha: o Gerente e o Diretor do centro marcado em ADM › Centros de custo.
// Sobe um nível: quem gera não aprova (Gerente que gerou: vai direto ao Diretor; Diretor que gerou: vai ao ADM).
// Gerente e Diretor iguais: aprova uma vez só. Pessoa desativada não recebe a folha.
export async function aprovadoresFolha(q, criadoPor = 0) {
  const c = (await q.query(
    `select c.id, c.nome, g.id as gerente_id, g.nome as gerente_nome, d.id as diretor_id, d.nome as diretor_nome
       from centros_custo c left join usuarios g on g.id = c.gerente_id and g.ativo left join usuarios d on d.id = c.diretor_id and d.ativo
      where c.aprova_folha and c.ativo limit 1`,
  )).rows[0];
  if (!c) return { centro_id: null, centro_nome: null, gerente_id: null, gerente_nome: null, diretor_id: null, diretor_nome: null };
  let gerente = c.gerente_id && c.gerente_id !== criadoPor ? c.gerente_id : null;
  const diretor = c.diretor_id && c.diretor_id !== criadoPor ? c.diretor_id : null;
  if (gerente && gerente === diretor) gerente = null;
  return {
    centro_id: c.id, centro_nome: c.nome,
    gerente_id: gerente, gerente_nome: gerente ? c.gerente_nome : null,
    diretor_id: diretor, diretor_nome: diretor ? c.diretor_nome : null,
  };
}

// Funcionários ativos no mês com o salário vigente no último dia.
async function itensDaFolha(q, mes) {
  const [a, m] = mes.split('-').map(Number);
  const de = `${mes}-01`;
  const ate = new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
  const r = (await q.query(
    `select f.usuario_id, u.nome, f.vinculo, s.salario, s.partes
       from rh_funcionarios f join usuarios u on u.id = f.usuario_id
       left join lateral (select s.salario, s.partes from rh_salarios s where s.usuario_id = f.usuario_id and s.inicio <= $2 order by s.inicio desc limit 1) s on true
      where (f.admissao is null or f.admissao <= $2) and (f.desligamento is null or f.desligamento >= $1)
      order by u.nome`, [de, ate],
  )).rows;
  return r.map((x) => ({ ...x, salario: x.salario == null ? null : Number(x.salario), partes: (x.partes || []).map((p) => ({ fonte: p.fonte, valor: Number(p.valor) })) }));
}

rotasRH.get('/rh/folhas', async (req, res) => {
  const db = await obterBanco();
  const rh = ehRH(req.user);
  const r = (await db.query(
    `${FOLHA_SQL} where $3 or ${DECIDE_FOLHA_SQL} or fo.aprovador_id = $1 or fo.gerente_id = $1 order by fo.mes desc, fo.id desc limit 60`,
    [req.user.id, req.user.adm, rh],
  )).rows;
  const decide = new Set((await db.query(`select fo.id from rh_folhas fo where ${DECIDE_FOLHA_SQL}`, [req.user.id, req.user.adm])).rows.map((x) => x.id));
  res.json(r.map((x) => ({ ...x, decide: decide.has(x.id) })));
});

rotasRH.get('/rh/folhas/previa', exigirRH, async (req, res) => {
  const db = await obterBanco();
  const mes = /^\d{4}-\d{2}$/.test(String(req.query.mes || '')) ? req.query.mes : hojeISO().slice(0, 7);
  const itens = await itensDaFolha(db, mes);
  res.json({ mes, itens, total: itens.reduce((s, x) => s + (x.salario || 0), 0), aprovadores: await aprovadoresFolha(db, req.user.id) });
});

rotasRH.post('/rh/folhas', exigirRH, mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const mes = String(req.body.mes || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) throw erro(400, 'Escolha o mês da folha (AAAA-MM).');
  // Todo login é funcionário (ficha em branco até o RH preencher): entra na folha só quem tem salário.
  const itens = (await itensDaFolha(q, mes)).filter((x) => x.salario != null);
  if (!itens.length) throw erro(400, 'Nenhum funcionário ativo com salário neste mês. Cadastre o salário em RH › Funcionários.');
  const ap = await aprovadoresFolha(q, user.id);
  const estadoInicial = ap.gerente_id ? 'AGUARDANDO_GERENTE' : 'AGUARDANDO_DIRETOR';
  const total = Math.round(itens.reduce((s, x) => s + x.salario * 100, 0)) / 100;
  let fo;
  try {
    fo = (await q.query(
      `insert into rh_folhas (mes, estado, centro_id, gerente_id, aprovador_id, total, itens, criado_por) values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
      [`${mes}-01`, estadoInicial, ap.centro_id, ap.gerente_id, ap.diretor_id, total, JSON.stringify(itens), user.id],
    )).rows[0];
  } catch (e) {
    if (e.code === '23505') throw erro(409, `A folha de ${mes.split('-').reverse().join('/')} já foi gerada. Se foi recusada, gere de novo depois da recusa.`);
    throw e;
  }
  const destino = ap.gerente_id ? [ap.gerente_id] : ap.diretor_id ? [ap.diretor_id]
    : (await idsComArea(q, 'adm')).filter((x) => x !== user.id);
  await notificar(destino, { titulo: `Folha de ${mes.split('-').reverse().join('/')} para aprovar`, texto: `${itens.length} pessoas · total ${total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`, link: 'aprovacoes?tipo=folha' });
  await auditar('rh_folha', fo.id, 'GERAR', null, { mes, pessoas: itens.length, total });
  avisar('rh_folha', fo.id);
  return { status: 201, corpo: { id: fo.id } };
}));

// 5º dia útil do mês seguinte (vencimento do salário pela CLT).
async function quintoDiaUtil(q, mes) {
  const [a, m] = mes.split('-').map(Number);
  const prox = new Date(Date.UTC(a, m, 1)).toISOString().slice(0, 10);
  // Para o salário, o sábado conta como dia útil; domingo e feriado, não.
  const cal = calendarioDeTrabalho({ diasSemana: [1, 2, 3, 4, 5, 6], feriados: await datasDeFeriado(q, prox, somarDias(prox, 40)) });
  return cal.somarDiasUteis(cal.proximoUtil(prox), 4);
}

rotasRH.post('/rh/folhas/:id/decidir', mutacao(async (ctx, req) => {
  const { q, user, auditar, avisar, notificar } = ctx;
  const fo = (await q.query(`${FOLHA_SQL} where fo.id = $3 and ${DECIDE_FOLHA_SQL} for update of fo`, [user.id, user.adm, id(req.params.id)])).rows[0];
  if (!fo) throw erro(403, 'Esta folha já foi decidida ou não espera a sua aprovação. A tela foi atualizada.');
  const aprovar = bool(req.body.aprovar);
  const motivoTxt = texto(req.body.motivo, 'Motivo', { max: 500, obrigatorio: !aprovar });
  const mesBR = fo.mes.split('-').reverse().join('/');
  // 1º passo (Gerente do centro que aprova a folha): aprovada, segue para o Diretor (sem Diretor, o ADM).
  if (aprovar && fo.estado === 'AGUARDANDO_GERENTE') {
    await q.query(`update rh_folhas set estado = 'AGUARDANDO_DIRETOR', gerente_aprovou_por = $2, gerente_aprovou_em = now(), versao = versao + 1 where id = $1`,
      [fo.id, user.id]);
    const destino = fo.aprovador_id ? [fo.aprovador_id]
      : (await idsComArea(q, 'adm')).filter((x) => x !== user.id && x !== fo.criado_por);
    await notificar(destino, { titulo: `Folha de ${mesBR} para aprovar`, texto: `Aprovada pelo Gerente (${user.nome}). ${fo.itens.length} pessoas · total ${Number(fo.total).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`, link: 'aprovacoes?tipo=folha' });
    await notificar([fo.criado_por], { titulo: `Folha de ${mesBR}: aprovada pelo Gerente`, texto: 'Agora segue para o Diretor.', link: 'rh?aba=folha' });
    await auditar('rh_folha', fo.id, 'APROVAR_GERENTE', { estado: fo.estado }, { estado: 'AGUARDANDO_DIRETOR' }, motivoTxt);
    avisar('rh_folha', fo.id);
    return { corpo: { estado: 'AGUARDANDO_DIRETOR' } };
  }
  const estado = aprovar ? 'APROVADA' : 'RECUSADA';
  await q.query('update rh_folhas set estado = $2, decidido_por = $3, decidido_em = now(), motivo = $4, versao = versao + 1 where id = $1',
    [fo.id, estado, user.id, motivoTxt]);
  if (aprovar) {
    const vencimento = await quintoDiaUtil(q, fo.mes);
    // Uma conta por fonte da remuneração (salário de uma fonte só: uma conta, com a chave de sempre).
    let contas = 0;
    for (const it of fo.itens) {
      const partes = it.partes?.length ? it.partes : [{ fonte: '', valor: it.salario }];
      for (const [i, parte] of partes.entries()) {
        await garantirTituloFolha(ctx, { folhaId: fo.id, mes: fo.mes, usuarioId: it.usuario_id, nome: it.nome, vinculo: it.vinculo, salario: parte.valor, vencimento,
          fonte: parte.fonte, parte: partes.length > 1 ? i + 1 : null });
        contas += 1;
      }
    }
    const fin = await idsComArea(q, 'financeiro');
    await notificar(fin, { titulo: `Folha de ${fo.mes.split('-').reverse().join('/')} aprovada: ${contas} ${contas === 1 ? 'conta' : 'contas'} de salário em Contas a pagar`, link: 'pagamentos' });
  }
  await notificar([fo.criado_por], { titulo: `Folha de ${fo.mes.split('-').reverse().join('/')} ${aprovar ? 'aprovada' : 'recusada'}`, texto: motivoTxt ? `Motivo: ${motivoTxt}` : '', link: 'rh?aba=folha' });
  await auditar('rh_folha', fo.id, aprovar ? 'APROVAR' : 'RECUSAR', { estado: fo.estado }, { estado }, motivoTxt);
  avisar('rh_folha', fo.id);
  return { corpo: { estado } };
}));
