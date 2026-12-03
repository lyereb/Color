import type {
  ClientMessage,
  PlayerInput,
  RoomState,
  ServerMessage,
  SkinId,
  WorldSnapshot,
} from '@shared/types';

export interface NetCallbacks {
  onConnect: (playerId: string) => void;
  onDisconnect: () => void;
  onRoomState: (room: RoomState) => void;
  onRoomError: (msg: string) => void;
  onMatchStarted: (mapId: string, mySlotIndex: number, snap: WorldSnapshot) => void;
  onSnapshot: (snap: WorldSnapshot) => void;
  onRoomClosed: (reason: string) => void;
}

export class NetClient {
  private ws: WebSocket | null = null;
  private cb: NetCallbacks;
  public playerId = '';
  public connected = false;

  constructor(callbacks: NetCallbacks) {
    this.cb = callbacks;
  }

  public connect(): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${protocol}//${window.location.host}/ws`;
      const ws = new WebSocket(url);
      this.ws = ws;

      const timeout = window.setTimeout(() => {
        if (!this.connected) {
          ws.close();
          reject(new Error('连接联机服务器超时，请确认已运行 npm run server'));
        }
      }, 3500);

      ws.onopen = () => {
        this.connected = true;
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string) as ServerMessage;
          if (msg.type === 'welcome') {
            window.clearTimeout(timeout);
            this.playerId = msg.playerId;
            this.cb.onConnect(msg.playerId);
            resolve();
          } else if (msg.type === 'room_state') {
            this.cb.onRoomState(msg.room);
          } else if (msg.type === 'room_error') {
            this.cb.onRoomError(msg.message);
          } else if (msg.type === 'match_started') {
            this.cb.onMatchStarted(msg.mapId, msg.mySlotIndex, msg.snapshot);
          } else if (msg.type === 'snapshot') {
            this.cb.onSnapshot(msg.snapshot);
          } else if (msg.type === 'room_closed') {
            this.cb.onRoomClosed(msg.reason);
          }
        } catch {
          // 忽略异常消息
        }
      };

      ws.onerror = () => {
        window.clearTimeout(timeout);
        this.connected = false;
        reject(new Error('无法连接到 2V2 联机房间服（可先体验单人 2V2 模式，或启动后端联机服）'));
      };

      ws.onclose = () => {
        this.connected = false;
        this.ws = null;
        this.cb.onDisconnect();
      };
    });
  }

  public send(msg: ClientMessage) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  public createRoom(name: string, skin: SkinId, mapId: string) {
    this.send({ type: 'create_room', name, skin, mapId });
  }

  public joinRoom(code: string, name: string, skin: SkinId) {
    this.send({ type: 'join_room', code: code.trim().toUpperCase(), name, skin });
  }

  public switchSlot(targetSlot: number) {
    this.send({ type: 'switch_slot', targetSlot });
  }

  public changeMap(mapId: string) {
    this.send({ type: 'change_map', mapId });
  }

  public startMatch() {
    this.send({ type: 'start_match' });
  }

  public leaveRoom() {
    this.send({ type: 'leave_room' });
  }

  public sendInput(input: PlayerInput) {
    this.send({ type: 'input', input });
  }

  public disconnect() {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.connected = false;
  }
}
