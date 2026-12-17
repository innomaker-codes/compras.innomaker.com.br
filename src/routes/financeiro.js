// Módulo Financeiro: pagamentos de compras, reembolsos e vouchers por projeto.
// Pagamento só com comprovante. Quem pediu ou vai receber um reembolso não o aprova nem o paga.
import { Router } from 'express';
import { exigir, pode } from '../lib/auth.js';
import { gravaFinanceiro, perfilDoUsuario } from '../lib/fin-base.js';
import { mutacao, atualizarComVersao, buscarOu404 } from '../lib/mutacao.js';
import { obterBanco } from '../db/index.js';
import {
  texto, textoLongo, id, idOpcional, motivo, versao, opcao, decimal, dataISO, erro, hojeISO,
} from '../lib/http.js';
import { proximo, pad } from '../lib/codigos.js';
import { idsComArea, enfileirarEmail } from '../lib/avisos.js';
import {
  centroOu404, registrarDecisao, conferirCategoria, APROVADOR_REEMBOLSO_SQL, aprovadorReembolso, podeAprovarPor, comSubstitutos,
} from '../lib/regras.js';
import { vouchersDosProjetos } from '../lib/voucher.js';
import { valorEmpresaSql } from '../lib/despesas.js';
import { bancoDoPagamento, linhaDreValida, classificar, LINHAS_DRE_SQL, CONTA_PROJETO, finReal } from '../lib/fin-real.js';

export const rotasFinanceiro = Router();

// Data de despesa: não pode ser no futuro.
function dataNaoFutura(valor, campo) {
  const d = dataISO(valor, campo);
  if (d > hojeISO()) throw erro(400, `${campo}: a data não pode ser no futuro.`);
  return d;
}

const fmt = (v) => `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const FORMAS = ['PIX', 'BOLETO', 'CARTAO', 'TRANSFERENCIA', 'DINHEIRO'];

// Para o formulário de pagamento: os bancos (com as formas que cada um aceita) e as linhas da DRE.
// Quem paga escolhe o banco, a forma e a linha da DRE (projeto vem marcado com Custos de projetos).
rotasFinanceiro.get('/financeiro/contas-pagamento', exigir('financeiro'), async (_req, res) => {
  const db = await obterBanco();
  const ligado = Boolean(await finReal(db));
  const contas = (await db.query('select id, nome, formas from fin_contas_bancarias where ativo order by nome')).rows;
  const linhas = (await db.query(`select k.id, k.codigo, k.nome from fin_contas k where ${LINHAS_DRE_SQL} order by string_to_array(k.codigo, '.')::int[]`)).rows;
  const projeto = (await db.query('select id from fin_contas where codigo = $1', [CONTA_PROJETO])).rows[0]?.id || null;
  res.json({ ligado, exige_banco: contas.length > 0, exige_linha: ligado, contas, linhas_dre: linhas, linha_projeto_id: projeto });
});

// Linha da DRE do pagamento: obrigatória com o Financeiro ligado; vazia antes disso.
async function linhaDoPagamento(q, valor, rotulo) {
  const contaId = idOpcional(valor, rotulo);
  if (!contaId) {
    if (await finReal(q)) throw erro(400, `${rotulo}: escolha a linha da DRE.`);
    return null;
  }
  return (await linhaDreValida(q, contaId, rotulo)).id;
}

async function documentoLivre(q, docId, userId, tipos, rotulo) {
  const d = (await q.query('select * from documentos where id = $1', [docId])).rows[0];
  if (!d || d.enviado_por !== userId || d.entidade) throw erro(400, `${rotulo}: anexo inválido ou já usado. Envie o arquivo de novo.`);
  if (tipos && !tipos.includes(d.tipo)) throw erro(400, `${rotulo}: tipo de documento incorreto.`);
  return d;
}

// ---------------- Pagamentos de compras ----------------
// A pagar: o limite alto garante que nenhuma compra em aberto fique de fora da lista (as pagas são histórico).
rotasFinanceiro.get('/financeiro/compras', exigir('financeiro'), async (req, res) => {
  const db = await obterBanco();
  const pagas = req.query.aba === 'pagas';
  const r = await db.query(`
    select co.*, i.nome, i.categoria, i.centro_id, p.codigo as pedido_codigo, p.id as pedido_id, c.codigo as centro_codigo, c.nome as centro_nome, c.tipo as centro_tipo,
           (select fc.conta_id from fin_classificacoes fc where fc.origem = 'compra' and fc.origem_id = co.id) as linha_dre_id,
           coalesce(f.nome, co.fornecedor_nome) as fornecedor, f.documento as fornecedor_documento,
           (select coalesce(sum(valor), 0) from pagamentos pg where pg.compra_id = co.id and not pg.anulado) as pago,
           ${valorEmpresaSql('co')} as total,
           case when co.quem_paga = 'EMPRESA' then (select coalesce(sum(valor), 0) from devolucoes_fornecedor d where d.compra_id = co.id) else 0 end as devolvido,
           (select json_agg(json_build_object('id', d.id, 'nome', d.nome, 'tipo', d.tipo)) from documentos d
             where d.entidade = 'compra' and d.entidade_id = co.id and d.ativo) as documentos,
           (select json_agg(json_build_object('numero', nf.numero, 'chave', nf.chave, 'emitente', nf.nome_emitente, 'valor', nf.valor,
                    'emissao', nf.emissao, 'divergencias', nf.divergencias) order by nf.id desc)
              from notas_fiscais nf where nf.compra_id = co.id) as notas,
           co.quantidade - co.quantidade_cancelada as qtd_esperada,
           (select coalesce(sum(re.quantidade), 0) from recebimentos re where re.compra_id = co.id) as qtd_recebida,
           (select json_build_object('tipos', sd.tipos, 'em', sd.solicitado_em, 'observacao', sd.observacao, 'por', us.nome)
              from solicitacoes_documento sd left join usuarios us on us.id = sd.solicitado_por
             where sd.compra_id = co.id and sd.atendido_em is null order by sd.id desc limit 1) as docs_pedidos,
           (select json_agg(json_build_object('id', pg.id, 'valor', pg.valor, 'data', pg.data, 'forma', pg.forma, 'anulado', pg.anulado,
                    'comprovante_id', pg.comprovante_id, 'legado_id', pg.legado_id, 'versao', pg.versao) order by pg.id)
              from pagamentos pg where pg.compra_id = co.id) as pagamentos
      from compras co join pedido_itens i on i.id = co.item_id join pedidos p on p.id = i.pedido_id
      join centros_custo c on c.id = i.centro_id left join fornecedores f on f.id = co.fornecedor_id
     where ${valorEmpresaSql('co')} > 0 and co.situacao <> 'CANCELADO' and ${pagas ? '(co.pago_em is not null or co.pago_legado)' : '(co.pago_em is null and not co.pago_legado)'}
     order by ${pagas ? 'co.pago_em desc nulls last, co.data_compra desc nulls last, co.id desc' : 'co.vencimento nulls last, co.data_compra nulls first, co.id'} limit ${pagas ? 500 : 5000}`);
  res.json(r.rows);
});

rotasFinanceiro.post('/compras/:id/pagamentos', gravaFinanceiro(), mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const co = await buscarOu404(q, 'compras', id(req.params.id));
  if (co.situacao === 'CANCELADO') throw erro(400, 'Compra cancelada.');
  // Parte da Empresa: a compra toda (menos despesas pagas por funcionário) ou, se o produto foi pago
  // por funcionário, só as despesas à parte (frete etc.) que a Empresa paga.
  const empresa = Number((await q.query(`select ${valorEmpresaSql('co')} as v from compras co where co.id = $1`, [co.id])).rows[0].v);
  if (!(empresa > 0)) throw erro(400, 'Compra paga por funcionário: o pagamento é feito pelo reembolso.');
  const soDespesas = co.quem_paga !== 'EMPRESA';
  if (co.pago_em || co.pago_legado) throw erro(409, 'Esta compra já está paga.');
  // Mudança de quantidade acima do aprovado esperando o Gerente ou o Diretor: paga-se depois da decisão.
  if (co.alteracao_quantidade) {
    throw erro(400, 'Suprimentos mudou a quantidade desta compra e a mudança espera aprovação do Gerente ou do Diretor. Registre o pagamento depois da decisão.');
  }
  if (Number(co.valor_aprovado) > 0 && Number(co.valor_total) > Number(co.valor_aprovado) + 0.009) {
    throw erro(409, 'Compra acima do valor aprovado: Suprimentos deve regularizar o valor e obter nova aprovação antes do pagamento.');
  }
  const forma = opcao(req.body.forma || (FORMAS.includes(co.forma_pagamento) ? co.forma_pagamento : 'PIX'), FORMAS, 'Forma de pagamento');
  const valor = decimal(req.body.valor, 'Valor pago', { min: 0.01 });
  const data = dataISO(req.body.data || hojeISO(), 'Data do pagamento');
  const comprovante = await documentoLivre(q, id(req.body.comprovante_id, 'Comprovante'), user.id, ['COMPROVANTE'], 'Comprovante');
  const docs = (await q.query(`select tipo from documentos where entidade = 'compra' and entidade_id = $1 and ativo`, [co.id])).rows.map((d) => d.tipo);
  const exigeNfe = (await q.query(`select valor from configuracoes where chave = 'exigir_nfe_para_pagar'`)).rows[0]?.valor;
  // A nota e a conferência são do produto; pagando só o frete de uma compra paga por funcionário, não se aplicam.
  if (exigeNfe && !soDespesas && !docs.includes('NFE')) throw erro(400, 'Anexe a nota fiscal (NFe) à compra antes de registrar o pagamento.');
  if (forma === 'BOLETO' && !docs.includes('BOLETO')) throw erro(400, 'Pagamento por boleto exige o documento de cobrança (boleto) anexado à compra.');
  // Conferência antes de pagar (pedido × recebimento × nota), quando a configuração está ligada.
  const exigeConferencia = (await q.query(`select valor from configuracoes where chave = 'exigir_conferencia_para_pagar'`)).rows[0]?.valor;
  if (exigeConferencia && !soDespesas) {
    const nf = (await q.query('select divergencias from notas_fiscais where compra_id = $1 order by id desc limit 1', [co.id])).rows[0];
    if (!nf) throw erro(400, 'Conferência ligada: anexe o XML da nota fiscal à compra antes de pagar.');
    if (nf.divergencias.length) throw erro(400, `Conferência ligada: a nota não bate com a compra (${nf.divergencias.join('; ')}).`);
    if (co.situacao !== 'ENTREGUE') throw erro(400, 'Conferência ligada: a compra só é paga depois de entregue (chegada e inspeção registradas).');
  }
  const devido = (await q.query(
    `select ${valorEmpresaSql('co')}
            - case when co.quem_paga = 'EMPRESA' then coalesce((select sum(valor) from devolucoes_fornecedor where compra_id = co.id), 0) else 0 end
            - coalesce((select sum(valor) from pagamentos where compra_id = co.id and not anulado), 0) as devido
       from compras co where co.id = $1`, [co.id],
  )).rows[0].devido;
  if (valor > Number(devido) + 0.009) throw erro(400, `O valor passa do devido (${fmt(devido)}).`);
  // Quem paga escolhe o banco (que precisa aceitar a forma) e a linha da DRE da compra.
  const banco = await bancoDoPagamento(q, idOpcional(req.body.conta_bancaria_id, 'Banco'), forma);
  const linha = await linhaDoPagamento(q, req.body.linha_dre_id, 'Linha da DRE');
  if (linha) await classificar(q, user, 'compra', co.id, linha);
  const pg = (await q.query(
    `insert into pagamentos (compra_id, valor, data, forma, comprovante_id, registrado_por, conta_bancaria_id) values ($1, $2, $3, $4, $5, $6, $7) returning *`,
    [co.id, valor, data, forma, comprovante.id, user.id, banco],
  )).rows[0];
  await q.query(`update documentos set entidade = 'pagamento', entidade_id = $2 where id = $1`, [comprovante.id, pg.id]);
  const quitado = valor >= Number(devido) - 0.009;
  if (quitado) await q.query('update compras set pago_em = $2, atualizado_em = now(), versao = versao + 1 where id = $1', [co.id, data]);
  const it = await buscarOu404(q, 'pedido_itens', co.item_id);
  const pedido = await buscarOu404(q, 'pedidos', it.pedido_id);
  await auditar('compra', co.id, quitado ? 'Pagamento registrado (quitada)' : 'Pagamento parcial registrado', null,
    { rotulo: `${pedido.codigo} ${it.nome}`, valor, data, forma });
  await notificar(await idsComArea(q, 'suprimentos'), { titulo: `${pedido.codigo}: pagamento registrado`, texto: `${it.nome}, ${fmt(valor)}.`, link: 'acompanhamento', email: false });
  avisar('compra', co.id);
  avisar('pagamento', pg.id);
  return { status: 201, corpo: pg };
}));

// ---------------- Pedido de nota fiscal e boleto a Suprimentos ----------------
// Sem a nota ou o boleto o Financeiro não paga. Ele pede a Suprimentos (de uma ou várias compras); o pedido
// fica aberto até os documentos estarem anexados à compra, e então quem pediu é avisado.
const NOME_DOC = { NFE: 'nota fiscal', BOLETO: 'boleto' };
const nomesDocs = (tipos) => tipos.map((t) => NOME_DOC[t]).join(' e ');
rotasFinanceiro.post('/compras/solicitar-documentos', gravaFinanceiro(), mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const ids = [...new Set((Array.isArray(req.body.compra_ids) ? req.body.compra_ids : []).map((x) => id(x, 'Compra')))];
  if (!ids.length) throw erro(400, 'Marque ao menos uma compra.');
  if (ids.length > 200) throw erro(400, 'Compras demais de uma vez (máximo 200).');
  const tipos = [...new Set((Array.isArray(req.body.tipos) ? req.body.tipos : [req.body.tipos]).filter(Boolean)
    .map((t) => opcao(t, ['NFE', 'BOLETO'], 'Documento')))];
  if (!tipos.length) throw erro(400, 'Escolha o que pedir: nota fiscal, boleto ou os dois.');
  const obs = textoLongo(req.body.observacao, 'Observação', { max: 500 });
  const compras = (await q.query(
    `select co.id, co.situacao, co.criado_por, i.nome, p.codigo as pedido_codigo
       from compras co join pedido_itens i on i.id = co.item_id join pedidos p on p.id = i.pedido_id where co.id = any($1::int[])`, [ids],
  )).rows;
  if (compras.length !== ids.length) throw erro(404, 'Compra não encontrada. Atualize a página.');
  const pedidas = [];
  for (const co of compras) {
    if (co.situacao === 'CANCELADO') throw erro(400, `${co.pedido_codigo} ${co.nome}: a compra foi cancelada.`);
    const tem = (await q.query(`select distinct tipo from documentos where entidade = 'compra' and entidade_id = $1 and ativo`, [co.id])).rows.map((d) => d.tipo);
    const falta = tipos.filter((t) => !tem.includes(t));
    if (!falta.length) continue; // já tem o que foi pedido
    // Um pedido aberto por compra: pedir de novo junta os documentos e renova a data.
    const aberto = (await q.query('select id, tipos from solicitacoes_documento where compra_id = $1 and atendido_em is null order by id desc limit 1', [co.id])).rows[0];
    if (aberto) {
      await q.query('update solicitacoes_documento set tipos = $2, observacao = $3, solicitado_por = $4, solicitado_em = now() where id = $1',
        [aberto.id, [...new Set([...aberto.tipos, ...falta])], obs, user.id]);
    } else {
      await q.query('insert into solicitacoes_documento (compra_id, tipos, observacao, solicitado_por) values ($1, $2, $3, $4)', [co.id, falta, obs, user.id]);
    }
    await auditar('compra', co.id, 'Documentos pedidos a Suprimentos', null, { rotulo: `${co.pedido_codigo} ${co.nome}`, documentos: nomesDocs(falta) }, obs);
    pedidas.push({ co, falta });
    avisar('compra', co.id);
  }
  if (!pedidas.length) throw erro(400, 'As compras marcadas já têm esses documentos anexados.');
  await notificar([...await idsComArea(q, 'suprimentos'), ...pedidas.map((x) => x.co.criado_por)], {
    titulo: pedidas.length === 1 ? `${pedidas[0].co.pedido_codigo}: o Financeiro pediu ${nomesDocs(pedidas[0].falta)}` : `O Financeiro pediu ${nomesDocs(tipos)} de ${pedidas.length} compras`,
    texto: [
      ...pedidas.slice(0, 10).map((x) => `${x.co.pedido_codigo} ${x.co.nome}: ${nomesDocs(x.falta)}`),
      pedidas.length > 10 ? `… e mais ${pedidas.length - 10}.` : '',
      obs ? `Observação: ${obs}` : '',
      'Anexe em Acompanhamento › Anexar NFe ou boleto. Sem esses documentos o pagamento fica parado.',
    ].filter(Boolean).join('\n'),
    link: 'acompanhamento',
  });
  return { corpo: { pedidas: pedidas.length, ja_tinham: compras.length - pedidas.length } };
}));

rotasFinanceiro.post('/pagamentos/:id/anular', gravaFinanceiro(), mutacao(async ({ q, auditar, avisar }, req) => {
  const pg = await buscarOu404(q, 'pagamentos', id(req.params.id));
  if (pg.anulado) throw erro(400, 'Pagamento já anulado.');
  const m = motivo(req.body.motivo);
  const novo = await atualizarComVersao(q, 'pagamentos', pg.id, versao(req.body.versao), { anulado: true, motivo_anulacao: m });
  if (pg.compra_id) {
    await q.query('update compras set pago_em = null, pago_legado = false, atualizado_em = now(), versao = versao + 1 where id = $1', [pg.compra_id]);
    await auditar('compra', pg.compra_id, 'Pagamento anulado', { rotulo: `Compra ${pg.compra_id}`, valor: Number(pg.valor) }, { anulado: true }, m);
    avisar('compra', pg.compra_id);
  } else {
    const r = await buscarOu404(q, 'reembolsos', pg.reembolso_id);
    // Reembolso cancelado com estorno a receber: o pagamento anulado sai do valor a devolver.
    if (r.estado === 'CANCELADO' && r.estorno_pendente) {
      const resta = Math.round((Number(r.estorno_valor) - Number(pg.valor)) * 100) / 100;
      await q.query('update reembolsos set estorno_valor = $2, estorno_pendente = $3, atualizado_em = now(), versao = versao + 1 where id = $1',
        [r.id, Math.max(resta, 0), resta > 0.009]);
    }
    if (r.estado === 'PAGO') await q.query(`update reembolsos set estado = 'APROVADO', atualizado_em = now(), versao = versao + 1 where id = $1`, [r.id]);
    await auditar('reembolso', r.id, 'Pagamento anulado', { rotulo: r.codigo, valor: Number(pg.valor), estado: r.estado }, { anulado: true, estado: r.estado === 'PAGO' ? 'APROVADO' : r.estado }, m);
    avisar('reembolso', r.id);
  }
  avisar('pagamento', pg.id);
  return { corpo: novo };
}));

// ---------------- Reembolsos ----------------
export const SELECT_REEMBOLSOS = `
  select r.*, c.codigo as centro_codigo, c.nome as centro_nome, c.tipo as centro_tipo, c.gerente_id, c.diretor_id,
         s.nome as solicitante_nome, f.nome as favorecido_nome,
         ${APROVADOR_REEMBOLSO_SQL} as aprovador_id,
         (select u.nome from usuarios u where u.id = ${APROVADOR_REEMBOLSO_SQL}) as aprovador_nome,
         (select coalesce(sum(valor), 0) from reembolso_despesas d where d.reembolso_id = r.id) as total,
         (select coalesce(sum(valor), 0) from devolucoes_fornecedor d where d.compra_id = r.compra_id and not r.despesa_extra) as devolvido,
         (select coalesce(sum(valor), 0) from pagamentos pg where pg.reembolso_id = r.id and not pg.anulado) as pago
    from reembolsos r join centros_custo c on c.id = r.centro_id
    join usuarios s on s.id = r.solicitante_id join usuarios f on f.id = r.favorecido_id`;

// Quem pode pedir: Gerente ou Diretor de projeto ativo (para o próprio centro) e o ADM.
async function centrosParaReembolso(q, user) {
  const r = await q.query(
    `select id, codigo, nome, tipo from centros_custo where ativo
       and ($1 or ((gerente_id = $2 or diretor_id = $2) and exists (
             select 1 from centros_custo p where p.tipo = 'PROJETO' and p.ativo and (p.gerente_id = $2 or p.diretor_id = $2))))
     order by tipo desc, codigo nulls last, nome`, [user.adm, user.id],
  );
  return r.rows;
}

rotasFinanceiro.get('/reembolsos/opcoes', async (req, res) => {
  const db = await obterBanco();
  res.json({ centros: await centrosParaReembolso(db, req.user) });
});

rotasFinanceiro.get('/reembolsos', async (req, res) => {
  const db = await obterBanco();
  const aba = req.query.aba || 'meus';
  const fin = pode(req.user, 'financeiro');
  const filtros = {
    meus: `(r.solicitante_id = $1 or r.favorecido_id = $1)`,
    a_aprovar: `r.estado = 'AGUARDANDO_APROVACAO'`,
    a_pagar: `r.estado = 'APROVADO'`,
    correcao: `r.estado = 'CORRECAO'`,
    pagos: `r.estado = 'PAGO'`,
    encerrados: `r.estado in ('RECUSADO', 'CANCELADO')`,
    // Reembolsos já pagos cuja compra foi cancelada: quem recebeu precisa devolver o valor.
    estornos: 'r.estorno_pendente',
    todos: 'true',
    // Consulta: o Financeiro vê todos; os demais, os seus e os dos centros de que cuidam (Gerente,
    // Diretor ou o substituto deles).
    consulta: fin ? 'true' : '(r.solicitante_id = $1 or r.favorecido_id = $1 or $1 in (c.gerente_id, c.diretor_id) or c.id = any($2::int[]))',
  };
  if (!filtros[aba]) throw erro(400, 'Aba inválida.');
  if (!['meus', 'consulta'].includes(aba) && !fin) throw erro(403, 'Você não tem permissão para ver todos os reembolsos.');
  const params = aba === 'meus' ? [req.user.id] : aba === 'consulta' && !fin ? [req.user.id, req.user.cuida || []] : [];
  const r = await db.query(`${SELECT_REEMBOLSOS} where ${filtros[aba]} order by r.id desc limit 2000`, params);
  res.json(r.rows);
});

// ---------------- Formulário de reembolso (igual ao da Central de Suprimentos) ----------------
// PIX aparece mascarado (***0706); completo só para o Financeiro, o ADM e a própria pessoa.
export const mascararPix = (pix) => {
  const s = String(pix || '').trim();
  if (!s) return '';
  return s.length <= 4 ? '***' : `***${s.slice(-4)}`;
};
export const textoBanco = (b, completo = false) => (b && (b.banco || b.pix)
  ? `${b.banco || 'Banco não informado'} | PIX ${b.pix ? (completo ? b.pix : mascararPix(b.pix)) : 'não informado'}`
  : '');

async function departamentos(q) {
  const v = (await q.query(`select valor from configuracoes where chave = 'departamentos'`)).rows[0]?.valor;
  return Array.isArray(v) && v.length ? v : ['Administrativo', 'Diretoria', 'Engenharia', 'Marketing', 'Operações', 'Suprimentos'];
}

rotasFinanceiro.get('/reembolsos/formulario', async (req, res) => {
  const db = await obterBanco();
  const u = req.user;
  const [centros, pessoas, autorizados, categorias, deps] = await Promise.all([
    centrosParaReembolso(db, u),
    db.query(`select u.id, u.nome, b.banco, b.pix from usuarios u left join dados_bancarios b on b.usuario_id = u.id
               where u.ativo and not u.excluido order by u.nome`),
    // Quem pode pedir: Gerente ou Diretor de algum projeto ativo (com os papéis de cada um) e o ADM.
    db.query(`select u.id, u.nome, u.email,
                     string_agg(case when c.gerente_id = u.id then (case when c.tipo = 'AREA' then 'Gestor' else 'Gerente' end) else 'Diretor' end
                       || ' de ' || c.nome, '; ' order by c.tipo desc, c.nome) as papeis
                from usuarios u join centros_custo c on c.ativo and u.id in (c.gerente_id, c.diretor_id)
               where u.ativo and not u.excluido and exists (select 1 from centros_custo p where p.tipo = 'PROJETO' and p.ativo and u.id in (p.gerente_id, p.diretor_id))
               group by u.id order by u.nome`),
    db.query(`select valor from listas where tipo = 'CATEGORIA' and ativo order by ordem, valor`),
    departamentos(db),
  ]);
  const meu = pessoas.rows.find((p) => p.id === u.id);
  res.json({
    pode: centros.length > 0,
    eu: { id: u.id, nome: u.nome, email: u.email },
    meu_banco: meu && (meu.banco || meu.pix) ? { banco: meu.banco, pix: meu.pix, texto: textoBanco(meu) } : null,
    departamentos: deps,
    centros: centros.map((c) => ({ id: c.id, nome: c.nome, tipo: c.tipo })),
    categorias: categorias.rows.map((c) => c.valor),
    funcionarios: pessoas.rows.map((p) => ({ id: p.id, nome: p.nome, banco: textoBanco(p) })),
    autorizados: autorizados.rows,
    hoje: hojeISO(),
  });
});

// Um envio com várias despesas, para uma ou várias pessoas e um ou vários centros de custo.
// Cada favorecido + centro de custo vira um reembolso (aprovado pelo Gerente daquele centro);
// todos ficam ligados pelo mesmo lote. Um comprovante pode valer para várias despesas (PDF único).
rotasFinanceiro.post('/reembolsos/lote', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const permitidos = await centrosParaReembolso(q, user);
  if (!permitidos.length) {
    throw erro(403, 'Reembolsos são pedidos pelo Gerente ou Diretor de um projeto ativo, ou pelo ADM. Se você teve uma despesa, peça a um deles para solicitar escolhendo seu nome em Funcionários.');
  }
  const deps = await departamentos(q);
  // Departamento é opcional (o formulário não pede mais); se vier, precisa ser um da lista.
  const departamento = texto(req.body.departamento, 'Departamento', { max: 60 });
  if (departamento && !deps.includes(departamento)) throw erro(400, 'Selecione o departamento da lista.');
  const lista = req.body.despesas;
  if (!Array.isArray(lista) || !lista.length) throw erro(400, 'Inclua ao menos uma despesa.');
  if (lista.length > 100) throw erro(400, 'Despesas demais num envio só.');
  const observacoes = textoLongo(req.body.observacoes, 'Observações', { max: 1000 });
  const hoje = hojeISO();
  const pessoas = new Map();
  const docs = new Map();
  const grupos = new Map();
  for (const [n, d] of lista.entries()) {
    const rot = `Despesa ${n + 1}`;
    const favorecidoId = id(d.favorecido_id, `${rot}: favorecido`);
    if (!pessoas.has(favorecidoId)) {
      const p = (await q.query('select id, nome, ativo, excluido from usuarios where id = $1', [favorecidoId])).rows[0];
      if (!p?.ativo || p.excluido) throw erro(400, `${rot}: favorecido não encontrado ou desativado.`);
      pessoas.set(favorecidoId, p);
    }
    const centroId = id(d.centro_id, `${rot}: centro de custo`);
    const centro = permitidos.find((c) => c.id === centroId);
    if (!centro) throw erro(403, `${rot}: você não pode pedir reembolso para este centro de custo.`);
    const categoria = texto(d.categoria, `${rot}: categoria`, { max: 60, obrigatorio: true });
    await conferirCategoria(q, categoria);
    const data = dataISO(d.data, `${rot}: data`);
    if (data > hoje) throw erro(400, `${rot}: a data não pode ser futura.`);
    const docId = id(d.documento_id, `${rot}: comprovante`);
    if (!docs.has(docId)) docs.set(docId, await documentoLivre(q, docId, user.id, null, `${rot}: comprovante`));
    const chave = `${favorecidoId}|${centroId}`;
    if (!grupos.has(chave)) grupos.set(chave, { favorecidoId, centro, despesas: [] });
    grupos.get(chave).despesas.push({
      data, categoria, documento_id: docId,
      descricao: texto(d.descricao, `${rot}: descrição`, { max: 300, obrigatorio: true }),
      valor: decimal(d.valor, `${rot}: valor`, { min: 0.01 }),
    });
  }
  const lote = `RBL-${pad(await proximo(q, 'ree_lote'), 4)}`;
  const vinculados = new Set();
  const criados = [];
  for (const g of grupos.values()) {
    const codigo = `REE-${pad(await proximo(q, 'ree'), 4)}`;
    const r = (await q.query(
      `insert into reembolsos (codigo, centro_id, solicitante_id, favorecido_id, estado, observacoes, departamento, lote)
       values ($1, $2, $3, $4, 'AGUARDANDO_APROVACAO', $5, $6, $7) returning *`,
      [codigo, g.centro.id, user.id, g.favorecidoId, observacoes, departamento, lote],
    )).rows[0];
    for (const d of g.despesas) {
      const desp = (await q.query(
        'insert into reembolso_despesas (reembolso_id, data, descricao, categoria, valor, documento_id) values ($1, $2, $3, $4, $5, $6) returning id',
        [r.id, d.data, d.descricao, d.categoria, d.valor, d.documento_id],
      )).rows[0];
      // O arquivo fica ligado à primeira despesa que o usa; as outras apontam para o mesmo arquivo.
      if (!vinculados.has(d.documento_id)) {
        await q.query(`update documentos set entidade = 'despesa', entidade_id = $2 where id = $1`, [d.documento_id, desp.id]);
        vinculados.add(d.documento_id);
      }
    }
    const total = Math.round(g.despesas.reduce((s, d) => s + d.valor, 0) * 100) / 100;
    const fav = pessoas.get(g.favorecidoId);
    await registrarDecisao(q, { entidade: 'reembolso', entidadeId: r.id, etapa: 'ENVIO', resultado: 'ENVIADO', usuarioId: user.id });
    await auditar('reembolso', r.id, 'Reembolso pedido', null, { rotulo: codigo, total, despesas: g.despesas.length, favorecido: fav.nome, departamento, lote });
    await notificar(await quemAprovaReembolso(q, r), { titulo: `${codigo}: reembolso aguarda sua aprovação`, texto: `${fav.nome}, ${g.centro.nome}: ${fmt(total)}.`, link: 'aprovacoes?tipo=reembolsos' });
    await notificar([g.favorecidoId], { titulo: `${codigo}: reembolso aguarda aprovação`, texto: `${g.centro.nome}: ${fmt(total)}.`, link: `meus-reembolsos?id=${r.id}` });
    avisar('reembolso', r.id);
    criados.push({ id: r.id, codigo, favorecido: fav.nome, centro: g.centro.nome, total, despesas: g.despesas.length });
  }
  const total = Math.round(criados.reduce((s, c) => s + c.total, 0) * 100) / 100;
  // Confirmação por e-mail para quem pediu.
  await enfileirarEmail(q, user.email, `[Innomaker] Reembolso enviado: ${fmt(total)}`,
    `Olá, ${user.nome.split(' ')[0]}.\n\nSua solicitação de reembolso (${lote}) foi enviada para aprovação.\n\n${criados
      .map((c) => `${c.codigo}: ${c.favorecido}, ${c.centro}, ${c.despesas} despesa(s), ${fmt(c.total)}`).join('\n')}\n\nTotal: ${fmt(total)}.\n\nEste aviso foi enviado pelo Sistema Integrado Innomaker.`);
  return { status: 201, corpo: { lote, reembolsos: criados, total } };
}));

rotasFinanceiro.get('/reembolsos/:id', async (req, res) => {
  const db = await obterBanco();
  const r = (await db.query(`${SELECT_REEMBOLSOS} where r.id = $1`, [id(req.params.id)])).rows[0];
  if (!r) throw erro(404, 'Reembolso não encontrado.');
  // Gerente e Diretor do centro (e os substitutos deles hoje) também abrem: são eles que aprovam.
  const cuida = async (titular) => Boolean(titular) && (await podeAprovarPor(db, titular, req.user.id));
  if (!pode(req.user, 'financeiro') && ![r.solicitante_id, r.favorecido_id].includes(req.user.id)
      && !(await cuida(r.gerente_id)) && !(await cuida(r.diretor_id))) {
    throw erro(403, 'Você não tem acesso a este reembolso.');
  }
  const conflito = [r.solicitante_id, r.favorecido_id].includes(req.user.id);
  r.pode_aprovar = r.estado === 'AGUARDANDO_APROVACAO' && !conflito && (r.aprovador_id
    ? await cuida(r.aprovador_id)
    : pode(req.user, 'financeiro') && await perfilDoUsuario(req.user) !== 'CONSULTA');
  const banco = (await db.query('select banco, pix from dados_bancarios where usuario_id = $1', [r.favorecido_id])).rows[0];
  r.banco_favorecido = textoBanco(banco, pode(req.user, 'financeiro') || r.favorecido_id === req.user.id);
  r.despesas = (await db.query(
    `select d.*, doc.nome as documento_nome,
            (select fc.conta_id from fin_classificacoes fc where fc.origem = 'despesa' and fc.origem_id = d.id) as linha_dre_id
       from reembolso_despesas d left join documentos doc on doc.id = d.documento_id
      where d.reembolso_id = $1 order by d.data, d.id`, [r.id],
  )).rows;
  // Reembolso de compra: quem paga o reembolso vê tudo o que foi anexado à compra (comprovantes, notas, boletos).
  r.documentos_compra = r.compra_id ? (await db.query(
    `select id, nome, tipo from documentos where entidade = 'compra' and entidade_id = $1 and ativo order by tipo, id`, [r.compra_id],
  )).rows : [];
  r.pagamentos = (await db.query('select * from pagamentos where reembolso_id = $1 order by id', [r.id])).rows;
  // O comprovante mostra os dados bancários (pix, conta) de quem recebeu: só o Financeiro e o favorecido veem.
  // Quem pediu o reembolso para outra pessoa sabe que foi pago, mas não abre o comprovante.
  if (!pode(req.user, 'financeiro') && r.favorecido_id !== req.user.id) {
    r.pagamentos = r.pagamentos.map(({ comprovante_id: _c, ...p }) => p);
  }
  r.decisoes = (await db.query(
    `select d.*, u.nome as usuario_nome from decisoes d left join usuarios u on u.id = d.usuario_id
      where d.entidade = 'reembolso' and d.entidade_id = $1 order by d.id`, [r.id],
  )).rows;
  res.json(r);
});

rotasFinanceiro.post('/reembolsos', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const centroId = id(req.body.centro_id, 'Centro de custo');
  const permitidos = await centrosParaReembolso(q, user);
  if (!permitidos.some((c) => c.id === centroId)) {
    throw erro(403, 'Reembolsos são pedidos pelo Gerente ou Diretor de um projeto ativo, para um centro de custo em que aprovam, ou pelo ADM.');
  }
  const favorecidoId = idOpcional(req.body.favorecido_id, 'Favorecido') || user.id;
  const fav = (await q.query('select ativo from usuarios where id = $1', [favorecidoId])).rows[0];
  if (!fav?.ativo) throw erro(400, 'Favorecido não encontrado ou desativado.');
  const despesas = req.body.despesas;
  if (!Array.isArray(despesas) || !despesas.length) throw erro(400, 'Inclua ao menos uma despesa.');
  if (despesas.length > 50) throw erro(400, 'Despesas demais num reembolso só.');
  const lidas = [];
  for (const [n, d] of despesas.entries()) {
    const categoria = texto(d.categoria, `Categoria da despesa ${n + 1}`, { max: 60, obrigatorio: true });
    await conferirCategoria(q, categoria);
    const docId = id(d.documento_id, `Comprovante da despesa ${n + 1}`);
    await documentoLivre(q, docId, user.id, null, `Comprovante da despesa ${n + 1}`);
    lidas.push({
      data: dataNaoFutura(d.data, `Data da despesa ${n + 1}`),
      descricao: texto(d.descricao, `Descrição da despesa ${n + 1}`, { max: 200, obrigatorio: true }),
      categoria,
      valor: decimal(d.valor, `Valor da despesa ${n + 1}`, { min: 0.01 }),
      documento_id: docId,
    });
  }
  const codigo = `REE-${pad(await proximo(q, 'ree'), 4)}`;
  const r = (await q.query(
    `insert into reembolsos (codigo, centro_id, solicitante_id, favorecido_id, estado, observacoes)
     values ($1, $2, $3, $4, 'AGUARDANDO_APROVACAO', $5) returning *`,
    [codigo, centroId, user.id, favorecidoId, textoLongo(req.body.observacoes, 'Observações', { max: 1000 })],
  )).rows[0];
  for (const d of lidas) {
    const desp = (await q.query(
      'insert into reembolso_despesas (reembolso_id, data, descricao, categoria, valor, documento_id) values ($1, $2, $3, $4, $5, $6) returning id',
      [r.id, d.data, d.descricao, d.categoria, d.valor, d.documento_id],
    )).rows[0];
    await q.query(`update documentos set entidade = 'despesa', entidade_id = $2 where id = $1`, [d.documento_id, desp.id]);
  }
  const total = lidas.reduce((s, d) => s + d.valor, 0);
  await registrarDecisao(q, { entidade: 'reembolso', entidadeId: r.id, etapa: 'ENVIO', resultado: 'ENVIADO', usuarioId: user.id });
  await auditar('reembolso', r.id, 'Reembolso pedido', null, { rotulo: codigo, total, despesas: lidas.length });
  await notificar(await quemAprovaReembolso(q, r), { titulo: `${codigo}: reembolso aguarda sua aprovação`, texto: fmt(total), link: 'aprovacoes?tipo=reembolsos' });
  await notificar([favorecidoId], { titulo: `${codigo}: reembolso aguarda aprovação`, texto: fmt(total), link: `meus-reembolsos?id=${r.id}` });
  avisar('reembolso', r.id);
  return { status: 201, corpo: r };
}));

function conferirSemConflito(user, r, acao) {
  if ([r.solicitante_id, r.favorecido_id].includes(user.id)) {
    throw erro(403, `Quem pediu ou vai receber um reembolso não pode ${acao}.`);
  }
}

// Quem recebe o aviso de reembolso aguardando aprovação: o aprovador ou, sem ele, o Financeiro.
export async function quemAprovaReembolso(q, r) {
  const ap = aprovadorReembolso(await centroOu404(q, r.centro_id), r);
  return ap.id ? (await comSubstitutos(q, [ap.id])).filter((i) => ![r.solicitante_id, r.favorecido_id].includes(i)) : idsComArea(q, 'financeiro');
}

rotasFinanceiro.post('/reembolsos/:id/decisao', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const r = await buscarOu404(q, 'reembolsos', id(req.params.id));
  conferirSemConflito(user, r, 'aprová-lo');
  if (r.estado !== 'AGUARDANDO_APROVACAO') throw erro(409, 'Este reembolso não está aguardando aprovação.');
  const centro = await centroOu404(q, r.centro_id);
  const ap = aprovadorReembolso(centro, r);
  // Sem Gerente nem Diretor livres, aprova o Financeiro (o perfil Só leitura só olha).
  if (ap.id ? !(await podeAprovarPor(q, ap.id, user.id)) : !(pode(user, 'financeiro') && await perfilDoUsuario(user, q) !== 'CONSULTA')) {
    throw erro(403, ap.id
      ? `Este reembolso é aprovado pelo ${ap.etapa === 'GERENTE' ? 'Gerente' : 'Diretor'} de ${centro.nome}.`
      : 'Este centro de custo não tem Gerente nem Diretor que possa aprovar; quem aprova é o Financeiro.');
  }
  const resultado = opcao(req.body.resultado, ['APROVADO', 'RECUSADO'], 'Decisão');
  const m = resultado === 'RECUSADO' ? motivo(req.body.motivo) : texto(req.body.motivo, 'Comentário', { max: 500 });
  const novo = await atualizarComVersao(q, 'reembolsos', r.id, versao(req.body.versao), { estado: resultado });
  await registrarDecisao(q, { entidade: 'reembolso', entidadeId: r.id, etapa: ap.etapa, resultado, motivo: m, usuarioId: user.id });
  await auditar('reembolso', r.id, resultado === 'APROVADO' ? 'Reembolso aprovado' : 'Reembolso recusado', { estado: r.estado, rotulo: r.codigo }, { estado: resultado }, m);
  await notificar([r.solicitante_id, r.favorecido_id], {
    titulo: `${r.codigo}: reembolso ${resultado === 'APROVADO' ? 'aprovado' : 'recusado'}`, texto: m ? `Motivo: ${m}` : '', link: `meus-reembolsos?id=${r.id}`,
  });
  // Aprovado: o Financeiro passa a ter o pagamento a fazer.
  if (resultado === 'APROVADO') {
    await notificar(await idsComArea(q, 'financeiro'), { titulo: `${r.codigo}: reembolso aprovado, a pagar`, texto: '', link: `reembolsos?id=${r.id}`, email: false });
  }
  avisar('reembolso', r.id);
  return { corpo: novo };
}));

rotasFinanceiro.post('/reembolsos/:id/pagamentos', gravaFinanceiro(), mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const r = await buscarOu404(q, 'reembolsos', id(req.params.id));
  // Por enquanto o ADM registra o pagamento de reembolso dele mesmo (a aprovação continua com outra pessoa).
  if (!user.adm) conferirSemConflito(user, r, 'registrar o pagamento dele');
  if (r.estado !== 'APROVADO') throw erro(409, 'Só reembolsos aprovados podem ser pagos.');
  if (r.versao !== versao(req.body.versao)) throw erro(409, 'Outra pessoa alterou este reembolso. A tela foi atualizada.');
  const comprovante = await documentoLivre(q, id(req.body.comprovante_id, 'Comprovante'), user.id, ['COMPROVANTE'], 'Comprovante');
  // Devolução do fornecedor reduz o valor devido.
  const devido = (await q.query(
    `select (select coalesce(sum(valor), 0) from reembolso_despesas where reembolso_id = $1)
          - coalesce((select sum(valor) from devolucoes_fornecedor where compra_id = $2 and not $3), 0)
          - (select coalesce(sum(valor), 0) from pagamentos where reembolso_id = $1 and not anulado) as devido`, [r.id, r.compra_id, r.despesa_extra],
  )).rows[0].devido;
  const valor = decimal(req.body.valor ?? devido, 'Valor pago', { min: 0.01 });
  if (valor > Number(devido) + 0.009) throw erro(400, `O valor passa do devido (${fmt(devido)}).`);
  const forma = opcao(req.body.forma || 'PIX', FORMAS, 'Forma');
  const banco = await bancoDoPagamento(q, idOpcional(req.body.conta_bancaria_id, 'Banco'), forma);
  // Linha da DRE de cada despesa, escolhida por quem paga.
  const linhas = req.body.linhas && typeof req.body.linhas === 'object' ? req.body.linhas : {};
  const despesas = (await q.query('select id, descricao from reembolso_despesas where reembolso_id = $1 order by id', [r.id])).rows;
  for (const d of despesas) {
    const linha = await linhaDoPagamento(q, linhas[d.id], `Linha da DRE de "${d.descricao}"`);
    if (linha) await classificar(q, user, 'despesa', d.id, linha);
  }
  const pg = (await q.query(
    `insert into pagamentos (reembolso_id, valor, data, forma, comprovante_id, registrado_por, conta_bancaria_id) values ($1, $2, $3, $4, $5, $6, $7) returning *`,
    [r.id, valor, dataISO(req.body.data || hojeISO(), 'Data'), forma, comprovante.id, user.id, banco],
  )).rows[0];
  await q.query(`update documentos set entidade = 'pagamento', entidade_id = $2 where id = $1`, [comprovante.id, pg.id]);
  const quitado = valor >= Number(devido) - 0.009;
  if (quitado) await q.query(`update reembolsos set estado = 'PAGO', atualizado_em = now(), versao = versao + 1 where id = $1`, [r.id]);
  else await q.query('update reembolsos set atualizado_em = now(), versao = versao + 1 where id = $1', [r.id]);
  await registrarDecisao(q, { entidade: 'reembolso', entidadeId: r.id, etapa: 'PAGAMENTO', resultado: quitado ? 'PAGO' : 'PAGO_PARCIAL', usuarioId: user.id });
  await auditar('reembolso', r.id, quitado ? 'Reembolso pago' : 'Pagamento parcial do reembolso', { estado: r.estado, rotulo: r.codigo }, { estado: quitado ? 'PAGO' : r.estado, valor });
  // Comprovante segue junto com o aviso (o anexo fica no sistema, o e-mail traz o link).
  await notificar([r.solicitante_id, r.favorecido_id], { titulo: `${r.codigo}: pagamento de ${fmt(valor)} registrado`, texto: 'O comprovante está no reembolso, no sistema.', link: `meus-reembolsos?id=${r.id}` });
  avisar('reembolso', r.id);
  return { status: 201, corpo: pg };
}));

// ---------------- Correção pedida pelo Financeiro ----------------
// O Financeiro devolve o reembolso para quem pediu acertar (comprovante errado ou ilegível,
// solicitação duplicada, valor diferente da nota fiscal…). Só antes de qualquer pagamento.
export const MOTIVOS_CORRECAO = {
  COMPROVANTE: 'Comprovante errado ou ilegível',
  DUPLICADA: 'Solicitação duplicada',
  VALOR: 'Valor diferente da nota fiscal',
  OUTRO: 'Outro',
};
rotasFinanceiro.post('/reembolsos/:id/correcao', gravaFinanceiro(), mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const r = await buscarOu404(q, 'reembolsos', id(req.params.id));
  conferirSemConflito(user, r, 'pedir correção nele');
  if (r.compra_id) throw erro(400, 'Reembolso de compra é acertado na própria compra, em Acompanhamento.');
  if (!['AGUARDANDO_APROVACAO', 'APROVADO'].includes(r.estado)) throw erro(409, 'Só dá para pedir correção de reembolso aguardando aprovação ou a pagar.');
  const pagos = (await q.query('select count(*)::int as n from pagamentos where reembolso_id = $1 and not anulado', [r.id])).rows[0].n;
  if (pagos) throw erro(400, 'Este reembolso já tem pagamento registrado. Anule o pagamento antes de pedir correção.');
  const tipo = opcao(req.body.tipo, Object.keys(MOTIVOS_CORRECAO), 'O que precisa corrigir');
  const detalhe = motivo(req.body.motivo);
  const m = `${MOTIVOS_CORRECAO[tipo]}: ${detalhe}`;
  const novo = await atualizarComVersao(q, 'reembolsos', r.id, versao(req.body.versao), { estado: 'CORRECAO' });
  await registrarDecisao(q, { entidade: 'reembolso', entidadeId: r.id, etapa: 'FINANCEIRO', resultado: 'CORRECAO', motivo: m, destino: tipo, usuarioId: user.id });
  await auditar('reembolso', r.id, 'Correção pedida pelo Financeiro', { estado: r.estado, rotulo: r.codigo }, { estado: 'CORRECAO' }, m);
  const dica = tipo === 'DUPLICADA' ? ' Se for mesmo repetido, cancele este reembolso.' : ' Corrija e reenvie: ele volta para aprovação.';
  await notificar([r.solicitante_id, r.favorecido_id], {
    titulo: `${r.codigo}: o Financeiro pediu correção do reembolso`, texto: `${m}.${dica}`, link: `meus-reembolsos?id=${r.id}`,
  });
  avisar('reembolso', r.id);
  return { corpo: novo };
}));

// Quem pediu corrige as despesas (data, descrição, categoria, valor e comprovante), pode tirar ou
// incluir despesas, e reenvia. O reembolso volta para a aprovação (o valor pode ter mudado).
rotasFinanceiro.post('/reembolsos/:id/corrigir', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const r = await buscarOu404(q, 'reembolsos', id(req.params.id));
  if (r.solicitante_id !== user.id && !user.adm) throw erro(403, 'Só quem pediu o reembolso pode corrigi-lo.');
  if (r.estado !== 'CORRECAO') throw erro(409, 'Este reembolso não está com correção pedida.');
  if (r.versao !== versao(req.body.versao)) throw erro(409, 'Outra pessoa alterou este reembolso. A tela foi atualizada.');
  const lista = req.body.despesas;
  if (!Array.isArray(lista) || !lista.length) throw erro(400, 'O reembolso precisa de ao menos uma despesa.');
  if (lista.length > 50) throw erro(400, 'Despesas demais num reembolso só.');
  const atuais = (await q.query('select * from reembolso_despesas where reembolso_id = $1 order by id', [r.id])).rows;
  const antes = { total: atuais.reduce((s, d) => s + Number(d.valor), 0), despesas: atuais.length };
  const mantidas = new Set();
  for (const [n, d] of lista.entries()) {
    const rot = `Despesa ${n + 1}`;
    const categoria = texto(d.categoria, `Categoria da despesa ${n + 1}`, { max: 60, obrigatorio: true });
    await conferirCategoria(q, categoria);
    const dados = {
      data: dataNaoFutura(d.data, `Data da despesa ${n + 1}`),
      descricao: texto(d.descricao, `Descrição da despesa ${n + 1}`, { max: 200, obrigatorio: true }),
      categoria,
      valor: decimal(d.valor, `Valor da despesa ${n + 1}`, { min: 0.01 }),
    };
    const atual = d.id ? atuais.find((x) => x.id === Number(d.id)) : null;
    if (d.id && !atual) throw erro(400, `${rot}: não pertence a este reembolso.`);
    // Comprovante: mantém o atual ou recebe um novo (obrigatório numa despesa nova).
    let docId = atual?.documento_id ?? null;
    if (d.documento_id && Number(d.documento_id) !== docId) {
      docId = (await documentoLivre(q, id(d.documento_id, `Comprovante da despesa ${n + 1}`), user.id, null, `Comprovante da despesa ${n + 1}`)).id;
    }
    if (!docId) throw erro(400, `${rot}: anexe o comprovante.`);
    if (atual) {
      await q.query('update reembolso_despesas set data = $2, descricao = $3, categoria = $4, valor = $5, documento_id = $6 where id = $1',
        [atual.id, dados.data, dados.descricao, dados.categoria, dados.valor, docId]);
      mantidas.add(atual.id);
      if (docId !== atual.documento_id) await q.query(`update documentos set entidade = 'despesa', entidade_id = $2 where id = $1`, [docId, atual.id]);
    } else {
      const nova = (await q.query(
        'insert into reembolso_despesas (reembolso_id, data, descricao, categoria, valor, documento_id) values ($1, $2, $3, $4, $5, $6) returning id',
        [r.id, dados.data, dados.descricao, dados.categoria, dados.valor, docId],
      )).rows[0];
      mantidas.add(nova.id);
      await q.query(`update documentos set entidade = 'despesa', entidade_id = $2 where id = $1`, [docId, nova.id]);
    }
  }
  // Despesas tiradas na correção (ex.: lançada em dobro). O histórico guarda o que havia antes.
  const tiradas = atuais.filter((x) => !mantidas.has(x.id));
  for (const x of tiradas) {
    const outra = (await q.query('select id from reembolso_despesas where documento_id = $1 and id <> $2 and not (id = any($3)) limit 1',
      [x.documento_id, x.id, tiradas.map((t) => t.id)])).rows[0];
    if (outra) await q.query(`update documentos set entidade = 'despesa', entidade_id = $2 where id = $1 and entidade_id = $3`, [x.documento_id, outra.id, x.id]);
    await q.query('delete from reembolso_despesas where id = $1', [x.id]);
  }
  const total = (await q.query('select coalesce(sum(valor), 0) as t from reembolso_despesas where reembolso_id = $1', [r.id])).rows[0].t;
  const obs = textoLongo(req.body.observacoes, 'Observações', { max: 1000 });
  const novo = (await q.query(
    `update reembolsos set estado = 'AGUARDANDO_APROVACAO', observacoes = case when $2 <> '' then $2 else observacoes end,
       atualizado_em = now(), versao = versao + 1 where id = $1 returning *`, [r.id, obs],
  )).rows[0];
  await registrarDecisao(q, { entidade: 'reembolso', entidadeId: r.id, etapa: 'CORRECAO', resultado: 'CORRIGIDO', motivo: obs, usuarioId: user.id });
  await auditar('reembolso', r.id, 'Reembolso corrigido e reenviado', { ...antes, rotulo: r.codigo, estado: 'CORRECAO', tiradas: tiradas.map((x) => `${x.descricao} ${fmt(x.valor)}`) },
    { estado: 'AGUARDANDO_APROVACAO', total: Number(total), despesas: mantidas.size });
  const pediu = (await q.query(
    `select usuario_id from decisoes where entidade = 'reembolso' and entidade_id = $1 and resultado = 'CORRECAO' order by id desc limit 1`, [r.id],
  )).rows[0]?.usuario_id;
  await notificar(await quemAprovaReembolso(q, r), { titulo: `${r.codigo}: reembolso corrigido aguarda sua aprovação`, texto: fmt(total), link: 'aprovacoes?tipo=reembolsos' });
  if (pediu) await notificar([pediu], { titulo: `${r.codigo}: reembolso corrigido por quem pediu`, texto: `Agora ${fmt(total)}. Volta para aprovação.`, link: `reembolsos?id=${r.id}`, email: false });
  avisar('reembolso', r.id);
  return { corpo: novo };
}));

// Quem pediu cancela enquanto aguarda aprovação; o ADM cancela também o aprovado ainda não pago.
// O motivo vai para quem pediu, para quem receberia e para quem tinha de aprovar.
rotasFinanceiro.post('/reembolsos/:id/cancelar', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const r = await buscarOu404(q, 'reembolsos', id(req.params.id));
  if (r.solicitante_id !== user.id && !user.adm) throw erro(403, 'Só quem pediu ou o ADM podem cancelar o reembolso.');
  if (r.compra_id) throw erro(400, 'Reembolso de compra é cancelado junto com a compra, em Acompanhamento.');
  // Em correção, quem pediu também cancela (ex.: o Financeiro apontou solicitação duplicada).
  const permitidos = user.adm ? ['AGUARDANDO_APROVACAO', 'APROVADO', 'CORRECAO'] : ['AGUARDANDO_APROVACAO', 'CORRECAO'];
  if (!permitidos.includes(r.estado)) {
    throw erro(400, user.adm ? 'Só reembolsos ainda não pagos podem ser cancelados.' : 'Só reembolsos aguardando aprovação podem ser cancelados.');
  }
  const pagos = (await q.query('select count(*)::int as n from pagamentos where reembolso_id = $1 and not anulado', [r.id])).rows[0].n;
  if (pagos) throw erro(400, 'Este reembolso já tem pagamento registrado. Anule o pagamento antes de cancelar.');
  const m = motivo(req.body.motivo);
  const aprovadores = r.estado === 'AGUARDANDO_APROVACAO' ? await quemAprovaReembolso(q, r) : await idsComArea(q, 'financeiro');
  const novo = await atualizarComVersao(q, 'reembolsos', r.id, versao(req.body.versao), { estado: 'CANCELADO' });
  await registrarDecisao(q, { entidade: 'reembolso', entidadeId: r.id, etapa: 'CANCELAMENTO', resultado: 'CANCELADO', motivo: m, usuarioId: user.id });
  await auditar('reembolso', r.id, 'Reembolso cancelado', { estado: r.estado, rotulo: r.codigo }, { estado: 'CANCELADO' }, m);
  await notificar([r.solicitante_id, r.favorecido_id], { titulo: `${r.codigo}: reembolso cancelado por ${user.nome}`, texto: `Motivo: ${m}`, link: `meus-reembolsos?id=${r.id}` });
  await notificar(aprovadores, { titulo: `${r.codigo}: reembolso cancelado por ${user.nome}, não precisa mais agir`, texto: `Motivo: ${m}`, link: 'aprovacoes' });
  avisar('reembolso', r.id);
  return { corpo: novo };
}));

// Estorno recebido: quem recebeu um reembolso de compra cancelada devolveu o valor à empresa.
rotasFinanceiro.post('/reembolsos/:id/estorno', gravaFinanceiro(), mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const r = await buscarOu404(q, 'reembolsos', id(req.params.id));
  if (!r.estorno_pendente) throw erro(409, 'Este reembolso não tem estorno a receber.');
  if (r.versao !== versao(req.body.versao)) throw erro(409, 'Outra pessoa alterou este reembolso. A tela foi atualizada.');
  const data = dataISO(req.body.data || hojeISO(), 'Data do estorno');
  const obs = texto(req.body.motivo, 'Observação', { max: 500 });
  const novo = (await q.query(
    `update reembolsos set estorno_pendente = false, estorno_recebido_em = $2, atualizado_em = now(), versao = versao + 1
      where id = $1 returning *`, [r.id, data],
  )).rows[0];
  await registrarDecisao(q, { entidade: 'reembolso', entidadeId: r.id, etapa: 'ESTORNO', resultado: 'ESTORNO_RECEBIDO', motivo: obs, usuarioId: user.id });
  await auditar('reembolso', r.id, 'Estorno recebido', { rotulo: r.codigo, estorno_pendente: true }, { estorno_pendente: false, estorno_recebido_em: data, valor: Number(r.estorno_valor) }, obs);
  await notificar([r.favorecido_id], { titulo: `${r.codigo}: devolução de ${fmt(r.estorno_valor)} registrada`, texto: '', link: `meus-reembolsos?id=${r.id}`, email: false });
  avisar('reembolso', r.id);
  return { corpo: novo };
}));

// ---------------- Vouchers ----------------
// Saldo = saldo inicial + créditos mensais acumulados (cada mês usa a vigência daquele mês) − custos do projeto.
rotasFinanceiro.get('/vouchers', exigir('financeiro'), async (_req, res) => {
  res.json(await vouchersDosProjetos(await obterBanco()));
});

const primeiroDoMes = (s) => `${s.slice(0, 7)}-01`;

// Aplica a alteração do voucher (criar ou alterar). Usada direto pelo ADM e na aprovação do pedido do Financeiro.
// Créditos mensais acumulados do mês de início até o mês atual (cada mês com a vigência daquele mês).
async function creditosDesde(q, centroId, inicio, creditoNovo = null) {
  const r = await q.query(`
    select count(*)::int as meses,
           coalesce(sum(coalesce((select vg.credito_mensal from voucher_vigencias vg
             where vg.centro_id = $1 and vg.inicio <= m.mes order by vg.inicio desc limit 1), 0)), 0) as creditos
      from generate_series(date_trunc('month', $2::date), date_trunc('month', now()), interval '1 month') as m(mes)`, [centroId, inicio]);
  // Voucher novo: ainda sem vigência, o crédito informado vale para todos os meses.
  return creditoNovo != null ? Number(r.rows[0].meses) * creditoNovo : Number(r.rows[0].creditos);
}

async function aplicarVoucher({ q, user, auditar, avisar, notificar }, centroId, body, motivoTxt) {
  const centro = await centroOu404(q, centroId);
  // Voucher vale para projeto e para área (decisão de 09/12/2026).
  const inicio = primeiroDoMes(dataISO(body.inicio, 'Início'));
  const atual = (await q.query('select * from vouchers where centro_id = $1', [centro.id])).rows[0];
  const credito = atual ? null : decimal(body.credito_mensal ?? 0, 'Crédito mensal');
  // Quem edita pode informar o acumulado (saldo inicial + créditos até hoje) em vez do saldo inicial:
  // o saldo inicial é recalculado para o acumulado ficar com o valor informado.
  const informouAcumulado = body.acumulado !== undefined && body.acumulado !== null && body.acumulado !== '';
  const saldoInicial = informouAcumulado
    ? Math.round((decimal(body.acumulado, 'Acumulado', { min: -999999999 }) - await creditosDesde(q, centro.id, inicio, credito)) * 100) / 100
    : decimal(body.saldo_inicial, 'Saldo inicial', { min: -999999999 });
  let novo;
  if (!atual) {
    novo = (await q.query('insert into vouchers (centro_id, saldo_inicial, inicio) values ($1, $2, $3) returning *', [centro.id, saldoInicial, inicio])).rows[0];
    await q.query('insert into voucher_vigencias (centro_id, inicio, credito_mensal, criado_por) values ($1, $2, $3, $4)', [centro.id, inicio, credito, user.id]);
  } else {
    const r = await q.query(
      `update vouchers set saldo_inicial = $2, inicio = $3, atualizado_em = now(), versao = versao + 1
        where centro_id = $1 and versao = $4 returning *`, [centro.id, saldoInicial, inicio, versao(body.versao)],
    );
    if (!r.rows[0]) throw erro(409, 'Outra pessoa alterou este voucher. A tela foi atualizada.');
    novo = r.rows[0];
  }
  await auditar('voucher', centro.id, atual ? 'Voucher alterado' : 'Voucher criado',
    atual ? { saldo_inicial: Number(atual.saldo_inicial), inicio: atual.inicio, rotulo: centro.codigo } : null,
    { saldo_inicial: saldoInicial, inicio, rotulo: centro.codigo }, motivoTxt);
  avisar('voucher', centro.id);
  avisar('centro_custo', centro.id);
  // Centro passou a ter voucher (projeto: deixa de ter lista de materiais). Gerente e Diretor ficam sabendo.
  if (!atual) {
    const area = centro.tipo === 'AREA';
    await notificar([centro.gerente_id, centro.diretor_id].filter(Boolean), {
      titulo: `${centro.nome}: ${area ? 'a área' : 'o projeto'} agora tem voucher`,
      texto: area
        ? `Saldo inicial ${fmt(saldoInicial)}, a partir de ${inicio.split('-').reverse().join('/')}. O gasto das compras e reembolsos da área sai do saldo do voucher. Acompanhe o saldo no dashboard da área.`
        : `Saldo inicial ${fmt(saldoInicial)}, a partir de ${inicio.split('-').reverse().join('/')}. Projeto com voucher não tem lista de materiais: as compras são feitas direto por solicitação (Nova solicitação ou "Solicitar compra" no projeto), e o gasto sai do saldo do voucher. Acompanhe o saldo no Dashboard de Serviços.`,
      link: `dashboard?id=${centro.id}`,
    });
  }
  return novo;
}

// Nova vigência de crédito mensal: vale do mês informado em diante, nunca para meses passados.
async function aplicarVigencia({ q, user, auditar, avisar }, centroId, body, motivoTxt) {
  const centro = await centroOu404(q, centroId);
  const v = (await q.query('select * from vouchers where centro_id = $1', [centro.id])).rows[0];
  if (!v) throw erro(400, 'Cadastre o voucher do centro de custo antes.');
  const inicio = primeiroDoMes(dataISO(body.inicio, 'A partir de'));
  if (inicio < primeiroDoMes(hojeISO())) throw erro(400, 'Uma nova vigência vale do mês atual em diante; o passado não é reescrito.');
  const credito = decimal(body.credito_mensal, 'Crédito mensal');
  await q.query(
    `insert into voucher_vigencias (centro_id, inicio, credito_mensal, criado_por) values ($1, $2, $3, $4)
     on conflict (centro_id, inicio) do update set credito_mensal = excluded.credito_mensal, criado_por = excluded.criado_por, criado_em = now()`,
    [centro.id, inicio, credito, user.id],
  );
  await auditar('voucher', centro.id, 'Nova vigência de crédito mensal', null, { rotulo: centro.codigo, inicio, credito_mensal: credito }, motivoTxt);
  avisar('voucher', centro.id);
  return { inicio, credito_mensal: credito };
}

// Confere o pedido com as mesmas regras, sem gravar nada (desfaz ao final).
async function simular(ctx, fn) {
  await ctx.q.query('savepoint simulacao_voucher');
  try {
    await fn({ ...ctx, auditar: async () => {}, avisar: () => {}, notificar: async () => {} });
  } finally {
    await ctx.q.query('rollback to savepoint simulacao_voucher');
  }
}

const ROTULO_VOUCHER = { VOUCHER: 'alteração do voucher', VIGENCIA: 'novo crédito mensal' };
// Resumo legível do pedido (para o ADM decidir e para o histórico).
const descreverPedidoVoucher = (acao, d) => (acao === 'VIGENCIA'
  ? `crédito mensal de ${fmt(d.credito_mensal)} a partir de ${String(d.inicio).slice(0, 7).split('-').reverse().join('/')}`
  : `${d.acumulado != null && d.acumulado !== '' ? `acumulado ${fmt(d.acumulado)}` : `saldo inicial ${fmt(d.saldo_inicial)}`}, início em ${String(d.inicio).slice(0, 7).split('-').reverse().join('/')}${d.credito_mensal != null && d.credito_mensal !== '' ? `, crédito mensal ${fmt(d.credito_mensal)}` : ''}`);

async function pedirAlteracaoVoucher(ctx, { acao, centroId, body, m }) {
  const { q, user, auditar, avisar, notificar } = ctx;
  const centro = await centroOu404(q, centroId);
  if ((await q.query(`select 1 from vouchers_alteracoes where centro_id = $1 and estado = 'PENDENTE'`, [centroId])).rows[0]) {
    throw erro(409, 'Já existe um pedido de alteração do voucher deste projeto aguardando o ADM.');
  }
  const campos = acao === 'VIGENCIA' ? ['inicio', 'credito_mensal'] : ['saldo_inicial', 'acumulado', 'inicio', 'credito_mensal', 'versao'];
  const dados = Object.fromEntries(campos.filter((k) => body[k] !== undefined && body[k] !== '').map((k) => [k, body[k]]));
  const a = (await q.query(
    `insert into vouchers_alteracoes (centro_id, acao, dados, motivo, versao_voucher, solicitante_id) values ($1, $2, $3, $4, $5, $6) returning *`,
    [centroId, acao, JSON.stringify(dados), m, body.versao != null ? Number(body.versao) : null, user.id],
  )).rows[0];
  await auditar('voucher', centroId, `Pedido de ${ROTULO_VOUCHER[acao]} enviado ao ADM`, null, { rotulo: centro.codigo, pedido: descreverPedidoVoucher(acao, dados) }, m);
  await notificar(await idsComArea(q, 'adm'), {
    titulo: `${centro.nome}: ${ROTULO_VOUCHER[acao]} aguarda sua aprovação`,
    texto: `Pedido de ${user.nome}: ${descreverPedidoVoucher(acao, dados)}. Motivo: ${m}`,
    link: 'centros-gastos',
  });
  avisar('voucher', centroId);
  return { status: 202, corpo: { pendente: true, alteracao: a } };
}

// ADM altera direto; o Financeiro faz o pedido, que o ADM aprova.
rotasFinanceiro.put('/vouchers/:centroId', gravaFinanceiro(), mutacao(async (ctx, req) => {
  const centroId = id(req.params.centroId);
  const m = motivo(req.body.motivo);
  if (ctx.user.adm) return { corpo: await aplicarVoucher(ctx, centroId, req.body, m) };
  await simular(ctx, (c) => aplicarVoucher(c, centroId, req.body, m));
  return pedirAlteracaoVoucher(ctx, { acao: 'VOUCHER', centroId, body: req.body, m });
}));

rotasFinanceiro.post('/vouchers/:centroId/vigencias', gravaFinanceiro(), mutacao(async (ctx, req) => {
  const centroId = id(req.params.centroId);
  const m = motivo(req.body.motivo);
  if (ctx.user.adm) return { status: 201, corpo: await aplicarVigencia(ctx, centroId, req.body, m) };
  await simular(ctx, (c) => aplicarVigencia(c, centroId, req.body, m));
  return pedirAlteracaoVoucher(ctx, { acao: 'VIGENCIA', centroId, body: req.body, m });
}));

// Pedidos de alteração de voucher: os pendentes e os últimos decididos.
rotasFinanceiro.get('/vouchers/alteracoes', exigir('financeiro'), async (_req, res) => {
  const db = await obterBanco();
  const r = await db.query(`
    select a.*, c.nome as centro_nome, c.codigo as centro_codigo, s.nome as solicitante_nome, d.nome as decidido_por_nome
      from vouchers_alteracoes a join centros_custo c on c.id = a.centro_id
      left join usuarios s on s.id = a.solicitante_id left join usuarios d on d.id = a.decidido_por
     where a.estado = 'PENDENTE' or a.criado_em > now() - interval '90 days'
     order by (a.estado = 'PENDENTE') desc, a.id desc limit 200`);
  res.json(r.rows.map((a) => ({ ...a, descricao: descreverPedidoVoucher(a.acao, a.dados) })));
});

rotasFinanceiro.post('/vouchers/alteracoes/:id/decisao', exigir('adm'), mutacao(async (ctx, req) => {
  const { q, user, auditar, avisar, notificar } = ctx;
  const a = (await q.query('select * from vouchers_alteracoes where id = $1', [id(req.params.id)])).rows[0];
  if (!a) throw erro(404, 'Pedido não encontrado.');
  if (a.estado !== 'PENDENTE') throw erro(409, 'Este pedido já foi decidido.');
  if (a.versao !== versao(req.body.versao)) throw erro(409, 'Este pedido mudou enquanto você olhava. A tela foi atualizada.');
  const resultado = opcao(req.body.resultado, ['APROVADO', 'RECUSADO'], 'Decisão');
  const m = resultado === 'RECUSADO' ? motivo(req.body.motivo) : texto(req.body.motivo, 'Comentário', { max: 500 });
  if (resultado === 'APROVADO') {
    const motivoTxt = `${a.motivo} · aprovado por ${user.nome}`;
    try {
      if (a.acao === 'VOUCHER') await aplicarVoucher(ctx, a.centro_id, a.dados, motivoTxt);
      else await aplicarVigencia(ctx, a.centro_id, a.dados, motivoTxt);
    } catch (e) {
      if (e.status === 409) throw erro(409, 'O voucher foi alterado depois deste pedido. Recuse o pedido e peça para o Financeiro refazer com os dados atuais.');
      throw e;
    }
  }
  const novo = (await q.query(
    `update vouchers_alteracoes set estado = $2, decidido_por = $3, decidido_em = now(), motivo_decisao = $4, atualizado_em = now(), versao = versao + 1
      where id = $1 returning *`, [a.id, resultado === 'APROVADO' ? 'APROVADA' : 'RECUSADA', user.id, m],
  )).rows[0];
  const centro = await centroOu404(q, a.centro_id);
  await auditar('voucher', a.centro_id, resultado === 'APROVADO' ? 'Pedido de alteração do voucher aprovado pelo ADM' : 'Pedido de alteração do voucher recusado pelo ADM',
    { estado: 'PENDENTE', rotulo: centro.codigo }, { estado: novo.estado, pedido: descreverPedidoVoucher(a.acao, a.dados) }, m);
  await notificar([a.solicitante_id], {
    titulo: `${centro.nome}: ${ROTULO_VOUCHER[a.acao]} ${resultado === 'APROVADO' ? 'aprovado' : 'recusado'} pelo ADM`,
    texto: [descreverPedidoVoucher(a.acao, a.dados), m ? `Comentário: ${m}` : ''].filter(Boolean).join('. '),
    link: 'centros-gastos',
  });
  avisar('voucher', a.centro_id);
  return { corpo: novo };
}));

rotasFinanceiro.post('/vouchers/alteracoes/:id/cancelar', gravaFinanceiro(), mutacao(async ({ q, user, auditar, avisar }, req) => {
  const a = (await q.query('select * from vouchers_alteracoes where id = $1', [id(req.params.id)])).rows[0];
  if (!a) throw erro(404, 'Pedido não encontrado.');
  if (a.estado !== 'PENDENTE') throw erro(409, 'Este pedido já foi decidido.');
  if (a.solicitante_id !== user.id && !user.adm) throw erro(403, 'Só quem pediu pode cancelar o pedido.');
  const novo = (await q.query(`update vouchers_alteracoes set estado = 'CANCELADA', atualizado_em = now(), versao = versao + 1 where id = $1 returning *`, [a.id])).rows[0];
  await auditar('voucher', a.centro_id, 'Pedido de alteração do voucher cancelado', { estado: 'PENDENTE' }, { estado: 'CANCELADA' }, '');
  avisar('voucher', a.centro_id);
  return { corpo: novo };
}));
