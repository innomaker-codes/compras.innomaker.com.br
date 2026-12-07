// Financeiro teste · Documentos simulados (compras, reembolsos, manutenção, estoque, lista prevista), NF-e,
// ativos e depreciação, importação da planilha.
import { Router } from 'express';
import { guardaFin } from '../lib/fin-base.js';

export const rotasFinIntegracoes = Router();
guardaFin(rotasFinIntegracoes);
