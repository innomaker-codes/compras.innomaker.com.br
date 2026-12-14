// Cliente do PontoFácil, o sistema do totem de ponto com QR (innomaker.chronosagency.cloud), estudado em
// 09/12/2026 pela própria página dele. Login com usuário e senha (sessão em cookie) e as rotas /api:
//   GET  /api/employees          pessoas (id, name, email, role...)
//   GET  /api/records            batidas (id, employee_id, type "Entrada" | "Saída", timestamp em UTC, notes...)
//   POST /api/records/manual     inclui batida: { employee_id, type, timestamp "AAAA-MM-DD HH:MM:00" (Brasília), notes }
//   PUT  /api/records/:id        corrige: { type, timestamp, notes }
//   DELETE /api/records/:id      apaga
// A senha vem do .env do servidor (PONTO_URL, PONTO_USUARIO, PONTO_SENHA) e nunca é gravada no banco.
import { config } from '../config.js';
import { clientePontoFacil } from './pontofacil-cliente.js';

export const TIPO_DE_LA = { Entrada: 'ENTRADA', Saída: 'SAIDA', Saida: 'SAIDA' };
export const TIPO_PARA_LA = { ENTRADA: 'Entrada', SAIDA: 'Saída' };

export { clientePontoFacil } from './pontofacil-cliente.js';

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
