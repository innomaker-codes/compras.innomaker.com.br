// Financeiro ERP, fase 2A (docs/financeiro-erp.md): plano de contas, contas bancárias, clientes,
// títulos (rateio, parcelas, previsto, cancelamento), baixas (parcial, lote, adiantamento, estorno),
// alocação de adiantamentos, movimentos avulsos, transferências, recorrências, razão e balancete.
// Telas na seção Financeiro teste. Regras de lançamento em src/lib/financeiro.js.
// Simulação isolada: só ADM e o grupo TesteFinanceiro (área teste_financeiro). Fornecedores, clientes,
// colaboradores, áreas e projetos são cadastros próprios (fin_pessoas, fin_centros): nada do sistema
// real entra aqui e nada daqui vai para o Financeiro real.
import { Router } from 'express';
import { guardaFin, zerarSimulacao, exigirPerfil, pedirAprovacao, situacaoAprovacao } from '../lib/fin-base.js';
import { mutacao, buscarOu404 } from '../lib/mutacao.js';
import { TIPOS_COM_PROJETO } from '../lib/fin-innomaker.js';
import { obterBanco } from '../db/index.js';
import { texto, textoLongo, id, idOpcional, bool, versao, opcao, decimal, dataISO, documento, erro, hojeISO, motivo } from '../lib/http.js';
import {
  cent, reais, LIQUIDADO_SQL, STATUS_SQL, contaPorCodigo, contaAnalitica, lancar, estornarLancamento, lancarTitulo, chaveTitulo,
  contaDoFavorecido, favorecido, dividir, saldoTitulo, saldoAdiantamento, codificar, somarMeses,
} from '../lib/financeiro.js';

export const rotasFin = Router();
guardaFin(rotasFin);

const TIPOS_BANCARIA = ['CORRENTE', 'POUPANCA', 'APLICACAO', 'CAIXA', 'CARTAO'];
const FORMAS = ['', 'BOLETO', 'PIX', 'TED', 'CARTAO', 'DEBITO_AUTOMATICO', 'DINHEIRO'];
const CONTAS_RESULTADO_PAGAR = ['DESPESA', 'CUSTO', 'DEDUCAO', 'FINANCEIRA', 'IR', 'ATIVO'];
const CONTAS_RESULTADO_RECEBER = ['RECEITA', 'FINANCEIRA'];

async function centroDoTipo(q, valor, tipo, campo) {
  const cid = idOpcional(valor, campo);
  if (!cid) return null;
  const c = (await q.query('select id, tipo, ativo from fin_centros where id = $1', [cid])).rows[0];
  if (!c || c.tipo !== tipo || !c.ativo) throw erro(400, `${campo}: escolha ${tipo === 'AREA' ? 'uma área' : 'um projeto'}.`);
  return c.id;
}

// ---------------- Plano de contas ----------------
rotasFin.get('/fin/contas', async (_req, res) => {
  const db = await obterBanco();
  res.json((await db.query(`select k.*, exists (select 1 from fin_contas_bancarias b where b.conta_contabil_id = k.id) as bancaria
    from fin_contas k order by string_to_array(k.codigo, '.')::text[]`)).rows);
});

rotasFin.post('/fin/contas', mutacao(async ({ q }, req) => {
  const pai = await buscarOu404(q, 'fin_contas', id(req.body.pai_id, 'Grupo'));
  if (pai.analitica) throw erro(400, 'Escolha um grupo (conta sintética) para a conta nova.');
  const irmas = (await q.query('select codigo from fin_contas where pai_id = $1', [pai.id])).rows.map((r) => Number(r.codigo.split('.').pop()) || 0);
  const codigo = `${pai.codigo}.${String(Math.max(0, ...irmas) + 1).padStart(2, '0')}`;
  const k = (await q.query(
    `insert into fin_contas (codigo, nome, pai_id, tipo, natureza, analitica, linha_dre) values ($1, $2, $3, $4, $5, $6, $7) returning *`,
    [codigo, texto(req.body.nome, 'Nome', { max: 120, obrigatorio: true }), pai.id, pai.tipo, pai.natureza, !bool(req.body.grupo), pai.linha_dre],
  )).rows[0];
  return { status: 201, corpo: k };
}));

rotasFin.put('/fin/contas/:id', mutacao(async ({ q }, req) => {
  const k = await buscarOu404(q, 'fin_contas', id(req.params.id));
  if (k.versao !== versao(req.body.versao)) throw erro(409, 'Outra pessoa alterou esta conta. A tela foi atualizada.');
  const ativo = req.body.ativo === undefined ? k.ativo : bool(req.body.ativo);
  if (!ativo && k.sistema) throw erro(400, 'Esta conta é usada pelas regras de lançamento e não pode ser desativada.');
  const novo = (await q.query('update fin_contas set nome = $2, ativo = $3, atualizado_em = now(), versao = versao + 1 where id = $1 returning *',
    [k.id, texto(req.body.nome ?? k.nome, 'Nome', { max: 120, obrigatorio: true }), ativo])).rows[0];
  return { corpo: novo };
}));

// ---------------- Contas bancárias ----------------
const SALDO_BANCARIA = (b, ate = null) => `coalesce((select sum(m.valor) from fin_movimentos m where m.conta_bancaria_id = ${b}.id${ate ? ` and m.data <= ${ate}` : ''}), 0)`;

rotasFin.get('/fin/contas-bancarias', async (req, res) => {
  const db = await obterBanco();
  const ate = req.query.data ? dataISO(req.query.data, 'Data') : null;
  res.json((await db.query(`select b.*, k.codigo as conta_codigo, ${SALDO_BANCARIA('b', ate ? '$1' : null)} as saldo
    from fin_contas_bancarias b join fin_contas k on k.id = b.conta_contabil_id order by b.ativo desc, b.nome`, ate ? [ate] : [])).rows);
});

async function lancarAbertura(q, user, b, sufixo) {
  const v = cent(b.saldo_inicial);
  if (!v) return;
  await q.query(`insert into fin_movimentos (conta_bancaria_id, data, valor, tipo, descricao, criado_por) values ($1, $2, $3, 'ABERTURA', 'Saldo inicial', $4)`,
    [b.id, b.abertura_data, reais(v), user.id]);
  const pl = await contaPorCodigo(q, '2.9.01');
  const banco = { conta_id: b.conta_contabil_id, conta_bancaria_id: b.id };
  await lancar(q, user, {
    data: b.abertura_data, evento: 'SALDO_INICIAL', origem: 'fin_contas_bancarias', origemId: b.id, chave: `abertura:${b.id}:${sufixo}`,
    historico: `Saldo inicial de ${b.nome}`,
    linhas: v > 0 ? [{ ...banco, debito: v }, { conta_id: pl.id, credito: v }] : [{ ...banco, credito: -v }, { conta_id: pl.id, debito: -v }],
  });
}

rotasFin.post('/fin/contas-bancarias', mutacao(async ({ q, user, avisar }, req) => {
  const b = req.body;
  const tipo = opcao(b.tipo || 'CORRENTE', TIPOS_BANCARIA, 'Tipo');
  const grupo = await contaPorCodigo(q, { CAIXA: '1.1.01', APLICACAO: '1.1.03' }[tipo] || '1.1.02');
  const irmas = (await q.query('select codigo from fin_contas where pai_id = $1', [grupo.id])).rows.map((r) => Number(r.codigo.split('.').pop()) || 0);
  const nome = texto(b.nome, 'Nome', { max: 120, obrigatorio: true });
  const k = (await q.query(`insert into fin_contas (codigo, nome, pai_id, tipo, natureza, analitica, sistema) values ($1, $2, $3, 'ATIVO', 'D', true, true) returning id`,
    [`${grupo.codigo}.${String(Math.max(0, ...irmas) + 1).padStart(2, '0')}`, nome, grupo.id])).rows[0];
  const nova = (await q.query(
    `insert into fin_contas_bancarias (nome, tipo, banco, agencia, numero, conta_contabil_id, abertura_data, saldo_inicial)
     values ($1, $2, $3, $4, $5, $6, $7, $8) returning *`,
    [nome, tipo, texto(b.banco, 'Banco', { max: 80 }), texto(b.agencia, 'Agência', { max: 20 }), texto(b.numero, 'Conta', { max: 30 }), k.id,
      dataISO(b.abertura_data, 'Data de abertura no sistema'), decimal(b.saldo_inicial ?? 0, 'Saldo inicial', { min: -999999999, obrigatorio: false }) ?? 0],
  )).rows[0];
  await lancarAbertura(q, user, nova, 'v1');
  avisar('fin_teste', nova.id);
  return { status: 201, corpo: nova };
}));

// Saldo inicial e data de abertura: a correção estorna a abertura anterior e lança a nova.
rotasFin.put('/fin/contas-bancarias/:id', mutacao(async ({ q, user, avisar }, req) => {
  const b = await buscarOu404(q, 'fin_contas_bancarias', id(req.params.id));
  if (b.versao !== versao(req.body.versao)) throw erro(409, 'Outra pessoa alterou esta conta. A tela foi atualizada.');
  const d = req.body;
  const saldo = d.saldo_inicial === undefined ? Number(b.saldo_inicial) : decimal(d.saldo_inicial, 'Saldo inicial', { min: -999999999 });
  const abertura = d.abertura_data === undefined ? String(b.abertura_data).slice(0, 10) : dataISO(d.abertura_data, 'Data de abertura');
  const novo = (await q.query(
    `update fin_contas_bancarias set nome = $2, banco = $3, agencia = $4, numero = $5, ativo = $6, saldo_inicial = $7, abertura_data = $8,
       atualizado_em = now(), versao = versao + 1 where id = $1 returning *`,
    [b.id, texto(d.nome ?? b.nome, 'Nome', { max: 120, obrigatorio: true }), texto(d.banco ?? b.banco, 'Banco', { max: 80 }),
      texto(d.agencia ?? b.agencia, 'Agência', { max: 20 }), texto(d.numero ?? b.numero, 'Conta', { max: 30 }),
      d.ativo === undefined ? b.ativo : bool(d.ativo), reais(cent(saldo)), abertura],
  )).rows[0];
  if (cent(saldo) !== cent(b.saldo_inicial) || abertura !== String(b.abertura_data).slice(0, 10)) {
    const mot = motivo(d.motivo);
    const antiga = (await q.query(`select * from fin_movimentos where conta_bancaria_id = $1 and tipo = 'ABERTURA' and estorno_de is null
      and not exists (select 1 from fin_movimentos e where e.estorno_de = fin_movimentos.id) order by id desc limit 1`, [b.id])).rows[0];
    if (antiga) {
      await q.query(`insert into fin_movimentos (conta_bancaria_id, data, valor, tipo, descricao, estorno_de, criado_por) values ($1, $2, $3, 'ESTORNO', $4, $5, $6)`,
        [b.id, antiga.data, reais(-cent(antiga.valor)), `Estorno do saldo inicial: ${mot}`, antiga.id, user.id]);
    }
    const ultima = (await q.query(`select chave from fin_lancamentos where origem = 'fin_contas_bancarias' and origem_id = $1 and evento = 'SALDO_INICIAL'
      and not exists (select 1 from fin_lancamentos e where e.estorno_de = fin_lancamentos.id) order by id desc limit 1`, [b.id])).rows[0];
    if (ultima) await estornarLancamento(q, user, ultima.chave, { data: String(b.abertura_data).slice(0, 10), historico: `Correção do saldo inicial: ${mot}` });
    await lancarAbertura(q, user, novo, `v${novo.versao}`);
  }
  avisar('fin_teste', b.id);
  return { corpo: novo };
}));

// ---------------- Pessoas da simulação: fornecedores, clientes, colaboradores ----------------
const TIPOS_PESSOA = ['FORNECEDOR', 'CLIENTE', 'COLABORADOR'];
rotasFin.get('/fin/pessoas', async (req, res) => {
  const db = await obterBanco();
  const tipo = req.query.tipo ? opcao(req.query.tipo, TIPOS_PESSOA, 'Tipo') : null;
  res.json((await db.query(`select p.*, (select t.conta_id from fin_titulos t
      where (t.fornecedor_id = p.id or t.cliente_id = p.id or t.colaborador_id = p.id) and t.cancelado_em is null
      order by t.id desc limit 1) as ultima_conta_id
    from fin_pessoas p where ($1::text is null or p.tipo = $1) order by p.ativo desc, p.nome`, [tipo])).rows);
});

// Dados fiscais, contato, dados bancários/PIX e padrões (condição, conta, área e projeto) do favorecido.
async function lerPessoa(q, b) {
  const condicao = idOpcional(b.condicao_id, 'Condição de pagamento');
  if (condicao && !(await q.query('select 1 from fin_cfg_condicoes where id = $1', [condicao])).rows[0]) throw erro(400, 'Condição de pagamento não encontrada.');
  const contaPadrao = idOpcional(b.conta_padrao_id, 'Conta padrão');
  if (contaPadrao) await contaAnalitica(q, contaPadrao);
  return {
    nome: texto(b.nome, 'Nome', { max: 160, obrigatorio: true }), documento: documento(b.documento),
    email: texto(b.email, 'E-mail', { max: 160 }), telefone: texto(b.telefone, 'Telefone', { max: 40 }),
    endereco: texto(b.endereco, 'Endereço', { max: 300 }), pix: texto(b.pix, 'PIX', { max: 120 }), observacoes: textoLongo(b.observacoes, 'Observações', { max: 2000 }),
    banco: texto(b.banco, 'Banco', { max: 60 }), agencia: texto(b.agencia, 'Agência', { max: 20 }), conta: texto(b.conta, 'Conta', { max: 30 }),
    condicao_id: condicao, conta_padrao_id: contaPadrao,
    centro_padrao_id: await centroDoTipo(q, b.centro_padrao_id, 'AREA', 'Área padrão'),
    projeto_padrao_id: await centroDoTipo(q, b.projeto_padrao_id, 'PROJETO', 'Projeto padrão'),
  };
}
const CAMPOS_PESSOA = ['nome', 'documento', 'email', 'telefone', 'endereco', 'pix', 'observacoes', 'banco', 'agencia', 'conta', 'condicao_id', 'conta_padrao_id', 'centro_padrao_id', 'projeto_padrao_id'];

rotasFin.post('/fin/pessoas', mutacao(async ({ q, avisar }, req) => {
  const tipo = opcao(req.body.tipo, TIPOS_PESSOA, 'Tipo');
  const d = await lerPessoa(q, req.body);
  if (d.documento && (await q.query('select 1 from fin_pessoas where tipo = $1 and documento = $2', [tipo, d.documento])).rows[0]) {
    throw erro(409, 'Já existe um cadastro desse tipo com este CPF/CNPJ.');
  }
  const c = (await q.query(`insert into fin_pessoas (tipo, ${CAMPOS_PESSOA.join(', ')}) values ($1, ${CAMPOS_PESSOA.map((_, i) => `$${i + 2}`).join(', ')}) returning *`,
    [tipo, ...CAMPOS_PESSOA.map((k) => d[k])])).rows[0];
  avisar('fin_teste', c.id);
  return { status: 201, corpo: c };
}));

rotasFin.put('/fin/pessoas/:id', mutacao(async ({ q, avisar }, req) => {
  const c = await buscarOu404(q, 'fin_pessoas', id(req.params.id));
  if (c.versao !== versao(req.body.versao)) throw erro(409, 'Outra pessoa alterou este cadastro. A tela foi atualizada.');
  const d = await lerPessoa(q, { ...c, ...req.body });
  const novo = (await q.query(`update fin_pessoas set ${CAMPOS_PESSOA.map((k, i) => `${k} = $${i + 2}`).join(', ')}, ativo = $${CAMPOS_PESSOA.length + 2},
      atualizado_em = now(), versao = versao + 1 where id = $1 returning *`,
  [c.id, ...CAMPOS_PESSOA.map((k) => d[k]), req.body.ativo === undefined ? c.ativo : bool(req.body.ativo)])).rows[0];
  avisar('fin_teste', c.id);
  return { corpo: novo };
}));

// ---------------- Áreas e projetos da simulação ----------------
rotasFin.get('/fin/centros', async (req, res) => {
  const db = await obterBanco();
  const tipo = req.query.tipo ? opcao(req.query.tipo, ['AREA', 'PROJETO'], 'Tipo') : null;
  res.json((await db.query('select * from fin_centros where ($1::text is null or tipo = $1) order by tipo, ativo desc, nome', [tipo])).rows);
});

rotasFin.post('/fin/centros', mutacao(async ({ q, avisar }, req) => {
  const tipo = opcao(req.body.tipo, ['AREA', 'PROJETO'], 'Tipo');
  const nome = texto(req.body.nome, 'Nome', { max: 120, obrigatorio: true });
  if ((await q.query('select 1 from fin_centros where tipo = $1 and lower(nome) = lower($2)', [tipo, nome])).rows[0]) {
    throw erro(409, `Já existe ${tipo === 'AREA' ? 'uma área' : 'um projeto'} com esse nome.`);
  }
  const areaPadrao = tipo === 'PROJETO' ? await centroDoTipo(q, req.body.area_padrao_id, 'AREA', 'Área padrão') : null;
  const c = (await q.query('insert into fin_centros (tipo, nome, area_padrao_id) values ($1, $2, $3) returning *', [tipo, nome, areaPadrao])).rows[0];
  avisar('fin_teste', c.id);
  return { status: 201, corpo: c };
}));

rotasFin.put('/fin/centros/:id', mutacao(async ({ q, avisar }, req) => {
  const c = await buscarOu404(q, 'fin_centros', id(req.params.id));
  if (c.versao !== versao(req.body.versao)) throw erro(409, 'Outra pessoa alterou este cadastro. A tela foi atualizada.');
  const nome = texto(req.body.nome ?? c.nome, 'Nome', { max: 120, obrigatorio: true });
  if ((await q.query('select 1 from fin_centros where tipo = $1 and lower(nome) = lower($2) and id <> $3', [c.tipo, nome, c.id])).rows[0]) throw erro(409, 'Já existe outro com esse nome.');
  const areaPadrao = c.tipo === 'PROJETO' && req.body.area_padrao_id !== undefined ? await centroDoTipo(q, req.body.area_padrao_id, 'AREA', 'Área padrão') : c.area_padrao_id;
  const novo = (await q.query('update fin_centros set nome = $2, ativo = $3, area_padrao_id = $4, atualizado_em = now(), versao = versao + 1 where id = $1 returning *',
    [c.id, nome, req.body.ativo === undefined ? c.ativo : bool(req.body.ativo), areaPadrao])).rows[0];
  avisar('fin_teste', c.id);
  return { corpo: novo };
}));

// ---------------- Zerar simulação ----------------
// Apaga tudo o que foi lançado e cadastrado na simulação (inclusive o razão) e volta ao plano de contas inicial.
// Só existe porque isto é laboratório: no Financeiro de verdade o razão nunca é apagado.
rotasFin.post('/fin/zerar', exigirPerfil('ADMINISTRADOR'), mutacao(async ({ q, avisar }, req) => {
  if (String(req.body.confirmacao || '').trim().toUpperCase() !== 'ZERAR') throw erro(400, 'Digite ZERAR para confirmar.');
  const apagados = await zerarSimulacao(q);
  avisar('fin_teste', 0);
  return { corpo: { ok: true, apagados } };
}));

// ---------------- Títulos ----------------
const SELECT_TITULOS = `select t.*, ${STATUS_SQL('t')} as status, ${LIQUIDADO_SQL('t')} as liquidado,
    t.valor - ${LIQUIDADO_SQL('t')} as saldo,
    (select ap.status from fin_aprovacoes ap where ap.entidade = 'fin_titulos' and ap.entidade_id = t.id) as aprovacao,
    coalesce(f.nome, cl.nome, u.nome, '') as favorecido_nome, k.codigo as conta_codigo, k.nome as conta_nome,
    (select json_agg(json_build_object('area_id', r.area_id, 'projeto_id', r.projeto_id, 'valor', r.valor,
        'area', a.nome, 'projeto', p.nome) order by r.id)
       from fin_titulo_rateios r left join fin_centros a on a.id = r.area_id left join fin_centros p on p.id = r.projeto_id
      where r.titulo_id = t.id) as rateio
  from fin_titulos t join fin_contas k on k.id = t.conta_id
  left join fin_pessoas f on f.id = t.fornecedor_id left join fin_pessoas cl on cl.id = t.cliente_id left join fin_pessoas u on u.id = t.colaborador_id`;

rotasFin.get('/fin/titulos', async (req, res) => {
  const db = await obterBanco();
  const tipo = opcao(req.query.tipo || 'PAGAR', ['PAGAR', 'RECEBER'], 'Tipo');
  res.json((await db.query(`select * from (${SELECT_TITULOS} where t.tipo = $1) x order by x.vencimento, x.id limit 2000`, [tipo])).rows);
});

rotasFin.get('/fin/titulos/:id', async (req, res) => {
  const db = await obterBanco();
  const t = (await db.query(`${SELECT_TITULOS} where t.id = $1`, [id(req.params.id)])).rows[0];
  if (!t) throw erro(404, 'Título não encontrado.');
  const [baixas, alocacoes, parcelas, anexos, historico, aprovacao] = await Promise.all([
    db.query(`select bi.*, b.codigo, b.data, b.estornada_em, cb.nome as conta_nome from fin_baixa_itens bi join fin_baixas b on b.id = bi.baixa_id
      join fin_contas_bancarias cb on cb.id = b.conta_bancaria_id where bi.titulo_id = $1 order by b.data, b.id`, [t.id]),
    db.query('select * from fin_alocacoes where titulo_id = $1 order by id', [t.id]),
    t.grupo ? db.query(`select * from (${SELECT_TITULOS} where t.grupo = $1) x order by x.parcela`, [t.grupo]) : { rows: [] },
    db.query("select id, nome, mime, tamanho, criado_em from fin_arquivos where entidade = 'fin_titulos' and entidade_id = $1 order by id", [t.id]),
    db.query(`select a.id, a.tabela, a.acao, a.em, a.antes, a.depois, u.nome as usuario_nome from fin_auditoria a left join usuarios u on u.id = a.usuario_id
      where (a.tabela = 'fin_titulos' and a.registro_id = $1)
         or (a.tabela = 'fin_baixa_itens' and (a.depois ->> 'titulo_id' = $2 or a.antes ->> 'titulo_id' = $2))
         or (a.tabela = 'fin_alocacoes' and (a.depois ->> 'titulo_id' = $2))
         or (a.tabela = 'fin_aprovacoes' and a.depois ->> 'entidade' = 'fin_titulos' and a.depois ->> 'entidade_id' = $2)
      order by a.em, a.id`, [t.id, String(t.id)]),
    db.query("select a.*, u.nome as decidido_por_nome from fin_aprovacoes a left join usuarios u on u.id = a.decidido_por where entidade = 'fin_titulos' and entidade_id = $1", [t.id]),
  ]);
  res.json({ ...t, baixas: baixas.rows, alocacoes: alocacoes.rows, parcelas: parcelas.rows, anexos: anexos.rows, historico: historico.rows, aprovacao_detalhe: aprovacao.rows[0] || null });
});

// Favorecido conforme o tipo: PAGAR = fornecedor ou colaborador; RECEBER = cliente.
async function lerFavorecido(q, b, tipo) {
  const f = { fornecedor_id: idOpcional(b.fornecedor_id, 'Fornecedor'), cliente_id: idOpcional(b.cliente_id, 'Cliente'), colaborador_id: idOpcional(b.colaborador_id, 'Colaborador') };
  if (tipo === 'RECEBER' && (f.fornecedor_id || f.colaborador_id)) throw erro(400, 'Título a receber é de um cliente.');
  if (tipo === 'PAGAR' && f.cliente_id) throw erro(400, 'Título a pagar é de um fornecedor ou colaborador.');
  if ([f.fornecedor_id, f.cliente_id, f.colaborador_id].filter(Boolean).length > 1) throw erro(400, 'Escolha um favorecido só.');
  await conferirPessoas(q, f);
  return f;
}

// Cada favorecido precisa ser uma pessoa do cadastro da simulação, do tipo certo.
async function conferirPessoas(q, f) {
  for (const [campo, tipo, nome] of [['fornecedor_id', 'FORNECEDOR', 'Fornecedor'], ['cliente_id', 'CLIENTE', 'Cliente'], ['colaborador_id', 'COLABORADOR', 'Colaborador']]) {
    if (!f[campo]) continue;
    const p = (await q.query('select tipo from fin_pessoas where id = $1', [f[campo]])).rows[0];
    if (!p || p.tipo !== tipo) throw erro(400, `${nome}: escolha um ${nome.toLowerCase()} do cadastro da simulação.`);
  }
}

// Dimensões extras: { codigo_da_dimensao: id_do_valor }. Confere que cada valor é da dimensão e está ativo.
async function lerDimensoes(q, dims) {
  if (!dims || typeof dims !== 'object') return {};
  const saida = {};
  for (const [codigo, valorId] of Object.entries(dims)) {
    if (valorId === '' || valorId == null) continue;
    const v = (await q.query(`select v.id from fin_cfg_dimensao_valores v join fin_cfg_dimensoes d on d.id = v.dimensao_id
      where d.codigo = $1 and v.id = $2 and v.ativo and d.ativo`, [codigo, Number(valorId)])).rows[0];
    if (!v) throw erro(400, `Dimensão ${codigo}: valor inválido.`);
    saida[codigo] = v.id;
  }
  return saida;
}

// Rateio: [{ area_id, projeto_id, percentual | valor }]. Sem rateio: 100% numa linha (área e projeto do título).
async function lerRateio(q, b, totalCent) {
  const lista = Array.isArray(b.rateio) && b.rateio.length ? b.rateio : [{ area_id: b.area_id, projeto_id: b.projeto_id, percentual: 100 }];
  const linhas = [];
  for (const r of lista) {
    const projetoId = await centroDoTipo(q, r.projeto_id, 'PROJETO', 'Projeto');
    let areaId = await centroDoTipo(q, r.area_id, 'AREA', 'Área');
    if (!areaId && projetoId) areaId = (await q.query('select area_padrao_id from fin_centros where id = $1', [projetoId])).rows[0]?.area_padrao_id || null;
    linhas.push({
      area_id: areaId,
      projeto_id: projetoId,
      dimensoes: await lerDimensoes(q, r.dimensoes ?? b.dimensoes),
      percentual: r.percentual != null && r.percentual !== '' ? decimal(r.percentual, 'Percentual', { min: 0.01, max: 100 }) : null,
      valor: r.valor != null && r.valor !== '' ? cent(decimal(r.valor, 'Valor do rateio', { min: 0.01 })) : null,
    });
  }
  if (linhas.every((r) => r.percentual != null)) {
    const soma = Math.round(linhas.reduce((s, r) => s + r.percentual, 0) * 100);
    if (soma !== 10000) throw erro(400, `O rateio precisa somar 100% (está em ${(soma / 100).toLocaleString('pt-BR')}%).`);
    return linhas.map((r) => ({ ...r, peso: r.percentual }));
  }
  if (linhas.every((r) => r.valor != null)) {
    const soma = linhas.reduce((s, r) => s + r.valor, 0);
    if (soma !== totalCent) throw erro(400, `O rateio precisa somar o valor do título (${reais(soma)} ≠ ${reais(totalCent)}).`);
    return linhas.map((r) => ({ ...r, peso: r.valor }));
  }
  throw erro(400, 'No rateio, use só percentuais ou só valores.');
}

// Receitas operacionais e custos de projeto só entram com projeto: a DRE por projeto e o resultado
// por projeto dependem disso.
function exigirProjeto(conta, temProjeto) {
  if (TIPOS_COM_PROJETO.includes(conta.tipo) && !temProjeto) {
    throw erro(400, `${conta.nome}: informe o projeto. Receitas operacionais e custos de projeto entram na DRE e no resultado por projeto.`);
  }
}

async function formaValida(q, forma) {
  if (!forma) return '';
  const f = (await q.query('select codigo from fin_cfg_formas where codigo = $1 and ativo', [String(forma)])).rows[0];
  if (!f) throw erro(400, 'Forma de pagamento inválida.');
  return f.codigo;
}

const somarDias = (iso, dias) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + Number(dias));
  return d.toISOString().slice(0, 10);
};

// Título a pagar acima da alçada fica aguardando aprovação antes da baixa.
async function pedirAprovacaoPagamento(q, user, t) {
  if (t.tipo !== 'PAGAR') return null;
  return pedirAprovacao(q, user, {
    entidade: 'fin_titulos', entidadeId: t.id, tipo: 'PAGAMENTO', valor: t.valor, contaId: t.conta_id,
    descricao: `${t.codigo} ${t.descricao}`,
  });
}

// Cria o título (ou as parcelas). b.parcelas: [{ vencimento, valor }]; sem isso, uma parcela só.
export async function criarTitulos({ q, user, avisar }, b, extra = {}) {
  const tipo = opcao(b.tipo, ['PAGAR', 'RECEBER'], 'Tipo');
  const fav = await lerFavorecido(q, b, tipo);
  const conta = await contaAnalitica(q, id(b.conta_id, 'Conta'), tipo === 'PAGAR' ? CONTAS_RESULTADO_PAGAR : CONTAS_RESULTADO_RECEBER);
  const emissao = dataISO(b.emissao || hojeISO(), 'Emissão');
  const competencia = dataISO(b.competencia || emissao, 'Competência');
  const condicao = idOpcional(b.condicao_id, 'Condição de pagamento');
  if (condicao && !(Array.isArray(b.parcelas) && b.parcelas.length)) {
    const c = (await q.query('select * from fin_cfg_condicoes where id = $1 and ativo', [condicao])).rows[0];
    if (!c) throw erro(400, 'Condição de pagamento não encontrada.');
    const totalC = cent(decimal(b.valor, 'Valor', { min: 0.01 }));
    const partesC = dividir(totalC, c.dias.map(() => 1));
    b = { ...b, parcelas: c.dias.map((d, i) => ({ vencimento: somarDias(emissao, d), valor: reais(partesC[i]) })) };
  }
  const parcelas = Array.isArray(b.parcelas) && b.parcelas.length
    ? b.parcelas.map((p, i) => ({ vencimento: dataISO(p.vencimento, `Vencimento da parcela ${i + 1}`), valor: cent(decimal(p.valor, `Valor da parcela ${i + 1}`, { min: 0.01 })) }))
    : [{ vencimento: dataISO(b.vencimento, 'Vencimento'), valor: cent(decimal(b.valor, 'Valor', { min: 0.01 })) }];
  const total = parcelas.reduce((s, p) => s + p.valor, 0);
  if (b.valor != null && b.valor !== '' && Array.isArray(b.parcelas) && b.parcelas.length && cent(decimal(b.valor, 'Valor')) !== total) {
    throw erro(400, `As parcelas somam ${reais(total)}, diferente do valor do documento (${reais(cent(b.valor))}).`);
  }
  const rateio = await lerRateio(q, b, total);
  exigirProjeto(conta, rateio.every((r) => r.projeto_id));
  const previsto = bool(b.previsto);
  const grupo = parcelas.length > 1 ? `G${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}` : null;
  const criados = [];
  for (const [i, p] of parcelas.entries()) {
    const chave = extra.chave ? (parcelas.length > 1 ? `${extra.chave}:parc:${i + 1}` : extra.chave) : null;
    if (chave) {
      const ja = (await q.query('select * from fin_titulos where chave = $1', [chave])).rows[0];
      if (ja) { criados.push(ja); continue; } // idempotência: o mesmo evento não cria de novo
    }
    const t = (await q.query(
      `insert into fin_titulos (codigo, tipo, fornecedor_id, cliente_id, colaborador_id, descricao, documento, emissao, competencia, vencimento, valor,
         conta_id, forma, previsto, origem, origem_id, chave, grupo, parcela, parcelas, recorrencia_id, observacoes, criado_por)
       values ('?', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22) returning *`,
      [tipo, fav.fornecedor_id, fav.cliente_id, fav.colaborador_id, texto(b.descricao, 'Descrição', { max: 200, obrigatorio: true }),
        texto(b.documento, 'Documento', { max: 60 }), emissao, competencia, p.vencimento, reais(p.valor), conta.id,
        await formaValida(q, b.forma), previsto, extra.origem || 'MANUAL', extra.origemId || null, chave, grupo,
        i + 1, parcelas.length, extra.recorrenciaId || null, textoLongo(b.observacoes, 'Observações', { max: 2000 }), user.id],
    )).rows[0];
    t.codigo = await codificar(q, 'fin_titulos', t.id, tipo === 'PAGAR' ? 'PAG' : 'REC');
    const partes = dividir(p.valor, rateio.map((r) => r.peso));
    for (const [j, r] of rateio.entries()) {
      await q.query('insert into fin_titulo_rateios (titulo_id, area_id, projeto_id, valor, dimensoes) values ($1, $2, $3, $4, $5)',
        [t.id, r.area_id, r.projeto_id, reais(partes[j]), JSON.stringify(r.dimensoes || {})]);
    }
    if (!previsto) {
      await lancarTitulo(q, user, t);
      await pedirAprovacaoPagamento(q, user, t);
    }
    criados.push(t);
  }
  // "Salvar como padrão": a próxima conta deste favorecido já vem com esta categoria.
  const pessoaId = fav.fornecedor_id || fav.cliente_id || fav.colaborador_id;
  if (bool(b.salvar_padrao) && pessoaId) {
    await q.query('update fin_pessoas set conta_padrao_id = $2, atualizado_em = now(), versao = versao + 1 where id = $1 and conta_padrao_id is distinct from $2', [pessoaId, conta.id]);
  }
  avisar('fin_teste', criados[0]?.id);
  return criados;
}

// "Já está pago" (pago: { conta_bancaria_id, data }): lança a conta e registra o pagamento ou o recebimento
// na mesma operação. Se o pagamento não puder ser feito (ex.: aguarda aprovação), nada é gravado.
rotasFin.post('/fin/titulos', mutacao(async (ctx, req) => {
  const criados = await criarTitulos(ctx, req.body);
  const pago = req.body.pago;
  if (pago) {
    if (criados.length > 1) throw erro(400, 'Conta parcelada não pode ser lançada como já paga: desmarque "Já está pago" e pague cada parcela quando vencer.');
    const [t] = criados;
    if (t.previsto) throw erro(400, 'Uma conta só prevista não pode estar paga: desmarque "Só previsto" ou "Já está pago".');
    await registrarBaixa(ctx, { sentido: t.tipo === 'PAGAR' ? 'PAGAMENTO' : 'RECEBIMENTO', conta_bancaria_id: pago.conta_bancaria_id,
      data: pago.data || t.vencimento, itens: [{ titulo_id: t.id, principal: t.valor }] });
  }
  return { status: 201, corpo: criados };
}));

async function tituloParaMexer(q, tituloId, versaoLida) {
  const t = (await q.query('select * from fin_titulos where id = $1 for update', [tituloId])).rows[0];
  if (!t) throw erro(404, 'Título não encontrado.');
  if (versaoLida != null && t.versao !== versao(versaoLida)) throw erro(409, 'Outra pessoa alterou este título. A tela foi atualizada.');
  if (t.cancelado_em) throw erro(400, `O ${t.codigo} está cancelado.`);
  return t;
}

// Previsto (recorrência) → em aberto: passa a valer e lança por competência.
rotasFin.post('/fin/titulos/:id/confirmar', mutacao(async ({ q, user, avisar }, req) => {
  const t = await tituloParaMexer(q, id(req.params.id), req.body.versao);
  if (!t.previsto) throw erro(400, `O ${t.codigo} já está confirmado.`);
  const novo = (await q.query('update fin_titulos set previsto = false, atualizado_em = now(), versao = versao + 1 where id = $1 returning *', [t.id])).rows[0];
  await lancarTitulo(q, user, novo);
  await pedirAprovacaoPagamento(q, user, novo);
  avisar('fin_teste', t.id);
  return { corpo: novo };
}));

// Cancelar: só sem baixa nem alocação. O lançamento por competência é estornado.
rotasFin.post('/fin/titulos/:id/cancelar', mutacao(async ({ q, user, avisar }, req) => {
  const t = await tituloParaMexer(q, id(req.params.id), req.body.versao);
  if (t.origem !== 'MANUAL' && t.origem !== 'RECORRENCIA' && !bool(req.body.forcar_origem)) {
    throw erro(400, `O ${t.codigo} veio de ${t.origem.toLowerCase()}: cancele pelo documento de origem.`);
  }
  if (await saldoTitulo(q, t.id) !== cent(t.valor)) throw erro(400, `O ${t.codigo} tem baixa: estorne as baixas antes de cancelar.`);
  const mot = motivo(req.body.motivo);
  const novo = (await q.query(`update fin_titulos set cancelado_em = now(), motivo_cancelamento = $2, atualizado_em = now(), versao = versao + 1
    where id = $1 returning *`, [t.id, mot])).rows[0];
  if (!t.previsto) await estornarLancamento(q, user, await chaveTitulo(q, t.id), { historico: `Cancelamento do ${t.codigo}: ${mot}` });
  avisar('fin_teste', t.id);
  return { corpo: novo };
}));

// Reclassificar: troca a categoria (conta do plano) do título. O lançamento por competência vigente é
// estornado e lançado de novo na conta nova, na mesma data (nada é apagado). A visão de caixa já
// segue a conta do título. Se a categoria nova exige projeto e o título não tem, informe o projeto.
rotasFin.post('/fin/titulos/:id/reclassificar', mutacao(async ({ q, user, avisar }, req) => {
  const t = await tituloParaMexer(q, id(req.params.id), req.body.versao);
  const conta = await contaAnalitica(q, id(req.body.conta_id, 'Categoria'), t.tipo === 'PAGAR' ? CONTAS_RESULTADO_PAGAR : CONTAS_RESULTADO_RECEBER);
  if (conta.id === t.conta_id) throw erro(400, `O ${t.codigo} já está em ${conta.nome}.`);
  const anterior = (await q.query('select nome from fin_contas where id = $1', [t.conta_id])).rows[0]?.nome || '';
  const rateios = (await q.query('select * from fin_titulo_rateios where titulo_id = $1 order by id', [t.id])).rows;
  const projetoId = await centroDoTipo(q, req.body.projeto_id, 'PROJETO', 'Projeto');
  if (projetoId && rateios.some((r) => !r.projeto_id)) {
    if (rateios.length > 1) throw erro(400, `O ${t.codigo} tem rateio: o projeto não pode ser trocado aqui.`);
    await q.query(`update fin_titulo_rateios set projeto_id = $2,
      area_id = coalesce(area_id, (select area_padrao_id from fin_centros where id = $2)) where titulo_id = $1`, [t.id, projetoId]);
  }
  exigirProjeto(conta, rateios.every((r) => r.projeto_id) || (projetoId && rateios.length === 1));
  const nota = texto(req.body.motivo, 'Motivo', { max: 300 });
  const novo = (await q.query('update fin_titulos set conta_id = $2, atualizado_em = now(), versao = versao + 1 where id = $1 returning *', [t.id, conta.id])).rows[0];
  if (!t.previsto) {
    const historico = `Reclassificação do ${t.codigo}: ${anterior} → ${conta.nome}${nota ? ` (${nota})` : ''}`;
    await estornarLancamento(q, user, await chaveTitulo(q, t.id), { data: String(t.competencia).slice(0, 10), historico });
    const n = (await q.query(`select count(*)::int as n from fin_lancamentos where origem = 'fin_titulos' and origem_id = $1
      and evento in ('TITULO_PAGAR', 'TITULO_RECEBER')`, [t.id])).rows[0].n;
    await lancarTitulo(q, user, novo, `titulo:${t.id}:r${n}`);
  }
  avisar('fin_teste', t.id);
  return { corpo: novo };
}));

// Renegociar: cancela o título (sem baixa) e cria o novo ligado a ele.
rotasFin.post('/fin/titulos/:id/renegociar', mutacao(async (ctx, req) => {
  const { q, user } = ctx;
  const t = await tituloParaMexer(q, id(req.params.id), req.body.versao);
  if (t.origem !== 'MANUAL' && t.origem !== 'RECORRENCIA') throw erro(400, `O ${t.codigo} veio de ${t.origem.toLowerCase()}: o valor só muda pelo documento de origem.`);
  if (await saldoTitulo(q, t.id) !== cent(t.valor)) throw erro(400, `O ${t.codigo} tem baixa: renegocie só o saldo, com um título novo, depois de estornar ou liquidar.`);
  const mot = motivo(req.body.motivo);
  await q.query('update fin_titulos set cancelado_em = now(), motivo_cancelamento = $2, atualizado_em = now(), versao = versao + 1 where id = $1', [t.id, `Renegociado: ${mot}`]);
  if (!t.previsto) await estornarLancamento(q, user, await chaveTitulo(q, t.id), { historico: `Renegociação do ${t.codigo}: ${mot}` });
  const rateio = (await q.query('select area_id, projeto_id, valor from fin_titulo_rateios where titulo_id = $1', [t.id])).rows;
  const novos = await criarTitulos(ctx, {
    tipo: t.tipo, fornecedor_id: t.fornecedor_id, cliente_id: t.cliente_id, colaborador_id: t.colaborador_id, descricao: t.descricao, documento: t.documento,
    conta_id: t.conta_id, forma: t.forma, observacoes: t.observacoes, emissao: hojeISO(), competencia: t.competencia, vencimento: t.vencimento, valor: t.valor,
    rateio: rateio.map((r) => ({ area_id: r.area_id, projeto_id: r.projeto_id, valor: r.valor })),
    ...req.body.novo,
  });
  for (const n of novos) await q.query('update fin_titulos set renegociado_de = $2 where id = $1', [n.id, t.id]);
  return { status: 201, corpo: novos };
}));

// ---------------- Baixas ----------------
// itens: [{ titulo_id, principal, juros, multa, desconto, tarifa }] ou adiantamento: [{ fornecedor_id|cliente_id|colaborador_id, principal }].
// Principal acima do saldo do título: a sobra vira adiantamento do mesmo favorecido.
// Baixa, movimento e lançamento nascem juntos.
rotasFin.get('/fin/baixas', async (_req, res) => {
  const db = await obterBanco();
  res.json((await db.query(`select b.*, cb.nome as conta_nome, u.nome as criado_por_nome,
      (select json_agg(json_build_object('id', bi.id, 'titulo_id', bi.titulo_id, 'titulo', t.codigo, 'descricao', t.descricao, 'principal', bi.principal,
          'juros', bi.juros, 'multa', bi.multa, 'desconto', bi.desconto, 'tarifa', bi.tarifa,
          'favorecido', coalesce(f.nome, cl.nome, us.nome, tf.nome, tc.nome, tu.nome)) order by bi.id)
         from fin_baixa_itens bi left join fin_titulos t on t.id = bi.titulo_id
         left join fin_pessoas f on f.id = bi.fornecedor_id left join fin_pessoas cl on cl.id = bi.cliente_id left join fin_pessoas us on us.id = bi.colaborador_id
         left join fin_pessoas tf on tf.id = t.fornecedor_id left join fin_pessoas tc on tc.id = t.cliente_id left join fin_pessoas tu on tu.id = t.colaborador_id
        where bi.baixa_id = b.id) as itens,
      (select coalesce(json_agg(distinct r.projeto_id), '[]'::json) from fin_baixa_itens bi
         join fin_titulo_rateios r on r.titulo_id = bi.titulo_id and r.projeto_id is not null
        where bi.baixa_id = b.id) as projetos
    from fin_baixas b join fin_contas_bancarias cb on cb.id = b.conta_bancaria_id left join usuarios u on u.id = b.criado_por
    order by b.data desc, b.id desc limit 1000`)).rows);
});

// Adiantamentos com saldo (crédito em aberto de fornecedor, cliente ou colaborador).
rotasFin.get('/fin/adiantamentos', async (_req, res) => {
  const db = await obterBanco();
  res.json((await db.query(`select * from (select bi.id, b.codigo, b.sentido, b.data, bi.principal, bi.fornecedor_id, bi.cliente_id, bi.colaborador_id,
      coalesce(f.nome, cl.nome, u.nome) as favorecido_nome,
      bi.principal - coalesce((select sum(a.valor) from fin_alocacoes a where a.baixa_item_id = bi.id and a.estornada_em is null), 0) as saldo
    from fin_baixa_itens bi join fin_baixas b on b.id = bi.baixa_id
    left join fin_pessoas f on f.id = bi.fornecedor_id left join fin_pessoas cl on cl.id = bi.cliente_id left join fin_pessoas u on u.id = bi.colaborador_id
    where bi.titulo_id is null and b.estornada_em is null) x where x.saldo > 0 order by x.data`)).rows);
});

export async function registrarBaixa({ q, user, avisar }, b) {
  const sentido = opcao(b.sentido, ['PAGAMENTO', 'RECEBIMENTO'], 'Sentido');
  const data = dataISO(b.data, 'Data');
  const conta = await buscarOu404(q, 'fin_contas_bancarias', id(b.conta_bancaria_id, 'Conta bancária'));
  if (!conta.ativo) throw erro(400, `${conta.nome} está desativada.`);
  if (!Array.isArray(b.itens) || !b.itens.length) throw erro(400, 'Escolha ao menos um título (ou informe o adiantamento).');
  const itens = [];
  for (const [i, x] of b.itens.entries()) {
    const n = `Item ${i + 1}`;
    const v = {
      principal: cent(decimal(x.principal, `${n}: valor`, { min: 0 })), juros: cent(decimal(x.juros ?? 0, `${n}: juros`)),
      multa: cent(decimal(x.multa ?? 0, `${n}: multa`)), desconto: cent(decimal(x.desconto ?? 0, `${n}: desconto`)), tarifa: cent(decimal(x.tarifa ?? 0, `${n}: tarifa`)),
    };
    const tituloId = idOpcional(x.titulo_id, 'Título');
    if (tituloId) {
      const t = (await q.query('select * from fin_titulos where id = $1 for update', [tituloId])).rows[0];
      if (!t) throw erro(404, `${n}: título não encontrado.`);
      if (t.cancelado_em) throw erro(400, `O ${t.codigo} está cancelado.`);
      if (t.previsto) throw erro(400, `O ${t.codigo} ainda é previsto: confirme antes de baixar.`);
      if ((t.tipo === 'PAGAR') !== (sentido === 'PAGAMENTO')) throw erro(400, `O ${t.codigo} não é ${sentido === 'PAGAMENTO' ? 'a pagar' : 'a receber'}.`);
      const aprov = await situacaoAprovacao(q, 'fin_titulos', t.id);
      if (aprov === 'PENDENTE') throw erro(409, `O ${t.codigo} está acima da alçada e aguarda aprovação: só pode ser pago depois de aprovado.`);
      if (aprov === 'RECUSADO') throw erro(409, `O pagamento do ${t.codigo} foi recusado pelo aprovador.`);
      const saldo = await saldoTitulo(q, t.id) - itens.filter((y) => y.titulo?.id === t.id).reduce((s, y) => s + y.principal, 0);
      if (saldo <= 0) throw erro(400, `O ${t.codigo} já está liquidado.`);
      if (v.principal > saldo) {
        itens.push({ ...v, principal: saldo, titulo: t });
        itens.push({ principal: v.principal - saldo, juros: 0, multa: 0, desconto: 0, tarifa: 0, fav: favorecido(t) });
      } else itens.push({ ...v, titulo: t });
    } else {
      const fav = { fornecedor_id: idOpcional(x.fornecedor_id, 'Fornecedor'), cliente_id: idOpcional(x.cliente_id, 'Cliente'), colaborador_id: idOpcional(x.colaborador_id, 'Colaborador') };
      if ([fav.fornecedor_id, fav.cliente_id, fav.colaborador_id].filter(Boolean).length !== 1) throw erro(400, `${n}: adiantamento precisa de um favorecido.`);
      if (sentido === 'RECEBIMENTO' && !fav.cliente_id) throw erro(400, `${n}: adiantamento recebido é de um cliente.`);
      if (sentido === 'PAGAMENTO' && fav.cliente_id) throw erro(400, `${n}: adiantamento pago é a fornecedor ou colaborador.`);
      if (!v.principal) throw erro(400, `${n}: informe o valor do adiantamento.`);
      await conferirPessoas(q, fav);
      itens.push({ ...v, fav });
    }
  }
  const pag = sentido === 'PAGAMENTO';
  // Valor no banco: pagamento = principal + juros + multa − desconto + tarifa; recebimento = … − tarifa.
  const banco = itens.reduce((s, x) => s + x.principal + x.juros + x.multa - x.desconto + (pag ? x.tarifa : -x.tarifa), 0);
  if (banco <= 0) throw erro(400, 'O valor que passa pelo banco precisa ser maior que zero.');
  const baixa = (await q.query(
    `insert into fin_baixas (codigo, sentido, data, conta_bancaria_id, valor, comprovante_id, observacao, criado_por)
     values ('?', $1, $2, $3, $4, $5, $6, $7) returning *`,
    [sentido, data, conta.id, reais(banco), idOpcional(b.comprovante_id, 'Comprovante'), textoLongo(b.observacao, 'Observação', { max: 1000 }), user.id],
  )).rows[0];
  baixa.codigo = await codificar(q, 'fin_baixas', baixa.id, pag ? 'BXP' : 'BXR');
  const [jurosPag, tarifa, descObtido, jurosRec, descConcedido, adiantForn, adiantCli] = await Promise.all(
    ['5.2.01', '5.2.02', '5.1.03', '5.1.02', '5.2.04', '1.3.01', '2.5.01'].map((c) => contaPorCodigo(q, c)),
  );
  const linhas = [];
  for (const x of itens) {
    const fav = x.titulo ? favorecido(x.titulo) : x.fav;
    await q.query(
      `insert into fin_baixa_itens (baixa_id, titulo_id, fornecedor_id, cliente_id, colaborador_id, principal, juros, multa, desconto, tarifa)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [baixa.id, x.titulo?.id || null, x.titulo ? null : fav.fornecedor_id, x.titulo ? null : fav.cliente_id, x.titulo ? null : fav.colaborador_id,
        reais(x.principal), reais(x.juros), reais(x.multa), reais(x.desconto), reais(x.tarifa)],
    );
    const contraPrincipal = x.titulo ? (await contaDoFavorecido(q, x.titulo)).id : (pag ? adiantForn.id : adiantCli.id);
    if (pag) {
      linhas.push({ conta_id: contraPrincipal, debito: x.principal, ...fav });
      linhas.push({ conta_id: jurosPag.id, debito: x.juros + x.multa });
      linhas.push({ conta_id: tarifa.id, debito: x.tarifa });
      linhas.push({ conta_id: descObtido.id, credito: x.desconto });
    } else {
      linhas.push({ conta_id: contraPrincipal, credito: x.principal, ...fav });
      linhas.push({ conta_id: jurosRec.id, credito: x.juros + x.multa });
      linhas.push({ conta_id: tarifa.id, debito: x.tarifa });
      linhas.push({ conta_id: descConcedido.id, debito: x.desconto });
    }
  }
  linhas.push({ conta_id: conta.conta_contabil_id, conta_bancaria_id: conta.id, ...(pag ? { credito: banco } : { debito: banco }) });
  await q.query(`insert into fin_movimentos (conta_bancaria_id, data, valor, tipo, descricao, baixa_id, criado_por) values ($1, $2, $3, 'BAIXA', $4, $5, $6)`,
    [conta.id, data, reais(pag ? -banco : banco), `${baixa.codigo} ${itens.map((x) => x.titulo?.codigo || 'adiantamento').join(', ')}`, baixa.id, user.id]);
  await lancar(q, user, { data, evento: pag ? 'BAIXA_PAGAMENTO' : 'BAIXA_RECEBIMENTO', origem: 'fin_baixas', origemId: baixa.id, chave: `baixa:${baixa.id}`, historico: baixa.codigo, linhas });
  avisar('fin_teste', baixa.id);
  return baixa;
}

rotasFin.post('/fin/baixas', mutacao(async (ctx, req) => ({ status: 201, corpo: await registrarBaixa(ctx, req.body) })));

// Estorno da baixa: movimento inverso, lançamento de estorno; o título reabre (status calculado).
rotasFin.post('/fin/baixas/:id/estornar', mutacao(async ({ q, user, avisar }, req) => {
  const b = (await q.query('select * from fin_baixas where id = $1 for update', [id(req.params.id)])).rows[0];
  if (!b) throw erro(404, 'Baixa não encontrada.');
  if (b.estornada_em) throw erro(400, `A ${b.codigo} já foi estornada.`);
  const usados = (await q.query(`select 1 from fin_alocacoes a join fin_baixa_itens bi on bi.id = a.baixa_item_id
    where bi.baixa_id = $1 and a.estornada_em is null limit 1`, [b.id])).rows[0];
  if (usados) throw erro(400, `O adiantamento da ${b.codigo} já foi usado num título: estorne a alocação antes.`);
  const mot = motivo(req.body.motivo);
  const data = dataISO(req.body.data || hojeISO(), 'Data do estorno');
  await q.query('update fin_baixas set estornada_em = now(), motivo_estorno = $2 where id = $1', [b.id, mot]);
  const mov = (await q.query("select * from fin_movimentos where baixa_id = $1 and tipo = 'BAIXA'", [b.id])).rows[0];
  await q.query(`insert into fin_movimentos (conta_bancaria_id, data, valor, tipo, descricao, baixa_id, estorno_de, criado_por) values ($1, $2, $3, 'ESTORNO', $4, $5, $6, $7)`,
    [b.conta_bancaria_id, data, reais(-cent(mov.valor)), `Estorno da ${b.codigo}: ${mot}`, b.id, mov.id, user.id]);
  await estornarLancamento(q, user, `baixa:${b.id}`, { data, historico: `Estorno da ${b.codigo}: ${mot}` });
  avisar('fin_teste', b.id);
  return { corpo: { ok: true } };
}));

// Alocar adiantamento num título do mesmo favorecido.
rotasFin.post('/fin/alocacoes', mutacao(async ({ q, user, avisar }, req) => {
  const bi = (await q.query(`select bi.*, b.sentido, b.estornada_em from fin_baixa_itens bi join fin_baixas b on b.id = bi.baixa_id where bi.id = $1 for update`,
    [id(req.body.adiantamento_id, 'Adiantamento')])).rows[0];
  if (!bi || bi.titulo_id || bi.estornada_em) throw erro(404, 'Adiantamento não encontrado.');
  const t = (await q.query('select * from fin_titulos where id = $1 for update', [id(req.body.titulo_id, 'Título')])).rows[0];
  if (!t || t.cancelado_em || t.previsto) throw erro(400, 'Escolha um título em aberto.');
  if ((t.tipo === 'PAGAR') !== (bi.sentido === 'PAGAMENTO')) throw erro(400, 'O adiantamento e o título são de lados diferentes.');
  if ((t.fornecedor_id || null) !== (bi.fornecedor_id || null) || (t.cliente_id || null) !== (bi.cliente_id || null) || (t.colaborador_id || null) !== (bi.colaborador_id || null)) {
    throw erro(400, 'O adiantamento é de outro favorecido.');
  }
  const disponivel = await saldoAdiantamento(q, bi.id);
  const saldo = await saldoTitulo(q, t.id);
  const valor = req.body.valor ? cent(decimal(req.body.valor, 'Valor', { min: 0.01 })) : Math.min(disponivel, saldo);
  if (valor > disponivel) throw erro(400, `O adiantamento tem só ${reais(disponivel)} disponível.`);
  if (valor > saldo) throw erro(400, `O ${t.codigo} tem só ${reais(saldo)} em aberto.`);
  const data = dataISO(req.body.data || hojeISO(), 'Data');
  const a = (await q.query('insert into fin_alocacoes (baixa_item_id, titulo_id, valor, data, criado_por) values ($1, $2, $3, $4, $5) returning *',
    [bi.id, t.id, reais(valor), data, user.id])).rows[0];
  const contraTitulo = await contaDoFavorecido(q, t);
  const contaAdiant = await contaPorCodigo(q, t.tipo === 'PAGAR' ? '1.3.01' : '2.5.01');
  await lancar(q, user, {
    data, evento: 'ALOCACAO', origem: 'fin_alocacoes', origemId: a.id, chave: `alocacao:${a.id}`, historico: `Adiantamento usado no ${t.codigo}`,
    linhas: t.tipo === 'PAGAR'
      ? [{ conta_id: contraTitulo.id, debito: valor, ...favorecido(t) }, { conta_id: contaAdiant.id, credito: valor, ...favorecido(t) }]
      : [{ conta_id: contaAdiant.id, debito: valor, ...favorecido(t) }, { conta_id: contraTitulo.id, credito: valor, ...favorecido(t) }],
  });
  avisar('fin_teste', t.id);
  return { status: 201, corpo: a };
}));

rotasFin.post('/fin/alocacoes/:id/estornar', mutacao(async ({ q, user, avisar }, req) => {
  const a = (await q.query('select * from fin_alocacoes where id = $1 for update', [id(req.params.id)])).rows[0];
  if (!a || a.estornada_em) throw erro(404, 'Alocação não encontrada.');
  const mot = motivo(req.body.motivo);
  await q.query('update fin_alocacoes set estornada_em = now() where id = $1', [a.id]);
  await estornarLancamento(q, user, `alocacao:${a.id}`, { historico: `Estorno de alocação: ${mot}` });
  avisar('fin_teste', a.titulo_id);
  return { corpo: { ok: true } };
}));

// ---------------- Movimentos avulsos e transferências ----------------
rotasFin.get('/fin/movimentos', async (req, res) => {
  const db = await obterBanco();
  const conta = id(req.query.conta_bancaria_id, 'Conta bancária');
  res.json((await db.query(`select m.*, k.codigo as conta_codigo, k.nome as conta_nome, b.codigo as baixa_codigo,
      sum(m.valor) over (order by m.data, m.id) as saldo,
      exists (select 1 from fin_movimentos e where e.estorno_de = m.id) as estornado
    from fin_movimentos m left join fin_contas k on k.id = m.conta_id left join fin_baixas b on b.id = m.baixa_id
    where m.conta_bancaria_id = $1 order by m.data, m.id`, [conta])).rows);
});

// Tarifa, rendimento, IOF…: entrada (D banco / C conta) ou saída (D conta / C banco).
rotasFin.post('/fin/movimentos', mutacao(async ({ q, user, avisar }, req) => {
  const b = req.body;
  const banco = await buscarOu404(q, 'fin_contas_bancarias', id(b.conta_bancaria_id, 'Conta bancária'));
  const entrada = opcao(b.sentido, ['ENTRADA', 'SAIDA'], 'Sentido') === 'ENTRADA';
  const conta = await contaAnalitica(q, id(b.conta_id, 'Conta'));
  const v = cent(decimal(b.valor, 'Valor', { min: 0.01 }));
  const data = dataISO(b.data, 'Data');
  const area = await centroDoTipo(q, b.area_id, 'AREA', 'Área');
  const projeto = await centroDoTipo(q, b.projeto_id, 'PROJETO', 'Projeto');
  const descricao = texto(b.descricao, 'Descrição', { max: 200, obrigatorio: true });
  const m = (await q.query(`insert into fin_movimentos (conta_bancaria_id, data, valor, tipo, descricao, conta_id, area_id, projeto_id, criado_por)
    values ($1, $2, $3, 'AVULSO', $4, $5, $6, $7, $8) returning *`, [banco.id, data, reais(entrada ? v : -v), descricao, conta.id, area, projeto, user.id])).rows[0];
  const lb = { conta_id: banco.conta_contabil_id, conta_bancaria_id: banco.id };
  const lc = { conta_id: conta.id, area_id: area, projeto_id: projeto };
  await lancar(q, user, {
    data, evento: 'AVULSO', origem: 'fin_movimentos', origemId: m.id, chave: `movimento:${m.id}`, historico: descricao,
    linhas: entrada ? [{ ...lb, debito: v }, { ...lc, credito: v }] : [{ ...lc, debito: v }, { ...lb, credito: v }],
  });
  avisar('fin_teste', m.id);
  return { status: 201, corpo: m };
}));

rotasFin.post('/fin/movimentos/:id/estornar', mutacao(async ({ q, user, avisar }, req) => {
  const m = (await q.query('select * from fin_movimentos where id = $1 for update', [id(req.params.id)])).rows[0];
  if (!m) throw erro(404, 'Movimento não encontrado.');
  if (m.tipo !== 'AVULSO') throw erro(400, 'Só movimento avulso é estornado aqui. Baixa: estorne a baixa; transferência: estorne a transferência.');
  if ((await q.query('select 1 from fin_movimentos where estorno_de = $1', [m.id])).rows[0]) throw erro(400, 'Este movimento já foi estornado.');
  const mot = motivo(req.body.motivo);
  const data = dataISO(req.body.data || hojeISO(), 'Data do estorno');
  await q.query(`insert into fin_movimentos (conta_bancaria_id, data, valor, tipo, descricao, conta_id, estorno_de, criado_por) values ($1, $2, $3, 'ESTORNO', $4, $5, $6, $7)`,
    [m.conta_bancaria_id, data, reais(-cent(m.valor)), `Estorno: ${m.descricao} (${mot})`, m.conta_id, m.id, user.id]);
  await estornarLancamento(q, user, `movimento:${m.id}`, { data, historico: `Estorno: ${m.descricao} (${mot})` });
  avisar('fin_teste', m.id);
  return { corpo: { ok: true } };
}));

// Transferência entre contas próprias: não é receita nem despesa.
rotasFin.post('/fin/transferencias', mutacao(async ({ q, user, avisar }, req) => {
  const b = req.body;
  const origem = await buscarOu404(q, 'fin_contas_bancarias', id(b.origem_id, 'Conta de origem'));
  const destino = await buscarOu404(q, 'fin_contas_bancarias', id(b.destino_id, 'Conta de destino'));
  if (origem.id === destino.id) throw erro(400, 'Escolha contas diferentes.');
  const v = cent(decimal(b.valor, 'Valor', { min: 0.01 }));
  const data = dataISO(b.data, 'Data');
  const descricao = texto(b.descricao, 'Descrição', { max: 200 }) || `Transferência ${origem.nome} → ${destino.nome}`;
  const t = (await q.query('insert into fin_transferencias (origem_id, destino_id, data, valor, descricao, criado_por) values ($1, $2, $3, $4, $5, $6) returning *',
    [origem.id, destino.id, data, reais(v), descricao, user.id])).rows[0];
  await q.query(`insert into fin_movimentos (conta_bancaria_id, data, valor, tipo, descricao, transferencia_id, criado_por) values
    ($1, $3, $4, 'TRANSFERENCIA', $6, $5, $7), ($2, $3, $8, 'TRANSFERENCIA', $6, $5, $7)`,
  [origem.id, destino.id, data, reais(-v), t.id, descricao, user.id, reais(v)]);
  await lancar(q, user, {
    data, evento: 'TRANSFERENCIA', origem: 'fin_transferencias', origemId: t.id, chave: `transferencia:${t.id}`, historico: descricao,
    linhas: [{ conta_id: destino.conta_contabil_id, conta_bancaria_id: destino.id, debito: v }, { conta_id: origem.conta_contabil_id, conta_bancaria_id: origem.id, credito: v }],
  });
  avisar('fin_teste', t.id);
  return { status: 201, corpo: t };
}));

rotasFin.post('/fin/transferencias/:id/estornar', mutacao(async ({ q, user, avisar }, req) => {
  const t = (await q.query('select * from fin_transferencias where id = $1 for update', [id(req.params.id)])).rows[0];
  if (!t || t.estornada_em) throw erro(404, 'Transferência não encontrada ou já estornada.');
  const mot = motivo(req.body.motivo);
  const data = dataISO(req.body.data || hojeISO(), 'Data do estorno');
  await q.query('update fin_transferencias set estornada_em = now() where id = $1', [t.id]);
  for (const m of (await q.query("select * from fin_movimentos where transferencia_id = $1 and tipo = 'TRANSFERENCIA'", [t.id])).rows) {
    await q.query(`insert into fin_movimentos (conta_bancaria_id, data, valor, tipo, descricao, transferencia_id, estorno_de, criado_por) values ($1, $2, $3, 'ESTORNO', $4, $5, $6, $7)`,
      [m.conta_bancaria_id, data, reais(-cent(m.valor)), `Estorno: ${t.descricao} (${mot})`, t.id, m.id, user.id]);
  }
  await estornarLancamento(q, user, `transferencia:${t.id}`, { data, historico: `Estorno: ${t.descricao} (${mot})` });
  avisar('fin_teste', t.id);
  return { corpo: { ok: true } };
}));

// ---------------- Recorrências ----------------
rotasFin.get('/fin/recorrencias', async (_req, res) => {
  const db = await obterBanco();
  res.json((await db.query(`select r.*, coalesce(f.nome, c.nome, '') as favorecido_nome, k.codigo as conta_codigo, k.nome as conta_nome, k.ativo as conta_ativa,
      (select max(t.vencimento) from fin_titulos t where t.recorrencia_id = r.id) as ultima
    from fin_recorrencias r join fin_contas k on k.id = r.conta_id left join fin_pessoas f on f.id = r.fornecedor_id left join fin_pessoas c on c.id = r.cliente_id
    order by r.ativo desc, r.descricao`)).rows);
});

rotasFin.post('/fin/recorrencias', mutacao(async ({ q, user, avisar }, req) => {
  const b = req.body;
  const tipo = opcao(b.tipo, ['PAGAR', 'RECEBER'], 'Tipo');
  const fav = await lerFavorecido(q, b, tipo);
  if (fav.colaborador_id) throw erro(400, 'Recorrência é de fornecedor ou cliente.');
  const conta = await contaAnalitica(q, id(b.conta_id, 'Conta'), tipo === 'PAGAR' ? CONTAS_RESULTADO_PAGAR : CONTAS_RESULTADO_RECEBER);
  exigirProjeto(conta, b.projeto_id);
  const r = (await q.query(
    `insert into fin_recorrencias (tipo, descricao, fornecedor_id, cliente_id, valor, conta_id, area_id, projeto_id, forma, meses, dia, inicio, fim, criado_por)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) returning *`,
    [tipo, texto(b.descricao, 'Descrição', { max: 200, obrigatorio: true }), fav.fornecedor_id, fav.cliente_id, reais(cent(decimal(b.valor, 'Valor', { min: 0.01 }))),
      conta.id, await centroDoTipo(q, b.area_id, 'AREA', 'Área'), await centroDoTipo(q, b.projeto_id, 'PROJETO', 'Projeto'),
      opcao(b.forma || '', FORMAS, 'Forma'), Number(b.meses || 1), Number(b.dia), dataISO(b.inicio, 'Início'), dataISO(b.fim, 'Fim', { obrigatorio: false }), user.id],
  )).rows[0];
  avisar('fin_teste', r.id);
  return { status: 201, corpo: r };
}));

rotasFin.put('/fin/recorrencias/:id', mutacao(async ({ q, avisar }, req) => {
  const r = await buscarOu404(q, 'fin_recorrencias', id(req.params.id));
  if (r.versao !== versao(req.body.versao)) throw erro(409, 'Outra pessoa alterou esta recorrência. A tela foi atualizada.');
  // Categoria e projeto podem ser trocados (ex.: a conta antiga saiu do plano); valem para os próximos títulos.
  const conta = req.body.conta_id ? await contaAnalitica(q, id(req.body.conta_id, 'Categoria'), r.tipo === 'PAGAR' ? CONTAS_RESULTADO_PAGAR : CONTAS_RESULTADO_RECEBER)
    : (await q.query('select * from fin_contas where id = $1', [r.conta_id])).rows[0];
  const projetoId = req.body.projeto_id === undefined ? r.projeto_id : await centroDoTipo(q, req.body.projeto_id, 'PROJETO', 'Projeto');
  if (req.body.conta_id || req.body.projeto_id !== undefined) exigirProjeto(conta, projetoId);
  const novo = (await q.query(`update fin_recorrencias set valor = $2, fim = $3, ativo = $4, conta_id = $5, projeto_id = $6, atualizado_em = now(), versao = versao + 1 where id = $1 returning *`,
    [r.id, reais(cent(decimal(req.body.valor ?? r.valor, 'Valor', { min: 0.01 }))), req.body.fim === undefined ? r.fim : dataISO(req.body.fim, 'Fim', { obrigatorio: false }),
      req.body.ativo === undefined ? r.ativo : bool(req.body.ativo), conta.id, projetoId])).rows[0];
  avisar('fin_teste', r.id);
  return { corpo: novo };
}));

// Gera os títulos previstos das recorrências até a data (idempotente: chave rec:{id}:{vencimento}).
export async function gerarRecorrencias(ctx, ate) {
  const { q } = ctx;
  const criados = [];
  criados.pendentes = [];
  for (const r of (await q.query(`select r.*, k.ativo as conta_ativa, k.tipo as conta_tipo from fin_recorrencias r
      join fin_contas k on k.id = r.conta_id where r.ativo order by r.id`)).rows) {
    // Categoria fora do plano ou sem o projeto obrigatório: não gera, e avisa para ajustar a recorrência.
    if (!r.conta_ativa || (TIPOS_COM_PROJETO.includes(r.conta_tipo) && !r.projeto_id)) { criados.pendentes.push(r.descricao); continue; }
    const inicio = String(r.inicio).slice(0, 10);
    const fim = r.fim ? String(r.fim).slice(0, 10) : null;
    for (let n = 0, d = somarMeses(inicio, 0, r.dia); d <= ate && (!fim || d <= fim) && n < 240; n++, d = somarMeses(inicio, n * r.meses, r.dia)) {
      if (d < inicio) continue;
      const chave = `rec:${r.id}:${d}`;
      if ((await q.query('select 1 from fin_titulos where chave = $1', [chave])).rows[0]) continue;
      const [t] = await criarTitulos(ctx, {
        tipo: r.tipo, fornecedor_id: r.fornecedor_id, cliente_id: r.cliente_id, descricao: r.descricao, emissao: d, competencia: d, vencimento: d,
        valor: r.valor, conta_id: r.conta_id, area_id: r.area_id, projeto_id: r.projeto_id, forma: r.forma, previsto: true,
      }, { origem: r.tipo === 'RECEBER' ? 'CONTRATO' : 'RECORRENCIA', origemId: r.id, chave, recorrenciaId: r.id });
      criados.push(t);
    }
  }
  return criados;
}

rotasFin.post('/fin/recorrencias/gerar', mutacao(async (ctx, req) => {
  const criados = await gerarRecorrencias(ctx, dataISO(req.body.ate, 'Gerar até'));
  return { corpo: { criados: criados.length, titulos: criados.map((t) => t.codigo), pendentes: criados.pendentes } };
}));

// ---------------- Razão, balancete e resumo ----------------
rotasFin.get('/fin/razao', async (req, res) => {
  const db = await obterBanco();
  const valores = [dataISO(req.query.de || '1900-01-01', 'De'), dataISO(req.query.ate || '2999-12-31', 'Até')];
  let filtro = '';
  if (req.query.conta_id) { valores.push(id(req.query.conta_id, 'Conta')); filtro = `and l.conta_id = $${valores.length}`; }
  res.json((await db.query(`select l.*, h.data, h.evento, h.historico, h.chave, h.estorno_de, k.codigo, k.nome as conta_nome,
      a.nome as area_nome, p.nome as projeto_nome
    from fin_lancamento_linhas l join fin_lancamentos h on h.id = l.lancamento_id join fin_contas k on k.id = l.conta_id
    left join fin_centros a on a.id = l.area_id left join fin_centros p on p.id = l.projeto_id
    where h.data between $1 and $2 ${filtro} order by h.data, h.id, l.id limit 5000`, valores)).rows);
});

// Balancete: saldo de cada conta até a data (analíticas) somado nos grupos.
rotasFin.get('/fin/balancete', async (req, res) => {
  const db = await obterBanco();
  const de = dataISO(req.query.de || '1900-01-01', 'De');
  const ate = dataISO(req.query.ate || hojeISO(), 'Até');
  const contas = (await db.query(`select k.id, k.codigo, k.nome, k.tipo, k.natureza, k.analitica, k.pai_id, k.linha_dre,
      coalesce(sum(l.debito) filter (where h.data between $1 and $2), 0) as debito,
      coalesce(sum(l.credito) filter (where h.data between $1 and $2), 0) as credito
    from fin_contas k left join fin_lancamento_linhas l on l.conta_id = k.id left join fin_lancamentos h on h.id = l.lancamento_id
    group by k.id order by string_to_array(k.codigo, '.')::text[]`, [de, ate])).rows.map((k) => ({ ...k, d: cent(k.debito), c: cent(k.credito) }));
  const porId = new Map(contas.map((k) => [k.id, k]));
  for (const k of contas.filter((x) => x.analitica)) {
    for (let p = porId.get(k.pai_id); p; p = porId.get(p.pai_id)) { p.d += k.d; p.c += k.c; }
  }
  const total = contas.filter((k) => k.analitica).reduce((s, k) => ({ d: s.d + k.d, c: s.c + k.c }), { d: 0, c: 0 });
  res.json({
    de, ate, fecha: total.d === total.c, total_debito: reais(total.d), total_credito: reais(total.c),
    contas: contas.filter((k) => k.d || k.c).map((k) => ({ id: k.id, codigo: k.codigo, nome: k.nome, tipo: k.tipo, analitica: k.analitica, linha_dre: k.linha_dre,
      debito: reais(k.d), credito: reais(k.c), saldo: reais(k.natureza === 'D' ? k.d - k.c : k.c - k.d) })),
  });
});

// Resumo: saldos por conta, a pagar e a receber em aberto (para o painel e os testes).
rotasFin.get('/fin/resumo', async (_req, res) => {
  const db = await obterBanco();
  const contas = (await db.query(`select b.id, b.nome, ${SALDO_BANCARIA('b')} as saldo from fin_contas_bancarias b where b.ativo order by b.nome`)).rows;
  const abertos = (await db.query(`select tipo, coalesce(sum(saldo), 0) as aberto, count(*) filter (where status = 'VENCIDO')::int as vencidos from (
      select t.tipo, t.valor - ${LIQUIDADO_SQL('t')} as saldo, ${STATUS_SQL('t')} as status from fin_titulos t where t.cancelado_em is null and not t.previsto) x
    where saldo > 0 group by tipo`)).rows;
  const de = (tipo) => abertos.find((a) => a.tipo === tipo) || { aberto: '0.00', vencidos: 0 };
  res.json({
    contas, caixa: reais(contas.reduce((s, c) => s + cent(c.saldo), 0)),
    a_pagar: reais(cent(de('PAGAR').aberto)), a_receber: reais(cent(de('RECEBER').aberto)),
    vencidos_pagar: de('PAGAR').vencidos, vencidos_receber: de('RECEBER').vencidos,
  });
});
