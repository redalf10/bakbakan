import { Peer, type DataConnection } from 'peerjs';
import type { PlayerCharacterId } from '../types.ts';
import {
  MAX_MP_PLAYERS,
  type ClientToHostMessage,
  type HostToClientMessage,
  type MpLobbyMember,
  type MpRoomState,
  type MpRoomSummary,
  type MpServerInfo,
} from './protocol.ts';

export type MpConnectionStatus = 'DISCONNECTED' | 'CONNECTING' | 'CONNECTED' | 'ERROR';
export type MpTransportMode = 'AUTO' | 'P2P' | 'LAN';
export type MpActiveTransport = 'P2P' | 'LAN';

export interface MultiplayerClientHandlers {
  onStatusChange: (status: MpConnectionStatus, detail?: string) => void;
  onTransportChange?: (transport: MpActiveTransport) => void;
  onRooms: (rooms: MpRoomSummary[]) => void;
  onRoomJoined: (room: MpRoomState, youId: string, isHost: boolean) => void;
  onRoomState: (room: MpRoomState) => void;
  onPeerLeft: (peerId: string) => void;
  onHostLeft: (message: string) => void;
  onError: (message: string) => void;
  onClientToHost: (fromId: string, msg: ClientToHostMessage) => void;
  onHostToClient: (msg: HostToClientMessage) => void;
}

const ROOM_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const P2P_PREFIX = 'rakrakan-v1-';
const HERO_ORDER: readonly PlayerCharacterId[] = [
  'NANAY',
  'TAMBAY',
  'KATIPUNERO',
  'BATANG_KALYE',
  'MANGANGASO',
  'SOLDIER',
];

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

function generateRoomCode(): string {
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += ROOM_CHARS[Math.floor(Math.random() * ROOM_CHARS.length)];
  }
  return code;
}

function sanitizeName(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[^\p{L}\p{N}\s._-]/gu, '').trim().slice(0, 16);
  return cleaned || fallback;
}

function sanitizeHero(raw: unknown, fallback: PlayerCharacterId): PlayerCharacterId {
  if (typeof raw === 'string' && (HERO_ORDER as readonly string[]).includes(raw)) {
    return raw as PlayerCharacterId;
  }
  return fallback;
}

function normalizeBaseHttpUrl(rawInput: string): string {
  const clean = rawInput.trim();
  if (!clean) return window.location.origin;
  const withProto = /^https?:\/\//i.test(clean) ? clean : `http://${clean}`;
  return withProto.replace(/\/+$/, '');
}

function httpBaseToWsUrl(httpBase: string): string {
  const url = new URL(httpBase);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/__mp`;
  url.search = '';
  url.hash = '';
  return url.toString();
}

/**
 * Dual-transport multiplayer client (max 5 players):
 *  - P2P (Phone-Only / GitHub Pages): WebRTC DataChannels via PeerJS (zero PC needed!).
 *  - LAN (Offline Same-WiFi Server): WebSocket `/__mp` relay on Vite or `npm run lan:build`.
 */
export class MultiplayerClient {
  private readonly handlers: MultiplayerClientHandlers;

  // Active transport
  public transport: MpActiveTransport = 'P2P';
  public status: MpConnectionStatus = 'DISCONNECTED';
  public youId = '';
  public isHost = false;
  public room: MpRoomState | null = null;
  public rooms: MpRoomSummary[] = [];
  public lanIps: string[] = [];
  public serverInfo: MpServerInfo | null = null;
  public customServerUrl = '';

  // LAN WebSocket state
  private ws: WebSocket | null = null;

  // P2P WebRTC / PeerJS state
  private peer: Peer | null = null;
  private hostConns = new Map<string, DataConnection>();
  private guestConn: DataConnection | null = null;
  private joinTimeout: number | null = null;

  constructor(handlers: MultiplayerClientHandlers) {
    this.handlers = handlers;
  }

  public get inRoom(): boolean {
    return this.room !== null;
  }

  public get isHostInRoom(): boolean {
    return this.room !== null && this.isHost;
  }

  public get isGuestInRoom(): boolean {
    return this.room !== null && !this.isHost;
  }

  public getEffectiveBaseUrl(): string {
    if (this.customServerUrl.trim()) {
      return normalizeBaseHttpUrl(this.customServerUrl);
    }
    return window.location.origin;
  }

  public async fetchServerInfo(overrideUrl?: string, timeoutMs = 1100): Promise<MpServerInfo | null> {
    const base =
      overrideUrl !== undefined ? normalizeBaseHttpUrl(overrideUrl) : this.getEffectiveBaseUrl();
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${base}/__mp/info`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) return null;
      const data = (await res.json()) as MpServerInfo;
      if (!data?.ok) return null;
      this.serverInfo = data;
      if (Array.isArray(data.lanIps) && data.lanIps.length > 0) {
        this.lanIps = data.lanIps;
      }
      return data;
    } catch {
      return null;
    } finally {
      window.clearTimeout(timeout);
    }
  }

  public async connect(
    mode: MpTransportMode = 'AUTO',
    customServerUrl?: string,
  ): Promise<boolean> {
    if (customServerUrl !== undefined) {
      this.customServerUrl = customServerUrl.trim();
    }

    if (mode === 'P2P') {
      return this.activateP2P();
    }

    if (mode === 'LAN') {
      return this.connectLanWebSocket();
    }

    // AUTO: try local LAN `/__mp/info` fast (skip immediately on GitHub Pages)
    const isStaticCloudHost =
      window.location.hostname.endsWith('.github.io') ||
      window.location.hostname.endsWith('.vercel.app') ||
      window.location.hostname.endsWith('.netlify.app');

    if (!isStaticCloudHost && !this.customServerUrl.trim()) {
      this.setStatus('CONNECTING', 'Hinahanap ang WiFi server...');
      const info = await this.fetchServerInfo(undefined, 950);
      if (info?.ok) {
        const lanOk = await this.connectLanWebSocket();
        if (lanOk) return true;
      }
    }

    // Automatically fall back to Phone-Only P2P (zero PC needed!)
    return this.activateP2P();
  }

  private activateP2P(): Promise<boolean> {
    this.disconnect(true);
    this.transport = 'P2P';
    this.handlers.onTransportChange?.('P2P');
    this.rooms = [];
    this.handlers.onRooms([]);
    this.setStatus(
      'CONNECTED',
      'Phone-Only P2P handa na! Walang PC needed — gumawa ng room o i-scan ang QR.',
    );
    return Promise.resolve(true);
  }

  private connectLanWebSocket(): Promise<boolean> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.transport === 'LAN') {
      this.sendRawWs({ type: 'list_rooms' });
      return Promise.resolve(true);
    }

    this.disconnect(true);
    this.transport = 'LAN';
    this.handlers.onTransportChange?.('LAN');
    this.setStatus('CONNECTING', 'Kinokonekta sa Local WiFi server...');

    const baseHttp = this.getEffectiveBaseUrl();
    const wsUrl = httpBaseToWsUrl(baseHttp);

    return new Promise<boolean>((resolve) => {
      let settled = false;
      const settle = (ok: boolean) => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };

      const timeout = window.setTimeout(() => {
        if (!settled) {
          this.setStatus(
            'ERROR',
            'Walang Local WiFi server na sumagot. Lumipat sa Phone-Only P2P o patakbuhin ang "npm run lan:build".',
          );
          try {
            ws.close();
          } catch {
            // ignore
          }
          settle(false);
        }
      }, 4000);

      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl);
      } catch {
        window.clearTimeout(timeout);
        this.setStatus('ERROR', 'Hindi wasto ang address ng WiFi server.');
        settle(false);
        return;
      }
      this.ws = ws;

      ws.addEventListener('open', () => {
        window.clearTimeout(timeout);
        this.setStatus('CONNECTED', 'Nakakonekta sa Local WiFi Server (offline LAN)!');
        void this.fetchServerInfo(this.customServerUrl || undefined, 1500);
        settle(true);
      });

      ws.addEventListener('message', (ev) => {
        if (typeof ev.data !== 'string') return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(ev.data) as Record<string, unknown>;
        } catch {
          return;
        }
        this.handleLanServerMessage(msg);
      });

      ws.addEventListener('error', () => {
        window.clearTimeout(timeout);
        if (this.ws === ws) {
          this.setStatus(
            'ERROR',
            'Hindi maka-connect sa Local WiFi server. Puwedeng gamitin ang Phone-Only P2P mode!',
          );
        }
        settle(false);
      });

      ws.addEventListener('close', () => {
        window.clearTimeout(timeout);
        if (this.ws !== ws) return;
        this.ws = null;
        const hadRoom = this.room !== null;
        this.room = null;
        this.isHost = false;
        if (this.status !== 'ERROR') {
          this.setStatus('DISCONNECTED');
        }
        if (hadRoom) {
          this.handlers.onHostLeft('Naputol ang koneksyon sa WiFi server.');
        }
        settle(false);
      });
    });
  }

  public disconnect(silent = false): void {
    this.clearJoinTimeout();

    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try {
        ws.close();
      } catch {
        // ignore
      }
    }

    this.teardownPeer();

    this.room = null;
    this.isHost = false;
    if (!silent) {
      this.setStatus('DISCONNECTED');
    }
  }

  private clearJoinTimeout(): void {
    if (this.joinTimeout !== null) {
      window.clearTimeout(this.joinTimeout);
      this.joinTimeout = null;
    }
  }

  private teardownPeer(): void {
    this.clearJoinTimeout();
    if (this.guestConn) {
      try {
        this.guestConn.close();
      } catch {
        // ignore
      }
      this.guestConn = null;
    }
    for (const conn of this.hostConns.values()) {
      try {
        conn.close();
      } catch {
        // ignore
      }
    }
    this.hostConns.clear();
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // ignore
      }
      this.peer = null;
    }
  }

  private setStatus(status: MpConnectionStatus, detail?: string): void {
    this.status = status;
    this.handlers.onStatusChange(status, detail);
  }

  private sendRawWs(obj: Record<string, unknown>): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify(obj));
    } catch {
      // ignore closed socket race
    }
  }

  public refreshRooms(): void {
    if (this.transport === 'LAN') {
      this.sendRawWs({ type: 'list_rooms' });
    } else {
      this.handlers.onRooms([]);
    }
  }

  public createRoom(playerName: string, characterId: PlayerCharacterId, roomName?: string): void {
    if (this.transport === 'LAN') {
      this.sendRawWs({ type: 'create_room', playerName, characterId, roomName });
      return;
    }
    this.createP2PRoom(playerName, characterId, roomName, 0);
  }

  private createP2PRoom(
    playerName: string,
    characterId: PlayerCharacterId,
    roomName: string | undefined,
    attempt: number,
  ): void {
    this.teardownPeer();
    const code = generateRoomCode();
    const peerId = `${P2P_PREFIX}${code}`;
    const hostName = sanitizeName(playerName, 'Player 1');
    const finalRoomName = roomName?.trim().slice(0, 24) || `${hostName}'s Barangay`;

    this.setStatus('CONNECTING', `Ginagawa ang room ${code}...`);

    const peer = new Peer(peerId, {
      debug: 0,
      config: { iceServers: ICE_SERVERS },
    });
    this.peer = peer;

    peer.on('open', () => {
      if (this.peer !== peer) return;
      this.youId = 'host';
      this.isHost = true;
      const room: MpRoomState = {
        code,
        name: finalRoomName,
        hostId: 'host',
        status: 'LOBBY',
        autoSkip: true,
        maxPlayers: MAX_MP_PLAYERS,
        players: [
          {
            id: 'host',
            name: hostName,
            characterId: sanitizeHero(characterId, 'NANAY'),
            isHost: true,
            slot: 0,
          },
        ],
      };
      this.room = room;
      this.setStatus(
        'CONNECTED',
        `Room ${code} handa na! I-share ang Code o i-scan ng kakampi ang QR.`,
      );
      this.handlers.onRoomJoined(room, 'host', true);
    });

    peer.on('connection', (conn) => {
      if (this.peer !== peer) return;
      this.setupHostIncomingConn(conn);
    });

    peer.on('error', (err) => {
      if (this.peer !== peer) return;
      if (err.type === 'unavailable-id' && attempt < 5) {
        this.createP2PRoom(playerName, characterId, roomName, attempt + 1);
        return;
      }
      this.setStatus(
        'ERROR',
        'Hindi makagawa ng P2P room. Suriin ang internet connection para sa room code handshake.',
      );
      this.handlers.onError('Hindi makagawa ng room. Subukan ulit.');
    });
  }

  private setupHostIncomingConn(conn: DataConnection): void {
    const peerId = conn.peer;

    conn.on('data', (raw) => {
      if (!raw || typeof raw !== 'object') return;
      const msg = raw as Record<string, unknown>;
      const room = this.room;
      if (!room || !this.isHost) return;

      if (msg.type === 'join_room') {
        if (room.players.length >= MAX_MP_PLAYERS) {
          conn.send({
            type: 'error',
            code: 'ROOM_FULL',
            message: `Puno na ang room! (Max ${MAX_MP_PLAYERS} players lang)`,
          });
          window.setTimeout(() => conn.close(), 150);
          return;
        }
        if (room.status !== 'LOBBY') {
          conn.send({
            type: 'error',
            code: 'IN_PROGRESS',
            message: 'Nasa gitna na ng laban ang room na ito!',
          });
          window.setTimeout(() => conn.close(), 150);
          return;
        }

        const usedSlots = new Set(room.players.map((p) => p.slot));
        let slot = 0;
        for (let s = 0; s < MAX_MP_PLAYERS; s++) {
          if (!usedSlots.has(s)) {
            slot = s;
            break;
          }
        }

        const name = sanitizeName(msg.playerName, `Player ${slot + 1}`);
        const requestedHero = sanitizeHero(msg.characterId, 'NANAY');
        const usedHeroes = new Set(room.players.map((p) => p.characterId));
        let finalHero = requestedHero;
        if (msg.preferUniqueHero && usedHeroes.has(requestedHero)) {
          finalHero = HERO_ORDER.find((h) => !usedHeroes.has(h)) ?? requestedHero;
        }

        const member: MpLobbyMember = {
          id: peerId,
          name,
          characterId: finalHero,
          isHost: false,
          slot,
        };
        this.hostConns.set(peerId, conn);
        room.players = [...room.players, member].sort((a, b) => a.slot - b.slot);

        conn.send({
          type: 'room_joined',
          youId: peerId,
          isHost: false,
          room,
        });
        this.broadcastHostRoomState(peerId);
        this.handlers.onRoomState(room);
        return;
      }

      if (msg.type === 'update_member') {
        const m = room.players.find((p) => p.id === peerId);
        if (!m) return;
        if (msg.playerName !== undefined) m.name = sanitizeName(msg.playerName, m.name);
        if (msg.characterId !== undefined && room.status === 'LOBBY') {
          m.characterId = sanitizeHero(msg.characterId, m.characterId);
        }
        this.broadcastHostRoomState();
        this.handlers.onRoomState(room);
        return;
      }

      if (msg.type === 'leave_room') {
        this.removeP2PGuest(peerId);
        return;
      }

      if (msg.type === 'c2h' && msg.data) {
        this.handlers.onClientToHost(peerId, msg.data as ClientToHostMessage);
      }
    });

    conn.on('close', () => {
      this.removeP2PGuest(peerId);
    });

    conn.on('error', () => {
      this.removeP2PGuest(peerId);
    });
  }

  private removeP2PGuest(peerId: string): void {
    const conn = this.hostConns.get(peerId);
    if (!conn) return;
    this.hostConns.delete(peerId);
    const room = this.room;
    if (!room) return;
    room.players = room.players.filter((p) => p.id !== peerId);
    this.broadcastHostRoomState();
    this.handlers.onRoomState(room);
    this.handlers.onPeerLeft(peerId);
  }

  private broadcastHostRoomState(excludeId?: string): void {
    if (!this.room) return;
    for (const [pid, conn] of this.hostConns.entries()) {
      if (excludeId && pid === excludeId) continue;
      if (conn.open) {
        conn.send({ type: 'room_state', room: this.room });
      }
    }
  }

  public joinRoom(
    code: string,
    playerName: string,
    characterId: PlayerCharacterId,
    preferUniqueHero = true,
  ): void {
    const cleanCode = code.trim().toUpperCase();
    if (this.transport === 'LAN') {
      this.sendRawWs({
        type: 'join_room',
        code: cleanCode,
        playerName,
        characterId,
        preferUniqueHero,
      });
      return;
    }
    this.joinP2PRoom(cleanCode, playerName, characterId, preferUniqueHero);
  }

  private joinP2PRoom(
    code: string,
    playerName: string,
    characterId: PlayerCharacterId,
    preferUniqueHero: boolean,
  ): void {
    this.teardownPeer();
    if (!code || code.length < 4) {
      this.handlers.onError('Ilagay ang 4-letter Room Code!');
      return;
    }

    this.setStatus('CONNECTING', `Sumasali sa room ${code}...`);

    const peer = new Peer({
      debug: 0,
      config: { iceServers: ICE_SERVERS },
    });
    this.peer = peer;

    this.joinTimeout = window.setTimeout(() => {
      if (this.peer === peer && !this.room) {
        this.teardownPeer();
        this.setStatus(
          'ERROR',
          `Walang sagot mula sa room ${code}. Siguraduhing bukas pa ang room ng Host.`,
        );
        this.handlers.onError(`Timeout sa pagsali sa room ${code}.`);
      }
    }, 10000);

    peer.on('open', (myId) => {
      if (this.peer !== peer) return;
      this.youId = myId;
      const conn = peer.connect(`${P2P_PREFIX}${code}`, {
        reliable: true,
        serialization: 'json',
      });
      this.guestConn = conn;

      conn.on('open', () => {
        if (this.guestConn !== conn) return;
        conn.send({
          type: 'join_room',
          code,
          playerName: sanitizeName(playerName, 'Player'),
          characterId,
          preferUniqueHero,
        });
      });

      conn.on('data', (raw) => {
        if (!raw || typeof raw !== 'object') return;
        this.handleP2PGuestMessage(raw as Record<string, unknown>);
      });

      conn.on('close', () => {
        if (this.guestConn !== conn) return;
        this.clearJoinTimeout();
        const hadRoom = this.room !== null;
        this.room = null;
        this.isHost = false;
        this.guestConn = null;
        if (hadRoom) {
          this.setStatus('CONNECTED', 'Phone-Only P2P handa na.');
          this.handlers.onHostLeft('Naputol ang koneksyon sa Host.');
        }
      });

      conn.on('error', () => {
        if (this.guestConn !== conn) return;
        this.clearJoinTimeout();
        this.handlers.onError('May problema sa koneksyon papunta sa Host.');
      });
    });

    peer.on('error', (err) => {
      if (this.peer !== peer) return;
      this.clearJoinTimeout();
      if (err.type === 'peer-unavailable') {
        const msg = `Hindi mahanap ang room "${code}". Siguraduhing tama ang code at bukas ang lobby ng Host.`;
        this.setStatus('CONNECTED', msg);
        this.handlers.onError(msg);
      } else {
        this.setStatus('ERROR', 'May error sa P2P signaling. Subukan ulit.');
        this.handlers.onError('Hindi maka-connect sa room. Subukan ulit.');
      }
      this.teardownPeer();
    });
  }

  private handleP2PGuestMessage(msg: Record<string, unknown>): void {
    switch (msg.type) {
      case 'room_joined':
        this.clearJoinTimeout();
        this.youId = String(msg.youId ?? this.youId);
        this.isHost = false;
        this.room = msg.room as MpRoomState;
        this.setStatus('CONNECTED', `Nakapasok sa room ${this.room.code}!`);
        this.handlers.onRoomJoined(this.room, this.youId, false);
        break;
      case 'room_state':
        this.room = msg.room as MpRoomState;
        this.isHost = false;
        this.handlers.onRoomState(this.room);
        break;
      case 'host_left':
        this.clearJoinTimeout();
        this.teardownPeer();
        this.room = null;
        this.isHost = false;
        this.setStatus('CONNECTED', 'Phone-Only P2P handa na.');
        this.handlers.onHostLeft(String(msg.message ?? 'Umalis ang Host.'));
        break;
      case 'error':
        this.clearJoinTimeout();
        this.setStatus('CONNECTED', String(msg.message ?? 'May error sa room.'));
        this.handlers.onError(String(msg.message ?? 'May error sa multiplayer connection.'));
        break;
      case 'h2c':
      case 'h2a':
        if (msg.data) {
          this.handlers.onHostToClient(msg.data as HostToClientMessage);
        }
        break;
    }
  }

  public leaveRoom(): void {
    if (this.transport === 'LAN') {
      this.room = null;
      this.isHost = false;
      this.sendRawWs({ type: 'leave_room' });
      return;
    }

    if (this.isHost) {
      for (const conn of this.hostConns.values()) {
        if (conn.open) {
          conn.send({
            type: 'host_left',
            message: 'Umalis ang Host — sarado na ang room.',
          });
        }
      }
    } else if (this.guestConn?.open) {
      this.guestConn.send({ type: 'leave_room' });
    }

    this.room = null;
    this.isHost = false;
    this.teardownPeer();
    this.setStatus('CONNECTED', 'Phone-Only P2P handa na.');
  }

  public updateMember(opts: {
    playerName?: string;
    characterId?: PlayerCharacterId;
    autoSkip?: boolean;
  }): void {
    if (this.transport === 'LAN') {
      this.sendRawWs({ type: 'update_member', ...opts });
      return;
    }

    const room = this.room;
    if (!room) return;
    if (this.isHost) {
      const me = room.players.find((p) => p.id === this.youId);
      if (me) {
        if (opts.playerName !== undefined) me.name = sanitizeName(opts.playerName, me.name);
        if (opts.characterId !== undefined && room.status === 'LOBBY') {
          me.characterId = sanitizeHero(opts.characterId, me.characterId);
        }
      }
      if (opts.autoSkip !== undefined && room.status === 'LOBBY') {
        room.autoSkip = Boolean(opts.autoSkip);
      }
      this.broadcastHostRoomState();
      this.handlers.onRoomState(room);
    } else if (this.guestConn?.open) {
      this.guestConn.send({ type: 'update_member', ...opts });
    }
  }

  public setRoomStatus(status: 'LOBBY' | 'PLAYING'): void {
    if (this.transport === 'LAN') {
      this.sendRawWs({ type: 'set_room_status', status });
      return;
    }
    if (!this.isHost || !this.room) return;
    this.room.status = status;
    this.broadcastHostRoomState();
    this.handlers.onRoomState(this.room);
  }

  public sendToHost(data: ClientToHostMessage): void {
    if (!this.room || this.isHost) return;
    if (this.transport === 'LAN') {
      this.sendRawWs({ type: 'c2h', data });
    } else if (this.guestConn?.open) {
      this.guestConn.send({ type: 'c2h', data });
    }
  }

  public sendToClient(targetId: string, data: HostToClientMessage): void {
    if (!this.room || !this.isHost) return;
    if (this.transport === 'LAN') {
      this.sendRawWs({ type: 'h2c', to: targetId, data });
    } else {
      const conn = this.hostConns.get(targetId);
      if (conn?.open) {
        conn.send({ type: 'h2c', from: 'host', data });
      }
    }
  }

  public broadcastFromHost(data: HostToClientMessage): void {
    if (!this.room || !this.isHost) return;
    if (this.transport === 'LAN') {
      this.sendRawWs({ type: 'h2a', data });
    } else {
      const payload = { type: 'h2a', from: 'host', data };
      for (const conn of this.hostConns.values()) {
        if (conn.open) {
          conn.send(payload);
        }
      }
    }
  }

  private handleLanServerMessage(msg: Record<string, unknown>): void {
    switch (msg.type) {
      case 'welcome': {
        this.youId = String(msg.youId ?? '');
        if (Array.isArray(msg.lanIps)) {
          this.lanIps = msg.lanIps as string[];
        }
        if (Array.isArray(msg.rooms)) {
          this.rooms = msg.rooms as MpRoomSummary[];
          this.handlers.onRooms(this.rooms);
        }
        break;
      }
      case 'rooms': {
        this.rooms = (msg.rooms as MpRoomSummary[]) ?? [];
        this.handlers.onRooms(this.rooms);
        break;
      }
      case 'room_joined': {
        this.youId = String(msg.youId ?? this.youId);
        this.isHost = Boolean(msg.isHost);
        this.room = msg.room as MpRoomState;
        this.handlers.onRoomJoined(this.room, this.youId, this.isHost);
        break;
      }
      case 'room_state': {
        this.room = msg.room as MpRoomState;
        this.isHost = this.room.hostId === this.youId;
        this.handlers.onRoomState(this.room);
        break;
      }
      case 'peer_left': {
        this.handlers.onPeerLeft(String(msg.peerId ?? ''));
        break;
      }
      case 'host_left': {
        this.room = null;
        this.isHost = false;
        this.handlers.onHostLeft(String(msg.message ?? 'Umalis ang Host.'));
        break;
      }
      case 'error': {
        this.handlers.onError(String(msg.message ?? 'May error sa multiplayer connection.'));
        break;
      }
      case 'c2h': {
        if (this.isHost && msg.data && typeof msg.from === 'string') {
          this.handlers.onClientToHost(msg.from, msg.data as ClientToHostMessage);
        }
        break;
      }
      case 'h2c':
      case 'h2a': {
        if (!this.isHost && msg.data) {
          this.handlers.onHostToClient(msg.data as HostToClientMessage);
        }
        break;
      }
    }
  }

  public dispose(): void {
    this.disconnect(true);
  }
}
