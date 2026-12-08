// Financeiro ERP, fase 2A (docs/financeiro-erp.md): regras de lançamento no razão em partidas dobradas.
// O usuário vê títulos, baixas e saldos; por baixo, todo evento vira um lançamento imutável que fecha
// (débito = crédito, conferido também pelo banco) e tem chave de idempotência única.
// Baixa, movimento de caixa e lançamento nascem juntos, na mesma transação.
import { erro, hojeISO, opcao, dataISO, id, idOpcional, decimal, textoLongo } from './http.js';
import { conferirBloqueio, situacaoAprovacao } from './fin-base.js';

// ---------------- Dinheiro em centavos (nunca float acumulado) ----------------
export const cent = (v) => Math.round(Number(v || 0) * 100);
export const reais = (c) => (c / 100).toFixed(2);

// ---------------- Status calculado do título ----------------
// Liquidado = principal das baixas não estornadas + alocações de adiantamento não estornadas.
export const LIQUIDADO_SQL = (t = 't') => `(coalesce((select sum(bi.principal) from fin_baixa_itens bi join fin_baixas b on b.id = bi.baixa_id
    where bi.titulo_id = ${t}.id and b.estornada_em is null), 0)
  + coalesce((select sum(a.valor) from fin_alocacoes a where a.titulo_id = ${t}.id and a.estornada_em is null), 0))`;
export const STATUS_SQL = (t = 't') => `(case
    when ${t}.cancelado_em is not null then 'CANCELADO'
    when ${t}.previsto then 'PREVISTO'
    when ${LIQUIDADO_SQL(t)} > ${t}.valor + 0.01 then 'EXCEDENTE'
    when ${LIQUIDADO_SQL(t)} >= ${t}.valor - 0.01 then 'LIQUIDADO'
    when ${t}.vencimento < '${hojeISO()}'::date then 'VENCIDO'
    when ${LIQUIDADO_SQL(t)} > 0 then 'PARCIAL'
    else 'EM_ABERTO' end)`;

// ---------------- Contas do plano usadas pelas regras ----------------
export async function contaPorCodigo(q, codigo) {
  const c = (await q.query('select * from fin_contas where codigo = $1', [codigo])).rows[0];
  if (!c) throw erro(500, `Conta ${codigo} não existe no plano de contas.`);
  return c;
}

export async function contaAnalitica(q, contaId, tipos = null) {
  const c = (await q.query('select * from fin_contas where id = $1', [contaId])).rows[0];
  if (!c) throw erro(400, 'Conta do plano não encontrada.');
  if (!c.ativo) throw erro(400, `${c.codigo} ${c.nome} está fora do plano de contas: escolha outra categoria (ou reclassifique o título).`);
  if (!c.analitica) throw erro(400, `${c.codigo} ${c.nome} é um grupo: escolha uma conta analítica dentro dele.`);
  if (tipos && !tipos.includes(c.tipo)) throw erro(400, `${c.codigo} ${c.nome} não serve aqui.`);
  if ((await q.query('select 1 from fin_contas_bancarias where conta_contabil_id = $1', [c.id])).rows[0]) {
    throw erro(400, `${c.codigo} ${c.nome} é uma conta bancária: use transferência ou baixa.`);
  }
  return c;
}

// ---------------- Razão ----------------
// linhas: [{ conta_id, debito?, credito? (em centavos), area_id, projeto_id, conta_bancaria_id, fornecedor_id, cliente_id, colaborador_id }]
// Idempotente: a mesma chave devolve o lançamento que já existe.
export async function lancar(q, user, { data, evento, origem, origemId = null, chave, historico = '', linhas, estornoDe = null }) {
  const existe = (await q.query('select id from fin_lancamentos where chave = $1', [chave])).rows[0];
  if (existe) return existe.id;
  await conferirBloqueio(q, user, data);
  const uteis = linhas.filter((l) => (l.debito || 0) > 0 || (l.credito || 0) > 0);
  const d = uteis.reduce((s, l) => s + (l.debito || 0), 0);
  const c = uteis.reduce((s, l) => s + (l.credito || 0), 0);
  if (d !== c || uteis.length < 2) throw erro(500, `Lançamento "${evento}" não fecha: débito ${reais(d)} ≠ crédito ${reais(c)}.`);
  const l = (await q.query(
    `insert into fin_lancamentos (data, evento, origem, origem_id, chave, estorno_de, historico, criado_por)
     values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
    [data, evento, origem, origemId, chave, estornoDe, historico, user?.id || null],
  )).rows[0];
  for (const x of uteis) {
    await q.query(
      `insert into fin_lancamento_linhas (lancamento_id, conta_id, debito, credito, area_id, projeto_id, conta_bancaria_id, fornecedor_id, cliente_id, colaborador_id, dimensoes)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [l.id, x.conta_id, reais(x.debito || 0), reais(x.credito || 0), x.area_id || null, x.projeto_id || null,
        x.conta_bancaria_id || null, x.fornecedor_id || null, x.cliente_id || null, x.colaborador_id || null, JSON.stringify(x.dimensoes || {})],
    );
  }
  return l.id;
}

// Estorno: as mesmas linhas, invertidas, ligadas ao original. Nada é apagado.
export async function estornarLancamento(q, user, chaveOriginal, { data, historico }) {
  const o = (await q.query('select * from fin_lancamentos where chave = $1', [chaveOriginal])).rows[0];
  if (!o) return null;
  const linhas = (await q.query('select * from fin_lancamento_linhas where lancamento_id = $1', [o.id])).rows;
  return lancar(q, user, {
    data: data || hojeISO(), evento: 'ESTORNO', origem: o.origem, origemId: o.origem_id, chave: `estorno:${chaveOriginal}`, estornoDe: o.id,
    historico: historico || `Estorno: ${o.historico}`,
    linhas: linhas.map((x) => ({ ...x, debito: cent(x.credito), credito: cent(x.debito) })),
  });
}

// ---------------- Títulos ----------------
// Passivo (PAGAR) ou ativo (RECEBER) do título, conforme o favorecido.
export async function contaDoFavorecido(q, t) {
  if (t.tipo === 'RECEBER') return contaPorCodigo(q, '1.2.01');
  return contaPorCodigo(q, t.colaborador_id ? '2.2.01' : '2.1.01');
}
export const favorecido = (t) => ({ fornecedor_id: t.fornecedor_id, cliente_id: t.cliente_id, colaborador_id: t.colaborador_id });

// Lançamento por competência: PAGAR = D despesa (rateio) / C fornecedores; RECEBER = D clientes / C receita (rateio).
// A reclassificação estorna o vigente e lança de novo com outra chave (titulo:ID:rN).
export async function lancarTitulo(q, user, t, chave = `titulo:${t.id}`) {
  const rateios = (await q.query('select * from fin_titulo_rateios where titulo_id = $1 order by id', [t.id])).rows;
  const contra = await contaDoFavorecido(q, t);
  const total = cent(t.valor);
  const resultado = rateios.map((r) => ({ conta_id: t.conta_id, area_id: r.area_id, projeto_id: r.projeto_id, dimensoes: r.dimensoes, v: cent(r.valor) }));
  const pagar = t.tipo === 'PAGAR';
  return lancar(q, user, {
    data: t.competencia, evento: pagar ? 'TITULO_PAGAR' : 'TITULO_RECEBER', origem: 'fin_titulos', origemId: t.id, chave,
    historico: `${t.codigo} ${t.descricao}`,
    linhas: [
      ...resultado.map((r) => (pagar ? { ...r, debito: r.v } : { ...r, credito: r.v })),
      { conta_id: contra.id, ...favorecido(t), ...(pagar ? { credito: total } : { debito: total }) },
    ],
  });
}

// Chave do lançamento por competência vigente do título (o último que não foi estornado).
export async function chaveTitulo(q, tituloId) {
  return (await q.query(`select h.chave from fin_lancamentos h
    where h.origem = 'fin_titulos' and h.origem_id = $1 and h.evento in ('TITULO_PAGAR', 'TITULO_RECEBER')
      and not exists (select 1 from fin_lancamentos e where e.estorno_de = h.id)
    order by h.id desc limit 1`, [tituloId])).rows[0]?.chave || `titulo:${tituloId}`;
}

// Divide um valor em centavos em partes proporcionais aos pesos; a última leva a sobra do arredondamento.
export function dividir(totalCent, pesos) {
  const soma = pesos.reduce((s, p) => s + p, 0);
  let usado = 0;
  return pesos.map((p, i) => {
    if (i === pesos.length - 1) return totalCent - usado;
    const v = Math.round((totalCent * p) / soma);
    usado += v;
    return v;
  });
}

// Saldo em aberto do título (centavos).
export async function saldoTitulo(q, tituloId) {
  const r = (await q.query(`select t.valor, ${LIQUIDADO_SQL('t')} as liquidado from fin_titulos t where t.id = $1`, [tituloId])).rows[0];
  return cent(r.valor) - cent(r.liquidado);
}

// Saldo disponível de um adiantamento (centavos).
export async function saldoAdiantamento(q, baixaItemId) {
  const r = (await q.query(
    `select bi.principal, coalesce((select sum(a.valor) from fin_alocacoes a where a.baixa_item_id = bi.id and a.estornada_em is null), 0) as usado
       from fin_baixa_itens bi where bi.id = $1`, [baixaItemId],
  )).rows[0];
  return r ? cent(r.principal) - cent(r.usado) : 0;
}

// ---------------- Códigos ----------------
export async function codificar(q, tabela, id, prefixo) {
  const codigo = `${prefixo}-${String(id).padStart(5, '0')}`;
  await q.query(`update ${tabela} set codigo = $2 where id = $1`, [id, codigo]);
  return codigo;
}

// Próxima data mensal: dia fixo, ajustado ao fim do mês (31 → 30/28).
export function somarMeses(iso, meses, dia) {
  const [a, m] = iso.split('-').map(Number);
  const alvo = new Date(Date.UTC(a, m - 1 + meses, 1));
  const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
  alvo.setUTCDate(Math.min(dia, ultimo));
  return alvo.toISOString().slice(0, 10);
}

// ---------------- Saldo inicial da conta bancária ----------------
// Movimento de abertura e lançamento contra Saldos de abertura (2.9.01).
export async function lancarAbertura(q, user, b, sufixo) {
  const v = cent(b.saldo_inicial);
  if (!v) return;
  await q.query(`insert into fin_movimentos (conta_bancaria_id, data, valor, tipo, descricao, criado_por) values ($1, $2, $3, 'ABERTURA', 'Saldo inicial', $4)`,
    [b.id, b.abertura_data, reais(v), user?.id || null]);
  const pl = await contaPorCodigo(q, '2.9.01');
  const banco = { conta_id: b.conta_contabil_id, conta_bancaria_id: b.id };
  await lancar(q, user, {
    data: b.abertura_data, evento: 'SALDO_INICIAL', origem: 'fin_contas_bancarias', origemId: b.id, chave: `abertura:${b.id}:${sufixo}`,
    historico: `Saldo inicial de ${b.nome}`,
    linhas: v > 0 ? [{ ...banco, debito: v }, { conta_id: pl.id, credito: v }] : [{ ...banco, credito: -v }, { conta_id: pl.id, debito: -v }],
  });
}

// ---------------- Favorecidos ----------------
// Cada favorecido precisa ser uma pessoa do cadastro (fin_pessoas), do tipo certo.
export async function conferirPessoas(q, f) {
  for (const [campo, tipo, nome] of [['fornecedor_id', 'FORNECEDOR', 'Fornecedor'], ['cliente_id', 'CLIENTE', 'Cliente'], ['colaborador_id', 'COLABORADOR', 'Colaborador']]) {
    if (!f[campo]) continue;
    const p = (await q.query('select tipo from fin_pessoas where id = $1', [f[campo]])).rows[0];
    if (!p || p.tipo !== tipo) throw erro(400, `${nome}: escolha um ${nome.toLowerCase()} do cadastro.`);
  }
}

// Contas a pagar que vêm de compras e reembolsos são pagas nas telas Contas a pagar e Reembolsos
// (com comprovante); o pagamento de lá vira a baixa daqui (src/lib/fin-real.js).
export const ORIGENS_REAIS = ['COMPRA', 'REEMBOLSO'];
export const MSG_PAGAR_NA_ORIGEM = (t) => `O ${t.codigo} é ${t.origem === 'COMPRA' ? 'de uma compra' : 'de um reembolso'}: registre o pagamento em Financeiro › Contas › ${t.origem === 'COMPRA' ? 'Contas a pagar' : 'Reembolsos'}, com o comprovante.`;

// ---------------- Baixas ----------------
// itens: [{ titulo_id, principal, juros, multa, desconto, tarifa }] ou adiantamento: [{ fornecedor_id|cliente_id|colaborador_id, principal }].
// Principal acima do saldo do título: a sobra vira adiantamento do mesmo favorecido.
// Baixa, movimento e lançamento nascem juntos.
// opcoes.real: baixa gerada por um pagamento de Contas a pagar ou Reembolsos (chave pagamento:ID e
// comprovante do sistema). Só por esse caminho um título de compra ou reembolso é baixado.
export async function registrarBaixa({ q, user, avisar }, b, opcoes = {}) {
  const sentido = opcao(b.sentido, ['PAGAMENTO', 'RECEBIMENTO'], 'Sentido');
  const data = dataISO(b.data, 'Data');
  const conta = (await q.query('select * from fin_contas_bancarias where id = $1', [id(b.conta_bancaria_id, 'Conta bancária')])).rows[0];
  if (!conta) throw erro(404, 'Conta bancária não encontrada.');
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
      if (!opcoes.real && ORIGENS_REAIS.includes(t.origem)) throw erro(400, MSG_PAGAR_NA_ORIGEM(t));
      if (t.cancelado_em) throw erro(400, `O ${t.codigo} está cancelado.`);
      if (t.previsto) throw erro(400, `O ${t.codigo} ainda é previsto: confirme antes de baixar.`);
      if ((t.tipo === 'PAGAR') !== (sentido === 'PAGAMENTO')) throw erro(400, `O ${t.codigo} não é ${sentido === 'PAGAMENTO' ? 'a pagar' : 'a receber'}.`);
      if (!opcoes.real) {
        const aprov = await situacaoAprovacao(q, 'fin_titulos', t.id);
        if (aprov === 'PENDENTE') throw erro(409, `O ${t.codigo} está acima da alçada e aguarda aprovação: só pode ser pago depois de aprovado.`);
        if (aprov === 'RECUSADO') throw erro(409, `O pagamento do ${t.codigo} foi recusado pelo aprovador.`);
      }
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
    `insert into fin_baixas (codigo, sentido, data, conta_bancaria_id, valor, comprovante_id, comprovante_legado_id, observacao, chave, criado_por)
     values ('?', $1, $2, $3, $4, $5, $6, $7, $8, $9) returning *`,
    [sentido, data, conta.id, reais(banco), idOpcional(b.comprovante_id, 'Comprovante'), opcoes.comprovanteLegadoId || null,
      textoLongo(b.observacao, 'Observação', { max: 1000 }), opcoes.chave || null, user?.id || null],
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
  const descricao = opcoes.descricao ? `${baixa.codigo} ${opcoes.descricao}` : `${baixa.codigo} ${itens.map((x) => x.titulo?.codigo || 'adiantamento').join(', ')}`;
  await q.query(`insert into fin_movimentos (conta_bancaria_id, data, valor, tipo, descricao, baixa_id, criado_por) values ($1, $2, $3, 'BAIXA', $4, $5, $6)`,
    [conta.id, data, reais(pag ? -banco : banco), descricao.slice(0, 300), baixa.id, user?.id || null]);
  await lancar(q, user, { data, evento: pag ? 'BAIXA_PAGAMENTO' : 'BAIXA_RECEBIMENTO', origem: 'fin_baixas', origemId: baixa.id, chave: `baixa:${baixa.id}`, historico: descricao.slice(0, 300), linhas });
  avisar?.('fin', baixa.id);
  return baixa;
}

// Estorno da baixa: movimento inverso, lançamento de estorno; o título reabre (status calculado).
export async function estornarBaixa(q, user, baixaId, { motivo: mot, data }) {
  const b = (await q.query('select * from fin_baixas where id = $1 for update', [baixaId])).rows[0];
  if (!b) throw erro(404, 'Baixa não encontrada.');
  if (b.estornada_em) throw erro(400, `A ${b.codigo} já foi estornada.`);
  const usados = (await q.query(`select 1 from fin_alocacoes a join fin_baixa_itens bi on bi.id = a.baixa_item_id
    where bi.baixa_id = $1 and a.estornada_em is null limit 1`, [b.id])).rows[0];
  if (usados) throw erro(400, `O adiantamento da ${b.codigo} já foi usado num título: estorne a alocação antes.`);
  await q.query('update fin_baixas set estornada_em = now(), motivo_estorno = $2 where id = $1', [b.id, mot]);
  const mov = (await q.query("select * from fin_movimentos where baixa_id = $1 and tipo = 'BAIXA'", [b.id])).rows[0];
  await q.query(`insert into fin_movimentos (conta_bancaria_id, data, valor, tipo, descricao, baixa_id, estorno_de, criado_por) values ($1, $2, $3, 'ESTORNO', $4, $5, $6, $7)`,
    [b.conta_bancaria_id, data, reais(-cent(mov.valor)), `Estorno da ${b.codigo}: ${mot}`.slice(0, 300), b.id, mov.id, user?.id || null]);
  await estornarLancamento(q, user, `baixa:${b.id}`, { data, historico: `Estorno da ${b.codigo}: ${mot}` });
  return b;
}
