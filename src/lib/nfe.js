// Leitura do XML da NF-e (modelo 55, layout 4.00 da SEFAZ): só os campos que a conferência usa.
// O XML é padronizado; sem biblioteca, lemos as tags pelo nome (com ou sem prefixo de namespace).
const tag = (xml, nome) => {
  const m = xml.match(new RegExp(`<(?:\\w+:)?${nome}(?:\\s[^>]*)?>([^<]*)</(?:\\w+:)?${nome}>`));
  return m ? m[1].trim() : '';
};
const bloco = (xml, nome) => {
  const m = xml.match(new RegExp(`<(?:\\w+:)?${nome}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${nome}>`));
  return m ? m[1] : '';
};
const todos = (xml, nome) => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${nome}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${nome}>`, 'g'))].map((m) => m[1]);
const somenteDigitos = (s) => String(s || '').replace(/\D/g, '');

export function lerNfe(texto) {
  const xml = String(texto || '');
  if (!/<(?:\w+:)?infNFe[\s>]/.test(xml)) return null; // não é NF-e
  const id = (xml.match(/<(?:\w+:)?infNFe[^>]*\sId="NFe(\d{44})"/) || [])[1] || '';
  const ide = bloco(xml, 'ide');
  const emit = bloco(xml, 'emit');
  const dest = bloco(xml, 'dest');
  const total = bloco(xml, 'ICMSTot');
  return {
    chave: id,
    numero: tag(ide, 'nNF'),
    serie: tag(ide, 'serie'),
    emissao: (tag(ide, 'dhEmi') || tag(ide, 'dEmi')).slice(0, 10) || null,
    cnpj_emitente: somenteDigitos(tag(emit, 'CNPJ') || tag(emit, 'CPF')),
    nome_emitente: tag(emit, 'xNome'),
    cnpj_destinatario: somenteDigitos(tag(dest, 'CNPJ') || tag(dest, 'CPF')),
    valor: Number(tag(total, 'vNF') || tag(xml, 'vNF') || 0),
    vencimentos: todos(xml, 'dup').map((d) => ({ data: tag(d, 'dVenc') || null, valor: Number(tag(d, 'vDup') || 0) })).filter((d) => d.data),
  };
}

// Confere a nota com a compra: fornecedor (CNPJ) e valor. Devolve a lista do que não bate.
export function conferirNfe(nota, compra) {
  const div = [];
  const cnpjForn = somenteDigitos(compra.fornecedor_documento);
  if (cnpjForn && nota.cnpj_emitente && cnpjForn !== nota.cnpj_emitente) {
    div.push(`CNPJ do emitente (${nota.cnpj_emitente}) não é o do fornecedor da compra (${cnpjForn})`);
  }
  // Despesas à parte (frete pago a outro, retirada) não estão na nota do fornecedor.
  const esperado = Number(compra.valor_total) - Number(compra.despesas || 0) - Number(compra.devolvido || 0);
  // Tolerância de 1% (mínimo R$ 1,00): arredondamentos e pequenas diferenças de frete.
  const tolerancia = Math.max(1, esperado * 0.01);
  if (nota.valor && Math.abs(nota.valor - esperado) > tolerancia) {
    const fmt = (v) => `R$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    div.push(`valor da nota (${fmt(nota.valor)}) diferente do valor da compra (${fmt(esperado)})`);
  }
  return div;
}
