import { expect, test } from '@playwright/test';
import { bootBeach } from './helpers/bootBeach';
import { screenshot } from './helpers/screenshot';

/**
 * The sea lion beach (`?level=beach`): the ground, the bull's warning and charge, a pup's nudge, the
 * rival males' displays, face-offs body to body, winning and holding a display rock, and the female.
 */

test('the beach loads: the reef start, the sea lions, the lek and its males, the seabirds', async ({ page }) => {
  const errors = await bootBeach(page);
  const s = await page.evaluate(() => {
    const g = window.__beach!;
    let worst = 0;
    for (let i = 0; i < 40; i++) {
      const x = -4.5 + (i % 8) * 1.2;
      const z = -4.5 + Math.floor(i / 8) * 2.2;
      const hit = g.groundAt(x, z, 1);
      if (hit !== null && hit - g.terrainHeight(x, z) < 0.01) worst = Math.max(worst, Math.abs(hit - g.terrainHeight(x, z)));
    }
    const start = g.start();
    g.advance(30);
    return { worst, start, player: g.player(), sealions: g.sealions(), rivals: g.rivals(), rocks: g.displayRocks(), birds: g.birds(), run: g.run(), bullDepth: g.depth(g.sealions().bull.x, g.sealions().bull.z) };
  });
  expect(errors).toEqual([]);
  expect(s.worst).toBeLessThan(0.006);
  // On the reef, out of the water.
  expect(s.player.swimming).toBe(false);
  expect(Math.hypot(s.player.x - s.start.x, s.player.z - s.start.z)).toBeLessThan(0.05);
  expect(s.sealions.cows.length).toBe(5);
  expect(s.sealions.pups.length).toBe(3);
  expect(s.sealions.bull.state).toBe('patrol');
  // He swims his beat in water deep enough to swim in.
  expect(s.bullDepth).toBeGreaterThan(0.14);
  // Each male on top of his rock, each rock his.
  expect(s.rivals.owner).toEqual([0, 1, 2]);
  s.rivals.males.forEach((m, i) => {
    expect(Math.hypot(m.x - s.rocks[i].x, m.z - s.rocks[i].z)).toBeLessThan(s.rocks[i].r);
    expect(m.y).toBeGreaterThan(s.rocks[i].top - 0.02);
  });
  expect(s.birds.filter((b) => b.kind === 'penguin').length).toBe(4);
  expect(s.birds.filter((b) => b.kind === 'cormorant').length).toBe(2);
  expect(s.run.goals.length).toBe(4);
  // Being chosen is the objective, not a goal.
  expect(s.run.goals.map((x) => x.id)).not.toContain('chosen');
  expect(s.run.objective).toMatchObject({ text: 'Be chosen by a female', done: false });
  await screenshot(page, 'beach-start.png');
});

test('the bull warns a lizard on his beach, then charges: standing still it is hit, running off his stretch it gets away', async ({ page }) => {
  const errors = await bootBeach(page, { sealions: true });
  const r = await page.evaluate(() => {
    const g = window.__beach!;
    const steps = (s: number, input?: { move: { x: number; y: number }; run?: boolean }) => {
      if (input) g.setInput(input, Math.round(s * 60));
      g.advance(Math.round(s * 60));
    };
    const bull = g.sealions().bull;
    // Up the sand in front of him, and on his stretch.
    let x = bull.x;
    g.teleport(x, g.shoreZ(x) + 0.5, Math.PI);
    let seen = '';
    for (let i = 0; i < 80 && g.sealions().bull.hits === 0; i++) {
      steps(0.1);
      const st = g.sealions().bull.state[0];
      if (!seen.endsWith(st)) seen += st;
    }
    const hit = { seen, ...g.sealions().bull, vitals: g.vitals() };
    // Off his beach while he goes back to his beat; then down onto it, and up the beach as he rears.
    g.teleport(0, 2.8, 0);
    for (let i = 0; i < 150 && g.sealions().bull.state !== 'patrol'; i++) steps(0.1);
    steps(4.5);
    // Straight up the beach from in front of him, in a lane clear of the cows and pups lying there.
    const s = g.sealions();
    const lying = [...s.cows, ...s.pups].map((c) => c.x);
    x = [0, -0.2, 0.2, -0.4, 0.4, -0.6, 0.6, -0.8, 0.8, -1, 1].map((d) => s.bull.x + d).find((lx) => lying.every((cx) => Math.abs(cx - lx) > 0.25))!;
    g.teleport(x, g.shoreZ(x) + 0.7, 0);
    for (let i = 0; i < 40 && g.sealions().bull.state !== 'rear'; i++) steps(0.1);
    const reared = g.sealions().bull.state;
    // Running off up the beach until he gives up (at most his 6 s charge).
    for (let i = 0; i < 90 && ['rear', 'charge'].includes(g.sealions().bull.state); i++) steps(0.1, { move: { x: 0, y: 1 }, run: true });
    // The goals are looked at before the sea lions move, so a dodge ticks on the next step.
    g.advance(1);
    const p = g.player();
    return { hit, reared, dodge: g.sealions().bull, off: !g.onBullStretch(p.x, p.z), goals: g.run().goals.filter((x) => x.done).map((x) => x.id) };
  });
  expect(r.hit.seen).toMatch(/^p?rc/);
  expect(r.hit.hits).toBe(1);
  // Sixty percent of its health gone, and thrown aside.
  expect(r.hit.vitals.health).toBeCloseTo(0.4, 2);
  expect(r.reared).toBe('rear');
  expect(r.off).toBe(true);
  expect(r.dodge.dodged).toBe(1);
  expect(r.dodge.hits).toBe(1);
  expect(r.goals).toContain('bull');
  expect(errors).toEqual([]);
});

test("once the bull charges he's committed: walking up the beach off his stretch, the lizard is still caught and hurt", async ({ page }) => {
  const errors = await bootBeach(page, { sealions: true });
  const r = await page.evaluate(() => {
    const g = window.__beach!;
    const s = g.sealions();
    const lying = [...s.cows, ...s.pups];
    const x = [-1.2, -1.4, -1.0, -1.6, -0.8, -2.8, -3.0].find((lx) => lying.every((c) => Math.hypot(c.x - lx, c.z - (g.shoreZ(lx) + 1.3)) > 0.5))!;
    g.teleport(x, g.shoreZ(x) + 1.3, 0);
    g.placeBull(x, g.shoreZ(x) - 0.3, 0, 'patrol');
    let offStretch = false;
    for (let i = 0; i < 70 && g.sealions().bull.hits === 0; i++) {
      if (g.sealions().bull.state === 'charge') g.setInput({ move: { x: 0, y: 0.5 } }, 6);
      g.advance(6);
      const p = g.player();
      if (!g.onBullStretch(p.x, p.z)) offStretch = true;
    }
    return { offStretch, bull: g.sealions().bull, vitals: g.vitals() };
  });
  expect(r.offStretch).toBe(true);
  expect(r.bull.hits).toBe(1);
  expect(r.vitals.health).toBeLessThan(0.7);
  expect(errors).toEqual([]);
});

test('a curious pup comes over and nudges the lizard, then goes back to its mother', async ({ page }) => {
  const errors = await bootBeach(page, { sealions: true });
  const r = await page.evaluate(() => {
    const g = window.__beach!;
    const pup = g.sealions().pups[0];
    g.teleport(pup.x + 0.35, pup.z, -Math.PI / 2);
    const before = g.player();
    let seen = '';
    for (let i = 0; i < 40; i++) {
      g.advance(6);
      const st = g.sealions().pups[0].state[0];
      if (!seen.endsWith(st)) seen += st;
    }
    const after = g.player();
    const mother = g.sealions().cows[g.sealions().pups[0].mother];
    return { mother, seen, nudges: g.sealions().nudges, moved: Math.hypot(after.x - before.x, after.z - before.z), goals: g.run().goals.filter((x) => x.done).map((x) => x.id) };
  });
  expect(r.seen).toMatch(/^r?cnb/);
  expect(r.nudges).toBe(1);
  // Her pup's nudge woke its mother: she's sitting up, barking for the bull.
  expect(r.mother.alarm).toBeGreaterThan(0);
  expect(r.mother.lift).toBeGreaterThan(0.6);
  expect(r.moved).toBeGreaterThan(0.03);
  expect(r.goals).toContain('pup');
  expect(errors).toEqual([]);
});

test("standing its ground facing the young male, the lizard bobs back (moving off cuts it short, counting nothing), but bobbing never beats him; up on his rock's top with him off it, it wins the rock, which glows for good; keeping him off it when he comes back sees him off, but no female comes to his rock", async ({ page }) => {
  const errors = await bootBeach(page, { rivals: true });
  const r = await page.evaluate(() => {
    const g = window.__beach!;
    const steps = (s: number, input?: { move: { x: number; y: number } }) => {
      if (input) g.setInput(input, Math.round(s * 60));
      g.advance(Math.round(s * 60));
    };
    // Up onto his rock's top and staying there (he's the easy one): walking for its middle; up there,
    // facing him, and pushing back only when he's on it. Until `done`, or `s` seconds.
    const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
    const takeTop = (done: () => boolean, s = 20) => {
      const rk = g.displayRocks()[0];
      for (let f = 0; f < s * 60 && !done(); f++) {
        const pl = g.player();
        const m = g.rivals().males[0];
        const near = Math.hypot(m.x - pl.x, m.z - pl.z);
        let turn = wrap(Math.atan2(rk.x - pl.x, rk.z - pl.z) - pl.yaw);
        let y = 1;
        if (g.rivals().claiming) {
          turn = wrap(Math.atan2(m.x - pl.x, m.z - pl.z) - pl.yaw);
          y = near < 0.16 && Math.abs(turn) < 0.6 ? 1 : 0;
        }
        g.setInput({ move: { x: Math.max(-1, Math.min(1, -turn * 2.5)), y } }, 1);
        g.advance(1);
      }
      return done();
    };
    // The clock runs once it has moved.
    steps(0.2, { move: { x: 0, y: 0.3 } });
    const rock = g.displayRocks()[0];
    const toward = (x: number, z: number) => Math.atan2(rock.x - x, rock.z - z);
    const face = g.rivals().males[0].yaw;
    const stand = { x: rock.x + 0.5 * Math.sin(face), z: rock.z + 0.5 * Math.cos(face) };
    g.teleport(stand.x, stand.z, toward(stand.x, stand.z));
    // Facing him and still, it bobs back on its own; moving mid-bob cuts it short.
    for (let i = 0; i < 60 && g.rivals().playerDisplay < 0.3; i++) steps(0.05);
    const bobbing = g.rivals().playerDisplay;
    steps(0.05, { move: { x: 0.5, y: 0 } });
    const flinch = { display: g.rivals().playerDisplay, exchanges: g.rivals().males[0].exchanges };
    g.teleport(stand.x, stand.z, toward(stand.x, stand.z));
    // Standing its ground for 9 s: he escalates, but stays on his rock.
    let level = 0;
    for (let i = 0; i < 180; i++) {
      steps(0.05);
      level = Math.max(level, g.rivals().males[0].level);
    }
    const stood = { state: g.rivals().males[0].state, exchanges: g.rivals().males[0].exchanges, owner: g.rivals().owner[0], level, answered: g.rivals().displaysAnswered };
    // Bobbing never wins it: he's still there, on his rock.
    // Up on its top, him off it (his rush carries him off), for a moment and a half: the rock is won.
    g.teleport(stand.x, stand.z, toward(stand.x, stand.z));
    let ring = 0;
    const won = takeTop(() => {
      ring = Math.max(ring, g.rivals().claiming?.t ?? 0);
      return g.rivals().won[0];
    });
    const beaten = { state: g.rivals().males[0].state, owner: g.rivals().owner[0], wins: g.rivals().shoveWins, flat: g.rivals().males[0].flat };
    const message = document.querySelector('.notes')!.textContent;
    const claimed = { owner: g.rivals().owner[0], won: g.rivals().won };
    // He comes back for it; kept off its top as long, he gives up: that's defending it.
    g.rivalTo(0, 'return');
    for (let i = 0; i < 200 && g.rivals().males[0].state !== 'warn'; i++) steps(0.1);
    takeTop(() => g.rivals().defended > 0, 25);
    const defended = g.rivals().defended;
    steps(2);
    return { bobbing, flinch, stood, won, ring, beaten, message, claimed, defended, rivals: g.rivals(), run: g.run() };
  });
  expect(r.bobbing).toBeGreaterThan(0);
  expect(r.flinch).toEqual({ display: -1, exchanges: 0 });
  // He escalates to push-ups as it holds its ground, but doesn't go.
  expect(r.stood.state).toBe('warn');
  expect(r.stood.owner).toBe(0);
  expect(r.stood.exchanges).toBeGreaterThan(1);
  expect(r.stood.level).toBeGreaterThan(0);
  expect(r.stood.answered).toBeGreaterThan(1);
  expect(r.won).toBe(true);
  expect(r.ring).toBeGreaterThan(1.4);
  expect(r.beaten).toMatchObject({ state: 'retreat', owner: 'player', wins: 1, flat: true });
  expect(r.claimed).toEqual({ owner: 'player', won: [true, false, false] });
  expect(r.defended).toBe(1);
  // The glow stays once claimed.
  expect(r.rivals.won[0]).toBe(true);
  // The females only come to the old male's rock.
  expect(r.rivals.females.every((f) => f.state === 'bask')).toBe(true);
  expect(r.message).toContain('Rock 1 won!');
  expect(errors).toEqual([]);
});

test("the old male chases the lizard off; led onto the bull's beach the bull charges him off, and his rock brings a female, who ignores a cold display but chooses a warm one", async ({ page }) => {
  const errors = await bootBeach(page, { rivals: true, sealions: true });
  const r = await page.evaluate(() => {
    const g = window.__beach!;
    const steps = (s: number, input?: { move: { x: number; y: number } }) => {
      if (input) g.setInput(input, Math.round(s * 60));
      g.advance(Math.round(s * 60));
    };
    steps(0.2, { move: { x: 0, y: 0.3 } });
    const rock = g.displayRocks()[1];
    // Near his rock: he displays, then comes off it after the lizard.
    g.teleport(rock.x, rock.z - 0.5, 0);
    for (let i = 0; i < 60 && g.rivals().males[1].state !== 'chase'; i++) steps(0.1);
    const chased = g.rivals().males[1].state;
    steps(2);
    // Down on the bull's stretch, the old male close behind the lizard, the bull just off the beach in front.
    const s = g.sealions();
    const lying = [...s.cows, ...s.pups];
    const x = [-1.2, -1.4, -1.0, -1.6, -0.8].find((lx) => lying.every((c) => Math.hypot(c.x - lx, c.z - (g.shoreZ(lx) + 0.6)) > 0.45))!;
    const z = g.shoreZ(x) + 0.6;
    g.teleport(x, z - 0.25, Math.PI);
    g.placeRival(1, x, z, Math.PI);
    g.placeBull(x, g.shoreZ(x) - 0.4, 0, 'patrol');
    let seen = '';
    for (let i = 0; i < 60 && g.rivals().males[1].state !== 'routed'; i++) {
      steps(0.1);
      const st = g.sealions().bull.state[0];
      if (!seen.endsWith(st)) seen += st;
    }
    const routed = { male: g.rivals().males[1].state, owner: g.rivals().owner[1], quarry: g.sealions().bull.quarry, routs: g.sealions().bull.routs, hits: g.sealions().bull.hits };
    g.pause({ sealions: true });
    // Up onto his vacant rock: claimed, and a female comes over.
    g.teleport(rock.x, rock.z, 0, rock.top + 0.01);
    steps(4);
    const claimed = g.rivals().owner[1];
    let female = '';
    for (let i = 0; i < 100 && !g.rivals().females.some((f) => f.state === 'watch'); i++) {
      steps(0.1);
      const f = g.rivals().females.find((x) => x.state !== 'bask');
      if (f && !female.endsWith(f.state[0])) female += f.state[0];
    }
    // Facing her and still, it bobs for her; cold, that does nothing.
    const fw = g.rivals().females.find((x) => x.state === 'watch')!;
    g.teleport(rock.x, rock.z, Math.atan2(fw.x - rock.x, fw.z - rock.z), rock.top + 0.01);
    g.setVitals({ warmth: 0.3 });
    const coldHint = g.run().objective.hint;
    let coldBob = false;
    for (let i = 0; i < 30; i++) {
      steps(0.1);
      coldBob ||= g.rivals().playerDisplay >= 0;
    }
    const cold = g.rivals().courtship;
    g.setVitals({ warmth: 0.7 });
    for (let i = 0; i < 80 && !g.rivals().chosen; i++) steps(0.1);
    steps(0.2);
    return { chased, seen, routed, claimed, female, cold, coldBob, coldHint, rivals: g.rivals(), run: g.run() };
  });
  expect(r.chased).toBe('chase');
  expect(r.seen).toMatch(/rc/);
  expect(r.routed).toMatchObject({ male: 'routed', owner: null, routs: 1, hits: 0 });
  expect(r.claimed).toBe('player');
  expect(r.female).toMatch(/^cw?/);
  expect(r.coldHint).toMatch(/cold/i);
  expect(r.coldBob).toBe(true);
  expect(r.cold).toBe(0);
  expect(r.rivals.courtship).toBe(2);
  expect(r.rivals.chosen).toBe(true);
  expect(r.run.state).toBe('home');
  expect(r.run.objective.done).toBe(true);
  expect(errors).toEqual([]);
});

test("face-offs are bodies: a lunge knocks a male back, the seasoned male's lunge bowls over a lizard standing in its way, the old male can't be shoved off his rock head on nor outrun back to it, and nothing holds the lizard", async ({ page }) => {
  const errors = await bootBeach(page, { rivals: true });
  const r = await page.evaluate(() => {
    const g = window.__beach!;
    const steps = (s: number, input?: { move: { x: number; y: number }; run?: boolean; bite?: boolean }) => {
      if (input) g.setInput(input as never, Math.round(s * 60));
      g.advance(Math.round(s * 60));
    };
    const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
    const steer = (x: number, z: number) => {
      const pl = g.player();
      return Math.max(-1, Math.min(1, -wrap(Math.atan2(x - pl.x, z - pl.z) - pl.yaw) * 2.5));
    };
    g.setVitals({ warmth: 0.8, fullness: 0.8 });
    steps(0.2, { move: { x: 0, y: 0.3 } });
    // Right in front of a male, facing him.
    const before = (i: number, d: number) => {
      const m = g.rivals().males[i];
      g.teleport(m.x + d * Math.sin(m.yaw), m.z + d * Math.cos(m.yaw), m.yaw + Math.PI);
    };
    // Running (Shift) is no lunge. F near a male is: it rears up, then springs at the young male and bowls him over.
    before(0, 0.16);
    steps(0.2, { move: { x: 0, y: 0 }, run: true });
    const ran = g.rivals().lunge;
    // A little off to one side (10 degrees) and well back, it turns itself onto him.
    before(0, 0.24);
    const off = g.player();
    g.teleport(off.x, off.z, off.yaw + Math.PI / 18);
    let knock = 0;
    let bowledHim = false;
    const phases: (string | null)[] = [];
    g.setInput({ move: { x: 0, y: 0 }, bite: true } as never, 1);
    for (let i = 0; i < 50; i++) {
      g.advance(1);
      if (i === 0) g.setInput({ move: { x: 0, y: 0 } } as never, 50);
      const now = g.rivals();
      if (now.lunge !== phases[phases.length - 1]) phases.push(now.lunge);
      knock = Math.max(knock, now.males[0].knock);
      bowledHim ||= now.males[0].tumble > 0;
    }
    steps(1);
    // Standing in front of the seasoned male, it's bowled over by his lunge.
    before(2, 0.15);
    for (let i = 0; i < 80 && g.rivals().tumbles === 0; i++) steps(0.1);
    const bowled = g.rivals().tumbles;
    // Walked in on and walked off from: nothing holds it.
    const m2 = g.rivals().males[2];
    const from = Math.hypot(g.player().x - m2.x, g.player().z - m2.z);
    steps(1.2, { move: { x: 0, y: -1 } });
    const pl = g.player();
    const away = Math.hypot(pl.x - g.rivals().males[2].x, pl.z - g.rivals().males[2].z) - from;
    steps(0.8);
    // Up to the old male on his rock.
    const rock = g.displayRocks()[1];
    g.teleport(rock.x, rock.z - 0.25, 0);
    for (let i = 0; i < 30 && !(g.rivals().males[1].state === 'warn' && g.rivals().males[1].pose); i++) steps(0.1, { move: { x: 0, y: 0.5 } });
    // Head on, walking into him and lunging now and then for 12 s: he keeps his rock.
    for (let f = 0; f < 12 * 60; f++) {
      g.setInput({ move: { x: steer(rock.x, rock.z), y: 1 }, bite: f % 50 === 0 } as never, 1);
      g.advance(1);
    }
    const headOn = { won: g.rivals().won[1], state: g.rivals().males[1].state };
    // Up on his top while he's off it: he comes straight at the lizard and shoves it off, and while
    // he's up against it on his rock's flank its count doesn't run.
    g.restart();
    g.pause({ rivals: false });
    g.setVitals({ warmth: 0.8, fullness: 0.8 });
    g.placeRival(1, rock.x + 0.4, rock.z + 0.1, 0);
    g.teleport(rock.x, rock.z, 0, rock.top + 0.01);
    g.setInput({ move: { x: 0, y: 0 } }, 6 * 60);
    g.advance(6 * 60);
    const upFirst = g.rivals().won[1];
    // Lured off it: hanging about below his rock he comes after the lizard, but when it doubles back
    // he races it home on his long legs and is up on his top first.
    g.restart();
    g.pause({ rivals: false });
    g.setVitals({ warmth: 0.8, fullness: 0.8 });
    g.teleport(rock.x, rock.z - 0.7, 0);
    let stage = 'wait';
    let f = 0;
    let raced = 0;
    // Back up on his top after racing home; from there he may well be off after the lizard again.
    let home = false;
    for (; f < 25 * 60 && !g.rivals().won[1]; f++) {
      const p = g.player();
      const m = g.rivals().males[1];
      const near = Math.hypot(m.x - p.x, m.z - p.z);
      let input = { move: { x: steer(rock.x, rock.z), y: 0 }, run: false };
      if (stage === 'wait' && m.state === 'chase') stage = 'flee';
      if (stage === 'flee') {
        input = { move: { x: steer(rock.x + 1.2, rock.z - 1), y: 1 }, run: true };
        if (near > 0.7) stage = 'back';
      } else if (stage === 'back') {
        input = { move: { x: steer(rock.x, rock.z), y: 1 }, run: Math.hypot(rock.x - p.x, rock.z - p.z) > 0.15 };
        if (m.state === 'return') raced++;
        if (raced > 0 && m.onTop) home = true;
        if (g.rivals().claiming) stage = 'hold';
      } else if (stage === 'hold') {
        input = { move: { x: steer(m.x, m.z), y: near < 0.2 ? 1 : 0 }, run: false };
        if (!g.rivals().claiming) stage = 'back';
      }
      g.setInput(input as never, 1);
      g.advance(1);
    }
    return { ran, phases, bowledHim, knock, bowled, away, headOn, upFirst, lured: { won: g.rivals().won[1], raced: raced > 0, home }, run: g.run() };
  });
  expect(r.ran).toBeNull();
  expect(r.phases.slice(0, 3)).toEqual(['gather', 'lunge', 'off']);
  expect(r.bowledHim).toBe(true);
  expect(r.knock).toBeGreaterThan(0.1);
  expect(r.bowled).toBeGreaterThan(0);
  expect(r.away).toBeGreaterThan(0.1);
  expect(r.headOn.won).toBe(false);
  expect(r.upFirst).toBe(false);
  expect(r.lured).toEqual({ won: false, raced: true, home: true });
  expect(errors).toEqual([]);
});

test("the bull leaves a lizard beside his cows alone, until a pup's nudge sets its mother barking", async ({ page }) => {
  const errors = await bootBeach(page, { sealions: true });
  const r = await page.evaluate(() => {
    const g = window.__beach!;
    const steps = (s: number) => g.advance(Math.round(s * 60));
    const s = g.sealions();
    const pup = s.pups[1];
    const cow = s.cows[pup.mother];
    // Beside her on the side away from her pup, on his stretch, the bull right in front.
    const ax = cow.x - pup.x;
    const az = cow.z - pup.z;
    const d = Math.hypot(ax, az);
    const x = cow.x + (ax / d) * 0.22;
    const z = cow.z + (az / d) * 0.22;
    g.teleport(x, z, Math.atan2(-ax, -az));
    const onStretch = g.onBullStretch(x, z);
    const sheltered = g.sheltered(x, z);
    g.placeBull(x, g.shoreZ(x) - 0.3, 0, 'patrol');
    steps(2);
    const quiet = g.sealions().bull.state;
    // Beside her on her pup's side: still sheltered, but the pup comes and nudges; she barks, and the bull comes up the beach.
    const px = cow.x - (ax / d) * 0.2;
    const pz = cow.z - (az / d) * 0.2;
    g.teleport(px, pz, Math.atan2(ax, az));
    const besidePup = g.sheltered(px, pz);
    let seen = '';
    for (let i = 0; i < 80 && g.sealions().bull.state !== 'charge'; i++) {
      steps(0.1);
      const st = g.sealions().bull.state[0];
      if (!seen.endsWith(st)) seen += st;
    }
    return { onStretch, sheltered, besidePup, quiet, seen, nudges: g.sealions().nudges, alarm: g.sealions().cows[pup.mother].alarm };
  });
  expect(r.onStretch).toBe(true);
  expect(r.sheltered).toBe(true);
  expect(r.besidePup).toBe(true);
  expect(r.quiet).toBe('patrol');
  expect(r.nudges).toBe(1);
  expect(r.alarm).toBeGreaterThan(0);
  expect(r.seen).toMatch(/rc$/);
  expect(errors).toEqual([]);
});

test("with the penguin at sea a crab creeps out for its eggs, but only with the lizard about; the lizard sends it off and guards them till the parent's back", async ({ page }) => {
  const errors = await bootBeach(page);
  const r = await page.evaluate(() => {
    const g = window.__beach!;
    const steps = (s: number) => g.advance(Math.round(s * 60));
    // The lizard far off, the penguin gone to sea: the crab stays put.
    g.teleport(0, 3, 0);
    g.nestParent(false);
    steps(6);
    const far = g.nest();
    // On the point, though not by the nests, it comes out for the nearest egg.
    g.teleport(3.3, -2.3, 0);
    let seen = '';
    for (let i = 0; i < 200 && g.nest().state !== 'peck'; i++) {
      steps(0.1);
      if (!seen.endsWith(g.nest().state[0])) seen += g.nest().state[0];
    }
    const pecking = g.nest();
    // Up beside the crab: it runs off back to its crack.
    g.teleport(pecking.x + 0.08, pecking.z + 0.08, 0);
    steps(0.2);
    const scared = g.nest();
    steps(3);
    // The parent comes home and the eggs are whole.
    g.nestParent(true);
    steps(0.2);
    return { far, seen, pecking, scared, after: g.nest(), goals: g.run().goals.filter((x) => x.done).map((x) => x.id) };
  });
  expect(r.far).toMatchObject({ state: 'lurk', left: 4 });
  expect(r.seen).toMatch(/^l?cp$/);
  expect(r.pecking.state).toBe('peck');
  expect(r.scared.state).toBe('flee');
  expect(r.scared.scares).toBe(1);
  expect(r.after.left).toBe(4);
  expect(r.after.guarded).toBe(1);
  expect(r.goals).toContain('egg');
  expect(errors).toEqual([]);
});

test("left alone at the penguins' eggs, the crab breaks one, which doesn't count as guarding them; they're laid again by the next trip", async ({ page }) => {
  const errors = await bootBeach(page);
  const r = await page.evaluate(() => {
    const g = window.__beach!;
    g.teleport(3.3, -2.3, 0);
    g.nestParent(false);
    for (let i = 0; i < 400 && g.nest().left === 4; i++) g.advance(6);
    const broken = g.nest();
    g.nestParent(true);
    g.advance(12);
    const after = g.nest();
    const goals = g.run().goals.filter((x) => x.done).map((x) => x.id);
    g.nestParent(false);
    g.advance(12);
    return { broken, after, goals, next: g.nest().left };
  });
  expect(r.broken.left).toBe(3);
  expect(r.broken.pecked).toBeGreaterThanOrEqual(5);
  expect(r.after.guarded).toBe(0);
  expect(r.goals).not.toContain('egg');
  expect(r.next).toBe(4);
  expect(errors).toEqual([]);
});

test('the cormorant that goes to sea takes the seaweed too, well off its rock, then goes back to its trips', async ({ page }) => {
  const errors = await bootBeach(page);
  const r = await page.evaluate(() => {
    const g = window.__beach!;
    g.advance(1);
    g.placeSeaweed(2.35, -4.45);
    let seen = '';
    for (let i = 0; i < 260 && g.seaweed().state !== 'nest'; i++) {
      g.advance(6);
      const st = g.seaweed().state;
      const mark = st === 'display' ? 'D' : st[0];
      if (!seen.endsWith(mark)) seen += mark;
    }
    const taken = g.seaweed();
    for (let i = 0; i < 150 && g.birdTrips()[1].state === 'ashore'; i++) g.advance(12);
    return { seen, taken, trip: g.birdTrips()[1].state };
  });
  expect(r.seen).toBe('fcDn');
  expect(r.taken).toMatchObject({ to: 1, given: 1 });
  expect(r.trip).not.toBe('ashore');
  expect(errors).toEqual([]);
});

test('nosing the drift seaweed to the drying cormorant: it sees it and comes down for it, carries it to its nest and displays over it', async ({ page }) => {
  const errors = await bootBeach(page);
  const r = await page.evaluate(() => {
    const g = window.__beach!;
    const w = g.seaweed();
    const start = { x: w.x, z: w.z, depth: g.depth(w.x, w.z), state: w.state, drying: w.cormorant.drying };
    // Swimming up behind it, then on toward the point and the cormorant, the clump caught on its snout.
    const c = w.cormorant;
    const aim = Math.atan2(c.x - w.x, c.z - w.z);
    g.teleport(w.x - Math.sin(aim) * 0.12, w.z - Math.cos(aim) * 0.12, aim, -0.03);
    let seen = '';
    for (let i = 0; i < 240 && g.seaweed().state !== 'nest'; i++) {
      if (g.seaweed().state === 'adrift') g.setInput({ move: { x: 0, y: 1 } }, 6);
      g.advance(6);
      const st = g.seaweed().state;
      const mark = st === 'display' ? 'D' : st[0];
      if (!seen.endsWith(mark)) seen += mark;
    }
    const displayed = g.seaweed();
    g.advance(240);
    return { start, seen, displayed, after: g.seaweed(), goals: g.run().goals.filter((x) => x.done).map((x) => x.id), birds: g.birdGoals() };
  });
  expect(r.start.state).toBe('adrift');
  expect(r.start.depth).toBeGreaterThan(0.02);
  expect(r.start.drying).toBe(true);
  // Pushed, fetched, carried, displayed over, left in the nest.
  expect(r.seen).toBe('afcDn');
  expect(r.displayed.given).toBe(1);
  expect(r.displayed.shoves).toBeGreaterThan(0);
  expect(r.goals).toContain('gift');
  // Back on its rock, drying its wings again, the seaweed on the lava by it.
  expect(r.after.cormorant.drying).toBe(true);
  expect(Math.hypot(r.after.x - r.after.cormorant.x, r.after.z - r.after.cormorant.z)).toBeLessThan(0.15);
  expect(errors).toEqual([]);
});

test('the penguins swim only over open water: their loops keep clear of the lava and the rocks', async ({ page }) => {
  const errors = await bootBeach(page);
  const bad = await page.evaluate(() => {
    const g = window.__beach!;
    g.advance(1);
    const out: string[] = [];
    for (const l of g.swimLoops()) {
      for (let k = 0; k < 96; k++) {
        const a = (k / 96) * Math.PI * 2;
        const x = l.x + Math.cos(a) * l.rx;
        const z = l.z + Math.sin(a) * l.rz;
        // A penguin's body round its middle, as well as the middle itself.
        for (const [dx, dz] of [[0, 0], [0.06, 0], [-0.06, 0], [0, 0.06], [0, -0.06]]) {
          const top = Math.max(g.terrainHeight(x + dx, z + dz), g.groundAt(x + dx, z + dz, 2) ?? -9);
          if (top > -0.07) out.push(`${x.toFixed(2)},${z.toFixed(2)}: ${top.toFixed(3)}`);
        }
      }
    }
    return out;
  });
  expect(bad).toEqual([]);
  expect(errors).toEqual([]);
});

test('the sea lions lie on the sand: a cow lying down or sitting up rests her belly and rump on it, never above', async ({ page }) => {
  const errors = await bootBeach(page);
  const cows = await page.evaluate(() => {
    window.__beach!.advance(1);
    return window.__beach!.sealions().cows;
  });
  for (const c of cows) {
    // Rump to mid-belly: on the sand (a little sunk in, at most), lying or sitting up.
    for (const gap of c.gaps.slice(0, 4)) {
      expect(gap).toBeGreaterThan(-0.01);
      expect(gap).toBeLessThan(0.008);
    }
  }
  // Sitting up, her chest is lifted off the sand on her fore-flippers.
  const sitting = cows.find((c) => c.lift === 1)!;
  expect(sitting.gaps[sitting.gaps.length - 2]).toBeGreaterThan(0.02);
  expect(errors).toEqual([]);
});

test('a standing penguin is solid: the lizard walking into it stops against it', async ({ page }) => {
  const errors = await bootBeach(page);
  const r = await page.evaluate(() => {
    const g = window.__beach!;
    // The second penguin on the point stands still (the first goes to sea).
    const [px, pz] = [3.55, -3.45];
    g.teleport(px - 0.18, pz, Math.PI / 2);
    g.advance(2);
    g.setInput({ move: { x: 0, y: 1 } }, 100);
    g.advance(100);
    return { gap: Math.hypot(g.player().x - px, g.player().z - pz) };
  });
  expect(r.gap).toBeGreaterThan(0.04);
  expect(errors).toEqual([]);
});

test('a penguin and a cormorant go to sea and come back: in from the edge, swimming and diving clear of rock, out onto the rock', async ({ page }) => {
  const errors = await bootBeach(page);
  const r = await page.evaluate(() => {
    const g = window.__beach!;
    const seen = ['', ''];
    const dived = [false, false];
    const bad: string[] = [];
    for (let i = 0; i < 1100 && !seen.every((s) => /wisob a$/.test(s)); i++) {
      g.advance(6);
      g.birdTrips().forEach((t, k) => {
        const mark = t.state === 'ashore' ? ' a' : t.state[0];
        if (!seen[k].endsWith(mark)) seen[k] += mark;
        if (t.under > 0.5) dived[k] = true;
        // Its solid body goes with it: trunk, neck and head within its own height of its feet.
        if (t.solid.length < 2 || t.solid.some((d) => d > 0.15)) bad.push(`${t.kind} solid body ${t.solid.map((d) => d.toFixed(3)).join(',')} from it`);
        const top = Math.max(g.terrainHeight(t.x, t.z), g.groundAt(t.x, t.z, 2) ?? -9);
        // At sea, water under it all the way round; ashore and walking, on the ground, not in it or floating.
        if (t.state === 'sea' && top > t.y - 0.005) bad.push(`${t.kind} sea over rock ${t.x.toFixed(2)},${t.z.toFixed(2)}`);
        if ((t.state === 'walk' || t.state === 'back' || t.state === 'ashore') && Math.abs(t.y - top) > 0.004) bad.push(`${t.kind} ${t.state} off the ground by ${(t.y - top).toFixed(3)}`);
      });
    }
    return { seen, dived, bad: bad.slice(0, 5) };
  });
  for (const s of r.seen) expect(s).toMatch(/ awisob a$/);
  expect(r.dived).toEqual([true, true]);
  expect(r.bad).toEqual([]);
  expect(errors).toEqual([]);
});

test('climbing out of a tide pool and up the steep shore, the drawn lizard stays on the rock instead of going into it', async ({ page }) => {
  const errors = await bootBeach(page);
  const climbs = await page.evaluate(() => {
    const g = window.__beach!;
    const out: { from: string; deepest: number; climbed: boolean; out: boolean }[] = [];
    for (const [from, x, z, yaw, run] of [
      ['pool north', 3.6, -2.6, Math.PI, false],
      ['pool east', 3.6, -2.6, Math.PI / 3, false],
      ['west pool', -4.7, -1.4, (240 * Math.PI) / 180, false],
      ['west pool, far side', -4.7, -1.4, (300 * Math.PI) / 180, false],
      ['small pool', 3.15, -2.0, 0, false],
      ['the point', 2.0, -3.4, Math.PI / 2, true],
    ] as const) {
      g.setInput(null);
      g.teleport(x, z, yaw, g.terrainHeight(x, z) + 0.004);
      g.advance(20);
      let deepest = 0;
      let climbed = false;
      let dry = 0;
      for (let k = 0; k < 420 && dry < 20; k++) {
        // Out in the sea, tapping Space keeps it up near the surface.
        g.setInput({ move: { x: 0, y: 1 }, run, jump: run && k % 40 < 20 }, 1);
        g.advance(1);
        const p = g.player();
        climbed ||= p.climbing;
        if (!p.swimming && !p.climbing && p.grounded && p.y > -0.02) dry++;
        if (k % 5 === 0) deepest = Math.max(deepest, g.skinDepth());
      }
      out.push({ from, deepest, climbed, out: dry >= 20 });
    }
    return out;
  });
  // Its head used to go 8 to 9 cm into the rock: the body stayed level halfway up the face.
  for (const c of climbs) {
    expect(c, c.from).toMatchObject({ climbed: true, out: true });
    expect(c.deepest, c.from).toBeLessThan(0.012);
  }
  expect(errors).toEqual([]);
});

test('grazing in a tide pool: nosing up to its side does not haul the lizard out, and letting go stops a climb partway', async ({ page }) => {
  const errors = await bootBeach(page);
  const r = await page.evaluate(() => {
    const g = window.__beach!;
    const out: { from: string; nudged: boolean; climbedAt: number; afterLetGo: { swimming: boolean; climbing: boolean } }[] = [];
    for (const [from, x, z, yaw] of [
      ['pool north', 3.6, -2.6, Math.PI],
      ['west pool', -4.7, -1.4, (240 * Math.PI) / 180],
    ] as const) {
      const start = () => {
        g.setInput(null);
        g.teleport(x, z, yaw, g.terrainHeight(x, z) + 0.004);
        g.advance(20);
      };
      // A second swimming forward: up to the side and a moment against it, not long enough to climb.
      start();
      let nudged = false;
      for (let k = 0; k < 60; k++) {
        g.setInput({ move: { x: 0, y: 1 } }, 1);
        g.advance(1);
        nudged ||= g.player().climbing;
      }
      // Held on, it climbs; let go a few steps in, it stops there and is back in the pool.
      start();
      let climbedAt = -1;
      for (let k = 0; k < 300 && climbedAt < 0; k++) {
        g.setInput({ move: { x: 0, y: 1 } }, 1);
        g.advance(1);
        if (g.player().climbing) climbedAt = k;
      }
      g.setInput({ move: { x: 0, y: 1 } }, 6);
      g.advance(6);
      g.setInput(null);
      g.advance(60);
      const p = g.player();
      out.push({ from, nudged, climbedAt, afterLetGo: { swimming: p.swimming, climbing: p.climbing } });
    }
    return out;
  });
  for (const c of r) {
    expect(c.nudged, c.from).toBe(false);
    expect(c.climbedAt, c.from).toBeGreaterThan(0);
    expect(c.afterLetGo, c.from).toEqual({ swimming: true, climbing: false });
  }
  expect(errors).toEqual([]);
});

test('by a rival the F prompt says "to lunge", hides during the lunge, and is gone away from him', async ({ page }) => {
  const errors = await bootBeach(page, { rivals: true });
  const r = await page.evaluate(() => {
    const g = window.__beach!;
    const el = document.querySelector('.eat-prompt') as HTMLElement;
    const prompt = () => (el.dataset.shown ? el.textContent : null);
    const still = (n: number, bite = false) => {
      g.setInput({ move: { x: 0, y: 0 }, bite } as never, n);
      g.advance(n);
    };
    g.setInput({ move: { x: 0, y: 1 } }, 6);
    g.advance(6);
    const m = g.rivals().males[0];
    g.teleport(m.x, m.z - 1.5, 0);
    still(2);
    const away = prompt();
    g.teleport(m.x, m.z - 0.35, 0);
    still(2);
    const near = prompt();
    still(1, true);
    still(5);
    return { away, near, lunge: g.rivals().lunge, during: prompt() };
  });
  expect(r).toEqual({ away: null, near: 'Fto lunge', lunge: 'gather', during: null });
  expect(errors).toEqual([]);
});

test('walking straight off the reef start into the sea, the lizard swims on rather than sticking on the steep bed', async ({ page }) => {
  const errors = await bootBeach(page);
  const s = await page.evaluate(() => {
    const g = window.__beach!;
    const start = g.player();
    g.setInput({ move: { x: 0, y: 1 } }, 420);
    g.advance(420);
    return { start, end: g.player(), arm: g.camera().arm };
  });
  // Wedged, it stopped 0.45 m out with the camera squeezed in to 8 cm.
  expect(s.end.swimming).toBe(true);
  expect(s.end.z - s.start.z).toBeGreaterThan(0.8);
  expect(s.arm).toBeGreaterThan(0.3);
  expect(errors).toEqual([]);
});

test('climbing the steep rise at the back of the field, the camera stays out at its distance', async ({ page }) => {
  const errors = await bootBeach(page);
  const s = await page.evaluate(() => {
    const g = window.__beach!;
    g.teleport(-4, 4.6, 0);
    g.advance(30);
    let minArm = Infinity;
    let climbed = 0;
    g.setInput({ move: { x: 0, y: 1 } }, 300);
    for (let i = 0; i < 300; i++) {
      g.advance(1);
      minArm = Math.min(minArm, g.camera().arm);
      if (g.player().climbing) climbed++;
    }
    return { minArm, climbed, y: g.player().y, distance: g.camera().distance };
  });
  // The arm's sweep used to start inside the face it climbs and snap the camera in to 5 cm.
  expect(s.climbed).toBeGreaterThan(100);
  expect(s.y).toBeGreaterThan(0.4);
  expect(s.minArm).toBeGreaterThan(s.distance - 0.01);
  expect(errors).toEqual([]);
});
