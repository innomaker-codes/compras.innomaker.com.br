// Financeiro teste · Início e Relatórios: dashboard, DRE, aging, resultado por projeto e centro,
// balancete e razão.
import {
  api, h, avisar, formulario, dialogoEnvio, tabela, acoes, aoClicar, aoDigitar, cabecalho, abas, numeros, moeda, dataBR, normal,
  selo, confirmar, campoHtml, selecionados, hojeISO,
} from '../ui.js';
import { STATUS, FORMAS, TIPOS_CONTA, opcoesDe, somaMeses, centavos, contasPlano, centrosSim, pessoasSim, TIPOS_PESSOA, NOME_PESSOA, contasBancarias, analiticas } from './fin-comum.js';
import { montarRelatorio, obterRelatorio, colunaMoeda, percentual, graficoSaldo } from './fin-visuais.js';
import { quadroDre } from './fin-dre-layout.js';

// ---------------- Painel ----------------
export const finPainel = {
  titulo: 'Painel financeiro', entidades: ['fin_teste'],
  async montar(el) {
    const desenhar = async () => {
      const r = await api('/api/fin/dashboard');
      el.innerHTML = h`${cabecalho('Visão geral financeira', `Posição em ${dataBR(r.data)}. Veja o que exige atenção hoje e antecipe os próximos 30 dias.`,
        h`<a class="btn" href="#/fin-pagar?novo=1">Nova despesa</a><a class="btn btn-principal" href="#/fin-receber?novo=1">Nova receita</a>`)}
        ${!r.contas.length ? h`<p class="fin-nota">Comece por <a href="#/fin-bancos">cadastrar suas contas e saldos iniciais</a>, depois <a href="#/fin-pessoas">clientes e fornecedores</a> e <a href="#/fin-pagar">seus compromissos</a>. Todos os dados ficam na simulação.</p>` : ''}
        ${r.alertas.map((a) => h`<p class="fin-alerta" role="status">${a.mensagem} <a href="#/fin-fluxo">Ver projeção</a></p>`)}
        ${numeros([['Saldo disponível', moeda(r.caixa), 'Movimentos até hoje', 'fin-bancos'], ['A pagar em 30 dias', moeda(r.pagar.d30), `Vencido: ${moeda(r.pagar.vencido)}`, 'fin-pagar'],
          ['A receber em 30 dias', moeda(r.receber.d30), `Vencido: ${moeda(r.receber.vencido)}`, 'fin-receber'], ['Saldo projetado em 30 dias', moeda(r.projecao.saldo_30), `Mínimo: ${moeda(r.projecao.minimo.saldo)}`, 'fin-fluxo']])}
        <div class="fin-duas-colunas"><section class="bloco">${graficoSaldo(r.projecao.serie, 'Projeção do caixa · próximos 30 dias')}
          <p class="sub">Títulos vencidos entram hoje. A projeção do painel considera títulos confirmados, compromissos e movimentos futuros. <a href="#/fin-fluxo">Abrir cenários e recorrências</a></p></section>
        <section class="bloco"><h2>Resultado do mês por competência</h2>${numeros([['Receita líquida', r.resultado_mes.receita_liquida == null ? '—' : moeda(r.resultado_mes.receita_liquida)],
          ['Resultado', r.resultado_mes.resultado == null ? '—' : moeda(r.resultado_mes.resultado)], ['Margem', percentual(r.resultado_mes.margem)]])}
          <p><a href="#/fin-dre">Abrir DRE gerencial</a></p><p>Inadimplência: <strong>${moeda(r.inadimplencia.valor)}</strong> (${percentual(r.inadimplencia.percentual)} da base vencida).</p>
          <p><a href="#/fin-aging">Ver atrasos por cliente</a> · <a href="#/fin-aprovacoes">${r.aprovacoes.pendentes} aprovação(ões) pendente(s)</a></p></section></div>
        <section class="bloco"><h2>Vencimentos de hoje</h2>${tabela({ linhas: r.vencimentos_hoje, vazio: 'Nenhum vencimento hoje.', colunas: [
          { titulo: 'Título', valor: (t) => h`<a href="#/fin-${t.tipo === 'PAGAR' ? 'pagar' : 'receber'}?id=${t.id}">${t.codigo}</a><span class="sub">${t.descricao}</span>` },
          { titulo: 'Pessoa', valor: (t) => t.favorecido_nome }, { titulo: 'Tipo', valor: (t) => t.tipo === 'PAGAR' ? 'A pagar' : 'A receber' }, colunaMoeda('saldo', 'Saldo'),
        ] })}</section>
        <section class="bloco"><h2>Saldo por conta</h2>${tabela({ linhas: r.contas, vazio: 'Cadastre a primeira conta bancária em Contas bancárias.', colunas: [
          { titulo: 'Conta', valor: (c) => h`<a href="#/fin-bancos?id=${c.id}">${c.nome}</a>` },
          { titulo: 'Saldo', classe: 'num', valor: (c) => moeda(c.saldo) },
        ] })}</section><details class="fin-reiniciar"><summary>Recomeçar a simulação</summary><p>Apaga os dados de teste e preserva as configurações.</p><button class="btn btn-perigo" data-acao="zerar">Zerar simulação</button></details>`.toString();
    };
    aoClicar(el, {
      zerar: () => formulario({
        titulo: 'Zerar simulação',
        descricao: 'Apaga tudo o que foi cadastrado e lançado no Financeiro teste (contas bancárias, pessoas, áreas, projetos, títulos, baixas, razão) e volta ao plano de contas inicial. Não mexe em nada do sistema de verdade.',
        campos: [{ nome: 'confirmacao', rotulo: 'Digite ZERAR para confirmar', obrigatorio: true, max: 10 }],
        botao: 'Zerar',
        aoEnviar: async (d, opId) => { const r = await api('/api/fin/zerar', { metodo: 'POST', opId, dados: d }); avisar('Simulação zerada.'); await desenhar(); return r; },
      }),
    });
    await desenhar();
    return { recarregar: desenhar };
  },
};

// ---------------- Razão e balancete ----------------
export const finRazao = {
  titulo: 'Razão e balancete', entidades: ['fin_teste'],
  async montar(el) {
    const f = { de: `${hojeISO().slice(0, 7)}-01`, ate: hojeISO() };
    let aba = 'balancete';
    const desenhar = async () => {
      const [bal, razao] = await Promise.all([api(`/api/fin/balancete?de=${f.de}&ate=${f.ate}`), aba === 'razao' ? api(`/api/fin/razao?de=${f.de}&ate=${f.ate}`) : []]);
      el.innerHTML = h`${cabecalho('Razão e balancete', 'Partidas dobradas por baixo: cada evento lança débito e crédito que se igualam. Nada é apagado; correção só por estorno.')}
        <div class="filtros"><label>De<input type="date" data-filtro="de" value="${f.de}"></label><label>Até<input type="date" data-filtro="ate" value="${f.ate}"></label></div>
        <p>${bal.fecha ? h`<span class="selo ok">Fecha</span>` : h`<span class="selo perigo">Não fecha</span>`} Débitos ${moeda(bal.total_debito)} · Créditos ${moeda(bal.total_credito)}</p>
        ${abas([['balancete', 'Balancete'], ['razao', 'Lançamentos']], aba)}
        ${aba === 'balancete' ? tabela({ linhas: bal.contas, vazio: 'Nada lançado no período.', colunas: [
          { titulo: 'Conta', valor: (k) => h`<span style="padding-left:${(k.codigo.split('.').length - 1) * 16}px" class="${k.analitica ? '' : 'forte'}">${k.codigo} ${k.nome}</span>` },
          { titulo: 'Débito', classe: 'num', valor: (k) => moeda(k.debito) }, { titulo: 'Crédito', classe: 'num', valor: (k) => moeda(k.credito) },
          { titulo: 'Saldo', classe: 'num', valor: (k) => moeda(k.saldo) },
        ] }) : tabela({ linhas: razao, vazio: 'Nada lançado no período.', colunas: [
          { titulo: 'Data', valor: (l) => dataBR(l.data) },
          { titulo: 'Histórico', valor: (l) => h`${l.historico}<span class="sub">${l.evento}${l.estorno_de ? ' · estorno' : ''}</span>` },
          { titulo: 'Conta', valor: (l) => h`${l.codigo} ${l.conta_nome}${l.area_nome || l.projeto_nome ? h`<span class="sub">${[l.area_nome, l.projeto_nome].filter(Boolean).join(' · ')}</span>` : ''}` },
          { titulo: 'Débito', classe: 'num', valor: (l) => (Number(l.debito) ? moeda(l.debito) : '') }, { titulo: 'Crédito', classe: 'num', valor: (l) => (Number(l.credito) ? moeda(l.credito) : '') },
        ] })}`.toString();
    };
    aoDigitar(el, async (campo, v) => { if (v) { f[campo] = v; await desenhar(); } });
    aoClicar(el, { aba: async (a) => { aba = a; await desenhar(); } });
    await desenhar();
    return { recarregar: desenhar };
  },
};

export const finDre = {
  titulo: 'DRE gerencial', entidades: ['fin_teste'],
  async montar(el) {
    const [areas, projetos] = await Promise.all([centrosSim('AREA'), centrosSim('PROJETO')]);
    return montarRelatorio(el, {
      titulo: 'DRE gerencial', descricao: 'Entenda como receitas, custos e despesas formam o resultado. Regime de competência: a data do pagamento não muda o mês de reconhecimento do título.',
      valores: { mes: hojeISO().slice(0, 7), modelo: 'innomaker', regime: 'competencia', detalhamento: 'completo', analise: 'nenhuma', responsavel: '', visao: 'mensal', de: `${hojeISO().slice(0, 4)}-01-01`, ate: hojeISO(), area_id: '', projeto_id: '' },
      filtros: [['mes', 'Mês de referência / limite da média', 'month'], ['modelo', 'Estrutura', 'select', [['innomaker', 'DRE Innomaker'], ['padrao', 'DRE configurada']]],
        ['regime', 'Regime', 'select', [['competencia', 'Competência'], ['caixa', 'Caixa']]],
        ['visao', 'Visão', 'select', [['mensal', 'Mês'], ['acumulado', 'Mês e acumulado'], ['comparativo', 'Mensal · total e média'], ['trimestral', 'Trimestral · total e média'], ['semestral', 'Semestral · total e média'], ['anual', 'Anual · média mensal'], ['periodo', 'Período livre (De / Até)'], ['area', 'Por área'], ['projeto', 'Por projeto']]],
        ['detalhamento', 'Detalhamento', 'select', [['resumo', 'Grupos e resultados'], ['completo', 'Todas as categorias']]],
        ['analise', 'Análises', 'select', [['nenhuma', 'Valores'], ['vertical', 'Vertical (AV)'], ['horizontal', 'Horizontal (AH)'], ['ambas', 'AV e AH']]],
        ['responsavel', 'Responsável pela emissão (opcional)', 'text'],
        ['de', 'De (período livre)', 'date'], ['ate', 'Até (período livre)', 'date'],
        ['area_id', 'Área', 'select', [['', 'Todas'], ...areas.map((p) => [p.valor, p.rotulo])]], ['projeto_id', 'Projeto', 'select', [['', 'Todos'], ...projetos.map((p) => [p.valor, p.rotulo])]]],
      carregar: obterRelatorio('dre'),
      renderizar: (r) => h`<h2>${r.modelo === 'innomaker' ? 'DRE Innomaker' : 'DRE gerencial configurada'}</h2><p class="fin-nota">${r.aviso}</p><p>Período apurado: <strong>${dataBR(r.de)} a ${dataBR(r.ate)}</strong>. ${r.responsavel ? `Responsável: ${r.responsavel}.` : ''}</p>
        <p class="sub">${r.media_regra} AV: participação sobre a receita líquida; AH: variação em relação ao período anterior. Sem base comparável, a análise fica em branco. Aquisições de bens são mostradas separadamente do resultado.</p>
        ${(r.cadastro_avisos || []).map((a) => h`<p class="fin-alerta">${a}</p>`)}
        ${r.contas_sem_mapeamento?.length ? h`<p class="fin-alerta">Revise a classificação destas contas antes de usar o resultado: ${r.contas_sem_mapeamento.map((c) => `${c.codigo} ${c.nome}`).join('; ')}.</p>` : ''}
        ${quadroDre(r)}`,
      linhasCSV: (r) => r.linhas,
      colunasCSV: (r) => [{ titulo: 'Linha', valor: (l) => l.nome }, { titulo: 'Formato', valor: (l) => l.formato }, ...r.colunas.flatMap((c) => [
        { titulo: c.rotulo, valor: (l) => l.valores[c.chave] }, { titulo: `${c.rotulo} AV (%)`, valor: (l) => l.analise_vertical[c.chave] }, { titulo: `${c.rotulo} AH (%)`, valor: (l) => l.analise_horizontal[c.chave] }])],
    });
  },
};

export const finAging = {
  titulo: 'Atrasos e vencimentos', entidades: ['fin_teste'],
  async montar(el) {
    return montarRelatorio(el, {
      titulo: 'Atrasos e vencimentos', descricao: 'Priorize cobranças e pagamentos por faixa de atraso. Os saldos consideram as baixas registradas até a data de referência.',
      valores: { data: hojeISO(), tipo: 'RECEBER' }, filtros: [['data', 'Posição em', 'date'], ['tipo', 'Carteira', 'select', [['RECEBER', 'A receber'], ['PAGAR', 'A pagar']]]],
      carregar: obterRelatorio('aging'),
      renderizar: (r) => h`${numeros([['Saldo em aberto', moeda(r.total)], ['Vencido', moeda(r.vencido)], ['Percentual vencido', percentual(r.percentual_vencido)]])}
        ${tabela({ linhas: r.faixas, colunas: [{ titulo: 'Faixa', valor: (f) => f.rotulo }, { titulo: 'Títulos', classe: 'num', valor: (f) => f.quantidade }, colunaMoeda('valor', 'Saldo')] })}
        <section class="bloco"><h2>Por cliente ou favorecido</h2>${tabela({ linhas: r.por_favorecido, vazio: 'Nenhum saldo em aberto.', colunas: [
          { titulo: 'Pessoa', valor: (p) => p.nome }, ...r.faixas.map((f) => colunaMoeda(f.chave, f.rotulo)), colunaMoeda('total', 'Total'),
        ] })}</section>
        <section class="bloco"><h2>Títulos que compõem os saldos</h2>${tabela({ linhas: r.titulos, vazio: 'Nenhum título na posição escolhida.', colunas: [
          { titulo: 'Título', valor: (t) => h`<a href="#/fin-${r.tipo === 'PAGAR' ? 'pagar' : 'receber'}?id=${t.id}">${t.codigo}</a><span class="sub">${t.descricao}</span>` },
          { titulo: 'Pessoa', valor: (t) => t.favorecido_nome }, { titulo: 'Vencimento', valor: (t) => dataBR(t.vencimento) },
          { titulo: 'Dias em atraso', classe: 'num', valor: (t) => Math.max(0, t.dias) }, colunaMoeda('saldo', 'Saldo'),
        ] })}</section>`,
      linhasCSV: (r) => r.titulos, colunasCSV: [{ titulo: 'Título', valor: (t) => t.codigo }, { titulo: 'Pessoa', valor: (t) => t.favorecido_nome },
        { titulo: 'Vencimento', valor: (t) => t.vencimento }, { titulo: 'Dias de atraso', valor: (t) => Math.max(0, t.dias) }, { titulo: 'Saldo', valor: (t) => t.saldo }],
    });
  },
};

export const finResultado = {
  titulo: 'Resultado por projeto e centro de custo', entidades: ['fin_teste'],
  async montar(el) {
    return montarRelatorio(el, {
      titulo: 'Resultado por projeto e centro de custo', descricao: 'Compare receita líquida, custos, despesas e margem por competência. Valores sem centro ficam identificados para revisão.',
      valores: { de: `${hojeISO().slice(0, 4)}-01-01`, ate: hojeISO(), dimensao: 'projeto' },
      filtros: [['de', 'De', 'date'], ['ate', 'Até', 'date'], ['dimensao', 'Agrupar por', 'select', [['projeto', 'Projeto'], ['area', 'Área']]]],
      carregar: obterRelatorio('resultado'),
      renderizar: (r) => h`${numeros([['Receita líquida', moeda(r.total.receita_liquida)], ['Margem de contribuição', moeda(r.total.margem_contribuicao)], ['Resultado', moeda(r.total.resultado)], ['Margem', percentual(r.total.margem_pct)]])}
        ${tabela({ linhas: [...r.linhas, r.total], classeLinha: (p) => p === r.total ? 'fin-linha-total' : '', vazio: 'Sem lançamentos.', colunas: [
          { titulo: 'Centro', valor: (p) => p.nome }, colunaMoeda('receita_liquida', 'Receita líquida'), colunaMoeda('custos', 'Custos'),
          colunaMoeda('margem_contribuicao', 'Contribuição'), colunaMoeda('despesas', 'Despesas'), colunaMoeda('financeiro', 'Financeiro'), colunaMoeda('resultado', 'Resultado'),
          { titulo: 'Margem', classe: 'num', valor: (p) => percentual(p.margem_pct) },
        ] })}`,
      linhasCSV: (r) => [...r.linhas, r.total], colunasCSV: [{ titulo: 'Centro', valor: (p) => p.nome }, ...['receita_liquida', 'custos', 'despesas', 'financeiro', 'resultado', 'margem_pct'].map((campo) => ({ titulo: campo, valor: (p) => p[campo] }))],
    });
  },
};
