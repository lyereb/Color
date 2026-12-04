import { getMapById, parseMap, TILE_SIZE, type MapDef, type ParsedMap } from '../maps';
import { SKIN_MAP, SKINS } from '../skins';
import type {
  BombState,
  FlagState,
  GamePhase,
  JumpPadState,
  KillFeedItem,
  PickupState,
  PlayerInput,
  PlayerState,
  ProjectileState,
  SkinId,
  TeamId,
  TileOwner,
  WeaponType,
  WorldEvent,
  WorldSnapshot,
} from '../types';
import { WEAPON_MAP, type ActiveWeaponType, type WeaponDef } from '../weapons';
import { BotAIController } from './BotAI';
import { findFlagAimTarget, isFlagShootableBy } from './flagTarget';
import { distance, roundPhysics } from './physicsMath';

export const MATCH_DURATION = 60;
export const SANDBOX_PAINT_INTERVAL = 6;
const INTRO_DURATION = 1.9;
const SETTLING_DURATION = 3.2;
const PLAYER_MAX_HP = 150;
export const OWNED_FLAG_MOVE_MULTIPLIER = 1.1;
export const OWNED_FLAG_RELOAD_MULTIPLIER = 1.5;

// 符合自由落体规律的平台竞技物理参数：下落利落加速、弹跳垫高度翻倍
const GRAVITY = 1580;
const FALL_GRAVITY_MULT = 1.28; // 下落加速，彻底告别轻飘飘慢下落
const MAX_FALL_SPEED = 1180;
const WALL_SLIDE_MAX_SPEED = 170;
const MOVE_MAX_SPEED = 285;
const GROUND_ACCEL = 4400;
const GROUND_DECEL = 4000;
const AIR_ACCEL = 3000;
const AIR_DECEL = 2000;
const JUMP_VELOCITY = -625;
const DOUBLE_JUMP_VELOCITY = -575;
const WALL_JUMP_VX = 330;
const WALL_JUMP_VY = -595;
const BOUNCE_PAD_VY = -1240; // 约 15 格冲天弹跳，比之前翻倍以上直达地图顶层
const CANNON_GRAVITY = GRAVITY * 0.65;
const CANNON_MAX_SPEED = 635;
const CANNON_MIN_SPEED = 320;
const CANNON_ELEVATION = Math.PI / 6;
const BOMB_RADIUS = 152;
const BOMB_FUSE_AFTER_LAND = 2.0; // 着地后 2 秒爆炸
const BOMB_GRAVITY = 1280;
const BOMB_THROW_VX = 176; // 平地抛出含2次轻微弹跳精准前进 4 格 (~128px)
const BOMB_THROW_VY = -265;
const RESPAWN_DURATION = 5.0;
const SANDBOX_BOT_RESPAWN_DURATION = 1.25;
const SMALL_FLAG_MAX_PROGRESS = 10;
const LARGE_FLAG_MAX_PROGRESS = 20;

const BOT_NAMES = ['小浪花', '元气糖', '涂鸦侠', '星际喵', '闪现豆', '彩虹仔', '爆浆王', '滑板酷'];

export interface SlotSetup {
  slotIndex: number;
  id: string;
  name: string;
  team: TeamId;
  isBot: boolean;
  skin: SkinId;
}

interface PlayerMotion {
  padLaunching: boolean;
}

export class GameWorld {
  public readonly map: ParsedMap;
  public tick = 0;
  public phase: GamePhase = 'intro';
  public introTimer = INTRO_DURATION;
  public settlingTimer = SETTLING_DURATION;
  public timeLeft = MATCH_DURATION;
  public winner: TeamId | 0 = 0;

  public tileOwners: Uint8Array;
  public blueTiles = 0;
  public orangeTiles = 0;

  public players: PlayerState[] = [];
  public flags: FlagState[] = [];
  public jumpPads: JumpPadState[] = [];
  public pickups: PickupState[] = [];
  public projectiles: ProjectileState[] = [];
  public bombs: BombState[] = [];
  public killFeed: KillFeedItem[] = [];

  private nextProjectileId = 1;
  private nextBombId = 1;
  private nextKillFeedId = 1;
  private inputs = new Map<string, PlayerInput>();
  private prevJump = new Map<string, boolean>();
  private prevBomb = new Map<string, boolean>();
  private padLaunching = new Set<string>(); // 标记正由弹跳垫冲天发射，防止松开跳键截断弹射高度
  private botAI: BotAIController;

  private pendingEvents: WorldEvent[] = [];
  private pendingTileDiffs = new Map<number, TileOwner>();
  private sandboxPaintTimer = SANDBOX_PAINT_INTERVAL;
  private sandboxPaintOwner: TileOwner = 2;

  constructor(
    map: string | MapDef,
    slots?: SlotSetup[],
    private readonly random = Math.random,
    private readonly sandbox?: { paintTiles: readonly number[] },
  ) {
    this.map = parseMap(typeof map === 'string' ? getMapById(map) : map);
    this.tileOwners = new Uint8Array(this.map.cols * this.map.rows);
    this.botAI = new BotAIController(random);
    this.setupEntities(slots);
    if (this.sandbox) {
      this.startImmediately();
      for (const idx of this.sandbox.paintTiles) this.setTileOwner(idx, this.sandboxPaintOwner);
    }
  }

  public startImmediately() {
    this.introTimer = 0;
    this.phase = 'playing';
  }

  public static createSinglePlayerSlots(playerName: string, playerSkin: SkinId): SlotSetup[] {
    const availableSkins = SKINS.map((s) => s.id).filter((id) => id !== playerSkin);
    const shuffledSkins = availableSkins.sort(() => Math.random() - 0.5);
    const shuffledNames = [...BOT_NAMES].sort(() => Math.random() - 0.5);

    return [
      {
        slotIndex: 0,
        id: 'local_p1',
        name: playerName || '我 (P1)',
        team: 1,
        isBot: false,
        skin: playerSkin,
      },
      {
        slotIndex: 1,
        id: 'bot_ally_1',
        name: shuffledNames[0],
        team: 1,
        isBot: true,
        skin: shuffledSkins[0] ?? 'frog',
      },
      {
        slotIndex: 2,
        id: 'bot_ally_2',
        name: shuffledNames[1],
        team: 1,
        isBot: true,
        skin: shuffledSkins[1] ?? 'wizard',
      },
      {
        slotIndex: 3,
        id: 'bot_enemy_1',
        name: shuffledNames[2],
        team: 2,
        isBot: true,
        skin: shuffledSkins[2] ?? 'uncle',
      },
      {
        slotIndex: 4,
        id: 'bot_enemy_2',
        name: shuffledNames[3],
        team: 2,
        isBot: true,
        skin: shuffledSkins[3] ?? 'octo',
      },
      {
        slotIndex: 5,
        id: 'bot_enemy_3',
        name: shuffledNames[4],
        team: 2,
        isBot: true,
        skin: shuffledSkins[4] ?? 'snail',
      },
    ];
  }

  private setupEntities(slots?: SlotSetup[]) {
    const setups = slots ?? GameWorld.createSinglePlayerSlots('我 (P1)', 'duck');
    const teamCounts: Record<TeamId, number> = { 1: 0, 2: 0 };

    this.players = setups.map((s, idx) => {
      const subIdx = teamCounts[s.team]++;
      const spawn = this.getSpawnPoint(s.team, subIdx);
      const target = this.sandbox && s.isBot;
      const p: PlayerState = {
        id: s.id,
        slotIndex: s.slotIndex ?? idx,
        name: s.name,
        team: s.team,
        isBot: s.isBot,
        skin: s.skin,
        x: spawn.x,
        y: spawn.y,
        vx: 0,
        vy: 0,
        width: 24,
        height: 28,
        facing: spawn.x < this.map.cols * TILE_SIZE * 0.5 ? 1 : -1,
        onGround: false,
        onWall: 0,
        jumpsLeft: 2,
        coyoteTimer: 0,
        jumpBufferTimer: 0,
        wallJumpLockTimer: 0,
        hp: PLAYER_MAX_HP,
        maxHp: PLAYER_MAX_HP,
        alive: true,
        respawnTimer: 0,
        respawnMax: target ? SANDBOX_BOT_RESPAWN_DURATION : RESPAWN_DURATION,
        invulnTimer: target ? 0 : 1.0,
        lastKilledBy: '',
        lastKilledByTeam: 0,
        lastKilledVia: '',
        weapon: 'none',
        weaponAmmo: 0,
        weaponMaxAmmo: 0,
        weaponCooldown: 0,
        weaponReloadTimer: 0,
        weaponReloadMax: 0,
        hasBomb: false,
        bombCharge: 0,
        runCycle: 0,
        squashX: 1,
        squashY: 1,
        hurtTimer: 0,
        shootKick: 0,
        paintedTiles: 0,
        kills: 0,
        deaths: 0,
        flagsCaptured: 0,
      };
      if (!target) this.equipWeapon(p, (SKIN_MAP[p.skin] ?? SKINS[0]).weapon);
      return p;
    });

    this.flags = this.map.flags.map((f, i) => ({
      id: i + 1,
      col: f.col,
      row: f.row,
      x: f.x,
      y: (f.row + 0.5) * TILE_SIZE,
      size: f.size,
      owner: 0,
      progress: 0,
      maxProgress: f.size === 'large' ? LARGE_FLAG_MAX_PROGRESS : SMALL_FLAG_MAX_PROGRESS,
      groupTileIndices: f.groupTileIndices,
      captureFlash: 0,
      hitFlash: 0,
    }));

    this.jumpPads = this.map.jumpPads.map((jp, i) => ({
      id: i + 1,
      col: jp.col,
      row: jp.row,
      widthCols: jp.widthCols,
      owner: 0,
      bounceTimer: 0,
    }));

    let pid = 1;
    this.pickups = this.map.dropSpawns.map((pos, i) => ({
      id: pid++,
      x: pos.x,
      y: pos.y,
      kind: 'drop' as const,
      weaponType: 'none' as WeaponType,
      active: true,
      respawnTimer: 0,
      bobOffset: i * 1.1,
    }));

    this.botAI.reset();
  }

  public equipSandboxWeapon(playerId: string, weapon: ActiveWeaponType) {
    const player = this.players.find((p) => p.id === playerId && !p.isBot);
    if (this.sandbox && player && player.weapon !== weapon) this.equipWeapon(player, weapon);
  }

  private equipWeapon(p: PlayerState, weapon: ActiveWeaponType) {
    const def = WEAPON_MAP[weapon];
    p.weapon = def.id;
    p.weaponMaxAmmo = def.clipSize;
    p.weaponAmmo = def.clipSize;
    p.weaponReloadTimer = 0;
    p.weaponReloadMax = def.reloadTime;
    p.weaponCooldown = 0.25;
  }

  private getSpawnPoint(team: TeamId, subIndex: number): { x: number; y: number } {
    const list = team === 1 ? this.map.spawnsTeam1 : this.map.spawnsTeam2;
    if (list.length > 0) {
      return list[subIndex % list.length];
    }
    return {
      x: team === 2 ? TILE_SIZE * 3 : (this.map.cols - 3) * TILE_SIZE,
      y: (this.map.rows - 4) * TILE_SIZE,
    };
  }

  private getRespawnPoint(p: PlayerState): { x: number; y: number } {
    const ownedFlags = this.flags.filter((f) => f.owner === p.team);
    if (ownedFlags.length > 0) {
      let bestFlag = ownedFlags[0];
      let bestDist = distance(bestFlag.x - p.x, bestFlag.y - p.y);
      for (let i = 1; i < ownedFlags.length; i++) {
        const f = ownedFlags[i];
        const dist = distance(f.x - p.x, f.y - p.y);
        if (dist < bestDist) {
          bestDist = dist;
          bestFlag = f;
        }
      }
      const flagOffsets = [-18, 0, 18];
      return {
        x: bestFlag.x + flagOffsets[p.slotIndex % 3],
        y: (bestFlag.row + 1) * TILE_SIZE - p.height * 0.5 - 0.5,
      };
    }
    return this.getSpawnPoint(p.team, p.slotIndex % 3);
  }

  public setPlayerInput(playerId: string, input: PlayerInput) {
    this.inputs.set(playerId, {
      moveX: Math.max(-1, Math.min(1, input.moveX)),
      jump: Boolean(input.jump),
      bomb: Boolean(input.bomb),
    });
  }

  public step(dt: number) {
    this.tick++;

    for (let i = this.killFeed.length - 1; i >= 0; i--) {
      this.killFeed[i].age += dt;
      if (this.killFeed[i].age > 3.6) {
        this.killFeed.splice(i, 1);
      }
    }

    if (this.phase === 'intro') {
      this.introTimer -= dt;
      for (const p of this.players) {
        p.runCycle += dt * 4;
      }
      if (this.introTimer <= 0) {
        this.introTimer = 0;
        this.phase = 'playing';
        this.pendingEvents.push({ type: 'match_start' });
      }
      return;
    }

    if (this.phase === 'settling') {
      this.settlingTimer -= dt;
      if (this.settlingTimer <= 0) {
        this.phase = 'finished';
      }
      return;
    }

    if (this.phase === 'finished') {
      return;
    }

    if (this.sandbox) {
      this.sandboxPaintTimer -= dt;
      if (this.sandboxPaintTimer <= 0) {
        this.sandboxPaintTimer += SANDBOX_PAINT_INTERVAL;
        this.sandboxPaintOwner = this.sandboxPaintOwner === 2 ? 1 : this.sandboxPaintOwner === 1 ? 0 : 2;
        for (const idx of this.sandbox.paintTiles) this.setTileOwner(idx, this.sandboxPaintOwner);
      }
    } else {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      if (this.timeLeft <= 1e-9) {
        this.timeLeft = 0;
        this.finishMatch();
        return;
      }
    }

    for (const pad of this.jumpPads) {
      pad.bounceTimer = Math.max(0, pad.bounceTimer - dt);
    }
    for (const flag of this.flags) {
      flag.captureFlash = Math.max(0, flag.captureFlash - dt);
      flag.hitFlash = Math.max(0, flag.hitFlash - dt);
    }

    for (const pk of this.pickups) {
      if (!pk.active) {
        pk.respawnTimer -= dt;
        if (pk.respawnTimer <= 0) {
          pk.active = true;
        }
      }
    }

    for (const p of this.players) {
      const input = p.isBot && !this.sandbox
        ? this.botAI.computeInput(
            p,
            this.map,
            this.tileOwners,
            this.players,
            this.flags,
            this.jumpPads,
            this.pickups,
            dt
          )
        : this.inputs.get(p.id) ?? { moveX: 0, jump: false, bomb: false };

      this.updatePlayer(p, input, dt);
    }

    this.updateProjectiles(dt);
    this.updateBombs(dt);
  }

  private relaxPlayerPose(p: PlayerState, dt: number) {
    p.squashX += (1 - p.squashX) * Math.min(1, dt * 14);
    p.squashY += (1 - p.squashY) * Math.min(1, dt * 14);
  }

  private updatePlayer(p: PlayerState, input: PlayerInput, dt: number) {
    const target = this.sandbox && p.isBot;
    this.relaxPlayerPose(p, dt);
    p.hurtTimer = Math.max(0, p.hurtTimer - dt);
    p.shootKick = Math.max(0, p.shootKick - dt);
    p.invulnTimer = Math.max(0, p.invulnTimer - dt);

    if (!p.alive) {
      p.respawnTimer -= dt;
      if (p.respawnTimer <= 0) {
        const spawn = this.getRespawnPoint(p);
        p.x = spawn.x;
        p.y = spawn.y;
        p.vx = 0;
        p.vy = 0;
        p.facing = spawn.x < this.map.cols * TILE_SIZE * 0.5 ? 1 : -1;
        p.hp = p.maxHp;
        p.alive = true;
        p.jumpsLeft = 2;
        p.invulnTimer = target ? 0.2 : 1.6;
        p.lastKilledBy = '';
        p.lastKilledByTeam = 0;
        p.lastKilledVia = '';
        if (!target) {
          this.equipWeapon(p, this.sandbox && p.weapon !== 'none' ? p.weapon : (SKIN_MAP[p.skin] ?? SKINS[0]).weapon);
        }
        p.squashX = 1.05;
        p.squashY = 0.96;
        this.padLaunching.delete(p.id);
      }
      return;
    }

    const wasJump = this.prevJump.get(p.id) ?? false;
    const jumpPressed = input.jump && !wasJump;
    this.prevJump.set(p.id, input.jump);

    const wasBomb = this.prevBomb.get(p.id) ?? false;
    const bombPressed = input.bomb && !wasBomb;
    this.prevBomb.set(p.id, input.bomb);

    const motion = { padLaunching: this.padLaunching.has(p.id) };
    this.movePlayer(p, input, jumpPressed, dt, motion, true);
    if (target) return;
    this.paintContactTiles(p);
    this.bounceOnPad(p, motion, true);
    if (motion.padLaunching) this.padLaunching.add(p.id);
    else this.padLaunching.delete(p.id);
    this.checkPickups(p);

    if (p.weapon !== 'none') {
      if (p.weaponReloadTimer > 0) {
        const reloadRate = this.isOnOwnedFlagPlatform(p) ? OWNED_FLAG_RELOAD_MULTIPLIER : 1;
        p.weaponReloadTimer = Math.max(0, p.weaponReloadTimer - dt * reloadRate);
        if (p.weaponReloadTimer <= 0) {
          p.weaponAmmo = p.weaponMaxAmmo;
          p.weaponCooldown = 0.05;
        }
      } else {
        p.weaponCooldown = Math.max(0, p.weaponCooldown - dt);
        if (p.weaponCooldown <= 0 && p.weaponAmmo > 0) {
          this.fireWeapon(p);
        }
      }
    }

    if (bombPressed && p.hasBomb) {
      this.throwBomb(p);
    }
  }

  public predictPlayerMovement(playerId: string, inputs: Iterable<PlayerInput>, step: number): PlayerState | undefined {
    const player = this.players.find((p) => p.id === playerId);
    if (!player?.alive || this.phase !== 'playing') return;

    const predicted = { ...player };
    const motion = { padLaunching: this.padLaunching.has(playerId) };
    let wasJump = this.prevJump.get(playerId) ?? false;
    for (const input of inputs) {
      this.relaxPlayerPose(predicted, step);
      this.movePlayer(predicted, input, input.jump && !wasJump, step, motion, false);
      this.bounceOnPad(predicted, motion, false);
      wasJump = input.jump;
    }
    return predicted;
  }

  private movePlayer(p: PlayerState, input: PlayerInput, jumpPressed: boolean, dt: number, motion: PlayerMotion, applyEffects: boolean) {
    if (jumpPressed) {
      p.jumpBufferTimer = 0.16;
    } else {
      p.jumpBufferTimer = Math.max(0, p.jumpBufferTimer - dt);
    }
    if (p.onGround) {
      p.coyoteTimer = 0.13;
      p.jumpsLeft = 2;
    } else {
      p.coyoteTimer = Math.max(0, p.coyoteTimer - dt);
    }
    p.wallJumpLockTimer = Math.max(0, p.wallJumpLockTimer - dt);

    // 极速跟手水平运动（转向瞬间给 1.7x 急转加速，告别漂移粘滞）
    const moveRate = this.isOnOwnedFlagPlatform(p) ? OWNED_FLAG_MOVE_MULTIPLIER : 1;
    const targetVx = input.moveX * MOVE_MAX_SPEED * moveRate;
    if (p.wallJumpLockTimer <= 0) {
      const reversing = Math.abs(targetVx) > 10 && Math.sign(targetVx) !== Math.sign(p.vx) && Math.abs(p.vx) > 20;
      const baseAccel = p.onGround
        ? Math.abs(targetVx) > 10
          ? GROUND_ACCEL
          : GROUND_DECEL
        : Math.abs(targetVx) > 10
          ? AIR_ACCEL
          : AIR_DECEL;
      const accel = reversing ? baseAccel * 1.75 : baseAccel;
      if (p.vx < targetVx) {
        p.vx = Math.min(targetVx, p.vx + accel * dt);
      } else if (p.vx > targetVx) {
        p.vx = Math.max(targetVx, p.vx - accel * dt);
      }
      if (Math.abs(input.moveX) > 0.08) {
        p.facing = input.moveX > 0 ? 1 : -1;
      }
    }

    // 跳跃 / 蹬墙跳 / 二段跳（克制极轻弹性形变，杜绝人物压扁拉长）
    if (p.jumpBufferTimer > 0) {
      if (p.coyoteTimer > 0) {
        p.vy = JUMP_VELOCITY;
        p.onGround = false;
        p.coyoteTimer = 0;
        p.jumpsLeft = 1;
        p.jumpBufferTimer = 0;
        p.squashX = 0.95;
        p.squashY = 1.06;
        motion.padLaunching = false;
        if (applyEffects) this.pendingEvents.push({ type: 'jump', x: p.x, y: p.y + p.height * 0.5, team: p.team });
      } else if (p.onWall !== 0) {
        p.vx = -p.onWall * WALL_JUMP_VX;
        p.vy = WALL_JUMP_VY;
        p.facing = -p.onWall as 1 | -1;
        p.wallJumpLockTimer = 0.1;
        p.jumpsLeft = 1;
        p.jumpBufferTimer = 0;
        p.squashX = 0.95;
        p.squashY = 1.06;
        motion.padLaunching = false;
        if (applyEffects) this.pendingEvents.push({
          type: 'jump',
          x: p.x + p.onWall * (p.width * 0.5),
          y: p.y,
          team: p.team,
          wall: true,
        });
      } else if (p.jumpsLeft > 0) {
        p.vy = DOUBLE_JUMP_VELOCITY;
        p.jumpsLeft = 0;
        p.jumpBufferTimer = 0;
        p.squashX = 0.95;
        p.squashY = 1.06;
        motion.padLaunching = false;
        if (applyEffects) this.pendingEvents.push({
          type: 'jump',
          x: p.x,
          y: p.y + p.height * 0.45,
          team: p.team,
          wall: true,
        });
      }
    }

    // 仅普通跳跃松开跳键时可变跳高；弹跳垫冲天发射绝不截断速度！
    if (p.vy >= 0) {
      motion.padLaunching = false;
    }
    if (!input.jump && !motion.padLaunching && p.vy < -220) {
      p.vy *= 0.86;
    }

    // 符合自由落体规律的重力加速度（下落更快更干脆）
    const grav = p.vy > 0 ? GRAVITY * FALL_GRAVITY_MULT : GRAVITY;
    p.vy += grav * dt;

    // 只有主动向墙推方向时才贴墙缓降，否则自然自由落体加速下落
    const pushingIntoWall = p.onWall !== 0 && input.moveX * p.onWall > 0.25;
    if (pushingIntoWall && !p.onGround && p.vy > WALL_SLIDE_MAX_SPEED) {
      p.vy = WALL_SLIDE_MAX_SPEED;
    } else if (p.vy > MAX_FALL_SPEED) {
      p.vy = MAX_FALL_SPEED;
    }

    const prevGround = p.onGround;
    p.x += p.vx * dt;
    p.onWall = 0;
    this.resolveHorizontalCollisions(p);

    p.y += p.vy * dt;
    p.onGround = false;
    this.resolveVerticalCollisions(p, applyEffects);

    if (!prevGround && p.onGround) {
      motion.padLaunching = false;
      p.squashX = 1.06;
      p.squashY = 0.94;
    }

    if (p.onGround && Math.abs(p.vx) > 25) {
      p.runCycle += dt * (Math.abs(p.vx) / 28);
    } else if (!p.onGround) {
      p.runCycle += dt * 3;
    }

  }

  private resolveHorizontalCollisions(p: PlayerState) {
    const halfW = p.width * 0.5;
    const halfH = p.height * 0.5;
    const topRow = Math.floor((p.y - halfH + 3) / TILE_SIZE);
    const bottomRow = Math.floor((p.y + halfH - 3) / TILE_SIZE);

    if (p.vx > 0) {
      const rightCol = Math.floor((p.x + halfW) / TILE_SIZE);
      for (let r = topRow; r <= bottomRow; r++) {
        if (this.isSolid(rightCol, r)) {
          p.x = rightCol * TILE_SIZE - halfW - 0.01;
          p.vx = 0;
          p.onWall = 1;
          break;
        }
      }
    } else if (p.vx < 0) {
      const leftCol = Math.floor((p.x - halfW) / TILE_SIZE);
      for (let r = topRow; r <= bottomRow; r++) {
        if (this.isSolid(leftCol, r)) {
          p.x = (leftCol + 1) * TILE_SIZE + halfW + 0.01;
          p.vx = 0;
          p.onWall = -1;
          break;
        }
      }
    } else {
      const rightCol = Math.floor((p.x + halfW + 1.5) / TILE_SIZE);
      const leftCol = Math.floor((p.x - halfW - 1.5) / TILE_SIZE);
      for (let r = topRow; r <= bottomRow; r++) {
        if (this.isSolid(rightCol, r)) {
          p.onWall = 1;
          break;
        }
        if (this.isSolid(leftCol, r)) {
          p.onWall = -1;
          break;
        }
      }
    }
  }

  private resolveVerticalCollisions(p: PlayerState, applyEffects: boolean) {
    const halfW = p.width * 0.5;
    const halfH = p.height * 0.5;
    const leftCol = Math.floor((p.x - halfW + 3) / TILE_SIZE);
    const rightCol = Math.floor((p.x + halfW - 3) / TILE_SIZE);

    if (p.vy >= 0) {
      const bottomRow = Math.floor((p.y + halfH) / TILE_SIZE);
      for (let c = leftCol; c <= rightCol; c++) {
        if (this.isSolid(c, bottomRow)) {
          p.y = bottomRow * TILE_SIZE - halfH - 0.01;
          p.vy = 0;
          p.onGround = true;
          break;
        }
      }
    } else if (p.vy < 0) {
      const topRow = Math.floor((p.y - halfH) / TILE_SIZE);
      for (let c = leftCol; c <= rightCol; c++) {
        if (this.isSolid(c, topRow)) {
          p.y = (topRow + 1) * TILE_SIZE + halfH + 0.01;
          p.vy = 0;
          if (applyEffects) this.paintTile(c, topRow, p.team, p);
          break;
        }
      }
    }
  }

  private isOnOwnedFlagPlatform(p: PlayerState): boolean {
    if (!p.onGround) return false;

    const halfWidth = p.width * 0.5;
    const row = Math.floor((p.y + p.height * 0.5 + 2) / TILE_SIZE);
    const leftCol = Math.floor((p.x - halfWidth + 3) / TILE_SIZE);
    const rightCol = Math.floor((p.x + halfWidth - 3) / TILE_SIZE);
    for (let col = leftCol; col <= rightCol; col++) {
      const index = row * this.map.cols + col;
      if (this.map.flagControlled[index] && this.tileOwners[index] === p.team) return true;
    }
    return false;
  }

  private paintContactTiles(p: PlayerState) {
    const halfW = p.width * 0.5;
    const halfH = p.height * 0.5;

    if (p.onGround) {
      const footRow = Math.floor((p.y + halfH + 2) / TILE_SIZE);
      const leftCol = Math.floor((p.x - halfW + 2) / TILE_SIZE);
      const rightCol = Math.floor((p.x + halfW - 2) / TILE_SIZE);
      for (let c = leftCol; c <= rightCol; c++) {
        this.paintTile(c, footRow, p.team, p);
      }
    }

    if (p.onWall !== 0) {
      const wallCol = Math.floor((p.x + p.onWall * (halfW + 3)) / TILE_SIZE);
      const topRow = Math.floor((p.y - halfH + 4) / TILE_SIZE);
      const bottomRow = Math.floor((p.y + halfH - 4) / TILE_SIZE);
      for (let r = topRow; r <= bottomRow; r++) {
        this.paintTile(wallCol, r, p.team, p);
      }
    }
  }

  private bounceOnPad(p: PlayerState, motion: PlayerMotion, applyEffects: boolean) {
    if (p.vy < -60) return;
    const footY = p.y + p.height * 0.5;
    for (const pad of this.jumpPads) {
      const px1 = pad.col * TILE_SIZE - 4;
      const px2 = (pad.col + pad.widthCols) * TILE_SIZE + 4;
      const pyTop = pad.row * TILE_SIZE + TILE_SIZE * 0.45;
      const pyBot = (pad.row + 1) * TILE_SIZE + 6;
      if (p.x >= px1 && p.x <= px2 && footY >= pyTop && footY <= pyBot) {
        p.vy = BOUNCE_PAD_VY;
        p.onGround = false;
        p.jumpsLeft = 1;
        p.squashX = 0.94;
        p.squashY = 1.07;
        motion.padLaunching = true;
        if (applyEffects) {
          pad.owner = p.team;
          pad.bounceTimer = 0.35;
          for (let i = 0; i < pad.widthCols; i++) {
            this.paintTile(pad.col + i, pad.row + 1, p.team, p);
          }
          this.pendingEvents.push({ type: 'bounce', x: p.x, y: pyTop, team: p.team });
        }
        break;
      }
    }
  }

  private applyFlagHit(flag: FlagState, team: TeamId, amount: number, actor?: PlayerState) {
    if (!isFlagShootableBy(flag, team)) return;
    const dir = team === 1 ? 1 : -1;
    flag.progress = Math.max(-flag.maxProgress, Math.min(flag.maxProgress, flag.progress + dir * amount));
    flag.hitFlash = 0.2;
    this.pendingEvents.push({
      type: 'flag_hit',
      x: flag.x,
      y: flag.y - (flag.size === 'large' ? 24 : 16),
      team,
      progress: flag.progress,
      maxProgress: flag.maxProgress,
    });

    if (team === 1 && flag.progress >= flag.maxProgress && flag.owner !== 1) {
      this.captureFlag(flag, 1, actor);
    } else if (team === 2 && flag.progress <= -flag.maxProgress && flag.owner !== 2) {
      this.captureFlag(flag, 2, actor);
    }
  }

  private captureFlag(flag: FlagState, team: TeamId, actor?: PlayerState) {
    flag.owner = team;
    flag.captureFlash = 0.7;
    if (actor) {
      actor.flagsCaptured++;
      this.addBombCharge(actor, flag.size === 'large' ? 35 : 22);
    }
    let painted = 0;
    for (const idx of flag.groupTileIndices) {
      const col = idx % this.map.cols;
      const row = Math.floor(idx / this.map.cols);
      if (this.paintTile(col, row, team, actor, true, true)) {
        painted++;
      }
    }
    this.pendingEvents.push({
      type: 'flag',
      x: flag.x,
      y: flag.y,
      team,
      count: Math.max(painted, flag.groupTileIndices.length),
    });
  }

  private checkPickups(p: PlayerState) {
    for (const pk of this.pickups) {
      if (!pk.active) continue;
      if (distance(p.x - pk.x, p.y - pk.y) < 30) {
        if (pk.kind === 'drop') {
          if (p.hasBomb) continue;
          p.hasBomb = true;
          p.bombCharge = 100;
          pk.active = false;
          pk.respawnTimer = 8.5;
          this.pendingEvents.push({ type: 'pickup', x: pk.x, y: pk.y, kind: 'drop', team: p.team });
        }
      }
    }
  }

  private fireWeapon(p: PlayerState) {
    if (p.weapon === 'none') return;
    const def = WEAPON_MAP[p.weapon];

    let aimTarget: { x: number; y: number } | undefined;
    let bestEnemy: PlayerState | null = null;
    let bestDist = def.aimRange;
    for (const other of this.players) {
      if (!other.alive || other.team === p.team) continue;
      const dx = other.x - p.x;
      const dy = other.y - p.y;
      if (dx * p.facing < -15) continue;
      const dist = distance(dx, dy);
      if (dist < bestDist && Math.abs(dy) < 130) {
        bestDist = dist;
        bestEnemy = other;
      }
    }
    if (bestEnemy) {
      aimTarget = bestEnemy;
    } else {
      aimTarget = findFlagAimTarget(p, this.flags, def.aimRange);
    }

    const baseAngle = aimTarget
      ? roundPhysics(Math.atan2(aimTarget.y - p.y, aimTarget.x - p.x))
      : p.facing === 1 ? 0 : Math.PI;
    const muzzleX = p.x + p.facing * 16;
    const muzzleY = p.y - 2;

    if (p.weapon === 'blaster') {
      const speed = 560;
      const spread = (this.random() - 0.5) * 0.07;
      this.spawnProjectile(
        p,
        muzzleX,
        muzzleY,
        roundPhysics(Math.cos(baseAngle + spread)) * speed,
        roundPhysics(Math.sin(baseAngle + spread)) * speed,
        'blaster',
        5.5,
        { life: 1.05, dripTimer: 0.05 }
      );
    } else if (p.weapon === 'spray') {
      const speed = 500;
      const fanAngle = baseAngle - p.facing * (Math.PI / 20);
      for (const offset of [-0.27, -0.09, 0.09, 0.27]) {
        this.spawnProjectile(
          p,
          muzzleX,
          muzzleY,
          roundPhysics(Math.cos(fanAngle + offset)) * speed,
          roundPhysics(Math.sin(fanAngle + offset)) * speed,
          'spray',
          5,
          { life: 0.55 }
        );
      }
    } else if (p.weapon === 'cannon') {
      this.fireCannon(p, muzzleX, muzzleY - 4, aimTarget);
    } else if (p.weapon === 'ricochet') {
      const speed = 480;
      this.spawnProjectile(
        p,
        muzzleX,
        muzzleY,
        roundPhysics(Math.cos(baseAngle)) * speed,
        roundPhysics(Math.sin(baseAngle)) * speed,
        'ricochet',
        6.5,
        { life: 1.75, bouncesLeft: 3 }
      );
    } else if (p.weapon === 'laser') {
      this.fireLaser(p, muzzleX, muzzleY, baseAngle, def);
    } else if (p.weapon === 'roller') {
      this.spawnProjectile(
        p,
        muzzleX,
        muzzleY,
        p.facing * 260,
        -90,
        'roller',
        8,
        { life: 1.35, rolling: false, rollTiles: 0 }
      );
    }

    p.weaponCooldown = def.cooldown;
    p.weaponAmmo--;
    p.shootKick = 0.12;
    this.pendingEvents.push({ type: 'shoot', x: muzzleX, y: muzzleY, team: p.team, weapon: p.weapon });

    if (p.weaponAmmo <= 0) {
      p.weaponReloadTimer = p.weaponReloadMax;
    }
  }

  private fireCannon(p: PlayerState, x: number, y: number, target?: { x: number; y: number }) {
    let elevation = CANNON_ELEVATION;
    let speed = CANNON_MAX_SPEED;
    const dx = target ? (target.x - x) * p.facing : 0;
    if (target && dx > 0) {
      const rise = y - target.y;
      // 先估算以默认仰角命中所需的速度，近处适当减速以保留抛物线。
      const fall = dx * Math.tan(CANNON_ELEVATION) - rise;
      let aimSpeed = CANNON_MAX_SPEED;
      if (fall > 0) {
        const flightTime = Math.sqrt(2 * fall / CANNON_GRAVITY);
        const preferredSpeed = dx / (Math.cos(CANNON_ELEVATION) * flightTime);
        aimSpeed = Math.min(CANNON_MAX_SPEED, Math.max(CANNON_MIN_SPEED, preferredSpeed));
      }
      const speedSquared = aimSpeed ** 2;
      const gravityDistance = CANNON_GRAVITY * dx;
      const discriminant = speedSquared ** 2 - gravityDistance ** 2 - 2 * CANNON_GRAVITY * rise * speedSquared;
      if (discriminant >= 0) {
        speed = aimSpeed;
        elevation = Math.atan2(speedSquared - Math.sqrt(discriminant), gravityDistance);
      }
    }
    this.spawnProjectile(
      p, x, y,
      roundPhysics(Math.cos(elevation)) * speed * p.facing,
      -roundPhysics(Math.sin(elevation)) * speed,
      'cannon', 9, { life: 1.5 }
    );
  }

  private fireLaser(p: PlayerState, muzzleX: number, muzzleY: number, angle: number, def: WeaponDef) {
    const step = 8;
    const maxSteps = Math.floor(def.aimRange / step);
    const cos = roundPhysics(Math.cos(angle));
    const sin = roundPhysics(Math.sin(angle));
    const hitPlayers = new Set<string>();
    const hitFlags = new Set<number>();

    let endX = muzzleX + cos * def.aimRange;
    let endY = muzzleY + sin * def.aimRange;

    for (let s = 1; s <= maxSteps; s++) {
      const rx = muzzleX + cos * s * step;
      const ry = muzzleY + sin * s * step;
      const col = Math.floor(rx / TILE_SIZE);
      const row = Math.floor(ry / TILE_SIZE);

      if (this.isSolid(col, row)) {
        endX = rx;
        endY = ry;
        this.paintTile(col, row, p.team, p);
        if (Math.abs(cos) >= Math.abs(sin)) {
          this.paintTile(col, row - 1, p.team, p);
          this.paintTile(col, row + 1, p.team, p);
        } else {
          this.paintTile(col - 1, row, p.team, p);
          this.paintTile(col + 1, row, p.team, p);
        }
        break;
      }

      for (const target of this.players) {
        if (!target.alive || target.team === p.team || target.invulnTimer > 0 || hitPlayers.has(target.id)) continue;
        if (distance(target.x - rx, target.y - ry) < target.width * 0.65 + 6) {
          hitPlayers.add(target.id);
          this.damagePlayer(target, def.damage, p, 'gun', cos >= 0 ? 1 : -1);
        }
      }

      for (const flag of this.flags) {
        if (hitFlags.has(flag.id) || !isFlagShootableBy(flag, p.team)) continue;
        const baseY = (flag.row + 1) * TILE_SIZE;
        const halfW = (flag.size === 'large' ? 26 : 18) + 6;
        const topY = baseY - (flag.size === 'large' ? 64 : 44) - 6;
        const botY = baseY + 6;
        if (Math.abs(rx - flag.x) <= halfW && ry >= topY && ry <= botY) {
          hitFlags.add(flag.id);
          this.applyFlagHit(flag, p.team, def.flagDamage, p);
        }
      }
    }

    this.pendingEvents.push({
      type: 'laser_beam',
      x1: muzzleX,
      y1: muzzleY,
      x2: endX,
      y2: endY,
      team: p.team,
    });
  }

  private spawnProjectile(
    owner: PlayerState,
    x: number,
    y: number,
    vx: number,
    vy: number,
    weapon: WeaponType,
    radius: number,
    extra: Partial<ProjectileState> = {}
  ) {
    this.projectiles.push({
      id: this.nextProjectileId++,
      ownerId: owner.id,
      team: owner.team,
      x,
      y,
      vx,
      vy,
      weapon,
      radius,
      life: extra.life ?? 1.2,
      ...extra,
    });
  }

  private popRoller(proj: ProjectileState, owner: PlayerState | undefined) {
    this.paintRadius(proj.x, proj.y, 46, proj.team, owner);
    this.pendingEvents.push({ type: 'roller_pop', x: proj.x, y: proj.y, team: proj.team });
  }

  private updateProjectiles(dt: number) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const proj = this.projectiles[i];
      const owner = this.players.find((pl) => pl.id === proj.ownerId);
      const weaponDef = proj.weapon !== 'none' ? WEAPON_MAP[proj.weapon] : null;
      proj.life -= dt;

      if (proj.life <= 0) {
        if (proj.weapon === 'roller') {
          this.popRoller(proj, owner);
        }
        this.projectiles.splice(i, 1);
        continue;
      }

      if (proj.weapon === 'cannon') {
        proj.vy += CANNON_GRAVITY * dt;
      } else if (proj.weapon === 'spray') {
        proj.vy += GRAVITY * 0.22 * dt;
      } else if (proj.weapon === 'ricochet') {
        proj.vy += GRAVITY * 0.25 * dt;
      } else if (proj.weapon === 'roller' && !proj.rolling) {
        proj.vy += GRAVITY * 0.9 * dt;
      }

      if (proj.weapon !== 'ricochet' && proj.weapon !== 'roller') {
        proj.x += proj.vx * dt;
        proj.y += proj.vy * dt;
      }

      // 连发水枪：飞行途中随机向下方暴露地面滴落颜料
      if (proj.weapon === 'blaster') {
        proj.dripTimer = (proj.dripTimer ?? 0.09) - dt;
        if (proj.dripTimer <= 0) {
          proj.dripTimer = 0.09;
          const dc = Math.floor(proj.x / TILE_SIZE);
          const startR = Math.floor(proj.y / TILE_SIZE);
          for (let dr = 1; dr <= 3; dr++) {
            const tr = startR + dr;
            if (!this.isSolid(dc, tr - 1) && this.isSolid(dc, tr)) {
              this.paintTile(dc, tr, proj.team, owner);
              break;
            }
          }
        }
      }

      // 对弹跳彩球与滚地刷漆球先用预测位置或当前位置做地形推进
      if (proj.weapon === 'ricochet') {
        const nextX = proj.x + proj.vx * dt;
        const colX = Math.floor(nextX / TILE_SIZE);
        const rowX = Math.floor(proj.y / TILE_SIZE);
        if (this.isSolid(colX, rowX)) {
          proj.vx = -proj.vx * 0.95;
          this.paintTile(colX, rowX, proj.team, owner);
          this.paintTile(colX, rowX + (this.random() < 0.5 ? 1 : -1), proj.team, owner);
          proj.bouncesLeft = (proj.bouncesLeft ?? 0) - 1;
        } else {
          proj.x = nextX;
        }

        if ((proj.bouncesLeft ?? 0) >= 0) {
          const nextY = proj.y + proj.vy * dt;
          const colY = Math.floor(proj.x / TILE_SIZE);
          const rowY = Math.floor(nextY / TILE_SIZE);
          if (this.isSolid(colY, rowY)) {
            proj.vy = -proj.vy * 0.95;
            this.paintTile(colY, rowY, proj.team, owner);
            this.paintTile(colY + (this.random() < 0.5 ? 1 : -1), rowY, proj.team, owner);
            proj.bouncesLeft = (proj.bouncesLeft ?? 0) - 1;
          } else {
            proj.y = nextY;
          }
        }
      } else if (proj.weapon === 'roller') {
        const nextX = proj.x + proj.vx * dt;
        const sideCol = Math.floor((nextX + (proj.vx >= 0 ? proj.radius : -proj.radius)) / TILE_SIZE);
        const midRow = Math.floor(proj.y / TILE_SIZE);
        if (this.isSolid(sideCol, midRow)) {
          this.popRoller(proj, owner);
          this.projectiles.splice(i, 1);
          continue;
        }
        proj.x = nextX;

        if (!proj.rolling) {
          const nextY = proj.y + proj.vy * dt;
          if (proj.vy >= 0) {
            const footRow = Math.floor((nextY + proj.radius) / TILE_SIZE);
            const curCol = Math.floor(proj.x / TILE_SIZE);
            if (this.isSolid(curCol, footRow)) {
              proj.y = footRow * TILE_SIZE - proj.radius - 0.01;
              proj.vy = 0;
              proj.vx = (proj.vx >= 0 ? 1 : -1) * 250;
              proj.rolling = true;
              proj.rollTiles = 1;
              proj.lastRollCol = curCol;
              this.paintTile(curCol, footRow, proj.team, owner);
            } else {
              proj.y = nextY;
            }
          } else {
            const headRow = Math.floor((nextY - proj.radius) / TILE_SIZE);
            const curCol = Math.floor(proj.x / TILE_SIZE);
            if (this.isSolid(curCol, headRow)) {
              proj.y = (headRow + 1) * TILE_SIZE + proj.radius + 0.01;
              proj.vy = -proj.vy * 0.3;
            } else {
              proj.y = nextY;
            }
          }
        } else {
          const curCol = Math.floor(proj.x / TILE_SIZE);
          const footRow = Math.floor((proj.y + proj.radius + 3) / TILE_SIZE);
          if (!this.isSolid(curCol, footRow)) {
            proj.rolling = false;
          } else if (curCol !== proj.lastRollCol) {
            proj.lastRollCol = curCol;
            proj.rollTiles = (proj.rollTiles ?? 0) + 1;
            this.paintTile(curCol, footRow, proj.team, owner);
            if ((proj.rollTiles ?? 0) >= 6) {
              this.popRoller(proj, owner);
              this.projectiles.splice(i, 1);
              continue;
            }
          }
        }
      }

      let hitSomething = false;
      for (const target of this.players) {
        if (!target.alive || target.team === proj.team || target.invulnTimer > 0) continue;
        if (distance(target.x - proj.x, target.y - proj.y) < target.width * 0.62 + proj.radius) {
          const dmg = weaponDef?.damage ?? 22;
          this.damagePlayer(target, dmg, owner, 'gun', proj.vx >= 0 ? 1 : -1);
          if (proj.weapon === 'cannon') {
            this.paintRadius(proj.x, proj.y, 70, proj.team, owner);
          } else if (proj.weapon === 'roller') {
            this.popRoller(proj, owner);
          }
          hitSomething = true;
          break;
        }
      }

      if (hitSomething) {
        this.projectiles.splice(i, 1);
        continue;
      }

      for (const flag of this.flags) {
        if (!isFlagShootableBy(flag, proj.team)) continue;
        const baseY = (flag.row + 1) * TILE_SIZE;
        const halfW = (flag.size === 'large' ? 26 : 18) + proj.radius;
        const topY = baseY - (flag.size === 'large' ? 64 : 44) - proj.radius;
        const botY = baseY + proj.radius;
        if (Math.abs(proj.x - flag.x) <= halfW && proj.y >= topY && proj.y <= botY) {
          const flagDmg = weaponDef?.flagDamage ?? 2;
          this.applyFlagHit(flag, proj.team, flagDmg, owner);
          if (proj.weapon === 'roller') {
            this.popRoller(proj, owner);
          }
          hitSomething = true;
          break;
        }
      }

      if (hitSomething) {
        this.projectiles.splice(i, 1);
        continue;
      }

      if (proj.weapon === 'ricochet') {
        if ((proj.bouncesLeft ?? 0) < 0) {
          this.projectiles.splice(i, 1);
        }
        continue;
      }
      if (proj.weapon === 'roller') {
        continue;
      }

      const col = Math.floor(proj.x / TILE_SIZE);
      const row = Math.floor(proj.y / TILE_SIZE);
      if (this.isSolid(col, row)) {
        if (proj.weapon === 'cannon') {
          this.paintRadius(proj.x, proj.y, 78, proj.team, owner);
        } else {
          this.paintTile(col, row, proj.team, owner);
          const prevCol = Math.floor((proj.x - proj.vx * dt) / TILE_SIZE);
          const prevRow = Math.floor((proj.y - proj.vy * dt) / TILE_SIZE);
          if (prevCol !== col) {
            this.paintTile(col, row + (this.random() < 0.5 ? 1 : -1), proj.team, owner);
          } else if (prevRow !== row) {
            this.paintTile(col + (this.random() < 0.5 ? 1 : -1), row, proj.team, owner);
          }
        }
        this.projectiles.splice(i, 1);
      }
    }
  }

  private throwBomb(p: PlayerState) {
    p.hasBomb = false;
    p.bombCharge = 0;
    p.squashX = 1.05;
    p.squashY = 0.96;

    const startX = p.x + p.facing * 14;
    const startY = p.y - 6;

    this.bombs.push({
      id: this.nextBombId++,
      ownerId: p.id,
      ownerName: p.name,
      team: p.team,
      x: startX,
      y: startY,
      vx: p.facing * BOMB_THROW_VX + p.vx * 0.1,
      vy: BOMB_THROW_VY,
      radius: 11,
      blastRadius: BOMB_RADIUS,
      landed: false,
      fuseTimer: BOMB_FUSE_AFTER_LAND,
      maxFuse: BOMB_FUSE_AFTER_LAND,
      bounces: 0,
    });

    this.pendingEvents.push({
      type: 'bomb_throw',
      x: startX,
      y: startY,
      team: p.team,
    });
  }

  private updateBombs(dt: number) {
    for (let i = this.bombs.length - 1; i >= 0; i--) {
      const b = this.bombs[i];

      // 抛物线重力
      b.vy = Math.min(760, b.vy + BOMB_GRAVITY * dt);

      // X 轴移动与墙壁反弹
      const nextX = b.x + b.vx * dt;
      const sideCol = Math.floor((nextX + (b.vx >= 0 ? b.radius : -b.radius)) / TILE_SIZE);
      const midRow = Math.floor(b.y / TILE_SIZE);
      if (this.isSolid(sideCol, midRow)) {
        b.vx = -b.vx * 0.45;
        if (Math.abs(b.vx) > 40) {
          this.pendingEvents.push({ type: 'bomb_bounce', x: b.x, y: b.y });
        }
      } else {
        b.x = nextX;
      }

      // Y 轴移动与地面轻微弹跳逻辑
      const nextY = b.y + b.vy * dt;
      if (b.vy >= 0) {
        const footRow = Math.floor((nextY + b.radius) / TILE_SIZE);
        const curCol = Math.floor(b.x / TILE_SIZE);
        if (this.isSolid(curCol, footRow)) {
          b.y = footRow * TILE_SIZE - b.radius - 0.01;
          // 首次触地立即启动 2 秒引爆倒计时
          if (!b.landed) {
            b.landed = true;
            b.fuseTimer = BOMB_FUSE_AFTER_LAND;
          }
          // 轻微弹跳 1~2 次后平滑停稳
          if (b.vy > 85 && b.bounces < 2) {
            b.vy = -b.vy * 0.4;
            b.vx *= 0.52;
            b.bounces++;
            this.pendingEvents.push({ type: 'bomb_bounce', x: b.x, y: b.y + b.radius });
          } else {
            b.vy = 0;
            b.vx *= roundPhysics(Math.pow(0.08, dt));
            if (Math.abs(b.vx) < 8) b.vx = 0;
          }
        } else {
          b.y = nextY;
        }
      } else {
        const headRow = Math.floor((nextY - b.radius) / TILE_SIZE);
        const curCol = Math.floor(b.x / TILE_SIZE);
        if (this.isSolid(curCol, headRow)) {
          b.y = (headRow + 1) * TILE_SIZE + b.radius + 0.01;
          b.vy = -b.vy * 0.35;
        } else {
          b.y = nextY;
        }
      }

      // 着地后开始 2 秒爆炸倒计时
      if (b.landed) {
        b.fuseTimer -= dt;
        if (b.fuseTimer <= 0) {
          this.explodeBomb(b);
          this.bombs.splice(i, 1);
        }
      }
    }
  }

  private explodeBomb(b: BombState) {
    const owner = this.players.find((pl) => pl.id === b.ownerId);

    this.paintRadius(b.x, b.y, b.blastRadius, b.team, owner, true);

    for (const flag of this.flags) {
      if (isFlagShootableBy(flag, b.team) && distance(flag.x - b.x, flag.y - b.y) <= b.blastRadius) {
        this.applyFlagHit(flag, b.team, 10, owner);
      }
    }

    const victimIds: string[] = [];
    for (const enemy of this.players) {
      if (!enemy.alive || enemy.team === b.team || enemy.invulnTimer > 0) continue;
      if (distance(enemy.x - b.x, enemy.y - b.y) <= b.blastRadius) {
        this.damagePlayer(enemy, 150, owner, 'bomb', enemy.x >= b.x ? 1 : -1);
        victimIds.push(enemy.id);
      }
    }

    this.pendingEvents.push({
      type: 'bomb',
      x: b.x,
      y: b.y,
      radius: b.blastRadius,
      team: b.team,
      kills: victimIds.length,
      victimIds,
    });
  }

  private damagePlayer(
    victim: PlayerState,
    amount: number,
    attacker: PlayerState | undefined,
    via: 'gun' | 'bomb',
    knockDir: 1 | -1
  ) {
    victim.hp = Math.max(0, victim.hp - amount);
    victim.hurtTimer = 0.22;
    if (!this.sandbox || !victim.isBot) {
      victim.vx += knockDir * 165;
      victim.vy = Math.min(victim.vy, -140);
    }
    victim.squashX = 1.06;
    victim.squashY = 0.95;

    if (victim.hp <= 0) {
      victim.alive = false;
      victim.respawnTimer = victim.respawnMax;
      victim.lastKilledBy = attacker?.name ?? '对手';
      victim.lastKilledByTeam = attacker?.team ?? (victim.team === 1 ? 2 : 1);
      victim.lastKilledVia = via;
      victim.deaths++;
      victim.weaponReloadTimer = 0;

      if (attacker) {
        attacker.kills++;
        this.addBombCharge(attacker, 28);
        this.paintRadius(victim.x, victim.y, 58, attacker.team, attacker);
      }

      this.killFeed.unshift({
        id: this.nextKillFeedId++,
        killerName: attacker?.name ?? '颜料炸弹',
        killerTeam: attacker?.team ?? (victim.team === 1 ? 2 : 1),
        victimName: victim.name,
        victimTeam: victim.team,
        via,
        age: 0,
      });
      if (this.killFeed.length > 3) this.killFeed.pop();

      this.pendingEvents.push({
        type: 'kill',
        x: victim.x,
        y: victim.y,
        victimTeam: victim.team,
        killerTeam: attacker?.team ?? (victim.team === 1 ? 2 : 1),
        via,
      });
    } else {
      this.pendingEvents.push({ type: 'hit', x: victim.x, y: victim.y, team: victim.team });
    }
  }

  private paintRadius(
    cx: number,
    cy: number,
    radiusPx: number,
    team: TeamId,
    actor?: PlayerState,
    big = false
  ) {
    const rTiles = Math.ceil(radiusPx / TILE_SIZE);
    const centerCol = Math.floor(cx / TILE_SIZE);
    const centerRow = Math.floor(cy / TILE_SIZE);

    for (let r = Math.max(0, centerRow - rTiles); r <= Math.min(this.map.rows - 1, centerRow + rTiles); r++) {
      for (let c = Math.max(0, centerCol - rTiles); c <= Math.min(this.map.cols - 1, centerCol + rTiles); c++) {
        const tx = (c + 0.5) * TILE_SIZE;
        const ty = (r + 0.5) * TILE_SIZE;
        if (distance(tx - cx, ty - cy) <= radiusPx) {
          this.paintTile(c, r, team, actor, big);
        }
      }
    }
  }

  private paintTile(col: number, row: number, team: TeamId, actor?: PlayerState, big = false, fromFlag = false): boolean {
    if (col < 0 || col >= this.map.cols || row < 0 || row >= this.map.rows) return false;
    const idx = row * this.map.cols + col;
    if (!this.map.solid[idx]) return false;
    if (this.map.flagControlled[idx] && !fromFlag) return false;
    if (!this.setTileOwner(idx, team)) return false;

    this.pendingEvents.push({ type: 'paint', col, row, team, big });
    if (actor) {
      actor.paintedTiles++;
      if (!big) this.addBombCharge(actor, 1.8);
    }
    return true;
  }

  private setTileOwner(idx: number, owner: TileOwner): boolean {
    const prev = this.tileOwners[idx] as TileOwner;
    if (prev === owner) return false;

    if (prev === 1) this.blueTiles--;
    else if (prev === 2) this.orangeTiles--;

    this.tileOwners[idx] = owner;
    if (owner === 1) this.blueTiles++;
    else if (owner === 2) this.orangeTiles++;
    this.pendingTileDiffs.set(idx, owner);
    return true;
  }

  private addBombCharge(p: PlayerState, delta: number) {
    if (p.hasBomb) return;
    p.bombCharge = Math.min(100, p.bombCharge + delta);
    if (p.bombCharge >= 100) {
      p.hasBomb = true;
    }
  }

  private finishMatch() {
    this.phase = 'settling';
    this.settlingTimer = SETTLING_DURATION;
    this.projectiles = [];
    this.bombs = [];

    let blue = 0;
    let orange = 0;
    for (const idx of this.map.paintableIndices) {
      if (this.tileOwners[idx] === 1) blue++;
      else if (this.tileOwners[idx] === 2) orange++;
    }
    this.blueTiles = blue;
    this.orangeTiles = orange;

    if (blue > orange) this.winner = 1;
    else if (orange > blue) this.winner = 2;
    else this.winner = 0;

    const totalColored = Math.max(1, blue + orange);
    this.pendingEvents.push({
      type: 'match_end',
      winner: this.winner,
      bluePct: Math.round((blue / totalColored) * 100),
      orangePct: Math.round((orange / totalColored) * 100),
    });
  }

  private isSolid(col: number, row: number): boolean {
    if (col < 0 || col >= this.map.cols || row < 0 || row >= this.map.rows) return true;
    return mapSolid(this.map, col, row);
  }

  public getSnapshot(fullTiles = false): WorldSnapshot {
    const events = this.pendingEvents.splice(0, this.pendingEvents.length);
    let tileDiffs: [number, TileOwner][] | undefined;
    let tileOwners: number[] | undefined;

    if (fullTiles) {
      tileOwners = Array.from(this.tileOwners);
      this.pendingTileDiffs.clear();
    } else if (this.pendingTileDiffs.size > 0) {
      tileDiffs = Array.from(this.pendingTileDiffs.entries());
      this.pendingTileDiffs.clear();
    }

    return {
      tick: this.tick,
      phase: this.phase,
      introTimer: this.introTimer,
      timeLeft: this.timeLeft,
      mapId: this.map.id,
      theme: this.map.theme,
      players: this.players.map((p) => ({ ...p })),
      flags: this.flags.map((f) => ({ ...f })),
      jumpPads: this.jumpPads.map((jp) => ({ ...jp })),
      pickups: this.pickups.map((pk) => ({ ...pk })),
      projectiles: this.projectiles.map((pr) => ({ ...pr })),
      bombs: this.bombs.map((b) => ({ ...b })),
      killFeed: this.killFeed.map((k) => ({ ...k })),
      blueTiles: this.blueTiles,
      orangeTiles: this.orangeTiles,
      totalPaintable: this.map.paintableIndices.length,
      winner: this.winner,
      tileOwners,
      tileDiffs,
      events,
    };
  }
}

function mapSolid(map: ParsedMap, col: number, row: number): boolean {
  return map.solid[row * map.cols + col] === 1;
}
