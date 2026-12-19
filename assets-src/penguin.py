"""Generate a Galapagos penguin (Spheniscus mendiculus) for the beach stage -> src/assets/penguin.glb:
one skinned mesh on a free rig the game poses (src/beach/birds.ts), painted in vertex colours.
Checked against iNaturalist photos (standing on lava at the waterline, leaning to hop down,
lying on a ledge, swimming low with the head up).

Run headless with the `bpy` pip package (Blender as a Python module):

    python3 assets-src/penguin.py

The smallest banded penguin, 0.105 m tall here (about 0.5 m real, at the game's scale of about a
fifth). Built as one body, tail to bill, along a curve that rises through the body and bends
forward through a short thick neck into the head, so the head grows out of the body rather than
sitting on it. What marks it out:
- A slim, spindle-shaped body, deepest at the belly, the back nearly straight; a small, flat-crowned
  head; a long stout bill, black, hooked a little at the tip, the base of the lower mandible pale
  pinkish and a patch of bare pink skin from the gape to the front of the eye.
- Slaty black head, back, flippers and tail, the back's feathers faintly edged paler.
- A thin white line from the base of the bill over the eye, round the back of the black cheek and
  down onto the throat, where the two meet; below the black throat a white collar, then a narrow
  black band across the upper chest whose ends run down the flanks to the legs.
- White underparts with scattered black speckles.
- Flippers black above, white beneath with a dark leading edge; black feet blotched pink.

Conventions (Blender space, Z up, exported Y up): standing on z = 0, facing -Y (+Z in glTF). Bones
(unparented): body, head, flipper_L/R, foot_L/R. Extras on the armature: `joints`, `height`.
"""

import math
import os
import random
import sys

import bpy  # noqa: I001 (bpy has to load before mathutils)
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import srgb  # noqa: E402
from rigged import Builder, blend, curve_loft, export, flat_materials, free_rig, noise3, skin  # noqa: E402

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'assets', 'penguin.glb')

C = {
    'black': srgb('#16171a'),
    'slate': srgb('#2b2f36'),
    'edge': srgb('#4a505a'),
    'white': srgb('#f1f0ea'),
    'pink': srgb('#d98f8c'),
    'bill': srgb('#141414'),
    'mandible': srgb('#a88684'),
    'eye': srgb('#3a1d14'),
    'feet': srgb('#1e1a1a'),
    'footpink': srgb('#b97c78'),
}

# The body's centre line, tail to the base of the bill: (y, z, half width, dorsal, ventral radius).
# Up through the body (dorsal is the back, +y), bending forward through the neck into the head
# (dorsal is the crown).
BODY = [
    (0.0135, 0.0095, 0.006, 0.0045, 0.006),
    (0.0095, 0.0165, 0.016, 0.012, 0.016),
    (0.0045, 0.0280, 0.0212, 0.0178, 0.0215),
    (0.0010, 0.0420, 0.0228, 0.0194, 0.0232),
    (-0.0005, 0.0560, 0.0216, 0.0186, 0.0212),
    (-0.0010, 0.0670, 0.0195, 0.0170, 0.0170),
    (-0.0010, 0.0760, 0.0148, 0.0140, 0.0128),
    (-0.0025, 0.0840, 0.0132, 0.0130, 0.0118),
    (-0.0070, 0.0910, 0.0122, 0.0118, 0.0110),
    (-0.0135, 0.0945, 0.0106, 0.0094, 0.0094),
    (-0.0200, 0.0950, 0.0080, 0.0071, 0.0074),
    (-0.0250, 0.0945, 0.0054, 0.0050, 0.0055),
]
EYE = Vector((0.0089, -0.0178, 0.0968))
BILL = [Vector((0, -0.0245, 0.0946)), Vector((0, -0.0310, 0.0942)), Vector((0, -0.0370, 0.0934)), Vector((0, -0.0408, 0.0920))]
JOINTS = {
    'body': ((0, 0.004, 0.012), (0, -0.004, 0.08)),
    'head': ((0, -0.005, 0.083), (0, -0.03, 0.093)),
    'flipper_L': ((0.0215, -0.001, 0.068), (0.0315, 0.007, 0.031)),
    'flipper_R': ((-0.0215, -0.001, 0.068), (-0.0315, 0.007, 0.031)),
    'foot_L': ((0.0095, -0.002, 0.008), (0.0115, -0.021, 0.001)),
    'foot_R': ((-0.0095, -0.002, 0.008), (-0.0115, -0.021, 0.001)),
}


def smooth(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    t = max(0.0, min(1.0, t))
    return tuple(x + (y - x) * t for x, y in zip(a, b))


def seg_dist(p, a, b):
    ab = b - a
    t = max(0.0, min(1.0, (p - a).dot(ab) / ab.dot(ab)))
    return (p - (a + ab * t)).length


def line_dist(p, pts):
    return min(seg_dist(p, a, b) for a, b in zip(pts, pts[1:]))


# The white face line, per side: from the base of the bill over the eye, round behind the cheek and
# down to the throat, where both sides meet.
def face_line(s):
    return [Vector((s * x, y, z)) for x, y, z in (
        (0.0045, -0.0232, 0.0984), (0.0078, -0.0195, 0.0996), (0.0100, -0.0150, 0.0993), (0.0118, -0.0098, 0.0962),
        (0.0128, -0.0072, 0.0915), (0.0118, -0.0085, 0.0872), (0.0080, -0.0118, 0.0846), (0.0, -0.0128, 0.0838))]


LINES = [face_line(1), face_line(-1)]
rnd = random.Random(12)
SPECKS = [Vector((rnd.uniform(-0.018, 0.018), 0, rnd.uniform(0.02, 0.058))) for _ in range(14)]
noise = noise3(4)


def plumage(t, a, p):
    """Colour at body point p, `a` its angle round from the back (0) to the belly (pi)."""
    front = -math.cos(a)  # 1 straight ahead (the belly side), -1 at the back
    z = p.z
    # Head and neck: black, but for the face line and the pink skin at the gape.
    if z > 0.079 or (t > 0.7 and front < 0.6):
        d = min(line_dist(p, ln) for ln in LINES)
        col = mix(C['white'], C['black'], smooth(0.0007, 0.0013, d))
        g = (p - Vector((math.copysign(0.0058, p.x), -0.0228, 0.0938))).length
        col = mix(C['pink'], col, smooth(0.0011, 0.0019, g))
        return col
    # The back: slate, its feathers faintly edged paler.
    back = mix(C['slate'], C['edge'], 0.25 * max(0.0, noise(p * 3, 0.004)))
    # Where the white underparts end round the flanks: well round the sides on the belly, narrowing
    # to the throat.
    reach = 0.05 + 0.25 * smooth(0.075, 0.035, z)
    white_side = smooth(reach - 0.08, reach + 0.04, front)
    col = mix(back, C['white'], white_side)
    # A white collar under the black throat, then the black chest band, its ends running down the
    # flanks to the legs.
    collar = smooth(0.0795, 0.0765, z)
    col = mix(C['black'], col, collar)
    band_z = 0.0685 + 0.0
    band = smooth(0.0032, 0.0018, abs(z - band_z)) * smooth(-0.3, 0.1, front)
    flank = smooth(0.0035, 0.0018, abs(front - (reach + 0.02))) * smooth(0.016, 0.03, z) * smooth(0.072, 0.066, z)
    col = mix(col, C['black'], max(band, flank))
    # Black speckles on the belly.
    if front > 0.3 and z < 0.062:
        for sp in SPECKS:
            d = math.hypot(p.x - sp.x, p.z - sp.z)
            if d < 0.0016:
                col = mix(mix(C['black'], C['white'], 0.25), col, smooth(0.0006, 0.0016, d))
    return col


def build_body(mb):
    def weights(t, p):
        return blend(p.z, [(0.074, 'body'), (0.086, 'head')])
    curve_loft(mb, BODY, 120, 40, weights, plumage, 'Body')
    head = {'head': 1.0}
    # The bill: long and stout, deeper than wide, the tip hooked a little; the lower mandible's
    # base pale.
    def bill_col(p):
        lower = p.z < BILL[0].z - 0.0004 + (p.y - BILL[0].y) * 0.15
        base = smooth(-0.031, -0.026, p.y)
        return mix(C['bill'], C['mandible'], base * 0.9) if lower else C['bill']
    mb.paint = bill_col
    mb.paddle(BILL, [0.0045, 0.0036, 0.0025, 0.0008], [0.0036, 0.0028, 0.0019, 0.0006], lambda t: head, 'Body', Vector((1, 0, 0)), sides=10)
    mb.paint = lambda p: C['eye']
    for s in (1, -1):
        e = Vector((s * EYE.x, EYE.y, EYE.z))
        mb.ellipsoid(e, (0.0017, 0.0017, 0.0014), head, 'Body', rings=4, sides=8,
                     axes=(Vector((0, -1, 0)), Vector((0, 0, 1)), Vector((s, 0, 0))))
    mb.paint = lambda p: (0.9, 0.9, 0.9)
    for s in (1, -1):
        mb.ellipsoid(Vector((s * (EYE.x + 0.0012), EYE.y - 0.0005, EYE.z + 0.0005)), (0.00045,) * 3, head, 'Body', rings=3, sides=5)
    mb.paint = None


def build_limbs(mb):
    for s, side in ((1, 'L'), (-1, 'R')):
        # Flipper: a stiff, narrow blade, broadest a third of the way down, rounded at the tip;
        # black above (outside), white beneath with a dark leading edge.
        a, b = (Vector(p) for p in JOINTS['flipper_' + side])
        along = b - a
        outward = Vector((s, 0.12, 0)).normalized()
        across = outward.cross(along).normalized()
        lead = 1 if across.y < 0 else -1

        def fcol(u, v, top, lead=lead):
            if top:
                return mix(C['black'], C['slate'], 0.3 * u)
            edge = smooth(0.55, 0.85, lead * v) + smooth(0.75, 0.95, u)
            return mix(C['white'], C['black'], edge)
        mb.slab(a, along, across, outward, lambda v: along.length * (1 - 0.06 * (1 - abs(v))),
                lambda u: 0.0105 * math.sin(math.pi * (0.18 + 0.82 * u)) ** 0.7 + 0.002,
                lambda u, v: (0.0022 * (1 - u) + 0.0008) * math.sqrt(max(0.0, 1 - abs(v) ** 4)),
                lambda u, side=side: {'flipper_' + side: 1.0}, 'Body', nu=10, nv=5, colour=fcol)
        # Foot: three webbed toes forward, claws at the tips; black, blotched pink.
        a, b = (Vector(p) for p in JOINTS['foot_' + side])
        along = b - a
        across = Vector((0, 0, 1)).cross(along).normalized()

        def foot_len(v):
            return along.length * (0.8 + 0.2 * max(math.exp(-((v - t) / 0.18) ** 2) for t in (-0.75, 0.0, 0.75)))

        def footcol(u, v, top, s=s):
            k = noise(Vector((u * 0.02, v * 0.01, s)), 0.004)
            return mix(C['feet'], C['footpink'], 0.7 * smooth(0.35, 0.65, k) * (0.3 + 0.7 * u))
        mb.slab(a, along, across, Vector((0, 0, 1)), foot_len, lambda u: 0.004 + 0.0085 * smooth(0.0, 0.8, u),
                lambda u, v: 0.0024 * (1 - u) + 0.0008, lambda u, side=side: {'foot_' + side: 1.0}, 'Body', nu=6, nv=8,
                bow=lambda u, v: 0.0012 * (1 - u), colour=footcol)
    # The short, stiff tail, a wedge of black feathers propped behind.
    mb.slab(Vector((0, 0.0125, 0.0115)), Vector((0, 0.7, -0.6)), Vector((1, 0, 0)), Vector((0, 0.6, 0.7)),
            lambda v: 0.014 * (1 - 0.15 * abs(v)), lambda u: 0.0105 * (1 - 0.6 * u), lambda u, v: 0.0018 * (1 - 0.6 * u),
            lambda u: {'body': 1.0}, 'Body', nu=4, nv=4, colour=lambda u, v, top: C['black'])


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mats = flat_materials({'Body': (1.0, 1.0, 1.0)}, 0.7)
    mats['Body'].name = 'PenguinBody'
    rig = free_rig('Penguin', JOINTS)
    mb = Builder()
    build_body(mb)
    build_limbs(mb)
    skin('Penguin', rig, mb, mats)
    rig['height'] = 0.0955 + 0.0095
    export(os.path.abspath(OUT))
    print('wrote', os.path.abspath(OUT), os.path.getsize(OUT), 'bytes')


if __name__ == '__main__':
    main()
