"""Which of our bus stops have a shelter, according to OpenStreetMap (ODbL).

Usage: python3 -I tools/bake_shelters.py <overpass.json> <stops.json> <shelters.json>
The input is an Overpass "out center" result holding highway=bus_stop nodes and public transport shelters.
Writes the codes of the sheltered stops. Stops OpenStreetMap says nothing about are left without one.
"""
import json
import math
import sys

NEAR = 15  # metres: how far a mapped stop or shelter can be from the NaPTAN position


def distance(a, b):
    return math.hypot((a[0] - b[0]) * 60385, (a[1] - b[1]) * 111320)


def position(element):
    at = element.get('center', element)
    return at['lon'], at['lat']


def sheltered(stops, elements):
    at = {s['properties']['code']: s['geometry']['coordinates'] for s in stops}

    def nearest(point):
        code = min(at, key=lambda c: distance(at[c], point), default=None)
        return code if code and distance(at[code], point) <= NEAR else None

    yes, no, huts = set(), set(), set()
    for e in elements:
        tags = e.get('tags', {})
        if tags.get('highway') == 'bus_stop':
            code = tags.get('naptan:AtcoCode')
            code = code if code in at else nearest(position(e))
            if code and tags.get('shelter') in ('yes', 'no'):
                (yes if tags['shelter'] == 'yes' else no).add(code)
        elif tags.get('amenity') == 'shelter':
            code = nearest(position(e))
            if code:
                huts.add(code)
    return sorted(yes | (huts - no))


if __name__ == '__main__':
    source, stops_file, out = sys.argv[1:]
    with open(source) as f:
        elements = json.load(f)['elements']
    with open(stops_file) as f:
        codes = sheltered(json.load(f)['features'], elements)
    with open(out, 'w') as f:
        json.dump(codes, f, separators=(',', ':'))
    print(f'{len(codes)} stops with a shelter')
