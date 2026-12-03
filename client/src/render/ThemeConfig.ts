import type { TeamId, ThemeId } from '@shared/types';

export interface TeamPalette {
  main: string;
  light: string;
  dark: string;
  glow: string;
  label: string;
}

export const TEAM_COLORS: Record<TeamId, TeamPalette> = {
  1: {
    main: '#18A0FB',
    light: '#6FD1FF',
    dark: '#0A5FA8',
    glow: 'rgba(24, 160, 251, 0.45)',
    label: '电光蓝队',
  },
  2: {
    main: '#FF6B2B',
    light: '#FFA96B',
    dark: '#B8390B',
    glow: 'rgba(255, 107, 43, 0.45)',
    label: '炽焰红队',
  },
};

export interface ThemeStyle {
  id: ThemeId;
  skyTop: string;
  skyBottom: string;
  decoColor1: string;
  decoColor2: string;
  gridDotColor: string;
  neutralTileFill: string;
  neutralTileBorder: string;
  neutralTileShade: string;
  isDark: boolean;
}

export const THEMES: Record<ThemeId, ThemeStyle> = {
  skatepark: {
    id: 'skatepark',
    skyTop: '#C9F0FF',
    skyBottom: '#F5FDFF',
    decoColor1: 'rgba(56, 189, 248, 0.16)',
    decoColor2: 'rgba(255, 255, 255, 0.65)',
    gridDotColor: 'rgba(14, 116, 144, 0.08)',
    neutralTileFill: '#F8FAFC',
    neutralTileBorder: '#CBD5E1',
    neutralTileShade: '#E2E8F0',
    isDark: false,
  },
  candy: {
    id: 'candy',
    skyTop: '#FFE4F1',
    skyBottom: '#FFF9E8',
    decoColor1: 'rgba(244, 114, 182, 0.14)',
    decoColor2: 'rgba(255, 255, 255, 0.72)',
    gridDotColor: 'rgba(219, 39, 119, 0.07)',
    neutralTileFill: '#FFFDF7',
    neutralTileBorder: '#F3D4E3',
    neutralTileShade: '#FDE7F1',
    isDark: false,
  },
  neon: {
    id: 'neon',
    skyTop: '#131632',
    skyBottom: '#23194B',
    decoColor1: 'rgba(139, 92, 246, 0.18)',
    decoColor2: 'rgba(56, 189, 248, 0.12)',
    gridDotColor: 'rgba(167, 139, 250, 0.12)',
    neutralTileFill: '#2E3458',
    neutralTileBorder: '#4C568A',
    neutralTileShade: '#202542',
    isDark: true,
  },
};
