// Financeiro teste · controle de orçamento (Ignorar, Avisar ou Bloquear), usado na aprovação de compras e
// reembolsos simulados. Implementado pelo módulo Planejamento.
// conferirOrcamento(q, { conta_id, area_id, projeto_id, data, valor }) → { acao: 'IGNORAR'|'AVISAR'|'BLOQUEAR', orcado, realizado, comprometido, excesso, mensagem }
export async function conferirOrcamento(_q, _dados) {
  return { acao: 'IGNORAR', orcado: 0, realizado: 0, comprometido: 0, excesso: 0, mensagem: '' };
}

// Lista prevista de compras do projeto → orçamento do projeto (nunca gera título).
// lancarOrcamentoLista(q, { chave, ano, mes, conta_id, area_id, projeto_id, valor, descricao }) → linha do orçamento
// Idempotente pela chave (ex.: lista:{item_id}); reenviar com outro valor atualiza a mesma linha.
export async function lancarOrcamentoLista(_q, _dados) {
  return null;
}
