import { expect, test } from '@playwright/test';
import { bootLagoon } from './helpers/bootLagoon';
import { screenshot } from './helpers/screenshot';

/**
 * The mangrove lagoon (`?level=lagoon`): the ground and the mangroves' roots, the lava herons'
 * stalking and stabbing, the wrack dam, the driftwood log that floats out of its pool and catches across the channel,
 * and the run from the lava coast to the lava field. The hunting tests stand heron 1 at its first
 * spot facing south over the open flat, with the lizard in front of it.
 */
const HERON = 1;

test('the lagoon loads: the ground, the mangroves and roots, the herons waiting, the log in its pool', async ({ page }) => {
  const errors = await bootLagoon(page);
  const s = await page.evaluate(() => {
    const g = window.__lagoon!;
    // Ground the physics stands on matches the height function wherever nothing stands on it.
    let worst = 0;
    for (let i = 0; i < 40; i++) {
      const x = -4.5 + (i % 8) * 1.2;
      const z = -4.5 + Math.floor(i / 8) * 2.2;
      const hit = g.groundAt(x, z, 1);
      if (hit !== null && hit - g.terrainHeight(x, z) < 0.01) worst = Math.max(worst, Math.abs(hit - g.terrainHeight(x, z)));
    }
    const marks = g.marks();
    const pool = marks.pool;
    return {
      worst,
      herons: g.herons(),
      // Every heron's spots are somewhere it can stand.
      unwadeable: g.herons().flatMap((_, i) => g.haunts(i)).filter((p) => !g.wadeable(p.x, p.z)),
      heron: g.heronBody(0),
      log: g.log(),
      mangroves: g.mangroves(),
      swimmers: g.swimmers(),
      run: g.run(),
      player: g.player(),
      marks,
      poolDepth: g.depth(pool.x, pool.z),
      channelDepth: g.depth(g.channel(1).x, 1),
    };
  });
  expect(errors).toEqual([]);
  expect(s.worst).toBeLessThan(0.006);
  expect(s.mangroves.filter((m) => !m.sapling).length).toBeGreaterThan(30);
  expect(s.swimmers.filter((f) => f.kind === 'shark').length).toBe(3);
  expect(s.swimmers.filter((f) => f.kind === 'ray').length).toBe(15);
  expect(s.herons.length).toBe(6);
  for (const h of s.herons) expect(h.state).toBe('wait');
  expect(s.unwadeable).toEqual([]);
  // Each heron's leg bones reach the feet it stands on; the bill is out ahead of the body.
  const { bones, feet } = s.heron;
  expect(Math.hypot(bones.foot_L.x - feet[0].x, bones.foot_L.z - feet[0].z)).toBeLessThan(0.005);
  expect(Math.hypot(bones.foot_R.x - feet[1].x, bones.foot_R.z - feet[1].z)).toBeLessThan(0.005);
  expect(bones.head.y - bones.body.y).toBeGreaterThan(0.05);
  expect(s.log).toMatchObject({ state: 'aground', inChannel: false, pushes: 0 });
  expect(Math.hypot(s.log.x - s.marks.pool.x, s.log.z - s.marks.pool.z)).toBeLessThan(s.marks.pool.r);
  // Deep enough to swim in the pool and the channel.
  expect(s.poolDepth).toBeGreaterThan(0.15);
  expect(s.channelDepth).toBeGreaterThan(0.25);
  expect(s.run.state).toBe('ready');
  expect(Math.hypot(s.player.x - s.marks.start.x, s.player.z - s.marks.start.z)).toBeLessThan(0.02);
  expect(s.player.swimming).toBe(false);
  expect(Math.hypot(s.player.x - s.marks.finish.x, s.player.z - s.marks.finish.z)).toBeGreaterThan(8);
  await screenshot(page, 'lagoon-start.png');
});

test('a heron sees a lizard in the open, stalks it and stabs; the last of its health gone, the lizard is back at the start', async ({ page }) => {
  await bootLagoon(page, { herons: [HERON] });
  const s = await page.evaluate((hi) => {
    const g = window.__lagoon!;
    // Down to its last stab.
    g.setVitals({ health: 0.3 });
    const h0 = g.herons()[hi];
    g.placeHeron(hi, h0.x, h0.z, Math.PI);
    g.teleport(h0.x, h0.z - 0.45, 0);
    g.setInput({ move: { x: 0, y: 1 } }, 1);
    const seen: string[] = [];
    let danger = 'none';
    for (let i = 0; i < 80 && g.run().state !== 'caught'; i++) {
      g.advance(5);
      const now = g.herons()[hi].state;
      if (seen[seen.length - 1] !== now) seen.push(now);
      if (now === 'aim') danger = g.run().danger;
    }
    const caught = g.run();
    const heron = g.herons()[hi];
    g.viewFrom({ x: 0.4, y: 0.12, z: -0.15 }, { x: heron.x, y: heron.y + 0.12, z: heron.z - 0.1 });
    g.advance(1);
    return { seen, danger, caught, heron, vitals: g.vitals() };
  }, HERON);
  expect(s.seen.slice(0, 4)).toEqual(['wait', 'stalk', 'aim', 'strike']);
  expect(s.danger).toBe('chased');
  expect(s.caught.state).toBe('caught');
  expect(s.heron.catches).toBe(1);
  expect(s.vitals).toMatchObject({ health: 0, down: true, downBy: 'heron' });
  await screenshot(page, 'lagoon-heron.png');
  const after = await page.evaluate(() => {
    const g = window.__lagoon!;
    g.viewFrom(null);
    g.advance(160);
    return { run: g.run(), player: g.player(), start: g.marks().start, vitals: g.vitals() };
  });
  expect(after.run).toMatchObject({ state: 'ready', attempts: 2, catches: 1, time: 0 });
  expect(after.vitals).toMatchObject({ health: 1, down: false });
  expect(Math.hypot(after.player.x - after.start.x, after.player.z - after.start.z)).toBeLessThan(0.02);
});

test("the lagoon keeps the island's bars: a stab takes health without catching, the water chills and diving costs air, the lava warms", async ({ page }) => {
  await bootLagoon(page, { herons: [HERON], vitals: true });
  const s = await page.evaluate((hi) => {
    const g = window.__lagoon!;
    const h0 = g.herons()[hi];
    g.placeHeron(hi, h0.x, h0.z, Math.PI);
    g.teleport(h0.x, h0.z - 0.45, 0);
    g.setInput({ move: { x: 0, y: 1 } }, 1);
    let stabbed = null as null | { health: number; run: string; heron: string };
    for (let i = 0; i < 80 && !stabbed; i++) {
      g.advance(5);
      if (g.herons()[hi].catches > 0) stabbed = { health: g.vitals().health, run: g.run().state, heron: g.herons()[hi].state };
    }
    g.pause({ herons: true });
    // Under water in the west pool, holding still near the bottom.
    g.setVitals({ health: 1, warmth: 0.7, air: 1 });
    g.teleport(-2.6, 1.9, 0, -0.2);
    g.advance(120);
    const dived = g.vitals();
    // Lying still in the sun on the lava coast.
    g.setVitals({ warmth: 0.4, air: 1 });
    const st = g.marks().start;
    g.teleport(st.x, st.z, st.yaw);
    g.advance(180);
    return { stabbed, dived, swimming: g.player().swimming, basked: g.vitals() };
  }, HERON);
  expect(s.stabbed).not.toBeNull();
  expect(s.stabbed!.health).toBeCloseTo(0.6, 2);
  expect(s.stabbed!.run).not.toBe('caught');
  expect(s.stabbed!.heron).toBe('recover');
  expect(s.dived.air).toBeLessThan(0.95);
  expect(s.dived.warmth).toBeLessThan(0.7);
  expect(s.basked.warmth).toBeGreaterThan(0.4);
  expect(s.basked.down).toBe(false);
});

test('lagoon algae: gutweed on the lava at the waterline and Bostrychia on the mangrove roots, and, as on the island, "[F] to eat" shows in reach and a bite fills the food bar', async ({ page }) => {
  await bootLagoon(page, { vitals: true });
  const r = await page.evaluate(() => {
    const g = window.__lagoon!;
    const patches = g.algae();
    const kinds = new Set(patches.map((p) => p.kind));
    const weed = patches.find((p) => p.kind === 'gutweed')!;
    g.setVitals({ fullness: 0.3 });
    let ate = 0;
    let prompt = false;
    for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      g.teleport(weed.x - Math.sin(yaw) * 0.05, weed.z - Math.cos(yaw) * 0.05, yaw);
      g.advance(10);
      prompt ||= g.feeding().canEat;
      g.bite();
      g.advance(30);
      if ((ate = g.feeding().mouthfuls) > 0) break;
    }
    return { kinds: [...kinds].sort(), count: patches.length, ate, prompt, fullness: g.vitals().fullness };
  });
  expect(r.kinds).toEqual(['bostrychia', 'gutweed']);
  expect(r.count).toBeGreaterThan(40);
  expect(r.prompt).toBe(true);
  expect(r.ate).toBeGreaterThan(0);
  expect(r.fullness).toBeGreaterThan(0.35);
});

test('juvenile fish shoal among the mangrove roots: they dart between the roots, never through one or out of the water, and bolt from a lizard', async ({ page }) => {
  await bootLagoon(page);
  const r = await page.evaluate(() => {
    const g = window.__lagoon!;
    const shoals = g.fryShoals();
    const start = g.fry();
    let peak = 0;
    let bad = 0;
    for (let i = 0; i < 120; i++) {
      g.advance(1);
      for (const f of g.fry()) {
        peak = Math.max(peak, f.speed);
        const s = shoals[f.shoal];
        if (s.roots.some((q) => Math.hypot(f.x - q.x, f.z - q.z) < q.r) || g.depth(f.x, f.z) < 0.02 || f.y > g.terrainHeight(f.x, f.z) + g.depth(f.x, f.z) - 0.004) bad++;
      }
    }
    const moved = g.fry().filter((f, i) => Math.hypot(f.x - start[i].x, f.z - start[i].z) > 0.02).length;
    // The lizard drops in beside a shoal: the fry near it get away.
    const mine = () => g.fry().filter((f) => f.shoal === 0);
    const c = mine();
    const x = c.reduce((a, f) => a + f.x, 0) / c.length + 0.05;
    const z = c.reduce((a, f) => a + f.z, 0) / c.length;
    const near = () => mine().filter((f) => Math.hypot(f.x - x, f.z - z) < 0.08).length;
    const before = near();
    g.teleport(x, z, 0);
    g.advance(30);
    return { shoals: shoals.length, count: start.length, peak, bad, moved, before, after: near(), kinds: [...new Set(shoals.map((s) => s.species))].sort() };
  });
  expect(r.shoals).toBeGreaterThanOrEqual(8);
  expect(r.count).toBeGreaterThan(60);
  expect(r.kinds).toEqual(['mullet', 'snapper']);
  expect(r.peak).toBeGreaterThan(0.25);
  expect(r.moved).toBeGreaterThan(r.count / 2);
  expect(r.bad).toBe(0);
  expect(r.after).toBeLessThan(Math.max(1, r.before));
});

test('a stalking heron steps slowly, one foot at a time, its body level; a swimmer that comes near one is struck at once', async ({ page }) => {
  await bootLagoon(page, { herons: [HERON, 5] });
  const s = await page.evaluate((hi) => {
    const g = window.__lagoon!;
    const h0 = g.herons()[hi];
    g.placeHeron(hi, h0.x, h0.z, Math.PI);
    g.teleport(h0.x + 0.05, h0.z - 1.1, 0);
    // Stalking a still lizard: count steps, and how much the body rises and falls once crouched.
    const ys: number[] = [];
    let lifted = 0;
    let both = 0;
    let start: { x: number; z: number } | null = null;
    for (let i = 0; i < 180; i++) {
      g.advance(1);
      const h = g.herons()[hi];
      if (h.state !== 'stalk') continue;
      start ??= { x: h.x, z: h.z };
      const b = g.heronBody(hi);
      const up = b.feet.map((f) => f.y - h.y > 0.002);
      if (up[0] || up[1]) lifted++;
      if (up[0] && up[1]) both++;
      if (i > 90) ys.push(b.bones.body.y - h.y);
    }
    const h = g.herons()[hi];
    const stalk = { lifted, both, bob: Math.max(...ys) - Math.min(...ys), moved: Math.hypot(h.x - start!.x, h.z - start!.z) };
    // Heron 5 waits at the edge of the north shallows, facing west; the lizard (down to its last stab) swims slowly up close in front of it.
    g.setVitals({ health: 0.3 });
    g.placeHeron(5, -1.5, 2.2, -Math.PI / 2);
    g.teleport(-1.7, 2.1, 0, -0.07);
    const seen = [g.herons()[5].state];
    let strikeSteps = 0;
    for (let i = 0; i < 60 && g.run().state !== 'caught'; i++) {
      g.setInput({ move: { x: 0, y: 0.25 } }, 1);
      g.advance(1);
      const now = g.herons()[5].state;
      if (now === 'strike') strikeSteps++;
      if (seen[seen.length - 1] !== now) seen.push(now);
    }
    return { stalk, seen, strikeSteps, run: g.run(), swimming: g.player().swimming };
  }, HERON);
  expect(s.stalk.lifted).toBeGreaterThan(40);
  expect(s.stalk.both).toBe(0);
  expect(s.stalk.bob).toBeLessThan(0.002);
  expect(s.stalk.moved).toBeGreaterThan(0.1);
  expect(s.swimming).toBe(true);
  expect(s.seen.slice(0, 4)).toEqual(['wait', 'aim', 'strike', 'hold']);
  expect(s.strikeSteps).toBeLessThanOrEqual(6);
  expect(s.run.state).toBe('caught');
});

test('a heron spots a moving lizard from over 2 m off, and after losing one stays on the alert and takes up the hunt again at a glimpse', async ({ page }) => {
  await bootLagoon(page, { herons: [HERON] });
  const s = await page.evaluate((hi) => {
    const g = window.__lagoon!;
    const h0 = g.herons()[hi];
    const until = (state: string, steps: number) => {
      for (let i = 0; i < steps; i++) {
        g.advance(1);
        if (g.herons()[hi].state === state) return i;
      }
      return -1;
    };
    // A lizard on the move 2.2 m in front.
    g.placeHeron(hi, h0.x, h0.z, Math.PI);
    g.teleport(h0.x, h0.z - 2.2, Math.PI / 2);
    g.setInput({ move: { x: 0, y: 1 } }, 1);
    const farSpot = until('stalk', 120);
    g.setInput(null);
    // Away into the deep pool: lost, but it stays on the alert, and a glimpse of it back in the open starts the hunt at once.
    g.teleport(-2.6, 1.9, 0, -0.15);
    g.advance(5);
    const lost = g.herons()[hi];
    g.advance(60);
    const h1 = g.herons()[hi];
    // Back in the open, in front of it.
    const x = h1.x + Math.sin(h1.yaw) * 0.8;
    const z = h1.z + Math.cos(h1.yaw) * 0.8;
    g.teleport(x, z, 0);
    const again = until('stalk', 60);
    return { farSpot, lost: { state: lost.state, alert: lost.alert }, again };
  }, HERON);
  expect(s.farSpot).toBeGreaterThan(0);
  expect(s.lost.state).toBe('wait');
  expect(s.lost.alert).toBeGreaterThan(5);
  expect(s.again).toBeGreaterThanOrEqual(0);
  expect(s.again).toBeLessThan(20);
});

test('a stalking heron goes round a mangrove in its way instead of standing stuck with its feet ahead, and steps over driftwood', async ({ page }) => {
  await bootLagoon(page, { herons: [HERON] });
  const s = await page.evaluate((hi) => {
    const g = window.__lagoon!;
    const h0 = g.herons()[hi];
    // The heron one side of an old mangrove, the lizard the other: the straight way runs through the roots.
    const m = g.mangroves().filter((t) => !t.sapling).sort((a, b) => Math.hypot(a.x - h0.x, a.z - h0.z) - Math.hypot(b.x - h0.x, b.z - h0.z))[0];
    let pair: { hx: number; hz: number; lx: number; lz: number } | null = null;
    for (let a = 0; a < 6.28 && !pair; a += 0.3) {
      const r = m.reach + 0.12;
      const hx = m.x + Math.sin(a) * r;
      const hz = m.z + Math.cos(a) * r;
      const lx = m.x - Math.sin(a) * r;
      const lz = m.z - Math.cos(a) * r;
      if (g.wadeable(hx, hz) && !g.tangle(lx, lz) && g.depth(lx, lz) < 0.05) pair = { hx, hz, lx, lz };
    }
    const p = pair!;
    g.placeHeron(hi, p.hx, p.hz, Math.atan2(p.lx - p.hx, p.lz - p.hz));
    g.teleport(p.lx, p.lz, 0);
    let still = 0;
    let longest = 0;
    let path = 0;
    let ahead = 0;
    let { x, z } = g.herons()[hi];
    for (let i = 0; i < 360; i++) {
      g.advance(1);
      const h = g.herons()[hi];
      const moved = Math.hypot(h.x - x, h.z - z);
      path += moved;
      x = h.x;
      z = h.z;
      still = moved < 1e-5 && h.state === 'stalk' ? still + 1 : 0;
      longest = Math.max(longest, still);
      for (const f of g.heronBody(hi).feet) ahead = Math.max(ahead, (f.x - h.x) * Math.sin(h.yaw) + (f.z - h.z) * Math.cos(h.yaw));
    }
    // Over a low driftwood log: its feet go down on the bed either side, never up on the log. The lowest
    // log with wadeable ground on one side and open ground on the other.
    const logs = g.obstacles().filter((o) => o.kind === 'log').sort((a, b) => a.height - b.height);
    let log = logs[0];
    let foot = -1;
    for (const o of logs) {
      for (let a = 0; a < 6.28 && foot < 0; a += 0.5) {
        const hx = o.x + Math.sin(a) * 0.3;
        const hz = o.z + Math.cos(a) * 0.3;
        const lx = o.x - Math.sin(a) * 0.5;
        const lz = o.z - Math.cos(a) * 0.5;
        if (!g.wadeable(hx, hz) || g.tangle(lx, lz) || g.depth(lx, lz) > 0.05) continue;
        log = o;
        foot = 0;
        g.placeHeron(hi, hx, hz, Math.atan2(lx - hx, lz - hz));
        g.teleport(lx, lz, 0);
        for (let i = 0; i < 300; i++) {
          g.advance(1);
          for (const f of g.heronBody(hi).feet) foot = Math.max(foot, f.y - g.terrainHeight(f.x, f.z));
        }
      }
      if (foot >= 0) break;
    }
    return { longest, path, ahead, foot, logHeight: log.height };
  }, HERON);
  expect(s.longest).toBeLessThan(30);
  expect(s.path).toBeGreaterThan(0.3);
  expect(s.ahead).toBeLessThan(0.09);
  expect(s.foot).toBeGreaterThanOrEqual(0);
  expect(s.foot).toBeLessThan(s.logHeight * 0.7);
});

test('a stalking heron gives up on a lizard in the mangrove roots or swimming low over deep water; the safe point is a checkpoint', async ({ page }) => {
  await bootLagoon(page, { herons: [HERON] });
  const s = await page.evaluate((hi) => {
    const g = window.__lagoon!;
    const h0 = g.herons()[hi];
    const stalked = () => {
      g.placeHeron(hi, h0.x, h0.z, Math.PI);
      g.teleport(h0.x, h0.z - 0.5, 0);
      g.setInput({ move: { x: 0, y: 1 } }, 1);
      for (let i = 0; i < 30 && g.herons()[hi].state !== 'stalk'; i++) g.advance(5);
      return g.herons()[hi].state;
    };
    // Into the roots of an old mangrove, away from the safe point.
    const safe = g.marks().safe[0];
    const m = g.mangroves().find((t) => !t.sapling && Math.hypot(t.x - safe.x, t.z - safe.z) > 1)!;
    const first = stalked();
    g.teleport(m.x + m.reach * 0.45, m.z, 0);
    const inRoots = g.tangle(m.x + m.reach * 0.45, m.z);
    g.advance(10);
    const afterRoots = { heron: g.herons()[hi].state, goals: g.run().goals };
    // Down in the deep pool, swimming.
    const second = stalked();
    g.teleport(-2.6, 1.9, 0, -0.15);
    g.advance(10);
    const afterDeep = { heron: g.herons()[hi].state, goals: g.run().goals, player: g.player() };
    // The safe point among the old roots: once reached, it's where a catch sends the lizard back to.
    g.teleport(safe.x, safe.z, safe.yaw);
    g.advance(5);
    return { first, inRoots, afterRoots, second, afterDeep, atSafe: g.run() };
  }, HERON);
  expect(s.first).toBe('stalk');
  expect(s.inRoots).toBe(true);
  expect(['walk', 'wait']).toContain(s.afterRoots.heron);
  expect(s.afterRoots.goals.find((g) => g.id === 'hide')!.done).toBe(true);
  expect(s.second).toBe('stalk');
  expect(s.afterDeep.player.swimming).toBe(true);
  expect(['walk', 'wait']).toContain(s.afterDeep.heron);
  expect(s.atSafe).toMatchObject({ checkpoint: 0, safe: true });
});

test('the wrack dam blocks the creek; a nudge only shakes it, but hard rams and landings work it loose piece by piece', async ({ page }) => {
  await bootLagoon(page);
  const s = await page.evaluate(() => {
    const g = window.__lagoon!;
    const marks = g.marks();
    const pieces = () => g.wrack().pieces;
    // 15 cm short of the tangle's upstream face (it stands 10 cm west of the dam's mark).
    const x0 = marks.dam.x - 0.37;
    // Swimming slowly into it for 3 s: it stops the lizard and only shakes.
    g.teleport(x0, marks.creek.z, Math.PI / 2, -0.07);
    g.advance(5);
    g.setInput({ move: { x: 0, y: 1 } }, 180);
    let shook = 0;
    for (let i = 0; i < 180; i++) {
      g.advance(1);
      shook = Math.max(shook, ...pieces().map((p) => Math.abs(p.shake)));
    }
    const nudged = { pieces: pieces(), player: g.player(), open: g.wrack().open };
    // Rammed at a fast swim, again and again across it: pieces work free one by one, then the rest collapse.
    const rams: { out: number; holds: number[] }[] = [];
    for (let k = 0; k < 30 && g.wrack().open < 1; k++) {
      // At the next piece still standing, as a player would go for what's left.
      const left = pieces().filter((p) => p.state === 'dam');
      const edge = marks.creek.half - 0.05;
      const z = Math.max(marks.creek.z - edge, Math.min(marks.creek.z + edge, left[k % left.length].cellZ));
      g.teleport(x0 - 0.05, z, Math.PI / 2, -0.07);
      g.advance(3);
      g.setInput({ move: { x: 0, y: 1 }, run: true }, 80);
      g.advance(80);
      rams.push({ out: pieces().filter((p) => p.state !== 'dam').length, holds: pieces().map((p) => p.hold) });
    }
    g.teleport(x0, marks.creek.z, Math.PI / 2, -0.07);
    g.advance(3);
    // Three seconds: a loose piece can come to rest on the bed in the gap and hold the lizard up for a
    // moment. Where they settle hangs on everything else in the physics world, so it shifts as bodies are added.
    g.setInput({ move: { x: 0, y: 1 }, run: true }, 180);
    g.advance(180);
    const rammed = { open: g.wrack().open, player: g.player() };
    // From scratch: landing on the tangle from the bank, and hopping on it, presses it down and works it loose too.
    g.restart();
    g.teleport(marks.dam.x - 0.13, marks.creek.z - marks.creek.half - 0.07, 0);
    g.advance(10);
    g.setInput({ move: { x: 0, y: 1 }, run: true, jump: true }, 6);
    g.advance(6);
    g.setInput({ move: { x: 0, y: 1 } }, 20);
    g.advance(20);
    const landed = { player: g.player(), holds: pieces().map((p) => p.hold) };
    for (let k = 0; k < 4; k++) {
      g.setInput({ jump: true }, 6);
      g.advance(6);
      g.setInput(null);
      g.advance(40);
    }
    const hopped = pieces().map((p) => ({ state: p.state, hold: p.hold }));
    return { x0, shook, nudged, rams, rammed, landed, hopped };
  });
  // A nudge: it holds, the lizard can't get past, but it shakes and gives a little.
  expect(s.shook).toBeGreaterThan(0.002);
  expect(s.nudged.pieces.every((p) => p.state === 'dam')).toBe(true);
  expect(Math.min(...s.nudged.pieces.map((p) => p.hold))).toBeGreaterThan(0.6);
  expect(s.nudged.player.x).toBeLessThan(s.x0 + 0.17);
  expect(s.nudged.open).toBe(0);
  // Rams: no single one frees anything, a few work a piece free, and once enough are out it all goes.
  expect(s.rams[0].out).toBe(0);
  expect(s.rams.length).toBeGreaterThan(5);
  expect(s.rams.length).toBeLessThan(25);
  // Half out, the rest still stand until each is knocked out.
  const half = s.rams.findIndex((r) => r.out >= 4);
  expect(s.rams[half].out).toBeLessThan(8);
  expect(s.rams.length - 1 - half).toBeGreaterThan(1);
  expect(s.rammed.open).toBe(1);
  // Through the gap it leaves.
  expect(s.rammed.player.x).toBeGreaterThan(s.x0 + 0.42);
  // Landed on, the lizard stands on the tangle and each landing works it.
  expect(s.landed.player.swimming).toBe(false);
  expect(Math.min(...s.landed.holds)).toBeLessThan(0.8);
  expect(s.hopped.some((p) => p.state !== 'dam')).toBe(true);
});

test('mangrove propagules are shoved along by a walking lizard, and a seedling stuck upright is knocked flat', async ({ page }) => {
  await bootLagoon(page);
  const s = await page.evaluate(() => {
    const g = window.__lagoon!;
    const out: { kind: string; before: { x: number; z: number }; after: { state: string; x: number; z: number }; player: { x: number } }[] = [];
    for (const kind of ['loose', 'stuck']) {
      const list = g.pods().list;
      const i = list.findIndex((p) => p.state === kind);
      const before = list[i];
      g.teleport(before.x - 0.15, before.z, Math.PI / 2);
      g.advance(5);
      g.setInput({ move: { x: 0, y: 1 } }, 60);
      g.advance(60);
      g.setInput(null);
      g.advance(60);
      out.push({ kind, before, after: g.pods().list[i], player: g.player() });
    }
    return out;
  });
  const [loose, stuck] = s;
  // Shoved ahead, east, and left ahead of the lizard.
  expect(loose.after.x - loose.before.x).toBeGreaterThan(0.05);
  expect(loose.after.x).toBeGreaterThan(loose.player.x);
  expect(stuck.after.state).toBe('loose');
  expect(stuck.after.x).toBeGreaterThan(stuck.before.x);
});

test('the log: the wrack dam holds the pool still; cleared, it drains; shoved loose, the log floats out, catches on the racked wrack and bridges to the lava field', async ({ page }) => {
  await bootLagoon(page);
  const s = await page.evaluate(() => {
    const g = window.__lagoon!;
    const marks = g.marks();
    // Stuck by its keel, it doesn't move; the dam holds the creek still.
    const l0 = g.log();
    g.advance(60);
    const still = { log: g.log(), wrack: g.wrack(), creek: g.current(marks.dam.x + 0.3, marks.creek.z) };
    // All of it worked loose at once (the dam's own test works it loose for real): the creek runs and carries it off.
    g.wrack().pieces.forEach((_, i) => g.pushWrack(i, 0.35, ((i % 3) - 1) * 0.05));
    const mid = l0.spine[Math.floor(l0.spine.length / 2)];
    g.teleport(mid.x, mid.z - 0.12, 0, -0.07);
    g.advance(30);
    const cleared = { wrack: g.wrack(), creek: g.current(marks.dam.x + 0.3, marks.creek.z) };
    // Swimming into its side at the surface (tilting up now and then) works the log loose.
    let shoves = 0;
    for (; shoves < 30 && g.log().state === 'aground'; shoves++) {
      g.setInput({ move: { x: 0, y: 1 }, jump: shoves % 4 === 0 }, 6);
      g.advance(6);
    }
    const loose = g.log();
    // A moment more to see it off, then the draining pool and the creek take it out; the wrack has racked
    // up on the snag by the time it comes down the channel, and it catches and swings across.
    g.setInput({ move: { x: 0, y: 1 } }, 30);
    g.advance(30);
    g.teleport(marks.safe[0].x, marks.safe[0].z, 0);
    let t = 0;
    for (; t < 100 && g.log().state !== 'jammed'; t++) g.advance(60);
    const jammed = { log: g.log(), wrack: g.wrack(), t };
    // From the mud by its west end, along it, up onto the lava and to the light.
    const sp = jammed.log.spine[0].x < jammed.log.spine[jammed.log.spine.length - 1].x ? jammed.log.spine : [...jammed.log.spine].reverse();
    const last = sp[sp.length - 1];
    const dx = last.x - sp[0].x;
    const dz = last.z - sp[0].z;
    const n = Math.hypot(dx, dz);
    g.teleport(sp[0].x - (dx / n) * 0.12, sp[0].z - (dz / n) * 0.12, Math.atan2(dx, dz));
    const startGround = g.player();
    const way = [...sp.slice(3), { x: last.x + (dx / n) * 0.15, z: last.z + (dz / n) * 0.15 }, marks.finish];
    let k = 0;
    let onLog = false;
    for (let i = 0; i < 200 && g.run().state !== 'home'; i++) {
      const p = g.player();
      if (Math.hypot(way[k].x - p.x, way[k].z - p.z) < 0.04 && k < way.length - 1) k++;
      const want = Math.atan2(way[k].x - p.x, way[k].z - p.z);
      const d = Math.atan2(Math.sin(want - p.yaw), Math.cos(want - p.yaw));
      g.setInput({ move: { x: Math.max(-1, Math.min(1, -d * 2)), y: 1 } }, 4);
      g.advance(4);
      onLog ||= g.log().rider;
      if (g.player().swimming) break;
    }
    const crossed = { run: g.run(), player: g.player() };
    g.viewFrom({ x: 2.2, y: 0.4, z: 1.5 }, { x: (sp[0].x + last.x) / 2, y: -0.05, z: (sp[0].z + last.z) / 2 });
    g.advance(1);
    return { l0, still, cleared, shoves, loose, jammed, startGround, onLog, crossed };
  });
  expect(s.l0.state).toBe('aground');
  expect(Math.hypot(s.still.log.x - s.l0.x, s.still.log.z - s.l0.z)).toBeLessThan(0.001);
  expect(s.still.wrack.open).toBe(0);
  expect(s.still.creek.x).toBe(0);
  expect(s.cleared.wrack.open).toBe(1);
  expect(s.cleared.creek.x).toBeGreaterThan(0.03);
  expect(s.loose.state).toBe('float');
  expect(s.loose.pushes).toBeGreaterThan(0);
  expect(s.jammed.log.state).toBe('jammed');
  expect(s.jammed.log.reachedChannel).toBe(1);
  expect(s.jammed.wrack.racked).toBe(8);
  // Caught across the channel, from the west bank's foot to the lava face (or the knob).
  const [a, b] = [...s.jammed.log.ends].sort((p, q) => p.x - q.x);
  expect(b.x - a.x).toBeGreaterThan(0.5);
  expect(s.startGround.swimming).toBe(false);
  expect(s.onLog).toBe(true);
  expect(s.crossed.player.swimming).toBe(false);
  expect(s.crossed.run.state).toBe('home');
  expect(s.crossed.run.objective.done).toBe(true);
  await screenshot(page, 'lagoon-bridge.png');
  // Starting over puts the log back, stuck in its pool, and the wrack back in the creek's mouth.
  const reset = await page.evaluate(() => {
    window.__lagoon!.restart();
    return { log: window.__lagoon!.log(), wrack: window.__lagoon!.wrack(), pool: window.__lagoon!.marks().pool };
  });
  expect(reset.log.state).toBe('aground');
  expect(Math.hypot(reset.log.x - reset.pool.x, reset.log.z - reset.pool.z)).toBeLessThan(reset.pool.r);
  expect(reset.wrack.open).toBe(0);
  expect(reset.wrack.pieces.every((p) => p.state === 'dam')).toBe(true);
});

test('the channel: its ebb carries a swimmer south and a riding lizard with the log; its far bank is too steep to climb out on', async ({ page }) => {
  await bootLagoon(page);
  const s = await page.evaluate(() => {
    const g = window.__lagoon!;
    // Drifting, no strokes.
    const c = g.channel(1.6);
    g.teleport(c.x, 1.6, Math.PI / 2, -0.1);
    g.advance(120);
    const drifted = g.player();
    // Swimming hard at the lava face, tilting up now and then.
    for (let i = 0; i < 24; i++) {
      g.setInput({ move: { x: 0, y: 1 }, run: true, jump: i % 6 === 0 }, 10);
      g.advance(10);
    }
    const atFace = { player: g.player(), edge: g.channel(g.player().z) };
    // Standing on the log as it drifts.
    g.placeLog(c.x, 1.6, Math.PI / 2);
    g.teleport(c.x, 1.6, 0, g.log().y + 0.045);
    g.setInput({ move: { x: 0, y: 0 } }, 1);
    g.advance(90);
    return { drifted, atFace, ride: g.log(), riding: g.player(), goals: g.run().goals };
  });
  expect(s.drifted.swimming).toBe(true);
  expect(1.6 - s.drifted.z).toBeGreaterThan(0.12);
  expect(s.atFace.player.swimming).toBe(true);
  expect(s.atFace.player.x).toBeLessThan(s.atFace.edge.x + s.atFace.edge.half);
  expect(s.ride.rider).toBe(true);
  expect(s.ride.ridden).toBeGreaterThan(1);
  expect(s.riding.swimming).toBe(false);
  expect(1.6 - s.riding.z).toBeGreaterThan(0.08);
  expect(s.goals.find((g) => g.id === 'ride')!.done).toBe(true);
});

test('shark pups and rays cruise the pools, and swimming beside the rays ticks their goal', async ({ page }) => {
  await bootLagoon(page, { swimmers: true });
  const s = await page.evaluate(() => {
    const g = window.__lagoon!;
    const before = g.swimmers();
    g.advance(120);
    const after = g.swimmers();
    const deep = after.map((f) => g.depth(f.x, f.z));
    // How far under the surface each one's highest point is: the surface is the ground plus the water over it.
    const under = after.map((f) => g.terrainHeight(f.x, f.z) + g.depth(f.x, f.z) - f.top);
    const shark = after.find((f) => f.kind === 'shark')!;
    g.teleport(shark.x + 0.2, shark.z, 0, -0.1);
    g.advance(4);
    const ray = g.swimmers().find((f) => f.kind === 'ray')!;
    g.teleport(ray.x + 0.2, ray.z, 0, -0.1);
    g.advance(4);
    return { before, after, deep, under, goals: g.run().goals };
  });
  for (let i = 0; i < s.before.length; i++) expect(Math.hypot(s.after[i].x - s.before[i].x, s.after[i].z - s.before[i].z)).toBeGreaterThan(0.05);
  for (const d of s.deep) expect(d).toBeGreaterThan(0.08);
  for (const u of s.under) expect(u).toBeGreaterThan(0.005);
  const done = Object.fromEntries(s.goals.map((g) => [g.id, g.done]));
  expect(done).toMatchObject({ rays: true });
});

test('a shark pup facing a swimmer coming at it bites, and that ticks the goal if the lizard survives; one swum at steadily from behind bolts', async ({ page }) => {
  await bootLagoon(page, { swimmers: true });
  const s = await page.evaluate(() => {
    const g = window.__lagoon!;
    // Swimming east at a steady pace toward a pup that hangs in the water facing it.
    const swimAt = (yaw: number) => {
      const seq: string[] = [];
      g.teleport(-2.7, 1.9, Math.PI / 2, -0.12);
      for (let i = 0; i < 60 && !seq.includes('bite') && !seq.includes('bolt'); i++) {
        // Held where it is, so only how the lizard comes at it matters.
        if (i === 0 || g.swimmers()[0].state === 'cruise' || g.swimmers()[0].state === 'curious') g.placeSwimmer(0, -2.1, 1.9, yaw);
        g.setInput({ move: { x: 0, y: 1 } }, 5);
        g.advance(5);
        const f = g.swimmers()[0];
        if (seq[seq.length - 1] !== f.state) seq.push(f.state);
      }
      return { seq, gap: g.swimmers()[0].x - g.player().x };
    };
    const faced = swimAt(-Math.PI / 2);
    for (let i = 0; i < 12 && g.swimmers()[0].bites === 0; i++) g.advance(5);
    const bitten = { run: g.run(), bites: g.swimmers()[0].bites };
    g.restart();
    const behind = swimAt(Math.PI / 2);
    return { faced, bitten, behind };
  });
  expect(s.faced.seq).toContain('bite');
  // It went for the lizard from further off than a pup it surprises from the side would.
  expect(s.faced.gap).toBeGreaterThan(0.3);
  expect(s.bitten.bites).toBe(1);
  expect(s.bitten.run.state).not.toBe('caught');
  expect(s.bitten.run.goals.find((o) => o.id === 'shark')!.done).toBe(true);
  expect(s.behind.seq).toContain('bolt');
  expect(s.behind.seq).not.toContain('bite');
});

test('a shark pup comes over to circle a swimmer, bites one that suddenly turns on it, and rays veer off from a swimmer heading at them', async ({ page }) => {
  await bootLagoon(page, { swimmers: true });
  const s = await page.evaluate(() => {
    const g = window.__lagoon!;
    // Floating still in the west pool, a pup cruising by takes an interest and comes round.
    g.teleport(-2.6, 1.9, 0, -0.12);
    g.placeSwimmer(0, -2.0, 1.6, 0);
    let curious = false;
    let nearest = Infinity;
    for (let i = 0; i < 80 && !curious; i++) {
      g.advance(10);
      const f = g.swimmers()[0];
      curious = f.state === 'curious';
      nearest = Math.min(nearest, Math.hypot(f.x + 2.6, f.z - 1.9));
    }
    // It's crossing just ahead: the lizard, down to its last bite, turns sharply and swims straight at it.
    g.setVitals({ health: 0.25 });
    g.placeSwimmer(0, -2.37, 1.9, 0);
    g.advance(2);
    g.teleport(-2.6, 1.9, Math.PI / 2, -0.12);
    const seq: string[] = [];
    let danger = 'none';
    for (let i = 0; i < 40 && g.run().state !== 'caught'; i++) {
      g.setInput({ move: { x: 0, y: 1 } }, 2);
      g.advance(2);
      const f = g.swimmers()[0];
      if (f.state === 'bite') danger = g.run().danger;
      if (seq[seq.length - 1] !== f.state) seq.push(f.state);
    }
    const bitten = { run: g.run(), bites: g.swimmers()[0].bites };
    g.restart();
    // A ray in the same pool: swim straight at it from 0.3 m.
    const r = g.swimmers().findIndex((f) => f.kind === 'ray' && f.pool === 0);
    const ray = g.swimmers()[r];
    g.placeSwimmer(r, ray.x, ray.z, Math.PI / 2);
    g.teleport(ray.x - 0.3, ray.z, Math.PI / 2, -0.12);
    let shy = false;
    let closest = Infinity;
    for (let i = 0; i < 10; i++) {
      g.setInput({ move: { x: 0, y: 1 } }, 6);
      g.advance(6);
      const f = g.swimmers()[r];
      const p = g.player();
      shy ||= f.state === 'shy';
      closest = Math.min(closest, Math.hypot(f.x - p.x, f.z - p.z));
    }
    return { curious, nearest, seq, danger, bitten, shy, closest };
  });
  expect(s.curious).toBe(true);
  expect(s.nearest).toBeLessThan(0.5);
  expect(s.seq.slice(0, 2)).toEqual(['cruise', 'bite']);
  expect(s.danger).toBe('chased');
  expect(s.bitten.run.state).toBe('caught');
  expect(s.bitten.bites).toBe(1);
  expect(s.shy).toBe(true);
  expect(s.closest).toBeGreaterThan(0.15);
});

test("the dammed pool holds the log: shoved before the wrack is broken it stays aground, and the hint turns to the dam", async ({ page }) => {
  await bootLagoon(page);
  const s = await page.evaluate(() => {
    const g = window.__lagoon!;
    const before = g.run().objective.hint;
    const l0 = g.log();
    const mid = l0.spine[Math.floor(l0.spine.length / 2)];
    g.teleport(mid.x, mid.z - 0.12, 0, -0.07);
    g.advance(5);
    for (let k = 0; k < 20; k++) {
      g.setInput({ move: { x: 0, y: 1 }, jump: k % 4 === 0 }, 6);
      g.advance(6);
    }
    return { before, log: g.log(), after: g.run().objective.hint };
  });
  expect(s.log.state).toBe('aground');
  expect(s.before).toContain('stuck log');
  expect(s.after).toMatch(/wrack/i);
});
