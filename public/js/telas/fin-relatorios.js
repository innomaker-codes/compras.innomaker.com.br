// Financeiro teste · Início e Relatórios: dashboard, DRE, aging, resultado por projeto e centro,
// balancete e razão.
import {
  api, h, avisar, formulario, dialogoEnvio, tabela, acoes, aoClicar, aoDigitar, cabecalho, abas, numeros, moeda, dataBR, normal,
  selo, confirmar, campoHtml, selecionados, hojeISO,
} from '../ui.js';
import { STATUS, FORMAS, TIPOS_CONTA, opcoesDe, somaMeses, centavos, contasPlano, centrosSim, pessoasSim, TIPOS_PESSOA, NOME_PESSOA, contasBancarias, analiticas } from './fin-comum.js';
import { montarRelatorio, obterRelatorio, colunaMoeda, percentual, graficoSaldo, ajuda, moedaOuTraco } from './fin-visuais.js';
import { nivelConta } from './fin-comum.js';
import { quadroDre } from './fin-dre-layout.js';

// ---------------- Painel ----------------
export const finPainel = {
  titulo: 'Painel financeiro', entidades: ['fin'],
  async montar(el) {
    const desenhar = async () => {
      const r = await api('/api/fin/dashboard');
      el.innerHTML = h`${cabecalho('Visão geral', `Posição em ${dataBR(r.data)}.`,
        h`<a class="btn" href="#/pagamentos?origem=avulsas&novo=1">Nova despesa</a><a class="btn btn-principal" href="#/fin-receber?novo=1">Nova receita</a>`)}
        ${!r.contas.length ? h`<p class="fin-nota">Comece por <a href="#/fin-bancos">cadastrar uma conta bancária</a> e depois <a href="#/pagamentos?origem=avulsas">seus compromissos</a>. Fornecedores vêm de Suprimentos; clientes, de ADM › Clientes.</p>` : ''}
        ${r.alertas.map((a) => h`<p class="fin-alerta" role="status">${a.mensagem} <a href="#/fin-fluxo">Ver projeção</a></p>`)}
        ${numeros([['Saldo disponível', moeda(r.caixa), 'Movimentos até hoje', 'fin-bancos'], ['A pagar em 30 dias', moeda(r.pagar.d30), `Vencido: ${moeda(r.pagar.vencido)}`, 'pagamentos?origem=todas'],
          ['A receber em 30 dias', moeda(r.receber.d30), `Vencido: ${moeda(r.receber.vencido)}`, 'fin-receber'], ['Saldo projetado em 30 dias', moeda(r.projecao.saldo_30), `Mínimo: ${moeda(r.projecao.minimo.saldo)}`, 'fin-fluxo']])}
        <div class="fin-duas-colunas"><section class="bloco">${graficoSaldo(r.projecao.serie, 'Caixa nos próximos 30 dias')}<p class="sub"><a href="#/fin-fluxo">Abrir fluxo de caixa</a></p></section>
        <section class="bloco"><h2>Resultado do mês</h2>${numeros([['Receita líquida', r.resultado_mes.receita_liquida == null ? '—' : moeda(r.resultado_mes.receita_liquida)],
          ['Resultado', r.resultado_mes.resultado == null ? '—' : moeda(r.resultado_mes.resultado)], ['Margem', percentual(r.resultado_mes.margem)]])}
          <p class="sub">Inadimplência ${moeda(r.inadimplencia.valor)} (${percentual(r.inadimplencia.percentual)}) · <a href="#/fin-dre">DRE</a> · <a href="#/fin-aging">Atrasos</a>${r.aprovacoes.pendentes ? h` · <a href="#/aprovacoes?tipo=pagamentos">${r.aprovacoes.pendentes} aprovação(ões) pendente(s)</a>` : ''}</p></section></div>
        ${r.vencimentos_hoje.length ? h`<section class="bloco"><h2>Vencimentos de hoje</h2>${tabela({ linhas: r.vencimentos_hoje, colunas: [
          { titulo: 'Conta', valor: (t) => h`<a href="#/fin-${t.tipo === 'PAGAR' ? 'pagar' : 'receber'}?id=${t.id}">${t.codigo}</a><span class="sub">${t.descricao}</span>` },
          { titulo: 'Pessoa', valor: (t) => t.favorecido_nome }, { titulo: 'Tipo', valor: (t) => t.tipo === 'PAGAR' ? 'A pagar' : 'A receber' }, colunaMoeda('saldo', 'Saldo'),
        ] })}</section>` : ''}
        ${r.contas.length ? h`<section class="bloco"><h2>Saldo por conta bancária</h2>${tabela({ linhas: r.contas, colunas: [
          { titulo: 'Conta bancária', valor: (c) => h`<a href="#/fin-bancos?id=${c.id}">${c.nome}</a>` },
          { titulo: 'Saldo', classe: 'num', valor: (c) => moeda(c.saldo) },
        ] })}</section>` : ''}`.toString();
    };
    await desenhar();
    return { recarregar: desenhar };
  },
};


// ---------------- Razão e balancete ----------------
export const finRazao = {
  titulo: 'Balancete e razão', entidades: ['fin'],
  async montar(el) {
    const padrao = () => ({ de: `${hojeISO().slice(0, 7)}-01`, ate: hojeISO() });
    const f = padrao();
    let aba = 'balancete';
    const desenhar = async () => {
      const [bal, razao] = await Promise.all([api(`/api/fin/balancete?de=${f.de}&ate=${f.ate}`), aba === 'razao' ? api(`/api/fin/razao?de=${f.de}&ate=${f.ate}`) : []]);
      el.innerHTML = h`${cabecalho('Balancete e razão', 'Débitos e créditos de cada lançamento. Correção só por estorno.')}
        <div class="filtros filtros-barra"><label>De<input type="date" data-filtro="de" value="${f.de}"></label><label>Até<input type="date" data-filtro="ate" value="${f.ate}"></label>
          <button type="button" class="btn btn-pequeno" data-limpar-filtros data-acao="limparRazao">Limpar filtros</button></div>
        <p>${bal.fecha ? h`<span class="selo ok">Fecha</span>` : h`<span class="selo perigo">Não fecha</span>`} Débitos ${moeda(bal.total_debito)} · Créditos ${moeda(bal.total_credito)}</p>
        ${abas([['balancete', 'Balancete'], ['razao', 'Lançamentos']], aba)}
        ${aba === 'balancete' ? tabela({ linhas: bal.contas, vazio: 'Nada lançado no período.', colunas: [
          { titulo: 'Conta', valor: (k) => h`<span class="fin-nivel-${nivelConta(k.codigo)} ${k.analitica ? '' : 'forte'}">${k.codigo} ${k.nome}</span>` },
          { titulo: 'Saldo anterior', classe: 'num', valor: (k) => moedaOuTraco(k.saldo_anterior) },
          { titulo: 'Débito', classe: 'num', valor: (k) => moedaOuTraco(k.debito) }, { titulo: 'Crédito', classe: 'num', valor: (k) => moedaOuTraco(k.credito) },
          { titulo: 'Saldo final', classe: 'num', valor: (k) => moedaOuTraco(k.saldo) },
        ] }) : tabela({ linhas: razao, vazio: 'Nada lançado no período.', colunas: [
          { titulo: 'Data', valor: (l) => dataBR(l.data) },
          { titulo: 'Histórico', valor: (l) => h`${l.historico}<span class="sub">${l.evento}${l.estorno_de ? ' · estorno' : ''}</span>` },
          { titulo: 'Conta', valor: (l) => h`${l.codigo} ${l.conta_nome}${l.area_nome || l.projeto_nome ? h`<span class="sub">${[l.area_nome, l.projeto_nome].filter(Boolean).join(' · ')}</span>` : ''}` },
          { titulo: 'Débito', classe: 'num', valor: (l) => (Number(l.debito) ? moeda(l.debito) : '') }, { titulo: 'Crédito', classe: 'num', valor: (l) => (Number(l.credito) ? moeda(l.credito) : '') },
        ] })}`.toString();
    };
    aoDigitar(el, async (campo, v) => { if (v) { f[campo] = v; await desenhar(); } });
    aoClicar(el, { aba: async (a) => { aba = a; await desenhar(); }, limparRazao: async () => { Object.assign(f, padrao()); await desenhar(); } });
    await desenhar();
    return { recarregar: desenhar };
  },
};

export const finDre = {
  titulo: 'DRE gerencial', entidades: ['fin'],
  async montar(el) {
    const [areas, projetos] = await Promise.all([centrosSim('AREA'), centrosSim('PROJETO')]);
    const tela = await montarRelatorio(el, {
      titulo: 'DRE gerencial', descricao: 'Receitas, custos e despesas até o resultado.',
      valores: { mes: hojeISO().slice(0, 7), modelo: 'innomaker', regime: 'competencia', detalhamento: 'completo', zeradas: 'mostrar', analise: 'nenhuma', responsavel: '', visao: 'mensal', de: `${hojeISO().slice(0, 4)}-01-01`, ate: hojeISO(), area_id: '', projeto_id: '' },
      filtros: [['mes', 'Mês de referência / limite da média', 'month'], ['modelo', 'Estrutura', 'select', [['innomaker', 'DRE Innomaker'], ['padrao', 'DRE configurada']]],
        ['regime', 'Contar pelo', 'select', [['competencia', 'Mês da despesa ou receita'], ['caixa', 'Dia do pagamento ou recebimento']]],
        ['visao', 'Visão', 'select', [['mensal', 'Mês'], ['acumulado', 'Mês e acumulado'], ['comparativo', 'Mensal · total e média'], ['trimestral', 'Trimestral · total e média'], ['semestral', 'Semestral · total e média'], ['anual', 'Anual · média mensal'], ['periodo', 'Período livre (De / Até)'], ['area', 'Por área'], ['projeto', 'Por projeto']]],
        ['detalhamento', 'Detalhamento', 'select', [['resumo', 'Grupos e resultados'], ['completo', 'Todas as categorias']]],
        ['zeradas', 'Categorias sem valor', 'select', [['mostrar', 'Mostrar'], ['ocultar', 'Esconder']]],
        ['analise', 'Análises', 'select', [['nenhuma', 'Valores'], ['vertical', 'Vertical (AV)'], ['horizontal', 'Horizontal (AH)'], ['ambas', 'AV e AH']]],
        ['responsavel', 'Responsável pela emissão (opcional)', 'text'],
        ['de', 'De (período livre)', 'date'], ['ate', 'Até (período livre)', 'date'],
        ['area_id', 'Área', 'select', [['', 'Todas'], ...areas.map((p) => [p.valor, p.rotulo])]], ['projeto_id', 'Projeto', 'select', [['', 'Todos'], ...projetos.map((p) => [p.valor, p.rotulo])]]],
      avancados: ['modelo', 'detalhamento', 'zeradas', 'analise', 'responsavel', 'de', 'ate', 'area_id', 'projeto_id'],
      carregar: obterRelatorio('dre'),
      renderizar: (r) => h`<p class="sub">Período apurado: <strong>${dataBR(r.de)} a ${dataBR(r.ate)}</strong>${r.responsavel ? ` · Responsável: ${r.responsavel}` : ''}</p>
        ${(r.cadastro_avisos || []).map((a) => h`<p class="fin-alerta">${a}</p>`)}
        ${r.contas_fora_do_plano?.length ? h`<p class="fin-alerta">Há valores em contas que saíram do plano: ${r.contas_fora_do_plano.map((c) => `${c.codigo} ${c.nome} (${moeda(c.valor)})`).join('; ')}. Troque a categoria dessas contas em Contas a pagar ou a receber (menu ⋯ › Trocar categoria).</p>` : ''}
        ${r.contas_sem_mapeamento?.length ? h`<p class="fin-alerta">Revise a classificação destas contas antes de usar o resultado: ${r.contas_sem_mapeamento.map((c) => `${c.codigo} ${c.nome}`).join('; ')}.</p>` : ''}
        ${quadroDre(r)}<p class="sub">${r.aviso}</p>
        ${ajuda(h`<p>${r.media_regra}</p><p>AV: participação sobre as receitas operacionais (na DRE configurada, sobre a receita líquida). AH: variação em relação ao período anterior; sem base comparável, fica em branco.</p><p>A DRE Innomaker segue a planilha: os investimentos em bens materiais entram antes do EBITDA, o imposto (CSLL, IRPJ, PIS, COFINS e ISS) é uma linha só e os gastos totais somam despesas variáveis, despesas, investimentos e imposto. Depreciação e resultado financeiro só aparecem quando têm valor, antes do imposto.</p>`, 'Como ler a DRE')}`,
      linhasCSV: (r) => r.linhas,
      colunasCSV: (r) => [{ titulo: 'Linha', valor: (l) => l.nome }, { titulo: 'Formato', valor: (l) => l.formato }, ...r.colunas.flatMap((c) => [
        { titulo: c.rotulo, valor: (l) => l.valores[c.chave] }, { titulo: `${c.rotulo} AV (%)`, valor: (l) => l.analise_vertical[c.chave] }, { titulo: `${c.rotulo} AH (%)`, valor: (l) => l.analise_horizontal[c.chave] }])],
    });
    // Período livre, por área ou por projeto: os campos ficam em "Mais filtros"; abre sozinho.
    el.querySelector('select[name="visao"]')?.addEventListener('change', (ev) => {
      const mais = el.querySelector('.fin-mais-filtros');
      if (mais && ['periodo', 'area', 'projeto'].includes(ev.target.value)) mais.open = true;
    });
    return tela;
  },
};

export const finAging = {
  titulo: 'Atrasos e vencimentos', entidades: ['fin'],
  async montar(el) {
    return montarRelatorio(el, {
      titulo: 'Atrasos e vencimentos', descricao: 'Saldos em aberto por faixa de atraso.',
      valores: { data: hojeISO(), tipo: 'RECEBER' }, filtros: [['data', 'Posição em', 'date'], ['tipo', 'Carteira', 'select', [['RECEBER', 'A receber'], ['PAGAR', 'A pagar']]]],
      carregar: obterRelatorio('aging'),
      renderizar: (r) => h`${numeros([['Saldo em aberto', moeda(r.total)], ['Vencido', moeda(r.vencido)], ['Percentual vencido', percentual(r.percentual_vencido)]])}
        ${tabela({ linhas: r.faixas, colunas: [{ titulo: 'Faixa', valor: (f) => f.rotulo }, { titulo: 'Contas', classe: 'num', valor: (f) => f.quantidade }, colunaMoeda('valor', 'Saldo')] })}
        <section class="bloco"><h2>Por cliente ou fornecedor</h2>${tabela({ linhas: r.por_favorecido, vazio: 'Nenhum saldo em aberto.', colunas: [
          { titulo: 'Pessoa', valor: (p) => p.nome }, ...r.faixas.map((f) => colunaMoeda(f.chave, f.rotulo)), colunaMoeda('total', 'Total'),
        ] })}</section>
        ${r.titulos.length ? h`<details class="bloco fin-recolhe"><summary>Contas que formam os saldos (${r.titulos.length})</summary>${tabela({ linhas: r.titulos, colunas: [
          { titulo: 'Conta', valor: (t) => h`<a href="#/fin-${r.tipo === 'PAGAR' ? 'pagar' : 'receber'}?id=${t.id}">${t.codigo}</a><span class="sub">${t.descricao}</span>` },
          { titulo: 'Pessoa', valor: (t) => t.favorecido_nome }, { titulo: 'Vencimento', valor: (t) => dataBR(t.vencimento) },
          { titulo: 'Dias em atraso', classe: 'num', valor: (t) => Math.max(0, t.dias) || '—' }, colunaMoeda('saldo', 'Saldo'),
        ] })}</details>` : ''}`,
      linhasCSV: (r) => r.titulos, colunasCSV: [{ titulo: 'Conta', valor: (t) => t.codigo }, { titulo: 'Pessoa', valor: (t) => t.favorecido_nome },
        { titulo: 'Vencimento', valor: (t) => t.vencimento }, { titulo: 'Dias de atraso', valor: (t) => Math.max(0, t.dias) }, { titulo: 'Saldo', valor: (t) => t.saldo }],
    });
  },
};

export const finResultado = {
  titulo: 'Resultado por projeto e centro de custo', entidades: ['fin'],
  async montar(el) {
    return montarRelatorio(el, {
      titulo: 'Resultado por projeto', descricao: 'Receita, custos, despesas e margem por projeto ou área.',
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
