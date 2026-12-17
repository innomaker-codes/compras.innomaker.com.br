import { Router } from 'express';
import { modoDev, config } from '../config.js';
import { AREAS, permissoesEfetivas, CONSULTA_POR_GESTAO_SQL } from '../lib/auth.js';
import { obterBanco } from '../db/index.js';
import { email as validarEmail, erro } from '../lib/http.js';

export const rotasMe = Router();

rotasMe.get('/me', (req, res) => {
  // urlBase: o endereço oficial do sistema, que vai no QR das etiquetas (não o de quem imprimiu).
  res.json({ usuario: req.user, areas: AREAS, modoTeste: modoDev, urlBase: config.urlBase });
});

// Rotas públicas só do modo de teste (sem Authelia): listar e trocar a pessoa simulada.
export const rotasDev = Router();

rotasDev.use((_req, _res, next) => {
  if (!modoDev) throw erro(404, 'Rota não encontrada.');
  next();
});

rotasDev.get('/pessoas', async (_req, res) => {
  const db = await obterBanco();
  const r = await db.query(`select u.email, u.nome, u.permissoes, u.grupos, u.ativo,
      ${CONSULTA_POR_GESTAO_SQL('u.id')} as aprova
    from usuarios u order by u.nome`);
  res.json(r.rows.map((u) => ({ ...u, permissoes: permissoesEfetivas(u, u.aprova) })));
});

rotasDev.post('/entrar', (req, res) => {
  const email = validarEmail(req.body?.email, 'E-mail', { obrigatorio: true });
  res.cookie('dev_email', email, { httpOnly: true, sameSite: 'lax', path: '/' });
  res.json({ ok: true });
});
