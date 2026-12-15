// Identidade e permissões.
//
// Produção (AUTH_MODE=authelia, como o vagas): o app lê o cookie do Authelia e pergunta
// ao Authelia quem é a pessoa e em quais grupos está. Não precisa de middleware no Traefik.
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
import { config, modoDev, modoAuthelia } from '../config.js';
import { obterBanco, comoUsuario } from '../db/index.js';
import { erro } from './http.js';
import { garantirFuncionarios } from './rh-funcionarios.js';

export const AREAS = [
  { id: 'solicitacao', nome: 'Solicitação' },
  { id: 'minhas', nome: 'Minhas solicitações' },
  { id: 'suprimentos', nome: 'Suprimentos' },
  { id: 'estoque', nome: 'Estoque' },
  { id: 'manutencao', nome: 'Manutenção (técnico)' },
  { id: 'engenharia', nome: 'Engenharia' },
  { id: 'rh', nome: 'RH' },
  { id: 'financeiro', nome: 'Financeiro' },
  { id: 'consulta', nome: 'Consulta' },
  { id: 'adm', nome: 'ADM' },
];
export const IDS_AREAS = AREAS.map((a) => a.id);

// Áreas liberadas por cada grupo do Authelia. Dois papéis podem usar o mesmo grupo: as áreas se somam.
export function areasDosGrupos() {
  const g = config.grupos;
  const mapa = {};
  const dar = (grupo, areas) => { const k = grupo.toLowerCase(); mapa[k] = [...new Set([...(mapa[k] || []), ...areas])]; };
  dar(g.funcionarios, ['solicitacao', 'minhas']);
  dar(g.admin, ['adm']);
  dar(g.financeiro, ['financeiro', 'consulta']);
  dar(g.suprimentos, ['suprimentos', 'consulta']);
  dar(g.manutencao, ['manutencao']);
  dar(g.engenharia, ['engenharia']);
  dar(g.rh, ['rh']);
  return mapa;
}
export const GRUPOS_CONHECIDOS = () => Object.keys(areasDosGrupos());
// Áreas que todo funcionário já tem pelo grupo obrigatório: não são oferecidas nem guardadas como extra.
export const AREAS_DE_TODOS = ['solicitacao', 'minhas'];
// Grupos do Authelia na ordem em que aparecem em ADM › Acessos (a tabela sai do mesmo mapa de areasDosGrupos).
export const GRUPOS_EM_ORDEM = ['funcionarios', 'admin', 'financeiro', 'suprimentos', 'manutencao', 'engenharia', 'rh'];

const normalGrupos = (grupos) => (grupos || []).map((x) => String(x).trim().toLowerCase());
export const temFuncionarios = (grupos) => normalGrupos(grupos).includes(config.grupos.funcionarios.toLowerCase());

// Áreas efetivas da pessoa, na ordem das áreas (dos grupos do login e das extras dadas pelo ADM).
// Ser Gerente, Diretor ou substituto não dá área: dá os centros de que a pessoa cuida (ver centrosQueCuida).
export function permissoesEfetivas(u) {
  const mapa = areasDosGrupos();
  const set = new Set(u.permissoes || []);
  for (const g of normalGrupos(u.grupos)) (mapa[g] || []).forEach((a) => set.add(a));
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

// Valor cru do cookie, como o vagas: o cookie do Authelia é repassado ao Authelia exatamente
// como veio (decodificar quebrava com "URI malformed" e o login dava "Erro interno").
function lerCookie(cabecalhoCookie, nome) {
  for (const parte of String(cabecalhoCookie || '').split(/;\s*/)) {
    const i = parte.indexOf('=');
    if (i > 0 && parte.slice(0, i).trim() === nome) return parte.slice(i + 1).trim();
  }
  return '';
}

function decodificar(v) {
  try {
    return decodeURIComponent(v);
  } catch {
    return '';
  }
}

function iguais(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// ---- Modo authelia (igual ao vagas): o app consulta o Authelia com o cookie de sessão. ----
// O cookie "authelia_session" vale para *.innomaker.com.br. O Authelia responde 200 com
// Remote-User/Remote-Groups/Remote-Name/Remote-Email quando há login, 401 quando não há
// e 403 quando as regras negam. Cabeçalhos Remote-* enviados pelo navegador são ignorados.
const cacheAuthelia = new Map(); // hash do cookie -> { exp, valor }
const TTL_OK_MS = 60 * 1000;
const TTL_OUTROS_MS = 10 * 1000;

export const urlLoginAuthelia = () => `${config.authelia.url}/?rd=${encodeURIComponent(`${config.urlBase}/`)}`;
export const urlSairAuthelia = () => `${config.authelia.url}/logout?rd=${encodeURIComponent(`${config.urlBase}/`)}`;

export class ErroAuthelia extends Error {}

async function consultarAuthelia(headers) {
  const valorCookie = lerCookie(headers.cookie, config.authelia.cookie);
  if (!valorCookie) return null;
  const chave = crypto.createHash('sha256').update(valorCookie).digest('hex');
  const salvo = cacheAuthelia.get(chave);
  if (salvo && salvo.exp > Date.now()) return salvo.valor;

  const destino = new URL(`${config.urlBase}/`);
  const cab = {
    Cookie: `${config.authelia.cookie}=${valorCookie}`,
    Accept: 'application/json',
    // /api/authz/auth-request lê X-Original-*; /api/authz/forward-auth lê X-Forwarded-*.
    'X-Original-URL': destino.href,
    'X-Original-Method': 'GET',
    'X-Forwarded-Method': 'GET',
    'X-Forwarded-Proto': destino.protocol.replace(':', ''),
    'X-Forwarded-Host': destino.host,
    'X-Forwarded-Uri': '/',
  };
  // X-Real-Ip é escrito pelo Traefik com o IP real (não aceita o que o navegador mandar).
  const ip = lerCabecalho(headers['x-real-ip']);
  if (ip) cab['X-Forwarded-For'] = ip;

  let r;
  try {
    r = await fetch(config.authelia.urlInterna + config.authelia.caminho, {
      method: 'GET', redirect: 'manual', headers: cab, signal: AbortSignal.timeout(8000),
    });
  } catch (e) {
    console.error(`[login] Authelia em ${config.authelia.urlInterna} não respondeu: ${e.cause?.code || e.cause?.message || e.message}`);
    throw new ErroAuthelia('Não foi possível falar com o servidor de login (Authelia). Tente de novo em instantes.');
  }

  let valor = null;
  if (r.status === 200) {
    const email = lerCabecalho(r.headers.get('remote-email')).split(',')[0].trim().toLowerCase();
    if (email) {
      valor = {
        email,
        nome: lerCabecalho(r.headers.get('remote-name')),
        grupos: lerCabecalho(r.headers.get('remote-groups')).split(',').map((g) => g.trim()).filter(Boolean),
      };
    } else {
      console.error('[login] Authelia respondeu 200 sem Remote-Email: confira se a conta tem e-mail no lldap.');
    }
  } else if (r.status === 403) {
    // Logado no Authelia, mas as regras de acesso dele negam este endereço. Não é "falta de login":
    // mandar para o login de novo faria a tela ficar indo e voltando.
    console.error(`[login] Authelia negou o acesso a ${destino.href} (403). Confira as regras de acesso (access_control) do Authelia.`);
    valor = { negado: true };
  } else if (r.status === 401 || r.status === 302) {
    // Com cookie e mesmo assim sem sessão: se repetir logo depois do login, a tela ficaria indo e voltando.
    console.error(`[login] Authelia respondeu ${r.status} para um cookie de sessão (sessão expirada ou cookie não vale para ${destino.host}).`);
  } else {
    console.error(`[login] Authelia respondeu ${r.status} em ${config.authelia.urlInterna + config.authelia.caminho}.`);
  }
  cacheAuthelia.set(chave, { exp: Date.now() + (valor && !valor.negado ? TTL_OK_MS : TTL_OUTROS_MS), valor });
  if (cacheAuthelia.size > 1000) {
    const agora = Date.now();
    for (const [k, v] of cacheAuthelia) if (v.exp < agora) cacheAuthelia.delete(k);
  }
  return valor;
}

// Descobre quem está chamando, a partir dos cabeçalhos (vale para HTTP e para o Socket.IO).
export async function identificar(headers) {
  if (modoAuthelia) return consultarAuthelia(headers);
  if (modoDev) {
    const email = (decodificar(lerCookie(headers.cookie, 'dev_email')) || config.emailPadraoDev || config.emailsAdm[0] || '').toLowerCase();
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
    // Todo login é funcionário: a ficha nasce em branco para o RH preencher. Nunca impede o login.
    await garantirFuncionarios(db, u.id).catch((e) => console.error('[rh] ficha do novo login:', e.message));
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

// O antigo grupo de teste não concede acesso ao Financeiro oficial.
// cuida: centros de custo de que a pessoa cuida (Gerente, Diretor ou substituto de um deles).
// equipe: centros em cuja equipe a pessoa foi incluída (Engenharia › Projetos › Funcionários, 15/12/2026).
export function publico(u, cuida = [], equipe = []) {
  const permissoes = permissoesEfetivas(u);
  return {
    id: u.id,
    email: u.email,
    nome: u.nome,
    permissoes,
    extras: u.permissoes,
    grupos: u.grupos || [],
    adm: permissoes.includes('adm'),
    ativo: u.ativo,
    cuida: cuida.map((c) => c.id),
    aprova: cuida.some((c) => c.ativo),
    equipe,
  };
}

export async function centrosDaEquipe(usuarioId) {
  const db = await obterBanco();
  return (await db.query('select centro_id from centro_equipe where usuario_id = $1', [usuarioId])).rows.map((r) => r.centro_id);
}

// Centros de custo de que a pessoa cuida: é o Gerente (ou Gestor) ou o Diretor, ou substitui hoje
// quem é. Gerente, Diretor e substituto veem pedidos, compras e números só destes centros.
export async function centrosQueCuida(usuarioId) {
  const db = await obterBanco();
  return (await db.query(
    'select id, ativo from centros_custo where pode_aprovar_por(gerente_id, $1) or pode_aprovar_por(diretor_id, $1)', [usuarioId],
  )).rows;
}

export const MSG_SEM_GRUPO = () => `Seu usuário não está no grupo "${config.grupos.funcionarios}" do Authelia. Peça ao administrador para incluir você nesse grupo.`;

export async function autenticar(req, _res, next) {
  let ident;
  try {
    ident = await identificar(req.headers);
  } catch (e) {
    if (e instanceof ErroAuthelia) throw erro(503, e.message);
    throw e;
  }
  if (ident?.negado) {
    throw erro(403, 'O login da Innomaker (Authelia) não liberou o acesso a este sistema para a sua conta. Avise o administrador.', { semGrupo: true });
  }
  if (!ident) {
    if (modoAuthelia) throw erro(401, 'Faça login para entrar no sistema.', { loginUrl: urlLoginAuthelia() });
    throw erro(401, modoDev
      ? 'Escolha uma pessoa de teste no topo da tela.'
      : 'Sessão não identificada. Recarregue a página para entrar novamente.');
  }
  const u = await carregarUsuario(ident);
  if (!u.ativo) throw erro(403, 'Seu acesso ao sistema está desativado. Fale com o administrador.');
  // Todo mundo precisa do grupo funcionarios; os demais grupos vão liberando as outras áreas.
  if (!temFuncionarios(u.grupos)) throw erro(403, MSG_SEM_GRUPO(), { semGrupo: true });
  req.user = publico(u, await centrosQueCuida(u.id), await centrosDaEquipe(u.id));
  // Daqui em diante, toda consulta ao banco roda com a identidade da pessoa (RLS).
  comoUsuario({ usuarioId: u.id, areas: req.user.permissoes }, next);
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
