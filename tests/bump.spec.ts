import { expect, test } from '@playwright/test';
import { bootDunes } from './helpers/bootDunes';

test('a frozen hatchling the lizard walks into is pushed along and scurries on', async ({ page }) => {
  const errors = await bootDunes(page, { hatchlings: [0] });
  const r = await page.evaluate(() => {
    const g = window.__dunes!;
    g.placeHatchling(0, -5.0, 0.4, Math.PI / 2);
    let k = 0;
    while (g.hatchlings()[0].phase !== 'freeze' && k < 600) {
      g.advance(5);
      k += 5;
    }
    const h = g.hatchlings()[0];
    g.teleport(h.x, h.z - 0.13, 0);
    g.setInput({ move: { x: 0, y: 1 } }, 30);
    let phase = h.phase;
    for (let i = 0; i < 30 && phase === 'freeze'; i++) {
      g.advance(1);
      phase = g.hatchlings()[0].phase;
    }
    return { frozen: h.phase, phase };
  });
  expect(r.frozen).toBe('freeze');
  expect(r.phase).toBe('run');
  expect(errors).toEqual([]);
});
