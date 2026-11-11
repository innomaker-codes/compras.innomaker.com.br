// Identidade e permissões.
//
// Produção (AUTH_MODE=proxy): o Authelia autentica e o proxy (Caddy, Nginx ou Traefik)
// repassa Remote-Email, Remote-Name e Remote-Groups. O sistema não guarda senha nenhuma.
// O app NUNCA pode ficar acessível sem passar pelo proxy; para reforçar, o proxy pode
// enviar um segredo (PROXY_SHARED_SECRET) que o app confere em toda requisição.
//
// Teste (AUTH_MODE=dev): a pessoa é escolhida num seletor na tela (cookie "dev_email").
import crypto from 'node:crypto';
import { config, modoDev } from '../config.js';
import { obterBanco } from '../db/index.js';
import { erro } from './http.js';

export const AREAS = [
  { id: 'solicitacao', nome: 'Solicitação' },
  { id: 'minhas', nome: 'Minhas solicitações' },
  { id: 'suprimentos', nome: 'Suprimentos' },
  { id: 'estoque', nome: 'Estoque' },
  { id: 'financeiro', nome: 'Financeiro' },
  { id: 'consulta', nome: 'Consulta' },
  { id: 'adm', nome: 'ADM' },
];
export const IDS_AREAS = AREAS.map((a) => a.id);
const PADRAO = ['solicitacao', 'minhas'];

// Cabeçalhos HTTP chegam como latin1; o Authelia envia UTF-8 (nomes com acento).
function lerCabecalho(v) {
  if (!v) return '';
  const s = Array.isArray(v) ? v[0] : String(v);
  try {
    return Buffer.from(s, 'latin1').toString('utf8').trim();
  } catch {
    return s.trim();
  }
}

function lerCookie(cabecalhoCookie, nome) {
  const m = String(cabecalhoCookie || '').match(new RegExp(`(?:^|;\\s*)${nome}=([^;]*)`));
  return m ? decodeURIComponent(m[1]) : '';
}

function iguais(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// Descobre quem está chamando, a partir dos cabeçalhos (vale para HTTP e para o Socket.IO).
export function identificar(headers) {
  if (modoDev) {
    const email = (lerCookie(headers.cookie, 'dev_email') || config.emailPadraoDev || config.emailsAdm[0] || '').toLowerCase();
    if (!email) return null;
    return { email, nome: '', grupos: [] };
  }
  if (config.segredoProxy && !iguais(headers['x-proxy-secret'] || '', config.segredoProxy)) return null;
  const email = lerCabecalho(headers['remote-email']).toLowerCase();
  if (!email) return null;
  return {
    email,
    nome: lerCabecalho(headers['remote-name']),
    grupos: lerCabecalho(headers['remote-groups']).split(',').map((g) => g.trim()).filter(Boolean),
  };
}

// Encontra a pessoa no banco; no primeiro acesso cria com Solicitação + Minhas solicitações.
export async function carregarUsuario(ident) {
  const db = await obterBanco();
  let u = (await db.query('select * from usuarios where lower(email) = $1', [ident.email])).rows[0];
  const ehAdmInicial = config.emailsAdm.includes(ident.email);
  if (!u) {
    const perms = ehAdmInicial ? [...PADRAO, 'adm'] : PADRAO;
    const nome = ident.nome || ident.email.split('@')[0];
    u = (await db.query(
      `insert into usuarios (email, nome, permissoes, grupos, primeiro_acesso, ultimo_acesso)
       values ($1, $2, $3, $4, now(), now())
       on conflict ((lower(email))) do update set ultimo_acesso = now()
       returning *`,
      [ident.email, nome, perms, ident.grupos],
    )).rows[0];
    return u;
  }
  // Atualiza nome/grupos vindos do Authelia e o último acesso (no máximo a cada 10 min).
  const mudouNome = ident.nome && ident.nome !== u.nome;
  const mudouGrupos = !modoDev && JSON.stringify(ident.grupos) !== JSON.stringify(u.grupos || []);
  const antigo = !u.ultimo_acesso || Date.now() - new Date(u.ultimo_acesso).getTime() > 10 * 60 * 1000;
  if (mudouNome || mudouGrupos || antigo) {
    u = (await db.query(
      `update usuarios set nome = $2, grupos = $3, ultimo_acesso = now(),
         primeiro_acesso = coalesce(primeiro_acesso, now())
       where id = $1 returning *`,
      [u.id, mudouNome ? ident.nome : u.nome, modoDev ? u.grupos : ident.grupos],
    )).rows[0];
  }
  return u;
}

export function publico(u) {
  return {
    id: u.id,
    email: u.email,
    nome: u.nome,
    permissoes: u.permissoes,
    adm: u.permissoes.includes('adm'),
    ativo: u.ativo,
  };
}

export async function autenticar(req, _res, next) {
  const ident = identificar(req.headers);
  if (!ident) {
    throw erro(401, modoDev
      ? 'Escolha uma pessoa de teste no topo da tela.'
      : 'Sessão não identificada. Recarregue a página para entrar novamente.');
  }
  const u = await carregarUsuario(ident);
  if (!u.ativo) throw erro(403, 'Seu acesso ao sistema está desativado. Fale com o administrador.');
  req.user = publico(u);
  next();
}

// Permite se a pessoa tem QUALQUER uma das áreas informadas (ADM pode tudo).
export function pode(user, ...areas) {
  return user.adm || areas.some((a) => user.permissoes.includes(a));
}

export function exigir(...areas) {
  return (req, _res, next) => {
    if (!pode(req.user, ...areas)) throw erro(403, 'Você não tem permissão para esta ação.');
    next();
  };
}
