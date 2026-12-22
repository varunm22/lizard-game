"""Generate a whitetip reef shark pup (Triaenodon obesus) -> src/assets/whitetip.glb.

Run headless with the `bpy` pip package (Blender as a Python module):

    python3 assets-src/whitetip.py [out.glb]

Real size for a pup: about 0.55 m from snout to tail tip (they're born at 52 to 60 cm). A slender
shark with a broad, flat head, a short blunt snout with flaps of skin at the nostrils, small oval
eyes, the first dorsal fin set well back on the body, a big second dorsal, broad pectoral fins and a
long upper tail lobe. Grey-brown above with a few darker spots, white below, and the bright white tips
on the first dorsal fin and the upper tail lobe the species is named for. Whitetips spend the day
resting on the bottom in caves and under ledges, flooded lava tubes included, pumping water over
their gills; disturbed, they swim off with a few strong sweeps of the tail. The game does both
(src/tunnels/sharks.ts).

Painted in vertex colours (rigged.py's helpers): countershaded with a soft, wavy line between the
grey-brown back and the white belly, scattered dark spots, the gill slits, the nostril flaps and
cat-like eyes; the fins are curved blades, not flat triangles.

Conventions (Blender space, Z up, exported Y up): the shark faces -Y (+Z in glTF), lying level, its
belly on z = 0. There are no clips: the game poses the spine itself, so the bones are unparented
joints along it, `spine_0` (the head) to `spine_6` (the tail fin), and the game places each on a
curve. Extras on the armature, in glTF space: `joints` (each bone's joint, by name), `length`.
"""

import math
import os
import sys

import bpy  # noqa: I001 (bpy has to load before mathutils)
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import lerp, srgb  # noqa: E402
from rigged import Builder, export, flat_materials, free_rig, gltf_point, noise3, skin  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = sys.argv[-1] if sys.argv[-1].endswith('.glb') else os.path.join(HERE, '..', 'src', 'assets', 'whitetip.glb')

C = {
    'back': srgb('#77726a'),
    'spot': srgb('#4e4943'),
    'flank': srgb('#9d978c'),
    'belly': srgb('#ece9e2'),
    'tip': srgb('#f6f4ef'),
    'fin': srgb('#6c675f'),
    'gill': srgb('#4a4540'),
    'eye': srgb('#9aa58a'),
    'pupil': srgb('#101112'),
}

NOSE, TAIL = -0.27, 0.28
# The body's sections along it (y, half width, half height, centre z): a broad, flat head, the
# deepest point just behind the gills, tapering to a slim tail stock.
LOFT = [(-0.27, 0.012, 0.004, 0.018), (-0.265, 0.024, 0.009, 0.019), (-0.25, 0.032, 0.014, 0.021), (-0.22, 0.036, 0.019, 0.024),
        (-0.18, 0.038, 0.025, 0.027), (-0.13, 0.037, 0.029, 0.03), (-0.08, 0.034, 0.03, 0.031), (-0.02, 0.029, 0.028, 0.03),
        (0.04, 0.023, 0.024, 0.029), (0.1, 0.016, 0.018, 0.028), (0.15, 0.01, 0.012, 0.027), (0.18, 0.007, 0.009, 0.027),
        (0.2, 0.005, 0.007, 0.028)]
SPINE = [-0.22, -0.13, -0.05, 0.03, 0.1, 0.16, 0.2]

noise = noise3(5)
fine = noise3(19)


def smooth(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    t = max(0.0, min(1.0, t))
    return tuple(x + (y - x) * t for x, y in zip(a, b))


def shade(col, p, amount=0.05):
    k = 1 + amount * noise(p, 0.02) + 0.5 * amount * fine(p, 0.004)
    return tuple(x * k for x in col)


def hash2(i, j, k=0):
    h = math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453
    return h - math.floor(h)


def spots(a, b, size, radius):
    ia, ib = math.floor(a / size), math.floor(b / size)
    best, which = 9.0, 0.0
    for da in (-1, 0, 1):
        for db in (-1, 0, 1):
            ca, cb = ia + da, ib + db
            d = math.hypot(a / size - (ca + hash2(ca, cb)), b / size - (cb + hash2(ca, cb, 1)))
            if d < best:
                best, which = d, hash2(ca, cb, 2)
    return smooth(radius, radius * 0.55, best), which


def loft_at(y):
    for a, b in zip(LOFT, LOFT[1:]):
        if y <= b[0]:
            t = (y - a[0]) / (b[0] - a[0])
            return tuple(lerp(p, q, t) for p, q in zip(a[1:], b[1:]))
    return LOFT[-1][1:]


def spine_weights(y):
    """Weights between the two spine joints either side of y."""
    if y <= SPINE[0]:
        return {'spine_0': 1.0}
    for i in range(len(SPINE) - 1):
        if y <= SPINE[i + 1]:
            t = (y - SPINE[i]) / (SPINE[i + 1] - SPINE[i])
            return {f'spine_{i}': 1 - t, f'spine_{i + 1}': t}
    return {f'spine_{len(SPINE) - 1}': 1.0}


def skin_colour(p, up):
    """Countershading: grey-brown back, paler flanks, white belly along a soft wavy line; scattered
    dark spots on the back and flanks; five gill slits behind the eye."""
    line = -0.25 + 0.12 * noise(p, 0.03)
    col = mix(C['flank'], C['back'], smooth(-0.1, 0.6, up))
    col = mix(C['belly'], col, smooth(line - 0.1, line + 0.08, up))
    s, which = spots(p.y, p.x * 1.5 + p.z, 0.02, 0.22)
    col = mix(col, C['spot'], 0.7 * s * (which > 0.55) * smooth(-0.2, 0.2, up) * smooth(-0.24, -0.2, p.y) * smooth(0.18, 0.12, p.y))
    # Gill slits: thin, slightly curved dark lines on each side, high on the flank.
    for k in range(5):
        gy = -0.178 + 0.0085 * k + 0.004 * (p.z - 0.027) / 0.02
        col = mix(col, C['gill'], 0.8 * smooth(0.0016, 0.0006, abs(p.y - gy)) * smooth(-0.35, -0.1, up) * smooth(0.55, 0.3, up))
    return shade(col, p)


def build_body(mb):
    start = mb.mark()
    sides = 22
    ys = [NOSE + (LOFT[-1][0] - NOSE) * (i / 44) ** 1.1 for i in range(45)]
    rings = []
    for y in ys:
        w, h, cz = loft_at(y)
        ring = []
        for k in range(sides):
            a = 2 * math.pi * k / sides
            c = math.cos(a)
            # Flat-bellied, the head flattened and broad, a faint lateral keel at the flanks.
            z = cz + h * c * (1.0 if c > 0 else 0.72)
            x = w * math.sin(a) * (1 + 0.04 * (1 - c * c))
            p = Vector((x, y, z))
            ring.append(mb.vert(p, spine_weights(y), skin_colour(p, c)))
        rings.append(ring)
    w0, h0, cz0 = LOFT[0][1:]
    mb.loft(rings, lambda i, k: 'Body', cap_start=(Vector((0, NOSE - 0.002, cz0)), spine_weights(NOSE)), cap_end=(Vector((0, ys[-1] + 0.002, loft_at(ys[-1])[2])), spine_weights(ys[-1])))
    mb.colours[-2] = C['back']
    mb.colours[-1] = C['back']
    mb.outward(start)


def fin(mb, root, along, chord, height, thick, weights, tip_white=0.0, sweep=0.5, fall=0.3, under=False):
    """A curved fin: a blade from its root (centred at `root`, `chord` long along the body) out
    along `along` (a unit direction), swept back by `sweep`, its trailing edge curving in (`fall`);
    the outer part past `1 - tip_white` white."""
    a = Vector(along).normalized()
    back = Vector((0, 1, 0))
    out = (a + back * sweep).normalized()
    normal = out.cross(back).normalized()

    def length(v):
        e = (v + 1) / 2  # 0 leading edge, 1 trailing edge
        return height * (1 - fall * e ** 1.5)

    def width(u):
        return chord * (1 - u) ** 0.85 + 0.002

    def colour(u, v, top):
        base = mix(C['fin'], C['belly'], 0.6) if under and not top else C['fin']
        return mix(base, C['tip'], smooth(1 - tip_white - 0.03, 1 - tip_white + 0.03, u)) if tip_white else base
    mb.slab(root, out, back, normal, length, width, lambda u, v: thick * (1 - u) + 0.0008, lambda u: weights, 'Body', nu=7, nv=6,
            bow=lambda u, v: 0.004 * u * u * (1 if not under else -1) * 0.3, colour=colour)


def build_fins(mb):
    top = lambda y: loft_at(y)[2] + loft_at(y)[1]  # noqa: E731
    up = Vector((0, 0, 1))
    # First dorsal, set well back (its front over the pectorals' rear tips), bright white tip.
    fin(mb, Vector((0, -0.045, top(-0.045) - 0.004)), up, 0.058, 0.055, 0.004, spine_weights(-0.045), tip_white=0.3, sweep=0.55)
    # Second dorsal, nearly as big, plain.
    fin(mb, Vector((0, 0.103, top(0.103) - 0.003)), up, 0.036, 0.032, 0.003, spine_weights(0.103), sweep=0.5)
    # Tail: a long upper lobe, its tip white, and a small lower lobe.
    tz = loft_at(0.2)[2]
    fin(mb, Vector((0, 0.19, tz + 0.002)), Vector((0, 0.6, 1)), 0.03, 0.085, 0.003, spine_weights(0.2), tip_white=0.28, sweep=1.4, fall=0.55)
    fin(mb, Vector((0, 0.192, tz - 0.003)), Vector((0, 0.3, -1)), 0.026, 0.04, 0.0025, spine_weights(0.2), sweep=0.6, fall=0.35)
    # Pectorals: broad, swept back, held out a little down; pelvics and anal fin small.
    for s in (1, -1):
        fin(mb, Vector((0.028 * s, -0.135, 0.013)), Vector((s, 0, -0.15)), 0.05, 0.08, 0.004, spine_weights(-0.135), sweep=0.55, fall=0.35, under=True)
        fin(mb, Vector((0.014 * s, 0.035, 0.010)), Vector((s, 0, -0.12)), 0.026, 0.026, 0.003, spine_weights(0.035), sweep=0.5, under=True)
    fin(mb, Vector((0, 0.104, 0.014)), Vector((0, 0, -1)), 0.02, 0.014, 0.0022, spine_weights(0.104), sweep=0.6, under=True)


def build_head(mb):
    w = spine_weights(-0.22)
    for s in (1, -1):
        # Cat-like eyes: oval, pale greenish, a vertical slit.
        e = Vector((0.0345 * s, -0.212, 0.029))
        out = Vector((s, 0.1, 0.25)).normalized()
        axes = (Vector((0, 1, 0)), Vector((0, 0, 1)), out)
        mb.paint = lambda p: C['eye']
        mb.ellipsoid(e, (0.0048, 0.0031, 0.0018), w, 'Body', rings=4, sides=10, axes=axes)
        mb.paint = lambda p: C['pupil']
        mb.ellipsoid(e + out * 0.0012, (0.0009, 0.0026, 0.0010), w, 'Body', rings=3, sides=8, axes=axes)
        # The nostril flaps: small lobes of skin under the snout's front edge.
        mb.paint = lambda p: C['flank']
        mb.ellipsoid(Vector((0.016 * s, -0.258, 0.0125)), (0.004, 0.003, 0.0014), w, 'Body', rings=3, sides=8)
    mb.paint = None


def joints():
    out = {}
    for i, y in enumerate(SPINE):
        w, h, cz = loft_at(y)
        out[f'spine_{i}'] = Vector((0, y, cz))
    return out


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mats = flat_materials({'Body': (1.0, 1.0, 1.0)}, 0.6)
    mats['Body'].name = 'WhitetipBody'
    rig = free_rig('Whitetip', {k: (v, v + Vector((0, 0, 0.01))) for k, v in joints().items()})
    mb = Builder()
    build_body(mb)
    build_fins(mb)
    build_head(mb)
    skin('Whitetip', rig, mb, mats)
    rig['joints'] = {k: gltf_point(v) for k, v in joints().items()}
    rig['length'] = round(TAIL - NOSE, 4)
    export(os.path.abspath(OUT))
    print('wrote', os.path.abspath(OUT), os.path.getsize(OUT), 'bytes')


if __name__ == '__main__':
    main()
