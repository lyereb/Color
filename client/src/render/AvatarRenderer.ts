import { SKIN_MAP, SKINS } from '@shared/skins';
import type { SkinId, TeamId, WeaponType } from '@shared/types';
import { TEAM_COLORS } from './ThemeConfig';

export interface AvatarDrawOptions {
  skin: SkinId;
  team: TeamId;
  facing: 1 | -1;
  runCycle: number;
  idleTime?: number;
  vx?: number;
  vy?: number;
  onGround: boolean;
  onWall: -1 | 0 | 1;
  flipAngle?: number; // 二段跳 360° 空中前空翻角度
  squashX?: number;
  squashY?: number;
  weapon?: WeaponType;
  shootKick?: number;
  hasBomb?: boolean;
  hurt?: boolean;
  celebrating?: boolean;
  scale?: number;
  alpha?: number; // 用于高速残影绘制
}

// 4帧循环精灵表缓存 (640x160: F0=左迈右蹬, F1=中立着地, F2=右迈左蹬, F3=跳跃收脚)
const sheetCache = new Map<string, HTMLImageElement>();
const fallbackCache = new Map<string, HTMLImageElement>();

function getSheet(skin: SkinId, team: TeamId): HTMLImageElement | null {
  const key = `${skin}_${team}`;
  let img = sheetCache.get(key);
  if (!img) {
    img = new Image();
    img.src = `./sprites/sheets/${key}.png`;
    sheetCache.set(key, img);
  }
  return img.complete && img.naturalWidth >= 640 ? img : null;
}

function getFallbackSprite(skin: SkinId, team: TeamId): HTMLImageElement | null {
  const key = `${skin}_${team}`;
  let img = fallbackCache.get(key);
  if (!img) {
    img = new Image();
    img.src = `./sprites/chars/${key}.png`;
    fallbackCache.set(key, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}

export function preloadCharacterSprites() {
  for (const s of SKINS) {
    getSheet(s.id, 1);
    getSheet(s.id, 2);
    getFallbackSprite(s.id, 1);
    getFallbackSprite(s.id, 2);
  }
}

/**
 * 使用逐角色精准标定的无损 4 帧循环精灵表渲染 Q 版潮玩角色：
 * - 严格只动可移动的腿部/脚掌/触手/蜗牛腹足，100% 完整保留身体、颜料罐、手臂、长袍与头部轮廓
 * - 奔跑循环：F0(左迈) -> F1(落步) -> F2(右迈) -> F1(落步)
 * - 跳跃/下落：F3(腾空收脚) + 迎风倾角 + 二段跳 360° 前空翻
 * - 待机：F1(中立原图) + 柔和呼吸律动
 */
export function drawCartoonAvatar(ctx: CanvasRenderingContext2D, opts: AvatarDrawOptions) {
  const skinDef = SKIN_MAP[opts.skin] ?? SKIN_MAP.duck;
  const team = TEAM_COLORS[opts.team];
  const scale = opts.scale ?? 1;
  const vx = opts.vx ?? 0;
  const vy = opts.vy ?? 0;
  const idleT = opts.idleTime ?? opts.runCycle * 0.4;
  const speedRatio = Math.min(1, Math.abs(vx) / 163.8);
  const isRunning = opts.onGround && (speedRatio > 0.12 || (opts.vx === undefined && opts.runCycle > 0));
  const isAirborne = !opts.onGround && !opts.celebrating;

  // 严格钳制微小自然弹性，绝不压扁或拉长角色
  const clampedSx = Math.max(0.95, Math.min(1.05, opts.squashX ?? 1));
  const clampedSy = Math.max(0.95, Math.min(1.05, opts.squashY ?? 1));

  // 选择精确精灵帧索引 (0..3) 与柔和动态姿态
  let frameIdx = 1; // 默认中立无损原图
  let bobY = 0;
  let bodyTilt = 0;

  if (opts.celebrating) {
    const celebBeat = Math.floor(opts.runCycle * 1.4) & 1;
    frameIdx = celebBeat === 0 ? 1 : 3;
    bobY = -Math.abs(Math.sin(opts.runCycle * 1.6)) * 6;
    bodyTilt = Math.sin(opts.runCycle * 2.4) * 0.1;
  } else if (isRunning) {
    // 经典 4 拍走路循环：左脚迈 -> 着地 -> 右脚迈 -> 着地
    const walkSequence = [0, 1, 2, 1];
    const step = Math.floor((opts.runCycle * 1.45) / (Math.PI * 0.5)) & 3;
    frameIdx = walkSequence[step];
    bodyTilt = opts.facing * (0.075 * speedRatio);
  } else if (isAirborne) {
    frameIdx = 3; // 腾空收脚帧
    if (opts.onWall !== 0) {
      bodyTilt = -opts.onWall * 0.13;
    } else if (vy < -100.8) {
      bodyTilt = -opts.facing * Math.min(0.14, Math.abs(vy) / 5040);
    } else if (vy > 151.2) {
      bodyTilt = opts.facing * Math.min(0.13, vy / 5544);
    }
  } else {
    // 待机柔和循环呼吸
    frameIdx = 1;
    bobY = Math.sin(idleT * 3.4) * 1.0;
    bodyTilt = Math.sin(idleT * 1.7) * 0.02;
  }

  ctx.save();
  if (opts.alpha !== undefined) {
    ctx.globalAlpha = opts.alpha;
  }
  ctx.translate(0, bobY * scale);

  // 携带爆浆炸弹时的醒目金色脉冲光圈
  if (opts.hasBomb && opts.alpha === undefined) {
    const pulse = 1 + Math.sin(idleT * 7) * 0.1;
    ctx.save();
    ctx.strokeStyle = '#FACC15';
    ctx.lineWidth = 2.6 * scale;
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.arc(0, 0, 19.5 * scale * pulse, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  const baseFacing = opts.team === 1 ? skinDef.baseFacingTeam1 : skinDef.baseFacingTeam2;
  const flipX = opts.facing * baseFacing;
  const sheet = getSheet(skinDef.id, opts.team);

  ctx.save();
  ctx.rotate((opts.flipAngle ?? 0) + bodyTilt);
  ctx.scale(flipX * clampedSx * scale, clampedSy * scale);

  const drawSize = 36;
  const half = drawSize / 2;

  if (sheet) {
    const frameW = sheet.naturalWidth / 4;
    const frameH = sheet.naturalHeight;
    ctx.drawImage(sheet, frameIdx * frameW, 0, frameW, frameH, -half, -half - 2, drawSize, drawSize);

    if (opts.hurt) {
      ctx.globalCompositeOperation = 'source-atop';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.58)';
      ctx.fillRect(-half - 4, -half - 4, drawSize + 8, drawSize + 8);
    }
  } else {
    const fb = getFallbackSprite(skinDef.id, opts.team);
    if (fb) {
      ctx.drawImage(fb, -half, -half - 2, drawSize, drawSize);
    } else {
      ctx.fillStyle = team.main;
      ctx.strokeStyle = '#1E293B';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(0, 0, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }
  ctx.restore();

  // 手持颜料武器与枪口星形闪光（残影模式下不绘制武器）
  if (opts.weapon && opts.weapon !== 'none' && opts.alpha === undefined) {
    const kick = (opts.shootKick ?? 0) * 12.6;
    ctx.save();
    ctx.scale(opts.facing * scale, scale);
    drawWeapon(ctx, 7 - kick, 4, opts.weapon, team.main, team.light, '#1E293B', (opts.shootKick ?? 0) > 0.0952380952380952);
    ctx.restore();
  }

  ctx.restore();
}

function drawWeapon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  weapon: WeaponType,
  teamMain: string,
  teamLight: string,
  outline: string,
  showMuzzleFlash: boolean
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = outline;
  ctx.lineWidth = 2.2;
  ctx.lineJoin = 'round';

  let muzzleX = 16;
  if (weapon === 'blaster') {
    ctx.fillStyle = '#FFFFFF';
    roundRect(ctx, -2, -3.5, 16, 6.2, 2.5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = teamMain;
    roundRect(ctx, 1, -6.2, 7.5, 3.5, 1.5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = teamLight;
    roundRect(ctx, 13, -4.2, 3.5, 7.5, 1.5);
    ctx.fill();
    ctx.stroke();
    muzzleX = 18;
  } else if (weapon === 'spray') {
    ctx.fillStyle = '#F1F5F9';
    roundRect(ctx, -2, -4.5, 13, 8.5, 3);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = teamMain;
    ctx.beginPath();
    ctx.moveTo(10, -4);
    ctx.lineTo(17, -7);
    ctx.lineTo(17, 6.5);
    ctx.lineTo(10, 3.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    muzzleX = 19;
  } else if (weapon === 'cannon') {
    ctx.fillStyle = '#334155';
    roundRect(ctx, -3, -5.5, 17, 10, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = teamMain;
    roundRect(ctx, 11, -6.5, 6, 12, 2.5);
    ctx.fill();
    ctx.stroke();
    muzzleX = 19;
  } else if (weapon === 'ricochet') {
    ctx.fillStyle = '#E2E8F0';
    roundRect(ctx, -2, -4, 15, 7.5, 3);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = teamMain;
    roundRect(ctx, 5, -5.8, 3.5, 11, 1.5);
    ctx.fill();
    ctx.stroke();
    roundRect(ctx, 10.5, -5.8, 3.5, 11, 1.5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#10B981';
    ctx.beginPath();
    ctx.arc(16, -0.3, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    muzzleX = 19;
  } else if (weapon === 'laser') {
    ctx.fillStyle = '#1E293B';
    roundRect(ctx, -3, -3.5, 18, 6.5, 2.5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = teamLight;
    roundRect(ctx, 2, -2, 10, 3.2, 1.5);
    ctx.fill();
    ctx.fillStyle = '#EC4899';
    ctx.beginPath();
    ctx.moveTo(14, -4.5);
    ctx.lineTo(20, -0.2);
    ctx.lineTo(14, 4);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    muzzleX = 20;
  } else if (weapon === 'roller') {
    ctx.fillStyle = '#475569';
    roundRect(ctx, -2, -2.5, 13, 5, 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = teamMain;
    roundRect(ctx, 10, -7, 7, 13.5, 3);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = teamLight;
    ctx.fillRect(12, -4.5, 3, 8.5);
    muzzleX = 18;
  }

  if (showMuzzleFlash) {
    ctx.fillStyle = '#FEF08A';
    ctx.strokeStyle = teamMain;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const r = i % 2 === 0 ? 7.5 : 3.2;
      const px = muzzleX + Math.cos(a) * r;
      const py = -0.5 + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  ctx.restore();
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}
