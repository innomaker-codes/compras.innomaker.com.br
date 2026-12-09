// Calendário único (Tarefas › Calendário desde 09/12/2026), para todos: tudo o que é da pessoa ou de que ela
// cuida, em camadas (Minhas datas, Compras, Financeiro, Empréstimos LAVA, Manutenção, Engenharia, RH, Eventos
// da empresa, Férias e folgas, Feriados). Cada camada liga e desliga; a escolha fica guardada no navegador.
// Os calendários antigos (Suprimentos, Manutenção e o próprio #/calendario) levam a Tarefas › Calendário.
import { api, h, aoClicar, cabecalho, tabela, dataBR, hojeISO, mesISO } from '../ui.js';
import { mesBR } from '../graficos.js';

const CHAVE = 'calendario-camadas-ocultas';
const ocultasGuardadas = () => { try { return new Set(JSON.parse(localStorage.getItem(CHAVE) || '[]')); } catch { return new Set(); } };
const guardar = (set) => { try { localStorage.setItem(CHAVE, JSON.stringify([...set])); } catch { /* sem armazenamento */ } };

export const calendarioGeral = {
  titulo: 'Calendário', entidades: ['compra', 'pedido', 'manutencao', 'manutencao_plano', 'emprestimo', 'pagamento', 'rh_evento', 'rh_pedido'],
  async montar(el, _params, { embutida = false } = {}) {
    let mes = mesISO();
    const ocultas = ocultasGuardadas();
    let dados = { camadas: [], eventos: [] };
    const classe = (ev) => `evento cam-${ev.camada.toLowerCase()}${ev.atrasado ? ' atrasado' : ''}${ev.finalizado ? ' finalizado' : ''}`;
    const desenhar = () => {
      const eventos = dados.eventos.filter((ev) => !ocultas.has(ev.camada));
      const [a, m] = mes.split('-').map(Number);
      const dias = new Date(Date.UTC(a, m, 0)).getUTCDate();
      const inicio = (new Date(Date.UTC(a, m - 1, 1)).getUTCDay() + 6) % 7; // segunda primeiro
      const porDia = {};
      eventos.forEach((ev) => { (porDia[ev.data] ||= []).push(ev); });
      const celulas = [];
      for (let i = 0; i < inicio; i++) celulas.push(h`<div class="dia vazio-dia"></div>`);
      for (let d = 1; d <= dias; d++) {
        const iso = `${mes}-${String(d).padStart(2, '0')}`;
        celulas.push(h`<div class="dia ${iso === hojeISO() ? 'hoje' : ''}"><span class="n">${d}</span>
          ${(porDia[iso] || []).map((ev) => h`<a href="#/${ev.link}" class="${classe(ev)}" data-cor="${ev.cor || ''}" title="${ev.titulo}${ev.sub ? ` · ${ev.sub}` : ''}">${ev.titulo}</a>`)}</div>`);
      }
      const conta = (id) => dados.eventos.filter((ev) => ev.camada === id).length;
      const navegar = h`<button class="btn" data-acao="mes" data-id="-1">Anterior</button><strong class="mes-atual">${mesBR(mes)}</strong><button class="btn" data-acao="mes" data-id="1">Próximo</button><button class="btn" data-acao="hoje">Hoje</button>`;
      el.innerHTML = h`${embutida ? h`<div class="filtros"><span class="sub">Tudo o que é seu ou de que você cuida, num calendário só. Ligue e desligue as camadas.</span><span class="espaco"></span>${navegar}</div>`
        : cabecalho('Calendário', 'Tudo o que é seu ou de que você cuida, num calendário só. Ligue e desligue as camadas.', navegar)}
        <div class="camadas" role="group" aria-label="Camadas">${dados.camadas.map((c) => h`<button type="button" class="camada cam-${c.id.toLowerCase()}" data-acao="camada" data-id="${c.id}" aria-pressed="${String(!ocultas.has(c.id))}"><i></i>${c.rotulo}<span class="cont">${conta(c.id)}</span></button>`)}</div>
        <div class="calendario">${['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'].map((d) => h`<div class="dia-semana">${d}</div>`)}${celulas}</div>
        <section class="bloco"><h2>No mês</h2>${tabela({ linhas: eventos.map((ev, i) => ({ ...ev, id: i })), vazio: 'Nada marcado neste mês nas camadas ligadas.', colunas: [
          { titulo: 'Data', valor: (ev) => h`${dataBR(ev.data)}${ev.atrasado ? h`<span class="sub texto-perigo">atrasado</span>` : ''}` },
          { titulo: 'O quê', valor: (ev) => h`<a href="#/${ev.link}">${ev.titulo}</a>${ev.sub ? h`<span class="sub">${ev.sub}</span>` : ''}` },
          { titulo: 'Camada', valor: (ev) => dados.camadas.find((c) => c.id === ev.camada)?.rotulo || ev.camada },
        ] })}</section>`.toString();
      // Cor do tipo de evento (ADM › Configurações › Estrutura): aplicada aqui, a página não aceita estilo no HTML.
      el.querySelectorAll?.('.calendario [data-cor]').forEach((a) => { if (/^#[0-9a-f]{6}$/i.test(a.dataset.cor)) a.style.setProperty('--cam', a.dataset.cor); });
    };
    const carregar = async () => { dados = await api(`/api/calendario/geral?mes=${mes}`); desenhar(); };
    aoClicar(el, {
      mes: async (passo) => { const [a, m] = mes.split('-').map(Number); mes = new Date(Date.UTC(a, m - 1 + Number(passo), 1)).toISOString().slice(0, 7); await carregar(); },
      hoje: async () => { mes = mesISO(); await carregar(); },
      camada: (id) => { if (ocultas.has(id)) ocultas.delete(id); else ocultas.add(id); guardar(ocultas); desenhar(); },
    });
    await carregar();
    return { recarregar: carregar };
  },
};
