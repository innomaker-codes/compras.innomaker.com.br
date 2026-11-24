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
        ['Compras a pagar', p.a_pagar, 'pagamentos'], ['Reembolsos a aprovar', p.reembolsos_aprovar, 'reembolsos'],
        ['Reembolsos a pagar', p.reembolsos_pagar, 'reembolsos'], ['Estornos de reembolso a receber', p.estornos, 'reembolsos'], ['Inspeções pendentes', p.inspecoes_todas ?? p.inspecoes, 'inspecoes'],
        ['Entregas atrasadas', p.atrasadas, 'acompanhamento'], ['E-mails com erro', p.emails_erro, 'emails'],
      ].filter(([, n]) => n > 0);
      const ativos = projetos.filter((x) => x.ativo);
      el.innerHTML = h`${cabecalho(`Olá, ${(estado.usuario.nome || '').split(' ')[0]}`, 'Acompanhe os materiais dos projetos, as compras e o estoque em um só lugar.', pode('solicitacao') ? h`<a class="btn btn-principal" href="#/solicitar">Nova solicitação</a>` : '')}
        ${numeros([['Projetos ativos', String(ativos.length), '', 'projetos'], ['Orçado aprovado', moeda(ativos.reduce((s, x) => s + (x.fechamento_estado === 'APROVADO' ? Number(x.orcado || 0) : 0), 0)), 'listas previstas aprovadas dos projetos ativos'], ['Realizado', moeda(ativos.reduce((s, x) => s + Number(x.realizado || 0), 0)), 'projetos ativos, desde o início'], ['Suas pendências', String(tarefas.reduce((s, [, n]) => s + n, 0))]])}
        <div class="grade-2"><section class="bloco"><h2>O que precisa de atenção</h2>
          ${tarefas.length ? h`<ul class="pendencias">${tarefas.map(([texto, n, rota]) => h`<li><a href="#/${rota}"><span>${texto}</span><strong>${n}</strong></a></li>`)}</ul>` : h`<p class="vazio">Tudo em dia. Nenhuma pendência para seu perfil.</p>`}</section>
          <section class="bloco"><h2>Acesso rápido</h2><div class="atalhos"><a href="#/projetos"><strong>Lista de materiais</strong><span>Previstos, não previstos e resumo por projeto</span></a>
          ${pode('minhas', 'solicitacao') ? h`<a href="#/minhas"><strong>Minhas solicitações</strong><span>Pedidos, decisões e acompanhamento</span></a>` : ''}
          ${pode('estoque', 'suprimentos', 'consulta') ? h`<a href="#/estoque"><strong>Inventário</strong><span>Saldo, localização e movimentações</span></a>` : ''}<a href="#/manual"><strong>Como usar o sistema</strong><span>Orientações para cada etapa do fluxo</span></a></div></section>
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

const GUIAS = [
  ['emprestimos-lava', 'Empréstimos de equipamentos LAVA', 'emprestimos-lava', [
    'Em Minhas > Empréstimos LAVA, abra Equipamentos, marque os itens e escolha Solicitar empréstimo. Informe as quantidades e o prazo: 2 ou 6 horas, 1 ou 3 dias, ou 1 semana. A confirmação registra a retirada e os equipamentos passam a ficar em sua posse.',
    'Meus empréstimos mostra os prazos e as quantidades pendentes. Atrasos bloqueiam novas retiradas, a menos que o ADM permita em Configurações. O sino avisa quando o prazo está próximo e sobre atrasos.',
    'Abra um empréstimo para devolver tudo ou parte dos itens. Informe a condição, a quantidade com problema e a descrição do defeito. Só as unidades em boas condições voltam à disponibilidade.',
    'Estoque e Suprimentos acompanham todos os empréstimos e as pendências de manutenção. Depois de conferir o reparo ou a reposição, use Liberar equipamento com uma justificativa para devolver as unidades à disponibilidade.',
    'O Estoque escolhe quais ativos e equipamentos técnicos do inventário integram o catálogo LAVA. Empréstimos não geram consumo nem custo para os projetos; os saldos descontam o que está em posse ou separado para manutenção.',
  ]],
  ['materiais', 'Lista de materiais do projeto', 'projetos', [
    'Abra Projetos e escolha o centro de custo. Na aba Previstos, inclua nome, categoria, origem nacional ou importada, quantidade, unidade, preço, frete e prioridade. O ID do material é permanente.',
    'Use Fechar lista prevista para enviar a revisão ao Gerente e depois ao Diretor. Durante a aprovação, os materiais ficam bloqueados. Uma recusa permite corrigir e enviar uma nova revisão.',
    'Depois da aprovação, a lista prevista fica protegida e a aba Não previstos é liberada. Selecione os materiais e use Solicitar compra. Materiais previstos dentro do aprovado seguem diretamente para cotação; excessos e não previstos passam por aprovação de necessidade.',
    'Acompanhe Pedidos, Revisões e Resumo no próprio projeto. O realizado reúne compras, reembolsos e consumo do estoque. Os filtros por subproduto e a exportação ajudam a preparar a visão do cliente.',
  ]],
  ['pedidos', 'Solicitações e aprovações', 'solicitar', [
    'Para uma compra avulsa, abra Nova solicitação, escolha um centro de custo e adicione os itens. Informe a quantidade, categoria, referência de preço, link e data desejada.',
    'Pedidos de área passam pelo Gestor antes da cotação. Não previstos e previstos acima do aprovado passam pelo Gerente e pelo Diretor. Cada item segue seu próprio caminho.',
    'Em Aprovações, confira os itens e escolha aprovar, recusar ou pedir alteração. Recusas e devoluções exigem motivo. Na aprovação comercial, a alteração pode voltar ao solicitante ou a Suprimentos.',
    'Em Minhas solicitações, acompanhe as decisões, corrija o que foi devolvido e reenvie. O histórico registra autor, data e justificativa.',
  ]],
  ['cotacoes', 'Cotação e compra', 'cotacoes', [
    'Suprimentos reúne propostas por item em Cotações: fornecedor, canal, valor unitário, frete, desconto, prazo, condições e anexos. A referência do solicitante pode servir como proposta inicial.',
    'Escolha a proposta e justifique a escolha. A cotação segue para o Gerente e depois o Diretor. A compra só é liberada após a aprovação comercial final.',
    'Em Comprar, registre fornecedor, data, valor, forma de pagamento e documentos. Informe se a empresa ou um funcionário paga. Uma compra paga pelo funcionário gera um reembolso vinculado.',
    'Acompanhe previsão, transporte e rastreio. Cancelamento, devolução de valores e nova cotação mantêm a ligação com o pedido original.',
    'Cancelar uma compra cancela junto o reembolso dela. Se o reembolso já tinha sido pago, o valor vira um estorno a receber, que o Financeiro acompanha em Reembolsos › Estornos a receber. Cancelar o pedido cancela as compras e os reembolsos de todos os itens. Antes de confirmar, a tela mostra tudo o que muda junto.',
    'Em Cotações › Em aprovação, cada item mostra quem precisa aprovar agora (Gerente, Gestor ou Diretor, com nome e e-mail) e há quantos dias está parado. O botão Reenviar pedido de aprovação avisa só quem está na etapa atual, uma vez a cada 24 horas.',
  ]],
  ['recebimento', 'Recebimento e inspeção', 'inspecoes', [
    'Em Acompanhamento, registre a quantidade que chegou e atribua o inspetor. São permitidas entregas parciais.',
    'Na inspeção, informe a quantidade aprovada. Defeitos ficam fora do estoque e exigem tratativa: troca, devolução ou nova cotação.',
    'Informe classificação, local e destino dos aprovados. Equipamentos técnicos sempre são controlados por unidade; ativos dependem da indicação de manutenção; consumíveis são agrupados por quantidade.',
    'Preencha uma série por unidade. Pode ficar em branco quando inexistente, com aviso registrado. Séries duplicadas são recusadas.',
  ]],
  ['inventario', 'Inventário, chegada avulsa e baixa', 'estoque', [
    'Em Estoque, filtre por produto, ID, série, classificação, local, destino e saldo. Itens com saldo zero continuam no histórico.',
    'Registrar chegada oferece dois caminhos: compra, com recebimento e inspeção; ou chegada avulsa para material antigo, doação ou sobra.',
    'Para dar baixa, informe quantidade, centro de custo e data. A quantidade não pode ultrapassar o saldo. Equipamentos controlados por unidade saem como unidade inteira.',
    'Consumível destinado a projeto com etiqueta obrigatória exige confirmar a etiquetagem. Uma baixa incorreta pode ser estornada com motivo, preservando o registro original.',
  ]],
  ['etiquetas', 'Etiquetas de projeto', 'etiquetas', [
    'Escolha o projeto ou informe o nome e uma quantidade de 1 a 100. A prévia calcula a grade e adapta a fonte.',
    'Use Imprimir etiquetas com papel A4, escala 100% e cabeçalhos e rodapés desativados. A etiqueta contém apenas o nome do projeto.',
  ]],
  ['financeiro', 'Pagamentos, reembolsos e vouchers', 'reembolsos', [
    'O Financeiro registra pagamentos de compras com comprovante, integral ou parcialmente. A exigência de nota fiscal depende das configurações; boleto exige o documento de cobrança.',
    'Gerentes e Diretores de projetos ativos, além do ADM, podem solicitar reembolso nos centros autorizados. Inclua cada despesa e seu comprovante no mesmo pedido por centro de custo.',
    'Quem pediu ou vai receber o reembolso não pode aprová-lo nem registrar seu pagamento. Um outro usuário do Financeiro decide e registra o comprovante.',
    'Vouchers somam saldo inicial e créditos mensais por vigência e descontam os custos. Novas vigências valem do mês atual em diante.',
  ]],
  ['administracao', 'Cadastros e administração', 'centros', [
    'Centros de custo reúnem projetos e áreas com seus aprovadores. Quem define Gerente, Gestor e Diretor é o ADM; o Financeiro pode propor a mudança, que só vale depois da aprovação do ADM. Fornecedores incluem seus canais de compra; locais organizam o estoque; categorias e unidades ficam em listas editáveis.',
    'O ADM administra acessos e configurações. Cadastros com histórico são desativados com motivo e podem ser reativados.',
    'Indicadores mostram custos e gargalos. A fila de e-mails permite acompanhar falhas e reenviar. A auditoria preserva as alterações e justificativas.',
    'No modo de teste, escolha a pessoa na faixa superior para conferir suas permissões. No servidor, a autenticação é feita pelo Authelia.',
  ]],
];

export const manual = {
  titulo: 'Como usar', menu: 'configuracoes', entidades: [],
  async montar(el) {
    el.innerHTML = h`${cabecalho('Como usar o sistema', 'Do material previsto à baixa para o projeto, acompanhe cada etapa sem trocar de planilha.')}
      <div class="filtros"><label>Buscar no manual<input type="search" data-busca placeholder="Ex.: baixa, reembolso ou aprovação"></label><button class="btn" data-imprimir>Imprimir manual</button></div>
      <div class="manual-indice">${GUIAS.map(([id, titulo]) => h`<a href="#manual-${id}" data-secao="${id}">${titulo}</a>`)}</div>
      <div class="manual">${GUIAS.map(([id, titulo, , textos]) => h`<section class="bloco" id="manual-${id}"><h2>${titulo}</h2><ol>${textos.map((t) => h`<li>${t}</li>`)}</ol></section>`)}</div><p data-vazio hidden>Nenhum tópico encontrado.</p>`.toString();
    el.querySelector('[data-busca]').addEventListener('input', (ev) => {
      let n = 0; el.querySelectorAll('.manual section').forEach((s) => { s.hidden = !normal(s.textContent).includes(normal(ev.target.value)); if (!s.hidden) n++; }); el.querySelector('[data-vazio]').hidden = n > 0;
    });
    el.querySelector('[data-imprimir]').addEventListener('click', () => window.print());
    el.querySelector('.manual-indice').addEventListener('click', (ev) => { const a = ev.target.closest('[data-secao]'); if (a) { ev.preventDefault(); const s = el.querySelector(`#manual-${a.dataset.secao}`); s.hidden = false; s.scrollIntoView({ block: 'start' }); } });
  },
};
