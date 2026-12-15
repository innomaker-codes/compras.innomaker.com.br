// Engenharia › Projetos › Funcionários (decisões de 15/12/2026): a equipe de cada projeto e de cada
// departamento com voucher. Regras em src/lib/equipe.js.
//  - Vê: quem vê o cronograma (a equipe, o grupo do projeto, o Gerente, o Diretor, o substituto, a Engenharia, o ADM).
//  - Inclui e tira: o Gerente e o Diretor do centro e o ADM, enquanto o centro está ativo.
import { Router } from 'express';
import { obterBanco } from '../db/index.js';
import { mutacao } from '../lib/mutacao.js';
import { erro, id } from '../lib/http.js';
import { editaLista } from '../lib/regras.js';
import { projetoEng, exigirVerCronograma, veDisponibilidadeDoCentro } from '../lib/engenharia.js';
import { equipesDe } from '../lib/equipe.js';

export const rotasEquipe = Router();

const linkDo = (c) => (c.tipo === 'PROJETO' ? `projeto?id=${c.id}` : `cronograma?id=${c.id}`);

function exigirMudarEquipe(user, c) {
  if (!editaLista(user, c)) throw erro(403, 'Só o Gerente, o Diretor e o ADM mudam a equipe.');
  if (c.ativo === false) throw erro(400, `${c.nome} está desativado: a equipe fica só para consulta.`);
}

rotasEquipe.get('/projetos/:id/equipe', async (req, res) => {
  const db = await obterBanco();
  const c = await projetoEng(db, id(req.params.id));
  exigirVerCronograma(req.user, c);
  const nomes = new Map((await db.query('select id, nome from usuarios where id = any($1::int[])', [[c.gerente_id, c.diretor_id].filter(Boolean)])).rows.map((u) => [u.id, u.nome]));
  res.json({
    centro: {
      id: c.id, nome: c.nome, codigo: c.codigo, tipo: c.tipo, ativo: c.ativo, departamento_voucher: Boolean(c.departamento_voucher),
      gerente_nome: nomes.get(c.gerente_id) || null, diretor_nome: nomes.get(c.diretor_id) || null,
    },
    membros: (await equipesDe(db, [c])).get(c.id),
    pode_editar: Boolean(editaLista(req.user, c) && c.ativo !== false),
    ve_disponibilidade: veDisponibilidadeDoCentro(req.user, c),
  });
});

rotasEquipe.post('/projetos/:id/equipe', mutacao(async ({ q, user, auditar, avisar, notificar }, req) => {
  const c = await projetoEng(q, id(req.params.id));
  exigirMudarEquipe(user, c);
  const pessoa = (await q.query('select id, nome, ativo from usuarios where id = $1', [id(req.body.usuario_id, 'Funcionário')])).rows[0];
  if (!pessoa?.ativo) throw erro(400, 'Escolha um funcionário ativo.');
  const r = await q.query(
    'insert into centro_equipe (centro_id, usuario_id, incluido_por) values ($1, $2, $3) on conflict do nothing returning usuario_id', [c.id, pessoa.id, user.id],
  );
  if (!r.rows.length) throw erro(400, `${pessoa.nome} já está na equipe.`);
  if (pessoa.id !== user.id) {
    await notificar([pessoa.id], { titulo: `Você entrou na equipe de ${c.nome}`, texto: `Incluído por ${user.nome}.`, link: linkDo(c), email: false });
  }
  await auditar('centro_equipe', c.id, 'INCLUIR', null, { usuario_id: pessoa.id, nome: pessoa.nome });
  avisar('centro_custo', c.id);
  return { status: 201, corpo: { usuario_id: pessoa.id } };
}));

rotasEquipe.delete('/projetos/:id/equipe/:usuario', mutacao(async ({ q, user, auditar, avisar }, req) => {
  const c = await projetoEng(q, id(req.params.id));
  exigirMudarEquipe(user, c);
  const uid = id(req.params.usuario, 'Funcionário');
  const r = await q.query('delete from centro_equipe where centro_id = $1 and usuario_id = $2 returning usuario_id', [c.id, uid]);
  if (!r.rows.length) throw erro(400, 'Esta pessoa não foi incluída na equipe por aqui (quem vem do grupo do login sai pelo login).');
  const nome = (await q.query('select nome from usuarios where id = $1', [uid])).rows[0]?.nome || '';
  await auditar('centro_equipe', c.id, 'TIRAR', { usuario_id: uid, nome }, null);
  avisar('centro_custo', c.id);
}));
