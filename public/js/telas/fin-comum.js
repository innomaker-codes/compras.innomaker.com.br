// Financeiro teste (simulação): constantes e ajudas comuns às telas /fin (fin.js, fin-*.js).
import { api, h, esc, avisar } from '../ui.js';
import { criarFiltros } from '../filtros.js';

export const STATUS = {
  PREVISTO: ['Previsto', 'off'], EM_ABERTO: ['Em aberto', 'info'], PARCIAL: ['Parcial', 'alerta'], LIQUIDADO: ['Quitado', 'ok'],
  VENCIDO: ['Vencido', 'perigo'], CANCELADO: ['Cancelado', 'off'], EXCEDENTE: ['Excedente – revisar', 'perigo'],
};
export const FORMAS = [['', '—'], ['BOLETO', 'Boleto'], ['PIX', 'PIX'], ['TED', 'TED'], ['CARTAO', 'Cartão'], ['DEBITO_AUTOMATICO', 'Débito automático'], ['DINHEIRO', 'Dinheiro']];
export const TIPOS_CONTA = { CORRENTE: 'Conta corrente', POUPANCA: 'Poupança', APLICACAO: 'Aplicação', CAIXA: 'Caixa', CARTAO: 'Cartão' };
// Tipo da conta do plano por extenso e nível na árvore (recuo por classe: o CSP bloqueia style inline).
export const TIPO_CONTA_NOME = { ATIVO: 'Ativo', PASSIVO: 'Passivo', PL: 'Patrimônio líquido', RECEITA: 'Receita', DEDUCAO: 'Dedução', CUSTO: 'Custo', DESPESA: 'Despesa', FINANCEIRA: 'Financeira', IR: 'IR e CSLL' };
export const nivelConta = (codigo) => Math.min(String(codigo).split('.').length - 1, 4);
export const opcoesDe = (lista) => lista.map(([valor, rotulo]) => ({ valor, rotulo }));
export const somaMeses = (iso, n) => {
  const [a, m, d] = iso.split('-').map(Number);
  const alvo = new Date(Date.UTC(a, m - 1 + n, 1));
  const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
  alvo.setUTCDate(Math.min(d, ultimo));
  return alvo.toISOString().slice(0, 10);
};
export const centavos = (v) => {
  const t = String(v ?? '').trim().replace(/\s|R\$/g, '');
  return Math.round(Number((t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t) || 0) * 100);
};

export const contasPlano = () => api('/api/fin/contas');
// Barra de filtros das listas: a mesma do Financeiro (busca, projeto, período, De/Até e Limpar filtros),
// mas com os projetos da simulação (os inativos marcados), nunca os centros de custo do sistema.
export async function filtrosLista(opcoes = {}) {
  const centros = opcoes.projeto === false ? [] : (await api('/api/fin/centros?tipo=PROJETO'))
    .map((c) => ({ valor: c.id, rotulo: c.ativo ? c.nome : `${c.nome} (inativo)` }));
  return criarFiltros({ ...opcoes, centros });
}
export const projetosDoRateio = (t) => (t.rateio || []).map((r) => r.projeto_id).filter(Boolean);
export const centrosSim = async (tipo) => (await api(`/api/fin/centros?tipo=${tipo}`)).filter((c) => c.ativo).map((c) => ({ valor: c.id, rotulo: c.nome }));
export const pessoasSim = async (tipo) => (await api(`/api/fin/pessoas?tipo=${tipo}`)).filter((p) => p.ativo).map((p) => ({ valor: p.id, rotulo: p.nome }));
export const TIPOS_PESSOA = [['FORNECEDOR', 'Fornecedores'], ['CLIENTE', 'Clientes'], ['COLABORADOR', 'Colaboradores']];
export const NOME_PESSOA = { FORNECEDOR: 'fornecedor', CLIENTE: 'cliente', COLABORADOR: 'colaborador' };
// O que cada perfil simulado pode (barra "Agindo como" e ADM › Acessos).
export const PERFIS_TXT = {
  ADMINISTRADOR: 'Faz tudo, inclusive configurações e lançar em período fechado para operadores.',
  FINANCEIRO: 'Lança e paga contas, cuida das contas bancárias e da conciliação. Não aprova pagamentos nem muda configurações.',
  APROVADOR: 'Vê tudo e decide aprovações (pagamentos, compras e reembolsos).',
  SOLICITANTE: 'Vê tudo e só registra documentos simulados (compras, reembolsos, manutenção).',
  CONSULTA: 'Só vê.',
};
export const contasBancarias = () => api('/api/fin/contas-bancarias');
// Contas analíticas ativas para um seletor, agrupadas pelo grupo do plano (o mesmo da DRE).
export const analiticas = (lista, tipos) => {
  const porId = new Map(lista.map((k) => [k.id, k]));
  return lista.filter((k) => k.analitica && k.ativo && !k.bancaria && (!tipos || tipos.includes(k.tipo)))
    .map((k) => ({ valor: k.id, rotulo: k.nome, grupo: porId.get(k.pai_id)?.nome || TIPO_CONTA_NOME[k.tipo] || '', tipo: k.tipo }));
};
// Receitas operacionais e custos de projeto exigem projeto (mesma regra do servidor).
export const TIPOS_COM_PROJETO = ['RECEITA', 'CUSTO'];

// Exporta linhas para CSV (abre no Excel). colunas: [{ titulo, valor: (linha) => texto }]
export function baixarCSV(nome, linhas, colunas) {
  const celula = (v) => {
    let t = String(v ?? '');
    // Preserve números negativos; textos que parecem fórmulas ficam como texto no Excel.
    if (/^[\s]*[=+@-]/.test(t) && !/^-?\d+(?:[.,]\d+)?$/.test(t.trim())) t = `'${t}`;
    return /[";\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const corpo = [colunas.map((c) => celula(c.titulo)).join(';'), ...linhas.map((l) => colunas.map((c) => celula(c.valor(l))).join(';'))].join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF' + corpo], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = nome.endsWith('.csv') ? nome : `${nome}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// PDF: abre a impressão do navegador só com o conteúdo do elemento (o usuário salva como PDF).
export function imprimirPDF(el, titulo) {
  const w = window.open('', '_blank');
  if (!w) return avisar('Permita a abertura da janela de impressão neste site.', 'erro');
  const css = [...document.querySelectorAll('link[rel=stylesheet]')].map((l) => `<link rel="stylesheet" href="${l.href}">`).join('');
  w.onload = () => { w.print(); };
  const estiloImpressao = new URL('/css/financeiro-impressao.css', window.location.href).href;
  w.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(titulo)}</title>${css}<link rel="stylesheet" href="${estiloImpressao}"></head><body class="impressao">${el.innerHTML}</body></html>`);
  w.document.close();
}

// Lê um arquivo do <input type=file> e devolve { nome, conteudo (base64) }.
export function lerArquivo(arquivo) {
  return new Promise((ok, falha) => {
    const r = new FileReader();
    r.onload = () => ok({ nome: arquivo.name, conteudo: String(r.result).split(',')[1] || '' });
    r.onerror = () => falha(new Error('Não consegui ler o arquivo.'));
    r.readAsDataURL(arquivo);
  });
}

export const linkArquivo = (id, nome) => h`<a href="/api/fin/arquivos/${id}" target="_blank" rel="noopener">${nome || 'arquivo'}</a>`;
void api;
