export type ActiveWeaponType = 'blaster' | 'spray' | 'cannon' | 'ricochet' | 'laser' | 'roller';

export interface WeaponDef {
  id: ActiveWeaponType;
  name: string;
  tag: string;
  detail: string;
  ratings: {
    paint: number;
    range: number;
    power: number;
  };
  clipSize: number;
  reloadTime: number;
  cooldown: number;
  damage: number;
  aimRange: number;
  accent: string;
}

export const WEAPONS: WeaponDef[] = [
  {
    id: 'blaster',
    name: '连发水枪',
    tag: '沿途滴墨 · 速射点染',
    detail: '高速直线连射，飞行途中沿途向下方地面滴落颜料点，走位涂色稳健。',
    ratings: { paint: 3, range: 3, power: 4 },
    clipSize: 12,
    reloadTime: 1.42857142857143,
    cooldown: 0.285714285714286,
    damage: 22,
    aimRange: 290,
    accent: '#0EA5E9',
  },
  {
    id: 'spray',
    name: '扇形喷漆枪',
    tag: '广角泼墨 · 近战铺面',
    detail: '向前上方喷出4发扇形颜料团，近距离集中命中，远一些也能铺开涂色。',
    ratings: { paint: 5, range: 3, power: 4 },
    clipSize: 6,
    reloadTime: 1.58730158730159,
    cooldown: 0.666666666666667,
    damage: 14,
    aimRange: 260,
    accent: '#A855F7',
  },
  {
    id: 'cannon',
    name: '颜料加农炮',
    tag: '抛物重炮 · 范围爆溅',
    detail: '高抛重炮可越过矮墙，自动按目标距离调整弹道，落点大范围爆溅。',
    ratings: { paint: 4, range: 4, power: 5 },
    clipSize: 4,
    reloadTime: 1.82539682539683,
    cooldown: 0.984126984126984,
    damage: 52,
    aimRange: 365,
    accent: '#EF4444',
  },
  {
    id: 'ricochet',
    name: '弹跳彩球枪',
    tag: '3次反弹 · 每弹必染',
    detail: '高弹彩球撞墙物理反弹3次，每次弹射必染2格，夹层折射涂鸦神器。',
    ratings: { paint: 5, range: 4, power: 3 },
    clipSize: 7,
    reloadTime: 1.58730158730159,
    cooldown: 0.603174603174603,
    damage: 28,
    aimRange: 300,
    accent: '#10B981',
  },
  {
    id: 'laser',
    name: '高压颜料射线',
    tag: '穿透敌人 · 墙面连染',
    detail: '超远光束直接穿透多名敌人实现一穿多，末端高压连染3格墙面。',
    ratings: { paint: 3, range: 5, power: 5 },
    clipSize: 4,
    reloadTime: 1.82539682539683,
    cooldown: 1.23809523809524,
    damage: 46,
    aimRange: 440,
    accent: '#EC4899',
  },
  {
    id: 'roller',
    name: '滚地刷漆球',
    tag: '贴地滚涂 · 终点爆漆',
    detail: '落地沿平台连续滚涂最多6格地板，撞墙或终点触发范围爆漆封路。',
    ratings: { paint: 5, range: 3, power: 4 },
    clipSize: 5,
    reloadTime: 1.66666666666667,
    cooldown: 1.04761904761905,
    damage: 38,
    aimRange: 280,
    accent: '#F59E0B',
  },
];

export const WEAPON_MAP: Record<ActiveWeaponType, WeaponDef> = Object.fromEntries(
  WEAPONS.map((w) => [w.id, w])
) as Record<ActiveWeaponType, WeaponDef>;
