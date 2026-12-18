// Registro único das telas do Sistema Integrado Innomaker.
import * as cadastros from './telas/cadastros.js';
import { projetos, projeto, dashboard } from './telas/materiais.js';
import { solicitar, aprovacoes, minhas, pedido, cotacoes, comprar, acompanhamento, inspecoes, consulta } from './telas/compras.js';
import { estoque, estoqueItem, etiquetas } from './telas/estoque.js';
import { reembolsos, centrosGastos } from './telas/financeiro.js';
import { inicio, indicadores, emails } from './telas/painel.js';
import { manual } from './telas/manual.js';
import {painelRh} from './telas/rh-painel.js';
import {pedidosGestaoRh} from './telas/rh-pedidos.js';
import { calendarioRh } from './telas/rh-calendario.js';
import {creditosRh} from './telas/rh-creditos.js';
import {manualBancoRh} from './telas/rh-manual.js';
import {conexaoGoogleRh} from './telas/rh-google.js';
import { emprestimosLava } from './telas/emprestimos.js';
import { importacoes } from './telas/importacoes.js';
import { reembolso } from './telas/reembolso.js';
import * as manutencao from './telas/manutencao.js';
import * as fin from './telas/fin.js';
import * as finBancos from './telas/fin-bancos.js';
import * as finPlan from './telas/fin-planejamento.js';
import * as finRel from './telas/fin-relatorios.js';
import { finAtivos } from './telas/fin-ativos.js';
import { finAcertos } from './telas/fin-acertos.js';
import * as finCfg from './telas/fin-config.js';
import * as finControles from './telas/fin-controles.js';
import { contasPagar, caixaBancos, visaoAntiga } from './telas/financeiro-unificado.js';
import { h, estado, pode } from './ui.js';
import { navegacaoFinanceiro, atalhoFinanceiro } from './financeiro-nav.js';

// Financeiro oficial: compras e reembolsos preservam as telas e os registros de origem.
const veFinanceiro = () => Boolean(estado.usuario?.adm || pode('financeiro'));
const TOPO_FINANCEIRO = h`<div class="fin-topo"><span data-perfil-fin></span></div>`;
const financeiroOficial = (tela, rota) => ({
  ...tela, menu: atalhoFinanceiro(rota), ver: veFinanceiro,
  async montar(el, params) {
    el.innerHTML = `${TOPO_FINANCEIRO}${navegacaoFinanceiro(rota)}<div data-tela-fin></div>`;
    finCfg.barraPerfil(el.querySelector('[data-perfil-fin]'));
    return tela.montar(el.querySelector('[data-tela-fin]'), params);
  },
});
// Endereço antigo de uma tela juntada a outra: o roteador leva à tela única (parametros: o que a antiga
// já escolhia, como a aba "Minhas" das inspeções).
const leva = (destino, parametros = '') => ({ titulo: '', redireciona: destino, parametros });
// Cadastros financeiros administrados pelo ADM.
const cadastroFinanceiro = (tela) => ({
  ...tela, adm: true,
  async montar(el, params) {
    return tela.montar(el, params);
  },
});
import { faq } from './telas/faq.js';
import * as eng from './telas/engenharia.js';
import * as rh from './telas/rh.js';
import { planilhaHoras } from './telas/planilha-horas.js';
import { tarefas } from './telas/tarefas.js';
import { disponibilidade } from './telas/disponibilidade.js';
import { projetoEquipe, projetoDisponibilidade } from './telas/projeto-equipe.js';

export const PAGINAS = {
  'rh-calendario': calendarioRh,
  'rh-painel':painelRh,'rh-pedidos':pedidosGestaoRh,'rh-creditos':creditosRh,'rh-manual':manualBancoRh,'rh-google':conexaoGoogleRh,
  financeiro: financeiroOficial(finRel.finPainel, 'fin-painel'),
  'clientes-fornecedores': cadastroFinanceiro(finCfg.finPessoas),
  clientes: cadastroFinanceiro(finCfg.finPessoas),
  inicio, projetos, projeto, dashboard, solicitar, aprovacoes, minhas, pedido, cotacoes, comprar,
  acompanhamento, consulta,
  // Uma tela por assunto, para todos (cada pessoa vê o que é seu ou de que cuida). Os endereços antigos levam a elas.
  // Calendário e Inspeções saíram do menu (09/12/2026): o Calendário é uma aba de Tarefas e as inspeções
  // pendentes são cartões do quadro de Tarefas; a tela completa de Inspeções continua (aberta pelo quadro).
  calendario: leva('tarefas', 'aba=calendario'), inspecoes: { ...inspecoes, menu: 'tarefas' },
  'calendario-geral': leva('tarefas', 'aba=calendario'), 'manutencao-calendario': leva('tarefas', 'aba=calendario'),
  'inspecoes-geral': leva('inspecoes'), 'minhas-inspecoes': leva('tarefas'),
  // Engenharia › Disponibilidade (da Central de RH antiga): Gerentes e Diretores dos centros, RH e ADM.
  disponibilidade,
  // Projetos › Funcionários e Disponibilidade (15/12/2026): a equipe de cada projeto e departamento com voucher.
  'projeto-equipe': projetoEquipe, 'projeto-disponibilidade': projetoDisponibilidade,
  // Vouchers ficam em Centros de custo › Gastos, vouchers e tetos.
  vouchers: leva('centros-gastos'),
  pagamentos: financeiroOficial(contasPagar, 'pagamentos'), reembolsos: financeiroOficial(reembolsos, 'reembolsos'),
  // Meus reembolsos agora é a aba Reembolsos de Solicitações; o endereço antigo continua abrindo.
  'meus-reembolsos': minhas, reembolso,
  estoque, 'estoque-item': estoqueItem, etiquetas, indicadores, emails, manual, faq,
  'emprestimos-lava': emprestimosLava,
  'financeiro-teste': leva('financeiro'),
  'fin-painel': financeiroOficial(finRel.finPainel, 'fin-painel'),
  'fin-pagar': financeiroOficial(visaoAntiga(contasPagar, 'origem', 'todas'), 'pagamentos'),
  'fin-receber': financeiroOficial(fin.finReceber, 'fin-receber'),
  'fin-acertos': financeiroOficial(finAcertos, 'fin-acertos'),
  'fin-baixas': financeiroOficial(visaoAntiga(caixaBancos, 'visao', 'liquidacoes'), 'fin-bancos'),
  'fin-transferencias': financeiroOficial(finBancos.finTransferencias, 'fin-transferencias'),
  'fin-aprovacoes': { ...visaoAntiga(aprovacoes, 'tipo', 'pagamentos'), menu: 'aprovacoes', ver: veFinanceiro },
  'fin-bancos': financeiroOficial(caixaBancos, 'fin-bancos'),
  'fin-extrato': financeiroOficial(finBancos.finExtrato, 'fin-extrato'),
  'fin-conciliacao': financeiroOficial(finBancos.finConciliacao, 'fin-conciliacao'),
  'fin-regras': financeiroOficial(finBancos.finRegras, 'fin-regras'),
  'fin-comprovantes': financeiroOficial(visaoAntiga(caixaBancos, 'visao', 'arquivos'), 'fin-bancos'),
  'fin-fluxo': financeiroOficial(finPlan.finFluxo, 'fin-fluxo'),
  'fin-projetos': financeiroOficial(finPlan.finProjetos, 'fin-projetos'),
  'fin-orcamento': financeiroOficial(finPlan.finOrcamento, 'fin-orcamento'),
  'fin-previsto': financeiroOficial(finPlan.finPrevisto, 'fin-previsto'),
  'fin-controle-gastos': financeiroOficial(finControles.finControleGastos, 'fin-controle-gastos'),
  'fin-despesas-fixas': financeiroOficial(finControles.finDespesasFixas, 'fin-despesas-fixas'),
  'fin-controle-projetos': financeiroOficial(finControles.finControleProjetos, 'fin-controle-projetos'),
  'fin-controle-receitas': financeiroOficial(finControles.finControleReceitas, 'fin-controle-receitas'),
  'fin-dre': financeiroOficial(finRel.finDre, 'fin-dre'),
  'fin-aging': financeiroOficial(finRel.finAging, 'fin-aging'),
  'fin-resultado': financeiroOficial(finRel.finResultado, 'fin-resultado'),
  'fin-razao': financeiroOficial(finRel.finRazao, 'fin-razao'),
  'fin-cadastros': financeiroOficial(fin.finCadastros, 'fin-cadastros'),
  'fin-ativos': financeiroOficial(finAtivos, 'fin-ativos'),
  'fin-config': financeiroOficial(finCfg.finConfig, 'fin-config'),
  // Centros de custo: uma tela com duas abas (Gastos, vouchers e tetos; Cadastro), no menu do Financeiro e do ADM.
  centros: cadastros.centros, 'centros-gastos': centrosGastos, fornecedores: cadastros.fornecedores, locais: cadastros.locais,
  listas: cadastros.listas, acessos: cadastros.acessos, configuracoes: cadastros.configuracoes,
  'clientes-fornecedores-teste': leva('clientes'),
  auditoria: cadastros.auditoria,
  importacoes,
  // Manutenção
  // Minhas › Manutenção virou a aba Manutenção de Solicitações (o endereço antigo e o QR continuam abrindo).
  'minhas-manutencoes': leva('minhas', 'tipo=manutencao'), manutencao: manutencao.manutencaoOms, om: manutencao.om, equipamento: manutencao.equipamento,
  'manutencao-ativos': manutencao.manutencaoAtivos, 'manutencao-planos': manutencao.manutencaoPlanos,
  'manutencao-indicadores': manutencao.manutencaoIndicadores, 
  // FAQ e manual da manutenção viraram o FAQ e o Manual do site inteiro; os endereços antigos continuam abrindo.
  'manutencao-faq': faq, 'manutencao-manual': manual,
  // Engenharia: cronogramas (Gantt, quadro, lista) e HH dos projetos (Financeiro). Feriados (17/12/2026): no Calendário.
  // Cronogramas saiu do menu: a lista é Engenharia › Projetos (cada projeto tem a aba Cronograma).
  cronogramas: leva('projetos'), cronograma: eng.cronograma, feriados: leva('tarefas', 'aba=calendario'),
  // Tarefas: as do cronograma e as avulsas de cada pessoa. "Minhas tarefas" (antigo) leva para cá.
  tarefas, 'minhas-tarefas': leva('tarefas'),
  'fin-hh': { ...eng.finHH, menu: 'fin-hh', ver: veFinanceiro },
  // RH: a Central de RH (grupo Grupo_RH) e o Meu RH de cada pessoa; as horas nos projetos ficam no Meu RH.
  funcionarios: { ...rh.rh, menu: 'funcionarios', ver: () => pode('rh') },
  'planilha-horarios': {
    titulo: 'Planilha de horários', menu: 'planilha-horarios', ver: () => pode('rh'), entidades: ['rh'],
    montar: (el, params) => planilhaHoras(el, params, { titulo: 'Planilha de horários' }),
  },
  'banco-horas': rh.bancoHoras,
  rh: { ...rh.rh, menu: 'funcionarios', ver: () => pode('rh') },
  'meu-rh': { ...rh.meuRh, menu: 'banco-horas' }, horas: leva('meu-rh', 'aba=horas'),
};
