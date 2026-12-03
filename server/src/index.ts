import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { GameWorld, type SlotSetup } from '../../shared/engine/GameWorld';
import { SKINS } from '../../shared/skins';
import type { ClientMessage, RoomSlot, RoomState, ServerMessage, SkinId, TeamId } from '../../shared/types';

const SERVE_DIST = process.argv.includes('--serve-dist');
const PORT = Number(process.env.PORT || (SERVE_DIST ? 3000 : 8787));
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '../../dist');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
};

interface ClientConn {
  id: string;
  ws: WebSocket;
  roomCode: string | null;
}

interface ActiveRoom {
  state: RoomState;
  clients: Map<string, ClientConn>;
  world: GameWorld | null;
  tickTimer: NodeJS.Timeout | null;
  tickCount: number;
}

const rooms = new Map<string, ActiveRoom>();
let nextClientSeq = 1;

const BOT_NAMES = ['机灵蓝', '元气橙', '涂色侠', '小爆浆'];

function send(ws: WebSocket, msg: ServerMessage) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

function broadcastRoom(room: ActiveRoom, msg: ServerMessage) {
  const payload = JSON.stringify(msg);
  for (const c of room.clients.values()) {
    if (c.ws.readyState === WebSocket.OPEN) {
      c.ws.send(payload);
    }
  }
}

function generateRoomCode(): string {
  const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return rooms.has(code) ? generateRoomCode() : code;
}

function createInitialSlots(): RoomSlot[] {
  return [0, 1, 2, 3].map((slotIndex) => ({
    slotIndex,
    team: (slotIndex < 2 ? 1 : 2) as TeamId,
    playerId: null,
    name: `空位 (自动补NPC)`,
    skin: SKINS[slotIndex % SKINS.length].id,
    ready: true,
    isBot: true,
  }));
}

function stopRoomMatch(room: ActiveRoom) {
  if (room.tickTimer) {
    clearInterval(room.tickTimer);
    room.tickTimer = null;
  }
  room.world = null;
  room.state.status = 'lobby';
}

function removeClientFromRoom(client: ClientConn) {
  if (!client.roomCode) return;
  const room = rooms.get(client.roomCode);
  client.roomCode = null;
  if (!room) return;

  room.clients.delete(client.id);

  // 清空该玩家占用的槽位
  for (const slot of room.state.slots) {
    if (slot.playerId === client.id) {
      slot.playerId = null;
      slot.isBot = true;
      slot.name = '空位 (自动补NPC)';
    }
  }

  // 如果正在对局中，将掉线玩家无缝交由智能 NPC 接管，不破坏其他 3 人体验！
  if (room.world) {
    const p = room.world.players.find((pl) => pl.id === client.id);
    if (p) {
      p.isBot = true;
      p.name = `${p.name}(托管)`;
    }
  }

  if (room.clients.size === 0) {
    stopRoomMatch(room);
    rooms.delete(room.state.code);
    return;
  }

  // 若房主离开则转移房主
  if (room.state.hostId === client.id) {
    const nextHost = room.clients.values().next().value as ClientConn | undefined;
    if (nextHost) room.state.hostId = nextHost.id;
  }

  broadcastRoom(room, { type: 'room_state', room: room.state });
}

function startRoomMatch(room: ActiveRoom) {
  stopRoomMatch(room);
  room.state.status = 'playing';

  const usedSkins = new Set<SkinId>(
    room.state.slots.filter((s) => !s.isBot).map((s) => s.skin)
  );
  const freeSkins = SKINS.map((s) => s.id).filter((id) => !usedSkins.has(id));
  let botCursor = 0;

  const setups: SlotSetup[] = room.state.slots.map((slot) => {
    if (!slot.isBot && slot.playerId) {
      return {
        slotIndex: slot.slotIndex,
        id: slot.playerId,
        name: slot.name,
        team: slot.team,
        isBot: false,
        skin: slot.skin,
      };
    }
    const botSkin = freeSkins[botCursor % Math.max(1, freeSkins.length)] ?? 'frog';
    const botName = `${BOT_NAMES[botCursor % BOT_NAMES.length]}(NPC)`;
    botCursor++;
    return {
      slotIndex: slot.slotIndex,
      id: `bot_${slot.slotIndex}`,
      name: botName,
      team: slot.team,
      isBot: true,
      skin: botSkin,
    };
  });

  const world = new GameWorld(room.state.mapId, setups);
  room.world = world;
  room.tickCount = 0;

  const initialSnap = world.getSnapshot(true);
  for (const client of room.clients.values()) {
    const mySlot = room.state.slots.find((s) => s.playerId === client.id)?.slotIndex ?? 0;
    send(client.ws, {
      type: 'match_started',
      mapId: room.state.mapId,
      mySlotIndex: mySlot,
      snapshot: initialSnap,
    });
  }

  // 60Hz 权威物理仿真，每 3 帧 (20Hz) 广播一次轻量化增量快照
  room.tickTimer = setInterval(() => {
    if (!room.world) return;
    room.world.step(1 / 60);
    room.tickCount++;

    if (room.tickCount % 3 === 0 || room.world.phase === 'finished') {
      const snap = room.world.getSnapshot(false);
      broadcastRoom(room, { type: 'snapshot', snapshot: snap });

      if (room.world.phase === 'finished') {
        // 结算完成后允许房主再次开启新一局
        setTimeout(() => {
          if (room.world?.phase === 'finished') {
            stopRoomMatch(room);
            broadcastRoom(room, { type: 'room_state', room: room.state });
          }
        }, 1200);
      }
    }
  }, 1000 / 60);
}

const httpServer = http.createServer((req, res) => {
  if (!SERVE_DIST) {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Color Clash 2V2 WebSocket Server Running');
    return;
  }

  const reqUrl = (req.url || '/').split('?')[0];
  let relPath = reqUrl === '/' ? 'index.html' : reqUrl.replace(/^\/+/, '');
  relPath = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '');
  let filePath = path.join(DIST_DIR, relPath);

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(DIST_DIR, 'index.html');
  }

  if (!fs.existsSync(filePath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('dist/index.html not found. Please run npm run build first.');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});

const wss = new WebSocketServer({ server: httpServer });

wss.on('connection', (ws) => {
  const client: ClientConn = {
    id: `p_${nextClientSeq++}_${Math.random().toString(36).slice(2, 6)}`,
    ws,
    roomCode: null,
  };

  send(ws, { type: 'welcome', playerId: client.id });

  ws.on('message', (raw) => {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(raw.toString()) as ClientMessage;
    } catch {
      return;
    }

    if (msg.type === 'create_room') {
      removeClientFromRoom(client);
      const code = generateRoomCode();
      const slots = createInitialSlots();
      slots[0] = {
        slotIndex: 0,
        team: 1,
        playerId: client.id,
        name: msg.name.slice(0, 10) || '房主',
        skin: msg.skin,
        ready: true,
        isBot: false,
      };
      const room: ActiveRoom = {
        state: {
          code,
          hostId: client.id,
          mapId: msg.mapId || 'skatepark',
          status: 'lobby',
          slots,
        },
        clients: new Map([[client.id, client]]),
        world: null,
        tickTimer: null,
        tickCount: 0,
      };
      rooms.set(code, room);
      client.roomCode = code;
      broadcastRoom(room, { type: 'room_state', room: room.state });
      return;
    }

    if (msg.type === 'join_room') {
      const code = msg.code.trim().toUpperCase();
      const room = rooms.get(code);
      if (!room) {
        send(ws, { type: 'room_error', message: `未找到房间号「${code}」` });
        return;
      }
      if (room.state.status === 'playing') {
        send(ws, { type: 'room_error', message: '该房间对局正在进行中，请稍后再加入' });
        return;
      }
      const emptySlot = room.state.slots.find((s) => s.playerId === null);
      if (!emptySlot) {
        send(ws, { type: 'room_error', message: '该 2V2 房间已满员（4/4）' });
        return;
      }
      removeClientFromRoom(client);
      emptySlot.playerId = client.id;
      emptySlot.name = msg.name.slice(0, 10) || '涂鸦好友';
      emptySlot.skin = msg.skin;
      emptySlot.isBot = false;
      room.clients.set(client.id, client);
      client.roomCode = code;
      broadcastRoom(room, { type: 'room_state', room: room.state });
      return;
    }

    if (!client.roomCode) return;
    const room = rooms.get(client.roomCode);
    if (!room) return;

    if (msg.type === 'leave_room') {
      removeClientFromRoom(client);
      return;
    }

    if (msg.type === 'switch_slot' && room.state.status === 'lobby') {
      const target = room.state.slots[msg.targetSlot];
      const current = room.state.slots.find((s) => s.playerId === client.id);
      if (!target || !current || target.playerId !== null) return;
      target.playerId = current.playerId;
      target.name = current.name;
      target.skin = current.skin;
      target.isBot = false;

      current.playerId = null;
      current.name = '空位 (自动补NPC)';
      current.isBot = true;
      broadcastRoom(room, { type: 'room_state', room: room.state });
      return;
    }

    if (msg.type === 'change_map' && room.state.hostId === client.id && room.state.status === 'lobby') {
      room.state.mapId = msg.mapId;
      broadcastRoom(room, { type: 'room_state', room: room.state });
      return;
    }

    if (msg.type === 'change_skin' && room.state.status === 'lobby') {
      const slot = room.state.slots.find((s) => s.playerId === client.id);
      if (slot) {
        slot.skin = msg.skin;
        broadcastRoom(room, { type: 'room_state', room: room.state });
      }
      return;
    }

    if (msg.type === 'start_match' && room.state.hostId === client.id && room.state.status === 'lobby') {
      startRoomMatch(room);
      return;
    }

    if (msg.type === 'input' && room.world) {
      room.world.setPlayerInput(client.id, msg.input);
    }
  });

  ws.on('close', () => {
    removeClientFromRoom(client);
  });
});

httpServer.listen(PORT, '0.0.0.0', () => {
  if (SERVE_DIST) {
    console.log(`\n========================================`);
    console.log(`  色块大战 2V2 生产服务（H5 + 联机服）已启动`);
    console.log(`  本机访问: http://localhost:${PORT}/`);
    for (const [, addrs] of Object.entries(os.networkInterfaces())) {
      for (const a of addrs || []) {
        if (a.family === 'IPv4' && !a.internal) {
          console.log(`  手机局域网访问: http://${a.address}:${PORT}/`);
        }
      }
    }
    console.log(`========================================\n`);
  } else {
    console.log(`[色块大战 2V2 联机服] 已启动于 ws://localhost:${PORT}`);
  }
});
