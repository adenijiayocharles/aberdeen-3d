"""Download named roads from Overture Maps and write public/map/streets.json (street name label positions).
usage: python3 -I tools/bake_street_names.py <download_dir>      (needs pyarrow and shapely)
"""
import json, os, sys
import pyarrow.dataset as ds, pyarrow.fs as fs, pyarrow.parquet as pq
from shapely import wkb

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(root, 'tools'))
from street_labels import anchors

BBOX = (-2.30, 57.07, -2.00, 57.23)
RANK = {'motorway': 1, 'trunk': 1, 'primary': 1, 'secondary': 1, 'tertiary': 2, 'unclassified': 2,
        'residential': 3, 'living_street': 3, 'pedestrian': 2, 'service': 4}

raw = os.path.join(sys.argv[1], 'named_segments.parquet')
if not os.path.exists(raw):
    s3 = fs.S3FileSystem(anonymous=True, region='us-west-2')
    release = sorted(i.base_name for i in s3.get_file_info(fs.FileSelector('overturemaps-us-west-2/release/')))[-1]
    print('release', release)
    data = ds.dataset(f'overturemaps-us-west-2/release/{release}/theme=transportation/type=segment/', filesystem=s3, format='parquet')
    where = ((ds.field('bbox', 'xmin') <= BBOX[2]) & (ds.field('bbox', 'xmax') >= BBOX[0]) &
             (ds.field('bbox', 'ymin') <= BBOX[3]) & (ds.field('bbox', 'ymax') >= BBOX[1]))
    pq.write_table(data.to_table(columns=['geometry', 'class', 'subtype', 'names'], filter=where), raw)

meta = json.load(open(os.path.join(root, 'public', 'map', 'meta.json')))
(lon0, lat0), kx, ky = meta['origin'], meta['kx'], meta['ky']
x0, y0, x1, y1 = meta['bounds']
segments = []
for r in pq.read_table(raw).to_pylist():
    name = (r['names'] or {}).get('primary')
    if r['subtype'] != 'road' or r['class'] not in RANK or not name:
        continue
    pts = [((lon - lon0) * kx, (lat - lat0) * ky) for lon, lat in (c[:2] for c in wkb.loads(r['geometry']).coords)]
    segments.append((name, RANK[r['class']], pts))
labels = [a for a in anchors(segments) if x0 <= a[1] <= x1 and y0 <= a[2] <= y1]
out = os.path.join(root, 'public', 'map', 'streets.json')
json.dump(labels, open(out, 'w'), separators=(',', ':'), ensure_ascii=False)
print(f'{len(segments)} named road pieces -> {len(labels)} labels, {len({a[0] for a in labels})} streets, {os.path.getsize(out) // 1024} KB')
