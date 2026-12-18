// Valida o registro de navegação e os renderizadores contra o servidor real
// em banco isolado. Não substitui a revisão visual em um navegador.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

process.env.AUTH_MODE = 'dev';
process.env.PGLITE_DIR = 'memory://';
process.env.DB_DRIVER = 'pglite';
process.env.ADMIN_EMAILS = 'rebecacarvalho.innomaker@gmail.com';
process.env.ROTINAS = 'off';
process.env.ANEXOS_DIR = './data/anexos-teste';

// Superfície mínima de saída: registra HTML e eventos sem simular layout.
class Saida {
  constructor() { this.innerHTML = ''; this.value = ''; this.style = { setProperty() {} }; this.filhos = new Map(); this.eventos = new Map(); }
  querySelector(s) { if (!this.filhos.has(s)) this.filhos.set(s, new Saida()); return this.filhos.get(s); }
  querySelectorAll() { return []; }
  addEventListener(nome, fn) { if (!this.eventos.has(nome)) this.eventos.set(nome, []); this.eventos.get(nome).push(fn); }
  setAttribute() {}
  get firstElementChild() { return this.querySelector(':first-child'); }
  texto() { return this.innerHTML + [...this.filhos.values()].map((x) => x.texto()).join(''); }
  contains() { return true; }
}
globalThis.document = { addEventListener() {}, title: '' };
const { PAGINAS } = await import('../public/js/paginas.js');
const { estado, limparCache, campoHtml, loginComVolta, destinoDaVolta } = await import('../public/js/ui.js');
const { linkItem } = await import('../public/js/qr.js');
const { gradeEtiquetas } = await import('../public/js/telas/estoque.js');
const { criarServidor } = await import('../src/server.js');
const { semear } = await import('../src/db/seed.js');
let server;
let base;
let email = 'rebecacarvalho.innomaker@gmail.com';
let ids;
const fetchOriginal = globalThis.fetch;

before(async () => {
  await semear();
  ({ server } = await criarServidor());
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  globalThis.fetch = (url, init = {}) => fetchOriginal(new URL(url, base), { ...init, headers: { ...init.headers, Cookie: `dev_email=${email}` } });
  const json = async (url) => (await fetch(url)).json();
  const area = (await json('/api/centros')).find((c) => c.tipo === 'AREA');
  const resposta = await fetch('/api/pedidos', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Request-Id': crypto.randomUUID() }, body: JSON.stringify({ centro_id: area.id, itens: [{ nome: 'Produto da interface', categoria: 'Elétrica', quantidade: 2, unidade: 'un', preco_estimado: 10, frete: 0, link_referencia: 'https://loja.exemplo/produto', descricao: 'Para teste', data_desejada: '2030-02-01', prioridade: 'MEDIA' }] }) });
  assert.equal(resposta.status, 201);
  const pedido = await resposta.json();
  ids = { projeto: (await json('/api/projetos'))[0].id, pedido: pedido.id, estoque: (await json('/api/estoque'))[0].id };
  const gravar = async (url, dados) => {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Request-Id': crypto.randomUUID() }, body: JSON.stringify(dados) });
    assert.ok(r.ok, await r.clone().text()); return r.json();
  };
  const entrada = await gravar('/api/estoque', { classificacao: 'ATI', nome: 'Equipamento LAVA da interface', categoria: 'Ferramentas', unidade: 'un', quantidade: 3, local_id: (await json('/api/locais')).find((l) => l.na_lava).id });
  const em = await gravar('/api/emprestimos-lava', { prazo_horas: 24, itens: [{ estoque_id: entrada.criados[0].id, quantidade: 2 }] });
  const detalhes = await json(`/api/emprestimos-lava/${em.id}`);
  // Manutenção: uma OM aberta para o drone do banco de teste (telas OM e Equipamento).
  const drone = (await json('/api/manutencao/equipamentos')).find((x) => x.nome === 'Drone de inspeção');
  const omTeste = await gravar('/api/manutencao/oms', { estoque_id: drone.id, tipo: 'CORRETIVA_PROGRAMADA', prioridade: 'MEDIA', identificacao: 'USO', situacao_informada: 'RESTRICAO', descricao: 'Teste de tela' });
  ids.om = omTeste.id; ids.equipamento = drone.id;
  await gravar(`/api/emprestimos-lava/${em.id}/devolucoes`, { versao: em.versao, itens: [{ item_id: detalhes.itens[0].id, quantidade: 1, condicao: 'DANIFICADO', quantidade_problema: 1, descricao: 'Teste de renderização da pendência' }] });
});
after(async () => { globalThis.fetch = fetchOriginal; await new Promise((r) => server.close(r)); });

test('campo de escolha mostra as opções com e sem grupo', () => {
  const simples = campoHtml({ nome: 'p', rotulo: 'Projeto', tipo: 'select', vazio: 'Nenhum', opcoes: [{ valor: 1, rotulo: 'A & B' }, { valor: 2, rotulo: 'C' }] }, 2).toString();
  assert.ok(simples.includes('<option value="1" >A &amp; B</option>'), simples);
  assert.ok(simples.includes('<option value="2" selected>C</option>'), simples);
  assert.ok(!simples.includes('&lt;option'), simples);
  const grupos = campoHtml({ nome: 'c', rotulo: 'Categoria', tipo: 'select', opcoes: [{ valor: 1, rotulo: 'X', grupo: 'G1' }, { valor: 2, rotulo: 'Y' }] }).toString();
  assert.ok(grupos.includes('<optgroup label="G1"><option value="1" >X</option></optgroup>'), grupos);
  assert.ok(grupos.includes('<option value="2" >Y</option>') && !grupos.includes('&lt;option'), grupos);
});

test('tabelas permitem ordenar todas as colunas de dados e preservam seleção e ações', async () => {
  const { tabela } = await import('../public/js/ui.js');
  const html = tabela({ selecionar: {}, linhas: [{ id: 1, nome: 'Teste' }], colunas: [
    { titulo: 'Nome', valor: (l) => l.nome }, { titulo: 'Situação', valor: () => 'Ativo' },
    { titulo: '', valor: () => 'Ações' },
  ] }).toString();
  assert.equal([...html.matchAll(/data-ordenar=/g)].length, 2);
  assert.ok(html.includes('data-sel-todos'));
  assert.ok(html.includes('aria-sort="none"'));
});

test('Folgas e férias tem filtros compactos sem o botão Painel do RH; ADM destaca o horário comum', async () => {
  estado.usuario = (await (await fetch('/api/me')).json()).usuario;
  const pedidos = new Saida();
  await PAGINAS['rh-pedidos'].montar(pedidos, new URLSearchParams());
  assert.ok(pedidos.texto().includes('rh-filtros-pedidos'));
  assert.ok(!pedidos.texto().includes('href="#/rh-painel"'));
  const adm = new Saida();
  await PAGINAS.configuracoes.montar(adm, new URLSearchParams());
  assert.ok(adm.texto().includes('Lembretes e rotinas'));
  assert.ok(adm.texto().includes('09:00'));
  assert.ok(adm.texto().includes('Alterar horário'));
});

test('todos os destinos do menu têm uma tela registrada', async () => {
  const app = await readFile(new URL('../public/js/app.js', import.meta.url), 'utf8');
  for (const [, rota] of app.matchAll(/rota: '([^']+)'/g)) assert.equal(typeof PAGINAS[rota]?.montar, 'function', rota);
});

test('Financeiro oficial reúne todas as telas em abas internas e mantém o acesso restrito', async () => {
  const app = await readFile(new URL('../public/js/app.js', import.meta.url), 'utf8');
  assert.equal([...app.matchAll(/rota: 'financeiro'/g)].length, 1);
  assert.doesNotMatch(app, /grupo: 'Fin\. teste/);
  const atalhos = new Set([...app.matchAll(/rota: '([^']+)'/g)].map((m) => m[1]));
  for (const rota of ['financeiro', 'pagamentos', 'reembolsos', 'fin-receber', 'fin-fluxo', 'fin-controle-gastos', 'fin-dre', 'fin-config']) {
    assert.ok(atalhos.has(rota), `Acesso lateral ausente: ${rota}`);
  }
  const { navegacaoFinanceiro } = await import('../public/js/financeiro-nav.js');
  const destinos = new Set();
  // Consolidadas em outras telas, ou telas sozinhas no menu (Acertos, HH dos projetos), não têm abas internas.
  const consolidadas = new Set(['fin-painel', 'fin-pagar', 'fin-aprovacoes', 'fin-baixas', 'fin-comprovantes', 'fin-acertos', 'fin-hh']);
  for (const rota of Object.keys(PAGINAS).filter((r) => r.startsWith('fin-'))) {
    assert.ok(atalhos.has(PAGINAS[rota].menu), `${rota}: atalho lateral inexistente`);
    const nav = navegacaoFinanceiro(rota).toString();
    if (consolidadas.has(rota)) assert.equal(nav, '');
    else assert.ok(nav.includes(`href="#/${rota}" aria-current="page"`), rota);
    assert.ok([...nav.matchAll(/<nav\b/g)].length <= 1, `${rota}: navegação repetida`);
    for (const [, destino] of nav.matchAll(/href="#\/([^"]+)"/g)) destinos.add(destino);
  }
  assert.deepEqual([...destinos].sort(), Object.keys(PAGINAS).filter((r) => r.startsWith('fin-') && !consolidadas.has(r)).sort());
  assert.equal(navegacaoFinanceiro('pagamentos'), '');
  assert.equal(navegacaoFinanceiro('reembolsos'), '');
  assert.equal(PAGINAS['fin-aprovacoes'].menu, 'aprovacoes');
  const nav = navegacaoFinanceiro('fin-conciliacao').toString();
  assert.equal(PAGINAS['fin-conciliacao'].menu, 'fin-fluxo');
  assert.equal(PAGINAS.reembolsos.menu, 'reembolsos');
  assert.ok(!nav.includes('href="#/fin-dre"'));
  // Telas pouco usadas ficam em "Outras telas" e viram aba só quando abertas.
  const ajustes = navegacaoFinanceiro('fin-config').toString();
  assert.ok(ajustes.includes('Mais opções') && !ajustes.includes('href="#/fin-razao"'));
  assert.ok(navegacaoFinanceiro('fin-razao').toString().includes('href="#/fin-razao" aria-current="page"'));
  // Clientes continua acessível pelo endereço, mas saiu do menu ADM.
  assert.ok(!ajustes.includes('Clientes e fornecedores'));
  assert.doesNotMatch(app, /rota: 'clientes', rotulo: 'Clientes'/);
  assert.match(app, /rota: 'calendario', rotulo: 'Calendário'/);
  assert.doesNotMatch(app, /rota: 'rh-calendario'/);
  // Endereços antigos do Financeiro teste levam às telas oficiais.
  assert.equal(PAGINAS['clientes-fornecedores-teste'].redireciona, 'clientes');
  assert.equal(PAGINAS['financeiro-teste'].redireciona, 'financeiro');
  const cfg = await readFile(new URL('../public/js/telas/fin-config.js', import.meta.url), 'utf8');
  assert.doesNotMatch(cfg, /\['usuarios', 'Usuários'\]|perfis-usuarios/);
  Object.assign(estado, { usuario: { adm: false, permissoes: ['financeiro'] } });
  assert.equal(PAGINAS['financeiro'].ver(), true);
  estado.usuario.permissoes = ['teste_financeiro'];
  assert.equal(PAGINAS['financeiro'].ver(), false);
});

test('todas as telas renderizam com os dados reais do servidor', async (t) => {
  const me = await (await fetch('/api/me')).json();
  const p = await (await fetch('/api/painel')).json();
  Object.assign(estado, { usuario: me.usuario, areas: me.areas, papeis: { ...p.papeis, aprova: true }, pendencias: p.pendencias });
  // Endereços antigos não têm tela: o roteador leva à tela única (conferido no teste das telas juntadas).
  for (const [rota, pagina] of Object.entries(PAGINAS).filter(([, p]) => !p.redireciona)) await t.test(rota, async () => {
    const el = new Saida();
    const id = ['projeto', 'projeto-equipe', 'projeto-disponibilidade'].includes(rota) ? ids.projeto : rota === 'pedido' ? ids.pedido : rota === 'estoque-item' ? ids.estoque : rota === 'om' ? ids.om : rota === 'equipamento' ? ids.equipamento : '';
    const parametros = new URLSearchParams(id ? { id: String(id) } : {});
    if (rota === 'etiquetas') { parametros.set('texto', 'LAVA'); parametros.set('qtd', '12'); }
    await pagina.montar(el, parametros);
    assert.ok(el.texto().length > 100, `${rota}: tela vazia`);
    assert.ok(!el.texto().includes('[object Object]'), `${rota}: objeto impresso no HTML`);
    if (['fin-painel', 'fin-transferencias', 'fin-extrato', 'fin-conciliacao', 'fin-regras', 'fin-comprovantes',
      'fin-fluxo', 'fin-projetos', 'fin-orcamento', 'fin-previsto', 'fin-dre', 'fin-aging', 'fin-resultado',
      'fin-controle-gastos', 'fin-despesas-fixas', 'fin-controle-projetos', 'fin-controle-receitas', 'fin-ativos'].includes(rota)) {
      assert.doesNotMatch(el.texto(), /role="alert"|Em construção/, `${rota}: relatório não carregou`);
    }
  });
});

test('Acertos lista o que falta; Ajustes não tem mais integrações nem a tabela de categorias', async () => {
  const el = new Saida();
  await PAGINAS['fin-acertos'].montar(el, new URLSearchParams());
  assert.match(el.texto(), /Pagamentos sem banco|Nada para acertar/);
  assert.doesNotMatch(el.texto(), /role="alert"|\[object Object\]/);
  const cfg = new Saida();
  // A aba antiga (aba=real) cai na aba Geral.
  await PAGINAS['fin-config'].montar(cfg, new URLSearchParams({ aba: 'real' }));
  assert.match(cfg.texto(), /Fechamento de período/);
  assert.doesNotMatch(cfg.texto(), /Integrações|Simulação|De qual conta sai o dinheiro|Linha da DRE de cada categoria|data-acao="zerar"/);
});

test('Categorias e recorrências não tem mais a aba Áreas e projetos (fica em Centros de custo)', async () => {
  for (const aba of ['', 'centros']) {
    const el = new Saida();
    await PAGINAS['fin-cadastros'].montar(el, new URLSearchParams(aba ? { aba } : {}));
    assert.doesNotMatch(el.texto(), />Áreas e projetos<|data-id="centros"|Padrão financeiro|Editar cadastro anterior/);
    assert.match(el.texto(), /Plano de contas/);
  }
});

test('clientes não repetem o cadastro de fornecedores nem a legenda financeira', async () => {
  const el = new Saida();
  await PAGINAS.clientes.montar(el, new URLSearchParams());
  assert.match(el.texto(), /Novo cliente/);
  assert.doesNotMatch(el.texto(), /Cadastros vinculados a Suprimentos mantêm a origem|fin-teste-selo|Novo fornecedor|Cobranças enviadas/);
  assert.match(el.texto(), /href="#\/fornecedores"/);
});

test('abas de pagamentos e reembolsos carregam as filas correspondentes', async () => {
  for (const rota of ['pagamentos', 'reembolsos']) {
    const el = new Saida();
    await PAGINAS[rota].montar(el, new URLSearchParams());
    const destino = rota === 'pagamentos' ? 'pagas' : 'a_pagar';
    const botao = { dataset: { id: destino } };
    const ev = { target: { closest: (s) => s.includes('aba') ? botao : null } };
    let corpo = el.querySelector('[data-tela-fin]');
    if (rota === 'pagamentos') corpo = corpo.querySelector('[data-conteudo-fin]');
    for (const fn of corpo.eventos.get('click') || []) await fn(ev);
    // O carregamento do manipulador retorna a promessa da consulta.
    assert.ok(corpo.querySelector('[data-abas]').innerHTML.includes(`data-id="${destino}" aria-selected="true"`));
  }
});

test('aprovações financeiras ficam na central, com um único cabeçalho e sem abas de navegação financeira', async () => {
  const el = new Saida();
  await PAGINAS.aprovacoes.montar(el, new URLSearchParams({ tipo: 'pagamentos' }));
  assert.match(el.texto(), /data-aprovacoes-pagamentos/);
  assert.equal([...el.texto().matchAll(/<h1\b/g)].length, 1);
  assert.doesNotMatch(el.texto(), /fin-navegacao/);
  const antigo = new Saida();
  await PAGINAS['fin-aprovacoes'].montar(antigo, new URLSearchParams());
  assert.match(antigo.texto(), /data-aprovacoes-pagamentos/);
});

test('todas as categorias da central oferecem Para aprovar e Já decidi, inclusive sem pendências', async () => {
  for (const tipo of ['compras','reembolsos','horas','rh','folha','calendario','pagamentos']) {
    for (const modo of ['pendentes','decididos']) {
      const el = new Saida();
      await PAGINAS.aprovacoes.montar(el, new URLSearchParams({tipo,modo}));
      const barra = el.querySelector('[data-modo]');
      assert.equal(barra.hidden,false,`${tipo}: barra visível`);
      assert.match(barra.innerHTML,/Para aprovar/);assert.match(barra.innerHTML,/Já decidi/);
      assert.ok(barra.innerHTML.includes(`data-id="${modo}" aria-pressed="true"`),`${tipo}: modo selecionado`);
      assert.match(el.querySelector('[data-abas]').innerHTML,/data-id="folha"/);
      assert.match(el.querySelector('[data-abas]').innerHTML,/data-id="calendario"/);
      if(modo==='decididos')assert.doesNotMatch(el.querySelector('[data-corpo]').innerHTML,/Carregando decisões/);
    }
  }
});

// 18/12/2026: os pedidos do Calendário que aguardam outra pessoa ficam em Aprovações › Calendário (antes, numa
// faixa no próprio Calendário), com Cancelar para quem pediu.
test('Aprovações › Calendário mostra o pedido que aguarda outra pessoa, com Cancelar', async () => {
  const tipo = (await (await fetch('/api/rh/tipos-evento')).json()).find((t) => t.ativo && !t.feriado && ['DIA', 'FLEXIVEL'].includes(t.modo));
  const r = await fetch('/api/calendario/mudancas', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Request-Id': crypto.randomUUID() },
    body: JSON.stringify({ entidade: 'EVENTO', acao: 'CRIAR', dados: { titulo: 'Festa da interface', tipo_id: tipo.id, data: '2031-05-20' } }) });
  assert.equal(r.status, 201, await r.clone().text());
  const el = new Saida();
  await PAGINAS.aprovacoes.montar(el, new URLSearchParams({ tipo: 'calendario' }));
  assert.match(el.texto(), /Aguardando aprovação de outra pessoa/);
  assert.match(el.texto(), /Novo evento: Festa da interface \(20\/05\/2031\)/);
  assert.match(el.texto(), /data-cal="cancelar"/);
});

test('contas avulsas e arquivos abrem dentro das páginas canônicas', async () => {
  const avulsas = new Saida();
  await PAGINAS.pagamentos.montar(avulsas, new URLSearchParams({ origem: 'avulsas' }));
  assert.match(avulsas.texto(), /Contas avulsas e recorrentes/);
  assert.doesNotMatch(avulsas.texto(), /Títulos a pagar|href="#\/fin-aprovacoes"|Mais opções/);
  const arquivos = new Saida();
  await PAGINAS['fin-bancos'].montar(arquivos, new URLSearchParams({ visao: 'arquivos' }));
  assert.match(arquivos.texto(), /data-visao-fin/);
  assert.match(arquivos.texto(), /Comprovantes de pagamentos e recebimentos/);
});

test('a central não oferece a fila financeira para quem não tem acesso ao Financeiro', async () => {
  const anterior = estado.usuario;
  try {
    estado.usuario = { ...anterior, adm: false, permissoes: ['solicitacao', 'minhas'] };
    const el = new Saida();
    await PAGINAS.aprovacoes.montar(el, new URLSearchParams({ tipo: 'pagamentos' }));
    assert.doesNotMatch(el.texto(), /data-aprovacoes-pagamentos|data-id="pagamentos"/);
    assert.equal(PAGINAS['fin-aprovacoes'].ver(), false);
  } finally { estado.usuario = anterior; }
});

test('visões do cliente e subprodutos renderizam os materiais do projeto', async () => {
  for (const aba of ['cliente', 'subprodutos']) {
    const el = new Saida();
    await PAGINAS.projeto.montar(el, new URLSearchParams({ id: ids.projeto, aba }));
    assert.ok(el.querySelector('[data-corpo]').innerHTML.includes('<table>'));
  }
});

test('dashboard de Serviços mostra o voucher no cartão e no projeto que tem voucher', async () => {
  const lista = new Saida();
  await PAGINAS.dashboard.montar(lista, new URLSearchParams());
  assert.ok(lista.texto().includes('Saldo do voucher'));
  const lava = (await (await fetch('/api/dashboard/projetos')).json()).find((p) => p.voucher);
  // Teto de gastos estourado aparece no dashboard e na aba Geral.
  const rt = await fetch(`/api/projetos/${lava.id}/teto`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Request-Id': crypto.randomUUID() }, body: JSON.stringify({ valor: 0.01, motivo: 'Teste de tela' }) });
  assert.equal(rt.status, 200, await rt.clone().text());
  const cartoes = new Saida();
  await PAGINAS.dashboard.montar(cartoes, new URLSearchParams());
  if (Number(lava.realizado) > 0.01) assert.ok(cartoes.texto().includes('Passou do teto'));
  const el = new Saida();
  await PAGINAS.dashboard.montar(el, new URLSearchParams({ id: String(lava.id) }));
  const t = el.texto();
  for (const trecho of ['<h2>Voucher</h2>', 'Disponível até hoje', 'Gasto acumulado', 'Curva S']) assert.ok(t.includes(trecho), trecho);
  assert.ok(!t.includes('[object Object]') && !t.includes('NaN') && !t.includes('undefined'));
  assert.ok(t.includes('Teto de gastos'));
  if (Number(lava.realizado) > 0.01) assert.ok(t.includes('passaram do teto'));
  const geral = new Saida();
  await PAGINAS.projeto.montar(geral, new URLSearchParams({ id: String(lava.id), aba: 'geral' }));
  await new Promise((r) => setTimeout(r, 300)); // o resumo chega depois
  assert.ok(!geral.texto().includes('NaN') && !geral.texto().includes('[object Object]'));
  // Projeto com voucher: sem lista de materiais; "Solicitar compra" abre a Nova solicitação com o projeto.
  assert.ok(!geral.texto().includes('Incluir material') && !geral.texto().includes('Importar planilha'));
  assert.ok(!geral.texto().includes('Fechar lista prevista'));
  assert.ok(geral.texto().includes(`#/solicitar?centro=${lava.id}`));
  assert.ok(geral.texto().includes('não tem lista de materiais'));
  await fetch(`/api/projetos/${lava.id}/teto`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Request-Id': crypto.randomUUID() }, body: JSON.stringify({ valor: '', motivo: 'Fim do teste' }) });
});

test('Centros de custo do Financeiro: gasto, voucher e teto de cada projeto, com link para o dashboard', async () => {
  const el = new Saida();
  await PAGINAS['centros-gastos'].montar(el, new URLSearchParams());
  const t = el.texto();
  for (const trecho of ['Gastos, vouchers e tetos', 'Com voucher', 'Teto de gastos', 'saldo ', '&de=centros']) assert.ok(t.includes(trecho), trecho);
  assert.ok(!t.includes('NaN') && !t.includes('[object Object]') && !t.includes('undefined'));
  // O dashboard aberto daqui volta para os centros de custo.
  const nitee = (await (await fetch('/api/dashboard/projetos')).json()).find((p) => p.voucher);
  const d = new Saida();
  await PAGINAS.dashboard.montar(d, new URLSearchParams({ id: String(nitee.id), de: 'centros' }));
  assert.ok(d.texto().includes('#/centros-gastos'));
  // O cadastro é do ADM (ADM › Centros de custo): mostra se o centro recebe compras (decisão de 09/12/2026).
  const cad = new Saida();
  await PAGINAS.centros.montar(cad, new URLSearchParams());
  assert.ok(cad.texto().includes('Recebe') && !cad.texto().includes('undefined'));
});

test('inventário preserva modelo, responsável e manual ao criar e editar', async () => {
  const locais = await (await fetch('/api/locais')).json();
  const enviar = async (url, method, dados) => {
    const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json', 'X-Request-Id': crypto.randomUUID() }, body: JSON.stringify(dados) });
    assert.ok(r.ok, await r.clone().text()); return r.json();
  };
  const resultado = await enviar('/api/estoque', 'POST', { classificacao: 'TEC', nome: 'Sensor de teste', categoria: 'Elétrica', unidade: 'un', quantidade: 2, local_id: locais[0].id, referencia: 'Modelo X2', responsavel: 'Equipe de recebimento', manual: 'https://example.com/manual.pdf', series: ['UI-SERIE-01', 'UI-SERIE-02'] });
  assert.equal(resultado.criados.length, 2);
  for (const item of resultado.criados) {
    assert.equal(item.referencia, 'Modelo X2'); assert.equal(item.responsavel, 'Equipe de recebimento'); assert.equal(item.manual, 'https://example.com/manual.pdf');
  }
  const item = resultado.criados[0];
  const editado = await enviar(`/api/estoque/${item.id}`, 'PUT', { local_id: item.local_id, versao: item.versao, referencia: 'Modelo X3', motivo: 'Correção da referência' });
  assert.equal(editado.referencia, 'Modelo X3'); assert.equal(editado.manual, item.manual); assert.equal(editado.responsavel, item.responsavel);
  const csv = await (await fetch('/api/exportar/estoque')).text();
  assert.ok(csv.includes('Modelo / referência')); assert.ok(csv.includes('Modelo X3'));
});

test('exportação de materiais aplica o filtro de subproduto e a visão do cliente', async () => {
  const projeto = (await (await fetch('/api/projetos')).json()).find((p) => !p.fechamento_estado);
  const r = await fetch(`/api/projetos/${projeto.id}/materiais`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Request-Id': crypto.randomUUID() }, body: JSON.stringify({ lista: 'PREVISTA', importacao: 'NAC', categoria: 'Elétrica', nome: 'Material para relatório', quantidade: 2, unidade: 'un', preco: 10, subproduto: 'Módulo de teste', observacoes: 'Observação interna' }) });
  assert.equal(r.status, 201);
  const csv = await (await fetch(`/api/exportar/materiais?centro_id=${projeto.id}&subproduto=${encodeURIComponent('Módulo de teste')}&visao=cliente`)).text();
  assert.ok(csv.includes('Material para relatório')); assert.ok(!csv.includes('Observação interna'));
  assert.ok(!/^﻿?ID;/.test(csv), 'a visão do cliente não leva o ID do material');
  const vazio = await (await fetch(`/api/exportar/materiais?centro_id=${projeto.id}&subproduto=inexistente`)).text();
  assert.ok(!vazio.includes('Material para relatório'));
});

test('abas LAVA exibem empréstimos e pendências de manutenção com dados reais', async () => {
  for (const aba of ['catalogo', 'meus', 'todos', 'manutencoes']) {
    const el = new Saida();
    await PAGINAS['emprestimos-lava'].montar(el, new URLSearchParams({ aba }));
    assert.ok(el.querySelector('[data-corpo]').innerHTML.includes('Equipamento LAVA da interface'), aba);
    assert.ok(!el.texto().includes('[object Object]'), aba);
  }
});

test('perfis de solicitante não liberam financeiro, etiquetas ou administração (o Inventário abre só para consultar)', async () => {
  email = 'solicitante.teste@innomaker.test'; limparCache();
  const me = await (await fetch('/api/me')).json();
  estado.usuario = me.usuario;
  for (const rota of ['pagamentos', 'centros-gastos', 'etiquetas', 'planilha-horarios']) assert.equal(Boolean(PAGINAS[rota].ver()), false, rota);
  assert.equal(PAGINAS.estoque.ver, undefined);
  for (const rota of ['acessos', 'configuracoes', 'auditoria', 'indicadores', 'emails']) assert.equal(PAGINAS[rota].adm, true, rota);
});

test('telas juntadas: os endereços antigos levam à tela única e as únicas abrem para todos', async () => {
  // Calendário está somente em Minhas; seus endereços antigos apontam para a tela única.
  const leva = { 'rh-calendario':'calendario', 'minhas-inspecoes': 'tarefas', 'inspecoes-geral': 'inspecoes', 'calendario-geral': 'calendario', 'manutencao-calendario': 'calendario', feriados:'calendario', vouchers: 'centros-gastos', 'financeiro-teste': 'financeiro' };
  for (const [antigo, novo] of Object.entries(leva)) {
    assert.equal(PAGINAS[antigo].redireciona, novo, antigo);
    assert.equal(typeof PAGINAS[novo].montar, 'function', novo);
  }
  // As telas únicas não são mais só do ADM; a de Inspeções fica sob o menu Tarefas.
  for (const rota of ['inspecoes', 'tarefas','calendario']) assert.ok(!PAGINAS[rota].adm && !PAGINAS[rota].ver, rota);
  assert.equal(PAGINAS.inspecoes.menu, 'tarefas');
  // O cadastro de centros de custo é do ADM (ADM › Centros de custo); o Financeiro fica com gastos, vouchers e tetos.
  assert.equal(PAGINAS.centros.menu, undefined);
  // O menu tem um item só por assunto.
  const app = await readFile(new URL('../public/js/app.js', import.meta.url), 'utf8');
  for (const rota of ['tarefas', 'calendario','centros', 'centros-gastos', 'disponibilidade']) assert.equal([...app.matchAll(new RegExp(`rota: '${rota}'`, 'g'))].length, 1, rota);
  for (const antigo of ['rh-calendario','inspecoes', 'minhas-inspecoes', 'calendario-geral', 'inspecoes-geral', 'manutencao-calendario', 'vouchers']) assert.doesNotMatch(app, new RegExp(`rota: '${antigo}'`), antigo);
  // O manual não mostra "Abrir a tela" para o que a pessoa não abre.
  const { abre } = await import('../public/js/ui.js');
  estado.podeAbrir = (rota) => rota !== 'acompanhamento';
  try {
    assert.equal(abre('acompanhamento?x=1'), false);
    const el = new Saida();
    await PAGINAS.manual.montar(el, new URLSearchParams());
    assert.ok(!el.texto().includes('href="#/acompanhamento"') && el.texto().includes('href="#/calendario"'));
  } finally { delete estado.podeAbrir; }
});

test('Suprimentos vê Etiquetas, Excel e Registrar chegada no Inventário', async () => {
  email = 'suprimentos.teste@innomaker.test'; limparCache();
  estado.usuario = (await (await fetch('/api/me')).json()).usuario;
  assert.equal(Boolean(PAGINAS.etiquetas.ver()), true);
  const el = new Saida();
  await PAGINAS.estoque.montar(el, new URLSearchParams());
  for (const t of ['href="#/etiquetas"', '/api/exportar/estoque', 'data-acao="chegada"', 'Valor dos itens encontrados', 'Valor total', 'data-sel-todos']) assert.ok(el.texto().includes(t), t);
  const item = new Saida();
  await PAGINAS['estoque-item'].montar(item, new URLSearchParams({ id: ids.estoque }));
  for (const t of ['data-acao="editar"', 'data-acao="transferir"', 'data-acao="historico"', 'Valor total do item']) assert.ok(item.texto().includes(t), t);
});

test('Inventário para todos: quem não é do Estoque nem de Suprimentos só consulta, sem valores', async () => {
  email = 'solicitante.teste@innomaker.test'; limparCache();
  estado.usuario = (await (await fetch('/api/me')).json()).usuario;
  try {
    // Um item só no menu, sem restrição, fora do grupo Suprimentos.
    const app = await readFile(new URL('../public/js/app.js', import.meta.url), 'utf8');
    const linhas = app.split('\n').filter((l) => l.includes("rota: 'estoque'"));
    assert.equal(linhas.length, 1);
    assert.doesNotMatch(linhas[0], /ver:/);
    assert.ok(!PAGINAS.estoque.ver && !PAGINAS.estoque.adm);
    const el = new Saida();
    await PAGINAS.estoque.montar(el, new URLSearchParams());
    const lista = el.texto();
    assert.ok(lista.includes('Aqui você só consulta') && lista.includes('/api/exportar/estoque') && lista.includes('data-acao="vermais"'));
    for (const t of ['href="#/etiquetas"', 'data-acao="chegada"', 'data-acao="etiquetasQr"', 'data-sel-todos', 'Valor', 'R$', 'data-acao="baixa"']) assert.ok(!lista.includes(t), t);
    const item = new Saida();
    await PAGINAS['estoque-item'].montar(item, new URLSearchParams({ id: ids.estoque }));
    const ficha = item.texto();
    assert.ok(ficha.includes('Movimentações') && ficha.includes('Dados do item'));
    for (const t of ['data-acao="editar"', 'data-acao="transferir"', 'data-acao="baixa"', 'data-acao="historico"', 'data-acao="etiqueta"', 'data-acao="estorno"', 'Valor', 'R$', 'Adicionar foto', 'Pedir reposição']) assert.ok(!ficha.includes(t), t);
  } finally {
    email = 'rebecacarvalho.innomaker@gmail.com'; limparCache();
    estado.usuario = (await (await fetch('/api/me')).json()).usuario;
  }
});

test('etiquetas de 1 a 100 cabem na grade e mantêm fonte positiva', () => {
  for (let n = 1; n <= 100; n++) {
    const g = gradeEtiquetas(n, 'Adaptações da SABESP');
    assert.ok(g.colunas * g.linhas >= n);
    assert.ok(g.fonte > 0 && g.fonte <= 38);
  }
});

// QR das etiquetas (09/12/2026): o QR não abria a ficha. Desde 08/12 o roteador fechava a ficha do item
// para quem não é do Inventário ("Sem acesso"), e o login sempre voltava para o Início, perdendo o item.
test('QR do item: o login volta para a ficha lida no celular', () => {
  const login = 'https://auth.innomaker.com.br/?rd=' + encodeURIComponent('https://compras.innomaker.com.br/');
  const ida = new URL(loginComVolta(login, '#/estoque-item?id=42'));
  const rd = new URL(ida.searchParams.get('rd'));
  assert.equal(rd.origin, 'https://compras.innomaker.com.br');
  assert.equal(rd.searchParams.get('volta'), '/estoque-item?id=42');
  assert.equal(destinoDaVolta(rd.search), '/estoque-item?id=42');
  // Sem tela aberta, o login fica como era.
  for (const vazio of ['', '#', '#/']) assert.equal(loginComVolta(login, vazio), login);
  // Na volta, só telas do sistema.
  for (const ruim of ['?volta=//site.com', '?volta=https://site.com', '?volta=/%5Csite.com', '?volta=javascript:x', '?volta=']) assert.equal(destinoDaVolta(ruim), null, ruim);
  assert.equal(destinoDaVolta('?volta=%2Fequipamento%3Fid%3D7'), '/equipamento?id=7');
});

test('QR do item: leva o endereço oficial do sistema e a ficha abre para todos', async () => {
  const me = await (await fetch('/api/me')).json();
  assert.match(me.urlBase, /^https?:\/\//);
  estado.urlBase = 'https://compras.innomaker.com.br';
  try { assert.equal(linkItem(5), 'https://compras.innomaker.com.br/#/estoque-item?id=5'); } finally { delete estado.urlBase; }
  // As telas que o QR abre não ficam presas a um item restrito do menu.
  const app = await readFile(new URL('../public/js/app.js', import.meta.url), 'utf8');
  for (const rota of ['estoque-item', 'equipamento']) {
    const p = PAGINAS[rota];
    assert.ok(!p.ver && !p.adm, rota);
    const linha = app.split('\n').find((l) => l.includes(`rota: '${p.menu || rota}'`));
    assert.ok(linha && !/ver:/.test(linha), `${rota}: item do menu ${p.menu} não pode ter restrição`);
  }
  // Quem só consulta, lendo o QR de um equipamento, tem Solicitar manutenção no alto e nada que altere.
  email = 'solicitante.teste@innomaker.test'; limparCache();
  estado.usuario = (await (await fetch('/api/me')).json()).usuario;
  try {
    const el = new Saida();
    await PAGINAS['estoque-item'].montar(el, new URLSearchParams({ id: ids.equipamento }));
    const t = el.texto();
    const botao = t.indexOf('data-acao="manutencao"');
    const bloco = t.indexOf('Manutenção</h2>');
    assert.ok(botao >= 0 && (bloco < 0 || botao < bloco), 'Solicitar manutenção no alto');
    assert.equal([...t.matchAll(/data-acao="manutencao"/g)].length, 1, 'um botão só');
    assert.ok(t.includes('href="#/equipamento?id='));
    for (const x of ['data-acao="editar"', 'data-acao="baixa"', 'data-acao="historico"', 'R$']) assert.ok(!t.includes(x), x);
  } finally {
    email = 'rebecacarvalho.innomaker@gmail.com'; limparCache();
    estado.usuario = (await (await fetch('/api/me')).json()).usuario;
  }
});

test('Cronograma: aviso das ausências, dias riscados no Gantt e selo da conferência', async () => {
  const { obterBanco } = await import('../src/db/index.js');
  const db = await obterBanco();
  const gravar = async (url, dados) => {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Request-Id': crypto.randomUUID() }, body: JSON.stringify(dados) });
    assert.ok(r.ok, await r.clone().text()); return r.json();
  };
  limparCache();
  estado.usuario = (await (await fetch('/api/me')).json()).usuario;
  const lava = (await (await fetch('/api/eng/projetos')).json()).find((p) => p.nome === 'LAVA');
  const funcId = (await db.query(`select id from usuarios where email = 'solicitante.teste@innomaker.test'`)).rows[0].id;
  const nova = await gravar(`/api/eng/projetos/${lava.id}/tarefas`, { nome: 'Tarefa da interface', duracao: 4, responsavel_id: funcId });
  const tarefa = (await (await fetch(`/api/eng/projetos/${lava.id}`)).json()).tarefas.find((x) => x.id === nova.id);
  // Férias aprovadas no RH que cruzam a tarefa, e a tarefa devolvida na conferência.
  await db.query('insert into rh_funcionarios (usuario_id) values ($1) on conflict do nothing', [funcId]);
  await db.query(`insert into rh_pedidos (usuario_id, tipo, inicio, fim, estado) values ($1, 'FERIAS', $2::date, $2::date + 1, 'APROVADO')`, [funcId, tarefa.inicio]);
  await db.query(`update eng_tarefas set situacao = 'FAZENDO', conferencia = 'DEVOLVIDA' where id = $1`, [nova.id]);
  limparCache();
  for (const vista of ['gantt', 'quadro', 'lista']) {
    const el = new Saida();
    await PAGINAS.cronograma.montar(el, new URLSearchParams({ id: String(lava.id), vista }));
    const t = el.texto();
    assert.match(t, /Ausências da equipe neste projeto/, vista);
    assert.match(t, /data-acao="ausencias"[^>]*>Decidir as datas/, vista);
    assert.match(t, /Esperando decisão/, vista);
    assert.doesNotMatch(t, /\[object Object\]/, vista);
    if (vista === 'gantt') {
      assert.match(t, /class="g-ausencia"[^>]*title="[^"]*férias \(esperando decisão\)"/);
      assert.match(t, /lg-ausencia/);
    } else {
      assert.match(t, /<span class="selo vermelho">Devolvida<\/span>/, vista);
    }
  }
});

test('Banco de Horas mantém saldo atual, tabela expansível e navegação, sem histórico antigo', async () => {
  limparCache();
  estado.usuario=(await (await fetch('/api/me')).json()).usuario;
  const el=new Saida();
  await PAGINAS['banco-horas'].montar(el,new URLSearchParams());
  assert.match(el.innerHTML,/data-pessoa-banco/);
  assert.match(el.innerHTML,/data-id="semanal" aria-pressed="true"/);
  assert.equal((el.innerHTML.match(/<h1>/g)||[]).length,1);
  assert.match(el.innerHTML,/bank-days/);assert.match(el.innerHTML,/bank-period-nav/);assert.match(el.innerHTML,/data-busca-banco/);
  assert.doesNotMatch(el.innerHTML,/data-creditos-legados|Crédito inicial:|Apuração desde|Saldo calculado automaticamente/);
  const topo=el.innerHTML.slice(0,el.innerHTML.indexOf('<section class="panel bank-panel"'));
  for(const acao of ['csvBanco','ajuste','sincronizarBanco']) assert.match(topo,new RegExp(`data-acao="${acao}"`));
  for(const acao of ['csvBanco','ajuste','sincronizarBanco']) assert.equal((el.innerHTML.match(new RegExp(`data-acao="${acao}"`,'g'))||[]).length,1);
  assert.doesNotMatch(el.innerHTML,/Novo registro de ponto|Batidas do PontoFácil, atualizadas|As inclusões e correções de batidas são enviadas/);
  assert.match(el.innerHTML,/Saldo atual/);
});

test('Pedidos de ajuste do ponto ficam em Solicitações › Ajustes de ponto, não no Banco de Horas', async () => {
  limparCache();
  estado.usuario=(await (await fetch('/api/me')).json()).usuario;
  const banco=new Saida();
  await PAGINAS['banco-horas'].montar(banco,new URLSearchParams());
  assert.doesNotMatch(banco.innerHTML,/Pedidos de ajuste do ponto|Conferência do ponto/);
  const el=new Saida();
  await PAGINAS.minhas.montar(el,new URLSearchParams('tipo=ponto'));
  assert.match(el.querySelector('[data-tipo]').innerHTML,/data-id="ponto"[^>]*aria-selected="true"|aria-selected="true"[^>]*data-id="ponto"|data-id="ponto"[^>]*aria-pressed="true"/);
  assert.equal(el.querySelector('[data-ponto]').hidden,false);
  assert.match(el.querySelector('[data-ponto]').innerHTML,/Ajustes de ponto/);
  assert.match(el.querySelector('[data-ponto]').innerHTML,/Nenhum pedido de ajuste/);
});

test('Plano de estudo exibe os campos e seleções iniciais do modelo',async()=>{
  const {corpoPlanoEstudo}=await import('../public/js/telas/plano-estudo-dialogo.js');
  const html=corpoPlanoEstudo().toString();
  for(const nome of ['pdf','horas','inicio','almoco','dias','limpar','aulas'])assert.match(html,new RegExp(`name="${nome}"`));
  assert.match(html,/Até 12 MB/);assert.match(html,/value="20"/);assert.match(html,/value="08:00" selected/);
  assert.equal((html.match(/name="dias" value="\d" checked/g)||[]).length,5);
  assert.match(html,/name="limpar" checked/);assert.match(html,/prioridade sobre o PDF/);
});

test('Anexar NF libera a próxima ação no Acompanhamento, inclusive com boleto pendente e serviço',async()=>{
  email='rebecacarvalho.innomaker@gmail.com';limparCache();
  estado.usuario=(await (await fetch('/api/me')).json()).usuario;
  const db=await (await import('../src/db/index.js')).obterBanco();
  const centro=(await db.query("select id from centros_custo where tipo='AREA' limit 1")).rows[0].id;
  const ped=(await db.query("insert into pedidos(codigo,centro_id,origem,solicitante_id) values('PED-NF-INTERFACE',$1,'AREA',$2) returning id",[centro,estado.usuario.id])).rows[0].id;
  const compras=[];
  for(const [idx,tipo] of ['material','boleto','servico','semNota'].entries()){
    const item=(await db.query("insert into pedido_itens(pedido_id,seq,centro_id,tipo,categoria,nome,unidade,quantidade,estado) values($1,$2,$3,'AREA',$4,$5,$6,1,'APROVADO') returning id",[ped,idx+1,centro,tipo==='servico'?'Serviços':'Consumíveis',`Teste NF ${tipo}`,tipo==='servico'?'Serviço':'un'])).rows[0].id;
    const co=(await db.query("insert into compras(item_id,quem_paga,quantidade,valor_total,forma_pagamento,data_compra,criado_por) values($1,'EMPRESA',1,10,'PIX',current_date,$2) returning id",[item,estado.usuario.id])).rows[0].id;
    compras.push([tipo,co]);
  }
  const gravar=async(url,dados)=>{const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','X-Request-Id':crypto.randomUUID()},body:JSON.stringify(dados)});assert.ok(r.ok,await r.clone().text());return r.json();};
  const el=new Saida();const tela=await PAGINAS.acompanhamento.montar(el,new URLSearchParams());
  assert.match(el.querySelector('[data-corpo]').innerHTML,/data-acao="categoriaItem"[^>]*>Corrigir categoria \(ADM\)/);
  const principal=tipo=>el.querySelector('[data-corpo]').innerHTML.split('<tr').find(r=>r.includes(`Teste NF ${tipo}`)).split('<details class="mais">')[0];
  for(const [tipo,co] of compras){
    assert.match(principal(tipo),/data-acao="documento"/);
    if(tipo==='semNota')continue;
    if(tipo==='boleto')await gravar('/api/compras/solicitar-documentos',{compra_ids:[co],tipos:['NFE','BOLETO']});
    const doc=await gravar('/api/documentos',{tipo:'NFE',nome:`nf-${tipo}.pdf`,conteudo:Buffer.from('%PDF-1.7\nnota de teste').toString('base64')});
    await gravar(`/api/compras/${co}/documentos`,{anexos:[doc.id]});await tela.recarregar();
    assert.doesNotMatch(principal(tipo),/data-acao="documento"/,'a NF anexada não é solicitada novamente');
    assert.match(principal(tipo),new RegExp(`data-acao="${tipo==='servico'?'verServico':'chegada'}"`));
  }
  const lista=await (await fetch('/api/compras')).json();
  assert.ok(lista.find(c=>c.id===compras.find(([t])=>t==='boleto')[1]).docs_pedidos.tipos.includes('BOLETO'));
  const linhaBoleto=el.querySelector('[data-corpo]').innerHTML.split('<tr').find(r=>r.includes('Teste NF boleto'));
  assert.match(linhaBoleto,/Financeiro pediu boleto/);assert.doesNotMatch(linhaBoleto,/Financeiro pediu nota fiscal/);assert.match(linhaBoleto,/>Anexar boleto</);
  assert.ok(lista.filter(c=>compras.some(([,id])=>id===c.id)).every(c=>c.situacao==='COMPRADO'),'anexar a nota não declara uma entrega ainda não registrada');
  const materialId=compras.find(([t])=>t==='material')[1],inspetor=(await db.query("select id from usuarios where email='estoque.teste@innomaker.test'")).rows[0].id;
  await gravar(`/api/compras/${materialId}/recebimentos`,{quantidade:1,data:'2026-12-14',precisa_inspecao:true,inspetor_id:inspetor});await tela.recarregar();
  assert.match(principal('material'),/data-acao="verInspecao"/);
});

test('Folga mostra somente trabalho, sem almoço/aula, com rótulos de início como 09:00',async()=>{
  const {ofertaAusenciaNaData}=await import('../src/lib/rh-banco.js');
  const {diaSolicitacaoRh}=await import('../public/js/telas/solicitacao-rh-dialogo.js');
  const data='2026-12-14',oferta=ofertaAusenciaNaData({dias_semana:[1],entrada:'08:00',intervalo_inicio:'12:00',intervalo_fim:'13:00',saida:'17:00'},data);
  assert.equal(oferta.previsto_minutos,480);assert.equal(oferta.blocos.length,16);
  const html=diaSolicitacaoRh(data,{oferta,blocos:new Set(['09:00'])}).toString();
  assert.match(html,/segunda-feira/);assert.match(html,/>09:00<\/button>/);assert.match(html,/>13:00<\/button>/);
  assert.doesNotMatch(html,/>12:00<\/button>|>12:30<\/button>|09:00[–-]09:30|Carga prevista neste dia|Selecione os horários da ausência/);
  const grade=ofertaAusenciaNaData({blocos:{'1-09:00':'T','1-09:30':'A','1-10:00':'E','1-10:30':'T'}},data);assert.deepEqual(grade.blocos,['09:00','10:30']);
  const semFaixas=diaSolicitacaoRh(data,{oferta:ofertaAusenciaNaData({minutos_dia:{1:480}},data),blocos:new Set()}).toString();
  assert.match(semFaixas,/RH precisa cadastrar os horários/);assert.doesNotMatch(semFaixas,/data-pedido-acao="bloco"/);
});
