import { expect, test } from '@playwright/test';
import { bootGame } from './helpers/bootGame';
import { bootDunes } from './helpers/bootDunes';

test('an iguana the lizard is lying on walks off with it on its back', async ({ page }) => {
  const errors = await bootGame(page, { iguanas: [0] });
  const r = await page.evaluate(() => {
    const g = window.__game!;
    const home = g.iguanas()[0].home;
    g.iguanaPlace(0, home.x, home.z, 0, 30);
    g.advance(30);
    const ig = g.iguanas()[0];
    // Dropped onto its back, the lizard settles there.
    g.teleport(ig.x, ig.z, 0, ig.y + 0.035);
    g.advance(60);
    const settled = g.player();
    // Scared, it bolts: the lizard on its back doesn't hold it down, and rides along.
    g.iguanaScare(0, ig.x + 0.3, ig.z + 0.3);
    let worst = 0;
    let mounted = 0;
    for (let i = 0; i < 150; i++) {
      g.advance(1);
      const a = g.iguanas()[0];
      const p = g.player();
      worst = Math.max(worst, Math.hypot(p.x - a.x, p.z - a.z));
      if (p.mounted) mounted++;
    }
    const end = g.iguanas()[0];
    return { settled: settled.mounted, ran: Math.hypot(end.x - ig.x, end.z - ig.z), worst, mounted };
  });
  expect(r.settled).toBe(true);
  // It gets well away (alone it bolts about 30 cm here; held down by its rider it managed 1 cm).
  expect(r.ran).toBeGreaterThan(0.2);
  // The lizard stays up there the whole way, near where it lay.
  expect(r.mounted).toBe(150);
  expect(r.worst).toBeLessThan(0.03);
  expect(errors).toEqual([]);
});

test('the lizard clambers over a coiled racer instead of jamming against it', async ({ page }) => {
  const errors = await bootDunes(page);
  // Walking into the coil from sides where Rapier's controller used to jam on the thin rounded body
  // (every pass hitting it at once) or stop at its steep side, it gets over in two seconds.
  const runs = await page.evaluate(() => {
    const g = window.__dunes!;
    g.advance(2);
    const out: { ri: number; yaw: number; along: number }[] = [];
    for (const [ri, eighth] of [
      [4, 3],
      [8, 4],
      [12, 0],
    ]) {
      const js = g.racerBody(ri).joints;
      const cx = js.reduce((a, j) => a + j.x, 0) / js.length;
      const cz = js.reduce((a, j) => a + j.z, 0) / js.length;
      const yaw = (eighth / 8) * Math.PI * 2;
      const [fx, fz] = [Math.sin(yaw), Math.cos(yaw)];
      g.teleport(cx - fx * 0.22, cz - fz * 0.22, yaw);
      g.advance(5);
      const a = g.player();
      g.setInput({ move: { x: 0, y: 1 } }, 120);
      g.advance(120);
      const b = g.player();
      out.push({ ri, yaw, along: (b.x - a.x) * fx + (b.z - a.z) * fz });
    }
    return out;
  });
  for (const r of runs) expect(r.along, `racer ${r.ri} from ${r.yaw.toFixed(2)}`).toBeGreaterThan(0.15);
  expect(errors).toEqual([]);
});
