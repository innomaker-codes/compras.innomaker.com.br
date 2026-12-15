// Tarefas (decisões de 09/12/2026): regras comuns às tarefas do cronograma e às avulsas.
//  - Avulsa: Gerente, Gestor ou Diretor de alguma área ou projeto (lista "cuida" do login) e o ADM
//    criam e passam para qualquer pessoa. Quem criou confere (o ADM também pode).
//  - Do cronograma: confere o Gerente do projeto (se ele for o responsável, o Diretor); quem edita o
//    cronograma (Gerente, Diretor, Engenharia, ADM) também pode conferir. Ninguém confere a própria tarefa.
//  - Quem recebeu escreve anotações (quem confere também lê) e conversa com quem confere.
//  - Concluir: a tarefa fica Feita, esperando conferência, e quem confere é avisado. Conferir aprova;
//    devolver volta para Fazendo com o motivo, e quem recebeu é avisado.
import { editaCronograma } from './engenharia.js';
import { idsComArea } from './auth.js';

//  - Pessoal (15/12/2026): qualquer pessoa cria uma tarefa para si. Só ela vê (nem o ADM), sem conferência e
//    sem conversa. A tarefa que outra pessoa passou continua com conferência de quem passou.
//  - Prazo no calendário (15/12/2026): arrasta quem passou a avulsa (e o ADM) e o dono da pessoal; a do
//    cronograma não arrasta (a data é do Gerente, no Cronograma).
export const criaTarefa = (user) => Boolean(user.adm || (user.cuida || []).length);

// Tarefa do cronograma: quem é avisado para conferir.
export function conferentesEng(c, t) {
  const ids = [];
  const titular = c.gerente_id && c.gerente_id !== t.responsavel_id ? c.gerente_id : c.diretor_id;
  if (titular && titular !== t.responsavel_id) ids.push(titular);
  if (t.criado_por && t.criado_por !== t.responsavel_id && !ids.includes(t.criado_por)) ids.push(t.criado_por);
  return ids;
}
export const confereEng = (user, c, t) => Boolean(t.responsavel_id && user.id !== t.responsavel_id && editaCronograma(user, c));

// Tarefa avulsa (passada a alguém ou pessoal).
export const veAvulsa = (user, t) => (t.pessoal ? t.criado_por === user.id : Boolean(user.adm || [t.responsavel_id, t.criado_por].includes(user.id)));
export const confereAvulsa = (user, t) => !t.pessoal && user.id !== t.responsavel_id && (user.id === t.criado_por || Boolean(user.adm));
export const mudaPrazoAvulsa = (user, t) => !['FEITO', 'CANCELADA'].includes(t.situacao)
  && (t.pessoal ? t.criado_por === user.id : (t.criado_por === user.id || Boolean(user.adm)));

// Campos de conferência quando a situação muda. porResponsavel: quem mudou é quem recebeu a tarefa
// (concluir pede conferência); outra pessoa que pode conferir e marca Feito já deixa conferida.
export function camposConferencia(antes, novaSituacao, { porResponsavel, usuarioId }) {
  if (novaSituacao === 'FEITO' && antes.situacao !== 'FEITO') {
    if (!antes.responsavel_id) return {};
    // Pessoal: não tem conferência; concluir já fecha.
    if (antes.pessoal) return { conferencia: null, concluida_em: new Date(), conferida_por: null, conferida_em: null };
    return porResponsavel
      ? { conferencia: 'PENDENTE', concluida_em: new Date(), conferida_por: null, conferida_em: null }
      : { conferencia: 'CONFERIDA', concluida_em: new Date(), conferida_por: usuarioId, conferida_em: new Date() };
  }
  if (novaSituacao !== 'FEITO' && antes.situacao === 'FEITO') {
    return { conferencia: null, concluida_em: null, conferida_por: null, conferida_em: null };
  }
  return {};
}

export const linkTarefa = (tipo, id) => `tarefas?ver=${tipo}-${id}`;

// Avisa quem confere que a tarefa foi concluída. Sem ninguém para conferir, avisa o ADM.
export async function avisarConclusao(q, notificar, { ids, tipo, id, nome, pessoa, contexto }) {
  let alvo = ids.filter(Boolean);
  if (!alvo.length) alvo = await idsComArea(q, 'adm'); // não existe coluna adm: ADM vem das permissões

  await notificar(alvo, {
    titulo: `${pessoa} concluiu a tarefa ${nome}: confira`,
    texto: contexto ? `${contexto}.` : '',
    link: linkTarefa(tipo, id),
  });
}
