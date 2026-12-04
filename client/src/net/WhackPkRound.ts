import { GameWorld, MATCH_DURATION, type SlotSetup } from '@shared/engine/GameWorld';
import { MAPS } from '@shared/maps';
import { SKINS } from '@shared/skins';
import type { PlayerInput, SkinId } from '@shared/types';

export const PK_EVENT = 'color.pk.v2';
export const PK_MAP = MAPS[0];
const SELECTION_MS = 10_000;
const TICK_MS = 1000 / 60;
const MATCH_TICKS = MATCH_DURATION * 60;
const BATCH_TICKS = 3;
const BATCH_COUNT = MATCH_TICKS / BATCH_TICKS;
const PLAYOUT_MS = 115;
const MAX_AHEAD = 36;
const MAX_PREDICTION_TICKS = 18;
const REPAIR_BATCH_COUNT = 2 * MAX_AHEAD / BATCH_TICKS;
const REPAIR_DELAY = 300;
const REPAIR_INTERVAL = 750;
const SYNC_TIMEOUT = 12_000;
const PICK = -1;
const FINAL = -2;
const INPUT_SYMBOLS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz01234567';
const NEUTRAL = 7;

type Seat = 0 | 1;
type Pair<T> = [T, T];
type WireMessage = [number, string] | ['p' | 'r', number] | ['f', string] | ['b', number, string];

export interface PkPlayer { id: string; name?: string }
export class PkRoundError extends Error {}

/** Both seats advance the same world once the inputs for a tick are known. */
export class WhackPkRound {
  public world?: GameWorld;
  public score?: number;
  public synchronizing = false;
  public selectionEndsAt = Infinity;
  public readonly localTeam: 1 | 2;
  public readonly playerId: string;

  private readonly remoteSeat: Seat;
  private readonly picks: Pair<number | undefined> = [undefined, undefined];
  private readonly batches: Pair<number[][]> = [[], []];
  private readonly sentBatches: string[] = [];
  private readonly captured: number[] = [];
  private capturedTicks = 0;
  private lastInput = NEUTRAL;
  private sampleAt = 0;
  private playAt = 0;
  private send?: (packet: WireMessage) => void;
  private reconnect?: () => void;
  private pendingRepair?: number;
  private replyAt = 0;
  private need?: number;
  private blockedAt = 0;
  private retryAt = 0;
  private final?: string;
  private remoteFinal?: string;
  private revealAt = 0;

  constructor(
    private readonly roundId: string,
    private readonly players: Pair<PkPlayer>,
    private readonly localSeat: Seat,
    public selectedSkin: SkinId,
  ) {
    this.remoteSeat = localSeat === 0 ? 1 : 0;
    this.localTeam = localSeat === 0 ? 1 : 2;
    this.playerId = players[localSeat].id;
  }

  public start(now: number, send: (type: string, payload: unknown) => void, reconnect: () => void) {
    this.selectionEndsAt = now + SELECTION_MS;
    this.send = (packet) => send(PK_EVENT, packet);
    this.reconnect = reconnect;
  }

  public receive(senderId: string | undefined, message: unknown) {
    if (senderId !== this.players[this.remoteSeat].id || !Array.isArray(message)) return;
    const [kind, value, data] = message;
    if (kind === 'p' && message.length === 2 && Number.isInteger(value) && SKINS[value]) {
      this.picks[this.remoteSeat] ??= value;
    } else if (kind === 'f' && message.length === 2 && typeof value === 'string' && /^[a-z0-9]{1,7}$/.test(value)) {
      this.remoteFinal ??= value;
    } else if (kind === 'r' && message.length === 2 && (value === PICK || value === FINAL || isBatchIndex(value))) {
      this.pendingRepair = value;
    } else if (message.length === 2 && isBatchIndex(kind)) {
      this.receiveBatch(kind, value);
    } else if (kind === 'b' && message.length === 3 && isBatchIndex(value) && typeof data === 'string' &&
      data.length < REPAIR_BATCH_COUNT * 2 * BATCH_TICKS) {
      data.split('.').forEach((batch, offset) => this.receiveBatch(value + offset, batch));
    }
  }

  public advance(now: number, input: PlayerInput) {
    if (!this.send || now < this.selectionEndsAt) return;

    if (this.picks[this.localSeat] === undefined) {
      const pick = Math.max(0, SKINS.findIndex((skin) => skin.id === this.selectedSkin));
      this.picks[this.localSeat] = pick;
      this.transmit(['p', pick]);
    }
    this.replyToRepair(now);
    if (!this.world) {
      if (this.picks[this.remoteSeat] === undefined) {
        this.waitFor(PICK, now);
        return;
      }
      this.clearWait();
      this.world = this.beginBattle(now);
    }

    const world = this.world;
    if (world.phase === 'playing') {
      this.captureInputs(now, input, world.tick);
      const ticksDue = Math.min(world.tick + 8, Math.floor((now - this.playAt) / TICK_MS) + 1);
      while (world.tick < ticksDue && world.phase === 'playing') {
        const batchIndex = Math.floor(world.tick / BATCH_TICKS);
        const remote = this.batches[this.remoteSeat][batchIndex];
        const local = this.batches[this.localSeat][batchIndex];
        if (!remote) {
          this.waitFor(batchIndex, now);
          break;
        }
        if (!local) break;
        if (this.need !== undefined && now - this.blockedAt > 35) {
          this.playAt = now - world.tick * TICK_MS + 25;
          this.clearWait();
          break;
        }
        this.clearWait();
        const offset = world.tick % BATCH_TICKS;
        world.setPlayerInput(this.players[this.localSeat].id, decodeInput(local[offset]));
        world.setPlayerInput(this.players[this.remoteSeat].id, decodeInput(remote[offset]));
        world.step(1 / 60);
      }
    }

    if (world.phase === 'settling') {
      if (!this.final) {
        this.final = hashBytes(world.tileOwners);
        this.transmit(['f', this.final]);
        this.revealAt = now;
      }
      if (!this.remoteFinal) {
        this.waitFor(FINAL, now);
      } else {
        if (this.remoteFinal !== this.final) throw new PkRoundError('双方占领结果不一致，成绩未提交。');
        this.clearWait();
      }
      const revealTicks = Math.min(8, Math.floor((now - this.revealAt) / TICK_MS));
      if (revealTicks < 1) return;
      this.revealAt += revealTicks * TICK_MS;
      for (let i = 0; i < revealTicks && world.phase === 'settling'; i++) {
        // Keep answering repair requests during the existing end-of-match reveal.
        if (this.remoteFinal || world.settlingTimer > 1 / 60) world.step(1 / 60);
      }
    }
    if (world.phase === 'finished') this.score = occupationPercent(world, this.localTeam);
  }

  public getPredictedLocalPlayer() {
    const world = this.world;
    if (world?.phase !== 'playing' || this.capturedTicks <= world.tick) return;

    const pendingInputs: PlayerInput[] = [];
    const through = Math.min(this.capturedTicks, world.tick + MAX_PREDICTION_TICKS);
    for (let tick = world.tick; tick < through; tick++) {
      const batch = this.batches[this.localSeat][Math.floor(tick / BATCH_TICKS)] ?? this.captured;
      pendingInputs.push(decodeInput(batch[tick % BATCH_TICKS]));
    }
    return world.predictPlayerMovement(this.playerId, pendingInputs, 1 / 60);
  }

  private beginBattle(now: number) {
    const slots = this.players.flatMap((player, index) => {
      const team = (index + 1) as 1 | 2;
      const slot = index * 3;
      const botSkins: Pair<SkinId> = ['frog', 'octo'];
      const human: SlotSetup = {
        slotIndex: slot, id: player.id, name: player.name || `玩家 ${team}`, team,
        isBot: false, skin: SKINS[this.picks[index]!].id,
      };
      return [human, ...botSkins.map((skin, bot) => ({
        slotIndex: slot + 1 + bot, id: `pk-bot-${team}-${bot}`, name: bot === 0 ? '小浪花' : '涂鸦侠',
        team, isBot: true, skin,
      }))];
    });
    const world = new GameWorld(PK_MAP.id, slots, seededRandom(this.roundId));
    world.startImmediately();
    this.sampleAt = now;
    this.playAt = now + PLAYOUT_MS;
    return world;
  }

  private captureInputs(now: number, input: PlayerInput, tick: number) {
    const due = Math.min(MATCH_TICKS, tick + MAX_AHEAD, Math.floor((now - this.sampleAt) / TICK_MS) + 1);
    while (this.capturedTicks < due) {
      const latest = this.capturedTicks === due - 1;
      if (latest) this.lastInput = encodeInput(input);
      this.captured.push(this.lastInput);
      this.capturedTicks++;
      if (this.captured.length === BATCH_TICKS) {
        const index = this.sentBatches.length;
        const packed = packBatch(this.captured);
        this.sentBatches.push(packed);
        this.batches[this.localSeat][index] = this.captured.splice(0);
        this.transmit([index, packed]);
      }
    }
    // Discard elapsed sampling time during a stall, so recovered controls aren't queued seconds ahead.
    if (due === tick + MAX_AHEAD && now - this.sampleAt > due * TICK_MS) {
      this.sampleAt = now - (due - 1) * TICK_MS;
    }
  }

  private receiveBatch(index: number, packed: unknown) {
    if (index >= BATCH_COUNT || this.batches[this.remoteSeat][index] || typeof packed !== 'string') return;
    const batch = unpackBatch(packed);
    if (batch) this.batches[this.remoteSeat][index] = batch;
  }

  private waitFor(needed: number, now: number) {
    if (this.need !== needed) {
      this.need = needed;
      this.blockedAt = now;
      this.retryAt = now + REPAIR_DELAY;
    }
    if (now - this.blockedAt >= SYNC_TIMEOUT) throw new PkRoundError('对战同步超时，成绩未提交。');
    if (now >= this.retryAt) {
      this.synchronizing = true;
      this.retryAt = now + REPAIR_INTERVAL;
      this.reconnect?.();
      this.transmit(['r', needed]);
    }
  }

  private clearWait() {
    this.need = undefined;
    this.synchronizing = false;
  }

  private replyToRepair(now: number) {
    const needed = this.pendingRepair;
    if (needed === undefined || now < this.replyAt) return;
    this.pendingRepair = undefined;
    this.replyAt = now + REPAIR_DELAY;
    const pick = this.picks[this.localSeat];
    if (needed === PICK && pick !== undefined) this.transmit(['p', pick]);
    else if (needed === FINAL && this.final !== undefined) this.transmit(['f', this.final]);
    else if (needed >= 0 && needed < this.sentBatches.length) {
      this.transmit(['b', needed, this.sentBatches.slice(needed, needed + REPAIR_BATCH_COUNT).join('.')]);
    }
  }

  private transmit(packet: WireMessage) {
    try {
      this.send?.(packet);
    } catch {
      // The retained input batch can be recovered after the SDK has rejoined WIM.
      this.reconnect?.();
    }
  }
}

function isBatchIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < BATCH_COUNT;
}

function encodeInput(input: PlayerInput) {
  return Math.round(input.moveX * 7) + 7 + (input.jump ? 15 : 0) + (input.bomb ? 30 : 0);
}

function decodeInput(value: number): PlayerInput {
  return { moveX: (value % 15 - 7) / 7, jump: Math.floor(value / 15) % 2 === 1, bomb: value >= 30 };
}

function packBatch(batch: number[]) {
  let text = INPUT_SYMBOLS[batch[0]];
  for (let i = 1; i < BATCH_TICKS; i++) {
    if (batch[i] !== batch[i - 1]) text += `${i}${INPUT_SYMBOLS[batch[i]]}`;
  }
  return text;
}

function unpackBatch(text: string) {
  if (!text.length || text.length > 2 * BATCH_TICKS - 1 || text.length % 2 === 0) return;
  const first = INPUT_SYMBOLS.indexOf(text[0]);
  if (first < 0) return;
  const batch = Array<number>(BATCH_TICKS).fill(first);
  let last = 0;
  for (let i = 1; i < text.length; i += 2) {
    const offset = Number(text[i]);
    const value = INPUT_SYMBOLS.indexOf(text[i + 1]);
    if (!Number.isInteger(offset) || offset <= last || offset >= BATCH_TICKS || value < 0) return;
    batch.fill(value, offset);
    last = offset;
  }
  return batch;
}

function hashBytes(bytes: Iterable<number>) {
  let hash = 2166136261;
  for (const byte of bytes) hash = Math.imul(hash ^ byte, 16777619);
  return (hash >>> 0).toString(36);
}

function seededRandom(roundId: string) {
  let state = parseInt(hashBytes(new TextEncoder().encode(roundId)), 36) || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x100000000;
  };
}

function occupationPercent(world: GameWorld, team: 1 | 2) {
  const painted = world.blueTiles + world.orangeTiles;
  if (painted === 0) return 0;
  const blue = Math.round((world.blueTiles / painted) * 100);
  return team === 1 ? blue : 100 - blue;
}
