export type TeamId = 1 | 2; // 1 = 蓝方(电光蓝), 2 = 红方(炽焰红)
export type TileOwner = 0 | 1 | 2; // 0 = 空白未染色

export type WeaponType = 'none' | 'blaster' | 'spray' | 'cannon' | 'ricochet' | 'laser' | 'roller';
export type ThemeId = 'skatepark' | 'candy' | 'neon';
export type SkinId = 'duck' | 'octo' | 'uncle' | 'frog' | 'wizard' | 'snail';

export type GamePhase = 'intro' | 'playing' | 'settling' | 'finished';

export interface PlayerInput {
  moveX: number; // -1 ~ 1
  jump: boolean;
  bomb: boolean;
}

export interface PlayerState {
  id: string;
  slotIndex: number; // 0,1 = Team 1; 2,3 = Team 2
  name: string;
  team: TeamId;
  isBot: boolean;
  skin: SkinId;

  x: number;
  y: number;
  vx: number;
  vy: number;
  width: number;
  height: number;
  facing: 1 | -1;
  onGround: boolean;
  onWall: -1 | 0 | 1; // -1 贴左墙, 1 贴右墙
  jumpsLeft: number; // 支持二段跳，轻松到达地图上层
  coyoteTimer: number;
  jumpBufferTimer: number;
  wallJumpLockTimer: number;

  hp: number;
  maxHp: number;
  alive: boolean;
  respawnTimer: number;
  respawnMax: number;
  invulnTimer: number;
  lastKilledBy: string;
  lastKilledByTeam: TeamId | 0;
  lastKilledVia: 'gun' | 'bomb' | '';

  weapon: WeaponType;
  weaponAmmo: number;
  weaponMaxAmmo: number;
  weaponCooldown: number;
  weaponReloadTimer: number;
  weaponReloadMax: number;
  hasBomb: boolean;
  bombCharge: number; // 0..100（涂色也可缓慢充能，捡水滴直接满100%）

  runCycle: number;
  squashX: number;
  squashY: number;
  hurtTimer: number;
  shootKick: number;

  // 单局统计
  paintedTiles: number;
  kills: number;
  deaths: number;
  flagsCaptured: number;
}

export interface FlagState {
  id: number;
  col: number;
  row: number;
  x: number;
  y: number;
  size: 'small' | 'large';
  owner: TileOwner;
  progress: number; // -maxProgress (红方满) .. 0 (中立) .. +maxProgress (蓝方满)
  maxProgress: number;
  groupTileIndices: number[];
  captureFlash: number;
  hitFlash: number;
}

export interface JumpPadState {
  id: number;
  col: number;
  row: number;
  widthCols: number;
  owner: TileOwner;
  bounceTimer: number;
}

export interface PickupState {
  id: number;
  x: number;
  y: number;
  kind: 'drop' | 'weapon';
  weaponType: WeaponType;
  active: boolean;
  respawnTimer: number;
  bobOffset: number;
}

export interface ProjectileState {
  id: number;
  ownerId: string;
  team: TeamId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  weapon: WeaponType;
  radius: number;
  life: number;
  bouncesLeft?: number;
  dripTimer?: number;
  rolling?: boolean;
  rollTiles?: number;
  lastRollCol?: number;
}

export interface BombState {
  id: number;
  ownerId: string;
  ownerName: string;
  team: TeamId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  blastRadius: number;
  landed: boolean;
  fuseTimer: number; // 着地后 2.0 秒爆炸
  maxFuse: number;
  bounces: number;
}

export interface KillFeedItem {
  id: number;
  killerName: string;
  killerTeam: TeamId;
  victimName: string;
  victimTeam: TeamId;
  via: 'gun' | 'bomb';
  age: number;
}

export type WorldEvent =
  | { type: 'jump'; x: number; y: number; team: TeamId; wall?: boolean }
  | { type: 'bounce'; x: number; y: number; team: TeamId }
  | { type: 'paint'; col: number; row: number; team: TeamId; big?: boolean }
  | { type: 'shoot'; x: number; y: number; team: TeamId; weapon: WeaponType }
  | { type: 'laser_beam'; x1: number; y1: number; x2: number; y2: number; team: TeamId }
  | { type: 'roller_pop'; x: number; y: number; team: TeamId }
  | { type: 'pickup'; x: number; y: number; kind: 'drop' | 'weapon'; team: TeamId }
  | { type: 'bomb_throw'; x: number; y: number; team: TeamId }
  | { type: 'bomb_bounce'; x: number; y: number }
  | { type: 'bomb'; x: number; y: number; radius: number; team: TeamId; kills: number; victimIds: string[] }
  | { type: 'flag_hit'; x: number; y: number; team: TeamId; progress: number; maxProgress: number }
  | { type: 'flag'; x: number; y: number; team: TeamId; count: number }
  | { type: 'hit'; x: number; y: number; team: TeamId }
  | { type: 'kill'; x: number; y: number; victimTeam: TeamId; killerTeam: TeamId; via: 'gun' | 'bomb' }
  | { type: 'match_start' }
  | { type: 'match_end'; winner: TeamId | 0; bluePct: number; orangePct: number };

export interface WorldSnapshot {
  tick: number;
  phase: GamePhase;
  introTimer: number;
  timeLeft: number;
  mapId: string;
  theme: ThemeId;
  players: PlayerState[];
  flags: FlagState[];
  jumpPads: JumpPadState[];
  pickups: PickupState[];
  projectiles: ProjectileState[];
  bombs: BombState[];
  killFeed: KillFeedItem[];
  blueTiles: number;
  orangeTiles: number;
  totalPaintable: number;
  winner: TeamId | 0;
  // 全量或增量格子：全量时 tileOwners 非空，增量时 tileDiffs 非空
  tileOwners?: number[];
  tileDiffs?: [number, TileOwner][];
  events: WorldEvent[];
}

export interface RoomSlot {
  slotIndex: number;
  team: TeamId;
  playerId: string | null;
  name: string;
  skin: SkinId;
  ready: boolean;
  isBot: boolean;
}

export interface RoomState {
  code: string;
  hostId: string;
  mapId: string;
  status: 'lobby' | 'playing';
  slots: RoomSlot[];
}

export type ClientMessage =
  | { type: 'create_room'; name: string; skin: SkinId; mapId: string }
  | { type: 'join_room'; code: string; name: string; skin: SkinId }
  | { type: 'leave_room' }
  | { type: 'switch_slot'; targetSlot: number }
  | { type: 'change_map'; mapId: string }
  | { type: 'change_skin'; skin: SkinId }
  | { type: 'start_match' }
  | { type: 'input'; input: PlayerInput };

export type ServerMessage =
  | { type: 'welcome'; playerId: string }
  | { type: 'room_state'; room: RoomState }
  | { type: 'room_error'; message: string }
  | { type: 'match_started'; mapId: string; mySlotIndex: number; snapshot: WorldSnapshot }
  | { type: 'snapshot'; snapshot: WorldSnapshot }
  | { type: 'room_closed'; reason: string };
