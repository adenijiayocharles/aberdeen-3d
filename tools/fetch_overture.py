"""Download Overture Maps features for the Aberdeen area into local parquet files (anonymous S3, free).
usage: python3 -I fetch_overture.py <outdir>
"""
import sys, pyarrow.dataset as ds, pyarrow.fs as fs, pyarrow.parquet as pq

BBOX = (-2.30, 57.07, -2.00, 57.23)   # minLon, minLat, maxLon, maxLat
out = sys.argv[1]
s3 = fs.S3FileSystem(anonymous=True, region='us-west-2')
rel = sorted(i.base_name for i in s3.get_file_info(fs.FileSelector('overturemaps-us-west-2/release/')))[-1]
print('release', rel)
LAYERS = {
    'buildings': ('buildings', 'building', ['id', 'geometry', 'height', 'num_floors', 'class', 'subtype']),
    'segments':  ('transportation', 'segment', ['id', 'geometry', 'class', 'subtype']),
    'water':     ('base', 'water', ['id', 'geometry', 'class', 'subtype']),
    'landuse':   ('base', 'land_use', ['id', 'geometry', 'class', 'subtype']),
}
for name, (theme, typ, cols) in LAYERS.items():
    d = ds.dataset(f'overturemaps-us-west-2/release/{rel}/theme={theme}/type={typ}/', filesystem=s3, format='parquet')
    f = ((ds.field('bbox', 'xmin') <= BBOX[2]) & (ds.field('bbox', 'xmax') >= BBOX[0]) &
         (ds.field('bbox', 'ymin') <= BBOX[3]) & (ds.field('bbox', 'ymax') >= BBOX[1]))
    t = d.to_table(columns=cols, filter=f)
    pq.write_table(t, f'{out}/{name}.parquet')
    print(name, t.num_rows, 'rows')
