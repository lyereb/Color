/// <reference types="vite/client" />
import './style.css';
import { GameWorld } from '@shared/engine/GameWorld';
import { getMapById, MAPS } from '@shared/maps';
import type { SkinId, WorldEvent, WorldSnapshot } from '@shared/types';
import { SoundEngine } from './audio/SoundEngine';
import { TouchController } from './input/TouchController';
import { PK_EVENT, PK_MAP, PkRoundError, WhackPkRound } from './net/WhackPkRound';
import type { RoundContext, RoundPlayContext } from 'whack-game-sdk';
import { preloadCharacterSprites } from './render/AvatarRenderer';
import { GameRenderer } from './render/GameRenderer';
import { createSandboxWorld, SANDBOX_MAP } from './Sandbox';
import { applyMatchReward, loadProfile, saveProfile } from './storage';
import { UIManager, type SandboxControls } from './ui/UIManager';
import { PkGuide, type PkGuideCue } from './ui/PkGuide';

type AppMode = 'menu' | 'solo_playing' | 'result' |
  'sandbox_playing' | 'pk_lobby' | 'pk_select' | 'pk_playing';

const SANDBOX_ENABLED = import.meta.env.DEV || import.meta.env.MODE === 'debug';

class ColorClashApp {
  private profile = loadProfile();
  private renderer: GameRenderer;
  private sound: SoundEngine;
  private input: TouchController;
  private ui: UIManager;
  private shell = document.getElementById('game-shell') as HTMLElement;
  private uiRoot = document.getElementById('ui-root') as HTMLElement;
  private portrait = window.matchMedia('(orientation: portrait)');
  private isRotated = () => this.portrait.matches;

  private mode: AppMode = 'menu';
  private localWorld: GameWorld | null = null;
  private latestSnap: WorldSnapshot | null = null;
  private myPlayerId = 'local_p1';
  private lastCountdownBeep = 11;

  private lastFrameTime = performance.now();
  private accumulator = 0;
  private pk?: {
    id: string;
    round: WhackPkRound;
    updateSelection: ReturnType<UIManager['showPkSelection']>;
    guide: PkGuide;
    updateGuide?: (cue: PkGuideCue | undefined) => void;
  };
  private pkPlay?: { reportScore: (score: number) => void; resolve: () => void; reject: (error: unknown) => void };
  private pkStatus?: HTMLElement | null;
  private sandboxStage?: HTMLElement;

  constructor() {
    const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;

    preloadCharacterSprites();
    this.renderer = new GameRenderer(canvas);
    this.sound = new SoundEngine(this.profile.muted);
    this.input = new TouchController(() => this.sound.unlock());

    this.ui = new UIManager(this.uiRoot, {
      onSelectSkin: (skin) => {
        this.sound.unlock();
        this.profile.selectedSkin = skin;
        saveProfile(this.profile);
      },
      onChangeName: (name) => {
        this.profile.name = name;
        saveProfile(this.profile);
      },
      onToggleMute: () => {
        const nextMute = !this.sound.isMuted();
        this.sound.setMuted(nextMute);
        this.profile.muted = nextMute;
        saveProfile(this.profile);
        if (this.mode === 'menu') {
          this.ui.showMenu(this.profile, nextMute);
        }
      },
      onStartSolo: () => {
        this.sound.unlock();
        this.startSoloMatch();
      },
      onStartSandbox: SANDBOX_ENABLED ? () => this.startSandbox() : undefined,
      onExitMatch: () => {
        if (this.sandboxStage) {
          this.leavePkSandbox();
        } else {
          this.returnToMenu();
        }
      },
      onPlayAgain: () => this.startSoloMatch(),
    }, this.isRotated);

    this.portrait.addEventListener('change', () => this.input.reset());
    window.addEventListener('resize', () => this.renderer.resize());
    window.visualViewport?.addEventListener('resize', () => this.renderer.resize());
    if (typeof ResizeObserver !== 'undefined' && canvas.parentElement) {
      const ro = new ResizeObserver(() => this.renderer.resize());
      ro.observe(canvas.parentElement);
    }

    // 任意首次触碰/点击自动解锁移动端音频上下文，立即播放轻松大厅电音
    const wakeAudio = () => this.sound.unlock();
    window.addEventListener('pointerdown', wakeAudio, { passive: true });
    window.addEventListener('touchstart', wakeAudio, { passive: true });
    window.addEventListener('keydown', wakeAudio, { passive: true });

    const params = new URLSearchParams(location.search);
    const isPkEntry = ['pk', 'group_id', 'game_id', 'chat_room_id', 'id'].some((key) => params.has(key));
    if (isPkEntry) {
      this.mode = 'pk_lobby';
      this.shell.remove();
      document.body.classList.add('sdk-pk');
      void this.bootPk();
    } else {
      this.returnToMenu();
    }

    requestAnimationFrame(this.loop);
  }

  private async bootPk() {
    const root = document.getElementById('app')!;
    try {
      const { createGameSdkFromConfig, RESULT_RULE_CODES } = await import('./net/whackSdk');
      const sdk = await createGameSdkFromConfig({
        root,
        orientation: 'landscape',
        requireCommunityRoom: true,
        game: {
          prepare: (context) => this.preparePk(context, RESULT_RULE_CODES.SCORE),
          start: (context) => this.startPk(context, RESULT_RULE_CODES.SCORE, () => sdk.reconnect()),
          stop: () => this.stopPk(),
        },
        onMessage: ({ type, roundId, senderId, payload }) => {
          if (type === PK_EVENT && this.pk && roundId === this.pk.id) this.pk.round.receive(senderId, payload);
        },
        onError: (error, operation) => {
          console.warn(`[WhackGameSDK] ${operation}: ${error.message}`);
          if (operation !== 'startGame' && operation !== 'prepareGame') return;
          const waiting = root.querySelector('.whack-settlement[data-status="waiting"]');
          const title = waiting?.querySelector('.whack-settlement-status');
          const message = waiting?.querySelector('.whack-settlement-message');
          if (title) title.textContent = '本局未能完成';
          if (message) {
            message.setAttribute('role', 'alert');
            message.textContent = error instanceof PkRoundError ? error.message : '启动或同步对战失败。';
          }
        },
      });
      sdk.start();
      if (SANDBOX_ENABLED) this.addPkSandboxEntry(root);
    } catch (error) {
      console.error(error);
      const message = document.createElement('p');
      message.className = 'pk-start-error';
      message.textContent = '游戏大厅加载失败，请重新进入房间。';
      root.append(message);
    }
  }

  private preparePk(context: RoundContext, scoreType: string) {
    if (this.sandboxStage) this.leavePkSandbox();
    const { localSlot, players, resultRules } = context.payload;
    const blue = players?.[0];
    const orange = players?.[1];
    if ((localSlot !== 0 && localSlot !== 1) || !blue?.id || !orange?.id || blue.id === orange.id) {
      throw new PkRoundError('PK 需要两个有效的真人席位。');
    }
    if (resultRules?.length !== 1 || resultRules[0].rule_code !== scoreType) {
      throw new PkRoundError('PK 房间需要配置一项 SCORE 结算规则。');
    }
    const round = new WhackPkRound(context.roundId, [blue, orange], localSlot, this.getPlayableSkin());
    context.container.append(this.shell);
    this.renderer.loadMap(PK_MAP.id);
    this.renderer.renderMenuBackdrop(PK_MAP.theme, 0);
    this.myPlayerId = round.playerId;
    this.mode = 'pk_select';
    this.lastCountdownBeep = 11;
    this.sound.setBattleUrgent(false);
    const updateSelection = this.ui.showPkSelection(round.localTeam, round.selectedSkin, (skin) => {
      if (performance.now() >= round.selectionEndsAt) return;
      this.sound.unlock();
      round.selectedSkin = skin;
    });
    this.pk = { id: context.roundId, round, updateSelection, guide: new PkGuide() };
  }

  private startPk(context: RoundPlayContext, scoreType: string, reconnect: () => void) {
    const pk = this.pk;
    if (pk?.id !== context.roundId) return Promise.reject(new Error('PK 选角界面尚未准备好。'));
    pk.round.start(performance.now(), context.send, reconnect);
    pk.updateSelection(10, true, '倒计时结束后自动开战');
    this.sound.setBgmMode('lobby');
    return new Promise<void>((resolve, reject) => {
      this.pkPlay = { reportScore: (score) => context.finish({ scores: [{ type: scoreType, score }] }), resolve, reject };
    });
  }

  private stopPk() {
    this.pkPlay?.resolve();
    this.pkPlay = undefined;
    this.pk = undefined;
    this.pkStatus = undefined;
    this.latestSnap = null;
    this.mode = 'pk_lobby';
    this.input.unbindControls();
    this.uiRoot.replaceChildren();
    this.shell.remove();
    this.sound.setBgmMode('none');
  }

  private addPkSandboxEntry(root: HTMLElement) {
    const toolbar = root.querySelector('.whack-duel-toolbar');
    const sdkShell = toolbar?.closest('.whack-sdk');
    if (!toolbar || !sdkShell) return;
    toolbar.classList.add('sandbox-lobby-toolbar');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'whack-sdk-button sandbox-lobby-button';
    button.textContent = '武器沙盒';
    button.addEventListener('click', () => {
      if (this.mode !== 'pk_lobby') return;
      const stage = document.createElement('div');
      stage.className = 'whack-sdk-game sandbox-stage';
      stage.append(this.shell);
      sdkShell.append(stage);
      this.sandboxStage = stage;
      this.startSandbox();
      this.renderer.resize();
    });
    toolbar.append(button);
  }

  private leavePkSandbox() {
    this.mode = 'pk_lobby';
    this.localWorld = null;
    this.latestSnap = null;
    this.input.unbindControls();
    this.uiRoot.replaceChildren();
    this.shell.remove();
    this.sandboxStage?.remove();
    this.sandboxStage = undefined;
    this.sound.setBgmMode('none');
  }

  private renderPk(now: number, dt: number) {
    const pk = this.pk;
    if (!pk) return;
    const { round, updateSelection } = pk;
    try {
      round.advance(now, this.input.getInput());
      if (!round.world) {
        this.renderer.renderMenuBackdrop(PK_MAP.theme, dt);
        if (Number.isFinite(round.selectionEndsAt)) {
          const seconds = Math.max(0, Math.ceil((round.selectionEndsAt - now) / 1000));
          updateSelection(seconds, seconds > 0, seconds > 0 ? '倒计时结束后自动开战' : '正在同步对手角色…');
        }
        return;
      }

      if (this.mode === 'pk_select') {
        this.mode = 'pk_playing';
        pk.updateGuide = this.mountControls(false).updatePkGuide;
        this.sound.setBgmMode('battle');
      }
      const snap = round.world.getSnapshot(false);
      this.latestSnap = snap;
      this.renderer.applySnapshot(snap, (ev) => this.handleSoundEvent(ev), this.myPlayerId);
      const localPlayer = round.getPredictedLocalPlayer();
      const renderSnap = localPlayer
        ? { ...snap, players: snap.players.map((player) => player.id === localPlayer.id ? localPlayer : player) }
        : snap;
      this.renderer.renderWorld(renderSnap, this.myPlayerId, dt);
      this.ui.updateHUD(snap, this.myPlayerId, this.sound.isMuted());
      pk.updateGuide?.(pk.guide.update(snap, this.myPlayerId, round.synchronizing));
      this.checkBattleCountdown(snap);
      if (this.pkStatus) this.pkStatus.hidden = !round.synchronizing;
      if (round.score !== undefined) this.pkPlay?.reportScore(round.score);
    } catch (error) {
      this.pkPlay?.reject(error);
    }
  }

  private getPlayableSkin(): SkinId {
    return this.profile.selectedSkin || 'duck';
  }

  private returnToMenu() {
    this.mode = 'menu';
    this.localWorld = null;
    this.latestSnap = null;
    this.input.unbindControls();
    this.sound.setBgmMode('lobby');
    this.ui.showMenu(this.profile, this.sound.isMuted());
  }

  private startSoloMatch() {
    this.myPlayerId = 'local_p1';
    this.lastCountdownBeep = 11;

    const skin = this.getPlayableSkin();
    const mapId = MAPS[0].id;
    const slots = GameWorld.createSinglePlayerSlots(this.profile.name, skin);
    this.localWorld = new GameWorld(mapId, slots);
    this.renderer.loadMap(mapId);

    const initSnap = this.localWorld.getSnapshot(true);
    this.latestSnap = initSnap;
    this.renderer.applySnapshot(initSnap);

    this.mode = 'solo_playing';
    this.mountControls();
    this.sound.setBgmMode('battle');
  }

  private startSandbox() {
    if (!SANDBOX_ENABLED) return;
    this.sound.unlock();
    this.myPlayerId = 'local_p1';
    this.accumulator = 0;
    const world = createSandboxWorld(this.myPlayerId, this.profile.name, this.getPlayableSkin());
    this.localWorld = world;
    this.renderer.loadMap(SANDBOX_MAP);
    this.latestSnap = world.getSnapshot(true);
    this.renderer.applySnapshot(this.latestSnap);
    this.mode = 'sandbox_playing';
    this.mountControls(true, {
      weapon: world.players[0].weapon,
      onWeaponChange: (weapon) => world.equipSandboxWeapon(this.myPlayerId, weapon),
    });
    this.sound.setBattleUrgent(false);
    this.sound.setBgmMode('battle');
  }

  private mountControls(allowExit = true, sandbox?: SandboxControls) {
    this.input.reset();
    const els = this.ui.mountBattleHUD(this.sound.isMuted(), allowExit, sandbox);
    this.pkStatus = els.syncStatus;
    this.input.bindControls(els.joyZone, els.joyBase, els.joyKnob, els.jumpBtn, els.bombBtn,
      this.isRotated, els.onWeaponShortcut);
    return els;
  }

  private handleSoundEvent(ev: WorldEvent) {
    switch (ev.type) {
      case 'paint':
        this.sound.playPaint();
        break;
      case 'jump':
        this.sound.playJump(ev.wall);
        break;
      case 'bounce':
        this.sound.playBounce();
        break;
      case 'shoot':
        this.sound.playShoot(ev.weapon);
        break;
      case 'roller_pop':
        this.sound.playPaint();
        break;
      case 'pickup':
        this.sound.playPickup(ev.kind);
        break;
      case 'flag_hit':
        this.sound.playFlagHit(Math.abs(ev.progress) / Math.max(1, ev.maxProgress));
        break;
      case 'flag':
        this.sound.playFlagCapture();
        break;
      case 'bomb_throw':
        this.sound.playBombThrow();
        break;
      case 'bomb_bounce':
        this.sound.playBombBounce();
        break;
      case 'bomb':
        this.sound.playBomb();
        break;
      case 'kill':
        this.sound.playKill();
        break;
      case 'match_end': {
        this.sound.setBgmMode('none');
        const me = this.latestSnap?.players.find((p) => p.id === this.myPlayerId);
        const win = me ? ev.winner === me.team : ev.winner === 1;
        this.sound.playVictory(win);
        break;
      }
      default:
        break;
    }
  }

  private checkBattleCountdown(snap: WorldSnapshot) {
    if (snap.phase === 'playing') {
      const sec = Math.ceil(snap.timeLeft);
      if (sec <= 10 && sec > 0) {
        this.sound.setBattleUrgent(true);
        if (sec < this.lastCountdownBeep) {
          this.lastCountdownBeep = sec;
          this.sound.playTick();
        }
      }
    }
  }

  private updateSoloResult(snap: WorldSnapshot) {
    this.checkBattleCountdown(snap);
    if (snap.phase === 'finished') {
      this.mode = 'result';
      this.input.unbindControls();
      this.sound.setBgmMode('lobby');

      const me = snap.players.find((p) => p.id === this.myPlayerId) ?? snap.players[0];
      const isDraw = snap.winner === 0;
      const won = snap.winner === me.team;

      const sorted = [...snap.players].sort(
        (a, b) =>
          b.paintedTiles + b.kills * 18 + b.flagsCaptured * 12 -
          (a.paintedTiles + a.kills * 18 + a.flagsCaptured * 12)
      );
      const isMvp = sorted[0]?.id === me.id;
      const reward = applyMatchReward(this.profile, won, isDraw, isMvp);

      this.ui.showResult(snap, this.myPlayerId, reward.pointsDelta);
    }
  }

  private loop = (now: number) => {
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;

    if (this.mode === 'pk_select' || this.mode === 'pk_playing') {
      this.renderPk(now, dt);
    } else if (this.mode === 'menu') {
      const theme = getMapById(this.profile.selectedMapId).theme;
      this.renderer.renderMenuBackdrop(theme, dt);
      this.ui.tickPreview(dt);
    } else if ((this.mode === 'solo_playing' || this.mode === 'sandbox_playing') && this.localWorld) {
      const playerInput = this.input.getInput();
      this.localWorld.setPlayerInput(this.myPlayerId, playerInput);

      // 固定 60Hz 物理步进，防止高刷屏/低帧率手机物理速度飘移
      this.accumulator += dt;
      const fixedDt = 1 / 60;
      while (this.accumulator >= fixedDt) {
        this.localWorld.step(fixedDt);
        this.accumulator -= fixedDt;
      }

      const snap = this.localWorld.getSnapshot(false);
      this.latestSnap = snap;
      this.renderer.applySnapshot(snap, (ev) => this.handleSoundEvent(ev), this.myPlayerId);
      this.renderer.renderWorld(snap, this.myPlayerId, dt);
      this.ui.updateHUD(snap, this.myPlayerId, this.sound.isMuted());
      if (this.mode === 'solo_playing') this.updateSoloResult(snap);
    } else if (this.mode === 'result' && this.latestSnap) {
      this.renderer.renderWorld(this.latestSnap, this.myPlayerId, dt);
      this.ui.tickPreview(dt);
    }

    requestAnimationFrame(this.loop);
  };
}

new ColorClashApp();
