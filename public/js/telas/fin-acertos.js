// Financeiro › Acertos: o que falta para o caixa e a DRE ficarem certos, com ações em lote.
//  - pagamentos sem banco: marcar vários e escolher o banco;
//  - contas sem linha da DRE ("a classificar"): marcar várias e escolher a linha;
//  - registros que não entraram no Financeiro: motivo e "Tentar de novo".
import { api, h, seguro, avisar, formulario, tabela, aoClicar, cabecalho, moeda, dataBR, selecionados } from '../ui.js';

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const nomeMes = (m) => `${MESES[Number(m.slice(5, 7)) - 1]}/${m.slice(0, 4)}`;
const opcoes = (valores, atual, todos) => h`<option value="">${todos}</option>${valores.map(([v, r]) => h`<option value="${v}" ${v === atual ? seguro('selected') : ''}>${r}</option>`)}`;

export const finAcertos = {
  titulo: 'Acertos', entidades: ['fin', 'pagamento', 'compra', 'reembolso'],
  async montar(el) {
    let d = null;
    const filtro = { forma: '', mes: '', categoria: '' };
    const pintar = () => {
      const semBanco = d.sem_banco.filter((p) => (!filtro.forma || p.forma === filtro.forma) && (!filtro.mes || p.data.startsWith(filtro.mes)));
      const semLinha = d.sem_linha.filter((t) => !filtro.categoria || (t.categoria || '') === filtro.categoria);
      const formas = [...new Map(d.sem_banco.map((p) => [p.forma, p.forma_nome])).entries()];
      const meses = [...new Set(d.sem_banco.map((p) => p.data.slice(0, 7)))].sort().map((m) => [m, nomeMes(m)]);
      const categorias = [...new Set(d.sem_linha.map((t) => t.categoria || ''))].sort().map((c) => [c, c || 'Sem categoria']);
      const nada = !d.sem_banco.length && !d.sem_linha.length && !d.pendencias.length && !d.aguardando;
      el.innerHTML = h`${cabecalho('Acertos', 'O que falta para o caixa e a DRE ficarem certos. Marque vários e resolva de uma vez.')}
        ${nada ? h`<p class="vazio">Nada para acertar.</p>` : ''}
        ${d.sem_banco.length ? h`<section class="bloco" data-bloco="banco"><h2>Pagamentos sem banco (${d.sem_banco.length})</h2>
          <p class="sub">Pagamentos feitos desde ${dataBR(d.inicio)} sem dizer de qual banco saiu o dinheiro.
            ${d.ligado ? 'Eles só entram no caixa depois de ter o banco.' : 'Escolhendo agora, eles já entram no caixa certo quando o Financeiro for ligado.'}</p>
          <div class="acoes-lista">
            <label>Forma <select data-filtro="forma">${opcoes(formas, filtro.forma, 'Todas')}</select></label>
            <label>Mês <select data-filtro="mes">${opcoes(meses, filtro.mes, 'Todos')}</select></label>
            <button class="btn btn-principal" data-acao="banco">Escolher o banco dos marcados</button>
          </div>
          ${tabela({ linhas: semBanco, vazio: 'Nenhum pagamento com estes filtros.', selecionar: {}, colunas: [
            { titulo: 'Data', valor: (p) => dataBR(p.data) },
            { titulo: 'Pagamento', valor: (p) => h`<a href="#/${p.link}">${p.descricao || '—'}</a><span class="sub">${p.quem}</span>` },
            { titulo: 'Forma', valor: (p) => p.forma_nome },
            { titulo: 'Valor', classe: 'num', valor: (p) => moeda(p.valor) },
          ] })}</section>` : ''}
        ${d.sem_linha.length ? h`<section class="bloco" data-bloco="linha"><h2>Contas sem linha da DRE (${d.sem_linha.length})</h2>
          <p class="sub">Compras e reembolsos de áreas pagos sem escolher a linha da DRE. Até escolher, aparecem na DRE como "a classificar".
            A categoria é a que quem comprou escolheu: serve só de pista.</p>
          <div class="acoes-lista">
            <label>Categoria do item <select data-filtro="categoria">${opcoes(categorias, filtro.categoria, 'Todas')}</select></label>
            <button class="btn btn-principal" data-acao="linha">Escolher a linha das marcadas</button>
          </div>
          ${tabela({ linhas: semLinha, chave: 'alvo', vazio: 'Nenhuma conta com este filtro.', selecionar: {}, colunas: [
            { titulo: 'Data', valor: (t) => dataBR(t.competencia) },
            { titulo: 'Conta', valor: (t) => h`<a href="#/${t.link}">${t.descricao}</a><span class="sub">${t.codigo} · ${t.quem}</span>` },
            { titulo: 'Área ou projeto', valor: (t) => t.centro || '—' },
            { titulo: 'Categoria do item', valor: (t) => t.categoria || '—' },
            { titulo: 'Valor', classe: 'num', valor: (t) => moeda(t.valor) },
          ] })}</section>` : ''}
        ${d.pendencias.length || d.aguardando ? h`<section class="bloco"><h2>Não entraram no Financeiro (${d.pendencias.length})</h2>
          ${d.pendencias.length ? h`<p class="sub">Corrija o motivo e clique em Tentar de novo.</p>
            ${tabela({ linhas: d.pendencias, colunas: [
              { titulo: 'Registro', valor: (p) => (p.link ? h`<a href="#/${p.link}">${p.rotulo || '—'}</a>` : p.rotulo || '—') },
              { titulo: 'Motivo', valor: (p) => p.erro },
            ] })}` : ''}
          ${d.aguardando ? h`<p class="sub">${d.aguardando} registro(s) na fila: entram na próxima gravação ou ao clicar em Tentar de novo.</p>` : ''}
          <div class="acoes-lista"><button class="btn" data-acao="tentar">Tentar de novo</button></div></section>` : ''}`.toString();
    };
    const desenhar = async () => { d = await api('/api/fin/acertos'); pintar(); };
    el.addEventListener('change', (ev) => {
      const s = ev.target.closest('[data-filtro]');
      if (!s) return;
      filtro[s.dataset.filtro] = s.value;
      pintar();
    });
    const marcados = (bloco) => selecionados(el.querySelector(`[data-bloco="${bloco}"]`));
    aoClicar(el, {
      banco: () => {
        const ids = marcados('banco');
        if (!ids.length) { avisar('Marque ao menos um pagamento.', 'erro'); return null; }
        const escolhidos = d.sem_banco.filter((p) => ids.includes(String(p.id)));
        const formas = [...new Set(escolhidos.map((p) => p.forma).filter((f) => f !== 'LEGADO'))];
        const aceitam = d.bancos.filter((b) => formas.every((f) => b.formas.includes(f)));
        const total = escolhidos.reduce((s, p) => s + Number(p.valor), 0);
        return formulario({
          titulo: 'Banco dos pagamentos marcados', descricao: `${ids.length} pagamento(s), ${moeda(total)}. Aparecem só os bancos que aceitam ${formas.length ? [...new Set(escolhidos.map((p) => p.forma_nome))].join(', ') : 'estas formas'}.`,
          campos: [{ nome: 'conta_bancaria_id', rotulo: 'Banco', tipo: 'select', obrigatorio: true, vazio: aceitam.length ? 'Escolha o banco' : 'Nenhum banco aceita todas estas formas',
            opcoes: aceitam.map((b) => ({ valor: String(b.id), rotulo: b.nome })) }],
          valores: { conta_bancaria_id: aceitam.length === 1 ? String(aceitam[0].id) : '' },
          botao: 'Gravar o banco',
          aoEnviar: async (x, opId) => {
            const r = await api('/api/fin/acertos/banco', { metodo: 'POST', opId, dados: { pagamentos: ids, conta_bancaria_id: x.conta_bancaria_id } });
            avisar(`Banco gravado em ${r.pagamentos} pagamento(s).`); await desenhar(); return r;
          },
        });
      },
      linha: () => {
        const itens = marcados('linha');
        if (!itens.length) { avisar('Marque ao menos uma conta.', 'erro'); return null; }
        const total = d.sem_linha.filter((t) => itens.includes(t.alvo)).reduce((s, t) => s + Number(t.valor), 0);
        return formulario({
          titulo: 'Linha da DRE das contas marcadas', descricao: `${itens.length} conta(s), ${moeda(total)}.`,
          campos: [{ nome: 'conta_id', rotulo: 'Linha da DRE', tipo: 'select', obrigatorio: true, vazio: 'Escolha a linha',
            opcoes: d.linhas_dre.map((k) => ({ valor: String(k.id), rotulo: `${k.codigo} ${k.nome}` })) }],
          botao: 'Gravar a linha',
          aoEnviar: async (x, opId) => {
            const r = await api('/api/fin/acertos/linha', { metodo: 'POST', opId, dados: { itens, conta_id: x.conta_id } });
            avisar(`Linha gravada em ${r.contas} conta(s).`); await desenhar(); return r;
          },
        });
      },
      tentar: async () => { const r = await api('/api/fin/acertos/tentar', { metodo: 'POST', dados: {} }); await desenhar(); return r; },
    });
    await desenhar();
  },
};
