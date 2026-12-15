"""Generate a flightless cormorant (Nannopterum harrisi) for the beach stage ->
src/assets/cormorant.glb: one skinned mesh on a free rig the game poses (src/beach/birds.ts),
painted in vertex colours. Checked against iNaturalist photos (standing on wet lava with the wings
held out to dry, preening, the long neck in an S, swimming low).

Run headless with the `bpy` pip package (Blender as a Python module):

    python3 assets-src/cormorant.py

About 0.13 m tall here, standing (it's about 0.9 m long real, at the game's scale of about a
fifth). Built as one body, tail to bill, along a curve: up through the heavy body, an S through the
long thin neck, then level through the head. What marks it out:
- Heavy and upright on short thick legs set far back, a stiff tail of black feathers propped on the
  rock; huge black feet, all four toes webbed.
- Tiny, ragged wings, far too small to fly with, their feathers loose at the trailing edge; held
  out to dry after a dive.
- A long neck in an S; a smallish head with a flat crown; a long, slender bill, hooked at the tip,
  dark grey above and pale horn below; bare dark skin at the gape; a turquoise eye.
- Dark brown-black plumage, the back and wing coverts browner and scaled, each feather edged paler,
  the throat and neck a little browner, a few pale wispy plumes on the face and neck.

Conventions (Blender space, Z up, exported Y up): standing on z = 0, facing -Y (+Z in glTF). Bones
(unparented): body, neck1, neck2, head, wing_L/R, foot_L/R, tail. Extras: `joints`, `height`.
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

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'assets', 'cormorant.glb')

C = {
    'black': srgb('#1b1917'),
    'plumage': srgb('#272320'),
    'brown': srgb('#3d342c'),
    'edge': srgb('#6a5c4c'),
    'throat': srgb('#40372f'),
    'bill': srgb('#4a443e'),
    'horn': srgb('#a89c88'),
    'gape': srgb('#2a2524'),
    'eye': srgb('#22b2aa'),
    'pupil': srgb('#0b0b0b'),
    'feet': srgb('#141312'),
    'plume': srgb('#9c9384'),
}

# The centre line, tail to the base of the bill: (y, z, half width, dorsal, ventral radius).
BODY = [
    (0.0310, 0.0215, 0.0090, 0.0066, 0.0078),
    (0.0230, 0.0300, 0.0190, 0.0145, 0.0180),
    (0.0115, 0.0420, 0.0248, 0.0190, 0.0238),
    (-0.0010, 0.0550, 0.0236, 0.0180, 0.0224),
    (-0.0115, 0.0660, 0.0176, 0.0142, 0.0166),
    (-0.0182, 0.0752, 0.0112, 0.0096, 0.0108),
    (-0.0240, 0.0860, 0.0084, 0.0074, 0.0080),
    (-0.0275, 0.0980, 0.0075, 0.0068, 0.0072),
    (-0.0262, 0.1100, 0.0071, 0.0065, 0.0068),
    (-0.0300, 0.1200, 0.0074, 0.0069, 0.0067),
    (-0.0380, 0.1245, 0.0085, 0.0079, 0.0072),
    (-0.0460, 0.1245, 0.0074, 0.0066, 0.0064),
    (-0.0530, 0.1226, 0.0047, 0.0044, 0.0046),
]
HEAD = Vector((0, -0.040, 0.1245))
EYE = Vector((0.0062, -0.0468, 0.1252))
BILL = [Vector((0, -0.0525, 0.1226)), Vector((0, -0.0620, 0.1208)), Vector((0, -0.0720, 0.1188)), Vector((0, -0.0800, 0.1172)),
        Vector((0, -0.0845, 0.1160)), Vector((0, -0.0858, 0.1138))]
JOINTS = {
    'body': ((0, 0.03, 0.03), (0, -0.012, 0.07)),
    'neck1': ((0, -0.018, 0.072), (0, -0.026, 0.104)),
    'neck2': ((0, -0.026, 0.104), (0, -0.036, 0.124)),
    'head': ((0, -0.036, 0.124), (0, -0.08, 0.118)),
    'tail': ((0, 0.03, 0.018), (0, 0.05, 0.002)),
    'wing_L': ((0.017, -0.004, 0.062), (0.022, 0.024, 0.042)),
    'wing_R': ((-0.017, -0.004, 0.062), (-0.022, 0.024, 0.042)),
    'foot_L': ((0.012, 0.012, 0.012), (0.015, -0.014, 0.001)),
    'foot_R': ((-0.012, 0.012, 0.012), (-0.015, -0.014, 0.001)),
}


def smooth(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    t = max(0.0, min(1.0, t))
    return tuple(x + (y - x) * t for x, y in zip(a, b))


noise = noise3(9)
fine = noise3(21)


def scales(p, size):
    """Scaled feathers: 1 on the pale edge of each feather, 0 in its middle (a brick of
    crescents, each feather's tip pointing down and back)."""
    u = p.z / size + 0.35 * noise(p, 0.006)
    row = math.floor(u)
    v = (p.x + 0.6 * p.y) / size + 0.5 * (row % 2) + 0.3 * fine(p, 0.003)
    fu, fv = u - row, v - math.floor(v)
    # The rounded lower edge of a feather.
    edge = fu - 0.22 * (1 - (2 * fv - 1) ** 2)
    return smooth(0.18, 0.04, edge)


def plumage(t, a, p):
    front = -math.cos(a)  # 1 on the breast / throat / chin, -1 on the back / nape / crown
    k = 1 + 0.08 * noise(p, 0.01) + 0.05 * fine(p, 0.002)
    if t < 0.42:
        # Body: the back and flanks browner and scaled, the breast near black.
        back = smooth(0.2, -0.4, front)
        col = mix(C['plumage'], C['brown'], back)
        col = mix(col, C['edge'], 0.4 * back * scales(p, 0.0036))
    elif t < 0.8:
        # Neck: browner down the front, a few pale wisps.
        col = mix(C['plumage'], C['throat'], smooth(-0.2, 0.6, front))
        wisp = fine(p * 3, 0.0015)
        col = mix(col, C['plume'], 0.35 * smooth(0.9, 0.98, wisp) * smooth(0.5, 0.7, t))
    else:
        # Head: dark, a little browner at the chin, bare dark skin at the gape.
        col = mix(C['black'], C['throat'], 0.6 * smooth(0.3, 0.8, front))
        col = mix(col, C['gape'], smooth(0.92, 0.98, t) * smooth(-0.2, 0.3, abs(front)))
    return tuple(x * k for x in col)


def build_body(mb):
    def weights(t, p):
        return blend(t, [(0.36, 'body'), (0.46, 'neck1'), (0.6, 'neck1'), (0.7, 'neck2'), (0.78, 'neck2'), (0.84, 'head')])
    curve_loft(mb, BODY, 140, 32, weights, plumage, 'Body')
    head = {'head': 1.0}

    # The bill: long and slender, deeper than wide, hooked down at the tip; dark above, pale horn
    # below, the hook pale.
    def bill_col(p):
        y0, z0 = BILL[0].y, BILL[0].z
        lower = p.z < z0 - 0.0006 + (p.y - y0) * 0.17
        tip = smooth(-0.081, -0.084, p.y)
        col = C['horn'] if lower else C['bill']
        return mix(col, C['horn'], tip * 0.8)
    mb.paint = bill_col
    mb.paddle(BILL, [0.0036, 0.0027, 0.0021, 0.0017, 0.0012, 0.0004], [0.0030, 0.0021, 0.0016, 0.0013, 0.0010, 0.0003],
              lambda t: head, 'Body', Vector((1, 0, 0)), sides=10)
    for s in (1, -1):
        e = Vector((s * EYE.x, EYE.y, EYE.z))
        out = Vector((s, -0.25, 0.1)).normalized()
        mb.paint = lambda p: C['eye']
        mb.ellipsoid(e, (0.0021, 0.0021, 0.0012), head, 'Body', rings=4, sides=8, axes=(Vector((0, -1, 0)), Vector((0, 0, 1)), out))
        mb.paint = lambda p: C['pupil']
        mb.ellipsoid(e + out * 0.001, (0.0008, 0.0008, 0.00035), head, 'Body', rings=3, sides=6, axes=(Vector((0, -1, 0)), Vector((0, 0, 1)), out))
    mb.paint = None


def build_wings(mb):
    rnd = random.Random(5)
    for s, side in ((1, 'L'), (-1, 'R')):
        a, b = (Vector(p) for p in JOINTS['wing_' + side])
        along = (b - a) * 1.4
        outward = Vector((s, 0.05, 0.15)).normalized()
        across = outward.cross(along).normalized()
        lead = 1 if across.z > 0 else -1
        # The ragged trailing edge: loose primaries and secondaries of uneven length.
        rag = [rnd.uniform(-0.12, 0.08) for _ in range(9)]

        def wlen(v, lead=lead, rag=rag):
            e = (1 - lead * v) / 2
            i = min(8, int(e * 9))
            return along.length * (1 - 0.35 * e + rag[i] * smooth(0.2, 0.6, e))

        def wcol(u, v, top, lead=lead):
            e = (1 - lead * v) / 2
            base = mix(C['brown'], C['plumage'], smooth(0.4, 0.9, u))
            # Coverts scaled like the back; flight feathers striped along their length.
            pts = Vector((u * 0.03, 0, e * 0.03))
            col = mix(base, C['edge'], 0.6 * scales(Vector((pts.z, 0, pts.x)), 0.004) * smooth(0.55, 0.3, u))
            stripe = 0.5 + 0.5 * math.cos(e * 9 * 2 * math.pi)
            col = mix(col, C['black'], 0.4 * stripe * smooth(0.45, 0.7, u))
            return col if top else mix(col, C['black'], 0.3)
        mb.slab(a, along, across, outward, wlen, lambda u: 0.026 * math.sin(math.pi * (0.25 + 0.6 * u)) ** 0.6,
                lambda u, v: 0.0026 * (1 - u) + 0.0006, lambda u, side=side: {'wing_' + side: 1.0}, 'Body', nu=8, nv=9,
                bow=lambda u, v: 0.0015 * (1 - v * v), colour=wcol)


def build_legs(mb):
    for s, side in ((1, 'L'), (-1, 'R')):
        foot = {'foot_' + side: 1.0}
        a, b = (Vector(p) for p in JOINTS['foot_' + side])
        mb.paint = lambda p: C['feet']
        # Short, thick legs out of the belly feathers.
        mb.paddle([Vector((s * 0.011, 0.014, 0.024)), Vector((s * 0.012, 0.012, 0.012)), Vector((s * 0.0125, 0.010, 0.003))],
                  [0.0042, 0.0036, 0.003], [0.0042, 0.0036, 0.003], lambda t: foot, 'Body', Vector((0, -1, 0)), sides=8)
        mb.paint = None
        # Huge feet, all four toes webbed, the outer toe longest, claws at the tips.
        heel = Vector((s * 0.0125, 0.010, 0.002))
        along = Vector((b.x, b.y, 0.001)) - heel
        along = along * 1.15
        across = Vector((0, 0, 1)).cross(along).normalized()
        toes = [-0.85, -0.3, 0.3, 0.85]
        outer = 1 if across.x * s > 0 else -1

        def flen(v, outer=outer):
            lobe = max(math.exp(-((v - t) / 0.16) ** 2) for t in toes)
            return along.length * (0.78 + 0.16 * lobe + 0.08 * (outer * v + 1) / 2)
        mb.slab(heel, along, across, Vector((0, 0, 1)), flen, lambda u: 0.006 + 0.02 * smooth(0.0, 0.85, u),
                lambda u, v: 0.0022 * (1 - u) + 0.0007, lambda u: foot, 'Body', nu=7, nv=10,
                bow=lambda u, v: 0.0012 * (1 - u) + 0.0006 * math.cos(v * math.pi * 3.5) * u, colour=lambda u, v, top: C['feet'])


def build_tail(mb):
    a, b = (Vector(p) for p in JOINTS['tail'])
    along = (b - a) * 1.25
    across = Vector((1, 0, 0))
    normal = across.cross(along).normalized() * -1
    if normal.z < 0:
        normal = -normal
    rnd = random.Random(8)
    tips = [rnd.uniform(0.9, 1.05) for _ in range(7)]

    def tlen(v):
        return along.length * tips[min(6, int((v + 1) / 2 * 7))] * (1 - 0.12 * v * v)

    def tcol(u, v, top):
        stripe = 0.5 + 0.5 * math.cos((v + 1) / 2 * 7 * 2 * math.pi)
        return mix(C['black'], C['plumage'], 0.6 * stripe)
    mb.slab(a, along, across, normal, tlen, lambda u: 0.012 + 0.004 * u, lambda u, v: 0.0022 * (1 - u) + 0.0006,
            lambda u: {'tail': 1.0}, 'Body', nu=5, nv=7, colour=tcol)


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mats = flat_materials({'Body': (1.0, 1.0, 1.0)}, 0.8)
    mats['Body'].name = 'CormorantBody'
    rig = free_rig('Cormorant', JOINTS)
    mb = Builder()
    build_body(mb)
    build_wings(mb)
    build_legs(mb)
    build_tail(mb)
    skin('Cormorant', rig, mb, mats)
    rig['height'] = HEAD.z + 0.009
    export(os.path.abspath(OUT))
    print('wrote', os.path.abspath(OUT), os.path.getsize(OUT), 'bytes')


if __name__ == '__main__':
    main()
