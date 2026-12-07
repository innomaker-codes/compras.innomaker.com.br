// Tempo real: quando algo é gravado, as telas abertas recebem um aviso e se atualizam.
// O aviso leva só o tipo e o número do registro; a tela busca os dados pela API (que confere a permissão).
import { Server } from 'socket.io';
import { config } from '../config.js';
import { identificar, carregarUsuario, temFuncionarios, permissoesEfetivas, ehAprovador, IDS_AREAS, comFinanceiroTeste } from './auth.js';

let io = null;

// Avisos que só interessam a uma área (os demais vão para todos que estão logados).
const AREA_DO_AVISO = {
  usuario: 'adm', configuracao: 'adm', email: 'adm',
  pagamento: 'financeiro', voucher: 'financeiro', financeiro: 'financeiro',
};

// Só aceita conexões abertas pelo próprio site (o cookie do Authelia vale para outros subdomínios).
function origemPermitida(origem) {
  if (!origem) return true; // navegador sem Origin (mesma origem em alguns casos) ou testes
  try {
    return new URL(origem).host === new URL(config.urlBase).host;
  } catch {
    return false;
  }
}

export function iniciarTempoReal(httpServer) {
  io = new Server(httpServer, {
    serveClient: true,
    allowRequest: (req, callback) => {
      const origem = req.headers.origin;
      const host = req.headers.host;
      let mesmaOrigem = false;
      try { mesmaOrigem = Boolean(origem) && new URL(origem).host === host; } catch { /* inválida */ }
      callback(null, mesmaOrigem || origemPermitida(origem));
    },
  });
  io.use(async (socket, next) => {
    try {
      const ident = await identificar(socket.handshake.headers);
      if (!ident || ident.negado) return next(new Error('nao_autenticado'));
      const u = await carregarUsuario(ident);
      if (!u.ativo) return next(new Error('acesso_desativado'));
      if (!temFuncionarios(u.grupos)) return next(new Error('sem_grupo_funcionarios'));
      socket.data.usuarioId = u.id;
      const { permissoes: areas } = comFinanceiroTeste(permissoesEfetivas(u, await ehAprovador(u.id)));
      socket.data.areas = areas.includes('adm') ? IDS_AREAS : areas;
      next();
    } catch (e) {
      next(e);
    }
  });
  io.on('connection', (socket) => {
    socket.join(`usuario:${socket.data.usuarioId}`);
    socket.join('logados');
    for (const a of socket.data.areas) socket.join(`area:${a}`);
  });
  return io;
}

export function emitir(evento, dados) {
  if (!io) return;
  const area = AREA_DO_AVISO[dados?.entidade];
  io.to(area ? `area:${area}` : 'logados').emit(evento, dados);
}

export function emitirPara(usuarioId, evento, dados) {
  if (io) io.to(`usuario:${usuarioId}`).emit(evento, dados);
}
