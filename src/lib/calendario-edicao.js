// Feriados e eventos da empresa editados no Calendário (17/12/2026). O ADM e o RH pedem (criar, alterar ou
// excluir); a mudança só vale depois da aprovação do Diretor do centro "Diretoria". Quem pediu não aprova:
// se o pedido for do próprio Diretor, ou se a Diretoria não tiver Diretor ativo, decide o ADM.
// Aqui ficam a leitura dos campos (a mesma no pedido e na aprovação) e a gravação aprovada.
import { erro, texto, textoLongo, id, idOpcional, bool, dataISO, opcao } from './http.js';
import { pode } from './auth.js';
import { minutosDe, horaDe } from './rh-banco.js';
import { recalcularTodos } from './engenharia.js';

export const ABRANGENCIAS = ['NACIONAL', 'ESTADUAL', 'MUNICIPAL', 'EMPRESA'];
export const NOME_ENTIDADE = { FERIADO: 'feriado', EVENTO: 'evento' };
export const podeProporCalendario = (user) => pode(user, 'rh'); // o ADM e o grupo Grupo_RH

// Quem decide os pedidos que ainda esperam (m = calendario_mudancas; $1 = pessoa, $2 = é ADM).
export const DECIDE_CALENDARIO_SQL = `(m.estado = 'AGUARDANDO' and m.solicitado_por <> $1
  and (pode_aprovar_por(m.aprovador_id, $1) or (m.aprovador_id is null and $2)))`;

const br = (d) => String(d || '').slice(0, 10).split('-').reverse().join('/');

// Diretor do centro "Diretoria" (o departamento, se houver mais de um com esse nome). null = decide o ADM.
export async function aprovadorCalendario(q, solicitanteId) {
  const c = (await q.query(
    `select d.id, d.nome, d.email from centros_custo c left join usuarios d on d.id = c.diretor_id and d.ativo
      where c.ativo and lower(trim(c.nome)) = 'diretoria' order by c.departamento desc, c.id limit 1`,
  )).rows[0];
  return c?.id && c.id !== solicitanteId ? { id: c.id, nome: c.nome, email: c.email } : { id: null, nome: null, email: null };
}

// ---------------- Feriados ----------------

export function lerFeriado(b, atual = null) {
  return {
    // A data dos feriados padrão vem da lei (ou da Páscoa): não muda. Para trocar, exclua e inclua outro.
    data: atual?.chave ? String(atual.data).slice(0, 10) : dataISO(b.data, 'Data'),
    nome: texto(b.nome, 'Nome', { max: 250, obrigatorio: true }),
    abrangencia: opcao(b.abrangencia || 'EMPRESA', ABRANGENCIAS, 'Abrangência'),
    internacional: bool(b.internacional),
    conferir: bool(b.conferir),
    conta: b.conta === undefined ? true : bool(b.conta),
    observacao: textoLongo(b.observacao, 'Observação', { max: 3000 }),
  };
}

const CAMPOS_FERIADO = ['data', 'nome', 'abrangencia', 'internacional', 'conferir', 'conta', 'observacao'];
export const feriadoComo = (f) => Object.fromEntries(CAMPOS_FERIADO.map((k) => [k, k === 'data' ? String(f.data).slice(0, 10) : f[k] ?? '']));

// ---------------- Eventos ----------------

export async function lerEvento(q, b) {
  const tipo = (await q.query('select * from rh_tipos_evento where id = $1', [id(b.tipo_id, 'Tipo')])).rows[0];
  if (!tipo) throw erro(400, 'Escolha o tipo do evento.');
  if(b.data && b.inicio_periodo)throw erro(400,'Preencha data única OU período, nunca os dois.');
  const data = dataISO(b.inicio_periodo || b.data, tipo.modo === 'PERIODO' ? 'Data inicial' : 'Data');
  if(['DIA','HORAS'].includes(tipo.modo)&&(b.inicio_periodo||b.termino_periodo||b.data_fim&&b.data_fim!==data))throw erro(400,'Este tipo usa uma data única.');
  if(['DIA','PERIODO'].includes(tipo.modo)&&(b.hora_inicio||b.hora_fim))throw erro(400,'Este tipo não permite horários.');
  let dataFim = data;
  let horaInicio = null;
  let horaFim = null;
  if (tipo.modo === 'PERIODO' || tipo.modo === 'FLEXIVEL' && (b.inicio_periodo || b.data_fim || b.termino_periodo)) {
    dataFim = dataISO(b.termino_periodo || b.data_fim, 'Data final');
    if (dataFim < data) throw erro(400, 'A data final precisa ser igual ou depois da inicial.');
  }
  if (tipo.modo === 'HORAS' || tipo.modo === 'FLEXIVEL' && (b.hora_inicio || b.hora_fim)) {
    const ini = minutosDe(b.hora_inicio);
    const fim = minutosDe(b.hora_fim);
    if (ini == null) throw erro(400, 'Preencha o início (HH:MM).');
    if (fim == null) throw erro(400, 'Preencha o término (HH:MM).');
    if (fim <= ini) throw erro(400, 'O término precisa ser depois do início.');
    horaInicio = horaDe(ini);
    horaFim = horaDe(fim);
  }
  const usuarioId = idOpcional(b.usuario_id, 'Funcionário vinculado');
  const local=texto(b.local,'Local ou link da reunião',{max:250});
  const retorno=dataISO(b.retorno,'Data de retorno',{obrigatorio:false});
  if(local && !tipo.permite_local)throw erro(400,'O tipo escolhido não permite local.');
  if(retorno && !tipo.permite_retorno)throw erro(400,'O tipo escolhido não permite data de retorno.');
  if(retorno && retorno<=dataFim)throw erro(400,'O retorno deve ser depois do término do período.');
  if(tipo.feriado && (usuarioId || b.hora_inicio || b.hora_fim || dataFim!==data))throw erro(400,'Feriado usa uma data única e vale para todos, sem horários.');
  let pessoa = null;
  if (usuarioId) {
    pessoa = (await q.query('select nome from usuarios where id = $1', [usuarioId])).rows[0]?.nome;
    if (!pessoa) throw erro(400, 'Funcionário não encontrado.');
  }
  return {
    tipo,
    titulo: texto(b.titulo, 'Título', { max: 250, obrigatorio: true }),
    descricao: textoLongo(b.descricao, 'Descrição', { max: 3000 }), local,retorno,
    usuario_id: usuarioId, pessoa_nome: pessoa, data, data_fim: dataFim, hora_inicio: horaInicio, hora_fim: horaFim,
  };
}

// O que fica guardado no pedido (e aparece para quem aprova).
export const eventoComo = (d) => ({
  titulo: d.titulo, tipo_id: d.tipo.id, tipo_nome: d.tipo.nome, usuario_id: d.usuario_id, pessoa_nome: d.pessoa_nome || null,
  data: d.data, data_fim: d.data_fim, hora_inicio: d.hora_inicio, hora_fim: d.hora_fim, descricao: d.descricao, local:d.local,retorno:d.retorno,
});

export async function eventoAtualComo(q, e) {
  const r = (await q.query(
    `select e.titulo, e.tipo_id, t.nome as tipo_nome, e.usuario_id, u.nome as pessoa_nome, e.data::text as data, e.data_fim::text as data_fim,
            to_char(e.hora_inicio, 'HH24:MI') as hora_inicio, to_char(e.hora_fim, 'HH24:MI') as hora_fim, e.descricao,e.local,e.retorno::text as retorno
       from rh_eventos e join rh_tipos_evento t on t.id = e.tipo_id left join usuarios u on u.id = e.usuario_id where e.id = $1`, [e.id],
  )).rows[0];
  return r;
}

// ---------------- Pedido ----------------

// Lê e confere um pedido. Devolve o que gravar em calendario_mudancas (sem tocar no feriado ou no evento).
export async function montarPedido(q, b) {
  let entidade = opcao(b.entidade, ['FERIADO', 'EVENTO'], 'O que muda');
  const acao = opcao(b.acao, ['CRIAR', 'ALTERAR', 'EXCLUIR'], 'Mudança');
  if(entidade==='EVENTO' && acao==='CRIAR'){
    const d=await lerEvento(q,b.dados||{});
    if(!d.tipo.ativo)throw erro(400,'Este tipo de evento está desativado.');
    if(d.tipo.feriado){entidade='FERIADO';b={...b,dados:{data:d.data,nome:d.titulo,abrangencia:'EMPRESA',conta:true,observacao:d.descricao}};}
  }
  const nome = NOME_ENTIDADE[entidade];
  let alvo = null;
  if (acao !== 'CRIAR') {
    const alvoId = id(b.alvo_id, nome === 'feriado' ? 'Feriado' : 'Evento');
    alvo = entidade === 'FERIADO'
      ? (await q.query('select * from feriados where id = $1', [alvoId])).rows[0]
      : (await q.query('select * from rh_eventos where id = $1 and ativo', [alvoId])).rows[0];
    if (!alvo) throw erro(404, entidade === 'FERIADO' ? 'Feriado não encontrado.' : 'Evento não encontrado.');
    if (b.versao != null && Number(b.versao) !== alvo.versao) throw erro(409, 'Outra pessoa mudou este item. A tela foi atualizada.');
  }
  let dados = null;
  let antes = null;
  let titulo;
  let quando;
  if (entidade === 'FERIADO') {
    antes = alvo ? feriadoComo(alvo) : null;
    if (acao !== 'EXCLUIR') dados = lerFeriado(b.dados || {}, alvo);
    titulo = (dados || antes).nome;
    quando = br((dados || antes).data);
    if (acao === 'EXCLUIR' && alvo.chave && !alvo.conta) throw erro(400, 'Este feriado já não conta no calendário.');
  } else {
    antes = alvo ? await eventoAtualComo(q, alvo) : null;
    if (acao !== 'EXCLUIR') {
      const d = await lerEvento(q, b.dados || {});
      if (!d.tipo.ativo && d.tipo.id !== alvo?.tipo_id) throw erro(400, 'Este tipo de evento está desativado. Escolha outro tipo.');
      dados = eventoComo(d);
    }
    const x = dados || antes;
    titulo = x.titulo;
    quando = `${br(x.data)}${x.data_fim && x.data_fim !== x.data ? ` a ${br(x.data_fim)}` : ''}`;
  }
  if (acao === 'ALTERAR' && Object.keys(dados).every((k) => String(dados[k] ?? '') === String(antes[k] ?? ''))) {
    throw erro(400, 'Nada mudou.');
  }
  const verbo = { CRIAR: 'Novo evento', ALTERAR: `Alterar ${nome}`, EXCLUIR: `Excluir ${nome}` }[acao];
  return { entidade, acao, alvo, dados, antes, resumo: `${verbo}: ${titulo} (${quando})` };
}

// ---------------- Aprovação: grava de verdade ----------------

// m = linha de calendario_mudancas. Confere de novo os campos (o tipo pode ter sido desativado, a pessoa
// desligada) e se o item não mudou desde o pedido. Devolve { entidade, id } do que mudou.
export async function aplicarPedido(q, m, user, auditar) {
  const motivo = `Aprovado no Calendário (pedido #${m.id})`;
  if (m.entidade === 'FERIADO') {
    let alvo = null;
    if (m.acao !== 'CRIAR') {
      alvo = (await q.query('select * from feriados where id = $1 for update', [m.alvo_id])).rows[0];
      if (!alvo) throw erro(409, 'O feriado já não existe. Recuse o pedido.');
      if (alvo.versao !== m.alvo_versao) throw erro(409, 'O feriado mudou depois do pedido. Recuse e peça de novo.');
    }
    let fid = alvo?.id;
    if (m.acao === 'CRIAR') {
      const d = lerFeriado(m.dados);
      fid = (await q.query(
        `insert into feriados (data, nome, abrangencia, internacional, conferir, conta, observacao, criado_por)
         values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
        [d.data, d.nome, d.abrangencia, d.internacional, d.conferir, d.conta, d.observacao, m.solicitado_por],
      )).rows[0].id;
      await auditar('feriado', fid, 'CRIAR', null, d, motivo);
    } else if (m.acao === 'ALTERAR') {
      const d = lerFeriado(m.dados, alvo);
      await q.query(
        `update feriados set data = $2, nome = $3, abrangencia = $4, internacional = $5, conferir = $6, conta = $7, observacao = $8,
                versao = versao + 1 where id = $1`,
        [alvo.id, d.data, d.nome, d.abrangencia, d.internacional, d.conferir, d.conta, d.observacao],
      );
      await auditar('feriado', alvo.id, 'ALTERAR', feriadoComo(alvo), d, motivo);
    } else if (alvo.chave) {
      // Feriado padrão: fica guardado como "não conta" (senão o preenchimento automático o traria de volta).
      await q.query('update feriados set conta = false, versao = versao + 1 where id = $1', [alvo.id]);
      await auditar('feriado', alvo.id, 'EXCLUIR', feriadoComo(alvo), { conta: false }, motivo);
    } else {
      await q.query('delete from feriados where id = $1', [alvo.id]);
      await auditar('feriado', alvo.id, 'EXCLUIR', feriadoComo(alvo), null, motivo);
    }
    await recalcularTodos(q); // cronogramas: os dias de trabalho mudam
    return { entidade: 'feriado', id: fid };
  }

  let alvo = null;
  if (m.acao !== 'CRIAR') {
    alvo = (await q.query('select * from rh_eventos where id = $1 and ativo for update', [m.alvo_id])).rows[0];
    if (!alvo) throw erro(409, 'O evento já não existe. Recuse o pedido.');
    if (alvo.versao !== m.alvo_versao) throw erro(409, 'O evento mudou depois do pedido. Recuse e peça de novo.');
  }
  if (m.acao === 'EXCLUIR') {
    await q.query('update rh_eventos set ativo = false, atualizado_em = now(), versao = versao + 1 where id = $1', [alvo.id]);
    await auditar('rh_evento', alvo.id, 'Evento excluído', { titulo: alvo.titulo }, null, motivo);
    return { entidade: 'rh_evento', id: alvo.id };
  }
  const d = await lerEvento(q, m.dados);
  if (!d.tipo.ativo && d.tipo.id !== alvo?.tipo_id) throw erro(409, `O tipo "${d.tipo.nome}" foi desativado depois do pedido. Recuse e peça de novo.`);
  if (m.acao === 'CRIAR') {
    const novo = (await q.query(
      `insert into rh_eventos (titulo, tipo_id, usuario_id, data, data_fim, hora_inicio, hora_fim, descricao, criado_por,local,retorno)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9,$10,$11) returning id`,
      [d.titulo, d.tipo.id, d.usuario_id, d.data, d.data_fim, d.hora_inicio, d.hora_fim, d.descricao, m.solicitado_por,d.local,d.retorno],
    )).rows[0];
    await auditar('rh_evento', novo.id, 'Evento cadastrado', null, eventoComo(d), motivo);
    return { entidade: 'rh_evento', id: novo.id };
  }
  await q.query(
    `update rh_eventos set titulo = $2, tipo_id = $3, usuario_id = $4, data = $5, data_fim = $6, hora_inicio = $7, hora_fim = $8, descricao = $9,
            local=$10,retorno=$11, atualizado_em = now(), versao = versao + 1 where id = $1`,
    [alvo.id, d.titulo, d.tipo.id, d.usuario_id, d.data, d.data_fim, d.hora_inicio, d.hora_fim, d.descricao,d.local,d.retorno],
  );
  await auditar('rh_evento', alvo.id, 'Evento alterado', m.antes, eventoComo(d), motivo);
  return { entidade: 'rh_evento', id: alvo.id };
}
