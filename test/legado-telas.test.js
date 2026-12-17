// Dados da planilha antiga (datas, quantidades e comprovantes vazios) não podem derrubar nenhuma
// tela nem rota. Carrega um pacote legado, roda a migração que traz os itens para a lista e abre
// todas as telas, todas as abas do projeto e o dashboard, como ADM e como Financeiro.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

process.env.AUTH_MODE = 'dev';
process.env.PGLITE_DIR = 'memory://';
process.env.DB_DRIVER = 'pglite';
process.env.ROTINAS = 'off';
process.env.ADMIN_EMAILS = 'adm@teste.invalid';

class Saida {
  constructor() { this.innerHTML = ''; this.value = ''; this.style = { setProperty() {} }; this.filhos = new Map(); this.eventos = new Map(); }
  querySelector(s) { if (!this.filhos.has(s)) this.filhos.set(s, new Saida()); return this.filhos.get(s); }
  querySelectorAll() { return []; }
  addEventListener(n, fn) { if (!this.eventos.has(n)) this.eventos.set(n, []); this.eventos.get(n).push(fn); }
  setAttribute() {}
  get firstElementChild() { return this.querySelector(':first-child'); }
  texto() { return this.innerHTML + [...this.filhos.values()].map((x) => x.texto()).join(''); }
  contains() { return false; }
}
globalThis.document = { addEventListener() {}, title: '', activeElement: null };

const { obterBanco } = await import('../src/db/index.js');
const { migrar } = await import('../src/db/migrate.js');
const { importarSC } = await import('../src/db/importar-sc.js');
const { criarServidor } = await import('../src/server.js');
const { PAGINAS } = await import('../public/js/paginas.js');
const { estado, limparCache } = await import('../public/js/ui.js');

const pacote = () => ({
  versao: 1, sha256: 'c'.repeat(64), arquivo: 'legado.xlsx',
  centros: [{ tipo: 'PROJETO', numero: '004', codigo: 'PRJ-004', nome: 'LAVA', aliases: ['LAVA'] }],
  identidades: [{ id: 'ADM', nome: 'ADM', email: 'adm@teste.invalid' }, { id: 'FIN', nome: 'Financeiro', email: 'fin@teste.invalid' }, { id: 'SOL', nome: 'Solicitante', email: 'sol@teste.invalid' }],
  colecoes: {
    projects: [{ id: 'P1', name: 'LAVA', destino: 'LAVA', managerId: 'ADM', directorId: 'FIN' }],
    suppliers: [{ id: 'F1', name: 'Fornecedor de teste', active: true, channels: [] }],
    orders: [{ id: 'O1', projectId: 'P1', requesterId: 'SOL', requester: 'Solicitante', email: 'sol@teste.invalid', created: '2026-10-01', approval: 'APROVADO',
      items: [
        { id: 'I1', name: 'Item com compra sem data', qty: 2, unit: '2un', category: 'Elétrica', approvalState: 'APROVADO', quotes: [{ id: 'Q1', supplierId: 'F1', unit: 50, freight: 0, selected: true }], decisionHistory: [] },
        { id: 'I2', name: 'Item sem quantidade', qty: '', unit: '', category: '', approvalState: 'AGUARDANDO_NECESSIDADE', decisionHistory: [] },
      ] }],
    purchases: [{ id: 'C1', orderId: 'O1', itemId: 'I1', projectId: 'P1', supplierId: 'F1', payer: 'EMPRESA', quantity: 2, amount: 100, method: 'Outro', purchaseDate: '' }],
    refunds: [], payments: [{ id: 'PG1', kind: 'COMPRA', sourceId: 'C1', amount: 100, date: '', method: 'Legado' }],
    receipts: [{ id: 'RC1', purchaseId: 'C1', qty: 2, date: '', stockStatus: 'LEGADO' }],
    documents: [], vouchers: [], audit: [],
  },
  arquivoHistorico: [],
});

let db;
let server;
const fetchOriginal = globalThis.fetch;
let email = 'adm@teste.invalid';
before(async () => {
  await migrar({ silencioso: true });
  db = await obterBanco();
  await importarSC(db, pacote());
  await db.query("update usuarios set grupos = array['Grupo_Funcionarios'] where email = 'adm@teste.invalid'");
  await db.query("update usuarios set grupos = array['Grupo_Funcionarios', 'Grupo_Financeiro'] where email = 'fin@teste.invalid'");
  // No servidor, a migração 018 rodou depois da carga: traz os itens legados para a lista.
  const sql = fs.readFileSync(new URL('../src/db/migrations/018_nao_prevista_livre.sql', import.meta.url), 'utf8');
  await db.tx((q) => q.exec(sql.slice(sql.indexOf('create temp table nao_prev_novos'))));
  ({ server } = await criarServidor());
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  globalThis.fetch = (url, init = {}) => fetchOriginal(new URL(url, base), { ...init, headers: { ...init.headers, Cookie: `dev_email=${email}` } });
});
after(async () => { globalThis.fetch = fetchOriginal; await new Promise((r) => server.close(r)); });

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
async function entrar(quem) {
  email = quem; limparCache();
  const me = await (await fetch('/api/me')).json();
  const p = await (await fetch('/api/painel')).json();
  Object.assign(estado, { usuario: me.usuario, areas: me.areas, papeis: { ...p.papeis, aprova: true }, pendencias: p.pendencias });
}
const semErro = (rotulo, texto) => {
  assert.ok(!texto.includes('[object Object]'), `${rotulo}: objeto impresso`);
  assert.ok(!/NaN|undefined|Não foi possível montar/.test(texto), `${rotulo}: ${texto.match(/.{0,80}(NaN|undefined|Não foi possível montar).{0,120}/)?.[0]}`);
};

for (const quem of ['adm@teste.invalid', 'fin@teste.invalid']) {
  test(`dados legados: todas as telas abrem sem erro (${quem})`, async (t) => {
    await entrar(quem);
    const projeto = (await (await fetch('/api/projetos')).json())[0];
    const pedido = (await (await fetch('/api/pedidos?escopo=todos')).json())[0];
    for (const [rota, pagina] of Object.entries(PAGINAS)) {
      if (pagina.redireciona) continue; // endereço antigo: o roteador leva à tela única
      if (pagina.adm && !estado.usuario.adm) continue;
      if (pagina.ver && !pagina.ver()) continue;
      await t.test(rota, async () => {
        const el = new Saida();
        const id = ['projeto', 'cronograma', 'projeto-equipe', 'projeto-disponibilidade'].includes(rota) ? projeto?.id : rota === 'pedido' ? pedido?.id : '';
        if (['projeto', 'pedido'].includes(rota) && !id) return;
        if (['estoque-item', 'om', 'equipamento'].includes(rota)) return; // este pacote não tem item de estoque nem manutenção
        const params = new URLSearchParams(id ? { id: String(id) } : {});
        if (rota === 'etiquetas') { params.set('texto', 'LAVA'); params.set('qtd', '2'); }
        await pagina.montar(el, params);
        semErro(rota, el.texto());
      });
    }
    // Dashboard de Serviços: cartões e o dashboard de cada projeto.
    await t.test('dashboard de cada projeto', async () => {
      const projs = await (await fetch('/api/dashboard/projetos')).json();
      assert.ok(projs.length, 'nenhum projeto no dashboard');
      for (const p of projs) {
        const el = new Saida();
        await PAGINAS.dashboard.montar(el, new URLSearchParams({ id: String(p.id) }));
        semErro(`dashboard ${p.nome}`, el.texto());
        assert.ok(el.texto().includes('Curva S'), `dashboard ${p.nome} sem gráficos`);
      }
    });
    // Todas as abas da página do projeto (o ADM abre o projeto; o Financeiro não).
    if (estado.usuario.adm && projeto) {
      for (const aba of ['geral', 'PREVISTA', 'NAO_PREVISTA', 'pedidos', 'revisoes', 'cotacoes', 'dashboard', 'cliente', 'subprodutos']) {
        await t.test(`projeto › ${aba}`, async () => {
          const el = new Saida();
          await PAGINAS.projeto.montar(el, new URLSearchParams({ id: String(projeto.id), aba }));
          await esperar(300); // o resumo do projeto chega depois
          semErro(`projeto ${aba}`, el.texto());
        });
      }
    }
  });
}

test('dados legados: rotas de leitura não dão erro 500', async () => {
  await entrar('adm@teste.invalid');
  const projeto = (await (await fetch('/api/projetos')).json())[0];
  const pedido = (await (await fetch('/api/pedidos?escopo=todos')).json())[0];
  const item = pedido ? (await (await fetch(`/api/pedidos/${pedido.id}`)).json()).itens[0] : null;
  const rotas = [
    '/api/painel', '/api/projetos', `/api/projetos/${projeto.id}`, `/api/projetos/${projeto.id}/materiais`, `/api/projetos/${projeto.id}/resumo`,
    `/api/projetos/${projeto.id}/cotacoes-lista`, '/api/dashboard/projetos', `/api/dashboard/projetos/${projeto.id}`,
    '/api/pedidos?escopo=todos', `/api/pedidos/${pedido.id}`, `/api/itens/${item.id}`, '/api/aprovacoes', '/api/comprar',
    '/api/cotacoes?aba=para_cotar', '/api/cotacoes?aba=concluidos', '/api/compras', '/api/financeiro/compras', '/api/financeiro/compras?aba=pagas',
    '/api/reembolsos?aba=todos', '/api/reembolsos?aba=correcao', '/api/estoque', '/api/inspecoes?estado=PENDENTE', '/api/indicadores',
    '/api/consulta', '/api/vouchers', '/api/exportar/materiais?centro_id=' + projeto.id, '/api/exportar/estoque',
  ];
  const falhas = [];
  for (const r of rotas) {
    const resp = await fetch(r);
    if (resp.status >= 500) falhas.push(`${r} -> ${resp.status} ${(await resp.text()).slice(0, 160)}`);
  }
  assert.deepEqual(falhas, []);
});
