// Administração: acessos das pessoas, configurações gerais, auditoria e histórico de registros.
import { Router } from 'express';
import { exigir, pode, IDS_AREAS, permissoesEfetivas, GRUPOS_CONHECIDOS, areasDosGrupos, AREAS_DE_TODOS, GRUPOS_EM_ORDEM } from '../lib/auth.js';
import { modoDev, config } from '../config.js';
import { mutacao, atualizarComVersao, buscarOu404 } from '../lib/mutacao.js';
import { obterBanco } from '../db/index.js';
import { texto, id, idOpcional, inteiro, bool, email, motivo, versao, opcao, erro } from '../lib/http.js';
import { acessaProjeto, cuidaDoCentro, AREAS_VEEM_PEDIDOS } from '../lib/regras.js';
import { PERFIS, NOME_PERFIL, perfilDe, gravarPerfil, perfilPadrao } from '../lib/fin-base.js';
import { AREAS_GEREM_ESTOQUE } from '../lib/estoque.js';
import { garantirFuncionarios, INICIO_PADRAO } from '../lib/rh-funcionarios.js';
import { CONFIGS_RH_LEGADO, validarReferenciaRh } from '../lib/rh-config-legado.js';

// ---------------- Acessos ----------------
export const rotasUsuarios = Router();

// Lista curta de pessoas ativas, para escolher Gerente, Diretor etc.
rotasUsuarios.get('/opcoes', async (_req, res) => {
  const db = await obterBanco();
  res.json((await db.query('select id, nome, email from usuarios where ativo order by nome')).rows);
});

rotasUsuarios.get('/', exigir('adm'), async (_req, res) => {
  const db = await obterBanco();
  const r = await db.query(`
    select u.*,
      (select string_agg(c.nome, ', ' order by c.tipo desc, c.nome) from centros_custo c
        where c.ativo and (c.gerente_id = u.id or c.diretor_id = u.id)) as aprova_em,
      b.banco, b.pix, fp.perfil as fin_perfil_salvo
    from usuarios u left join dados_bancarios b on b.usuario_id = u.id left join fin_cfg_perfis fp on fp.usuario_id = u.id
    where not u.excluido order by u.ativo desc, u.nome`);
  // Áreas efetivas: grupos do Authelia + extras. Ser Gerente ou Diretor (aprova_em) não dá área:
  // a pessoa vê os pedidos, as compras e os números dos centros de que cuida.
  // fin_perfil: o que a pessoa pode fazer no Financeiro (sem escolha: ADM = Administrador, demais = Financeiro).
  res.json(r.rows.map(({ fin_perfil_salvo: salvo, ...u }) => {
    const efetivas = permissoesEfetivas(u);
    const perfil = salvo === 'SOLICITANTE' ? 'CONSULTA' : salvo;
    return { ...u, efetivas, extras: u.permissoes, fin_perfil: PERFIS.includes(perfil) ? perfil : perfilPadrao(efetivas.includes('adm')) };
  }));
});

// Grupos do Authelia que o sistema reconhece e o que cada um libera.
rotasUsuarios.get('/grupos', exigir('adm'), (_req, res) => {
  // A tabela sai do mesmo mapa usado no login, então nenhum grupo fica de fora.
  const mapa = areasDosGrupos();
  const grupos = GRUPOS_EM_ORDEM.map((chave) => config.grupos[chave]).filter(Boolean)
    .map((grupo) => ({ grupo, areas: mapa[grupo.toLowerCase()] || [], obrigatorio: grupo === config.grupos.funcionarios }));
  res.json({
    modoTeste: modoDev, grupos, areasDeTodos: AREAS_DE_TODOS,
    perfisFin: PERFIS.map((p) => ({ valor: p, rotulo: NOME_PERFIL[p] })),
  });
});

function lerPermissoes(lista) {
  if (!Array.isArray(lista)) throw erro(400, 'Permissões inválidas.');
  const set = new Set(lista);
  for (const p of set) if (!IDS_AREAS.includes(p)) throw erro(400, `Permissão desconhecida: ${p}.`);
  // Solicitação e Minhas solicitações todo funcionário já tem: não ficam como extra.
  return IDS_AREAS.filter((a) => set.has(a) && !AREAS_DE_TODOS.includes(a));
}

// Pré-cadastro: permite escolher a pessoa como Gerente/Diretor antes do primeiro acesso dela.
rotasUsuarios.post('/', exigir('adm'), mutacao(async ({ q, auditar, avisar }, req) => {
  const e = email(req.body.email, 'E-mail', { obrigatorio: true });
  const nome = texto(req.body.nome, 'Nome', { max: 120, obrigatorio: true });
  const permissoes = lerPermissoes(req.body.permissoes ?? []);
  const existe = (await q.query('select nome from usuarios where lower(email) = $1', [e])).rows[0];
  if (existe) throw erro(409, `Este e-mail já está cadastrado (${existe.nome}).`);
  const novo = (await q.query(
    'insert into usuarios (email, nome, permissoes) values ($1, $2, $3) returning *', [e, nome, permissoes],
  )).rows[0];
  await garantirFuncionarios(q, novo.id); // todo login é funcionário (ficha em branco para o RH)
  await auditar('usuario', novo.id, 'Pessoa pré-cadastrada', null, novo);
  avisar('usuario', novo.id);
  return { status: 201, corpo: novo };
}));

rotasUsuarios.put('/:id', exigir('adm'), mutacao(async ({ q, auditar, avisar }, req) => {
  const usuarioId = id(req.params.id);
  const atual = await buscarOu404(q, 'usuarios', usuarioId);
  const permissoes = lerPermissoes(req.body.permissoes);
  const ativo = bool(req.body.ativo);
  const nome = texto(req.body.nome ?? atual.nome, 'Nome', { max: 120, obrigatorio: true });
  const m = motivo(req.body.motivo);

  // Grupos: vêm do Authelia. Só no modo de teste o ADM pode simulá-los aqui.
  let { grupos } = atual;
  if (modoDev && Array.isArray(req.body.grupos)) {
    const conhecidos = GRUPOS_CONHECIDOS();
    // Guarda com o nome como está no Authelia.
    const original = Object.fromEntries(Object.values(config.grupos).map((g) => [g.toLowerCase(), g]));
    grupos = [...new Set(req.body.grupos.map((g) => String(g).toLowerCase()))].filter((g) => conhecidos.includes(g)).map((g) => original[g]);
  }
  // ADM vem do grupo do Authelia ou de área extra; nunca fica sem nenhum administrador ativo.
  const eraAdm = atual.ativo && permissoesEfetivas(atual).includes('adm');
  const seraAdm = ativo && permissoesEfetivas({ grupos, permissoes }).includes('adm');
  if (eraAdm && !seraAdm) {
    const outros = (await q.query('select id, grupos, permissoes from usuarios where ativo and id <> $1', [usuarioId])).rows
      .filter((u) => permissoesEfetivas(u).includes('adm')).length;
    if (!outros) throw erro(400, 'Não é possível remover o último administrador ativo.');
  }
  if (atual.ativo && !ativo) {
    const aprova = (await q.query(
      `select nome from centros_custo where ativo and (gerente_id = $1 or diretor_id = $1) order by nome`,
      [usuarioId],
    )).rows.map((r) => r.nome);
    if (aprova.length) {
      throw erro(400, `Esta pessoa aprova em ${aprova.join(', ')}. Troque o Gerente ou o Diretor nesses centros de custo antes de desativar.`);
    }
  }
  const novo = await atualizarComVersao(q, 'usuarios', usuarioId, versao(req.body.versao), { nome, permissoes, ativo, grupos });
  // Perfil no Financeiro: só grava quando muda.
  const perfilAntes = await perfilDe(q, usuarioId, permissoesEfetivas(atual).includes('adm'));
  const perfil = req.body.fin_perfil ? opcao(req.body.fin_perfil, PERFIS, 'Perfil no Financeiro') : perfilAntes;
  if (perfil !== perfilAntes) {
    await gravarPerfil(q, usuarioId, perfil);
    avisar('fin', usuarioId);
  }
  await auditar('usuario', usuarioId, 'Acesso alterado', { ...atual, fin_perfil: NOME_PERFIL[perfilAntes] }, { ...novo, fin_perfil: NOME_PERFIL[perfil] }, m);
  avisar('usuario', usuarioId);
  return { corpo: { ...novo, fin_perfil: perfil } };
}));

// Excluir pessoa. Sem nenhum registro ligado a ela, sai do banco. Com histórico (pedidos,
// decisões, compras...), sai da lista de Acessos e perde o acesso, mas continua existindo
// para o histórico mostrar quem fez o quê.
rotasUsuarios.delete('/:id', exigir('adm'), mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const usuarioId = id(req.params.id);
  const atual = await buscarOu404(q, 'usuarios', usuarioId);
  const m = motivo(req.body?.motivo);
  if (usuarioId === user.id) throw erro(400, 'Você não pode excluir o seu próprio acesso.');
  if (permissoesEfetivas(atual).includes('adm')) {
    const outros = (await q.query('select id, grupos, permissoes from usuarios where ativo and id <> $1', [usuarioId])).rows
      .filter((u) => permissoesEfetivas(u).includes('adm')).length;
    if (!outros) throw erro(400, 'Não é possível excluir o último administrador.');
  }
  // Centros em que a pessoa aprova passam para o substituto escolhido; as
  // aprovações pendentes vão junto (quem aprova é sempre o Gerente/Diretor atual do centro).
  const centros = (await q.query(
    `select * from centros_custo where gerente_id = $1 or diretor_id = $1 order by nome`, [usuarioId],
  )).rows;
  const ativos = centros.filter((c) => c.ativo);
  const substitutoId = idOpcional(req.body?.substituto_id, 'Substituto');
  if (ativos.length && !substitutoId) {
    throw erro(400, `Esta pessoa é Gerente ou Diretor em ${ativos.map((c) => c.nome).join(', ')}. Escolha quem assume no lugar dela.`);
  }
  if (substitutoId) {
    if (substitutoId === usuarioId) throw erro(400, 'O substituto precisa ser outra pessoa.');
    const sub = (await q.query('select id, nome, email, ativo, excluido from usuarios where id = $1', [substitutoId])).rows[0];
    if (!sub || !sub.ativo || sub.excluido) throw erro(400, 'Substituto não encontrado ou desativado.');
    for (const c of centros) {
      const troca = {};
      for (const campo of ['gerente_id', 'diretor_id']) if (c[campo] === usuarioId) troca[campo] = substitutoId;
      const sets = Object.keys(troca).map((k, i) => `${k} = $${i + 2}`);
      await q.query(`update centros_custo set ${sets.join(', ')}, atualizado_em = now(), versao = versao + 1 where id = $1`, [c.id, ...Object.values(troca)]);
      const papeis = Object.keys(troca).map((k) => ({ gerente_id: c.tipo === 'AREA' ? 'Gestor' : 'Gerente', diretor_id: 'Diretor' })[k]);
      await auditar('centro_custo', c.id, 'Aprovador trocado na exclusão de pessoa',
        { rotulo: c.nome, pessoa: `${atual.nome} (${atual.email})`, papeis }, { pessoa: `${sub.nome} (${sub.email})`, papeis }, m);
      avisar('centro_custo', c.id);
    }
    if (centros.length) {
      await notificar([substitutoId], {
        titulo: `Você passou a aprovar em ${centros.map((c) => c.nome).join(', ')}`,
        texto: `No lugar de ${atual.nome}. As aprovações pendentes desses centros de custo agora estão com você.`,
        link: 'aprovacoes',
      });
    }
  }
  let apagado = true;
  await q.query('savepoint excluir_usuario');
  try {
    // A ficha em branco que o sistema cria sozinho (todo login é funcionário) não é histórico: sai junto.
    // Ficha que o RH já mexeu (ou com dados pessoais, salário, pedidos...) segura a exclusão como antes.
    await q.query('delete from rh_jornadas where usuario_id = $1 and criado_por is null and inicio = $2', [usuarioId, INICIO_PADRAO]);
    await q.query(
      `delete from rh_funcionarios f where f.usuario_id = $1 and f.criado_por is null and f.versao = 1
          and not exists (select 1 from rh_fichas x where x.usuario_id = f.usuario_id)`, [usuarioId],
    );
    await q.query('delete from usuarios where id = $1', [usuarioId]);
    await q.query('release savepoint excluir_usuario');
  } catch (e) {
    if (e.code !== '23503') throw e; // 23503: ainda há registros ligados à pessoa
    await q.query('rollback to savepoint excluir_usuario');
    apagado = false;
    await q.query('update usuarios set ativo = false, excluido = true, atualizado_em = now(), versao = versao + 1 where id = $1', [usuarioId]);
  }
  await auditar('usuario', usuarioId, apagado ? 'Pessoa excluída' : 'Pessoa excluída da lista (tem histórico)', atual, null, m);
  avisar('usuario', usuarioId);
  return { corpo: { apagado, centros_transferidos: substitutoId ? centros.length : 0 } };
}));

// Dados bancários (banco e PIX) usados no reembolso: só o ADM cadastra e altera, de todas as pessoas.
rotasUsuarios.put('/:id/dados-bancarios', exigir('adm'), mutacao(async ({ q, user, auditar, avisar }, req) => {
  const usuarioId = id(req.params.id);
  const alvo = await buscarOu404(q, 'usuarios', usuarioId);
  const banco = texto(req.body.banco, 'Banco', { max: 120 });
  const pix = texto(req.body.pix, 'Chave PIX', { max: 140 });
  if (!banco && !pix) throw erro(400, 'Informe o banco ou a chave PIX.');
  const antes = (await q.query('select banco, pix from dados_bancarios where usuario_id = $1', [usuarioId])).rows[0];
  await q.query(
    `insert into dados_bancarios (usuario_id, banco, pix, atualizado_por) values ($1, $2, $3, $4)
     on conflict (usuario_id) do update set banco = excluded.banco, pix = excluded.pix, atualizado_em = now(), atualizado_por = excluded.atualizado_por`,
    [usuarioId, banco, pix, user.id],
  );
  // Na auditoria, o PIX fica mascarado.
  const masc = (x) => (x ? { banco: x.banco, pix: x.pix ? '***' + String(x.pix).slice(-4) : '' } : null);
  await auditar('usuario', usuarioId, 'Dados bancários alterados', antes ? { rotulo: alvo.nome, ...masc(antes) } : null, { rotulo: alvo.nome, ...masc({ banco, pix }) });
  avisar('usuario', usuarioId);
  return { corpo: { banco, pix } };
}));

// ---------------- Configurações ----------------
export const CONFIGS = {
  rh_termo_horas_extras_url:{rotulo:'RH · Termo de Horas Extras',tipo:'url',ajuda:'Link do termo institucional de horas extras, usado nos lançamentos de crédito.'},
  ...CONFIGS_RH_LEGADO,
  emprestimos_lava_permitir_atraso: { rotulo: 'Permitir nova retirada LAVA com devolução atrasada', ajuda: 'Quando desligado, a pessoa precisa devolver os equipamentos atrasados antes de retirar outros.', tipo: 'bool' },
  margem_dias_prazo: { rotulo: 'Margem de dias no prazo de compra', ajuda: 'Dias de folga subtraídos da data desejada para calcular a data limite de compra.', tipo: 'inteiro', min: 0, max: 30 },
  exigir_conferencia_para_pagar: { rotulo: 'Exigir conferência antes de pagar (pedido × recebimento × nota)', ajuda: 'Quando ligado, o Financeiro só paga compra com o XML da nota anexado, sem divergência de CNPJ ou valor, e com a mercadoria entregue. Desligado, a conferência aparece só como aviso em Contas a pagar.', tipo: 'bool' },
  exigir_nfe_para_pagar: { rotulo: 'Exigir nota fiscal antes de registrar pagamento', ajuda: 'Quando ligado, o Financeiro só registra pagamento de compra com a NFe anexada.', tipo: 'bool' },
  lembrete_intervalo_dias: { rotulo: 'Dias úteis entre lembretes de aprovação', ajuda: 'Tempo parado antes de reenviar o e-mail ao aprovador.', tipo: 'inteiro', min: 1, max: 15 },
  lembrete_maximo: { rotulo: 'Máximo de lembretes por aprovação', ajuda: 'Depois disso, quem enviou e o ADM são avisados.', tipo: 'inteiro', min: 1, max: 20 },
  lembrete_hora: { rotulo: 'Hora do envio dos lembretes', ajuda: 'Hora do dia, de 0 a 23, horário de Brasília.', tipo: 'inteiro', min: 0, max: 23 },
  inspecao_dispensa_categorias: { rotulo: 'Categorias sem inspeção', ajuda: 'Itens destas categorias vão direto para a entrada no estoque, sem aprovar ou reprovar unidades.', tipo: 'categorias' },
  alcada_diretor_valor: { rotulo: 'Alçada do Diretor na cotação (R$)', ajuda: 'Cotações até este valor são aprovadas só pelo Gerente (ou Gestor); acima, também pelo Diretor. 0 = o Diretor aprova todas.', tipo: 'inteiro', min: 0, max: 10000000 },
  rh_email_geral: { rotulo: 'E-mail da conta geral do RH', ajuda: 'Organiza os convites de férias aprovadas e recebe o convite de cada uma.', tipo: 'email' },
  pendencias_semanais: { rotulo: 'Enviar pendências da semana', ajuda: 'Toda segunda-feira, às 9h, cada pessoa recebe o resumo do que depende dela.', tipo: 'bool' },
};

export const rotasConfig = Router();

rotasConfig.get('/', exigir('adm'), async (_req, res) => {
  const db = await obterBanco();
  const valores = Object.fromEntries((await db.query(
    `select c.chave, c.valor, c.atualizado_em, u.nome as atualizado_por_nome
       from configuracoes c left join usuarios u on u.id = c.atualizado_por`,
  )).rows.map((r) => [r.chave, r]));
  res.json(Object.entries(CONFIGS).map(([chave, meta]) => ({ chave, ...meta, ...valores[chave] })));
});

async function validarConfig(q, meta, valor) {
  if(meta.tipo==='url'){const s=texto(valor,meta.rotulo,{max:500});if(s&&!/^https:\/\/\S+$/.test(s))throw erro(400,'Informe um link HTTPS.');return s;}
  if (meta.tipo === 'texto') {
    const chave = Object.keys(CONFIGS_RH_LEGADO).find(k=>CONFIGS_RH_LEGADO[k]===meta);
    try { return validarReferenciaRh(chave, valor); } catch(e) { throw erro(400,e.message); }
  }
  if (meta.tipo === 'bool') return bool(valor);
  if (meta.tipo === 'inteiro') return inteiro(valor, meta.rotulo, { min: meta.min, max: meta.max });
  if (meta.tipo === 'email') return email(valor, meta.rotulo);
  if (meta.tipo === 'categorias') {
    if (!Array.isArray(valor)) throw erro(400, 'Lista de categorias inválida.');
    const ativas = (await q.query(`select valor from listas where tipo = 'CATEGORIA' and ativo`)).rows.map((r) => r.valor);
    for (const v of valor) if (!ativas.includes(v)) throw erro(400, `Categoria desconhecida: ${v}.`);
    return [...new Set(valor)];
  }
  throw erro(400, 'Tipo de configuração desconhecido.');
}

rotasConfig.put('/:chave', exigir('adm'), mutacao(async ({ q, user, auditar, avisar }, req) => {
  const chave = req.params.chave;
  const meta = CONFIGS[chave];
  if (!meta) throw erro(404, 'Configuração não encontrada.');
  const m = motivo(req.body.motivo);
  const valor = await validarConfig(q, meta, req.body.valor);
  const antes = (await q.query('select valor from configuracoes where chave = $1', [chave])).rows[0];
  await q.query(
    `insert into configuracoes (chave, valor, atualizado_em, atualizado_por) values ($1, $2, now(), $3)
     on conflict (chave) do update set valor = excluded.valor, atualizado_em = now(), atualizado_por = excluded.atualizado_por`,
    [chave, JSON.stringify(valor), user.id],
  );
  await auditar('configuracao', chave, 'Configuração alterada', { rotulo: meta.rotulo, valor: antes?.valor ?? null }, { rotulo: meta.rotulo, valor }, m);
  avisar('configuracao', chave);
  return { corpo: { chave, valor } };
}));

// ---------------- Auditoria e histórico ----------------
export const rotasAuditoria = Router();

rotasAuditoria.get('/', exigir('adm'), async (req, res) => {
  const db = await obterBanco();
  const params = [];
  const where = [];
  if (req.query.entidade) {
    params.push(texto(req.query.entidade, 'Entidade', { max: 40 }));
    where.push(`entidade = $${params.length}`);
  }
  const busca = texto(req.query.q, 'Busca', { max: 100 }).toLowerCase();
  if (busca) {
    params.push(`%${busca}%`);
    where.push(`(lower(usuario_nome) like $${params.length} or lower(usuario_email) like $${params.length} or lower(acao) like $${params.length} or lower(motivo) like $${params.length} or lower(rotulo) like $${params.length})`);
  }
  if (req.query.antes_de) {
    params.push(id(req.query.antes_de));
    where.push(`id < $${params.length}`);
  }
  const limite = inteiro(req.query.limite ?? 100, 'Limite', { min: 1, max: 500 });
  const r = await db.query(
    `select * from auditoria ${where.length ? `where ${where.join(' and ')}` : ''} order by id desc limit ${limite}`,
    params,
  );
  res.json(r.rows);
});

// Públicos: a leitura segue a regra do registro (podeVerHistorico).
const HISTORICO_PUBLICO = new Set(['centro_custo', 'local', 'fornecedor', 'lista', 'material', 'fechamento', 'pedido', 'item', 'estoque', 'compra']);
const HISTORICO_RESTRITO = {
  usuario: ['adm'], configuracao: ['adm'], email: ['adm'],
  inspecao: ['suprimentos', 'estoque'],
  reembolso: ['financeiro'], voucher: ['financeiro'],
};

export const rotasHistorico = Router();

rotasHistorico.get('/:entidade/:id', async (req, res) => {
  const { entidade } = req.params;
  if (!HISTORICO_PUBLICO.has(entidade) && !HISTORICO_RESTRITO[entidade]) throw erro(404, 'Histórico não encontrado.');
  if (HISTORICO_RESTRITO[entidade] && !pode(req.user, ...HISTORICO_RESTRITO[entidade])) throw erro(403, 'Você não tem permissão para ver este histórico.');
  const registro = texto(req.params.id, 'Registro', { max: 100, obrigatorio: true });
  const db = await obterBanco();
  if (!(await podeVerHistorico(db, req.user, entidade, registro))) throw erro(403, 'Você não tem permissão para ver este histórico.');
  const r = await db.query(
    'select * from auditoria where entidade = $1 and entidade_id = $2 order by id desc limit 200',
    [entidade, registro],
  );
  // O e-mail de quem agiu fica só para o ADM.
  res.json(req.user.adm ? r.rows : r.rows.map(({ usuario_email: _e, ...x }) => x));
});

// Histórico de pedidos, itens, estoque e projetos: só quem pode ver o próprio registro.
async function podeVerHistorico(db, user, entidade, registro) {
  if (user.adm) return true;
  const n = Number(registro);
  // O histórico do item guarda o valor unitário (antes e depois): só quem vê o valor.
  if (entidade === 'estoque') return pode(user, ...AREAS_GEREM_ESTOQUE);
  // Pedido e item: a regra do pedido (quem vê todos, quem pediu e quem cuida do centro).
  if (entidade === 'pedido' || entidade === 'item') {
    if (pode(user, ...AREAS_VEEM_PEDIDOS)) return true;
    if (!Number.isInteger(n)) return false;
    const sql = entidade === 'pedido'
      ? `select 1 from pedidos p join pedido_itens i on i.pedido_id = p.id join centros_custo c on c.id = i.centro_id
          where p.id = $1 and ($2 in (p.solicitante_id, c.gerente_id, c.diretor_id) or c.id = any($3::int[])) limit 1`
      : `select 1 from pedido_itens i join pedidos p on p.id = i.pedido_id join centros_custo c on c.id = i.centro_id
          where i.id = $1 and ($2 in (p.solicitante_id, c.gerente_id, c.diretor_id) or c.id = any($3::int[])) limit 1`;
    return Boolean((await db.query(sql, [n, user.id, user.cuida || []])).rows[0]);
  }
  // Compra: Suprimentos, Financeiro e Consulta veem todas; quem cuida do centro, as do centro.
  if (entidade === 'compra') {
    if (pode(user, 'suprimentos', 'financeiro', 'consulta')) return true;
    if (!Number.isInteger(n)) return false;
    const c = (await db.query('select i.centro_id from compras co join pedido_itens i on i.id = co.item_id where co.id = $1', [n])).rows[0];
    return Boolean(c && cuidaDoCentro(user, c.centro_id));
  }
  // Materiais e revisões da lista: quem vê o projeto (grupo, Gerente, Diretor, ADM).
  if (entidade === 'material' || entidade === 'fechamento') {
    if (!Number.isInteger(n)) return false;
    const tabela = entidade === 'material' ? 'materiais' : 'fechamentos';
    const c = (await db.query(`select c.* from ${tabela} x join centros_custo c on c.id = x.centro_id where x.id = $1`, [n])).rows[0];
    return Boolean(c && (acessaProjeto(user, c) || cuidaDoCentro(user, c.id)));
  }
  return true; // cadastros (centro de custo, local, fornecedor, lista): leitura liberada
}
