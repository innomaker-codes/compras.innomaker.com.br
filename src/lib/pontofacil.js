// Cliente do PontoFácil, o sistema do totem de ponto com QR (innomaker.chronosagency.cloud), estudado em
// 09/12/2026 pela própria página dele. Login com usuário e senha (sessão em cookie) e as rotas /api:
//   GET  /api/employees          pessoas (id, name, email, role...)
//   GET  /api/records            batidas (id, employee_id, type "Entrada" | "Saída", timestamp em UTC, notes...)
//   POST /api/records/manual     inclui batida: { employee_id, type, timestamp "AAAA-MM-DD HH:MM:00" (Brasília), notes }
//   PUT  /api/records/:id        corrige: { type, timestamp, notes }
//   DELETE /api/records/:id      apaga
// A senha vem do .env do servidor (PONTO_URL, PONTO_USUARIO, PONTO_SENHA) e nunca é gravada no banco.
import { config } from '../config.js';

export const TIPO_DE_LA = { Entrada: 'ENTRADA', Saída: 'SAIDA', Saida: 'SAIDA' };
export const TIPO_PARA_LA = { ENTRADA: 'Entrada', SAIDA: 'Saída' };

export function clientePontoFacil({ url, usuario, senha, fetch: buscar = globalThis.fetch, tempoMs = 30000 }) {
  let cookie = '';
  const endereco = (caminho) => `${url}/api${caminho}`;
  const espera = () => (typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(tempoMs) : undefined);

  async function entrar() {
    const r = await buscar(endereco('/login'), {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ username: usuario, password: senha }), signal: espera(),
    });
    const dados = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`O PontoFácil recusou o login (${dados.error || r.status}). Confira PONTO_USUARIO e PONTO_SENHA no .env do servidor.`);
    if (dados.role && dados.role !== 'admin') throw new Error('O usuário do PontoFácil precisa ser administrador para ler e corrigir as batidas.');
    const brutos = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : [r.headers.get('set-cookie')].filter(Boolean);
    cookie = brutos.map((c) => String(c).split(';')[0]).join('; ');
    if (!cookie) throw new Error('O PontoFácil não devolveu a sessão do login.');
  }

  async function chamar(metodo, caminho, corpo, deNovo = false) {
    if (!cookie) await entrar();
    let r;
    try {
      r = await buscar(endereco(caminho), {
        method: metodo,
        headers: { Cookie: cookie, Accept: 'application/json', ...(corpo ? { 'Content-Type': 'application/json' } : {}) },
        body: corpo ? JSON.stringify(corpo) : undefined, signal: espera(),
      });
    } catch (e) {
      throw new Error(`Não deu para falar com o PontoFácil (${e.name === 'TimeoutError' ? 'demorou demais' : e.message}).`);
    }
    if (r.status === 401 && !deNovo) { cookie = ''; return chamar(metodo, caminho, corpo, true); }
    const dados = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`O PontoFácil respondeu: ${dados.error || `erro ${r.status}`}.`);
    return dados;
  }

  return {
    pessoas: () => chamar('GET', '/employees'),
    batidas: () => chamar('GET', '/records'),
    incluir: (b) => chamar('POST', '/records/manual', b),
    corrigir: (idLa, b) => chamar('PUT', `/records/${idLa}`, b),
    apagar: (idLa) => chamar('DELETE', `/records/${idLa}`),
  };
}

// Cliente com o .env (null quando a integração está desligada). Um só por processo, para reaproveitar a sessão.
let unico = null;
let chaveUnico = '';
export function clienteConfigurado() {
  const { url, usuario, senha } = config.ponto;
  if (!url || !usuario || !senha) return null;
  const chave = `${url}|${usuario}|${senha}`;
  if (!unico || chave !== chaveUnico) { unico = clientePontoFacil({ url, usuario, senha }); chaveUnico = chave; }
  return unico;
}

// Momento (UTC) → dia e hora em Brasília (sem horário de verão desde 2019).
export function emBrasilia(momento) {
  const d = new Date(new Date(momento).getTime() - 3 * 3600 * 1000).toISOString();
  return { data: d.slice(0, 10), hora: d.slice(11, 16) };
}
