// Regras de negócio usadas por mais de um módulo.
import { erro } from './http.js';
import {CATEGORIAS_SERVICO} from '../../public/js/classificacao-item.js';

export const ESTADOS_ITEM = {
  RASCUNHO: 'Rascunho',
  AGUARDANDO_NECESSIDADE: 'Aguardando necessidade (Gerente)',
  AGUARDANDO_DIRETOR_NECESSIDADE: 'Aguardando necessidade (Diretor)',
  CORRECAO_SOLICITACAO: 'Devolvido ao solicitante',
  NAO_ENVIADO: 'Em cotação',
  NOVA_COTACAO: 'Nova cotação',
  AGUARDANDO_GESTOR: 'Cotação com o Gerente',
  AGUARDANDO_DIRETOR: 'Cotação com o Diretor',
  APROVADO: 'Aprovado para compra',
  RECUSADO: 'Recusado',
  CANCELADO: 'Cancelado',
};

// Quem decide em cada estado e qual é o próximo passo ao aprovar.
export const ETAPAS_ITEM = {
  AGUARDANDO_NECESSIDADE: { etapa: 'NECESSIDADE_GERENTE', papel: 'gerente', comercial: false },
  // Etapa antiga (o Diretor não aprova mais a necessidade): só para itens que ainda estejam nela.
  AGUARDANDO_DIRETOR_NECESSIDADE: { etapa: 'NECESSIDADE_DIRETOR', papel: 'diretor', comercial: false, proximo: 'NAO_ENVIADO' },
  AGUARDANDO_GESTOR: { etapa: 'COMERCIAL_GERENTE', papel: 'gerente', comercial: true, proximo: 'AGUARDANDO_DIRETOR' },
  AGUARDANDO_DIRETOR: { etapa: 'COMERCIAL_DIRETOR', papel: 'diretor', comercial: true, proximo: 'APROVADO' },
};
export const ESTADOS_APROVACAO = Object.keys(ETAPAS_ITEM);
export const ESTADOS_FINAIS = ['RECUSADO', 'CANCELADO'];

// Item de serviço (somente pela categoria): é comprado como qualquer item, mas não
// entra no estoque. Em vez de chegada e inspeção, quem pediu confirma que o serviço foi prestado.
export {CATEGORIA_SERVICO,UNIDADE_SERVICO,ehServico} from '../../public/js/classificacao-item.js';
export const SERVICO_SQL = (i = 'i') => `(${i}.categoria in (${CATEGORIAS_SERVICO.map(c=>`'${c}'`).join(',')}))`;

export async function centroOu404(q, centroId) {
  const c = (await q.query('select * from centros_custo where id = $1', [centroId])).rows[0];
  if (!c) throw erro(404, 'Centro de custo não encontrado.');
  return c;
}

export async function projetoOu404(q, centroId) {
  const c = await centroOu404(q, centroId);
  if (c.tipo !== 'PROJETO') throw erro(400, 'A lista de materiais existe só para projetos.');
  return c;
}

// Pode editar a lista de materiais: Gerente ou Diretor do projeto, ou ADM.
export const editaLista = (user, c) => user.adm || [c.gerente_id, c.diretor_id].includes(user.id);

// Quem pode pedir compra para um centro de custo: qualquer funcionário, em qualquer área ou projeto
// ativo. Item digitado num projeto entra como não previsto e passa pela aprovação do Gerente e do
// Diretor. Itens da lista de materiais: o grupo do projeto pede (sempre com a aprovação do Gerente).
export function podePedirNoCentro(_user, c) {
  return Boolean(c.ativo ?? true);
}

// Pedir itens da lista prevista do projeto: quem está no grupo do Authelia "Projeto_<nome do projeto>"
// (ou no grupo informado no cadastro) ou na equipe do projeto, além do Gerente, Diretor e ADM.
// Maiúsculas, acentos e espaços no nome do grupo não importam.
export const normalizarGrupo = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export const grupoDoProjeto = (c) => c.grupo_acesso || `Projeto_${c.nome}`;
export const noGrupoDoProjeto = (grupos, c) => {
  const alvo = normalizarGrupo(grupoDoProjeto(c));
  return (grupos || []).some((g) => normalizarGrupo(g) === alvo);
};
// Equipe do projeto (15/12/2026): o Gerente ou o Diretor inclui a pessoa sem precisar do grupo do login.
// user.equipe = centros em que a pessoa está na equipe (vem do login, a cada requisição).
export const naEquipe = (user, c) => (user.equipe || []).includes(Number(c.id));
export function podeUsarListaPrevista(user, c) {
  if (c.tipo !== 'PROJETO') return false;
  if (editaLista(user, c)) return true;
  return naEquipe(user, c) || noGrupoDoProjeto(user.grupos, c);
}

// Quem vê o projeto em Minhas › Serviços: o ADM (todos), o Gerente e o Diretor do
// projeto e quem está na equipe ou no grupo do projeto no login da Innomaker. Os números ficam para veProjeto.
// Projeto desativado: só o ADM, o Gerente e o Diretor continuam vendo; o grupo do projeto deixa de ver.
export const acessaProjeto = (user, c) => (c.ativo === false ? editaLista(user, c) : podeUsarListaPrevista(user, c));
// Cuida do centro: Gerente, Diretor ou substituto de um deles hoje (lista vinda do login), ou ADM.
export const cuidaDoCentro = (user, centroId) => Boolean(user.adm || (user.cuida || []).includes(Number(centroId)));
// Abrir o projeto: quem acessa (acima) e, só para ler, o substituto do Gerente ou do Diretor.
export function exigirAcessoProjeto(user, c) {
  if (!acessaProjeto(user, c) && !cuidaDoCentro(user, c.id)) {
    if (c.ativo === false) throw erro(403, `O projeto ${c.nome} foi desativado: só o ADM, o Gerente e o Diretor do projeto continuam vendo.`);
    throw erro(403, `Você não está na equipe do projeto ${c.nome}. Peça ao Gerente ou ao Diretor do projeto para incluir você.`);
  }
}

// Funcionário do projeto (no grupo, sem ser Gerente, Diretor ou ADM): inclui e importa materiais
// (o Gerente é avisado), edita e cancela só os que ele incluiu, e vê os preços da lista. Os pedidos
// de compra e de cotação dele sempre passam pelo Gerente.
export const funcionarioDoProjeto = (user, c) => acessaProjeto(user, c) && !editaLista(user, c);
export const mexeNoMaterial = (user, c, m) => editaLista(user, c) || (acessaProjeto(user, c) && m.criado_por === user.id);

// Decide no projeto (fecha a lista prevista, decide pedidos de cotação): o Gerente e o Diretor, e o ADM.
export const veProjeto = (user, c) => Boolean(user.adm || [c.gerente_id, c.diretor_id].includes(user.id));
// Regra única de quem VÊ os números de um centro de custo (orçado, revisões, realizado, resumo, teto,
// voucher, dashboard, visão do cliente), só para ler: o ADM e o Financeiro veem todos; o Gerente, o
// Diretor e o substituto deles, só os centros de que cuidam. Suprimentos e Consulta veem pedidos e
// compras, não os números do projeto. Os preços da lista o grupo do projeto também vê.
export const AREAS_VEEM_NUMEROS = ['financeiro'];
export const veNumeros = (user, c) => Boolean(user.adm || (user.permissoes || []).some((a) => AREAS_VEEM_NUMEROS.includes(a))
  || [c.gerente_id, c.diretor_id].includes(user.id) || cuidaDoCentro(user, c.id));
export function exigirVerProjeto(user, c) {
  if (!veNumeros(user, c)) throw erro(403, 'Só quem cuida deste centro de custo (Gerente, Diretor ou o substituto deles), o Financeiro e o ADM veem os números.');
}
// Quem vê todos os pedidos e compras: Suprimentos, Consulta, Financeiro e Estoque (e o ADM).
export const AREAS_VEEM_PEDIDOS = ['suprimentos', 'consulta', 'financeiro', 'estoque'];
// Pedidos que os demais veem: os que pediram e os dos centros de que cuidam (algum item no centro).
// p = apelido da tabela pedidos; uid e cuida = parâmetros ($n) com o id da pessoa e a lista de centros.
export const PEDIDO_VISIVEL_SQL = (p, uid, cuida) => `(${p}.solicitante_id = ${uid} or ${p}.centro_id = any(${cuida}::int[])
  or exists (select 1 from pedido_itens iv where iv.pedido_id = ${p}.id and iv.centro_id = any(${cuida}::int[])))`;

// Situação da lista prevista: ABERTA (em edição), EM_APROVACAO ou APROVADA.
export async function situacaoLista(q, centroId) {
  const vigente = (await q.query(
    `select * from fechamentos where centro_id = $1 and estado in ('AGUARDANDO_GERENTE', 'AGUARDANDO_DIRETOR', 'APROVADO')`,
    [centroId],
  )).rows[0] || null;
  let estado = 'ABERTA';
  if (vigente) estado = vigente.estado === 'APROVADO' ? 'APROVADA' : 'EM_APROVACAO';
  return { estado, vigente };
}

export async function registrarDecisao(q, { entidade, entidadeId, etapa, resultado, motivo = '', destino = '', usuarioId }) {
  await q.query(
    `insert into decisoes (entidade, entidade_id, etapa, resultado, motivo, destino, usuario_id)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [entidade, entidadeId, etapa, resultado, motivo, destino, usuarioId],
  );
}

export function idAprovador(centro, papel) {
  return papel === 'diretor' ? centro.diretor_id : centro.gerente_id;
}

// ---------------- Quem aprova o item agora ----------------
// Quem pediu nunca aprova o próprio pedido (sobe um nível):
//  - etapa do Gerente, e quem pediu é o Gerente: aprova o Diretor, sem o atalho da alçada;
//  - etapa do Diretor, e quem pediu é o Diretor (ou é Gerente e Diretor do centro): aprova o ADM.
// papel: 'gerente', 'diretor' ou 'adm'; id null em 'adm' (ou quando o centro está sem a pessoa).
// pulaGerente: a etapa era do Gerente que pediu; aprovar vale pelas duas etapas.
export const ETAPAS_DO_GERENTE = ['AGUARDANDO_NECESSIDADE', 'AGUARDANDO_GESTOR'];
export function aprovadorItem(centro, estado, solicitanteId) {
  const doGerente = ETAPAS_DO_GERENTE.includes(estado);
  if (doGerente && centro.gerente_id !== solicitanteId) return { id: centro.gerente_id || null, papel: 'gerente', pulaGerente: false };
  const diretorLivre = centro.diretor_id ? centro.diretor_id !== solicitanteId : !doGerente && centro.gerente_id !== solicitanteId;
  if (diretorLivre) return { id: centro.diretor_id || null, papel: 'diretor', pulaGerente: doGerente };
  return { id: null, papel: 'adm', pulaGerente: doGerente };
}
// O mesmo em SQL (aliases i = pedido_itens, c = centros_custo, p = pedidos): 'G', 'D' ou 'A' (ADM).
const ETAPAS_DO_GERENTE_SQL = `('AGUARDANDO_NECESSIDADE', 'AGUARDANDO_GESTOR')`;
export const ESTADOS_APROVACAO_SQL = `('AGUARDANDO_NECESSIDADE', 'AGUARDANDO_GESTOR', 'AGUARDANDO_DIRETOR_NECESSIDADE', 'AGUARDANDO_DIRETOR')`;
export const QUEM_APROVA_ITEM_SQL = `(case
  when i.estado in ${ETAPAS_DO_GERENTE_SQL} and c.gerente_id is distinct from p.solicitante_id then 'G'
  when c.diretor_id is not null and c.diretor_id <> p.solicitante_id then 'D'
  when c.diretor_id is null and i.estado not in ${ETAPAS_DO_GERENTE_SQL} and c.gerente_id is distinct from p.solicitante_id then 'D'
  else 'A' end)`;
export const APROVADOR_ITEM_SQL = `(case ${QUEM_APROVA_ITEM_SQL} when 'G' then c.gerente_id when 'D' then c.diretor_id end)`;
// Itens que esperam a decisão desta pessoa ($u = id, $adm = é ADM). Nunca os que ela mesma pediu.
export const ITEM_AGUARDA_SQL = (u, adm) => `(i.estado in ${ESTADOS_APROVACAO_SQL} and p.solicitante_id <> ${u}
  and (pode_aprovar_por(${APROVADOR_ITEM_SQL}, ${u}) or (${adm} and ${QUEM_APROVA_ITEM_SQL} = 'A')))`;

// ---------------- Substituto nas férias ----------------
// Durante o período, o substituto também aprova no lugar do titular; os dois recebem os avisos.
export async function podeAprovarPor(q, titularId, userId) {
  if (!titularId || !userId) return false;
  if (titularId === userId) return true;
  return (await q.query('select pode_aprovar_por($1, $2) as ok', [titularId, userId])).rows[0].ok;
}
export async function substitutosDe(q, titularId) {
  if (!titularId) return [];
  return (await q.query(
    'select substituto_id from delegacoes where ativo and usuario_id = $1 and current_date between inicio and fim', [titularId],
  )).rows.map((r) => r.substituto_id);
}
// Os titulares e os substitutos de hoje (para os avisos).
export async function comSubstitutos(q, ids) {
  const todos = [];
  for (const i of ids.filter(Boolean)) todos.push(i, ...await substitutosDe(q, i));
  return [...new Set(todos)];
}
// Texto para o histórico quando quem decide é o substituto.
export async function comoSubstituto(q, titularId, userId) {
  if (!titularId || titularId === userId) return '';
  const nome = (await q.query('select nome from usuarios where id = $1', [titularId])).rows[0]?.nome || 'titular';
  return `Decidido como substituto de ${nome}. `;
}

// Custos realizados por centro de custo: compras, reembolsos pagos (sem compra vinculada,
// para não contar duas vezes) e material retirado do estoque para o centro (quando não foi
// comprado pelo próprio centro).
export const CUSTOS_SQL = `
  select i.centro_id, c.data_compra as data, i.categoria, i.tipo as origem,
         (c.valor_total - coalesce((select sum(d.valor) from devolucoes_fornecedor d where d.compra_id = c.id), 0))::numeric as valor
    from compras c join pedido_itens i on i.id = c.item_id
   where c.situacao <> 'CANCELADO'
  union all
  select r.centro_id, d.data, d.categoria, 'REEMBOLSO', d.valor
    from reembolso_despesas d join reembolsos r on r.id = d.reembolso_id
   where r.estado = 'PAGO' and r.compra_id is null
  union all
  select m.centro_id, m.data, e.categoria, 'ESTOQUE',
         (case when m.tipo = 'BAIXA' then 1 else -1 end * m.quantidade * m.unitario_custo)::numeric
    from estoque_movimentos m join estoque_itens e on e.id = m.item_id
   where m.tipo in ('BAIXA', 'ESTORNO') and m.centro_id is not null
     and m.centro_id is distinct from e.centro_origem_id`;

// Unidade contável exige quantidade inteira.
export async function conferirQuantidade(q, unidade, quantidade) {
  const u = (await q.query(`select fracionavel from listas where tipo = 'UNIDADE' and valor = $1`, [unidade])).rows[0];
  if (!u) throw erro(400, `Unidade desconhecida: ${unidade}. Escolha uma da lista.`);
  if (!u.fracionavel && !Number.isInteger(quantidade)) {
    throw erro(400, `A unidade "${unidade}" é contável: informe uma quantidade inteira.`);
  }
}

export async function conferirCategoria(q, categoria) {
  const c = (await q.query(`select sigla from listas where tipo = 'CATEGORIA' and ativo and valor = $1`, [categoria])).rows[0];
  if (!c) throw erro(400, `Categoria desconhecida: ${categoria}. Escolha uma da lista.`);
  return c.sigla || 'OUT';
}

// ---------------- Aprovação de reembolso ----------------
// Aprova o Gerente do centro de custo. Se o Gerente pediu ou vai receber o reembolso, aprova o
// Diretor. Sem ninguém livre de conflito, o Financeiro aprova (o reembolso não fica parado).
// Versão SQL da mesma regra (aliases: r = reembolsos, c = centros_custo).
export const APROVADOR_REEMBOLSO_SQL = `(case
  when c.gerente_id is not null and c.gerente_id not in (r.solicitante_id, r.favorecido_id) then c.gerente_id
  when c.diretor_id is not null and c.diretor_id not in (r.solicitante_id, r.favorecido_id) then c.diretor_id end)`;

export function aprovadorReembolso(centro, r) {
  const livre = (uid) => uid && ![r.solicitante_id, r.favorecido_id].includes(uid);
  if (livre(centro.gerente_id)) return { id: centro.gerente_id, etapa: 'GERENTE' };
  if (livre(centro.diretor_id)) return { id: centro.diretor_id, etapa: 'DIRETOR' };
  return { id: null, etapa: 'FINANCEIRO' };
}
