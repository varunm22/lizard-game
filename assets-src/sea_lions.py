"""Generate Galapagos sea lions (Zalophus wollebaeki) for the beach stage -> src/assets/sea-lions.glb:
a cow, a territorial bull and a pup, each one skinned mesh on a free rig the game poses
(src/beach/sealions.ts), painted in vertex colours. Checked against iNaturalist photos of the
species (lying flat on sand, propped up on the fore-flippers with the neck raised, swimming, pups
in a heap on lava; the side-on and three-quarter shots in the beach thread's comparison sheets).

Run headless with the `bpy` pip package (Blender as a Python module):

    python3 assets-src/sea_lions.py

What makes it read as this species rather than a generic seal:
- An eared seal, built front-heavy: the mass is in the chest and shoulders, a long thick neck runs
  smoothly into a small head, and the body narrows hard behind the ribs to slim hips. Lying, the
  belly spreads on the sand; the shoulder blades and hips show through the coat.
- A small, dog-like head: a pointed muzzle with swollen whisker pads carrying long pale whiskers,
  a dark nose with two slit nostrils, big dark eyes set forward in a darker ring, a steep brow, and
  tiny rolled ear flaps behind the eyes. The mouth line runs back under the eye.
- Long, naked fore-flippers coming out of the chest low down: furred to the wrist, then a broad,
  leathery black blade, thick along its leading edge, with the digits showing as ridges, the first
  (leading) one the longest. Hind flippers trail back as a fan of five long toes, the outer ones
  longest, each running past a small nail to a flap of skin, so the end is scalloped.
- Cows: sleek, golden-tan when dry, darker and greyer down the back, pale cream on the throat,
  chest and belly, the muzzle paler again; the coat lightly mottled. Bulls: half again as long,
  dark chocolate, a massive folded neck and chest and the slightly raised forehead (sagittal crest) of a
  breeding male, often a paler crown. Pups: small and chubby, dark brown-black, with a big round
  head, a short muzzle and huge eyes.

Sizes keep to the game's scale, where animals are about a fifth of real size against the 0.19 m
iguana (as the tortoise): a cow 0.30 m (1.5 m real), a bull 0.44 m (2.2 m), a pup 0.17 m (0.85 m).

Conventions (Blender space, Z up, exported Y up): lying belly down in the rest pose, facing -Y (+Z
in glTF), belly on z = 0, the head held up a little. Bones (unparented; the game poses each in the
model's space): hips, spine, chest, neck, head, jaw, and per side arm, fore, hand (fore-flipper:
shoulder to elbow, elbow to wrist, the blade) and thigh, foot (hind flipper). Extras on each
armature, in glTF space: `joints` (each bone's head), `length`, `height` (top of the back at rest).
"""

import math
import os
import random
import sys

import bpy  # noqa: I001 (bpy has to load before mathutils)
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import srgb  # noqa: E402
from rigged import Builder, blend, export, flat_materials, free_rig, noise3, skin  # noqa: E402

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'assets', 'sea-lions.glb')

# The cow's body lying prone, snout to tail, in body lengths: (y, half width, top z, bottom z).
# Measured off side-on and top-down photos: the head about an eighth of the length, the neck as
# long again and thick, the girth greatest across the chest just behind the fore-flippers, then a
# long taper to narrow hips and a stub of a tail.
COW = [
    (-0.492, 0.006, 0.150, 0.140),
    (-0.487, 0.014, 0.156, 0.130),
    (-0.478, 0.020, 0.160, 0.123),
    (-0.466, 0.025, 0.164, 0.119),
    (-0.453, 0.030, 0.170, 0.117),
    (-0.440, 0.036, 0.183, 0.117),
    (-0.424, 0.045, 0.198, 0.117),
    (-0.406, 0.050, 0.206, 0.116),
    (-0.387, 0.053, 0.206, 0.113),
    (-0.366, 0.053, 0.198, 0.105),
    (-0.338, 0.063, 0.190, 0.080),
    (-0.302, 0.078, 0.185, 0.054),
    (-0.260, 0.098, 0.184, 0.031),
    (-0.212, 0.117, 0.188, 0.013),
    (-0.158, 0.126, 0.191, 0.006),
    (-0.098, 0.134, 0.191, 0.002),
    (-0.032, 0.131, 0.183, 0.002),
    (0.038, 0.121, 0.169, 0.003),
    (0.108, 0.105, 0.150, 0.004),
    (0.176, 0.086, 0.128, 0.006),
    (0.240, 0.067, 0.105, 0.009),
    (0.296, 0.050, 0.083, 0.012),
    (0.342, 0.036, 0.063, 0.015),
    (0.383, 0.022, 0.047, 0.019),
    (0.418, 0.008, 0.036, 0.024),
]
# Where the joints sit, in body lengths (Blender space, forward is -y).
JOINTS = {
    'hips': ((0, 0.38, 0.040), (0, 0.12, 0.090)),
    'spine': ((0, 0.12, 0.090), (0, -0.10, 0.100)),
    'chest': ((0, -0.10, 0.100), (0, -0.27, 0.125)),
    'neck': ((0, -0.27, 0.125), (0, -0.37, 0.160)),
    'head': ((0, -0.37, 0.160), (0, -0.50, 0.150)),
    'jaw': ((0, -0.405, 0.132), (0, -0.50, 0.132)),
}
for s, side in ((1, 'L'), (-1, 'R')):
    JOINTS['arm_' + side] = ((0.07 * s, -0.175, 0.075), (0.122 * s, -0.16, 0.022))
    JOINTS['fore_' + side] = ((0.122 * s, -0.16, 0.022), (0.152 * s, -0.092, 0.007))
    JOINTS['hand_' + side] = ((0.152 * s, -0.092, 0.007), (0.29 * s, 0.10, 0.004))
    JOINTS['thigh_' + side] = ((0.028 * s, 0.30, 0.036), (0.036 * s, 0.385, 0.019))
    JOINTS['foot_' + side] = ((0.036 * s, 0.385, 0.019), (0.072 * s, 0.552, 0.004))

ALONG = [(-0.385, 'head'), (-0.335, 'neck'), (-0.25, 'neck'), (-0.17, 'chest'), (-0.15, 'chest'), (0.07, 'spine'), (0.1, 'spine'), (0.26, 'hips')]

# Coat colours by kind: back, flank, belly, throat, muzzle, nose and eye ring, flipper skin.
VARIANTS = {
    'Cow': dict(length=0.30, seed=3, coat={
        'back': '#7d6a55', 'flank': '#a98d67', 'belly': '#cdb690', 'throat': '#d6c19c', 'muzzle': '#c3aa86',
        'dark': '#3d322b', 'skin': '#2e2723', 'crown': None}),
    'Bull': dict(length=0.44, seed=5, coat={
        'back': '#4a3d33', 'flank': '#5e4c3d', 'belly': '#6f5b48', 'throat': '#66513f', 'muzzle': '#7a6650',
        'dark': '#2a221d', 'skin': '#25201c', 'crown': '#8c7558'}),
    'Pup': dict(length=0.17, seed=7, coat={
        'back': '#3a2e26', 'flank': '#4a3b30', 'belly': '#5c4a3b', 'throat': '#5e4c3c', 'muzzle': '#76614d',
        'dark': '#211b17', 'skin': '#27211d', 'crown': None}),
}


def sections(kind):
    out = []
    for y, w, top, bot in COW:
        if kind == 'Bull':
            # A massive neck and chest, the forehead a little raised in a low crest that runs back into
            # the neck (a Galapagos bull's is slight next to a Californian one's), a broader muzzle.
            neck = math.exp(-((y + 0.27) / 0.12) ** 2)
            chest = math.exp(-((y + 0.16) / 0.1) ** 2)
            w *= 1 + 0.5 * neck + 0.12 * chest
            top += 0.03 * neck + 0.012 * chest
            bot -= 0.045 * neck * (y < -0.22)
            crest = math.exp(-((y + 0.385) / (0.04 if y < -0.385 else 0.07)) ** 2)
            top += 0.006 * crest
            if y < -0.44:
                w *= 1.15
            if y > 0.0:
                # Leaner behind: the bulk is all up front.
                w *= 1 - 0.08 * min(1.0, y / 0.2)
        elif kind == 'Pup':
            # A big round head on a short neck, a short muzzle, a chubby body.
            if y < -0.3:
                k = 1.27
                cy, cz = -0.35, 0.152
                y = cy + (y - cy) * (0.92 if y < -0.44 else 1.03)
                w *= k
                top = cz + (top - cz) * k
                bot = cz + (bot - cz) * k
            else:
                w *= 1.12
                top *= 1.07
        out.append((y, w, top, bot))
    return out


def catmull(points, t):
    """Catmull-Rom through `points` (lists of numbers), t from 0 to 1 over the whole run."""
    n = len(points) - 1
    f = min(n - 1e-9, max(0.0, t * n))
    i = int(f)
    u = f - i
    p0 = points[max(i - 1, 0)]
    p1, p2 = points[i], points[i + 1]
    p3 = points[min(i + 2, n)]
    return [0.5 * ((2 * b) + (-a + c) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (-a + 3 * b - 3 * c + d) * u ** 3)
            for a, b, c, d in zip(p0, p1, p2, p3)]


def mix(a, b, t):
    t = max(0.0, min(1.0, t))
    return tuple(x + (y - x) * t for x, y in zip(a, b))


def smooth(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


# Angles round a section (0 on top, going toward +X): even steps, with two close together along
# each side of the mouth so it reads as a thin line when shut and opens up as the jaw drops.
MOUTH_A = 1.9
SIDES = 36
ANGLES = sorted({round(2 * math.pi * k / SIDES, 4) for k in range(SIDES)}
                - {round(2 * math.pi * k / SIDES, 4) for k in (11, 25)}
                | {MOUTH_A - 0.04, MOUTH_A + 0.04, 2 * math.pi - MOUTH_A - 0.04, 2 * math.pi - MOUTH_A + 0.04})


class Coat:
    """Paints a sea lion: countershaded, mottled, dark round the eyes and on the nose."""

    def __init__(self, kind, coat, seed, secs):
        self.kind = kind
        self.c = {k: srgb(v) if v else None for k, v in coat.items()}
        self.noise = noise3(seed + 11)
        self.fine = noise3(seed + 23)
        self.secs = secs
        self.eyes = []

    def body(self, p, y, ca):
        """Colour of the coat at point p (body lengths), y along, ca = cos of the angle round from the top."""
        c = self.c
        n = self.noise(p, 0.06)
        f = self.fine(p, 0.012)
        # Top to belly: the back darker, the flanks golden, the belly pale; the line wanders.
        down = (1 - ca) / 2 + 0.08 * n
        col = mix(c['back'], c['flank'], smooth(0.12, 0.42, down))
        col = mix(col, c['belly'], smooth(0.58, 0.8, down))
        # Throat and chest paler, the muzzle paler again.
        throat = smooth(-0.12, -0.32, y) * smooth(0.3, 0.8, down)
        col = mix(col, c['throat'], throat)
        if y < -0.38:
            col = mix(col, c['muzzle'], smooth(-0.42, -0.46, y) * smooth(-0.6, 0.3, -ca))
        if c['crown'] is not None:
            # A bull's crest goes paler with age.
            col = mix(col, c['crown'], 0.55 * math.exp(-((y + 0.39) / 0.04) ** 2) * smooth(0.2, 0.7, ca))
        # Eye rings: the skin round each eye is dark and bare-looking.
        for e, r in self.eyes:
            d = (p - e).length / r
            col = mix(col, c['dark'], 0.85 * smooth(1.55, 1.1, d))
        # The nose pad.
        col = mix(col, c['dark'], smooth(-0.481, -0.489, y) * smooth(-0.5, 0.2, ca))
        # Mottling and grain.
        k = 1 + 0.07 * n + 0.05 * f
        return tuple(max(0.0, x * k) for x in col)


def build_body(mb, kind, L, seed, coat):
    secs = sections(kind)
    noise = noise3(seed)
    n = 92
    rings, ys = [], []
    data = [list(s) for s in secs]
    for i in range(n + 1):
        y, w, top, bot = catmull(data, i / n)
        ys.append(y)
        cz, h = (top + bot) / 2, (top - bot) / 2
        trunk = smooth(-0.3, -0.2, y) * smooth(0.4, 0.3, y)
        ring = []
        for a in ANGLES:
            c, s = math.cos(a), math.sin(a)
            # Rounded-off box: full flanks; lying, the trunk's belly spreads flat on the sand.
            sx = math.copysign(abs(s) ** (0.85 - 0.1 * trunk * (c < 0)), s)
            sz = c if c > 0 else -(abs(c) ** (1 + 0.6 * trunk)) * 0.92
            p = Vector((w * sx, y, cz + h * sz))
            # The shoulder blades and the hips show through the coat; folds of skin round the neck
            # (deep on a bull); the lumpy, living outline.
            blade = 0.035 * math.exp(-((y + 0.15) / 0.045) ** 2) * math.exp(-((abs(s) - 0.55) / 0.25) ** 2) * (c > 0)
            hip = 0.03 * math.exp(-((y - 0.25) / 0.04) ** 2) * math.exp(-((abs(s) - 0.7) / 0.25) ** 2) * (c > -0.2)
            # Neck folds: irregular creases round the throat and the sides, not the nape.
            wob = noise(Vector((p.x * 3, y, p.z * 3)), 0.03)
            folds = (0.04 if kind == 'Bull' else 0.01) * math.exp(-((y + 0.29) / 0.075) ** 2) * (0.6 + 0.4 * wob) * math.sin(y * 210 + 2.5 * wob + 1.3) * smooth(0.6, -0.2, c)
            # Swollen whisker pads either side of the muzzle, above the mouth.
            pad = 0.16 * math.exp(-((y + 0.475) / 0.014) ** 2) * math.exp(-((abs(a - math.pi) - (math.pi - MOUTH_A) - 0.45) / 0.3) ** 2)
            k = 1 + 0.022 * noise(p, 0.05) + folds + blade + hip + pad
            p = Vector((p.x * k, y, cz + (p.z - cz) * k))
            if y > -0.25:
                p.z = max(p.z, 0.004)
            # Jaw: the lower lip and chin under the mouth line, from the hinge forward.
            lower = MOUTH_A < a < 2 * math.pi - MOUTH_A
            along = blend(y, ALONG)
            if lower and y < -0.4:
                j = min(1.0, (-0.4 - y) / 0.03)
                along = {b: v * (1 - j) for b, v in along.items()}
                along['jaw'] = along.get('jaw', 0) + j
            col = coat.body(p, y, c)
            if y < -0.442 and (abs(a - MOUTH_A) < 0.041 or abs(a - (2 * math.pi - MOUTH_A)) < 0.041):
                col = coat.c['dark']
            ring.append(mb.vert(p * L, along, col))
        rings.append(ring)
    start = mb.mark()
    mb.loft(rings, lambda i, k: 'Coat', cap_start=(Vector((0, ys[0] - 0.003, secs[0][2] - 0.004)) * L, {'head': 1.0}),
            cap_end=(Vector((0, ys[-1] + 0.004, secs[-1][3] + 0.006)) * L, {'hips': 1.0}))
    mb.colours[-1] = coat.c['back']
    mb.colours[-2] = coat.c['dark']
    mb.outward(start)
    return secs


def section_at(secs, y):
    """The body section (y, half width, top, bottom) at y, on the same curve the body is lofted along."""
    lo, hi = 0.0, 1.0
    data = [list(s) for s in secs]
    for _ in range(40):
        t = (lo + hi) / 2
        if catmull(data, t)[0] < y:
            lo = t
        else:
            hi = t
    return catmull(data, lo)


def eye_at(kind, secs):
    ey = -0.428 if kind != 'Pup' else -0.432
    _, w, top, bot = section_at(secs, ey)
    return ey, w, top, bot


def build_face(mb, kind, L, secs, coat):
    head = {'head': 1.0}
    ey, w, top, bot = eye_at(kind, secs)
    r = 0.0165 if kind == 'Pup' else 0.0135
    black, shine = srgb('#0a0807'), srgb('#f4f1ea')
    for s in (1, -1):
        # Big dark eyes, set forward and up, bulging a little, with a wet highlight.
        c = Vector((s * w * 0.66, ey, bot + (top - bot) * 0.63))
        out = Vector((s * 0.82, -0.5, 0.28)).normalized()
        side = out.cross(Vector((0, 0, 1))).normalized()
        up = side.cross(out).normalized()
        mb.paint = lambda p: black
        mb.ellipsoid(c * L, (r * 1.2 * L, r * 0.95 * L, r * 0.9 * L), head, 'Coat', rings=6, sides=10, axes=(side, up, out))
        mb.paint = lambda p: shine
        mb.ellipsoid((c + out * r * 0.78 + up * r * 0.38 + side * r * 0.3 * s) * L, (r * 0.2 * L,) * 3, head, 'Coat', rings=3, sides=5)
        mb.paint = None
        # Ears: tiny rolled flaps behind the eyes, angled back and down.
        _, ew, etop, ebot = section_at(secs, -0.374)
        e0 = Vector((s * ew * 0.86, -0.374, etop - 0.28 * (etop - ebot)))
        e1 = e0 + Vector((s * 0.01, 0.024, -0.014))
        ear = mix(coat.body(e0, -0.374, 0.3), coat.c['dark'], 0.35)
        mb.paint = lambda p, ear=ear: ear
        mb.paddle([e0 * L, (e0 + (e1 - e0) * 0.45) * L, e1 * L], [0.0058 * L, 0.005 * L, 0.0016 * L], [0.0042 * L, 0.0036 * L, 0.001 * L],
                  lambda t: head, 'Coat', Vector((s, 0, 0.3)).normalized(), sides=6)
        mb.paint = None
        # Nostrils: two dark slits on the tip of the nose, flared up and out.
        _, nw, ntop, nbot = section_at(secs, -0.489)
        mb.paint = lambda p: black
        mb.ellipsoid(Vector((s * 0.0058, -0.4915, ntop - 0.0045)) * L, (0.0036 * L, 0.0018 * L, 0.0019 * L), head, 'Coat', rings=3, sides=6)
        mb.paint = None
        whisker = srgb('#e8e0cc')
        mb.paint = lambda p: whisker
        rnd = random.Random(31 + (s > 0))
        long = 1.0 if kind != 'Pup' else 0.75
        for k in range(7):
            y = -0.481 + 0.0042 * k + rnd.uniform(-0.001, 0.001)
            _, pw, ptop, pbot = section_at(secs, y)
            root = Vector((s * pw * 0.95, y, pbot + (0.22 + 0.05 * (k % 3)) * (ptop - pbot)))
            ln = (0.05 + 0.03 * math.sin(k * 1.7) ** 2) * long
            d0 = Vector((s * 0.8, 0.45 + 0.05 * k, -0.25 - 0.06 * (k % 3))).normalized()
            pts = [root]
            d = d0.copy()
            for j in range(4):
                d = (d + Vector((0, 0.12, -0.05))).normalized()
                pts.append(pts[-1] + d * ln / 4)
            mb.paddle([p * L for p in pts], [0.0011 * L, 0.0008 * L, 0.0006 * L, 0.0004 * L, 0.0002 * L],
                      [0.0011 * L, 0.0008 * L, 0.0006 * L, 0.0004 * L, 0.0002 * L], lambda t: head, 'Coat', Vector((0, 0, 1)), sides=4)
        mb.paint = None


def flipper_weights(names):
    def f(t):
        # Shoulder to elbow, elbow to wrist, the blade.
        return blend(t, [(0.0, names[0]), (0.22, names[0]), (0.34, names[1]), (0.45, names[1]), (0.55, names[2])])
    return f


def build_flippers(mb, kind, L, coat):
    up = Vector((0, 0, 1))
    skin_c = coat.c['skin']
    fur = coat.c['flank']
    noise = coat.fine
    for s, side in ((1, 'L'), (-1, 'R')):
        sh, el = (Vector(p) for p in JOINTS['arm_' + side])
        wr = Vector(JOINTS['fore_' + side][1])
        tip = Vector(JOINTS['hand_' + side][1])
        # The arm, furred down to the wrist: thick where it leaves the chest.
        mb.paint = lambda p: mix(fur, coat.c['back'], 0.3)
        path = [sh, sh + (el - sh) * 0.6, el, el + (wr - el) * 0.5, wr + (tip - wr) * 0.04]
        mb.paddle([p * L for p in path], [w * L for w in (0.046, 0.044, 0.04, 0.036, 0.034)], [t * L for t in (0.04, 0.034, 0.026, 0.018, 0.012)],
                  lambda t, side=side: blend(t, [(0.0, 'arm_' + side), (0.4, 'arm_' + side), (0.6, 'fore_' + side)]), 'Coat', up, sides=10)
        mb.paint = None
        # The blade: a broad leathery paddle, thick along its leading edge, the digits as ridges,
        # the leading (first) digit the longest, so the tip sits forward of the middle.
        along = tip - wr
        length = along.length
        across = up.cross(along).normalized()
        lead = -1 if across.y > 0 else 1  # which end of v is the leading (forward) edge

        def blade_len(v, lead=lead):
            e = (1 - lead * v) / 2  # 0 at the leading edge, 1 at the trailing
            return length * (1 - 0.3 * e ** 1.4)

        def blade_w(u):
            return 0.058 + 0.036 * math.sin(math.pi * min(1.0, u * 1.35)) ** 0.8 - 0.05 * smooth(0.6, 1.0, u)

        def blade_t(u, v, lead=lead):
            e = (1 - lead * v) / 2
            edge = math.sqrt(max(0.0, 1 - abs(v) ** 6))
            ridge = 0.0015 * max(0.0, math.cos(v * math.pi * 2.5)) * (1 - u)
            return ((0.017 * (1 - u) ** 1.4 + 0.0024) * (1.25 - 0.55 * e) + ridge) * edge

        def blade_bow(u, v):
            return -0.006 * u * u + 0.004 * (1 - u) * (1 - v * v)

        def blade_col(u, v, top):
            col = skin_c if top else mix(skin_c, srgb('#4a4039'), 0.35)
            col = mix(fur, col, smooth(0.0, 0.12, u))
            k = 1 + 0.12 * noise(Vector((u * 3, v, s)), 0.15)
            return tuple(x * k for x in col)
        mb.slab(wr * L, along, across, up, lambda v: blade_len(v) * L, lambda u: blade_w(u) * L, lambda u, v: blade_t(u, v) * L,
                lambda t, side=side: blend(t, [(0.0, 'fore_' + side), (0.08, 'hand_' + side)]), 'Coat', nu=14, nv=8,
                bow=lambda u, v: blade_bow(u, v) * L, colour=blade_col)

        # Hind flipper: out of the rump, a fan of five long toes, the outer ones longest, each
        # past a small nail to a flap of skin, so the end is scalloped.
        a0, a1 = (Vector(p) for p in JOINTS['thigh_' + side])
        b1 = Vector(JOINTS['foot_' + side][1])
        mb.paint = lambda p: mix(fur, coat.c['back'], 0.4)
        mb.paddle([a0 * L, a1 * L, (a1 + (b1 - a1) * 0.06) * L], [0.026 * L, 0.022 * L, 0.02 * L], [0.022 * L, 0.014 * L, 0.01 * L],
                  lambda t, side=side: blend(t, [(0.0, 'thigh_' + side), (0.6, 'thigh_' + side), (1.0, 'foot_' + side)]), 'Coat', up, sides=10)
        mb.paint = None
        foot = b1 - a1
        flen = foot.length
        facross = up.cross(foot).normalized()
        toes = [-0.8, -0.4, 0.0, 0.4, 0.8]

        def foot_len(v):
            lobes = max(math.exp(-((v - t) / 0.13) ** 2) for t in toes)
            return flen * (0.86 + 0.07 * lobes + 0.07 * abs(v) ** 1.5)

        def foot_w(u):
            return 0.03 + 0.055 * smooth(0.0, 0.85, u) ** 0.8

        def foot_t(u, v):
            ridge = 0.0012 * max(0.0, math.cos((v - 0.0) * math.pi * 2.5)) * (1 - u) * (abs(v) < 0.95)
            return (0.011 * (1 - u) ** 1.3 + 0.0018 + ridge) * math.sqrt(max(0.0, 1 - abs(v) ** 8))

        def foot_col(u, v, top):
            col = mix(fur, skin_c, smooth(0.0, 0.1, u))
            k = 1 + 0.1 * noise(Vector((u * 3, v, s + 3)), 0.15)
            return tuple(x * k for x in col)
        mb.slab(a1 * L, foot, facross, up, lambda v: foot_len(v) * L, lambda u: foot_w(u) * L, lambda u, v: foot_t(u, v) * L,
                lambda t, side=side: {'foot_' + side: 1.0}, 'Coat', nu=12, nv=10, bow=lambda u, v: (0.004 * u * (1 - u) - 0.002 * u) * L,
                colour=foot_col)
        # Nails on the three middle toes, about two-thirds of the way out.
        nail = srgb('#8c8172')
        mb.paint = lambda p: nail
        fdir = foot.normalized()
        for t in toes[1:4]:
            p = a1 + fdir * (flen * 0.66) + facross * (t * foot_w(0.66) / 2) + up * (foot_t(0.66, t) / 2)
            mb.ellipsoid(p * L, (0.0028 * L, 0.0045 * L, 0.0012 * L), {'foot_' + side: 1.0}, 'Coat', rings=3, sides=6,
                         axes=(facross, fdir, up))
        mb.paint = None


def build(kind):
    v = VARIANTS[kind]
    L = v['length']
    mats = flat_materials({'Coat': (1.0, 1.0, 1.0)}, 0.75)
    for m in mats.values():
        m.name = f'{kind}{m.name}'
    rig = free_rig('SeaLion' + kind, {b: (Vector(h) * L, Vector(t) * L) for b, (h, t) in JOINTS.items()})
    mb = Builder()
    secs = sections(kind)
    coat = Coat(kind, v['coat'], v['seed'], secs)
    ey, w, top, bot = eye_at(kind, secs)
    r = 0.0165 if kind == 'Pup' else 0.0135
    coat.eyes = [(Vector((s * w * 0.8, ey, bot + (top - bot) * 0.63)), r) for s in (1, -1)]
    build_body(mb, kind, L, v['seed'], coat)
    build_face(mb, kind, L, secs, coat)
    build_flippers(mb, kind, L, coat)
    skin('SeaLion' + kind, rig, mb, mats)
    rig['length'] = L
    rig['height'] = max(s[2] for s in secs) * L
    return rig


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for kind in VARIANTS:
        build(kind)
    export(os.path.abspath(OUT))
    print('wrote', os.path.abspath(OUT), os.path.getsize(OUT), 'bytes')


if __name__ == '__main__':
    main()
