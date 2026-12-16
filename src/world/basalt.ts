import { valueNoise } from './noise';

/**
 * Cells of lava: the nearest of a jittered grid of centres `size` (m) apart, as cracked basalt
 * breaks into blocks and pahoehoe into lobes. Fills and returns one shared object (read it before
 * the next call): `edge` is how far from the boundary with the next cell (in cell sizes, 0 on it),
 * `d` how far from this cell's centre (in cell sizes), `id` a number of the cell's own in [-1, 1]
 * and `rise` how far its top stands proud (0..1, tilted its own way about its middle).
 */
export const cell = { edge: 1, d: 0, id: 0, rise: 0 };
export function lavaCells(x: number, z: number, size: number, seed: number, tilt = 0.9) {
  const gx = x / size;
  const gz = z / size;
  const xi = Math.floor(gx);
  const zi = Math.floor(gz);
  let d1 = 9;
  let d2 = 9;
  let bx = 0;
  let bz = 0;
  let fx = 0;
  let fz = 0;
  for (let i = -1; i <= 1; i++) {
    for (let j = -1; j <= 1; j++) {
      const cx = xi + i;
      const cz = zi + j;
      const px = cx + 0.5 + 0.4 * valueNoise(cx, cz, seed);
      const pz = cz + 0.5 + 0.4 * valueNoise(cx, cz, seed + 1);
      const d = Math.hypot(gx - px, gz - pz);
      if (d < d1) {
        d2 = d1;
        d1 = d;
        bx = cx;
        bz = cz;
        fx = px;
        fz = pz;
      } else if (d < d2) d2 = d;
    }
  }
  cell.edge = (d2 - d1) * 0.5;
  cell.d = d1;
  cell.id = valueNoise(bx, bz, seed + 2);
  const t = tilt * (valueNoise(bx, bz, seed + 3) * (gx - fx) + valueNoise(bx, bz, seed + 4) * (gz - fz));
  cell.rise = Math.max(0, Math.min(1, 0.55 + 0.35 * cell.id + t));
  return cell;
}

/**
 * Pahoehoe, young smooth lava as on Fernandina: lobes a hand or two across, each a low swelling
 * dome, cracked open along the seams between them, with ropy folds wrinkling their skins. Height
 * (m) to add over the lava, up to about `amp`, and how much (x, z) is in a seam (0..1) and on a
 * rope's crest (0..1) for colouring, in `pahoe`.
 */
export const pahoe = { seam: 0, rope: 0 };
export function pahoehoe(x: number, z: number, amp: number): number {
  const lobe = lavaCells(x, z, 0.42, 61, 0.4);
  const dome = Math.max(0, 1 - lobe.d * lobe.d * 1.4) * (0.6 + 0.4 * lobe.rise);
  const seam = Math.max(0, 1 - lobe.edge / 0.07);
  // The ropes: folds pushed up across each lobe, curving round its front.
  const dir = lobe.id * 3;
  const along = x * Math.cos(dir) + z * Math.sin(dir) + 0.05 * valueNoise(x / 0.15, z / 0.15, 62);
  const rope = Math.max(0, Math.sin(along * ((2 * Math.PI) / 0.08))) * (1 - seam) * Math.min(1, lobe.d * 2.5);
  pahoe.seam = seam;
  pahoe.rope = rope;
  return amp * (0.75 * dome * (1 - seam * seam) + 0.12 * rope) - amp * 0.35 * seam;
}
