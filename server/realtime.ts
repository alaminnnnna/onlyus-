import type { IncomingMessage, Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { getActiveRoomForUser, getRoomMembers, queryOne } from './store';
import { hashToken } from './security';

interface ConnectedClient {
  ws: WebSocket;
  userId: string;
  isAlive: boolean;
}

const userSockets = new Map<string, Set<ConnectedClient>>();

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const key = part.slice(0, idx).trim();
      const val = part.slice(idx + 1).trim();
      out[key] = decodeURIComponent(val);
    }
  }
  return out;
}

async function authenticateWsRequest(req: IncomingMessage): Promise<string | null> {
  const cookies = parseCookies(req.headers.cookie);
  let token: string | undefined = cookies['onlyus_session'];

  if (!token && req.url) {
    const url = new URL(req.url, 'http://localhost');
    token = url.searchParams.get('token') ?? undefined;
  }

  if (!token) return null;
  const tokenHash = hashToken(token);
  const row = await queryOne<{ user_id: string; expires_at: string }>(
    `SELECT user_id, expires_at FROM sessions WHERE token_hash = ? LIMIT 1`,
    [tokenHash],
  );

  if (!row) return null;
  if (Date.parse(row.expires_at) <= Date.now()) return null;
  return row.user_id;
}

export function isUserOnline(userId: string): boolean {
  const set = userSockets.get(userId);
  if (!set) return false;
  for (const client of set) {
    if (client.ws.readyState === WebSocket.OPEN) return true;
  }
  return false;
}

export function emitToUser(userId: string, event: string, payload: unknown): void {
  const set = userSockets.get(userId);
  if (!set) return;
  const data = JSON.stringify({ event, payload, ts: Date.now() });
  for (const client of set) {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(data);
    }
  }
}

export async function emitToRoom(
  roomId: string,
  event: string,
  payload: unknown,
  excludeUserId?: string,
): Promise<void> {
  if (userSockets.size === 0) return;
  const members = await getRoomMembers(roomId);
  for (const member of members) {
    if (excludeUserId && member.user_id === excludeUserId) continue;
    emitToUser(member.user_id, event, payload);
  }
}

async function broadcastPresence(userId: string, online: boolean): Promise<void> {
  const room = await getActiveRoomForUser(userId);
  if (!room) return;
  await emitToRoom(room.id, 'partner:presence', { userId, online }, userId);
}

export function attachWebSocketServer(server: Server): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });

  const heartbeatInterval = setInterval(() => {
    for (const set of userSockets.values()) {
      for (const client of set) {
        if (!client.isAlive) {
          client.ws.terminate();
          continue;
        }
        client.isAlive = false;
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.ping();
        }
      }
    }
  }, 20_000);
  heartbeatInterval.unref();

  wss.on('close', () => {
    clearInterval(heartbeatInterval);
  });

  server.on('upgrade', (req, socket, head) => {
    const urlPath = (req.url || '').split('?')[0];
    if (urlPath !== '/ws') {
      socket.destroy();
      return;
    }

    authenticateWsRequest(req)
      .then((userId) => {
        if (!userId) {
          socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
          socket.destroy();
          return;
        }
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit('connection', ws, req, userId);
        });
      })
      .catch(() => {
        socket.write('HTTP/1.1 500 Internal Server Error\r\n\r\n');
        socket.destroy();
      });
  });

  wss.on('connection', async (ws: WebSocket, _req: IncomingMessage, userId: string) => {
    const client: ConnectedClient = { ws, userId, isAlive: true };
    let set = userSockets.get(userId);
    if (!set) {
      set = new Set();
      userSockets.set(userId, set);
    }
    set.add(client);

    ws.on('pong', () => {
      client.isAlive = true;
    });

    const room = await getActiveRoomForUser(userId);
    if (room) {
      const members = await getRoomMembers(room.id);
      const partner = members.find((m) => m.user_id !== userId);
      if (partner) {
        emitToUser(userId, 'partner:presence', {
          userId: partner.user_id,
          online: isUserOnline(partner.user_id),
        });
      }
      await broadcastPresence(userId, true);
    }

    ws.on('message', (raw) => {
      client.isAlive = true;
      try {
        const msg = JSON.parse(raw.toString()) as { type?: string; isTyping?: boolean };
        if (msg?.type === 'ping') {
          ws.send(JSON.stringify({ event: 'pong', ts: Date.now() }));
        } else if (msg?.type === 'chat:typing') {
          void getActiveRoomForUser(userId).then((activeRoom) => {
            if (!activeRoom) return;
            return emitToRoom(
              activeRoom.id,
              'partner:typing',
              { userId, isTyping: Boolean(msg.isTyping) },
              userId,
            );
          });
        }
      } catch {
        // Ignore malformed frames
      }
    });

    ws.on('close', () => {
      const current = userSockets.get(userId);
      if (current) {
        current.delete(client);
        if (current.size === 0) {
          userSockets.delete(userId);
          void broadcastPresence(userId, false);
        }
      }
    });
  });

  return wss;
}
