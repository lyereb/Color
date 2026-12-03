import { MAPS } from '@shared/maps';
import { getRankInfo, SKIN_MAP, SKINS } from '@shared/skins';
import type { RoomState, SkinId, TeamId, WorldSnapshot } from '@shared/types';
import { WEAPON_MAP } from '@shared/weapons';
import { drawCartoonAvatar } from '../render/AvatarRenderer';
import { TEAM_COLORS } from '../render/ThemeConfig';
import type { PlayerProfile } from '../storage';
import { ICONS } from './icons';

export interface UIActions {
  onSelectSkin: (skin: SkinId) => void;
  onChangeName: (name: string) => void;
  onToggleMute: () => void;
  onStartSolo: () => void;
  onOpenMultiplayer: () => void;
  onCreateRoom: () => void;
  onJoinRoom: (code: string) => void;
  onSwitchSlot: (slotIndex: number) => void;
  onRoomStartMatch: () => void;
  onLeaveRoom: () => void;
  onExitMatch: () => void;
  onPlayAgain: () => void;
}

export class UIManager {
  private root: HTMLElement;
  private actions: UIActions;

  private previewCanvas: HTMLCanvasElement | null = null;
  private previewSkin: SkinId = 'duck';
  private previewTeam: TeamId = 1;
  private previewTime = 0;

  private podiumCanvas: HTMLCanvasElement | null = null;
  private podiumPlayers: { skin: SkinId; team: TeamId }[] = [];

  // HUD 实时节点引用
  private hudTimerEl: HTMLElement | null = null;
  private hudKillFeedEl: HTMLElement | null = null;
  private hudBombBtnEl: HTMLElement | null = null;
  private hudBombLiquidEl: HTMLElement | null = null;
  private hudBombLabelEl: HTMLElement | null = null;
  private hudJumpBtnEl: HTMLElement | null = null;
  private hudWeaponPillEl: HTMLElement | null = null;
  private hudIntroEl: HTMLElement | null = null;
  private hudRespawnOverlayEl: HTMLElement | null = null;
  private hudRespawnKillerEl: HTMLElement | null = null;
  private hudRespawnNumEl: HTMLElement | null = null;
  private hudRespawnCircleEl: SVGCircleElement | null = null;
  private hudAvatarBoxes: HTMLElement[] = [];

  constructor(root: HTMLElement, actions: UIActions) {
    this.root = root;
    this.actions = actions;
  }

  public tickPreview(dt: number) {
    this.previewTime += dt;
    if (this.previewCanvas) {
      const ctx = this.previewCanvas.getContext('2d');
      if (ctx) {
        const w = this.previewCanvas.width;
        const h = this.previewCanvas.height;
        ctx.clearRect(0, 0, w, h);

        // 潮玩展台脚底椭圆投影
        ctx.fillStyle = 'rgba(15, 23, 42, 0.22)';
        ctx.beginPath();
        ctx.ellipse(w / 2, h * 0.85, 48, 10, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.save();
        ctx.translate(w / 2, h * 0.54);
        drawCartoonAvatar(ctx, {
          skin: this.previewSkin,
          team: this.previewTeam,
          facing: 1,
          runCycle: this.previewTime * 4.5,
          onGround: true,
          onWall: 0,
          weapon: (SKIN_MAP[this.previewSkin] ?? SKINS[0]).weapon,
          scale: 3.6,
        });
        ctx.restore();
      }
    }

    if (this.podiumCanvas && this.podiumPlayers.length > 0) {
      const ctx = this.podiumCanvas.getContext('2d');
      if (ctx) {
        const w = this.podiumCanvas.width;
        const h = this.podiumCanvas.height;
        ctx.clearRect(0, 0, w, h);
        this.podiumPlayers.forEach((p, i) => {
          const cx = w * (this.podiumPlayers.length === 1 ? 0.5 : i === 0 ? 0.34 : 0.66);
          ctx.fillStyle = 'rgba(15, 23, 42, 0.16)';
          ctx.beginPath();
          ctx.ellipse(cx, h * 0.85, 34, 9, 0, 0, Math.PI * 2);
          ctx.fill();

          ctx.save();
          ctx.translate(cx, h * 0.6);
          drawCartoonAvatar(ctx, {
            skin: p.skin,
            team: p.team,
            facing: i === 0 ? 1 : -1,
            runCycle: this.previewTime * 5 + i,
            onGround: true,
            onWall: 0,
            celebrating: true,
            scale: 2.0,
          });
          ctx.restore();
        });
      }
    }
  }

  public showMenu(profile: PlayerProfile, muted: boolean, notice?: string) {
    this.podiumCanvas = null;
    this.hudTimerEl = null;

    const rank = getRankInfo(profile.rankPoints);
    let currentIdx = Math.max(
      0,
      SKINS.findIndex((s) => s.id === profile.selectedSkin)
    );
    const skinDef = SKINS[currentIdx] ?? SKINS[0];
    const weaponDef = WEAPON_MAP[skinDef.weapon];

    this.previewSkin = skinDef.id;

    const renderRatingSegments = (val: number, accent: string) =>
      [1, 2, 3, 4, 5]
        .map(
          (step) =>
            `<span class="w-seg ${step <= val ? 'filled' : ''}" style="${
              step <= val ? `background:${accent}` : ''
            }"></span>`
        )
        .join('');

    this.root.innerHTML = `
      <div class="screen menu-screen">
        <div class="top-bar menu-top-bar">
          <div class="hero-inline">
            <h1 class="game-logo">色块大战</h1>
            <div class="game-tag">
              <span class="tag-dot-blue"></span>
              <span>2V2 涂色竞技</span>
              <span class="tag-dot-orange"></span>
            </div>
          </div>
          <div class="top-bar-right">
            <div class="rank-pill">
              <div class="rank-badge" style="background:${rank.current.color}">${ICONS.crown}</div>
              <div class="rank-meta">
                <div class="rank-title-row">
                  <span>${rank.current.name}</span>
                  <span class="rank-sub-txt">${profile.wins} 胜 · ${profile.rankPoints} 积分</span>
                </div>
                <div class="rank-bar-track">
                  <div class="rank-bar-fill" style="width:${Math.round(rank.progress * 100)}%"></div>
                </div>
              </div>
            </div>
            <button class="icon-btn" id="btn-mute" title="开关音乐与音效">${muted ? ICONS.soundOff : ICONS.soundOn}</button>
          </div>
        </div>

        ${notice ? `<div class="error-toast" style="margin-top:4px">${notice}</div>` : ''}

        <div class="menu-landscape-body">
          <div class="showcase-card">
            <div class="showcase-top-row">
              <div class="name-edit-row">
                <span class="name-label">昵称</span>
                <input class="name-input" id="input-name" maxlength="8" value="${escapeHtml(profile.name)}" />
              </div>
              <button class="team-preview-toggle team-${this.previewTeam}" id="btn-toggle-team-preview" title="切换预览蓝队/红队造型">
                ${this.previewTeam === 1 ? '蓝队造型' : '红队造型'} ↻
              </button>
            </div>

            <div class="avatar-carousel" id="avatar-swipe-stage" style="background-color:${
              this.previewTeam === 1 ? '#38bdf8' : '#fb923c'
            }">
              <button class="arrow-btn" id="btn-skin-prev">‹</button>
              <div class="avatar-stage">
                <canvas id="preview-avatar-canvas" width="260" height="184"></canvas>
                <div class="stage-index-pill" id="ui-skin-index">${currentIdx + 1} / ${SKINS.length}</div>
              </div>
              <button class="arrow-btn" id="btn-skin-next">›</button>
            </div>

            <div class="skin-headline">
              <span class="skin-name" id="ui-skin-name">${skinDef.name}</span>
              <span class="skin-desc" id="ui-skin-desc">· ${skinDef.title}</span>
            </div>

            <div class="char-slider-wrap" style="--w-accent:${weaponDef.accent}">
              <div class="char-ticks" id="ui-char-ticks">
                ${SKINS.map(
                  (s, idx) => `
                  <button type="button" class="char-tick ${idx === currentIdx ? 'active' : ''}" data-idx="${idx}" style="--tick-accent:${WEAPON_MAP[s.weapon].accent}" title="${s.name} · ${WEAPON_MAP[s.weapon].name}">
                    <img src="./sprites/chars/${s.id}_${this.previewTeam}.png" alt="${s.name}" />
                    <span class="char-tick-dot"></span>
                  </button>
                `
                ).join('')}
              </div>
            </div>
          </div>

          <div class="menu-right-col">
            <div class="weapon-spotlight" id="ui-weapon-spotlight" style="--w-accent:${weaponDef.accent}">
              <div class="weapon-spotlight-head">
                <div class="weapon-name-wrap">
                  <span class="weapon-icon-chip">${ICONS.gun}</span>
                  <span class="weapon-spotlight-name" id="ui-weapon-name">${weaponDef.name}</span>
                </div>
                <span class="weapon-spotlight-tag" id="ui-weapon-tag">${weaponDef.tag}</span>
              </div>
              <div class="weapon-spotlight-detail" id="ui-weapon-detail">${weaponDef.detail}</div>
              <div class="weapon-stats-grid" id="ui-weapon-stats">
                <div class="w-stat-row">
                  <span class="w-stat-lbl">涂色</span>
                  <div class="w-stat-segs">${renderRatingSegments(weaponDef.ratings.paint, weaponDef.accent)}</div>
                </div>
                <div class="w-stat-row">
                  <span class="w-stat-lbl">射程</span>
                  <div class="w-stat-segs">${renderRatingSegments(weaponDef.ratings.range, weaponDef.accent)}</div>
                </div>
                <div class="w-stat-row">
                  <span class="w-stat-lbl">夺旗</span>
                  <div class="w-stat-segs">${renderRatingSegments(weaponDef.ratings.flag, weaponDef.accent)}</div>
                </div>
              </div>
              <div class="weapon-specs-row" id="ui-weapon-specs">
                <span class="w-spec-chip">弹匣 ${weaponDef.clipSize}发</span>
                <span class="w-spec-chip">伤害 ${weaponDef.damage}</span>
                <span class="w-spec-chip">夺旗 +${weaponDef.flagDamage}</span>
                <span class="w-spec-chip">充墨 ${weaponDef.reloadTime}s</span>
              </div>
            </div>

            <div class="action-stack">
              <div class="action-btn-row">
                <button class="btn-primary" id="btn-solo">
                  ${ICONS.play}<span>快速开玩 2V2</span>
                </button>
                <button class="btn-secondary" id="btn-multi">
                  ${ICONS.team}<span>好友组队 / 联机</span>
                </button>
              </div>
              <div class="tip-footer">6大角色专属染色武器 · 54格宽幅战场 · 射击拉锯夺旗</div>
            </div>
          </div>
        </div>
      </div>
    `;

    this.previewCanvas = this.root.querySelector('#preview-avatar-canvas');

    const applyIdx = (rawIdx: number) => {
      const idx = ((rawIdx % SKINS.length) + SKINS.length) % SKINS.length;
      currentIdx = idx;
      const nextSkin = SKINS[idx];
      const nextWeapon = WEAPON_MAP[nextSkin.weapon];
      this.previewSkin = nextSkin.id;

      const sliderWrap = this.root.querySelector<HTMLElement>('.char-slider-wrap');
      sliderWrap?.style.setProperty('--w-accent', nextWeapon.accent);
      const spotlight = this.root.querySelector<HTMLElement>('#ui-weapon-spotlight');
      spotlight?.style.setProperty('--w-accent', nextWeapon.accent);

      const idxPill = this.root.querySelector('#ui-skin-index');
      if (idxPill) idxPill.textContent = `${idx + 1} / ${SKINS.length}`;
      const nameEl = this.root.querySelector('#ui-skin-name');
      if (nameEl) nameEl.textContent = nextSkin.name;
      const descEl = this.root.querySelector('#ui-skin-desc');
      if (descEl) descEl.textContent = `· ${nextSkin.title}`;

      this.root.querySelectorAll<HTMLElement>('.char-tick').forEach((btn, i) => {
        btn.classList.toggle('active', i === idx);
      });

      const wNameEl = this.root.querySelector('#ui-weapon-name');
      if (wNameEl) wNameEl.textContent = nextWeapon.name;
      const wTagEl = this.root.querySelector('#ui-weapon-tag');
      if (wTagEl) wTagEl.textContent = nextWeapon.tag;
      const wDetailEl = this.root.querySelector('#ui-weapon-detail');
      if (wDetailEl) wDetailEl.textContent = nextWeapon.detail;

      const wStatsEl = this.root.querySelector('#ui-weapon-stats');
      if (wStatsEl) {
        wStatsEl.innerHTML = `
          <div class="w-stat-row">
            <span class="w-stat-lbl">涂色</span>
            <div class="w-stat-segs">${renderRatingSegments(nextWeapon.ratings.paint, nextWeapon.accent)}</div>
          </div>
          <div class="w-stat-row">
            <span class="w-stat-lbl">射程</span>
            <div class="w-stat-segs">${renderRatingSegments(nextWeapon.ratings.range, nextWeapon.accent)}</div>
          </div>
          <div class="w-stat-row">
            <span class="w-stat-lbl">夺旗</span>
            <div class="w-stat-segs">${renderRatingSegments(nextWeapon.ratings.flag, nextWeapon.accent)}</div>
          </div>
        `;
      }

      const wSpecsEl = this.root.querySelector('#ui-weapon-specs');
      if (wSpecsEl) {
        wSpecsEl.innerHTML = `
          <span class="w-spec-chip">弹匣 ${nextWeapon.clipSize}发</span>
          <span class="w-spec-chip">伤害 ${nextWeapon.damage}</span>
          <span class="w-spec-chip">夺旗 +${nextWeapon.flagDamage}</span>
          <span class="w-spec-chip">充墨 ${nextWeapon.reloadTime}s</span>
        `;
      }

      this.actions.onSelectSkin(nextSkin.id);
    };

    const ticksEl = this.root.querySelector<HTMLElement>('#ui-char-ticks');
    if (ticksEl) {
      let draggingTicks = false;
      const pickTickFromClientX = (clientX: number) => {
        const rect = ticksEl.getBoundingClientRect();
        if (rect.width <= 0) return;
        const ratio = Math.max(0, Math.min(0.9999, (clientX - rect.left) / rect.width));
        const idx = Math.floor(ratio * SKINS.length);
        if (idx !== currentIdx) applyIdx(idx);
      };
      ticksEl.addEventListener('pointerdown', (e) => {
        draggingTicks = true;
        ticksEl.setPointerCapture?.(e.pointerId);
        pickTickFromClientX(e.clientX);
      });
      ticksEl.addEventListener('pointermove', (e) => {
        if (draggingTicks) pickTickFromClientX(e.clientX);
      });
      const stopTickDrag = () => {
        draggingTicks = false;
      };
      ticksEl.addEventListener('pointerup', stopTickDrag);
      ticksEl.addEventListener('pointercancel', stopTickDrag);
    }

    this.root.querySelectorAll<HTMLElement>('.char-tick').forEach((btn) => {
      btn.addEventListener('click', () => {
        applyIdx(Number(btn.dataset.idx ?? 0));
      });
    });

    // 展台区域左右滑动切换角色
    const swipeStage = this.root.querySelector<HTMLElement>('#avatar-swipe-stage');
    if (swipeStage) {
      let swipeStartX: number | null = null;
      swipeStage.addEventListener('pointerdown', (e) => {
        if ((e.target as HTMLElement).closest('button')) return;
        swipeStartX = e.clientX;
      });
      swipeStage.addEventListener('pointerup', (e) => {
        if (swipeStartX === null) return;
        const dx = e.clientX - swipeStartX;
        swipeStartX = null;
        if (Math.abs(dx) > 36) {
          applyIdx(currentIdx + (dx < 0 ? 1 : -1));
        }
      });
      swipeStage.addEventListener('pointercancel', () => {
        swipeStartX = null;
      });
    }

    this.root.querySelector('#btn-mute')?.addEventListener('click', () => this.actions.onToggleMute());
    this.root.querySelector('#input-name')?.addEventListener('change', (e) => {
      const val = (e.target as HTMLInputElement).value.trim() || '涂鸦玩家';
      this.actions.onChangeName(val);
    });
    this.root.querySelector('#btn-skin-prev')?.addEventListener('click', () => applyIdx(currentIdx - 1));
    this.root.querySelector('#btn-skin-next')?.addEventListener('click', () => applyIdx(currentIdx + 1));
    this.root.querySelector('#btn-toggle-team-preview')?.addEventListener('click', () => {
      this.previewTeam = this.previewTeam === 1 ? 2 : 1;
      const stageBg = this.root.querySelector<HTMLElement>('#avatar-swipe-stage');
      if (stageBg) stageBg.style.backgroundColor = this.previewTeam === 1 ? '#38bdf8' : '#fb923c';
      const toggleBtn = this.root.querySelector<HTMLElement>('#btn-toggle-team-preview');
      if (toggleBtn) {
        toggleBtn.className = `team-preview-toggle team-${this.previewTeam}`;
        toggleBtn.textContent = `${this.previewTeam === 1 ? '蓝队造型' : '红队造型'} ↻`;
      }
      this.root.querySelectorAll<HTMLImageElement>('.char-tick img').forEach((img, i) => {
        const s = SKINS[i];
        if (s) img.src = `./sprites/chars/${s.id}_${this.previewTeam}.png`;
      });
    });

    this.root.querySelector('#btn-solo')?.addEventListener('click', () => this.actions.onStartSolo());
    this.root.querySelector('#btn-multi')?.addEventListener('click', () => this.actions.onOpenMultiplayer());
  }

  public showMultiplayerEntry(errorMsg?: string) {
    this.previewCanvas = null;
    this.podiumCanvas = null;

    this.root.innerHTML = `
      <div class="screen">
        <div class="top-bar">
          <button class="icon-btn" id="btn-back-menu">${ICONS.back}</button>
          <div style="font-size:16px;font-weight:900;background:var(--paper);border:3px solid var(--ink);border-radius:999px;padding:4px 16px;box-shadow:0 3px 0 var(--ink)">2V2 团队联机</div>
          <div style="width:40px"></div>
        </div>

        <div class="multi-entry-grid">
          <div class="panel-card">
            <div style="font-size:15px;font-weight:900;color:var(--ink)">创建好友开黑房</div>
            <div style="font-size:12px;color:#475569;font-weight:700;line-height:1.5;flex:1">
              支持 2~4 名好友同场 2V2 组队或对抗！未满 4 人时，开局空位自动由智能 NPC 补齐。
            </div>
            <button class="btn-primary" id="btn-create-room">${ICONS.team}<span>创建 2V2 房间</span></button>
          </div>

          <div class="panel-card">
            <div style="font-size:15px;font-weight:900;color:var(--ink)">输入房间号加入</div>
            <div style="font-size:12px;color:#475569;font-weight:700;line-height:1.4">
              向房主索要 4 位房间码，或直接打开好友分享的邀请链接。
            </div>
            <div class="join-row">
              <input class="room-input" id="input-room-code" maxlength="4" placeholder="4位房间码" />
              <button class="copy-btn" style="padding:0 18px;font-size:14px" id="btn-join-room">加入</button>
            </div>
            ${errorMsg ? `<div class="error-toast">${escapeHtml(errorMsg)}</div>` : ''}
          </div>
        </div>
      </div>
    `;

    this.root.querySelector('#btn-back-menu')?.addEventListener('click', () => this.actions.onLeaveRoom());
    this.root.querySelector('#btn-create-room')?.addEventListener('click', () => this.actions.onCreateRoom());
    this.root.querySelector('#btn-join-room')?.addEventListener('click', () => {
      const code = (this.root.querySelector('#input-room-code') as HTMLInputElement)?.value ?? '';
      if (code.trim().length > 0) {
        this.actions.onJoinRoom(code);
      }
    });
  }

  public showRoomLobby(room: RoomState, myPlayerId: string, notice?: string) {
    this.previewCanvas = null;
    this.podiumCanvas = null;
    const isHost = room.hostId === myPlayerId;
    const blueSlots = room.slots.filter((s) => s.team === 1);
    const orangeSlots = room.slots.filter((s) => s.team === 2);

    const renderSlot = (slot: RoomState['slots'][number]) => {
      const isMine = slot.playerId === myPlayerId;
      const isEmpty = slot.playerId === null;
      return `
        <div class="slot-card ${isMine ? 'mine' : ''} ${isEmpty ? 'empty' : ''}" data-slot="${slot.slotIndex}">
          <canvas class="mini-slot-canvas" data-skin="${slot.skin}" data-team="${slot.team}" width="56" height="56" style="width:34px;height:34px;flex-shrink:0"></canvas>
          <div style="min-width:0;flex:1">
            <div class="slot-name">${escapeHtml(slot.name)}${room.hostId === slot.playerId ? ' [房主]' : ''}</div>
            <div class="slot-sub">${isEmpty ? '点击切换到此席位' : isMine ? '你在这里' : '已就绪'}</div>
          </div>
        </div>
      `;
    };

    this.root.innerHTML = `
      <div class="screen">
        <div class="top-bar">
          <button class="icon-btn" id="btn-leave-room">${ICONS.back}</button>
          <div style="font-size:15px;font-weight:900;background:var(--paper);border:3px solid var(--ink);border-radius:999px;padding:4px 14px;box-shadow:0 3px 0 var(--ink)">2V2 组队大厅</div>
          <div style="width:40px"></div>
        </div>

        <div class="panel-card lobby-panel-card">
          <div class="lobby-head-row">
            <div class="room-code-box">
              <div>
                <div style="font-size:10px;color:#64748b;font-weight:800">房间号（发给好友即可加入）</div>
                <div class="room-code-val">${room.code}</div>
              </div>
              <button class="copy-btn" id="btn-copy-link">复制邀请链接</button>
            </div>
            <div class="arena-static-badge">
              <span>对战场地：${MAPS[0].name}（54×22 宽幅夺旗场）</span>
            </div>
          </div>

          ${notice ? `<div class="error-toast" style="background:#dcfce7;border-color:#16a34a;color:#166534">${notice}</div>` : ''}

          <div class="teams-grid">
            <div class="team-col blue">
              <div class="team-col-title" style="color:${TEAM_COLORS[1].dark}">电光蓝队 (2人)</div>
              ${blueSlots.map(renderSlot).join('')}
            </div>
            <div class="team-col orange">
              <div class="team-col-title" style="color:${TEAM_COLORS[2].dark}">炽焰红队 (2人)</div>
              ${orangeSlots.map(renderSlot).join('')}
            </div>
          </div>

          ${
            isHost
              ? `<button class="btn-primary" id="btn-room-start">${ICONS.play}<span>开始 2V2 对决（空位补NPC）</span></button>`
              : `<div style="text-align:center;font-size:13px;font-weight:900;color:var(--orange-dark);padding:4px 0">等待房主开启对局...</div>`
          }
        </div>
      </div>
    `;

    this.root.querySelectorAll<HTMLCanvasElement>('.mini-slot-canvas').forEach((cv) => {
      const ctx = cv.getContext('2d');
      if (!ctx) return;
      ctx.translate(28, 34);
      drawCartoonAvatar(ctx, {
        skin: (cv.dataset.skin as SkinId) || 'duck',
        team: Number(cv.dataset.team) === 2 ? 2 : 1,
        facing: 1,
        runCycle: 0,
        onGround: true,
        onWall: 0,
        scale: 1.05,
      });
    });

    this.root.querySelector('#btn-leave-room')?.addEventListener('click', () => this.actions.onLeaveRoom());
    this.root.querySelector('#btn-copy-link')?.addEventListener('click', () => {
      const url = `${window.location.origin}${window.location.pathname}?room=${room.code}`;
      navigator.clipboard?.writeText(url).catch(() => {});
      const btn = this.root.querySelector('#btn-copy-link');
      if (btn) btn.textContent = '已复制链接';
    });

    this.root.querySelectorAll<HTMLElement>('.slot-card.empty').forEach((el) => {
      el.addEventListener('click', () => {
        const idx = Number(el.dataset.slot);
        this.actions.onSwitchSlot(idx);
      });
    });

    if (isHost) {
      this.root.querySelector('#btn-room-start')?.addEventListener('click', () => this.actions.onRoomStartMatch());
    }
  }

  public mountBattleHUD(muted: boolean) {
    this.previewCanvas = null;
    this.podiumCanvas = null;

    this.root.innerHTML = `
      <div class="screen hud-screen">
        <div class="hud-top">
          <div class="hud-center-cluster">
            <div class="hud-team-group">
              <div class="hud-avatar-box team-1" id="hud-slot-0"></div>
              <div class="hud-avatar-box team-1" id="hud-slot-1"></div>
            </div>
            <div class="hud-timer" id="hud-timer">60</div>
            <div class="hud-team-group">
              <div class="hud-avatar-box team-2" id="hud-slot-2"></div>
              <div class="hud-avatar-box team-2" id="hud-slot-3"></div>
            </div>
          </div>
          <div class="hud-top-right">
            <button class="hud-mini-btn" id="hud-btn-home" title="退出对局">${ICONS.home}</button>
            <button class="hud-mini-btn" id="hud-btn-mute" title="开关声音">${muted ? ICONS.soundOff : ICONS.soundOn}</button>
          </div>
        </div>

        <div class="kill-feed" id="hud-kill-feed"></div>

        <div class="intro-banner" id="hud-intro-banner">
          <h2>2V2 涂色开战!</h2>
          <p>射击夺旗争夺平台 · 占领后就近复活</p>
        </div>

        <!-- 醒目的被击杀提示 + 居中复活倒计时 -->
        <div class="respawn-overlay" id="hud-respawn-overlay">
          <div class="respawn-card">
            <div class="ko-ribbon">${ICONS.ko}<span>已被淘汰</span></div>
            <div class="ko-killer-text" id="hud-respawn-killer">被对手淘汰</div>
            <div class="respawn-ring-wrap">
              <svg class="respawn-ring-svg" width="78" height="78" viewBox="0 0 78 78">
                <circle cx="39" cy="39" r="32" fill="#F1F5F9" stroke="#CBD5E1" stroke-width="7"></circle>
                <circle id="hud-respawn-circle" cx="39" cy="39" r="32" fill="none" stroke="#FF6B2B" stroke-width="7" stroke-linecap="round" stroke-dasharray="201" stroke-dashoffset="0"></circle>
              </svg>
              <div class="respawn-big-num" id="hud-respawn-num">5</div>
            </div>
            <div class="respawn-hint">秒后满血重返战场</div>
          </div>
        </div>

        <div class="controls-layer" id="hud-controls">
          <div class="joy-zone" id="joy-zone">
            <div class="joy-base" id="joy-base">
              <div class="joy-knob" id="joy-knob"></div>
            </div>
          </div>

          <div class="weapon-pill" id="hud-weapon-pill" style="display:none"></div>

          <div class="right-actions">
            <button class="btn-bomb" id="btn-bomb">
              <div class="bomb-liquid" id="btn-bomb-liquid"></div>
              <div class="bomb-content">
                ${ICONS.bomb}
                <span class="bomb-label" id="btn-bomb-label">0%</span>
              </div>
            </button>
            <button class="btn-jump" id="btn-jump">
              ${ICONS.jump}
              <span class="jump-text">跳跃</span>
            </button>
          </div>
        </div>
      </div>
    `;

    this.hudTimerEl = this.root.querySelector('#hud-timer');
    this.hudKillFeedEl = this.root.querySelector('#hud-kill-feed');
    this.hudBombBtnEl = this.root.querySelector('#btn-bomb');
    this.hudBombLiquidEl = this.root.querySelector('#btn-bomb-liquid');
    this.hudBombLabelEl = this.root.querySelector('#btn-bomb-label');
    this.hudJumpBtnEl = this.root.querySelector('#btn-jump');
    this.hudWeaponPillEl = this.root.querySelector('#hud-weapon-pill');
    this.hudIntroEl = this.root.querySelector('#hud-intro-banner');
    this.hudRespawnOverlayEl = this.root.querySelector('#hud-respawn-overlay');
    this.hudRespawnKillerEl = this.root.querySelector('#hud-respawn-killer');
    this.hudRespawnNumEl = this.root.querySelector('#hud-respawn-num');
    this.hudRespawnCircleEl = this.root.querySelector('#hud-respawn-circle');
    this.hudAvatarBoxes = [0, 1, 2, 3].map((i) => this.root.querySelector(`#hud-slot-${i}`) as HTMLElement);

    this.root.querySelector('#hud-btn-home')?.addEventListener('click', () => this.actions.onExitMatch());
    this.root.querySelector('#hud-btn-mute')?.addEventListener('click', () => {
      this.actions.onToggleMute();
    });

    return {
      joyZone: this.root.querySelector('#joy-zone') as HTMLElement,
      joyBase: this.root.querySelector('#joy-base') as HTMLElement,
      joyKnob: this.root.querySelector('#joy-knob') as HTMLElement,
      jumpBtn: this.root.querySelector('#btn-jump') as HTMLElement,
      bombBtn: this.root.querySelector('#btn-bomb') as HTMLElement,
    };
  }

  public updateHUD(snap: WorldSnapshot, myPlayerId: string, muted: boolean) {
    if (!this.hudTimerEl) return;

    const muteBtn = this.root.querySelector<HTMLElement>('#hud-btn-mute');
    const desiredIcon = muted ? ICONS.soundOff : ICONS.soundOn;
    if (muteBtn && muteBtn.dataset.muted !== String(muted)) {
      muteBtn.dataset.muted = String(muted);
      muteBtn.innerHTML = desiredIcon;
    }

    const sec = Math.ceil(snap.timeLeft);
    this.hudTimerEl.textContent = String(sec);
    this.hudTimerEl.classList.toggle('urgent', snap.phase === 'playing' && sec <= 10);

    if (this.hudIntroEl) {
      this.hudIntroEl.style.display = snap.phase === 'intro' ? 'block' : 'none';
    }

    const controls = this.root.querySelector('#hud-controls') as HTMLElement | null;
    if (controls) {
      controls.style.display = snap.phase === 'settling' || snap.phase === 'finished' ? 'none' : 'block';
    }

    // 4个顶部头像框状态
    snap.players.forEach((p, i) => {
      const box = this.hudAvatarBoxes[i];
      if (!box) return;
      box.classList.toggle('dead', !p.alive);
      if (!box.dataset.rendered) {
        box.dataset.rendered = '1';
        box.innerHTML = `<img src="./sprites/chars/${p.skin}_${p.team}.png" alt="${escapeHtml(
          p.name
        )}" style="width:92%;height:92%;object-fit:contain;pointer-events:none" /><div class="hud-respawn-num" style="display:none"></div>`;
      }
      const mask = box.querySelector('.hud-respawn-num') as HTMLElement | null;
      if (mask) {
        if (!p.alive) {
          mask.style.display = 'flex';
          mask.textContent = String(Math.max(1, Math.ceil(p.respawnTimer)));
        } else {
          mask.style.display = 'none';
        }
      }
    });

    const me = snap.players.find((p) => p.id === myPlayerId);
    if (me) {
      // 按钮配色与己方队伍联动
      this.hudBombBtnEl?.classList.toggle('team-2', me.team === 2);
      this.hudJumpBtnEl?.classList.toggle('team-2', me.team === 2);

      // 炸弹液面与状态
      if (this.hudBombBtnEl && this.hudBombLabelEl && this.hudBombLiquidEl) {
        this.hudBombBtnEl.classList.toggle('ready', me.hasBomb);
        this.hudBombLiquidEl.style.height = `${me.hasBomb ? 100 : Math.floor(me.bombCharge)}%`;
        this.hudBombLabelEl.textContent = me.hasBomb ? '爆浆!' : `${Math.floor(me.bombCharge)}%`;
      }

      // 醒目的被击杀弹窗与复活圆环倒计时（被炸弹命中时升级为专属爆裂提醒！）
      if (this.hudRespawnOverlayEl && this.hudRespawnNumEl && this.hudRespawnKillerEl && this.hudRespawnCircleEl) {
        const showKo = snap.phase === 'playing' && !me.alive;
        const isBombKo = me.lastKilledVia === 'bomb';
        this.hudRespawnOverlayEl.classList.toggle('visible', showKo);
        this.hudRespawnOverlayEl.classList.toggle('bomb-ko', showKo && isBombKo);
        if (showKo) {
          const secs = Math.max(1, Math.ceil(me.respawnTimer));
          this.hudRespawnNumEl.textContent = String(secs);
          const ratio = Math.max(0, Math.min(1, me.respawnTimer / Math.max(0.1, me.respawnMax || 5)));
          const circumference = 201;
          this.hudRespawnCircleEl.style.strokeDashoffset = String(circumference * (1 - ratio));
          const ribbon = this.hudRespawnOverlayEl.querySelector('.ko-ribbon');
          if (ribbon) {
            ribbon.innerHTML = isBombKo
              ? `${ICONS.bomb}<span>被炸弹命中!</span>`
              : `${ICONS.ko}<span>已被淘汰</span>`;
          }
          const killerColor = me.lastKilledByTeam === 1 ? TEAM_COLORS[1].dark : TEAM_COLORS[2].dark;
          this.hudRespawnKillerEl.innerHTML = isBombKo
            ? `被 <span style="color:${killerColor}">${escapeHtml(me.lastKilledBy || '对手')}</span> 投掷的颜料炸弹炸飞!`
            : `被 <span style="color:${killerColor}">${escapeHtml(me.lastKilledBy || '对手')}</span> 的颜料武器淘汰`;
        }
      }

      // 当前手持武器胶囊（常驻显示弹匣余量与自动充墨状态）
      if (this.hudWeaponPillEl) {
        if (me.alive && me.weapon !== 'none') {
          const def = WEAPON_MAP[me.weapon];
          const reloading = me.weaponReloadTimer > 0;
          this.hudWeaponPillEl.style.display = 'flex';
          this.hudWeaponPillEl.classList.toggle('reloading', reloading);
          this.hudWeaponPillEl.innerHTML = `${ICONS.gun}<span>${def.name} · ${
            reloading ? '充墨中...' : `${me.weaponAmmo}/${me.weaponMaxAmmo}`
          }</span>`;
        } else {
          this.hudWeaponPillEl.style.display = 'none';
        }
      }
    }

    // 击杀播报（全矢量图标，无系统 Emoji）
    if (this.hudKillFeedEl) {
      const html = snap.killFeed
        .map(
          (k) => `
          <div class="kill-pill">
            <span style="color:${TEAM_COLORS[k.killerTeam].dark}">${escapeHtml(k.killerName)}</span>
            ${ICONS.ko}
            <span style="color:${TEAM_COLORS[k.victimTeam].dark}">${escapeHtml(k.victimName)}</span>
          </div>
        `
        )
        .join('');
      if (this.hudKillFeedEl.dataset.prev !== html) {
        this.hudKillFeedEl.dataset.prev = html;
        this.hudKillFeedEl.innerHTML = html;
      }
    }
  }

  public showResult(
    snap: WorldSnapshot,
    myPlayerId: string,
    pointsDelta: number,
    isMultiplayer: boolean
  ) {
    this.hudTimerEl = null;
    const me = snap.players.find((p) => p.id === myPlayerId) ?? snap.players[0];
    const myTeam = me.team;
    const isDraw = snap.winner === 0;
    const won = snap.winner === myTeam;

    const total = Math.max(1, snap.blueTiles + snap.orangeTiles);
    const bluePct = Math.round((snap.blueTiles / total) * 100);
    const orangePct = 100 - bluePct;

    const sorted = [...snap.players].sort((a, b) => {
      const scoreA = a.paintedTiles + a.kills * 18 + a.flagsCaptured * 12;
      const scoreB = b.paintedTiles + b.kills * 18 + b.flagsCaptured * 12;
      return scoreB - scoreA;
    });
    const mvpId = sorted[0]?.id;

    const podiumTeam: TeamId = isDraw ? myTeam : (snap.winner as TeamId);
    this.podiumPlayers = snap.players
      .filter((p) => p.team === podiumTeam)
      .map((p) => ({ skin: p.skin, team: p.team }));

    this.root.innerHTML = `
      <div class="screen result-overlay">
        <div class="result-card-shell">
          <div class="result-landscape-grid">
            <div class="result-left">
              <div class="result-banner">
                <h2 class="result-title ${won ? 'win' : 'lose'}">
                  ${isDraw ? '平局激战!' : won ? 'YEAH! 胜利!' : '惜败一筹!'}
                </h2>
                <div class="result-score-bar">
                  <span style="color:${TEAM_COLORS[1].dark}">蓝队 ${bluePct}%</span>
                  <span style="color:#94a3b8;font-size:13px">VS</span>
                  <span style="color:${TEAM_COLORS[2].dark}">红队 ${orangePct}%</span>
                </div>
                <div style="font-size:11px;color:#b45309;font-weight:900;margin-top:2px">
                  段位积分 +${pointsDelta} ${mvpId === myPlayerId ? '（全场 MVP 额外加成）' : ''}
                </div>
              </div>
              <canvas class="podium-canvas" id="podium-canvas" width="400" height="176"></canvas>
            </div>

            <div class="result-right">
              <div class="stats-list">
                ${sorted
                  .map(
                    (p) => `
                  <div class="stat-row team-${p.team} ${p.id === myPlayerId ? 'mine' : ''}">
                    <div style="font-weight:900">
                      ${escapeHtml(p.name)}${p.id === myPlayerId ? ' (你)' : ''}
                      ${p.id === mvpId ? '<span class="mvp-tag">MVP</span>' : ''}
                    </div>
                    <div class="stat-metrics">
                      <span class="stat-metric-item">${ICONS.paint}${p.paintedTiles}</span>
                      <span class="stat-metric-item">${ICONS.flag}${p.flagsCaptured}</span>
                      <span class="stat-metric-item">${ICONS.ko}${p.kills}</span>
                    </div>
                  </div>
                `
                  )
                  .join('')}
              </div>

              <div class="action-btn-row">
                <button class="btn-primary" id="btn-again">
                  ${ICONS.play}<span>${isMultiplayer ? '返回房间大厅' : '再来一局 2V2'}</span>
                </button>
                <button class="btn-secondary" id="btn-back-home">${ICONS.home}<span>返回主界面</span></button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    this.podiumCanvas = this.root.querySelector('#podium-canvas');

    this.root.querySelector('#btn-again')?.addEventListener('click', () => this.actions.onPlayAgain());
    this.root.querySelector('#btn-back-home')?.addEventListener('click', () => this.actions.onExitMatch());
  }
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
