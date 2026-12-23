"""Generate the sea lion beach's ground cover -> src/assets/shore.glb.

Run headless with the `bpy` pip package (Blender as a Python module):

    python3 assets-src/shore.py

What Española's shores look like in photos (iNaturalist, Isla Española, 2026-12): the white coral
sand of Gardner Bay meets the lava in banks of rounded, sea-worn basalt boulders of every size,
piled on each other, sand drifted in between, grey with paler weathered tops, dark undersides and
white splashes of salt and guano. Behind the beach, at Punta Suarez, the ground is a rubble of
broken lava, rusty brown and grey, littered with dry grey twigs, under tangled saltbush
(Cryptocarpus pyriformis): zigzag grey stems, broad yellow-green leaves, half bare in the dry
season, and grey leafless shrubs among them. Along the strand line, dried drift seaweed. The sand
itself is scattered with dark pebbles and pink shell grit.

Conventions as props.py (Blender space, Z up, exported Y up, coloured per vertex), each object at
the origin; most are unit-sized and scaled in the game:

- boulder_0..5: sea-worn basalt boulders, ~1 m radius (x/y), smooth-shaded, a flat base at
  z = extras `base`; convex enough that the game's collider is the hull of the mesh.
- chunk_0..5: broken lava rubble, angular, ~1 m radius, cheap (under 50 triangles) for drawing
  thousands; 0-2 grey, 3-5 rusty scoria.
- cobble_0..2: small rounded pebbles, ~1 m radius, flattened.
- grit_0..3: the smallest rubble, ~1 m radius, a dozen faces each; 1 and 3 rusty.
- wrack_0..3: dried drift seaweed lying on the sand at real game size (6-14 cm across).
- twig_0..2: dry grey twigs lying along X, real game size.
- saltbush_0/1: Cryptocarpus mounds at game size (a fifth of real, like the animals); extras
  `radius` (the canopy) and `rim` (how high its lowest leaves are).
- deadbush_0/1: grey leafless shrubs, the same extras.

Everything draws from its own generator, so no other asset changes.
"""

import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(__file__))

import bpy  # noqa: I001,F401 (bpy has to load before bmesh and mathutils)
import bmesh
from mathutils import Vector, noise

from common import srgb
from props import MeshBuilder, make_object, mix, path, scale, tube

OUT = os.path.join(os.path.dirname(__file__), '..', 'src', 'assets', 'shore.glb')
SEED = 67

C = {
    'basalt_dark': srgb('#3d3b3a'),
    'basalt': srgb('#565350'),
    'basalt_light': srgb('#7d7973'),
    'basalt_brown': srgb('#5d5049'),
    'weathered': srgb('#a8a49b'),
    'salt': srgb('#dcd8cc'),
    'scoria': srgb('#574740'),
    'scoria_dark': srgb('#43352f'),
    'scoria_light': srgb('#6e5f57'),
    'stem': srgb('#8c877d'),
    'stem_dark': srgb('#5b564f'),
    'stem_pale': srgb('#b1aca1'),
    'leaf': srgb('#9fb84a'),
    'leaf_light': srgb('#c3cf62'),
    'leaf_dark': srgb('#6f8a38'),
    'leaf_dry': srgb('#b3a15c'),
    'kelp': srgb('#3e3424'),
    'kelp_olive': srgb('#625a34'),
    'kelp_red': srgb('#7a3b2c'),
    'kelp_bleached': srgb('#b9ad8f'),
}


def boulder(rng, squash, tone, salt):
    """A sea-worn basalt boulder: an icosphere stretched out of round, its sides pushed in and out
    by slow noise, a couple of old fracture faces worn soft (pressed toward a plane but not onto
    it), the base flat where it sits in the sand. Smooth-shaded, colours per vertex: dark below,
    paler and weathered over the top, mottled, a few pocks, and on some a white crust of salt and
    guano down from the crown."""
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1.0)
    seed = Vector((rng.random() * 40, rng.random() * 40, rng.random() * 40))
    stretch = (rng.uniform(1.0, 1.25), rng.uniform(0.7, 0.95))
    cuts = []
    for _ in range(rng.randint(1, 3)):
        a = rng.uniform(0, 2 * math.pi)
        n = Vector((math.cos(a), math.sin(a), rng.uniform(-0.1, 0.9))).normalized()
        cuts.append((n, rng.uniform(0.6, 0.8)))
    base = -0.5
    pos = {}
    for v in bm.verts:
        p = v.co.copy()
        p *= 1 + 0.13 * noise.noise(p * 1.1 + seed) + 0.035 * noise.noise(p * 3.2 + seed)
        for nrm, d in cuts:
            over = p.dot(nrm) - d
            if over > 0:
                p -= nrm * over * 0.75
        pos[v.index] = Vector((p.x * stretch[0], p.y * stretch[1], max(p.z, base) * squash))
    mb = MeshBuilder()
    ids = {}
    dark, mid, light = tone
    for v in bm.verts:
        co = pos[v.index]
        up = v.co.z
        n = noise.noise(co * 2.0 + seed) * 0.5 + 0.5
        col = mix(dark, mid, 0.35 + up * 0.8 + (n - 0.5) * 0.6)
        col = mix(col, light, max(0.0, up - 0.25) * 1.1 * (0.6 + n * 0.6))
        pock = noise.noise(co * 7.5 + seed * 2)
        if pock > 0.42:
            col = scale(col, 0.72)
        if salt > 0:
            streak = noise.noise(Vector((co.x * 3.0, co.y * 3.0, co.z * 0.6)) + seed) * 0.5 + 0.5
            col = mix(col, C['salt'], salt * max(0.0, up - 0.35) * 2.2 * max(0.0, streak - 0.35) * 2.5)
        ids[v.index] = mb.vert(co, col)
    for f in bm.faces:
        mb.face(*[ids[v.index] for v in f.verts])
    bm.free()
    return mb, base * squash


def chunk(rng, squash, rusty, count=22):
    """A broken lump of lava: the hull of a few jittered points on a lumpy ellipsoid, cut by a
    couple of fracture planes, each face its own shade (fresh breaks darker, the weathered skin
    paler, scoria rusty)."""
    seed = Vector((rng.random() * 40, rng.random() * 40, 0))
    cuts = [(Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(-0.3, 1))).normalized(), rng.uniform(0.45, 0.75)) for _ in range(rng.randint(2, 3))]
    bm = bmesh.new()
    for i in range(count):
        z = 1 - 2 * (i + 0.5) / count
        ring = math.sqrt(1 - z * z)
        a = i * 2.39996 + rng.uniform(-0.3, 0.3)
        p = Vector((ring * math.cos(a), ring * math.sin(a), z)) * rng.uniform(0.8, 1.15)
        for nrm, d in cuts:
            over = p.dot(nrm) - d
            if over > 0:
                p -= nrm * over
        bm.verts.new(Vector((p.x, p.y * rng.uniform(0.75, 1.0), max(p.z, -0.6) * squash)))
    bmesh.ops.convex_hull(bm, input=list(bm.verts))
    for v in [v for v in bm.verts if not v.link_faces]:
        bm.verts.remove(v)
    mb = MeshBuilder()
    pal = (C['scoria_dark'], C['scoria'], C['scoria_light']) if rusty else (C['basalt_dark'], C['basalt'], C['basalt_light'])
    for f in bm.faces:
        c = f.calc_center_median()
        n = noise.noise(c * 2.0 + seed) * 0.5 + 0.5
        col = mix(pal[0], pal[1], 0.3 + n * 0.9 + rng.uniform(-0.15, 0.15))
        col = mix(col, pal[2], max(0.0, f.normal.z - 0.4) * 0.9)
        mb.face(*[mb.vert(v.co, col) for v in f.verts])
    bm.free()
    return mb


def cobble(rng, squash):
    """A small water-rounded pebble: a lumpy flattened icosphere, smooth, mottled grey."""
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=1, radius=1.0)
    seed = Vector((rng.random() * 40, rng.random() * 40, 0))
    mb = MeshBuilder()
    ids = {}
    for v in bm.verts:
        p = v.co * (1 + 0.12 * noise.noise(v.co * 1.5 + seed))
        co = Vector((p.x * rng.uniform(1.0, 1.05), p.y * 0.8, max(p.z, -0.4) * squash))
        col = mix(C['basalt_dark'], C['basalt_light'], 0.35 + v.co.z * 0.5 + 0.3 * noise.noise(co * 3 + seed))
        ids[v.index] = mb.vert(co, col)
    for f in bm.faces:
        mb.face(*[ids[v.index] for v in f.verts])
    bm.free()
    return mb


def ribbon(mb, pts, width, colour, lift=0.0006):
    """A flat strip along points lying on the ground, `width(t)` across, coloured colour(t)."""
    n = len(pts) - 1
    rows = []
    for i, p in enumerate(pts):
        a = pts[max(i - 1, 0)]
        b = pts[min(i + 1, n)]
        t = (b - a).normalized()
        side = Vector((-t.y, t.x, 0)) * width(i / n) * 0.5
        twist = 0.35 * math.sin(i * 1.7)
        lift_k = Vector((0, 0, abs(twist) * width(i / n) * 0.3))
        col = colour(i / n)
        rows.append((mb.vert(p - side + Vector((0, 0, lift)), col), mb.vert(p + side + Vector((0, 0, lift)) + lift_k, col)))
    for (a0, a1), (b0, b1) in zip(rows, rows[1:]):
        mb.face(a0, b0, b1, a1)


def wrack(rng, size, kind):
    """Dried drift seaweed left along the strand: a low windrow of weed lying along X (the line the
    tide left it on), strands of brown kelp and Sargassum-like weed with little bladders crossing
    and overlapping, crisp and near black, some ends bleached; kind 'red' red weed in among it."""
    mb = MeshBuilder()
    fronds = rng.randint(10, 16)
    for k in range(fronds):
        start = Vector((rng.uniform(-0.5, 0.3) * size, rng.uniform(-0.12, 0.12) * size, 0))
        a = rng.uniform(-0.45, 0.45) + (math.pi if rng.random() < 0.3 else 0.0)
        d = Vector((math.cos(a), math.sin(a), 0))
        length = size * rng.uniform(0.25, 0.6)
        pts = path(start, d, length, 6, wobble=0.45, rng=rng)
        pts = [Vector((p.x, p.y, 0.0008 + 0.0022 * rng.random())) for p in pts]
        red = kind == 'red' and rng.random() < 0.6
        base = mix(C['kelp_red'], C['kelp'], rng.uniform(0.0, 0.4)) if red else mix(C['kelp'], C['kelp_olive'], rng.uniform(0.0, 0.7))
        tip = mix(base, C['kelp_bleached'], rng.uniform(0.2, 0.6)) if rng.random() < 0.35 else base
        w = size * rng.uniform(0.02, 0.04) * (1.5 if red else 1.0)
        ribbon(mb, pts, lambda t, w=w: w * (1 - 0.5 * t), lambda t, b=base, c=tip: mix(b, c, t ** 2))
        if not red and rng.random() < 0.6:
            for j in range(2, len(pts), 2):
                r = w * 0.7
                c = pts[j] + Vector((0, 0, r * 0.5))
                ring = [mb.vert(c + Vector((math.cos(q * 2.1), math.sin(q * 2.1), 0)) * r, base) for q in range(3)]
                top = mb.vert(c + Vector((0, 0, r * 0.9)), mix(base, C['kelp_olive'], 0.6))
                for q in range(3):
                    mb.face(ring[q], ring[(q + 1) % 3], top)
    return mb


def twig(rng, length, radius):
    """A dry grey twig lying along X: knobbly, zigzagging at its nodes, with a fork or two."""
    mb = MeshBuilder()
    seed = rng.random() * 40

    def col(co, s):
        n = noise.noise(Vector(co) * 70 + Vector((seed, 0, 0))) * 0.5 + 0.5
        return mix(C['stem_dark'], C['stem_pale'], n * 1.2 - 0.1)

    steps = 5
    pts = []
    zig = rng.uniform(0.04, 0.08) * length
    for i in range(steps + 1):
        x = (i / steps - 0.5) * length
        pts.append(Vector((x, zig * (1 if i % 2 else -1) * (0 < i < steps), radius)))
    tube(mb, pts, lambda s: radius * (1 - 0.4 * s), col, sides=4, rough=0.15, seed=seed)
    for f in range(rng.randint(1, 2)):
        i = rng.randint(1, steps - 1)
        d = Vector((rng.uniform(0.3, 1.0), rng.choice((-1, 1)) * rng.uniform(0.6, 1.0), 0)).normalized()
        fp = path(pts[i], d, length * rng.uniform(0.2, 0.35), 2, rng=rng, wobble=0.2)
        fp = [Vector((p.x, p.y, radius * 0.7)) for p in fp]
        tube(mb, fp, lambda s, r=radius * 0.6: r * (1 - 0.4 * s), col, sides=3, seed=seed + f)
    return mb


def leaf(mb, at, direction, size, col_base, col_tip):
    """One broad leaf: an ovate blade (2 triangles) from `at` along `direction`, cupped a little."""
    d = direction.normalized()
    side = d.cross(Vector((0, 0, 1)))
    if side.length < 1e-3:
        side = Vector((1, 0, 0))
    side.normalize()
    up = side.cross(d)
    L, W = size, size * 0.75
    a = mb.vert(at, col_base)
    b = mb.vert(at + d * L * 0.45 + side * W * 0.5 + up * W * 0.12, col_base)
    c = mb.vert(at + d * L, col_tip)
    e = mb.vert(at + d * L * 0.45 - side * W * 0.5 + up * W * 0.12, col_base)
    mb.face(a, b, c, e)


def shrub(rng, radius, height, leafy):
    """A Galapagos saltbush (Cryptocarpus pyriformis) at a fifth of real size: a low sprawling
    mound of grey zigzag stems from a short woody base, arching out and down at the rim, the outer
    shoots carrying broad yellow-green leaves in loose bunches (fewer in the dry season, `leafy`
    0..1; 0 is a bare grey shrub). The base stays open, so there's shade to creep under."""
    mb = MeshBuilder()
    seed = rng.random() * 50

    def wood(co, s):
        n = noise.noise(Vector(co) * 40 + Vector((seed, 0, 0))) * 0.5 + 0.5
        return mix(C['stem_dark'], C['stem_pale'], 0.25 + 0.5 * s + 0.35 * (n - 0.5))

    tips = []

    def grow(start, d, r, length, depth):
        steps = 4
        pts = [start.copy()]
        p = start.copy()
        for i in range(steps):
            # Zigzag at each node, sagging as the stem reaches out.
            flat = Vector((-d.y, d.x, 0))
            kink = (flat.normalized() if flat.length > 1e-3 else Vector((1, 0, 0))) * (0.35 if i % 2 else -0.35)
            dd = (d + kink * rng.uniform(0.5, 1.0) + Vector((0, 0, -0.18 * (depth + i / steps)))).normalized()
            p = p + dd * length / steps
            pts.append(p.copy())
        tube(mb, pts, lambda s: r * (1 - 0.5 * s), wood, sides=4 if r < 0.004 else 5, rough=0.15, seed=seed + depth)
        if depth >= 2:
            tips.extend((q, d) for q in pts[2::2])
            return
        for j, i in enumerate((1, 2, 3, 4)):
            nd = Vector((d.x + rng.uniform(-0.9, 0.9), d.y + rng.uniform(-0.9, 0.9), d.z * 0.6 + rng.uniform(-0.1, 0.45)))
            grow(pts[i], nd.normalized(), r * 0.6, length * rng.uniform(0.45, 0.65), depth + 1)

    for i in range(rng.randint(6, 8)):
        a = 2 * math.pi * (i + rng.uniform(-0.3, 0.3)) / 7
        out = Vector((math.cos(a), math.sin(a), 0))
        d = (out * rng.uniform(0.6, 1.0) + Vector((0, 0, rng.uniform(0.8, 1.2)))).normalized()
        grow(out * 0.008, d, 0.006, radius * rng.uniform(0.75, 1.0), 0)
    if leafy > 0:
        for p, d in tips:
            n = int(rng.uniform(4, 9) * leafy + rng.random())
            for k in range(n):
                q = p + Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(-0.5, 1))) * radius * 0.08
                if q.z < 0.02:
                    continue
                dd = Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(-0.2, 0.9)))
                shade = noise.noise(q * 12 + Vector((seed, 0, 0))) * 0.5 + 0.5
                base = mix(C['leaf_dark'], C['leaf'], shade * 1.3 + q.z / height * 0.4 - 0.2)
                if rng.random() < 0.12:
                    base = C['leaf_dry']
                leaf(mb, q, dd, rng.uniform(0.014, 0.022), base, mix(base, C['leaf_light'], 0.5))
    # Squeezed into its mound: `radius` across, `height` tall, whatever the branching did.
    xs = [abs(v[0]) for v in mb.verts] + [abs(v[1]) for v in mb.verts]
    zs = [v[2] for v in mb.verts]
    kx, kz = radius / max(xs), height / max(zs)
    mb.verts = [(v[0] * kx, v[1] * kx, v[2] * kz) for v in mb.verts]
    return mb


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    rng = random.Random(SEED)
    mat = bpy.data.materials.new('Shore')
    objects = []
    tones = (
        (C['basalt_dark'], C['basalt'], C['weathered']),
        (C['basalt_dark'], C['basalt_brown'], C['basalt_light']),
        (C['basalt_dark'], C['basalt'], C['basalt_light']),
    )
    for i, (squash, salt) in enumerate(((0.7, 0.0), (0.55, 0.8), (0.85, 0.3), (0.6, 0.0), (0.75, 1.0), (0.5, 0.4))):
        mb, base = boulder(rng, squash, tones[i % 3], salt)
        objects.append(make_object(f'boulder_{i}', mb, mat, extras={'base': base}))
    for i, (squash, rusty) in enumerate(((0.6, False), (0.8, False), (0.5, False), (0.7, True), (0.55, True), (0.9, True))):
        objects.append(make_object(f'chunk_{i}', chunk(rng, squash, rusty), mat, smooth=False))
    for i, squash in enumerate((0.55, 0.7, 0.45)):
        objects.append(make_object(f'cobble_{i}', cobble(rng, squash), mat))
    # Grit: the smallest rubble, a handful of faces each, for the thick of it.
    for i, (squash, rusty) in enumerate(((0.6, False), (0.8, True), (0.5, False), (0.7, True))):
        objects.append(make_object(f'grit_{i}', chunk(rng, squash, rusty, count=9), mat, smooth=False))
    for i, (size, kind) in enumerate(((0.09, 'brown'), (0.13, 'brown'), (0.07, 'red'), (0.11, 'brown'))):
        objects.append(make_object(f'wrack_{i}', wrack(rng, size, kind), mat))
    for i, (length, radius) in enumerate(((0.07, 0.0016), (0.11, 0.0022), (0.05, 0.0012))):
        objects.append(make_object(f'twig_{i}', twig(rng, length, radius), mat))
    for i, (radius, height, leafy) in enumerate(((0.3, 0.2, 0.9), (0.24, 0.16, 0.6))):
        objects.append(make_object(f'saltbush_{i}', shrub(rng, radius, height, leafy), mat, extras={'radius': radius, 'rim': 0.03}))
    for i, (radius, height) in enumerate(((0.22, 0.17), (0.17, 0.12))):
        objects.append(make_object(f'deadbush_{i}', shrub(rng, radius, height, 0.0), mat, extras={'radius': radius, 'rim': 0.03}))
    for i, obj in enumerate(objects):
        obj.location.x = i * 2.5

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
