// Financeiro teste · Configurações: perfil simulado, parâmetros, bloqueios, alçadas, aprovações, condições,
// formas, dimensões, tributos, integrações, auditoria, arquivos.
import { Router } from 'express';
import { guardaFin } from '../lib/fin-base.js';

export const rotasFinConfig = Router();
guardaFin(rotasFinConfig);
