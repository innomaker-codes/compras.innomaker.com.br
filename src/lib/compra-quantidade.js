// Mudança da quantidade de uma compra já registrada (decisão de 14/12/2026).
// Suprimentos muda a quantidade e confere o novo valor (já calculado pelo preço unitário da compra) enquanto
// o Financeiro não registrou o pagamento. Até o valor aprovado, vale na hora. Acima, espera o Gerente e depois
// o Diretor do centro, com as regras da aprovação comercial: quem pediu a mudança não a aprova (a etapa sobe
// um nível) e, até a alçada do Diretor, o Gerente aprova sozinho. Enquanto espera, a compra segue com a
// quantidade e o valor antigos e o Financeiro não registra o pagamento.
// A mudança pendente fica em compras.alteracao_quantidade:
//   { estado: 'AGUARDANDO_GESTOR' | 'AGUARDANDO_DIRETOR', quantidade_antes, quantidade, valor_antes,
//     valor_produto, total, referencia, motivo, pedido_por, pedido_por_nome, em }
import { aprovadorItem, podeAprovarPor } from './regras.js';
import { valorDespesasSql } from './despesas.js';

// Quem decide a mudança agora: { id, papel: 'gerente' | 'diretor' | 'adm', pulaGerente }.
// Centro sem a pessoa da etapa: a decisão sobe (Gerente → Diretor → ADM), para a compra nunca ficar parada.
export function aprovadorDaMudanca(centro, m) {
  const ap = aprovadorItem(centro, m.estado, m.pedido_por);
  if (ap.id || ap.papel === 'adm') return ap;
  if (m.estado === 'AGUARDANDO_GESTOR') {
    const acima = aprovadorDaMudanca(centro, { ...m, estado: 'AGUARDANDO_DIRETOR' });
    return { ...acima, pulaGerente: true };
  }
  return { id: null, papel: 'adm', pulaGerente: ap.pulaGerente };
}

export async function podeDecidirMudanca(q, user, centro, m) {
  if (!m || m.pedido_por === user.id) return false;
  const ap = aprovadorDaMudanca(centro, m);
  return ap.papel === 'adm' ? Boolean(user.adm) : podeAprovarPor(q, ap.id, user.id);
}

// Nome da etapa para a tela (em área, o Gerente é chamado de Gestor).
export function nomeEtapaMudanca(centro, m) {
  const ap = aprovadorDaMudanca(centro, m);
  if (ap.papel === 'adm') return 'ADM';
  if (ap.papel === 'diretor') return 'Diretor';
  return centro.tipo === 'AREA' ? 'Gestor' : 'Gerente';
}

// Mudanças que esperam a decisão desta pessoa (Aprovações e o número do menu). São poucas: filtra aqui.
export async function mudancasQueAguardam(q, user) {
  const linhas = (await q.query(
    `select co.id, co.versao, co.quantidade, co.valor_total, co.valor_aprovado, co.alteracao_quantidade as mudanca,
            ${valorDespesasSql('co')} as despesas, i.nome, i.unidade, i.pedido_id, i.centro_id, p.codigo as pedido_codigo,
            c.codigo as centro_codigo, c.nome as centro_nome, c.tipo, c.gerente_id, c.diretor_id,
            coalesce(f.nome, co.fornecedor_nome) as fornecedor
       from compras co join pedido_itens i on i.id = co.item_id join pedidos p on p.id = i.pedido_id
       join centros_custo c on c.id = i.centro_id left join fornecedores f on f.id = co.fornecedor_id
      where co.alteracao_quantidade is not null and co.situacao <> 'CANCELADO'
      order by co.id`,
  )).rows;
  const minhas = [];
  for (const r of linhas) {
    if (await podeDecidirMudanca(q, user, r, r.mudanca)) minhas.push({ ...r, etapa: nomeEtapaMudanca(r, r.mudanca) });
  }
  return minhas;
}
