// Financeiro teste · Bancos: contas bancárias (movimentos, conciliação, checkpoints), transferências,
// importar extrato, conciliação, regras automáticas e comprovantes.
import {
  api, h, avisar, formulario, dialogoEnvio, tabela, acoes, aoClicar, aoDigitar, cabecalho, abas, numeros, moeda, dataBR, normal,
  selo, confirmar, campoHtml, selecionados, hojeISO, seguro,
} from '../ui.js';
import { STATUS, FORMAS, TIPOS_CONTA, opcoesDe, somaMeses, centavos, contasPlano, centrosSim, pessoasSim, TIPOS_PESSOA, NOME_PESSOA, contasBancarias, analiticas } from './fin-comum.js';
import { lerArquivo, linkArquivo } from './fin-comum.js';
import { montarRelatorio, obterRelatorio, colunaMoeda } from './fin-visuais.js';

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

export const finTransferencias = {
  titulo: 'Transferências', entidades: ['fin_teste'],
  async montar(el) {
    const contas = (await contasBancarias()).filter((c) => c.ativo).map((c) => ({ valor: c.id, rotulo: c.nome }));
    return montarRelatorio(el, {
      titulo: 'Transferências', descricao: 'Movimentações entre contas próprias. O dinheiro muda de conta sem gerar receita ou despesa.', valores: {},
      acoes: h`<button class="btn btn-principal" data-acao="nova">Nova transferência</button>`, carregar: obterRelatorio('transferencias'),
      renderizar: (r) => tabela({ linhas: r, vazio: 'Nenhuma transferência. Cadastre pelo menos duas contas para começar.', colunas: [
        { titulo: 'Data', valor: (t) => dataBR(t.data) }, { titulo: 'De', valor: (t) => t.origem_nome }, { titulo: 'Para', valor: (t) => t.destino_nome },
        { titulo: 'Descrição', valor: (t) => t.descricao }, colunaMoeda('valor', 'Valor'),
        { titulo: 'Situação', valor: (t) => t.estornada_em ? 'Estornada' : 'Registrada' },
        { titulo: '', valor: (t) => t.estornada_em ? '' : h`<button class="btn btn-pequeno" data-acao="estornar" data-id="${t.id}">Estornar</button>` },
      ] }),
      linhasCSV: (r) => r, colunasCSV: [{ titulo: 'Data', valor: (r) => r.data }, { titulo: 'De', valor: (r) => r.origem_nome }, { titulo: 'Para', valor: (r) => r.destino_nome }, { titulo: 'Valor', valor: (r) => r.valor }],
      aoAcao: {
        nova: ({ recarregar }) => {
          if (contas.length < 2) return avisar('Cadastre pelo menos duas contas bancárias.', 'erro');
          return formulario({ titulo: 'Transferência entre contas próprias', campos: [
            { nome: 'origem_id', rotulo: 'De', tipo: 'select', vazio: false, opcoes: contas }, { nome: 'destino_id', rotulo: 'Para', tipo: 'select', vazio: false, opcoes: contas },
            { nome: 'data', rotulo: 'Data', tipo: 'data', obrigatorio: true }, { nome: 'valor', rotulo: 'Valor', tipo: 'moeda', obrigatorio: true }, { nome: 'descricao', rotulo: 'Descrição', max: 200 }],
          valores: { data: hojeISO(), destino_id: contas[1].valor }, aoEnviar: async (d, opId) => { const r = await api('/api/fin/transferencias', { metodo: 'POST', opId, dados: d }); await recarregar(); return r; } });
        },
        estornar: ({ recarregar }, id) => confirmar({ titulo: 'Estornar transferência', descricao: 'Registra os movimentos inversos e mantém o histórico.', motivo: true,
          aoEnviar: async (m, opId) => { const r = await api(`/api/fin/transferencias/${id}/estornar`, { metodo: 'POST', opId, dados: { motivo: m } }); await recarregar(); return r; } }),
      },
    });
  },
};

export const finExtrato = {
  titulo: 'Importar extrato', entidades: ['fin_teste'],
  async montar(el) {
    const [contas, modelos] = await Promise.all([contasBancarias(), api('/api/fin/extratos/modelos')]);
    return montarRelatorio(el, {
      titulo: 'Importar extrato', descricao: 'Confira a prévia de um OFX ou CSV antes de importar. A importação não cria pagamentos: ela alimenta a conciliação. Reimportações são verificadas para evitar duplicidades.',
      valores: { conta_bancaria_id: contas[0]?.id || '' }, filtros: [['conta_bancaria_id', 'Conta', 'select', [['', 'Todas as contas'], ...contas.map((c) => [c.id, c.nome])]]],
      acoes: h`<button class="btn btn-principal" data-acao="importar">Importar OFX / CSV</button><a class="btn" href="#/fin-conciliacao">Conciliar</a>`,
      carregar: obterRelatorio('extratos'),
      renderizar: (r) => tabela({ linhas: r, vazio: 'Nenhum extrato importado. CSV genérico: Data;Descrição;Valor. Saídas devem ter sinal negativo.', colunas: [
        { titulo: 'Conta', valor: (r) => r.conta_nome }, { titulo: 'Arquivo', valor: (r) => linkArquivo(r.arquivo_id, r.arquivo_nome) },
        { titulo: 'Período', valor: (r) => `${dataBR(r.periodo_de)} a ${dataBR(r.periodo_ate)}` },
        { titulo: 'Importadas', classe: 'num', valor: (r) => r.importadas }, { titulo: 'Duplicadas', classe: 'num', valor: (r) => r.duplicadas },
        { titulo: 'Saldo do banco', classe: 'num', valor: (r) => r.saldo_final == null ? 'Não informado' : moeda(r.saldo_final) },
      ] }),
      linhasCSV: (r) => r, colunasCSV: [{ titulo: 'Conta', valor: (r) => r.conta_nome }, { titulo: 'Arquivo', valor: (r) => r.arquivo_nome }, { titulo: 'Importadas', valor: (r) => r.importadas }, { titulo: 'Duplicadas', valor: (r) => r.duplicadas }],
      aoAcao: { importar: ({ valores, recarregar }) => {
        if (!contas.some((c) => c.ativo)) return avisar('Cadastre uma conta bancária ativa antes de importar.', 'erro');
        return dialogoEnvio({ titulo: 'Conferir extrato antes de importar', botao: 'Ver prévia', corpo: h`<div class="campos">
          ${campoHtml({ nome: 'conta_bancaria_id', rotulo: 'Conta de destino', tipo: 'select', vazio: false, opcoes: contas.filter((c) => c.ativo).map((c) => ({ valor: c.id, rotulo: c.nome })) }, valores.conta_bancaria_id)}
          ${campoHtml({ nome: 'modelo_id', rotulo: 'Modelo para CSV (OFX identifica os campos)', tipo: 'select', vazio: false, opcoes: modelos.map((m) => ({ valor: m.id, rotulo: m.nome })) })}
          <label class="campo largo">Arquivo OFX ou CSV (até 2 MB)<input type="file" name="extrato" accept=".ofx,.csv" required></label></div>
          <p>CSV genérico: Data;Descrição;Valor. Exemplo: 07/12/2026;Tarifa bancária;-25,00.</p>`,
        aoEnviar: async (form) => {
          const f = form.elements.extrato.files[0];
          if (!f || f.size > 2 * 1024 * 1024) throw new Error('Escolha um extrato de até 2 MB.');
          const dados = { ...(await lerArquivo(f)), conta_bancaria_id: form.elements.conta_bancaria_id.value, modelo_id: form.elements.modelo_id.value };
          const previa = await api('/api/fin/extratos/previa', { metodo: 'POST', dados });
          const banco = contas.find((c) => String(c.id) === dados.conta_bancaria_id);
          return dialogoEnvio({ titulo: `Importar em ${banco.nome}?`, botao: 'Confirmar importação',
            corpo: h`<p><strong>${previa.quantidade} transações</strong> de ${dataBR(previa.periodo_de)} a ${dataBR(previa.periodo_ate)}. Conta informada no arquivo: ${previa.conta_arquivo || 'não informada'}.</p>
              <p>Confira se o arquivo pertence à conta escolhida. Abaixo, até 50 linhas da prévia.</p>${tabela({ linhas: previa.itens, colunas: [
                { titulo: 'Data', valor: (r) => dataBR(r.data) }, { titulo: 'Descrição', valor: (r) => r.descricao }, colunaMoeda('valor', 'Valor com sinal'),
              ] })}`,
            aoEnviar: async (_form, opId) => { const r = await api('/api/fin/extratos/importar', { metodo: 'POST', opId, dados }); avisar(`${r.importadas} transações importadas; ${r.duplicadas} duplicadas.`); await recarregar(); return r; },
          });
        } });
      } },
    });
  },
};

export const finConciliacao = {
  titulo: 'Conciliação bancária', entidades: ['fin_teste'],
  async montar(el) {
    const contas = await contasBancarias();
    const valores = { conta_bancaria_id: contas[0]?.id || '', status: 'PENDENTE', de: `${hojeISO().slice(0, 4)}-01-01`, ate: hojeISO() };
    return montarRelatorio(el, {
      titulo: 'Conciliação bancária', descricao: 'Compare o extrato do banco com os movimentos já registrados. Conciliar vincula os registros e não movimenta dinheiro novamente. Sugestões usam mesmo valor e até três dias de diferença.',
      valores, filtros: [['conta_bancaria_id', 'Conta', 'select', contas.map((c) => [c.id, c.nome])], ['de', 'De', 'date'], ['ate', 'Até', 'date'], ['status', 'Situação', 'select', [['PENDENTE', 'Pendentes'], ['CONCILIADO', 'Conciliados'], ['INVESTIGAR', 'Investigar'], ['IGNORADO', 'Ignorados'], ['', 'Todos']]]],
      acoes: h`<a class="btn" href="#/fin-extrato">Importar extrato</a><button class="btn" data-acao="fechar">Fechar período</button>`,
      carregar: async (p) => p.get('conta_bancaria_id') ? api(`/api/fin/conciliacao?${p}`) : { itens: [], movimentos: [], checkpoints: [], fechamentos: [], resumo: { pendentes: 0, conciliados: 0, investigar: 0 } },
      renderizar: (r) => h`${numeros([['Pendentes', r.resumo.pendentes], ['Conciliados', r.resumo.conciliados], ['Em investigação', r.resumo.investigar]])}
        ${tabela({ linhas: r.itens.filter((i) => !valores.status || i.status === valores.status), vazio: 'Nada nesta situação. Importe um extrato ou escolha outro filtro.', colunas: [
          { titulo: 'Data', valor: (i) => dataBR(i.data) }, { titulo: 'Banco', valor: (i) => h`${i.descricao}${i.observacao ? h`<span class="sub">${i.observacao}</span>` : ''}${i.regra ? h`<span class="sub">Regra: ${i.regra.nome}</span>` : ''}` },
          colunaMoeda('valor', 'Valor'), { titulo: 'Situação', valor: (i) => i.status },
          { titulo: 'Correspondência', valor: (i) => i.status === 'CONCILIADO' ? 'Vinculado ao movimento' : i.sugestoes.length === 1 ? '1 movimento com mesmo valor' : i.sugestoes.length ? `${i.sugestoes.length} possibilidades: confira` : 'Sem correspondência por valor e data' },
          { titulo: '', valor: (i) => i.status === 'CONCILIADO' ? h`<button class="btn btn-pequeno" data-acao="desfazer" data-id="${i.id}">Desfazer</button>` : h`
            <button class="btn btn-pequeno" data-acao="conciliar" data-id="${i.id}">Conciliar</button><button class="btn btn-pequeno" data-acao="situacao" data-id="${i.id}">Revisar situação</button>` },
        ] })}
        <section class="bloco"><h2>Conferência de saldos informados pelo banco</h2>${tabela({ linhas: r.checkpoints, vazio: 'O arquivo não informou saldo. No fechamento você poderá informar o saldo do banco.', colunas: [
          { titulo: 'Data', valor: (c) => dataBR(c.data) }, colunaMoeda('saldo_banco', 'Banco'), colunaMoeda('saldo_erp', 'Sistema'),
          { titulo: 'Diferença', classe: 'num', valor: (c) => moeda(Number(c.saldo_banco) - Number(c.saldo_erp)) },
        ] })}</section><section class="bloco"><h2>Fechamentos</h2>${tabela({ linhas: r.fechamentos, vazio: 'Nenhum período fechado.', colunas: [
          { titulo: 'Até', valor: (f) => dataBR(f.ate) }, colunaMoeda('saldo_erp', 'Saldo conferido'),
          { titulo: 'Situação', valor: (f) => f.reaberto_em ? 'Reaberto' : 'Fechado' },
          { titulo: '', valor: (f) => f.reaberto_em ? '' : h`<button class="btn btn-pequeno" data-acao="reabrir" data-id="${f.id}">Reabrir</button>` },
        ] })}</section><p class="sub">São exibidos até 1.000 itens recentes e 2.000 movimentos disponíveis. Os contadores consideram todo o extrato da conta.</p>`,
      linhasCSV: (r) => r.itens.filter((i) => !valores.status || i.status === valores.status), colunasCSV: [{ titulo: 'Data', valor: (i) => i.data }, { titulo: 'Descrição', valor: (i) => i.descricao }, { titulo: 'Valor', valor: (i) => i.valor }, { titulo: 'Situação', valor: (i) => i.status }],
      aoAcao: {
        conciliar: ({ dados, recarregar }, id) => {
          const it = dados.itens.find((i) => String(i.id) === id);
          return dialogoEnvio({ titulo: `Conciliar: ${moeda(it.valor)}`, botao: 'Confirmar vínculo',
            corpo: h`<p>${dataBR(it.data)} · ${it.descricao}</p><p>Selecione os movimentos cuja soma com sinal corresponde exatamente ao extrato. Se falta registrar um pagamento, faça a baixa em Contas a pagar ou receber e depois volte aqui.</p>
              ${tabela({ linhas: dados.movimentos, vazio: 'Sem movimentos disponíveis. Registre o pagamento, recebimento ou lançamento avulso primeiro.', colunas: [
                { titulo: 'Vincular', valor: (m) => h`<input type="checkbox" name="movimento_ids" value="${m.id}" aria-label="Vincular ${m.descricao}" ${it.sugestoes.length === 1 && it.sugestoes[0] === m.id ? seguro('checked') : ''}>` },
                { titulo: 'Data', valor: (m) => dataBR(m.data) }, { titulo: 'Movimento', valor: (m) => m.descricao }, colunaMoeda('valor', 'Valor'),
              ] })}`,
            aoEnviar: async (form, opId) => { const r = await api(`/api/fin/conciliacao/${id}/vincular`, { metodo: 'POST', opId, dados: { versao: it.versao, movimento_ids: [...form.querySelectorAll('[name="movimento_ids"]:checked')].map((x) => x.value) } }); await recarregar(); return r; },
          });
        },
        desfazer: ({ dados, recarregar }, id) => confirmar({ titulo: 'Desfazer conciliação', descricao: 'Desfaz apenas o vínculo. O movimento financeiro permanece registrado.', motivo: true,
          aoEnviar: async (motivo, opId) => { const r = await api(`/api/fin/conciliacao/${id}/desfazer`, { metodo: 'POST', opId, dados: { motivo, versao: dados.itens.find((i) => String(i.id) === id).versao } }); await recarregar(); return r; } }),
        situacao: ({ dados, recarregar }, id) => formulario({ titulo: 'Revisar item do extrato', campos: [
          { nome: 'status', rotulo: 'Situação', tipo: 'select', vazio: false, opcoes: opcoesDe([['PENDENTE', 'Pendente'], ['INVESTIGAR', 'Investigar'], ['IGNORADO', 'Ignorar (com motivo)']]) },
          { nome: 'motivo', rotulo: 'Motivo', tipo: 'textarea', max: 500 }],
        aoEnviar: async (d, opId) => { const r = await api(`/api/fin/conciliacao/${id}/status`, { metodo: 'POST', opId, dados: { ...d, versao: dados.itens.find((i) => String(i.id) === id).versao } }); await recarregar(); return r; } }),
        fechar: ({ valores, recarregar }) => formulario({ titulo: 'Fechar conciliação', descricao: 'Exige todos os itens resolvidos e saldo do sistema igual ao saldo informado do banco. Apenas o perfil Administrador pode fechar.',
          campos: [{ nome: 'ate', rotulo: 'Fechar até', tipo: 'data', obrigatorio: true }, { nome: 'saldo_banco', rotulo: 'Saldo do banco nessa data', tipo: 'moeda', obrigatorio: true }, { nome: 'observacao', rotulo: 'Observação', max: 500 }],
          valores: { ate: hojeISO() }, aoEnviar: async (d, opId) => { const r = await api('/api/fin/conciliacao/fechar-periodo', { metodo: 'POST', opId, dados: { ...d, conta_bancaria_id: valores.conta_bancaria_id } }); await recarregar(); return r; } }),
        reabrir: ({ recarregar }, id) => confirmar({ titulo: 'Reabrir conciliação', descricao: 'Libera o período deste fechamento. Apenas Administrador.', motivo: true,
          aoEnviar: async (motivo, opId) => { const r = await api(`/api/fin/conciliacao/fechamentos/${id}/reabrir`, { metodo: 'POST', opId, dados: { motivo } }); await recarregar(); return r; } }),
      },
    });
  },
};

export const finRegras = {
  titulo: 'Regras de identificação', entidades: ['fin_teste'],
  async montar(el) {
    const [contas, plano] = await Promise.all([contasBancarias(), contasPlano()]);
    return montarRelatorio(el, {
      titulo: 'Regras de identificação', descricao: 'Identifique descrições recorrentes no extrato e sugira uma categoria para revisão. As regras não criam pagamentos nem conciliam sem sua confirmação.',
      valores: {}, carregar: obterRelatorio('regras'), acoes: h`<button class="btn btn-principal" data-acao="nova">Nova regra</button>`,
      renderizar: (r) => tabela({ linhas: r, vazio: 'Crie uma regra para reconhecer tarifas, rendimentos ou outras descrições recorrentes.', colunas: [
        { titulo: 'Regra', valor: (r) => h`<strong>${r.nome}</strong><span class="sub">Descrição contém: ${r.texto}</span>` },
        { titulo: 'Categoria sugerida', valor: (r) => `${r.codigo || ''} ${r.conta_nome || 'Conferir título'}` },
        { titulo: 'Prioridade', classe: 'num', valor: (r) => r.prioridade }, { titulo: '', valor: (r) => h`<button class="btn btn-pequeno" data-acao="alternar" data-id="${r.id}">${r.ativo ? 'Desativar' : 'Ativar'}</button>` },
      ] }), linhasCSV: (r) => r, colunasCSV: [{ titulo: 'Regra', valor: (r) => r.nome }, { titulo: 'Trecho', valor: (r) => r.texto }, { titulo: 'Categoria', valor: (r) => r.conta_nome }],
      aoAcao: { nova: ({ recarregar }) => formulario({ titulo: 'Nova regra de identificação', campos: [
        { nome: 'nome', rotulo: 'Nome', obrigatorio: true }, { nome: 'texto', rotulo: 'Descrição do extrato contém', obrigatorio: true },
        { nome: 'conta_bancaria_id', rotulo: 'Conta bancária', tipo: 'select', vazio: 'Todas', opcoes: contas.map((c) => ({ valor: c.id, rotulo: c.nome })) },
        { nome: 'sentido', rotulo: 'Sentido', tipo: 'select', vazio: 'Ambos', opcoes: opcoesDe([['ENTRADA', 'Entrada'], ['SAIDA', 'Saída']]) },
        { nome: 'prioridade', rotulo: 'Prioridade (menor primeiro)', tipo: 'numero' },
        { nome: 'acao_conta_id', rotulo: 'Categoria sugerida', tipo: 'select', obrigatorio: true, opcoes: analiticas(plano) }], valores: { prioridade: 100 },
        aoEnviar: async (d, opId) => { const r = await api('/api/fin/regras', { metodo: 'POST', opId, dados: d }); await recarregar(); return r; } }),
      alternar: async ({ dados, recarregar }, id) => { const r = dados.find((r) => String(r.id) === id); await api(`/api/fin/regras/${id}`, { metodo: 'PUT', dados: { ativo: !r.ativo, versao: r.versao } }); await recarregar(); },
      },
    });
  },
};

export const finComprovantes = {
  titulo: 'Comprovantes', entidades: ['fin_teste'],
  async montar(el) {
    return montarRelatorio(el, { titulo: 'Comprovantes de pagamentos e recebimentos', descricao: 'Arquivos anexados às baixas da simulação. Registre pagamentos e recebimentos em Movimento para manter o comprovante ligado ao valor e aos títulos.',
      valores: {}, carregar: obterRelatorio('baixas'),
      renderizar: (r) => tabela({ linhas: r.filter((b) => b.comprovante_id), vazio: 'Nenhum comprovante anexado às baixas.', colunas: [
        { titulo: 'Baixa', valor: (b) => b.codigo }, { titulo: 'Data', valor: (b) => dataBR(b.data) }, { titulo: 'Conta', valor: (b) => b.conta_nome }, colunaMoeda('valor', 'Valor'),
        { titulo: 'Arquivo', valor: (b) => linkArquivo(b.comprovante_id, 'Abrir comprovante') },
        { titulo: 'Situação', valor: (b) => b.estornada_em ? 'Baixa estornada' : 'Registrado' },
      ] }), linhasCSV: (r) => r.filter((b) => b.comprovante_id), colunasCSV: [{ titulo: 'Baixa', valor: (b) => b.codigo }, { titulo: 'Data', valor: (b) => b.data }, { titulo: 'Valor', valor: (b) => b.valor }],
    });
  },
};
