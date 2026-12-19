"""Generate a Galapagos barn owl (Tyto alba punctatissima) -> src/assets/owl.glb.

Run headless with the `bpy` pip package (Blender as a Python module):

    python3 assets-src/owl.py [out.glb]

Real size: about 0.33 m long, standing about 0.27 m tall perched, a wingspan of about 0.8 m. The
Galapagos race is small and dark for a barn owl: grey-brown above washed with golden buff, finely
spotted white and dark ("punctatissima", the most spotted), buff to cinnamon below with dark spots,
and the white heart-shaped facial disc with a rusty-brown rim, dark eyes and a pale hooked bill. It
has long legs feathered whitish down to grey toes. On Galapagos barn owls roost in lava tubes and
hunt from perches by sound, dropping onto prey with the talons swung forward: the game does that
(src/tunnels/owl.ts).

Painted in vertex colours on one material (the shared helpers in rigged.py): fine paired spots
over golden-grey upperparts, cinnamon-buff spotted underparts, barred flight and tail feathers, the
heart-shaped white disc with its rusty rim and the dark smudge in front of each eye.

Conventions (Blender space, Z up, exported Y up): the owl faces -Y (+Z in glTF), +X is its left,
perched with its toes on z = 0. There are no clips: the game poses every bone itself, so they are all
unparented and the game places each directly:

- `body`: the body, rigid. `head`: the head, disc, eyes and bill. `tail`: the tail.
- `fold_L/R`: the folded wing lying along each flank (perched).
- `wing_L/R` (joint at the shoulder) and `hand_L/R` (joint at the wrist): the spread wing, modelled
  held out level. Perched, the game shrinks the spread wings to nothing at the shoulder and shows the
  folded ones; flying, the other way round.
- `leg_L/R`: each leg and foot, from the hip.

Extras on the armature, in glTF space (Y up, +Z forward): `joints` (each bone's joint, by name),
`talons` (between the feet), `height` (the top of the head, perched).
"""

import math
import os
import sys

import bpy  # noqa: I001 (bpy has to load before mathutils)
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import srgb  # noqa: E402
from rigged import Builder, curve_loft, export, flat_materials, free_rig, gltf_point, noise3, skin  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = sys.argv[-1] if sys.argv[-1].endswith('.glb') else os.path.join(HERE, '..', 'src', 'assets', 'owl.glb')

C = {
    'grey': srgb('#7d7365'),
    'gold': srgb('#b48c52'),
    'buff': srgb('#c9a57c'),
    'cinnamon': srgb('#b08560'),
    'under': srgb('#ead9bb'),
    'white': srgb('#f2ece0'),
    'dark': srgb('#33281e'),
    'bar': srgb('#5c4733'),
    'face': srgb('#efe6d6'),
    'rim': srgb('#8e5532'),
    'smudge': srgb('#6e4a35'),
    'eye': srgb('#0c0908'),
    'bill': srgb('#e4cfba'),
    'leg': srgb('#e6d6b8'),
    'toe': srgb('#7a736b'),
    'claw': srgb('#211c18'),
}

SIDES = {'_L': 1, '_R': -1}

# ---------------------------------------------------------------------------------------------
# Shape (Blender space, metres). The joints are where the game expects them.
# ---------------------------------------------------------------------------------------------
BODY_A = Vector((0, 0.035, 0.055))
BODY_B = Vector((0, -0.004, 0.205))
# The body, vent to neck, leaning a little forward: (y, z, half width, back radius, breast radius).
BODY = [
    (0.042, 0.040, 0.010, 0.008, 0.008),
    (0.036, 0.056, 0.030, 0.024, 0.028),
    (0.026, 0.088, 0.046, 0.035, 0.045),
    (0.015, 0.124, 0.053, 0.040, 0.051),
    (0.006, 0.160, 0.050, 0.038, 0.047),
    (0.000, 0.188, 0.045, 0.034, 0.041),
    (-0.002, 0.210, 0.038, 0.031, 0.034),
    (-0.003, 0.226, 0.022, 0.020, 0.020),
]
HEAD_C = Vector((0, -0.006, 0.236))
HEAD_R = (0.044, 0.038, 0.041)
NECK = Vector((0, -0.002, 0.205))
DISC_C = Vector((0, HEAD_C.y - HEAD_R[1] + 0.004, 0.236))
DISC_W, DISC_H = 0.047, 0.053
EYE_Z = 0.243
SHOULDER = Vector((0.04, 0.002, 0.19))
WRIST = Vector((0.165, -0.004, 0.192))
TIP = Vector((0.385, 0.035, 0.19))
HIP = Vector((0.022, 0.004, 0.07))
ANKLE = Vector((0.025, -0.006, 0.012))
TAIL = Vector((0, 0.045, 0.082))

noise = noise3(31)
fine = noise3(47)


def smooth(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    t = max(0.0, min(1.0, t))
    return tuple(x + (y - x) * t for x, y in zip(a, b))


def shade(col, p, amount=0.06):
    k = 1 + amount * noise(p, 0.012) + 0.5 * amount * fine(p, 0.003)
    return tuple(x * k for x in col)


def hash2(i, j, k=0):
    h = math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453
    return h - math.floor(h)


def spots(a, b, size, radius):
    """Scattered round spots over a 2D pattern space (a, b): 1 inside one, 0 between. Also gives
    which spot it is (a random number) so each can be dark or pale."""
    ia, ib = math.floor(a / size), math.floor(b / size)
    best, which = 9.0, 0.0
    for da in (-1, 0, 1):
        for db in (-1, 0, 1):
            ca, cb = ia + da, ib + db
            ox, oy = hash2(ca, cb), hash2(ca, cb, 1)
            d = math.hypot(a / size - (ca + ox), b / size - (cb + oy))
            if d < best:
                best, which = d, hash2(ca, cb, 2)
    return smooth(radius, radius * 0.6, best), which


def upper(p, a, b):
    """Golden-grey upperparts, each feather tipped with a white spot over a dark one (the
    punctatissima race's fine, dense spotting)."""
    col = mix(C['grey'], C['gold'], 0.45 + 0.35 * noise(p, 0.02))
    s, which = spots(a, b, 0.0062, 0.2)
    sd, _ = spots(a, b + 0.0016, 0.0062, 0.24)
    col = mix(col, C['dark'], 0.75 * sd * (1 - s))
    col = mix(col, C['white'], 0.9 * s if which > 0.25 else 0)
    return shade(col, p)


def lower(p, a, b, pale):
    """Cinnamon-buff underparts paling toward the belly, with small dark spots."""
    col = mix(C['cinnamon'], C['buff'], 0.4 + 0.3 * noise(p, 0.015))
    col = mix(col, C['under'], pale)
    s, which = spots(a, b, 0.0085, 0.18)
    col = mix(col, C['dark'], 0.8 * s * (which > 0.35))
    return shade(col, p)


# ---------------------------------------------------------------------------------------------
# Body, head.
# ---------------------------------------------------------------------------------------------
def body_colour(t, ang, p):
    back = math.cos(ang)  # 1 on the back, -1 on the breast
    u = p.x * 1.0
    v = p.z
    lo = lower(p, u, v, 0.25 + smooth(0.13, 0.05, p.z) * 0.55)
    up = upper(p, u, v)
    return mix(lo, up, smooth(-0.25, 0.35, back))


def fluff(t, ang, p):
    c = Vector((0, p.y, p.z))
    d = 0.0016 * noise(p, 0.007) + 0.0008 * fine(p, 0.0025)
    return p + Vector((p.x, (p.y - BODY_A.lerp(BODY_B, 0.5).y) * 0.4, 0)).normalized() * d if (p - c).length > 0 else p


def build_body(mb):
    curve_loft(mb, BODY, 60, 30, lambda t, p: {'body': 1.0}, body_colour, 'Body', shape=fluff)


def heart(t):
    """The heart outline at angle t (0 at the forehead notch, pi at the chin point), unit size."""
    x = math.sin(t) ** 3
    y = (13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t)) / 16
    return x, y


def head_colour(p):
    rel = p - HEAD_C
    front = -rel.y / HEAD_R[1]
    col = upper(p, p.x * 1.2, p.z * 1.2)
    # The crown darker and greyer, the white face (hidden under the disc) round the front.
    col = mix(col, C['face'], smooth(0.3, 0.6, front))
    return col


def build_head(mb):
    h = {'head': 1.0}
    mb.paint = head_colour
    mb.ellipsoid(HEAD_C, HEAD_R, h, 'Body', rings=12, sides=20, wobble=lambda q: 0.025 * noise(q, 0.006))
    mb.paint = None
    # The facial disc: a shallow dish, its rim standing forward as a ruff of rusty-tipped feathers.
    start = mb.mark()
    n = 32
    layers = []
    for s in (1.0, 0.92, 0.8, 0.55, 0.25):
        layer = []
        for k in range(n):
            t = 2 * math.pi * k / n
            x, y = heart(t)
            px, pz = x * DISC_W * s, (y - 0.15) * DISC_H * s
            u = min(0.97, (px / (HEAD_R[0] * 1.05)) ** 2 + (pz / (HEAD_R[2] * 1.05)) ** 2)
            front = HEAD_C.y - HEAD_R[1] * math.sqrt(1 - u)
            depth = -0.006 * s ** 4 + 0.004 * (1 - s)
            p = Vector((px * (1 + 0.03 * fine(Vector((px, 0, pz)), 0.002)), front + depth, DISC_C.z + pz))
            if s == 1.0:
                col = C['rim']
            elif s > 0.85:
                col = mix(C['rim'], C['face'], 0.55)
            else:
                # Inside the disc: white, the dark smudge in front of each eye toward the bill.
                eye = min(math.hypot(px - 0.0135, pz - (EYE_Z - DISC_C.z) + 0.002), math.hypot(px + 0.0135, pz - (EYE_Z - DISC_C.z) + 0.002))
                col = mix(C['face'], C['smudge'], 0.85 * smooth(0.013, 0.006, eye))
            layer.append(mb.vert(p, h, col))
        layers.append(layer)
    back = [mb.vert(mb.verts[layers[0][k]] * 0.8 + HEAD_C * 0.2, h, C['rim']) for k in range(n)]
    centre = mb.vert(Vector((0, HEAD_C.y - HEAD_R[1] + 0.006, DISC_C.z - 0.15 * DISC_H * 0.1)), h, C['face'])
    for a, b in zip(layers, layers[1:]):
        for k in range(n):
            k2 = (k + 1) % n
            mb.face([a[k], b[k], b[k2], a[k2]], 'Body')
    for k in range(n):
        k2 = (k + 1) % n
        mb.face([layers[-1][k], centre, layers[-1][k2]], 'Body')
        mb.face([layers[0][k2], back[k2], back[k], layers[0][k]], 'Body')
    bc = mb.vert(HEAD_C, h, C['rim'])
    for k in range(n):
        mb.face([back[k], back[(k + 1) % n], bc], 'Body')
    mb.outward(start)
    # Eyes: black, set in the disc.
    for s in (1, -1):
        e = Vector((0.0145 * s, HEAD_C.y - HEAD_R[1] * 0.93, EYE_Z))
        mb.paint = lambda p: C['eye']
        mb.ellipsoid(e, (0.0058, 0.0036, 0.0060), h, 'Body', rings=5, sides=10)
    # The bill: pale, hooked, half hidden in the feathers between the eyes.
    mb.paint = lambda p: C['bill']
    path = [Vector((0, DISC_C.y + 0.004, 0.239)), Vector((0, DISC_C.y - 0.004, 0.232)), Vector((0, DISC_C.y - 0.009, 0.224)), Vector((0, DISC_C.y - 0.007, 0.216))]
    mb.paddle(path, [0.0045, 0.0034, 0.0022, 0.0005], [0.004, 0.0034, 0.0022, 0.0005], lambda t: h, 'Body', Vector((1, 0, 0)), sides=8)
    mb.paint = None


# ---------------------------------------------------------------------------------------------
# Wings, tail.
# ---------------------------------------------------------------------------------------------
def flight_colour(u, v, top, feathers, p):
    """A wing or tail surface: coverts spotted like the back near the root, the flight feathers
    golden buff crossed by dark bars, greyer at the tips; pale below with faint bars at the tips."""
    if not top:
        col = mix(C['white'], C['under'], 0.3 + 0.3 * noise(p, 0.02))
        bar = 0.5 + 0.5 * math.cos(u * feathers * 2 * math.pi)
        return mix(col, C['grey'], 0.35 * smooth(0.6, 0.95, u) * smooth(0.6, 0.9, bar))
    cov = upper(p, p.x * 1.0 + p.y * 0.3, p.z + p.y * 0.8)
    fl = mix(C['gold'], C['buff'], 0.3 + 0.3 * noise(p, 0.015))
    bar = 0.5 + 0.5 * math.cos(u * feathers * 2 * math.pi + 0.6 * noise(p, 0.01))
    fl = mix(fl, C['bar'], 0.7 * smooth(0.65, 0.9, bar))
    fl = mix(fl, C['grey'], 0.5 * smooth(0.75, 1.0, u))
    return mix(cov, fl, smooth(0.3, 0.5, (v + 1) / 2 * 0.6 + u * 0.6))


def build_folded_wings(mb):
    for suffix, s in SIDES.items():
        w = {f'fold{suffix}': 1.0}
        origin = Vector((0.046 * s, -0.004, 0.198))
        tip = Vector((0.010 * s, 0.080, 0.030))
        along = tip - origin
        normal = Vector((s, 0.45, 0.12)).normalized()
        across = normal.cross(along).normalized()
        if across.y < 0:
            across = -across  # +v toward the back edge

        def wcol(u, v, top, s=s, origin=origin, along=along, across=across):
            p = origin + along * u + across * v * 0.03
            if not top:
                return C['grey']
            cov = upper(p, u * 0.17, v * 0.03)
            fl = mix(C['gold'], C['buff'], 0.3 + 0.3 * noise(p, 0.015))
            bar = 0.5 + 0.5 * math.cos(u * 9 * 2 * math.pi + 0.6 * noise(p, 0.01))
            fl = mix(fl, C['bar'], 0.7 * smooth(0.65, 0.9, bar))
            fl = mix(fl, C['grey'], 0.45 * smooth(0.8, 1.0, u))
            return mix(cov, fl, smooth(0.42, 0.62, u + 0.15 * v))
        mb.slab(origin, along, across, normal, lambda v: along.length * (1.0 - 0.1 * ((v + 1) / 2) ** 2),
                lambda u: 0.072 * math.sin(math.pi * (0.18 + 0.82 * u)) ** 0.6 + 0.012 * (1 - u),
                lambda u, v: 0.009 * (1 - u) ** 1.5 + 0.0015, lambda u: w, 'Body', nu=12, nv=8,
                bow=lambda u, v: 0.009 * (1 - v * v) * (1 - u * u), colour=wcol)


def build_spread_wings(mb):
    """Each wing held out level: arm on `wing`, hand on `hand`, a broad rounded wing (an owl's,
    for slow, silent flight), golden buff above with barred flight feathers, white below."""
    for suffix, s in SIDES.items():
        sh = Vector((SHOULDER.x * s, SHOULDER.y, SHOULDER.z))
        tip = Vector((TIP.x * s, TIP.y, TIP.z))
        along = Vector((tip.x - sh.x, 0.0, 0.0))
        L = along.length + 0.01
        across = Vector((0, 1, 0))
        normal = Vector((0, 0, 1))
        origin = sh + Vector((0, 0.038, 0))

        def weights(u, suffix=suffix):
            arm = max(0.0, min(1.0, (0.42 - u) / 0.12))
            if arm >= 1:
                return {f'wing{suffix}': 1.0}
            if arm <= 0:
                return {f'hand{suffix}': 1.0}
            return {f'wing{suffix}': arm, f'hand{suffix}': 1 - arm}

        def wlen(v):
            e = (v + 1) / 2  # 0 leading edge, 1 trailing edge
            return L * (1.0 - 0.18 * e ** 1.6)

        def wwidth(u):
            return 0.15 * (1 - u ** 2.2) ** 0.6 * (0.9 + 0.1 * math.sin(math.pi * min(1.0, u / 0.7))) + 0.012

        def wcol(u, v, top, s=s, origin=origin):
            p = origin + Vector((s * u * L, v * 0.07, 0))
            return flight_colour(u, v, top, 11, p)

        def bow(u, v):
            # Arched a little (cambered), the leading edge thick, the trailing edge soft and thin.
            return 0.006 * (1 - v * v) * (1 - u) + 0.003 * (1 - u) * (-v)

        mb.slab(origin, Vector((s, 0, 0)), across, normal, wlen, wwidth,
                lambda u, v: (0.011 * (1 - u) + 0.002) * (1 - 0.7 * smooth(-0.2, 1.0, v)), weights, 'Body', nu=28, nv=14,
                bow=bow, colour=lambda u, v, top, wcol=wcol: wcol(u, v, top))


def build_tail(mb):
    w = {'tail': 1.0}
    along = Vector((0, 0.036, -0.05))
    normal = Vector((0, -0.6, 0.8)).normalized() * -1
    normal = -normal if normal.y < 0 else normal
    across = Vector((1, 0, 0))

    def tcol(u, v, top):
        p = TAIL + along * u + Vector((v * 0.02, 0, 0))
        if not top:
            return C['under']
        col = mix(C['gold'], C['buff'], 0.3 + 0.3 * noise(p, 0.01))
        bar = 0.5 + 0.5 * math.cos(u * 4 * 2 * math.pi)
        return shade(mix(col, C['bar'], 0.75 * smooth(0.65, 0.9, bar)), p)
    mb.slab(TAIL, along, across, normal, lambda v: along.length * 1.15 * (1 - 0.08 * v * v), lambda u: 0.036 + 0.018 * u,
            lambda u, v: 0.005 * (1 - u) + 0.0012, lambda u: w, 'Body', nu=6, nv=6, colour=tcol)


# ---------------------------------------------------------------------------------------------
# Legs.
# ---------------------------------------------------------------------------------------------
def limb(mb, pts, radii, weights, colour, normal=Vector((1, 0, 0)), sides=8):
    pts = [Vector(p) for p in pts]
    axis = (pts[-1] - pts[0]).normalized()
    n = normal if abs(axis.dot(normal)) < 0.9 else Vector((0, 1, 0))
    mb.paint = colour
    mb.paddle(pts, radii, radii, lambda t: weights, 'Body', n, sides=sides)
    mb.paint = None


def build_legs(mb):
    for suffix, s in SIDES.items():
        w = {f'leg{suffix}': 1.0}
        hip = Vector((HIP.x * s, HIP.y, HIP.z))
        ankle = Vector((ANKLE.x * s, ANKLE.y, ANKLE.z))
        # Long legs, feathered whitish down toward the toes, the "knickers" fuller at the top.
        limb(mb, [hip, hip.lerp(ankle, 0.35), hip.lerp(ankle, 0.75), ankle], [0.0135, 0.0105, 0.0068, 0.0056], w,
             lambda p: shade(mix(C['under'], C['buff'], 0.4 * smooth(0.04, 0.07, p.z)), p, 0.05), sides=10)
        # Toes: two forward, one out to the side (an owl's reversible outer toe), one back.
        for ang, ln in ((-0.25, 0.028), (0.25, 0.026), (1.4 * s, 0.022), (math.pi, 0.018)):
            d = Vector((math.sin(ang), -math.cos(ang), 0))
            base = ankle + Vector((0, 0, -0.006))
            tip = base + d * ln + Vector((0, 0, -0.004))
            limb(mb, [base, base.lerp(tip, 0.5), tip], [0.0032, 0.0028, 0.0021], w,
                 lambda p: shade(C['toe'], p, 0.08), normal=Vector((0, 0, 1)), sides=6)
            claw = tip + d * 0.008 + Vector((0, 0, -0.003))
            limb(mb, [tip - d * 0.002, tip + d * 0.004, claw], [0.0018, 0.0013, 0.0003], w, lambda p: C['claw'],
                 normal=Vector((0, 0, 1)), sides=5)


def joints():
    out = {'body': (BODY_A + BODY_B) / 2, 'head': NECK, 'tail': TAIL}
    for suffix, s in SIDES.items():
        out[f'fold{suffix}'] = Vector((0.044 * s, -0.004, 0.198))
        out[f'wing{suffix}'] = Vector((SHOULDER.x * s, SHOULDER.y, SHOULDER.z))
        out[f'hand{suffix}'] = Vector((WRIST.x * s, WRIST.y, WRIST.z))
        out[f'leg{suffix}'] = Vector((HIP.x * s, HIP.y, HIP.z))
    return out


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mats = flat_materials({'Body': (1.0, 1.0, 1.0)}, 0.8)
    mats['Body'].name = 'OwlBody'
    rig = free_rig('Owl', {k: (v, v + Vector((0, 0, 0.01))) for k, v in joints().items()})
    mb = Builder()
    build_body(mb)
    build_head(mb)
    build_folded_wings(mb)
    build_spread_wings(mb)
    build_tail(mb)
    build_legs(mb)
    skin('Owl', rig, mb, mats)
    rig['joints'] = {k: gltf_point(v) for k, v in joints().items()}
    rig['talons'] = gltf_point(Vector((0, -0.02, 0.0)))
    rig['height'] = round(HEAD_C.z + HEAD_R[2], 4)
    export(os.path.abspath(OUT))
    print('wrote', os.path.abspath(OUT), os.path.getsize(OUT), 'bytes')


if __name__ == '__main__':
    main()
