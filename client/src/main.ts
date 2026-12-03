import './style.css';
import { GameWorld } from '@shared/engine/GameWorld';
import { getMapById, MAPS } from '@shared/maps';
import type { RoomState, SkinId, WorldEvent, WorldSnapshot } from '@shared/types';
import { SoundEngine } from './audio/SoundEngine';
import { TouchController } from './input/TouchController';
import { NetClient } from './net/NetClient';
import { preloadCharacterSprites } from './render/AvatarRenderer';
import { GameRenderer } from './render/GameRenderer';
import { applyMatchReward, loadProfile, saveProfile } from './storage';
import { UIManager } from './ui/UIManager';

type AppMode = 'menu' | 'multi_entry' | 'lobby' | 'solo_playing' | 'net_playing' | 'result';

class ColorClashApp {
  private profile = loadProfile();
  private renderer: GameRenderer;
  private sound: SoundEngine;
  private input: TouchController;
  private ui: UIManager;
  private net: NetClient;

  private mode: AppMode = 'menu';
  private localWorld: GameWorld | null = null;
  private latestSnap: WorldSnapshot | null = null;
  private myPlayerId = 'local_p1';
  private currentRoom: RoomState | null = null;
  private resultShownForMatch = false;
  private lastCountdownBeep = 11;

  private lastFrameTime = performance.now();
  private accumulator = 0;
  private netInputTimer = 0;

  constructor() {
    const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
    const uiRoot = document.getElementById('ui-root') as HTMLElement;

    preloadCharacterSprites();
    this.renderer = new GameRenderer(canvas);
    this.sound = new SoundEngine(this.profile.muted);
    this.input = new TouchController(() => this.sound.unlock());

    this.ui = new UIManager(uiRoot, {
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
      onOpenMultiplayer: () => {
        this.sound.unlock();
        this.mode = 'multi_entry';
        this.ui.showMultiplayerEntry();
      },
      onCreateRoom: () => {
        this.connectAndRun(() => {
          this.net.createRoom(this.profile.name, this.getPlayableSkin(), MAPS[0].id);
        });
      },
      onJoinRoom: (code) => {
        this.connectAndRun(() => {
          this.net.joinRoom(code, this.profile.name, this.getPlayableSkin());
        });
      },
      onSwitchSlot: (slotIndex) => this.net.switchSlot(slotIndex),
      onRoomStartMatch: () => this.net.startMatch(),
      onLeaveRoom: () => {
        this.net.leaveRoom();
        this.currentRoom = null;
        this.returnToMenu();
      },
      onExitMatch: () => {
        if (this.mode === 'net_playing') {
          this.net.leaveRoom();
          this.currentRoom = null;
        }
        this.returnToMenu();
      },
      onPlayAgain: () => {
        if (this.currentRoom) {
          this.mode = 'lobby';
          this.sound.setBgmMode('lobby');
          this.ui.showRoomLobby(this.currentRoom, this.net.playerId);
        } else {
          this.startSoloMatch();
        }
      },
    });

    this.net = new NetClient({
      onConnect: (pid) => {
        this.myPlayerId = pid;
      },
      onDisconnect: () => {
        if (this.mode === 'lobby' || this.mode === 'net_playing') {
          this.currentRoom = null;
          this.returnToMenu('与联机服务器断开连接');
        }
      },
      onRoomState: (room) => {
        this.currentRoom = room;
        if (this.mode !== 'net_playing' && this.mode !== 'result') {
          this.mode = 'lobby';
          this.ui.showRoomLobby(room, this.net.playerId);
        }
      },
      onRoomError: (msg) => {
        this.mode = 'multi_entry';
        this.ui.showMultiplayerEntry(msg);
      },
      onMatchStarted: (mapId, _slotIdx, snap) => {
        this.startNetMatch(mapId, snap);
      },
      onSnapshot: (snap) => {
        if (this.mode !== 'net_playing') return;
        this.latestSnap = snap;
        this.renderer.applySnapshot(snap, (ev) => this.handleSoundEvent(ev), this.myPlayerId);
        this.checkCountdownAndResult(snap, true);
      },
      onRoomClosed: (reason) => {
        this.currentRoom = null;
        this.returnToMenu(reason);
      },
    });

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

    // 支持邀请链接 ?room=XXXX 直接加入 2V2 房间
    const urlRoom = new URLSearchParams(window.location.search).get('room');
    if (urlRoom) {
      this.mode = 'multi_entry';
      this.ui.showMultiplayerEntry('正在加入好友的 2V2 房间...');
      this.connectAndRun(() => {
        this.net.joinRoom(urlRoom, this.profile.name, this.getPlayableSkin());
      });
    } else {
      this.returnToMenu();
    }

    requestAnimationFrame(this.loop);
  }

  private getPlayableSkin(): SkinId {
    return this.profile.selectedSkin || 'duck';
  }

  private connectAndRun(action: () => void) {
    this.net
      .connect()
      .then(action)
      .catch((err: Error) => {
        this.mode = 'multi_entry';
        this.ui.showMultiplayerEntry(err.message);
      });
  }

  private returnToMenu(notice?: string) {
    this.mode = 'menu';
    this.localWorld = null;
    this.latestSnap = null;
    this.input.reset();
    this.sound.setBgmMode('lobby');
    this.ui.showMenu(this.profile, this.sound.isMuted(), notice);
  }

  private startSoloMatch() {
    this.currentRoom = null;
    this.myPlayerId = 'local_p1';
    this.resultShownForMatch = false;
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

  private startNetMatch(mapId: string, snap: WorldSnapshot) {
    this.localWorld = null;
    this.myPlayerId = this.net.playerId;
    this.resultShownForMatch = false;
    this.lastCountdownBeep = 11;

    this.renderer.loadMap(mapId);
    this.latestSnap = snap;
    this.renderer.applySnapshot(snap);

    this.mode = 'net_playing';
    this.mountControls();
    this.sound.setBgmMode('battle');
  }

  private mountControls() {
    this.input.reset();
    const els = this.ui.mountBattleHUD(this.sound.isMuted());
    this.input.bindControls(els.joyZone, els.joyBase, els.joyKnob, els.jumpBtn, els.bombBtn);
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

  private checkCountdownAndResult(snap: WorldSnapshot, isMultiplayer: boolean) {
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

    if (snap.phase === 'finished' && !this.resultShownForMatch) {
      this.resultShownForMatch = true;
      this.mode = 'result';
      this.input.reset();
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

      this.ui.showResult(snap, this.myPlayerId, reward.pointsDelta, isMultiplayer);
    }
  }

  private loop = (now: number) => {
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;

    if (this.mode === 'menu' || this.mode === 'multi_entry' || this.mode === 'lobby') {
      const theme = getMapById(this.profile.selectedMapId).theme;
      this.renderer.renderMenuBackdrop(theme, dt);
      this.ui.tickPreview(dt);
    } else if (this.mode === 'solo_playing' && this.localWorld) {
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
      this.checkCountdownAndResult(snap, false);
    } else if (this.mode === 'net_playing' && this.latestSnap) {
      this.netInputTimer += dt;
      if (this.netInputTimer >= 1 / 30) {
        this.netInputTimer = 0;
        this.net.sendInput(this.input.getInput());
      }
      this.renderer.renderWorld(this.latestSnap, this.myPlayerId, dt);
      this.ui.updateHUD(this.latestSnap, this.myPlayerId, this.sound.isMuted());
    } else if (this.mode === 'result' && this.latestSnap) {
      this.renderer.renderWorld(this.latestSnap, this.myPlayerId, dt);
      this.ui.tickPreview(dt);
    }

    requestAnimationFrame(this.loop);
  };
}

new ColorClashApp();
