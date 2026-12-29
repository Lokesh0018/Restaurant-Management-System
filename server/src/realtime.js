// Real-time gateway (Socket.IO). With REDIS_URL set, the Redis adapter fans events out
// across server instances (Redis Pub/Sub), exactly as in the architecture diagram.
import { Server } from 'socket.io';
import { config } from './config.js';
import { verifyStaffToken, verifyTableKey, ROLES } from './auth.js';
import { originAllowed } from './security.js';

let io;

export async function initRealtime(httpServer) {
  // Heartbeat every 10 s, dead after 8 s more: a phone whose Wi-Fi dropped is noticed in ~18 s
  // (Socket.IO's default is 25 s + 20 s), so it reconnects and re-syncs instead of silently missing updates.
  // Refuse handshakes from other websites (cross-site WebSocket hijacking): only our own origin may connect.
  io = new Server(httpServer, {
    cors: { origin: (origin, cb) => cb(null, originAllowed(origin, null) && !!origin) },
    allowRequest: (req, cb) => {
      const ok = originAllowed(req.headers.origin, req.headers.host);
      cb(ok ? null : 'origin not allowed', ok);
    },
    pingInterval: 10000, pingTimeout: 8000,
  });

  if (config.redisUrl) {
    const { createAdapter } = await import('@socket.io/redis-adapter');
    const { default: Redis } = await import('ioredis');
    const pub = new Redis(config.redisUrl);
    const sub = pub.duplicate();
    io.adapter(createAdapter(pub, sub));
    console.log('[realtime] Redis adapter on');
  }

  // Check the login / QR key before the connection is accepted. A refused connection gets
  // connect_error "unauthorized", so the screen can log out instead of silently going stale.
  io.use((socket, next) => {
    const { token, tableNo, k } = socket.handshake.auth || {};
    if (token) {
      const user = verifyStaffToken(token);
      if (!user) return next(new Error('unauthorized'));
      socket.data.user = user;
      return next();
    }
    if (tableNo && verifyTableKey(Number(tableNo), k)) {
      socket.data.tableNo = Number(tableNo);
      return next();
    }
    return next(new Error('unauthorized'));
  });

  io.on('connection', (socket) => {
    const { user, tableNo } = socket.data;
    if (user) {
      socket.join(`staff:${user.id}`);
      if (ROLES.kitchen.includes(user.role)) socket.join('kitchen');
      if (user.role === 'WAITER') socket.join([`waiter:${user.id}`, 'waiters']);
      if (ROLES.manager.includes(user.role)) socket.join('admin');
    } else {
      socket.join([`table:${tableNo}`, 'customers']);
    }
  });
}

/** Signed out by the super admin: tell their open screens, then drop the live connections. ids = staff ids. */
export function kickStaff(ids) {
  if (!io) return;
  const rooms = ids.map((id) => `staff:${id}`);
  if (!rooms.length) return;
  io.to(rooms).emit('auth_error', {});
  setTimeout(() => io.in(rooms).disconnectSockets(true), 500);
}

/** emit(event, payload, rooms[]) — rooms like 'kitchen', 'admin', 'table:7', 'waiter:3' */
export function emit(event, payload, rooms) {
  if (!io) return;
  const list = rooms.filter(Boolean);
  if (list.length) io.to(list).emit(event, payload);
}
