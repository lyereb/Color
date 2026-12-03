import { SKIN_MAP, SKINS } from '@shared/skins';
import type { SkinId } from '@shared/types';

export interface PlayerProfile {
  name: string;
  selectedSkin: SkinId;
  wins: number;
  matches: number;
  rankPoints: number;
  selectedMapId: string;
  muted: boolean;
}

const STORAGE_KEY = 'color_clash_2v2_profile_v3';

const DEFAULT_PROFILE: PlayerProfile = {
  name: '涂鸦玩家',
  selectedSkin: 'duck',
  wins: 0,
  matches: 0,
  rankPoints: 0,
  selectedMapId: 'skatepark',
  muted: false,
};

export function loadProfile(): PlayerProfile {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem('color_clash_2v2_profile_v2');
    if (!raw) return { ...DEFAULT_PROFILE };
    const parsed = JSON.parse(raw) as Partial<PlayerProfile>;
    const selected = parsed.selectedSkin && parsed.selectedSkin in SKIN_MAP ? parsed.selectedSkin : SKINS[0].id;
    return {
      ...DEFAULT_PROFILE,
      ...parsed,
      selectedSkin: selected,
    };
  } catch {
    return { ...DEFAULT_PROFILE };
  }
}

export function saveProfile(profile: PlayerProfile) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // 忽略隐私模式存储限制
  }
}

export function applyMatchReward(
  profile: PlayerProfile,
  won: boolean,
  isDraw: boolean,
  isMvp: boolean
): { pointsDelta: number } {
  profile.matches += 1;
  let pointsDelta = isDraw ? 35 : won ? 120 : 40;
  if (isMvp) pointsDelta += 30;
  profile.rankPoints += pointsDelta;

  if (won) {
    profile.wins += 1;
  }

  saveProfile(profile);
  return { pointsDelta };
}
