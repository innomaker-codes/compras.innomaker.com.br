// Códigos legíveis e sequenciais: PRJ-023-ELE-NAC-001, PED-023-0001, CON-CABRED-0001, REE-0001.
// O contador é atômico no banco: duas pessoas salvando ao mesmo tempo nunca recebem o mesmo número.

export async function proximo(q, chave) {
  const r = await q.query(
    `insert into contadores (chave, valor) values ($1, 1)
     on conflict (chave) do update set valor = contadores.valor + 1 returning valor`,
    [chave],
  );
  return r.rows[0].valor;
}

const IGNORAR = new Set(['DE', 'DA', 'DO', 'DAS', 'DOS', 'PARA', 'PRA', 'COM', 'SEM', 'EM', 'NA', 'NO', 'NAS', 'NOS',
  'E', 'A', 'O', 'AS', 'OS', 'UM', 'UMA', 'POR', 'P', 'C', 'TIPO', 'KIT']);

// "Cabo de Rede CAT6" -> "CABRED": 3 letras das duas primeiras palavras relevantes do nome.
export function codigoCurto(nome) {
  const palavras = String(nome || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter((p) => p && !IGNORAR.has(p) && /[A-Z]/.test(p));
  const curto = palavras.slice(0, 2).map((p) => p.slice(0, 3)).join('');
  return curto.length >= 3 ? curto : (curto + 'XXX').slice(0, 3);
}

export const pad = (n, t) => String(n).padStart(t, '0');

// Pedido: PED-023-0001 (projeto) ou PED-A05-0001 (área, pelo número interno do centro).
export async function codigoPedido(q, centro) {
  const base = centro.tipo === 'PROJETO' ? centro.numero : `A${pad(centro.id, 2)}`;
  return `PED-${base}-${pad(await proximo(q, `ped:${base}`), 4)}`;
}
