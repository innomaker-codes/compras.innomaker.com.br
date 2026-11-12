// Tempo real: quando algo é gravado, as telas abertas recebem um aviso e se atualizam.
import { Server } from 'socket.io';
import { identificar, carregarUsuario, temFuncionarios } from './auth.js';

let io = null;

export function iniciarTempoReal(httpServer) {
  io = new Server(httpServer, { serveClient: true });
  io.use(async (socket, next) => {
    try {
      const ident = await identificar(socket.handshake.headers);
      if (!ident) return next(new Error('nao_autenticado'));
      const u = await carregarUsuario(ident);
      if (!u.ativo) return next(new Error('acesso_desativado'));
      if (!temFuncionarios(u.grupos)) return next(new Error('sem_grupo_funcionarios'));
      socket.data.usuarioId = u.id;
      next();
    } catch (e) {
      next(e);
    }
  });
  io.on('connection', (socket) => {
    socket.join(`usuario:${socket.data.usuarioId}`);
  });
  return io;
}

export function emitir(evento, dados) {
  if (io) io.emit(evento, dados);
}

export function emitirPara(usuarioId, evento, dados) {
  if (io) io.to(`usuario:${usuarioId}`).emit(evento, dados);
}
