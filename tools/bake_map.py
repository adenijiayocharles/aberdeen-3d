"""Bake Overture parquet files into compact binary map data for the Three.js client.
usage: python3 -I bake_map.py <overture_dir> <out_dir>
Coordinates become local metres: x = east, y = north, origin = ORIGIN.
"""
import json, math, sys
import numpy as np, pyarrow.parquet as pq, shapely
from shapely import wkb
from shapely.geometry import box

src, out = sys.argv[1:3]
ORIGIN = (-2.0943, 57.1497)           # lon, lat of the scene centre
BBOX = (-2.30, 57.07, -2.00, 57.23)
KX = math.cos(math.radians(ORIGIN[1])) * 111320.0
KY = 111320.0
def proj(lon, lat): return ((lon - ORIGIN[0]) * KX, (lat - ORIGIN[1]) * KY)
X0, Y0 = proj(BBOX[0], BBOX[1]); X1, Y1 = proj(BBOX[2], BBOX[3])
CLIP = box(X0, Y0, X1, Y1)

def to_local(g):
    c = shapely.get_coordinates(g)
    c[:, 0] = (c[:, 0] - ORIGIN[0]) * KX
    c[:, 1] = (c[:, 1] - ORIGIN[1]) * KY
    return shapely.set_coordinates(g, c)

def read(name, cols): return pq.read_table(f'{src}/{name}.parquet', columns=cols).to_pylist()

class Pack:
    def __init__(self): self.parts, self.index, self.pos = [], {}, 0
    def add(self, name, arr):
        pad = (-self.pos) % 4
        if pad: self.parts.append(b'\0' * pad); self.pos += pad
        b = np.ascontiguousarray(arr).tobytes()
        self.index[name] = {'offset': self.pos, 'length': int(arr.size), 'dtype': str(arr.dtype)}
        self.parts.append(b); self.pos += len(b)
    def save(self, path):
        open(path + '.bin', 'wb').write(b''.join(self.parts))
        json.dump(self.index, open(path + '.json', 'w'))

def polygons(g):
    if g.geom_type == 'Polygon': return [g]
    if g.geom_type == 'MultiPolygon': return list(g.geoms)
    return []

def rings_of(p):
    rs = [p.exterior] + list(p.interiors)
    return [np.asarray(r.coords, dtype=np.float32)[:-1] for r in rs]   # drop duplicate closing point

def pack_polys(items, path, extra):
    """items: list of (polygon, small_int_attrs...)"""
    pk = Pack()
    attrs = [[] for _ in extra]
    rc, rl, xy = [], [], []
    for it in items:
        p = it[0]
        rs = rings_of(p)
        rc.append(len(rs))
        for r in rs: rl.append(len(r)); xy.append(r)
        for i, v in enumerate(it[1:]): attrs[i].append(v)
    for name, a in zip(extra, attrs): pk.add(name, np.array(a, dtype=np.uint8))
    pk.add('ringCount', np.array(rc, dtype=np.uint8))
    pk.add('ringLen', np.array(rl, dtype=np.uint16))
    pk.add('xy', np.concatenate(xy).astype(np.float32))
    pk.save(path)
    return len(items), len(rl)

# ---- buildings ----
KIND = {'commercial': 1, 'retail': 1, 'office': 1, 'entertainment': 1, 'industrial': 2, 'transportation': 2, 'agricultural': 2,
        'education': 3, 'religious': 3, 'civic': 3, 'medical': 3, 'military': 3}
DEFAULT_H = {'garage': 3, 'garages': 3, 'shed': 3, 'house': 6.5, 'detached': 6.5, 'semidetached_house': 6.5, 'terrace': 7, 'apartments': 12,
             'industrial': 8, 'retail': 7, 'warehouse': 9}
items = []
for r in read('buildings', ['geometry', 'height', 'num_floors', 'class', 'subtype']):
    g = shapely.simplify(to_local(wkb.loads(r['geometry'])), 0.3)
    for p in polygons(g):
        if p.area < 14: continue
        if r['height']: h = r['height']
        elif r['num_floors']: h = r['num_floors'] * 3.3 + 1.5
        else: h = DEFAULT_H.get(r['class'], 6.0 if p.area < 200 else 9.0)
        items.append((p, int(min(255, round(h * 2))), KIND.get(r['subtype'], 0)))
print('buildings', pack_polys(items, f'{out}/buildings', ['h2', 'kind']))

# ---- water + green areas ----
AREA_KIND = {'water': 1, 'park': 2, 'recreation': 2, 'managed': 2, 'cemetery': 2, 'agriculture': 3, 'golf': 4}
items, lines = [], []
LINE_CLS = {'river': 30, 'canal': 31, 'stream': 32, 'drain': 32, 'ditch': 32}
for r in read('water', ['geometry', 'class', 'subtype']):
    g = to_local(wkb.loads(r['geometry']))
    if g.geom_type in ('LineString', 'MultiLineString'):
        for ln in (g.geoms if g.geom_type == 'MultiLineString' else [g]):
            if r['subtype'] in LINE_CLS: lines.append((ln, LINE_CLS[r['subtype']]))
        continue
    g = shapely.simplify(g.intersection(CLIP), 0.8)
    for p in polygons(g):
        if p.area > 30: items.append((p, 1))
for r in read('landuse', ['geometry', 'class', 'subtype']):
    k = AREA_KIND.get(r['subtype'])
    if not k: continue
    g = shapely.simplify(to_local(wkb.loads(r['geometry'])).intersection(CLIP), 1.0)
    for p in polygons(g):
        if p.area > 150: items.append((p, k))
print('areas', pack_polys(items, f'{out}/areas', ['kind']))

# ---- roads, rail and water lines ----
ROAD = {'motorway': 1, 'trunk': 2, 'primary': 3, 'secondary': 4, 'tertiary': 5, 'unclassified': 6, 'residential': 7,
        'living_street': 8, 'service': 9, 'track': 10, 'pedestrian': 11, 'footway': 12, 'steps': 12, 'path': 13, 'cycleway': 13, 'bridleway': 13}
segs = []
for r in read('segments', ['geometry', 'class', 'subtype']):
    if r['subtype'] == 'rail': cls = 20
    elif r['subtype'] == 'road': cls = ROAD.get(r['class'], 9)
    else: continue
    g = shapely.simplify(to_local(wkb.loads(r['geometry'])), 0.4)
    for ln in (g.geoms if g.geom_type == 'MultiLineString' else [g]):
        if ln.geom_type == 'LineString' and len(ln.coords) >= 2: segs.append((ln, cls))
for ln, cls in lines: segs.append((ln, cls))
pk = Pack()
pk.add('cls', np.array([c for _, c in segs], dtype=np.uint8))
pk.add('npts', np.array([len(l.coords) for l, _ in segs], dtype=np.uint16))
pk.add('xy', np.concatenate([np.asarray(l.coords, dtype=np.float32)[:, :2] for l, _ in segs]))
pk.save(f'{out}/roads')
print('roads', len(segs))

json.dump({'origin': ORIGIN, 'kx': KX, 'ky': KY, 'bounds': [X0, Y0, X1, Y1]}, open(f'{out}/meta.json', 'w'))
