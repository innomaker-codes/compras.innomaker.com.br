// Financeiro teste · Bancos: extratos (OFX/CSV), conciliação, regras, checkpoints, comprovantes, transferências.
import { Router } from 'express';
import { guardaFin } from '../lib/fin-base.js';

export const rotasFinBancos = Router();
guardaFin(rotasFinBancos);
