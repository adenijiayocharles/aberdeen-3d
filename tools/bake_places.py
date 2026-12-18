"""Download places (shops, food, landmarks) from Overture Maps and write public/map/places.json.
usage: python3 -I tools/bake_places.py <download_dir>      (needs pyarrow and shapely)
"""
import json, os, sys
import pyarrow.dataset as ds, pyarrow.fs as fs, pyarrow.parquet as pq
from shapely import wkb

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(root, 'tools'))
from place_filter import select

BBOX = (-2.30, 57.07, -2.00, 57.23)
# Picked by hand: the data's own categories are too unreliable to find landmarks. {name in the data: name to show}
LANDMARKS = {n: n for n in [
    'Aberdeen Art Gallery', 'Aberdeen Maritime Museum', 'Aberdeen Central Library', 'Aberdeen Arts Centre',
    'Aberdeen Railway Station', 'Aberdeen International Airport', 'Aberdeen Royal Infirmary', "Royal Aberdeen Children's Hospital",
    'Royal Cornhill Hospital', 'Woodend Hospital', 'University of Aberdeen', 'Robert Gordon University', 'North East Scotland College',
    "King's College", "St Machar's Cathedral", "Provost Skene's House", 'Music Hall', "His Majesty's Theatre", 'Beach Ballroom',
    'Pittodrie Stadium', 'Aberdeen Sports Village', 'Linx Ice Arena', 'Codonas', 'Duthie Park', 'David Welch Winter Gardens',
    'Hazlehead Park', 'Seaton Park', 'Girdle Ness Lighthouse']}
LANDMARKS.update({'Marischal College Customer Service Centre': 'Marischal College', 'Bon Accord Aberdeen': 'Bon Accord Centre',
                  'Union Square Shopping Centre Aberdeen, Scotland': 'Union Square', 'TECA': 'P&J Live'})

raw = os.path.join(sys.argv[1], 'places.parquet')
if not os.path.exists(raw):
    s3 = fs.S3FileSystem(anonymous=True, region='us-west-2')
    release = sorted(i.base_name for i in s3.get_file_info(fs.FileSelector('overturemaps-us-west-2/release/')))[-1]
    print('release', release)
    data = ds.dataset(f'overturemaps-us-west-2/release/{release}/theme=places/type=place/', filesystem=s3, format='parquet')
    where = ((ds.field('bbox', 'xmin') <= BBOX[2]) & (ds.field('bbox', 'xmax') >= BBOX[0]) &
             (ds.field('bbox', 'ymin') <= BBOX[3]) & (ds.field('bbox', 'ymax') >= BBOX[1]))
    pq.write_table(data.to_table(columns=['geometry', 'names', 'basic_category', 'confidence', 'addresses', 'operating_status'], filter=where), raw)

meta = json.load(open(os.path.join(root, 'public', 'map', 'meta.json')))
(lon0, lat0), kx, ky = meta['origin'], meta['kx'], meta['ky']
x0, y0, x1, y1 = meta['bounds']
places = []
for r in pq.read_table(raw).to_pylist():
    name = (r['names'] or {}).get('primary')
    if not name:
        continue
    point = wkb.loads(r['geometry'])
    x, y = (point.x - lon0) * kx, (point.y - lat0) * ky
    if x0 <= x <= x1 and y0 <= y <= y1:
        a = (r['addresses'] or [{}])[0]
        places.append({'name': name, 'category': r['basic_category'], 'x': x, 'y': y, 'confidence': r['confidence'],
                       'status': r['operating_status'], 'address': ', '.join(v for v in (a.get('freeform'), a.get('postcode')) if v)})
chosen = select(places, LANDMARKS)
out = os.path.join(root, 'public', 'map', 'places.json')
json.dump(chosen, open(out, 'w'), separators=(',', ':'), ensure_ascii=False)
shown = {c[0] for c in chosen if c[4] == 1}
print(f'{len(places)} places -> {len(chosen)} labels, {os.path.getsize(out) // 1024} KB')
print('landmarks:', len(shown), 'missing:', sorted(set(LANDMARKS.values()) - shown))
