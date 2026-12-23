"""Generate the mangrove lagoon's ground cover -> src/assets/lagoon-floor.glb.

Run headless with the `bpy` pip package (Blender as a Python module):

    python3 assets-src/lagoon_floor.py

What photos of Galapagos red mangrove lagoons (iNaturalist, Santa Cruz and Isabela, 2026-12) show
on the ground, at the lizard's scale (~0.19 m long):

- Under the mangroves the mud is hidden under a thick mat of their fallen leaves: leathery
  elliptic blades 6-10 cm long with a smooth edge and a blunt point, most dried silver-grey to
  grey-brown and curled at the edges, fresh ones yellow and orange, a few still green; twigs and
  bark among them, and red mangrove seedlings (a propagule standing in the mud with two or three
  pairs of glossy leaves on top) coming up through it.
- Out on the open mud and the sand bar: fiddler crab burrows, each a hole with a low collar and
  the crab's feeding pellets (little balls of sediment) strewn round it; small horn snails and
  broken shell.
- In the shallows over pale sand: dark olive tufts and mats of filamentous algae in patches, sunk
  leaves going black, lava cobbles rolled off the shore, some filmed green.
- Along the lava: rubble and cobbles of every size piled in the hollows and along the waterline.

Conventions as props.py (Blender space, Z up, exported Y up, real size in metres, coloured per
vertex), each object lying on z = 0 at the origin:

- mleaf_0..5: fallen red mangrove leaves along +X: grey, grey-brown, brown, orange, yellow, green.
- mchip_0..3: cheap leaves for the thick of the mat (6 triangles), dried shades.
- mtwig_0..2: thin twigs along X.
- cobble_0..3: rounded lava cobbles, ~1 m across like litter.py's stones (the game scales them);
  cobble_2/3 have a green algal film on top (for the shallows). Flat base at z = -0.55 * squash.
- clinker_0/1: angular lava rubble, likewise ~1 m.
- grit_0/1: small basalt pebbles (8 triangles), ~1 m, scaled down to millimetres; grain_0/1 the same
  in pale shell and coral bits, for the coarse shell sand of the bar.
- snail_0: a horn snail lying on its side, ~2 cm, along X.
- valve_0/1: a clam's half shell, ~1.5 cm, cupped; shellbit_0: a broken piece of one.
- burrow_0 (mud) / burrow_1 (sand): a fiddler crab's hole, ~6 cm across with its pellets.
- mat_0..2: a low mat of olive filamentous algae, ~1 m across, scaled down to a few cm.
- seedling_0/1: a red mangrove seedling: the propagule standing in the mud, 2-3 leaf pairs at the top.

Everything draws from its own generator (SEED); props.glb, lagoon.glb and litter.glb don't change.
"""

import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy  # noqa: I001,F401 (bpy has to load before bmesh and mathutils)
import bmesh
from mathutils import Vector, noise

from common import srgb  # noqa: E402
from props import MeshBuilder, make_object, mix, rock, tube  # noqa: E402
from litter import flat_leaf, twig  # noqa: E402

OUT = os.path.join(os.path.dirname(__file__), '..', 'src', 'assets', 'lagoon-floor.glb')
SEED = 131

C = {
    'grey': srgb('#7d766a'),
    'grey_light': srgb('#958e80'),
    'grey_dark': srgb('#544d43'),
    'brown': srgb('#7a5a3a'),
    'brown_dark': srgb('#4a3828'),
    'orange': srgb('#c47a2c'),
    'orange_dark': srgb('#8e4e22'),
    'yellow': srgb('#d4b444'),
    'yellow_light': srgb('#e2cf72'),
    'green': srgb('#3f6a26'),
    'green_light': srgb('#6d9a3a'),
    'rib': srgb('#d8c49a'),
    'basalt': srgb('#45413e'),
    'basalt_light': srgb('#7a746c'),
    'basalt_rust': srgb('#6a5040'),
    'film': srgb('#55602c'),
    'film_light': srgb('#7b8040'),
    'shell': srgb('#e6ddcc'),
    'shell_pink': srgb('#d9b3a4'),
    'shell_tan': srgb('#b79a76'),
    'snail': srgb('#4a3a2e'),
    'snail_band': srgb('#9c8466'),
    'mud': srgb('#4f4232'),
    'mud_dark': srgb('#2a2119'),
    'mud_pellet': srgb('#6a5a45'),
    'sand': srgb('#c9b890'),
    'sand_dark': srgb('#3c3226'),
    'sand_pellet': srgb('#ddd0ac'),
    'alga': srgb('#23260f'),
    'alga_light': srgb('#4c4a1a'),
    'alga_tip': srgb('#6a6224'),
    'stem': srgb('#55652c'),
    'stem_dark': srgb('#4a3a22'),
    'leaf': srgb('#24461c'),
    'leaf_light': srgb('#3f6a28'),
    'leaf_sheen': srgb('#6f9a48'),
}

BASALT = {'base': C['basalt'], 'rust': C['basalt_rust'], 'light': C['basalt_light'], 'dust': srgb('#6c675f')}


def mangrove_leaf(rng, length, shades, curl):
    """A fallen red mangrove leaf along +X: elliptic and blunt at both ends (not drawn out to a point
    like a Scalesia leaf), leathery, a smooth edge, on a short stout stalk; lying nearly flat with
    its edges curled up a little as it dried and its tip lifted. Rows across: edge, midrib, edge."""
    mb = MeshBuilder()
    base, mid, edge = shades
    steps = 6
    seed = Vector((rng.random() * 30, rng.random() * 30, 0))
    stalk = length * 0.06
    width = length * rng.uniform(0.4, 0.46)
    twist = rng.uniform(-0.2, 0.2)
    rows = []
    for k in range(steps + 1):
        t = k / steps
        x = stalk + t * (length - stalk)
        # An ellipse, a little wider toward the tip, with its ends rounded off rather than to a point.
        w = width * max(0.12, math.sqrt(max(0.0, 1 - (2 * t - 1) ** 2))) * (0.92 + 0.12 * t)
        row = []
        for v in (-1.0, 0.0, 1.0):
            y = w * v * 0.5
            z = 0.0006 + curl * w * 0.3 * abs(v) + curl * length * 0.05 * t ** 3 + twist * y * t * 0.3 - (0.0004 if v == 0 else 0)
            n = noise.noise(Vector((x, y, 0)) * (9.0 / length) + seed) * 0.5 + 0.5
            col = mix(base, mid, n * 1.3 - 0.15)
            col = mix(col, edge, abs(v) * 0.45 + max(0.0, t - 0.8) * 1.2)
            if v == 0.0:
                col = mix(col, C['rib'], 0.25)
            row.append(mb.vert((x, y, z), col))
        rows.append(row)
    for r0, r1 in zip(rows, rows[1:]):
        for k in range(2):
            mb.face(r0[k], r1[k], r1[k + 1], r0[k + 1])
    a = mb.vert((0, -0.0009, 0.0008), C['brown_dark'])
    b = mb.vert((0, 0.0009, 0.0008), C['brown_dark'])
    mb.face(a, b, rows[0][2], rows[0][0])
    return mb


def oval_chip(rng, length, colours):
    """A cheap fallen leaf for the thick of the mat: an ellipse of eight points round a raised
    middle (eight triangles), blunt at both ends, lying nearly flat, one side curled up a little."""
    mb = MeshBuilder()
    base, mid, edge = colours
    w = length * rng.uniform(0.38, 0.46) / 2
    curl = rng.uniform(0.0, 0.12) * length
    side = rng.choice((-1, 1))
    ring = []
    for k in range(8):
        a = 2 * math.pi * k / 8
        x = length / 2 * (1 + math.cos(a)) * (1 + 0.04 * math.sin(3 * a))
        y = w * math.sin(a)
        z = 0.0005 + (curl if y * side > w * 0.5 else 0.0) + 0.0015 * (x / length) ** 3
        ring.append(mb.vert((x, y, z), edge if k % 2 else base))
    centre = mb.vert((length * 0.5, 0.0, 0.0005 + w * 0.12), mix(mid, C['rib'], 0.15))
    for k in range(8):
        mb.face(ring[k], ring[(k + 1) % 8], centre)
    return mb


def cobble(rng, squash, film):
    """A lava cobble rolled smooth at the edges: the props' boulder with its hull points pulled in
    toward a rounder shape, then its upward faces filmed with algae by `film`."""
    mb = rock(rng, squash, BASALT)
    seed = Vector((rng.random() * 30, rng.random() * 30, 0))
    out = MeshBuilder()
    for face in mb.faces:
        cos = [Vector(mb.verts[i]) for i in face]
        c = sum(cos, Vector()) / len(cos)
        nrm = (cos[1] - cos[0]).cross(cos[2] - cos[0]).normalized()
        col = mb.cols[face[0]]
        if film > 0:
            m = max(0.0, nrm.z - 0.15) * 1.4 * (noise.noise(c * 2.5 + seed) * 0.5 + 0.75) * film
            col = mix(col, mix(C['film'], C['film_light'], noise.noise(c * 6 + seed) * 0.5 + 0.5), min(1.0, m))
        out.face(*[out.vert(co, col) for co in cos])
    return out


def pebble(rng, pal=None):
    """A small basalt pebble, ~1 m across like the cobbles (the game scales it down to millimetres):
    a jittered, squat octahedron, flat-shaded, 8 triangles; at that size nothing more shows."""
    mb = MeshBuilder()
    ring = []
    for k in range(4):
        a = k * math.pi / 2 + rng.uniform(-0.3, 0.3)
        r = 0.5 * rng.uniform(0.75, 1.1)
        ring.append(Vector((r * math.cos(a), r * math.sin(a), rng.uniform(-0.03, 0.05))))
    top = Vector((rng.uniform(-0.1, 0.1), rng.uniform(-0.1, 0.1), rng.uniform(0.22, 0.34)))
    bottom = Vector((0, 0, -0.2))
    for a, b in zip(ring, ring[1:] + ring[:1]):
        n = (a + b + top) / 3
        dark, light = pal or (C['basalt'], C['basalt_light'])
        col = mix(dark, light, 0.3 + 0.5 * max(0.0, ((b - a).cross(top - a)).normalized().z) + rng.uniform(-0.15, 0.15))
        mb.face(mb.vert(a, col), mb.vert(b, col), mb.vert(top, col))
        mb.face(mb.vert(b, dark), mb.vert(a, dark), mb.vert(bottom, dark))
        del n
    return mb


def snail(rng, length):
    """A horn snail lying on its side along +X: a tall cone of whorls, each bulging, dark brown with
    a pale spiral band, the aperture at the wide end."""
    mb = MeshBuilder()
    whorls = 7
    steps = whorls * 2
    r0 = length * 0.2
    pts = []
    for i in range(steps + 1):
        s = i / steps
        pts.append(Vector((length * s, 0, r0 * (1 - s * 0.9))))

    def radius(s):
        bulge = 0.5 + 0.5 * math.cos(s * whorls * 2 * math.pi)
        return r0 * (1 - 0.92 * s) * (0.82 + 0.18 * bulge)

    def col(co, s):
        band = math.sin(s * whorls * 2 * math.pi + 1.2)
        return mix(C['snail'], C['snail_band'], 0.6 if band > 0.55 else 0.0)
    tube(mb, pts, radius, col, sides=5, cap=True)
    return mb


def valve(rng, size, colour, arc=math.pi * 1.1):
    """A clam's half shell lying cupped side up or down: a fan of ribs from the hinge, a raised dome,
    pale with growth bands. `arc` < full makes a broken piece."""
    mb = MeshBuilder()
    rings, spokes = 4, 10
    hinge = mb.vert((0, 0, 0.0025 * size / 0.015), colour)
    grid = []
    a0 = -arc / 2
    for i in range(1, rings + 1):
        t = i / rings
        row = []
        for k in range(spokes + 1):
            a = a0 + arc * k / spokes
            rib = 1 + 0.05 * math.cos(k * math.pi)
            r = size * t * rib
            z = 0.32 * size * (1 - t ** 2) + 0.0004
            band = 0.15 * (i % 2)
            row.append(mb.vert((r * math.cos(a), r * math.sin(a) * 0.9, z), mix(colour, C['shell_tan'], band + 0.2 * t)))
        grid.append(row)
    for k in range(spokes):
        mb.face(hinge, grid[0][k], grid[0][k + 1])
    for r0, r1 in zip(grid, grid[1:]):
        for k in range(spokes):
            mb.face(r0[k], r1[k], r1[k + 1], r0[k + 1])
    return mb


def pellet(mb, rng, centre, r, col):
    """A little ball of sediment: an octahedron, squashed a little."""
    sx, sz = r * rng.uniform(0.85, 1.15), r * rng.uniform(0.7, 0.9)
    pts = [Vector((sx, 0, 0)), Vector((0, sx, 0)), Vector((-sx, 0, 0)), Vector((0, -sx, 0))]
    top = mb.vert(centre + Vector((0, 0, sz)), mix(col, C['sand_pellet'], 0.15))
    bottom = mb.vert(centre - Vector((0, 0, sz * 0.4)), col)
    ring = [mb.vert(centre + p, col) for p in pts]
    for a, b in zip(ring, ring[1:] + ring[:1]):
        mb.face(top, a, b)
        mb.face(bottom, b, a)


def burrow(rng, sandy):
    """A fiddler crab's burrow: a hole ~1 cm across going down into the dark, ringed by a low collar
    of dug-out sediment, and the crab's feeding pellets strewn round it in a scatter that thins out."""
    mb = MeshBuilder()
    base = C['sand'] if sandy else C['mud']
    dark = C['sand_dark'] if sandy else C['mud_dark']
    pel = C['sand_pellet'] if sandy else C['mud_pellet']
    seed = Vector((rng.random() * 30, rng.random() * 30, 0))
    hole = 0.006 * rng.uniform(0.9, 1.15)
    radii = [0.0, hole * 0.6, hole, hole * 1.35, hole * 1.9, hole * 2.8]
    heights = [-0.012, -0.009, -0.001, 0.0016, 0.0011, -0.0004]
    cols = [mix(dark, C['mud_dark'], 0.5), dark, mix(dark, base, 0.4), mix(base, pel, 0.3), base, base]
    sides = 10
    rows = []
    for r, h, c in zip(radii, heights, cols):
        row = []
        for k in range(sides):
            a = 2 * math.pi * k / sides
            wob = 1 + 0.18 * noise.noise(Vector((math.cos(a), math.sin(a), 0)) * 1.5 + seed)
            row.append(mb.vert((r * wob * math.cos(a), r * wob * math.sin(a), h * (0.8 + 0.4 * wob - 0.4) if r else h), c))
        rows.append(row)
    for k in range(sides):
        mb.face(rows[0][0], rows[1][k], rows[1][(k + 1) % sides])
    for r0, r1 in zip(rows[1:], rows[2:]):
        for k in range(sides):
            k1 = (k + 1) % sides
            mb.face(r0[k], r1[k], r1[k1], r0[k1])
    # Pellets: a crescent-heavy scatter (crabs feed one way out of the hole), a few piled up.
    turn = rng.uniform(0, 2 * math.pi)
    for _ in range(rng.randint(14, 24)):
        a = turn + rng.gauss(0, 1.2)
        d = hole * 2.2 + abs(rng.gauss(0, 0.012))
        r = rng.uniform(0.0011, 0.0019)
        z = 0.0002 + (r * 1.2 if rng.random() < 0.2 else 0)
        pellet(mb, rng, Vector((math.cos(a) * d, math.sin(a) * d, z)), r, mix(pel, base, rng.uniform(0.0, 0.35)))
    return mb


def alga_mat(rng, elong):
    """A low mat of filamentous algae on the bed: a lumpy, flat cushion with a ragged edge, dark olive
    underneath going yellow-olive on its tufted top, with a few loose tufts standing off it."""
    mb = MeshBuilder()
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1.0)
    seed = Vector((rng.random() * 30, rng.random() * 30, 0))
    ids = {}
    for v in bm.verts:
        p = v.co.copy()
        d = 1 + 0.35 * noise.noise(p * 1.6 + seed) + 0.15 * noise.noise(p * 4.5 + seed)
        z = max(p.z, -0.1)
        fluff = 1 + 0.5 * max(0.0, noise.noise(p * 6 + seed))
        co = Vector((p.x * 0.5 * d * elong, p.y * 0.5 * d / elong, (z + 0.1) * 0.26 * (0.5 + 0.7 * d) * fluff))
        t = max(0.0, min(1.0, co.z / 0.3))
        col = mix(C['alga'], C['alga_light'], t + 0.35 * noise.noise(p * 7 + seed))
        ids[v.index] = mb.vert(co, col)
    for f in bm.faces:
        mb.face(*[ids[v.index] for v in f.verts])
    bm.free()
    # Loose tufts: short strands standing off the mat's skin, soft at this size.
    for _ in range(rng.randint(14, 22)):
        a = rng.uniform(0, 2 * math.pi)
        d = rng.uniform(0.1, 0.6)
        base = Vector((math.cos(a) * d * elong, math.sin(a) * d / elong, 0.05))
        lean = Vector((rng.uniform(-0.3, 0.3), rng.uniform(-0.3, 0.3), 1)).normalized() * rng.uniform(0.12, 0.22)
        w = Vector((-lean.y, lean.x, 0)).normalized() * 0.07
        mb.face(mb.vert(base - w, C['alga']), mb.vert(base + w, C['alga']), mb.vert(base + lean, C['alga_tip']))
    return mb


def seedling(rng, height, pairs):
    """A red mangrove seedling: the propagule standing in the mud, a little leaning, green going
    brown at its foot, and at its top two or three pairs of glossy elliptic leaves, each pair at
    right angles to the last, the youngest pair small and upright."""
    mb = MeshBuilder()
    lean = Vector((rng.uniform(-0.12, 0.12), rng.uniform(-0.12, 0.12), 1)).normalized()
    pts = [lean * height * t + Vector((0, 0, -0.01)) for t in (0, 0.25, 0.5, 0.75, 1.0)]
    tube(mb, pts, lambda s: 0.0042 * (0.7 + 0.5 * math.sin(math.pi * (0.2 + 0.7 * s))), lambda co, s: mix(C['stem_dark'], C['stem'], min(1.0, s * 2.5)), sides=5)
    top = pts[-1]
    turn = rng.uniform(0, math.pi)
    for k in range(pairs):
        young = k == pairs - 1
        L = height * rng.uniform(0.5, 0.65) * (0.55 if young else 1.0 - 0.1 * k)
        pitch = (1.4 if young else 0.35 + 0.2 * k) + rng.uniform(-0.1, 0.1)
        base = top + lean * (0.006 * k)
        col = mix(C['leaf'], C['leaf_light'], rng.uniform(0.0, 0.5) + (0.3 if young else 0))
        for side in (0, math.pi):
            yaw = turn + k * math.pi / 2 + side + rng.uniform(-0.15, 0.15)
            flat_leaf(mb, rng, base, yaw, L, L * 0.42, -L * 0.1 if not young else 0.0, col, mix(col, C['leaf'], 0.5), C['leaf_sheen'], pitch=pitch)
    return mb


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    rng = random.Random(SEED)
    mat = bpy.data.materials.new('LagoonFloor')
    objects = []
    shades = (
        (C['grey'], C['grey_light'], C['grey_dark']),
        (C['grey_dark'], C['grey'], C['brown_dark']),
        (C['brown'], C['grey_dark'], C['brown_dark']),
        (C['orange'], C['yellow'], C['orange_dark']),
        (C['yellow'], C['yellow_light'], C['orange']),
        (C['green'], C['green_light'], C['brown']),
    )
    for i, (length, curl) in enumerate(((0.08, 0.35), (0.07, 0.5), (0.085, 0.3), (0.075, 0.2), (0.07, 0.15), (0.08, 0.08))):
        objects.append(make_object(f'mleaf_{i}', mangrove_leaf(rng, length, shades[i], curl), mat))
    chip_shades = (
        (C['grey'], C['grey_dark'], C['grey_dark']),
        (C['grey_dark'], C['brown_dark'], C['brown_dark']),
        (C['grey_light'], C['grey'], C['grey_dark']),
        (C['brown'], C['grey_dark'], C['brown_dark']),
    )
    for i, length in enumerate((0.07, 0.06, 0.075, 0.055)):
        objects.append(make_object(f'mchip_{i}', oval_chip(rng, length, chip_shades[i]), mat))
    for i, (length, radius, forks) in enumerate(((0.12, 0.002, 1), (0.18, 0.0028, 2), (0.07, 0.0015, 0))):
        objects.append(make_object(f'mtwig_{i}', twig(rng, length, radius, forks), mat))
    for i, (squash, film) in enumerate(((0.6, 0.0), (0.75, 0.0), (0.55, 0.9), (0.7, 0.6))):
        objects.append(make_object(f'cobble_{i}', cobble(rng, squash, film), mat, smooth=False, extras={'squash': squash}))
    for i, squash in enumerate((0.7, 0.9)):
        objects.append(make_object(f'clinker_{i}', rock(rng, squash, BASALT), mat, smooth=False, extras={'squash': squash}))
    objects.append(make_object('grit_0', pebble(rng), mat, smooth=False))
    objects.append(make_object('grit_1', pebble(rng), mat, smooth=False))
    objects.append(make_object('grain_0', pebble(rng, (C['shell_tan'], C['shell'])), mat, smooth=False))
    objects.append(make_object('grain_1', pebble(rng, (C['shell_pink'], C['shell'])), mat, smooth=False))
    objects.append(make_object('snail_0', snail(rng, 0.02), mat))
    objects.append(make_object('valve_0', valve(rng, 0.008, C['shell']), mat))
    objects.append(make_object('valve_1', valve(rng, 0.006, C['shell_pink']), mat))
    objects.append(make_object('shellbit_0', valve(rng, 0.007, C['shell'], arc=1.3), mat))
    objects.append(make_object('burrow_0', burrow(rng, False), mat))
    objects.append(make_object('burrow_1', burrow(rng, True), mat))
    for i, elong in enumerate((1.0, 1.5, 1.25)):
        objects.append(make_object(f'mat_{i}', alga_mat(rng, elong), mat))
    for i, (height, pairs) in enumerate(((0.16, 3), (0.12, 2))):
        objects.append(make_object(f'seedling_{i}', seedling(rng, height, pairs), mat))
    for i, obj in enumerate(objects):
        obj.location.x = i * 1.2

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=os.path.abspath(OUT),
        export_format='GLB',
        export_yup=True,
        export_apply=False,
        export_animations=False,
        export_materials='EXPORT',
        export_vertex_color='ACTIVE',
        export_texcoords=False,
        export_extras=True,
    )
    print('wrote', os.path.abspath(OUT), os.path.getsize(OUT), 'bytes')


if __name__ == '__main__':
    main()
