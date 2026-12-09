// Regra interna: cada aniversário da efetivação concede um pedido de 15 dias.
export function pontosDeFerias(efetivacao, referencia) {
  if (!efetivacao || !referencia || referencia < efetivacao) return 0;
  let anos = Number(referencia.slice(0, 4)) - Number(efetivacao.slice(0, 4));
  // 29/02 completa o aniversário em 01/03 nos anos sem esse dia.
  const aniversario = new Date(`${efetivacao}T00:00:00Z`);
  aniversario.setUTCFullYear(Number(referencia.slice(0, 4)));
  if (referencia < aniversario.toISOString().slice(0, 10)) anos--;
  return Math.max(0, anos);
}
