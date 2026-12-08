import { estado, api, h, avisar, painel, confirmar, tabela, aoClicar, aoDigitar, cabecalho, numeros, moeda, num, dataHora, normal, pode, nomeArea, ESTADOS_ITEM, selo } from '../ui.js';
import { barrasSimples, barrasEmpilhadas, ajustarBarras, mesBR } from '../graficos.js';

export const inicio = {
  titulo: 'Início', entidades: ['pedido', 'item', 'material', 'fechamento', 'compra', 'estoque', 'reembolso', 'pagamento', 'notificacao'],
  async montar(el) {
    const carregar = async () => {
      const [painelDados, projetos, avisos] = await Promise.all([api('/api/painel'), api('/api/projetos'), api('/api/notificacoes')]);
      const p = painelDados.pendencias;
      const tarefas = [
        ['Empréstimos LAVA atrasados', p.emprestimos_atrasados, 'emprestimos-lava'],
        ['Aprovações aguardando você', p.aprovacoes, 'aprovacoes'], ['Solicitações para corrigir', p.correcoes, 'minhas'],
        ['Itens para cotar', p.para_cotar, 'cotacoes'], ['Liberados para compra', p.comprar, 'comprar'],
        // Os reembolsos que o Financeiro aprova já entram em "Aprovações aguardando você" (não contam duas vezes).
        ['Compras a pagar', p.a_pagar, 'pagamentos'],
        ['Reembolsos a pagar', p.reembolsos_pagar, 'reembolsos'], ['Estornos de reembolso a receber', p.estornos, 'reembolsos'], ['Inspeções pendentes', p.inspecoes_geral ?? p.inspecoes, 'inspecoes'],
        ['Entregas atrasadas', p.atrasadas, 'acompanhamento'], ['E-mails com erro', p.emails_erro, 'emails'],
      ].filter(([, n]) => n > 0);
      const ativos = projetos.filter((x) => x.ativo);
      el.innerHTML = h`${cabecalho(`Olá, ${(estado.usuario.nome || '').split(' ')[0]}`, 'Acompanhe os materiais dos projetos, as compras e o estoque em um só lugar.', pode('solicitacao') ? h`<a class="btn btn-principal" href="#/solicitar">Nova solicitação</a>` : '')}
        ${numeros([['Projetos ativos', String(ativos.length), '', 'projetos'], ['Orçado aprovado', moeda(ativos.reduce((s, x) => s + (x.fechamento_estado === 'APROVADO' ? Number(x.orcado || 0) : 0), 0)), 'listas previstas aprovadas dos projetos ativos'], ['Realizado', moeda(ativos.reduce((s, x) => s + Number(x.realizado || 0), 0)), 'projetos ativos, desde o início'], ['Suas pendências', String(tarefas.reduce((s, [, n]) => s + n, 0))]])}
        <div class="grade-2"><section class="bloco"><h2>O que precisa de atenção</h2>
          ${tarefas.length ? h`<ul class="pendencias">${tarefas.map(([texto, n, rota]) => h`<li><a href="#/${rota}"><span>${texto}</span><strong>${n}</strong></a></li>`)}</ul>` : h`<p class="vazio">Tudo em dia. Nenhuma pendência para seu perfil.</p>`}</section>
          <section class="bloco"><h2>Acesso rápido</h2><div class="atalhos"><a href="#/projetos"><strong>Lista de materiais</strong><span>Previstos, não previstos e resumo por projeto</span></a>
          ${pode('minhas', 'solicitacao') ? h`<a href="#/minhas"><strong>Minhas solicitações</strong><span>Pedidos, decisões e acompanhamento</span></a>` : ''}
          ${pode('estoque', 'suprimentos', 'consulta') ? h`<a href="#/estoque"><strong>Inventário</strong><span>Saldo, localização e movimentações</span></a>` : ''}<a href="#/manual"><strong>Manual do sistema</strong><span>Tudo o que dá para fazer, passo a passo</span></a></div></section>
          <section class="bloco"><h2>Projetos</h2>${tabela({ linhas: ativos.slice(0, 8), colunas: [
            { titulo: 'Projeto', valor: (x) => h`<a href="#/projeto?id=${x.id}">${x.nome}</a>` }, { titulo: 'Lista prevista', valor: (x) => x.fechamento_estado === 'APROVADO' ? h`<span class="selo">Aprovada</span>` : x.fechamento_estado ? h`<span class="selo alerta">Em aprovação</span>` : h`<span class="selo off">Em edição</span>` },
            { titulo: 'Realizado', classe: 'num', valor: (x) => moeda(x.realizado) },
          ] })}<p><a href="#/projetos">Ver todos os projetos</a></p></section>
          <section class="bloco"><h2>Avisos recentes</h2>${avisos.length ? h`<ul class="lista-avisos">${avisos.slice(0, 5).map((a) => h`<li><a href="#/${a.link || 'inicio'}">${a.titulo}</a><span class="sub">${dataHora(a.criado_em)}</span></li>`)}</ul>` : h`<p class="vazio">Nenhum aviso recebido.</p>`}<div class="chips">${estado.usuario.permissoes.map((a) => h`<span class="selo off">${nomeArea(a)}</span>`)}</div></section></div>`.toString();
    }; await carregar(); return { recarregar: carregar };
  },
};

export const indicadores = {
  titulo: 'Indicadores', adm: true, entidades: ['item', 'compra', 'pagamento', 'reembolso', 'estoque'],
  async montar(el) {
    let meses = '12';
    const NOME_ETAPA_IND = {
      NECESSIDADE_GERENTE: 'Necessidade: Gerente/Gestor', NECESSIDADE_DIRETOR: 'Necessidade: Diretor', COTACAO: 'Cotação (Suprimentos)',
      COMERCIAL_GERENTE: 'Comercial: Gerente', COMERCIAL_DIRETOR: 'Comercial: Diretor', COMPRA: 'Da aprovação à compra',
    };
    const ORDEM_ETAPA = Object.keys(NOME_ETAPA_IND);
    const pct = (a, b) => (b > 0 ? `${Math.round((a / b) * 100)}%` : '—');
    const dias = (v) => (v == null ? '—' : `${num(v)} ${Number(v) === 1 ? 'dia' : 'dias'}`);
    const carregar = async () => {
      const r = await api(`/api/indicadores?meses=${meses}`);
      const periodo = meses === 'todos' ? 'todo o histórico' : `últimos ${meses} meses`;
      const res = r.resumo;
      const projetos = r.projetos.map((p) => ({
        rotulo: p.nome, orcado: Number(p.orcado) || 0, previsto: Number(p.previsto), imprevisto: Number(p.imprevisto), outros: Number(p.outros),
        realizado: Number(p.realizado),
      }));
      const orcadoTotal = projetos.reduce((s, p) => s + p.orcado, 0);
      const realizadoProjetos = projetos.reduce((s, p) => s + p.realizado, 0);
      const semLista = projetos.filter((p) => !p.orcado).length;
      const imprevistoAlto = projetos.filter((p) => p.realizado > 0 && p.imprevisto / p.realizado > 0.2);
      const tempos = [...r.tempos].sort((a, b) => ORDEM_ETAPA.indexOf(a.etapa) - ORDEM_ETAPA.indexOf(b.etapa));
      const maisLenta = tempos.reduce((m, x) => (!m || Number(x.dias) > Number(m.dias) ? x : m), null);
      el.innerHTML = h`
        <div class="indicadores-topo">${cabecalho('Indicadores', 'Quanto foi previsto, quanto foi gasto fora do previsto, o que já está comprometido e onde o processo trava. Cada número diz o que soma.')}
          <label>Período<select data-meses>${[['3', 'Últimos 3 meses'], ['6', 'Últimos 6 meses'], ['12', 'Últimos 12 meses'], ['todos', 'Todo o histórico']].map(([v, t]) => h`<option value="${v}" ${v === meses ? 'selected' : ''}>${t}</option>`)}</select></label></div>

        <h2>Gasto no período (${periodo})</h2>
        ${numeros([
          ['Realizado', moeda(res.realizado), 'todos os centros de custo'],
          ['Previsto', moeda(res.previsto), `${pct(res.previsto, res.realizado)} · itens da lista prevista aprovada`],
          ['Imprevisto', moeda(res.imprevisto), `${pct(res.imprevisto, res.realizado)} · fora da lista e reembolsos avulsos`],
          ['Áreas', moeda(res.area), 'pedidos de áreas (Manutenção, Administração…)'],
          ['Estoque', moeda(res.estoque), 'material do estoque baixado para o centro'],
        ])}
        <h2>Agora</h2>
        ${numeros([
          ['Comprometido', moeda(r.comprometido.total), 'aprovado, ainda não pago'],
          ['Aprovado sem compra', moeda(r.comprometido.itens), 'itens em Comprar, pelo valor aprovado'],
          ['Compras a pagar', moeda(r.comprometido.compras), 'empresa ainda não pagou'],
          ['Reembolsos em aberto', moeda(r.comprometido.reembolsos), 'aguardando aprovação ou pagamento'],
          ['Entregas atrasadas', String(r.atrasadas), 'previsão de entrega já passou', 'acompanhamento'],
        ])}

        <section class="bloco"><h2>Projetos ativos: orçado × realizado</h2>
          <p class="explica">Projeto inteiro, desde o início (não depende do período). Orçado = total da lista prevista aprovada.
            Total dos projetos ativos: ${moeda(realizadoProjetos)} realizados de ${moeda(orcadoTotal)} orçados (${pct(realizadoProjetos, orcadoTotal)}).
            ${semLista ? h`<strong class="texto-perigo">${semLista} de ${projetos.length} projetos ainda não têm lista prevista aprovada</strong>: sem ela, todo gasto conta como imprevisto.` : ''}</p>
          ${barrasEmpilhadas(projetos.filter((p) => p.realizado > 0 || p.orcado > 0))}
          ${imprevistoAlto.length ? h`<p class="explica">Imprevisto acima de 20% do realizado: ${imprevistoAlto.map((p) => `${p.rotulo} (${pct(p.imprevisto, p.realizado)})`).join(', ')}.</p>` : ''}
        </section>

        <div class="grade-2">
          <section class="bloco"><h2>Realizado por mês</h2><p class="explica">${periodo}, todos os centros de custo.</p>${barrasSimples(r.gasto_mes.map((x) => ({ rotulo: mesBR(x.mes), valor: Number(x.valor) })))}</section>
          <section class="bloco"><h2>Realizado por categoria</h2><p class="explica">${periodo}. Ajuda a orçar projetos parecidos.</p>${barrasSimples(r.por_categoria.map((x) => ({ rotulo: x.categoria, valor: Number(x.valor) })))}</section>
          <section class="bloco"><h2>Realizado por centro de custo</h2><p class="explica">${periodo}, os 15 maiores.</p>${barrasSimples(r.por_centro.map((x) => ({ rotulo: x.nome, valor: Number(x.valor) })))}</section>
          <section class="bloco"><h2>Tempo médio por etapa</h2>
            <p class="explica">Do passo anterior até a decisão, só pedidos feitos no sistema (o histórico importado não tem as datas das etapas).${maisLenta ? h` Etapa mais lenta: <strong>${NOME_ETAPA_IND[maisLenta.etapa]}</strong>.` : ''}</p>
            ${tempos.length ? barrasSimples(tempos.map((x) => ({ rotulo: `${NOME_ETAPA_IND[x.etapa] || x.etapa} (${x.n})`, valor: Number(x.dias) })), dias) : h`<p class="vazio">Ainda não há decisões suficientes registradas no sistema.</p>`}
            ${numeros([['Da compra à chegada', dias(r.tempo_entrega.dias), `${r.tempo_entrega.n} compras`], ['Da compra ao pagamento', dias(r.tempo_pagamento.dias), `${r.tempo_pagamento.n} compras`]])}</section>
          <section class="bloco"><h2>Aprovações paradas por pessoa</h2><p class="explica">Itens esperando decisão agora. Em vermelho, parados há 3 dias ou mais.</p>
            ${tabela({ linhas: r.aprovadores, vazio: 'Nenhuma aprovação pendente.', colunas: [
              { titulo: 'Pessoa', valor: (x) => h`${x.nome}<span class="sub">${x.email}</span>` },
              { titulo: 'Itens', classe: 'num', valor: (x) => String(x.pendentes) },
              { titulo: 'Mais antiga', valor: (x) => h`<span class="selo ${x.dias >= 3 ? 'perigo' : x.dias >= 1 ? 'alerta' : 'info'}">${x.dias <= 0 ? 'hoje' : `há ${x.dias} dia${x.dias > 1 ? 's' : ''}`}</span>` },
            ] })}</section>
          <section class="bloco"><h2>Fornecedores</h2><p class="explica">${periodo}. Prazo = média da compra até a primeira chegada.</p>
            ${tabela({ linhas: r.fornecedores, vazio: 'Nenhuma compra no período.', colunas: [
              { titulo: 'Fornecedor', valor: (x) => x.nome },
              { titulo: 'Compras', classe: 'num', valor: (x) => String(x.compras) },
              { titulo: 'Valor', classe: 'num', valor: (x) => moeda(x.valor) },
              { titulo: 'Prazo', valor: (x) => dias(x.dias_entrega) },
              { titulo: 'Atrasadas', classe: 'num', valor: (x) => (x.atrasadas ? h`<span class="texto-perigo">${x.atrasadas}</span>` : '0') },
            ] })}
            ${r.atrasadas_fornecedor.length ? h`<p class="explica">Entregas atrasadas agora: ${r.atrasadas_fornecedor.map((x) => `${x.nome} (${x.n})`).join(', ')}.</p>` : ''}</section>
          <section class="bloco"><h2>Economia na cotação</h2><p class="explica">${periodo}. Valor de referência informado por quem pediu menos o valor pago, nas compras que tinham referência.</p>
            ${numeros([['Economia', moeda(r.economia.valor), `${r.economia.itens} compras comparadas`]])}</section>
          <section class="bloco"><h2>Reembolsos por pessoa</h2><p class="explica">${periodo}, aprovados ou pagos. Reembolso alto indica compra feita fora do fluxo.</p>
            ${tabela({ linhas: r.reembolsos_pessoa, vazio: 'Nenhum reembolso no período.', colunas: [
              { titulo: 'Pessoa', valor: (x) => x.nome }, { titulo: 'Reembolsos', classe: 'num', valor: (x) => String(x.quantidade) }, { titulo: 'Valor', classe: 'num', valor: (x) => moeda(x.valor) },
            ] })}</section>
          <section class="bloco"><h2>Situação dos itens</h2><p class="explica">Todos os itens já pedidos, de qualquer data.</p>${tabela({ linhas: r.por_estado, colunas: [{ titulo: 'Situação', valor: (x) => selo(ESTADOS_ITEM, x.estado) }, { titulo: 'Itens', classe: 'num', valor: (x) => String(x.n) }] })}</section>
        </div>`.toString();
      ajustarBarras(el);
      el.querySelector('[data-meses]').addEventListener('change', (ev) => { meses = ev.target.value; carregar().catch((e) => avisar(e.message, 'erro')); });
    }; await carregar(); return { recarregar: carregar };
  },
};

export const emails = {
  titulo: 'E-mails', menu: 'configuracoes', adm: true, entidades: ['email'],
  async montar(el) {
    let dados = []; let filtro = '';
    el.innerHTML = h`${cabecalho('Fila de e-mails', 'Acompanhe entregas e erros de envio. Sem SMTP configurado, os envios ficam marcados como simulados.')}
      <div class="filtros"><label>Situação<select data-filtro="estado"><option value="">Todas</option><option value="PENDENTE">Pendente</option><option value="ENVIADO">Enviado</option><option value="ERRO">Erro</option><option value="SIMULADO">Simulado</option></select></label></div><div data-lista></div>`.toString();
    const carregar = async () => {
      dados = await api(`/api/emails?estado=${filtro}`);
      el.querySelector('[data-lista]').innerHTML = tabela({ linhas: dados, vazio: 'Nenhum e-mail nesta situação.', colunas: [
        { titulo: 'Assunto', valor: (m) => h`${m.assunto}<span class="sub">${m.para}</span>` }, { titulo: 'Situação', valor: (m) => h`<span class="selo ${m.estado === 'ERRO' ? 'perigo' : 'off'}">${m.estado}</span>` },
        { titulo: 'Data', valor: (m) => dataHora(m.enviado_em || m.criado_em) }, { titulo: 'Tentativas / Erro', valor: (m) => h`${m.tentativas}<span class="sub">${m.erro || ''}</span>` },
        { titulo: '', valor: (m) => h`<div class="acoes"><button class="btn btn-pequeno" data-acao="ver" data-id="${m.id}">Ver conteúdo</button>${m.estado === 'ERRO' ? h`<button class="btn btn-pequeno" data-acao="reenviar" data-id="${m.id}">Reenviar</button>` : ''}</div>` },
      ] }).toString();
    };
    aoDigitar(el, (_, v) => { filtro = v; carregar().catch((e) => avisar(e.message, 'erro')); });
    aoClicar(el, {
      ver: async (id) => { const m = await api(`/api/emails/${id}`); painel({ titulo: m.assunto, descricao: m.para, corpo: h`<pre class="email-texto">${m.texto || m.html || 'Sem conteúdo.'}</pre>` }); },
      reenviar: (id) => confirmar({ titulo: 'Reenviar e-mail', descricao: 'O e-mail volta para a fila de envio.', aoEnviar: async (_, opId) => { const r = await api(`/api/emails/${id}/reenviar`, { metodo: 'POST', dados: {}, opId }); avisar('E-mail colocado na fila.'); await carregar(); return r; } }),
    }); await carregar(); return { recarregar: carregar };
  },
};


