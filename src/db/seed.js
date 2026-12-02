// Dados de TESTE para usar no computador (modo AUTH_MODE=dev).
// Pode rodar várias vezes: não duplica nada. Nunca roda em produção.
import { pathToFileURL } from 'node:url';
import { producao } from '../config.js';
import { obterBanco } from './index.js';
import { migrar } from './migrate.js';
import { proximo } from '../lib/codigos.js';
import { criarItensEstoque } from '../lib/estoque.js';

// Grupos simulados do Authelia. Todo mundo tem "funcionarios"; os demais liberam as áreas.
const F = 'funcionarios';

const PESSOAS = [
  { email: 'rebecacarvalho.innomaker@gmail.com', nome: 'Rebeca Carvalho', grupos: [F, 'sac_admin'], permissoes: [] },
  { email: 'gerente.teste@innomaker.test', nome: 'Gerente de Teste', grupos: [F], permissoes: [] },
  { email: 'diretora.teste@innomaker.test', nome: 'Diretora de Teste', grupos: [F], permissoes: [] },
  { email: 'suprimentos.teste@innomaker.test', nome: 'Suprimentos de Teste', grupos: [F, 'Compras_Suprimentos'], permissoes: [] },
  { email: 'financeiro.teste@innomaker.test', nome: 'Financeiro de Teste', grupos: [F, 'Compras_Financeiro'], permissoes: [] },
  { email: 'estoque.teste@innomaker.test', nome: 'Estoque de Teste', grupos: [F], permissoes: ['estoque'] },
  { email: 'solicitante.teste@innomaker.test', nome: 'Solicitante de Teste', grupos: [F, 'Projeto_LAVA'], permissoes: [] },
  // Técnico de manutenção (grupo Compras_Manutencao). O gestor de manutenção é o Gerente do centro Manutenção.
  { email: 'tecnico.teste@innomaker.test', nome: 'Técnico de Manutenção', grupos: [F, 'Compras_Manutencao'], permissoes: [] },
];

// Nomes reais dos projetos (vindos do Inventário); NÚMEROS FICTÍCIOS, só para teste.
const PROJETOS = [
  ['101', 'LAVA'], ['102', 'NAB'], ['103', 'NITEE'], ['104', 'Fboat'], ['105', 'Innoboat'],
  ['106', 'Mero'], ['107', 'Innoboat V3'], ['108', 'Adaptações da SABESP'], ['109', 'Linave'],
];
const AREAS = ['Manutenção', 'Operação', 'Marketing', 'Administração', 'Serviços', 'Suprimentos'];
const LOCAIS = [['Almoxarifado', 'Prateleiras do almoxarifado central'], ['Oficina', 'Bancadas e armários da oficina'], ['Galpão principal', 'Área de cascos e peças grandes']];

// Exemplos das fases 2 a 6, criados uma única vez (só se ainda não houver materiais).
async function exemplosModulos(q, { gerente, diretora }) {
  if ((await q.query('select 1 from materiais limit 1')).rows[0]) return;
  const idDe = async (email) => (await q.query('select id from usuarios where lower(email) = $1', [email])).rows[0].id;
  const solicitante = await idDe('solicitante.teste@innomaker.test');
  const estoque = await idDe('estoque.teste@innomaker.test');
  const lava = (await q.query(`select * from centros_custo where codigo = 'PRJ-101'`)).rows[0];
  const nab = (await q.query(`select * from centros_custo where codigo = 'PRJ-102'`)).rows[0];
  await q.query('update centros_custo set numero_travado = true where id = $1', [lava.id]);
  await q.query('update centros_custo set numero_travado = true where id = $1', [nab.id]);
  const sigla = { 'Eletrônica': 'ELN', 'Elétrica': 'ELE', 'Mecânica': 'MEC', 'Ferramentas': 'FER', 'Consumíveis': 'CSM' };
  const mat = async (centro, lista, [imp, cat, nome, qtd, un, preco, frete, prio]) => {
    const seq = await proximo(q, `mat:${centro.id}:${sigla[cat]}:${imp}`);
    const codigo = `${centro.codigo}-${sigla[cat]}-${imp}-${String(seq).padStart(3, '0')}`;
    return (await q.query(
      `insert into materiais (centro_id, lista, codigo, importacao, categoria, nome, quantidade, unidade, preco, frete, prioridade, criado_por)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) returning *`,
      [centro.id, lista, codigo, imp, cat, nome, qtd, un, preco, frete, prio, solicitante],
    )).rows[0];
  };
  const lavaItens = [
    ['NAC', 'Elétrica', 'Cabo flexível 6 mm²', 50, 'm', 12.9, 0, 'ALTA'],
    ['NAC', 'Eletrônica', 'Controlador de carga MPPT 40A', 2, 'un', 890, 45, 'ALTA'],
    ['IMP', 'Eletrônica', 'Sensor de corrente hall 100A', 4, 'un', 180, 60, 'MEDIA'],
    ['NAC', 'Mecânica', 'Parafuso inox M8 x 30', 200, 'un', 1.2, 15, 'BAIXA'],
    ['NAC', 'Ferramentas', 'Furadeira de bancada', 1, 'un', 1450, 80, 'MEDIA'],
  ];
  const criados = [];
  for (const l of lavaItens) criados.push(await mat(lava, 'PREVISTA', l));
  // Lista prevista do LAVA já aprovada (V01), para testar pedidos e a lista não prevista.
  const total = criados.reduce((s, m) => s + Number(m.quantidade) * Number(m.preco) + Number(m.frete), 0);
  const f = (await q.query(
    `insert into fechamentos (centro_id, revisao, estado, total, enviado_por, decidido_em) values ($1, 1, 'APROVADO', $2, $3, now()) returning id`,
    [lava.id, Math.round(total * 100) / 100, solicitante],
  )).rows[0];
  for (const m of criados) {
    await q.query('insert into fechamento_itens (fechamento_id, material_id, quantidade, preco, frete, total) values ($1, $2, $3, $4, $5, $6)',
      [f.id, m.id, m.quantidade, m.preco, m.frete, Math.round((Number(m.quantidade) * Number(m.preco) + Number(m.frete)) * 100) / 100]);
  }
  await q.query(`insert into decisoes (entidade, entidade_id, etapa, resultado, usuario_id) values ('fechamento', $1, 'GERENTE', 'APROVADO', $2), ('fechamento', $1, 'DIRETOR', 'APROVADO', $3)`, [f.id, gerente, diretora]);
  // NAB com a lista prevista ainda aberta, para testar o fechamento.
  for (const l of [['NAC', 'Elétrica', 'Disjuntor DC 63A', 3, 'un', 150, 0, 'ALTA'], ['NAC', 'Consumíveis', 'Fita isolante 19 mm', 20, 'un', 6.5, 0, 'BAIXA']]) await mat(nab, 'PREVISTA', l);
  // Voucher do NITEE: projeto com voucher não tem lista de materiais (compra direto por solicitação).
  const nitee = (await q.query(`select id from centros_custo where codigo = 'PRJ-103'`)).rows[0];
  await q.query(`insert into vouchers (centro_id, saldo_inicial, inicio) values ($1, 5000, date_trunc('month', now() - interval '3 months'))`, [nitee.id]);
  await q.query(`insert into voucher_vigencias (centro_id, inicio, credito_mensal) values ($1, date_trunc('month', now() - interval '3 months'), 1500)`, [nitee.id]);
  // Estoque com alguns itens avulsos.
  const local = (await q.query(`select id from locais where nome = 'Almoxarifado'`)).rows[0].id;
  const oficina = (await q.query(`select id from locais where nome = 'Oficina'`)).rows[0].id;
  const hoje = new Date().toISOString().slice(0, 10);
  await criarItensEstoque(q, { prefixo: 'CON', nome: 'Cabo de Rede CAT6', categoria: 'Elétrica', unidade: 'm', quantidade: 120, local_id: local, unitario: 3.2, origem: 'AVULSA', observacoes: 'Sobra de obra', data: hoje, usuarioId: estoque });
  await criarItensEstoque(q, { prefixo: 'TEC', nome: 'Multímetro digital', categoria: 'Ferramentas', unidade: 'un', quantidade: 2, series: ['MD-2231', ''], local_id: oficina, unitario: 320, origem: 'AVULSA', data: hoje, usuarioId: estoque });
  await criarItensEstoque(q, { prefixo: 'ATI', manutencao: false, nome: 'Cadeira de escritório', categoria: 'Outros', unidade: 'un', quantidade: 6, local_id: local, unitario: 450, origem: 'AVULSA', data: hoje, usuarioId: estoque });
  // Manutenção: um drone (equipamento principal) com duas baterias que impedem o uso dele e um plano preventivo.
  const drone = (await criarItensEstoque(q, { prefixo: 'TEC', nome: 'Drone de inspeção', categoria: 'Eletrônica', unidade: 'un', quantidade: 1, series: ['DRN-0001'], local_id: oficina, unitario: 18000, origem: 'AVULSA', data: hoje, usuarioId: estoque })).criados[0];
  const baterias = (await criarItensEstoque(q, { prefixo: 'TEC', nome: 'Bateria do drone', categoria: 'Eletrônica', unidade: 'un', quantidade: 2, series: ['BAT-0001', 'BAT-0002'], local_id: oficina, unitario: 1200, origem: 'AVULSA', data: hoje, usuarioId: estoque })).criados;
  for (const b of baterias) await q.query('update estoque_itens set pai_id = $2, impede_pai = true where id = $1', [b.id, drone.id]);
  const proxima = new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10);
  await q.query(`insert into manutencao_planos (estoque_id, atividade, periodicidade, unidade, checklist, proxima, criado_por)
    values ($1, 'Inspeção geral e calibração', 3, 'MESES', 'Hélices e motores
Gimbal e câmera
Firmware', $2, $3)`, [drone.id, proxima, gerente]);
}

export async function semear() {
  if (producao) throw new Error('Os dados de teste não podem ser criados em produção.');
  await migrar({ silencioso: true });
  const db = await obterBanco();
  await db.tx(async (q) => {
    for (const p of PESSOAS) {
      await q.query(
        `insert into usuarios (email, nome, permissoes, grupos) values ($1, $2, $3, $4)
         on conflict ((lower(email))) do nothing`,
        [p.email, p.nome, p.permissoes, p.grupos],
      );
    }
    const idDe = async (email) => (await q.query('select id from usuarios where lower(email) = $1', [email])).rows[0].id;
    const gerente = await idDe('gerente.teste@innomaker.test');
    const diretora = await idDe('diretora.teste@innomaker.test');
    for (const [numero, nome] of PROJETOS) {
      await q.query(
        `insert into centros_custo (tipo, numero, codigo, nome, gerente_id, diretor_id, etiqueta_obrigatoria)
         values ('PROJETO', $1, $2, $3, $4, $5, true) on conflict do nothing`,
        [numero, `PRJ-${numero}`, nome, gerente, diretora],
      );
    }
    for (const nome of AREAS) {
      await q.query(
        `insert into centros_custo (tipo, nome, gerente_id, diretor_id) values ('AREA', $1, $2, $3) on conflict do nothing`,
        [nome, gerente, diretora],
      );
    }
    for (const [nome, descricao] of LOCAIS) {
      await q.query('insert into locais (nome, descricao) values ($1, $2) on conflict do nothing', [nome, descricao]);
    }
    // LAVA: local dos empréstimos, com um armário dentro (o que estiver lá entra no catálogo LAVA).
    await q.query("insert into locais (nome, descricao, lava) values ('LAVA', 'Laboratório: equipamentos para empréstimo', true) on conflict do nothing");
    await q.query("insert into locais (nome, descricao, pai_id) select 'Armário 1', 'Armário do LAVA', id from locais where nome = 'LAVA' and pai_id is null on conflict do nothing");
    await q.query(
      `insert into fornecedores (nome, razao_social, documento, email, contato, categorias, site)
       values ('Náutica Exemplo', 'Náutica Exemplo Comércio Ltda', '11222333000181', 'vendas@nautica-exemplo.test', 'Carlos', 'Mecânica, Ferramentas', 'https://nautica-exemplo.test')
       on conflict do nothing`,
    );
    await q.query(`insert into fornecedores (nome, categorias) values ('Elétrica Teste', 'Elétrica, Eletrônica') on conflict do nothing`);
    // Canais de compra de exemplo (não duplica ao rodar de novo).
    const canais = [
      ['Náutica Exemplo', 'Site próprio', 'Náutica Exemplo', 'https://nautica-exemplo.test'],
      ['Náutica Exemplo', 'WhatsApp', 'Carlos (vendas)', ''],
      ['Elétrica Teste', 'Mercado Livre', 'ELETRICA_TESTE', ''],
    ];
    for (const [forn, canal, vendedor, url] of canais) {
      await q.query(
        `insert into fornecedor_canais (fornecedor_id, canal, vendedor, url)
         select id, $2, $3, $4 from fornecedores where nome = $1 on conflict do nothing`,
        [forn, canal, vendedor, url],
      );
    }
    await exemplosModulos(q, { gerente, diretora });
  });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  semear()
    .then(async () => {
      console.log('[teste] dados de teste prontos: pessoas, centros de custo, locais, fornecedores, listas de materiais e estoque.');
      await (await obterBanco()).fechar();
    })
    .catch((e) => {
      console.error(e.message);
      process.exit(1);
    });
}
