const texto = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' });
const vazio = (v) => !v || /^[—–-]$/.test(v);

function valorDaCelula(celula) {
  const explicito = celula?.dataset.v;
  const valor = String(explicito ?? celula?.textContent ?? '').trim().replace(/\s+/g, ' ');
  if (vazio(valor)) return null;
  if (explicito !== undefined && /^-?\d+(?:\.\d+)?$/.test(valor)) return Number(valor);
  const data = /^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?$/.exec(valor);
  if (data) return Date.UTC(+data[3], +data[2] - 1, +data[1], +(data[4] || 0), +(data[5] || 0));
  const numero = valor.replace(/^R\$\s*/, '').replace(/\s*%$/, '');
  if (/^-?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d+)?$/.test(numero)) return Number(numero.replaceAll('.', '').replace(',', '.'));
  if (/^-?\d+\.\d+$/.test(numero)) return Number(numero);
  return valor;
}

export function compararCelulas(a, b, crescente = true) {
  const x = valorDaCelula(a), y = valorDaCelula(b);
  if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
  const resultado = typeof x === 'number' && typeof y === 'number' ? x - y : texto.compare(String(x), String(y));
  return crescente ? resultado : -resultado;
}

// Mantém totais e separadores no lugar e move linhas com rowspan como um só bloco.
export function ordenarCorpo(corpo, indice, crescente) {
  const linhas = [...corpo.rows], saida = [], blocos = [];
  const concluir = () => {
    blocos.sort((a, b) => compararCelulas(a[0].cells[indice], b[0].cells[indice], crescente));
    saida.push(...blocos.flat()); blocos.length = 0;
  };
  for (let i = 0; i < linhas.length;) {
    const linha = linhas[i];
    if (linha.matches('[data-nao-ordenar], [data-total], .total, .subtotal, .linha-total, .fin-total') || [...linha.cells].some((c) => c.colSpan > 1 || c.tagName === 'TH')) {
      concluir(); saida.push(linha); i++; continue;
    }
    let fim = i + 1;
    for (let j = i; j < fim && j < linhas.length; j++) {
      fim = Math.max(fim, j + Math.max(1, ...[...linhas[j].cells].map((c) => c.rowSpan)));
    }
    blocos.push(linhas.slice(i, fim)); i = fim;
  }
  concluir(); corpo.append(...saida);
}

function cabecalhos(tabela) {
  if (tabela.matches('[data-sem-ordenacao], [role="grid"]') || tabela.closest('.ec, .ag-mini, [role="grid"]')) return [];
  const primeira = tabela.rows[0];
  const origem = tabela.tHead || (primeira && [...primeira.cells].every((c) => c.tagName === 'TH') ? primeira : null);
  return [...(origem?.querySelectorAll('th') || [])].filter((th) =>
    th.colSpan === 1 && !th.matches('[data-sem-ordenacao]') && th.textContent.trim()
    && (th.querySelector('[data-ordenar]') || !th.querySelector('input, select, textarea, button, a, [contenteditable]')));
}

function indiceDaColuna(th) {
  const linhas = [...(th.closest('thead')?.rows || [th.parentElement])], grade = [];
  for (const [r, linha] of linhas.entries()) {
    grade[r] ||= [];
    let coluna = 0;
    for (const celula of linha.cells) {
      while (grade[r][coluna]) coluna++;
      if (celula === th) return coluna;
      for (let y = r; y < r + celula.rowSpan; y++) {
        grade[y] ||= [];
        for (let x = coluna; x < coluna + celula.colSpan; x++) grade[y][x] = true;
      }
      coluna += celula.colSpan;
    }
  }
  return th.cellIndex;
}

export function prepararTabela(tabela) {
  for (const th of cabecalhos(tabela)) {
    if (!th.querySelector('[data-ordenar]')) {
      const botao = tabela.ownerDocument.createElement('button');
      botao.type = 'button'; botao.className = 'ordenar'; botao.dataset.ordenar = '';
      botao.append(...th.childNodes); th.append(botao);
    }
    th.setAttribute('scope', 'col');
    if (!th.hasAttribute('aria-sort')) th.setAttribute('aria-sort', 'none');
    th.querySelector('[data-ordenar]').title = 'Ordenar de A a Z; clique novamente para inverter';
  }
}

const documentos = new WeakSet();
export function iniciarOrdenacaoDeTabelas(doc = document) {
  if (documentos.has(doc)) return;
  documentos.add(doc);
  const preparar = (raiz) => {
    if (raiz.nodeType !== 1 && raiz !== doc) return;
    const tabela = raiz.closest?.('table');
    if (tabela) prepararTabela(tabela);
    raiz.querySelectorAll?.('table').forEach(prepararTabela);
  };
  preparar(doc);
  const observador = new MutationObserver((mudancas) => {
    for (const m of mudancas) for (const no of m.addedNodes) preparar(no);
  });
  observador.observe(doc.documentElement, { childList: true, subtree: true });
  doc.addEventListener('click', (ev) => {
    const th = ev.target.closest('th');
    const tabela = th?.closest('table');
    if (!tabela || !cabecalhos(tabela).includes(th) || ev.target.closest('input, select, textarea, a')) return;
    const indice = indiceDaColuna(th);
    const crescente = th.getAttribute('aria-sort') !== 'ascending';
    cabecalhos(tabela).forEach((c) => c.setAttribute('aria-sort', c === th ? (crescente ? 'ascending' : 'descending') : 'none'));
    const evento = new CustomEvent('ordenacao-tabela', { bubbles: true, cancelable: true,
      detail: { indice, titulo: th.textContent.trim(), direcao: crescente ? 'asc' : 'desc' } });
    if (!tabela.dispatchEvent(evento)) return;
    for (const corpo of tabela.tBodies) ordenarCorpo(corpo, indice, crescente);
  });
}
