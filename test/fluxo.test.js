// Fluxo completo das fases 2 a 6, de ponta a ponta:
// lista de materiais → pedido → aprovações → cotação → compra → pagamento → recebimento → inspeção → estoque → baixa,
// mais reembolso, voucher, fechamento da lista, pedido de área, busca, indicadores e exportação.
// Roda num banco em memória, sem tocar nos seus dados.
import { test, before, after } from 'node:test';
import { XML_NFE } from './apoio-nfe.js';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.AUTH_MODE = 'dev';
process.env.PGLITE_DIR = 'memory://';
process.env.DB_DRIVER = 'pglite';
process.env.ADMIN_EMAILS = 'rebecacarvalho.innomaker@gmail.com';
process.env.ROTINAS = 'off';
process.env.ANEXOS_DIR = './data/anexos-teste';

const { criarServidor } = await import('../src/server.js');
const { semear } = await import('../src/db/seed.js');
const { enviarLembretes } = await import('../src/lib/rotinas.js');

let base;
let servidor;
const P = {
  adm: 'rebecacarvalho.innomaker@gmail.com',
  gerente: 'gerente.teste@innomaker.test',
  diretora: 'diretora.teste@innomaker.test',
  sup: 'suprimentos.teste@innomaker.test',
  fin: 'financeiro.teste@innomaker.test',
  est: 'estoque.teste@innomaker.test',
  sol: 'solicitante.teste@innomaker.test',
};
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF').toString('base64');

before(async () => {
  await semear();
  ({ server: servidor } = await criarServidor());
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${servidor.address().port}`;
});
after(() => new Promise((r) => servidor.close(r)));

async function chamar(email, metodo, url, dados) {
  const headers = { Cookie: `dev_email=${email}`, Accept: 'application/json' };
  if (metodo !== 'GET') {
    headers['Content-Type'] = 'application/json';
    headers['X-Request-Id'] = crypto.randomUUID();
  }
  const r = await fetch(base + url, { method: metodo, headers, body: dados ? JSON.stringify(dados) : undefined });
  const txt = await r.text();
  let corpo;
  try { corpo = JSON.parse(txt); } catch { corpo = txt; }
  return { status: r.status, corpo };
}
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.corpo)); return r.corpo; };
const anexo = async (email, tipo) => ok(await chamar(email, 'POST', '/api/documentos', { tipo, nome: `${tipo}.pdf`, conteudo: PDF }), 201);

const ctx = {};

test('lista prevista aprovada fica protegida; não prevista abre', async () => {
  const proj = ok(await chamar(P.sol, 'GET', '/api/projetos'));
  ctx.lava = proj.find((p) => p.codigo === 'PRJ-101');
  // O NAB não é do Solicitante (nem pelo grupo): quem o vê é o Gerente.
  assert.ok(!proj.some((p) => p.codigo === 'PRJ-102'));
  ctx.nab = ok(await chamar(P.gerente, 'GET', '/api/projetos')).find((p) => p.codigo === 'PRJ-102');
  assert.equal(ctx.lava.fechamento_estado, 'APROVADO');
  const mats = ok(await chamar(P.sol, 'GET', `/api/projetos/${ctx.lava.id}/materiais`));
  ctx.mats = mats;
  // Quem está no grupo do projeto inclui material (o Gerente é avisado), mas a lista prevista aprovada fica protegida.
  assert.equal((await chamar(P.sol, 'POST', `/api/projetos/${ctx.lava.id}/materiais`, {
    lista: 'PREVISTA', importacao: 'NAC', categoria: 'Elétrica', nome: 'Extra', quantidade: 1, unidade: 'un', preco: 1,
  })).status, 400);
  const r = await chamar(P.gerente, 'POST', `/api/projetos/${ctx.lava.id}/materiais`, {
    lista: 'PREVISTA', importacao: 'NAC', categoria: 'Elétrica', nome: 'Extra', quantidade: 1, unidade: 'un', preco: 1,
  });
  assert.equal(r.status, 400);
  const np = ok(await chamar(P.gerente, 'POST', `/api/projetos/${ctx.lava.id}/materiais`, {
    lista: 'NAO_PREVISTA', importacao: 'NAC', categoria: 'Elétrica', nome: 'Terminal olhal 6mm', quantidade: 30, unidade: 'un', preco: 0.8,
  }), 201);
  assert.match(np.codigo, /^PRJ-101-ELE-NAC-\d{3}$/);
  ctx.naoPrevisto = np;
  // Unidade contável exige quantidade inteira.
  const frac = await chamar(P.gerente, 'POST', `/api/projetos/${ctx.lava.id}/materiais`, {
    lista: 'NAO_PREVISTA', importacao: 'NAC', categoria: 'Elétrica', nome: 'Meio item', quantidade: 1.5, unidade: 'un', preco: 1,
  });
  assert.equal(frac.status, 400);
  // Quem não é do projeto não edita.
  assert.equal((await chamar(P.est, 'POST', `/api/projetos/${ctx.lava.id}/materiais`, { lista: 'NAO_PREVISTA' })).status, 403);
});

test('pedido de projeto do funcionário: tudo passa pelo Gerente, mesmo o previsto', async () => {
  const cabo = ctx.mats.find((m) => m.nome.startsWith('Cabo'));
  const ctrl = ctx.mats.find((m) => m.nome.startsWith('Controlador'));
  const ped = ok(await chamar(P.sol, 'POST', '/api/pedidos', {
    centro_id: ctx.lava.id,
    data_desejada: '2030-01-10',
    materiais: [{ material_id: cabo.id }, { material_id: ctrl.id, quantidade: 3 }],
    // Não previsto, pedido por quem está no grupo do projeto: como item digitado.
    itens: [{ nome: 'Terminal olhal 6mm', descricao: 'Para o quadro', categoria: 'Elétrica', quantidade: 30, unidade: 'un', data_desejada: '2030-01-10', prioridade: 'MEDIA' }],
  }), 201);
  assert.match(ped.codigo, /^PED-101-\d{4}$/);
  const [i1, i2, i3] = ped.itens;
  assert.equal(i1.tipo, 'PREVISTO');
  // Quem pediu é funcionário do projeto (não o Gerente/Diretor): o previsto também passa pelo Gerente.
  assert.equal(i1.estado, 'AGUARDANDO_NECESSIDADE');
  assert.equal(i2.tipo, 'PREVISTO_ACIMA');
  assert.equal(i2.estado, 'AGUARDANDO_NECESSIDADE');
  assert.equal(i3.tipo, 'NAO_PREVISTO');
  ctx.pedido = ped;
  // Material já em pedido não entra em outro.
  const dup = await chamar(P.sol, 'POST', '/api/pedidos', { centro_id: ctx.lava.id, materiais: [{ material_id: cabo.id }] });
  assert.equal(dup.status, 400);
  // Material em pedido não pode ser alterado.
  const emPedido = ok(await chamar(P.gerente, 'GET', `/api/projetos/${ctx.lava.id}/materiais`)).find((m) => m.id === cabo.id);
  const edit = await chamar(P.gerente, 'PUT', `/api/materiais/${emPedido.id}`, { ...emPedido, motivo: 'teste de edição', versao: emPedido.versao });
  assert.equal(edit.status, 400);
});

test('aprovação de necessidade: só o Gerente, antes da cotação; quem não é aprovador é recusado', async () => {
  const [i1, i2, i3] = ctx.pedido.itens;
  assert.equal((await chamar(P.sol, 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: i2.id, versao: i2.versao, resultado: 'APROVADO' }] })).status, 403);
  const ap = ok(await chamar(P.gerente, 'GET', '/api/aprovacoes'));
  assert.equal(ap.itens.length, 3);
  ok(await chamar(P.gerente, 'POST', '/api/itens/decisoes', {
    decisoes: [{ item_id: i1.id, versao: i1.versao, resultado: 'APROVADO' }, { item_id: i2.id, versao: i2.versao, resultado: 'APROVADO' },
      { item_id: i3.id, versao: i3.versao, resultado: 'ALTERACAO', motivo: 'Confirme a quantidade' }],
  }));
  assert.equal(ok(await chamar(P.sol, 'GET', `/api/itens/${i1.id}`)).estado, 'NAO_ENVIADO');
  const it3 = ok(await chamar(P.sol, 'GET', `/api/itens/${i3.id}`));
  assert.equal(it3.estado, 'CORRECAO_SOLICITACAO');
  // Solicitante corrige e reenvia: nova revisão R01.
  const cor = ok(await chamar(P.sol, 'PUT', `/api/itens/${i3.id}`, { ...it3, data_desejada: '2030-01-10', quantidade: 40, versao: it3.versao }));
  const re = ok(await chamar(P.sol, 'POST', `/api/itens/${i3.id}/reenviar`, { versao: cor.versao }));
  assert.equal(re.revisao, 1);
  assert.equal(re.estado, 'AGUARDANDO_NECESSIDADE');
  // Aprovado pelo Gerente: vai direto para a cotação; o Diretor não aprova a necessidade.
  assert.equal(ok(await chamar(P.sol, 'GET', `/api/itens/${i2.id}`)).estado, 'NAO_ENVIADO');
  assert.ok(!ok(await chamar(P.diretora, 'GET', '/api/aprovacoes')).itens.some((x) => x.id === i2.id));
  // Recusa encerra só aquele item, com motivo obrigatório.
  assert.equal((await chamar(P.gerente, 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: i3.id, versao: re.versao, resultado: 'RECUSADO' }] })).status, 400);
  ok(await chamar(P.gerente, 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: i3.id, versao: re.versao, resultado: 'RECUSADO', motivo: 'Não precisa agora' }] }));
});

test('cotação com propostas, escolha justificada e aprovação comercial', async () => {
  const [i1, i2] = ctx.pedido.itens;
  const fornecedores = ok(await chamar(P.sup, 'GET', '/api/fornecedores'));
  ctx.forn = fornecedores[0];
  const para = ok(await chamar(P.sup, 'GET', '/api/cotacoes?aba=para_cotar'));
  assert.ok(para.some((x) => x.id === i1.id) && para.some((x) => x.id === i2.id));
  for (const it of [i1, i2]) {
    const det = ok(await chamar(P.sup, 'GET', `/api/itens/${it.id}`));
    // A referência do solicitante vira proposta inicial.
    assert.ok(det.cotacoes.some((c) => c.origem === 'SOLICITANTE'));
    // A aprovação inclui a margem de frete usada posteriormente no cenário de despesas separadas.
    const c = ok(await chamar(P.sup, 'POST', `/api/itens/${it.id}/cotacoes`, { fornecedor_id: ctx.forn.id, unitario: '10,50', frete: it.id === i1.id ? 150 : 30, prazo_dias: 7 }), 201);
    assert.equal(c.unitario, 10.5);
    // Com mais de uma proposta, a escolha exige justificativa.
    assert.equal((await chamar(P.sup, 'POST', `/api/itens/${it.id}/enviar-aprovacao`, { cotacao_id: c.id, versao: det.versao })).status, 400);
    ok(await chamar(P.sup, 'POST', `/api/itens/${it.id}/enviar-aprovacao`, { cotacao_id: c.id, justificativa: 'Menor preço', versao: det.versao }));
  }
  for (const [quem, estado] of [[P.gerente, 'AGUARDANDO_DIRETOR'], [P.diretora, 'APROVADO']]) {
    const ap = ok(await chamar(quem, 'GET', '/api/aprovacoes'));
    const lote = ap.itens.filter((x) => [i1.id, i2.id].includes(x.id)).map((x) => ({ item_id: x.id, versao: x.versao, resultado: 'APROVADO' }));
    assert.equal(lote.length, 2);
    ok(await chamar(quem, 'POST', '/api/itens/decisoes', { decisoes: lote }));
    assert.equal(ok(await chamar(P.sup, 'GET', `/api/itens/${i1.id}`)).estado, estado);
  }
});

test('compra: empresa paga com comprovante e NFe; funcionário gera reembolso uma vez', async () => {
  const [i1, i2] = ctx.pedido.itens;
  const comprar = ok(await chamar(P.sup, 'GET', '/api/comprar'));
  assert.equal(comprar.filter((x) => [i1.id, i2.id].includes(x.id)).length, 2);
  // Antes de comprar, Suprimentos troca o fornecedor pelo mesmo valor: igual ou menor que o aprovado
  // segue aprovado, direto para a compra (decisão de 09/12/2026). O Gerente só é avisado.
  const fornecedores = ok(await chamar(P.sup, 'GET', '/api/fornecedores'));
  const outro = fornecedores.find((f) => f.id !== ctx.forn.id && f.ativo);
  const ap1 = ok(await chamar(P.sup, 'GET', `/api/itens/${i1.id}`));
  const esc = ap1.cotacoes.find((c) => c.escolhida);
  assert.equal((await chamar(P.sup, 'POST', `/api/itens/${i1.id}/reaprovar`, { fornecedor_id: esc.fornecedor_id, unitario: esc.unitario, frete: esc.frete, motivo: 'nada', versao: ap1.versao })).status, 400);
  const troca = ok(await chamar(P.sup, 'POST', `/api/itens/${i1.id}/reaprovar`, { fornecedor_id: outro.id, unitario: esc.unitario, frete: esc.frete, motivo: 'Fornecedor aprovado sem estoque', versao: ap1.versao }));
  assert.equal(troca.sem_aprovacao, true);
  const depoisTroca = ok(await chamar(P.sup, 'GET', `/api/itens/${i1.id}`));
  assert.equal(depoisTroca.estado, 'APROVADO');
  assert.equal(depoisTroca.reaprovacao, null);
  assert.equal(depoisTroca.cotacoes.find((c) => c.escolhida).fornecedor_id, outro.id);
  assert.ok(!ok(await chamar(P.gerente, 'GET', '/api/aprovacoes')).itens.some((x) => x.id === i1.id));
  const decisao = depoisTroca.decisoes.find((d) => d.etapa === 'REAPROVACAO');
  assert.equal(decisao.resultado, 'SEM_APROVACAO');
  assert.match(decisao.motivo, /Só o fornecedor foi alterado.*segue para a compra sem nova aprovação/);
  assert.ok(ok(await chamar(P.sup, 'GET', '/api/comprar')).some((x) => x.id === i1.id && x.cotacao_fornecedor === outro.nome));
  assert.ok(ok(await chamar(P.gerente, 'GET', '/api/notificacoes')).some((n) => /outro fornecedor, sem nova aprovação/.test(n.titulo)));
  // Reajuste (mesmo fornecedor, outro valor) no outro item: sai como pedido de reajuste.
  const ap2 = ok(await chamar(P.sup, 'GET', `/api/itens/${i2.id}`));
  const esc2 = ap2.cotacoes.find((c) => c.escolhida);
  ok(await chamar(P.sup, 'POST', `/api/itens/${i2.id}/reaprovar`, { fornecedor_id: esc2.fornecedor_id, unitario: Number(esc2.unitario) + 2, frete: esc2.frete, motivo: 'Fornecedor reajustou a tabela', versao: ap2.versao }));
  const r2 = ok(await chamar(P.sup, 'GET', `/api/itens/${i2.id}`));
  assert.equal(r2.reaprovacao.tipo, 'REAJUSTE');
  assert.ok(r2.reaprovacao.depois.total > r2.reaprovacao.antes.total);
  for (const quem of [P.gerente, P.diretora]) {
    const x = ok(await chamar(quem, 'GET', '/api/aprovacoes')).itens.find((y) => y.id === i2.id);
    ok(await chamar(quem, 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: x.id, versao: x.versao, resultado: 'APROVADO' }] }));
  }
  const c1 = ok(await chamar(P.sup, 'POST', '/api/compras', {
    item_id: i1.id, quem_paga: 'EMPRESA', valor_total: 600, forma_pagamento: 'PIX', previsao_entrega: '2030-01-20',
  }), 201);
  ctx.compra1 = c1;
  assert.equal((await chamar(P.sup, 'POST', '/api/compras', { item_id: i1.id, quem_paga: 'EMPRESA', valor_total: 1, forma_pagamento: 'PIX' })).status, 409);
  const c2 = ok(await chamar(P.sup, 'POST', '/api/compras', {
    item_id: i2.id, quem_paga: 'FUNCIONARIO', funcionario_id: 7, valor_total: 40, forma_pagamento: 'CARTAO',
  }), 201);
  ctx.compra2 = c2;
  // Pagamento só com comprovante e com a NFe anexada (configuração ligada).
  const comp = await anexo(P.fin, 'COMPROVANTE');
  assert.equal((await chamar(P.fin, 'POST', `/api/compras/${c1.id}/pagamentos`, { valor: 600, comprovante_id: comp.id })).status, 400);
  // A compra registrada encerra o aviso de reaprovação.
  assert.equal(ok(await chamar(P.sup, 'GET', `/api/itens/${i1.id}`)).reaprovacao, null);
  // Sem a nota, o Financeiro pede a Suprimentos; o pedido fica aberto até a nota ser anexada.
  assert.equal((await chamar(P.sup, 'POST', '/api/compras/solicitar-documentos', { compra_ids: [c1.id], tipos: ['NFE'] })).status, 403);
  ok(await chamar(P.fin, 'POST', '/api/compras/solicitar-documentos', { compra_ids: [c1.id], tipos: ['NFE'], observacao: 'Fornecedor não mandou' }));
  const aPagar = ok(await chamar(P.fin, 'GET', '/api/financeiro/compras'));
  assert.deepEqual(aPagar.find((x) => x.id === c1.id).docs_pedidos.tipos, ['NFE']);
  assert.ok(ok(await chamar(P.sup, 'GET', '/api/compras')).find((x) => x.id === c1.id).docs_pedidos);
  assert.ok(ok(await chamar(P.sup, 'GET', '/api/notificacoes')).some((n) => /financeiro pediu nota fiscal/i.test(n.titulo)));
  const nfe = await anexo(P.sup, 'NFE');
  ok(await chamar(P.sup, 'POST', `/api/compras/${c1.id}/documentos`, { anexos: [nfe.id] }));
  // XML da nota: lido, confere com a compra (valor diferente aponta divergência) e preenche o vencimento.
  const xml = ok(await chamar(P.sup, 'POST', '/api/documentos', { tipo: 'NFE', nome: 'nota.xml', conteudo: Buffer.from(XML_NFE('650.00')).toString('base64') }), 201);
  ok(await chamar(P.sup, 'POST', `/api/compras/${c1.id}/documentos`, { anexos: [xml.id] }));
  const lida = ok(await chamar(P.fin, 'GET', '/api/financeiro/compras')).find((x) => x.id === c1.id);
  assert.equal(lida.notas[0].numero, '1234');
  assert.ok(lida.notas[0].divergencias.some((d) => /valor da nota/.test(d)));
  assert.equal(String(lida.vencimento).slice(0, 10), '2030-01-15');
  assert.ok(ok(await chamar(P.fin, 'GET', '/api/notificacoes')).some((n) => /nota fiscal não bate/i.test(n.titulo)));
  // Nota anexada: o pedido fecha e o Financeiro é avisado.
  assert.equal(ok(await chamar(P.fin, 'GET', '/api/financeiro/compras')).find((x) => x.id === c1.id).docs_pedidos, null);
  assert.ok(ok(await chamar(P.fin, 'GET', '/api/notificacoes')).some((n) => /documentos anexados/i.test(n.titulo)));
  // Pedir de novo o que já está anexado não cria pedido.
  assert.equal((await chamar(P.fin, 'POST', '/api/compras/solicitar-documentos', { compra_ids: [c1.id], tipos: ['NFE'] })).status, 400);
  ok(await chamar(P.fin, 'POST', `/api/compras/${c1.id}/pagamentos`, { valor: 600, comprovante_id: comp.id }), 201);
  const pagas = ok(await chamar(P.fin, 'GET', '/api/financeiro/compras?aba=pagas'));
  assert.ok(pagas.some((x) => x.id === c1.id));
  // Tipo de arquivo é conferido pelo conteúdo.
  const falso = await chamar(P.fin, 'POST', '/api/documentos', { tipo: 'OUTRO', nome: 'x.pdf', conteudo: Buffer.from('MZ executável').toString('base64') });
  assert.equal(falso.status, 400);
  // Estoque agora faz parte de Suprimentos e também consulta os documentos da compra.
  assert.equal((await chamar(P.est, 'GET', `/api/documentos/${nfe.id}`)).status, 200);
  assert.equal((await chamar(P.fin, 'GET', `/api/documentos/${nfe.id}`)).status, 200);
});

test('reembolso: o Gerente do centro aprova; quem pediu ou recebe não aprova nem paga', async () => {
  // Reembolso da compra paga por funcionário: aparece em Aprovações do Gerente do centro.
  const doGerente = ok(await chamar(P.gerente, 'GET', '/api/aprovacoes')).reembolsos;
  const r = doGerente.find((x) => x.compra_id === ctx.compra2.id);
  assert.ok(r);
  assert.ok(ok(await chamar(P.gerente, 'GET', `/api/reembolsos/${r.id}`)).pode_aprovar);
  // O Financeiro não aprova mais quando há Gerente livre de conflito.
  assert.equal((await chamar(P.fin, 'POST', `/api/reembolsos/${r.id}/decisao`, { resultado: 'APROVADO', versao: r.versao })).status, 403);
  ok(await chamar(P.gerente, 'POST', `/api/reembolsos/${r.id}/decisao`, { resultado: 'APROVADO', versao: r.versao }));
  assert.ok(ok(await chamar(P.gerente, 'GET', '/api/aprovacoes')).reembolsos_decididos.some((x) => x.id === r.id));
  // O Financeiro paga.
  const det = ok(await chamar(P.fin, 'GET', `/api/reembolsos/${r.id}`));
  const comp = await anexo(P.fin, 'COMPROVANTE');
  ok(await chamar(P.fin, 'POST', `/api/reembolsos/${r.id}/pagamentos`, { comprovante_id: comp.id, versao: det.versao }), 201);
  assert.equal(ok(await chamar(P.fin, 'GET', `/api/reembolsos/${r.id}`)).estado, 'PAGO');
  // Reembolso pedido pelo próprio Gerente: quem aprova é a Diretora.
  const doc = await anexo(P.gerente, 'COMPROVANTE');
  const novo = ok(await chamar(P.gerente, 'POST', '/api/reembolsos', {
    centro_id: ctx.lava.id, favorecido_id: 5, despesas: [{ data: '2026-01-05', descricao: 'Táxi para o estaleiro', categoria: 'Transporte', valor: 58.4, documento_id: doc.id }],
  }), 201);
  assert.equal((await chamar(P.gerente, 'POST', `/api/reembolsos/${novo.id}/decisao`, { resultado: 'APROVADO', versao: novo.versao })).status, 403);
  assert.equal((await chamar(P.fin, 'POST', `/api/reembolsos/${novo.id}/decisao`, { resultado: 'APROVADO', versao: novo.versao })).status, 403);
  assert.ok(ok(await chamar(P.diretora, 'GET', '/api/aprovacoes')).reembolsos.some((x) => x.id === novo.id));
  ok(await chamar(P.diretora, 'POST', `/api/reembolsos/${novo.id}/decisao`, { resultado: 'APROVADO', versao: novo.versao }));
  // Solicitante sem projeto não pede reembolso.
  assert.equal((await chamar(P.sol, 'POST', '/api/reembolsos', { centro_id: ctx.lava.id, despesas: [] })).status, 403);
});

test('compra com frete pago à parte: cada um com quem pagou, comprovante e reembolso próprio', async () => {
  const c2 = ctx.compra2; // produto pago pelo funcionário 7 (já tem o reembolso dele)
  const antes = ok(await chamar(P.sup, 'GET', '/api/compras?aba=todas')).find((x) => x.id === c2.id);
  // Pago por funcionário: o comprovante é obrigatório (vai no reembolso).
  assert.equal((await chamar(P.sup, 'POST', `/api/compras/${c2.id}/despesas`, { tipo: 'FRETE', valor: 15, quem_paga: 'FUNCIONARIO', funcionario_id: 5 })).status, 400);
  const comp = await anexo(P.sup, 'COMPROVANTE');
  const frete = ok(await chamar(P.sup, 'POST', `/api/compras/${c2.id}/despesas`, {
    tipo: 'FRETE', descricao: 'Retirada na loja', valor: '15,00', quem_paga: 'FUNCIONARIO', funcionario_id: 5, comprovante_id: comp.id,
  }), 201);
  assert.ok(frete.reembolso_id);
  const re = ok(await chamar(P.fin, 'GET', `/api/reembolsos/${frete.reembolso_id}`));
  assert.equal(re.favorecido_id, 5);
  assert.equal(re.compra_id, c2.id);
  assert.equal(Number(re.total), 15);
  assert.equal(re.despesas[0].documento_id, comp.id);
  // A compra continua com o reembolso do produto e ganha o do frete: dois reembolsos separados.
  const doGerente = ok(await chamar(P.gerente, 'GET', '/api/aprovacoes')).reembolsos;
  assert.ok(doGerente.some((x) => x.id === frete.reembolso_id));
  // Outra despesa paga pela Empresa: sem reembolso, entra em Contas a pagar só com a parte dela.
  const emb = ok(await chamar(P.sup, 'POST', `/api/compras/${c2.id}/despesas`, { tipo: 'OUTRO', descricao: 'Embalagem', valor: 7, quem_paga: 'EMPRESA' }), 201);
  assert.equal(emb.reembolso_id, null);
  const depois = ok(await chamar(P.sup, 'GET', '/api/compras?aba=todas')).find((x) => x.id === c2.id);
  assert.equal(Number(depois.valor_total), Number(antes.valor_total) + 22);
  assert.equal(depois.despesas.length, 2);
  assert.equal(Number(depois.valor_empresa), 7);
  const aPagar = ok(await chamar(P.fin, 'GET', '/api/financeiro/compras')).find((x) => x.id === c2.id);
  assert.equal(Number(aPagar.total), 7);
  // O Financeiro paga só a parte da Empresa (sem exigir a NFe do produto, que o funcionário pagou).
  const pg = await anexo(P.fin, 'COMPROVANTE');
  assert.equal((await chamar(P.fin, 'POST', `/api/compras/${c2.id}/pagamentos`, { valor: 8, comprovante_id: pg.id })).status, 400);
  ok(await chamar(P.fin, 'POST', `/api/compras/${c2.id}/pagamentos`, { valor: 7, comprovante_id: pg.id }), 201);
  assert.ok(!ok(await chamar(P.fin, 'GET', '/api/financeiro/compras')).some((x) => x.id === c2.id));
  // Compra paga pela Empresa com frete pago por funcionário: a Empresa deve só o produto.
  const c1 = ctx.compra1;
  const comp2 = await anexo(P.sup, 'COMPROVANTE');
  ok(await chamar(P.sup, 'POST', `/api/compras/${c1.id}/despesas`, { tipo: 'FRETE', valor: 30, quem_paga: 'FUNCIONARIO', funcionario_id: 7, comprovante_id: comp2.id }), 201);
  const c1d = ok(await chamar(P.sup, 'GET', '/api/compras?aba=todas')).find((x) => x.id === c1.id);
  assert.equal(Number(c1d.valor_empresa), 600);
  assert.ok(ok(await chamar(P.fin, 'GET', '/api/financeiro/compras?aba=pagas')).some((x) => x.id === c1.id));
});

test('reembolso: o Financeiro pede correção; quem pediu corrige e ele volta para aprovação', async () => {
  const [d1, d2] = [await anexo(P.gerente, 'COMPROVANTE'), await anexo(P.gerente, 'COMPROVANTE')];
  const r = ok(await chamar(P.gerente, 'POST', '/api/reembolsos', {
    centro_id: ctx.lava.id, despesas: [
      { data: '2026-01-06', descricao: 'Almoço com fornecedor', categoria: 'Alimentação', valor: 80, documento_id: d1.id },
      { data: '2026-01-06', descricao: 'Almoço com fornecedor (repetido)', categoria: 'Alimentação', valor: 80, documento_id: d2.id },
    ],
  }), 201);
  // Só o Financeiro pede correção, com o motivo.
  assert.equal((await chamar(P.diretora, 'POST', `/api/reembolsos/${r.id}/correcao`, { tipo: 'VALOR', motivo: 'x', versao: r.versao })).status, 403);
  assert.equal((await chamar(P.fin, 'POST', `/api/reembolsos/${r.id}/correcao`, { tipo: 'VALOR', motivo: '', versao: r.versao })).status, 400);
  ok(await chamar(P.fin, 'POST', `/api/reembolsos/${r.id}/correcao`, { tipo: 'VALOR', motivo: 'A nota fiscal é de R$ 85,00 e a segunda despesa está em dobro', versao: r.versao }));
  const emCorrecao = ok(await chamar(P.gerente, 'GET', `/api/reembolsos/${r.id}`));
  assert.equal(emCorrecao.estado, 'CORRECAO');
  assert.match(emCorrecao.decisoes.at(-1).motivo, /^Valor diferente da nota fiscal: /);
  assert.ok(ok(await chamar(P.gerente, 'GET', '/api/notificacoes')).some((n) => n.titulo.includes('pediu correção')));
  // Sai da fila de quem aprova enquanto está em correção.
  assert.ok(!ok(await chamar(P.diretora, 'GET', '/api/aprovacoes')).reembolsos.some((x) => x.id === r.id));
  // Quem pediu corrige: troca o valor e o comprovante da primeira e tira a repetida.
  const novoDoc = await anexo(P.gerente, 'COMPROVANTE');
  const [a] = emCorrecao.despesas;
  assert.equal((await chamar(P.sol, 'POST', `/api/reembolsos/${r.id}/corrigir`, { versao: emCorrecao.versao, despesas: [{ ...a }] })).status, 403);
  ok(await chamar(P.gerente, 'POST', `/api/reembolsos/${r.id}/corrigir`, {
    versao: emCorrecao.versao, observacoes: 'Valor da nota e despesa repetida tirada',
    despesas: [{ id: a.id, data: '2026-01-06', descricao: a.descricao, categoria: a.categoria, valor: '85,00', documento_id: novoDoc.id }],
  }));
  const corrigido = ok(await chamar(P.gerente, 'GET', `/api/reembolsos/${r.id}`));
  assert.equal(corrigido.estado, 'AGUARDANDO_APROVACAO');
  assert.equal(corrigido.despesas.length, 1);
  assert.equal(Number(corrigido.despesas[0].valor), 85);
  assert.equal(corrigido.despesas[0].documento_id, novoDoc.id);
  assert.ok(ok(await chamar(P.diretora, 'GET', '/api/aprovacoes')).reembolsos.some((x) => x.id === r.id));
  // Duplicado: depois da correção pedida, quem pediu cancela.
  ok(await chamar(P.fin, 'POST', `/api/reembolsos/${r.id}/correcao`, { tipo: 'DUPLICADA', motivo: 'Já pago no REE anterior', versao: corrigido.versao }));
  const dup = ok(await chamar(P.gerente, 'GET', `/api/reembolsos/${r.id}`));
  ok(await chamar(P.gerente, 'POST', `/api/reembolsos/${r.id}/cancelar`, { motivo: 'Era duplicado', versao: dup.versao }));
  assert.equal(ok(await chamar(P.gerente, 'GET', `/api/reembolsos/${r.id}`)).estado, 'CANCELADO');
});

test('recebimento, inspeção com defeito e entrada no estoque por unidade', async () => {
  const c2 = ctx.compra2;
  // Primeiro a nota fiscal, depois a chegada: sem a NF anexada, não registra.
  const semNota = await chamar(P.sup, 'POST', `/api/compras/${c2.id}/recebimentos`, { quantidade: 3, precisa_inspecao: true, inspetor_id: 6 });
  assert.equal(semNota.status, 400);
  assert.match(semNota.corpo.erro, /nota fiscal/);
  ok(await chamar(P.sup, 'POST', `/api/compras/${c2.id}/documentos`, { anexos: [(await anexo(P.sup, 'NFE')).id] }));
  // Recebimento não passa do saldo comprado.
  assert.equal((await chamar(P.sup, 'POST', `/api/compras/${c2.id}/recebimentos`, { quantidade: 4 })).status, 400);
  // Suprimentos decide se precisa de inspeção: dizendo que sim, precisa escolher quem inspeciona.
  assert.equal((await chamar(P.sup, 'POST', `/api/compras/${c2.id}/recebimentos`, { quantidade: 3, precisa_inspecao: true })).status, 400);
  ok(await chamar(P.sup, 'POST', `/api/compras/${c2.id}/recebimentos`, { quantidade: 3, precisa_inspecao: true, inspetor_id: 6 }), 201);
  const pend = ok(await chamar(P.est, 'GET', '/api/inspecoes?minhas=1'));
  const ins = pend.find((x) => x.compra_id === c2.id);
  assert.ok(ins);
  const locais = ok(await chamar(P.est, 'GET', '/api/locais'));
  // 3 controladores: 2 aprovados (TEC, uma linha por unidade), 1 com defeito para troca.
  const r = ok(await chamar(P.est, 'POST', `/api/inspecoes/${ins.id}/concluir`, {
    versao: ins.versao, aprovada: 2, tratativa: 'TROCA', observacoes: 'Uma unidade com carcaça trincada',
    classificacao: 'TEC', local_id: locais[0].id, series: ['CTRL-001', ''], centro_destino_id: ctx.lava.id,
  }));
  assert.equal(r.estoque.length, 2);
  assert.match(r.estoque[0].codigo, /^TEC-CONCAR-\d{4}$/);
  assert.equal(r.sem_serie, 1);
  ctx.estoqueTec = r.estoque[0];
  const compra = ok(await chamar(P.sup, 'GET', `/api/itens/${ctx.pedido.itens[1].id}`)).compras[0];
  assert.equal(compra.situacao, 'PARCIAL');
  // Reposição chega e completa a entrega.
  ok(await chamar(P.sup, 'POST', `/api/compras/${c2.id}/recebimentos`, { quantidade: 1, inspetor_id: 6 }), 201);
  const ins2 = ok(await chamar(P.est, 'GET', '/api/inspecoes')).find((x) => x.compra_id === c2.id);
  // Série nunca se repete.
  assert.equal((await chamar(P.est, 'POST', `/api/inspecoes/${ins2.id}/concluir`, {
    versao: ins2.versao, aprovada: 1, classificacao: 'TEC', local_id: locais[0].id, series: ['CTRL-001'],
  })).status, 409);
  ok(await chamar(P.est, 'POST', `/api/inspecoes/${ins2.id}/concluir`, {
    versao: ins2.versao, aprovada: 1, classificacao: 'TEC', local_id: locais[0].id, series: ['CTRL-002'],
  }));
  assert.equal(ok(await chamar(P.sup, 'GET', `/api/itens/${ctx.pedido.itens[1].id}`)).compras[0].situacao, 'ENTREGUE');
});

test('baixa de estoque: unidade inteira, etiqueta obrigatória e estorno', async () => {
  const estoque = ok(await chamar(P.est, 'GET', '/api/estoque'));
  const cabo = estoque.find((e) => e.codigo.startsWith('CON-CABRED'));
  assert.equal(cabo.codigo, 'CON-CABRED-0001');
  assert.equal(cabo.saldo, 120);
  // NAB exige etiqueta para consumível.
  assert.equal((await chamar(P.est, 'POST', `/api/estoque/${cabo.id}/baixas`, { quantidade: 10, centro_id: ctx.nab.id, versao: cabo.versao })).status, 400);
  const b = ok(await chamar(P.est, 'POST', `/api/estoque/${cabo.id}/baixas`, { quantidade: 10, centro_id: ctx.nab.id, etiquetado: true, versao: cabo.versao }), 201);
  assert.match(b.observacao, /^ETIQUETADO PARA O PROJETO: NAB/);
  // Acima do saldo é recusado.
  const cabo2 = ok(await chamar(P.est, 'GET', `/api/estoque/${cabo.id}`));
  assert.equal(cabo2.saldo, 110);
  assert.equal((await chamar(P.est, 'POST', `/api/estoque/${cabo.id}/baixas`, { quantidade: 500, centro_id: ctx.nab.id, etiquetado: true, versao: cabo2.versao })).status, 400);
  // Estorno devolve o saldo sem apagar a baixa.
  ok(await chamar(P.est, 'POST', `/api/estoque/movimentos/${b.id}/estorno`, { motivo: 'Lançado no projeto errado' }), 201);
  assert.equal((await chamar(P.est, 'POST', `/api/estoque/movimentos/${b.id}/estorno`, { motivo: 'De novo' })).status, 409);
  const cabo3 = ok(await chamar(P.est, 'GET', `/api/estoque/${cabo.id}`));
  assert.equal(cabo3.saldo, 120);
  assert.equal(cabo3.movimentos.length, 3);
  // Unidade com manutenção: só baixa inteira.
  const tec = ok(await chamar(P.est, 'GET', `/api/estoque/${ctx.estoqueTec.id}`));
  ok(await chamar(P.est, 'POST', `/api/estoque/${tec.id}/baixas`, { quantidade: 1, centro_id: ctx.lava.id, versao: tec.versao }), 201);
  // Quem não é do Estoque não dá baixa.
  assert.equal((await chamar(P.sol, 'POST', `/api/estoque/${cabo.id}/baixas`, { quantidade: 1, centro_id: ctx.nab.id, versao: cabo3.versao })).status, 403);
});

test('fechamento da lista prevista: revisão V01, Gerente e Diretor, recusa gera V02', async () => {
  // NAB não tem responsável: o Gerente fecha a lista.
  const f1 = ok(await chamar(P.gerente, 'POST', `/api/projetos/${ctx.nab.id}/fechamentos`, {}), 201);
  assert.equal(f1.revisao, 1);
  const mats = ok(await chamar(P.gerente, 'GET', `/api/projetos/${ctx.nab.id}/materiais`));
  // Em aprovação, os itens ficam bloqueados.
  assert.equal((await chamar(P.gerente, 'PUT', `/api/materiais/${mats[0].id}`, { ...mats[0], motivo: 'mudar quantidade', versao: mats[0].versao })).status, 400);
  ok(await chamar(P.gerente, 'POST', `/api/fechamentos/${f1.id}/decisao`, { resultado: 'RECUSADO', motivo: 'Faltou o inversor', versao: f1.versao }));
  const f2 = ok(await chamar(P.gerente, 'POST', `/api/projetos/${ctx.nab.id}/fechamentos`, {}), 201);
  assert.equal(f2.revisao, 2);
  const a = ok(await chamar(P.gerente, 'POST', `/api/fechamentos/${f2.id}/decisao`, { resultado: 'APROVADO', versao: f2.versao }));
  assert.equal((await chamar(P.gerente, 'POST', `/api/fechamentos/${f2.id}/decisao`, { resultado: 'APROVADO', versao: a.versao })).status, 403);
  ok(await chamar(P.diretora, 'POST', `/api/fechamentos/${f2.id}/decisao`, { resultado: 'APROVADO', versao: a.versao }));
  assert.equal(ok(await chamar(P.gerente, 'GET', `/api/projetos/${ctx.nab.id}`)).situacao_lista, 'APROVADA');
});

test('pedido avulso de área passa só pelo Gestor antes da cotação; Gestor troca o centro', async () => {
  const centros = ok(await chamar(P.sol, 'GET', '/api/centros'));
  const manut = centros.find((c) => c.nome === 'Manutenção');
  const oper = centros.find((c) => c.nome === 'Operação');
  const ped = ok(await chamar(P.sol, 'POST', '/api/pedidos', {
    centro_id: manut.id, itens: [{ nome: 'Óleo 2T', categoria: 'Consumíveis', unidade: 'l', quantidade: 2.5, preco_estimado: 40, frete: 0, link_referencia: 'https://loja.exemplo/oleo', descricao: 'Para teste', data_desejada: '2030-02-01', prioridade: 'MEDIA' }],
  }), 201);
  assert.match(ped.codigo, /^PED-A\d{2}-\d{4}$/);
  const it = ped.itens[0];
  assert.equal(it.estado, 'AGUARDANDO_NECESSIDADE');
  const tro = ok(await chamar(P.gerente, 'POST', `/api/itens/${it.id}/centro`, { centro_id: oper.id, motivo: 'É da operação', versao: it.versao }));
  ok(await chamar(P.gerente, 'POST', '/api/itens/decisoes', { decisoes: [{ item_id: it.id, versao: tro.versao, resultado: 'APROVADO' }] }));
  const det = ok(await chamar(P.sol, 'GET', `/api/itens/${it.id}`));
  assert.equal(det.estado, 'NAO_ENVIADO');
  assert.equal(det.centro_id, oper.id);
  // Quem fez o pedido cancela o pedido inteiro enquanto nada foi comprado; Suprimentos também.
  ok(await chamar(P.sol, 'POST', `/api/pedidos/${ped.id}/cancelar`, { motivo: 'Desistiu da compra' }));
  assert.equal((await chamar(P.sup, 'POST', `/api/pedidos/${ped.id}/cancelar`, { motivo: 'De novo' })).status, 400);
  // Com compra feita, o solicitante não cancela (precisa de Suprimentos).
  assert.notEqual((await chamar(P.sol, 'POST', `/api/pedidos/${ctx.pedido.id}/cancelar`, { motivo: 'Desistiu' })).status, 200);
  // Pedido com pagamento: Suprimentos não cancela; o ADM vê na prévia que essa compra fica registrada.
  assert.equal((await chamar(P.sup, 'POST', `/api/pedidos/${ctx.pedido.id}/cancelar`, { motivo: 'Teste de trava' })).status, 400);
  const prev = ok(await chamar(P.adm, 'GET', `/api/pedidos/${ctx.pedido.id}/efeitos-cancelamento`)).efeitos;
  assert.ok(prev.some((e) => e.startsWith('Mantém a compra')), JSON.stringify(prev));
});

test('voucher, realizado, painel, busca, avisos, indicadores e exportação', async () => {
  const vouchers = ok(await chamar(P.fin, 'GET', '/api/vouchers'));
  const v = vouchers.find((x) => x.codigo === 'PRJ-103');
  assert.ok(v.saldo != null && v.disponivel > 0);
  assert.equal(vouchers.find((x) => x.codigo === 'PRJ-101').saldo, null); // LAVA não tem voucher
  // Vigência nova não reescreve o passado.
  const antiga = await chamar(P.fin, 'POST', `/api/vouchers/${v.centro_id}/vigencias`, { inicio: '2020-01-01', credito_mensal: 1, motivo: 'reajuste antigo' });
  assert.equal(antiga.status, 400);
  assert.match(antiga.corpo.erro, /passado não é reescrito/);
  // Números do projeto: o Gerente vê; o Responsável (Solicitante) não.
  const res = ok(await chamar(P.gerente, 'GET', `/api/projetos/${ctx.lava.id}/resumo`));
  assert.ok(res.por_categoria.length > 0);
  const proj = ok(await chamar(P.gerente, 'GET', '/api/projetos')).find((p) => p.id === ctx.lava.id);
  assert.ok(proj.realizado > 0);
  assert.equal((await chamar(P.sol, 'GET', `/api/projetos/${ctx.lava.id}/resumo`)).status, 403);
  assert.equal(ok(await chamar(P.sol, 'GET', '/api/projetos')).find((p) => p.id === ctx.lava.id).realizado, null);
  const painel = ok(await chamar(P.sup, 'GET', '/api/painel'));
  assert.ok('para_cotar' in painel.pendencias);
  const notif = ok(await chamar(P.gerente, 'GET', '/api/notificacoes'));
  assert.ok(notif.length > 0);
  const busca = ok(await chamar(P.sup, 'GET', '/api/busca?q=CABRED'));
  assert.ok(busca.some((b) => b.tipo === 'Estoque'));
  const ind = ok(await chamar(P.adm, 'GET', '/api/indicadores'));
  assert.ok(ind.por_estado.length > 0);
  assert.equal(ind.periodo, '12');
  assert.ok(ind.resumo.realizado > 0);
  assert.ok(Math.abs(ind.resumo.realizado - (ind.resumo.previsto + ind.resumo.imprevisto + ind.resumo.area + ind.resumo.estoque)) < 0.01);
  const lava = ind.projetos.find((x) => x.id === ctx.lava.id);
  assert.ok(Number(lava.orcado) > 0 && Number(lava.realizado) > 0);
  assert.ok(ind.tempos.some((x) => x.etapa === 'COMERCIAL_DIRETOR'));
  assert.ok('total' in ind.comprometido);
  for (const meses of ['3', '6', 'todos']) assert.equal(ok(await chamar(P.adm, 'GET', `/api/indicadores?meses=${meses}`)).periodo, meses);
  assert.equal((await chamar(P.sol, 'GET', '/api/indicadores')).status, 403);
  const exp = await fetch(`${base}/api/exportar/estoque`, { headers: { Cookie: `dev_email=${P.est}` } });
  const bytes = Buffer.from(await exp.arrayBuffer());
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.ok(bytes.toString('utf8', 3).startsWith('ID;Nome'));
  const emails = ok(await chamar(P.adm, 'GET', '/api/emails'));
  assert.ok(emails.length > 0);
  await enviarLembretes();
});

test('histórico e auditoria registram as decisões', async () => {
  const h = ok(await chamar(P.sup, 'GET', `/api/historico/item/${ctx.pedido.itens[0].id}`));
  assert.ok(h.length > 0);
  const det = ok(await chamar(P.sup, 'GET', `/api/itens/${ctx.pedido.itens[0].id}`));
  assert.ok(det.decisoes.some((d) => d.etapa === 'COMERCIAL_DIRETOR' && d.resultado === 'APROVADO'));
});

test('Acessos: excluir pessoa sem histórico apaga; com histórico, sai da lista e perde o acesso', async () => {
  const novo = ok(await chamar(P.adm, 'POST', '/api/usuarios', { email: 'excluir.teste@innomaker.test', nome: 'Excluir Teste', permissoes: [] }), 201);
  assert.equal((await chamar(P.adm, 'DELETE', `/api/usuarios/${novo.id}`, {})).status, 400); // sem motivo
  assert.equal(ok(await chamar(P.adm, 'DELETE', `/api/usuarios/${novo.id}`, { motivo: 'Cadastro feito por engano' })).apagado, true);
  assert.ok(!ok(await chamar(P.adm, 'GET', '/api/usuarios')).some((u) => u.id === novo.id));
  // Com histórico (favorecida de um reembolso): o cadastro fica, fora da lista e sem acesso.
  const email = 'historico.teste@innomaker.test';
  const pessoa = ok(await chamar(P.adm, 'POST', '/api/usuarios', { email, nome: 'Com Histórico', permissoes: [] }), 201);
  const doc = await anexo(P.gerente, 'COMPROVANTE');
  ok(await chamar(P.gerente, 'POST', '/api/reembolsos', {
    centro_id: ctx.lava.id, favorecido_id: pessoa.id, despesas: [{ data: '2026-01-05', descricao: 'Táxi', categoria: 'Transporte', valor: 20, documento_id: doc.id }],
  }), 201);
  assert.equal(ok(await chamar(P.adm, 'DELETE', `/api/usuarios/${pessoa.id}`, { motivo: 'Saiu da empresa' })).apagado, false);
  assert.ok(!ok(await chamar(P.adm, 'GET', '/api/usuarios')).some((u) => u.id === pessoa.id));
  assert.equal((await chamar(email, 'GET', '/api/me')).status, 403);
  // Ninguém exclui o próprio acesso.
  const adm = ok(await chamar(P.adm, 'GET', '/api/me')).usuario;
  assert.equal((await chamar(P.adm, 'DELETE', `/api/usuarios/${adm.id}`, { motivo: 'teste' })).status, 400);
});
