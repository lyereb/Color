import { GameWorld, type SlotSetup } from '@shared/engine/GameWorld';
import type { MapDef } from '@shared/maps';
import type { SkinId } from '@shared/types';

export const SANDBOX_MAP: MapDef = {
  id: 'sandbox',
  name: '武器沙盒',
  subtitle: '变色试射区与 Bot 靶区',
  theme: 'skatepark',
  layout: [
    '####################',
    '#..................#',
    '#..................#',
    '#..###.............#',
    '#..................#',
    '#..................#',
    '##.................#',
    '##.....1D.2..2..2..#',
    '####################',
    '####################',
  ],
};

const testTiles = [
  ...[3, 4, 5].map((col) => [col, 3]),
  [0, 4], [0, 5], [1, 6], [1, 7],
  ...[2, 3, 4, 5, 6].map((col) => [col, 8]),
].map(([col, row]) => row * SANDBOX_MAP.layout[0].length + col);

export function createSandboxWorld(playerId: string, name: string, skin: SkinId) {
  const botSkins: SkinId[] = ['duck', 'frog', 'uncle'];
  const slots: SlotSetup[] = [
    { slotIndex: 0, id: playerId, name, skin, team: 1, isBot: false },
    ...botSkins.map((botSkin, i): SlotSetup => ({
      slotIndex: i + 3,
      id: `sandbox_bot_${i + 1}`,
      name: `练习 Bot ${i + 1}`,
      skin: botSkin,
      team: 2,
      isBot: true,
    })),
  ];
  return new GameWorld(SANDBOX_MAP, slots, undefined, { paintTiles: testTiles });
}
