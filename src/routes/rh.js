// RH (docs/rh.md): funcionários, salário, jornada, ponto, banco de horas, pedidos (férias, folga,
// atestado, prova) e a folha do mês.
//  - RH e ADM editam o banco de todos. Gestores consultam todos; funcionários consultam o próprio.
//    Aprovações de ponto e de pedidos mantêm a regra de não aprovar o próprio pedido.
//  - Ponto: as batidas vêm do PontoFácil (src/lib/ponto.js), a cada 10 minutos; ninguém lança ponto aqui.
//    Batida errada ou que faltou: a pessoa pede o ajuste no Meu RH, o RH aprova e o sistema grava no
//    PontoFácil, com o motivo.
//  - Banco de Horas fica em Minhas: cada pessoa vê o próprio, gestores veem todos e RH/ADM editam todos.
//    Os pedidos continuam com seu fluxo de aprovação.
//  - Pedidos: Férias RH → Gestor → Diretor; Folga RH → Gestor (desconta do banco na aprovação final);
//    Atestado só o RH; Prova só o Gestor. Sem Gestor, o passo dele é pulado; sem Diretor, decide o ADM.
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
  bancoDeHoras, minutosDe, somarDias, jornadaNaData, minutosPrevistos, limiteProva,
} from '../lib/rh-banco.js';
import { marcacoesDoPonto, sincronizarPonto, statusPonto } from '../lib/ponto.js';
import { clienteConfigurado, TIPO_PARA_LA } from '../lib/pontofacil.js';
import { emitir } from '../lib/realtime.js';
import { datasDeFeriado } from '../lib/feriados.js';
import { calendarioDeTrabalho } from '../lib/cronograma.js';
import { garantirTituloFolha } from '../lib/fin-real.js';
import { projetosAtingidos, TIPO_AUSENCIA } from '../lib/ausencias.js';
import { recalcular } from '../lib/engenharia.js';
import { garantirFuncionarios } from '../lib/rh-funcionarios.js';
import { jornadasDaPessoa, eventosNoPeriodo, eventosDaPessoa } from '../lib/rh-jornadas.js';
import { garantirNaEstrutura } from './rh-central.js';
import { pontosDeFerias } from '../lib/rh-ferias.js';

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
export const TIPOS_PEDIDO = { FERIAS: 'Férias', FOLGA: 'Folga do banco de horas', ATESTADO: 'Atestado', PROVA: 'Dia de prova' };
const FLUXO = { FERIAS: ['RH', 'GESTOR', 'DIRETOR'], FOLGA: ['RH', 'GESTOR'], ATESTADO: ['RH'], PROVA: ['GESTOR'] };
const ESTADO_DO_PASSO = { RH: 'PENDENTE_RH', GESTOR: 'PENDENTE_GESTOR', DIRETOR: 'PENDENTE_DIRETOR' };
const PASSO_DO_ESTADO = { PENDENTE_RH: 'RH', PENDENTE_GESTOR: 'GESTOR', PENDENTE_DIRETOR: 'DIRETOR' };
const DIAS_FERIAS = 15;
const ehRH = (user) => pode(user, 'rh');
const exigirRH = exigir('rh');
const br = (iso) => String(iso).slice(0, 10).split('-').reverse().join('/');
const horasTxt = (min) => `${min < 0 ? '−' : ''}${Math.floor(Math.abs(min) / 60)}h${String(Math.abs(min) % 60).padStart(2, '0')}`;

async function funcionarioOu404(q, usuarioId) {
  const f = (await q.query(
    `select f.*, f.admissao::text as admissao, f.efetivacao::text as efetivacao, f.desligamento::text as desligamento, f.banco_inicio::text as banco_inicio,
            u.nome, u.email, u.ativo as usuario_ativo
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
  if (!ehRH(user)) throw erro(403, 'Só o grupo RH altera o RH.');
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
    cargo: texto(b.cargo, 'Cargo', { max: 120 }),
    setor: texto(b.setor, 'Setor', { max: 120 }),
    departamento: texto(b.departamento, 'Departamento', { max: 120 }),
    credito_inicial_min: (() => {
      const h = decimal(b.credito_inicial_horas, 'Crédito inicial (horas)', { obrigatorio: false, min: -100000, max: 100000 });
      return h == null ? undefined : Math.round(h * 60);
    })(),
    vinculo: opcao(b.vinculo || 'CLT', VINCULOS, 'Vínculo'),
    admissao: dataISO(b.admissao, 'Admissão', { obrigatorio: false }),
    efetivacao: b.efetivacao === undefined ? undefined : dataISO(b.efetivacao, 'Data de efetivação', { obrigatorio: false }),
    desligamento: dataISO(b.desligamento, 'Desligamento', { obrigatorio: false }),
    gestor_id: idOpcional(b.gestor_id, 'Gestor'),
    diretor_id: idOpcional(b.diretor_id, 'Diretor'),
    banco_inicio: dataISO(b.banco_inicio, 'Início do banco de horas', { obrigatorio: false }),
    observacao: texto(b.observacao, 'Observação', { max: 500 }),
    ponto_id: idOpcional(b.ponto_id, 'Pessoa no PontoFácil'),
  };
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
    `select f.usuario_id, u.nome, u.email, u.ativo as usuario_ativo, f.matricula, f.cargo, f.setor, f.departamento, f.vinculo,
            (select x.foto from rh_fichas x where x.usuario_id = f.usuario_id) as foto,
            (select x.dados->>'nome_social' from rh_fichas x where x.usuario_id = f.usuario_id) as nome_social,
            f.admissao::text as admissao, f.desligamento::text as desligamento, g.nome as gestor_nome, d.nome as diretor_nome,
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

rotasRH.get('/rh/funcionarios/:id', exigirRH, async (req, res) => {
  const db = await obterBanco();
  const f = await funcionarioOu404(db, id(req.params.id));
  const salarios = (await db.query(
    `select s.id, s.salario, s.inicio::text as inicio, s.observacao, round(s.salario / 220, 2) as valor_hora, u.nome as criado_por_nome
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
    `select f.usuario_id, u.nome, u.email, f.matricula, f.cargo, f.setor, f.departamento, f.vinculo,
            f.admissao::text as admissao, f.efetivacao::text as efetivacao, f.desligamento::text as desligamento, f.banco_inicio::text as banco_inicio, f.credito_inicial_min,
            coalesce(x.cpf, '') as cpf, coalesce(x.foto, '') as foto, coalesce(x.dados, '{}') as dados,
            (select s.salario from rh_salarios s where s.usuario_id = f.usuario_id and s.inicio <= current_date order by s.inicio desc limit 1) as salario
       from rh_funcionarios f join usuarios u on u.id = f.usuario_id left join rh_fichas x on x.usuario_id = f.usuario_id
      order by (f.desligamento is not null), u.nome`,
  )).rows);
});

rotasRH.post('/rh/funcionarios', exigirRH, mutacao(async ({ q, user, auditar, avisar }, req) => {
  const usuarioId = id(req.body.usuario_id, 'Pessoa');
  const u = (await q.query('select id, nome from usuarios where id = $1 and ativo', [usuarioId])).rows[0];
  if (!u) throw erro(400, 'Escolha uma pessoa ativa do sistema.');
  const d = lerFuncionario(req.body);
  await conferirPontoId(q, d.ponto_id, usuarioId);
  await q.query(
    `insert into rh_funcionarios (usuario_id, matricula, cargo, setor, vinculo, admissao, desligamento, gestor_id, diretor_id, banco_inicio, observacao, ponto_id, criado_por, departamento, credito_inicial_min, efetivacao)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
    [usuarioId, d.matricula, d.cargo, d.setor, d.vinculo, d.admissao, d.desligamento, d.gestor_id, d.diretor_id, d.banco_inicio || d.admissao, d.observacao, d.ponto_id, user.id, d.departamento, d.credito_inicial_min || 0, d.efetivacao || null],
  );
  for (const [tipo, nome] of [['CARGO', d.cargo], ['SETOR', d.setor], ['DEPARTAMENTO', d.departamento]]) await garantirNaEstrutura(q, tipo, nome, user.id);
  // Jornada padrão (segunda a sexta, 08:00–18:00 com almoço das 12:00 às 13:00) desde a admissão.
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
  await auditar('rh_funcionario', usuarioId, 'CRIAR', null, { nome: u.nome, ...d });
  avisar('rh', usuarioId);
  return { status: 201, corpo: { usuario_id: usuarioId } };
}));

rotasRH.put('/rh/funcionarios/:id', exigirRH, mutacao(async ({ q, user, auditar, avisar }, req) => {
  const f = await funcionarioOu404(q, id(req.params.id));
  const d = lerFuncionario(req.body);
  await conferirPontoId(q, d.ponto_id, f.usuario_id);
  // Crédito inicial (saldo de abertura): RH e ADM podem editar o de qualquer pessoa.
  const credito = d.credito_inicial_min === undefined ? f.credito_inicial_min : d.credito_inicial_min;
  const r = await q.query(
    `update rh_funcionarios set matricula = $3, cargo = $4, setor = $5, vinculo = $6, admissao = $7, desligamento = $8, gestor_id = $9,
            diretor_id = $10, banco_inicio = $11, observacao = $12, ponto_id = $13, departamento = $14, credito_inicial_min = $15,
            efetivacao = $16, atualizado_em = now(), versao = versao + 1
      where usuario_id = $1 and versao = $2 returning usuario_id`,
    [f.usuario_id, versao(req.body.versao), d.matricula, d.cargo, d.setor, d.vinculo, d.admissao, d.desligamento, d.gestor_id, d.diretor_id, d.banco_inicio || d.admissao, d.observacao, d.ponto_id, d.departamento, credito, d.efetivacao === undefined ? f.efetivacao : d.efetivacao],
  );
  if (!r.rows.length) throw erro(409, 'Outra pessoa alterou este cadastro enquanto você editava. A tela foi atualizada; confira e repita.');
  // A ficha (dados pessoais) vem no mesmo formulário quando o RH abre a ficha completa.
  let ficha = null;
  if (req.body.ficha === true) ficha = await gravarFicha(q, f.usuario_id, req.body, user.id);
  for (const [tipo, nome] of [['CARGO', d.cargo], ['SETOR', d.setor], ['DEPARTAMENTO', d.departamento]]) await garantirNaEstrutura(q, tipo, nome, user.id);
  // Na auditoria da ficha vão só os nomes dos campos mudados (sem os dados pessoais).
  await auditar('rh_funcionario', f.usuario_id, 'ALTERAR', f, { ...d, credito_inicial_min: credito, ...(ficha ? { ficha: 'dados pessoais atualizados' } : {}) });
  avisar('rh', f.usuario_id);
}));

// Salário mensal com data de início (só o RH vê). Um aumento vale da data dele em diante.
rotasRH.post('/rh/funcionarios/:id/salarios', exigirRH, mutacao(async ({ q, user, auditar, avisar }, req) => {
  const f = await funcionarioOu404(q, id(req.params.id));
  if (f.usuario_id === user.id && !user.adm) throw erro(403, 'Você não altera o seu próprio salário: outra pessoa do RH faz isso.');
  const salario = decimal(req.body.salario, 'Salário mensal', { min: 0.01, max: 9999999 });
  const inicio = dataISO(req.body.inicio, 'Vale a partir de');
  const s = (await q.query(
    `insert into rh_salarios (usuario_id, salario, inicio, observacao, criado_por) values ($1, $2, $3, $4, $5)
     on conflict (usuario_id, inicio) do update set salario = $2, observacao = $4, criado_por = $5 returning id`,
    [f.usuario_id, salario, inicio, texto(req.body.observacao, 'Observação', { max: 300 }), user.id],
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

async function dadosDoBanco(db, f, de, ate) {
  // Previsto: a Planilha de Horas vigente (sem ela, a jornada antiga).
  const jornadas = await jornadasDaPessoa(db, f.usuario_id);
  // Batidas do PontoFácil, por dia (sem vínculo com o PontoFácil, o banco fica sem marcações).
  const ponto = await marcacoesDoPonto(db, f.ponto_id);
  const primeiro = [...ponto.keys()].sort()[0] || null;
  const inicioBanco = f.banco_inicio || f.admissao || primeiro;
  const pedidos = (await db.query(
    `select tipo, inicio::text as inicio, fim::text as fim, horas, estado from rh_pedidos where usuario_id = $1 and estado = 'APROVADO'`, [f.usuario_id],
  )).rows;
  const creditos = (await db.query(
    `select c.id, c.data::text as data, c.horas, c.tipo, c.motivo, u.nome as criado_por_nome
       from rh_creditos c left join usuarios u on u.id = c.criado_por where c.usuario_id = $1 order by c.data, c.id`, [f.usuario_id],
  )).rows;
  // Crédito inicial (saldo de abertura) da ficha: entra no primeiro dia do banco.
  if (Number(f.credito_inicial_min) && inicioBanco) {
    creditos.unshift({ id: 0, data: inicioBanco, horas: Number(f.credito_inicial_min) / 60, tipo: 'INICIAL', motivo: 'Crédito inicial (saldo de abertura)', criado_por_nome: 'RH' });
  }
  const deFeriados = [inicioBanco, de].filter(Boolean).sort()[0];
  const feriados = new Set(await datasDeFeriado(db, deFeriados, ate));
  const eventos = eventosDaPessoa(await eventosNoPeriodo(db, deFeriados, ate), f.usuario_id);
  const banco = bancoDeHoras({
    de, ate, hoje: hojeISO(), inicioBanco, jornadas, feriados, pedidos, creditos, vinculo: f.vinculo, ponto, eventos,
  });
  // Créditos e débitos com data futura (folga aprovada que ainda vai acontecer) já ocupam o saldo livre.
  const futuros = creditos.filter((c) => c.data > banco.ate).reduce((s, c) => s + Math.round(Number(c.horas) * 60), 0);
  return { ...banco, futuros, inicio_banco: inicioBanco, creditos_lista: creditos.filter((c) => c.data >= de && c.data <= ate), jornadas };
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
rotasRH.get('/rh/banco', async (req, res) => {
  const db = await obterBanco();
  const usuarioId = req.query.usuario_id ? id(req.query.usuario_id) : req.user.id;
  await exigirVerPessoa(db, req.user, usuarioId);
  const f = await funcionarioOu404(db, usuarioId);
  const p = periodoDe(req);
  if (req.query.todos === '1') {
    const batidas = await marcacoesDoPonto(db, f.ponto_id);
    p.de = f.banco_inicio || [...batidas.keys()].sort()[0] || `${hojeISO().slice(0, 7)}-01`;
    p.ate = hojeISO();
    if (p.de > p.ate) p.de = p.ate;
  } else if (req.query.de || req.query.ate) {
    p.de = dataISO(req.query.de, 'Início');
    p.ate = dataISO(req.query.ate, 'Fim');
    if (p.ate < p.de || Date.parse(p.ate) - Date.parse(p.de) > 366 * 86400000) throw erro(400, 'Escolha um período de até um ano.');
  }
  const banco = await dadosDoBanco(db, f, p.de, p.ate);
  const ajustes = (await db.query(`${AJUSTE_SQL} where a.usuario_id = $1 and a.data between $2 and $3 order by a.id desc`, [f.usuario_id, p.de, p.ate])).rows;
  const st = await statusPonto(db);
  res.json({
    mes: p.mes,
    funcionario: { usuario_id: f.usuario_id, nome: f.nome, cargo: f.cargo, vinculo: f.vinculo, admissao: f.admissao, ponto_id: f.ponto_id },
    credito_inicial_min: Number(f.credito_inicial_min || 0),
    ...banco,
    ajustes,
    ponto: { ligado: st.ligado, vinculado: Boolean(f.ponto_id), atualizado_em: st.em || null, erro: st.erro || null },
    papeis: { altera: ehRH(req.user), pede_ajuste: f.usuario_id === req.user.id && Boolean(f.ponto_id) },
  });
});

// ---------------- Ponto (PontoFácil) ----------------

// Situação da cópia: ligada ou não (.env), última atualização, erro e quem ainda não está ligado.
rotasRH.get('/rh/ponto/status', exigirRH, async (req, res) => {
  const db = await obterBanco();
  const sem = (await db.query(
    `select u.nome from rh_funcionarios f join usuarios u on u.id = f.usuario_id
      where f.ponto_id is null and (f.desligamento is null or f.desligamento >= current_date) order by u.nome`,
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

// ---------------- Ajustes de ponto ----------------
// A pessoa pede (incluir a batida que faltou, corrigir ou apagar), o RH aprova e o sistema grava no
// PontoFácil, com o motivo e o nome de quem pediu e de quem aprovou. Recusado: nada muda lá.
const ACOES_AJUSTE = { INCLUIR: 'Incluir batida', ALTERAR: 'Corrigir batida', EXCLUIR: 'Apagar batida' };
const AJUSTE_SQL = `select a.id, a.usuario_id, u.nome as pessoa, a.acao, a.batida_id, a.antes, a.data::text as data, a.hora, a.tipo, a.motivo,
    a.documento_id, a.estado, a.decidido_por, d.nome as decidido_por_nome, a.decidido_em, a.motivo_recusa, a.criado_em, a.versao
  from rh_ajustes_ponto a join usuarios u on u.id = a.usuario_id left join usuarios d on d.id = a.decidido_por`;

rotasRH.get('/rh/ajustes-ponto', async (req, res) => {
  const db = await obterBanco();
  const escopo = ['meus', 'aprovar', 'todos'].includes(req.query.escopo) ? req.query.escopo : 'meus';
  if (escopo !== 'meus' && !ehRH(req.user)) throw erro(403, 'Os ajustes de ponto de todos ficam para o grupo RH.');
  const onde = { meus: 'a.usuario_id = $1', aprovar: `a.estado = 'PENDENTE' and (a.usuario_id <> $1 or $2)`, todos: 'true' }[escopo];
  const params = escopo === 'meus' ? [req.user.id] : escopo === 'aprovar' ? [req.user.id, Boolean(req.user.adm)] : [];
  const r = (await db.query(`${AJUSTE_SQL} where ${onde} order by a.id desc limit 500`, params)).rows;
  res.json(r.map((a) => ({ ...a, decide: a.estado === 'PENDENTE' && ehRH(req.user) && (a.usuario_id !== req.user.id || req.user.adm),
    pode_cancelar: a.estado === 'PENDENTE' && (a.usuario_id === req.user.id || ehRH(req.user)) })));
});

function lerHora(v) {
  if (minutosDe(v) == null) throw erro(400, 'Informe a hora da batida (HH:MM).');
  return String(v).slice(0, 5);
}

rotasRH.post('/rh/ajustes-ponto', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const f = await funcionarioOu404(q, user.id);
  if (!f.ponto_id) throw erro(400, 'Seu cadastro ainda não está ligado ao PontoFácil. Peça ao RH para ligar.');
  const acao = opcao(req.body.acao, Object.keys(ACOES_AJUSTE), 'O que fazer');
  const motivoTxt = texto(req.body.motivo, 'Motivo', { max: 500, obrigatorio: true });
  if (motivoTxt.length < 5) throw erro(400, 'Explique o motivo do ajuste (mínimo de 5 caracteres).');
  let antes = null;
  let batidaId = null;
  let data;
  if (acao === 'INCLUIR') {
    data = dataISO(req.body.data, 'Dia');
  } else {
    batidaId = id(req.body.batida_id, 'Batida');
    const b = (await q.query('select id, data::text as data, hora, tipo from rh_batidas where id = $1 and pessoa_id = $2', [batidaId, f.ponto_id])).rows[0];
    if (!b) throw erro(400, 'Essa batida não é sua ou já foi apagada no PontoFácil. A tela foi atualizada.');
    antes = { data: b.data, hora: b.hora, tipo: b.tipo };
    data = acao === 'ALTERAR' ? dataISO(req.body.data || b.data, 'Dia') : b.data;
    const dup = (await q.query(`select 1 from rh_ajustes_ponto where batida_id = $1 and estado = 'PENDENTE'`, [batidaId])).rows[0];
    if (dup) throw erro(409, 'Já existe um pedido de ajuste desta batida esperando o RH.');
  }
  if (data > hojeISO()) throw erro(400, 'Não dá para ajustar o ponto de um dia que ainda não chegou.');
  const hora = acao === 'EXCLUIR' ? null : lerHora(req.body.hora);
  const tipo = acao === 'EXCLUIR' ? null : opcao(req.body.tipo, ['ENTRADA', 'SAIDA'], 'Entrada ou saída');
  if (acao === 'ALTERAR' && antes.data === data && antes.hora === hora && antes.tipo === tipo) throw erro(400, 'Nada mudou: informe a hora ou o tipo certo.');
  const documentoId = idOpcional(req.body.documento_id, 'Comprovante');
  if (documentoId) {
    const doc = (await q.query('select enviado_por, entidade from documentos where id = $1 and ativo', [documentoId])).rows[0];
    if (!doc || doc.enviado_por !== user.id || doc.entidade) throw erro(400, 'Envie o comprovante de novo.');
  }
  const a = (await q.query(
    `insert into rh_ajustes_ponto (usuario_id, acao, batida_id, antes, data, hora, tipo, motivo, documento_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
    [f.usuario_id, acao, batidaId, antes ? JSON.stringify(antes) : null, data, hora, tipo, motivoTxt, documentoId],
  )).rows[0];
  if (documentoId) await q.query(`update documentos set entidade = 'rh_ajuste_ponto', entidade_id = $2 where id = $1`, [documentoId, a.id]);
  await notificar((await idsComArea(q, 'rh')).filter((x) => x !== user.id), {
    titulo: `Ajuste de ponto de ${f.nome} para aprovar`,
    texto: `${ACOES_AJUSTE[acao]} em ${br(data)}${hora ? ` · ${tipo === 'ENTRADA' ? 'entrada' : 'saída'} às ${hora}` : ''}. Motivo: ${motivoTxt}`,
    link: 'aprovacoes?tipo=rh',
  });
  await auditar('rh_ajuste_ponto', a.id, 'PEDIR', null, { acao, data, hora, tipo, antes }, motivoTxt);
  avisar('rh', f.usuario_id);
  return { status: 201, corpo: { id: a.id } };
}));

// O RH decide. Aprovado: grava no PontoFácil e atualiza a cópia daqui; se o PontoFácil falhar, o pedido
// continua esperando (nada é gravado aqui).
rotasRH.post('/rh/ajustes-ponto/:id/decidir', exigirRH, mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const a = (await q.query(`${AJUSTE_SQL} where a.id = $1 for update of a`, [id(req.params.id)])).rows[0];
  if (!a) throw erro(404, 'Pedido de ajuste não encontrado.');
  if (a.estado !== 'PENDENTE') throw erro(409, 'Este ajuste já foi decidido. A tela foi atualizada.');
  if (a.usuario_id === user.id && !user.adm) throw erro(403, 'Outra pessoa do RH decide o seu ajuste de ponto.');
  if (Number(req.body.versao) !== a.versao) throw erro(409, 'Outra pessoa mexeu neste ajuste. A tela foi atualizada; confira e repita.');
  const aprovar = bool(req.body.aprovar);
  const motivoTxt = texto(req.body.motivo, 'Motivo', { max: 500, obrigatorio: !aprovar });
  if (aprovar) {
    const f = await funcionarioOu404(q, a.usuario_id);
    if (!f.ponto_id) throw erro(400, `${a.pessoa} não está mais ligado ao PontoFácil. Ligue no cadastro e repita.`);
    const cliente = clienteConfigurado();
    if (!cliente) throw erro(503, 'A ligação com o PontoFácil está desligada (falta PONTO_URL, PONTO_USUARIO e PONTO_SENHA no .env do servidor). O pedido continua esperando.');
    const notas = `${a.motivo} | Ajuste pedido por ${a.pessoa} e aprovado no Compras por ${user.nome}`;
    const quando = a.hora ? `${a.data} ${a.hora}:00` : null;
    const momento = a.hora ? new Date(`${a.data}T${a.hora}:00-03:00`).toISOString() : null;
    try {
      if (a.acao === 'INCLUIR') {
        const r = await cliente.incluir({ employee_id: f.ponto_id, type: TIPO_PARA_LA[a.tipo], timestamp: quando, notes: notas });
        const idLa = Number(r?.id ?? r?.record?.id);
        if (Number.isInteger(idLa) && idLa > 0) {
          await q.query(
            `insert into rh_batidas (id, pessoa_id, tipo, momento, data, hora, nota, editado_por, editado_em, registrado_em)
             values ($1, $2, $3, $4, $5, $6, $7, $8, now(), now()) on conflict (id) do nothing`,
            [idLa, f.ponto_id, a.tipo, momento, a.data, a.hora, notas, user.nome],
          );
        }
      } else if (a.acao === 'ALTERAR') {
        await cliente.corrigir(a.batida_id, { type: TIPO_PARA_LA[a.tipo], timestamp: quando, notes: notas });
        await q.query(
          `update rh_batidas set tipo = $2, momento = $3, data = $4, hora = $5, nota = $6, editado_por = $7, editado_em = now() where id = $1`,
          [a.batida_id, a.tipo, momento, a.data, a.hora, notas, user.nome],
        );
      } else {
        await cliente.apagar(a.batida_id);
        await q.query('delete from rh_batidas where id = $1', [a.batida_id]);
      }
    } catch (e) {
      if (e.status) throw e;
      throw erro(502, `${e.message} O pedido continua esperando; tente de novo em alguns minutos.`);
    }
  }
  const estado = aprovar ? 'APLICADO' : 'RECUSADO';
  await q.query(
    `update rh_ajustes_ponto set estado = $2, decidido_por = $3, decidido_em = now(), motivo_recusa = $4, atualizado_em = now(), versao = versao + 1 where id = $1`,
    [a.id, estado, user.id, aprovar ? '' : motivoTxt],
  );
  await notificar([a.usuario_id], {
    titulo: `Ajuste de ponto de ${br(a.data)}: ${aprovar ? 'aprovado e gravado no PontoFácil' : 'recusado'}`,
    texto: aprovar ? `${ACOES_AJUSTE[a.acao]}${a.hora ? ` · ${a.hora}` : ''}.` : `Motivo: ${motivoTxt}`,
    link: 'meu-rh?aba=banco',
  });
  await auditar('rh_ajuste_ponto', a.id, aprovar ? 'APROVAR' : 'RECUSAR', { estado: 'PENDENTE' }, { estado }, motivoTxt);
  avisar('rh', a.usuario_id);
  return { corpo: { estado } };
}));

rotasRH.post('/rh/ajustes-ponto/:id/cancelar', mutacao(async ({ q, user, auditar, avisar }, req) => {
  const a = (await q.query(`${AJUSTE_SQL} where a.id = $1 for update of a`, [id(req.params.id)])).rows[0];
  if (!a) throw erro(404, 'Pedido de ajuste não encontrado.');
  if (a.estado !== 'PENDENTE') throw erro(409, 'Este ajuste já foi decidido. A tela foi atualizada.');
  if (a.usuario_id !== user.id && !ehRH(user)) throw erro(403, 'Só quem pediu ou o RH cancela este ajuste.');
  await q.query(`update rh_ajustes_ponto set estado = 'CANCELADO', atualizado_em = now(), versao = versao + 1 where id = $1`, [a.id]);
  await auditar('rh_ajuste_ponto', a.id, 'CANCELAR', { estado: 'PENDENTE' }, { estado: 'CANCELADO' }, texto(req.body.motivo, 'Motivo', { max: 500 }));
  avisar('rh', a.usuario_id);
}));

// Ajuste do banco (crédito ou débito em horas) com motivo.
rotasRH.post('/rh/creditos', mutacao(async ({ q, user, auditar, avisar }, req) => {
  const usuarioId = id(req.body.usuario_id, 'Pessoa');
  exigirAlterarPessoa(user);
  const f = await funcionarioOu404(q, usuarioId);
  const horas = decimal(req.body.horas, 'Horas', { min: -999, max: 999 });
  if (!horas) throw erro(400, 'Informe as horas do ajuste (negativo desconta).');
  const motivoTxt = texto(req.body.motivo, 'Motivo', { max: 300, obrigatorio: true });
  const c = (await q.query(
    `insert into rh_creditos (usuario_id, data, horas, tipo, motivo, criado_por) values ($1, $2, $3, 'AJUSTE', $4, $5) returning id`,
    [usuarioId, dataISO(req.body.data, 'Data'), horas, motivoTxt, user.id],
  )).rows[0];
  await auditar('rh_credito', c.id, 'AJUSTE', null, { pessoa: f.nome, horas }, motivoTxt);
  avisar('rh', usuarioId);
  return { status: 201, corpo: { id: c.id } };
}));

// ---------------- Pedidos ----------------

const PEDIDO_SQL = `select p.id, p.usuario_id, u.nome as pessoa, p.tipo, p.inicio::text as inicio, p.fim::text as fim, p.horas, p.motivo,
    p.tipo_legado, p.comprovante_url, p.horas_debito,
    p.documento_id, p.estado, p.gestor_id, g.nome as gestor_nome, p.diretor_id, d.nome as diretor_nome, p.historico, p.criado_em, p.versao
  from rh_pedidos p join usuarios u on u.id = p.usuario_id left join usuarios g on g.id = p.gestor_id left join usuarios d on d.id = p.diretor_id`;

// O pedido espera esta pessoa ($1 id, $2 é do RH, $3 é ADM)?
export const DECIDE_PEDIDO_SQL = `(p.usuario_id <> $1 and (
    (p.estado = 'PENDENTE_RH' and $2)
    or (p.estado = 'PENDENTE_GESTOR' and pode_aprovar_por(p.gestor_id, $1))
    or (p.estado = 'PENDENTE_DIRETOR' and (pode_aprovar_por(p.diretor_id, $1) or (p.diretor_id is null and $3)))))`;

// Próximo passo depois de "atual" (null = começo). Sem Gestor, o passo dele é pulado; a prova sem Gestor vai ao Diretor.
export function proximoEstado(tipo, atual, { gestor_id: gestor }) {
  const passos = FLUXO[tipo].length === 1 && FLUXO[tipo][0] === 'GESTOR' && !gestor ? ['DIRETOR'] : FLUXO[tipo];
  const restantes = atual ? passos.slice(passos.indexOf(PASSO_DO_ESTADO[atual]) + 1) : passos;
  const proximo = restantes.find((p) => p !== 'GESTOR' || gestor);
  return proximo ? ESTADO_DO_PASSO[proximo] : 'APROVADO';
}

async function saldoMinutos(q, f) {
  const hoje = hojeISO();
  const b = await dadosDoBanco(q, f, hoje, hoje);
  // Folgas ainda em aprovação já ocupam o saldo.
  const pend = Number((await q.query(
    `select coalesce(sum(coalesce(horas_debito, horas)), 0) as h from rh_pedidos where usuario_id = $1 and tipo = 'FOLGA' and estado like 'PENDENTE%'`, [f.usuario_id],
  )).rows[0].h);
  return { saldo: b.saldo + b.futuros, pendente: Math.round(pend * 60) };
}

// Quem é avisado quando o pedido chega num passo.
async function idsDoPasso(q, p) {
  if (p.estado === 'PENDENTE_RH') return (await idsComArea(q, 'rh')).filter((x) => x !== p.usuario_id);
  if (p.estado === 'PENDENTE_GESTOR') return [p.gestor_id];
  if (p.estado === 'PENDENTE_DIRETOR') return p.diretor_id ? [p.diretor_id] : (await q.query('select id from usuarios where ativo and adm')).rows.map((x) => x.id);
  return [];
}

rotasRH.get('/rh/pedidos', async (req, res) => {
  const db = await obterBanco();
  const escopo = ['meus', 'aprovar', 'todos'].includes(req.query.escopo) ? req.query.escopo : 'meus';
  if (escopo === 'todos' && !ehRH(req.user)) throw erro(403, 'A lista de todos os pedidos fica para o grupo RH.');
  const onde = { meus: 'p.usuario_id = $1', aprovar: `p.estado like 'PENDENTE%' and ${DECIDE_PEDIDO_SQL}`, todos: 'true' }[escopo];
  const params = escopo === 'aprovar' ? [req.user.id, ehRH(req.user), req.user.adm] : escopo === 'meus' ? [req.user.id] : [];
  const r = (await db.query(`${PEDIDO_SQL} where ${onde} order by p.criado_em desc limit 500`, params)).rows;
  res.json(r.map((p) => ({ ...p, pode_cancelar: p.estado.startsWith('PENDENTE') ? p.usuario_id === req.user.id || ehRH(req.user) : p.estado === 'APROVADO' && ehRH(req.user) })));
});

rotasRH.post('/rh/pedidos', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  await garantirFuncionarios(q, user.id);
  const f = await funcionarioOu404(q, user.id);
  if (f.desligamento && f.desligamento < hojeISO()) throw erro(400, 'Seu cadastro no RH está desligado.');
  const tipo = opcao(req.body.tipo, Object.keys(TIPOS_PEDIDO), 'Tipo do pedido');
  const inicio = dataISO(req.body.inicio, tipo === 'FERIAS' ? 'Primeiro dia das férias' : 'Data');
  let fim = inicio;
  let horas = null;
  const jornadas = await jornadasDaPessoa(q, f.usuario_id);
  const jornada = jornadaNaData(jornadas, inicio);
  if (tipo === 'FERIAS') {
    fim = somarDias(inicio, DIAS_FERIAS - 1);
    // Serializa as reservas da pessoa para dois pedidos simultâneos não consumirem o mesmo ponto.
    await q.query('select usuario_id from rh_funcionarios where usuario_id = $1 for update', [f.usuario_id]);
    if (!f.efetivacao) throw erro(400, 'Peça ao RH para preencher a data de efetivação antes de solicitar férias.');
    const pontos = pontosDeFerias(f.efetivacao, inicio);
    const usados = Number((await q.query(`select count(*)::int as n from rh_pedidos where usuario_id = $1 and tipo = 'FERIAS' and estado not in ('RECUSADO', 'CANCELADO')`, [f.usuario_id])).rows[0].n);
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
  if (['ATESTADO', 'PROVA'].includes(tipo) && !documentoId) throw erro(400, 'Anexe o comprovante.');
  if (documentoId) {
    const doc = (await q.query('select enviado_por, entidade from documentos where id = $1 and ativo', [documentoId])).rows[0];
    if (!doc || doc.enviado_por !== user.id || doc.entidade) throw erro(400, 'Envie o comprovante de novo.');
  }
  const conflito = (await q.query(
    `select tipo, inicio::text as inicio from rh_pedidos where usuario_id = $1 and estado not in ('RECUSADO', 'CANCELADO')
       and tipo = 'FERIAS' and daterange(inicio, fim, '[]') && daterange($2::date, $3::date, '[]') limit 1`, [f.usuario_id, inicio, fim],
  )).rows[0];
  if (conflito) throw erro(400, `Já existe pedido de férias que começa em ${br(conflito.inicio)} nesse período.`);
  const gestor = f.gestor_id && f.gestor_id !== f.usuario_id ? f.gestor_id : null;
  const diretor = f.diretor_id && f.diretor_id !== f.usuario_id ? f.diretor_id : null;
  const estado = proximoEstado(tipo, null, { gestor_id: gestor });
  const p = (await q.query(
    `insert into rh_pedidos (usuario_id, tipo, inicio, fim, horas, motivo, documento_id, estado, gestor_id, diretor_id, historico, criado_por)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $1) returning *`,
    [f.usuario_id, tipo, inicio, fim, horas, textoLongo(req.body.motivo, 'Observação', { max: 1000 }), documentoId, estado, gestor, diretor,
      JSON.stringify([{ quando: new Date().toISOString(), quem: user.nome, acao: 'Pediu' }])],
  )).rows[0];
  if (documentoId) await q.query(`update documentos set entidade = 'rh_pedido', entidade_id = $2 where id = $1`, [documentoId, p.id]);
  await notificar(await idsDoPasso(q, p), {
    titulo: `${TIPOS_PEDIDO[tipo]} de ${f.nome} para aprovar`, texto: `${br(inicio)}${fim !== inicio ? ` a ${br(fim)}` : ''}${horas ? ` · ${String(horas).replace('.', ',')} h` : ''}`,
    link: estado === 'PENDENTE_RH' ? 'rh?aba=pedidos' : 'aprovacoes?tipo=rh',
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
  const estado = aprovar ? proximoEstado(p.tipo, p.estado, p) : 'RECUSADO';
  const f = await funcionarioOu404(q, p.usuario_id);
  if (estado === 'APROVADO' && p.tipo === 'FOLGA' && Number(p.horas_debito ?? p.horas) > 0) {
    const s = await saldoMinutos(q, f);
    // O saldo livre já desconta esta folga (ela está pendente): confere só que não ficou negativo.
    if (s.saldo - s.pendente < 0) throw erro(400, `${f.nome} não tem mais saldo para esta folga (${horasTxt(s.saldo - s.pendente + Math.round(Number(p.horas) * 60))} livres). Recuse o pedido.`);
    await q.query(
      `insert into rh_creditos (usuario_id, data, horas, tipo, motivo, pedido_id, criado_por) values ($1, $2, $3, 'FOLGA', $4, $5, $6)`,
      [p.usuario_id, p.inicio, -Number(p.horas_debito ?? p.horas), `Folga de ${br(p.inicio)}`, p.id, user.id],
    );
  }
  const historico = [...(p.historico || []), { quando: new Date().toISOString(), quem: user.nome, acao: aprovar ? 'Aprovou' : 'Recusou', motivo: motivoTxt }];
  await q.query('update rh_pedidos set estado = $2, historico = $3, atualizado_em = now(), versao = versao + 1 where id = $1', [p.id, estado, JSON.stringify(historico)]);
  const rotulo = `${TIPOS_PEDIDO[p.tipo]} de ${br(p.inicio)}${p.fim !== p.inicio ? ` a ${br(p.fim)}` : ''}`;
  if (estado === 'APROVADO') await avisarAusenciaNosProjetos(q, notificar, p.id);
  if (estado === 'APROVADO' || estado === 'RECUSADO') {
    await notificar([p.usuario_id], { titulo: `${rotulo}: ${estado === 'APROVADO' ? 'aprovado' : 'recusado'}`, texto: motivoTxt ? `Motivo: ${motivoTxt}` : '', link: 'meu-rh?aba=pedidos' });
  } else {
    await notificar(await idsDoPasso(q, { ...p, estado }), { titulo: `${TIPOS_PEDIDO[p.tipo]} de ${p.pessoa} para aprovar`, texto: rotulo, link: 'aprovacoes?tipo=rh' });
  }
  await auditar('rh_pedido', p.id, aprovar ? 'APROVAR' : 'RECUSAR', { estado: p.estado }, { estado }, motivoTxt);
  avisar('rh_pedido', p.id);
  return { corpo: { estado } };
}));

// Cancelar: quem pediu (ainda em aprovação) ou o RH. Folga já aprovada devolve as horas ao banco.
rotasRH.post('/rh/pedidos/:id/cancelar', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const p = (await q.query(`${PEDIDO_SQL} where p.id = $1 for update of p`, [id(req.params.id)])).rows[0];
  if (!p) throw erro(404, 'Pedido não encontrado.');
  const pendente = p.estado.startsWith('PENDENTE');
  if (!(pendente && (p.usuario_id === user.id || ehRH(user))) && !(p.estado === 'APROVADO' && ehRH(user))) {
    throw erro(403, pendente ? 'Só quem pediu ou o RH cancela este pedido.' : 'Só o RH cancela um pedido já aprovado.');
  }
  if (p.estado === 'APROVADO' && p.usuario_id === user.id && !user.adm) throw erro(403, 'Outra pessoa do RH cancela o seu pedido já aprovado.');
  const motivoTxt = texto(req.body.motivo, 'Motivo', { max: 500, obrigatorio: p.estado === 'APROVADO' });
  if (p.estado === 'APROVADO' && p.tipo === 'FOLGA') {
    await q.query(
      `insert into rh_creditos (usuario_id, data, horas, tipo, motivo, pedido_id, criado_por) values ($1, $2, $3, 'ESTORNO_FOLGA', $4, $5, $6)`,
      [p.usuario_id, p.inicio, Number(p.horas), `Folga de ${br(p.inicio)} cancelada: ${motivoTxt}`, p.id, user.id],
    );
  }
  const historico = [...(p.historico || []), { quando: new Date().toISOString(), quem: user.nome, acao: 'Cancelou', motivo: motivoTxt }];
  await q.query(`update rh_pedidos set estado = 'CANCELADO', historico = $2, atualizado_em = now(), versao = versao + 1 where id = $1`, [p.id, JSON.stringify(historico)]);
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
    from rh_pedidos where usuario_id = $1 and tipo = 'FERIAS'`, [req.user.id])).rows[0];
  const adquiridos = pontosDeFerias(ff.efetivacao, hoje);
  res.json({
    funcionario: {
      nome: ff.nome, cargo: ff.cargo, setor: ff.setor, vinculo: ff.vinculo, admissao: ff.admissao, efetivacao: ff.efetivacao, matricula: ff.matricula,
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
    `select f.usuario_id, u.nome, f.vinculo,
            (select s.salario from rh_salarios s where s.usuario_id = f.usuario_id and s.inicio <= $2 order by s.inicio desc limit 1) as salario
       from rh_funcionarios f join usuarios u on u.id = f.usuario_id
      where (f.admissao is null or f.admissao <= $2) and (f.desligamento is null or f.desligamento >= $1)
      order by u.nome`, [de, ate],
  )).rows;
  return r.map((x) => ({ ...x, salario: x.salario == null ? null : Number(x.salario) }));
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
    : (await q.query('select id from usuarios where ativo and adm and id <> $1', [user.id])).rows.map((x) => x.id);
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
      : (await q.query('select id from usuarios where ativo and adm and id <> all($1::int[])', [[user.id, fo.criado_por]])).rows.map((x) => x.id);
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
    for (const it of fo.itens) {
      await garantirTituloFolha(ctx, { folhaId: fo.id, mes: fo.mes, usuarioId: it.usuario_id, nome: it.nome, vinculo: it.vinculo, salario: it.salario, vencimento });
    }
    const fin = await idsComArea(q, 'financeiro');
    await notificar(fin, { titulo: `Folha de ${fo.mes.split('-').reverse().join('/')} aprovada: ${fo.itens.length} salários em Contas a pagar`, link: 'pagamentos' });
  }
  await notificar([fo.criado_por], { titulo: `Folha de ${fo.mes.split('-').reverse().join('/')} ${aprovar ? 'aprovada' : 'recusada'}`, texto: motivoTxt ? `Motivo: ${motivoTxt}` : '', link: 'rh?aba=folha' });
  await auditar('rh_folha', fo.id, aprovar ? 'APROVAR' : 'RECUSAR', { estado: fo.estado }, { estado }, motivoTxt);
  avisar('rh_folha', fo.id);
  return { corpo: { estado } };
}));
