"""Generate a lava heron (Butorides sundevalli), the Galapagos' own small heron -> src/assets/heron.glb.

Run headless with the `bpy` pip package (Blender as a Python module):

    python3 assets-src/heron.py [out.glb]

Real size, like the iguana it hunts (the juvenile lizard is ~0.19 m): about 0.36 m from bill tip to
tail tip with the neck drawn in, standing about 0.25 m tall hunched and 0.3 m with the neck up.
Checked against field descriptions and photos of Galapagos birds (iNaturalist, Macaulay Library):
- A stocky, hunched little heron: a deep, rounded breast, the thick neck usually drawn in, short
  legs, a short tail hidden under the folded wing tips.
- Slate grey all over, the back with a silvery sheen from long, narrow scapular plumes lying over
  the folded wings; the wing coverts faintly edged paler; the primaries darker.
- A blackish cap down to the eye, lengthening into a short, shaggy crest of loose feathers over the
  nape; a paler, faintly streaked grey throat stripe down the front of the neck.
- A long, straight dagger bill, black above, the lower mandible paler and yellowish at the base;
  bare yellow-green lores; a yellow eye; yellow-orange legs (bright orange when breeding) with
  scaled shanks and long thin toes.
Lava herons stand hunched and still at the water's edge or on mangrove roots, walk slowly crouched
with the neck stretched, then stab with a lightning lunge of the neck: the game does all of that
(src/lagoon/herons.ts).

Painted in vertex colours (one material), shapes lofted with the shared helpers in rigged.py.

Conventions (Blender space, Z up, exported Y up): the heron faces -Y (+Z in glTF), +X is its left,
standing with its toes on z = 0, the middle of its body over the origin. There are no clips: the
game poses every bone itself, so they are all unparented and the game places each directly:

- `body`: the body, tail and folded wings, rigid.
- `neck_0`..`neck_4`: joints along the neck from the shoulders to the back of the head; each neck
  vertex is shared by the two joints either side of it.
- `head`: head, crest, eyes and bill, rigid.
- `tibia_L/R` (joint at the hip, inside the body), `tarsus_L/R` (joint at the backward-bending
  ankle), `foot_L/R` (joint where the toes spread).

Extras on the armature, in glTF space (Y up, +Z forward): `joints` (each bone's joint, by name),
`bill_tip` (the tip of the bill), `eye` (the left eye), `neck_length` (along the neck's joints),
`bill_length` (head joint to bill tip), `body_height` (the body's centre above the ground at rest).
"""

import math
import os
import random
import sys

import bpy  # noqa: I001 (bpy has to load before mathutils)
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import lerp, srgb  # noqa: E402
from rigged import Builder, curve_loft, flat_materials, noise3, skin  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = sys.argv[-1] if sys.argv[-1].endswith('.glb') else os.path.join(HERE, '..', 'src', 'assets', 'heron.glb')

C = {
    'slate': srgb('#3c434a'),
    'dark': srgb('#2b3136'),
    'belly': srgb('#4d545b'),
    'silver': srgb('#7f8a90'),
    'sheen': srgb('#3d4a4a'),
    'edge': srgb('#6c7479'),
    'primary': srgb('#22272b'),
    'throat': srgb('#8a8a80'),
    'streak': srgb('#4a4f52'),
    'cap': srgb('#1b1f22'),
    'bill': srgb('#18191b'),
    'mandible': srgb('#b39a48'),
    'lores': srgb('#b8b44e'),
    'eye': srgb('#efc62a'),
    'pupil': srgb('#0b0b0b'),
    'legs': srgb('#dc8d2c'),
    'scale': srgb('#a8682a'),
    'claw': srgb('#262220'),
}

# ---------------------------------------------------------------------------------------------
# Shape (Blender space, metres). The joints are where the game expects them; the flesh round them
# is new.
# ---------------------------------------------------------------------------------------------
BODY_Z = 0.125
# The body, tail to breast: (y, z, half width, dorsal radius, ventral radius). A deep, round breast
# and belly, the back nearly level.
BODY = [
    (0.100, 0.1330, 0.0040, 0.0030, 0.0030),
    (0.084, 0.1335, 0.0120, 0.0075, 0.0095),
    (0.060, 0.1325, 0.0235, 0.0150, 0.0215),
    (0.030, 0.1305, 0.0325, 0.0210, 0.0330),
    (-0.002, 0.1305, 0.0355, 0.0240, 0.0390),
    (-0.032, 0.1345, 0.0335, 0.0235, 0.0395),
    (-0.054, 0.1410, 0.0260, 0.0205, 0.0310),
    (-0.069, 0.1490, 0.0170, 0.0150, 0.0190),
    (-0.077, 0.1530, 0.0060, 0.0060, 0.0060),
]
# The neck from the shoulders to the back of the head, drawn up in a short S; thick with feathers.
NECK = [(0, -0.060, 0.1510), (0, -0.074, 0.1780), (0, -0.088, 0.2010), (0, -0.101, 0.2180), (0, -0.112, 0.2290)]
NECK_R = [0.0240, 0.0200, 0.0166, 0.0146, 0.0130]
HEAD = Vector((0, -0.112, 0.2290))
HEAD_C = Vector((0, -0.123, 0.2320))
HEAD_R = (0.0118, 0.0205, 0.0122)
EYE = Vector((0.0096, -0.131, 0.2365))
EYE_R = 0.0031
# The bill: a straight dagger from the gape to the tip, a little down-pointing.
BILL = [(0, -0.134, 0.2310), (0, -0.150, 0.2298), (0, -0.168, 0.2286), (0, -0.184, 0.2270), (0, -0.196, 0.2258)]
BILL_W = [0.0048, 0.0036, 0.0025, 0.0014, 0.0003]
BILL_H = [0.0058, 0.0044, 0.0031, 0.0017, 0.0004]
# Legs (left; the right mirrors): the hip inside the body, the ankle behind the knee line, the foot.
HIP = Vector((0.016, 0.004, 0.105))
ANKLE = Vector((0.017, 0.012, 0.056))
FOOT = Vector((0.016, 0.000, 0.006))
TOES = [(-0.50, 0.040), (0.0, 0.047), (0.48, 0.037)]  # splay from straight ahead (radians), length
HALLUX = 0.021
TOE_R = 0.0019
SIDES = {'_L': 1, '_R': -1}

noise = noise3(14)
fine = noise3(27)


def smooth(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    t = max(0.0, min(1.0, t))
    return tuple(x + (y - x) * t for x, y in zip(a, b))


def shade(col, p, amount=0.07):
    k = 1 + amount * noise(p, 0.012) + 0.5 * amount * fine(p, 0.003)
    return tuple(x * k for x in col)


def scales(p, size, slant=0.6):
    """Overlapping feathers: 1 on the pale fringe of each feather, 0 in its middle (rows of
    crescents, each feather's tip pointing back)."""
    u = p.y / size + 0.35 * noise(p, 0.006)
    row = math.floor(u)
    v = (p.z + slant * p.x) / size + 0.5 * (row % 2) + 0.3 * fine(p, 0.003)
    fu, fv = u - row, v - math.floor(v)
    edge = fu - 0.22 * (1 - (2 * fv - 1) ** 2)
    return smooth(0.82, 0.96, edge)


def plumes(p):
    """The silvery scapular plumes: long narrow streaks running back along the back."""
    s = 0.5 + 0.5 * math.sin(p.x / 0.0032 + 2.5 * noise(p, 0.02))
    return smooth(0.55, 0.9, s)


# ---------------------------------------------------------------------------------------------
# Body, wings, tail.
# ---------------------------------------------------------------------------------------------
def body_colour(t, a, p):
    up = math.cos(a)
    col = mix(C['belly'], C['slate'], smooth(-0.75, -0.2, up))
    back = smooth(0.25, 0.75, up)
    col = mix(col, C['sheen'], back)
    col = mix(col, C['silver'], 0.45 * back * plumes(p) * smooth(0.075, 0.0, p.y + 0.02))
    # The breast's loose feathers: faint pale streaks down the front.
    breast = smooth(-0.035, -0.06, p.y) * smooth(-0.1, -0.6, up)
    col = mix(col, C['throat'], 0.35 * breast * smooth(0.6, 0.95, 0.5 + 0.5 * math.sin(p.x / 0.0028 + 3 * noise(p, 0.01))))
    return shade(col, p)


def fluff(t, a, p):
    """Loose plumage: the outline ruffled a little, more on the breast and belly."""
    d = 0.0014 * noise(p, 0.006) + 0.0007 * fine(p, 0.0022)
    c = Vector((0, p.y, BODY_Z + 0.008))
    return p + (p - c).normalized() * d * (1.2 if math.cos(a) < 0 else 0.7)


def build_body(mb):
    curve_loft(mb, BODY, 90, 30, lambda t, p: {'body': 1.0}, body_colour, 'Body', shape=fluff)


def build_wings(mb):
    rnd = random.Random(4)
    for s in (1, -1):
        w = {'body': 1.0}
        origin = Vector((s * 0.0290, -0.046, 0.1440))
        along = Vector((-s * 0.0160, 0.150, -0.0150))
        across = Vector((s * 0.42, 0, -1)).normalized()
        normal = along.cross(across).normalized()
        if normal.x * s < 0:
            normal = -normal
        tips = [rnd.uniform(-0.04, 0.03) for _ in range(8)]

        def wlen(v, tips=tips):
            # The leading (upper) edge runs furthest; the primaries step back toward the lower edge.
            e = (v + 1) / 2
            return along.length * (1.0 - 0.32 * e ** 1.4 + tips[min(7, int(e * 8))] * smooth(0.3, 0.8, e))

        def wwidth(u):
            return 0.046 * math.sin(math.pi * (0.2 + 0.8 * u)) ** 0.55 + 0.004 * (1 - u)

        def wcol(u, v, top, s=s):
            e = (v + 1) / 2
            p = Vector((s * v * 0.02, u * 0.15, e * 0.04))
            col = mix(C['slate'], C['sheen'], smooth(0.6, 0.1, e))
            # Coverts: fine pale fringes; the scapulars over the top silvery; primaries dark, striped.
            col = mix(col, C['edge'], 0.55 * scales(Vector((e * 0.03, u * 0.12, 0)), 0.0048, 0.0) * smooth(0.5, 0.2, u) * smooth(0.05, 0.3, e))
            col = mix(col, C['silver'], 0.5 * smooth(0.35, 0.0, e) * smooth(0.0, 0.2, u) * smooth(0.85, 0.5, u)
                      * smooth(0.45, 0.85, 0.5 + 0.5 * math.sin(e * 70 + 3 * noise(p, 0.02))))
            col = mix(col, C['primary'], smooth(0.5, 0.72, u))
            col = mix(col, C['edge'], 0.25 * smooth(0.55, 0.75, u) * smooth(0.75, 0.95, 0.5 + 0.5 * math.cos(e * 8 * 2 * math.pi)))
            return shade(col if top else mix(col, C['dark'], 0.4), p, 0.05)
        mb.slab(origin, along, across, normal, wlen, wwidth, lambda u, v: 0.0034 * (1 - u) + 0.0008, lambda u: w, 'Body',
                nu=12, nv=9, bow=lambda u, v: 0.004 * (1 - v * v) * (1 - u) - 0.006 * u * u, colour=wcol)


def build_tail(mb):
    """The short, rounded tail, mostly hidden under the crossed wing tips."""
    origin = Vector((0, 0.072, 0.1325))
    along = Vector((0, 1, -0.22)).normalized()
    across = Vector((1, 0, 0))
    normal = across.cross(along).normalized()
    if normal.z < 0:
        normal = -normal

    def tlen(v):
        return 0.046 * (1 - 0.18 * v * v)
    mb.slab(origin, along, across, normal, tlen, lambda u: 0.022 + 0.008 * u, lambda u, v: 0.0024 * (1 - u) + 0.0006,
            lambda u: {'body': 1.0}, 'Body', nu=5, nv=6, bow=lambda u, v: 0.002 * (1 - v * v),
            colour=lambda u, v, top: shade(C['primary'] if top else C['dark'], Vector((v, u, 0)) * 0.03))


# ---------------------------------------------------------------------------------------------
# Neck and head.
# ---------------------------------------------------------------------------------------------
def neck_arcs():
    arcs = [0.0]
    for a, b in zip(NECK, NECK[1:]):
        arcs.append(arcs[-1] + (Vector(b) - Vector(a)).length)
    return arcs


def neck_weights(s):
    arcs = neck_arcs()
    if s <= 0:
        return {'neck_0': 1.0}
    for i in range(len(arcs) - 1):
        if s <= arcs[i + 1]:
            t = (s - arcs[i]) / (arcs[i + 1] - arcs[i])
            return {f'neck_{i}': 1 - t, f'neck_{i + 1}': t}
    return {f'neck_{len(arcs) - 1}': 1.0}


def neck_colour(s, ang, p):
    """Slate grey, the front (ang near pi/2, the ring's `up` leans forward) a paler, streaked throat;
    the nape dark under the cap."""
    arcs = neck_arcs()
    front = math.sin(ang)
    col = mix(C['slate'], C['belly'], smooth(-0.2, 0.4, front))
    throat = smooth(0.55, 0.85, front) * smooth(-0.004, 0.01, s)
    streak = smooth(0.4, 0.8, 0.5 + 0.5 * math.sin(p.x / 0.0022 + 2 * noise(p, 0.008)))
    col = mix(col, mix(C['throat'], C['streak'], 0.6 * streak), throat)
    col = mix(col, C['cap'], smooth(arcs[-1] - 0.02, arcs[-1], s) * smooth(0.2, 0.8, -front))
    return shade(col, p)


def build_neck(mb):
    """The neck: a tube along a smooth curve through the joints, starting inside the chest and
    ending inside the head, its feathers ruffled."""
    start = mb.mark()
    arcs = neck_arcs()
    sides = 16
    steps = 22
    pts = [Vector(NECK[0]) + Vector((0, 0.014, -0.014))] + [Vector(p) for p in NECK] + [HEAD + Vector((0, -0.006, 0.002))]
    ss = [-0.02] + arcs + [arcs[-1] + 0.006]
    rr = [0.027] + NECK_R + [NECK_R[-1] * 0.95]
    rings = []
    for j in range(steps + 1):
        u = j / steps * (len(pts) - 1)
        i = min(int(u), len(pts) - 2)
        t = u - i
        c = pts[i].lerp(pts[i + 1], t)
        s = lerp(ss[i], ss[i + 1], t)
        r = lerp(rr[i], rr[i + 1], t)
        axis = (pts[i + 1] - pts[i]).normalized()
        side = Vector((1, 0, 0))
        up = side.cross(axis).normalized()
        w = neck_weights(s)
        if s < 0:
            w = {'body': min(1.0, -s / 0.02), 'neck_0': max(1e-3, 1 - min(1.0, -s / 0.02))}
        ring = []
        for k in range(sides):
            a = 2 * math.pi * k / sides
            q = c + r * (math.cos(a) * side + math.sin(a) * up * 1.08)
            q = q + (q - c).normalized() * (0.0011 * noise(q, 0.005) + 0.0005 * fine(q, 0.002))
            ring.append(mb.vert(q, w, neck_colour(s, a, q)))
        rings.append(ring)
    mb.loft(rings, lambda i, k: 'Body', cap_start=(pts[0], {'body': 1.0}), cap_end=(pts[-1], {'head': 1.0}))
    mb.colours[-2] = C['slate']
    mb.colours[-1] = C['cap']
    mb.outward(start)


def head_colour(p):
    rel = p - HEAD_C
    cap = smooth(EYE.z - 0.0045, EYE.z + 0.0005, p.z)
    col = mix(C['slate'], C['cap'], cap)
    # Chin and throat paler.
    col = mix(col, C['throat'], 0.6 * smooth(-0.004, -0.009, rel.z) * smooth(0.004, -0.004, rel.y))
    # Bare yellow-green lores from the eye to the bill.
    lore = smooth(0.004, 0.0015, abs(p.z - (EYE.z - 0.0012))) * smooth(EYE.y + 0.001, EYE.y - 0.003, p.y) * smooth(0.004, 0.0075, abs(p.x))
    col = mix(col, C['lores'], lore)
    return shade(col, p)


def build_head(mb):
    h = {'head': 1.0}
    # The head: long, the crown flat, the face tapering into the bill.
    start = mb.mark()

    def wob(q):
        rel = q - HEAD_C
        flat = -0.12 * smooth(0.6, 1.0, rel.z / HEAD_R[2])
        nose = -0.18 * smooth(0.3, 1.0, -rel.y / HEAD_R[1]) * smooth(-0.2, 0.6, abs(rel.z) / HEAD_R[2])
        return flat + nose + 0.03 * noise(q, 0.004)
    mb.paint = head_colour
    mb.ellipsoid(HEAD_C, HEAD_R, h, 'Body', rings=10, sides=16, wobble=wob)
    mb.paint = None
    mb.outward(start)
    # The shaggy crest: loose, pointed feathers from the crown back over the nape, drooping.
    rnd = random.Random(11)
    for k in range(11):
        x = rnd.uniform(-0.0065, 0.0065)
        y0 = HEAD_C.y + rnd.uniform(-0.006, 0.006)
        origin = Vector((x, y0, HEAD_C.z + HEAD_R[2] * 0.85 - abs(x) * 0.6))
        ln = rnd.uniform(0.026, 0.042) * (1 - 2.5 * abs(x))
        along = Vector((x * 2.5, 1, rnd.uniform(-0.25, 0.05))).normalized()
        across = Vector((1, -x * 2.5, 0)).normalized()
        normal = across.cross(along).normalized()
        if normal.z < 0:
            normal = -normal
        droop = rnd.uniform(0.004, 0.009)
        mb.slab(origin, along, across, normal, lambda v, ln=ln: ln * (1 - 0.2 * v * v),
                lambda u: 0.0075 * math.sin(math.pi * (0.25 + 0.75 * u)) ** 0.7, lambda u, v: 0.0014 * (1 - u) + 0.0003,
                lambda u: h, 'Body', nu=5, nv=2, bow=lambda u, v, d=droop: -d * u * u,
                colour=lambda u, v, top: shade(C['cap'], Vector((v, u, 0)) * 0.02, 0.1))

    # The bill: black above, the lower mandible paler and yellowish toward the base.
    def bill_col(p):
        y0, z0 = BILL[0][1], BILL[0][2]
        lower = p.z < z0 - 0.0006 + (p.y - y0) * 0.075
        base = smooth(-0.165, -0.138, p.y)
        col = mix(C['bill'], C['mandible'], 0.85 * base) if lower else mix(C['bill'], C['lores'], 0.3 * smooth(-0.140, -0.134, p.y))
        return col
    mb.paint = bill_col
    path = [Vector(BILL[0]) + Vector((0, 0.010, 0.0015))] + [Vector(b) for b in BILL]
    mb.paddle(path, [BILL_W[0] * 1.15] + BILL_W, [BILL_H[0] * 1.1] + BILL_H, lambda t: h, 'Body', Vector((1, 0, 0)), sides=10)
    for s in (1, -1):
        e = Vector((s * EYE.x, EYE.y, EYE.z))
        out = Vector((s, -0.3, 0.1)).normalized()
        axes = (Vector((0, -1, 0)), Vector((0, 0, 1)), out)
        mb.paint = lambda p: C['eye']
        mb.ellipsoid(e, (EYE_R, EYE_R, EYE_R * 0.6), h, 'Body', rings=4, sides=10, axes=axes)
        mb.paint = lambda p: C['pupil']
        mb.ellipsoid(e + out * 0.0014, (EYE_R * 0.42, EYE_R * 0.42, EYE_R * 0.2), h, 'Body', rings=3, sides=8, axes=axes)
    mb.paint = None


# ---------------------------------------------------------------------------------------------
# Legs.
# ---------------------------------------------------------------------------------------------
def leg_colour(p):
    """Bare legs and toes, yellow-orange, crossed by the darker seams of their scales."""
    band = 0.5 + 0.5 * math.cos(p.z / 0.0028 * 2 * math.pi + 0.8 * noise(p, 0.004))
    return shade(mix(C['legs'], C['scale'], 0.45 * smooth(0.75, 0.95, band)), p, 0.05)


def limb(mb, pts, radii, weights, normal=Vector((1, 0, 0)), sides=8):
    pts = [Vector(p) for p in pts]
    axis = (pts[-1] - pts[0]).normalized()
    n = normal if abs(axis.dot(normal)) < 0.9 else Vector((0, 1, 0))
    mb.paddle(pts, radii, radii, lambda t: weights, 'Body', n, sides=sides)


def build_legs(mb):
    for suffix, s in SIDES.items():
        hip = Vector((HIP.x * s, HIP.y, HIP.z))
        ankle = Vector((ANKLE.x * s, ANKLE.y, ANKLE.z))
        foot = Vector((FOOT.x * s, FOOT.y, FOOT.z))
        tib = {f'tibia{suffix}': 1.0}
        tar = {f'tarsus{suffix}': 1.0}
        fw = {f'foot{suffix}': 1.0}
        # The feathered thigh, then the bare lower tibia down to the ankle.
        mid = hip.lerp(ankle, 0.5)
        mb.paint = lambda p: shade(C['belly'], p)
        limb(mb, [hip, hip.lerp(ankle, 0.3), mid], [0.0105, 0.0085, 0.0052], tib)
        mb.paint = leg_colour
        limb(mb, [hip.lerp(ankle, 0.42), ankle.lerp(hip, 0.1), ankle], [0.0040, 0.0033, 0.0034], tib)
        mb.ellipsoid(ankle, (0.0041, 0.0041, 0.0044), {f'tibia{suffix}': 0.5, f'tarsus{suffix}': 0.5}, 'Body', rings=5, sides=8)
        # The tarsus: flattened side to side, scaled.
        limb(mb, [ankle, ankle.lerp(foot, 0.5), foot], [0.0031, 0.0029, 0.0030], tar)
        mb.ellipsoid(foot, (0.0036, 0.0040, 0.0030), fw, 'Body', rings=4, sides=8)
        for ang, ln in TOES:
            d = Vector((math.sin(ang) * s, -math.cos(ang), 0))
            pts = [foot + d * 0.002 + Vector((0, 0, -0.0022)), foot + d * ln * 0.35 + Vector((0, 0, -0.0036)),
                   foot + d * ln * 0.7 + Vector((0, 0, -0.0042)), foot + d * ln + Vector((0, 0, -0.0045))]
            limb(mb, pts, [TOE_R * 1.15, TOE_R, TOE_R * 0.85, TOE_R * 0.6], fw, normal=Vector((0, 0, 1)), sides=6)
            mb.paint = lambda p: C['claw']
            limb(mb, [pts[-1] - d * 0.0015, pts[-1] + d * 0.0038 + Vector((0, 0, -0.0009))], [TOE_R * 0.55, 0.0003], fw,
                 normal=Vector((0, 0, 1)), sides=5)
            mb.paint = leg_colour
        back = Vector((0, 1, 0))
        limb(mb, [foot + Vector((0, 0, -0.0022)), foot + back * HALLUX * 0.6 + Vector((0, 0, -0.0038)), foot + back * HALLUX + Vector((0, 0, -0.0044))],
             [TOE_R, TOE_R * 0.85, TOE_R * 0.6], fw, normal=Vector((0, 0, 1)), sides=6)
        mb.paint = None


# ---------------------------------------------------------------------------------------------
# Rig and export.
# ---------------------------------------------------------------------------------------------
def joints():
    out = {'body': Vector((0, 0, BODY_Z)), 'head': HEAD}
    for i, p in enumerate(NECK):
        out[f'neck_{i}'] = Vector(p)
    for suffix, s in SIDES.items():
        out[f'tibia{suffix}'] = Vector((HIP.x * s, HIP.y, HIP.z))
        out[f'tarsus{suffix}'] = Vector((ANKLE.x * s, ANKLE.y, ANKLE.z))
        out[f'foot{suffix}'] = Vector((FOOT.x * s, FOOT.y, FOOT.z))
    return out


def build_armature():
    data = bpy.data.armatures.new('HeronRig')
    rig = bpy.data.objects.new('Heron', data)
    bpy.context.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    for name, p in joints().items():
        b = data.edit_bones.new(name)
        b.head = p
        b.tail = p + Vector((0, 0, 0.01))
        b.roll = 0.0
    bpy.ops.object.mode_set(mode='OBJECT')
    return rig


def gltf(v):
    return [round(v.x, 5), round(v.z, 5), round(-v.y, 5)]


def export(rig):
    js = joints()
    rig['joints'] = {k: gltf(v) for k, v in js.items()}
    rig['bill_tip'] = gltf(Vector(BILL[-1]))
    rig['eye'] = gltf(EYE)
    rig['neck_length'] = round(neck_arcs()[-1], 5)
    rig['bill_length'] = round((Vector(BILL[-1]) - HEAD).length, 5)
    rig['body_height'] = BODY_Z
    bpy.ops.export_scene.gltf(
        filepath=os.path.abspath(OUT), export_format='GLB', export_yup=True, export_apply=False,
        export_animations=False, export_skins=True, export_morph=False,
        export_materials='EXPORT', export_texcoords=False, export_extras=True, export_def_bones=False,
        export_vertex_color='ACTIVE')
    print('wrote', os.path.abspath(OUT), os.path.getsize(OUT), 'bytes')


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mats = flat_materials({'Body': (1.0, 1.0, 1.0)}, 0.8)
    mats['Body'].name = 'HeronBody'
    rig = build_armature()
    mb = Builder()
    build_body(mb)
    build_wings(mb)
    build_tail(mb)
    build_neck(mb)
    build_head(mb)
    build_legs(mb)
    skin('Heron', rig, mb, mats)
    export(rig)


if __name__ == '__main__':
    main()
