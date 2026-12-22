import { expect, test } from '@playwright/test';
import { bootBeach } from './helpers/bootBeach';
import { screenshot } from './helpers/screenshot';

/**
 * The trial looks on the beach (`render/realLook.ts`, V or `?look=water` / `?look=real`): the cel
 * look with the new sea, and the realistic one. Each compiles and draws without shader errors, costs no more draw calls than the cel look (a sky dome in place of
 * the outline pass), and switching back draws exactly as before.
 */
test('the beach switches to the new sea, the realistic look and back', async ({ page }) => {
  const shaderErrors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && /THREE|shader|program/i.test(m.text())) shaderErrors.push(m.text().slice(0, 300));
  });
  const errors = await bootBeach(page);
  const s = await page.evaluate(() => {
    const g = window.__beach!;
    const cel = g.renderStats();
    const water = (g.setLook('water'), g.renderStats());
    const real = (g.setLook('real'), g.renderStats());
    const back = (g.setLook('cel'), g.renderStats());
    return { cel, water, real, back, look: g.setLook() };
  });
  expect(errors).toEqual([]);
  expect(shaderErrors).toEqual([]);
  expect(s.look).toBe('cel');
  expect(s.water.calls).toBe(s.cel.calls);
  expect(s.real.calls).toBeLessThanOrEqual(s.cel.calls);
  expect(s.back).toEqual(s.cel);
  await page.evaluate(() => window.__beach!.setLook('real'));
  await screenshot(page, 'beach-real-look.png');
});
