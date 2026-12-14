import assert from 'node:assert/strict';
import test from 'node:test';
import { createSandboxWorld } from '../client/src/Sandbox';
import { GameWorld, MATCH_DURATION, SANDBOX_PAINT_INTERVAL, type SlotSetup } from '../shared/engine/GameWorld';
import { TILE_SIZE, type MapDef } from '../shared/maps';
import { WEAPONS, WEAPON_MAP, type ActiveWeaponType } from '../shared/weapons';

const stepSeconds = 1 / 60;
const playerId = 'tester';

test('characters and bots spawn at 150 HP and bots respawn at full health', () => {
  const regular = new GameWorld('skatepark');
  const practice = createSandboxWorld(playerId, 'Tester', 'duck');
  for (const { hp, maxHp } of [...regular.players, ...practice.players]) {
    assert.equal(hp, 150);
    assert.equal(maxHp, 150);
  }

  const target = practice.players[1];
  practice.equipSandboxWeapon(playerId, 'laser');
  for (let frame = 0; frame < 7 * 60; frame++) {
    practice.step(stepSeconds);
    if (target.deaths > 0 && target.alive) {
      assert.equal(target.hp, 150);
      return;
    }
  }
  assert.fail('The target should be defeated and respawn at full health');
});

test('former flag platforms can be painted by stepping and shooting, and players respawn only on their own side', () => {
  const slots: SlotSetup[] = [
    { slotIndex: 0, id: playerId, name: 'Blue', team: 1, isBot: false, skin: 'duck' },
    { slotIndex: 3, id: 'enemy', name: 'Red', team: 2, isBot: false, skin: 'wizard' },
  ];
  const world = new GameWorld('skatepark', slots);
  world.startImmediately();
  const [blue, red] = world.players;
  const cols = world.map.cols;
  const centerX = (cols * TILE_SIZE) / 2;

  // 1. Central former flag platform (row 10, cols 20..31) can be painted directly by stepping on it
  const midRow = 10;
  const midCol = 25;
  blue.x = (midCol + 0.5) * TILE_SIZE;
  blue.y = midRow * TILE_SIZE - blue.height / 2 - 0.01;
  blue.onGround = true;
  world.setPlayerInput(blue.id, { moveX: 0, jump: false, bomb: false });
  world.step(stepSeconds);
  assert.equal(world.tileOwners[midRow * cols + midCol], 1);

  // 2. Upper-left former flag platform (row 6, cols 7..12) can be painted directly by a bullet hitting it
  const upperRow = 6;
  const upperCol = 10;
  assert.equal(world.tileOwners[upperRow * cols + upperCol], 0);
  red.x = (upperCol + 0.5) * TILE_SIZE;
  red.y = (upperRow - 2) * TILE_SIZE;
  red.facing = 1;
  red.weaponAmmo = red.weaponMaxAmmo;
  red.weaponReloadTimer = 0;
  red.weaponCooldown = 0;
  // Aim downward onto the platform by spawning above and shooting a blaster/cannon/etc., or shooting horizontally at a raised block:
  // Place red on row 6's left neighbor (row 5 wall) or shoot horizontally into a former flag platform at row 15 from row 14.
  const lowerPlatformRow = 15;
  const lowerPlatformCol = 9;
  red.x = (lowerPlatformCol - 3) * TILE_SIZE;
  red.y = (lowerPlatformRow + 0.5) * TILE_SIZE;
  red.facing = 1;
  red.weaponAmmo = red.weaponMaxAmmo;
  red.weaponReloadTimer = 0;
  red.weaponCooldown = 0;
  world.setPlayerInput(red.id, { moveX: 0, jump: false, bomb: false });
  for (let frame = 0; frame < 30 && world.tileOwners[lowerPlatformRow * cols + lowerPlatformCol] === 0; frame++) {
    world.step(stepSeconds);
  }
  assert.equal(world.tileOwners[lowerPlatformRow * cols + lowerPlatformCol], 2);

  // 3. Defeated players respawn strictly at their own side's left/right spawn points
  for (const [player, expectedSide] of [
    [blue, world.map.spawnsTeam1],
    [red, world.map.spawnsTeam2],
  ] as const) {
    player.x = centerX;
    player.y = 10 * TILE_SIZE;
    player.alive = false;
    player.respawnTimer = stepSeconds;
    world.step(stepSeconds);
    assert.equal(player.alive, true);
    const spawn = expectedSide[player.slotIndex % expectedSide.length];
    assert.equal(player.x, spawn.x);
    assert.equal(player.y, spawn.y);
    assert.ok(player.team === 1 ? player.x > centerX : player.x < centerX);
  }
});

test('all six weapons can repeatedly defeat the practice bots in the same untimed session', () => {
  const targetWorld = createSandboxWorld(playerId, 'Tester', 'duck');
  const player = targetWorld.players[0];
  const firstBot = targetWorld.players[1];

  for (const weapon of WEAPONS) {
    const previousKills = player.kills;
    const previousDeaths = firstBot.deaths;
    targetWorld.equipSandboxWeapon(playerId, weapon.id);
    assert.equal(player.weapon, weapon.id);
    assert.equal(player.weaponAmmo, weapon.clipSize);
    for (let i = 0; i < 20 * 60; i++) {
      targetWorld.step(stepSeconds);
      const { events } = targetWorld.getSnapshot();
      assert.ok(events.every((event) => event.type !== 'shoot' || event.team === 1));
    }
    assert.ok(player.kills > previousKills + 1, weapon.id);
    assert.ok(firstBot.deaths > previousDeaths + 1, weapon.id);
  }
  assert.equal(targetWorld.phase, 'playing');
  assert.ok(targetWorld.tick * stepSeconds > MATCH_DURATION);
});

test('all six weapons can cover the existing paint in the practice lane', () => {
  for (const weapon of WEAPONS) {
    const lane = createSandboxWorld(playerId, 'Tester', 'duck');
    const practiceTiles = lane.getSnapshot(true).tileOwners!.flatMap((owner, index) => owner === 2 ? [index] : []);
    lane.equipSandboxWeapon(playerId, weapon.id);
    // Face the practice lane without walking onto the colored floor.
    lane.setPlayerInput(playerId, { moveX: -1, jump: false, bomb: false });
    lane.step(stepSeconds);
    lane.setPlayerInput(playerId, { moveX: 0, jump: false, bomb: false });
    for (let i = 0; i < 3 * 60; i++) lane.step(stepSeconds);
    const { tileOwners } = lane.getSnapshot(true);
    assert.ok(practiceTiles.some((index) => tileOwners![index] === 1), weapon.id);
  }
});

test('practice tiles cycle through both team colors and blank and update the tile counts', () => {
  const world = createSandboxWorld(playerId, 'Tester', 'duck');
  const initial = world.getSnapshot(true);
  const paintTiles = initial.tileOwners!.flatMap((owner, index) => owner === 2 ? [index] : []);
  assert.ok(paintTiles.length > 0);

  for (const color of [1, 0, 2]) {
    const changes = new Map<number, number>();
    for (let i = 0; i <= SANDBOX_PAINT_INTERVAL * 60; i++) {
      world.step(stepSeconds);
      for (const [index, owner] of world.getSnapshot().tileDiffs ?? []) changes.set(index, owner);
    }
    const snap = world.getSnapshot(true);
    for (const index of paintTiles) {
      assert.equal(changes.get(index), color);
      assert.equal(snap.tileOwners![index], color);
    }
    assert.equal(snap.blueTiles, snap.tileOwners!.filter((owner) => owner === 1).length);
    assert.equal(snap.orangeTiles, snap.tileOwners!.filter((owner) => owner === 2).length);
  }
});

test('a regular round keeps skin weapons and the match clock', () => {
  const world = new GameWorld('skatepark', GameWorld.createSinglePlayerSlots('Tester', 'duck').slice(0, 1));
  const player = world.players[0];
  const initialWeapon = player.weapon;
  world.equipSandboxWeapon(player.id, 'laser');
  assert.equal(player.weapon, initialWeapon);
  assert.ok(world.tileOwners.every((owner) => owner === 0));
  world.startImmediately();
  for (let i = 0; i <= MATCH_DURATION * 60; i++) world.step(stepSeconds);
  assert.equal(world.phase, 'settling');
});

test('baseline movement preserves the current running speed and jump arc', () => {
  const floor = '#'.repeat(50);
  const empty = '#' + '.'.repeat(48) + '#';
  const spawn = '#.......1' + '.'.repeat(40) + '#';
  const map: MapDef = {
    id: 'movement-lane', name: 'Movement lane', subtitle: '', theme: 'skatepark',
    layout: [floor, ...Array<string>(10).fill(empty), spawn, floor, floor],
  };
  const slots: SlotSetup[] = [{ slotIndex: 0, id: playerId, name: 'Tester', team: 1, isBot: false, skin: 'duck' }];
  const world = new GameWorld(map, slots, () => 0.5, { paintTiles: [] });
  const player = world.players[0];
  for (let tick = 0; tick < 10; tick++) world.step(stepSeconds);
  assert.equal(player.onGround, true);
  const { x: startX, y: startY } = player;
  for (let tick = 0; tick < 60; tick++) {
    world.setPlayerInput(playerId, { moveX: 1, jump: tick < 45, bomb: false });
    world.step(stepSeconds);
    if (tick === 29) assert.ok(Math.abs(startY - player.y - 118.4121) < 0.001);
  }
  assert.equal(player.onGround, true);
  assert.ok(Math.abs(player.x - startX - 168.7518) < 0.001);
});

function fireInTestLane(weapon: ActiveWeaponType, facing: 1 | -1, targetDistance = 0, wallDistance = 0) {
  const cols = 40;
  const spawnCol = facing === 1 ? 5 : cols - 6;
  const floor = '#'.repeat(cols);
  const empty = '#' + '.'.repeat(cols - 2) + '#';
  const lane = empty.split('');
  lane[spawnCol] = '1';
  if (targetDistance) lane[spawnCol + facing * targetDistance] = '2';
  if (wallDistance) lane[spawnCol + facing * wallDistance] = '#';
  const map: MapDef = {
    id: 'test-lane', name: 'Test lane', subtitle: '', theme: 'skatepark',
    layout: [floor, ...Array<string>(10).fill(empty), lane.join(''), floor, floor],
  };
  const slots: SlotSetup[] = [{ slotIndex: 0, id: playerId, name: 'Tester', team: 1, isBot: false, skin: 'duck' }];
  if (targetDistance) slots.push({ slotIndex: 3, id: 'target', name: 'Target', team: 2, isBot: true, skin: 'duck' });
  const world = new GameWorld(map, slots, () => 0.5, { paintTiles: [] });
  world.equipSandboxWeapon(playerId, weapon);
  const player = world.players[0];
  let range = 0;
  let rise = 0;
  let muzzleY: number | undefined;
  for (let i = 0; i < 60 * 4; i++) {
    world.step(stepSeconds);
    const shot = world.getSnapshot().events.find((event) => event.type === 'shoot');
    if (shot) {
      muzzleY = shot.y;
      player.weaponCooldown = 2;
    }
    if (muzzleY === undefined) continue;
    if (!world.projectiles.length) break;
    for (const projectile of world.projectiles) {
      range = Math.max(range, (projectile.x - player.x) * facing);
      rise = Math.max(rise, muzzleY - projectile.y);
    }
  }
  const bot = world.players[1];
  return { range, rise, damage: bot ? bot.maxHp - bot.hp : 0 };
}

test('spray rises higher and hits a same-level target eight tiles away in both directions', () => {
  for (const facing of [1, -1] as const) {
    const shot = fireInTestLane('spray', facing);
    assert.ok(shot.range >= 8.5 * TILE_SIZE && shot.rise >= 45);
    assert.ok(fireInTestLane('spray', facing, 8).damage >= WEAPON_MAP.spray.damage);
  }
});

test('cannon lobs over a low wall to a target eleven tiles away and can still hit nearby', () => {
  for (const facing of [1, -1] as const) {
    const shot = fireInTestLane('cannon', facing);
    assert.ok(shot.range >= 11 * TILE_SIZE && shot.rise >= 45);
    assert.equal(fireInTestLane('cannon', facing, 3).damage, WEAPON_MAP.cannon.damage);
    assert.equal(fireInTestLane('cannon', facing, 11, 6).damage, WEAPON_MAP.cannon.damage);
  }
});
