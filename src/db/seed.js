// Dados de TESTE para usar no computador (modo AUTH_MODE=dev).
// Pode rodar várias vezes: não duplica nada. Nunca roda em produção.
import { pathToFileURL } from 'node:url';
import { producao } from '../config.js';
import { obterBanco } from './index.js';
import { migrar } from './migrate.js';

const P = ['solicitacao', 'minhas'];

const PESSOAS = [
  { email: 'rebecacarvalho.innomaker@gmail.com', nome: 'Rebeca Carvalho', permissoes: [...P, 'consulta', 'adm'] },
  { email: 'gerente.teste@innomaker.test', nome: 'Gerente de Teste', permissoes: [...P] },
  { email: 'diretora.teste@innomaker.test', nome: 'Diretora de Teste', permissoes: [...P] },
  { email: 'suprimentos.teste@innomaker.test', nome: 'Suprimentos de Teste', permissoes: [...P, 'suprimentos', 'consulta'] },
  { email: 'financeiro.teste@innomaker.test', nome: 'Financeiro de Teste', permissoes: [...P, 'financeiro', 'consulta'] },
  { email: 'estoque.teste@innomaker.test', nome: 'Estoque de Teste', permissoes: [...P, 'estoque'] },
  { email: 'solicitante.teste@innomaker.test', nome: 'Solicitante de Teste', permissoes: [...P] },
];

// Nomes reais dos projetos (vindos do Inventário); NÚMEROS FICTÍCIOS, só para teste.
const PROJETOS = [
  ['101', 'LAVA'], ['102', 'NAB'], ['103', 'NITEE'], ['104', 'Fboat'], ['105', 'Innoboat'],
  ['106', 'Mero'], ['107', 'Innoboat V3'], ['108', 'Adaptações da SABESP'], ['109', 'Linave'],
];
const AREAS = ['Manutenção', 'Operação', 'Marketing', 'Administração', 'Serviços', 'Suprimentos'];
const LOCAIS = [['Almoxarifado', 'Prateleiras do almoxarifado central'], ['Oficina', 'Bancadas e armários da oficina'], ['Galpão principal', 'Área de cascos e peças grandes']];

export async function semear() {
  if (producao) throw new Error('Os dados de teste não podem ser criados em produção.');
  await migrar({ silencioso: true });
  const db = await obterBanco();
  await db.tx(async (q) => {
    for (const p of PESSOAS) {
      await q.query(
        `insert into usuarios (email, nome, permissoes) values ($1, $2, $3)
         on conflict ((lower(email))) do nothing`,
        [p.email, p.nome, p.permissoes],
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
    const f1 = (await q.query(
      `insert into fornecedores (nome, razao_social, documento, email, contato, categorias)
       values ('Náutica Exemplo', 'Náutica Exemplo Comércio Ltda', '11222333000181', 'vendas@nautica-exemplo.test', 'Carlos', 'Mecânica, Ferramentas')
       on conflict do nothing returning id`,
    )).rows[0];
    if (f1) {
      await q.query(`insert into fornecedor_canais (fornecedor_id, canal, vendedor, url) values ($1, 'Site próprio', 'Náutica Exemplo', 'https://nautica-exemplo.test')`, [f1.id]);
      await q.query(`insert into fornecedor_canais (fornecedor_id, canal, vendedor) values ($1, 'WhatsApp', 'Carlos (vendas)')`, [f1.id]);
    }
    const f2 = (await q.query(
      `insert into fornecedores (nome, categorias) values ('Elétrica Teste', 'Elétrica, Eletrônica') on conflict do nothing returning id`,
    )).rows[0];
    if (f2) await q.query(`insert into fornecedor_canais (fornecedor_id, canal, vendedor) values ($1, 'Mercado Livre', 'ELETRICA_TESTE')`, [f2.id]);
  });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  semear()
    .then(async () => {
      console.log('[teste] dados de teste prontos: 7 pessoas, 15 centros de custo, 3 locais, 2 fornecedores.');
      await (await obterBanco()).fechar();
    })
    .catch((e) => {
      console.error(e.message);
      process.exit(1);
    });
}
