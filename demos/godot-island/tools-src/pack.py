import json, struct, sys
def enc(c):
    c = max(0.0, min(1.0, c))
    return round(255 * (12.92 * c if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055))
d = json.load(open('/home/user/scratch/island.json'))
out = sys.argv[1]
g = d['grid']
with open(out + '/terrain.bin', 'wb') as f:
    f.write(struct.pack('<iifff', g['nx'], g['nz'], g['x0'], g['z0'], g['step']))
    f.write(struct.pack('<%df' % len(d['h']), *d['h']))
    f.write(bytes(enc(c) for c in d['c']))
with open(out + '/rocks.bin', 'wb') as f:
    rocks = d['rocks']
    f.write(struct.pack('<i', len(rocks)))
    for r in rocks:
        v = r['verts']; n = len(v) // 3
        idx = r['index'] if r['index'] is not None else list(range(n))
        cols = r['colors'] if r['colors'] else [1.0] * (3 * n)
        t = r['tint']
        f.write(struct.pack('<ii', n, len(idx)))
        f.write(struct.pack('<%df' % len(v), *v))
        f.write(struct.pack('<%di' % len(idx), *idx))
        f.write(bytes(enc(cols[3 * i + k] * t[k]) for i in range(n) for k in range(3)))
with open(out + '/algae.bin', 'wb') as f:
    a = d['algae']; f.write(struct.pack('<i', len(a)))
    for p in a: f.write(struct.pack('<4f', *p))
print('ok')
