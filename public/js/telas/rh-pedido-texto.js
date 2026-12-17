// Os identificadores continuam nos registros e nas ações, sem aparecer no texto para o usuário.
export function textoPedidoSemId(texto) {
  return String(texto || '')
    .replace(/Solicita[çc][ãa]o original\s+(?:FOL|FER)-\d{14}-\d{4}(?:-ITEM-\d+)?[,;.]?\s*/gi, '')
    .replace(/(?:google-rh:(?:Solicitacoes|ferias):)?(?:FOL|FER)-\d{14}-\d{4}(?:-ITEM-\d+)?(?:\|[^\s]*)?/gi, '')
    .replace(/\s+([,;.])/g, '$1').trim();
}
