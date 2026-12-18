// Ponto pelo PontoFácil (decisões de 09/12/2026, docs/rh.md):
//  - A cada 10 minutos (rotinas) e no botão "Atualizar agora" do RH, as pessoas e as batidas do
//    PontoFácil são copiadas para rh_ponto_pessoas e rh_batidas. Batida apagada lá some daqui.
//  - O funcionário daqui é ligado à pessoa de lá pelo cadastro do RH (ponto_id); com o mesmo e-mail,
//    liga sozinho.
//  - As marcações de cada dia (em Brasília) alimentam o banco de horas (src/lib/rh-banco.js).
import { clienteConfigurado, TIPO_DE_LA, emBrasilia } from './pontofacil.js';

const CHAVE_STATUS = 'ponto_sincronizacao';

export async function statusPonto(q) {
  const r = (await q.query('select valor from configuracoes where chave = $1', [CHAVE_STATUS])).rows[0];
  return { ligado: Boolean(clienteConfigurado()), ...(r?.valor || {}) };
}

async function gravarStatus(q, valor) {
  await q.query(
    `insert into configuracoes (chave, valor) values ($1, $2) on conflict (chave) do update set valor = $2`, [CHAVE_STATUS, JSON.stringify(valor)],
  );
}

// Lê o PontoFácil e regrava a cópia. Erro de comunicação: a cópia fica como estava e o erro vai para o status.
export async function sincronizarPonto(db, { cliente = clienteConfigurado() } = {}) {
  if (!cliente) return { ligado: false };
  const em = new Date().toISOString();
  let pessoas;
  let batidas;
  try {
    [pessoas, batidas] = await Promise.all([cliente.pessoas(), cliente.batidas()]);
    if (!Array.isArray(pessoas) || !Array.isArray(batidas)) throw new Error('O PontoFácil devolveu um formato inesperado.');
  } catch (e) {
    const anterior = await statusPonto(db);
    await gravarStatus(db, { ...anterior, ligado: undefined, erro: e.message, tentativa_em: em });
    return { ligado: true, ok: false, erro: e.message };
  }
  const validas = batidas.filter((b) => Number.isInteger(Number(b.id)) && Number.isInteger(Number(b.employee_id)) && TIPO_DE_LA[b.type] && !Number.isNaN(Date.parse(b.timestamp)));
  const exec = async (q) => {
    await q.query('select usuario_id from rh_funcionarios order by usuario_id for update');
    // Pessoas.
    const ids = pessoas.map((p) => Number(p.id)).filter(Number.isInteger);
    await q.query(
      `insert into rh_ponto_pessoas (id, nome, email, cargo, ativo, atualizado_em)
       select * , true, now() from unnest($1::int[], $2::text[], $3::text[], $4::text[])
       on conflict (id) do update set nome = excluded.nome, email = excluded.email, cargo = excluded.cargo, ativo = true, atualizado_em = now()`,
      [ids, pessoas.map((p) => String(p.name || '').trim() || `Pessoa ${p.id}`), pessoas.map((p) => String(p.email || '').trim().toLowerCase()), pessoas.map((p) => String(p.role || ''))],
    );
    await q.query('update rh_ponto_pessoas set ativo = false where not (id = any($1::int[])) and ativo', [ids]);
    // Batidas: regrava todas (são poucas: alguns milhares por ano).
    const col = (fn) => validas.map(fn);
    const locais = validas.map((b) => emBrasilia(b.timestamp));
    await q.query(
      `insert into rh_batidas (id, pessoa_id, tipo, momento, data, hora, nota, editado_por, editado_em, registrado_em, sincronizado_em)
       select *, now() from unnest($1::int[], $2::int[], $3::text[], $4::timestamptz[], $5::date[], $6::text[], $7::text[], $8::text[], $9::timestamptz[], $10::timestamptz[])
       on conflict (id) do update set pessoa_id = excluded.pessoa_id, tipo = excluded.tipo, momento = excluded.momento, data = excluded.data,
         hora = excluded.hora, nota = excluded.nota, editado_por = excluded.editado_por, editado_em = excluded.editado_em,
         registrado_em = excluded.registrado_em, sincronizado_em = now()`,
      [col((b) => Number(b.id)), col((b) => Number(b.employee_id)), col((b) => TIPO_DE_LA[b.type]), col((b) => new Date(b.timestamp).toISOString()),
        locais.map((l) => l.data), locais.map((l) => l.hora), col((b) => String(b.notes || '')), col((b) => (b.edited_by ? String(b.edited_by) : null)),
        col((b) => (b.edited_at ? new Date(b.edited_at).toISOString() : null)), col((b) => (b.created_at ? new Date(b.created_at).toISOString() : null))],
    );
    const apagadas = (await q.query('delete from rh_batidas where not (id = any($1::int[])) returning id', [col((b) => Number(b.id))])).rows.length;
    // Liga pelo e-mail quem ainda não está ligado (uma pessoa de lá para um funcionário daqui).
    const ligados = (await q.query(
      `update rh_funcionarios f set ponto_id = p.id, atualizado_em = now()
         from usuarios u, rh_ponto_pessoas p
        where u.id = f.usuario_id and f.ponto_id is null and f.registra_ponto and p.ativo and p.email <> '' and lower(u.email) = p.email
          and not exists (select 1 from rh_funcionarios x where x.ponto_id = p.id)
          and (select count(*) from rh_ponto_pessoas p2 where p2.email = p.email) = 1
        returning f.usuario_id`,
    )).rows.length;
    const status = { ok: true, em, pessoas: ids.length, batidas: validas.length, apagadas, ligados, erro: null, tentativa_em: em };
    await gravarStatus(q, status);
    return status;
  };
  const status = db.tx ? await db.tx(exec) : await exec(db);
  return { ligado: true, ...status };
}

// Marcações por dia de uma pessoa do PontoFácil, no formato do banco de horas: Map(data → [{ hora, tipo, id, nota }]).
// Saída de madrugada (antes das 06:00) logo depois de uma entrada do dia anterior conta no dia anterior
// (o banco de horas entende saída antes da entrada como trabalho depois da meia-noite).
export async function marcacoesDoPonto(q, pontoId) {
  const mapa = new Map();
  if (!pontoId) return mapa;
  const lista = (await q.query(
    'select id, data::text as data, hora, tipo, momento, nota, editado_por,editado_em from rh_batidas where pessoa_id = $1 order by momento, id', [pontoId],
  )).rows;
  let anterior = null;
  for (const b of lista) {
    let dia = b.data;
    if (b.tipo === 'SAIDA' && b.hora < '06:00' && anterior?.tipo === 'ENTRADA' && anterior.data < b.data) dia = anterior.dia;
    const m = { hora: b.hora, tipo: b.tipo, id: b.id, data:b.data,momento:b.momento, nota: b.nota, manual: !/qr/i.test(b.nota || '') || Boolean(b.editado_por),alterada:Boolean(b.editado_por||b.editado_em) };
    if (!mapa.has(dia)) mapa.set(dia, []);
    mapa.get(dia).push(m);
    anterior = { ...b, dia };
  }
  return mapa;
}
