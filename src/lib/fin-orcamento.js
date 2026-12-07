// Financeiro teste · controle de orçamento (Ignorar, Avisar ou Bloquear), usado na aprovação de compras e
// reembolsos simulados. Implementado pelo módulo Planejamento.
// conferirOrcamento(q, { conta_id, area_id, projeto_id, data, valor }) → { acao: 'IGNORAR'|'AVISAR'|'BLOQUEAR', orcado, realizado, comprometido, excesso, mensagem }
export async function conferirOrcamento(_q, _dados) {
  return { acao: 'IGNORAR', orcado: 0, realizado: 0, comprometido: 0, excesso: 0, mensagem: '' };
}
