const { chromium } = require('playwright');
const fs = require('fs');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage();
  p.on('pageerror', (e) => console.log('PAGE', e.message));
  await p.goto('http://localhost:5173/?test&level=island');
  await p.waitForFunction(() => window.__game && window.__game.ready && window.__scene, null, { timeout: 90000 });
  await p.waitForTimeout(500);
  const data = await p.evaluate(() => {
    const g = window.__game, scene = window.__scene;
    const X0 = -0.4, X1 = 4.0, Z0 = -4.0, Z1 = 4.0;
    const terrain = scene.getObjectByName('terrain');
    const inner = terrain.children[0];
    const pos = inner.geometry.attributes.position, col = inner.geometry.attributes.color;
    const n = Math.round(Math.sqrt(pos.count));
    const cells = n - 1, size = 8;
    const ix0 = Math.round((X0 / size + 0.5) * cells), ix1 = Math.round((X1 / size + 0.5) * cells);
    const iz0 = Math.round((Z0 / size + 0.5) * cells), iz1 = Math.round((Z1 / size + 0.5) * cells);
    const h = [], c = [];
    for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
      const i = iz * n + ix; h.push(+pos.getY(i).toFixed(5));
      c.push(+col.getX(i).toFixed(3), +col.getY(i).toFixed(3), +col.getZ(i).toFixed(3));
    }
    const obs = g.obstacles();
    const want = new Set(obs.filter((o) => o.kind === 'rock' && o.x > X0 - 0.2).map((o) => o.name));
    const rocks = [];
    scene.traverse((m) => {
      if (!m.isMesh || !want.has(m.name)) return;
      m.updateWorldMatrix(true, false);
      const ge = m.geometry, P = ge.attributes.position, idx = ge.index;
      const v = new (m.matrixWorld.constructor === undefined ? Object : Object)();
      const verts = [];
      const tmp = m.position.clone();
      for (let i = 0; i < P.count; i++) { tmp.fromBufferAttribute(P, i).applyMatrix4(m.matrixWorld); verts.push(+tmp.x.toFixed(4), +tmp.y.toFixed(4), +tmp.z.toFixed(4)); }
      const C = ge.attributes.color; const vc = [];
      if (C) for (let i = 0; i < C.count; i++) vc.push(+C.getX(i).toFixed(3), +C.getY(i).toFixed(3), +C.getZ(i).toFixed(3));
      const mat = Array.isArray(m.material) ? m.material[0] : m.material;
      rocks.push({ name: m.name, verts, index: idx ? Array.from(idx.array) : null, colors: vc, tint: mat.color ? mat.color.toArray().map((x) => +x.toFixed(3)) : [0.4, 0.4, 0.4] });
    });
    const algae = g.algae().filter((a) => a.x > X0).map((a) => [a.x, a.y, a.z, a.grown].map((x) => +x.toFixed(4)));
    return { grid: { x0: (ix0 / cells - 0.5) * size, z0: (iz0 / cells - 0.5) * size, step: size / cells, nx: ix1 - ix0 + 1, nz: iz1 - iz0 + 1 }, h, c, rocks, algae, start: g.player ? g.player() : null, obsNames: obs.filter(o=>o.x>X0).map(o=>o.name+':'+o.kind) };
  });
  fs.writeFileSync('/home/user/scratch/island.json', JSON.stringify(data));
  console.log(data.grid, data.h.length, data.rocks.length, data.algae.length, JSON.stringify(data.start).slice(0, 300));
  console.log(data.obsNames.join(' '));
  await b.close();
})();
