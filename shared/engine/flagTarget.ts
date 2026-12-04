import { TILE_SIZE } from '../maps';
import type { FlagState, PlayerState, TeamId } from '../types';
import { distance } from './physicsMath';

export function isFlagShootableBy(flag: FlagState, team: TeamId): boolean {
  return team === 1 ? flag.progress < flag.maxProgress : flag.progress > -flag.maxProgress;
}

export function findFlagAimTarget(
  player: PlayerState, flags: readonly FlagState[], aimRange: number, requireFacing = true,
): { x: number; y: number } | undefined {
  let target: { x: number; y: number } | undefined;
  let nearest = aimRange + 20;
  for (const flag of flags) {
    if (!isFlagShootableBy(flag, player.team)) continue;
    const y = (flag.row + 1) * TILE_SIZE - (flag.size === 'large' ? 28 : 20);
    const dx = flag.x - player.x;
    const dy = y - player.y;
    if (Math.abs(dy) >= 160 || (requireFacing && dx * player.facing < -24)) continue;
    const dist = distance(dx, dy);
    if (dist < nearest) {
      nearest = dist;
      target = { x: flag.x, y };
    }
  }
  return target;
}
