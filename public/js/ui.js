// Funções de interface compartilhadas pelas telas.
import { tocar } from './som.js';

export const estado = {
  usuario: null, areas: [], modoTeste: false, dialogosAbertos: 0, papeis: {}, pendencias: {},
};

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
    // Sem login no Authelia: vai para a tela de login, que traz a pessoa de volta depois.
    // Proteção contra vai e volta: se já foi mandado ao login há menos de 1 minuto e voltou sem
    // sessão, mostra o erro em vez de redirecionar de novo.
    if (r.status === 401 && corpo?.loginUrl) {
      if (estado.usuario) {
        renovarSessao(corpo.loginUrl);
        const e = new Error('Sua sessão venceu. Entre novamente na outra aba e volte para salvar. O formulário continua preenchido.');
        e.status = 401;
        throw e;
      }
      let ultima = 0;
      try { ultima = Number(sessionStorage.getItem('ida_login') || 0); } catch { /* sem armazenamento */ }
      if (Date.now() - ultima > 60 * 1000) {
        try { sessionStorage.setItem('ida_login', String(Date.now())); } catch { /* sem armazenamento */ }
        location.href = loginComVolta(corpo.loginUrl, location.hash);
        await new Promise(() => {});
      }
      const e = new Error('O login foi feito, mas o sistema não conseguiu confirmar sua sessão. Aguarde um minuto e recarregue a página; se continuar, avise o administrador.');
      e.status = 401;
      throw e;
    }
    const e = new Error(corpo?.erro || `Erro ${r.status}.`);
    e.status = r.status;
    throw e;
  }
  return corpo;
}

let renovacao = null;
function renovarSessao(loginUrl) {
  if (renovacao) return;
  const usuarioId = estado.usuario.id;
  const dlg = abrirDialogo({
    titulo: 'Entre novamente para continuar',
    descricao: 'Sua sessão venceu. Seus campos e anexos continuam nesta aba. Faça login na outra aba, volte e confirme abaixo. Depois, envie o formulário novamente.',
    corpo: h`<p data-sessao-erro role="status"></p>`,
    rodape: h`<a class="btn btn-principal" href="${loginComVolta(loginUrl, location.hash)}" target="_blank" rel="noopener">Entrar novamente</a><button class="btn" type="button" data-sessao-continuar>Já entrei, continuar</button>`,
  });
  renovacao = dlg;
  dlg.addEventListener('close', () => { renovacao = null; });
  dlg.querySelector('[data-sessao-continuar]').addEventListener('click', async () => {
    const mensagem = dlg.querySelector('[data-sessao-erro]');
    try {
      const me = await api('/api/me');
      if (me.usuario.id !== usuarioId) {
        mensagem.textContent = 'Entre com o mesmo usuário que começou este formulário para continuar.';
        return;
      }
      dlg.close();
    } catch (e) { mensagem.textContent = e.message; }
  });
}

// O login volta para a tela que estava aberta (ex.: a ficha do item lida pelo QR no celular sem login).
// O destino vai no endereço de retorno do Authelia como ?volta=/estoque-item?id=5; o "#" não passa
// pelo login. Sem isso, a pessoa entrava e caía no Início.
export function loginComVolta(loginUrl, hash) {
  const destino = String(hash || '').replace(/^#/, '');
  if (!destinoDaVolta(`?volta=${encodeURIComponent(destino)}`)) return loginUrl;
  try {
    const u = new URL(loginUrl);
    const rd = new URL(u.searchParams.get('rd'));
    rd.searchParams.set('volta', destino);
    u.searchParams.set('rd', rd.toString());
    return u.toString();
  } catch { return loginUrl; }
}

// Na volta do login: a tela pedida (só telas do sistema, "/nome-da-tela" com parâmetros).
export function destinoDaVolta(search) {
  const v = new URLSearchParams(search || '').get('volta') || '';
  return /^\/[a-z0-9][a-z0-9-]*(\?[^#]*)?$/i.test(v) ? v : null;
}

// Envia um arquivo e devolve { id, nome }. O tipo real é conferido no servidor.
export async function enviarArquivo(arquivo, tipo, {planoUsuarioId=null,solicitacaoUsuarioId=null,creditoRh=false,nomePlano=null,opId=null}={}) {
  const limite=planoUsuarioId ? 12 : 10;
  if (arquivo.size > limite * 1024 * 1024) throw new Error(`"${arquivo.name}" passa de ${limite} MB.`);
  const conteudo = await new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
    fr.onerror = () => reject(new Error(`Não foi possível ler "${arquivo.name}".`));
    fr.readAsDataURL(arquivo);
  });
  return api(planoUsuarioId ? '/api/documentos/plano-estudo' : solicitacaoUsuarioId ? '/api/documentos/solicitacao-rh' : creditoRh?'/api/documentos/credito-rh':'/api/documentos', { metodo: 'POST',opId, dados: { tipo, nome: arquivo.name, conteudo,nome_plano:nomePlano,...(planoUsuarioId||solicitacaoUsuarioId ? {usuario_id:planoUsuarioId||solicitacaoUsuarioId} : {}) } });
}

// ---------- Ícones dos botões Duplicar (copiar) e Excluir (lixeira vermelha) ----------
export const ICONE_COPIAR = seguro(`<svg class="icone" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7.5 5.5v-.5a2 2 0 0 1 2-2h.5M12.5 3h2M17 3h1a2 2 0 0 1 2 2v1M20 9v2.5M20 14.5v.5a2 2 0 0 1-2 2h-.5"/><rect x="3" y="8" width="13" height="13" rx="3"/><path d="M9.5 11.5v6M6.5 14.5h6"/></svg>`);
export const ICONE_LIXEIRA = seguro(`<svg class="icone icone-lixeira" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M8.6 1h6.8a.6.6 0 0 1 .6.6V3H8V1.6a.6.6 0 0 1 .6-.6zM4 5.4A1.9 1.9 0 0 1 5.9 3.5h12.2A1.9 1.9 0 0 1 20 5.4V7H4zM5 8.5h14l-1.1 13.6a1 1 0 0 1-1 .9H7.1a1 1 0 0 1-1-.9z"/><path class="icone-lixeira-riscos" d="M10 12v7M14 12v7" fill="none" stroke-width="1.7" stroke-linecap="round"/></svg>`);

// ---------- Arquivo escolhido (antes de enviar) ----------
// Todo campo de arquivo do sistema mostra o arquivo escolhido com "Ver" (abre numa aba nova)
// e "Excluir" (limpa o campo para escolher outro). Vale para compras, reembolso, propostas etc.
const tamanhoArquivo = (b) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

function mostrarArquivoEscolhido(inp) {
  const prox = inp.nextElementSibling;
  let caixa = prox?.classList?.contains('arq-escolhido') ? prox : null;
  if (!inp.files?.length) {
    caixa?.remove();
    inp.classList.remove('arq-oculto');
    return;
  }
  if (!caixa) {
    caixa = document.createElement('span');
    caixa.className = 'arq-escolhido';
    inp.after(caixa);
  }
  caixa.innerHTML = h`${[...inp.files].map((f, n) => h`<span class="arq-item">
    <span class="arq-nome" title="${f.name}">${f.name}</span><small>${tamanhoArquivo(f.size)}</small>
    <button type="button" class="link" data-arq-ver="${n}">Ver</button>
    <button type="button" class="link texto-perigo" data-arq-excluir>Excluir</button></span>`)}`.toString();
  inp.classList.add('arq-oculto');
}

document.addEventListener('change', (ev) => {
  if (ev.target instanceof HTMLInputElement && ev.target.type === 'file') mostrarArquivoEscolhido(ev.target);
});
document.addEventListener('click', (ev) => {
  const b = ev.target.closest?.('[data-arq-ver], [data-arq-excluir]');
  if (!b) return;
  ev.preventDefault();
  ev.stopPropagation();
  const inp = b.closest('.arq-escolhido')?.previousElementSibling;
  if (!(inp instanceof HTMLInputElement)) return;
  if (b.hasAttribute('data-arq-excluir')) {
    inp.value = '';
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    inp.focus();
    return;
  }
  const arq = inp.files?.[Number(b.dataset.arqVer)];
  if (!arq) return;
  const url = URL.createObjectURL(arq);
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}, true);
// Formulário limpo (reset): some o arquivo mostrado.
document.addEventListener('reset', (ev) => {
  setTimeout(() => ev.target.querySelectorAll?.('input[type="file"]').forEach(mostrarArquivoEscolhido), 0);
});

// ---------- Avisos ----------
// Aviso no canto da tela, com um ícone animado (check ao salvar, exclamação no erro) e o som certo.
export function avisar(texto, tipo = 'ok', { som = true } = {}) {
  const caixa = document.getElementById('avisos');
  const div = document.createElement('div');
  div.className = `aviso ${tipo === 'erro' ? 'erro' : ''}`;
  div.innerHTML = tipo === 'erro'
    ? '<svg class="aviso-icone" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 7v6M12 16.5v.5"/></svg>'
    : '<svg class="aviso-icone" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path class="check" d="M7 12.5l3.2 3.2L17 9"/></svg>';
  const span = document.createElement('span');
  span.textContent = texto;
  div.append(span);
  caixa.append(div);
  if (som) tocar(tipo === 'erro' ? 'erro' : 'ok');
  setTimeout(() => { div.classList.add('saindo'); setTimeout(() => div.remove(), 300); }, tipo === 'erro' ? 7000 : 3500);
}

// ---------- Formatação ----------
export const dataHora = (v) => (v ? new Date(v).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '');
export const dataCurta = (v) => (v ? new Date(v).toLocaleDateString('pt-BR') : '');
// Datas AAAA-MM-DD (sem fuso).
export const dataBR = (s) => (s ? String(s).slice(0, 10).split('-').reverse().join('/') : '');
export const moeda = (v) => (v == null || v === '' ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
export const num = (v) => (v == null || v === '' ? '—' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 3 }));
export const hojeISO = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
export const mesISO = () => hojeISO().slice(0, 7);
export function documentoFmt(d) {
  if (!d) return '';
  if (d.length === 14) return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
  if (d.length === 11) return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
  return d;
}
// Código de pedido ou reembolso em letra pequena, embaixo da informação principal.
export const codigoPequeno = (codigo, link = '') => (link
  ? h`<span class="codigo-pequeno"><a href="${link}">${codigo}</a></span>`
  : h`<span class="codigo-pequeno">${codigo}</span>`);
// Título de um pedido: o primeiro item e quantos mais ("Parafuso m5 e mais 7 itens").
export const tituloPedido = (nome, n) => (nome ? `${nome}${n > 1 ? ` e mais ${n - 1} ${n - 1 === 1 ? 'item' : 'itens'}` : ''}` : 'Pedido sem itens');
export const situacao = (ativo) => (ativo ? h`<span class="selo">Ativo</span>` : h`<span class="selo off">Desativado</span>`);
export const pode = (...areas) => estado.usuario && (estado.usuario.adm || areas.some((a) => estado.usuario.permissoes.includes(a)));
// Paga, anula, estorna e altera em Contas a pagar, Reembolsos e vouchers: perfil Administrador ou Financeiro.
export const gravaFin = () => Boolean(estado.papeis?.fin_grava);
// A pessoa abre a tela? O menu manda (a regra fica no roteador, em app.js). Usado para não mostrar
// links que levariam a "Sem acesso".
export const abre = (rota) => (estado.podeAbrir ? estado.podeAbrir(String(rota).split('?')[0]) : true);
export const nomeArea = (id) => estado.areas.find((a) => a.id === id)?.nome || id;
export const normal = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Rótulos e cores dos estados.
export const ESTADOS_ITEM = {
  RASCUNHO: ['Rascunho', 'off'],
  AGUARDANDO_NECESSIDADE: ['Necessidade: Gerente', 'alerta'],
  AGUARDANDO_DIRETOR_NECESSIDADE: ['Necessidade: Diretor', 'alerta'],
  CORRECAO_SOLICITACAO: ['Devolvido ao solicitante', 'perigo'],
  NAO_ENVIADO: ['Em cotação', 'info'],
  NOVA_COTACAO: ['Nova cotação', 'info'],
  AGUARDANDO_GESTOR: ['Cotação: Gerente', 'alerta'],
  AGUARDANDO_DIRETOR: ['Cotação: Diretor', 'alerta'],
  APROVADO: ['Aprovado para compra', ''],
  RECUSADO: ['Recusado', 'off'],
  CANCELADO: ['Cancelado', 'off'],
};
export const COMPRA = {
  COMPRADO: ['Comprado', 'info'],
  EM_TRANSPORTE: ['Em transporte', 'info'],
  PARCIAL: ['Parcialmente recebido', 'alerta'],
  AGUARDANDO_INSPECAO: ['Aguardando inspeção', 'alerta'],
  ENTREGUE: ['Entregue', ''],
  CANCELADO: ['Cancelado', 'off'],
};
export const TIPOS_ITEM = { PREVISTO: 'Previsto', PREVISTO_ACIMA: 'Previsto acima', NAO_PREVISTO: 'Não previsto', AREA: 'Área' };
// Item de serviço (mesma regra do servidor, src/lib/regras.js): não tem chegada nem entra no estoque.
export {CATEGORIA_SERVICO,UNIDADE_SERVICO,ehServico} from './classificacao-item.js';
export const selo = (mapa, chave) => {
  const [rotulo, cor] = mapa[chave] || [chave, 'off'];
  return h`<span class="selo ${cor}">${rotulo}</span>`;
};
// Situação do item: depois da compra, vem do registro de compra.
export function situacaoItem(i) {
  if (i.compra_situacao) {
    if (i.compra_situacao === 'COMPRADO' && i.quem_paga === 'EMPRESA' && !i.pago_em && !i.pago_legado) return h`<span class="selo alerta">Aguardando pagamento</span>`;
    return selo(COMPRA, i.compra_situacao);
  }
  return selo(ESTADOS_ITEM, i.estado);
}

// ---------- Diálogos ----------
function abrirDialogo({ titulo, descricao, corpo, rodape, largo = false, lateral = false }) {
  const dlg = document.createElement('dialog');
  // Os formulários abertos pelas telas do HTML.RH mantêm sua tipografia e seus componentes.
  if ([...document.querySelectorAll?.('[data-rh-visual]') || []].some((e) => !e.closest('[hidden]'))) dlg.setAttribute('data-rh-visual', '');
  if (largo) dlg.classList.add('largo');
  if (lateral) dlg.classList.add('lateral-dlg');
  dlg.innerHTML = h`
    <div class="dlg-topo"><div><h2>${titulo}</h2>${descricao ? h`<p>${descricao}</p>` : ''}</div>
      <button type="button" class="fechar" data-x aria-label="Fechar">×</button></div>
    <div class="dlg-corpo">${corpo}</div>
    ${rodape ? h`<div class="dlg-rodape">${rodape}</div>` : ''}`.toString();
  document.body.append(dlg);
  estado.dialogosAbertos++;
  dlg.querySelector('[data-x]').addEventListener('click', () => dlg.close());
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
  if (c.tipo === 'html') return h`<div class="campo largo">${c.html}</div>`;
  // Seção recolhida ("Mais detalhes"): campos pouco usados ficam fechados; valor aqui é o objeto de valores do formulário.
  if (c.tipo === 'recolhido') {
    return h`<details class="campo largo campos-recolhidos"><summary>${c.rotulo}</summary>
      <div class="campos">${c.campos.map((x) => campoHtml(x, valor?.[x.nome]))}</div></details>`;
  }
  let controle;
  if (c.tipo === 'select') {
    const opcao = (o) => h`<option value="${o.valor}" ${String(o.valor) === String(valor ?? '') ? seguro('selected') : ''}>${o.rotulo}</option>`;
    // Opções com "grupo" viram <optgroup>, na ordem em que vêm (ex.: categorias agrupadas como a DRE).
    const blocos = [];
    for (const o of c.opcoes) {
      if (blocos.length && blocos.at(-1).grupo === (o.grupo || '')) blocos.at(-1).opcoes.push(o);
      else blocos.push({ grupo: o.grupo || '', opcoes: [o] });
    }
    controle = h`<select name="${c.nome}" id="${idc}"${req}${dis}>
      ${c.vazio !== false ? h`<option value="">${c.vazio || 'Selecione'}</option>` : ''}
      ${blocos.map((b) => (b.grupo ? h`<optgroup label="${b.grupo}">${b.opcoes.map(opcao)}</optgroup>` : h`${b.opcoes.map(opcao)}`))}
    </select>`;
  } else if (c.tipo === 'textarea') {
    controle = h`<textarea name="${c.nome}" id="${idc}" maxlength="${c.max || 4000}"${req}${dis}>${valor ?? ''}</textarea>`;
  } else if (c.tipo === 'arquivo') {
    controle = h`<input type="file" name="${c.nome}" id="${idc}" accept=".pdf,.png,.jpg,.jpeg,.webp,.xml"${req}${dis}>`;
  } else {
    const tipo = { numero: 'number', email: 'email', url: 'url', data: 'date',mes:'month', hora: 'time', moeda: 'text', decimal: 'text' }[c.tipo] || 'text';
    const modo = c.tipo === 'moeda' || c.tipo === 'decimal' ? seguro(' inputmode="decimal"') : '';
    let v = valor ?? '';
    if ((c.tipo === 'moeda' || c.tipo === 'decimal') && v !== '') v = String(v).replace('.', ',');
    controle = h`<input type="${tipo}" name="${c.nome}" id="${idc}" value="${v}" maxlength="${c.max || 200}"${modo}${c.tipo === 'hora' ? seguro(' step="60"') : ''}
      ${c.min != null ? seguro(` min="${c.min}"`) : ''}${c.maxNum != null ? seguro(` max="${c.maxNum}"`) : ''}
      ${c.placeholder ? h` placeholder="${c.placeholder}"` : ''}${c.lista ? h` list="${c.lista}"` : ''}${req}${dis}>`;
  }
  return h`<label class="campo${largo}" for="${idc}"><span>${c.rotulo}${c.obrigatorio ? ' *' : ''}</span>${controle}${ajuda}</label>`;
}

async function lerFormulario(form, campos) {
  const dados = {};
  for (const c of campos) {
    if (c.desabilitado || c.tipo === 'html') continue;
    if (c.tipo === 'checkbox') dados[c.nome] = form.elements[c.nome].checked;
    else if (c.tipo === 'checks') dados[c.nome] = [...form.querySelectorAll(`input[name="${c.nome}"]:checked`)].map((i) => i.value);
    else if (c.tipo === 'arquivo') {
      const arq = form.elements[c.nome].files[0];
      dados[c.nome] = arq ? (await enviarArquivo(arq, c.docTipo || 'OUTRO')).id : null;
    } else dados[c.nome] = form.elements[c.nome].value;
  }
  return dados;
}

// Diálogo de envio com corpo livre. Se o servidor recusar, o erro aparece no próprio diálogo.
// O identificador da operação é mantido em falha de rede (o reenvio não duplica)
// e trocado quando o servidor responde com erro (nada foi gravado).
let contadorDialogos = 0;
export function dialogoEnvio({ titulo, descricao, corpo, botao = 'Salvar', largo, perigo = false, aoMontar, validar, aoEnviar }) {
  return new Promise((resolve) => {
    // Cada janela tem o seu formulário: com uma janela aberta por cima de outra (ex.: Nova proposta
    // sobre a Cotação), o botão precisa enviar o formulário da sua janela, não o da de baixo.
    const idForm = `form-dlg-${++contadorDialogos}`;
    const dlg = abrirDialogo({
      titulo,
      descricao,
      largo,
      corpo: h`<form id="${idForm}" novalidate><div class="erro-dlg" hidden></div>${corpo}</form>`,
      rodape: h`<button type="button" class="btn" data-fechar>Cancelar</button><button type="submit" form="${idForm}" class="btn ${perigo ? 'btn-perigo-cheio' : 'btn-principal'}">${botao}</button>`,
    });
    const form = dlg.querySelector('form');
    const caixaErro = dlg.querySelector('.erro-dlg');
    const enviar = dlg.querySelector('button[type="submit"]');
    let opId = novoId();
    let resultado = null;
    dlg.querySelector('[data-fechar]').addEventListener('click', () => dlg.close());
    dlg.addEventListener('close', () => resolve(resultado));
    aoMontar?.(dlg, form);
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      caixaErro.hidden = true;
      const problema = validar?.(form);
      if (problema) {
        caixaErro.textContent = problema;
        caixaErro.hidden = false;
        // O aviso fica no topo do formulário: com a janela rolada para baixo, ele precisa aparecer.
        if (!form.contains(document.activeElement) || document.activeElement === enviar) caixaErro.scrollIntoView({ block: 'nearest' });
        return;
      }
      enviar.disabled = true;
      enviar.textContent = 'Salvando…';
      try {
        resultado = await aoEnviar(form, opId);
        dlg.close();
      } catch (e) {
        if (!e.rede) opId = novoId();
        caixaErro.textContent = e.message;
        caixaErro.hidden = false;
        caixaErro.scrollIntoView({ block: 'nearest' });
        if (e.status === 409) document.dispatchEvent(new CustomEvent('recarregar-pagina'));
      } finally {
        enviar.disabled = false;
        enviar.textContent = botao;
      }
    });
    setTimeout(() => form.querySelector('input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea')?.focus(), 30);
  });
}

// Formulário a partir de uma lista de campos.
export function formulario({ titulo, descricao, campos, valores = {}, pedirMotivo = false, botao = 'Salvar', aoEnviar, largo, perigo, aoMontar }) {
  const todos = pedirMotivo
    ? [...campos, { nome: 'motivo', rotulo: typeof pedirMotivo === 'string' ? pedirMotivo : 'Motivo da alteração', tipo: 'texto', obrigatorio: true, largo: true, max: 500, ajuda: 'Fica registrado no histórico.' }]
    : campos;
  // Campos dentro de seções recolhidas contam como campos do formulário (validação e leitura).
  const planos = todos.flatMap((c) => (c.tipo === 'recolhido' ? c.campos : [c]));
  return dialogoEnvio({
    titulo,
    descricao,
    largo,
    perigo,
    botao,
    aoMontar,
    corpo: h`<div class="campos">${todos.map((c) => campoHtml(c, c.tipo === 'recolhido' ? valores : valores[c.nome]))}</div>`,
    validar: (form) => {
      const faltando = planos.find((c) => c.obrigatorio && !c.desabilitado && !['checkbox', 'checks', 'html'].includes(c.tipo)
        && !(c.tipo === 'arquivo' ? form.elements[c.nome].files.length : String(form.elements[c.nome].value).trim()));
      if (faltando) {
        form.elements[faltando.nome]?.closest('details')?.setAttribute('open', '');
        form.elements[faltando.nome]?.focus();
        return `Preencha o campo "${faltando.rotulo}".`;
      }
      return null;
    },
    aoEnviar: async (form, opId) => aoEnviar(await lerFormulario(form, planos), opId),
  });
}

export { campoHtml };

// Pedido de confirmação simples, com motivo opcional.
// efeitos: lista do que muda junto (ex.: reembolso cancelado), mostrada antes de confirmar.
export function confirmar({ titulo, descricao, botao = 'Confirmar', motivo = false, perigo = false, efeitos = null, aoEnviar }) {
  const campos = efeitos?.length
    ? [{ tipo: 'html', largo: true, html: h`<div class="efeitos"><strong>Isto também vai:</strong><ul>${efeitos.map((e) => h`<li>${e}</li>`)}</ul></div>` }]
    : [];
  return formulario({
    titulo, descricao, botao, perigo, campos, pedirMotivo: motivo, aoEnviar: (d, opId) => aoEnviar(d.motivo, opId),
  });
}

// Diálogo só de leitura, com conteúdo livre. lateral = painel de detalhes à direita.
export function painel({ titulo, descricao, corpo, largo = true, lateral = false }) {
  const dlg = abrirDialogo({ titulo, descricao, corpo, largo, lateral });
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
    perigo: desativar,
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
  etiqueta_obrigatoria: 'Etiqueta obrigatória', ativo: 'Situação', descricao: 'Descrição',
  razao_social: 'Razão social', documento: 'CPF/CNPJ', email: 'E-mail', telefone: 'Telefone', contato: 'Contato',
  categorias: 'Categorias', observacoes: 'Observações', url: 'Link', site: 'Site', sigla: 'Sigla', fracionavel: 'Aceita fração',
  valor: 'Valor', ordem: 'Ordem', permissoes: 'Permissões', fin_perfil: 'Perfil no Financeiro', estado: 'Situação', quantidade: 'Quantidade', preco: 'Preço',
  frete: 'Frete', unidade: 'Unidade', categoria: 'Categoria', importacao: 'Importação', prioridade: 'Prioridade', link: 'Link',
  subproduto: 'Subproduto', lista: 'Lista', total: 'Total', itens: 'Itens', fornecedor: 'Fornecedor', unitario: 'Unitário',
  referencia: 'Modelo / referência', responsavel: 'Responsável', manual: 'Manual',
  emprestavel_lava: 'Disponível para empréstimo LAVA', prazo_em: 'Prazo de devolução', pendente: 'Quantidade pendente',
  situacao: 'Situação', previsao_entrega: 'Previsão de entrega', rastreio: 'Rastreio', transportadora: 'Transporte',
  numero_pedido_fornecedor: 'Pedido no fornecedor', local_id: 'Local', centro_id: 'Projeto', serie: 'Série', saldo: 'Saldo',
  destino: 'Destino', centro: 'Centro de custo', aprovada: 'Aprovadas', reprovada: 'Reprovadas', tratativa: 'Tratativa',
  estoque: 'Estoque', inspetor: 'Inspetor', dispensada: 'Sem inspeção', quem_paga: 'Quem paga', data: 'Data', forma: 'Forma',
  saldo_inicial: 'Saldo inicial', inicio: 'Início', credito_mensal: 'Crédito mensal', para: 'Para', anulado: 'Anulado',
  despesas: 'Despesas', anexos: 'Anexos', baixa: 'Baixa', revisao: 'Revisão',
};

function valorLegivel(chave, v) {
  if (v == null || v === '') return '—';
  if (chave === 'ativo') return v ? 'Ativo' : 'Desativado';
  if (chave === 'tipo') return { PROJETO: 'Projeto', AREA: 'Área', CATEGORIA: 'Categoria', UNIDADE: 'Unidade', ...TIPOS_ITEM }[v] || v;
  if (chave === 'estado' && ESTADOS_ITEM[v]) return ESTADOS_ITEM[v][0];
  if (chave === 'situacao' && COMPRA[v]) return COMPRA[v][0];
  if (typeof v === 'boolean') return v ? 'Sim' : 'Não';
  if (chave === 'permissoes' && Array.isArray(v)) return v.map(nomeArea).join(', ');
  if (Array.isArray(v)) return v.join(', ');
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

export function mudancasHtml(antes, depois) {
  const chaves = [...new Set([...Object.keys(antes || {}), ...Object.keys(depois || {})])]
    .filter((k) => !['id', 'criado_em', 'atualizado_em', 'versao', 'fornecedor_id', 'grupos', 'primeiro_acesso', 'ultimo_acesso',
      'numero_travado', 'rotulo', 'centro_id_num', 'criado_por', 'aguardando_desde', 'lembretes', 'pedido_id', 'seq', 'material_id'].includes(k));
  if (!chaves.length) return '';
  return h`<dl class="mudancas">${chaves.map((k) => {
    const a = antes ? valorLegivel(k, antes[k]) : null;
    const d = depois ? valorLegivel(k, depois[k]) : null;
    return h`<dt>${ROTULOS[k] || k}</dt><dd>${antes && depois ? h`<del>${a}</del> → <ins>${d}</ins>` : (d ?? a)}</dd>`;
  })}</dl>`;
}

export async function verHistorico(entidade, id, nome) {
  const dlg = painel({ titulo: `Histórico: ${nome}`, corpo: h`<p class="carregando">Carregando…</p>`, lateral: true });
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
// Colunas: { titulo, valor(l), ordem?(l) (valor para ordenar), classe? }.
// No celular, cada linha vira um cartão (o título da coluna aparece ao lado do valor).
// selecionar: { habilitado?(l) } cria uma caixa de seleção por linha (name="sel", value=id).
export function tabela({ colunas: todasColunas, linhas, vazio = 'Nada para mostrar.', classeLinha, selecionar, chave = 'id' }) {
  // Colunas condicionais (ex.: só para quem vê os números) podem vir como false: ficam de fora.
  const colunas = todasColunas.filter(Boolean);
  if (!linhas.length) return h`<div class="tabela-caixa"><p class="vazio">${vazio}</p></div>`;
  const cols = selecionar
    ? [{ titulo: h`<input type="checkbox" data-sel-todos aria-label="Selecionar todos">`, sel: true, valor: (l) => ((selecionar.habilitado?.(l) ?? true)
      ? h`<input type="checkbox" name="sel" value="${l[chave]}" aria-label="Selecionar">` : '') }, ...colunas]
    : colunas;
  const ordenavel = (c) => !c.sel && c.ordenavel !== false && typeof c.titulo === 'string' && c.titulo.trim();
  return h`<div class="tabela-caixa"><table>
    <thead><tr>${cols.map((c, i) => (ordenavel(c)
      ? h`<th scope="col" aria-sort="none" class="${c.classe || ''}"><button type="button" class="ordenar" data-ordenar="${i}" title="Ordenar de A a Z; clique novamente para inverter">${c.titulo}</button></th>`
      : h`<th scope="col"${c.ordenavel === false ? h` data-sem-ordenacao` : ''} class="${c.sel ? 'col-sel' : ''} ${c.classe || ''}">${c.titulo}</th>`))}</tr></thead>
    <tbody>${linhas.map((l) => h`<tr class="${classeLinha ? classeLinha(l) : ''}">${cols.map((c) => {
      const titulo = c.sel || c.titulo instanceof Seguro ? '' : c.titulo;
      return h`<td data-rotulo="${titulo}" class="${c.sel ? 'col-sel' : ''} ${c.classe || ''}"${c.ordem ? h` data-v="${c.ordem(l) ?? ''}"` : ''}>${c.valor(l)}</td>`;
    })}</tr>`)}</tbody>
  </table></div>`;
}

// Ações de uma linha: as principais à vista, as demais num menu "Mais".
export function acoes(principais = [], extras = []) {
  const b = (a) => h`<button type="button" class="${a.menu ? 'item-menu' : 'btn btn-pequeno'} ${a.perigo ? 'btn-perigo' : ''} ${a.principal ? 'btn-principal' : ''}" data-acao="${a.acao}" data-id="${a.id}">${a.rotulo}</button>`;
  const visiveis = principais.filter(Boolean);
  const menu = extras.filter(Boolean);
  return h`<div class="acoes">${visiveis.map(b)}${menu.length ? h`<details class="mais"><summary class="btn btn-pequeno" aria-label="Mais ações">⋯</summary>
    <div class="menu">${menu.map((a) => b({ ...a, menu: true }))}</div></details>` : ''}</div>`;
}

// Ordenação por clique no título da coluna, para qualquer tabela.
document.addEventListener('click', (ev) => {
  const todos = ev.target.closest('[data-sel-todos]');
  if (todos) {
    todos.closest('table').querySelectorAll('input[name="sel"]').forEach((c) => { c.checked = todos.checked; });
    todos.closest('table').dispatchEvent(new Event('change', { bubbles: true }));
  }
  // Fecha menus "Mais" abertos ao clicar fora (ou depois de escolher uma ação).
  document.querySelectorAll('details.mais[open]').forEach((d) => { if (!d.contains(ev.target) || ev.target.closest('.item-menu')) d.open = false; });
});

export const selecionados = (el) => [...el.querySelectorAll('input[name="sel"]:checked')].map((c) => c.value);

// Liga cliques em botões com data-acao="nome" às funções informadas.
export function aoClicar(el, acoesMapa) {
  el.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-acao]');
    if (!b || !el.contains(b)) return;
    const fn = acoesMapa[b.dataset.acao];
    if (fn) {
      ev.preventDefault();
      Promise.resolve(fn(b.dataset.id, b)).catch((e) => avisar(e.message, 'erro'));
    }
  });
}

export const cabecalho = (titulo, texto, acoesHtml = '') =>
  h`<div class="cabecalho"><div><h1>${titulo}</h1>${texto ? h`<p>${texto}</p>` : ''}</div>${acoesHtml ? h`<div class="acoes">${acoesHtml}</div>` : ''}</div>`;

export function abas(lista, atual) {
  return h`<div class="abas" role="tablist">${lista.map(([id, rotulo, n]) => h`<button type="button" role="tab" data-acao="aba" data-id="${id}" aria-selected="${String(id === atual)}">${rotulo}${n ? h`<span class="cont">${n}</span>` : ''}</button>`)}</div>`;
}

export const numeros = (lista) => h`<div class="kpis">${lista.filter(Boolean).map(([rotulo, valor, sub, link]) => (link
  ? h`<a class="kpi" href="#/${link}"><span>${rotulo}</span><strong>${valor}</strong>${sub ? h`<small>${sub}</small>` : ''}</a>`
  : h`<div class="kpi"><span>${rotulo}</span><strong>${valor}</strong>${sub ? h`<small>${sub}</small>` : ''}</div>`))}</div>`;

// Busca com atraso curto, para não redesenhar a cada tecla.
export function aoDigitar(el, fn, espera = 150) {
  let t;
  el.addEventListener('input', (ev) => {
    if (!ev.target.dataset.filtro) return;
    clearTimeout(t);
    t = setTimeout(() => fn(ev.target.dataset.filtro, ev.target.value, ev.target), ev.target.type === 'search' ? espera : 0);
  });
}

export const filtroSituacao = (valor) => h`<label>Situação
  <select data-filtro="situacao">
    <option value="ativos" ${valor === 'ativos' ? seguro('selected') : ''}>Ativos</option>
    <option value="inativos" ${valor === 'inativos' ? seguro('selected') : ''}>Desativados</option>
    <option value="todos" ${valor === 'todos' ? seguro('selected') : ''}>Todos</option>
  </select></label>`;
export const passaSituacao = (ativo, f) => f === 'todos' || (f === 'ativos' ? ativo : !ativo);

// Parâmetros da rota atual (#/projeto?id=3).
export const parametros = () => new URLSearchParams(location.hash.split('?')[1] || '');

// Listas usadas em vários formulários (guardadas por alguns segundos).
const cache = new Map();
export async function emCache(url, ms = 15000) {
  const c = cache.get(url);
  if (c && Date.now() - c.t < ms) return c.v;
  const v = await api(url);
  cache.set(url, { t: Date.now(), v });
  return v;
}
export const limparCache = () => cache.clear();
export async function opcoesLista(tipo) {
  const lista = await emCache(`/api/listas?tipo=${tipo}`);
  return lista.filter((i) => i.ativo).map((i) => ({ valor: i.valor, rotulo: i.valor, fracionavel: i.fracionavel }));
}
export async function opcoesPessoas() {
  return (await emCache('/api/usuarios/opcoes')).map((p) => ({ valor: p.id, rotulo: `${p.nome} (${p.email})` }));
}
// Responsável por um item do estoque: guarda o nome da pessoa. Um nome antigo (digitado à mão
// ou de alguém desativado) continua na lista para não se perder ao editar.
export async function opcoesResponsaveis(atual = '') {
  const lista = (await emCache('/api/usuarios/opcoes')).map((p) => ({ valor: p.nome, rotulo: p.nome }));
  if (atual && !lista.some((p) => p.valor === atual)) lista.unshift({ valor: atual, rotulo: atual });
  return lista;
}
// Projeto (Engenharia › Projetos): entra pelo nome do projeto e abre a Lista de compras, o Cronograma, os
// Funcionários (a equipe) e a Disponibilidade da equipe (15/12/2026). Departamento com voucher: sem Lista de
// compras. Disponibilidade: Gerente, Diretor e substituto do centro, o RH e o ADM.
export const veDisponibilidadeDe = (centroId) => Boolean(estado.usuario?.adm || pode('rh') || (estado.usuario?.cuida || []).includes(Number(centroId)));
export const abasProjeto = (centroId, atual, { lista = true } = {}) => {
  const aba = (rota, id, rotulo) => h`<a href="#/${rota}?id=${centroId}" aria-current="${atual === id ? 'page' : 'false'}">${rotulo}</a>`;
  return h`<nav class="abas" aria-label="Projeto">${lista ? aba('projeto', 'lista', 'Lista de compras') : ''}${aba('cronograma', 'cronograma', 'Cronograma')}${aba('projeto-equipe', 'equipe', 'Funcionários')}${veDisponibilidadeDe(centroId) ? aba('projeto-disponibilidade', 'disponibilidade', 'Disponibilidade') : ''}</nav>`;
};

// inativos: true inclui os centros desativados (para filtros de consulta do histórico).
// compras: true deixa só os centros que recebem compras (o ADM pode marcar que um centro não recebe).
export async function opcoesCentros(tipo, { inativos = false, compras = false } = {}) {
  const lista = await emCache('/api/centros');
  return lista.filter((c) => (inativos || c.ativo) && (!tipo || c.tipo === tipo) && (!compras || c.aceita_compras !== false))
    .map((c) => ({ valor: c.id, rotulo: c.nome, tipo: c.tipo, ativo: c.ativo }));
}
export async function opcoesLocais() {
  // Caminho completo (LAVA › Armário 2), em ordem de árvore. Locais do LAVA avisam que o item entra no catálogo de empréstimos.
  return (await emCache('/api/locais')).filter((l) => l.ativo).map((l) => ({ valor: l.id, rotulo: `${l.caminho || l.nome}${l.na_lava ? ' (empréstimos LAVA)' : ''}` }));
}
export async function opcoesFornecedores() {
  return (await emCache('/api/fornecedores')).filter((f) => f.ativo).map((f) => ({ valor: f.id, rotulo: f.nome }));
}

export const linkAnexo = (d) => h`<a href="/api/documentos/${d.id}" target="_blank" rel="noopener">${d.nome || 'Anexo'}</a>`;
