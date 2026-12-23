"""Generate the nesting dunes' ground cover -> src/assets/dune-floor.glb.

Run headless with the `bpy` pip package (Blender as a Python module):

    python3 assets-src/dune_floor.py

What a Galapagos nesting beach looks like close up (iNaturalist photos of Punta Espinoza on
Fernandina and Tortuga Bay on Santa Cruz, 2026-12): never clean sand with tufts dotted evenly over
it. Saltbush (Cryptocarpus pyriformis) sprawls in low lumpy thickets of small yellow-green leaves
over a tangle of pale grey stems, dead grey twigs poking out of it and its dry leaves heaped under
it. Salt grass (Sporobolus virginicus) comes up out of the bare sand as stiff single shoots in
lines along buried runners, thickening into grey-green mats on the dune crests. Dead bleached
twigs, coral rubble and black lava pebbles lie about; on the lava, lava cactus grows in sprawling
mats of hundreds of columns, and marine iguana skeletons and red crab moults lie on the rocks.

Conventions as props.py (Blender space, Z up, exported Y up, real size in metres, coloured per
vertex), each object on z = 0 at the origin:

- saltbush_0/1: the dunes' saltbushes (the beach keeps dunes.glb's). Extras `radius`, `height`,
  `rim` exactly as dunes.glb's so the dunes' layout doesn't move: a broken skyline of three to five
  mounds, a lobed outline that slumps to the sand on one side, small leaves over pale stems, dead
  twigs, open underneath.
- shoot_0..3: one salt-grass shoot, 3-9 cm: a stiff culm with short leaves in two ranks.
- mat_0/1: a salt-grass mat ~15 cm across: dozens of shoots of every height, dead straw among them.
- straw_0/1: dead grass lying flat in a little drift.
- twig_0..3: dead saltbush twigs along X, bleached grey, forked.
- leaf_0..2: dry saltbush leaves (heart-shaped, ~2 cm); mleaf_0/1: fallen mangrove leaves (~7 cm).
- pebble_0..2: black lava pebbles ~1 m across, scaled down a long way by the game.
- coral_0/1: bleached branching coral rubble, ~3 cm.
- skeleton_0: a dead marine iguana's bones, ~0.55 m along X: skull, spine and ribs, a few limb bones.
- bones_0: a few scattered bones.
- moult_0: a Sally Lightfoot crab's shed red shell, ~5 cm; claw_0: a red claw.
- cactus_mat_0/1: lava cactus (Brachycereus nesioticus) in a sprawling mat: 130-220 felted grey
  columns with orange tips over a lobed patch up to ~0.35 m across. Extras `radius`, `height`.
- dune_cactus_0/1: the small clumps (~50 columns, a hand across), the same look as the island's
  (props.py lava_cactus, PR #70), replacing dunes.glb's for the dunes; extras as dunes.glb's.

Everything draws from its own generator (SEED), so nothing in dunes.glb or props.glb changes.
"""

import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy  # noqa: I001,F401 (bpy has to load before bmesh and mathutils)
from mathutils import Vector, noise

from common import srgb
from props import MeshBuilder, clump, frames, leaves, make_object, mix, path, rock, tube
from litter import blade, chip

OUT = os.path.join(os.path.dirname(__file__), '..', 'src', 'assets', 'dune-floor.glb')
SEED = 131

C = {
    'stem': srgb('#a39d92'),
    'stem_dark': srgb('#6b645a'),
    'dead': srgb('#c2bcb0'),
    'dead_dark': srgb('#8a8378'),
    'leaf': srgb('#8fa543'),
    'leaf_light': srgb('#b9c75e'),
    'leaf_dark': srgb('#566b28'),
    'leaf_grey': srgb('#8f9c63'),
    'leaf_yellow': srgb('#d6c45a'),
    'grass': srgb('#8ea268'),
    'grass_light': srgb('#b4be84'),
    'grass_dark': srgb('#5f7346'),
    'grass_blue': srgb('#93a88a'),
    'straw': srgb('#ddcfa4'),
    'straw_grey': srgb('#c4bba3'),
    'straw_dark': srgb('#ac9a74'),
    'dry_tan': srgb('#c2a66c'),
    'dry_brown': srgb('#8b6c45'),
    'dry_olive': srgb('#9c9558'),
    'mangrove_yellow': srgb('#d2b444'),
    'mangrove_brown': srgb('#7d5634'),
    'mangrove_dark': srgb('#4f3a26'),
    # Lava cactus, the same colours as the island's (props.py).
    'cactus_base': srgb('#3e3833'),
    'cactus_tip': srgb('#e0c768'),
    'cactus_felt': srgb('#a19d90'),
    'cactus_felt_brown': srgb('#8c8068'),
    'cactus_orange': srgb('#e08a3c'),
    'coral': srgb('#efe9dc'),
    'coral_shade': srgb('#cfc6b2'),
    'bone': srgb('#e9e0c8'),
    'bone_shade': srgb('#bfb294'),
    'crab': srgb('#d2452a'),
    'crab_light': srgb('#ef8a4a'),
    'crab_dark': srgb('#7e2417'),
}
BASALT = {'base': srgb('#2f2c2b'), 'rust': srgb('#4a3a33'), 'light': srgb('#55504c'), 'dust': srgb('#cdbf9c')}


def saltbush(rng, radius, height, rim):
    """Cryptocarpus: a low sprawling thicket, not a ball on a stick. Its skyline is a few mounds of
    different heights; on one side the canopy slumps right down to the sand where branches have
    gone over and rooted; leaves are small (2-4 cm), so the mass is many little clumps with leaves
    breaking up every edge; dead grey twigs stick out of the rim, and the base is a tangle of pale
    stems, open underneath."""
    mb = MeshBuilder()
    seed = rng.random() * 50
    lobes = [(rng.uniform(0.12, 0.26), rng.randint(2, 5), rng.uniform(0, 2 * math.pi)) for _ in range(3)]
    reach = lambda phi: 1 + sum(a * math.sin(k * phi + ph) for a, k, ph in lobes) * 0.55 - 0.08
    slump = rng.uniform(0, 2 * math.pi)
    slumped = lambda phi: max(0.0, math.cos(phi - slump)) ** 2
    # Mounds: the canopy's skyline, each a bump of its own height.
    mounds = []
    for k in range(rng.randint(3, 5)):
        a = rng.uniform(0, 2 * math.pi)
        d = radius * rng.uniform(0.0, 0.55)
        mounds.append((math.cos(a) * d, math.sin(a) * d, radius * rng.uniform(0.35, 0.6), rng.uniform(0.55, 1.0)))

    def top(x, y):
        h = 0.0
        for mx, my, mr, mh in mounds:
            h = max(h, mh * math.exp(-((x - mx) ** 2 + (y - my) ** 2) / (mr * mr)))
        return rim + (height - rim) * min(1.0, h)

    wood = lambda co, s: mix(C['stem_dark'], C['stem'], 0.25 + 0.75 * s + 0.2 * noise.noise(Vector(co) * 40 + Vector((seed, 0, 0))))
    dead = lambda co, s: mix(C['dead_dark'], C['dead'], 0.4 + 0.6 * s)
    # Stems: many from a spread base, arching out low, forking; on the slumped side lying on the sand.
    for i in range(14):
        a = 2 * math.pi * (i + rng.uniform(-0.45, 0.45)) / 14
        out = Vector((math.cos(a), math.sin(a), 0))
        lie = slumped(a)
        rise = 1.0 - 0.75 * lie
        start = out * rng.uniform(0.005, 0.03)
        pts = path(start, out * rng.uniform(0.6, 1.2) + Vector((0, 0, rise)), radius * reach(a) * rng.uniform(0.75, 1.0), 7,
                   bend=out * 0.9 - Vector((0, 0, 0.6 + 0.6 * lie)), wobble=0.3, rng=rng)
        pts = [Vector((p.x, p.y, max(0.004, p.z))) for p in pts]
        tube(mb, pts, lambda s: 0.0065 * (1 - 0.65 * s), wood, sides=5, rough=0.25, seed=seed + i)
        for j in (2, 3, 5):
            side = Vector((-out.y, out.x, 0)) * rng.choice((-1, 1))
            twig = path(pts[j], side + out + Vector((0, 0, 0.9)), radius * rng.uniform(0.2, 0.4), 3, wobble=0.35, rng=rng)
            tube(mb, twig, lambda s: 0.0028 * (1 - 0.6 * s), wood, sides=4)
    # Dead twigs: bare grey sprays sticking out past the leaves, mostly round the rim.
    for i in range(rng.randint(5, 9)):
        a = rng.uniform(0, 2 * math.pi)
        out = Vector((math.cos(a), math.sin(a), 0))
        base = out * radius * reach(a) * rng.uniform(0.55, 0.8)
        base.z = top(base.x, base.y) * rng.uniform(0.5, 0.85)
        pts = path(base, out + Vector((0, 0, rng.uniform(0.2, 1.2))), radius * rng.uniform(0.25, 0.45), 4, wobble=0.4, rng=rng)
        tube(mb, pts, lambda s: 0.0025 * (1 - 0.6 * s), dead, sides=4, rough=0.2, seed=seed + 30 + i)
        for j in (1, 2, 3):
            if rng.random() < 0.7:
                d = (pts[j + 1] - pts[j]).normalized() + Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(0, 0.8)))
                tw = path(pts[j], d, radius * rng.uniform(0.06, 0.14), 2, wobble=0.3, rng=rng)
                tube(mb, tw, lambda s: 0.0014 * (1 - 0.5 * s), dead, sides=3, cap=False)

    def leaf(co, hz):
        n = noise.noise(Vector(co) * 14 + Vector((seed, 0, 0))) * 0.5 + 0.5
        dapple = noise.noise(Vector(co) * 50 + Vector((0, seed, 0)))
        c = mix(C['leaf_dark'], C['leaf'], hz * 0.8 + co.z / height * 0.5 - 0.15 + dapple * 0.35)
        c = mix(c, C['leaf_grey'], max(0.0, noise.noise(Vector(co) * 6 + Vector((0, 0, seed))) - 0.1) * 0.8)
        return mix(c, C['leaf_light'], max(0.0, n - 0.5) * 1.6 * hz)
    # Leaf clumps: many small ones over the mounds' skin, the slumped side reaching down to the sand,
    # sparse and broken toward the rim so stems and sand show through.
    clumps = []
    for k in range(64):
        phi = rng.uniform(0, 2 * math.pi)
        t = math.sqrt(rng.random())
        rr = radius * reach(phi) * t * rng.uniform(0.85, 1.0)
        x, y = rr * math.cos(phi), rr * math.sin(phi)
        if t > 0.85 and rng.random() < 0.3:
            continue
        lie = slumped(phi)
        z = top(x, y) * rng.uniform(0.85, 1.0)
        floor = rim * (1 - 0.85 * lie * t)
        z = floor + (z - floor) * (1 - 0.6 * lie * t * t)
        s = rng.uniform(0.045, 0.075) * (1.15 - 0.35 * t)
        z = max(z - s * 0.3, floor + s * 0.5, s * 0.55)
        centre, size = (x, y, z), (s, s * rng.uniform(0.8, 1.2), s * 0.7)
        clump(mb, centre, size, leaf, rng, detail=2, lump=0.4, crown=(0, 0, rim * 0.4), crown_k=0.6)
        clumps.append((centre, size))
    # A core of leaf over the middle, so the thicket reads solid from the side.
    for k in range(10):
        a = rng.uniform(0, 2 * math.pi)
        d = radius * 0.5 * math.sqrt(rng.random())
        x, y = math.cos(a) * d, math.sin(a) * d
        s = rng.uniform(0.06, 0.09)
        z = rng.uniform(rim + s * 0.6, max(rim + s * 0.7, top(x, y) - s * 0.6))
        clump(mb, (x, y, z), (s, s, s * 0.75), leaf, rng, detail=2, lump=0.35, crown=(0, 0, rim * 0.4), crown_k=0.55)
    # Single leaves over the skin: heart-shaped little leaves, some yellowing.
    yellow = lambda co, r: mix(leaf(co, 0.5 + 0.5 * r), C['leaf_yellow'], 0.7 if r > 0.92 else 0.0)
    leaves(mb, clumps, 620, 0.026, yellow, rng, crown=(0, 0, rim * 0.4), lift=0.6)
    return mb


def shoot(rng, height, n_leaves, lean=0.15):
    """A salt-grass shoot: a stiff culm, a little bent, with short leaves in two ranks up it, held
    out at 30-60 degrees, grey-green, the odd tip dried tan."""
    mb = MeshBuilder()
    yaw = rng.uniform(0, 2 * math.pi)
    d = Vector((math.cos(yaw) * lean, math.sin(yaw) * lean, 1)).normalized()
    pts = path((0, 0, -0.004), d, height, 4, bend=Vector((math.cos(yaw), math.sin(yaw), 0)) * 0.25, wobble=0.05, rng=rng)
    col = lambda co, s: mix(C['grass_dark'], C['grass'], 0.3 + 0.7 * s)
    tube(mb, pts, lambda s: 0.0011 * (1 - 0.4 * s), col, sides=3)
    rank = rng.uniform(0, 2 * math.pi)
    for i in range(n_leaves):
        s = 0.25 + 0.72 * i / max(1, n_leaves - 1)
        k = s * 4
        j = min(3, int(k))
        p = pts[j].lerp(pts[j + 1], k - j)
        a = rank + (math.pi if i % 2 else 0) + rng.uniform(-0.3, 0.3)
        length = rng.uniform(0.016, 0.034) * (1.15 - 0.55 * s)
        tip = C['grass_light'] if rng.random() < 0.6 else C['grass_blue']
        if rng.random() < 0.2:
            tip = mix(tip, C['straw'], 0.8)
        blade(mb, rng, p, length, 0.0024, a, rng.uniform(0.35, 0.65), mix(C['grass_dark'], C['grass'], 0.6), tip)
    mb.normals = {i: Vector((0.0, 0.0, 1.0)) for i in range(len(mb.verts))}
    return mb


def mat(rng, radius, n):
    """A salt-grass mat: shoots of every height from runners all over a lobed patch, thickest in the
    middle, dead straw lying among them and pale old culms standing."""
    mb = MeshBuilder()
    stretch = rng.uniform(1.0, 1.6)
    for _ in range(n):
        r = radius * rng.random() ** 0.8
        a = rng.uniform(0, 2 * math.pi)
        root = Vector((math.cos(a) * r * stretch, math.sin(a) * r, -0.003))
        h = rng.uniform(0.02, 0.075) * (1.15 - 0.6 * r / radius)
        dead_shoot = rng.random() < 0.18
        lean = rng.uniform(0.0, 0.35)
        yaw = rng.uniform(0, 2 * math.pi)
        d = Vector((math.cos(yaw) * lean, math.sin(yaw) * lean, 1)).normalized()
        pts = path(root, d, h, 3, wobble=0.05, rng=rng)
        base = C['straw_dark'] if dead_shoot else C['grass_dark']
        top_c = C['straw'] if dead_shoot else (C['grass_light'] if rng.random() < 0.6 else C['grass_blue'])
        tube(mb, pts, lambda s: 0.001, lambda co, s, b=base, t=top_c: mix(b, t, s), sides=3)
        rank = rng.uniform(0, 2 * math.pi)
        for i in range(rng.randint(5, 9)):
            s = 0.25 + 0.7 * i / 8
            k = s * 3
            j = min(2, int(k))
            p = pts[j].lerp(pts[j + 1], k - j)
            tip = top_c if rng.random() > 0.15 else C['straw']
            blade(mb, rng, p, rng.uniform(0.01, 0.024), 0.002, rank + (math.pi if i % 2 else 0) + rng.uniform(-0.3, 0.3), rng.uniform(0.2, 0.5), base, tip)
    # Dead straw lying flat in the mat.
    for _ in range(n // 2):
        r = radius * rng.random() ** 0.6
        a = rng.uniform(0, 2 * math.pi)
        root = Vector((math.cos(a) * r * stretch, math.sin(a) * r, 0.0005))
        blade(mb, rng, root, rng.uniform(0.02, 0.05), 0.0026, rng.uniform(0, 2 * math.pi), rng.uniform(0.85, 1.0),
              mix(C['straw_dark'], C['straw_grey'], rng.random()), mix(C['straw'], C['straw_grey'], rng.random()))
    mb.normals = {i: Vector((0.0, 0.0, 1.0)) for i in range(len(mb.verts))}
    return mb


def straw(rng, n, radius):
    """Dead grass blown into a little drift, lying flat and crossed every way."""
    mb = MeshBuilder()
    drift = rng.uniform(0, math.pi)
    for _ in range(n):
        r = radius * rng.random() ** 0.7
        a = rng.uniform(0, 2 * math.pi)
        root = Vector((math.cos(a) * r * 1.5, math.sin(a) * r * 0.7, 0.0005))
        blade(mb, rng, root, rng.uniform(0.015, 0.045), 0.0024, drift + rng.uniform(-0.6, 0.6) + (math.pi if rng.random() < 0.5 else 0),
              1.0, mix(C['straw_dark'], C['straw_grey'], rng.random()), mix(C['straw'], C['straw_grey'], rng.random()))
    mb.normals = {i: Vector((0.0, 0.0, 1.0)) for i in range(len(mb.verts))}
    return mb


def twig(rng, length, radius, forks):
    """A dead saltbush twig lying along X: bleached pale grey, kinked, thinning, with a few forks;
    the odd one stands a fork up off the sand."""
    mb = MeshBuilder()
    seed = rng.random() * 40

    def col(co, s):
        n = noise.noise(Vector(co) * 60 + Vector((seed, 0, 0))) * 0.5 + 0.5
        return mix(C['dead_dark'], C['dead'], n * 1.2 + 0.1)

    steps = max(4, int(length / 0.02))
    pts = []
    for i in range(steps + 1):
        t = i / steps
        pts.append(Vector(((t - 0.5) * length, 0.03 * length * math.sin(t * 4.0 + seed) + rng.uniform(-0.002, 0.002), radius)))
    tube(mb, pts, lambda s: radius * (1 - 0.5 * s), col, sides=4, rough=0.2, seed=seed)
    for f in range(forks):
        i = rng.randint(1, steps - 1)
        side = rng.choice((-1, 1))
        d = Vector((rng.uniform(0.3, 1.0), side * rng.uniform(0.5, 1.0), rng.uniform(0.0, 0.7) if f == 0 else 0.0)).normalized()
        fp = path(pts[i], d, length * rng.uniform(0.15, 0.35), 3, rng=rng, wobble=0.2)
        fp = [Vector((p.x, p.y, max(radius * 0.7, p.z))) for p in fp]
        tube(mb, fp, lambda s, r=radius * rng.uniform(0.45, 0.65): r * (1 - 0.5 * s), col, sides=3, rough=0.15, seed=seed + f)
    return mb


def coral(rng):
    """Bleached branching coral rubble, worn by the surf: a short stub with a few worn branches."""
    mb = MeshBuilder()
    col = lambda co, s: mix(C['coral_shade'], C['coral'], 0.4 + 0.6 * s)
    trunk = path((0, 0, 0.003), Vector((1, rng.uniform(-0.3, 0.3), 0.15)), 0.02, 3, wobble=0.2, rng=rng)
    tube(mb, trunk, lambda s: 0.003 * (1 - 0.3 * s), col, sides=5, rough=0.3, seed=rng.random() * 9)
    for k in range(rng.randint(2, 4)):
        p = trunk[rng.randint(1, 3)]
        d = Vector((rng.uniform(-0.2, 1), rng.uniform(-1, 1), rng.uniform(0, 0.6)))
        br = path(p, d, rng.uniform(0.006, 0.014), 2, wobble=0.2, rng=rng)
        tube(mb, br, lambda s: 0.0022 * (1 - 0.3 * s), col, sides=4, rough=0.3, seed=rng.random() * 9)
    return mb


def bone_tube(mb, a, b, r, knob=1.6):
    """A long bone between a and b: a shaft with knobbed ends."""
    col = lambda co, s: mix(C['bone_shade'], C['bone'], 0.5 + 0.5 * math.sin(s * math.pi))
    pts = [Vector(a).lerp(Vector(b), t) for t in (0, 0.08, 0.5, 0.92, 1)]
    rad = [r * knob, r * 1.1, r * 0.85, r * 1.1, r * knob]
    tube(mb, pts, lambda s: rad[min(4, int(round(s * 4)))], col, sides=5)


def skeleton(rng, length):
    """What the hawks and the sun leave of a marine iguana: a skull, a spine curling along the rock
    with its tail running on, ribs arched over (some broken off and fallen), the limb bones lying
    loose nearby. Along +X, skull at +X, lying on z = 0."""
    mb = MeshBuilder()
    bone = lambda co, s: mix(C['bone_shade'], C['bone'], 0.55 + 0.45 * (noise.noise(Vector(co) * 90) * 0.5 + 0.5))
    curl = rng.uniform(-0.6, 0.6)
    n = 46
    spine = []
    for i in range(n + 1):
        t = i / n
        x = length * (0.5 - t)
        y = length * 0.12 * math.sin(t * math.pi * 1.2 + curl) * t
        spine.append(Vector((x, y, 0.012 * (1 - t) + 0.002)))
    # Vertebrae: a knobbed ring each, with a tall spine on the back over the body, small in the tail.
    for i, p in enumerate(spine[:-1]):
        t = i / n
        r = 0.008 * (1 - 0.8 * t)
        q = spine[i + 1]
        d = (q - p)
        c = p + d * 0.5
        tube(mb, [p + d * 0.1, c, q - d * 0.1], lambda s, r=r: r * (1.2 if s != 0.5 else 0.8), bone, sides=5, cap=False)
        if t < 0.45:
            up = Vector((0, 0, 1))
            tube(mb, [c, c + up * r * (2.2 - 2 * t) + d.normalized() * -r * 0.6], lambda s, r=r: r * 0.35 * (1 - 0.6 * s), bone, sides=3)
    # Skull: a long low wedge with the eye sockets as dark hollows.
    head = spine[0] + Vector((0.006, 0, 0.002))
    fwd = (spine[0] - spine[2]).normalized()
    side = Vector((-fwd.y, fwd.x, 0))
    L, W, H = length * 0.13, length * 0.05, length * 0.035
    ring = lambda s: [head + fwd * (L * s) + side * (W * (1 - 0.55 * s) * math.cos(a)) + Vector((0, 0, H * (1 - 0.5 * s) * (0.5 + 0.5 * math.sin(a))))
                      for a in [k * 2 * math.pi / 8 for k in range(8)]]
    rows = [[mb.vert(p, mix(C['bone'], C['bone_shade'], 0.3 if 0.2 < s < 0.45 and k in (1, 3) else 0.0)) for k, p in enumerate(ring(s))]
            for s in (0.0, 0.2, 0.45, 0.75, 1.0)]
    for ra, rb in zip(rows, rows[1:]):
        for k in range(8):
            mb.face(ra[k], ra[(k + 1) % 8], rb[(k + 1) % 8], rb[k])
    tip = mb.vert(head + fwd * L * 1.06 + Vector((0, 0, H * 0.25)), C['bone'])
    for k in range(8):
        mb.face(rows[-1][k], rows[-1][(k + 1) % 8], tip)
    back = mb.vert(head + Vector((0, 0, H * 0.5)), C['bone_shade'])
    for k in range(8):
        mb.face(rows[0][(k + 1) % 8], rows[0][k], back)
    # Eye sockets: dark hollows on the skull's sides.
    for sgn in (-1, 1):
        e = head + fwd * L * 0.32 + side * sgn * W * 0.72 + Vector((0, 0, H * 0.8))
        clump(mb, e, (W * 0.3, W * 0.3, H * 0.3), lambda co, h: C['bone_shade'], rng, detail=1, lump=0.1)
    # Ribs: arcs either side over the chest, sagging or broken.
    for i in range(4, 17, 2):
        p = spine[i]
        d = (spine[i + 1] - p).normalized()
        sd = Vector((-d.y, d.x, 0))
        for sgn in (-1, 1):
            if rng.random() < 0.2:
                continue
            reach = length * rng.uniform(0.07, 0.1) * (1 - abs(i - 9) / 14)
            arch = [p + sd * sgn * reach * f + Vector((0, 0, reach * 0.9 * math.sin(f * math.pi) * (0.5 if rng.random() < 0.3 else 1.0))) for f in (0.0, 0.35, 0.7, 1.0)]
            arch = [Vector((q.x, q.y, max(0.0015, q.z))) for q in arch]
            tube(mb, arch, lambda s: 0.0022 * (1 - 0.4 * s), bone, sides=3)
    # Limb bones and the pelvis, lying loose.
    for (u, v, r) in ((0.32, 0.12, 0.004), (0.28, -0.1, 0.004), (-0.05, 0.14, 0.0045), (-0.12, -0.13, 0.0045), (0.2, 0.18, 0.003)):
        a = Vector((length * u, length * v, 0.004))
        b = a + Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), 0)).normalized() * length * rng.uniform(0.06, 0.1)
        bone_tube(mb, a, b, r)
    pelvis = spine[18]
    clump(mb, pelvis + Vector((0, 0, 0.004)), (0.014, 0.02, 0.008), bone, rng, detail=1, lump=0.3)
    return mb


def bones(rng):
    """A few bones the scavengers scattered: limb bones, a jaw, vertebrae."""
    mb = MeshBuilder()
    bone = lambda co, s: mix(C['bone_shade'], C['bone'], 0.6)
    for _ in range(4):
        a = Vector((rng.uniform(-0.08, 0.08), rng.uniform(-0.06, 0.06), 0.004))
        b = a + Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), 0)).normalized() * rng.uniform(0.04, 0.07)
        bone_tube(mb, a, b, rng.uniform(0.003, 0.0045))
    for _ in range(5):
        p = Vector((rng.uniform(-0.09, 0.09), rng.uniform(-0.07, 0.07), 0.004))
        clump(mb, p, (0.005, 0.0045, 0.004), bone, rng, detail=1, lump=0.3)
    jaw = [Vector((rng.uniform(-0.05, 0), 0.05, 0.003)) + Vector((0.05 * f, 0.008 * math.sin(f * 3), 0)) for f in (0, 0.33, 0.66, 1)]
    tube(mb, jaw, lambda s: 0.0028 * (1 - 0.3 * s), bone, sides=4)
    return mb


def moult(rng):
    """A Sally Lightfoot crab's shed shell, lying open: a flat rounded red carapace, paler underneath,
    a few legs loose beside it."""
    mb = MeshBuilder()
    col = lambda co, h: mix(mix(C['crab_dark'], C['crab'], h * 1.2), C['crab_light'], max(0.0, noise.noise(Vector(co) * 120) - 0.2))
    clump(mb, (0, 0, 0.004), (0.022, 0.025, 0.008), col, rng, detail=2, lump=0.12)
    for k in range(rng.randint(3, 6)):
        a = rng.uniform(0, 2 * math.pi)
        p = Vector((math.cos(a) * 0.03, math.sin(a) * 0.03, 0.002))
        d = Vector((math.cos(a + rng.uniform(-1, 1)), math.sin(a + rng.uniform(-1, 1)), 0))
        legs = [p, p + d * 0.012 + Vector((0, 0, 0.004)), p + d * 0.026]
        tube(mb, legs, lambda s: 0.0016 * (1 - 0.4 * s), lambda co, s: mix(C['crab'], C['crab_dark'], s * 0.7), sides=4)
    return mb


def claw(rng):
    mb = MeshBuilder()
    col = lambda co, h: mix(C['crab_dark'], C['crab'], 0.4 + 0.6 * h)
    clump(mb, (0, 0, 0.004), (0.011, 0.006, 0.005), col, rng, detail=1, lump=0.15)
    tube(mb, [Vector((0.009, 0.002, 0.004)), Vector((0.017, 0.003, 0.004)), Vector((0.022, 0.0, 0.003))], lambda s: 0.0028 * (1 - 0.6 * s), lambda co, s: mix(C['crab'], C['crab_dark'], s), sides=4)
    tube(mb, [Vector((0.009, -0.002, 0.003)), Vector((0.016, -0.004, 0.003)), Vector((0.02, -0.002, 0.002))], lambda s: 0.002 * (1 - 0.6 * s), lambda co, s: mix(C['crab'], C['crab_dark'], s), sides=4)
    return mb


def cactus_mound(rng, spread, count, tall):
    """Lava cactus (Brachycereus nesioticus) as the island's (props.py, PR #70) and the photos show
    it: a low mound of short columns packed side by side, nearly upright in the middle, the outer
    ones leaning out; each round-tipped and furred all over with fine spines, so it reads as felt,
    not ribs: grey to grey-brown, a cap of golden to orange new spines at each growing tip, some
    young columns golden all the way down, the old base dark. A small clump is a hand across; a mat
    on the flows spreads over a lobed patch, tallest in the middle."""
    mb = MeshBuilder()
    sides = 6
    lobes = [(rng.uniform(0.1, 0.25), rng.randint(2, 4), rng.uniform(0, 2 * math.pi)) for _ in range(2)]
    reach = lambda phi: 1 + sum(a * math.sin(k * phi + ph) for a, k, ph in lobes) - 0.08
    stretch = rng.uniform(1.0, 1.5) if spread > 0.05 else 1.0
    seed = Vector((rng.random() * 40, rng.random() * 40, 0))
    cols = []
    for _ in range(count):
        a = rng.uniform(0, 2 * math.pi)
        edge = math.sqrt(rng.random())
        d = spread * reach(a) * edge
        hh = tall * (0.3 + 0.7 * (1 - edge) ** 1.3) * rng.uniform(0.55, 1.0) * (1.35 if rng.random() < 0.08 else 1.0)
        cols.append((math.cos(a) * d * stretch, math.sin(a) * d, a, edge, hh, rng.uniform(0.0062, 0.0088)))
    for x, y, a, edge, hh, r in cols:
        out = Vector((math.cos(a), math.sin(a), 0))
        lean = edge ** 1.5 * rng.uniform(0.25, 0.7)
        # Rooted below the footing, so the columns rise out of uneven lava rather than perch on it.
        pts = path((x, y, -0.012), out * lean + Vector((0, 0, 1)), hh + 0.008, 3, bend=-out * lean * 0.6, wobble=0.05, rng=rng)
        young = rng.random() < 0.18
        grey = mix(C['cactus_felt'], C['cactus_felt_brown'], rng.random())
        tip = mix(C['cactus_tip'], C['cactus_orange'], rng.random())
        rings = []
        for i, (p, (t, u, v)) in enumerate(zip(pts, frames(pts))):
            s = i / (len(pts) - 1)
            rings.append((p, t, u, v, r * (1 - 0.08 * s), s * 0.9))
        p, t, u, v, rr, _ = rings[-1]
        rings.append((p + t * rr * 0.5, t, u, v, rr * 0.7, 0.97))
        grid = []
        for p, t, u, v, rr, s in rings:
            row = []
            for k in range(sides):
                ang = 2 * math.pi * (k + 0.5 * (len(grid) % 2)) / sides
                co = p + (u * math.cos(ang) + v * math.sin(ang)) * rr * (1 + 0.08 * noise.noise(Vector(p) * 300 + seed + Vector((k, 0, 0))))
                c = mix(C['cactus_base'], grey, min(1.0, s * 3.0))
                if young:
                    c = mix(c, C['cactus_tip'], (s - 0.2) * 0.9)
                row.append(mb.vert(co, mix(c, tip, (s - 0.88) * 9)))
            grid.append(row)
        for ra, rb in zip(grid, grid[1:]):
            for k in range(sides):
                mb.face(ra[k], ra[(k + 1) % sides], rb[(k + 1) % sides], rb[k])
        top = mb.vert(rings[-1][0] + rings[-1][1] * rings[-1][4] * 0.6, tip)
        for k in range(sides):
            mb.face(grid[-1][k], grid[-1][(k + 1) % sides], top)
    return mb, spread * max(1.0, stretch) * 1.05, max(c[4] for c in cols)


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    rng = random.Random(SEED)
    mtl = bpy.data.materials.new('Prop')
    objects = []
    # The same extents as dunes.glb's saltbushes, so the dunes' layout and hiding stay as they were.
    for i, (radius, height) in enumerate(((0.36, 0.4), (0.3, 0.32))):
        objects.append(make_object(f'saltbush_{i}', saltbush(rng, radius, height, 0.075), mtl,
                                   extras={'radius': radius + 0.06, 'height': height + 0.05, 'rim': 0.075}))
    for i, (h, n) in enumerate(((0.035, 7), (0.05, 10), (0.07, 12), (0.09, 14))):
        objects.append(make_object(f'shoot_{i}', shoot(rng, h, n), mtl))
    for i, (r, n) in enumerate(((0.06, 34), (0.085, 52))):
        objects.append(make_object(f'mat_{i}', mat(rng, r, n), mtl))
    for i, (n, r) in enumerate(((14, 0.025), (22, 0.035))):
        objects.append(make_object(f'straw_{i}', straw(rng, n, r), mtl))
    for i, (length, radius, forks) in enumerate(((0.07, 0.0018, 1), (0.12, 0.0024, 2), (0.18, 0.003, 3), (0.05, 0.0014, 1))):
        objects.append(make_object(f'twig_{i}', twig(rng, length, radius, forks), mtl))
    for i, cols in enumerate(((C['dry_tan'], C['dry_olive'], C['dry_brown']), (C['dry_olive'], C['leaf_yellow'], C['dry_tan']), (C['dry_brown'], C['dry_tan'], C['straw_dark']))):
        objects.append(make_object(f'leaf_{i}', chip(rng, rng.uniform(0.016, 0.024), cols), mtl))
    for i, cols in enumerate(((C['mangrove_yellow'], C['dry_olive'], C['mangrove_brown']), (C['mangrove_brown'], C['mangrove_dark'], C['mangrove_dark']))):
        objects.append(make_object(f'mleaf_{i}', chip(rng, 0.07, cols), mtl))
    for i, squash in enumerate((0.6, 0.8, 0.5)):
        objects.append(make_object(f'pebble_{i}', rock(rng, squash, BASALT), mtl, smooth=False))
    for i in range(2):
        objects.append(make_object(f'coral_{i}', coral(rng), mtl))
    objects.append(make_object('skeleton_0', skeleton(rng, 0.55), mtl))
    objects.append(make_object('bones_0', bones(rng), mtl))
    objects.append(make_object('moult_0', moult(rng), mtl))
    objects.append(make_object('claw_0', claw(rng), mtl))
    for i, (spread, count) in enumerate(((0.09, 130), (0.13, 220))):
        mb, radius, height = cactus_mound(rng, spread, count, 0.08)
        objects.append(make_object(f'cactus_mat_{i}', mb, mtl, extras={'radius': radius, 'height': height}))
    # The small clumps, in place of dunes.glb's: the same collider extents, so nothing moves.
    for i in range(2):
        mb, _, height = cactus_mound(rng, 0.037, rng.randint(46, 54), 0.07)
        objects.append(make_object(f'dune_cactus_{i}', mb, mtl, extras={'trunk_radius': 0.045, 'trunk_height': height}))
    for i, obj in enumerate(objects):
        obj.location.x = i * 1.0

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
