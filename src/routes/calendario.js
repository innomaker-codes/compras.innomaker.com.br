// Calendário único (Minhas › Calendário): junta num calendário só tudo o que é da pessoa ou de que
// ela cuida, em camadas. Desde 18/12/2026 todas as camadas aparecem para todos, mesmo vazias; o que cada uma
// traz depende do que a pessoa pode ver, e cada data fica numa camada só (ver acessosDe).
// É a única tela de calendário: os endereços antigos (Suprimentos e Manutenção) levam a ela.
import { Router } from 'express';
import { pode } from '../lib/auth.js';
import { obterBanco } from '../db/index.js';
import { hojeISO } from '../lib/http.js';
import { valorEmpresaSql } from '../lib/despesas.js';
import { papelManutencao, ABERTAS_SQL } from '../lib/manutencao.js';
import { eventosManutencao } from './manutencao.js';
import { TIPO_AUSENCIA } from '../lib/ausencias.js';
import { mudaPrazoAvulsa } from '../lib/tarefas.js';
import { podeProporCalendario } from '../lib/calendario-edicao.js';
import { aniversariantes } from '../lib/aniversarios.js';

export const rotasCalendario = Router();
const NOME_PEDIDO = { FERIAS: 'Férias', FOLGA: 'Folga', ATESTADO: 'Atestado', PROVA: 'Dia de prova' };
const ocorrenciasPedido=(p,de,ate)=>p.periodos?.length ? p.periodos.filter(d=>d.data>=de&&d.data<=ate).map(d=>({...p,dia:d.data,inicio:d.data,fim:d.data,horas:d.blocos.length/2})) : [p];

export const NOME_ABRANGENCIA = { NACIONAL: 'Feriado nacional', ESTADUAL: 'Feriado estadual (RJ)', MUNICIPAL: 'Feriado municipal (Niterói)', EMPRESA: 'Folga da empresa' };

export const CAMADAS = {
  MINHAS: 'Minhas datas',
  COMPRAS: 'Compras',
  FINANCEIRO: 'Financeiro',
  LAVA: 'Empréstimos LAVA',
  MANUTENCAO: 'Manutenção',
  ENGENHARIA: 'Engenharia',
  RH: 'RH',
  EVENTOS: 'Eventos',
  ANIVERSARIOS: 'Aniversariantes',
  FERIADOS: 'Feriados',
};

// Desde 18/12/2026 as categorias são as mesmas para todos e aparecem mesmo vazias; o que cada uma traz depende do
// que a pessoa pode ver. Cada data entra numa categoria só, a do assunto: o pedido em Compras, a devolução em
// Empréstimos LAVA, a OM em Manutenção, e todas as folgas, férias, atestados e provas em RH (a camada "Férias e
// folgas" virou parte do RH). Minhas datas fica com o que não é de nenhuma outra: as tarefas avulsas e as pessoais.
const CAMADAS_TODAS = Object.keys(CAMADAS);

// O que a pessoa vê em cada categoria, além das próprias datas.
async function acessosDe(db, user) {
  const cuida = (user.cuida || []).length > 0;
  return {
    // Compras: Suprimentos e Consulta veem todas; quem cuida de centros de custo, as desses centros.
    compras: pode(user, 'suprimentos', 'consulta') || cuida,
    financeiro: pode(user, 'financeiro'),
    lava: pode(user, 'estoque', 'suprimentos'),
    manutencao: (await papelManutencao(db, user)).gestao,
    // Ausências de quem tem tarefa aberta nos projetos: a área Engenharia vê todas; quem cuida de centros, as deles.
    ausenciasProjetos: pode(user, 'engenharia') || cuida,
    // O RH vê todas as ausências (com atestados e provas); os outros, as férias e folgas de todos.
    rh: pode(user, 'rh'),
  };
}

const DIA_SP = (col) => `(${col} at time zone 'America/Sao_Paulo')::date`;
const iso = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));

// Período: o mês (?mes=2026-12) ou, desde 15/12/2026, um intervalo (?de=…&ate=…, até 62 dias) para as visões
// de semana e de dia do calendário de Tarefas.
const DIA_RE = /^\d{4}-\d{2}-\d{2}$/;
function periodoDe(q) {
  const de = String(q.de || '');
  const ate = String(q.ate || '');
  if (DIA_RE.test(de) && DIA_RE.test(ate) && de <= ate && (Date.parse(ate) - Date.parse(de)) / 86400000 <= 62) {
    return { mes: de.slice(0, 7), ini: de, fim: ate };
  }
  const mes = /^\d{4}-\d{2}$/.test(String(q.mes || '')) ? q.mes : hojeISO().slice(0, 7);
  const [a, m] = mes.split('-').map(Number);
  return { mes, ini: `${mes}-01`, fim: new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10) };
}

rotasCalendario.get('/calendario/geral', async (req, res) => {
  const db = await obterBanco();
  const u = req.user;
  const { mes, ini, fim } = periodoDe(req.query);
  const hoje = hojeISO();
  const camadas = CAMADAS_TODAS;
  const acesso = await acessosDe(db, u);
  const eventos = [];
  const add = (camada, e) => eventos.push({ camada, ...e, data: iso(e.data) });

  // Recorrência anual pela data de nascimento da ficha do RH, inclusive na virada do ano.
  for (const pessoa of await aniversariantes()) {
    for (let ano = Number(ini.slice(0, 4)); ano <= Number(fim.slice(0, 4)); ano++) {
      const data = `${ano}-${pessoa.dia}`;
      if (data < ini || data > fim) continue;
      // 29/02 aparece apenas nos anos bissextos, sem transferir para outra data.
      if (new Date(`${data}T00:00:00Z`).toISOString().slice(0, 10) !== data) continue;
      add('ANIVERSARIOS', { data, tipo: 'ANIVERSARIO', titulo: `🎂 ${pessoa.nome}`, sub: 'Aniversário' });
    }
  }

  // ---- Compras: previsão de entrega e data desejada dos pedidos ainda não entregues (como o calendário de
  //      Suprimentos), para quem tem acesso. Depois, para todos, a data desejada dos meus pedidos que ainda não
  //      apareceram (antes ficavam em Minhas datas).
  const pedidosVistos = new Set();
  if (acesso.compras) {
    const todas = pode(u, 'suprimentos', 'consulta');
    for (const r of (await db.query(`
      select 'ENTREGA' as tipo, co.previsao_entrega as data, i.nome, p.codigo, p.id as pedido_id, coalesce(f.nome, co.fornecedor_nome) as fornecedor
        from compras co join pedido_itens i on i.id = co.item_id join pedidos p on p.id = i.pedido_id
        left join fornecedores f on f.id = co.fornecedor_id
       where co.situacao <> 'CANCELADO' and co.previsao_entrega between $1 and $2 and ($3 or i.centro_id = any($4::int[]))
      union all
      select 'DESEJADA', p.data_desejada, i.nome, p.codigo, p.id, ''
        from pedido_itens i join pedidos p on p.id = i.pedido_id
       where i.estado not in ('RECUSADO', 'CANCELADO') and p.data_desejada between $1 and $2
         and not exists (select 1 from compras co where co.item_id = i.id and co.situacao = 'ENTREGUE')
         and ($3 or i.centro_id = any($4::int[]))`, [ini, fim, todas, u.cuida || []])).rows) {
      if (r.tipo === 'DESEJADA') pedidosVistos.add(String(r.pedido_id));
      add('COMPRAS', {
        data: r.data, tipo: r.tipo, titulo: r.nome, link: `pedido?id=${r.pedido_id}`,
        sub: r.tipo === 'ENTREGA' ? `Previsão de entrega · ${r.codigo}${r.fornecedor ? ` · ${r.fornecedor}` : ''}` : `Data desejada · ${r.codigo}`,
      });
    }
  }
  for (const r of (await db.query(
    `select p.id, p.codigo, p.data_desejada, count(*)::int as itens, min(i.nome) as nome
       from pedidos p join pedido_itens i on i.pedido_id = p.id
      where p.solicitante_id = $1 and p.data_desejada between $2 and $3 and i.estado not in ('RECUSADO', 'CANCELADO')
        and not exists (select 1 from compras co where co.item_id = i.id and co.situacao = 'ENTREGUE')
      group by p.id`, [u.id, ini, fim])).rows) {
    if (pedidosVistos.has(String(r.id))) continue;
    add('COMPRAS', { data: r.data_desejada, tipo: 'MEU_PEDIDO', titulo: `${r.codigo}: ${r.nome}${r.itens > 1 ? ` e mais ${r.itens - 1}` : ''}`, sub: 'Data desejada do meu pedido', link: `pedido?id=${r.id}` });
  }

  // ---- Empréstimos LAVA: todas as devoluções previstas para o Estoque e Suprimentos; as minhas, para todos.
  const emprestimosVistos = new Set();
  if (acesso.lava) {
    for (const r of (await db.query(
      `select el.id, el.codigo, ${DIA_SP('el.prazo_em')} as dia, u.nome from emprestimos_lava el join usuarios u on u.id = el.usuario_id
        where el.devolvido_em is null and ${DIA_SP('el.prazo_em')} between $1 and $2`, [ini, fim])).rows) {
      emprestimosVistos.add(String(r.id));
      add('LAVA', { data: r.dia, tipo: 'DEVOLUCAO', titulo: `Devolução ${r.codigo}`, sub: r.nome, link: 'emprestimos-lava', atrasado: iso(r.dia) < hoje });
    }
  }
  for (const r of (await db.query(
    `select id, codigo, ${DIA_SP('prazo_em')} as dia from emprestimos_lava
      where usuario_id = $1 and devolvido_em is null and ${DIA_SP('prazo_em')} between $2 and $3`, [u.id, ini, fim])).rows) {
    if (emprestimosVistos.has(String(r.id))) continue;
    add('LAVA', { data: r.dia, tipo: 'MINHA_DEVOLUCAO', titulo: `Devolver ${r.codigo}`, sub: 'Meu empréstimo LAVA', link: 'emprestimos-lava', atrasado: iso(r.dia) < hoje });
  }

  // ---- Manutenção: preventivas e OMs para quem faz a gestão (gestor, Diretor e ADM), como no calendário de
  //      manutenção; as OMs que pedi ou atendo, para todos.
  const omsVistas = new Set();
  if (acesso.manutencao) {
    const nomes = { PREVENTIVA: 'Preventiva', CORRETIVA: 'Corretiva', OM: 'OM', FINALIZADA: 'Finalizada' };
    // O período pode cruzar dois meses (visão de semana): junta os meses e corta no período.
    const meses = [];
    for (let m = ini.slice(0, 7); m <= fim.slice(0, 7); m = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 1)).toISOString().slice(0, 7)) meses.push(m);
    const doPeriodo = (await Promise.all(meses.map((m) => eventosManutencao(db, m)))).flat().filter((ev) => iso(ev.data) >= ini && iso(ev.data) <= fim);
    for (const ev of doPeriodo) {
      if (ev.om_id) omsVistas.add(String(ev.om_id));
      add('MANUTENCAO', {
        data: ev.data, tipo: ev.tipo, titulo: ev.titulo, link: ev.om_id ? `om?id=${ev.om_id}` : `equipamento?id=${ev.estoque_id}`,
        sub: ev.tipo === 'PREVENTIVA' && ev.status === 'PROJETADA' ? 'Preventiva (próxima repetição)' : nomes[ev.tipo],
        atrasado: ev.status === 'ATRASADA', finalizado: ev.tipo === 'FINALIZADA',
      });
    }
  }
  for (const r of (await db.query(
    `select m.id, m.codigo, m.data_prevista, m.tecnico_id, e.nome from manutencoes m join estoque_itens e on e.id = m.estoque_id
      where (m.solicitante_id = $1 or m.tecnico_id = $1) and m.estado in ${ABERTAS_SQL} and m.data_prevista between $2 and $3`, [u.id, ini, fim])).rows) {
    if (omsVistas.has(String(r.id))) continue;
    add('MANUTENCAO', { data: r.data_prevista, tipo: 'MINHA_OM', titulo: `${r.codigo} ${r.nome}`, sub: r.tecnico_id === u.id ? 'OM que atendo' : 'OM que pedi', link: `om?id=${r.id}`, atrasado: iso(r.data_prevista) < hoje });
  }

  // ---- Minhas tarefas avulsas e pessoais em aberto (15/12/2026), no prazo: as que recebi e as que passei.
  //      Arrasta (muda o prazo) quem passou a tarefa (e o ADM) e o dono da pessoal.
  for (const r of (await db.query(
    `select x.id, x.titulo, x.prazo::text as prazo, x.situacao, x.versao, x.pessoal, x.criado_por, x.responsavel_id,
            r.nome as responsavel_nome, k.nome as criado_por_nome
       from tarefas x left join usuarios r on r.id = x.responsavel_id left join usuarios k on k.id = x.criado_por
      where x.prazo between $2 and $3 and x.situacao in ('A_FAZER', 'FAZENDO')
        and (x.responsavel_id = $1 or (x.criado_por = $1 and not x.pessoal))`, [u.id, ini, fim])).rows) {
    add('MINHAS', {
      data: r.prazo, tipo: r.pessoal ? 'TAREFA_PESSOAL' : 'TAREFA', titulo: r.titulo, link: `tarefas?ver=avulsa-${r.id}`,
      sub: r.pessoal ? 'Tarefa pessoal' : r.responsavel_id === u.id ? `Tarefa de ${r.criado_por_nome}` : `Tarefa com ${r.responsavel_nome}`,
      tarefa: `avulsa-${r.id}`, versao: r.versao, arrasta: mudaPrazoAvulsa(u, r), atrasado: r.prazo < hoje,
    });
  }

  // ---- Financeiro: vencimento das compras ainda não pagas (parte da empresa).
  if (acesso.financeiro) {
    for (const r of (await db.query(
      `select co.id, co.vencimento, i.nome, coalesce(f.nome, co.fornecedor_nome) as fornecedor, ${valorEmpresaSql('co')} as valor
         from compras co join pedido_itens i on i.id = co.item_id left join fornecedores f on f.id = co.fornecedor_id
        where co.situacao <> 'CANCELADO' and co.pago_em is null and not co.pago_legado and ${valorEmpresaSql('co')} > 0
          and co.vencimento between $1 and $2`, [ini, fim])).rows) {
      add('FINANCEIRO', { data: r.vencimento, tipo: 'VENCIMENTO', titulo: `Vence: ${r.nome}`, sub: `${r.fornecedor || ''} · R$ ${Number(r.valor).toFixed(2).replace('.', ',')}`, link: 'pagamentos', atrasado: iso(r.vencimento) < hoje });
    }
  }

  // ---- Engenharia: tarefas dos cronogramas do início ao fim (15/12/2026; antes, só o dia do fim) e marcos.
  //      Não arrastam: a data é do Gerente, no Cronograma. data = fim (como antes); inicio = início da faixa.
  //      A área Engenharia vê as tarefas de todos os projetos; os outros, as suas e as dos centros de que cuidam.
  {
    const todas = pode(u, 'engenharia');
    for (const r of (await db.query(
      `select t.id, t.nome, t.inicio::text as inicio, t.fim::text as fim, t.marco, t.situacao, t.critica, t.centro_id, t.responsavel_id, c.nome as projeto, r.nome as responsavel
         from eng_tarefas t join centros_custo c on c.id = t.centro_id left join usuarios r on r.id = t.responsavel_id
        where not t.resumo and t.fim is not null and coalesce(t.inicio, t.fim) <= $2 and t.fim >= $1
          and ($3 or t.responsavel_id = $4 or t.centro_id = any($5::int[]))`,
      [ini, fim, todas, u.id, u.cuida || []])).rows) {
      add('ENGENHARIA', {
        data: r.fim, inicio: r.inicio && r.inicio < r.fim ? r.inicio : null, tarefa: r.responsavel_id ? `eng-${r.id}` : null,
        tipo: r.marco ? 'MARCO' : 'TAREFA', titulo: `${r.marco ? 'Marco: ' : ''}${r.nome}`, link: `cronograma?id=${r.centro_id}&tarefa=${r.id}`,
        sub: `${r.projeto}${r.responsavel ? ` · ${r.responsavel}` : ''}${r.critica ? ' · caminho crítico' : ''}`,
        atrasado: r.situacao !== 'FEITO' && iso(r.fim) < hoje, finalizado: r.situacao === 'FEITO',
      });
    }
  }

  // ---- RH: todas as folgas, férias, atestados e provas aprovados (18/12/2026; antes, as minhas ficavam em Minhas
  //      datas, as da equipe na camada "Férias e folgas" e as dos projetos em Engenharia). Cada pedido (e cada dia
  //      de uma folga em blocos) entra uma vez só.
  const ausenciasVistas = new Set();
  const addAusencia = (r, d, e) => {
    const chave = `${r.id}:${d.dia}`;
    if (ausenciasVistas.has(chave)) return;
    ausenciasVistas.add(chave);
    add('RH', { data: d.dia, ...e });
  };
  const ateDia = (d) => `até ${d.fim.split('-').reverse().join('/')}`;
  const horasDe = (d) => `${String(d.horas).replace('.', ',')} h`;
  // As minhas e as dos pedidos em que me incluíram.
  for (const r of (await db.query(
    `select p.id, p.usuario_id, pu.nome, p.tipo, greatest(p.inicio, $2::date)::text as dia, p.inicio::text as inicio, p.fim::text as fim, p.horas, p.periodos
       from rh_pedidos p join usuarios pu on pu.id = p.usuario_id
      where (p.usuario_id = $1 or $1 = any(p.calendario_usuarios)) and p.estado = 'APROVADO' and daterange(p.inicio, p.fim, '[]') && daterange($2::date, $3::date, '[]')`, [u.id, ini, fim])).rows) {
    for (const d of ocorrenciasPedido(r, ini, fim)) addAusencia(r, d, {
      tipo: 'MEU_RH', titulo: `${NOME_PEDIDO[d.tipo]}${r.usuario_id === u.id ? '' : `: ${r.nome}`}${d.inicio !== d.fim ? ` ${ateDia(d)}` : ''}`,
      sub: d.horas ? horasDe(d) : 'Dia inteiro', link: r.usuario_id === u.id ? 'minhas?tipo=ferias' : 'calendario',
    });
  }
  // Ausências de quem tem tarefa aberta nos projetos de que a pessoa cuida (a área Engenharia vê todos), com o
  // projeto e se o Gerente já ajustou as datas do cronograma (só ele muda as datas).
  if (acesso.ausenciasProjetos) {
    for (const r of (await db.query(
      `select p.id, p.tipo, greatest(p.inicio, $1::date)::text as dia, p.fim::text as fim, p.horas,p.periodos, pu.nome, c.id as centro_id, c.nome as projeto, a.estado
         from rh_pedidos p join usuarios pu on pu.id = p.usuario_id
         join eng_tarefas t on t.responsavel_id = p.usuario_id and not t.resumo and t.situacao <> 'FEITO' and t.inicio <= p.fim and t.fim >= p.inicio
         join centros_custo c on c.id = t.centro_id
         left join eng_ausencias a on a.pedido_id = p.id and a.centro_id = c.id
        where p.estado = 'APROVADO' and p.tipo in ('FERIAS', 'FOLGA', 'ATESTADO')
          and daterange(p.inicio, p.fim, '[]') && daterange($1::date, $2::date, '[]')
          and ($3 or c.id = any($4::int[])) and p.usuario_id <> $5`, [ini, fim, pode(u, 'engenharia'), u.cuida || [], u.id])).rows) {
      for (const d of ocorrenciasPedido(r, ini, fim)) addAusencia(r, d, {
        tipo: 'AUSENCIA', titulo: `${TIPO_AUSENCIA[r.tipo]}: ${r.nome}`, link: `cronograma?id=${r.centro_id}&ausencias=1`,
        sub: `${r.projeto} · ${ateDia(d)}${d.horas ? ` · ${horasDe(d)}` : ''} · ${{ APLICADA: 'datas ajustadas', IGNORADA: 'datas mantidas' }[r.estado] || 'datas esperando o Gerente'}`,
      });
    }
  }
  // As de todos: o RH vê todas (com atestados e provas); os outros, as férias e folgas.
  for (const r of (await db.query(
    `select p.id, p.tipo, greatest(p.inicio, $1::date)::text as dia, p.fim::text as fim, p.horas, p.periodos, u.nome
       from rh_pedidos p join usuarios u on u.id = p.usuario_id
      where p.estado = 'APROVADO' and ($3 or p.tipo in ('FERIAS', 'FOLGA'))
        and daterange(p.inicio, p.fim, '[]') && daterange($1::date, $2::date, '[]')`, [ini, fim, acesso.rh])).rows) {
    for (const d of ocorrenciasPedido(r, ini, fim)) addAusencia(r, d, {
      tipo: r.tipo, titulo: `${NOME_PEDIDO[r.tipo]}: ${r.nome}`, sub: d.horas ? horasDe(d) : ateDia(d), link: acesso.rh ? 'rh-pedidos' : 'calendario',
    });
  }

  // ---- Eventos da empresa: os de todos e os ligados à pessoa (o RH e o ADM veem todos). Um por dia do período.
  //      O ADM e o RH pedem mudanças clicando no evento (evento_id); só valem com a aprovação da Diretoria.
  const edita = podeProporCalendario(u);
  if (camadas.includes('EVENTOS')) {
    const todos = u.adm || pode(u, 'rh');
    for (const r of (await db.query(
      `select e.id, e.titulo, e.data::text as data, e.data_fim::text as data_fim, to_char(e.hora_inicio, 'HH24:MI') as hora_inicio,
              to_char(e.hora_fim, 'HH24:MI') as hora_fim, e.descricao,e.local,e.retorno::text as retorno, e.tipo_id, e.usuario_id, e.versao, t.nome as tipo, t.icone, t.cor, t.abona, t.dobra, p.nome as pessoa
         from rh_eventos e join rh_tipos_evento t on t.id = e.tipo_id left join usuarios p on p.id = e.usuario_id
        where e.ativo and e.data <= $2 and e.data_fim >= $1 and ($3 or e.usuario_id is null or e.usuario_id = $4)`, [ini, fim, todos, u.id])).rows) {
      for (let d = r.data < ini ? ini : r.data; d <= r.data_fim && d <= fim; d = new Date(Date.parse(`${d}T00:00:00Z`) + 86400000).toISOString().slice(0, 10)) {
        add('EVENTOS', {
          data: d, tipo: 'EVENTO', titulo: `${r.icone} ${r.titulo}`, cor: r.cor,
          inicio:r.data,fim:r.data_fim,descricao:r.descricao,local:r.local,retorno:r.retorno,
          evento: edita ? { id: r.id, titulo: r.titulo, tipo_id: r.tipo_id, usuario_id: r.usuario_id, data: r.data, data_fim: r.data_fim, hora_inicio: r.hora_inicio, hora_fim: r.hora_fim, descricao: r.descricao,local:r.local,retorno:r.retorno, versao: r.versao } : null,
          hora_inicio: r.hora_inicio || null, hora_fim: r.hora_fim || null,
          sub: [r.tipo, r.hora_inicio ? `${r.hora_inicio}–${r.hora_fim}` : '', r.pessoa ? `só ${r.pessoa}` : '', r.abona ? 'abona horas' : '', r.dobra ? 'horas em dobro' : ''].filter(Boolean).join(' · '),
        });
      }
    }
  }

  // ---- Feriados (editados no próprio Calendário, com aprovação da Diretoria).
  for (const r of (await db.query(
    `select id, data::text as data, nome, abrangencia, internacional, conferir, conta, observacao, (chave is not null) as padrao, versao
       from feriados where conta and data between $1 and $2`, [ini, fim])).rows) {
    add('FERIADOS', { data: r.data, tipo: 'FERIADO', titulo: r.nome, sub: NOME_ABRANGENCIA[r.abrangencia], descricao:r.observacao, feriado: edita ? r : null });
  }

  eventos.sort((x, y) => x.data.localeCompare(y.data) || camadas.indexOf(x.camada) - camadas.indexOf(y.camada));
  // Um único filtro para eventos cadastrados, aniversários e feriados, inclusive para clientes antigos.
  const categoriasDeEvento = ['EVENTOS', 'ANIVERSARIOS', 'FERIADOS'];
  res.json({ mes,
    camadas: camadas.filter((id) => !['ANIVERSARIOS', 'FERIADOS'].includes(id)).map((id) => ({ id, rotulo: CAMADAS[id] })),
    eventos: eventos.map((ev) => categoriasDeEvento.includes(ev.camada) ? { ...ev, camada_origem: ev.camada, camada: 'EVENTOS' } : ev),
    edita,
  });
});
