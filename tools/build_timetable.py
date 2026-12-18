"""Build a compact Aberdeen timetable from the BODS Scotland GTFS zip.

usage: python3 -I build_timetable.py <gtfs.zip> <stops.json> <out.json>
Only stops listed in stops.json are kept. Stop times are streamed, so the
1.5 GB stop_times.txt never has to be unpacked.
"""
import csv, io, json, sys, zipfile
from collections import defaultdict

zip_path, stops_path, out_path = sys.argv[1:4]
want = {f['properties']['code'] for f in json.load(open(stops_path))['features']}
z = zipfile.ZipFile(zip_path)

def rows(name):
    with z.open(name) as f:
        yield from csv.DictReader(io.TextIOWrapper(f, encoding='utf-8-sig', newline=''))

def secs(t):  # "HH:MM:SS", hours may exceed 24 for after-midnight trips
    h, m, s = t.split(':')
    return int(h) * 3600 + int(m) * 60 + int(s)

# 1) stop_times: keep only rows at our stops where passengers can board
raw = defaultdict(list)          # stop -> [(secs, trip_id)]
trip_ids = set()
n = 0
with z.open('stop_times.txt') as f:
    f = io.TextIOWrapper(f, encoding='utf-8-sig', newline='')
    next(f)
    for line in f:
        n += 1
        head = line.split(',', 5)
        if head[3] not in want:
            continue
        if line.rstrip('\n').rsplit(',', 4)[1] == '1':   # pickup_type 1 = no boarding (e.g. last stop)
            continue
        raw[head[3]].append((secs(head[2] or head[1]), head[0]))
        trip_ids.add(head[0])
print(f'{n:,} stop_time rows read; {sum(map(len, raw.values())):,} kept at {len(raw)} stops')

# 2) trips -> route name, headsign, service
agencies = {r['agency_id']: r['agency_name'] for r in rows('agency.txt')}
routes = {r['route_id']: (r['route_short_name'], r['agency_id']) for r in rows('routes.txt')}
trips, service_ids = {}, set()
for r in rows('trips.txt'):
    if r['trip_id'] in trip_ids:
        trips[r['trip_id']] = (r['route_id'], r['service_id'], r['trip_headsign'])
        service_ids.add(r['service_id'])

# 3) service calendars
cal = {r['service_id']: r for r in rows('calendar.txt') if r['service_id'] in service_ids}
added, removed = defaultdict(list), defaultdict(list)
for r in rows('calendar_dates.txt'):
    if r['service_id'] in service_ids:
        (added if r['exception_type'] == '1' else removed)[r['service_id']].append(r['date'])

# 4) compact output with small integer ids
sid_index, services = {}, []
for sid in sorted(service_ids):
    c = cal.get(sid)
    sid_index[sid] = len(services)
    services.append({
        'd': ''.join(c[k] for k in ('monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday')) if c else '0000000',
        's': c['start_date'] if c else '0', 'e': c['end_date'] if c else '0',
        'a': added.get(sid, []), 'r': removed.get(sid, []),
    })
agency_list, agency_index = [], {}
trip_index, trip_table = {}, []
for tid, (rid, sid, head) in trips.items():
    name, ag = routes.get(rid, ('?', ''))
    if ag not in agency_index:
        agency_index[ag] = len(agency_list); agency_list.append(agencies.get(ag, ag))
    trip_index[tid] = len(trip_table)
    trip_table.append([name, head, sid_index[sid], agency_index[ag]])
stops_out = {}
for stop, lst in raw.items():
    lst = sorted((t, trip_index[tid]) for t, tid in lst if tid in trip_index)
    stops_out[stop] = [x for pair in lst for x in pair]   # flat [secs, trip, secs, trip, ...]
json.dump({'agencies': agency_list, 'services': services, 'trips': trip_table, 'stops': stops_out},
          open(out_path, 'w'), separators=(',', ':'))
print(f'{len(trip_table):,} trips, {len(services):,} services -> {out_path}')
