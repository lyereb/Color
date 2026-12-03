import type { ThemeId } from './types';

export const TILE_SIZE = 32;
export const MAP_COLS = 54;
export const MAP_ROWS = 22;

export interface MapDef {
  id: string;
  name: string;
  subtitle: string;
  theme: ThemeId;
  // '#' = 实心可涂色砖块, '.' = 空气
  // 'F' = 小型夺旗点(下方平台颜色随旗归属), 'G' = 中央大型夺旗点(所需点数翻倍)
  // 'J' = 弹跳垫左端(宽2格, 正上方全通无任何砖块遮挡!)
  // 'D' = 颜料水滴刷新点（武器现已与角色绑定，地图不再刷新武器拾取点）
  // '2' = 红方出生点(最左), '1' = 蓝方出生点(最右)
  layout: string[];
}

/**
 * 2V2 竞技场地图（旗舰地图为 54列 x 22行 宽幅对称战场）
 * 严格保证：每个弹跳板 J（占 col 与 col+1 两列）正上方直到顶层天花板完全清空无遮挡，
 * 踩上跳板可一口气垂直冲上地图最顶部高台，彻底释放跳板机动性！
 */
export const MAPS: MapDef[] = [
  {
    id: 'skatepark',
    name: '阳光滑板公园',
    subtitle: '54格宽幅战场 · 5座射击夺旗点',
    theme: 'skatepark',
    layout: [
      '######################################################',
      '#....................................................#',
      '#....................................................#',
      '#.......................D....D.......................#',
      '#.D...................##########...................D.#',
      '####.....F..................................F.....####',
      '#......######............................######......#',
      '#....................................................#',
      '#.............###....................###.............#',
      '#.........................G..........................#',
      '#....................############....................#',
      '#.....###....................................###.....#',
      '#....................................................#',
      '#....................................................#',
      '#..........F...........########...........F..........#',
      '#........######........................######........#',
      '#.2................................................1.#',
      '####...............###..........###...............####',
      '#....................................................#',
      '#.2.J............J......D....D.....J............J..1.#',
      '######################################################',
      '######################################################',
    ],
  },
];

export interface ParsedMap {
  id: string;
  name: string;
  subtitle: string;
  theme: ThemeId;
  cols: number;
  rows: number;
  solid: Uint8Array;
  flagControlled: Uint8Array;
  paintableIndices: number[];
  spawnsTeam1: { x: number; y: number }[];
  spawnsTeam2: { x: number; y: number }[];
  flags: { col: number; row: number; x: number; size: 'small' | 'large'; groupTileIndices: number[] }[];
  jumpPads: { col: number; row: number; widthCols: number }[];
  dropSpawns: { x: number; y: number }[];
  weaponSpawns: { x: number; y: number }[];
}

export function getMapById(id: string): MapDef {
  return MAPS.find((m) => m.id === id) ?? MAPS[0];
}

export function parseMap(def: MapDef): ParsedMap {
  const rows = def.layout.length;
  const cols = def.layout[0].length;
  const solid = new Uint8Array(cols * rows);
  const flagControlled = new Uint8Array(cols * rows);
  const paintableIndices: number[] = [];
  const spawnsTeam1: { x: number; y: number }[] = [];
  const spawnsTeam2: { x: number; y: number }[] = [];
  const rawFlags: { col: number; row: number; size: 'small' | 'large' }[] = [];
  const jumpPads: { col: number; row: number; widthCols: number }[] = [];
  const dropSpawns: { x: number; y: number }[] = [];
  const weaponSpawns: { x: number; y: number }[] = [];

  for (let r = 0; r < rows; r++) {
    const line = def.layout[r];
    for (let c = 0; c < cols; c++) {
      const ch = line[c] ?? '.';
      const idx = r * cols + c;
      if (ch === '#') {
        solid[idx] = 1;
      } else if (ch === '1') {
        spawnsTeam1.push({ x: (c + 0.5) * TILE_SIZE, y: (r + 0.5) * TILE_SIZE });
      } else if (ch === '2') {
        spawnsTeam2.push({ x: (c + 0.5) * TILE_SIZE, y: (r + 0.5) * TILE_SIZE });
      } else if (ch === 'F') {
        rawFlags.push({ col: c, row: r, size: 'small' });
      } else if (ch === 'G') {
        rawFlags.push({ col: c, row: r, size: 'large' });
      } else if (ch === 'J') {
        jumpPads.push({ col: c, row: r, widthCols: 2 });
      } else if (ch === 'D') {
        dropSpawns.push({ x: (c + 0.5) * TILE_SIZE, y: (r + 0.5) * TILE_SIZE });
      } else if (ch === 'W') {
        weaponSpawns.push({ x: (c + 0.5) * TILE_SIZE, y: (r + 0.5) * TILE_SIZE });
      }
    }
  }

  // 二次安全兜底：确保每个弹跳垫同宽度(col..col+widthCols-1)正上方直到顶层(row=1)绝无遮挡砖块
  for (const pad of jumpPads) {
    for (let r = 1; r <= pad.row; r++) {
      for (let dc = 0; dc < pad.widthCols; dc++) {
        const c = pad.col + dc;
        if (c > 0 && c < cols - 1) {
          solid[r * cols + c] = 0;
        }
      }
    }
  }

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      if (!solid[idx]) continue;
      let touchesAir = false;
      const dirs = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ];
      for (const [dc, dr] of dirs) {
        const nc = c + dc;
        const nr = r + dr;
        if (nc >= 0 && nc < cols && nr >= 0 && nr < rows && solid[nr * cols + nc] === 0) {
          touchesAir = true;
          break;
        }
      }
      if (touchesAir) {
        paintableIndices.push(idx);
      }
    }
  }

  const flags = rawFlags.map(({ col, row, size }) => {
    const startRow = Math.min(rows - 1, row + 1);
    const groupSet = new Set<number>();
    let minCol = col;
    let maxCol = col;
    if (solid[startRow * cols + col]) {
      groupSet.add(startRow * cols + col);
      for (let dc = -1; col + dc > 0; dc--) {
        const nc = col + dc;
        if (!solid[startRow * cols + nc]) break;
        groupSet.add(startRow * cols + nc);
        minCol = nc;
      }
      for (let dc = 1; col + dc < cols - 1; dc++) {
        const nc = col + dc;
        if (!solid[startRow * cols + nc]) break;
        groupSet.add(startRow * cols + nc);
        maxCol = nc;
      }
    }
    for (const idx of groupSet) {
      flagControlled[idx] = 1;
    }
    return {
      col,
      row,
      x: ((minCol + maxCol + 1) / 2) * TILE_SIZE,
      size,
      groupTileIndices: Array.from(groupSet),
    };
  });

  return {
    id: def.id,
    name: def.name,
    subtitle: def.subtitle,
    theme: def.theme,
    cols,
    rows,
    solid,
    flagControlled,
    paintableIndices,
    spawnsTeam1,
    spawnsTeam2,
    flags,
    jumpPads,
    dropSpawns,
    weaponSpawns,
  };
}
