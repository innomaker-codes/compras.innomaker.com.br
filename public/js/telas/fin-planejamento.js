// Financeiro teste · Planejamento: fluxo de caixa, projetos, orçamento, previsto x realizado.
import { api, h, tabela, numeros, moeda, dataBR, hojeISO, formulario, avisar, dialogoEnvio } from '../ui.js';
import { contasPlano, centrosSim, analiticas } from './fin-comum.js';
import { montarRelatorio, obterRelatorio, colunaMoeda, percentual, graficoSaldo } from './fin-visuais.js';

const anoAtual = () => hojeISO().slice(0, 4);
const MESES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const csvMoeda = (campo, titulo) => ({ titulo, valor: (r) => Number(r[campo]).toFixed(2).replace('.', ',') });

export const finFluxo = {
  titulo: 'Fluxo de caixa', entidades: ['fin_teste'],
  async montar(el) {
    const contas = await api('/api/fin/contas-bancarias');
    return montarRelatorio(el, {
      titulo: 'Fluxo de caixa', descricao: 'Antecipe a necessidade de caixa. O realizado vem dos movimentos; a projeção considera títulos, recorrências e compromissos, sem duplicar o que já foi lançado.',
      valores: { de: `${hojeISO().slice(0, 7)}-01`, ate: new Date(Date.parse(`${hojeISO()}T12:00:00Z`) + 30 * 86400000).toISOString().slice(0, 10), visao: 'diaria', cenario: 'realista', conta_bancaria_id: '' },
      filtros: [['de', 'De', 'date'], ['ate', 'Até', 'date'],
        ['visao', 'Agrupar', 'select', [['diaria', 'Dia'], ['semanal', 'Semana'], ['mensal', 'Mês']]],
        ['cenario', 'Cenário', 'select', [['realista', 'Realista'], ['otimista', 'Otimista'], ['pessimista', 'Pessimista']]],
        ['conta_bancaria_id', 'Conta', 'select', [['', 'Todas as contas'], ...contas.map((c) => [c.id, c.nome])]]],
      carregar: obterRelatorio('fluxo'),
      renderizar: (r) => h`${numeros([['Saldo atual', moeda(r.saldo_atual)], ['Saldo no fim do horizonte', moeda(r.saldo_final)],
        ['Menor saldo projetado', r.minimo ? moeda(r.minimo.saldo) : '—', r.minimo ? dataBR(r.minimo.data) : 'Período sem projeção futura']])}
        ${r.inicio > r.hoje ? h`<p class="fin-nota">O saldo inicial deste período futuro já considera os compromissos e títulos projetados até a véspera.</p>` : ''}
        ${r.alerta ? h`<p class="fin-alerta" role="status">Atenção ao caixa em ${dataBR(r.alerta.data)}: ${moeda(r.alerta.saldo)}, abaixo do limite de ${moeda(r.limite_alerta)}.</p>` : ''}
        ${!r.projecao_na_conta ? h`<p class="fin-nota">Esta conta mostra apenas movimentos registrados. Títulos sem conta definida entram na conta padrão ou na visão consolidada.</p>` : ''}
        ${graficoSaldo(r.periodos.map((p) => ({ data: p.fim, saldo: p.saldo_final })), 'Saldo realizado e projetado')}
        <section class="bloco"><h2>Entradas, saídas e saldo por período</h2>
        ${tabela({ linhas: r.periodos, vazio: 'Nenhum período.', colunas: [
          { titulo: 'Período', valor: (p) => h`${dataBR(p.inicio)}${p.inicio !== p.fim ? ` a ${dataBR(p.fim)}` : ''}<span class="sub">${{ REALIZADO: 'Realizado', HOJE: 'Hoje · realizado e projetado', PROJETADO: 'Projetado' }[p.fase]}</span>` },
          colunaMoeda('saldo_inicial', 'Saldo inicial'), colunaMoeda('abertura', 'Aberturas / ajustes'),
          colunaMoeda('entradas', 'Entradas realizadas'), colunaMoeda('saidas', 'Saídas realizadas'),
          { titulo: 'A receber / previsto', classe: 'num', valor: (p) => moeda(Number(p.receber) + Number(p.previsto_receber)) },
          { titulo: 'A pagar / previsto / comprometido', classe: 'num', valor: (p) => moeda(Number(p.pagar) + Number(p.previsto_pagar) + Number(p.comprometido)) },
          colunaMoeda('saldo_final', 'Saldo final'),
        ] })}</section>
        <section class="bloco"><h2>O que compõe a projeção</h2>${tabela({ linhas: r.itens, vazio: 'Nenhum título, recorrência ou compromisso neste horizonte.', colunas: [
          { titulo: 'Data projetada', valor: (p) => dataBR(p.data) },
          { titulo: 'Descrição', valor: (p) => p.titulo_id ? h`<a href="#/fin-${p.tipo === 'PAGAR' ? 'pagar' : 'receber'}?id=${p.titulo_id}">${p.descricao}</a>` : p.descricao },
          { titulo: 'Pessoa', valor: (p) => p.favorecido }, { titulo: 'Origem', valor: (p) => p.categoria },
          { titulo: 'Sentido', valor: (p) => p.tipo === 'PAGAR' ? 'Saída' : 'Entrada' }, colunaMoeda('valor', 'Valor'),
        ] })}</section>`,
      linhasCSV: (r) => r.periodos,
      colunasCSV: [{ titulo: 'De', valor: (r) => r.inicio }, { titulo: 'Até', valor: (r) => r.fim },
        ...['saldo_inicial', 'abertura', 'entradas', 'saidas', 'transferencias', 'receber', 'pagar', 'previsto_receber', 'previsto_pagar', 'comprometido', 'saldo_final'].map((n) => csvMoeda(n, n))],
    });
  },
};

export const finOrcamento = {
  titulo: 'Orçamento', entidades: ['fin_teste'],
  async montar(el) {
    const [plano, areas, projetos] = await Promise.all([contasPlano(), centrosSim('AREA'), centrosSim('PROJETO')]);
    const editar = async ({ recarregar, valores }, linha) => formulario({
      titulo: linha ? `Orçar: ${linha.conta_nome}` : 'Nova linha de orçamento',
      descricao: 'Defina as metas mensais da conta. Valor zero remove a célula. A lista prevista dos projetos é acompanhada separadamente.',
      campos: [
        { nome: 'conta_id', rotulo: 'Conta do plano', tipo: 'select', obrigatorio: true, opcoes: analiticas(plano, ['RECEITA', 'DEDUCAO', 'CUSTO', 'DESPESA', 'FINANCEIRA', 'IR']), largo: true },
        { nome: 'area_id', rotulo: 'Área', tipo: 'select', opcoes: areas }, { nome: 'projeto_id', rotulo: 'Projeto', tipo: 'select', opcoes: projetos },
        ...MESES.map((m, i) => ({ nome: `m${i}`, rotulo: m, tipo: 'moeda' })),
      ],
      valores: { conta_id: linha?.conta_id, area_id: linha?.area_id ?? valores.area_id, projeto_id: linha?.projeto_id ?? (valores.projeto_id === 'nenhum' ? '' : valores.projeto_id),
        ...Object.fromEntries(MESES.map((_, i) => [`m${i}`, linha?.meses[i] || 0])) },
      aoEnviar: async (d, opId) => {
        if (linha && [String(d.conta_id), String(d.area_id || ''), String(d.projeto_id || '')].join('|') !== [String(linha.conta_id), String(linha.area_id || ''), String(linha.projeto_id || '')].join('|')) {
          throw new Error('Para mudar conta, área ou projeto, crie uma nova linha. Nesta edição, mantenha os dados da linha original.');
        }
        const r = await api('/api/fin/orcamento/celulas', { metodo: 'PUT', opId, dados: { ano: valores.ano,
          itens: MESES.map((_, i) => ({ conta_id: d.conta_id, area_id: d.area_id, projeto_id: d.projeto_id, mes: i + 1, valor: d[`m${i}`] || 0 })) } });
        avisar('Orçamento gravado.'); await recarregar(); return r;
      },
    });
    return montarRelatorio(el, {
      titulo: 'Orçamento', descricao: 'Planeje receitas e despesas por mês, conta, área e projeto. Compare depois com o que foi registrado por competência.',
      valores: { ano: anoAtual(), area_id: '', projeto_id: '' },
      filtros: [['ano', 'Ano', 'number'], ['area_id', 'Área', 'select', [['', 'Todas'], ...areas.map((a) => [a.valor, a.rotulo])]],
        ['projeto_id', 'Projeto', 'select', [['', 'Todos'], ['nenhum', 'Sem projeto'], ...projetos.map((p) => [p.valor, p.rotulo])]]],
      acoes: h`<button class="btn" data-acao="copiar">Copiar ano</button><button class="btn btn-principal" data-acao="novo">Nova linha</button>`,
      carregar: obterRelatorio('orcamento'),
      renderizar: (r) => h`${numeros([['Receitas orçadas', moeda(r.totais.receitas)], ['Despesas orçadas', moeda(r.totais.despesas)], ['Resultado orçado', moeda(r.totais.resultado)]])}
        ${tabela({ linhas: r.linhas, vazio: 'Comece em Nova linha para definir a primeira meta mensal.', colunas: [
          { titulo: 'Conta / centro', valor: (l) => h`<strong>${l.codigo} ${l.conta_nome}</strong><span class="sub">${[l.area_nome, l.projeto_nome].filter(Boolean).join(' · ') || 'Sem centro'}${l.lista ? ' · Lista prevista (somente leitura)' : ''}</span>` },
          ...MESES.map((m, i) => ({ titulo: m, classe: 'num', valor: (l) => moeda(l.meses[i]) })), colunaMoeda('total', 'Total anual'),
          { titulo: '', valor: (l) => l.lista ? '' : h`<button class="btn btn-pequeno" data-acao="editar" data-id="${l.chave}">Editar metas</button>` },
        ] })}`,
      linhasCSV: (r) => r.linhas,
      colunasCSV: [{ titulo: 'Conta', valor: (l) => `${l.codigo} ${l.conta_nome}` }, { titulo: 'Área', valor: (l) => l.area_nome },
        { titulo: 'Projeto', valor: (l) => l.projeto_nome }, ...MESES.map((m, i) => ({ titulo: m, valor: (l) => l.meses[i] })), csvMoeda('total', 'Total')],
      aoAcao: { novo: (ctx) => editar(ctx), editar: (ctx, chave) => editar(ctx, ctx.dados.linhas.find((l) => l.chave === chave)),
        copiar: ({ valores, recarregar }) => formulario({ titulo: 'Copiar orçamento anual', descricao: 'Copia as metas base, sem copiar a lista prevista dos projetos.',
          campos: [{ nome: 'de', rotulo: 'Ano de origem', tipo: 'numero', obrigatorio: true }, { nome: 'para', rotulo: 'Ano de destino', tipo: 'numero', obrigatorio: true },
            { nome: 'reajuste_pct', rotulo: 'Reajuste (%)', tipo: 'numero' }, { nome: 'sobrescrever', rotulo: 'Substituir metas já existentes no destino', tipo: 'checkbox' }],
          valores: { de: Number(valores.ano) - 1, para: valores.ano, reajuste_pct: 0 },
          aoEnviar: async (d, opId) => { const r = await api('/api/fin/orcamento/copiar', { metodo: 'POST', opId, dados: d }); avisar(`${r.copiadas} metas copiadas; ${r.ignoradas} preservadas.`); await recarregar(); return r; },
        }),
      },
    });
  },
};

export const finPrevisto = {
  titulo: 'Previsto x realizado', entidades: ['fin_teste'],
  async montar(el) {
    return montarRelatorio(el, {
      titulo: 'Previsto x realizado', descricao: 'Orçamento comparado aos lançamentos por competência. Nas despesas, gastar acima da meta é desfavorável; nas receitas, realizar menos que a meta é desfavorável.',
      valores: { ano: anoAtual(), de: '1', ate: '12', agrupar: 'conta' },
      filtros: [['ano', 'Ano', 'number'], ['de', 'Mês inicial', 'select', MESES.map((m, i) => [i + 1, m])],
        ['ate', 'Mês final', 'select', MESES.map((m, i) => [i + 1, m])], ['agrupar', 'Agrupar por', 'select', [['conta', 'Conta'], ['area', 'Área'], ['projeto', 'Projeto']]]],
      carregar: obterRelatorio('previsto-realizado'),
      renderizar: (r) => h`${numeros([['Receita realizada', moeda(r.totais.receitas.realizado), `Meta: ${moeda(r.totais.receitas.orcado)}`],
        ['Despesa realizada', moeda(r.totais.despesas.realizado), `Meta: ${moeda(r.totais.despesas.orcado)}`], ['Resultado realizado', moeda(r.totais.resultado.realizado), `Meta: ${moeda(r.totais.resultado.orcado)}`]])}
        ${tabela({ linhas: r.linhas, vazio: 'Cadastre metas no Orçamento e registre títulos para comparar os resultados.', colunas: [
          { titulo: 'Conta / centro', valor: (l) => h`${l.codigo} ${l.rotulo}<span class="sub">${l.sub || ''}</span>` },
          colunaMoeda('orcado', 'Orçado'), colunaMoeda('realizado', 'Realizado'), colunaMoeda('variacao', 'Variação'),
          { titulo: 'Variação %', classe: 'num', valor: (l) => percentual(l.variacao_pct) },
          { titulo: 'Análise', valor: (l) => h`<span class="selo ${l.sem_orcamento || l.desfavoravel ? 'alerta' : 'ok'}">${l.sem_orcamento ? 'Sem orçamento' : l.desfavoravel ? 'Desfavorável' : 'Dentro da meta'}</span>` },
        ] })}`,
      linhasCSV: (r) => r.linhas, colunasCSV: [{ titulo: 'Conta / centro', valor: (r) => r.rotulo }, csvMoeda('orcado', 'Orçado'), csvMoeda('realizado', 'Realizado'), csvMoeda('variacao', 'Variação')],
    });
  },
};

export const finProjetos = {
  titulo: 'Projetos', entidades: ['fin_teste'],
  async montar(el) {
    return montarRelatorio(el, {
      titulo: 'Projetos', descricao: 'Acompanhe orçamento, custos, compromissos e resultado de cada projeto. O disponível desconta tanto o realizado quanto o comprometido.',
      valores: {}, carregar: obterRelatorio('projetos'), acoes: h`<a class="btn" href="#/fin-cadastros">Cadastrar projeto</a>`,
      renderizar: (r) => tabela({ linhas: r, vazio: 'Cadastre projetos em Plano, áreas e recorrências.', colunas: [
        { titulo: 'Projeto', valor: (p) => h`<button class="link" data-acao="detalhe" data-id="${p.id}"><strong>${p.nome}</strong></button><span class="sub">${p.area_padrao_nome || ''} · ${p.situacao.replaceAll('_', ' ').toLowerCase()}</span>` },
        colunaMoeda('orcado', 'Orçado'), colunaMoeda('realizado', 'Custos realizados'), colunaMoeda('comprometido', 'Comprometido'),
        { titulo: 'Disponível', classe: 'num', valor: (p) => h`<span class="${Number(p.disponivel) < 0 ? 'texto-perigo' : ''}">${moeda(p.disponivel)}</span>` },
        colunaMoeda('receita', 'Receita'), colunaMoeda('resultado', 'Resultado'), { titulo: 'Margem', classe: 'num', valor: (p) => percentual(p.margem_pct) },
      ] }),
      linhasCSV: (r) => r, colunasCSV: [{ titulo: 'Projeto', valor: (p) => p.nome }, ...['orcado', 'realizado', 'comprometido', 'disponivel', 'receita', 'resultado'].map((n) => csvMoeda(n, n))],
      aoAcao: { detalhe: async (_, id) => {
        const p = await api(`/api/fin/projetos/${id}`);
        return dialogoEnvio({ titulo: p.nome, botao: 'Fechar', aoEnviar: async () => true,
          corpo: h`${numeros([['Orçado', moeda(p.orcado)], ['Realizado + comprometido', moeda(Number(p.realizado) + Number(p.comprometido))], ['Resultado', moeda(p.resultado)]])}
            <h3>Evolução mensal por competência</h3>${tabela({ linhas: p.meses, vazio: 'Sem lançamentos.', colunas: [{ titulo: 'Mês', valor: (r) => r.mes },
              colunaMoeda('orcado_custos', 'Custos orçados'), colunaMoeda('custos', 'Custos realizados'), colunaMoeda('receitas', 'Receitas')] })}
            <h3>A receber no projeto</h3>${tabela({ linhas: p.a_receber, vazio: 'Nada a receber.', colunas: [{ titulo: 'Título', valor: (r) => h`<a href="#/fin-receber?id=${r.id}">${r.codigo}</a>` },
              { titulo: 'Cliente', valor: (r) => r.cliente_nome }, { titulo: 'Vencimento', valor: (r) => dataBR(r.vencimento) }, colunaMoeda('saldo_projeto', 'Saldo')] })}` });
      } },
    });
  },
};
