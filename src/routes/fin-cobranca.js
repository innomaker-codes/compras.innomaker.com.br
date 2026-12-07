// Financeiro teste · Receitas e cobrança: contratos, régua, boleto/PIX simulados, CNAB, portal.
import { Router } from 'express';
import { guardaFin } from '../lib/fin-base.js';

export const rotasFinCobranca = Router();
guardaFin(rotasFinCobranca);
