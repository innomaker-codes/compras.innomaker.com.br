// FAQ do site inteiro (docs/faq.md): menu lateral, embaixo, logo abaixo do Manual. Perguntas por
// assunto, mantidas por quem cuida de cada assunto; "Não achei: enviar pergunta" vai para quem cuida
// e a resposta volta para quem perguntou (sino + aba Minhas perguntas).
import {
  api, h, avisar, formulario, dialogoEnvio, acoes, aoClicar, aoDigitar, cabecalho, abas, dataCurta, dataHora, normal, selo,
  confirmar, emCache, opcoesLista, campoHtml,
} from '../ui.js';
import { campoFotos, enviarAnexos, fotoUrl } from './manutencao.js';

const papelFaq = () => emCache('/api/faq/papel', 30000);
const ESTADOS_PERGUNTA = { ABERTA: ['Aguardando resposta', 'alerta'], RESPONDIDA: ['Respondida', 'ok'] };

// Lista em sanfona. Usada aqui, na OM e na ficha do equipamento (assunto Manutenção).
// rotuloAssunto: mostra o assunto de cada pergunta (quando a lista mistura assuntos).
export function faqLista(lista, { editar = () => false, rotuloAssunto = null } = {}) {
  return h`<div class="faq">${lista.map((f) => {
    const onde = f.equipamento_nome ? `${f.equipamento_nome}${f.equipamento_codigo ? ` · ${f.equipamento_codigo}` : ''}` : f.categoria ? `Categoria ${f.categoria}` : '';
    const sub = [rotuloAssunto?.(f.assunto), onde].filter(Boolean).join(' · ');
    return h`<details class="faq-item">
    <summary><strong>${f.problema}</strong>${sub ? h`<span class="sub">${sub}</span>` : ''}</summary>
    ${f.causa ? h`<p><strong>Causa:</strong> ${f.causa}</p>` : ''}
    <p class="texto-livre">${f.assunto === 'MANUTENCAO' ? h`<strong>Solução:</strong> ` : ''}${f.solucao}</p>
    ${(f.anexos || []).length ? h`<div class="galeria">${f.anexos.map((d) => (d.mime.startsWith('image/') ? h`<a href="${fotoUrl(d.id)}" target="_blank" rel="noopener"><img src="${fotoUrl(d.id)}" alt="${d.nome}" loading="lazy"></a>` : h`<a class="anexo-arq" href="${fotoUrl(d.id)}" target="_blank" rel="noopener">${d.nome}</a>`))}</div>` : ''}
    <p class="sub">${f.criado_por_nome ? `Por ${f.criado_por_nome} · ` : ''}${dataCurta(f.atualizado_em)}${f.om_codigo ? ` · a partir da ${f.om_codigo}` : ''}</p>
    ${editar(f) ? acoes([{ acao: 'editar', id: f.id, rotulo: 'Editar' }], [{ acao: 'retirar', id: f.id, rotulo: 'Retirar do FAQ', perigo: true }]) : ''}
  </details>`;
  })}</div>`;
}

// Incluir ou editar uma pergunta do FAQ. Equipamento e categoria só no assunto Manutenção.
// faq.manutencao_id: veio de "Transformar em FAQ" numa OM finalizada (assunto fixo: Manutenção).
export async function editarFaq(faq, aoConcluir) {
  const p = await papelFaq();
  const novo = !faq.id;
  const fixo = Boolean(faq.manutencao_id) || (!novo && !p.cuida.includes(faq.assunto));
  const assuntos = p.assuntos.filter((a) => p.cuida.includes(a.valor) || a.valor === faq.assunto);
  const atual = faq.assunto || (faq.manutencao_id ? 'MANUTENCAO' : assuntos[0]?.valor);
  if (!atual) return avisar('Você não cuida de nenhum assunto do FAQ.', 'erro');
  const [equipamentos, categorias] = await Promise.all([api('/api/manutencao/equipamentos'), opcoesLista('CATEGORIA')]);
  return dialogoEnvio({
    titulo: novo ? 'Nova pergunta no FAQ' : 'Editar pergunta do FAQ',
    descricao: 'Escreva a pergunta como as pessoas perguntam e a resposta passo a passo.',
    largo: true, botao: 'Salvar',
    corpo: h`<div class="campos">
      ${campoHtml({ nome: 'assunto', rotulo: 'Assunto', tipo: 'select', vazio: false, desabilitado: fixo, opcoes: assuntos }, atual)}
      <div class="campos largo" data-so-manutencao>
        ${campoHtml({ nome: 'estoque_id', rotulo: 'Equipamento', tipo: 'select', vazio: 'Nenhum (vale para a categoria ou geral)', opcoes: equipamentos.map((x) => ({ valor: x.id, rotulo: `${x.nome} · ${x.codigo}` })) }, faq.estoque_id)}
        ${campoHtml({ nome: 'categoria', rotulo: 'Categoria', tipo: 'select', vazio: 'Nenhuma', opcoes: categorias }, faq.categoria)}
      </div>
      ${campoHtml({ nome: 'problema', rotulo: 'Pergunta ou problema (como as pessoas descrevem)', obrigatorio: true, max: 300, largo: true }, faq.problema)}
      <div class="campos largo" data-so-manutencao>${campoHtml({ nome: 'causa', rotulo: 'Causa provável', tipo: 'textarea', max: 2000 }, faq.causa)}</div>
      ${campoHtml({ nome: 'solucao', rotulo: 'Resposta / o que fazer', tipo: 'textarea', obrigatorio: true, max: 4000 }, faq.solucao)}
      ${campoFotos('Imagens ou arquivos (opcional)')}</div>`,
    aoMontar: (_dlg, form) => {
      const ajustar = () => form.querySelectorAll('[data-so-manutencao]').forEach((d) => { d.hidden = form.elements.assunto.value !== 'MANUTENCAO'; });
      form.elements.assunto.addEventListener('change', ajustar);
      ajustar();
    },
    validar: (form) => (!form.elements.problema.value.trim() || !form.elements.solucao.value.trim() ? 'Preencha a pergunta e a resposta.' : null),
    aoEnviar: async (form, opId) => {
      const anexos = await enviarAnexos(form.elements.anexos);
      const v = (n) => form.elements[n].value;
      const assunto = fixo ? atual : v('assunto');
      const man = assunto === 'MANUTENCAO';
      const dados = {
        assunto, estoque_id: man ? v('estoque_id') : '', categoria: man ? v('categoria') : '', problema: v('problema'), causa: man ? v('causa') : '',
        solucao: v('solucao'), anexos, manutencao_id: faq.manutencao_id, versao: faq.versao,
      };
      const r = await api(novo ? '/api/faq' : `/api/faq/${faq.id}`, { metodo: novo ? 'POST' : 'PUT', opId, dados });
      avisar(novo ? 'Pergunta incluída no FAQ.' : 'Pergunta alterada.');
      await aoConcluir?.(); return r;
    },
  });
}

// "Não achei: enviar pergunta".
async function enviarPergunta(p, assuntoSugerido, aoConcluir) {
  return formulario({
    titulo: 'Enviar pergunta',
    descricao: 'A pergunta vai para quem cuida do assunto. A resposta chega no sino e em "Minhas perguntas".',
    campos: [
      { nome: 'assunto', rotulo: 'Assunto', tipo: 'select', obrigatorio: true, largo: true,
        opcoes: p.assuntos.map((a) => ({ valor: a.valor, rotulo: `${a.rotulo} (responde: ${a.responsaveis})` })) },
      { nome: 'pergunta', rotulo: 'Sua pergunta', obrigatorio: true, max: 300, largo: true },
      { nome: 'detalhe', rotulo: 'Detalhes (opcional)', tipo: 'textarea', max: 2000, ajuda: 'O que você tentou, em que tela, o código do pedido, da compra ou da OM.' },
    ],
    valores: { assunto: assuntoSugerido || '' },
    botao: 'Enviar pergunta',
    aoEnviar: async (d, opId) => {
      const r = await api('/api/faq/perguntas', { metodo: 'POST', opId, dados: d });
      avisar('Pergunta enviada. Você será avisado quando responderem.');
      await aoConcluir?.(); return r;
    },
  });
}

async function responderPergunta(pg, aoConcluir) {
  return dialogoEnvio({
    titulo: 'Responder pergunta',
    descricao: `${pg.autor_nome}: ${pg.pergunta}${pg.detalhe ? `\n\n${pg.detalhe}` : ''}`,
    largo: true, botao: 'Responder',
    corpo: h`<div class="campos">
      ${campoHtml({ nome: 'resposta', rotulo: 'Resposta para quem perguntou', tipo: 'textarea', obrigatorio: true, max: 4000 })}
      ${campoHtml({ nome: 'publicar', rotulo: 'Publicar também no FAQ (outras pessoas vão ter a mesma dúvida)', tipo: 'checkbox' })}
      <div class="campos largo" data-publicar hidden>
        ${campoHtml({ nome: 'problema', rotulo: 'Pergunta como vai aparecer no FAQ', max: 300, largo: true, ajuda: 'Pode reescrever para ficar mais clara para todos.' }, pg.pergunta)}
        ${campoHtml({ nome: 'solucao', rotulo: 'Resposta no FAQ', tipo: 'textarea', max: 4000, ajuda: 'Em branco: usa a mesma resposta.' })}
      </div></div>`,
    aoMontar: (_dlg, form) => form.elements.publicar.addEventListener('change', () => { form.querySelector('[data-publicar]').hidden = !form.elements.publicar.checked; }),
    validar: (form) => (form.elements.resposta.value.trim() ? null : 'Escreva a resposta.'),
    aoEnviar: async (form, opId) => {
      const v = (n) => form.elements[n].value;
      const r = await api(`/api/faq/perguntas/${pg.id}/responder`, {
        metodo: 'POST', opId,
        dados: { resposta: v('resposta'), publicar: form.elements.publicar.checked, problema: v('problema'), solucao: v('solucao'), versao: pg.versao },
      });
      avisar(r.faq ? 'Respondida e publicada no FAQ.' : 'Resposta enviada.');
      await aoConcluir?.(); return r;
    },
  });
}

function listaPerguntas(lista, { rotuloAssunto, responder = false }) {
  if (!lista.length) {
    return h`<p class="vazio">${responder ? 'Nenhuma pergunta enviada nos assuntos de que você cuida.' : 'Você ainda não enviou perguntas. Não achou uma resposta no FAQ? Use "Não achei: enviar pergunta".'}</p>`;
  }
  return h`<div class="faq">${lista.map((pg) => h`<details class="faq-item" ${pg.estado === 'ABERTA' && responder ? 'open' : ''}>
    <summary><strong>${pg.pergunta}</strong><span class="sub">${rotuloAssunto(pg.assunto)} · ${responder ? `${pg.autor_nome} · ` : ''}${dataHora(pg.criado_em)} · ${selo(ESTADOS_PERGUNTA, pg.estado)}</span></summary>
    ${pg.detalhe ? h`<p class="texto-livre">${pg.detalhe}</p>` : ''}
    ${pg.estado === 'RESPONDIDA'
      ? h`<p class="texto-livre"><strong>Resposta:</strong> ${pg.resposta}</p><p class="sub">${pg.respondida_por_nome} · ${dataHora(pg.respondida_em)}${pg.faq_id ? ' · publicada no FAQ' : ''}</p>`
      : responder ? acoes([{ acao: 'responder', id: pg.id, rotulo: 'Responder', principal: true }, { acao: 'mudarAssunto', id: pg.id, rotulo: 'Mudar assunto' }]) : h`<p class="sub">Aguardando resposta.</p>`}
  </details>`)}</div>`;
}

export const faq = {
  titulo: 'FAQ', menu: 'faq', entidades: ['faq', 'faq_pergunta'],
  async montar(el, params) {
    const p = await papelFaq();
    const rotuloAssunto = (a) => p.assuntos.find((x) => x.valor === a)?.rotulo || a;
    const cuida = p.cuida.length > 0;
    let aba = params.get('aba') || 'faq';
    if (aba === 'responder' && !cuida) aba = 'faq';
    let assunto = params.get('assunto') || '';
    let busca = '';
    let dados = [];
    let minhas = [];
    let responder = [];
    const lista = () => {
      const t = normal(busca);
      const linhas = dados.filter((f) => (!assunto || f.assunto === assunto)
        && (!t || normal(`${f.problema} ${f.causa} ${f.solucao} ${f.equipamento_nome || ''} ${f.categoria}`).includes(t)));
      if (!linhas.length) {
        return h`<p class="vazio">${dados.length ? 'Nada encontrado.' : 'O FAQ ainda está vazio.'} Não achou? Use "Não achei: enviar pergunta".</p>`;
      }
      const edita = (f) => p.cuida.includes(f.assunto);
      // Sem filtro de assunto: agrupa por assunto, na ordem dos assuntos.
      if (assunto) return faqLista(linhas, { editar: edita });
      return h`${p.assuntos.filter((a) => linhas.some((f) => f.assunto === a.valor)).map((a) => h`<section class="bloco"><h2>${a.rotulo}</h2>
        ${faqLista(linhas.filter((f) => f.assunto === a.valor), { editar: edita })}</section>`)}`;
    };
    const desenharLista = () => { const alvo = el.querySelector('[data-lista]'); if (alvo) alvo.innerHTML = lista().toString(); };
    const desenhar = () => {
      const abertasResponder = responder.filter((x) => x.estado === 'ABERTA').length;
      el.innerHTML = h`${cabecalho('FAQ', 'Perguntas frequentes do sistema inteiro. Não achou a resposta? Envie a sua pergunta para quem cuida do assunto.',
        h`<a class="btn" href="#/manual">Manual</a>${cuida ? h`<button class="btn" data-acao="novo">Nova pergunta no FAQ</button>` : ''}<button class="btn btn-principal" data-acao="perguntar">Não achei: enviar pergunta</button>`)}
        ${abas([['faq', 'Perguntas frequentes'], ['minhas', 'Minhas perguntas', minhas.filter((x) => x.estado === 'ABERTA').length], cuida && ['responder', 'Para responder', abertasResponder]].filter(Boolean), aba)}
        ${aba === 'faq' ? h`<div class="filtros">
            <label class="busca-grande">Buscar<input type="search" data-filtro="busca" value="${busca}" placeholder="Ex.: reembolso, cotação, empréstimo, bateria"></label>
            <label>Assunto<select data-filtro="assunto"><option value="">Todos</option>${p.assuntos.map((a) => h`<option value="${a.valor}" ${a.valor === assunto ? 'selected' : ''}>${a.rotulo}</option>`)}</select></label>
          </div><div data-lista>${lista()}</div>`
        : aba === 'minhas' ? listaPerguntas(minhas, { rotuloAssunto })
          : listaPerguntas(responder, { rotuloAssunto, responder: true })}`.toString();
    };
    const carregar = async () => {
      [dados, minhas, responder] = await Promise.all([
        api('/api/faq'), api('/api/faq/perguntas?escopo=minhas'), cuida ? api('/api/faq/perguntas?escopo=responder') : [],
      ]);
      desenhar();
    };
    aoDigitar(el, (campo, v) => { if (campo === 'busca') busca = v; else assunto = v; desenharLista(); });
    const pergunta = (idP) => responder.find((x) => String(x.id) === idP);
    aoClicar(el, {
      aba: (a) => { aba = a; desenhar(); },
      novo: () => editarFaq({ assunto: p.cuida.includes(assunto) ? assunto : '' }, carregar),
      perguntar: () => enviarPergunta(p, assunto, async () => { aba = 'minhas'; await carregar(); }),
      editar: (idF) => editarFaq(dados.find((x) => String(x.id) === idF), carregar),
      retirar: (idF) => {
        const f = dados.find((x) => String(x.id) === idF);
        return confirmar({ titulo: 'Retirar do FAQ', descricao: f.problema, perigo: true, botao: 'Retirar', aoEnviar: async (_m, opId) => { const r = await api(`/api/faq/${f.id}`, { metodo: 'PUT', opId, dados: { versao: f.versao, ativo: false } }); avisar('Pergunta retirada.'); await carregar(); return r; } });
      },
      responder: (idP) => responderPergunta(pergunta(idP), carregar),
      mudarAssunto: (idP) => {
        const pg = pergunta(idP);
        return formulario({
          titulo: 'Mudar assunto', descricao: `${pg.pergunta}\nQuem cuida do novo assunto é avisado e passa a responder.`, botao: 'Mudar',
          campos: [{ nome: 'assunto', rotulo: 'Novo assunto', tipo: 'select', obrigatorio: true, largo: true, opcoes: p.assuntos.filter((a) => a.valor !== pg.assunto).map((a) => ({ valor: a.valor, rotulo: `${a.rotulo} (responde: ${a.responsaveis})` })) }],
          aoEnviar: async (d, opId) => { const r = await api(`/api/faq/perguntas/${pg.id}/assunto`, { metodo: 'POST', opId, dados: { assunto: d.assunto, versao: pg.versao } }); avisar('Pergunta passada para o outro assunto.'); await carregar(); return r; },
        });
      },
    });
    await carregar();
    return { recarregar: carregar };
  },
};
