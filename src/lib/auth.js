// Identidade e permissões.
//
// Produção (AUTH_MODE=proxy): o Authelia autentica e o proxy (Caddy, Nginx ou Traefik)
// repassa Remote-Email, Remote-Name e Remote-Groups. O sistema não guarda senha nenhuma.
// O app NUNCA pode ficar acessível sem passar pelo proxy; para reforçar, o proxy pode
// enviar um segredo (PROXY_SHARED_SECRET) que o app confere em toda requisição.
//
// Teste (AUTH_MODE=dev): a pessoa é escolhida num seletor na tela (cookie "dev_email");
// os grupos do Authelia são simulados pelo campo "grupos" de cada pessoa.
//
// Áreas de cada pessoa = áreas dos grupos do Authelia + áreas extras dadas em ADM > Acessos
// + Consulta para quem é Gerente ou Diretor de algum centro de custo ativo.
// Sem o grupo "funcionarios", a pessoa não entra.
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

// Áreas liberadas por cada grupo do Authelia.
export function areasDosGrupos() {
  const g = config.grupos;
  return {
    [g.funcionarios.toLowerCase()]: ['solicitacao', 'minhas'],
    [g.admin.toLowerCase()]: ['adm'],
    [g.financeiro.toLowerCase()]: ['financeiro', 'consulta'],
    [g.suprimentos.toLowerCase()]: ['suprimentos', 'consulta'],
  };
}
export const GRUPOS_CONHECIDOS = () => Object.keys(areasDosGrupos());

const normalGrupos = (grupos) => (grupos || []).map((x) => String(x).trim().toLowerCase());
export const temFuncionarios = (grupos) => normalGrupos(grupos).includes(config.grupos.funcionarios.toLowerCase());

// Áreas efetivas da pessoa, na ordem das áreas.
export function permissoesEfetivas(u, aprova = false) {
  const mapa = areasDosGrupos();
  const set = new Set(u.permissoes || []);
  for (const g of normalGrupos(u.grupos)) (mapa[g] || []).forEach((a) => set.add(a));
  if (aprova) set.add('consulta');
  return IDS_AREAS.filter((a) => set.has(a));
}

// Pessoas ativas com uma área (pelos grupos ou extra). Usada para avisos.
export async function idsComArea(q, area) {
  const r = await q.query('select id, grupos, permissoes from usuarios where ativo');
  return r.rows.filter((u) => permissoesEfetivas(u).includes(area)).map((u) => u.id);
}

// No primeiro acesso: só as áreas extras (o resto vem dos grupos). ADMIN_EMAILS recebe ADM como extra.
const PADRAO = [];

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
    // No teste, quem entra pela primeira vez recebe o grupo funcionarios simulado.
    if (modoDev && !ident.grupos.length) ident.grupos = [config.grupos.funcionarios];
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

export function publico(u, aprova = false) {
  const permissoes = permissoesEfetivas(u, aprova);
  return {
    id: u.id,
    email: u.email,
    nome: u.nome,
    permissoes,
    extras: u.permissoes,
    grupos: u.grupos || [],
    adm: permissoes.includes('adm'),
    ativo: u.ativo,
  };
}

// Gerente ou Diretor de algum centro de custo ativo (ganha Consulta).
export async function ehAprovador(usuarioId) {
  const db = await obterBanco();
  return Boolean((await db.query(
    'select 1 from centros_custo where ativo and (gerente_id = $1 or diretor_id = $1) limit 1', [usuarioId],
  )).rows[0]);
}

export const MSG_SEM_GRUPO = () => `Seu usuário não está no grupo "${config.grupos.funcionarios}" do Authelia. Peça ao administrador para incluir você nesse grupo.`;

export async function autenticar(req, _res, next) {
  const ident = identificar(req.headers);
  if (!ident) {
    throw erro(401, modoDev
      ? 'Escolha uma pessoa de teste no topo da tela.'
      : 'Sessão não identificada. Recarregue a página para entrar novamente.');
  }
  const u = await carregarUsuario(ident);
  if (!u.ativo) throw erro(403, 'Seu acesso ao sistema está desativado. Fale com o administrador.');
  // Todo mundo precisa do grupo funcionarios; os demais grupos vão liberando as outras áreas.
  if (!temFuncionarios(u.grupos)) throw erro(403, MSG_SEM_GRUPO(), { semGrupo: true });
  req.user = publico(u, await ehAprovador(u.id));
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
