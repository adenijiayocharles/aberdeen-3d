#!/usr/bin/env bash
# Downloads the latest BODS Scotland timetable, rebuilds data/timetable.json.gz and swaps it in safely.
# The running server notices the new file within ~10 minutes (no restart needed).
# Needs: curl, python3. Schedule it, e.g. weekly (see README).
set -euo pipefail
cd "$(dirname "$0")/.."
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

echo "$(date -u +%FT%TZ) downloading GTFS..."
curl -fsSL --retry 3 --max-time 900 -o "$tmp/gtfs.zip" "https://data.bus-data.dft.gov.uk/timetable/download/gtfs-file/scotland/"
echo "$(date -u +%FT%TZ) building timetable..."
python3 -I tools/build_timetable.py "$tmp/gtfs.zip" public/stops.json "$tmp/timetable.json"

# never replace a good timetable with a broken or tiny one
python3 -I -c "import json,sys; d=json.load(open(sys.argv[1])); assert len(d['trips'])>20000 and len(d['stops'])>500, 'new timetable looks too small'" "$tmp/timetable.json"

gzip -9 -c "$tmp/timetable.json" > data/timetable.json.gz.new
mv data/timetable.json.gz.new data/timetable.json.gz       # atomic swap

echo "$(date -u +%FT%TZ) building route shapes..."
python3 -I -B tools/build_routes.py "$tmp/gtfs.zip" public/stops.json "$tmp/routes.json" "$tmp/scheduled.json"
python3 -I -c "import json,sys; d=json.load(open(sys.argv[1])); assert len(d['trips'])>1000 and len(d['shapes'])>300, 'new route data looks too small'" "$tmp/routes.json"
gzip -9 -c "$tmp/routes.json" > data/routes.json.gz.new
mv data/routes.json.gz.new data/routes.json.gz
gzip -9 -c "$tmp/scheduled.json" > data/scheduled.json.gz.new
mv data/scheduled.json.gz.new data/scheduled.json.gz
rm -f data/timetable.json                                   # a stale plain copy would be ignored anyway; keep one source of truth
echo "$(date -u +%FT%TZ) done: $(du -h data/timetable.json.gz | cut -f1) timetable in place"
