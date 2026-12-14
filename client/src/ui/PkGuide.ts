import { MATCH_DURATION } from '@shared/engine/GameWorld';
import type { WorldSnapshot } from '@shared/types';

const OPENING_SECONDS = 5;

export type PkGuideCue = 'opening';

export class PkGuide {
  public update(snap: WorldSnapshot, playerId: string, synchronizing: boolean): PkGuideCue | undefined {
    if (snap.phase !== 'playing') return;
    const player = snap.players.find((p) => p.id === playerId);
    if (!player?.alive || synchronizing) return;

    const elapsed = MATCH_DURATION - snap.timeLeft;
    if (elapsed < OPENING_SECONDS) return 'opening';
  }
}
