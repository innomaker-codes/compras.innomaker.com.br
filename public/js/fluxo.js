// Fluxograma de compra: da solicitação à compra, e depois da compra (entrega e pagamento).
// Desenhado a partir das regras do sistema (src/routes/pedidos.js, compras.js, financeiro.js):
// se uma regra mudar lá, este desenho precisa mudar junto.
import { h, seguro, painel } from './ui.js';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const LH = 16; // altura de cada linha de texto

// Quem faz a etapa (a cor do bloco). "dec" = decisão neutra; "fim" = início ou fim.
const PAPEIS = {
  sol: 'Solicitante', apr: 'Gerente, Gestor ou Diretor', sup: 'Suprimentos', fin: 'Financeiro', est: 'Estoque e inspeção',
};

// Texto em várias linhas, centrado verticalmente em y. classes: [primeira linha, demais].
function texto(x, y, conteudo, classes = ['fx-t1', 'fx-t2'], ancora = 'middle') {
  const ls = conteudo.split('\n');
  const y0 = y - ((ls.length - 1) * LH) / 2;
  return ls.map((l, i) => `<text class="${classes[i === 0 ? 0 : 1]}" text-anchor="${ancora}" x="${x}" y="${y0 + i * LH}">${esc(l)}</text>`).join('');
}
const caixa = (x, y, w, hh, t, papel) => `<g class="fx-no fx-${papel}"><rect x="${x - w / 2}" y="${y - hh / 2}" width="${w}" height="${hh}" rx="8"></rect>${texto(x, y, t)}</g>`;
const oval = (x, y, w, hh, t) => `<g class="fx-no fx-fim"><rect x="${x - w / 2}" y="${y - hh / 2}" width="${w}" height="${hh}" rx="${hh / 2}"></rect>${texto(x, y, t)}</g>`;
const losango = (x, y, w, hh, t, papel) => `<g class="fx-no fx-${papel}"><polygon points="${x},${y - hh / 2} ${x + w / 2},${y} ${x},${y + hh / 2} ${x - w / 2},${y}"></polygon>${texto(x, y, t)}</g>`;
// Seta por uma sequência de pontos; ponta = false para linha que só se junta a outra.
const seta = (pts, ponta = true) => `<polyline class="fx-seta" points="${pts.map((p) => p.join(',')).join(' ')}"${ponta ? ' marker-end="url(#fx-ponta)"' : ''}></polyline>`;
const rotulo = (x, y, t, ancora = 'start') => texto(x, y, t, ['fx-rot', 'fx-rot'], ancora);
const nota = (x, y, t, ancora = 'start') => texto(x, y, t, ['fx-nota', 'fx-nota'], ancora);

const svg = (w, hh, titulo, conteudo) => `<svg class="fx" viewBox="0 0 ${w} ${hh}" role="img" aria-label="${esc(titulo)}">
  <defs><marker id="fx-ponta" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="fx-ponta"></path></marker></defs>
  ${conteudo}</svg>`;

// ---------- 1) Da solicitação à compra ----------
function antesDaCompra() {
  const C = 500; const L = 190; const R = 810;
  return svg(1000, 1200, 'Fluxo da solicitação à compra', [
    oval(C, 40, 340, 52, 'Solicitante faz a solicitação\nMinhas › Solicitações › Solicitar compra'),
    seta([[C, 66], [C, 104]]),
    losango(C, 150, 260, 88, 'Que item é?', 'dec'),
    seta([[370, 150], [L, 150], [L, 236]]), rotulo(282, 140, 'Área', 'middle'),
    seta([[C, 194], [C, 234]]), rotulo(C + 10, 214, 'Projeto'),
    seta([[630, 150], [R, 150], [R, 236]]), rotulo(718, 140, 'Projeto', 'middle'),

    caixa(L, 270, 250, 64, 'Item de área\ncentro de custo de uma área', 'sol'),
    caixa(C, 270, 260, 72, 'Item de projeto fora da lista\nnão previsto, acima do aprovado\nou projeto com voucher', 'sol'),
    caixa(R, 270, 250, 64, 'Material da lista prevista\naprovada, dentro do aprovado', 'sol'),

    // Aprovação da necessidade.
    seta([[L, 302], [L, 350]]),
    losango(L, 400, 240, 100, 'Gestor da área\naprova a\nnecessidade?', 'apr'),
    seta([[C, 306], [C, 350]]),
    losango(C, 400, 240, 96, 'Gerente aprova\na necessidade?', 'apr'),

    // Cotação.
    seta([[L, 450], [L, 650], [340, 650]]), rotulo(L + 10, 560, 'aprova'),
    seta([[C, 448], [C, 622]]), rotulo(C + 10, 535, 'aprova'),
    nota(C - 14, 535, 'o Diretor não aprova\nantes da cotação', 'end'),
    seta([[R, 302], [R, 642], [660, 642]]), rotulo(R + 12, 470, 'vai direto\npara a cotação'),
    caixa(C, 660, 320, 72, 'Cotação · Suprimentos\npropostas dos fornecedores e escolha\nde uma, com justificativa', 'sup'),

    // Aprovação comercial.
    seta([[C, 696], [C, 740]]),
    losango(C, 790, 250, 96, 'Gerente ou Gestor\naprova a cotação?', 'apr'),
    seta([[C, 838], [C, 870]]), rotulo(C + 10, 856, 'aprova'),
    nota(C - 14, 852, 'até a alçada (Configurações):\naprovado sem o Diretor', 'end'),
    losango(C, 920, 250, 96, 'Diretor aprova\na cotação?', 'apr'),
    // Pedir alteração na cotação: volta para Suprimentos.
    seta([[625, 790], [720, 790]], false),
    seta([[625, 920], [720, 920], [720, 676], [660, 676]]),
    rotulo(732, 820, 'pedir alteração:\nnova cotação\n(ou volta ao solicitante)'),

    // Aprovado para compra.
    seta([[C, 968], [C, 1016]]), rotulo(C + 10, 992, 'aprova'),
    caixa(C, 1050, 300, 64, 'Aprovado para compra\nSuprimentos › Comprar', 'sup'),
    // Trocar fornecedor ou reajuste: volta para a aprovação comercial.
    seta([[350, 1050], [300, 1050], [300, 790], [375, 790]]),
    rotulo(290, 900, 'trocar fornecedor\nou pedir reajuste:\nvolta para a aprovação,\nque vê o que mudou', 'end'),
    nota(662, 1050, 'valor acima do aprovado:\nGerente e Diretor são avisados'),

    seta([[C, 1082], [C, 1130]]),
    oval(C, 1160, 330, 52, 'Compra registrada\nsegue em “Depois da compra”'),
  ].join(''));
}

// ---------- 2) Depois da compra: entrega e pagamento ----------
function depoisDaCompra() {
  return svg(1120, 830, 'Fluxo depois da compra: entrega e pagamento', [
    oval(560, 40, 300, 52, 'Compra registrada\nSuprimentos › Comprar'),
    seta([[560, 66], [560, 96]], false), seta([[170, 96], [830, 96]], false),
    seta([[170, 96], [170, 112]]), seta([[830, 96], [830, 110]]),
    rotulo(300, 86, 'Entrega', 'middle'), rotulo(700, 86, 'Pagamento', 'middle'),

    // Entrega.
    caixa(170, 150, 240, 72, 'Acompanhamento\nprevisão de entrega, rastreio,\nem transporte', 'sup'),
    seta([[170, 186], [170, 242]]),
    caixa(170, 280, 240, 72, 'Chegada registrada\nSuprimentos ou Estoque;\no inspetor é avisado', 'est'),
    nota(298, 222, 'chegada parcial: a compra fica\n“parcial” até chegar o resto'),
    seta([[170, 316], [170, 362]]),
    losango(170, 410, 230, 92, 'Inspeção:\ntudo certo?', 'est'),
    seta([[285, 410], [333, 410]]), rotulo(309, 400, 'não', 'middle'),
    caixa(430, 410, 190, 110, 'Com defeito\ntroca: nova chegada\ndevolução: valor volta\nnova cotação: volta\npara a Cotação', 'est'),
    seta([[430, 355], [430, 280], [292, 280]]), rotulo(440, 318, 'troca'),
    seta([[170, 456], [170, 511]]), rotulo(180, 484, 'sim'),
    caixa(170, 545, 240, 64, 'Entra no estoque\nou baixa direta no projeto', 'est'),
    seta([[170, 577], [170, 632]]),
    oval(170, 660, 240, 52, 'Entregue\nsolicitante avisado'),

    // Pagamento.
    losango(830, 155, 220, 86, 'Quem pagou?', 'dec'),
    seta([[830, 198], [830, 220], [700, 220], [700, 236]]), rotulo(765, 212, 'empresa', 'middle'),
    seta([[940, 155], [960, 155], [960, 232]]), rotulo(968, 190, 'funcionário'),
    caixa(700, 270, 220, 64, 'Contas a pagar\nFinanceiro', 'fin'),
    seta([[700, 302], [700, 352]]),
    losango(700, 400, 220, 96, 'Tem nota fiscal\ne boleto (se for\nboleto)?', 'fin'),
    seta([[700, 448], [700, 498]]), rotulo(710, 474, 'não'),
    caixa(700, 540, 220, 80, 'Financeiro pede NF/boleto\nSuprimentos anexa;\no Financeiro é avisado', 'fin'),
    seta([[590, 540], [562, 540], [562, 400], [588, 400]]), rotulo(554, 500, 'anexado', 'end'),
    seta([[810, 400], [834, 400], [834, 670], [812, 670]]), rotulo(818, 388, 'sim'),
    caixa(700, 670, 220, 64, 'Pagamento registrado\ncom comprovante', 'fin'),
    seta([[700, 702], [700, 752]]),
    oval(700, 780, 220, 52, 'Compra paga'),

    // Funcionário pagou: reembolso.
    caixa(960, 270, 220, 72, 'Reembolso gerado\no Gerente do centro aprova', 'fin'),
    seta([[960, 306], [960, 366]]),
    caixa(960, 400, 220, 64, 'Financeiro paga\no funcionário', 'fin'),
    seta([[960, 432], [960, 492]]),
    oval(960, 520, 220, 52, 'Reembolsado'),
    nota(960, 582, 'reembolso recusado: a compra\ncontinua contando no projeto', 'middle'),
  ].join(''));
}

const legenda = () => h`<div class="fx-legenda">
  ${Object.entries(PAPEIS).map(([k, r]) => h`<span><i class="fx-cor fx-${k}"></i>${r}</span>`)}
  <span><i class="fx-forma fx-forma-oval"></i>Início ou fim</span>
  <span><i class="fx-forma fx-forma-losango"></i>Decisão</span>
</div>`;

const regras = () => h`<ul class="lista-simples fx-regras">
  <li><strong>Em toda aprovação:</strong> Aprovar segue; Recusar encerra o item; Pedir alteração devolve o item. Na necessidade, ele volta ao solicitante, que corrige e reenvia. Na cotação, quem aprova escolhe: Suprimentos refaz a cotação ou o solicitante corrige.</li>
  <li><strong>Antes da cotação só o Gerente (ou Gestor) aprova.</strong> Gerente e depois Diretor aprovam na cotação. Cotação até o valor da alçada (ADM › Configurações) é aprovada só pelo Gerente.</li>
  <li><strong>Substituto nas férias:</strong> durante o período cadastrado, o substituto também aprova no lugar do titular, e a decisão fica registrada como substituto.</li>
  <li><strong>Quem pede é o próprio Gerente (ou Gestor) do centro:</strong> a aprovação da necessidade é dispensada e o item vai direto para a cotação. A da cotação continua.</li>
  <li><strong>Projeto:</strong> a lista prevista é aprovada antes pelo Gerente e pelo Diretor (revisões V01, V02…). Material dessa lista, dentro do aprovado, vai direto para a cotação.</li>
  <li><strong>Projeto com voucher</strong> não tem lista de materiais: os itens passam pela aprovação da necessidade, e o gasto sai do saldo do voucher.</li>
  <li><strong>Sem Gerente, Gestor ou Diretor ativo no centro:</strong> o item não fica parado em silêncio; o ADM é avisado para corrigir o cadastro.</li>
  <li><strong>Teto de gastos do projeto:</strong> nada é bloqueado; quando o realizado passa do teto, Gerente, Diretor e ADM são avisados.</li>
</ul>`;

// Versão em texto, para leitura em tela pequena ou por leitor de tela.
const emTexto = () => h`<details class="ver-tabela"><summary>Ver o fluxo em texto</summary><ol class="fx-texto">
  <li>O solicitante faz a solicitação (Minhas › Solicitações › Solicitar compra).</li>
  <li>Aprovação da necessidade: item de área, pelo Gestor da área; item de projeto fora da lista (não previsto, acima do aprovado ou projeto com voucher), pelo Gerente. O Diretor não aprova nesta etapa. Material da lista prevista aprovada, dentro do aprovado, pula esta etapa.</li>
  <li>Cotação (Suprimentos): propostas dos fornecedores e escolha de uma, com justificativa.</li>
  <li>Aprovação comercial: Gerente (ou Gestor) e depois Diretor. Pedir alteração volta para nova cotação ou para o solicitante.</li>
  <li>Aprovado para compra (Suprimentos › Comprar). Trocar o fornecedor ou pedir reajuste volta para a aprovação comercial, que vê o que já estava aprovado e o que mudou.</li>
  <li>Compra registrada. Valor acima do aprovado avisa o Gerente e o Diretor.</li>
  <li>Entrega: acompanhamento (previsão, rastreio), chegada, inspeção. Tudo certo: entra no estoque (ou baixa direta no projeto) e o solicitante é avisado. Com defeito: troca, devolução do valor ou nova cotação.</li>
  <li>Pagamento pela empresa: Contas a pagar (Financeiro). Sem nota fiscal ou boleto, o Financeiro pede a Suprimentos, que anexa. Pagamento registrado com comprovante.</li>
  <li>Pago pelo funcionário: reembolso gerado, aprovado pelo Gerente do centro e pago pelo Financeiro.</li>
</ol></details>`;

export function abrirFluxoCompra() {
  return painel({
    titulo: 'Fluxo de compra',
    descricao: 'Da solicitação ao pagamento: quem faz cada etapa e o que acontece em cada decisão.',
    largo: true,
    corpo: h`${legenda()}
      <h3 class="fx-titulo">1. Da solicitação à compra</h3>
      <div class="fx-rolagem">${seguro(antesDaCompra())}</div>
      <h3 class="fx-titulo">2. Depois da compra: entrega e pagamento</h3>
      <div class="fx-rolagem">${seguro(depoisDaCompra())}</div>
      <h3 class="fx-titulo">Regras que valem em todo o fluxo</h3>
      ${regras()}
      ${emTexto()}`,
  });
}
