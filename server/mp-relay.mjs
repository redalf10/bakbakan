import { createHash, randomBytes } from 'node:crypto';
import { networkInterfaces } from 'node:os';

export const MAX_PLAYERS = 5;
export const MP_WS_PATH = '/__mp';
export const MP_INFO_PATH = '/__mp/info';
const MAX_FRAME_BYTES = 512 * 1024;
const WS_MAGIC = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const ROOM_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const HERO_ORDER = [
  'NANAY',
  'TAMBAY',
  'KATIPUNERO',
  'BATANG_KALYE',
  'MANGANGASO',
  'SOLDIER',
];

export function getLanIpv4Addresses() {
  const nets = networkInterfaces();
  const ips = [];
  for (const name of Object.keys(nets)) {
    const list = nets[name];
    if (!list) continue;
    for (const info of list) {
      if (info.family === 'IPv4' && !info.internal) {
        ips.push(info.address);
      }
    }
  }
  // Prefer typical private WiFi/LAN ranges first
  ips.sort((a, b) => {
    const score = (ip) => {
      if (ip.startsWith('192.168.')) return 0;
      if (ip.startsWith('10.')) return 1;
      if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return 2;
      return 3;
    };
    return score(a) - score(b);
  });
  return ips;
}

function encodeWsFrame(opcode, payloadBuffer) {
  const len = payloadBuffer.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuffer]);
}

class WsClient {
  constructor(socket, onMessage, onClose) {
    this.socket = socket;
    this.id = randomBytes(6).toString('hex');
    this.name = 'Player';
    this.roomCode = null;
    this.closed = false;
    this.alive = true;
    this.buffer = Buffer.alloc(0);
    this.fragments = [];
    this.fragmentOpcode = 0;
    this.onMessage = onMessage;
    this.onClose = onClose;

    socket.setNoDelay(true);

    socket.on('data', (chunk) => this.handleData(chunk));
    socket.on('close', () => this.finish());
    socket.on('error', () => this.finish());
    socket.on('end', () => this.finish());
  }

  sendJson(obj) {
    if (this.closed || this.socket.destroyed) return;
    try {
      const payload = Buffer.from(JSON.stringify(obj), 'utf8');
      this.socket.write(encodeWsFrame(0x1, payload));
    } catch {
      this.finish();
    }
  }

  ping() {
    if (this.closed || this.socket.destroyed) return;
    try {
      this.socket.write(encodeWsFrame(0x9, Buffer.alloc(0)));
    } catch {
      this.finish();
    }
  }

  close(code = 1000, reason = '') {
    if (this.closed) return;
    try {
      const reasonBuf = Buffer.from(reason, 'utf8');
      const payload = Buffer.alloc(2 + reasonBuf.length);
      payload.writeUInt16BE(code, 0);
      reasonBuf.copy(payload, 2);
      this.socket.end(encodeWsFrame(0x8, payload));
    } catch {
      // ignore
    }
    this.finish();
  }

  finish() {
    if (this.closed) return;
    this.closed = true;
    try {
      this.socket.destroy();
    } catch {
      // ignore
    }
    this.onClose(this);
  }

  handleData(chunk) {
    if (this.closed) return;
    this.buffer = Buffer.concat([this.buffer, chunk]);

    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0];
      const b1 = this.buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this.buffer.length < 4) return;
        payloadLen = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.buffer.length < 10) return;
        const bigLen = this.buffer.readBigUInt64BE(2);
        if (bigLen > BigInt(MAX_FRAME_BYTES)) {
          this.close(1009, 'Message too large');
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      if (payloadLen > MAX_FRAME_BYTES) {
        this.close(1009, 'Message too large');
        return;
      }

      const maskLen = masked ? 4 : 0;
      if (this.buffer.length < offset + maskLen + payloadLen) return;

      let maskKey = null;
      if (masked) {
        maskKey = this.buffer.subarray(offset, offset + 4);
        offset += 4;
      }

      const payload = Buffer.from(this.buffer.subarray(offset, offset + payloadLen));
      this.buffer = this.buffer.subarray(offset + payloadLen);

      if (maskKey) {
        for (let i = 0; i < payload.length; i++) {
          payload[i] ^= maskKey[i & 3];
        }
      }

      if (opcode === 0x8) {
        // Close frame
        this.close(1000, 'bye');
        return;
      }
      if (opcode === 0x9) {
        // Ping -> Pong
        this.alive = true;
        if (!this.socket.destroyed) {
          this.socket.write(encodeWsFrame(0xa, payload));
        }
        continue;
      }
      if (opcode === 0xa) {
        // Pong
        this.alive = true;
        continue;
      }

      if (opcode === 0x0) {
        // Continuation
        this.fragments.push(payload);
        const total = this.fragments.reduce((sum, b) => sum + b.length, 0);
        if (total > MAX_FRAME_BYTES) {
          this.close(1009, 'Message too large');
          return;
        }
        if (fin) {
          const full = Buffer.concat(this.fragments);
          const op = this.fragmentOpcode;
          this.fragments = [];
          this.fragmentOpcode = 0;
          if (op === 0x1) this.dispatchText(full.toString('utf8'));
        }
      } else if (opcode === 0x1) {
        if (fin) {
          this.dispatchText(payload.toString('utf8'));
        } else {
          this.fragmentOpcode = 0x1;
          this.fragments = [payload];
        }
      }
    }
  }

  dispatchText(text) {
    this.alive = true;
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      return;
    }
    if (parsed && typeof parsed === 'object') {
      this.onMessage(this, parsed);
    }
  }
}

function sanitizeName(raw, fallback) {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[^\p{L}\p{N}\s._-]/gu, '').trim().slice(0, 16);
  return cleaned || fallback;
}

function sanitizeHero(raw, fallback) {
  if (typeof raw === 'string' && HERO_ORDER.includes(raw)) return raw;
  return fallback;
}

function sanitizeRoomName(raw, hostName) {
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/[^\p{L}\p{N}\s._'-]/gu, '').trim().slice(0, 24);
    if (cleaned) return cleaned;
  }
  return `${hostName}'s Barangay`;
}

/**
 * Creates a zero-dependency same-WiFi LAN room & WebSocket relay controller.
 */
export function createMultiplayerRelay() {
  /** @type {Map<string, WsClient>} */
  const clients = new Map();
  /**
   * @type {Map<string, {
   *   code: string,
   *   name: string,
   *   hostId: string,
   *   status: 'LOBBY' | 'PLAYING',
   *   autoSkip: boolean,
   *   members: Map<string, { id: string, name: string, characterId: string, isHost: boolean, slot: number }>
   * }>}
   */
  const rooms = new Map();

  function generateRoomCode() {
    for (let attempt = 0; attempt < 100; attempt++) {
      let code = '';
      for (let i = 0; i < 4; i++) {
        code += ROOM_CHARS[Math.floor(Math.random() * ROOM_CHARS.length)];
      }
      if (!rooms.has(code)) return code;
    }
    return randomBytes(2).toString('hex').toUpperCase();
  }

  function pickDefaultHero(room) {
    const used = new Set([...room.members.values()].map((m) => m.characterId));
    for (const h of HERO_ORDER) {
      if (!used.has(h)) return h;
    }
    return HERO_ORDER[room.members.size % HERO_ORDER.length];
  }

  function nextSlot(room) {
    const used = new Set([...room.members.values()].map((m) => m.slot));
    for (let s = 0; s < MAX_PLAYERS; s++) {
      if (!used.has(s)) return s;
    }
    return room.members.size;
  }

  function serializeRoomSummary(room) {
    const host = room.members.get(room.hostId);
    return {
      code: room.code,
      name: room.name,
      hostName: host?.name ?? 'Host',
      playerCount: room.members.size,
      maxPlayers: MAX_PLAYERS,
      status: room.status,
    };
  }

  function serializeRoomState(room) {
    return {
      code: room.code,
      name: room.name,
      hostId: room.hostId,
      status: room.status,
      autoSkip: room.autoSkip,
      maxPlayers: MAX_PLAYERS,
      players: [...room.members.values()].sort((a, b) => a.slot - b.slot),
    };
  }

  function broadcastRoomList() {
    const list = [...rooms.values()].map(serializeRoomSummary);
    const msg = { type: 'rooms', rooms: list };
    for (const c of clients.values()) {
      if (!c.roomCode) {
        c.sendJson(msg);
      }
    }
  }

  function broadcastToRoom(room, msg, excludeId = null) {
    for (const memberId of room.members.keys()) {
      if (excludeId && memberId === excludeId) continue;
      const peer = clients.get(memberId);
      if (peer) peer.sendJson(msg);
    }
  }

  function leaveCurrentRoom(client, notifyHostLeft = true) {
    const code = client.roomCode;
    if (!code) return;
    client.roomCode = null;
    const room = rooms.get(code);
    if (!room) return;

    const wasHost = room.hostId === client.id;
    room.members.delete(client.id);

    if (wasHost || room.members.size === 0) {
      // Notify remaining guests that the host closed the room
      for (const memberId of room.members.keys()) {
        const peer = clients.get(memberId);
        if (peer) {
          peer.roomCode = null;
          if (notifyHostLeft) {
            peer.sendJson({
              type: 'host_left',
              message: 'Umalis ang Host — sarado na ang room.',
            });
          }
        }
      }
      rooms.delete(code);
    } else {
      const state = serializeRoomState(room);
      broadcastToRoom(room, { type: 'room_state', room: state });
      broadcastToRoom(room, { type: 'peer_left', peerId: client.id });
    }

    broadcastRoomList();
  }

  function handleMessage(client, msg) {
    const t = msg.type;

    if (t === 'list_rooms') {
      client.sendJson({
        type: 'rooms',
        rooms: [...rooms.values()].map(serializeRoomSummary),
      });
      return;
    }

    if (t === 'create_room') {
      leaveCurrentRoom(client, true);
      const code = generateRoomCode();
      const name = sanitizeName(msg.playerName, 'Player 1');
      const hero = sanitizeHero(msg.characterId, 'NANAY');
      const roomName = sanitizeRoomName(msg.roomName, name);
      client.name = name;
      client.roomCode = code;

      const room = {
        code,
        name: roomName,
        hostId: client.id,
        status: 'LOBBY',
        autoSkip: true,
        members: new Map([
          [
            client.id,
            {
              id: client.id,
              name,
              characterId: hero,
              isHost: true,
              slot: 0,
            },
          ],
        ]),
      };
      rooms.set(code, room);

      client.sendJson({
        type: 'room_joined',
        youId: client.id,
        isHost: true,
        room: serializeRoomState(room),
      });
      broadcastRoomList();
      return;
    }

    if (t === 'join_room') {
      const code = typeof msg.code === 'string' ? msg.code.trim().toUpperCase() : '';
      const room = rooms.get(code);
      if (!room) {
        client.sendJson({
          type: 'error',
          code: 'NOT_FOUND',
          message: `Hindi mahanap ang room "${code}".`,
        });
        return;
      }
      if (room.members.size >= MAX_PLAYERS) {
        client.sendJson({
          type: 'error',
          code: 'ROOM_FULL',
          message: `Puno na ang room! (Max ${MAX_PLAYERS} players lang)`,
        });
        return;
      }
      if (room.status !== 'LOBBY') {
        client.sendJson({
          type: 'error',
          code: 'IN_PROGRESS',
          message: 'Nasa gitna na ng laban ang room na ito!',
        });
        return;
      }

      leaveCurrentRoom(client, true);
      const slot = nextSlot(room);
      const name = sanitizeName(msg.playerName, `Player ${slot + 1}`);
      const hero =
        typeof msg.characterId === 'string' && HERO_ORDER.includes(msg.characterId)
          ? msg.characterId
          : pickDefaultHero(room);
      // If caller passed their default menu NANAY and another member already picked NANAY, suggest next free hero only when requested
      const finalHero =
        msg.preferUniqueHero && [...room.members.values()].some((m) => m.characterId === hero)
          ? pickDefaultHero(room)
          : hero;

      client.name = name;
      client.roomCode = code;
      room.members.set(client.id, {
        id: client.id,
        name,
        characterId: finalHero,
        isHost: false,
        slot,
      });

      const state = serializeRoomState(room);
      client.sendJson({
        type: 'room_joined',
        youId: client.id,
        isHost: false,
        room: state,
      });
      broadcastToRoom(room, { type: 'room_state', room: state }, client.id);
      broadcastRoomList();
      return;
    }

    if (t === 'leave_room') {
      leaveCurrentRoom(client, true);
      client.sendJson({
        type: 'rooms',
        rooms: [...rooms.values()].map(serializeRoomSummary),
      });
      return;
    }

    if (t === 'update_member') {
      const room = client.roomCode ? rooms.get(client.roomCode) : null;
      if (!room) return;
      const member = room.members.get(client.id);
      if (!member) return;
      if (msg.playerName !== undefined) {
        member.name = sanitizeName(msg.playerName, member.name);
        client.name = member.name;
      }
      if (msg.characterId !== undefined && room.status === 'LOBBY') {
        member.characterId = sanitizeHero(msg.characterId, member.characterId);
      }
      if (msg.autoSkip !== undefined && room.hostId === client.id && room.status === 'LOBBY') {
        room.autoSkip = Boolean(msg.autoSkip);
      }
      broadcastToRoom(room, { type: 'room_state', room: serializeRoomState(room) });
      broadcastRoomList();
      return;
    }

    if (t === 'set_room_status') {
      const room = client.roomCode ? rooms.get(client.roomCode) : null;
      if (!room || room.hostId !== client.id) return;
      if (msg.status === 'PLAYING' || msg.status === 'LOBBY') {
        room.status = msg.status;
        broadcastToRoom(room, { type: 'room_state', room: serializeRoomState(room) });
        broadcastRoomList();
      }
      return;
    }

    if (t === 'c2h') {
      const room = client.roomCode ? rooms.get(client.roomCode) : null;
      if (!room || room.hostId === client.id) return;
      const host = clients.get(room.hostId);
      if (host) {
        host.sendJson({ type: 'c2h', from: client.id, data: msg.data });
      }
      return;
    }

    if (t === 'h2c') {
      const room = client.roomCode ? rooms.get(client.roomCode) : null;
      if (!room || room.hostId !== client.id) return;
      const targetId = typeof msg.to === 'string' ? msg.to : '';
      if (!room.members.has(targetId) || targetId === client.id) return;
      const peer = clients.get(targetId);
      if (peer) {
        peer.sendJson({ type: 'h2c', from: client.id, data: msg.data });
      }
      return;
    }

    if (t === 'h2a') {
      const room = client.roomCode ? rooms.get(client.roomCode) : null;
      if (!room || room.hostId !== client.id) return;
      broadcastToRoom(room, { type: 'h2a', from: client.id, data: msg.data }, client.id);
    }
  }

  function handleUpgrade(req, socket, head) {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    if (!reqUrl.pathname.endsWith(MP_WS_PATH)) return false;

    const key = req.headers['sec-websocket-key'];
    const upgrade = String(req.headers.upgrade || '').toLowerCase();
    if (upgrade !== 'websocket' || typeof key !== 'string') {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return true;
    }

    const accept = createHash('sha1').update(key + WS_MAGIC).digest('base64');
    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '',
        '',
      ].join('\r\n'),
    );

    const client = new WsClient(socket, handleMessage, (c) => {
      clients.delete(c.id);
      leaveCurrentRoom(c, true);
    });
    clients.set(client.id, client);

    // If any buffered bytes followed the HTTP upgrade headers, process them now
    if (head && head.length > 0) {
      client.handleData(head);
    }

    client.sendJson({
      type: 'welcome',
      youId: client.id,
      maxPlayers: MAX_PLAYERS,
      lanIps: getLanIpv4Addresses(),
      rooms: [...rooms.values()].map(serializeRoomSummary),
    });
    return true;
  }

  function handleInfoRequest(req, res, port) {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    if (!reqUrl.pathname.endsWith(MP_INFO_PATH)) return false;

    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.end(
      JSON.stringify({
        ok: true,
        maxPlayers: MAX_PLAYERS,
        lanIps: getLanIpv4Addresses(),
        port,
        wsPath: MP_WS_PATH,
        activeRooms: rooms.size,
      }),
    );
    return true;
  }

  // Heartbeat keeps dead WiFi mobile sockets from holding room slots forever
  const heartbeat = setInterval(() => {
    for (const c of clients.values()) {
      if (!c.alive) {
        c.finish();
        continue;
      }
      c.alive = false;
      c.ping();
    }
  }, 15000);
  heartbeat.unref?.();

  return {
    handleUpgrade,
    handleInfoRequest,
    close() {
      clearInterval(heartbeat);
      for (const c of clients.values()) {
        c.close(1001, 'Server shutting down');
      }
      clients.clear();
      rooms.clear();
    },
  };
}
