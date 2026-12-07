// Erros com mensagem para a tela e validações de entrada.
// Toda validação é feita aqui no servidor; a tela só ajuda o usuário.

export class HttpError extends Error {
  constructor(status, mensagem, extra = {}) {
    super(mensagem);
    this.status = status;
    this.extra = extra;
  }
}

export const erro = (status, mensagem, extra) => new HttpError(status, mensagem, extra);

export function texto(valor, campo, { max = 200, obrigatorio = false } = {}) {
  const s = valor == null ? '' : String(valor).replace(/\s+/g, ' ').trim();
  if (obrigatorio && !s) throw erro(400, `Preencha o campo "${campo}".`);
  if (s.length > max) throw erro(400, `O campo "${campo}" aceita até ${max} caracteres.`);
  return s;
}

export function textoLongo(valor, campo, { max = 4000, obrigatorio = false } = {}) {
  const s = valor == null ? '' : String(valor).trim();
  if (obrigatorio && !s) throw erro(400, `Preencha o campo "${campo}".`);
  if (s.length > max) throw erro(400, `O campo "${campo}" aceita até ${max} caracteres.`);
  return s;
}

export function inteiro(valor, campo, { min = -2147483648, max = 2147483647, obrigatorio = true } = {}) {
  if ((valor === '' || valor == null) && !obrigatorio) return null;
  const n = Number(valor);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw erro(400, `"${campo}" deve ser um número inteiro entre ${min} e ${max}.`);
  }
  return n;
}

export function id(valor, campo = 'Identificador') {
  return inteiro(valor, campo, { min: 1 });
}

export function idOpcional(valor, campo) {
  if (valor === '' || valor == null) return null;
  return id(valor, campo);
}

export const bool = (v) => v === true || v === 'true' || v === 1 || v === '1';

export function email(valor, campo = 'E-mail', { obrigatorio = false } = {}) {
  const s = texto(valor, campo, { max: 254, obrigatorio }).toLowerCase();
  if (s && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw erro(400, `"${campo}" não é um e-mail válido.`);
  return s;
}

export function url(valor, campo = 'Link') {
  const s = texto(valor, campo, { max: 1000 });
  if (!s) return '';
  let u;
  try {
    u = new URL(s);
  } catch {
    throw erro(400, `"${campo}" deve ser um link completo, começando com https://`);
  }
  if (!['http:', 'https:'].includes(u.protocol)) throw erro(400, `"${campo}" deve começar com http:// ou https://`);
  return u.href;
}

export function motivo(valor) {
  const s = texto(valor, 'Motivo', { max: 500 });
  if (s.length < 5) throw erro(400, 'Informe o motivo da alteração (mínimo de 5 caracteres).');
  return s;
}

export function versao(valor) {
  return inteiro(valor, 'Versão', { min: 1 });
}

export function opcao(valor, lista, campo) {
  if (!lista.includes(valor)) throw erro(400, `Valor inválido em "${campo}".`);
  return valor;
}

// CPF ou CNPJ, com dígitos verificadores. Guarda só os números.
export function documento(valor) {
  const d = String(valor || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.length === 11 && cpfValido(d)) return d;
  if (d.length === 14 && cnpjValido(d)) return d;
  throw erro(400, 'CPF ou CNPJ inválido. Confira os números.');
}

function cpfValido(c) {
  if (/^(\d)\1{10}$/.test(c)) return false;
  const dv = (n) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += Number(c[i]) * (n + 1 - i);
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(c[9]) && dv(10) === Number(c[10]);
}

function cnpjValido(c) {
  if (/^(\d)\1{13}$/.test(c)) return false;
  const dv = (n) => {
    const pesos = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const s = pesos.reduce((acc, p, i) => acc + Number(c[i]) * p, 0);
    const r = s % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return dv(12) === Number(c[12]) && dv(13) === Number(c[13]);
}

// Número decimal (aceita "1.234,56" e "1234.56"). Arredonda para "casas" decimais.
export function decimal(valor, campo, { min = 0, max = 999999999, obrigatorio = true, casas = 2 } = {}) {
  if (valor === '' || valor == null) {
    if (!obrigatorio) return null;
    throw erro(400, `Preencha o campo "${campo}".`);
  }
  let s = String(valor).trim().replace(/\s|R\$/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  if (!Number.isFinite(n)) throw erro(400, `"${campo}" deve ser um número.`);
  const f = 10 ** casas;
  const r = Math.round(n * f) / f;
  if (r < min || r > max) throw erro(400, `"${campo}" deve ficar entre ${min} e ${max}.`);
  return r;
}

// Data no formato AAAA-MM-DD.
export function dataISO(valor, campo, { obrigatorio = true } = {}) {
  const s = String(valor ?? '').trim();
  if (!s) {
    if (!obrigatorio) return null;
    throw erro(400, `Preencha o campo "${campo}".`);
  }
  const instante = Date.parse(`${s}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(instante) || new Date(instante).toISOString().slice(0, 10) !== s || s.startsWith('0000-')) {
    throw erro(400, `"${campo}" deve ser uma data válida.`);
  }
  return s;
}

export const hojeISO = () => new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);

export function listaIds(valor, campo) {
  if (!Array.isArray(valor) || !valor.length) throw erro(400, `Escolha ao menos um item em "${campo}".`);
  if (valor.length > 500) throw erro(400, `Itens demais em "${campo}".`);
  return [...new Set(valor.map((v) => id(v, campo)))];
}
