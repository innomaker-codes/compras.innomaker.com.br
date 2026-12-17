// RH › Créditos de horas: crédito ou débito em lote, com responsável, motivo e comprovante.
// 15/12/2026: tela compacta em duas abas (Novo lançamento e Histórico oficial de lançamentos); os funcionários
// entram por um menu suspenso e vão aparecendo numa lista logo abaixo, de onde também saem.
import { h, api, abas, avisar, hojeISO, mesISO, dataBR, enviarArquivo, estado } from '../ui.js';
import { visualRh, cabecalhoRh } from '../rh-visual.js';
import { TIPOS_CREDITO_RH, minutosCredito, quantidadeCredito } from './rh-creditos-modelo.js';
import {tabelaCreditosLegados} from './rh-creditos-legados.js';

// Seleção trazida do Painel do RH (Visualização Global › Lançar crédito para selecionados).
let contexto = null;
export const contextoCreditosRh = (c) => { contexto = c; };

const CAMPOS = [['competencia', 'Competência'], ['data', 'Data da ocorrência'], ['quantidade', 'Quantidade'], ['categoria', 'Tipo'], ['motivo', 'Motivo'], ['comprovante', 'Comprovante']];
const mesBR = (m) => (m ? `${m.slice(5, 7)}/${m.slice(0, 4)}` : '');

export const creditosRh = {
  titulo: 'Créditos de horas',
  menu: 'rh-creditos',
  ver: () => Boolean(estado.usuario?.adm || estado.usuario?.permissoes.includes('rh')),
  entidades: ['rh'],
  async montar(el) {
    visualRh(el);
    const mes = contexto?.mes || mesISO();
    let dados = await api(`/api/rh/gestao/painel?mes=${mes}`);
    let pessoas = dados.pessoas.filter((p) => p.registra_ponto);
    const selecionados = new Set((contexto?.ids || []).filter((id) => pessoas.some((p) => p.usuario_id === id)));
    let aba = 'novo';
    let mesHistorico = mes;
    let personal = false;
    let modos = {};
    const individuais = new Map();
    const padrao = () => ({ competencia: mes, quantidade: '+0h00', categoria: TIPOS_CREDITO_RH[0], data: hojeISO(), motivo: '', comprovante: null });
    let geral = padrao();
    let enviando = false;
    let tentativa = null;

    const porPessoa = (id) => { if (!individuais.has(id)) individuais.set(id, {}); return individuais.get(id); };
    const valor = (id, k) => (modos[k] === 'individual' && Object.hasOwn(porPessoa(id), k) ? porPessoa(id)[k] : geral[k]);
    const individuaisAtivos = () => (personal ? CAMPOS.filter(([k]) => modos[k] === 'individual') : []);
    const controle = (k, v, attrs) => {
      if (k === 'categoria') return h`<select class="cred-control" ${attrs}>${TIPOS_CREDITO_RH.map((t) => h`<option ${v === t ? 'selected' : ''}>${t}</option>`)}</select>`;
      if (k === 'motivo') return h`<textarea class="cred-control" rows="1" maxlength="1000" ${attrs}>${v || ''}</textarea>`;
      if (k === 'comprovante') return h`<input class="cred-control" type="file" accept=".pdf,.jpg,.jpeg,.png,.docx" ${attrs}>${v ? h`<small>${v.name}</small>` : ''}`;
      const tipo = k === 'competencia' ? 'month' : k === 'data' ? 'date' : 'text';
      return h`<input class="cred-control" type="${tipo}" value="${v || ''}" ${attrs} ${k === 'quantidade' ? 'placeholder=+9h48' : ''}>`;
    };

    // Menu suspenso: quem ainda não foi escolhido, por departamento.
    const menuPessoas = () => {
      const livres = pessoas.filter((p) => !selecionados.has(p.usuario_id));
      const deps = [...new Set(livres.map((p) => p.departamento || 'Sem departamento'))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
      return h`<select data-adicionar-pessoa aria-label="Adicionar funcionário" ${livres.length ? '' : 'disabled'}>
        <option value="">${livres.length ? 'Adicionar funcionário…' : 'Todos já foram escolhidos'}</option>
        ${deps.map((dep) => h`<optgroup label="${dep}">${livres.filter((p) => (p.departamento || 'Sem departamento') === dep)
          .map((p) => h`<option value="${p.usuario_id}">${p.nome}${p.matricula ? ` — ${p.matricula}` : ''}</option>`)}</optgroup>`)}
      </select>`;
    };

    const listaEscolhidos = () => {
      const escolhidos = pessoas.filter((p) => selecionados.has(p.usuario_id));
      if (!escolhidos.length) return h`<p class="cred-vazio">Nenhum funcionário escolhido.</p>`;
      const extras = individuaisAtivos();
      return h`<div class="cred-tabela"><table class="cred-sel"><thead><tr><th>Funcionário</th><th>Departamento</th>${extras.map(([, l]) => h`<th>${l}</th>`)}<th class="cred-acao"><span class="sr">Tirar</span></th></tr></thead>
        <tbody>${escolhidos.map((p) => h`<tr><td><strong>${p.nome}</strong>${p.matricula ? h`<span class="sub">${p.matricula}</span>` : ''}</td><td>${p.departamento || '—'}</td>
          ${extras.map(([k]) => h`<td>${controle(k, valor(p.usuario_id, k), h`data-individual-credito="${p.usuario_id}|${k}"`)}</td>`)}
          <td class="cred-acao"><button type="button" class="cred-tirar" data-tirar-pessoa="${p.usuario_id}" aria-label="Tirar ${p.nome}" title="Tirar da lista">×</button></td></tr>`)}</tbody></table></div>`;
    };

    const campoGeral = ([k, rotulo]) => h`<label class="cred-campo${k === 'motivo' ? ' largo' : ''}">
      <span>${rotulo}${personal ? h`<select data-modo-campo="${k}" aria-label="${rotulo}: igual para todos ou individual"><option value="geral">Todos</option><option value="individual" ${modos[k] === 'individual' ? 'selected' : ''}>Individual</option></select>` : ''}</span>
      ${k === 'quantidade' ? h`<span class="cred-qtd">${controle(k, geral[k], h`data-geral-credito="${k}"`)}<button type="button" class="btn small" data-minuto-credito="-1" title="Menos 1 minuto">−1</button><button type="button" class="btn small" data-minuto-credito="1" title="Mais 1 minuto">+1</button></span>`
        : controle(k, geral[k], h`data-geral-credito="${k}"`)}
    </label>`;

    const telaNovo = () => h`<section class="cred-painel">
      ${contexto ? h`<div class="cred-contexto"><span>Seleção trazida do Painel do RH · competência ${mesBR(mes)}</span><button type="button" class="btn small" data-remover-contexto>Remover</button></div>` : ''}
      <div class="cred-bloco">
        <div class="cred-cab"><h2>Funcionários <span class="tag" data-contagem-creditos>${selecionados.size}</span></h2>
          <div class="cred-escolha">${menuPessoas()}<button type="button" class="btn small" data-todos-creditos>Adicionar todos</button>
            ${selecionados.size ? h`<button type="button" class="btn small" data-limpar-selecao>Limpar</button>` : ''}
            <button type="button" class="btn small" data-importar-global>Escolher no Painel do RH</button></div></div>
        ${listaEscolhidos()}
      </div>
      <div class="cred-bloco">
        <div class="cred-cab"><h2>Lançamento</h2><label class="check"><input type="checkbox" data-personalizar ${personal ? 'checked' : ''}> Personalizar por funcionário</label></div>
        <div class="cred-campos">${CAMPOS.map(campoGeral)}</div>
      </div>
      <div class="cred-rodape"><p data-credito-msg role="status"></p>
        <button type="button" class="btn" data-reset-creditos>Limpar formulário</button>
        <button type="button" class="btn primary" data-enviar-creditos>${tentativa ? 'Confirmar envio anterior' : selecionados.size > 1 ? `Registrar para ${selecionados.size} funcionários` : 'Registrar lançamento'}</button></div>
    </section>`;

    const telaHistorico = async () => {
      const historico = await api(`/api/rh/gestao/creditos?mes=${mesHistorico}`);
      return h`<section class="cred-painel">
        <div class="cred-filtro"><label class="cred-campo">Competência<input class="cred-control" type="month" data-mes-historico value="${mesHistorico}"></label>
          <span class="sub">${historico.length} lançamento(s)</span></div>
        <div class="cred-tabela"><table class="cred-hist"><thead><tr><th>Funcionário</th><th>Ocorrência</th><th class="num">Quantidade</th><th>Tipo</th><th>Motivo</th><th>Responsável</th><th>Comprovante</th></tr></thead>
          <tbody>${historico.length ? historico.map((c) => h`<tr><td>${c.nome}</td><td>${dataBR(c.data)}</td><td class="num ${c.minutos < 0 ? 'neg' : 'pos'}">${quantidadeCredito(c.minutos)}</td><td>${c.categoria}</td><td>${c.motivo}</td><td>${c.responsavel || '—'}</td>
            <td>${c.documento_id ? h`<a href="/api/documentos/${c.documento_id}" target="_blank" rel="noopener">Abrir</a>` : '—'}</td></tr>`)
            : h`<tr><td colspan="7" class="empty">Nenhum lançamento nesta competência.</td></tr>`}</tbody></table></div>
      </section>`;
    };

    const desenhar = async () => {
      const corpo = aba === 'legado' ? h`<section class="cred-painel">${tabelaCreditosLegados(await api('/api/rh/gestao/creditos-legados'),{pessoa:true})}</section>` : aba === 'historico' ? await telaHistorico() : telaNovo();
      el.innerHTML = h`${cabecalhoRh('Créditos de horas', 'Crédito ou débito em lote, com responsável, justificativa e comprovante.',
        dados.termo_url ? h`<a class="btn" href="${dados.termo_url}" target="_blank" rel="noopener">Termo de Horas Extras</a>` : '')}
        ${abas([['novo', 'Novo lançamento'], ['historico', 'Histórico oficial de lançamentos'],['legado','Histórico da planilha antiga']], aba)}
        ${corpo}`.toString();
      if (aba === 'novo' && tentativa) for (const c of el.querySelectorAll('.cred-painel :is(input,select,textarea,button):not([data-enviar-creditos])')) c.disabled = true;
    };
    const mensagem = (t) => { const m = el.querySelector('[data-credito-msg]'); if (m) m.textContent = t; };

    el.addEventListener('change', async (ev) => {
      const t = ev.target;
      if (t.hasAttribute('data-mes-historico')) { mesHistorico = t.value || mes; await desenhar(); return; }
      if (tentativa) return;
      const k = t.dataset.geralCredito;
      const individual = t.dataset.individualCredito;
      if (k) geral[k] = k === 'comprovante' ? t.files[0] || null : t.value;
      else if (individual) { const [id, campo] = individual.split('|'); porPessoa(Number(id))[campo] = campo === 'comprovante' ? t.files[0] || null : t.value; }
      else if (t.dataset.modoCampo) { modos[t.dataset.modoCampo] = t.value; await desenhar(); }
      else if (t.hasAttribute('data-personalizar')) { personal = t.checked; if (!personal) modos = {}; await desenhar(); }
      else if (t.hasAttribute('data-adicionar-pessoa') && t.value) {
        selecionados.add(Number(t.value));
        await desenhar();
        el.querySelector('[data-adicionar-pessoa]')?.focus();
      }
    });
    el.addEventListener('click', async (ev) => {
      const b = ev.target.closest('button');
      if (!b || enviando) return;
      try {
        if (b.dataset.acao === 'aba') { aba = b.dataset.id; await desenhar(); }
        else if (b.dataset.tirarPessoa) { selecionados.delete(Number(b.dataset.tirarPessoa)); await desenhar(); }
        else if (b.hasAttribute('data-todos-creditos')) { for (const p of pessoas) selecionados.add(p.usuario_id); await desenhar(); }
        else if (b.hasAttribute('data-limpar-selecao')) { selecionados.clear(); await desenhar(); }
        else if (b.dataset.minutoCredito) {
          let n = 0;
          try { n = minutosCredito(geral.quantidade); } catch { /* começa do zero */ }
          geral.quantidade = quantidadeCredito(n + Number(b.dataset.minutoCredito));
          const campo = el.querySelector('[data-geral-credito="quantidade"]');
          if (campo) campo.value = geral.quantidade;
        }
        else if (b.hasAttribute('data-remover-contexto')) { contexto = null; await desenhar(); }
        else if (b.hasAttribute('data-importar-global')) { location.hash = '#/rh-painel'; avisar('Selecione os funcionários na Visualização Global e clique em Lançar crédito.'); }
        else if (b.hasAttribute('data-reset-creditos')) { contexto = null; selecionados.clear(); individuais.clear(); modos = {}; personal = false; geral = padrao(); tentativa = null; await desenhar(); }
        else if (b.hasAttribute('data-enviar-creditos')) await enviar(b);
      } catch (e) { mensagem(e.message); }
    });

    async function enviar(b) {
      if (!tentativa) {
        if (!selecionados.size) throw Error('Escolha ao menos um funcionário.');
        const itens = [...selecionados].map((id) => ({ usuario_id: id, ...Object.fromEntries(CAMPOS.map(([k]) => [k, valor(id, k)])) }));
        for (const i of itens) if (!minutosCredito(i.quantidade) || !i.motivo.trim() || !i.competencia || !i.data) throw Error('Confira quantidade, competência, ocorrência e motivo de todos os escolhidos.');
        tentativa = { opId: crypto.randomUUID(), itens, arquivos: new Map(), payload: null };
      }
      enviando = true;
      b.disabled = true;
      mensagem('Registrando os lançamentos…');
      try {
        if (!tentativa.payload) {
          const itens = [];
          for (const i of tentativa.itens) {
            let doc = null;
            if (i.comprovante) {
              if (!tentativa.arquivos.has(i.comprovante)) {
                const n = tentativa.itens.findIndex((x) => x.comprovante === i.comprovante);
                tentativa.arquivos.set(i.comprovante, (await enviarArquivo(i.comprovante, 'COMPROVANTE', { creditoRh: true, opId: `${tentativa.opId}-arquivo-${n}` })).id);
              }
              doc = tentativa.arquivos.get(i.comprovante);
            }
            const { comprovante, ...campos } = i;
            itens.push({ ...campos, documento_id: doc });
          }
          tentativa.payload = { itens };
        }
        const r = await api('/api/rh/gestao/creditos', { metodo: 'POST', opId: tentativa.opId, dados: tentativa.payload });
        tentativa = null;
        avisar(`${r.funcionarios} lançamento(s) registrado(s).`);
        selecionados.clear();
        await desenhar();
      } catch (e) {
        if (!e.rede) tentativa = null;
        await desenhar();
        mensagem(e.rede ? 'Envio não confirmado. Use Confirmar envio anterior para consultar o mesmo lote.' : e.message);
      } finally {
        enviando = false;
        const botao = el.querySelector('[data-enviar-creditos]');
        if (botao) botao.disabled = false;
      }
    }

    await desenhar();
    return {
      recarregar: async () => {
        if (enviando || tentativa) return;
        // Não apaga o que está sendo digitado: no Novo lançamento só a lista de pessoas é atualizada.
        dados = await api(`/api/rh/gestao/painel?mes=${mes}`);
        pessoas = dados.pessoas.filter((p) => p.registra_ponto);
        if (aba === 'historico') await desenhar();
      },
    };
  },
};
