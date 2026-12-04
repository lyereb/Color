import { MATCH_DURATION } from '@shared/engine/GameWorld';
import { findFlagAimTarget } from '@shared/engine/flagTarget';
import type { WorldSnapshot } from '@shared/types';
import { WEAPON_MAP } from '@shared/weapons';

const OPENING_SECONDS = 5;
const FLAG_SECONDS = 3;
const CAPTURE_SECONDS = 2;

export type PkGuideCue = 'opening' | 'flag' | 'captured';

export class PkGuide {
  private flagShownAt?: number;
  private firstCaptureAt?: number;

  public update(snap: WorldSnapshot, playerId: string, synchronizing: boolean): PkGuideCue | undefined {
    if (snap.phase !== 'playing') return;
    const player = snap.players.find((p) => p.id === playerId);
    if (!player) return;

    const elapsed = MATCH_DURATION - snap.timeLeft;
    if (this.firstCaptureAt === undefined && snap.events.some((event) => event.type === 'flag' && event.team === player.team)) {
      this.firstCaptureAt = Math.max(elapsed, OPENING_SECONDS);
    }
    if (!player.alive || synchronizing) return;
    if (elapsed < OPENING_SECONDS) return 'opening';
    if (this.firstCaptureAt !== undefined && elapsed < this.firstCaptureAt + CAPTURE_SECONDS &&
        snap.flags.some((flag) => flag.owner === player.team)) return 'captured';

    if (this.flagShownAt === undefined && player.weapon !== 'none') {
      const contestable = snap.flags.filter((flag) => flag.owner !== player.team);
      const target = findFlagAimTarget(player, contestable, WEAPON_MAP[player.weapon].aimRange, false);
      if (target) this.flagShownAt = elapsed;
    }
    if (this.flagShownAt !== undefined && elapsed < this.flagShownAt + FLAG_SECONDS) return 'flag';
  }
}
