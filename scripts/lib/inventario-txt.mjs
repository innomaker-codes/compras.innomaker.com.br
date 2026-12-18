// Leitura do inventário exportado da planilha (texto separado por tabulação, como o Google
// Planilhas copia): blocos "Planilha de Estoque: Inventário" (consumíveis, ativos, baixas) e o
// "estoque do LAVA" exportado do sistema antigo (V9). Campos entre aspas podem ter quebras de linha.

// Divide o texto em linhas e células, respeitando aspas ("" dentro de aspas = uma aspa).
export function lerTSV(texto) {
  const linhas = [];
  let linha = [];
  let celula = '';
  let aspas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (aspas) {
      if (c === '"' && texto[i + 1] === '"') { celula += '"'; i++; } else if (c === '"') aspas = false; else celula += c;
    } else if (c === '"' && celula === '') aspas = true;
    else if (c === '\t') { linha.push(celula); celula = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && texto[i + 1] === '\n') i++;
      linha.push(celula); linhas.push(linha); linha = []; celula = '';
    } else celula += c;
  }
  if (celula || linha.length) { linha.push(celula); linhas.push(linha); }
  return linhas;
}

const limpo = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const sem = (s) => limpo(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Data da planilha: "17/09/2026", "2026/07/22 00:00:00" ou número de série do Excel (45915).
export function dataPlanilha(v) {
  const s = limpo(v);
  if (!s) return null;
  if (/^\d{5}$/.test(s)) {
    const d = new Date(Date.UTC(1899, 11, 30) + Number(s) * 86400000);
    return d.toISOString().slice(0, 10);
  }
  let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = s.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return null;
}

const numero = (v) => {
  const s = limpo(v).replace(/\./g, '').replace(',', '.');
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

// Encontra os blocos pelo cabeçalho e devolve as linhas de cada um como objetos.
export function blocosInventario(linhas) {
  const blocos = [];
  let atual = null;
  for (const l of linhas) {
    const cel = l.map(limpo);
    const temID = cel[1] === 'ID' && /^n/i.test(cel[0]);
    const temIdItem = cel[0] === 'ID_ITEM';
    if (temID || temIdItem) {
      let tipo = 'inventario';
      if (temIdItem) tipo = 'lava';
      else if (cel.includes('Integracao V9 ID')) tipo = 'baixas';
      atual = { tipo, cabecalho: cel, linhas: [] };
      blocos.push(atual);
      continue;
    }
    if (!atual) continue;
    const idIdx = atual.tipo === 'lava' ? 0 : 1;
    if (!cel[idIdx]) continue;
    // Na planilha de estoque, linha sem produto é título ou anotação solta, não item.
    if (atual.tipo !== 'lava' && !cel[atual.cabecalho.indexOf('Produto')]) continue;
    const obj = {};
    atual.cabecalho.forEach((c, i) => { if (c && !(c in obj)) obj[c] = cel[i] ?? ''; });
    // Colunas de mesmo nome ("Tipo" aparece duas vezes): a segunda vira "Tipo 2".
    atual.cabecalho.forEach((c, i) => { if (c && atual.cabecalho.indexOf(c) !== i) obj[`${c} 2`] = cel[i] ?? ''; });
    atual.linhas.push(obj);
  }
  return blocos;
}

// Classificação do sistema novo: CON (consumível), TEC (componente com manutenção, uma linha
// por unidade), ATI (ativo/bem permanente, ou componente sem manutenção).
function classificar(tipo, manutencao) {
  const t = sem(tipo);
  if (t.startsWith('consum')) return 'CON';
  if (t.startsWith('component')) return manutencao ? 'TEC' : 'ATI';
  return 'ATI';
}
const simNao = (v) => ['sim', 's', 'yes', 'true'].includes(sem(v));

// Junta os blocos num inventário único. Planilha de estoque é a base; o "estoque do LAVA"
// é o mesmo inventário (itens do LAVA) e completa série, manual e manutenção. Baixas e
// itens excluídos ficam de fora.
export function montarInventario(blocos) {
  const itens = new Map();
  const apontamentos = [];
  const fora = { baixas: 0, excluidos: 0 };

  for (const b of blocos.filter((x) => x.tipo === 'inventario')) {
    for (const r of b.linhas) {
      const codigo = limpo(r.ID);
      const baixa = limpo(r.Baixa);
      if (baixa && !/^n[aã]o$/i.test(baixa)) { fora.baixas++; continue; }
      const manutencao = simNao(r['Passivel de Manutenção']);
      const qtd = numero(r.Quantidade);
      const item = {
        codigo_antigo: codigo,
        nome: limpo(r.Produto) || codigo,
        descricao: limpo(r['Descrição']),
        prefixo: classificar(r.Tipo, manutencao),
        manutencao,
        categoria: limpo(r.Tipo) === 'Consumível' ? 'Consumíveis' : '',
        unidade: limpo(r.Unidade) || 'un',
        quantidade: qtd && qtd > 0 ? qtd : 1,
        series: limpo(r['Número de série']) ? [limpo(r['Número de série'])] : [],
        local: limpo(r.Local) || 'Sem local',
        responsavel: limpo(r['Responsável']),
        centro: limpo(r['Centro de Custo']),
        data: dataPlanilha(r['Data Chegada'] || r['DATA DE CHEGADA']),
        manual: limpo(r['Manual se houver']),
        observacoes: [limpo(r['Anotações']), limpo(r['Tipo 2'] || r.Item) && `Uso: ${limpo(r['Tipo 2'] || r.Item)}`,
          sem(r['Disponibilidade Estoque']) === 'em manutencao' ? 'Estava em manutenção no inventário inicial.' : ''].filter(Boolean).join(' '),
        emprestavel_lava: false,
        origem: 'planilha de estoque',
      };
      if (!qtd) apontamentos.push({ codigo, motivo: 'Quantidade vazia na planilha: entrou 1. Confira no estoque.' });
      juntar(itens, item, apontamentos);
    }
  }

  for (const b of blocos.filter((x) => x.tipo === 'lava')) {
    for (const r of b.linhas) {
      const codigo = limpo(r.ID_ITEM);
      // A exportação do sistema antigo traz junto locais, configurações e categorias: só
      // as linhas com situação DISPONIVEL são itens.
      if (sem(r.STATUS) === 'excluido') { fora.excluidos++; continue; }
      if (sem(r.STATUS) !== 'disponivel' || sem(r.ATIVO) === 'nao') continue;
      const manutencao = simNao(r.CONTROLAR_MANUTENCAO) || simNao(r.PRECISA_MANUTENCAO);
      const qtd = numero(r.QUANTIDADE_TOTAL);
      const desc = limpo(r.DESCRICAO).replace(/\|?\s*Fabricante:\s*\|?\s*Modelo:\s*$/i, '').replace(/\s*\|\s*$/, '');
      const item = {
        codigo_antigo: codigo,
        nome: limpo(r.NOME_ITEM) || codigo,
        descricao: desc,
        prefixo: manutencao ? 'TEC' : 'ATI',
        manutencao,
        categoria: limpo(r.CATEGORIA),
        unidade: (limpo(r.UNIDADE) || 'un').toLowerCase() === 'un' ? 'un' : limpo(r.UNIDADE),
        quantidade: qtd && qtd > 0 ? qtd : 1,
        series: limpo(r.NUMERO_SERIE) ? [limpo(r.NUMERO_SERIE)] : [],
        local: limpo(r.NOME_LOCAL) || 'LAVA',
        responsavel: '',
        centro: '',
        data: dataPlanilha(r.DATA_CADASTRO),
        manual: limpo(r.MANUAL_PRODUTO_URL),
        observacoes: [limpo(r.OBSERVACOES), Number(r.QUANTIDADE_EM_POSSE) > 0 ? `${limpo(r.QUANTIDADE_EM_POSSE)} em posse de alguém no sistema antigo.` : '',
          Number(r.QUANTIDADE_MANUTENCAO) > 0 ? `${limpo(r.QUANTIDADE_MANUTENCAO)} em manutenção no sistema antigo.` : ''].filter(Boolean).join(' '),
        emprestavel_lava: true,
        origem: 'estoque do LAVA',
      };
      juntar(itens, item, apontamentos);
    }
  }
  // Consumível nunca tem controle de manutenção no sistema novo.
  for (const it of itens.values()) if (it.prefixo === 'CON') it.manutencao = false;
  // Item com manutenção vira uma linha por unidade. Muitas unidades sem número de série
  // (ex.: 300 baterias) entram numa linha só, para conferência.
  for (const it of itens.values()) {
    if (it.manutencao && it.quantidade > 20 && it.series.length < it.quantidade) {
      apontamentos.push({ codigo: it.codigo_antigo, motivo: `${it.quantidade} ${it.unidade} marcados com manutenção, sem número de série: entraram numa linha só, sem controle por unidade.` });
      it.manutencao = false;
      if (it.prefixo === 'TEC') it.prefixo = 'ATI';
    }
    if (it.manutencao && !Number.isInteger(it.quantidade)) { it.manutencao = false; if (it.prefixo === 'TEC') it.prefixo = 'ATI'; }
  }
  return { itens: [...itens.values()], apontamentos, fora };
}

// Mesmo código antigo: é o mesmo item. A planilha de estoque é a base; o estoque do LAVA
// completa o que faltar. Repetições dentro da planilha (mesmo código, outras unidades) somam.
function juntar(itens, novo, apontamentos) {
  const atual = itens.get(novo.codigo_antigo);
  if (!atual) { itens.set(novo.codigo_antigo, novo); return; }
  if (novo.origem === atual.origem) {
    if (sem(novo.nome) !== sem(atual.nome)) {
      // Códigos iguais para produtos diferentes: o segundo ganha um sufixo e é apontado.
      let n = 2;
      while (itens.has(`${novo.codigo_antigo}#${n}`)) n++;
      apontamentos.push({ codigo: novo.codigo_antigo, motivo: `Código repetido para "${atual.nome}" e "${novo.nome}": o segundo entrou como ${novo.codigo_antigo}#${n}.` });
      itens.set(`${novo.codigo_antigo}#${n}`, { ...novo, codigo_antigo: `${novo.codigo_antigo}#${n}` });
      return;
    }
    atual.quantidade += novo.quantidade;
    atual.series.push(...novo.series);
    if (novo.local !== atual.local) atual.observacoes = [atual.observacoes, `Também em ${novo.local}.`].filter(Boolean).join(' ');
    return;
  }
  // Planilha de estoque + estoque do LAVA: completa série, manual, descrição e manutenção.
  if (!atual.series.length && novo.series.length) atual.series = novo.series;
  atual.manual = atual.manual || novo.manual;
  atual.descricao = atual.descricao || novo.descricao;
  atual.categoria = atual.categoria || novo.categoria;
  atual.emprestavel_lava = atual.prefixo !== 'CON';
  if (novo.manutencao && !atual.manutencao && atual.prefixo !== 'CON') { atual.manutencao = true; atual.prefixo = 'TEC'; }
  if (novo.quantidade !== atual.quantidade) {
    apontamentos.push({ codigo: atual.codigo_antigo, motivo: `Quantidade ${atual.quantidade} na planilha de estoque e ${novo.quantidade} no estoque do LAVA: valeu a planilha de estoque.` });
  }
}
