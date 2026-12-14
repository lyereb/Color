import { TILE_SIZE, type ParsedMap } from '../maps';
import type {
  JumpPadState,
  PickupState,
  PlayerInput,
  PlayerState,
  TileOwner,
} from '../types';
import { WEAPON_MAP } from '../weapons';
import { distance } from './physicsMath';

interface BotMemory {
  targetX: number;
  targetY: number;
  retargetTimer: number;
  stuckTimer: number;
  lastX: number;
  lastY: number;
  jumpHoldTimer: number;
  jumpCooldownTimer: number;
  wallJumpDir: 1 | -1 | 0;
  wallJumpTimer: number;
  currentMoveDir: 1 | -1;
  turnLockTimer: number; // 方向滞回锁：彻底防止 NPC 原地快速左右鬼畜变向
  engagedEnemyId: string | null;
}

export class BotAIController {
  private memories = new Map<string, BotMemory>();

  constructor(private readonly random = Math.random) {}

  public reset() {
    this.memories.clear();
  }

  public computeInput(
    bot: PlayerState,
    map: ParsedMap,
    tileOwners: Uint8Array,
    players: PlayerState[],
    jumpPads: JumpPadState[],
    pickups: PickupState[],
    dt: number
  ): PlayerInput {
    if (!bot.alive) {
      return { moveX: 0, jump: false, bomb: false };
    }

    let mem = this.memories.get(bot.id);
    if (!mem) {
      mem = {
        targetX: bot.x,
        targetY: bot.y,
        retargetTimer: 0,
        stuckTimer: 0,
        lastX: bot.x,
        lastY: bot.y,
        jumpHoldTimer: 0,
        jumpCooldownTimer: 0,
        wallJumpDir: 0,
        wallJumpTimer: 0,
        currentMoveDir: bot.x < map.cols * TILE_SIZE * 0.5 ? 1 : -1,
        turnLockTimer: 0,
        engagedEnemyId: null,
      };
      this.memories.set(bot.id, mem);
    }

    mem.retargetTimer -= dt;
    mem.jumpHoldTimer = Math.max(0, mem.jumpHoldTimer - dt);
    mem.jumpCooldownTimer = Math.max(0, mem.jumpCooldownTimer - dt);
    mem.wallJumpTimer = Math.max(0, mem.wallJumpTimer - dt);
    mem.turnLockTimer = Math.max(0, mem.turnLockTimer - dt);

    const movedDist = distance(bot.x - mem.lastX, bot.y - mem.lastY);
    if (movedDist < 15.12 * dt) {
      mem.stuckTimer += dt;
    } else {
      mem.stuckTimer = Math.max(0, mem.stuckTimer - dt * 2.5);
    }
    mem.lastX = bot.x;
    mem.lastY = bot.y;

    const aimRange = bot.weapon !== 'none' ? WEAPON_MAP[bot.weapon].aimRange : 240;

    // 1. 智能投掷炸弹（面向前方 4 格区域有敌军或高价值未染色区域时投出）
    let useBomb = false;
    if (bot.hasBomb) {
      const targetDropX = bot.x + bot.facing * TILE_SIZE * 4;
      const targetDropY = bot.y;
      const enemyNearDrop = players.some(
        (p) =>
          p.alive &&
          p.team !== bot.team &&
          p.invulnTimer <= 0 &&
          distance(p.x - targetDropX, p.y - targetDropY) < 150
      );
      if (enemyNearDrop) {
        useBomb = true;
      } else {
        const nonOwnedAhead = this.countNonOwnedTilesNear(targetDropX, targetDropY, bot.team, map, tileOwners, 4);
        if (nonOwnedAhead >= 10) {
          useBomb = true;
        }
      }
    }

    // 2. 近身敌情优先接敌；平时优先拾取水滴炸弹并在全图积极涂色
    const threatEnemy = this.findNearbyThreat(bot, players, aimRange, mem.engagedEnemyId);
    if (threatEnemy) {
      const prevEngagedId = mem.engagedEnemyId;
      mem.engagedEnemyId = threatEnemy.id;
      mem.targetX = threatEnemy.x;
      mem.targetY = threatEnemy.y;
      if (prevEngagedId !== threatEnemy.id) {
        mem.turnLockTimer = 0;
      }
      if (mem.stuckTimer > 0.873015873015873) {
        mem.currentMoveDir = mem.currentMoveDir === 1 ? -1 : 1;
        mem.turnLockTimer = 0.666666666666667;
        mem.stuckTimer = 0;
        mem.jumpHoldTimer = 0.349206349206349;
        mem.jumpCooldownTimer = 0;
      }
    } else {
      if (mem.engagedEnemyId !== null) {
        mem.engagedEnemyId = null;
        mem.retargetTimer = 0;
      }
      if (
        mem.retargetTimer <= 0 ||
        mem.stuckTimer > 0.873015873015873 ||
        distance(mem.targetX - bot.x, mem.targetY - bot.y) < 40
      ) {
        const target = this.pickBestTarget(bot, map, tileOwners, jumpPads, pickups);
        mem.targetX = target.x;
        mem.targetY = target.y;
        mem.retargetTimer = 1.9047619047619 + this.random() * 1.42857142857143;
        if (mem.stuckTimer > 0.873015873015873) {
          mem.currentMoveDir = mem.currentMoveDir === 1 ? -1 : 1;
          mem.turnLockTimer = 0.666666666666667;
          mem.stuckTimer = 0;
          mem.jumpHoldTimer = 0.349206349206349;
          mem.jumpCooldownTimer = 0;
        }
      }
    }

    // 3. 目标明显在高处时，优先走最近的冲天弹跳垫
    let navX = mem.targetX;
    let navY = mem.targetY;
    if (navY < bot.y - TILE_SIZE * 2.5) {
      let bestPad: JumpPadState | null = null;
      let bestDist = 440;
      for (const pad of jumpPads) {
        const px = (pad.col + pad.widthCols * 0.5) * TILE_SIZE;
        const py = (pad.row + 0.5) * TILE_SIZE;
        if (py >= bot.y - TILE_SIZE * 1.5 && py <= bot.y + TILE_SIZE * 2.5) {
          const d = Math.abs(px - bot.x);
          if (d < bestDist) {
            bestDist = d;
            bestPad = pad;
          }
        }
      }
      if (bestPad) {
        navX = (bestPad.col + bestPad.widthCols * 0.5) * TILE_SIZE;
        navY = (bestPad.row + 0.5) * TILE_SIZE;
      }
    }

    const dx = navX - bot.x;
    const dy = navY - bot.y;

    // 4. 抗抽搐水平方向决策（方向滞回 + 正上方目标防抖绕行；接敌时快速转向锁敌）
    let moveX: number = mem.currentMoveDir;
    if (mem.wallJumpTimer > 0 && mem.wallJumpDir !== 0) {
      moveX = mem.wallJumpDir;
      mem.currentMoveDir = mem.wallJumpDir;
    } else {
      // 如果目标在正上方且横向很近，保持当前单向助跑去绕开天花板或起跳，绝不原地左右抖动
      const horizontalDeadzone = dy < -TILE_SIZE * 1.2 ? 42 : 26;
      if (Math.abs(dx) > horizontalDeadzone) {
        const desiredDir: 1 | -1 = dx > 0 ? 1 : -1;
        if (desiredDir !== mem.currentMoveDir) {
          if (threatEnemy && Math.abs(dx) > 36) {
            mem.currentMoveDir = desiredDir;
            mem.turnLockTimer = 0.317460317460317;
          } else if (mem.turnLockTimer <= 0) {
            mem.currentMoveDir = desiredDir;
            mem.turnLockTimer = 0.53968253968254; // 每次转向至少稳跑约 0.54 秒，彻底根治原地抽搐
          }
        }
      }
      // 撞到地图最外围左右围墙时允许立刻掉头
      if (bot.onWall !== 0 && bot.onWall === mem.currentMoveDir && bot.onGround) {
        const wallCol = Math.floor((bot.x + bot.onWall * (bot.width * 0.5 + 8)) / TILE_SIZE);
        if (wallCol <= 0 || wallCol >= map.cols - 1) {
          mem.currentMoveDir = -bot.onWall as 1 | -1;
          mem.turnLockTimer = 0.634920634920635;
        }
      }
      moveX = mem.currentMoveDir;
    }

    // 5. 脉冲式跳跃 / 二段跳 / 蹬墙跳决策
    const wantTriggerJump = () => {
      if (mem!.jumpCooldownTimer <= 0 && mem!.jumpHoldTimer <= 0) {
        mem!.jumpHoldTimer = 0.349206349206349;
        mem!.jumpCooldownTimer = 0.571428571428571;
      }
    };

    if (bot.onWall !== 0 && !bot.onGround && mem.jumpCooldownTimer <= 0) {
      if (dy < -16 || this.random() < 0.2) {
        mem.wallJumpDir = -bot.onWall as 1 | -1;
        mem.wallJumpTimer = 0.444444444444444;
        mem.turnLockTimer = 0.507936507936508;
        wantTriggerJump();
      }
    }

    if (!bot.onGround && bot.jumpsLeft > 0 && bot.vy > -33.6 && dy < -TILE_SIZE * 1.4 && mem.jumpCooldownTimer <= 0) {
      wantTriggerJump();
    }

    if (bot.onGround && mem.jumpCooldownTimer <= 0) {
      const dir = moveX >= 0 ? 1 : -1;
      const lookCol1 = Math.floor((bot.x + dir * (bot.width * 0.6 + 10)) / TILE_SIZE);
      const lookCol2 = Math.floor((bot.x + dir * (bot.width * 0.6 + 26)) / TILE_SIZE);
      const bodyRow = Math.floor(bot.y / TILE_SIZE);
      const footRow = Math.floor((bot.y + bot.height * 0.5 + 8) / TILE_SIZE);

      const wallAhead = this.isSolid(map, lookCol1, bodyRow) || this.isSolid(map, lookCol2, bodyRow);
      const floorAhead = this.isSolid(map, lookCol1, footRow);
      const wantGoUp = dy < -TILE_SIZE * 1.2;

      if (wallAhead) {
        wantTriggerJump();
      } else if (!floorAhead && dy <= TILE_SIZE * 1.4) {
        wantTriggerJump();
      } else if (wantGoUp) {
        wantTriggerJump();
      }
    }

    // 5.1 战斗姿态：近身有敌军时优先面向敌军稳定输出
    if (bot.weapon !== 'none' && bot.onGround && mem.wallJumpTimer <= 0 && threatEnemy) {
      const edx = Math.abs(threatEnemy.x - bot.x);
      const edy = Math.abs(threatEnemy.y - bot.y);
      const combatHoldDist = Math.min(135, aimRange * 0.48);
      if (edx < combatHoldDist && edy < 115) {
        const aimDir: 1 | -1 = threatEnemy.x >= bot.x ? 1 : -1;
        moveX = aimDir * 0.25;
        mem.currentMoveDir = aimDir;
      }
    }

    const jump = mem.jumpHoldTimer > 0;
    return { moveX, jump, bomb: useBomb };
  }

  private findNearbyThreat(
    bot: PlayerState,
    players: PlayerState[],
    aimRange: number,
    currentEngagedId: string | null
  ): PlayerState | null {
    const alertDist = Math.max(220, Math.min(320, aimRange * 0.95));
    const disengageDist = alertDist + 80;
    const alertDy = 150;
    const disengageDy = 200;

    let bestEnemy: PlayerState | null = null;
    let bestScore = Infinity;

    for (const other of players) {
      if (!other.alive || other.team === bot.team) continue;
      const isCurrent = other.id === currentEngagedId;
      const maxDist = isCurrent ? disengageDist : alertDist;
      const maxDy = isCurrent ? disengageDy : alertDy;
      const dist = distance(other.x - bot.x, other.y - bot.y);
      const absDy = Math.abs(other.y - bot.y);
      if (dist <= maxDist && absDy <= maxDy) {
        const effectiveDist = dist - (isCurrent ? 25 : 0);
        if (effectiveDist < bestScore) {
          bestScore = effectiveDist;
          bestEnemy = other;
        }
      }
    }
    return bestEnemy;
  }

  private pickBestTarget(
    bot: PlayerState,
    map: ParsedMap,
    tileOwners: Uint8Array,
    jumpPads: JumpPadState[],
    pickups: PickupState[]
  ): { x: number; y: number } {
    let bestScore = -Infinity;
    let bestPos = { x: map.cols * TILE_SIZE * 0.5, y: map.rows * TILE_SIZE * 0.5 };

    // 1. 颜料炸弹水滴补给（近距离高优先顺路拾取）
    for (const p of pickups) {
      if (!p.active) continue;
      if (p.kind === 'drop' && !bot.hasBomb) {
        const dist = distance(p.x - bot.x, p.y - bot.y);
        const score = dist < 140 ? 900 - dist : 460 - dist * 0.5 + this.random() * 35;
        if (score > bestScore) {
          bestScore = score;
          bestPos = { x: p.x, y: p.y };
        }
      }
    }

    // 2. 全图巡游并优先涂染空白或敌方砖块
    for (let i = 0; i < 28; i++) {
      const idx = map.paintableIndices[Math.floor(this.random() * map.paintableIndices.length)];
      if (tileOwners[idx] === bot.team) continue;
      const col = idx % map.cols;
      const row = Math.floor(idx / map.cols);
      if (row <= 1 || map.solid[(row - 1) * map.cols + col] === 1) continue;
      const tx = (col + 0.5) * TILE_SIZE;
      const ty = (row - 0.5) * TILE_SIZE;
      const dist = distance(tx - bot.x, ty - bot.y);
      const isEnemyTile = tileOwners[idx] !== 0;
      const score = (isEnemyTile ? 520 : 460) - dist * 0.42 + this.random() * 90;
      if (score > bestScore) {
        bestScore = score;
        bestPos = { x: tx, y: ty };
      }
    }

    if (bestScore < 50 && jumpPads.length > 0) {
      const pad = jumpPads[Math.floor(this.random() * jumpPads.length)];
      bestPos = { x: (pad.col + 1) * TILE_SIZE, y: pad.row * TILE_SIZE };
    }

    return bestPos;
  }

  private countNonOwnedTilesNear(
    x: number,
    y: number,
    team: TileOwner,
    map: ParsedMap,
    tileOwners: Uint8Array,
    radiusTiles: number
  ): number {
    const cx = Math.floor(x / TILE_SIZE);
    const cy = Math.floor(y / TILE_SIZE);
    let count = 0;
    for (let r = Math.max(0, cy - radiusTiles); r <= Math.min(map.rows - 1, cy + radiusTiles); r++) {
      for (let c = Math.max(0, cx - radiusTiles); c <= Math.min(map.cols - 1, cx + radiusTiles); c++) {
        const idx = r * map.cols + c;
        if (map.solid[idx] && tileOwners[idx] !== team) {
          count++;
        }
      }
    }
    return count;
  }

  private isSolid(map: ParsedMap, col: number, row: number): boolean {
    if (col < 0 || col >= map.cols || row < 0 || row >= map.rows) return true;
    return map.solid[row * map.cols + col] === 1;
  }
}
