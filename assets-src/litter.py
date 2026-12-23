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

The green ground (own generator, SEED + 3). Photos of the Santa Cruz highlands (iNaturalist, 2026-12)
show no lawn anywhere: in the open and at the wood's edge a rough sward of grasses at every height,
dead straw matted in among the green blades, broad-leaved weeds pressed flat; under the trees and in
their gaps, carpets of creeping wandering-jew (Tradescantia, fleshy pointed leaves in two rows along
a creeping stem), Scalesia seedlings and young ferns, the forest's leaves lying on and among them.

- sward_0..3: a turf clump ~5-7 cm across: 25-40 thin blades, 0.5-3.5 cm (the highland pastures are
  cropped short by tortoises and cattle), arching every way, some dead straw among the green;
  sward_3 is mostly dead thatch lying flat.
- creeper_0..2: a creeping Tradescantia stem, ~8-12 cm, along +X, its leaves alternate, fleshy,
  pointed ovals 1.5-3 cm, glossy dark green, held up and out.
- rosette_0/1: a flat weed rosette (plantain-like), 5-8 elliptical leaves ~2-4 cm, ribbed.
- seedling_0/1: a Scalesia seedling, a thin stem 4-7 cm with a few toothed lance leaves at the top.

The coast (own generator, SEED + 4). Photos of Galapagos shore lava (iNaturalist, lava cactus and
marine iguana observations, 2026-12) show grey-black pahoehoe in lobes, its skin wrinkled into ropes
and cracked into plates that lift at the edges, fields of loose spiny clinker and scoria from cobbles
down to grit, pale sand blown into the hollows; on the beach, bleached coral rubble, shells and a
wrack line of dried seaweed along the last high tide.

- clinker_0..3: aa clinker, spiny irregular lumps ~1 m across (scaled to 0.5-4 cm), dark and rusty.
- crust_0..2: a broken plate of pahoehoe skin, ~10 cm, a few mm thick, wrinkled on top, one edge
  lifted; lies on z = 0.
- ropes_0/1: a set of pahoehoe ropes: low arcing ridges side by side, ~8-12 cm across.
- coral_0/1: bleached branching coral rubble, ~3 cm; shell_0/1: a ribbed bivalve valve, ~1.5 cm.
- wrack_0/1: a tangle of dried seaweed strands lying flat, ~10 cm.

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


GREEN = {
    'blade': srgb('#5d7c33'),
    'blade_light': srgb('#8fa048'),
    'blade_dark': srgb('#3b5526'),
    'blade_blue': srgb('#58764a'),
    'straw': srgb('#b9a36a'),
    'straw_grey': srgb('#9a8d68'),
    'straw_dark': srgb('#7a6a46'),
    'creeper': srgb('#264a24'),
    'creeper_light': srgb('#3f6e30'),
    'creeper_sheen': srgb('#7fa060'),
    'creeper_stem': srgb('#6f7f45'),
    'weed': srgb('#4a7034'),
    'weed_light': srgb('#7a9a4a'),
    'seedling': srgb('#6b8f3d'),
    'seedling_dark': srgb('#4a6b2e'),
}


def blade(mb, rng, root, length, width, yaw, droop, col_base, col_tip):
    """One grass blade: a narrow strip from `root`, rising and arching over by `droop` (0 straight up,
    1 bowed over to lie along the ground), tapering to a point; three triangles, or one if short."""
    dirx, diry = math.cos(yaw), math.sin(yaw)
    side = Vector((-diry, dirx, 0.0)) * width * 0.5
    pts = []
    for t in (0.0, 0.5, 1.0):
        a = droop * t * math.pi * 0.5
        # Up first, bending over toward its tip.
        h = length * (math.sin(math.pi * 0.5 - a * 0.9) * t * 0.9 + 0.1 * t)
        r = length * t * (0.15 + math.sin(a) * 0.85)
        pts.append(Vector((root.x + dirx * r, root.y + diry * r, root.z + max(0.0004, h))))
    a0 = mb.vert(pts[0] - side, col_base)
    a1 = mb.vert(pts[0] + side, col_base)
    if length < 0.012:
        # A short blade is one triangle: no one sees it bend.
        mb.face(a0, a1, mb.vert(pts[2], col_tip))
        return
    m0 = mb.vert(pts[1] - side * 0.7, mix(col_base, col_tip, 0.5))
    m1 = mb.vert(pts[1] + side * 0.7, mix(col_base, col_tip, 0.5))
    tip = mb.vert(pts[2], col_tip)
    mb.face(a0, a1, m1, m0)
    mb.face(m0, m1, tip)


def sward(rng, n, radius, dead, tall, thatch=False):
    """A clump of rough sward: blades rising from all over a small patch, most from a denser middle,
    short and long mixed, arching every way, dead straw among them (or, thatch, mostly dead and
    lying flat)."""
    mb = MeshBuilder()
    for _ in range(n):
        r = radius * rng.random() ** 0.7
        a = rng.uniform(0, 2 * math.pi)
        root = Vector((math.cos(a) * r, math.sin(a) * r, 0.0))
        is_dead = rng.random() < dead
        length = tall * rng.uniform(0.25, 1.0) ** 1.4 * (0.8 if is_dead else 1.0)
        # Blades lean out from the clump's middle, give or take.
        yaw = a + rng.uniform(-1.0, 1.0)
        droop = rng.uniform(0.75, 1.0) if (is_dead or thatch) else rng.uniform(0.1, 0.75) ** 1.3
        width = rng.uniform(0.0026, 0.0042) * (1.2 if is_dead else 1.0)
        if is_dead:
            base = mix(GREEN['straw_dark'], GREEN['straw_grey'], rng.random())
            tip = mix(GREEN['straw'], GREEN['straw_grey'], rng.random() * 0.5)
        else:
            base = mix(GREEN['blade_dark'], GREEN['blade'], rng.random())
            tip = mix(GREEN['blade'], GREEN['blade_light'] if rng.random() < 0.6 else GREEN['blade_blue'], rng.random())
            if rng.random() < 0.15:
                tip = mix(tip, GREEN['straw'], 0.7)  # browning tip
        blade(mb, rng, root, length, width, yaw, droop, base, tip)
    # Lit like the ground it covers: thin blades shaded by their own faces flicker between the bands.
    mb.normals = {i: Vector((0.0, 0.0, 1.0)) for i in range(len(mb.verts))}
    return mb


def flat_leaf(mb, rng, base, yaw, length, width, rise, col, col_edge, col_rib, pitch=0.0):
    """A small fleshy leaf from `base` along `yaw`: a pointed oval in six points round a raised
    middle, six triangles, lifted at `pitch` and its sides cupped up a little."""
    d = Vector((math.cos(yaw), math.sin(yaw), 0.0))
    s = Vector((-d.y, d.x, 0.0))
    up = Vector((0, 0, 1))
    def at(t, v):
        # Along the leaf, rising by pitch, cupped at the sides, the tip lifted by `rise`.
        return base + d * (length * t) + s * (width * v) + up * (length * t * pitch + abs(v) * width * 0.35 + rise * t * t)
    tip = mb.vert(at(1.0, 0.0), col_edge)
    stem = mb.vert(at(0.0, 0.0), col_rib)
    l1, l2 = mb.vert(at(0.28, -0.47), col_edge), mb.vert(at(0.66, -0.4), col_edge)
    r1, r2 = mb.vert(at(0.28, 0.47), col_edge), mb.vert(at(0.66, 0.4), col_edge)
    mid = mb.vert(at(0.45, 0.0) + up * width * 0.12, mix(col, col_rib, 0.3))
    ring = [stem, r1, r2, tip, l2, l1]
    for a, b in zip(ring, ring[1:] + ring[:1]):
        mb.face(a, b, mid)


def creeper(rng, length, nodes):
    """Wandering-jew creeping along the ground: a low stem along +X, wavering, a fleshy pointed leaf
    at each node, alternate sides, angled up and forward; leaves near the growing tip smaller and
    paler, older ones darker; a few nodes have a pair."""
    mb = MeshBuilder()
    pts = []
    y = 0.0
    for k in range(nodes + 1):
        t = k / nodes
        y += rng.uniform(-0.006, 0.006)
        pts.append(Vector((length * t, y, 0.002 + 0.004 * math.sin(math.pi * t))))
    # The stem as a thin strip.
    for a, b in zip(pts, pts[1:]):
        w = Vector((0, 0.0009, 0))
        mb.face(mb.vert(a - w, GREEN['creeper_stem']), mb.vert(a + w, GREEN['creeper_stem']), mb.vert(b + w, GREEN['creeper_stem']), mb.vert(b - w, GREEN['creeper_stem']))
    for k, p in enumerate(pts[1:], start=1):
        t = k / nodes
        side = 1 if k % 2 else -1
        for extra in ((0,) if rng.random() < 0.7 else (0, 1)):
            sd = side if extra == 0 else -side
            yaw = sd * rng.uniform(0.6, 1.1) + rng.uniform(-0.2, 0.2)
            L = rng.uniform(0.018, 0.03) * (1.0 - 0.4 * t ** 2)
            col = mix(GREEN['creeper'], GREEN['creeper_light'], t * 0.8 + rng.uniform(-0.2, 0.2))
            # Glossy: the raised middle of each leaf catches a paler sheen.
            flat_leaf(mb, rng, p, yaw, L, L * rng.uniform(0.6, 0.72), L * 0.18, col, mix(col, GREEN['blade_dark'], 0.4), GREEN['creeper_sheen'], pitch=rng.uniform(0.1, 0.35))
    return mb


def rosette(rng, n, length):
    """A broad-leaved weed pressed flat to the ground: leaves round a centre, overlapping, ribbed."""
    mb = MeshBuilder()
    turn = rng.uniform(0, 2 * math.pi)
    for k in range(n):
        yaw = turn + k * 2.4 + rng.uniform(-0.3, 0.3)
        L = length * rng.uniform(0.6, 1.0)
        col = mix(GREEN['weed'], GREEN['weed_light'], rng.random())
        flat_leaf(mb, rng, Vector((0, 0, 0.0015 + 0.0004 * k)), yaw, L, L * rng.uniform(0.38, 0.5), L * 0.06, col, mix(col, GREEN['blade_dark'], 0.25), GREEN['weed_light'], pitch=rng.uniform(0.05, 0.2))
    return mb


def seedling(rng, height, leaves):
    """A Scalesia seedling: a thin stem (two crossed strips), a few toothed lance leaves crowded at
    the top, held out and up, the youngest in the middle standing nearly straight."""
    mb = MeshBuilder()
    lean = Vector((rng.uniform(-0.1, 0.1) * height, rng.uniform(-0.1, 0.1) * height, height))
    for w in (Vector((0.0012, 0, 0)), Vector((0, 0.0012, 0))):
        a, b = mb.vert(-w, GREEN['seedling_dark']), mb.vert(w, GREEN['seedling_dark'])
        c, d = mb.vert(lean + w * 0.6, GREEN['seedling']), mb.vert(lean - w * 0.6, GREEN['seedling'])
        mb.face(a, b, c, d)
    turn = rng.uniform(0, 2 * math.pi)
    for k in range(leaves):
        yaw = turn + k * 2.4
        L = height * rng.uniform(0.45, 0.7) * (0.6 if k == leaves - 1 else 1.0)
        pitch = 0.4 + 0.25 * k / leaves + (1.2 if k == leaves - 1 else 0.0)
        top = lean * (0.85 + 0.15 * k / leaves)
        flat_leaf(mb, rng, top, yaw, L, L * 0.32, -L * 0.15, GREEN['seedling'], GREEN['seedling_dark'], GREEN['blade_light'], pitch=pitch)
    return mb


COAST = {
    'lava': srgb('#3a3634'), 'lava_light': srgb('#5d5751'), 'lava_rust': srgb('#5a4234'), 'lava_dark': srgb('#221f1f'),
    'salt': srgb('#bdb8ad'),
    'coral': srgb('#e9e4d4'), 'coral_shade': srgb('#c9c0a8'), 'coral_pink': srgb('#d9b5a8'),
    'shell': srgb('#e6d6be'), 'shell_rib': srgb('#b9967a'),
    'wrack': srgb('#4a4224'), 'wrack_olive': srgb('#6f6a33'), 'wrack_dry': srgb('#8c7d55'),
}
CLINKER = {'base': srgb('#4a4440'), 'rust': srgb('#6e4c39'), 'light': srgb('#7a716a'), 'dust': srgb('#5d5751')}


def clinker(rng):
    """Aa clinker: a lumpy hull like the stones, then every vertex pushed out or in by sharp noise
    so the faces break up into spines and pits; separate face colours, dark with rusty patches."""
    mb = rock(rng, rng.uniform(0.55, 0.85), CLINKER)
    seed = Vector((rng.random() * 30, rng.random() * 30, 0))
    out = MeshBuilder()
    for f in mb.faces:
        cos = [Vector(mb.verts[i]) for i in f]
        spiky = []
        for co in cos:
            n = noise.noise(co * 5.0 + seed)
            spiky.append(co * (1.0 + 0.28 * n))
        col = mb.cols[f[0]]
        out.face(*[out.vert(co, col) for co in spiky])
    return out


def crust(rng, size):
    """A broken plate of pahoehoe skin: an irregular polygon a few mm thick, its top wrinkled in
    ropes across it (heights and colours by a ridged sine), one edge lifted where it buckled."""
    mb = MeshBuilder()
    n = rng.randint(9, 13)
    seed = Vector((rng.random() * 30, rng.random() * 30, 0))
    rim = []
    for k in range(n):
        a = k / n * 2 * math.pi + rng.uniform(-0.25, 0.25)
        r = size * 0.5 * rng.uniform(0.45, 1.0)
        rim.append(Vector((math.cos(a) * r, math.sin(a) * r, 0.0)))
    lift_dir = Vector((math.cos(rng.uniform(0, 6.3)), math.sin(rng.uniform(0, 6.3)), 0)).normalized()
    thick = size * rng.uniform(0.012, 0.02)
    curl = rng.uniform(0.4, 1.4)
    def top(p):
        lift = max(0.0, p.dot(lift_dir) / (size * 0.5)) ** 3 * thick * 3.0
        wrinkle = abs(math.sin(p.x / size * 22 * curl + noise.noise(p * (8 / size) + seed) * 2.5)) * thick * 0.35
        return Vector((p.x, p.y, thick + lift + wrinkle))
    centre = Vector((0, 0, 0))
    ring = [p * 0.5 for p in rim]
    def col(p):
        n = noise.noise(p * (10 / size) + seed) * 0.5 + 0.5
        c = mix(COAST['lava'], COAST['lava_light'], n * 1.2 - 0.2)
        return mix(c, COAST['lava_rust'], max(0.0, noise.noise(p * (4 / size) + seed * 2)) * 0.6)
    tc = mb.vert(top(centre), col(centre))
    tr = [mb.vert(top(p), col(p)) for p in ring]
    to = [mb.vert(top(p), col(p)) for p in rim]
    for k in range(n):
        j = (k + 1) % n
        mb.face(tc, tr[k], tr[j])
        mb.face(tr[k], to[k], to[j], tr[j])
    # The broken edge, dark.
    bo = [mb.vert(p + Vector((0, 0, max(0.0, p.dot(lift_dir) / (size * 0.5)) ** 3 * thick * 3.0)), COAST['lava_dark']) for p in rim]
    eo = [mb.vert(top(p), COAST['lava_dark']) for p in rim]
    for k in range(n):
        j = (k + 1) % n
        mb.face(bo[k], bo[j], eo[j], eo[k])
    return mb


def ropes(rng, width, count):
    """Pahoehoe ropes: low ridges side by side, each bowed into an arc (the flow's front dragged the
    skin into folds), half-round, lighter on the crest."""
    mb = MeshBuilder()
    bow = rng.uniform(0.25, 0.45) * width
    for k in range(count):
        y0 = (k / max(1, count - 1) - 0.5) * width * 0.7
        r = width * rng.uniform(0.035, 0.05)
        pts = []
        steps = 7
        for s in range(steps + 1):
            t = s / steps
            x = (t - 0.5) * width * rng.uniform(0.85, 1.0)
            y = y0 + bow * (1 - (2 * t - 1) ** 2) + rng.uniform(-0.1, 0.1) * r
            pts.append(Vector((x, y, 0.0)))
        rows = []
        for p in pts:
            row = []
            for a in (0.0, 0.5, 1.0):
                ang = a * math.pi
                row.append(mb.vert(p + Vector((0, -math.cos(ang) * r, math.sin(ang) * r * 0.8)), mix(COAST['lava'], COAST['lava_light'], math.sin(ang) * 0.9)))
            rows.append(row)
        for r0, r1 in zip(rows, rows[1:]):
            for i in range(2):
                mb.face(r0[i], r1[i], r1[i + 1], r0[i + 1])
    return mb


def coral(rng, size):
    """Bleached branching coral rubble: a few stubby branches (tubes) off a broken base, lying on
    its side, chalk white, shaded in the crevices."""
    mb = MeshBuilder()
    base = Vector((0, 0, size * 0.12))
    for _ in range(rng.randint(3, 5)):
        a = rng.uniform(0, 2 * math.pi)
        d = Vector((math.cos(a), math.sin(a), rng.uniform(-0.1, 0.5))).normalized()
        L = size * rng.uniform(0.3, 0.55)
        pts = [base, base + d * L * 0.5 + Vector((0, 0, rng.uniform(-0.1, 0.1) * L)), base + d * L]
        tube(mb, pts, lambda t, L=L: size * 0.1 * (1 - 0.3 * t), lambda co, t: mix(COAST['coral_shade'], COAST['coral'], 0.4 + 0.6 * t), sides=5, rough=0.2, seed=rng.random() * 10)
    return mb


def shell(rng, size):
    """One valve of a ribbed clam: a shallow fan-shaped dish, ribs radiating from the hinge, cream
    with brown-pink ribs, lying cupped up or down."""
    mb = MeshBuilder()
    ribs = 9
    rings = 3
    hinge = mb.vert((0, 0, size * 0.05), COAST['shell_rib'])
    grid = []
    for i in range(1, rings + 1):
        t = i / rings
        row = []
        for k in range(ribs + 1):
            a = (k / ribs - 0.5) * 2.4
            r = size * t * (0.85 + 0.15 * math.cos(a))
            z = size * 0.22 * math.sin(t * math.pi * 0.8) + 0.0005
            col = COAST['shell_rib'] if k % 2 else mix(COAST['shell'], COAST['coral_pink'], rng.random() * 0.3)
            row.append(mb.vert((math.cos(a) * r, math.sin(a) * r, z), col))
        grid.append(row)
    for k in range(ribs):
        mb.face(hinge, grid[0][k], grid[0][k + 1])
    for r0, r1 in zip(grid, grid[1:]):
        for k in range(ribs):
            mb.face(r0[k], r1[k], r1[k + 1], r0[k + 1])
    return mb


def wrack(rng, size, strands):
    """Dried seaweed thrown up by the tide: strands lying flat and tangled across each other, flat
    ribbons wavering along, dark olive to sun-bleached brown."""
    mb = MeshBuilder()
    for _ in range(strands):
        a = rng.uniform(0, 2 * math.pi)
        p = Vector((rng.uniform(-0.3, 0.3) * size, rng.uniform(-0.3, 0.3) * size, 0.0))
        w = size * rng.uniform(0.02, 0.05)
        col = mix(COAST['wrack'], COAST['wrack_dry'] if rng.random() < 0.5 else COAST['wrack_olive'], rng.random())
        prev = None
        for s in range(6):
            d = Vector((math.cos(a), math.sin(a), 0))
            side = Vector((-d.y, d.x, 0)) * w * 0.5
            z = 0.0008 + 0.0015 * rng.random()
            l = mb.vert(p - side + Vector((0, 0, z)), col)
            r = mb.vert(p + side + Vector((0, 0, z)), col)
            if prev:
                mb.face(prev[0], prev[1], r, l)
            prev = (l, r)
            p = p + d * size * rng.uniform(0.08, 0.14)
            a += rng.uniform(-0.6, 0.6)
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
    # The green ground, from its own generator, so every piece above stays as it was.
    grng = random.Random(SEED + 3)
    for i, (n, radius, dead, tall) in enumerate(((44, 0.03, 0.2, 0.028), (30, 0.024, 0.12, 0.02), (48, 0.034, 0.3, 0.036))):
        objects.append(make_object(f'sward_{i}', sward(grng, n, radius, dead, tall), mat))
    objects.append(make_object('sward_3', sward(grng, 18, 0.032, 0.85, 0.03, thatch=True), mat))
    for i, (length, nodes) in enumerate(((0.1, 8), (0.08, 6), (0.12, 9))):
        objects.append(make_object(f'creeper_{i}', creeper(grng, length, nodes), mat))
    for i, (n, length) in enumerate(((6, 0.03), (8, 0.024))):
        objects.append(make_object(f'rosette_{i}', rosette(grng, n, length), mat))
    for i, (height, leaves) in enumerate(((0.055, 4), (0.04, 3))):
        objects.append(make_object(f'seedling_{i}', seedling(grng, height, leaves), mat))
    # The coast, from its own generator, so every piece above stays as it was.
    krng = random.Random(SEED + 4)
    for i in range(4):
        objects.append(make_object(f'clinker_{i}', clinker(krng), mat, smooth=False))
    for i, size in enumerate((0.1, 0.07, 0.13)):
        objects.append(make_object(f'crust_{i}', crust(krng, size), mat, smooth=False))
    for i, (width, count) in enumerate(((0.09, 7), (0.12, 9))):
        objects.append(make_object(f'ropes_{i}', ropes(krng, width, count), mat))
    for i, size in enumerate((0.03, 0.022)):
        objects.append(make_object(f'coral_{i}', coral(krng, size), mat))
    for i, size in enumerate((0.016, 0.011)):
        objects.append(make_object(f'shell_{i}', shell(krng, size), mat))
    for i, (size, strands) in enumerate(((0.1, 7), (0.07, 5))):
        objects.append(make_object(f'wrack_{i}', wrack(krng, size, strands), mat))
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
