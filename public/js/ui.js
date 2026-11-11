// Funções de interface compartilhadas pelas telas.

export const estado = { usuario: null, areas: [], modoTeste: false, dialogosAbertos: 0 };

// ---------- Texto seguro ----------
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

// Modelo de HTML que escapa tudo, exceto o que vier marcado com seguro().
class Seguro { constructor(s) { this.s = s; } toString() { return this.s; } }
export const seguro = (s) => new Seguro(s);
export function h(partes, ...valores) {
  let out = partes[0];
  valores.forEach((v, i) => {
    if (v instanceof Seguro) out += v.s;
    else if (Array.isArray(v)) out += v.map((x) => (x instanceof Seguro ? x.s : esc(x))).join('');
    else if (v === false || v == null) out += '';
    else out += esc(v);
    out += partes[i + 1];
  });
  return seguro(out);
}

// ---------- Servidor ----------
export const novoId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

export async function api(url, { metodo = 'GET', dados, opId } = {}) {
  const headers = { Accept: 'application/json' };
  if (metodo !== 'GET') {
    headers['Content-Type'] = 'application/json';
    headers['X-Request-Id'] = opId || novoId();
  }
  let r;
  try {
    r = await fetch(url, {
      method: metodo,
      headers,
      body: dados !== undefined ? JSON.stringify(dados) : undefined,
      credentials: 'same-origin',
    });
  } catch {
    const e = new Error('Sem conexão com o servidor. Confira a internet e tente de novo.');
    e.rede = true;
    throw e;
  }
  const corpo = await r.json().catch(() => null);
  if (!r.ok) {
    const e = new Error(corpo?.erro || `Erro ${r.status}.`);
    e.status = r.status;
    throw e;
  }
  return corpo;
}

// ---------- Avisos ----------
export function avisar(texto, tipo = 'ok') {
  const caixa = document.getElementById('avisos');
  const div = document.createElement('div');
  div.className = `aviso ${tipo === 'erro' ? 'erro' : ''}`;
  div.textContent = texto;
  caixa.append(div);
  setTimeout(() => div.remove(), tipo === 'erro' ? 7000 : 3500);
}

// ---------- Formatação ----------
export const dataHora = (v) => (v ? new Date(v).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '');
export const dataCurta = (v) => (v ? new Date(v).toLocaleDateString('pt-BR') : '');
export function documentoFmt(d) {
  if (!d) return '';
  if (d.length === 14) return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
  if (d.length === 11) return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
  return d;
}
export const situacao = (ativo) => (ativo ? h`<span class="selo">Ativo</span>` : h`<span class="selo off">Desativado</span>`);
export const pode = (...areas) => estado.usuario && (estado.usuario.adm || areas.some((a) => estado.usuario.permissoes.includes(a)));
export const nomeArea = (id) => estado.areas.find((a) => a.id === id)?.nome || id;

// ---------- Diálogos ----------
function abrirDialogo({ titulo, descricao, corpo, rodape, largo = false }) {
  const dlg = document.createElement('dialog');
  if (largo) dlg.classList.add('largo');
  dlg.innerHTML = h`
    <div class="dlg-topo"><h2>${titulo}</h2>${descricao ? h`<p>${descricao}</p>` : ''}</div>
    <div class="dlg-corpo">${corpo}</div>
    ${rodape ? h`<div class="dlg-rodape">${rodape}</div>` : ''}`.toString();
  document.body.append(dlg);
  estado.dialogosAbertos++;
  dlg.addEventListener('close', () => {
    estado.dialogosAbertos--;
    dlg.remove();
    document.dispatchEvent(new CustomEvent('dialogo-fechado'));
  });
  dlg.showModal();
  return dlg;
}

function campoHtml(c, valor) {
  const idc = `c-${c.nome}`;
  const req = c.obrigatorio ? seguro(' required') : '';
  const dis = c.desabilitado ? seguro(' disabled') : '';
  const ajuda = c.ajuda ? h`<small>${c.ajuda}</small>` : '';
  const largo = c.largo || c.tipo === 'textarea' || c.tipo === 'checks' ? ' largo' : '';
  if (c.tipo === 'checkbox') {
    return h`<label class="campo check${largo}"><input type="checkbox" name="${c.nome}" id="${idc}" ${valor ? seguro('checked') : ''}${dis}> <span>${c.rotulo}</span></label>`;
  }
  if (c.tipo === 'checks') {
    const marcados = new Set(valor || []);
    return h`<fieldset class="campo largo grupo-marcas"><span>${c.rotulo}</span>${ajuda}
      <div class="marcas">${c.opcoes.map((o) => h`<label><input type="checkbox" name="${c.nome}" value="${o.valor}" ${marcados.has(o.valor) ? seguro('checked') : ''}${dis}> ${o.rotulo}</label>`)}</div></fieldset>`;
  }
  let controle;
  if (c.tipo === 'select') {
    controle = h`<select name="${c.nome}" id="${idc}"${req}${dis}>
      ${c.vazio !== false ? h`<option value="">${c.vazio || 'Selecione'}</option>` : ''}
      ${c.opcoes.map((o) => h`<option value="${o.valor}" ${String(o.valor) === String(valor ?? '') ? seguro('selected') : ''}>${o.rotulo}</option>`)}
    </select>`;
  } else if (c.tipo === 'textarea') {
    controle = h`<textarea name="${c.nome}" id="${idc}" maxlength="${c.max || 4000}"${req}${dis}>${valor ?? ''}</textarea>`;
  } else {
    const tipo = { numero: 'number', email: 'email', url: 'url' }[c.tipo] || 'text';
    controle = h`<input type="${tipo}" name="${c.nome}" id="${idc}" value="${valor ?? ''}" maxlength="${c.max || 200}"
      ${c.min != null ? seguro(` min="${c.min}"`) : ''}${c.maxNum != null ? seguro(` max="${c.maxNum}"`) : ''}
      ${c.placeholder ? h` placeholder="${c.placeholder}"` : ''}${req}${dis}>`;
  }
  return h`<label class="campo${largo}" for="${idc}"><span>${c.rotulo}${c.obrigatorio ? ' *' : ''}</span>${controle}${ajuda}</label>`;
}

function lerFormulario(form, campos) {
  const dados = {};
  for (const c of campos) {
    if (c.desabilitado) continue;
    if (c.tipo === 'checkbox') dados[c.nome] = form.elements[c.nome].checked;
    else if (c.tipo === 'checks') dados[c.nome] = [...form.querySelectorAll(`input[name="${c.nome}"]:checked`)].map((i) => i.value);
    else dados[c.nome] = form.elements[c.nome].value;
  }
  return dados;
}

// Formulário em diálogo. Se o servidor recusar, o erro aparece no próprio diálogo.
// O identificador da operação é mantido em falha de rede (o reenvio não duplica)
// e trocado quando o servidor responde com erro (nada foi gravado).
export function formulario({ titulo, descricao, campos, valores = {}, pedirMotivo = false, botao = 'Salvar', aoEnviar, largo }) {
  return new Promise((resolve) => {
    const todos = pedirMotivo
      ? [...campos, { nome: 'motivo', rotulo: 'Motivo da alteração', tipo: 'texto', obrigatorio: true, largo: true, max: 500, ajuda: 'Fica registrado no histórico.' }]
      : campos;
    const dlg = abrirDialogo({
      titulo,
      descricao,
      largo,
      corpo: h`<form id="form-dlg" novalidate><div class="erro-dlg" hidden></div><div class="campos">${todos.map((c) => campoHtml(c, valores[c.nome]))}</div></form>`,
      rodape: h`<button type="button" class="btn" data-fechar>Cancelar</button><button type="submit" form="form-dlg" class="btn btn-principal">${botao}</button>`,
    });
    const form = dlg.querySelector('form');
    const caixaErro = dlg.querySelector('.erro-dlg');
    const enviar = dlg.querySelector('button[type="submit"]');
    let opId = novoId();
    let resultado = null;
    dlg.querySelector('[data-fechar]').addEventListener('click', () => dlg.close());
    dlg.addEventListener('close', () => resolve(resultado));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      caixaErro.hidden = true;
      const faltando = todos.find((c) => c.obrigatorio && !c.desabilitado && c.tipo !== 'checkbox' && c.tipo !== 'checks' && !String(form.elements[c.nome].value).trim());
      if (faltando) {
        caixaErro.textContent = `Preencha o campo "${faltando.rotulo}".`;
        caixaErro.hidden = false;
        form.elements[faltando.nome].focus();
        return;
      }
      enviar.disabled = true;
      enviar.textContent = 'Salvando…';
      try {
        resultado = await aoEnviar(lerFormulario(form, todos), opId);
        dlg.close();
      } catch (e) {
        if (!e.rede) opId = novoId();
        caixaErro.textContent = e.message;
        caixaErro.hidden = false;
        if (e.status === 409) document.dispatchEvent(new CustomEvent('recarregar-pagina'));
      } finally {
        enviar.disabled = false;
        enviar.textContent = botao;
      }
    });
    setTimeout(() => form.querySelector('input:not([disabled]),select:not([disabled]),textarea')?.focus(), 30);
  });
}

// Diálogo só de leitura, com conteúdo livre.
export function painel({ titulo, descricao, corpo, largo = true }) {
  const dlg = abrirDialogo({ titulo, descricao, corpo, largo, rodape: h`<button type="button" class="btn" data-fechar>Fechar</button>` });
  dlg.querySelector('[data-fechar]').addEventListener('click', () => dlg.close());
  return dlg;
}

// Ativar ou desativar com motivo.
export function mudarSituacao({ nome, ativo, url, versao, aoConcluir }) {
  const desativar = ativo;
  return formulario({
    titulo: desativar ? `Desativar ${nome}` : `Reativar ${nome}`,
    descricao: desativar
      ? 'O registro deixa de aparecer nas escolhas, mas continua no histórico. Pode ser reativado depois.'
      : 'O registro volta a aparecer nas escolhas.',
    campos: [],
    pedirMotivo: true,
    botao: desativar ? 'Desativar' : 'Reativar',
    aoEnviar: async (dados, opId) => {
      const r = await api(url, { metodo: 'POST', dados: { ativo: !ativo, versao, motivo: dados.motivo }, opId });
      avisar(desativar ? `${nome} desativado.` : `${nome} reativado.`);
      aoConcluir?.(r);
      return r;
    },
  });
}

// ---------- Histórico ----------
const ROTULOS = {
  nome: 'Nome', numero: 'Número', codigo: 'Código', tipo: 'Tipo', gerente_id: 'Gerente', diretor_id: 'Diretor',
  responsavel_id: 'Responsável', etiqueta_obrigatoria: 'Etiqueta obrigatória', ativo: 'Situação', descricao: 'Descrição',
  razao_social: 'Razão social', documento: 'CPF/CNPJ', email: 'E-mail', telefone: 'Telefone', contato: 'Contato',
  categorias: 'Categorias', observacoes: 'Observações', canal: 'Canal', vendedor: 'Nome na plataforma', url: 'Link',
  valor: 'Valor', ordem: 'Ordem', permissoes: 'Permissões', canal_principal: 'Canal principal',
};

function valorLegivel(chave, v) {
  if (v == null || v === '') return '—';
  if (chave === 'ativo') return v ? 'Ativo' : 'Desativado';
  if (chave === 'tipo') return { PROJETO: 'Projeto', AREA: 'Área', CATEGORIA: 'Categoria', UNIDADE: 'Unidade', CANAL: 'Canal' }[v] || v;
  if (typeof v === 'boolean') return v ? 'Sim' : 'Não';
  if (chave === 'permissoes' && Array.isArray(v)) return v.map(nomeArea).join(', ');
  if (Array.isArray(v)) return v.join(', ');
  if (typeof v === 'object') return v.canal ? `${v.canal}${v.vendedor ? ` (${v.vendedor})` : ''}` : JSON.stringify(v);
  return String(v);
}

export function mudancasHtml(antes, depois) {
  const chaves = [...new Set([...Object.keys(antes || {}), ...Object.keys(depois || {})])]
    .filter((k) => !['id', 'criado_em', 'atualizado_em', 'versao', 'fornecedor_id', 'grupos', 'primeiro_acesso', 'ultimo_acesso', 'numero_travado'].includes(k));
  if (!chaves.length) return '';
  return h`<dl class="mudancas">${chaves.map((k) => {
    const a = antes ? valorLegivel(k, antes[k]) : null;
    const d = depois ? valorLegivel(k, depois[k]) : null;
    return h`<dt>${ROTULOS[k] || k}</dt><dd>${antes && depois ? h`<del>${a}</del> → <ins>${d}</ins>` : (d ?? a)}</dd>`;
  })}</dl>`;
}

export async function verHistorico(entidade, id, nome) {
  const dlg = painel({ titulo: `Histórico: ${nome}`, corpo: h`<p class="carregando">Carregando…</p>` });
  try {
    const itens = await api(`/api/historico/${entidade}/${encodeURIComponent(id)}`);
    dlg.querySelector('.dlg-corpo').innerHTML = (itens.length
      ? h`<ul class="historico">${itens.map((i) => h`<li>
          <div class="quando">${dataHora(i.data)} · ${i.usuario_nome || i.usuario_email || 'Sistema'}</div>
          <strong>${i.acao}</strong>
          ${i.motivo ? h`<div class="motivo">Motivo: ${i.motivo}</div>` : ''}
          ${mudancasHtml(i.antes, i.depois)}
        </li>`)}</ul>`
      : h`<p class="vazio">Nenhuma alteração registrada.</p>`).toString();
  } catch (e) {
    dlg.querySelector('.dlg-corpo').textContent = e.message;
  }
}

// ---------- Tabela ----------
export function tabela({ colunas, linhas, vazio = 'Nada para mostrar.', classeLinha }) {
  if (!linhas.length) return h`<div class="tabela-caixa"><p class="vazio">${vazio}</p></div>`;
  return h`<div class="tabela-caixa"><table>
    <thead><tr>${colunas.map((c) => h`<th scope="col">${c.titulo}</th>`)}</tr></thead>
    <tbody>${linhas.map((l) => h`<tr class="${classeLinha ? classeLinha(l) : ''}">${colunas.map((c) => h`<td>${c.valor(l)}</td>`)}</tr>`)}</tbody>
  </table></div>`;
}
