// Financeiro teste · Bancos: contas bancárias (movimentos, conciliação, checkpoints), transferências,
// importar extrato, conciliação, regras automáticas e comprovantes.
import {
  api, h, avisar, formulario, dialogoEnvio, tabela, acoes, aoClicar, aoDigitar, cabecalho, abas, numeros, moeda, dataBR, normal,
  selo, confirmar, campoHtml, selecionados, hojeISO,
} from '../ui.js';
import { STATUS, FORMAS, TIPOS_CONTA, opcoesDe, somaMeses, centavos, contasPlano, centrosSim, pessoasSim, TIPOS_PESSOA, NOME_PESSOA, contasBancarias, analiticas } from './fin-comum.js';

// ---------------- Contas bancárias e movimentos ----------------
export const finBancos = {
  titulo: 'Contas bancárias', entidades: ['fin_teste'],
  async montar(el, params) {
    let contaId = params?.get('id') || '';
    let contas = [];
    let movs = [];
    const desenhar = async () => {
      contas = await contasBancarias();
      if (!contaId && contas.length) contaId = String(contas[0].id);
      movs = contaId ? await api(`/api/fin/movimentos?conta_bancaria_id=${contaId}`) : [];
      const c = contas.find((x) => String(x.id) === contaId);
      el.innerHTML = h`${cabecalho('Contas bancárias', 'Saldo = saldo inicial + entradas − saídas. Transferência entre contas próprias não é receita nem despesa.',
        h`<button class="btn" data-acao="transferir">Transferência</button><button class="btn" data-acao="avulso">Lançamento avulso</button><button class="btn btn-principal" data-acao="nova">Nova conta</button>`)}
        ${tabela({ linhas: contas, vazio: 'Nenhuma conta ainda.', classeLinha: (x) => (String(x.id) === contaId ? 'selecionada' : ''), colunas: [
          { titulo: 'Conta', valor: (x) => h`<button type="button" class="link" data-acao="abrir" data-id="${x.id}"><strong>${x.nome}</strong></button><span class="sub">${TIPOS_CONTA[x.tipo]} · ${x.conta_codigo}${x.banco ? ` · ${x.banco} ${x.agencia} ${x.numero}` : ''}${x.ativo ? '' : ' · desativada'}</span>` },
          { titulo: 'Saldo inicial', classe: 'num', valor: (x) => h`${moeda(x.saldo_inicial)}<span class="sub">${dataBR(x.abertura_data)}</span>` },
          { titulo: 'Saldo atual', classe: 'num', valor: (x) => moeda(x.saldo) },
          { titulo: '', valor: (x) => acoes([], [{ acao: 'editar', id: x.id, rotulo: 'Editar / corrigir saldo inicial' }]) },
        ] })}
        ${c ? h`<section class="bloco"><h2>Movimentos: ${c.nome}</h2>${tabela({ linhas: movs, vazio: 'Sem movimentos.', colunas: [
          { titulo: 'Data', valor: (m) => dataBR(m.data) },
          { titulo: 'Descrição', valor: (m) => h`${m.descricao}<span class="sub">${{ ABERTURA: 'Saldo inicial', BAIXA: 'Baixa', AVULSO: `Avulso · ${m.conta_codigo} ${m.conta_nome}`, TRANSFERENCIA: 'Transferência', ESTORNO: 'Estorno' }[m.tipo]}${m.estornado ? ' · estornado' : ''}</span>` },
          { titulo: 'Valor', classe: 'num', valor: (m) => h`<span class="${Number(m.valor) < 0 ? 'texto-perigo' : ''}">${moeda(m.valor)}</span>` },
          { titulo: 'Saldo', classe: 'num', valor: (m) => moeda(m.saldo) },
          { titulo: '', valor: (m) => (m.tipo === 'AVULSO' && !m.estornado ? acoes([], [{ acao: 'estornarMov', id: m.id, rotulo: 'Estornar', perigo: true }]) : '') },
        ] })}</section>` : ''}`.toString();
    };
    const opcoesContas = () => contas.filter((x) => x.ativo).map((x) => ({ valor: x.id, rotulo: x.nome }));
    aoClicar(el, {
      abrir: async (idC) => { contaId = idC; await desenhar(); },
      nova: () => formulario({
        titulo: 'Nova conta bancária ou caixa', descricao: 'O saldo inicial entra uma vez, na data de abertura no sistema, e não é receita.',
        campos: [
          { nome: 'nome', rotulo: 'Nome', obrigatorio: true, max: 120, largo: true }, { nome: 'tipo', rotulo: 'Tipo', tipo: 'select', vazio: false, opcoes: opcoesDe(Object.entries(TIPOS_CONTA)) },
          { nome: 'banco', rotulo: 'Banco', max: 80 }, { nome: 'agencia', rotulo: 'Agência', max: 20 }, { nome: 'numero', rotulo: 'Conta', max: 30 },
          { nome: 'abertura_data', rotulo: 'Data de abertura no sistema', tipo: 'data', obrigatorio: true }, { nome: 'saldo_inicial', rotulo: 'Saldo inicial nessa data', tipo: 'moeda' },
        ],
        valores: { abertura_data: hojeISO(), tipo: 'CORRENTE' },
        aoEnviar: async (d, opId) => { const r = await api('/api/fin/contas-bancarias', { metodo: 'POST', opId, dados: { ...d, saldo_inicial: d.saldo_inicial || 0 } }); contaId = String(r.id); avisar('Conta criada.'); await desenhar(); return r; },
      }),
      editar: (idC) => {
        const x = contas.find((c) => String(c.id) === idC);
        return formulario({
          titulo: `Editar ${x.nome}`, descricao: 'Mudar o saldo inicial ou a data estorna a abertura anterior e lança a nova (pede motivo).',
          campos: [
            { nome: 'nome', rotulo: 'Nome', obrigatorio: true, max: 120, largo: true }, { nome: 'banco', rotulo: 'Banco', max: 80 }, { nome: 'agencia', rotulo: 'Agência', max: 20 }, { nome: 'numero', rotulo: 'Conta', max: 30 },
            { nome: 'abertura_data', rotulo: 'Data de abertura', tipo: 'data', obrigatorio: true }, { nome: 'saldo_inicial', rotulo: 'Saldo inicial', tipo: 'moeda' },
            { nome: 'ativo', rotulo: 'Conta ativa', tipo: 'checkbox' }, { nome: 'motivo', rotulo: 'Motivo (obrigatório se mudar saldo ou data)', max: 500, largo: true },
          ],
          valores: x,
          aoEnviar: async (d, opId) => { const r = await api(`/api/fin/contas-bancarias/${x.id}`, { metodo: 'PUT', opId, dados: { ...d, saldo_inicial: d.saldo_inicial || 0, versao: x.versao } }); avisar('Conta alterada.'); await desenhar(); return r; },
        });
      },
      avulso: async () => {
        const [plano, areas, projetos] = await Promise.all([contasPlano(), centrosSim('AREA'), centrosSim('PROJETO')]);
        return formulario({
          titulo: 'Lançamento avulso', descricao: 'Tarifa, rendimento, IOF… que não têm título. Sai ou entra no caixa e vai para a conta escolhida.',
          campos: [
            { nome: 'conta_bancaria_id', rotulo: 'Conta bancária', tipo: 'select', vazio: false, opcoes: opcoesContas() },
            { nome: 'sentido', rotulo: 'Sentido', tipo: 'select', vazio: false, opcoes: opcoesDe([['SAIDA', 'Saída'], ['ENTRADA', 'Entrada']]) },
            { nome: 'data', rotulo: 'Data', tipo: 'data', obrigatorio: true }, { nome: 'valor', rotulo: 'Valor', tipo: 'moeda', obrigatorio: true },
            { nome: 'conta_id', rotulo: 'Conta do plano', tipo: 'select', obrigatorio: true, largo: true, opcoes: analiticas(plano) },
            { nome: 'area_id', rotulo: 'Área', tipo: 'select', vazio: 'Nenhuma', opcoes: areas }, { nome: 'projeto_id', rotulo: 'Projeto', tipo: 'select', vazio: 'Nenhum', opcoes: projetos },
            { nome: 'descricao', rotulo: 'Descrição', obrigatorio: true, max: 200, largo: true },
          ],
          valores: { conta_bancaria_id: contaId, data: hojeISO() },
          aoEnviar: async (d, opId) => { const r = await api('/api/fin/movimentos', { metodo: 'POST', opId, dados: d }); avisar('Lançado.'); await desenhar(); return r; },
        });
      },
      transferir: () => formulario({
        titulo: 'Transferência entre contas próprias', descricao: 'Sai de uma conta e entra na outra. Não é receita nem despesa.',
        campos: [
          { nome: 'origem_id', rotulo: 'De', tipo: 'select', vazio: false, opcoes: opcoesContas() }, { nome: 'destino_id', rotulo: 'Para', tipo: 'select', vazio: false, opcoes: opcoesContas() },
          { nome: 'data', rotulo: 'Data', tipo: 'data', obrigatorio: true }, { nome: 'valor', rotulo: 'Valor', tipo: 'moeda', obrigatorio: true }, { nome: 'descricao', rotulo: 'Descrição', max: 200, largo: true },
        ],
        valores: { origem_id: contaId, data: hojeISO() },
        aoEnviar: async (d, opId) => { const r = await api('/api/fin/transferencias', { metodo: 'POST', opId, dados: d }); avisar('Transferência registrada.'); await desenhar(); return r; },
      }),
      estornarMov: (idM) => confirmar({ titulo: 'Estornar movimento', descricao: 'Lança o movimento inverso; o original fica no histórico.', perigo: true, motivo: true, botao: 'Estornar',
        aoEnviar: async (m, opId) => { const r = await api(`/api/fin/movimentos/${idM}/estornar`, { metodo: 'POST', opId, dados: { motivo: m } }); avisar('Estornado.'); await desenhar(); return r; } }),
    });
    await desenhar();
    return { recarregar: desenhar };
  },
};

const emConstrucao = (titulo) => ({
  titulo, entidades: ['fin_teste'],
  async montar(el) { el.innerHTML = h`${cabecalho(titulo, 'Em construção.')}`.toString(); },
});
export const finTransferencias = emConstrucao('Transferências');
export const finExtrato = emConstrucao('Importar extrato');
export const finConciliacao = emConstrucao('Conciliação');
export const finRegras = emConstrucao('Regras automáticas');
export const finComprovantes = emConstrucao('Comprovantes');
