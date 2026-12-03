import type { SkinId } from './types';
import type { ActiveWeaponType } from './weapons';

export interface SkinDef {
  id: SkinId;
  name: string;
  title: string;
  weapon: ActiveWeaponType;
  unlockWins: number; // 解锁所需累计胜场（前4款默认解锁，随时切换）
  // 精灵原图默认朝向（1 = 朝右/正面, -1 = 朝左），用于保证跑步与开枪朝向准确
  baseFacingTeam1: 1 | -1;
  baseFacingTeam2: 1 | -1;
}

export const SKINS: SkinDef[] = [
  { id: 'duck', name: '冲冠小鸭', title: '三瓣羽冠急先锋', weapon: 'blaster', unlockWins: 0, baseFacingTeam1: 1, baseFacingTeam2: 1 },
  { id: 'octo', name: '泡泡章鱼', title: '软萌喷墨小能手', weapon: 'spray', unlockWins: 0, baseFacingTeam1: 1, baseFacingTeam2: 1 },
  { id: 'uncle', name: '肌肉大叔', title: '硬汉爆浆重炮手', weapon: 'cannon', unlockWins: 0, baseFacingTeam1: 1, baseFacingTeam2: 1 },
  { id: 'frog', name: '大眼青蛙', title: '弹跳板冲天达人', weapon: 'ricochet', unlockWins: 0, baseFacingTeam1: 1, baseFacingTeam2: 1 },
  { id: 'wizard', name: '星星巫师', title: '魔杖染色大法师', weapon: 'laser', unlockWins: 0, baseFacingTeam1: 1, baseFacingTeam2: 1 },
  { id: 'snail', name: '高眼蜗牛', title: '稳扎稳打占地王', weapon: 'roller', unlockWins: 0, baseFacingTeam1: -1, baseFacingTeam2: -1 },
];

export const DEFAULT_UNLOCKED_SKINS: SkinId[] = SKINS.filter((s) => s.unlockWins === 0).map((s) => s.id);

export const SKIN_MAP: Record<SkinId, SkinDef> = Object.fromEntries(
  SKINS.map((s) => [s.id, s])
) as Record<SkinId, SkinDef>;

export interface RankTier {
  id: string;
  name: string;
  enName: string;
  minPoints: number;
  color: string;
  badgeBg: string;
}

export const RANK_TIERS: RankTier[] = [
  { id: 'bronze', name: '青铜新秀', enName: 'BRONZE', minPoints: 0, color: '#D97736', badgeBg: '#7C2D12' },
  { id: 'silver', name: '白银涂手', enName: 'SILVER', minPoints: 300, color: '#CBD5E1', badgeBg: '#334155' },
  { id: 'gold', name: '黄金潮人', enName: 'GOLD', minPoints: 700, color: '#FACC15', badgeBg: '#713F12' },
  { id: 'platinum', name: '铂金大师', enName: 'PLATINUM', minPoints: 1200, color: '#38BDF8', badgeBg: '#0C4A6E' },
  { id: 'diamond', name: '钻石战神', enName: 'DIAMOND', minPoints: 1800, color: '#C084FC', badgeBg: '#4C1D95' },
  { id: 'legend', name: '色块王者', enName: 'LEGEND', minPoints: 2600, color: '#FB7185', badgeBg: '#881337' },
];

export function getRankInfo(points: number) {
  let current = RANK_TIERS[0];
  let next: RankTier | null = RANK_TIERS[1];
  for (let i = 0; i < RANK_TIERS.length; i++) {
    if (points >= RANK_TIERS[i].minPoints) {
      current = RANK_TIERS[i];
      next = RANK_TIERS[i + 1] ?? null;
    }
  }
  const progress = next
    ? Math.max(0, Math.min(1, (points - current.minPoints) / (next.minPoints - current.minPoints)))
    : 1;
  return { current, next, progress };
}
