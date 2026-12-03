import { TILE_SIZE, type ParsedMap } from '../maps';
import type {
  FlagState,
  JumpPadState,
  PickupState,
  PlayerInput,
  PlayerState,
  TileOwner,
} from '../types';
import { WEAPON_MAP } from '../weapons';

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
}

export class BotAIController {
  private memories = new Map<string, BotMemory>();

  public reset() {
    this.memories.clear();
  }

  public computeInput(
    bot: PlayerState,
    map: ParsedMap,
    tileOwners: Uint8Array,
    players: PlayerState[],
    flags: FlagState[],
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
      };
      this.memories.set(bot.id, mem);
    }

    mem.retargetTimer -= dt;
    mem.jumpHoldTimer = Math.max(0, mem.jumpHoldTimer - dt);
    mem.jumpCooldownTimer = Math.max(0, mem.jumpCooldownTimer - dt);
    mem.wallJumpTimer = Math.max(0, mem.wallJumpTimer - dt);
    mem.turnLockTimer = Math.max(0, mem.turnLockTimer - dt);

    const movedDist = Math.hypot(bot.x - mem.lastX, bot.y - mem.lastY);
    if (movedDist < 24 * dt) {
      mem.stuckTimer += dt;
    } else {
      mem.stuckTimer = Math.max(0, mem.stuckTimer - dt * 2.5);
    }
    mem.lastX = bot.x;
    mem.lastY = bot.y;

    const role: 'painter' | 'striker' = bot.slotIndex % 2 === 0 ? 'painter' : 'striker';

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
          Math.hypot(p.x - targetDropX, p.y - targetDropY) < 150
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

    // 2. 重选目标点（适度拉长间隔，防止双目标间频繁折返）
    if (
      mem.retargetTimer <= 0 ||
      mem.stuckTimer > 0.55 ||
      Math.hypot(mem.targetX - bot.x, mem.targetY - bot.y) < 40
    ) {
      const target = this.pickBestTarget(bot, role, map, tileOwners, players, flags, jumpPads, pickups);
      mem.targetX = target.x;
      mem.targetY = target.y;
      mem.retargetTimer = 1.2 + Math.random() * 0.9;
      if (mem.stuckTimer > 0.55) {
        mem.currentMoveDir = mem.currentMoveDir === 1 ? -1 : 1;
        mem.turnLockTimer = 0.42;
        mem.stuckTimer = 0;
        mem.jumpHoldTimer = 0.22;
        mem.jumpCooldownTimer = 0;
      }
    }

    // 3. 目标明显在高处时，优先走最近的冲天弹跳垫
    let navX = mem.targetX;
    let navY = mem.targetY;
    if (navY < bot.y - TILE_SIZE * 2.5) {
      let bestPad: JumpPadState | null = null;
      let bestDist = 360;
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

    // 4. 抗抽搐水平方向决策（方向滞回 + 正上方目标防抖绕行）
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
          if (mem.turnLockTimer <= 0) {
            mem.currentMoveDir = desiredDir;
            mem.turnLockTimer = 0.34; // 每次转向至少稳跑 0.34 秒，彻底根治原地抽搐
          }
        }
      }
      // 撞到地图最外围左右围墙时允许立刻掉头
      if (bot.onWall !== 0 && bot.onWall === mem.currentMoveDir && bot.onGround) {
        const wallCol = Math.floor((bot.x + bot.onWall * (bot.width * 0.5 + 8)) / TILE_SIZE);
        if (wallCol <= 0 || wallCol >= map.cols - 1) {
          mem.currentMoveDir = -bot.onWall as 1 | -1;
          mem.turnLockTimer = 0.4;
        }
      }
      moveX = mem.currentMoveDir;
    }

    // 5. 脉冲式跳跃 / 二段跳 / 蹬墙跳决策
    const wantTriggerJump = () => {
      if (mem!.jumpCooldownTimer <= 0 && mem!.jumpHoldTimer <= 0) {
        mem!.jumpHoldTimer = 0.22;
        mem!.jumpCooldownTimer = 0.36;
      }
    };

    if (bot.onWall !== 0 && !bot.onGround && mem.jumpCooldownTimer <= 0) {
      if (dy < -16 || Math.random() < 0.2) {
        mem.wallJumpDir = -bot.onWall as 1 | -1;
        mem.wallJumpTimer = 0.28;
        mem.turnLockTimer = 0.32;
        wantTriggerJump();
      }
    }

    if (!bot.onGround && bot.jumpsLeft > 0 && bot.vy > -40 && dy < -TILE_SIZE * 1.4 && mem.jumpCooldownTimer <= 0) {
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

    // 5.1 持枪靠近可争夺旗帜时，微步面向旗帜保持射击直至换边
    const aimRange = bot.weapon !== 'none' ? WEAPON_MAP[bot.weapon].aimRange : 240;
    const engageRange = Math.min(260, aimRange * 0.85);
    if (bot.weapon !== 'none' && bot.onGround && mem.wallJumpTimer <= 0) {
      let nearFlag: FlagState | null = null;
      let nearDist = Infinity;
      for (const flag of flags) {
        const shootable = bot.team === 1 ? flag.progress < flag.maxProgress : flag.progress > -flag.maxProgress;
        if (!shootable) continue;
        const fdx = Math.abs(flag.x - bot.x);
        const fdy = Math.abs(flag.y - bot.y);
        if (fdx < engageRange && fdy < 65 && fdx < nearDist) {
          nearDist = fdx;
          nearFlag = flag;
        }
      }
      if (nearFlag) {
        const aimDir: 1 | -1 = nearFlag.x >= bot.x ? 1 : -1;
        moveX = aimDir * 0.25;
        mem.currentMoveDir = aimDir;
      }
    }

    const jump = mem.jumpHoldTimer > 0;
    return { moveX, jump, bomb: useBomb };
  }

  private pickBestTarget(
    bot: PlayerState,
    role: 'painter' | 'striker',
    map: ParsedMap,
    tileOwners: Uint8Array,
    players: PlayerState[],
    flags: FlagState[],
    jumpPads: JumpPadState[],
    pickups: PickupState[]
  ): { x: number; y: number } {
    let bestScore = -Infinity;
    let bestPos = { x: map.cols * TILE_SIZE * 0.5, y: map.rows * TILE_SIZE * 0.5 };
    const aimRange = bot.weapon !== 'none' ? WEAPON_MAP[bot.weapon].aimRange : 240;
    const stanceDist = Math.min(120, Math.max(64, aimRange * 0.45));
    const engageRange = Math.min(260, aimRange * 0.85);

    for (const flag of flags) {
      const shootable = bot.team === 1 ? flag.progress < flag.maxProgress : flag.progress > -flag.maxProgress;
      if (!shootable) continue;
      const side = bot.x <= flag.x ? -1 : 1;
      const stanceX = Math.max(TILE_SIZE * 2, Math.min((map.cols - 2) * TILE_SIZE, flag.x + side * stanceDist));
      const dist = Math.hypot(stanceX - bot.x, flag.y - bot.y);
      const base = flag.size === 'large' ? 700 : 600;
      const score = base - dist * 0.45 + Math.random() * 60;
      if (score > bestScore) {
        bestScore = score;
        bestPos = { x: stanceX, y: flag.y };
      }
    }

    for (const p of pickups) {
      if (!p.active) continue;
      if (p.kind === 'drop' && !bot.hasBomb) {
        const dist = Math.hypot(p.x - bot.x, p.y - bot.y);
        const score = 520 - dist * 0.55 + Math.random() * 50;
        if (score > bestScore) {
          bestScore = score;
          bestPos = { x: p.x, y: p.y };
        }
      }
    }

    for (const other of players) {
      if (!other.alive || other.team === bot.team) continue;
      const dist = Math.hypot(other.x - bot.x, other.y - bot.y);
      const inRangeBonus = dist <= engageRange ? 90 : 0;
      const bonus = (role === 'striker' ? 540 : 440) + inRangeBonus;
      const score = bonus - dist * 0.58 + Math.random() * 45;
      if (score > bestScore) {
        bestScore = score;
        bestPos = { x: other.x, y: other.y };
      }
    }

    for (let i = 0; i < 16; i++) {
      const idx = map.paintableIndices[Math.floor(Math.random() * map.paintableIndices.length)];
      if (map.flagControlled[idx] === 1 || tileOwners[idx] === bot.team) continue;
      const col = idx % map.cols;
      const row = Math.floor(idx / map.cols);
      if (row <= 1 || map.solid[(row - 1) * map.cols + col] === 1) continue;
      const tx = (col + 0.5) * TILE_SIZE;
      const ty = (row - 0.5) * TILE_SIZE;
      const dist = Math.hypot(tx - bot.x, ty - bot.y);
      const isEnemyTile = tileOwners[idx] !== 0;
      const score = (isEnemyTile ? 390 : 350) - dist * 0.45 + Math.random() * 75;
      if (score > bestScore) {
        bestScore = score;
        bestPos = { x: tx, y: ty };
      }
    }

    if (bestScore < 50 && jumpPads.length > 0) {
      const pad = jumpPads[Math.floor(Math.random() * jumpPads.length)];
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
