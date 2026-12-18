"""Build route shapes for Aberdeen's bus trips from the BODS Scotland GTFS zip (standard library only).
usage: python3 -I tools/build_routes.py <gtfs.zip> <stops.json> <routes.json> <scheduled.json>
routes.json: a live bus is matched to a trip by operator, line number, first stop and scheduled start time.
scheduled.json: stop-by-stop timings for operators that publish no live positions, to show where a bus should be.
"""
import csv, io, json, math, sys, zipfile
from collections import defaultdict

BBOX = (-2.30, 57.07, -2.00, 57.23)
KX, KY = 60385.0, 111320.0          # metres per degree near Aberdeen
TOLERANCE = 4                       # metres a simplified shape may stray
SCHEDULED = {'SBLB', 'SCFI'}        # Stagecoach in Scotland: nothing from them reaches the live feed
ON_SHAPE = 60                       # metres: a stop further than this from the shape is not placed


def simplify(pts, tolerance):
    """Douglas-Peucker on [(lon, lat)]."""
    if len(pts) < 3:
        return pts
    keep, stack = {0, len(pts) - 1}, [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        ax, ay = pts[a][0] * KX, pts[a][1] * KY
        dx, dy = pts[b][0] * KX - ax, pts[b][1] * KY - ay
        worst, at = tolerance, None
        for i in range(a + 1, b):
            px, py = pts[i][0] * KX - ax, pts[i][1] * KY - ay
            t = max(0.0, min(1.0, (px * dx + py * dy) / (dx * dx + dy * dy or 1)))
            d = math.hypot(px - t * dx, py - t * dy)
            if d > worst:
                worst, at = d, i
        if at is not None:
            keep.add(at)
            stack += [(a, at), (at, b)]
    return [pts[i] for i in sorted(keep)]


def longest_run_inside(pts, box):
    """The longest unbroken stretch of the line inside the box, so nothing is joined across a gap."""
    best, run = [], []
    for p in pts:
        if box[0] <= p[0] <= box[2] and box[1] <= p[1] <= box[3]:
            run.append(p)
            if len(run) > len(best):
                best = run
        else:
            run = []
    return best


def distances_along(shape, stops):
    """Metres along the shape for each stop, in calling order; None where a stop is not on it."""
    pts = [(lon * KX, lat * KY) for lon, lat in shape]
    lengths = [math.dist(a, b) for a, b in zip(pts, pts[1:])]
    starts = [0.0]
    for d in lengths:
        starts.append(starts[-1] + d)
    out, at = [], 0.0
    for lon, lat in stops:
        x, y, best = lon * KX, lat * KY, None
        for i, ((ax, ay), (bx, by)) in enumerate(zip(pts, pts[1:])):
            if starts[i + 1] < at:
                continue
            dx, dy, length = bx - ax, by - ay, lengths[i]
            t = max((at - starts[i]) / (length or 1), min(1.0, ((x - ax) * dx + (y - ay) * dy) / (length * length or 1)), 0.0)
            off = math.hypot(ax + t * dx - x, ay + t * dy - y)
            if off <= ON_SHAPE and (best is None or off < best[0]):
                best = (off, starts[i] + t * length)
            elif off > ON_SHAPE and best is not None:
                break                          # past the first pass-by: a later one belongs to a later call
        out.append(None if best is None else best[1])
        if best is not None:
            at = best[1]
    return out


def timing(calls):
    """[(seconds, metres)] -> flat [s, m, ...]; calls in the same minute share one point so the bus does not jump."""
    groups = []
    for t, d in calls:
        if groups and groups[-1][0] == t:
            groups[-1][1].append(d)
        else:
            groups.append((t, [d]))
    return [v for t, ds in groups for v in (t, round(sum(ds) / len(ds)))]


def secs(t):
    h, m, s = t.split(':')
    return int(h) * 3600 + int(m) * 60 + int(s)


def main(zip_path, stops_path, out_path, scheduled_path):
    want = {f['properties']['code'] for f in json.load(open(stops_path))['features']}
    z = zipfile.ZipFile(zip_path)

    def rows(name):
        with z.open(name) as f:
            yield from csv.DictReader(io.TextIOWrapper(f, encoding='utf-8-sig', newline=''))

    nocs = {r['agency_id']: r['agency_noc'] for r in rows('agency.txt')}
    routes = {r['route_id']: (r['route_short_name'], nocs.get(r['agency_id'], '')) for r in rows('routes.txt')}
    all_trips = {r['trip_id']: (r['route_id'], r['service_id'], r['shape_id'], r['trip_headsign']) for r in rows('trips.txt')}
    timed = {t for t, r in all_trips.items() if routes[r[0]][1] in SCHEDULED}

    # 1) stop_times: each trip's first stop and departure, whether it calls in Aberdeen, and every call of the timed trips
    first, local, calls = {}, set(), defaultdict(list)
    with z.open('stop_times.txt') as f:
        f = io.TextIOWrapper(f, encoding='utf-8-sig', newline='')
        next(f)
        for line in f:
            trip, arrive, depart, stop, seq, _ = line.split(',', 5)
            seq = int(seq)
            if trip not in first or seq < first[trip][0]:
                first[trip] = (seq, stop, depart or arrive)
            if stop in want:
                local.add(trip)
            if trip in timed:
                calls[trip].append((seq, stop, depart or arrive))

    trips = [(t, r[0], r[1], r[2]) for t, r in all_trips.items() if t in local and r[2]]
    where = {r['stop_id']: (float(r['stop_lon']), float(r['stop_lat'])) for r in rows('stops.txt')}

    # 2) calendars of the services used
    used = {t[2] for t in trips}
    cal = {r['service_id']: r for r in rows('calendar.txt') if r['service_id'] in used}
    added, removed = defaultdict(list), defaultdict(list)
    for r in rows('calendar_dates.txt'):
        if r['service_id'] in used:
            (added if r['exception_type'] == '1' else removed)[r['service_id']].append(r['date'])

    # 3) shapes
    wanted_shapes = {t[3] for t in trips}
    points = defaultdict(list)
    with z.open('shapes.txt') as f:
        f = io.TextIOWrapper(f, encoding='utf-8-sig', newline='')
        next(f)
        for line in f:
            sid, lat, lon, seq, _ = line.split(',', 4)
            if sid in wanted_shapes:
                points[sid].append((int(seq), float(lon), float(lat)))
    shapes = {}
    for sid, pts in points.items():
        line = longest_run_inside([(lon, lat) for _, lon, lat in sorted(pts)], BBOX)
        if len(line) >= 2:
            shapes[sid] = [round(v, 5) for p in simplify(line, TOLERANCE) for v in p]   # flat [lon, lat, ...]

    services, index, lookup, scheduled, placed = [], {}, defaultdict(list), [], {}
    for trip, route, service, shape in trips:
        if shape not in shapes:
            continue
        if service not in index:
            c = cal.get(service)
            index[service] = len(services)
            services.append({'d': ''.join(c[k] for k in ('monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday')) if c else '0000000',
                             's': c['start_date'] if c else '0', 'e': c['end_date'] if c else '0',
                             'a': added.get(service, []), 'r': removed.get(service, [])})
        line, noc = routes[route]
        _, stop, depart = first[trip]
        entry = [index[service], shape]
        key = f'{noc}|{line}|{stop}|{secs(depart)}'
        if entry not in lookup[key]:
            lookup[key].append(entry)
        if noc in SCHEDULED:
            ordered = sorted(calls[trip])
            pattern = (shape, tuple(c[1] for c in ordered))      # trips on the same path share their distances
            if pattern not in placed:
                flat = shapes[shape]
                placed[pattern] = distances_along(list(zip(flat[::2], flat[1::2])), [where[c[1]] for c in ordered])
            points = timing([(secs(c[2]), d) for c, d in zip(ordered, placed[pattern]) if d is not None])
            if len(points) >= 4:
                scheduled.append([index[service], shape, line, all_trips[trip][3], noc, points])
    json.dump({'services': services, 'trips': lookup, 'shapes': shapes}, open(out_path, 'w'), separators=(',', ':'))
    json.dump({'services': services, 'trips': scheduled}, open(scheduled_path, 'w'), separators=(',', ':'))
    print(f'{len(lookup):,} trip keys, {len(shapes):,} shapes -> {out_path}; {len(scheduled):,} timed trips -> {scheduled_path}')


if __name__ == '__main__':
    main(*sys.argv[1:5])
