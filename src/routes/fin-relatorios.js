// Financeiro teste · Relatórios: dashboard, DRE configurável, balanço, aging, resultado por projeto/centro.
import { Router } from 'express';
import { guardaFin } from '../lib/fin-base.js';

export const rotasFinRelatorios = Router();
guardaFin(rotasFinRelatorios);
