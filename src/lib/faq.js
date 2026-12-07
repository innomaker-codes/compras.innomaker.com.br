// FAQ do site inteiro: assuntos e quem cuida de cada um (edita as perguntas e responde as
// perguntas enviadas). O ADM cuida de todos. Especificação em docs/faq.md.
import { pode, idsComArea } from './auth.js';
import { papelManutencao, idsGestores } from './manutencao.js';

export const ASSUNTOS = {
  COMPRAS: 'Compras',
  ESTOQUE: 'Estoque',
  LAVA: 'Empréstimos LAVA',
  REEMBOLSO: 'Reembolso',
  FINANCEIRO: 'Financeiro',
  MANUTENCAO: 'Manutenção',
  GERAL: 'Geral',
};

// Áreas que cuidam de cada assunto. Manutenção: gestor e técnicos (grupo Compras_Manutencao). Geral: só ADM.
const AREAS = {
  COMPRAS: ['suprimentos'],
  ESTOQUE: ['estoque', 'suprimentos'],
  LAVA: ['estoque', 'suprimentos'],
  REEMBOLSO: ['financeiro'],
  FINANCEIRO: ['financeiro'],
  MANUTENCAO: [],
  GERAL: [],
};

export const RESPONSAVEIS = {
  COMPRAS: 'Suprimentos',
  ESTOQUE: 'Estoque e Suprimentos',
  LAVA: 'Estoque e Suprimentos',
  REEMBOLSO: 'Financeiro',
  FINANCEIRO: 'Financeiro',
  MANUTENCAO: 'gestor e técnicos de manutenção',
  GERAL: 'ADM',
};

// Assuntos de que a pessoa cuida.
export async function assuntosQueCuida(q, user) {
  if (user.adm) return Object.keys(ASSUNTOS);
  const lista = Object.keys(AREAS).filter((a) => AREAS[a].length && pode(user, ...AREAS[a]));
  const man = await papelManutencao(q, user);
  if (man.gestor || man.tecnico) lista.push('MANUTENCAO');
  return lista;
}

// Quem recebe a pergunta enviada sobre o assunto. Sem ninguém, vai para o ADM.
export async function idsResponsaveis(q, assunto) {
  let ids = [];
  if (assunto === 'MANUTENCAO') ids = [...await idsGestores(q), ...await idsComArea(q, 'manutencao')];
  else for (const area of AREAS[assunto] || []) ids.push(...await idsComArea(q, area));
  if (!ids.length) ids = await idsComArea(q, 'adm');
  return [...new Set(ids)];
}
