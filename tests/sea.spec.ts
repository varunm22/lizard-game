import { expect, test } from '@playwright/test';
import { bootBeach } from './helpers/bootBeach';
import { screenshot } from './helpers/screenshot';

/**
 * The beach's cel-styled sea (`Water.toonSeaMaterial`) and the caustics on the sand under it
 * (`world/seaLight.ts`) compile and draw: their shaders are only built on the first frame drawn.
 */
test('the beach sea and its caustics draw', async ({ page }) => {
  const shaderErrors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && /THREE|shader|program/i.test(m.text())) shaderErrors.push(m.text().slice(0, 300));
  });
  const errors = await bootBeach(page);
  await page.evaluate(() => {
    const g = window.__beach!;
    // Over the shallows, so both the sea and the sea floor are in view.
    g.teleport(0.5, g.shoreZ(0.5) - 0.25, 0);
    g.advance(10, true);
  });
  expect(errors).toEqual([]);
  expect(shaderErrors).toEqual([]);
  await screenshot(page, 'beach-sea.png');
});
