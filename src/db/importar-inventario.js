// Carga do inventário antigo no estoque. Recebe o pacote gerado por
// scripts/preparar-inventario.mjs (itens já juntados e conferidos) e grava tudo numa transação:
// locais que faltarem, itens (com o código do sistema novo e o código antigo guardado),
// entrada inicial no estoque e auditoria. A mesma fonte não é carregada duas vezes, e itens
// cujo código antigo já existe no estoque são pulados (nunca duplica).
import { criarItensEstoque } from '../lib/estoque.js';

const sem = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Nomes usados na planilha de estoque para os centros de custo do sistema.
const APELIDOS_CENTRO = {
  'sailwing f boat': 'vela f boat', 'sailwing fboat': 'vela f boat', fboat: 'vela f boat', 'f boat': 'vela f boat',
  ufrj: 'ufrj painel eletrico lafae', sabesp: 'adaptacoes da sabesp',
};

export async function importarInventario(db, pacote, { dataPadrao = '2026-03-31' } = {}) {
  if (!pacote?.sha256 || !Array.isArray(pacote.itens)) throw new Error('Pacote de inventário inválido.');
  return db.tx(async (q) => {
    const ja = (await q.query('select resumo from importacoes_inventario where sha256 = $1', [pacote.sha256])).rows[0];
    if (ja) return { repetida: true, ...ja.resumo };

    // Locais: cria os que faltarem.
    const locais = new Map((await q.query('select id, nome from locais')).rows.map((l) => [sem(l.nome), l.id]));
    let locaisCriados = 0;
    for (const nome of [...new Set(pacote.itens.map((i) => i.local))]) {
      if (locais.has(sem(nome))) continue;
      const r = (await q.query(
        `insert into locais (nome, descricao) values ($1, 'Criado pela carga do inventário antigo.') returning id`, [nome],
      )).rows[0];
      locais.set(sem(nome), r.id);
      locaisCriados++;
    }

    // Centros de custo pelo nome (ou apelido usado na planilha).
    const centros = (await q.query('select id, nome from centros_custo')).rows;
    const centroDe = (nome) => {
      if (!nome) return null;
      const alvo = APELIDOS_CENTRO[sem(nome)] || sem(nome);
      return centros.find((c) => sem(c.nome) === alvo)?.id ?? null;
    };

    const apontamentos = [...(pacote.apontamentos || [])];
    let itensCriados = 0;
    let linhasCriadas = 0;
    let pulados = 0;
    for (const it of pacote.itens) {
      const existe = (await q.query('select 1 from estoque_itens where lower(codigo_antigo) = lower($1) limit 1', [it.codigo_antigo])).rows[0];
      if (existe) { pulados++; continue; }
      const centroId = centroDe(it.centro);
      if (it.centro && !centroId) apontamentos.push({ codigo: it.codigo_antigo, motivo: `Centro de custo "${it.centro}" não encontrado: o item ficou sem projeto.` });
      // Série que já existe no estoque: o item entra sem ela, e fica apontado.
      const series = [];
      for (const s of it.series || []) {
        const dup = (await q.query('select codigo from estoque_itens where lower(serie) = lower($1)', [s])).rows[0];
        if (dup) apontamentos.push({ codigo: it.codigo_antigo, motivo: `Número de série "${s}" já pertence a ${dup.codigo}: entrou sem série.` });
        series.push(dup ? '' : s);
      }
      const obs = [it.observacoes, `Código antigo: ${it.codigo_antigo} (${it.origem}).`].filter(Boolean).join(' ');
      const { criados } = await criarItensEstoque(q, {
        prefixo: it.prefixo,
        manutencao: it.manutencao,
        nome: it.nome.slice(0, 160),
        descricao: (it.descricao || '').slice(0, 2000),
        categoria: (it.categoria || '').slice(0, 60),
        unidade: (it.unidade || 'un').slice(0, 30),
        quantidade: it.quantidade,
        series,
        local_id: locais.get(sem(it.local)),
        centro_id: centroId,
        unitario: 0,
        origem: 'MIGRACAO',
        observacoes: obs.slice(0, 1000),
        referencia: '',
        responsavel: (it.responsavel || '').slice(0, 160),
        manual: (it.manual || '').slice(0, 1000),
        data: it.data || dataPadrao,
        usuarioId: null,
        observacaoMovimento: 'Inventário inicial (planilha antiga)',
      });
      for (const c of criados) {
        await q.query('update estoque_itens set codigo_antigo = $2, emprestavel_lava = $3 where id = $1',
          [c.id, it.codigo_antigo, Boolean(it.emprestavel_lava) && it.prefixo !== 'CON']);
        await q.query(
          `insert into auditoria (usuario_id, usuario_email, usuario_nome, entidade, entidade_id, rotulo, acao, depois)
           values (null, 'importacao', 'Carga do inventário antigo', 'estoque', $1, $2, 'Importado do inventário antigo', $3)`,
          [String(c.id), `${c.codigo} ${c.nome}`, JSON.stringify({ codigo_antigo: it.codigo_antigo, origem: it.origem, local: it.local })],
        );
      }
      itensCriados++;
      linhasCriadas += criados.length;
    }
    const resumo = { itens: itensCriados, linhas: linhasCriadas, pulados, locaisCriados, apontamentos: apontamentos.length, fora: pacote.fora };
    await q.query('insert into importacoes_inventario (sha256, arquivo, resumo) values ($1, $2, $3)',
      [pacote.sha256, pacote.arquivo || '', JSON.stringify({ ...resumo, lista_apontamentos: apontamentos })]);
    return { repetida: false, ...resumo, lista_apontamentos: apontamentos };
  });
}
