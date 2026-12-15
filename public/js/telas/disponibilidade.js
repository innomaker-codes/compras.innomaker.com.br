// Engenharia › Disponibilidade (09/12/2026, da Central de RH antiga): quantas pessoas estão na jornada
// (Planilha de Horas) em cada meia hora da semana, das 06:00 à meia-noite. Feriados, férias, atestados de dia
// inteiro e eventos que abonam tiram a pessoa do bloco. Jornada prevista não quer dizer livre para reunião.
// Para os Gerentes e Diretores dos centros, o RH e o ADM. Servidor: GET /api/rh/disponibilidade.
// Desde 15/12/2026: o Gerente e o Diretor veem só as equipes dos seus projetos e departamentos com voucher
// (o RH e o ADM, todos). Cada projeto tem a aba Disponibilidade (telas/projeto-equipe.js), só com a equipe.
import { api, h, avisar, painel, numeros, cabecalho, abas, dataBR, hojeISO, normal } from '../ui.js';
import { clicar } from './engenharia.js';
import { HORAS } from './planilha-horas.js';
import { baixarCsv } from './rh-central.js';
import { visualRh, cabecalhoRh } from '../rh-visual.js';

const NOME_DIA = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
const somarDias = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const nivel = (n, total) => (!n || !total ? 0 : Math.min(6, Math.max(1, Math.ceil((n / total) * 6))));

export const disponibilidade = {
  titulo: 'Disponibilidade',
  entidades: ['rh', 'rh_evento', 'rh_pedido'],
  async montar(el, params, { centro = null } = {}) {
    visualRh(el);
    let semana = /^\d{4}-\d{2}-\d{2}$/.test(params?.get('semana') || '') ? params.get('semana') : hojeISO();
    let aba = 'mapa';
    const f = { grupo: 'todos', departamento: '', projeto: '', pessoa: '' };
    let escolhidas = new Set();
    let d = null;

    // Pessoas consideradas pelo filtro e a contagem de cada bloco.
    const consideradas = () => d.pessoas.filter((p) => (f.grupo === 'departamento' ? p.departamento === f.departamento
      : f.grupo === 'projeto' ? p.projetos.includes(Number(f.projeto))
        : f.grupo === 'pessoas' ? escolhidas.has(p.id) : true));
    const contar = () => {
      const ids = new Set(consideradas().map((p) => p.id));
      const celulas = [];
      d.dias.forEach((dia, i) => HORAS.forEach((hh) => {
        const quem = (d.blocos[dia]?.[hh] || []).filter((x) => ids.has(x));
        celulas.push({ dia, i, hora: hh, quem, n: quem.length });
      }));
      return { total: ids.size, celulas };
    };

    const desenharCorpo = () => {
      const corpo = el.querySelector('[data-corpo]');
      const { total, celulas } = contar();
      const nome = (id) => d.pessoas.find((p) => p.id === id)?.nome || id;
      if (aba === 'mapa') {
        const por = new Map(celulas.map((c) => [`${c.dia}|${c.hora}`, c]));
        const alvo = f.pessoa ? Number(f.pessoa) : null;
        corpo.innerHTML = h`<div class="legenda-calor"><span>Menos</span>${[0, 1, 2, 3, 4, 5, 6].map((n) => h`<i class="calor-${n}"></i>`)}<span>Mais pessoas na jornada</span>
            ${alvo ? h`<span class="marca-pessoa">▢ ${nome(alvo)} na jornada</span>` : ''}</div>
          <div class="planilha-caixa"><table class="mapa-calor" aria-label="Disponibilidade da semana">
            <thead><tr><th scope="col">Hora</th>${d.dias.map((dia, i) => h`<th scope="col">${NOME_DIA[i]}<span class="sub">${dataBR(dia).slice(0, 5)}</span></th>`)}</tr></thead>
            <tbody>${HORAS.map((hh) => h`<tr><th scope="row">${hh.endsWith(':00') ? hh : ''}</th>${d.dias.map((dia) => {
              const c = por.get(`${dia}|${hh}`);
              const marca = alvo && c.quem.includes(alvo);
              return h`<td><button type="button" class="calor-${nivel(c.n, total)}${marca ? ' marcada' : ''}" data-acao="bloco" data-id="${dia}|${hh}" title="${dataBR(dia)} ${hh}: ${c.n} de ${total}">${c.n || ''}</button></td>`;
            })}</tr>`)}</tbody></table></div>
          <p class="sub">Clique num bloco para ver quem está na jornada e quem não está. Jornada prevista não quer dizer livre para reunião: confira com a pessoa.</p>`.toString();
      } else {
        const comGente = celulas.filter((c) => c.n > 0);
        const melhores = [...comGente].sort((a, b) => b.n - a.n || a.i - b.i || a.hora.localeCompare(b.hora)).slice(0, 8);
        const max = melhores[0];
        corpo.innerHTML = h`${numeros([
          ['Pessoas consideradas', String(total)],
          ['Maior disponibilidade', max ? `${max.n} de ${total}` : '—', max ? `${NOME_DIA[max.i]} ${dataBR(max.dia).slice(0, 5)} às ${max.hora}` : 'ninguém na jornada'],
          ['Blocos com disponibilidade', `${comGente.length} / ${celulas.length}`, 'meias horas com alguém na jornada'],
          ['Melhor aproveitamento', max && total ? `${Math.round((max.n / total) * 100)}%` : '—', 'da equipe no melhor horário'],
        ])}
          <section class="bloco"><h2>Melhores horários</h2>${melhores.length ? h`<ol class="lista-simples">${melhores.map((c) => h`<li><strong>${NOME_DIA[c.i]} ${dataBR(c.dia).slice(0, 5)} · ${c.hora}–${HORAS[HORAS.indexOf(c.hora) + 1] || '24:00'}</strong> · ${c.n} de ${total}
            <span class="sub">${c.quem.map(nome).join(', ')}</span></li>`)}</ol>` : h`<p class="sub">Ninguém na jornada nesta semana com esses filtros.</p>`}</section>
          <section class="bloco"><h2>Por pessoa</h2><ul class="lista-simples">${consideradas().map((p) => {
            const n = celulas.filter((c) => c.quem.includes(p.id)).length;
            return h`<li>${p.nome} <span class="sub">${[p.departamento, p.cargo].filter(Boolean).join(' · ')}${p.departamento || p.cargo ? ' · ' : ''}${Math.floor(n / 2)}h${n % 2 ? '30' : '00'} na jornada na semana</span></li>`;
          })}</ul></section>`.toString();
      }
    };

    const desenhar = () => {
      const botoes = h`<button class="btn" data-acao="csv">Baixar CSV</button><button class="btn" data-acao="imprimir">Imprimir / PDF</button>`;
      const grupos = centro ? [['todos', 'A equipe toda'], ['pessoas', 'Escolher pessoas']]
        : [['todos', 'Todos'], ['departamento', 'Um departamento'], ['projeto', 'Um projeto'], ['pessoas', 'Escolher pessoas']];
      el.innerHTML = h`${centro ? '' : cabecalhoRh('Disponibilidade', 'Visão da equipe, mapa de calor e planejamento de horários.', botoes)}
        ${abas([['mapa', 'Mapa da semana'], ['painel', 'Painel']], aba)}
        <div class="filtros">
          <button class="btn" data-acao="semana" data-id="-7" aria-label="Semana anterior">‹</button>
          <label>Semana de<input type="date" data-semana value="${d.semana}"></label>
          <button class="btn" data-acao="semana" data-id="7" aria-label="Próxima semana">›</button>
          <button class="btn" data-acao="estaSemana">Esta semana</button>
          <label>Quem entra<select data-f="grupo">${grupos.map(([v, r]) => h`<option value="${v}" ${f.grupo === v ? 'selected' : ''}>${r}</option>`)}</select></label>
          ${f.grupo === 'departamento' ? h`<label>Departamento<select data-f="departamento"><option value="">Escolha</option>${d.departamentos.map((x) => h`<option value="${x}" ${f.departamento === x ? 'selected' : ''}>${x}</option>`)}</select></label>` : ''}
          ${f.grupo === 'projeto' ? h`<label>Projeto<select data-f="projeto"><option value="">Escolha</option>${d.projetos.map((x) => h`<option value="${x.id}" ${f.projeto === String(x.id) ? 'selected' : ''}>${x.nome}</option>`)}</select></label>` : ''}
          ${f.grupo === 'pessoas' ? h`<button class="btn" data-acao="escolher">Escolher pessoas (${escolhidas.size})</button>` : ''}
          <label>Procurar pessoa<select data-f="pessoa"><option value="">Ninguém em destaque</option>${d.pessoas.map((p) => h`<option value="${p.id}" ${f.pessoa === String(p.id) ? 'selected' : ''}>${p.nome}</option>`)}</select></label>
          ${centro ? h`<span class="espaco"></span>${botoes}` : ''}
        </div>
        <p class="nota">Jornada prevista ≠ livre para reunião. O mapa mostra quem deveria estar trabalhando, pela Planilha de Horas de cada pessoa (Tarefas › Planilha de Horas).</p>
        <div data-corpo></div>`.toString();
      el.querySelector('[data-semana]').addEventListener('change', async (ev) => { if (ev.target.value) { semana = ev.target.value; await carregar(); } });
      desenharCorpo();
    };

    const carregar = async () => {
      d = await api(`/api/rh/disponibilidade?semana=${semana}${centro ? `&centro=${centro.id}` : ''}`);
      semana = d.semana;
      escolhidas = new Set([...escolhidas].filter((x) => d.pessoas.some((p) => p.id === x)));
      desenhar();
    };

    el.addEventListener('change', (ev) => {
      const campo = ev.target.dataset?.f;
      if (!campo) return;
      f[campo] = ev.target.value;
      if (campo === 'grupo') desenhar(); else desenharCorpo();
    });
    clicar(el, {
      aba: (a) => { aba = a; desenhar(); },
      semana: async (n) => { semana = somarDias(d.semana, Number(n)); await carregar(); },
      estaSemana: async () => { semana = hojeISO(); await carregar(); },
      bloco: (chave) => {
        const [dia, hora] = chave.split('|');
        const ids = new Set(consideradas().map((p) => p.id));
        const quem = (d.blocos[dia]?.[hora] || []).filter((x) => ids.has(x));
        const fora = consideradas().filter((p) => !quem.includes(p.id));
        const pessoa = (p) => h`<li>${p.nome}<span class="sub">${[p.departamento, p.cargo].filter(Boolean).join(' · ') || '—'}</span></li>`;
        painel({
          titulo: `${NOME_DIA[d.dias.indexOf(dia)]} ${dataBR(dia)} · ${hora}`, lateral: true,
          corpo: h`<p>${quem.length} de ${ids.size} pessoa(s) na jornada.</p>
            <h3>Na jornada</h3>${quem.length ? h`<ul class="lista-simples">${quem.map((x) => pessoa(d.pessoas.find((p) => p.id === x)))}</ul>` : h`<p class="sub">Ninguém.</p>`}
            <h3>Fora da jornada</h3>${fora.length ? h`<ul class="lista-simples">${fora.map(pessoa)}</ul>` : h`<p class="sub">Ninguém.</p>`}`,
        });
      },
      escolher: () => {
        const dlg = painel({
          titulo: 'Escolher pessoas', largo: false,
          corpo: h`<input type="search" data-busca placeholder="Procurar" aria-label="Procurar pessoa">
            <div class="marcas lista-escolha">${d.pessoas.map((p) => h`<label data-nome="${normal(`${p.nome} ${p.departamento} ${p.cargo}`)}"><input type="checkbox" value="${p.id}" ${escolhidas.has(p.id) ? 'checked' : ''}> ${p.nome}<span class="sub"> ${p.departamento || ''}</span></label>`)}</div>
            <div class="acoes"><button type="button" class="btn btn-principal" data-pronto>Usar estas pessoas</button></div>`,
        });
        dlg.querySelector('[data-busca]').addEventListener('input', (ev) => {
          const t = normal(ev.target.value);
          dlg.querySelectorAll('[data-nome]').forEach((l) => { l.hidden = Boolean(t) && !l.dataset.nome.includes(t); });
        });
        dlg.querySelector('[data-pronto]').addEventListener('click', () => {
          escolhidas = new Set([...dlg.querySelectorAll('input[type=checkbox]:checked')].map((c) => Number(c.value)));
          dlg.close();
          desenhar();
        });
      },
      csv: () => {
        const { total, celulas } = contar();
        const nome = (id) => d.pessoas.find((p) => p.id === id)?.nome || id;
        baixarCsv(`disponibilidade-${centro ? `${normal(centro.nome).replace(/[^a-z0-9]+/g, '-')}-` : ''}${d.semana}.csv`, [['Data', 'Dia', 'Hora', 'Pessoas na jornada', 'Pessoas consideradas', 'Quem'],
          ...celulas.map((c) => [dataBR(c.dia), NOME_DIA[c.i], c.hora, c.n, total, c.quem.map(nome).join(', ')])]);
        avisar('Planilha da semana gerada.');
      },
      imprimir: () => window.print(),
    });
    await carregar();
    return { recarregar: carregar };
  },
};
