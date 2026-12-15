// Engenharia › Projetos › Funcionários e Disponibilidade (decisões de 15/12/2026): a equipe de cada projeto e
// de cada departamento com voucher. Servidor: src/routes/equipe.js e GET /api/rh/disponibilidade?centro=.
//  - O Gerente e o Diretor do centro (e o ADM) incluem e tiram pessoas, sem precisar do grupo do login.
//  - Quem está no grupo do login do projeto aparece junto, marcado "Grupo do login" (sai pelo login).
//  - Quem está na equipe vê o que o grupo do projeto via; os números do projeto continuam com quem cuida.
import { api, h, avisar, cabecalho, abasProjeto, tabela, acoes, confirmar, opcoesPessoas, dataBR, limparCache } from '../ui.js';
import { clicar } from './engenharia.js';
import { disponibilidade } from './disponibilidade.js';

// Sem projeto no endereço: leva à lista de Projetos.
const semProjeto = (el, titulo) => {
  el.innerHTML = h`${cabecalho(titulo, 'Escolha um projeto ou departamento com voucher em Projetos para ver a equipe dele.')}<p><a class="btn btn-principal" href="#/projetos">Abrir Projetos</a></p>`.toString();
  return { recarregar: async () => {} };
};

const topo = (c, atual) => h`${cabecalho(c.nome, h`${c.departamento_voucher ? 'Departamento com voucher' : 'Projeto'}${c.codigo ? ` · ${c.codigo}` : ''} · Gerente: ${c.gerente_nome || '—'} · Diretor: ${c.diretor_nome || '—'}${c.ativo === false ? ' · desativado (só consulta)' : ''}`)}
  ${abasProjeto(c.id, atual, { lista: !c.departamento_voucher })}`;

export const projetoEquipe = {
  titulo: 'Funcionários do projeto',
  menu: 'projetos',
  entidades: ['centro_custo'],
  async montar(el, params) {
    const cid = Number(params?.get('id'));
    if (!Number.isInteger(cid) || cid < 1) return semProjeto(el, 'Funcionários do projeto');
    let d;
    const desenhar = async () => {
      const naEquipe = new Set(d.membros.map((m) => m.usuario_id));
      const pessoas = d.pode_editar ? (await opcoesPessoas()).filter((p) => !naEquipe.has(Number(p.valor))) : [];
      el.innerHTML = h`${topo(d.centro, 'equipe')}
        ${d.pode_editar ? h`<form class="filtros equipe-incluir" data-incluir>
          <select name="usuario_id" aria-label="Funcionário" required><option value="">Escolha um funcionário</option>${pessoas.map((p) => h`<option value="${p.valor}">${p.rotulo}</option>`)}</select>
          <button class="btn btn-principal">Incluir na equipe</button></form>` : ''}
        ${tabela({
          linhas: d.membros.map((m) => ({ ...m, id: m.usuario_id })),
          vazio: 'Ninguém na equipe ainda.',
          colunas: [
            { titulo: `Funcionários (${d.membros.length})`, ordem: (m) => m.nome, valor: (m) => h`<strong>${m.nome}</strong><span class="sub">${m.email}</span>` },
            { titulo: 'Departamento', ordem: (m) => m.departamento || '', valor: (m) => h`${m.departamento || '—'}${m.cargo ? h`<span class="sub">${m.cargo}</span>` : ''}` },
            { titulo: 'Entrou', valor: (m) => (m.origem === 'GRUPO' ? h`<span class="selo info">Grupo do login</span>`
              : h`${dataBR(m.incluido_em)}${m.incluido_por_nome ? h`<span class="sub">por ${m.incluido_por_nome}${m.no_grupo ? ' · também no grupo do login' : ''}</span>` : ''}`) },
            { titulo: '', valor: (m) => (d.pode_editar && m.origem === 'EQUIPE' ? acoes([{ acao: 'tirar', id: m.usuario_id, rotulo: 'Tirar' }]) : '') },
          ],
        })}`.toString();
    };
    const carregar = async () => {
      d = await api(`/api/projetos/${cid}/equipe`);
      await desenhar();
    };
    el.addEventListener('submit', async (ev) => {
      const form = ev.target.closest('[data-incluir]');
      if (!form) return;
      ev.preventDefault();
      const usuarioId = form.elements.usuario_id.value;
      if (!usuarioId) { form.elements.usuario_id.focus(); return; }
      try {
        await api(`/api/projetos/${cid}/equipe`, { metodo: 'POST', dados: { usuario_id: Number(usuarioId) } });
        limparCache();
        avisar('Funcionário incluído na equipe.');
        await carregar();
        el.querySelector('[data-incluir] select')?.focus();
      } catch (e) { avisar(e.message, 'erro'); }
    });
    clicar(el, {
      tirar: async (uid) => {
        const m = d.membros.find((x) => String(x.usuario_id) === String(uid));
        const r = await confirmar({
          titulo: `Tirar ${m?.nome || 'a pessoa'} da equipe`, botao: 'Tirar da equipe', perigo: true,
          descricao: m?.no_grupo ? 'Ela continua no grupo do login do projeto.' : `Ela deixa de ver ${d.centro.nome}.`,
          aoEnviar: (_m, opId) => api(`/api/projetos/${cid}/equipe/${uid}`, { metodo: 'DELETE', opId, dados: {} }),
        });
        if (r) { avisar('Funcionário tirado da equipe.'); await carregar(); }
      },
    });
    await carregar();
    return { recarregar: carregar };
  },
};

export const projetoDisponibilidade = {
  titulo: 'Disponibilidade do projeto',
  menu: 'projetos',
  entidades: ['centro_custo', 'rh', 'rh_evento', 'rh_pedido'],
  async montar(el, params) {
    const cid = Number(params?.get('id'));
    if (!Number.isInteger(cid) || cid < 1) return semProjeto(el, 'Disponibilidade do projeto');
    const d = await api(`/api/projetos/${cid}/equipe`);
    el.innerHTML = h`<div data-topo>${topo(d.centro, 'disponibilidade')}</div><div data-dispo></div>`.toString();
    return disponibilidade.montar(el.querySelector('[data-dispo]'), params, { centro: d.centro });
  },
};
