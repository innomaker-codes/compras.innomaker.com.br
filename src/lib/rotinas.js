// Rotinas agendadas (conferidas a cada minuto, horário de Brasília):
//  - fila de e-mails: a cada minuto;
//  - rotinas diárias: horário comum configurado pelo ADM (9h por padrão);
//  - pendências da semana: segunda-feira, no mesmo horário;
//  - batidas do PontoFácil: a cada 10 minutos (PONTO_MINUTOS), se a integração estiver configurada.
// A tabela "rotinas" guarda a última execução, então reiniciar o servidor não repete nada.
import { obterBanco } from '../db/index.js';
import { avisosEngenharia } from './engenharia-avisos.js';
import { processarFilaEmails } from './email.js';
import { comLoteDeAvisos } from './avisos.js';
import { emitir, emitirPara } from './realtime.js';
import { rodarPreventivas } from './manutencao.js';
import { auditar } from './mutacao.js';
import { idsComArea } from './auth.js';
import { enviarAvisosEmprestimos } from './emprestimos.js';
import { comSubstitutos, APROVADOR_ITEM_SQL, QUEM_APROVA_ITEM_SQL, ESTADOS_APROVACAO_SQL } from './regras.js';
import { sincronizarPonto } from './ponto.js';
import { clienteConfigurado } from './pontofacil.js';
import { garantirFuncionarios } from './rh-funcionarios.js';
import {processarGoogleRh} from './rh-google.js';
import { config as configuracao } from '../config.js';

let ultimoPonto = 0;
async function batidasDoPonto(db) {
  if (!clienteConfigurado() || Date.now() - ultimoPonto < configuracao.ponto.minutos * 60 * 1000) return;
  ultimoPonto = Date.now();
  const r = await sincronizarPonto(db);
  if (r.ok) emitir('mudou', { entidade: 'rh', id: null });
  else if (r.erro) console.error('[rotinas] ponto:', r.erro);
}

const agoraBrasilia = () => new Date(Date.now() - 3 * 3600 * 1000);
const diaBrasilia = () => agoraBrasilia().toISOString().slice(0, 10);

function diasUteisDesde(data) {
  const ini = new Date(data);
  const fim = new Date();
  let n = 0;
  const d = new Date(Date.UTC(ini.getUTCFullYear(), ini.getUTCMonth(), ini.getUTCDate()));
  d.setUTCDate(d.getUTCDate() + 1);
  while (d <= fim) {
    const s = d.getUTCDay();
    if (s !== 0 && s !== 6) n++;
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return n;
}

async function jaRodouHoje(db, nome) {
  const r = (await db.query('select ultima_execucao from rotinas where nome = $1', [nome])).rows[0];
  return Boolean(r && new Date(new Date(r.ultima_execucao).getTime() - 3 * 3600 * 1000).toISOString().slice(0, 10) === diaBrasilia());
}

// Marca a rotina como feita só depois que ela termina sem erro: se falhar, tenta de novo no próximo minuto.
async function marcarRodou(db, nome) {
  await db.query(
    `insert into rotinas (nome, ultima_execucao) values ($1, now()) on conflict (nome) do update set ultima_execucao = now()`, [nome],
  );
}

async function rodarUmaVezPorDia(db, nome, fn) {
  if (await jaRodouHoje(db, nome)) return;
  try {
    await fn();
    await marcarRodou(db, nome);
  } catch (e) {
    console.error(`[rotinas] ${nome}:`, e.message);
  }
}

async function config(db, chave, padrao) {
  const r = (await db.query('select valor from configuracoes where chave = $1', [chave])).rows[0];
  return r ? r.valor : padrao;
}

export async function enviarLembretes() {
  const db = await obterBanco();
  const intervalo = Number(await config(db, 'lembrete_intervalo_dias', 2));
  const maximo = Number(await config(db, 'lembrete_maximo', 5));
  const avisados = new Set();
  await db.tx((q) => comLoteDeAvisos(q, 'Lembretes de aprovação', async (avisar) => {
    const adms = await idsComArea(q, 'adm');
    const itens = (await q.query(`
      select i.id, i.nome, i.estado, i.aguardando_desde, i.lembretes, p.codigo, p.solicitante_id, c.gerente_id, c.diretor_id,
             ${APROVADOR_ITEM_SQL} as aprovador, ${QUEM_APROVA_ITEM_SQL} = 'A' as do_adm
        from pedido_itens i join pedidos p on p.id = i.pedido_id join centros_custo c on c.id = i.centro_id
       where not p.cancelado and i.estado in ${ESTADOS_APROVACAO_SQL}`)).rows
      .map((x) => ({ ...x, tabela: 'pedido_itens', dono: x.solicitante_id }));
    const fechs = (await q.query(`
      select f.id, 'Lista prevista' as nome, f.estado, f.aguardando_desde, f.lembretes, c.nome as codigo, f.enviado_por, c.gerente_id, c.diretor_id
        from fechamentos f join centros_custo c on c.id = f.centro_id
       where f.estado in ('AGUARDANDO_GERENTE', 'AGUARDANDO_DIRETOR')`)).rows
      .map((x) => ({ ...x, tabela: 'fechamentos', aprovador: x.estado === 'AGUARDANDO_GERENTE' ? x.gerente_id : x.diretor_id, dono: x.enviado_por }));
    for (const x of [...itens, ...fechs]) {
      const dias = diasUteisDesde(x.aguardando_desde);
      if (dias < intervalo * (x.lembretes + 1)) continue;
      if (x.lembretes < maximo) {
        // Quem pediu nunca aprova o próprio pedido: quando a etapa sobe para o ADM, o lembrete vai para ele.
        const destino = x.do_adm ? adms.filter((a) => a !== x.dono) : (await comSubstitutos(q, [x.aprovador])).filter((a) => a !== x.dono);
        let ids = await avisar(destino, {
          titulo: `Lembrete: ${x.codigo} ${x.nome} aguarda sua aprovação há ${dias} dias úteis`, link: 'aprovacoes',
        });
        // Aprovador desativado ou não cadastrado no centro: avisa o ADM em vez de contar um lembrete que ninguém recebeu.
        if (!ids.length) {
          ids = await avisar(adms, {
            titulo: `Sem aprovador ativo: ${x.codigo} ${x.nome} aguarda aprovação há ${dias} dias úteis. Confira o Gerente e o Diretor do centro de custo.`,
            link: 'aprovacoes',
          });
        }
        ids.forEach((i) => avisados.add(i));
      } else if (x.lembretes === maximo) {
        const ids = await avisar([x.dono, ...adms], {
          titulo: `Aprovação parada: ${x.codigo} ${x.nome} há ${dias} dias úteis, depois de ${maximo} lembretes`, link: 'aprovacoes',
        });
        ids.forEach((i) => avisados.add(i));
      } else {
        continue;
      }
      await q.query(`update ${x.tabela} set lembretes = lembretes + 1 where id = $1`, [x.id]);
    }
  }));
  avisados.forEach((u) => emitirPara(u, 'notificacao', {}));
}

export async function enviarPendenciasSemana() {
  const db = await obterBanco();
  if (!(await config(db, 'pendencias_semanais', true))) return;
  await db.tx((q) => comLoteDeAvisos(q, 'Pendências da semana', async (avisar) => {
    const aprovadores = (await q.query(`
      select u.id, count(*)::int as n from pedido_itens i join centros_custo c on c.id = i.centro_id join pedidos p on p.id = i.pedido_id
        join usuarios u on u.id = ${APROVADOR_ITEM_SQL}
       where not p.cancelado and i.estado in ${ESTADOS_APROVACAO_SQL}
       group by u.id`)).rows;
    for (const a of aprovadores) await avisar([a.id], { titulo: `Pendências da semana: ${a.n} itens aguardam sua aprovação`, link: 'aprovacoes' });
    const solic = (await q.query(`
      select p.solicitante_id as id, count(*)::int as n from pedido_itens i join pedidos p on p.id = i.pedido_id
       where i.estado = 'CORRECAO_SOLICITACAO' group by 1`)).rows;
    for (const s of solic) await avisar([s.id], { titulo: `Pendências da semana: ${s.n} itens devolvidos para você corrigir`, link: 'minhas' });
    const sup = (await q.query(`select
        (select count(*)::int from pedido_itens where estado in ('NAO_ENVIADO', 'NOVA_COTACAO')) as cotar,
        (select count(*)::int from pedido_itens i where estado = 'APROVADO' and not exists (select 1 from compras co where co.item_id = i.id and co.situacao <> 'CANCELADO')) as comprar,
        (select count(*)::int from compras where situacao in ('COMPRADO', 'EM_TRANSPORTE', 'PARCIAL') and previsao_entrega < current_date) as atrasadas`)).rows[0];
    if (sup.cotar + sup.comprar + sup.atrasadas > 0) {
      const ids = [...new Set([...await idsComArea(q, 'suprimentos'), ...await idsComArea(q, 'adm')])];
      await avisar(ids, {
        titulo: `Pendências da semana em Suprimentos: ${sup.cotar} para cotar, ${sup.comprar} para comprar, ${sup.atrasadas} entregas atrasadas`,
        link: 'cotacoes',
      });
    }
  }));
}

// Manutenção: abre as OMs preventivas dos planos que vencem em até 7 dias e avisa o gestor.
export async function abrirPreventivas() {
  const db = await obterBanco();
  return rodarPreventivas(db, diaBrasilia(), { emitir, emitirPara, auditarFn: auditar });
}

async function limpar() {
  const db = await obterBanco();
  await db.query(`delete from operacoes where criado_em < now() - interval '30 days'`);
}

// Executa e registra cada rotina separadamente: uma falha não impede as demais,
// e a que falhou pode tentar novamente no próximo minuto.
export async function executarAgendadas(db, tarefas, agora = agoraBrasilia()) {
  const hora = Number(await config(db, 'lembrete_hora', 9));
  if (agora.getUTCHours() < hora) return hora;
  for (const nome of ['lembretes', 'preventivas', 'engenharia', 'limpeza']) {
    if (tarefas[nome]) await rodarUmaVezPorDia(db, nome, tarefas[nome]);
  }
  if (agora.getUTCDay() === 1 && tarefas.pendencias_semana) {
    await rodarUmaVezPorDia(db, 'pendencias_semana', tarefas.pendencias_semana);
  }
  return hora;
}

async function tique() {
  try {
    const db = await obterBanco();
    const agora = agoraBrasilia();
    const hora = await executarAgendadas(db, {
      lembretes: enviarLembretes, preventivas: abrirPreventivas,
      engenharia: () => avisosEngenharia(db), limpeza: limpar, pendencias_semana: enviarPendenciasSemana,
    }, agora);
    await enviarAvisosEmprestimos({ incluirAtrasados: agora.getUTCHours() >= hora });
    // Todo login ativo é funcionário (ficha em branco para o RH): antes do ponto, para ligar pelo e-mail.
    await garantirFuncionarios(db);
    await batidasDoPonto(db);
    await processarGoogleRh(db);
    await processarFilaEmails();
  } catch (e) {
    console.error('[rotinas]', e.message);
  }
}

export function iniciarRotinas() {
  setTimeout(tique, 5000);
  return setInterval(tique, 60 * 1000);
}
