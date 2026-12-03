import type { WeaponType } from '@shared/types';

export type BgmMode = 'none' | 'lobby' | 'battle';

/**
 * 多轨 Web Audio API 电子音乐 & 卡通音效引擎
 * - lobby 模式：轻松明快的 Chill Synth-Pop 电子音乐（108 BPM，温暖电钢和弦 + 轻盈律动）
 * - battle 模式：高燃激烈快节奏 Electro-Arcade 对抗电子音乐（148 BPM，电子鼓组 + 律动贝斯 + 竞技主旋律，最后10秒自动提速冲刺）
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private explosionNoiseBuffer: AudioBuffer | null = null;
  private muted = false;

  private bgmMode: BgmMode = 'none';
  private bgmUrgent = false;
  private bgmTimer: number | null = null;
  private bgmStep = 0;
  private lastPaintSoundAt = 0;

  constructor(initialMuted = false) {
    this.muted = initialMuted;
  }

  public unlock() {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
        this.noiseBuffer = this.createNoiseBuffer(this.ctx, 0.25);
        this.explosionNoiseBuffer = this.createNoiseBuffer(this.ctx, 1.25);
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (!this.muted && this.bgmMode !== 'none' && this.bgmTimer === null) {
      this.startLoop();
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(mute: boolean) {
    this.muted = mute;
    if (mute) {
      this.stopLoop();
    } else if (this.bgmMode !== 'none') {
      this.unlock();
      this.startLoop();
    }
  }

  public setBgmMode(mode: BgmMode) {
    if (this.bgmMode === mode && this.bgmTimer !== null) return;
    this.bgmMode = mode;
    this.bgmUrgent = false;
    this.bgmStep = 0;
    this.stopLoop();
    if (!this.muted && mode !== 'none') {
      this.startLoop();
    }
  }

  public setBattleUrgent(urgent: boolean) {
    if (this.bgmMode !== 'battle' || this.bgmUrgent === urgent) return;
    this.bgmUrgent = urgent;
    if (!this.muted) {
      this.stopLoop();
      this.startLoop();
    }
  }

  private stopLoop() {
    if (this.bgmTimer !== null) {
      window.clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
  }

  private startLoop() {
    this.stopLoop();
    if (this.muted || this.bgmMode === 'none') return;

    // 16分音符步进毫秒数：lobby = 108 BPM (~139ms)，battle = 148 BPM (~101ms)，最后10秒加速至 166 BPM (~90ms)
    const stepMs =
      this.bgmMode === 'lobby' ? 139 : this.bgmUrgent ? 90 : 101;

    this.bgmTimer = window.setInterval(() => {
      if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime + 0.01;
      if (this.bgmMode === 'lobby') {
        this.tickLobbyBgm(this.bgmStep, now);
      } else if (this.bgmMode === 'battle') {
        this.tickBattleBgm(this.bgmStep, now);
      }
      this.bgmStep = (this.bgmStep + 1) % 64;
    }, stepMs);
  }

  /**
   * 轻松明快的 Chill 电子大厅音乐（C大调流行进行 Cmaj7 -> Am7 -> Fmaj7 -> G6）
   */
  private tickLobbyBgm(step: number, now: number) {
    const bar = Math.floor(step / 16) % 4;
    const beat = step % 16;

    // 柔和电钢和弦铺底（每小节开头与第10拍轻弹）
    const chords = [
      [261.63, 329.63, 392.0, 493.88], // Cmaj7
      [220.0, 261.63, 329.63, 392.0], // Am7
      [174.61, 220.0, 261.63, 329.63], // Fmaj7
      [196.0, 246.94, 293.66, 329.63], // G6
    ];
    const bassRoots = [130.81, 110.0, 87.31, 98.0];

    if (beat === 0 || beat === 10) {
      const dur = beat === 0 ? 0.55 : 0.35;
      for (const freq of chords[bar]) {
        this.synthNote(freq, 'sine', dur, 0.022, now, 1800);
      }
    }

    // 温暖弹性低音
    if (beat === 0 || beat === 6 || beat === 12) {
      this.synthNote(bassRoots[bar], 'triangle', 0.24, 0.055, now, 600);
    }

    // 轻快俏皮的电子气泡主旋律（64步循环）
    const lobbyLead: (number | 0)[] = [
      523.25, 0, 659.25, 0, 783.99, 0, 659.25, 0, 587.33, 0, 523.25, 0, 0, 0, 392.0, 0,
      440.0, 0, 523.25, 0, 659.25, 0, 587.33, 0, 523.25, 0, 0, 0, 440.0, 0, 0, 0,
      523.25, 0, 659.25, 0, 880.0, 0, 783.99, 0, 659.25, 0, 523.25, 0, 0, 0, 587.33, 0,
      659.25, 0, 587.33, 0, 523.25, 0, 493.88, 0, 392.0, 0, 440.0, 0, 493.88, 0, 0, 0,
    ];
    const note = lobbyLead[step];
    if (note > 0) {
      this.synthNote(note, 'triangle', 0.18, 0.036, now, 2400);
    }

    // 轻柔 Lo-Fi 电子节奏鼓点
    if (beat === 0 || beat === 10) {
      this.kick(now, 0.09, 110);
    }
    if (beat === 4 || beat === 12) {
      this.hihat(now, 0.022, 0.035);
    }
    if (beat % 4 === 2) {
      this.hihat(now, 0.014, 0.025);
    }
  }

  /**
   * 对抗激烈、快节奏的竞技电子音乐（E小调高燃 Electro-Arcade：Em -> C -> D -> B7）
   */
  private tickBattleBgm(step: number, now: number) {
    const bar = Math.floor(step / 16) % 4;
    const beat = step % 16;

    // 1. 强劲四拍电子底鼓 Kick + 脆爽军鼓 Snare + 16分高速 Hi-Hat
    if (beat === 0 || beat === 4 || beat === 8 || beat === 12 || (bar === 3 && beat === 14)) {
      this.kick(now, 0.16, 155);
    }
    if (beat === 4 || beat === 12) {
      this.snare(now, 0.085);
    }
    if (beat % 2 === 1) {
      this.hihat(now, 0.028, 0.03);
    }

    // 2. 16分音符高速滚动电音贝斯（八度跳动，极强推进感！）
    const bassRoots = [82.41, 65.41, 73.42, 61.74]; // E2, C2, D2, B1
    const root = bassRoots[bar];
    const bassFreq = beat % 2 === 0 ? root : root * 2;
    this.synthNote(bassFreq, 'sawtooth', 0.075, 0.048, now, 950);

    // 3. 高燃对抗主旋律 Lead（方波 + 滤波，爽快带感不刺耳）
    const battleLead: (number | 0)[] = [
      659.25, 0, 783.99, 659.25, 987.77, 0, 880.0, 0, 783.99, 659.25, 739.99, 0, 659.25, 0, 493.88, 0,
      523.25, 0, 659.25, 523.25, 783.99, 0, 659.25, 0, 587.33, 523.25, 493.88, 0, 523.25, 0, 659.25, 0,
      587.33, 0, 739.99, 587.33, 880.0, 0, 783.99, 0, 739.99, 587.33, 659.25, 0, 739.99, 0, 880.0, 0,
      987.77, 0, 880.0, 783.99, 739.99, 0, 659.25, 0, 739.99, 0, 783.99, 0, 987.77, 0, 1174.66, 0,
    ];
    const leadNote = battleLead[step];
    if (leadNote > 0) {
      this.synthNote(leadNote, 'square', 0.095, 0.028, now, 2200);
    }

    // 4. 副轨高音琶音点缀（增强电音层次感）
    if (beat % 4 === 2) {
      const arps = [329.63, 261.63, 293.66, 369.99];
      this.synthNote(arps[bar] * 2, 'triangle', 0.08, 0.02, now, 2600);
    }
  }

  private synthNote(
    freq: number,
    type: OscillatorType,
    duration: number,
    volume: number,
    startTime: number,
    cutoffHz: number
  ) {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoffHz, startTime);

    gain.gain.setValueAtTime(0.001, startTime);
    gain.gain.linearRampToValueAtTime(volume, startTime + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0008, startTime + duration);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.015);
  }

  private kick(now: number, volume: number, startFreq: number) {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.09);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.12);
  }

  private snare(now: number, volume: number) {
    if (!this.ctx || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1800, now);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 0.09);
  }

  private hihat(now: number, volume: number, duration: number) {
    if (!this.ctx || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(6800, now);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(now);
    src.stop(now + duration + 0.01);
  }

  private createNoiseBuffer(ctx: AudioContext, durationSec = 0.25): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  // ===== 战斗与交互音效 =====

  public playPaint() {
    const nowMs = performance.now();
    if (nowMs - this.lastPaintSoundAt < 55) return;
    this.lastPaintSoundAt = nowMs;
    const freq = 460 + Math.random() * 220;
    this.sweep(freq, freq * 1.25, 'sine', 0.055, 0.05);
  }

  public playJump(wall = false) {
    this.sweep(wall ? 320 : 240, wall ? 640 : 520, 'sine', 0.12, 0.11);
  }

  public playBounce() {
    this.sweep(220, 880, 'triangle', 0.22, 0.15);
  }

  public playShoot(weapon: WeaponType) {
    if (weapon === 'cannon') {
      this.sweep(260, 90, 'sawtooth', 0.18, 0.11);
    } else if (weapon === 'spray') {
      this.sweep(520, 260, 'square', 0.08, 0.06);
    } else if (weapon === 'ricochet') {
      this.sweep(440, 820, 'sine', 0.09, 0.08);
    } else if (weapon === 'laser') {
      this.sweep(1240, 320, 'sawtooth', 0.15, 0.09);
    } else if (weapon === 'roller') {
      this.sweep(300, 140, 'triangle', 0.13, 0.09);
    } else {
      this.sweep(680, 380, 'triangle', 0.065, 0.06);
    }
  }

  public playPickup(kind: 'drop' | 'weapon') {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    if (kind === 'drop') {
      this.tone(523.25, 'sine', 0.09, 0.12, now);
      this.tone(783.99, 'sine', 0.14, 0.12, now + 0.07);
    } else {
      this.tone(440, 'triangle', 0.08, 0.1, now);
      this.tone(554.37, 'triangle', 0.08, 0.1, now + 0.06);
      this.tone(659.25, 'triangle', 0.14, 0.11, now + 0.12);
    }
  }

  public playFlagHit(ratio: number) {
    if (!this.ctx || this.muted) return;
    const freq = 420 + Math.max(0, Math.min(1, ratio)) * 340;
    this.tone(freq, 'triangle', 0.065, 0.085);
  }

  public playFlagCapture() {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, i) => this.tone(n, 'triangle', 0.16, 0.11, now + i * 0.055));
  }

  public playBombThrow() {
    this.sweep(340, 620, 'sine', 0.11, 0.1);
  }

  public playBombBounce() {
    this.sweep(280, 180, 'triangle', 0.07, 0.08);
  }

  /**
   * 四层复合真实炸弹爆炸音效：
   * 1. 瞬态冲击爆裂声 (Crack)
   * 2. 超低频胸腔震荡冲击波 (Sub-Bass Punch)
   * 3. 动态低通轰鸣余震尾音 (Filtered Rumble Tail)
   * 4. 中高频碎屑飞溅颗粒感 (Debris Burst)
   */
  public playBomb() {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const buf = this.explosionNoiseBuffer ?? this.noiseBuffer;

    // 主输出限幅保护（浑厚不破音）
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.85, now);
    master.connect(ctx.destination);

    // 1. 瞬间爆裂冲击（清脆猛烈的起爆声）
    if (buf) {
      const crackSrc = ctx.createBufferSource();
      crackSrc.buffer = buf;
      const crackFilter = ctx.createBiquadFilter();
      crackFilter.type = 'bandpass';
      crackFilter.frequency.setValueAtTime(1400, now);
      crackFilter.frequency.exponentialRampToValueAtTime(240, now + 0.11);
      crackFilter.Q.setValueAtTime(0.9, now);

      const crackGain = ctx.createGain();
      crackGain.gain.setValueAtTime(0.58, now);
      crackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);

      crackSrc.connect(crackFilter);
      crackFilter.connect(crackGain);
      crackGain.connect(master);
      crackSrc.start(now);
      crackSrc.stop(now + 0.15);
    }

    // 2. 超低频冲击波重低音（真实爆炸的沉闷冲击感）
    const subOsc = ctx.createOscillator();
    const subGain = ctx.createGain();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(135, now);
    subOsc.frequency.exponentialRampToValueAtTime(26, now + 0.34);
    subGain.gain.setValueAtTime(0.62, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    subOsc.connect(subGain);
    subGain.connect(master);
    subOsc.start(now);
    subOsc.stop(now + 0.45);

    // 3. 浑厚轰鸣余震尾音（动态低通噪声扫频，模拟真实空气冲击波与隆隆回响）
    if (buf) {
      const rumbleSrc = ctx.createBufferSource();
      rumbleSrc.buffer = buf;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(920, now);
      lp.frequency.exponentialRampToValueAtTime(115, now + 0.85);
      lp.Q.setValueAtTime(1.4, now);

      const rumbleGain = ctx.createGain();
      rumbleGain.gain.setValueAtTime(0.01, now);
      rumbleGain.gain.linearRampToValueAtTime(0.52, now + 0.025);
      rumbleGain.gain.exponentialRampToValueAtTime(0.001, now + 0.98);

      rumbleSrc.connect(lp);
      lp.connect(rumbleGain);
      rumbleGain.connect(master);
      rumbleSrc.start(now);
      rumbleSrc.stop(now + 1.05);

      // 4. 炸开后的颗粒感碎屑/爆浆飞溅声
      const debrisSrc = ctx.createBufferSource();
      debrisSrc.buffer = buf;
      const hp = ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.setValueAtTime(2200, now + 0.03);
      hp.frequency.exponentialRampToValueAtTime(650, now + 0.42);
      hp.Q.setValueAtTime(1.2, now);

      const debrisGain = ctx.createGain();
      debrisGain.gain.setValueAtTime(0.001, now);
      debrisGain.gain.linearRampToValueAtTime(0.22, now + 0.045);
      debrisGain.gain.exponentialRampToValueAtTime(0.001, now + 0.44);

      debrisSrc.connect(hp);
      hp.connect(debrisGain);
      debrisGain.connect(master);
      debrisSrc.start(now);
      debrisSrc.stop(now + 0.48);
    }
  }

  public playKill() {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    this.tone(740, 'square', 0.08, 0.07, now);
    this.tone(988, 'square', 0.12, 0.08, now + 0.07);
  }

  public playTick() {
    this.tone(880, 'sine', 0.04, 0.06);
  }

  public playVictory(win: boolean) {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = win ? [523.25, 659.25, 783.99, 1046.5] : [392, 349.2, 311.1, 261.6];
    notes.forEach((n, i) => this.tone(n, 'triangle', 0.24, 0.13, now + i * 0.11));
  }

  private tone(freq: number, type: OscillatorType, duration: number, volume: number, startTime?: number) {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const now = startTime ?? this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.01);
  }

  private sweep(startFreq: number, endFreq: number, type: OscillatorType, duration: number, volume: number) {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.01);
  }
}
