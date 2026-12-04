import assert from 'node:assert/strict';
import test from 'node:test';
import { PK_EVENT, PK_MAP, WhackPkRound } from '../client/src/net/WhackPkRound';
import { PkGuide } from '../client/src/ui/PkGuide';
import { GameWorld, MATCH_DURATION } from '../shared/engine/GameWorld';
import { TILE_SIZE } from '../shared/maps';
import type { TeamId, WorldEvent, WorldSnapshot } from '../shared/types';

type Delivery = { from: number; at: number; data: unknown[] };

function guideFrames() {
  const world = new GameWorld(PK_MAP.id);
  world.startImmediately();
  const snapshot = world.getSnapshot();
  const flag = snapshot.flags[0];
  const player = {
    ...snapshot.players[0],
    x: flag.x + TILE_SIZE,
    y: (flag.row + 1) * TILE_SIZE - 20,
    facing: 1 as const,
  };
  const frame = (elapsed: number, overrides: Partial<WorldSnapshot> = {}): WorldSnapshot => ({
    ...snapshot, timeLeft: MATCH_DURATION - elapsed, players: [player], flags: [flag], ...overrides,
  });
  const capture = (team: TeamId): WorldEvent => ({ type: 'flag', x: flag.x, y: flag.y, count: 6, team });
  return { frame, player, flag, capture };
}

test('PK guide shows opening controls for five seconds and teaches flag capture once within range', () => {
  const guide = new PkGuide();
  const { frame, player, flag } = guideFrames();
  assert.equal(guide.update(frame(0), player.id, false), 'opening');
  assert.equal(guide.update(frame(4.9), player.id, false), 'opening');
  assert.equal(guide.update(frame(5, { players: [{ ...player, y: player.y + 200 }] }), player.id, false), undefined);
  assert.equal(guide.update(frame(5, { flags: [{ ...flag, owner: player.team }] }), player.id, false), undefined);
  assert.equal(guide.update(frame(5), player.id, true), undefined);
  assert.equal(guide.update(frame(5), player.id, false), 'flag');
  assert.equal(guide.update(frame(7.9), player.id, false), 'flag');
  assert.equal(guide.update(frame(8), player.id, false), undefined);
  assert.equal(guide.update(frame(12), player.id, false), undefined);
});

test('PK guide shows the first friendly capture for two seconds and yields to respawn and settlement', () => {
  const guide = new PkGuide();
  const { frame, player, flag, capture } = guideFrames();
  const orange = { ...player, team: 2 as const };
  const orangeFrame = (elapsed: number, overrides: Partial<WorldSnapshot> = {}) =>
    frame(elapsed, { players: [orange], ...overrides });

  assert.equal(guide.update(orangeFrame(6, { events: [capture(1)] }), player.id, false), 'flag');
  const flags = [{ ...flag, owner: 2 as const }];
  assert.equal(guide.update(orangeFrame(7, { events: [capture(2)], flags }), player.id, false), 'captured');
  assert.equal(guide.update(orangeFrame(7.5, { players: [{ ...orange, alive: false }] }), player.id, false), undefined);
  assert.equal(guide.update(orangeFrame(8, { flags }), player.id, false), 'captured');
  assert.equal(guide.update(orangeFrame(8.2, { phase: 'settling' }), player.id, false), undefined);
  assert.equal(guide.update(orangeFrame(9, { events: [capture(2)], flags }), player.id, false), undefined);
  assert.equal(new PkGuide().update(orangeFrame(0), player.id, false), 'opening');
});

test('an early capture waits for the opening cue and only appears while the team holds a flag', () => {
  const { frame, player, flag, capture } = guideFrames();
  const flags = [{ ...flag, owner: player.team }];
  const guide = new PkGuide();
  assert.equal(guide.update(frame(2, { events: [capture(player.team)], flags }), player.id, false), 'opening');
  assert.equal(guide.update(frame(4.9, { flags }), player.id, false), 'opening');
  assert.equal(guide.update(frame(5, { flags }), player.id, false), 'captured');
  assert.equal(guide.update(frame(5.1, { flags: [] }), player.id, false), undefined);
  assert.equal(guide.update(frame(7, { flags }), player.id, false), undefined);
});

function runRound(
  drop?: (from: number, data: unknown[]) => boolean,
  alter?: (from: number, data: unknown[]) => unknown[],
) {
  const players = [{ id: '10001', name: 'Blue' }, { id: '10002', name: 'Red' }] as const;
  const rounds = [
    new WhackPkRound('G_123456', [...players], 0, 'wizard'),
    new WhackPkRound('G_123456', [...players], 1, 'snail'),
  ];
  const packets: Delivery[] = [];
  const sent: Delivery[] = [];
  const start = [0, 37];
  let now = 0;
  const [blue, red] = rounds;
  const firstPlaying: number[] = [];

  for (const [seat, round] of rounds.entries()) {
    round.start(start[seat], (type, payload) => {
      assert.equal(type, PK_EVENT);
      const data = payload as unknown[];
      const packet = { from: seat, at: now + 27 + (Math.floor(now) % 22), data };
      sent.push(packet);
      if (!drop?.(seat, data)) packets.push({ ...packet, data: alter?.(seat, data) ?? data });
    }, () => {});
  }
  // No participant may impersonate either player's selected role or input.
  blue.receive('spectator', ['p', 4]);
  red.receive(players[1].id, ['p', 5]);

  for (now = 0; now < 80_000; now += 8) {
    const deliver = packets.filter((packet) => packet.at <= now);
    for (const packet of deliver) {
      packets.splice(packets.indexOf(packet), 1);
      rounds[1 - packet.from].receive(players[packet.from].id, packet.data);
    }
    for (const [seat, round] of rounds.entries()) {
      if (seat === 1 && now % 24 !== 0) continue;
      const direction = now % 4400 < 2800 ? 1 : -1;
      round.advance(now, {
        moveX: now < 12_000 ? 0 : direction * (seat === 0 ? 1 : -0.73),
        jump: now > 12_000 && (now + seat * 300) % 700 < 100,
        bomb: now > 12_000 && (now + seat * 130) % 1900 < 105,
      });
      if (round.world && firstPlaying[seat] === undefined) firstPlaying[seat] = now;
    }
    if (blue.score !== undefined && red.score !== undefined) return { rounds, sent, start, firstPlaying };
  }
  assert.fail('Both seats should finish the round');
}

test('both SDK seats lock after ten seconds and finish the same 60-second 3v3 world on sparse input batches', () => {
  const { rounds: [blue, red], sent, start, firstPlaying } = runRound();
  assert.equal(blue.world?.map.id, PK_MAP.id);
  assert.deepEqual(blue.world?.players.map(({ team, skin, isBot }) => [team, skin, isBot]), [
    [1, 'wizard', false], [1, 'frog', true], [1, 'octo', true],
    [2, 'snail', false], [2, 'frog', true], [2, 'octo', true],
  ]);
  assert.deepEqual(red.world?.tileOwners, blue.world?.tileOwners);
  assert.deepEqual(red.world?.players, blue.world?.players);
  assert.equal(blue.world?.timeLeft, 0);
  assert.ok(blue.world!.blueTiles > 0 && blue.world!.orangeTiles > 0);
  assert.equal(blue.score! + red.score!, 100);
  for (const seat of [0, 1]) {
    const data = sent.filter((packet) => packet.from === seat).map((packet) => packet.data);
    assert.ok(firstPlaying[seat] >= start[seat] + 10_000 && firstPlaying[seat] < start[seat] + 10_200);
    assert.equal(data[0][0], 'p');
    assert.equal(data.at(-1)?.[0], 'f');
    assert.equal(data.length, 1202);
    assert.deepEqual(data[1], [0, 'H']);
  }
});

test('lost pick, input batch and final digest are recovered without diverging or uploading an estimated score', () => {
  const lost = new Set<unknown>(['p', 201, 'f']);
  const { rounds: [blue, red], sent } = runRound((seat, [kind]) => seat === 0 && lost.delete(kind));
  assert.deepEqual([...lost], []);
  assert.deepEqual(red.world?.tileOwners, blue.world?.tileOwners);
  assert.deepEqual(blue.world?.players, red.world?.players);
  const requests = sent.filter((packet) => packet.data[0] === 'r').map((packet) => packet.data[1]);
  for (const needed of [-1, 201, -2]) assert.ok(requests.includes(needed));
  assert.ok(sent.some((packet) => packet.data[0] === 'b' && packet.data[1] === 201));
});

test('an absent opponent times out without assigning a score', () => {
  const round = new WhackPkRound('G_123456', [{ id: '10001' }, { id: '10002' }], 0, 'duck');
  const idle = { moveX: 0, jump: false, bomb: false };
  round.start(0, () => {}, () => {});
  round.advance(10_000, idle);
  assert.throws(() => round.advance(22_000, idle), /对战同步超时/);
  assert.equal(round.score, undefined);
  assert.equal(round.world, undefined);
});

test('an inconsistent final map fails the round before a score can be used', () => {
  assert.throws(() => runRound(undefined, (from, data) => from === 0 && data[0] === 'f' ? ['f', '0'] : data),
    /双方占领结果不一致/);
});

test('unbatched local movement and jump render on the next physics tick without any opponent input', () => {
  const round = new WhackPkRound('G_123456', [{ id: '10001' }, { id: '10002' }], 0, 'duck');
  const sent: unknown[] = [];
  round.start(0, (type, packet) => sent.push(packet), () => {});
  round.receive('10002', ['p', 0]);
  round.advance(10_000, { moveX: 0, jump: false, bomb: false });
  const world = round.world!;
  const original = world.getSnapshot(true);
  const player = original.players[0];

  round.advance(10_017, { moveX: 1, jump: true, bomb: false });
  const visible = round.getPredictedLocalPlayer()!;
  assert.equal(world.tick, 0);
  assert.equal(sent.length, 1, 'the input batch is still incomplete');
  assert.ok(visible.x > player.x, 'local movement is immediately visible');
  assert.ok(visible.y < player.y, 'local jump is immediately visible');
  assert.deepEqual(world.getSnapshot(true), original, 'prediction cannot mutate shared state or queue world events');

  round.advance(10_034, { moveX: 1, jump: true, bomb: false });
  const atTickThree = round.getPredictedLocalPlayer()!;
  round.receive('10002', [0, 'H']);
  round.advance(10_150, { moveX: 1, jump: true, bomb: false });
  assert.equal(world.tick, 3);
  assert.equal(world.players[0].x, atTickThree.x);
  assert.equal(world.players[0].y, atTickThree.y);
  assert.equal(world.players[0].vx, atTickThree.vx);
  assert.equal(world.players[0].vy, atTickThree.vy);
});
