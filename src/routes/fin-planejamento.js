// Financeiro teste · Planejamento: fluxo de caixa, orçamento, previsto x realizado, projetos.
import { Router } from 'express';
import { guardaFin } from '../lib/fin-base.js';

export const rotasFinPlanejamento = Router();
guardaFin(rotasFinPlanejamento);
