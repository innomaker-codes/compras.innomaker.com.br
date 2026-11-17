// Efeitos em cascata do cancelamento de uma compra: o reembolso ligado a ela é cancelado junto
// e, se já tinha pagamento, o valor pago vira um estorno a receber de quem recebeu.
// Nada é apagado: tudo muda de situação e fica no histórico.
import { erro } from './http.js';
import { idsComArea } from './avisos.js';
import { registrarDecisao } from './regras.js';

const fmt = (v) => `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

async function situacaoDaCompra(q, compraId) {
  return (await q.query(
    `select (select count(*)::int from recebimentos where compra_id = $1) as recebidos,
            (select coalesce(sum(valor), 0) from pagamentos where compra_id = $1 and not anulado) as pago,
            (select coalesce(sum(valor), 0) from devolucoes_fornecedor where compra_id = $1) as devolvido`, [compraId],
  )).rows[0];
}

async function reembolsoDaCompra(q, compraId) {
  return (await q.query(
    `select r.*, f.nome as favorecido_nome,
            (select coalesce(sum(valor), 0) from reembolso_despesas d where d.reembolso_id = r.id) as total,
            (select coalesce(sum(valor), 0) from pagamentos pg where pg.reembolso_id = r.id and not pg.anulado) as pago
       from reembolsos r join usuarios f on f.id = r.favorecido_id where r.compra_id = $1`, [compraId],
  )).rows[0] || null;
}

// O que impede cancelar a compra (recebimento ou pagamento da empresa ao fornecedor).
export async function conferirCancelavel(q, co) {
  if (co.situacao === 'CANCELADO') throw erro(400, 'Compra já cancelada.');
  const s = await situacaoDaCompra(q, co.id);
  if (s.recebidos) throw erro(400, 'Já houve recebimento desta compra. Trate as unidades pela inspeção.');
  if (Number(s.pago) > Number(s.devolvido) + 0.009) {
    throw erro(400, 'Esta compra tem pagamento da empresa ao fornecedor. Registre antes a devolução do valor pelo fornecedor.');
  }
}

// Lista, em texto, tudo o que o cancelamento vai mudar (para a janela de confirmação).
export async function efeitosCancelarCompra(q, co) {
  const efeitos = [];
  const re = await reembolsoDaCompra(q, co.id);
  if (re && !['CANCELADO', 'RECUSADO'].includes(re.estado)) {
    efeitos.push(Number(re.pago) > 0.009
      ? `Cancela o reembolso ${re.codigo} (${fmt(re.total)}). Ele já foi pago a ${re.favorecido_nome}: ${fmt(re.pago)} ficam como estorno a receber, para o Financeiro cobrar.`
      : `Cancela o reembolso ${re.codigo} de ${fmt(re.total)} para ${re.favorecido_nome}, que ainda não foi pago.`);
  }
  if (co.quem_paga === 'EMPRESA' && !co.pago_em && !co.pago_legado) efeitos.push('Tira a compra de Contas a pagar.');
  if (co.previsao_entrega) efeitos.push('Tira a entrega de Acompanhamento e do Calendário.');
  efeitos.push('O valor deixa de contar no realizado do centro de custo.');
  return efeitos;
}

// Cancela a compra e o reembolso ligado a ela. ctx: { q, user, auditar, notificar }.
export async function cancelarCompra(ctx, co, m, acao = 'CANCELADA') {
  const { q, user, auditar, notificar } = ctx;
  await conferirCancelavel(q, co);
  const it = (await q.query('select * from pedido_itens where id = $1', [co.item_id])).rows[0];
  const pedido = (await q.query('select id, codigo from pedidos where id = $1', [it.pedido_id])).rows[0];
  const re = await reembolsoDaCompra(q, co.id);
  if (re && !['CANCELADO', 'RECUSADO'].includes(re.estado)) {
    const pago = Math.round(Number(re.pago) * 100) / 100;
    const estorno = pago > 0.009;
    await q.query(
      `update reembolsos set estado = 'CANCELADO', estorno_pendente = $2, estorno_valor = $3,
         atualizado_em = now(), versao = versao + 1 where id = $1`,
      [re.id, estorno, estorno ? pago : null],
    );
    await registrarDecisao(q, {
      entidade: 'reembolso', entidadeId: re.id, etapa: 'CANCELAMENTO', resultado: 'CANCELADO',
      motivo: `Compra de ${it.nome} (${pedido.codigo}) cancelada: ${m}`, usuarioId: user.id,
    });
    await auditar('reembolso', re.id, estorno ? 'Reembolso cancelado com a compra (estorno a receber)' : 'Reembolso cancelado com a compra',
      { estado: re.estado, rotulo: re.codigo }, { estado: 'CANCELADO', ...(estorno ? { estorno_valor: pago } : {}) }, m);
    const aviso = {
      titulo: `${re.codigo}: reembolso cancelado porque a compra foi cancelada`,
      texto: `${it.nome} (${pedido.codigo}). Motivo: ${m}${estorno ? `\nO reembolso já tinha sido pago: ${fmt(pago)} precisam ser devolvidos à empresa.` : ''}`,
    };
    await notificar([re.favorecido_id, re.solicitante_id], { ...aviso, link: `meus-reembolsos?id=${re.id}` });
    if (estorno || re.estado === 'APROVADO') {
      await notificar(await idsComArea(q, 'financeiro'), {
        ...aviso,
        titulo: estorno ? `${re.codigo}: estorno de ${fmt(pago)} a receber de ${re.favorecido_nome}` : aviso.titulo,
        link: `reembolsos?id=${re.id}`,
      });
    }
  }
  const novo = (await q.query(
    `update compras set situacao = 'CANCELADO', atualizado_em = now(), versao = versao + 1 where id = $1 returning *`, [co.id],
  )).rows[0];
  await registrarDecisao(q, { entidade: 'item', entidadeId: it.id, etapa: 'COMPRA', resultado: acao, motivo: m, usuarioId: user.id });
  await auditar('compra', co.id, acao === 'RECOTACAO' ? 'Compra cancelada para comprar em outro fornecedor' : 'Compra cancelada',
    { situacao: co.situacao, rotulo: `${pedido.codigo} ${it.nome}` }, { situacao: 'CANCELADO' }, m);
  return { novo, it, reembolso: re };
}
