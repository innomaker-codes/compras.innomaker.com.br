// Financeiro teste · Início e Relatórios: dashboard, DRE, aging, resultado por projeto e centro,
// balancete e razão.
import {
  api, h, avisar, formulario, dialogoEnvio, tabela, acoes, aoClicar, aoDigitar, cabecalho, abas, numeros, moeda, dataBR, normal,
  selo, confirmar, campoHtml, selecionados, hojeISO,
} from '../ui.js';
import { STATUS, FORMAS, TIPOS_CONTA, opcoesDe, somaMeses, centavos, contasPlano, centrosSim, pessoasSim, TIPOS_PESSOA, NOME_PESSOA, contasBancarias, analiticas } from './fin-comum.js';

// ---------------- Painel ----------------
export const finPainel = {
  titulo: 'Painel financeiro', entidades: ['fin_teste'],
  async montar(el) {
    const desenhar = async () => {
      const r = await api('/api/fin/resumo');
      el.innerHTML = h`${cabecalho('Painel financeiro', 'Saldos das contas e o que está em aberto. Tudo calculado a partir das baixas e dos movimentos.')}
        <div class="acoes-lista"><button class="btn btn-perigo" data-acao="zerar">Zerar simulação</button></div>
        ${numeros([['Caixa (todas as contas)', moeda(r.caixa), '', 'fin-bancos'], ['A pagar em aberto', moeda(r.a_pagar), r.vencidos_pagar ? `${r.vencidos_pagar} vencido(s)` : '', 'fin-pagar'],
          ['A receber em aberto', moeda(r.a_receber), r.vencidos_receber ? `${r.vencidos_receber} vencido(s)` : '', 'fin-receber']])}
        <section class="bloco"><h2>Saldo por conta</h2>${tabela({ linhas: r.contas, vazio: 'Cadastre a primeira conta bancária em Contas bancárias.', colunas: [
          { titulo: 'Conta', valor: (c) => h`<a href="#/fin-bancos?id=${c.id}">${c.nome}</a>` },
          { titulo: 'Saldo', classe: 'num', valor: (c) => moeda(c.saldo) },
        ] })}</section>`.toString();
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

const emConstrucao = (titulo) => ({
  titulo, entidades: ['fin_teste'],
  async montar(el) { el.innerHTML = h`${cabecalho(titulo, 'Em construção.')}`.toString(); },
});
export const finDre = emConstrucao('DRE gerencial');
export const finAging = emConstrucao('Aging');
export const finResultado = emConstrucao('Resultado por projeto e centro de custo');
