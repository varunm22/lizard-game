"""Generate the lava tunnels' floor kit -> src/assets/tunnels-litter.glb.

Run headless with the `bpy` pip package (Blender as a Python module):

    python3 assets-src/tunnels_litter.py

What lies on the floors of real Galapagos lava tubes (iNaturalist photos from the Santa Cruz and
Isabela tubes, 2026-12): the floor is never a clean pour. Under the roof it is grey-brown silt with
angular basalt grit and chips spalled off the roof, heaped against the walls and spread thin down
the middle; fallen plates and blocks of every size; drips of glaze hanging from the roof. Where a
skylight or a collapse lets light in, ferns (maidenhair on wet rock, pinnate ferns on the floor),
moss cushions and pennywort grow, thick under the opening and thinning out into the dark. Out at a
sea mouth, the rock is worn into smooth black cobbles.

Conventions as props.py (Blender space, Z up, exported Y up, metres, coloured per vertex), each
object at the origin:

- grit_0..3: tiny angular grit (~1 m across, ~20 triangles), scaled down to 3-12 mm by the game.
- chip_0..4: angular fragments with fracture faces (~1 m across); chip_3/4 are thin plates spalled
  off the roof. Convex (the game's collider for the bigger ones is the hull). Flat base at
  z = -0.55 * squash.
- cobble_0..3: water-worn basalt cobbles (~1 m across), smooth; cobble_3 is green with algae low down.
- silt_0..2: a low patch of silt and fine grit, ~1 m across and 0.05 m high at most, its rim at 0, so
  it settles onto the floor without an edge.
- drip_0..3: lavacicles: a cluster of tapered drips hanging from z = 0 down (real size, 1-4 cm).
- fern_0..2: a pinnate fern (Thelypteris / Tectaria): fronds from a crown, arching out (real size,
  fronds 6-14 cm).
- maidenhair_0/1: maidenhair (Adiantum): wiry dark stems with small fan leaflets, 4-9 cm.
- moss_0..2: moss cushions (~1 m across), yellow-green tops, scaled down to a few cm.
- pennywort_0/1: Hydrocotyle: round scalloped leaves on stalks, 1-3 cm.
- tuft_0/1: a tuft of coastal grass, part dry.

Plants are single sheets (the game draws them double-sided).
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
from props import MeshBuilder, make_object, mix, tube
from litter import blade

OUT = os.path.join(os.path.dirname(__file__), '..', 'src', 'assets', 'tunnels-litter.glb')
SEED = 113

C = {
    'basalt': srgb('#4a4643'),
    'basalt_dark': srgb('#34312f'),
    'basalt_light': srgb('#6a6560'),
    'rust': srgb('#6e4a38'),
    'glaze': srgb('#2a2726'),
    'glaze_rust': srgb('#55372a'),
    'silt': srgb('#5c5146'),
    'silt_light': srgb('#6c6052'),
    'silt_red': srgb('#634a3c'),
    'cobble': srgb('#2e2c2b'),
    'cobble_light': srgb('#4a4744'),
    'algae': srgb('#3f5a2c'),
    'fern': srgb('#4c7a2e'),
    'fern_light': srgb('#6a9440'),
    'fern_dark': srgb('#33561f'),
    'rachis': srgb('#5a6a34'),
    'stipe': srgb('#2a2018'),
    'maiden': srgb('#5a8a38'),
    'maiden_light': srgb('#7fa84c'),
    'moss': srgb('#3f5a25'),
    'moss_light': srgb('#71863a'),
    'moss_dark': srgb('#26361c'),
    'penny': srgb('#3d6427'),
    'penny_light': srgb('#587f37'),
    'straw': srgb('#b9a271'),
    'straw_dark': srgb('#7d6c4a'),
    'grass': srgb('#6b8a3e'),
    'grass_dark': srgb('#46612c'),
}


def fragment(rng, points, squash, cuts, pal, stretch=(0.75, 1.15)):
    """An angular piece of basalt: jittered points on a lumpy ellipsoid with several flat fracture
    planes pressed through it, then the convex hull. Each face shaded alone so the fracture faces read
    as planes: dark fresh basalt, rusty weathered skin, the up faces lighter with dust."""
    seed = Vector((rng.random() * 40, rng.random() * 40, 0))
    sx, sy = rng.uniform(*stretch), rng.uniform(stretch[0] * 0.9, 1.0)
    planes = []
    for _ in range(cuts):
        a = rng.uniform(0, 2 * math.pi)
        n = Vector((math.cos(a), math.sin(a), rng.uniform(-0.4, 1.0))).normalized()
        planes.append((n, rng.uniform(0.35, 0.75)))
    bm = bmesh.new()
    for i in range(points):
        z = 1 - 2 * (i + 0.5) / points
        ring = math.sqrt(max(0.0, 1 - z * z))
        a = i * 2.39996 + rng.uniform(-0.3, 0.3)
        p = Vector((ring * math.cos(a), ring * math.sin(a), z))
        p *= 1 + 0.25 * noise.noise(p * 1.6 + seed)
        for nrm, d in planes:
            over = p.dot(nrm) - d
            if over > 0:
                p -= nrm * over
        bm.verts.new(Vector((p.x * sx, p.y * sy, max(p.z, -0.55) * squash)))
    bmesh.ops.convex_hull(bm, input=list(bm.verts))
    for v in [v for v in bm.verts if not v.link_faces]:
        bm.verts.remove(v)
    mb = MeshBuilder()
    for f in bm.faces:
        c = f.calc_center_median()
        n = noise.noise(c * 2.0 + seed) * 0.5 + 0.5
        col = mix(pal[0], pal[1], (n - 0.55) * 2.5)
        col = mix(col, pal[2], max(0.0, f.normal.z - 0.5) * 0.5 + rng.uniform(-0.08, 0.1))
        mb.face(*[mb.vert(v.co, col) for v in f.verts])
    bm.free()
    return mb


def cobble(rng, squash, algae=False):
    """A sea-worn cobble: a smooth flattened egg, faintly lumpy, black with a paler dry top; with
    `algae`, a green skin round its lower half where the swell keeps it wet."""
    mb = MeshBuilder()
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1.0)
    seed = Vector((rng.random() * 30, rng.random() * 30, 0))
    sx, sy = rng.uniform(0.85, 1.15), rng.uniform(0.7, 0.95)
    ids = {}
    for v in bm.verts:
        p = v.co.copy()
        d = 1 + 0.07 * noise.noise(p * 1.3 + seed)
        co = Vector((p.x * sx * d, p.y * sy * d, p.z * squash * d))
        t = p.z * 0.5 + 0.5
        col = mix(C['cobble'], C['cobble_light'], t * 0.8 + 0.25 * noise.noise(p * 3 + seed))
        if algae:
            col = mix(col, C['algae'], (1 - t) * 1.6 - 0.2 + 0.3 * noise.noise(p * 4 + seed))
        ids[v.index] = mb.vert(co, col)
    for f in bm.faces:
        mb.face(*[ids[v.index] for v in f.verts])
    bm.free()
    return mb


def silt(rng):
    """A patch of silt washed into a low spot: a lumpy disc a metre across (scaled down a long way),
    highest off-centre, its rim flush with z = 0 and its outline irregular; reddish-brown, paler
    where it dried, flecked dark where grit lies in it."""
    mb = MeshBuilder()
    seed = Vector((rng.random() * 30, rng.random() * 30, 0))
    rings, sides = 4, 14
    hump = Vector((rng.uniform(-0.2, 0.2), rng.uniform(-0.2, 0.2), 0))
    outline = [0.75 + 0.35 * (noise.noise(Vector((math.cos(2 * math.pi * k / sides), math.sin(2 * math.pi * k / sides), 0)) * 1.2 + seed) * 0.5 + 0.5) for k in range(sides)]
    centre_h = 0.035 + 0.015 * rng.random()
    centre = mb.vert(hump * 0.5 + Vector((0, 0, centre_h)), C['silt_light'])
    grid = []
    for r in range(1, rings + 1):
        t = r / rings
        row = []
        for k in range(sides):
            a = 2 * math.pi * (k + 0.3 * (r % 2)) / sides
            rr = t * 0.5 * outline[k]
            p = Vector((math.cos(a) * rr, math.sin(a) * rr, 0)) + hump * (1 - t)
            h = 0 if r == rings else centre_h * (1 - t * t) * (1 + 0.3 * noise.noise(p * 6 + seed))
            n = noise.noise(p * 5 + seed) * 0.5 + 0.5
            col = mix(C['silt'], C['silt_red'], n * 1.2 - 0.3)
            col = mix(col, C['silt_light'], (1 - t) * 0.5)
            if rng.random() < 0.18:
                col = mix(col, C['basalt_dark'], 0.6)
            row.append(mb.vert(p + Vector((0, 0, h)), col))
        grid.append(row)
    for k in range(sides):
        mb.face(centre, grid[0][k], grid[0][(k + 1) % sides])
    for r0, r1 in zip(grid, grid[1:]):
        for k in range(sides):
            k2 = (k + 1) % sides
            mb.face(r0[k], r1[k], r1[k2], r0[k2])
    mb.normals = {i: Vector((0.0, 0.0, 1.0)) for i in range(len(mb.verts))}
    return mb


def drips(rng, count, longest):
    """Lavacicles: drips of glaze that ran off the roof as the tube drained, hanging down from z = 0:
    each a tapering cone, a little crooked, ending in a small bulb, shiny black with rusty streaks."""
    mb = MeshBuilder()
    for i in range(count):
        a = rng.uniform(0, 2 * math.pi)
        r = rng.uniform(0, 0.012) if i else 0.0
        base = Vector((math.cos(a) * r, math.sin(a) * r, 0.002))
        length = longest * rng.uniform(0.35, 1.0) * (1.0 if i == 0 else 0.8)
        r0 = length * rng.uniform(0.18, 0.26)
        lean = Vector((rng.uniform(-0.15, 0.15), rng.uniform(-0.15, 0.15), 0))
        pts = [base + (lean * t * t - Vector((0, 0, 1)) * t) * length for t in (0.0, 0.3, 0.6, 0.85, 1.0)]
        rust = rng.random() < 0.4

        def rad(s, r0=r0):
            # Tapering, with a bulb a little before the tip.
            return r0 * ((1 - s) ** 1.3 * 0.9 + 0.12) * (1 + 0.5 * math.exp(-((s - 0.86) / 0.07) ** 2))

        def col(co, s, rust=rust):
            return mix(C['glaze'], C['glaze_rust'] if rust else C['basalt'], 0.25 + 0.4 * s)
        tube(mb, pts, rad, col, sides=5, cap=True)
    return mb


def frond(mb, rng, base, yaw, length, rise, droop, pinnae, width, cols):
    """One pinnate frond from `base`: a dark stipe rising, then the leafy rachis arching out along
    `yaw` and drooping toward its tip; pairs of lance pinnae along it, longest a third of the way out,
    angled forward, each a folded blade of two triangles."""
    leaf, light, dark = cols
    d = Vector((math.cos(yaw), math.sin(yaw), 0.0))
    s = Vector((-d.y, d.x, 0.0))
    up = Vector((0, 0, 1))
    steps = pinnae + 2

    def at(t):
        return base + d * (length * t) + up * (length * (rise * t - droop * t * t))
    # The rachis as a thin strip, dark at the stipe.
    for k in range(steps):
        t0, t1 = k / steps, (k + 1) / steps
        w0, w1 = 0.0012 * (1 - t0 * 0.7), 0.0012 * (1 - t1 * 0.7)
        c0 = mix(C['stipe'], C['rachis'], t0 * 3)
        c1 = mix(C['stipe'], C['rachis'], t1 * 3)
        mb.face(mb.vert(at(t0) - s * w0, c0), mb.vert(at(t0) + s * w0, c0), mb.vert(at(t1) + s * w1, c1), mb.vert(at(t1) - s * w1, c1))
    twist = rng.uniform(-0.3, 0.3)
    for k in range(pinnae):
        t = 0.2 + 0.78 * k / pinnae
        p = at(t)
        tangent = (at(min(1.0, t + 0.02)) - at(max(0.0, t - 0.02))).normalized()
        side = tangent.cross(up).normalized()
        L = width * math.sin(math.pi * min(1.0, (t - 0.12) / 0.95)) ** 0.7 * rng.uniform(0.85, 1.1)
        if L < 0.002:
            continue
        for sg in (-1, 1):
            # Angled forward toward the tip and a little up; a touch of twist along the frond.
            out = (side * sg * 0.85 + tangent * 0.5 + up * (0.12 + twist * sg)).normalized()
            w = L * 0.22
            c = mix(leaf, light, rng.random() * 0.6 + 0.2 * t)
            mid = p + out * (L * 0.45) + up * (w * 0.25)
            tip = p + out * L
            a = mb.vert(p - tangent * w * 0.3, mix(c, dark, 0.4))
            b = mb.vert(p + tangent * w * 0.5, mix(c, dark, 0.4))
            m1 = mb.vert(mid - tangent * w * 0.5, c)
            m2 = mb.vert(mid + tangent * w * 0.6, c)
            e = mb.vert(tip, mix(c, light, 0.3))
            mb.face(a, b, m2, m1)
            mb.face(m1, m2, e)
    # The tip: a last little lobe.
    mb.face(mb.vert(at(1.0) - s * width * 0.08, leaf), mb.vert(at(1.0) + s * width * 0.08, leaf), mb.vert(at(1.0) + d * width * 0.25, light))


def fern(rng, fronds, length):
    """A pinnate fern: fronds from a crown, older ones splayed low and drooping, the youngest more
    upright; a dead brown frond lying among them now and then."""
    mb = MeshBuilder()
    turn = rng.uniform(0, 2 * math.pi)
    for k in range(fronds):
        yaw = turn + k * 2.4 + rng.uniform(-0.3, 0.3)
        young = k >= fronds - 2
        L = length * rng.uniform(0.7, 1.0) * (0.75 if young else 1.0)
        rise = rng.uniform(0.9, 1.3) if young else rng.uniform(0.5, 0.85)
        droop = rise * rng.uniform(0.55, 0.85)
        cols = (C['fern'], C['fern_light'], C['fern_dark'])
        if not young and rng.random() < 0.07:
            cols = (C['straw_dark'], mix(C['straw'], C['straw_dark'], 0.5), C['stipe'])
            rise, droop = 0.15, 0.2
        frond(mb, rng, Vector((0, 0, 0.002)), yaw, L, rise, droop, rng.randint(7, 10), L * rng.uniform(0.22, 0.3), cols)
    return mb


def maidenhair(rng, stems, height):
    """Maidenhair (Adiantum): wiry black stems arching up and over, each with a few side stalks
    carrying small fan-shaped leaflets, bright soft green, held flat."""
    mb = MeshBuilder()
    for k in range(stems):
        yaw = rng.uniform(0, 2 * math.pi)
        d = Vector((math.cos(yaw), math.sin(yaw), 0))
        h = height * rng.uniform(0.6, 1.0)
        pts = [Vector((0, 0, 0)) + d * h * 0.5 * t * t + Vector((0, 0, h * (t - 0.35 * t * t))) for t in (0, 0.25, 0.5, 0.75, 1.0)]
        tube(mb, pts, lambda s: 0.0005, lambda co, s: C['stipe'], sides=3, cap=False)
        for j in range(rng.randint(4, 7)):
            t = rng.uniform(0.45, 1.0)
            i = min(3, int(t * 4))
            p = pts[i].lerp(pts[i + 1], t * 4 - i)
            a = yaw + rng.uniform(-1.6, 1.6)
            fan = rng.uniform(0.006, 0.011)
            c = mix(C['maiden'], C['maiden_light'], rng.random())
            centre = mb.vert(p, mix(c, C['fern_dark'], 0.3))
            ring = []
            for m in range(5):
                ang = a - 1.0 + 2.0 * m / 4
                r = fan * (1.0 if m in (1, 2, 3) else 0.75)
                ring.append(mb.vert(p + Vector((math.cos(ang) * r, math.sin(ang) * r, -0.002 + 0.001 * (m % 2))), c))
            for m in range(4):
                mb.face(centre, ring[m], ring[m + 1])
    return mb


def moss(rng, tall):
    """A moss cushion: a squashed lumpy dome with shared vertices so it shades soft, dark at its foot
    and yellow-green on its tufted top, its rim tucked under."""
    mb = MeshBuilder()
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1.0)
    seed = Vector((rng.random() * 30, rng.random() * 30, 0))
    ids = {}
    for v in bm.verts:
        p = v.co.copy()
        d = 1 + 0.25 * noise.noise(p * 2.2 + seed) + 0.15 * noise.noise(p * 6.0 + seed)
        z = max(p.z, -0.2)
        co = Vector((p.x * 0.5 * d, p.y * 0.5 * d, (z + 0.2) * tall * d))
        t = max(0.0, min(1.0, co.z / (tall * 1.2)))
        col = mix(C['moss_dark'], C['moss'], t * 1.5)
        col = mix(col, C['moss_light'], max(0.0, t - 0.4) * 1.4 + 0.3 * noise.noise(p * 7 + seed))
        ids[v.index] = mb.vert(co, col)
    for f in bm.faces:
        mb.face(*[ids[v.index] for v in f.verts])
    bm.free()
    return mb


def pennywort(rng, leaves, height):
    """Pennywort (Hydrocotyle): round leaves with a scalloped edge, each held flat on its own stalk
    from a creeping runner, at a few heights."""
    mb = MeshBuilder()
    for k in range(leaves):
        a = rng.uniform(0, 2 * math.pi)
        r = rng.uniform(0, 0.018)
        foot = Vector((math.cos(a) * r, math.sin(a) * r, 0))
        top = foot + Vector((rng.uniform(-0.003, 0.003), rng.uniform(-0.003, 0.003), height * rng.uniform(0.4, 1.0)))
        tube(mb, [foot, top], lambda s: 0.0005, lambda co, s: C['rachis'], sides=3, cap=False)
        size = rng.uniform(0.004, 0.0075)
        c = mix(C['penny'], C['penny_light'], rng.random())
        tilt = Vector((rng.uniform(-0.25, 0.25), rng.uniform(-0.25, 0.25), 0))
        centre = mb.vert(top + Vector((0, 0, 0.0008)), mix(c, C['penny_light'], 0.3))
        ring = []
        for m in range(9):
            ang = 2 * math.pi * m / 9
            rr = size * (1.0 if m % 2 else 0.86)
            off = Vector((math.cos(ang) * rr, math.sin(ang) * rr, 0))
            ring.append(mb.vert(top + off + Vector((0, 0, off.dot(tilt) * 1.5 - 0.0008)), c))
        for m in range(9):
            mb.face(centre, ring[m], ring[(m + 1) % 9])
    return mb


def tuft(rng, n, tall, dry):
    """A tuft of coastal grass in a crack: thin blades from a tight base, arching out, many dry."""
    mb = MeshBuilder()
    for _ in range(n):
        r = 0.006 * rng.random()
        a = rng.uniform(0, 2 * math.pi)
        root = Vector((math.cos(a) * r, math.sin(a) * r, 0.0))
        dead = rng.random() < dry
        length = tall * rng.uniform(0.35, 1.0)
        base = C['straw_dark'] if dead else C['grass_dark']
        tip = C['straw'] if dead else mix(C['grass'], C['straw'], rng.random() * 0.4)
        blade(mb, rng, root, length, rng.uniform(0.0022, 0.0034), a + rng.uniform(-0.6, 0.6), rng.uniform(0.2, 0.8), base, tip)
    mb.normals = {i: Vector((0.0, 0.0, 1.0)) for i in range(len(mb.verts))}
    return mb


def grit(rng, pal):
    """A grain of grit: a lumpy fragment of a dozen points, ~20 triangles."""
    return fragment(rng, 12, rng.uniform(0.45, 0.8), 2, pal)


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    rng = random.Random(SEED)
    mat = bpy.data.materials.new('TubeFloor')
    objects = []
    dark = (C['basalt_dark'], C['rust'], C['basalt_light'])
    grey = (C['basalt'], C['basalt_dark'], C['basalt_light'])
    red = (C['basalt'], C['rust'], C['basalt_light'])
    for i, pal in enumerate((dark, grey, red, grey)):
        objects.append(make_object(f'grit_{i}', grit(rng, pal), mat, smooth=False))
    for i, (pts, squash, cuts, pal) in enumerate(((40, 0.6, 5, grey), (40, 0.8, 4, dark), (36, 0.5, 6, red), (30, 0.22, 4, grey), (30, 0.28, 5, dark))):
        objects.append(make_object(f'chip_{i}', fragment(rng, pts, squash, cuts, pal, stretch=(0.85, 1.35) if squash < 0.3 else (0.75, 1.15)), mat, smooth=False, extras={'squash': squash}))
    for i, (squash, algae) in enumerate(((0.55, False), (0.7, False), (0.45, False), (0.6, True))):
        objects.append(make_object(f'cobble_{i}', cobble(rng, squash, algae), mat, extras={'squash': squash}))
    for i in range(3):
        objects.append(make_object(f'silt_{i}', silt(rng), mat))
    for i, (count, longest) in enumerate(((3, 0.03), (5, 0.022), (2, 0.04), (4, 0.016))):
        objects.append(make_object(f'drip_{i}', drips(rng, count, longest), mat))
    for i, (fronds, length) in enumerate(((7, 0.12), (5, 0.08), (9, 0.14))):
        objects.append(make_object(f'fern_{i}', fern(rng, fronds, length), mat))
    for i, (stems, height) in enumerate(((5, 0.07), (3, 0.05))):
        objects.append(make_object(f'maidenhair_{i}', maidenhair(rng, stems, height), mat))
    for i, tall in enumerate((0.2, 0.14, 0.28)):
        objects.append(make_object(f'moss_{i}', moss(rng, tall), mat))
    for i, (leaves, height) in enumerate(((7, 0.02), (11, 0.03))):
        objects.append(make_object(f'pennywort_{i}', pennywort(rng, leaves, height), mat))
    for i, (n, tall, dry) in enumerate(((22, 0.05, 0.5), (14, 0.035, 0.7))):
        objects.append(make_object(f'tuft_{i}', tuft(rng, n, tall, dry), mat))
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
