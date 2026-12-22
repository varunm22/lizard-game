"""Generate the island forest floor's litter -> src/assets/litter.glb.

Run headless with the `bpy` pip package (Blender as a Python module):

    python3 assets-src/litter.py

The ground under a Galapagos Scalesia / palo santo forest isn't a lawn: it's a mat of dead leaves
(Scalesia leaves are big, 5-12 cm ovate blades with toothed edges, drying tan to dark brown and
curling as they dry; palo santo drops small pointed leaflets), fallen twigs and grey lichen-crusted
branches, curls of bark, and the island's lava showing through as stones of every size, mossy where
the fog drip keeps them damp. At the lizard's scale (~0.19 m long) one Scalesia leaf is a third of
its length, a twig is a hurdle and a fist-sized stone a climb.

Conventions as props.py (Blender space, Z up, exported Y up, real size in metres, coloured per
vertex), each object lying on z = 0 at the origin:

- leaf_0..3: dead Scalesia leaves along +X, curled and cupped; leaflet_0/1: palo santo leaflets.
- twig_0..3: thin forked twigs along X, resting on the ground.
- branch_0/1: fallen branches along X with side twigs, lichen and moss; extras `radius` and
  `length`: the game's collider is a capsule of that radius along X at height `radius`.
- chip_0..3: cheap leaves for the thick of the litter, 6 triangles each: a pointed blade folded on its
  midrib, ~3 cm, in different shades.
- bark_0: a curled strip of shed bark.
- stone_0..3: lava stones, convex (collider = hull), about 1 m across, flat base at z = -0.55 *
  squash, mossy on top, lichen spotted; the game scales and sinks them.
- pebble_0/1: small bare scoria, likewise ~1 m and scaled down a long way.
- moss_0: a low moss cushion, ~1 m across, 0.3 m high, scaled down to a few centimetres.
- root_0..3: a surface root running out along +X from the origin (a trunk's foot), arching out of
  the soil and diving back in, knobbly, mossy on top; extras `roots`: its solid core as capsules,
  7 floats each (both ends in Blender axes, Z up, and a radius), as the fig tree's.
- fungus_0: a little cluster of brown mushrooms on thin stems, ~2 cm across.

Everything draws from its own generator (SEED), so nothing in props.glb changes.
"""

import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(__file__))

import bpy  # noqa: I001,F401 (bpy has to load before bmesh and mathutils)
import bmesh
from mathutils import Vector, noise

from common import srgb, check_winding  # noqa: F401
from props import MeshBuilder, make_object, mix, path, rock, scale, tube

OUT = os.path.join(os.path.dirname(__file__), '..', 'src', 'assets', 'litter.glb')
SEED = 71

C = {
    'leaf_tan': srgb('#b39466'),
    'leaf_brown': srgb('#7a5a3a'),
    'leaf_dark': srgb('#4e3a28'),
    'leaf_ochre': srgb('#c9a44f'),
    'leaf_olive': srgb('#8a8a48'),
    'rib': srgb('#d8c49a'),
    'twig': srgb('#4e4238'),
    'twig_grey': srgb('#7a7369'),
    'lichen': srgb('#aaa893'),
    'lichen_green': srgb('#8c9a72'),
    'moss': srgb('#56773a'),
    'moss_light': srgb('#7d9645'),
    'moss_dark': srgb('#34492a'),
    'wood': srgb('#c9a77a'),
    'bark_in': srgb('#a88a64'),
    'cap': srgb('#8a5f3a'),
    'cap_light': srgb('#c49a68'),
    'gill': srgb('#e2d2b0'),
}

STONE = {'base': srgb('#6f6a64'), 'rust': srgb('#7c6456'), 'light': srgb('#8c877f'), 'dust': srgb('#9a9480')}
SCORIA = {'base': srgb('#5a4740'), 'rust': srgb('#7e4e3c'), 'light': srgb('#6e605a'), 'dust': srgb('#857262')}


def leaf(rng, length, width_k, colours, curl, serrate=True, petiole=0.08):
    """A dead leaf lying along +X: an ovate blade (widest a third of the way up, pointed tip) on a
    short stalk, folded a little along the midrib, its edges and tip curling up as it dried, the
    margin toothed. Rows across: edge, midrib, edge. One sheet (the game draws litter double-sided),
    each vertex its own colour: blotched between the given shades, the rib paler."""
    mb = MeshBuilder()
    steps = 6
    seed = Vector((rng.random() * 30, rng.random() * 30, 0))
    twist = rng.uniform(-0.25, 0.25)
    base, mid, edge = colours
    L = length
    rows = []
    stalk = L * petiole
    for s in range(steps + 1):
        t = s / steps
        x = stalk + t * (L - stalk)
        # Ovate: widest at t ~ 0.35, a rounded base and a drawn-out point.
        w = width_k * L * (math.sin(math.pi * min(1.0, t ** 0.75)) ** 0.9) * (1.0 - 0.25 * t)
        tooth = (0.12 if serrate else 0.0) * (1 if s % 2 else -1) * (0.2 < t < 0.92)
        row = []
        for v in (-1.0, 0.0, 1.0):
            y = w * v * (1 + tooth * abs(v) ** 3) * 0.5
            # Folded along the rib, the edges curled up, the tip lifted and a little twisted.
            fold = 0.06 * w * abs(v)
            roll = curl * w * abs(v) ** 2.2 * 0.35
            lift = curl * L * 0.08 * t ** 3 + twist * y * t * 0.5
            z = 0.0006 + fold + roll + lift
            row.append(Vector((x, y, z)))
        rows.append(row)
    # Colour each vertex: blotched between the shades, darker at the edges and the dry tip, the rib
    # paler. One sheet, facing up: the game draws litter double-sided.
    cols = []
    for s, row in enumerate(rows):
        t = s / steps
        crow = []
        for k, co in enumerate(row):
            v = (-1.0, 0.0, 1.0)[k]
            n = noise.noise(co * (9.0 / L) + seed) * 0.5 + 0.5
            col = mix(base, mid, n * 1.4 - 0.2)
            col = mix(col, edge, (abs(v) ** 2) * 0.6 + max(0.0, t - 0.75) * 1.5)
            if v == 0.0:
                col = mix(col, C['rib'], 0.4)
            crow.append(col)
        cols.append(crow)
    grid = [[mb.vert(co, col) for co, col in zip(row, crow)] for row, crow in zip(rows, cols)]
    for r0, r1 in zip(grid, grid[1:]):
        for k in range(2):
            mb.face(r0[k], r1[k], r1[k + 1], r0[k + 1])
    # The stalk: a thin strip from the origin to the blade.
    a = mb.vert((0, -0.0007, 0.0008), C['leaf_brown'])
    b = mb.vert((0, 0.0007, 0.0008), C['leaf_brown'])
    mb.face(a, b, grid[0][2], grid[0][0])
    return mb


def chip(rng, length, colours):
    """A cheap dead leaf for the carpet of litter: a pointed six-sided blade folded along its midrib,
    one corner curled up, six triangles round a raised centre."""
    mb = MeshBuilder()
    base, mid, edge = colours
    w = length * rng.uniform(0.3, 0.42)
    curl = rng.uniform(0.0, 0.25) * length
    fold = w * 0.18
    pts = [(0.0, 0.0, 0.0005), (length * 0.3, w * 0.5, 0.0005 + curl * 0.3), (length * 0.7, w * 0.38, 0.0005 + curl),
           (length, 0.0, 0.0005 + curl * 0.6), (length * 0.7, -w * 0.38, 0.0005), (length * 0.3, -w * 0.5, 0.0005)]
    cols = [mid, edge, edge, edge, base, base]
    ring = [mb.vert(p, c) for p, c in zip(pts, cols)]
    centre = mb.vert((length * 0.45, 0.0, 0.0005 + fold * 0.6), mix(base, C['rib'], 0.25))
    for k in range(6):
        mb.face(centre, ring[(k + 1) % 6], ring[k])
    return mb


def twig(rng, length, radius, forks):
    """A dry twig along X resting on the ground: knobbly, bending, thinning toward its tip, with
    a few short forks, grey-brown with pale lichen spots."""
    mb = MeshBuilder()
    seed = rng.random() * 40

    def col(co, s):
        n = noise.noise(Vector(co) * 60 + Vector((seed, 0, 0))) * 0.5 + 0.5
        c = mix(C['twig'], C['twig_grey'], n * 1.3 - 0.2)
        return mix(c, C['lichen'], max(0.0, noise.noise(Vector(co) * 140 + Vector((0, seed, 0))) - 0.35) * 2)

    steps = max(4, int(length / 0.025))
    pts = []
    for i in range(steps + 1):
        t = i / steps
        x = (t - 0.5) * length
        y = 0.02 * length * math.sin(t * 3.0 + seed) + rng.uniform(-0.002, 0.002)
        # Resting on its knobs: sags between them, lifts where it crosses a lump.
        z = radius + max(0.0, 0.004 * math.sin(t * 5 + seed * 0.3))
        pts.append(Vector((x, y, z)))
    tube(mb, pts, lambda s: radius * (1 - 0.45 * s), col, sides=5, rough=0.2, seed=seed)
    for f in range(forks):
        i = rng.randint(1, steps - 1)
        side = rng.choice((-1, 1))
        d = Vector((rng.uniform(0.4, 1.0), side * rng.uniform(0.6, 1.0), 0)).normalized()
        n = int(rng.uniform(2, 4))
        fp = path(pts[i], d, length * rng.uniform(0.15, 0.35), n, rng=rng, wobble=0.15)
        fp = [Vector((p.x, p.y, radius * 0.7)) for p in fp]
        tube(mb, fp, lambda s, r=radius * rng.uniform(0.45, 0.65): r * (1 - 0.5 * s), col, sides=4, rough=0.15, seed=seed + f)
    return mb


def branch(rng, length, radius):
    """A fallen branch along X lying on the ground: out of round, bending a little, grey bark
    crusted with pale and green-grey lichen, moss along its top, snapped at the thick end to pale
    wood, with a few side twigs lying out over the ground and one stub sticking up."""
    mb = MeshBuilder()
    seed = rng.random() * 40

    def col(co, s):
        co = Vector(co)
        n = noise.noise(co * 40 + Vector((seed, 0, 0))) * 0.5 + 0.5
        c = mix(C['twig'], C['twig_grey'], n * 1.4 - 0.1)
        c = mix(c, C['lichen'], max(0.0, noise.noise(co * 90 + Vector((0, seed, 0))) - 0.2) * 1.6)
        c = mix(c, C['lichen_green'], max(0.0, noise.noise(co * 55 + Vector((0, 0, seed))) - 0.3) * 1.5)
        top = max(0.0, (co.z - radius * 1.5) / (radius * 0.6))
        return mix(c, C['moss'], top * max(0.0, noise.noise(co * 25 + Vector((seed, seed, 0))) + 0.2) * 1.6)

    steps = max(6, int(length / 0.03))
    pts = []
    for i in range(steps + 1):
        t = i / steps
        x = (t - 0.5) * length
        y = 0.04 * length * math.sin(t * 2.2 + seed) * t
        pts.append(Vector((x, y, radius)))
    tube(mb, pts, lambda s: radius * (1 - 0.4 * s), col, sides=7, rough=0.18, seed=seed)
    # Snapped end: pale splintered wood.
    rings_end = Vector((-length / 2 - radius * 0.5, 0, radius))
    tip = mb.vert(rings_end, C['wood'])
    base = pts[0]
    ring = []
    for k in range(7):
        a = 2 * math.pi * k / 7
        ring.append(mb.vert(base + Vector((0, math.cos(a), math.sin(a))) * radius * rng.uniform(0.7, 1.0), C['bark_in']))
    for k in range(7):
        mb.face(ring[(k + 1) % 7], ring[k], tip)
    for f in range(rng.randint(3, 4)):
        i = rng.randint(2, steps - 1)
        side = 1 if f % 2 else -1
        d = Vector((rng.uniform(0.5, 1.2), side * rng.uniform(0.5, 1.0), 0)).normalized()
        fl = length * rng.uniform(0.18, 0.35)
        fp = path(pts[i] + Vector((0, side * radius * 0.5, 0)), d, fl, 3, rng=rng, wobble=0.12)
        r = radius * rng.uniform(0.3, 0.45)
        fp = [Vector((p.x, p.y, r + (radius - r) * max(0.0, 1 - j / 1.5))) for j, p in enumerate(fp)]
        tube(mb, fp, lambda s, r=r: r * (1 - 0.5 * s), col, sides=5, rough=0.15, seed=seed + f)
    # A stub broken short, standing up off the top.
    i = rng.randint(2, steps - 2)
    up = Vector((rng.uniform(-0.3, 0.3), rng.uniform(-0.4, 0.4), 1)).normalized()
    sp = path(pts[i] + Vector((0, 0, radius * 0.6)), up, radius * rng.uniform(1.2, 2.0), 2, rng=rng, wobble=0.1)
    tube(mb, sp, lambda s, r=radius * 0.4: r * (1 - 0.3 * s), col, sides=5, rough=0.15, seed=seed + 9)
    return mb


def bark_strip(rng, length, width):
    """A curl of shed bark: a strip rolled across its width, grey outside and pale tan inside,
    lying on the ground along X."""
    mb = MeshBuilder()
    steps, across = 5, 4
    roll = rng.uniform(1.6, 2.6)
    grid = []
    for s in range(steps + 1):
        t = s / steps
        x = (t - 0.5) * length
        w = width * (0.75 + 0.25 * math.sin(t * math.pi))
        row = []
        for k in range(across + 1):
            a = (k / across - 0.5) * roll
            r = w / roll
            co = Vector((x, math.sin(a) * r, r - math.cos(a) * r + 0.0005))
            row.append(co)
        grid.append(row)
    for side, colour in ((0, C['twig_grey']), (1, C['bark_in'])):
        ids = [[mb.vert(co, colour) for co in row] for row in grid]
        for r0, r1 in zip(ids, ids[1:]):
            for k in range(across):
                if side == 0:
                    mb.face(r0[k], r1[k], r1[k + 1], r0[k + 1])
                else:
                    mb.face(r0[k], r0[k + 1], r1[k + 1], r1[k])
    return mb


def stone(rng, squash, pal, moss=0.0):
    """A lava stone: the props' fractured boulder (convex), then its upward faces mossed by noise
    and a few faces spotted with pale lichen."""
    mb = rock(rng, squash, pal)
    seed = Vector((rng.random() * 30, rng.random() * 30, 0))
    if moss <= 0:
        return mb
    # rock() gives each face its own vertices: recolour by face (every 3+ verts in order).
    out = MeshBuilder()
    for face in mb.faces:
        cos = [Vector(mb.verts[i]) for i in face]
        c = sum(cos, Vector()) / len(cos)
        nrm = (cos[1] - cos[0]).cross(cos[2] - cos[0]).normalized()
        col = mb.cols[face[0]]
        m = max(0.0, nrm.z - 0.25) * 1.6 * (noise.noise(c * 2.5 + seed) * 0.5 + 0.7) * moss
        col = mix(col, mix(C['moss_dark'], C['moss_light'], noise.noise(c * 5 + seed) * 0.5 + 0.5), m)
        if rng.random() < 0.15:
            col = mix(col, C['lichen'], 0.55)
        out.face(*[out.vert(co, col) for co in cos])
    return out


def moss_cushion(rng):
    """A low cushion of moss: a squashed lumpy dome, shared vertices so it shades soft, darker at
    its foot and yellow-green on the tufted top."""
    mb = MeshBuilder()
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1.0)
    seed = Vector((rng.random() * 30, rng.random() * 30, 0))
    ids = {}
    for v in bm.verts:
        p = v.co.copy()
        d = 1 + 0.22 * noise.noise(p * 2.0 + seed) + 0.12 * noise.noise(p * 5.0 + seed)
        z = max(p.z, -0.15)
        co = Vector((p.x * 0.5 * d, p.y * 0.5 * d, (z + 0.15) * 0.26 * d))
        t = max(0.0, min(1.0, co.z / 0.3))
        col = mix(C['moss_dark'], C['moss_light'], t * 0.9 + 0.3 * noise.noise(p * 6 + seed))
        ids[v.index] = mb.vert(co, col)
    for f in bm.faces:
        mb.face(*[ids[v.index] for v in f.verts])
    bm.free()
    return mb


def root(rng, length, r0):
    """A surface root: out from the trunk's foot along +X, half buried where it leaves the trunk,
    humping up over the soil a little way out and sinking back under it toward its end, snaking
    side to side and thinning as it goes, knobbly bark, moss along its top. Returns the mesh and
    its capsules (two along its length, sunk to the visible hump)."""
    mb = MeshBuilder()
    seed = rng.random() * 40
    steps = 8
    hump = rng.uniform(0.35, 0.7)
    sway = rng.uniform(-0.12, 0.12)
    pts = []
    for i in range(steps + 1):
        t = i / steps
        r = r0 * (1 - 0.75 * t)
        # Centre height: half sunk at the trunk, up to sitting on the soil at the hump, under by the end.
        z = r * (0.1 + 0.9 * math.sin(math.pi * min(1.0, t / (hump * 1.6))) ** 0.8) - r * 1.2 * max(0.0, t - 0.75) * 4
        y = length * (sway * t + 0.04 * math.sin(t * 7 + seed))
        pts.append(Vector((t * length - r0 * 0.4, y, z)))

    def col(co, s):
        co = Vector(co)
        n = noise.noise(co * 50 + Vector((seed, 0, 0))) * 0.5 + 0.5
        c = mix(C['twig'], C['twig_grey'], n * 1.2)
        top = max(0.0, (co.z - (pts[min(int(s * steps), steps)].z)) / (r0 * 0.5))
        return mix(c, C['moss'], min(1.0, top) * max(0.0, noise.noise(co * 30 + Vector((0, seed, 0))) + 0.4))

    tube(mb, pts, lambda s: r0 * (1 - 0.75 * s), col, sides=6, rough=0.22, seed=seed)
    caps = []
    for a, b in ((0, steps // 2), (steps // 2, int(steps * 0.8))):
        ra = r0 * (1 - 0.75 * b / steps)
        caps += [pts[a].x, pts[a].y, pts[a].z, pts[b].x, pts[b].y, pts[b].z, ra * 0.9]
    return mb, caps


def fungus(rng):
    """A cluster of small brown mushrooms: a thin pale stem each and a domed cap, pale gills under."""
    mb = MeshBuilder()
    for i in range(rng.randint(3, 5)):
        a = rng.uniform(0, 2 * math.pi)
        r = rng.uniform(0.0, 0.008)
        base = Vector((math.cos(a) * r, math.sin(a) * r, 0))
        h = rng.uniform(0.006, 0.013)
        cap = rng.uniform(0.0035, 0.0065)
        lean = Vector((rng.uniform(-0.3, 0.3), rng.uniform(-0.3, 0.3), 1)).normalized()
        top = base + lean * h
        tube(mb, [base, base + lean * h * 0.5, top], lambda s: 0.0009, lambda co, s: C['gill'], sides=4, cap=False)
        ring = []
        for k in range(7):
            ang = 2 * math.pi * k / 7
            ring.append(mb.vert(top + Vector((math.cos(ang) * cap, math.sin(ang) * cap, -cap * 0.15)), C['gill']))
        mid = []
        for k in range(7):
            ang = 2 * math.pi * (k + 0.5) / 7
            mid.append(mb.vert(top + Vector((math.cos(ang) * cap * 0.7, math.sin(ang) * cap * 0.7, cap * 0.45)), C['cap_light']))
        crown = mb.vert(top + Vector((0, 0, cap * 0.65)), C['cap'])
        under = mb.vert(top - Vector((0, 0, cap * 0.05)), C['gill'])
        for k in range(7):
            k2 = (k + 1) % 7
            mb.face(ring[k], ring[k2], mid[k])
            mb.face(mid[k], ring[k2], mid[k2])
            mb.face(mid[k], mid[k2], crown)
            mb.face(ring[k2], ring[k], under)
    return mb


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    rng = random.Random(SEED)
    mat = bpy.data.materials.new('Litter')
    objects = []
    shades = (
        (C['leaf_tan'], C['leaf_brown'], C['leaf_dark']),
        (C['leaf_brown'], C['leaf_dark'], C['leaf_dark']),
        (C['leaf_ochre'], C['leaf_tan'], C['leaf_brown']),
        (C['leaf_olive'], C['leaf_tan'], C['leaf_brown']),
    )
    for i, (length, curl) in enumerate(((0.085, 0.25), (0.07, 0.5), (0.06, 0.15), (0.095, 0.35))):
        objects.append(make_object(f'leaf_{i}', leaf(rng, length, 0.42, shades[i], curl), mat))
    for i, length in enumerate((0.028, 0.022)):
        objects.append(make_object(f'leaflet_{i}', leaf(rng, length, 0.36, shades[2 if i else 0], 0.4, serrate=False, petiole=0.02), mat))
    for i, (length, radius, forks) in enumerate(((0.14, 0.0022, 2), (0.09, 0.0016, 1), (0.2, 0.003, 3), (0.06, 0.0014, 0))):
        objects.append(make_object(f'twig_{i}', twig(rng, length, radius, forks), mat))
    for i, (length, radius) in enumerate(((0.42, 0.011), (0.32, 0.008))):
        objects.append(make_object(f'branch_{i}', branch(rng, length, radius), mat, extras={'radius': radius, 'length': length}))
    # Cheap leaves, from their own generator so the pieces above stay as they were.
    crng = random.Random(SEED + 2)
    chip_shades = (
        (C['leaf_brown'], C['leaf_dark'], C['leaf_dark']),
        (C['leaf_tan'], C['leaf_brown'], C['leaf_dark']),
        (C['leaf_dark'], C['leaf_brown'], C['leaf_dark']),
        (C['leaf_olive'], C['leaf_brown'], C['leaf_brown']),
    )
    for i, length in enumerate((0.03, 0.026, 0.036, 0.022)):
        objects.append(make_object(f'chip_{i}', chip(crng, length, chip_shades[i]), mat))
    objects.append(make_object('bark_0', bark_strip(rng, 0.05, 0.022), mat))
    for i, (squash, moss) in enumerate(((0.6, 1.0), (0.8, 0.7), (0.5, 0.9), (0.7, 0.3))):
        objects.append(make_object(f'stone_{i}', stone(rng, squash, STONE, moss), mat, smooth=False, extras={'squash': squash}))
    for i, squash in enumerate((0.5, 0.75)):
        objects.append(make_object(f'pebble_{i}', stone(rng, squash, SCORIA), mat, smooth=False))
    objects.append(make_object('moss_0', moss_cushion(rng), mat))
    objects.append(make_object('fungus_0', fungus(rng), mat))
    # Roots draw from their own generator, so the pieces above stay as they were.
    rrng = random.Random(SEED + 1)
    for i, (length, r0) in enumerate(((0.3, 0.016), (0.22, 0.012), (0.36, 0.019), (0.18, 0.01))):
        mb, caps = root(rrng, length, r0)
        objects.append(make_object(f'root_{i}', mb, mat, extras={'roots': caps}))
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
