// Visão geral do Financeiro teste, como um livro-caixa: a régua do caixa nos próximos 30 dias
// (o nível do saldo dia a dia, com o que entra e o que sai), o que fazer hoje e o resultado do mês.
import { api, h, moeda, cabecalho } from '../ui.js';
import { percentual } from './fin-visuais.js';

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const MESES_LONGOS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const num = (v) => Number(v || 0);
const valor = (v) => num(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const diaCurto = (iso) => `${Number(iso.slice(8, 10))} ${MESES[Number(iso.slice(5, 7)) - 1]}`;
const diaLongo = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

// Cada dia ocupa uma faixa de 10 unidades. O nível parte do caixa de hoje e muda em degrau no meio
// do dia em que algo entra ou sai (o atrasado conta hoje), alinhado com as barras logo abaixo.
// O zero sempre aparece, para o nível mostrar a distância real até faltar dinheiro.
const FAIXA = 10;
function reguaCaixa(p, caixa, animar) {
  const serie = p.serie, total = serie.length * FAIXA;
  const saldos = serie.map((s) => num(s.saldo));
  const topo = Math.max(0, caixa, ...saldos), fundo = Math.min(0, caixa, ...saldos), amplitude = topo - fundo || 1;
  const y = (v) => (6 + ((topo - v) / amplitude) * 88).toFixed(2);
  const centro = (i) => i * FAIXA + FAIXA / 2;
  const pos = (i) => ((centro(i) / total) * 100).toFixed(2);
  const degraus = saldos.map((v, i) => `L${centro(i)},${y(i ? saldos[i - 1] : caixa)} L${centro(i)},${y(v)}`).join(' ') + ` L${total},${y(saldos.at(-1))}`;
  const zero = y(0);
  const linha = `M0,${y(caixa)} ${degraus}`;
  const area = `M0,${zero} L0,${y(caixa)} ${degraus} L${total},${zero} Z`;
  // O rótulo do meio aponta o dia que importa: quando o caixa fica negativo (se hoje ainda não está)
  // ou, se nunca fica, o dia do menor saldo, quando ele é menor que hoje e não é o último dia.
  const iNeg = caixa >= 0 ? saldos.findIndex((v) => v < 0) : -1;
  const iMin = serie.findIndex((s) => s.data === p.minimo.data);
  const marca = iNeg >= 0 ? { i: iNeg, texto: iNeg ? `Fica negativo em ${diaCurto(serie[iNeg].data)}` : 'Fica negativo hoje', saldo: saldos[iNeg] }
    : iMin > 0 && iMin < serie.length - 1 && saldos[iMin] < caixa ? { i: iMin, texto: `Menor saldo em ${diaCurto(serie[iMin].data)}`, saldo: saldos[iMin] } : null;
  const movimento = Math.max(1, ...serie.flatMap((s) => [num(s.entrada), num(s.saida)]));
  const barra = (v) => Math.max(1.5, (num(v) / movimento) * 27).toFixed(2);
  const marcas = [0, 7, 14, 21, 28].filter((i) => i < serie.length);
  const resumo = `Caixa hoje ${moeda(caixa)}${marca ? `; ${marca.texto.toLowerCase()}: ${moeda(marca.saldo)}` : ''}; em 30 dias ${moeda(saldos.at(-1))}.`;
  return h`<section class="fin-regua${animar ? ' fin-regua-entrada' : ''}" aria-label="Caixa nos próximos 30 dias">
    <div class="fin-regua-numeros">
      <p class="fin-regua-num fin-regua-hoje"><span>Caixa hoje</span><strong class="${caixa < 0 ? 'fin-negativo' : ''}">${moeda(caixa)}</strong></p>
      ${marca ? h`<p class="fin-regua-num fin-regua-minimo" data-pos="${pos(marca.i)}"><span>${marca.texto}</span>
        <strong class="${marca.saldo < 0 ? 'fin-negativo' : ''}">${moeda(marca.saldo)}</strong></p>` : ''}
      <p class="fin-regua-num fin-regua-fim"><span>Em 30 dias</span><strong class="${saldos.at(-1) < 0 ? 'fin-negativo' : ''}">${moeda(saldos.at(-1))}</strong></p>
    </div>
    <div class="fin-regua-quadro"><svg class="fin-regua-nivel" viewBox="0 0 ${total} 100" preserveAspectRatio="none" role="img" aria-label="${resumo}">
      <defs>
        <clipPath id="fin-acima"><rect x="0" y="0" width="${total}" height="${zero}"/></clipPath>
        <clipPath id="fin-abaixo"><rect x="0" y="${zero}" width="${total}" height="${100 - Number(zero)}"/></clipPath>
      </defs>
      <path d="${area}" class="fin-regua-agua" clip-path="url(#fin-acima)"/>
      <path d="${area}" class="fin-regua-agua fin-regua-falta" clip-path="url(#fin-abaixo)"/>
      <line x1="0" x2="${total}" y1="${zero}" y2="${zero}" class="fin-regua-zero"/>
      <path d="${linha}" class="fin-regua-linha" clip-path="url(#fin-acima)"/>
      <path d="${linha}" class="fin-regua-linha fin-regua-falta" clip-path="url(#fin-abaixo)"/>
    </svg><span class="fin-regua-zero-rotulo" data-topo="${zero}" aria-hidden="true">R$ 0</span></div>
    <svg class="fin-regua-dias" viewBox="0 0 ${total} 60" preserveAspectRatio="none" aria-hidden="true">
      <line x1="0" x2="${total}" y1="30" y2="30" class="fin-regua-eixo"/>
      ${serie.map((s, i) => h`${num(s.entrada) ? h`<rect x="${centro(i) - 2}" y="${(29 - barra(s.entrada)).toFixed(2)}" width="4" height="${barra(s.entrada)}" class="fin-regua-entra"><title>${diaCurto(s.data)}: entra ${moeda(s.entrada)}</title></rect>` : ''}${num(s.saida) ? h`<rect x="${centro(i) - 2}" y="31" width="4" height="${barra(s.saida)}" class="fin-regua-sai"><title>${diaCurto(s.data)}: sai ${moeda(s.saida)}</title></rect>` : ''}`)}
    </svg>
    <div class="fin-regua-datas" aria-hidden="true">${marcas.map((i) => h`<span data-pos="${pos(i)}">${i === 0 ? 'hoje' : diaCurto(serie[i].data)}</span>`)}</div>
    <p class="fin-regua-legenda"><span class="fin-legenda-entra">Entra</span> <span class="fin-legenda-sai">Sai</span> <a href="#/fin-fluxo">Abrir fluxo de caixa</a></p>
  </section>`;
}

// O que pede ação hoje, sempre começando pelo verbo.
function paraHoje(r) {
  const tarefas = [
    ...r.alertas.filter((a) => a.tipo === 'CONTA_NEGATIVA').map((a) => ({ verbo: 'Cobrir', texto: a.mensagem, href: '#/fin-bancos' })),
    ...r.vencimentos_hoje.map((t) => ({ verbo: t.tipo === 'PAGAR' ? 'Pagar' : 'Receber', texto: h`<strong>${t.codigo}</strong> ${t.favorecido_nome || t.descricao}`,
      valor: t.saldo, href: `#/fin-${t.tipo === 'PAGAR' ? 'pagar' : 'receber'}?id=${t.id}` })),
    r.pagar.vencidos && { verbo: 'Pagar', texto: plural(r.pagar.vencidos, 'título atrasado', 'títulos atrasados'), valor: r.pagar.vencido, href: '#/fin-pagar' },
    r.receber.vencidos && { verbo: 'Cobrar', texto: plural(r.receber.vencidos, 'título atrasado', 'títulos atrasados'), valor: r.receber.vencido, href: '#/fin-receber' },
    r.aprovacoes.pendentes && { verbo: 'Decidir', texto: plural(r.aprovacoes.pendentes, 'aprovação pendente', 'aprovações pendentes'), href: '#/fin-aprovacoes' },
    r.fora_do_plano?.PAGAR && { verbo: 'Reclassificar', texto: `${plural(r.fora_do_plano.PAGAR, 'conta a pagar', 'contas a pagar')} fora do plano`, href: '#/fin-pagar' },
    r.fora_do_plano?.RECEBER && { verbo: 'Reclassificar', texto: `${plural(r.fora_do_plano.RECEBER, 'conta a receber', 'contas a receber')} fora do plano`, href: '#/fin-receber' },
  ].filter(Boolean);
  return h`<section class="fin-painel-secao" aria-labelledby="fin-hoje"><h2 id="fin-hoje">Para hoje</h2>
    ${tarefas.length ? h`<ul class="fin-tarefas">${tarefas.map((t) => h`<li><a href="${t.href}">
      <span class="fin-tarefa-verbo">${t.verbo}</span><span class="fin-tarefa-texto">${t.texto}</span>${t.valor != null ? h`<span class="fin-tarefa-valor">${valor(t.valor)}</span>` : ''}</a></li>`)}</ul>`
      : h`<p class="fin-painel-vazio">Nada vence hoje e não há pendências.</p>`}
  </section>`;
}

// Demonstrativo curto do mês: régua simples antes do total, régua dupla sob o resultado final.
function resultadoMes(r) {
  const m = r.resultado_mes, mes = MESES_LONGOS[Number(m.mes.slice(5, 7)) - 1];
  const temDados = m.receita_liquida != null && m.resultado != null;
  const custos = temDados ? num(m.receita_liquida) - num(m.resultado) : 0;
  return h`<section class="fin-painel-secao" aria-labelledby="fin-resultado"><h2 id="fin-resultado">Resultado de ${mes}</h2>
    ${temDados ? h`<dl class="fin-demonstrativo">
      <div><dt>Receita líquida</dt><dd>${valor(m.receita_liquida)}</dd></div>
      <div><dt>Custos, despesas e impostos</dt><dd>${custos ? `−${valor(custos)}` : valor(0)}</dd></div>
      <div class="fin-demonstrativo-total"><dt>Lucro líquido</dt><dd class="${num(m.resultado) < 0 ? 'fin-negativo' : ''}">${valor(m.resultado)}</dd></div>
    </dl>
    <p class="fin-painel-nota">${m.margem != null ? `Margem de ${percentual(m.margem)}. ` : ''}<a href="#/fin-dre">Abrir a DRE</a></p>`
      : h`<p class="fin-painel-vazio">Nada lançado em ${mes} ainda.</p>`}
  </section>`;
}

function saldoPorConta(r) {
  if (!r.contas.length) return '';
  return h`<section class="fin-painel-secao" aria-labelledby="fin-contas"><h2 id="fin-contas">Saldo por conta</h2>
    <dl class="fin-demonstrativo">
      ${r.contas.map((c) => h`<div><dt><a href="#/fin-bancos?id=${c.id}">${c.nome}</a></dt><dd class="${num(c.saldo) < 0 ? 'fin-negativo' : ''}">${valor(c.saldo)}</dd></div>`)}
      ${r.contas.length > 1 ? h`<div class="fin-demonstrativo-subtotal"><dt>Total</dt><dd>${valor(r.caixa)}</dd></div>` : ''}
    </dl>
  </section>`;
}

// Rótulos presos a um dia da régua: a posição vem do dado (data-pos) e é aplicada por script,
// porque a política de segurança do site não aceita style inline no HTML.
function posicionar(el) {
  for (const alvo of el.querySelectorAll?.('[data-pos]') || []) {
    const p = Number(alvo.dataset.pos);
    alvo.style.left = `${alvo.classList.contains('fin-regua-minimo') ? Math.min(65, Math.max(35, p)) : p}%`;
  }
  for (const alvo of el.querySelectorAll?.('[data-topo]') || []) alvo.style.top = `${Number(alvo.dataset.topo)}%`;
}

export const finPainel = {
  titulo: 'Visão geral', entidades: ['fin_teste'],
  async montar(el) {
    let primeira = true; // a régua se desenha uma vez ao abrir; ao recarregar os dados, só troca
    const desenhar = async () => {
      const r = await api('/api/fin/dashboard');
      el.innerHTML = h`<div class="fin-painel">
        ${cabecalho('Visão geral', `Posição de ${diaLongo(r.data)}.`,
          h`<a class="btn" href="#/fin-pagar?novo=1">Nova despesa</a><a class="btn btn-principal" href="#/fin-receber?novo=1">Nova receita</a>`)}
        <div class="fin-folha">
          ${r.contas.length ? reguaCaixa(r.projecao, num(r.caixa), primeira)
            : h`<p class="fin-nota">Para ver o caixa, comece por <a href="#/fin-bancos">cadastrar uma conta bancária</a>. Depois, cadastre <a href="#/fin-pessoas">clientes e fornecedores</a> e lance <a href="#/fin-pagar">as contas a pagar</a>.</p>`}
          <div class="fin-painel-grade">
            ${paraHoje(r)}
            <div class="fin-painel-lateral">${resultadoMes(r)}${saldoPorConta(r)}</div>
          </div>
        </div>
      </div>`.toString();
      posicionar(el);
      primeira = false;
    };
    await desenhar();
    return { recarregar: desenhar };
  },
};
