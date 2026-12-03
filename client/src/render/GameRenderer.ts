import { getMapById, parseMap, TILE_SIZE, type ParsedMap } from '@shared/maps';
import type {
  BombState,
  FlagState,
  JumpPadState,
  PickupState,
  PlayerState,
  TeamId,
  TileOwner,
  WorldEvent,
  WorldSnapshot,
} from '@shared/types';
import { drawCartoonAvatar } from './AvatarRenderer';
import { TEAM_COLORS, THEMES } from './ThemeConfig';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  life: number;
  maxLife: number;
  gravity: number;
}

interface Shockwave {
  x: number;
  y: number;
  maxRadius: number;
  color: string;
  life: number;
  maxLife: number;
  lineWidth: number;
}

interface BlastZone {
  x: number;
  y: number;
  radius: number;
  team: TeamId;
  life: number;
  maxLife: number;
}

interface FloatingBadge {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
  skull?: boolean;
}

interface DustPuff {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  life: number;
  maxLife: number;
}

interface Afterimage {
  x: number;
  y: number;
  skin: PlayerState['skin'];
  team: TeamId;
  facing: 1 | -1;
  flipAngle: number;
  life: number;
  maxLife: number;
}

interface PlayerAnimState {
  prevOnGround: boolean;
  prevJumpsLeft: number;
  prevVy: number;
  flipAngle: number;
  dustTimer: number;
  afterimageTimer: number;
  wallSparkTimer: number;
}

export class GameRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private width = 390;
  private height = 844;
  private dpr = 1;

  private map: ParsedMap = parseMap(getMapById('skatepark'));
  private tileOwners: Uint8Array = new Uint8Array(this.map.cols * this.map.rows);
  private tilePopTimer: Float32Array = new Float32Array(this.map.cols * this.map.rows);

  // 摄像机状态
  private camX = 576;
  private camY = 352;
  private camZoom = 1;
  private shakeTime = 0;
  private shakeAmp = 0;

  // 粒子与特效
  private particles: Particle[] = [];
  private dustPuffs: DustPuff[] = [];
  private afterimages: Afterimage[] = [];
  private playerAnims = new Map<string, PlayerAnimState>();
  private shockwaves: Shockwave[] = [];
  private blastZones: BlastZone[] = [];
  private laserBeams: { x1: number; y1: number; x2: number; y2: number; team: TeamId; life: number; maxLife: number }[] = [];
  private badges: FloatingBadge[] = [];
  private bombHitFlash = 0;
  private bombHitTeam: TeamId = 2;

  // 终局全景结算扫描计数进度 (0 -> 1)
  private settleProgress = 0;
  private time = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('无法初始化 Canvas 2D 上下文');
    this.ctx = context;
    this.resize();
  }

  public resize() {
    this.syncCanvasSize();
  }

  /**
   * 强保真等比同步：每帧零开销检查 Canvas 实际 CSS 尺寸与物理缓冲分辨率，
   * 彻底根治 iOS Safari / 微信浏览器地址栏伸缩或首帧未稳定导致的画面纵向拉伸
   */
  private syncCanvasSize() {
    const rect = this.canvas.getBoundingClientRect();
    const cw = Math.round(rect.width);
    const ch = Math.round(rect.height);
    if (cw <= 0 || ch <= 0) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetW = Math.round(cw * dpr);
    const targetH = Math.round(ch * dpr);

    if (
      this.canvas.width !== targetW ||
      this.canvas.height !== targetH ||
      this.width !== cw ||
      this.height !== ch ||
      this.dpr !== dpr
    ) {
      this.width = cw;
      this.height = ch;
      this.dpr = dpr;
      this.canvas.width = targetW;
      this.canvas.height = targetH;
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  public loadMap(mapId: string) {
    this.map = parseMap(getMapById(mapId));
    this.tileOwners = new Uint8Array(this.map.cols * this.map.rows);
    this.tilePopTimer = new Float32Array(this.map.cols * this.map.rows);
    this.particles = [];
    this.dustPuffs = [];
    this.afterimages = [];
    this.playerAnims.clear();
    this.shockwaves = [];
    this.blastZones = [];
    this.laserBeams = [];
    this.badges = [];
    this.bombHitFlash = 0;
    this.settleProgress = 0;
    this.camX = (this.map.cols * TILE_SIZE) / 2;
    this.camY = (this.map.rows * TILE_SIZE) / 2;
  }

  public applySnapshot(snap: WorldSnapshot, onEvent?: (ev: WorldEvent) => void, localPlayerId?: string) {
    if (snap.mapId !== this.map.id) {
      this.loadMap(snap.mapId);
    }

    if (snap.tileOwners) {
      for (let i = 0; i < snap.tileOwners.length; i++) {
        this.tileOwners[i] = snap.tileOwners[i];
      }
    }
    if (snap.tileDiffs) {
      for (const [idx, owner] of snap.tileDiffs) {
        this.tileOwners[idx] = owner;
        this.tilePopTimer[idx] = 0.24;
      }
    }

    for (const ev of snap.events) {
      this.handleVisualEvent(ev, localPlayerId);
      onEvent?.(ev);
    }
  }

  private handleVisualEvent(ev: WorldEvent, localPlayerId?: string) {
    switch (ev.type) {
      case 'paint': {
        const px = (ev.col + 0.5) * TILE_SIZE;
        const py = (ev.row + 0.5) * TILE_SIZE;
        const color = TEAM_COLORS[ev.team].main;
        const count = ev.big ? 4 : 2;
        this.spawnSplash(px, py, color, count, ev.big ? 140 : 85);
        break;
      }
      case 'jump': {
        const color = ev.wall ? TEAM_COLORS[ev.team].light : '#FFFFFF';
        this.spawnSplash(ev.x, ev.y, color, ev.wall ? 8 : 5, ev.wall ? 135 : 95);
        if (ev.wall) {
          this.shockwaves.push({
            x: ev.x,
            y: ev.y,
            maxRadius: 28,
            color: TEAM_COLORS[ev.team].light,
            life: 0.2,
            maxLife: 0.2,
            lineWidth: 4,
          });
        }
        break;
      }
      case 'bounce': {
        this.spawnSplash(ev.x, ev.y, TEAM_COLORS[ev.team].light, 16, 230);
        this.shockwaves.push({
          x: ev.x,
          y: ev.y,
          maxRadius: 62,
          color: TEAM_COLORS[ev.team].light,
          life: 0.3,
          maxLife: 0.3,
          lineWidth: 6,
        });
        break;
      }
      case 'pickup': {
        this.spawnSplash(ev.x, ev.y, ev.kind === 'drop' ? '#FEF08A' : TEAM_COLORS[ev.team].light, 12, 160);
        this.badges.push({
          x: ev.x,
          y: ev.y - 12,
          vy: -42,
          text: ev.kind === 'drop' ? '炸弹就绪!' : '武器武装!',
          color: ev.kind === 'drop' ? '#FACC15' : TEAM_COLORS[ev.team].light,
          life: 0.9,
          maxLife: 0.9,
        });
        break;
      }
      case 'flag_hit': {
        this.spawnSplash(ev.x, ev.y, TEAM_COLORS[ev.team].light, 5, 115);
        break;
      }
      case 'laser_beam': {
        this.laserBeams.push({
          x1: ev.x1,
          y1: ev.y1,
          x2: ev.x2,
          y2: ev.y2,
          team: ev.team,
          life: 0.24,
          maxLife: 0.24,
        });
        this.spawnSplash(ev.x2, ev.y2, TEAM_COLORS[ev.team].light, 10, 180);
        break;
      }
      case 'roller_pop': {
        const c = TEAM_COLORS[ev.team].main;
        this.spawnSplash(ev.x, ev.y, c, 14, 190);
        this.shockwaves.push({
          x: ev.x,
          y: ev.y,
          maxRadius: 48,
          color: c,
          life: 0.25,
          maxLife: 0.25,
          lineWidth: 6,
        });
        break;
      }
      case 'flag': {
        const c = TEAM_COLORS[ev.team].main;
        this.spawnSplash(ev.x, ev.y, c, 24, 240);
        this.shockwaves.push({
          x: ev.x,
          y: ev.y,
          maxRadius: 110,
          color: c,
          life: 0.45,
          maxLife: 0.45,
          lineWidth: 8,
        });
        this.badges.push({
          x: ev.x,
          y: ev.y - 24,
          vy: -48,
          text: `夺旗 +${ev.count}格!`,
          color: TEAM_COLORS[ev.team].light,
          life: 1.1,
          maxLife: 1.1,
        });
        this.triggerShake(0.14, 5);
        break;
      }
      case 'bomb_throw': {
        this.spawnSplash(ev.x, ev.y, TEAM_COLORS[ev.team].light, 6, 90);
        break;
      }
      case 'bomb_bounce': {
        this.spawnSplash(ev.x, ev.y, '#FFFFFF', 4, 70);
        break;
      }
      case 'bomb': {
        const c = TEAM_COLORS[ev.team].main;
        this.spawnSplash(ev.x, ev.y, c, 52, 390);
        this.spawnSplash(ev.x, ev.y, '#FEF08A', 22, 300);
        // 明确展示爆炸有效范围圆盘（持续 0.6s 清晰可见）
        this.blastZones.push({
          x: ev.x,
          y: ev.y,
          radius: ev.radius,
          team: ev.team,
          life: 0.62,
          maxLife: 0.62,
        });
        this.shockwaves.push({
          x: ev.x,
          y: ev.y,
          maxRadius: ev.radius + 14,
          color: c,
          life: 0.48,
          maxLife: 0.48,
          lineWidth: 16,
        });
        this.shockwaves.push({
          x: ev.x,
          y: ev.y,
          maxRadius: ev.radius * 0.78,
          color: '#FFFFFF',
          life: 0.32,
          maxLife: 0.32,
          lineWidth: 8,
        });
        this.badges.push({
          x: ev.x,
          y: ev.y - 26,
          vy: -55,
          text: ev.kills >= 2 ? `BOOM! 双杀 +${ev.kills}!` : ev.kills === 1 ? 'BOOM! 炸弹命中!' : 'BOOM!',
          color: '#FACC15',
          life: 1.35,
          maxLife: 1.35,
        });
        // 若本机玩家被该炸弹命中，触发强烈重震屏与全屏被炸闪光提醒
        if (localPlayerId && ev.victimIds.includes(localPlayerId)) {
          this.bombHitFlash = 0.55;
          this.bombHitTeam = ev.team;
          this.triggerShake(0.45, 16);
        } else {
          this.triggerShake(0.32, 11);
        }
        break;
      }
      case 'hit': {
        this.spawnSplash(ev.x, ev.y, TEAM_COLORS[ev.team].main, 6, 130);
        break;
      }
      case 'kill': {
        this.spawnSplash(ev.x, ev.y, TEAM_COLORS[ev.killerTeam].main, 26, 260);
        this.badges.push({
          x: ev.x,
          y: ev.y - 16,
          vy: -42,
          text: 'KO!',
          color: TEAM_COLORS[ev.killerTeam].light,
          life: 1.15,
          maxLife: 1.15,
          skull: true,
        });
        this.triggerShake(0.16, 6);
        break;
      }
      case 'match_end': {
        this.settleProgress = 0;
        this.triggerShake(0.25, 7);
        break;
      }
      default:
        break;
    }
  }

  private triggerShake(duration: number, amp: number) {
    this.shakeTime = Math.max(this.shakeTime, duration);
    this.shakeAmp = Math.max(this.shakeAmp, amp);
  }

  private spawnSplash(x: number, y: number, color: string, count: number, speed: number) {
    for (let i = 0; i < count; i++) {
      if (this.particles.length > 260) this.particles.shift();
      const angle = Math.random() * Math.PI * 2;
      const spd = speed * (0.35 + Math.random() * 0.75);
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * spd,
        vy: Math.sin(angle) * spd - 45,
        radius: 2.5 + Math.random() * 4.5,
        color,
        life: 0.35 + Math.random() * 0.35,
        maxLife: 0.7,
        gravity: 480,
      });
    }
  }

  /**
   * 菜单待机时渲染动态主题背景（让首页也非常有活力）
   */
  public renderMenuBackdrop(themeId: 'skatepark' | 'candy' | 'neon', dt: number) {
    this.syncCanvasSize();
    this.time += dt;
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const theme = THEMES[themeId];
    this.drawSkyAndDecor(ctx, theme, 0, 0);

    // 漂浮装饰彩色方块
    ctx.save();
    for (let i = 0; i < 14; i++) {
      const x = ((i * 89 + this.time * (14 + (i % 4) * 6)) % (this.width + 60)) - 30;
      const y = ((i * 127 + Math.sin(this.time * 1.4 + i) * 24) % (this.height + 60)) - 30;
      const size = 18 + (i % 3) * 8;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(this.time * 0.4 + i);
      ctx.globalAlpha = theme.isDark ? 0.25 : 0.2;
      ctx.fillStyle = i % 2 === 0 ? TEAM_COLORS[1].main : TEAM_COLORS[2].main;
      roundRect(ctx, -size / 2, -size / 2, size, size, 5);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  public renderWorld(snap: WorldSnapshot, focusPlayerId: string, dt: number) {
    this.syncCanvasSize();
    this.time += dt;
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const theme = THEMES[snap.theme];

    // 更新砖块果冻弹动计时
    for (let i = 0; i < this.tilePopTimer.length; i++) {
      if (this.tilePopTimer[i] > 0) {
        this.tilePopTimer[i] = Math.max(0, this.tilePopTimer[i] - dt);
      }
    }

    // 更新粒子、烟尘、残影、冲击波与角色局部动态状态
    this.updatePlayerAnims(snap.players, dt);
    this.updateFx(dt);

    const worldW = this.map.cols * TILE_SIZE;
    const worldH = this.map.rows * TILE_SIZE;

    // 摄像机目标计算（适配手机横屏宽视野）
    const focus = snap.players.find((p) => p.id === focusPlayerId) ?? snap.players[0];
    const playZoom = Math.max(0.68, Math.min(1.05, this.height / 470));
    const overviewZoom = Math.min((this.width - 36) / worldW, (this.height - 56) / worldH);

    let targetX = focus ? focus.x : worldW / 2;
    let targetY = focus ? focus.y : worldH / 2;
    let targetZoom = playZoom;

    if (snap.phase === 'intro') {
      // 开场先聚焦中央小队亮相，再平滑过渡到玩家位置
      const t = Math.max(0, Math.min(1, 1 - snap.introTimer / 1.9));
      const ease = t * t * (3 - 2 * t);
      const centerX = worldW * 0.5;
      const centerY = worldH * 0.52;
      targetX = centerX + (targetX - centerX) * ease;
      targetY = centerY + (targetY - centerY) * ease;
      targetZoom = playZoom * (1.28 - 0.28 * ease);
    } else if (snap.phase === 'settling' || snap.phase === 'finished') {
      // 终局拉远全景展示整张竞技场染色成果！
      targetX = worldW * 0.5;
      targetY = worldH * 0.5;
      targetZoom = overviewZoom;
      this.settleProgress = Math.min(1, this.settleProgress + dt / 2.2);
    } else {
      // 正常跟随时加入轻微朝向前瞻，并且高速紧跟（消除移动拖拽延迟）
      if (focus && focus.alive) {
        targetX += focus.facing * 42;
      }
      const halfViewW = this.width / (2 * playZoom);
      const halfViewH = this.height / (2 * playZoom);
      if (worldW > halfViewW * 2) {
        targetX = Math.max(halfViewW - 12, Math.min(worldW - halfViewW + 12, targetX));
      } else {
        targetX = worldW / 2;
      }
      if (worldH > halfViewH * 2) {
        targetY = Math.max(halfViewH - 24, Math.min(worldH - halfViewH + 24, targetY));
      } else {
        targetY = worldH / 2;
      }
    }

    const camLerp = snap.phase === 'playing' ? Math.min(1, dt * 16) : Math.min(1, dt * 7);
    this.camX += (targetX - this.camX) * camLerp;
    this.camY += (targetY - this.camY) * camLerp;
    this.camZoom += (targetZoom - this.camZoom) * Math.min(1, dt * 7);

    // 震屏偏移
    let shakeX = 0;
    let shakeY = 0;
    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - dt);
      shakeX = (Math.random() - 0.5) * 2 * this.shakeAmp;
      shakeY = (Math.random() - 0.5) * 2 * this.shakeAmp;
      this.shakeAmp *= 0.92;
    }

    // 1. 绘制主题视差背景
    this.drawSkyAndDecor(ctx, theme, this.camX, this.camY);

    // 2. 进入世界摄像机变换
    ctx.save();
    ctx.translate(this.width / 2 + shakeX, this.height / 2 + shakeY);
    ctx.scale(this.camZoom, this.camZoom);
    ctx.translate(-this.camX, -this.camY);

    // 3. 绘制所有砖块（含涂色漆面与果冻弹动）
    this.drawTiles(ctx, theme, snap.phase === 'settling' || snap.phase === 'finished');

    // 4. 绘制弹跳垫
    for (const pad of snap.jumpPads) {
      this.drawJumpPad(ctx, pad);
    }

    // 5. 绘制夺旗点
    for (const flag of snap.flags) {
      this.drawFlag(ctx, flag);
    }

    // 6. 绘制可拾取水滴 & 武器
    for (const pk of snap.pickups) {
      if (pk.active) this.drawPickup(ctx, pk);
    }

    // 7. 绘制爆炸有效范围圆盘（铺在实体下层，清晰直观标明有效杀伤与涂色半径）
    this.drawBlastZones(ctx);

    // 7.5 绘制投掷飞行与着地倒计时中的实体炸弹（含预警范围圈）
    for (const bomb of snap.bombs) {
      this.drawBomb(ctx, bomb);
    }

    // 7.9 绘制高压颜料射线光束
    for (const beam of this.laserBeams) {
      const ratio = beam.life / beam.maxLife;
      const pal = TEAM_COLORS[beam.team];
      ctx.save();
      ctx.lineCap = 'round';
      ctx.globalAlpha = ratio * 0.55;
      ctx.strokeStyle = pal.main;
      ctx.lineWidth = 11 * ratio;
      ctx.beginPath();
      ctx.moveTo(beam.x1, beam.y1);
      ctx.lineTo(beam.x2, beam.y2);
      ctx.stroke();

      ctx.globalAlpha = Math.min(1, ratio * 1.4);
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 3.5 * ratio;
      ctx.beginPath();
      ctx.moveTo(beam.x1, beam.y1);
      ctx.lineTo(beam.x2, beam.y2);
      ctx.stroke();
      ctx.restore();
    }

    // 8. 绘制颜料子弹（按 6 种武器区分造型）
    for (const proj of snap.projectiles) {
      const pal = TEAM_COLORS[proj.team];
      ctx.save();
      if (proj.weapon === 'ricochet') {
        ctx.fillStyle = pal.main;
        ctx.strokeStyle = '#FEF08A';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(proj.x, proj.y, proj.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(proj.x, proj.y, proj.radius * 0.42, 0, Math.PI * 2);
        ctx.fill();
      } else if (proj.weapon === 'roller') {
        ctx.translate(proj.x, proj.y);
        ctx.rotate(this.time * 14 * (proj.vx >= 0 ? 1 : -1));
        ctx.fillStyle = pal.main;
        ctx.strokeStyle = '#1E293B';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(0, 0, proj.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(-proj.radius * 0.65, -1.8, proj.radius * 1.3, 3.6);
        ctx.fillStyle = pal.light;
        ctx.beginPath();
        ctx.arc(0, 0, 2.5, 0, Math.PI * 2);
        ctx.fill();
      } else if (proj.weapon === 'cannon') {
        ctx.fillStyle = pal.main;
        ctx.strokeStyle = '#1E293B';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(proj.x, proj.y, proj.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = pal.light;
        ctx.beginPath();
        ctx.arc(proj.x - 2.5, proj.y - 2.5, proj.radius * 0.42, 0, Math.PI * 2);
        ctx.fill();
      } else if (proj.weapon === 'spray') {
        ctx.fillStyle = pal.light;
        ctx.strokeStyle = pal.main;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(proj.x, proj.y, proj.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.fillStyle = pal.main;
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(proj.x, proj.y, proj.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = pal.light;
        ctx.beginPath();
        ctx.arc(proj.x - proj.vx * 0.015, proj.y - proj.vy * 0.015, proj.radius * 0.55, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // 8.5 绘制高速冲刺/二段跳/弹跳板残影拖尾 & 卡通烟尘云团
    this.drawAfterimages(ctx);
    this.drawDustPuffs(ctx);

    // 9. 绘制 4 名 Q 版卡通小人（结算扫描阶段隐藏角色，聚焦整图色彩！）
    if (snap.phase !== 'settling' && snap.phase !== 'finished') {
      for (const p of snap.players) {
        this.drawPlayer(ctx, p, p.id === focusPlayerId);
      }
    }

    // 9. 绘制冲击波、粒子与飘字
    this.drawFx(ctx);

    ctx.restore();

    // 9.5 左上角半透明战术小地图（展示夺旗占领情况与实时涂色百分比）
    if (snap.phase === 'intro' || snap.phase === 'playing') {
      this.drawMinimap(ctx, snap, focusPlayerId);
    }

    // 10. 被炸弹命中时的全屏冲击闪光提醒
    if (this.bombHitFlash > 0) {
      const a = Math.min(1, this.bombHitFlash / 0.55);
      const pal = TEAM_COLORS[this.bombHitTeam];
      ctx.save();
      const grad = ctx.createRadialGradient(
        this.width / 2,
        this.height / 2,
        this.width * 0.22,
        this.width / 2,
        this.height / 2,
        this.height * 0.65
      );
      grad.addColorStop(0, 'rgba(255,255,255,0)');
      grad.addColorStop(1, pal.main);
      ctx.globalAlpha = a * 0.65;
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, this.width, this.height);
      ctx.restore();
    }

    // 11. 终局全景扫描百分比叠加层（直接在全图居中跳动超大百分比，还原视频仪式感）
    if (snap.phase === 'settling') {
      this.drawSettlingOverlay(ctx, snap);
    }
  }

  private drawMinimap(ctx: CanvasRenderingContext2D, snap: WorldSnapshot, focusPlayerId: string) {
    const cell = this.width >= 740 ? 2.8 : 2.3;
    const cols = this.map.cols;
    const rows = this.map.rows;
    const mapW = cols * cell;
    const mapH = rows * cell;
    const pad = 6;
    const footerH = 22;
    const panelW = mapW + pad * 2;
    const panelH = mapH + pad * 2 + footerH;
    const boxX = 12;
    const boxY = 8;
    const mapX = boxX + pad;
    const mapY = boxY + pad;

    ctx.save();
    ctx.globalAlpha = 0.84;

    // 半透明圆角底框
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    roundRect(ctx, boxX, boxY, panelW, panelH, 11);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // 内部战区底色
    ctx.fillStyle = 'rgba(15, 23, 42, 0.42)';
    roundRect(ctx, mapX - 1, mapY - 1, mapW + 2, mapH + 2, 4);
    ctx.fill();

    // 实时绘制已涂色砖块与夺旗锁定平台
    const tileDrawSize = Math.ceil(cell);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        if (!this.map.solid[idx]) continue;
        const owner = this.tileOwners[idx] as TileOwner;
        if (owner === 1) {
          ctx.fillStyle = TEAM_COLORS[1].main;
        } else if (owner === 2) {
          ctx.fillStyle = TEAM_COLORS[2].main;
        } else {
          ctx.fillStyle = this.map.flagControlled[idx]
            ? 'rgba(250, 204, 21, 0.48)'
            : 'rgba(226, 232, 240, 0.38)';
        }
        ctx.fillRect(mapX + c * cell, mapY + r * cell, tileDrawSize, tileDrawSize);
      }
    }

    // 摄像机当前视野范围框
    const worldW = cols * TILE_SIZE;
    const worldH = rows * TILE_SIZE;
    const viewHalfW = this.width / (2 * this.camZoom);
    const viewHalfH = this.height / (2 * this.camZoom);
    const vx1 = Math.max(0, this.camX - viewHalfW);
    const vy1 = Math.max(0, this.camY - viewHalfH);
    const vx2 = Math.min(worldW, this.camX + viewHalfW);
    const vy2 = Math.min(worldH, this.camY + viewHalfH);
    if (vx2 > vx1 && vy2 > vy1) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.38)';
      ctx.lineWidth = 1;
      ctx.strokeRect(
        mapX + (vx1 / TILE_SIZE) * cell,
        mapY + (vy1 / TILE_SIZE) * cell,
        ((vx2 - vx1) / TILE_SIZE) * cell,
        ((vy2 - vy1) / TILE_SIZE) * cell
      );
    }

    // 5座夺旗点实时占领与争夺脉冲状态
    for (const flag of snap.flags) {
      const fx = mapX + (flag.x / TILE_SIZE) * cell;
      const fy = mapY + (flag.row + 0.5) * cell;
      const rad = flag.size === 'large' ? 4.8 : 3.4;

      // 正在拉锯争夺中的旗帜外圈闪烁提示
      if (flag.progress !== 0 && Math.abs(flag.progress) < flag.maxProgress) {
        const leanTeam: TeamId = flag.progress > 0 ? 1 : 2;
        const pulse = 0.5 + 0.5 * Math.sin(this.time * 10);
        ctx.save();
        ctx.globalAlpha = 0.55 + pulse * 0.45;
        ctx.strokeStyle = TEAM_COLORS[leanTeam].light;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(fx, fy, rad + 1.8 + pulse * 1.2, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      ctx.fillStyle = flag.owner === 0 ? '#E2E8F0' : TEAM_COLORS[flag.owner].main;
      ctx.strokeStyle = flag.size === 'large' ? '#FACC15' : '#0F172A';
      ctx.lineWidth = flag.size === 'large' ? 1.6 : 1.2;
      ctx.beginPath();
      ctx.arc(fx, fy, rad, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // 存活玩家实时位置（本机玩家带金色高亮圈）
    for (const p of snap.players) {
      if (!p.alive) continue;
      const px = mapX + (p.x / TILE_SIZE) * cell;
      const py = mapY + (p.y / TILE_SIZE) * cell;
      const isFocus = p.id === focusPlayerId;
      ctx.fillStyle = TEAM_COLORS[p.team].light;
      ctx.beginPath();
      ctx.arc(px, py, isFocus ? 2.8 : 2.0, 0, Math.PI * 2);
      ctx.fill();
      if (isFocus) {
        ctx.strokeStyle = '#FACC15';
        ctx.lineWidth = 1.3;
        ctx.stroke();
      }
    }

    // 底部实时涂色百分比与双色进度条
    const total = snap.blueTiles + snap.orangeTiles;
    const bluePct = total === 0 ? 0 : Math.round((snap.blueTiles / total) * 100);
    const redPct = total === 0 ? 0 : 100 - bluePct;
    const textY = mapY + mapH + 11;

    ctx.font = '900 10px system-ui, -apple-system, sans-serif';
    ctx.textBaseline = 'middle';

    ctx.textAlign = 'left';
    ctx.fillStyle = TEAM_COLORS[1].light;
    ctx.fillText(`蓝 ${bluePct}%`, mapX, textY);

    ctx.textAlign = 'right';
    ctx.fillStyle = TEAM_COLORS[2].light;
    ctx.fillText(`红 ${redPct}%`, mapX + mapW, textY);

    const barY = mapY + mapH + 16;
    const barH = 5;
    if (total === 0) {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.45)';
      roundRect(ctx, mapX, barY, mapW, barH, 2.5);
      ctx.fill();
    } else {
      ctx.fillStyle = TEAM_COLORS[2].main;
      roundRect(ctx, mapX, barY, mapW, barH, 2.5);
      ctx.fill();
      const blueW = (mapW * bluePct) / 100;
      if (blueW > 0) {
        ctx.fillStyle = TEAM_COLORS[1].main;
        roundRect(ctx, mapX, barY, Math.max(3, blueW), barH, 2.5);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  private drawSkyAndDecor(
    ctx: CanvasRenderingContext2D,
    theme: (typeof THEMES)['skatepark'],
    camX: number,
    camY: number
  ) {
    const grad = ctx.createLinearGradient(0, 0, 0, this.height);
    grad.addColorStop(0, theme.skyTop);
    grad.addColorStop(1, theme.skyBottom);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, this.width, this.height);

    // 轻微视差几何网格点缀
    const spacing = 46;
    const offX = ((-camX * 0.15) % spacing + spacing) % spacing;
    const offY = ((-camY * 0.15) % spacing + spacing) % spacing;
    ctx.fillStyle = theme.gridDotColor;
    for (let x = offX - spacing; x < this.width + spacing; x += spacing) {
      for (let y = offY - spacing; y < this.height + spacing; y += spacing) {
        ctx.beginPath();
        ctx.arc(x, y, 4.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 主题专属远景剪影
    ctx.save();
    if (theme.id === 'skatepark') {
      // 柔和漂浮云朵 + 底部城市剪影
      ctx.fillStyle = theme.decoColor2;
      for (let i = 0; i < 4; i++) {
        const cx = ((i * 150 + this.time * 10 - camX * 0.08) % (this.width + 140) + (this.width + 140)) % (this.width + 140) - 70;
        const cy = 90 + (i % 2) * 58;
        ctx.beginPath();
        ctx.arc(cx, cy, 24, 0, Math.PI * 2);
        ctx.arc(cx + 22, cy - 8, 30, 0, Math.PI * 2);
        ctx.arc(cx + 48, cy, 22, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = theme.decoColor1;
      for (let i = 0; i < 8; i++) {
        const bx = i * 68 - ((camX * 0.06) % 68);
        const bh = 90 + ((i * 47) % 110);
        roundRect(ctx, bx, this.height - bh, 52, bh + 10, 8);
        ctx.fill();
      }
    } else if (theme.id === 'candy') {
      ctx.fillStyle = theme.decoColor1;
      for (let i = 0; i < 6; i++) {
        const cx = ((i * 110 + Math.sin(this.time + i) * 18) % (this.width + 80)) - 40;
        const cy = 120 + i * 115;
        ctx.beginPath();
        ctx.arc(cx, cy, 32 + (i % 3) * 14, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      // 霓虹天台夜景光束与繁星
      ctx.fillStyle = theme.decoColor1;
      for (let i = 0; i < 5; i++) {
        const lx = i * 110 + Math.sin(this.time * 0.7 + i) * 30;
        ctx.beginPath();
        ctx.moveTo(lx, this.height);
        ctx.lineTo(lx - 55, 0);
        ctx.lineTo(lx + 45, 0);
        ctx.closePath();
        ctx.fill();
      }
    }
    ctx.restore();
  }

  private drawTiles(ctx: CanvasRenderingContext2D, theme: (typeof THEMES)['skatepark'], isOverview: boolean) {
    const cols = this.map.cols;
    const rows = this.map.rows;

    // 计算可见裁剪区域加速渲染
    const halfW = this.width / (2 * this.camZoom) + TILE_SIZE * 2;
    const halfH = this.height / (2 * this.camZoom) + TILE_SIZE * 2;
    const minC = Math.max(0, Math.floor((this.camX - halfW) / TILE_SIZE));
    const maxC = Math.min(cols - 1, Math.ceil((this.camX + halfW) / TILE_SIZE));
    const minR = Math.max(0, Math.floor((this.camY - halfH) / TILE_SIZE));
    const maxR = Math.min(rows - 1, Math.ceil((this.camY + halfH) / TILE_SIZE));

    for (let r = minR; r <= maxR; r++) {
      for (let c = minC; c <= maxC; c++) {
        const idx = r * cols + c;
        if (!this.map.solid[idx]) continue;

        const owner = this.tileOwners[idx] as TileOwner;
        const x = c * TILE_SIZE;
        const y = r * TILE_SIZE;
        const pop = this.tilePopTimer[idx];
        const scale = pop > 0 ? 1 + Math.sin((pop / 0.24) * Math.PI) * 0.14 : 1;

        ctx.save();
        if (scale !== 1) {
          ctx.translate(x + TILE_SIZE / 2, y + TILE_SIZE / 2);
          ctx.scale(scale, scale);
          ctx.translate(-(x + TILE_SIZE / 2), -(y + TILE_SIZE / 2));
        }

        if (owner === 0) {
          ctx.fillStyle = theme.neutralTileFill;
          roundRect(ctx, x + 1, y + 1, TILE_SIZE - 2, TILE_SIZE - 2, 5);
          ctx.fill();
          // 下边缘立体阴影
          ctx.fillStyle = theme.neutralTileShade;
          ctx.fillRect(x + 3, y + TILE_SIZE - 6, TILE_SIZE - 6, 4);
          ctx.strokeStyle = theme.neutralTileBorder;
          ctx.lineWidth = 1.4;
          roundRect(ctx, x + 1, y + 1, TILE_SIZE - 2, TILE_SIZE - 2, 5);
          ctx.stroke();
        } else {
          const pal = TEAM_COLORS[owner];
          // 全景扫描高亮脉冲
          const scanWave = isOverview ? Math.sin(this.time * 10 + c * 0.4 + r * 0.3) * 0.12 : 0;
          ctx.fillStyle = pal.main;
          roundRect(ctx, x + 0.5, y + 0.5, TILE_SIZE - 1, TILE_SIZE - 1, 6);
          ctx.fill();

          // 底部立体深色厚边
          ctx.fillStyle = pal.dark;
          roundRect(ctx, x + 2, y + TILE_SIZE - 6.5, TILE_SIZE - 4, 5, 2.5);
          ctx.fill();

          // 顶部漆面高光
          ctx.fillStyle = scanWave > 0.05 ? '#FFFFFF' : pal.light;
          ctx.globalAlpha = scanWave > 0.05 ? 0.55 : 0.7;
          roundRect(ctx, x + 4.5, y + 3.5, TILE_SIZE - 9, 4.5, 2.2);
          ctx.fill();
          ctx.globalAlpha = 1;

          // 细描边增强色块颗粒感
          ctx.strokeStyle = 'rgba(15, 23, 42, 0.25)';
          ctx.lineWidth = 1.2;
          roundRect(ctx, x + 0.8, y + 0.8, TILE_SIZE - 1.6, TILE_SIZE - 1.6, 5.5);
          ctx.stroke();
        }

        if (this.map.flagControlled[idx] === 1) {
          ctx.fillStyle = '#FACC15';
          ctx.fillRect(x + 3, y + 1.5, TILE_SIZE - 6, 2.5);
          ctx.fillStyle = '#0F172A';
          ctx.fillRect(x + 4, y + 4.5, 2.5, 2.5);
          ctx.fillRect(x + TILE_SIZE - 6.5, y + 4.5, 2.5, 2.5);
        }
        ctx.restore();
      }
    }
  }

  private drawJumpPad(ctx: CanvasRenderingContext2D, pad: JumpPadState) {
    const x = pad.col * TILE_SIZE;
    const y = (pad.row + 1) * TILE_SIZE;
    const w = pad.widthCols * TILE_SIZE;
    const bounceOffset = pad.bounceTimer > 0 ? Math.sin((pad.bounceTimer / 0.35) * Math.PI) * 9 : 0;
    const fill = pad.owner === 0 ? '#FACC15' : TEAM_COLORS[pad.owner].main;
    const light = pad.owner === 0 ? '#FEF08A' : TEAM_COLORS[pad.owner].light;

    ctx.save();
    // 弹簧底座支柱
    ctx.fillStyle = '#334155';
    ctx.fillRect(x + 12, y - 8 - bounceOffset * 0.5, 8, 8 + bounceOffset * 0.5);
    ctx.fillRect(x + w - 20, y - 8 - bounceOffset * 0.5, 8, 8 + bounceOffset * 0.5);

    // 弹性胶囊软垫
    ctx.fillStyle = fill;
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 2.4;
    roundRect(ctx, x + 4, y - 14 - bounceOffset, w - 8, 11, 5.5);
    ctx.fill();
    ctx.stroke();

    // 高光条 + 向上箭头标识
    ctx.fillStyle = light;
    roundRect(ctx, x + 10, y - 12 - bounceOffset, w - 20, 3.5, 2);
    ctx.fill();
    ctx.restore();
  }

  private drawFlag(ctx: CanvasRenderingContext2D, flag: FlagState) {
    const isLarge = flag.size === 'large';
    const baseX = flag.x;
    const baseY = (flag.row + 1) * TILE_SIZE;
    const poleH = isLarge ? 56 : 38;
    const bannerW = isLarge ? 34 : 24;
    const bannerH = isLarge ? 22 : 16;

    const color = flag.owner === 0 ? '#94A3B8' : TEAM_COLORS[flag.owner].main;
    const light = flag.owner === 0 ? '#E2E8F0' : TEAM_COLORS[flag.owner].light;
    const wave = Math.sin(this.time * 6 + flag.id) * (isLarge ? 4.2 : 3.5);
    const hitPop = flag.hitFlash > 0 ? 1 + Math.sin((flag.hitFlash / 0.2) * Math.PI) * 0.12 : 1;

    ctx.save();
    ctx.translate(baseX, baseY);
    ctx.scale(hitPop, hitPop);
    ctx.translate(-baseX, -baseY);

    // 旗杆底座
    ctx.fillStyle = isLarge ? '#FACC15' : '#1E293B';
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 2;
    const pedW = isLarge ? 22 : 14;
    roundRect(ctx, baseX - pedW / 2, baseY - 6, pedW, 6, 2.5);
    ctx.fill();
    if (isLarge) ctx.stroke();

    // 金属旗杆
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = isLarge ? 4.5 : 3.5;
    ctx.beginPath();
    ctx.moveTo(baseX, baseY - 5);
    ctx.lineTo(baseX, baseY - poleH);
    ctx.stroke();

    // 顶部圆球
    ctx.fillStyle = '#FACC15';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(baseX, baseY - poleH - 2, isLarge ? 5 : 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 飘动旗面
    const bannerTop = baseY - poleH + 2;
    const bannerBot = bannerTop + bannerH;
    ctx.fillStyle = flag.hitFlash > 0.1 ? '#FFFFFF' : color;
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(baseX + 1.5, bannerTop);
    ctx.quadraticCurveTo(
      baseX + bannerW * 0.55,
      bannerTop - 3 + wave,
      baseX + bannerW,
      bannerTop + bannerH * 0.28 + wave * 0.7
    );
    ctx.lineTo(baseX + bannerW * 0.84, bannerTop + bannerH * 0.72 + wave * 0.5);
    ctx.quadraticCurveTo(
      baseX + bannerW * 0.45,
      bannerBot - 2 + wave * 0.3,
      baseX + 1.5,
      bannerBot
    );
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // 旗面徽章（大型旗帜带双星/皇冠感高光）
    ctx.fillStyle = light;
    ctx.beginPath();
    ctx.arc(baseX + bannerW * 0.4, bannerTop + bannerH * 0.5 + wave * 0.4, isLarge ? 4.2 : 3, 0, Math.PI * 2);
    ctx.fill();
    if (isLarge) {
      ctx.fillStyle = '#FACC15';
      ctx.beginPath();
      ctx.arc(baseX + bannerW * 0.68, bannerTop + bannerH * 0.48 + wave * 0.5, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();

    // 夺旗拉锯进度条（始终清晰显示在旗帜正上方）
    ctx.save();
    const barW = isLarge ? 66 : 48;
    const barH = isLarge ? 9 : 7;
    const barX = baseX - barW / 2;
    const barY = baseY - poleH - (isLarge ? 22 : 18);
    const leanTeam: TileOwner = flag.progress > 0 ? 1 : flag.progress < 0 ? 2 : 0;
    const ratio = Math.min(1, Math.abs(flag.progress) / Math.max(1, flag.maxProgress));

    ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
    roundRect(ctx, barX - 1.5, barY - 1.5, barW + 3, barH + 3, 5);
    ctx.fill();

    if (ratio > 0 && leanTeam !== 0) {
      ctx.fillStyle = TEAM_COLORS[leanTeam].main;
      roundRect(ctx, barX, barY, Math.max(4, barW * ratio), barH, 3.5);
      ctx.fill();
      ctx.fillStyle = TEAM_COLORS[leanTeam].light;
      roundRect(ctx, barX + 1, barY + 1, Math.max(2, barW * ratio - 2), 2.5, 1.5);
      ctx.fill();
    }

    const absProg = Math.abs(flag.progress);
    const label = `${absProg}/${flag.maxProgress}`;
    ctx.font = `900 ${isLarge ? 11 : 10}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 3;
    ctx.strokeText(label, baseX, barY - 4);
    ctx.fillStyle = leanTeam === 0 ? '#CBD5E1' : TEAM_COLORS[leanTeam].light;
    ctx.fillText(label, baseX, barY - 4);

    if (flag.captureFlash > 0) {
      ctx.strokeStyle = light;
      ctx.globalAlpha = flag.captureFlash;
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(baseX, baseY - poleH * 0.6, (isLarge ? 24 : 18) + (0.7 - flag.captureFlash) * 44, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawPickup(ctx: CanvasRenderingContext2D, pk: PickupState) {
    const bob = Math.sin(this.time * 4.2 + pk.bobOffset) * 5;
    const x = pk.x;
    const y = pk.y + bob;

    ctx.save();
    ctx.translate(x, y);

    // 发光底环
    ctx.fillStyle = pk.kind === 'drop' ? 'rgba(250, 204, 21, 0.24)' : 'rgba(56, 189, 248, 0.22)';
    ctx.beginPath();
    ctx.arc(0, 0, 17, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 2.2;

    if (pk.kind === 'drop') {
      // 炫彩颜料水滴（拾取获得爆浆炸弹）
      ctx.fillStyle = '#FACC15';
      ctx.beginPath();
      ctx.moveTo(0, -13);
      ctx.bezierCurveTo(11, -1, 12, 11, 0, 12);
      ctx.bezierCurveTo(-12, 11, -11, -1, 0, -13);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // 水滴高光
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.ellipse(-3.5, 1, 2.2, 4.2, -0.3, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // 悬浮武器图标
      ctx.fillStyle = '#FFFFFF';
      roundRect(ctx, -12, -8, 24, 15, 5);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = pk.weaponType === 'cannon' ? '#EF4444' : pk.weaponType === 'spray' ? '#A855F7' : '#0EA5E9';
      roundRect(ctx, -8, -4, 15, 6, 2);
      ctx.fill();
      ctx.fillStyle = '#334155';
      ctx.fillRect(-5, 2, 5, 4);
    }

    ctx.restore();
  }

  private drawPlayer(ctx: CanvasRenderingContext2D, p: PlayerState, isFocus: boolean) {
    if (!p.alive) return;

    // 无敌闪烁效果
    if (p.invulnTimer > 0 && Math.floor(this.time * 16) % 2 === 0) {
      ctx.save();
      ctx.globalAlpha = 0.55;
    } else {
      ctx.save();
    }

    ctx.translate(p.x, p.y);

    // 脚底队色柔光圈（根据离地高度动态缩放，增强立体跳跃空间感）
    const teamPal = TEAM_COLORS[p.team];
    const anim = this.playerAnims.get(p.id);
    const shadowScale = p.onGround ? 1 : Math.max(0.55, 1 - Math.abs(p.vy) / 1600);
    ctx.fillStyle = teamPal.glow;
    ctx.beginPath();
    ctx.ellipse(0, p.height * 0.52, 14 * shadowScale, 4.5 * shadowScale, 0, 0, Math.PI * 2);
    ctx.fill();

    // 绘制带循环步态、呼吸、空翻与武器闪光的 Q 版潮玩角色
    drawCartoonAvatar(ctx, {
      skin: p.skin,
      team: p.team,
      facing: p.facing,
      runCycle: p.runCycle,
      idleTime: this.time + p.slotIndex * 0.7,
      vx: p.vx,
      vy: p.vy,
      onGround: p.onGround,
      onWall: p.onWall,
      flipAngle: anim?.flipAngle ?? 0,
      squashX: p.squashX,
      squashY: p.squashY,
      weapon: p.weapon,
      shootKick: p.shootKick,
      hasBomb: p.hasBomb,
      hurt: p.hurtTimer > 0,
      scale: 1.08,
    });

    // 头顶信息：血条 + 名字/P1标记
    const barW = 30;
    const barY = -31;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    roundRect(ctx, -barW / 2 - 1, barY - 1, barW + 2, 6, 3);
    ctx.fill();
    const hpRatio = Math.max(0, p.hp / p.maxHp);
    ctx.fillStyle = hpRatio > 0.35 ? teamPal.light : '#FB7185';
    roundRect(ctx, -barW / 2, barY, barW * hpRatio, 4, 2);
    ctx.fill();

    // 自动换弹（充墨）细进度条
    if (p.weaponReloadTimer > 0 && p.weaponReloadMax > 0) {
      const reloadProgress = Math.max(0, Math.min(1, 1 - p.weaponReloadTimer / p.weaponReloadMax));
      const rBarY = barY + 6;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
      roundRect(ctx, -barW / 2, rBarY, barW, 3.5, 1.5);
      ctx.fill();
      ctx.fillStyle = '#FACC15';
      roundRect(ctx, -barW / 2, rBarY, barW * reloadProgress, 3.5, 1.5);
      ctx.fill();
    }

    // 玩家本人的醒目 P1 指示三角
    ctx.font = 'bold 10px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    if (isFocus) {
      ctx.fillStyle = '#FACC15';
      ctx.strokeStyle = '#0F172A';
      ctx.lineWidth = 3;
      ctx.strokeText('▼ YOU', 0, barY - 5);
      ctx.fillText('▼ YOU', 0, barY - 5);
    } else {
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.lineWidth = 2.5;
      ctx.strokeText(p.name, 0, barY - 5);
      ctx.fillText(p.name, 0, barY - 5);
    }

    ctx.restore();
  }

  private updatePlayerAnims(players: PlayerState[], dt: number) {
    for (const p of players) {
      let anim = this.playerAnims.get(p.id);
      if (!anim) {
        anim = {
          prevOnGround: p.onGround,
          prevJumpsLeft: p.jumpsLeft,
          prevVy: p.vy,
          flipAngle: 0,
          dustTimer: 0,
          afterimageTimer: 0,
          wallSparkTimer: 0,
        };
        this.playerAnims.set(p.id, anim);
      }

      if (!p.alive) {
        anim.flipAngle = 0;
        anim.prevOnGround = false;
        continue;
      }

      // 1. 触发二段跳 360° 空中前空翻
      if (!p.onGround && anim.prevJumpsLeft > 0 && p.jumpsLeft === 0 && p.vy < -250) {
        anim.flipAngle = -p.facing * Math.PI * 2;
      }
      if (Math.abs(anim.flipAngle) > 0.05) {
        const spinStep = Math.sign(anim.flipAngle) * Math.min(Math.abs(anim.flipAngle), dt * 21);
        anim.flipAngle -= spinStep;
      } else {
        anim.flipAngle = 0;
      }

      // 2. 落地瞬间左右双团卡通烟尘爆散（下落越快尘团越明显）
      if (!anim.prevOnGround && p.onGround && anim.prevVy > 220) {
        const power = Math.min(1.5, anim.prevVy / 520);
        const pal = TEAM_COLORS[p.team];
        for (const dir of [-1, 1]) {
          this.spawnDust(
            p.x + dir * 7,
            p.y + p.height * 0.46,
            dir * (55 + Math.random() * 45) * power,
            -(18 + Math.random() * 22),
            5.2 * power,
            pal.light
          );
          this.spawnDust(
            p.x + dir * 4,
            p.y + p.height * 0.48,
            dir * (30 + Math.random() * 25) * power,
            -(10 + Math.random() * 14),
            4.2 * power,
            '#FFFFFF'
          );
        }
      }

      // 3. 奔跑脚底循环小烟尘
      if (p.onGround && Math.abs(p.vx) > 95) {
        anim.dustTimer -= dt;
        if (anim.dustTimer <= 0) {
          anim.dustTimer = 0.11;
          this.spawnDust(
            p.x - p.facing * 8,
            p.y + p.height * 0.44,
            -p.facing * (25 + Math.random() * 25),
            -(14 + Math.random() * 16),
            4.5 + Math.random() * 2,
            Math.random() < 0.55 ? '#FFFFFF' : TEAM_COLORS[p.team].light
          );
        }
      } else {
        anim.dustTimer = 0.04;
      }

      // 4. 贴墙滑行摩擦小颜料碎屑
      if (!p.onGround && p.onWall !== 0 && p.vy > 40) {
        anim.wallSparkTimer -= dt;
        if (anim.wallSparkTimer <= 0) {
          anim.wallSparkTimer = 0.08;
          this.spawnDust(
            p.x + p.onWall * (p.width * 0.48),
            p.y + 4,
            -p.onWall * (18 + Math.random() * 24),
            -(25 + Math.random() * 25),
            3.6,
            TEAM_COLORS[p.team].light
          );
        }
      }

      // 5. 高速弹跳板冲天 / 二段跳空翻 / 蹬墙跳：生成炫酷队色残影拖尾
      const isHighSpeedAir = !p.onGround && (p.vy < -720 || Math.abs(anim.flipAngle) > 0.25 || Math.abs(p.vx) > 300);
      if (isHighSpeedAir) {
        anim.afterimageTimer -= dt;
        if (anim.afterimageTimer <= 0) {
          anim.afterimageTimer = 0.042;
          if (this.afterimages.length > 28) this.afterimages.shift();
          this.afterimages.push({
            x: p.x,
            y: p.y,
            skin: p.skin,
            team: p.team,
            facing: p.facing,
            flipAngle: anim.flipAngle,
            life: 0.2,
            maxLife: 0.2,
          });
        }
      } else {
        anim.afterimageTimer = 0;
      }

      anim.prevOnGround = p.onGround;
      anim.prevJumpsLeft = p.jumpsLeft;
      anim.prevVy = p.vy;
    }
  }

  private spawnDust(x: number, y: number, vx: number, vy: number, radius: number, color: string) {
    if (this.dustPuffs.length > 90) this.dustPuffs.shift();
    this.dustPuffs.push({
      x,
      y,
      vx,
      vy,
      radius,
      color,
      life: 0.34,
      maxLife: 0.34,
    });
  }

  private drawAfterimages(ctx: CanvasRenderingContext2D) {
    for (const img of this.afterimages) {
      const ratio = img.life / img.maxLife;
      ctx.save();
      ctx.translate(img.x, img.y);
      drawCartoonAvatar(ctx, {
        skin: img.skin,
        team: img.team,
        facing: img.facing,
        runCycle: 0,
        onGround: false,
        onWall: 0,
        flipAngle: img.flipAngle,
        scale: 1.04,
        alpha: ratio * 0.34,
      });
      ctx.restore();
    }
  }

  private drawDustPuffs(ctx: CanvasRenderingContext2D) {
    for (const d of this.dustPuffs) {
      const ratio = d.life / d.maxLife;
      const r = d.radius * (0.55 + (1 - ratio) * 0.65);
      ctx.save();
      ctx.globalAlpha = ratio * 0.82;
      ctx.fillStyle = d.color;
      ctx.strokeStyle = 'rgba(30, 41, 59, 0.28)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(d.x, d.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  private updateFx(dt: number) {
    for (let i = this.dustPuffs.length - 1; i >= 0; i--) {
      const d = this.dustPuffs[i];
      d.life -= dt;
      if (d.life <= 0) {
        this.dustPuffs.splice(i, 1);
        continue;
      }
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.vx *= 0.92;
      d.vy *= 0.92;
    }

    for (let i = this.afterimages.length - 1; i >= 0; i--) {
      const a = this.afterimages[i];
      a.life -= dt;
      if (a.life <= 0) {
        this.afterimages.splice(i, 1);
      }
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life -= dt;
      if (pt.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      pt.vy += pt.gravity * dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
    }

    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.life -= dt;
      if (sw.life <= 0) {
        this.shockwaves.splice(i, 1);
      }
    }

    for (let i = this.blastZones.length - 1; i >= 0; i--) {
      const bz = this.blastZones[i];
      bz.life -= dt;
      if (bz.life <= 0) {
        this.blastZones.splice(i, 1);
      }
    }

    for (let i = this.laserBeams.length - 1; i >= 0; i--) {
      const lb = this.laserBeams[i];
      lb.life -= dt;
      if (lb.life <= 0) {
        this.laserBeams.splice(i, 1);
      }
    }

    if (this.bombHitFlash > 0) {
      this.bombHitFlash = Math.max(0, this.bombHitFlash - dt);
    }

    for (let i = this.badges.length - 1; i >= 0; i--) {
      const b = this.badges[i];
      b.life -= dt;
      b.y += b.vy * dt;
      b.vy *= 0.94;
      if (b.life <= 0) {
        this.badges.splice(i, 1);
      }
    }
  }

  private drawBlastZones(ctx: CanvasRenderingContext2D) {
    for (const bz of this.blastZones) {
      const t = bz.life / bz.maxLife; // 1 -> 0
      const pal = TEAM_COLORS[bz.team];
      ctx.save();
      // 清晰的爆炸有效范围半透明填充圆
      ctx.globalAlpha = t * 0.34;
      ctx.fillStyle = pal.main;
      ctx.beginPath();
      ctx.arc(bz.x, bz.y, bz.radius, 0, Math.PI * 2);
      ctx.fill();

      // 醒目有效边界外圈（让所有人明确看见精确爆炸半径）
      ctx.globalAlpha = Math.min(1, t * 1.4);
      ctx.strokeStyle = pal.light;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(bz.x, bz.y, bz.radius, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = '#1E293B';
      ctx.lineWidth = 2;
      ctx.setLineDash([10, 8]);
      ctx.beginPath();
      ctx.arc(bz.x, bz.y, bz.radius + 3, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawBomb(ctx: CanvasRenderingContext2D, b: BombState) {
    const pal = TEAM_COLORS[b.team];
    const progress = b.landed ? 1 - Math.max(0, b.fuseTimer) / Math.max(0.1, b.maxFuse) : 0;

    ctx.save();

    // 着地后立即显示清晰的爆炸有效范围预警虚线圆（越接近爆炸越醒目、脉动越快）
    if (b.landed) {
      const pulse = 0.5 + 0.5 * Math.sin(this.time * (8 + progress * 22));
      ctx.save();
      // 范围淡底填充
      ctx.fillStyle = pal.main;
      ctx.globalAlpha = 0.08 + progress * 0.14 + pulse * 0.05;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.blastRadius, 0, Math.PI * 2);
      ctx.fill();

      // 由内向外扩张的引爆计时填充圈
      ctx.globalAlpha = 0.14 + progress * 0.12;
      ctx.beginPath();
      ctx.arc(b.x, b.y, Math.max(12, b.blastRadius * progress), 0, Math.PI * 2);
      ctx.fill();

      // 旋转虚线外边界
      ctx.globalAlpha = 0.65 + pulse * 0.35;
      ctx.strokeStyle = b.fuseTimer < 0.6 ? '#EF4444' : pal.main;
      ctx.lineWidth = 3;
      ctx.setLineDash([10, 7]);
      ctx.lineDashOffset = -this.time * 42;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.blastRadius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 炸弹本体（着地倒计时临近时加速闪白微胀）
    const flash = b.landed && Math.sin(this.time * (12 + progress * 34)) > 0.35;
    const swell = b.landed ? 1 + progress * 0.22 + (flash ? 0.08 : 0) : 1;

    ctx.translate(b.x, b.y);
    ctx.scale(swell, swell);

    // 引信与燃烧火花
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(3, -10);
    ctx.quadraticCurveTo(9, -17, 13, -14);
    ctx.stroke();

    ctx.fillStyle = flash ? '#FFFFFF' : '#FACC15';
    ctx.beginPath();
    ctx.arc(13, -14, 3.5 + Math.sin(this.time * 30) * 1.2, 0, Math.PI * 2);
    ctx.fill();

    // 顶部金属盖
    ctx.fillStyle = '#475569';
    roundRect(ctx, -4.5, -13, 9, 4.5, 1.5);
    ctx.fill();
    ctx.stroke();

    // 圆润卡通炸弹球体
    ctx.fillStyle = flash ? '#EF4444' : pal.main;
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.arc(0, 0, b.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 球体高光
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    ctx.beginPath();
    ctx.ellipse(-3.8, -3.5, 3, 2, -0.5, 0, Math.PI * 2);
    ctx.fill();

    // 着地后在炸弹上方清晰显示倒计时秒数（2.0 -> 0.0）
    if (b.landed) {
      ctx.scale(1 / swell, 1 / swell);
      ctx.font = '900 12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = '#1E293B';
      ctx.lineWidth = 3.5;
      const txt = `${Math.max(0.1, b.fuseTimer).toFixed(1)}s`;
      ctx.strokeText(txt, 0, -21);
      ctx.fillStyle = b.fuseTimer < 0.7 ? '#FCA5A5' : '#FEF08A';
      ctx.fillText(txt, 0, -21);
    }

    ctx.restore();
  }

  private drawFx(ctx: CanvasRenderingContext2D) {
    for (const sw of this.shockwaves) {
      const progress = 1 - sw.life / sw.maxLife;
      const rad = sw.maxRadius * (0.2 + 0.8 * progress);
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - progress);
      ctx.strokeStyle = sw.color;
      ctx.lineWidth = sw.lineWidth * (1 - progress * 0.6);
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, rad, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    for (const pt of this.particles) {
      const alpha = Math.max(0, pt.life / pt.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.radius * alpha, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    for (const b of this.badges) {
      const alpha = Math.min(1, (b.life / b.maxLife) * 1.6);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = b.skull ? '900 18px system-ui, sans-serif' : '900 13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#1E293B';
      ctx.lineWidth = 4.5;
      const label = b.skull ? `KO!` : b.text;
      if (b.skull) {
        // 矢量卡通淘汰星爆徽章，替换生硬系统 Emoji
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(b.x, b.y - 22, 11, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#1E293B';
        ctx.beginPath();
        ctx.arc(b.x - 4, b.y - 23, 2.2, 0, Math.PI * 2);
        ctx.arc(b.x + 4, b.y - 23, 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillRect(b.x - 3, b.y - 17, 6, 2.5);
      }
      ctx.strokeText(label, b.x, b.y);
      ctx.fillStyle = b.color;
      ctx.fillText(label, b.x, b.y);
      ctx.restore();
    }
  }

  private drawSettlingOverlay(ctx: CanvasRenderingContext2D, snap: WorldSnapshot) {
    const total = Math.max(1, snap.blueTiles + snap.orangeTiles);
    const finalBlue = Math.round((snap.blueTiles / total) * 100);
    const finalOrange = 100 - finalBlue;

    const ease = 1 - Math.pow(1 - this.settleProgress, 3);
    const curBlue = Math.round(finalBlue * ease);
    const curOrange = Math.round(finalOrange * ease);

    const cy = this.height * 0.5;
    ctx.save();

    // 居中对比进度横条背景胶囊
    const pillW = Math.min(310, this.width - 36);
    const pillH = 74;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
    roundRect(ctx, this.width / 2 - pillW / 2, cy - pillH / 2, pillW, pillH, 20);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // 双方跳动百分比数字
    ctx.font = '900 32px system-ui, -apple-system, sans-serif';
    ctx.textBaseline = 'middle';

    ctx.textAlign = 'right';
    ctx.fillStyle = TEAM_COLORS[1].light;
    ctx.fillText(`${curBlue}%`, this.width / 2 - 22, cy - 2);

    ctx.textAlign = 'center';
    ctx.font = '800 16px system-ui, sans-serif';
    ctx.fillStyle = '#94A3B8';
    ctx.fillText('VS', this.width / 2, cy - 2);

    ctx.textAlign = 'left';
    ctx.font = '900 32px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = TEAM_COLORS[2].light;
    ctx.fillText(`${curOrange}%`, this.width / 2 + 22, cy - 2);

    // 底部实时延伸双色对比条
    const barW = pillW - 32;
    const barX = this.width / 2 - barW / 2;
    const barY = cy + 20;
    const blueW = (barW * curBlue) / 100;
    ctx.fillStyle = TEAM_COLORS[2].main;
    roundRect(ctx, barX, barY, barW, 8, 4);
    ctx.fill();
    if (blueW > 0) {
      ctx.fillStyle = TEAM_COLORS[1].main;
      roundRect(ctx, barX, barY, blueW, 8, 4);
      ctx.fill();
    }

    ctx.restore();
  }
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
