// Solicitação de reembolso, no mesmo formato da Central de Suprimentos: para mim ou para
// funcionários, com data, centro de custo e comprovante únicos ou por despesa. Um envio pode
// gerar vários reembolsos (um por favorecido e centro de custo). Depois de enviar, o formulário
// volta limpo para a próxima solicitação.
import { estado, api, h, avisar, formulario, painel, tabela, moeda, normal, enviarArquivo, novoId } from '../ui.js';

const LIXEIRA = h`<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"></path></svg>`;
const opcoes = (lista, vazio) => h`<option value="">${vazio}</option>${lista.map((o) => (typeof o === 'string'
  ? h`<option value="${o}">${o}</option>` : h`<option value="${o.id}">${o.nome}</option>`))}`;
const ACEITA = '.pdf,.png,.jpg,.jpeg';
const MB = 1024 * 1024;

const quemPode = (d, aberto) => h`<details class="rb-who" ${aberto ? 'open' : ''}><summary>Quem pode solicitar reembolso (${d.autorizados.length})</summary>
  <ul>${d.autorizados.length ? d.autorizados.map((p) => h`<li><b>${p.nome}</b> <span class="sub-inline">${p.email}${p.papeis ? ` | ${p.papeis}` : ''}</span></li>`) : h`<li>Nenhum projeto ativo tem Gerente ou Diretor cadastrado.</li>`}</ul>
  <p class="sub-inline">Podem solicitar os Gerentes e Diretores de projetos ativos e o ADM.</p></details>`;

const blocoHtml = (chave, nome, sub) => h`<section class="rb-box" data-rb-block="${chave}" data-rb-name="${nome}">
  <div class="rb-head"><span>${nome}</span><small>${sub}</small></div>
  <div class="rb-inner"><div data-rb-rows></div>
    <div class="rb-foot"><button type="button" class="rb-add" data-rb-add>+ Nova despesa</button><span class="rb-sub">Subtotal<b data-rb-subtotal>${moeda(0)}</b></span></div>
  </div></section>`;

const linhaHtml = (d) => h`<div class="rb-row" data-rb-row>
  <label class="rb-c-data">Data *<input type="date" data-k="data" max="${d.hoje}"></label>
  <label class="rb-c-desc">Descrição *<input type="text" data-k="descricao" maxlength="300" placeholder="Uber, almoço..."></label>
  <label>Categoria *<select data-k="categoria">${opcoes(d.categorias, 'Selecione...')}</select></label>
  <label class="rb-c-cc">Centro de custo *<select data-k="cc">${opcoes(d.centros, 'Selecione...')}</select></label>
  <label class="rb-c-val">Valor (R$) *<input type="number" step="0.01" min="0.01" inputmode="decimal" data-k="valor" placeholder="0,00"></label>
  <label class="rb-c-comp">Comprovante *<input type="file" data-k="comp" accept="${ACEITA}"></label>
  <button type="button" class="rb-del" data-rb-del aria-label="Remover despesa" title="Remover despesa">${LIXEIRA}</button>
</div>`;

export const reembolso = {
  titulo: 'Solicitar reembolso',
  entidades: [],
  async montar(el) {
    const carregar = async () => {
      const d = await api('/api/reembolsos/formulario');
      if (!d.pode) {
        el.innerHTML = h`<div class="rb"><section class="rb-card rb-deny"><h2>Solicitação de reembolso</h2>
          <p>Seu perfil (<b>${d.eu.nome}</b>) não tem permissão para solicitar reembolso.</p>
          <p class="sub-inline">Somente Gerentes e Diretores de projetos ativos podem solicitar. Se você teve uma despesa para reembolsar, peça a um deles para solicitar escolhendo seu nome em Funcionários.</p>
          ${quemPode(d, true)}</section></div>`.toString();
        return;
      }
      montarFormulario(el, d, carregar);
    };
    await carregar();
    return {};
  },
};

function montarFormulario(el, d, recarregar) {
  const meuTxt = d.meu_banco?.texto || '';
  el.innerHTML = h`<div class="rb"><form class="rb-form" novalidate>
    <header class="rb-title"><div><h2>Solicitação de reembolso</h2>
      <p class="sub-inline">Preencha os dados e anexe os comprovantes. O pedido vai para o Gerente ou Diretor do centro de custo e você recebe a confirmação por e-mail.</p></div>
      ${quemPode(d, false)}</header>

    <div class="rb-card rb-grid3">
      <label>Solicitante<input value="${d.eu.nome}" readonly></label>
      <label>E-mail<input value="${d.eu.email}" readonly></label>
      <label>Departamento *<select name="departamento">${opcoes(d.departamentos, 'Selecione...')}</select></label>
    </div>

    <div class="rb-grid2">
      <div class="rb-card"><b class="rb-label">Tipo de reembolso</b>
        <div class="rb-radios"><label><input type="radio" name="tipo" value="MIM" checked> Para mim</label><label><input type="radio" name="tipo" value="EQUIPE"> Funcionários</label></div>
        <div class="rb-mine" data-rb-mine>${meuTxt ? `Dados bancários: ${meuTxt}` : h`<span class="rb-warn">Seus dados bancários não estão cadastrados. Você pode enviar, mas o Financeiro vai pedir os dados antes de pagar.</span>`}
          <button type="button" class="link" data-rb-banco>${meuTxt ? 'alterar' : 'cadastrar agora'}</button></div>
        <div class="rb-team" data-rb-team hidden><input type="search" placeholder="Buscar funcionário" data-rb-search aria-label="Buscar funcionário">
          <div class="rb-team-list">${d.funcionarios.map((f) => h`<label data-name="${normal(f.nome)}"><input type="checkbox" data-rb-fav="${f.id}"> ${f.nome}</label>`)}</div></div>
      </div>
      <div class="rb-card"><div class="rb-guide"><b>Guia rápido:</b> escolha <i>Única</i> quando a mesma data, centro de custo ou comprovante vale para todas as despesas, ou <i>Individual</i> para informar em cada linha.</div>
        <div class="rb-grid3">
          <label>Data<select name="modoData"><option value="unico">Única</option><option value="individual">Individual</option></select>
            <input type="date" name="dataGlobal" max="${d.hoje}" data-rb-global="data" aria-label="Data das despesas"></label>
          <label>Centro de custo<select name="modoCC"><option value="unico">Único</option><option value="individual">Individual</option></select>
            <select name="ccGlobal" data-rb-global="cc" aria-label="Centro de custo">${opcoes(d.centros, 'Selecione...')}</select></label>
          <label>Comprovante<select name="modoComp"><option value="individual">Individual</option><option value="unico">PDF único</option></select>
            <input type="file" name="compGlobal" accept="${ACEITA}" data-rb-global="comp" aria-label="Comprovante único"></label>
        </div></div>
    </div>

    <div data-rb-blocks></div>
    <div class="rb-total" data-rb-total hidden><span>Valor final a reembolsar</span><strong data-rb-sum>${moeda(0)}</strong></div>
    <div class="rb-error" data-rb-error role="alert" hidden></div>
    <div class="rb-send"><button type="submit" class="btn btn-principal rb-submit">Enviar solicitação</button></div>
    <p class="rb-rodape"><a href="#/minhas?tipo=reembolsos">Ver meus reembolsos</a></p>
  </form></div>`.toString();

  const form = el.querySelector('form');
  if (!form.elements) return; // teste de renderização sem DOM completo: o HTML já foi montado
  const blocos = form.querySelector('[data-rb-blocks]');
  const v = (n) => form.elements[n].value;
  const mostrarErro = (m) => { const b = form.querySelector('[data-rb-error]'); b.textContent = m; b.hidden = false; b.scrollIntoView({ block: 'nearest' }); };
  const calcular = () => {
    let total = 0;
    blocos.querySelectorAll('[data-rb-block]').forEach((b) => {
      let s = 0;
      b.querySelectorAll('[data-k="valor"]').forEach((i) => { s += Number(i.value) || 0; });
      b.querySelector('[data-rb-subtotal]').textContent = moeda(s);
      total += s;
    });
    form.querySelector('[data-rb-sum]').textContent = moeda(total);
    form.querySelector('[data-rb-total]').hidden = total <= 0;
  };
  const novaLinha = (b) => { b.querySelector('[data-rb-rows]').insertAdjacentHTML('beforeend', linhaHtml(d).toString()); calcular(); };
  const acharBloco = (k) => [...blocos.querySelectorAll('[data-rb-block]')].find((b) => b.dataset.rbBlock === String(k));
  const novoBloco = (chave, nome, sub) => {
    if (acharBloco(chave)) return;
    blocos.insertAdjacentHTML('beforeend', blocoHtml(chave, nome, sub).toString());
    novaLinha(blocos.lastElementChild);
  };
  const tipo = () => form.querySelector('input[name="tipo"]:checked').value;
  const preenchido = () => [...blocos.querySelectorAll('[data-k]')].some((i) => (i.type === 'file' ? i.files.length : String(i.value || '').trim()));
  const recomecarTipo = () => {
    blocos.innerHTML = '';
    const t = tipo();
    form.querySelector('[data-rb-mine]').hidden = t !== 'MIM';
    form.querySelector('[data-rb-team]').hidden = t !== 'EQUIPE';
    form.querySelectorAll('[data-rb-fav]').forEach((c) => { c.checked = false; });
    if (t === 'MIM') novoBloco(d.eu.id, 'Minhas despesas', meuTxt || 'Dados bancários não cadastrados');
    calcular();
  };
  const sincronizar = () => {
    const md = v('modoData'); const mc = v('modoCC'); const mo = v('modoComp');
    form.querySelector('[data-rb-global="data"]').hidden = md !== 'unico';
    form.querySelector('[data-rb-global="cc"]').hidden = mc !== 'unico';
    form.querySelector('[data-rb-global="comp"]').hidden = mo !== 'unico';
    form.classList.toggle('rb-hide-data', md === 'unico');
    form.classList.toggle('rb-hide-cc', mc === 'unico');
    form.classList.toggle('rb-hide-comp', mo === 'unico');
  };

  form.addEventListener('change', async (e) => {
    const t = e.target;
    t.classList.remove('rb-bad');
    if (t.name === 'tipo') {
      const quer = t.value;
      if (preenchido()) {
        form.querySelector(`input[name="tipo"][value="${quer === 'MIM' ? 'EQUIPE' : 'MIM'}"]`).checked = true;
        const ok = await formulario({ titulo: 'Trocar o tipo de reembolso?', descricao: 'As despesas já preenchidas serão apagadas.', campos: [], botao: 'Trocar e apagar', perigo: true, aoEnviar: async () => true });
        if (!ok) return;
        form.querySelector(`input[name="tipo"][value="${quer}"]`).checked = true;
      }
      recomecarTipo();
      return;
    }
    if (t.dataset.rbFav !== undefined) {
      const f = d.funcionarios.find((x) => String(x.id) === t.dataset.rbFav);
      if (t.checked) novoBloco(f.id, f.nome, f.banco || 'Dados bancários não cadastrados');
      else { acharBloco(f.id)?.remove(); calcular(); }
      return;
    }
    if (['modoData', 'modoCC', 'modoComp'].includes(t.name)) sincronizar();
  });
  form.addEventListener('input', (e) => {
    const t = e.target;
    t.classList.remove('rb-bad');
    if (t.dataset.k === 'valor') calcular();
    if (t.matches('[data-rb-search]')) {
      const q = normal(t.value);
      form.querySelectorAll('.rb-team-list label').forEach((l) => { l.hidden = Boolean(q) && !l.dataset.name.includes(q); });
    }
  });
  form.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.preventDefault(); });
  form.addEventListener('click', (e) => {
    if (e.target.closest('[data-rb-banco]')) { editarBanco(d, recarregar); return; }
    const add = e.target.closest('[data-rb-add]');
    if (add) { novaLinha(add.closest('[data-rb-block]')); return; }
    const del = e.target.closest('[data-rb-del]');
    if (del) {
      const b = del.closest('[data-rb-block]');
      if (b.querySelectorAll('[data-rb-row]').length === 1) {
        mostrarErro(tipo() === 'EQUIPE' ? 'Cada favorecido precisa de pelo menos uma despesa. Para tirar a pessoa, desmarque o nome em Funcionários.' : 'É preciso ter pelo menos uma despesa.');
        return;
      }
      del.closest('[data-rb-row]').remove();
      calcular();
    }
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    form.querySelector('[data-rb-error]').hidden = true;
    try {
      preparar(form, d, tipo(), recarregar);
    } catch (err) {
      mostrarErro(err.message || String(err));
    }
  });
  sincronizar();
  recomecarTipo();
}

// Confere tudo na tela, mostra o resumo e envia (arquivos primeiro, depois as despesas).
function preparar(form, d, tipo, recarregar) {
  form.querySelectorAll('.rb-bad').forEach((x) => x.classList.remove('rb-bad'));
  const falhar = (m, campo) => {
    if (campo) { campo.classList.add('rb-bad'); try { campo.focus(); } catch { /* sem foco */ } }
    throw new Error(m);
  };
  const v = (n) => form.elements[n].value;
  const md = v('modoData'); const mc = v('modoCC'); const mo = v('modoComp');
  if (!v('departamento')) falhar('Selecione o departamento.', form.elements.departamento);
  const blocos = [...form.querySelectorAll('[data-rb-block]')];
  if (!blocos.length) falhar(tipo === 'EQUIPE' ? 'Marque pelo menos um funcionário.' : 'Adicione uma despesa.');
  if (md === 'unico') {
    const g = form.elements.dataGlobal;
    if (!g.value) falhar('Informe a data das despesas.', g);
    if (g.value > d.hoje) falhar('A data não pode ser futura.', g);
  }
  if (mc === 'unico' && !v('ccGlobal')) falhar('Selecione o centro de custo.', form.elements.ccGlobal);
  const itens = [];
  blocos.forEach((b) => {
    b.querySelectorAll('[data-rb-row]').forEach((r, n) => {
      const g = (k) => r.querySelector(`[data-k="${k}"]`);
      const rot = `${b.dataset.rbName}, despesa ${n + 1}`;
      const data = md === 'unico' ? v('dataGlobal') : g('data').value;
      if (md === 'individual') {
        if (!data) falhar(`${rot}: informe a data.`, g('data'));
        if (data > d.hoje) falhar(`${rot}: a data não pode ser futura.`, g('data'));
      }
      if (!g('descricao').value.trim()) falhar(`${rot}: preencha a descrição.`, g('descricao'));
      if (!g('categoria').value) falhar(`${rot}: selecione a categoria.`, g('categoria'));
      const cc = mc === 'unico' ? v('ccGlobal') : g('cc').value;
      if (!cc) falhar(`${rot}: selecione o centro de custo.`, g('cc'));
      const valor = Number(g('valor').value);
      if (!(valor > 0)) falhar(`${rot}: informe o valor.`, g('valor'));
      if (mo === 'individual' && !g('comp').files.length) falhar(`${rot}: anexe o comprovante.`, g('comp'));
      itens.push({
        favorecido_id: Number(b.dataset.rbBlock), bloco: b.dataset.rbName, data, descricao: g('descricao').value.trim(),
        categoria: g('categoria').value, centro_id: Number(cc), valor: Math.round(valor * 100) / 100, arquivo: mo === 'individual' ? g('comp').files[0] : null,
      });
    });
  });
  const unico = mo === 'unico' ? form.elements.compGlobal.files[0] : null;
  if (mo === 'unico' && !unico) falhar('Anexe o comprovante único.', form.elements.compGlobal);
  const arquivos = [unico, ...itens.map((i) => i.arquivo)].filter(Boolean);
  arquivos.forEach((f) => {
    const ext = f.name.split('.').pop().toLowerCase();
    if (!['pdf', 'png', 'jpg', 'jpeg'].includes(ext)) falhar(`${f.name}: use PDF, PNG ou JPG.`);
    if (f.size > 8 * MB) falhar(`${f.name}: o arquivo passa de 8 MB.`);
  });
  if (arquivos.reduce((s, f) => s + f.size, 0) > 25 * MB) falhar('Os anexos somam mais de 25 MB. Reduza os arquivos ou use um PDF único.');

  const total = itens.reduce((s, i) => s + i.valor, 0);
  const nomeCentro = (cid) => d.centros.find((c) => c.id === cid)?.nome || '';
  const grupos = new Map();
  itens.forEach((i) => {
    const k = `${i.favorecido_id}|${i.centro_id}`;
    if (!grupos.has(k)) grupos.set(k, { favorecido: i.bloco, centro: nomeCentro(i.centro_id), n: 0, total: 0 });
    const g = grupos.get(k); g.n += 1; g.total += i.valor;
  });
  const nFav = blocos.length;
  return formulario({
    titulo: 'Enviar solicitação de reembolso?',
    descricao: `Total de ${moeda(total)} para ${nFav} ${nFav > 1 ? 'favorecidos' : 'favorecido'}, em ${itens.length} ${itens.length > 1 ? 'despesas' : 'despesa'}. Vai para aprovação do Gerente ou Diretor do centro de custo e não pode ser editado depois de enviado.${grupos.size > 1 ? ` Vira ${grupos.size} reembolsos: um por favorecido e centro de custo.` : ''}`,
    campos: [{ tipo: 'html', largo: true, html: tabela({ linhas: [...grupos.values()], colunas: [
      { titulo: 'Favorecido', valor: (g) => h`<b>${g.favorecido}</b>` }, { titulo: 'Centro de custo', valor: (g) => g.centro },
      { titulo: 'Despesas', classe: 'num', valor: (g) => String(g.n) }, { titulo: 'Subtotal', classe: 'num', valor: (g) => moeda(g.total) },
    ] }) }],
    botao: 'Enviar solicitação',
    aoEnviar: async (_d, opId) => {
      // Arquivos primeiro; o comprovante único vale para todas as despesas.
      const idUnico = unico ? (await enviarArquivo(unico, 'COMPROVANTE')).id : null;
      const despesas = [];
      for (const i of itens) {
        const documentoId = idUnico || (await enviarArquivo(i.arquivo, 'COMPROVANTE')).id;
        despesas.push({ favorecido_id: i.favorecido_id, data: i.data, descricao: i.descricao, categoria: i.categoria, centro_id: i.centro_id, valor: i.valor, documento_id: documentoId });
      }
      const r = await api('/api/reembolsos/lote', { metodo: 'POST', opId: opId || novoId(), dados: { departamento: v('departamento'), despesas } });
      painel({
        titulo: 'Solicitação enviada',
        descricao: `Total: ${moeda(r.total)}. Você recebe a confirmação por e-mail.`,
        corpo: h`${tabela({ linhas: r.reembolsos, colunas: [
          { titulo: 'Reembolso', valor: (x) => h`<a href="#/minhas?tipo=reembolsos&id=${x.id}">${x.codigo}</a>` }, { titulo: 'Favorecido', valor: (x) => x.favorecido },
          { titulo: 'Centro de custo', valor: (x) => x.centro }, { titulo: 'Total', classe: 'num', valor: (x) => moeda(x.total) },
        ] })}<p>O formulário foi limpo para você fazer outra solicitação, se precisar.</p>`,
        largo: true,
      });
      avisar(`${r.reembolsos.length > 1 ? `${r.reembolsos.length} reembolsos enviados` : `${r.reembolsos[0].codigo} enviado`}.`);
      document.dispatchEvent(new Event('pendencias'));
      await recarregar();
      return r;
    },
  });
}

// Banco e PIX da própria pessoa (aparecem mascarados para os outros).
function editarBanco(d, aoConcluir) {
  return formulario({
    titulo: 'Meus dados bancários',
    descricao: 'Usados para o Financeiro pagar seus reembolsos. Os outros veem só o banco e o final da chave PIX.',
    campos: [
      { nome: 'banco', rotulo: 'Banco', max: 120, placeholder: 'Ex.: 260 - Nubank', largo: true },
      { nome: 'pix', rotulo: 'Chave PIX', max: 140, largo: true },
    ],
    valores: { banco: d.meu_banco?.banco || '', pix: d.meu_banco?.pix || '' },
    botao: 'Salvar',
    aoEnviar: async (dados, opId) => {
      const r = await api(`/api/usuarios/${estado.usuario.id}/dados-bancarios`, { metodo: 'PUT', opId, dados });
      avisar('Dados bancários salvos.');
      await aoConcluir();
      return r;
    },
  });
}
