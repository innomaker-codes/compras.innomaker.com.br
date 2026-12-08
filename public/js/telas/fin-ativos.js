// Financeiro › Bens e depreciação. Os bens vêm do Inventário: itens "Ativo / Bem permanente" e equipamentos
// da manutenção (os mesmos do Painel de ativos). O Financeiro só completa valor, data e vida útil dos que depreciam.
// Bens cadastrados antes desta regra (só no Financeiro) continuam guardados e podem ser ligados a um item do Inventário.
import { api, h, moeda, dataBR, formulario, avisar, hojeISO, tabela, acoes } from '../ui.js';
import { contasPlano, centrosSim } from './fin-comum.js';
import { montarRelatorio, colunaMoeda } from './fin-visuais.js';

const SITUACAO = { OPERACIONAL: 'Operacional', RESTRICAO: 'Com restrição', EM_MANUTENCAO: 'Em manutenção', INOPERANTE: 'Inoperante', DESCARTADO: 'Descartado' };
const contabil = (b) => Number(b.valor_aquisicao) - Number(b.depreciado);
const podeDepreciar = (b) => contabil(b) > Number(b.valor_residual);

export const finAtivos = {
  titulo: 'Bens e depreciação', entidades: ['fin', 'estoque'],
  async montar(el) {
    const [plano, areas, projetos] = await Promise.all([contasPlano(), centrosSim('AREA'), centrosSim('PROJETO')]);
    const opcoes = (f) => plano.filter((c) => c.ativo && c.analitica && f(c)).map((c) => ({ valor: c.id, rotulo: `${c.codigo} ${c.nome}` }));
    const contasBem = opcoes((c) => c.tipo === 'ATIVO' && c.natureza === 'D' && /^1\.5(?:0)?\./.test(c.codigo));
    const padrao = (codigo) => plano.find((c) => c.codigo === codigo)?.id;
    let titulos = null;
    // Última leitura: todos os bens do Inventário e os bens antigos ainda sem item (a lista filtrada vai para a tabela).
    let inventario = [], soltos = [];
    // Contas a pagar de compras lançadas numa linha de imobilizado (quem pagou escolheu 1.50.x).
    const comprasDeBens = async () => {
      titulos ||= await api('/api/fin/titulos?tipo=PAGAR');
      return titulos.filter((t) => !t.previsto && t.status !== 'CANCELADO' && plano.find((c) => c.id === t.conta_id)?.tipo === 'ATIVO')
        .map((t) => ({ valor: t.id, rotulo: `${t.codigo} ${t.descricao} · ${moeda(t.valor)}` }));
    };

    const completar = async ({ recarregar }, itemId) => {
      const b = inventario.find((x) => String(x.id) === itemId);
      const compras = await comprasDeBens();
      return formulario({
        titulo: `Dados de depreciação: ${b.codigo} ${b.nome}`, largo: true,
        descricao: 'Comprado em Contas a pagar: escolha a conta da compra, para o valor não entrar duas vezes. Bem que já existia antes: entra como saldo de abertura, sem mexer no banco.',
        campos: [
          { nome: 'origem_aquisicao', rotulo: 'Como o bem chegou', tipo: 'select', vazio: false, opcoes: [
            { valor: 'ABERTURA', rotulo: 'Já existia antes (saldo de abertura)' }, { valor: 'TITULO', rotulo: 'Comprado e pago em Contas a pagar' }] },
          { nome: 'titulo_id', rotulo: 'Conta a pagar da compra', tipo: 'select', vazio: compras.length ? 'Escolha a compra' : 'Nenhuma compra lançada como bem', opcoes: compras,
            ajuda: 'Só aparecem compras que quem pagou lançou numa linha de imobilizado.' },
          { nome: 'data_aquisicao', rotulo: 'Data da compra', tipo: 'data', obrigatorio: true },
          { nome: 'valor_aquisicao', rotulo: 'Valor pago', tipo: 'moeda', obrigatorio: true },
          { nome: 'vida_util_meses', rotulo: 'Vida útil (meses)', tipo: 'numero', min: 1, maxNum: 600, obrigatorio: true, ajuda: 'Ex.: 60 para 5 anos.' },
          { nome: 'valor_residual', rotulo: 'Quanto vale no fim da vida útil', tipo: 'moeda' },
          { nome: 'mes_inicio', rotulo: 'Começa a depreciar em (AAAA-MM)', obrigatorio: true },
          { nome: 'conta_ativo_id', rotulo: 'Grupo do bem', tipo: 'select', obrigatorio: true, opcoes: contasBem },
          { nome: 'area_id', rotulo: 'Área', tipo: 'select', vazio: 'Nenhuma', opcoes: areas }, { nome: 'projeto_id', rotulo: 'Projeto', tipo: 'select', vazio: 'Nenhum', opcoes: projetos },
          { tipo: 'recolhido', rotulo: 'Contas da depreciação (raramente muda)', campos: [
            { nome: 'conta_despesa_id', rotulo: 'Despesa de depreciação', tipo: 'select', vazio: false, opcoes: opcoes((c) => c.linha_dre === 'DA' && c.natureza === 'D') },
            { nome: 'conta_acumulada_id', rotulo: 'Depreciação acumulada', tipo: 'select', vazio: false, opcoes: opcoes((c) => c.tipo === 'ATIVO' && c.natureza === 'C') }] },
        ],
        valores: {
          origem_aquisicao: 'ABERTURA', data_aquisicao: b.entrada || hojeISO(), mes_inicio: (b.entrada || hojeISO()).slice(0, 7),
          valor_aquisicao: Number(b.unitario) > 0 ? b.unitario : '', valor_residual: 0,
          conta_ativo_id: contasBem.length === 1 ? contasBem[0].valor : '', conta_despesa_id: padrao('4.8.01'), conta_acumulada_id: padrao('1.5.09'),
        },
        aoMontar: (dlg) => {
          const origem = dlg.querySelector('[name="origem_aquisicao"]');
          const compra = dlg.querySelector('[name="titulo_id"]')?.closest('.campo');
          const mostrar = () => { if (compra) compra.hidden = origem.value !== 'TITULO'; };
          origem.addEventListener('change', mostrar);
          mostrar();
        },
        aoEnviar: async (d, opId) => {
          if (d.origem_aquisicao === 'TITULO' && !d.titulo_id) throw new Error('Escolha a conta a pagar da compra, ou marque que o bem já existia antes.');
          const r = await api('/api/fin/ativos', { metodo: 'POST', opId, dados: { ...d, estoque_item_id: b.id, valor_residual: d.valor_residual || 0, titulo_id: d.origem_aquisicao === 'TITULO' ? d.titulo_id : '' } });
          avisar('Dados de depreciação salvos.'); await recarregar(); return r;
        },
      });
    };

    const depreciar = ({ recarregar }, ativoId) => formulario({
      titulo: 'Depreciar um mês', descricao: 'Lança a parcela do mês (valor pago menos o valor final, dividido pela vida útil). Um mês já lançado não é repetido.',
      campos: [{ nome: 'mes', rotulo: 'Mês (AAAA-MM)', obrigatorio: true }], valores: { mes: hojeISO().slice(0, 7) },
      aoEnviar: async (d, opId) => { const r = await api(`/api/fin/ativos/${ativoId}/depreciar`, { metodo: 'POST', opId, dados: d }); avisar('Depreciação lançada.'); await recarregar(); return r; },
    });

    const ligar = ({ recarregar }, ativoId) => {
      const a = soltos.find((x) => String(x.id) === ativoId);
      const livres = inventario.filter((b) => !b.ativo_id).map((b) => ({ valor: b.id, rotulo: `${b.codigo} ${b.nome}${b.serie ? ` · ${b.serie}` : ''}` }));
      if (!livres.length) return avisar('Todos os bens do Inventário já têm dados de depreciação. Cadastre o item no Inventário primeiro.', 'erro');
      return formulario({
        titulo: `Ligar ${a.codigo} ${a.nome} ao Inventário`, descricao: 'O bem continua com os mesmos valores e depreciações; só passa a aparecer junto do item do Inventário.',
        campos: [{ nome: 'estoque_item_id', rotulo: 'Item do Inventário', tipo: 'select', obrigatorio: true, vazio: 'Escolha o item', opcoes: livres }],
        aoEnviar: async (d, opId) => { const r = await api(`/api/fin/ativos/${a.id}/ligar`, { metodo: 'POST', opId, dados: d }); avisar('Bem ligado ao Inventário.'); await recarregar(); return r; },
      });
    };

    return montarRelatorio(el, {
      titulo: 'Bens e depreciação',
      descricao: 'Os bens vêm do Inventário (Ativo / Bem permanente e equipamentos da manutenção). Complete o valor e a vida útil dos que depreciam. Não mexe no banco.',
      filtros: [['mostrar', 'Mostrar', 'select', [['', 'Todos os bens'], ['SEM', 'Sem dados de depreciação'], ['COM', 'Com dados de depreciação']]]],
      valores: { mostrar: '' },
      lista: { busca: 'Código, nome ou local', projeto: false, campos: { texto: (b) => `${b.codigo} ${b.nome} ${b.serie || ''} ${b.local_nome || ''}` } },
      carregar: async (p) => {
        let todos;
        [inventario, todos] = await Promise.all([api('/api/fin/ativos/inventario'), api('/api/fin/ativos')]);
        soltos = todos.filter((a) => !a.estoque_item_id);
        const mostrar = p.get('mostrar');
        return inventario.filter((b) => !mostrar || (mostrar === 'SEM') === !b.ativo_id);
      },
      renderizar: (linhas) => h`${tabela({ linhas, vazio: 'Nenhum bem com estes filtros. Os bens são os itens do Inventário marcados como Ativo / Bem permanente ou equipamento de manutenção.', colunas: [
            { titulo: 'Bem', valor: (b) => h`<strong>${b.codigo} · ${b.nome}</strong><span class="sub">${[b.serie, b.local_nome, SITUACAO[b.situacao]].filter(Boolean).join(' · ')}</span>` },
            { titulo: 'Valor pago', classe: 'num', valor: (b) => (b.ativo_id ? h`${moeda(b.valor_aquisicao)}<span class="sub">${b.vida_util_meses} meses desde ${dataBR(b.inicio_depreciacao).slice(3)}</span>` : h`<span class="sub">Sem dados de depreciação</span>`) },
            { titulo: 'Já depreciado', classe: 'num', valor: (b) => (b.ativo_id ? moeda(b.depreciado) : '') },
            { titulo: 'Valor hoje', classe: 'num', valor: (b) => (b.ativo_id ? moeda(contabil(b)) : '') },
            { titulo: '', valor: (b) => (!b.ativo_id ? acoes([{ acao: 'completar', id: b.id, rotulo: 'Completar dados', classe: 'btn-principal' }])
              : podeDepreciar(b) ? acoes([{ acao: 'depreciar', id: b.ativo_id, rotulo: 'Depreciar mês' }]) : h`<span class="sub">Depreciação concluída</span>`) },
          ] })}
          ${soltos.length ? h`<section class="bloco"><h2>Bens cadastrados só no Financeiro (${soltos.length})</h2>
            <p class="sub">Cadastrados antes de os bens virem do Inventário. Nada foi apagado: ligue cada um ao item do Inventário correspondente.</p>
            ${tabela({ linhas: soltos, colunas: [
              { titulo: 'Bem', valor: (a) => h`<strong>${a.codigo} · ${a.nome}</strong><span class="sub">${a.conta_codigo} ${a.conta_nome}</span>` },
              colunaMoeda('valor_aquisicao', 'Valor pago'), colunaMoeda('depreciado', 'Já depreciado'), colunaMoeda('valor_contabil', 'Valor hoje'),
              { titulo: '', valor: (a) => acoes([{ acao: 'ligar', id: a.id, rotulo: 'Ligar a item do Inventário' }],
                Number(a.valor_contabil) > Number(a.valor_residual) ? [{ acao: 'depreciar', id: a.id, rotulo: 'Depreciar mês' }] : []) },
            ] })}</section>` : ''}`,
      linhasCSV: (r) => r,
      colunasCSV: [{ titulo: 'Código', valor: (b) => b.codigo }, { titulo: 'Bem', valor: (b) => b.nome }, { titulo: 'Local', valor: (b) => b.local_nome || '' },
        { titulo: 'Valor pago', valor: (b) => b.valor_aquisicao ?? '' }, { titulo: 'Vida útil (meses)', valor: (b) => b.vida_util_meses ?? '' },
        { titulo: 'Já depreciado', valor: (b) => (b.ativo_id ? b.depreciado : '') }, { titulo: 'Valor hoje', valor: (b) => (b.ativo_id ? contabil(b) : '') }],
      aoAcao: { completar, depreciar, ligar },
    });
  },
};
