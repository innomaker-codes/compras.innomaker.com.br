import { Router } from 'express';
import { modoDev } from '../config.js';
import { AREAS } from '../lib/auth.js';
import { obterBanco } from '../db/index.js';
import { email as validarEmail, erro } from '../lib/http.js';

export const rotasMe = Router();

rotasMe.get('/me', (req, res) => {
  res.json({ usuario: req.user, areas: AREAS, modoTeste: modoDev });
});

// Rotas públicas só do modo de teste (sem Authelia): listar e trocar a pessoa simulada.
export const rotasDev = Router();

rotasDev.use((_req, _res, next) => {
  if (!modoDev) throw erro(404, 'Rota não encontrada.');
  next();
});

rotasDev.get('/pessoas', async (_req, res) => {
  const db = await obterBanco();
  const r = await db.query('select email, nome, permissoes, ativo from usuarios order by nome');
  res.json(r.rows);
});

rotasDev.post('/entrar', (req, res) => {
  const email = validarEmail(req.body?.email, 'E-mail', { obrigatorio: true });
  res.cookie('dev_email', email, { httpOnly: true, sameSite: 'lax', path: '/' });
  res.json({ ok: true });
});
