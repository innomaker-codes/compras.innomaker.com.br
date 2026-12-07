import { api, h, moeda, formulario, avisar, hojeISO, tabela } from '../ui.js';
import { contasPlano, centrosSim } from './fin-comum.js';
import { montarRelatorio, obterRelatorio, colunaMoeda } from './fin-visuais.js';

export const finAtivos = {
  titulo: 'Ativos e depreciação', entidades: ['fin_teste'],
  async montar(el) {
    const [plano, areas, projetos, titulos] = await Promise.all([contasPlano(), centrosSim('AREA'), centrosSim('PROJETO'), api('/api/fin/titulos?tipo=PAGAR')]);
    const opcoes = (f) => plano.filter((c) => c.ativo && c.analitica && f(c)).map((c) => ({ valor: c.id, rotulo: `${c.codigo} ${c.nome}` }));
    return montarRelatorio(el, {
      titulo: 'Ativos e depreciação', descricao: 'Controle os bens e reconheça sua depreciação por competência. Registrar a depreciação não cria conta a pagar nem movimenta o banco.',
      valores: {}, carregar: obterRelatorio('ativos'), acoes: h`<button class="btn btn-principal" data-acao="novo">Cadastrar bem</button>`,
      renderizar: (r) => tabela({ linhas: r, vazio: 'Cadastre um bem já existente ou vincule uma compra de imobilizado registrada em Contas a pagar.', colunas: [
        { titulo: 'Bem', valor: (a) => h`<strong>${a.codigo} · ${a.nome}</strong><span class="sub">${a.conta_codigo} ${a.conta_nome} · ${a.projeto_nome || 'Sem projeto'}</span>` },
        colunaMoeda('valor_aquisicao', 'Aquisição'), colunaMoeda('valor_residual', 'Residual'),
        { titulo: 'Vida útil', valor: (a) => `${a.vida_util_meses} meses · início ${a.inicio_depreciacao.slice(0, 7)}` },
        colunaMoeda('depreciado', 'Depreciação acumulada'), colunaMoeda('valor_contabil', 'Valor contábil'),
        { titulo: '', valor: (a) => Number(a.valor_contabil) > Number(a.valor_residual) ? h`<button class="btn btn-pequeno" data-acao="depreciar" data-id="${a.id}">Depreciar mês</button>` : 'Vida depreciável concluída' },
      ] }),
      linhasCSV: (r) => r, colunasCSV: [{ titulo: 'Bem', valor: (a) => a.nome }, ...['valor_aquisicao', 'valor_residual', 'vida_util_meses', 'depreciado', 'valor_contabil'].map((k) => ({ titulo: k, valor: (a) => a[k] }))],
      aoAcao: {
        novo: ({ recarregar }) => formulario({ titulo: 'Cadastrar bem', descricao: 'Compra confirmada: use o título de aquisição para não duplicar o ativo. Bem existente: registra abertura patrimonial, sem caixa ou receita. Informe vida útil e residual conforme a avaliação do bem.',
          campos: [
            { nome: 'nome', rotulo: 'Nome', obrigatorio: true }, { nome: 'descricao', rotulo: 'Descrição', tipo: 'textarea', max: 500 },
            { nome: 'origem_aquisicao', rotulo: 'Origem', tipo: 'select', vazio: false, opcoes: [{ valor: 'TITULO', rotulo: 'Compra já registrada em Contas a pagar' }, { valor: 'ABERTURA', rotulo: 'Bem existente (abertura patrimonial)' }] },
            { nome: 'titulo_id', rotulo: 'Título da compra (quando houver)', tipo: 'select', opcoes: titulos.filter((t) => !t.previsto && t.status !== 'CANCELADO' && plano.find((c) => c.id === t.conta_id)?.tipo === 'ATIVO').map((t) => ({ valor: t.id, rotulo: `${t.codigo} ${t.descricao} · ${moeda(t.valor)}` })) },
            { nome: 'data_aquisicao', rotulo: 'Data de aquisição', tipo: 'data', obrigatorio: true }, { nome: 'mes_inicio', rotulo: 'Início da depreciação (AAAA-MM)', obrigatorio: true },
            { nome: 'valor_aquisicao', rotulo: 'Valor de aquisição', tipo: 'moeda', obrigatorio: true }, { nome: 'valor_residual', rotulo: 'Valor residual estimado', tipo: 'moeda', obrigatorio: true },
            { nome: 'vida_util_meses', rotulo: 'Vida útil em meses', tipo: 'numero', min: 1, maxNum: 600, obrigatorio: true },
            { nome: 'conta_ativo_id', rotulo: 'Conta do bem', tipo: 'select', obrigatorio: true, opcoes: opcoes((c) => c.tipo === 'ATIVO' && c.natureza === 'D' && /^1\.5(?:0)?\./.test(c.codigo)) },
            { nome: 'conta_despesa_id', rotulo: 'Despesa de depreciação', tipo: 'select', obrigatorio: true, opcoes: opcoes((c) => c.linha_dre === 'DA' && c.natureza === 'D') },
            { nome: 'conta_acumulada_id', rotulo: 'Conta de depreciação acumulada', tipo: 'select', obrigatorio: true, opcoes: opcoes((c) => c.tipo === 'ATIVO' && c.natureza === 'C') },
            { nome: 'area_id', rotulo: 'Área', tipo: 'select', opcoes: areas }, { nome: 'projeto_id', rotulo: 'Projeto', tipo: 'select', opcoes: projetos },
          ],
          valores: { data_aquisicao: hojeISO(), mes_inicio: hojeISO().slice(0, 7), valor_residual: 0,
            conta_despesa_id: plano.find((c) => c.codigo === '4.8.01')?.id, conta_acumulada_id: plano.find((c) => c.codigo === '1.5.09')?.id },
          aoEnviar: async (d, opId) => { const r = await api('/api/fin/ativos', { metodo: 'POST', opId, dados: d }); avisar('Bem cadastrado.'); await recarregar(); return r; },
        }),
        depreciar: ({ recarregar }, id) => formulario({ titulo: 'Depreciar um mês', descricao: 'Usa depreciação linear em centavos, respeitando residual e vida útil. Um mês já registrado não é duplicado.',
          campos: [{ nome: 'mes', rotulo: 'Competência (AAAA-MM)', obrigatorio: true }], valores: { mes: hojeISO().slice(0, 7) },
          aoEnviar: async (d, opId) => { const r = await api(`/api/fin/ativos/${id}/depreciar`, { metodo: 'POST', opId, dados: d }); avisar('Depreciação registrada.'); await recarregar(); return r; },
        }),
      },
    });
  },
};
