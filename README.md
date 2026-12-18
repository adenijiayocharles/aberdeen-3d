# Aberdeen Live

A live 3D map of Aberdeen in Three.js: every bus (snapped to real streets), nearby aircraft, real weather,
and a sky that follows the sun. **No map API, no per-view quota**: the map is baked into static files and
the live feeds are fetched once by the server and shared with every visitor.

## Run it

```bash
BODS_API_KEY=your_bods_key node server.js        # Node 18+, no npm install needed
# or keep the key in a .env file (gitignored): node --env-file=.env server.js   (Node 20.6+)
# open http://localhost:4563
npm test                                         # Node 20.6+
```

| Variable | Meaning |
|---|---|
| `BODS_API_KEY` | Free key from the Bus Open Data Service (required for live buses) |
| `PORT` | Port to listen on (default 4563) |
| `BBOX`, `AIR_LAT`, `AIR_LON`, `AIR_NM`, `MAX_AGE_MIN` | Optional tuning (bus area, aircraft centre/radius, hide buses older than N minutes) |

Keep the key in the server's environment, never in the web files.

## URL options (for previews)

* `?sim=2026-06-21T12:00:00Z` start at another moment, `&speed=600` fast-forward time (watch day turn to night)
* `?wx=65` force a weather code (65 = heavy rain, 71 = snow, 45 = fog)
* `?roofs=0` show plain flat-topped blocks. By default small buildings get pitched roofs estimated from their footprints (not measured) and granite colours
* `?q=low` skip the glow effect on slow machines, `?debug` show FPS

## Where the data comes from

| What | Source | Notes |
|---|---|---|
| Buildings, roads, rail, water, parks | Overture Maps Foundation (© OpenStreetMap contributors) | baked by `tools/fetch_overture.py` + `tools/bake_map.py` into `public/map/` |
| Live buses, timetable | Bus Open Data Service (Open Government Licence) | live feed polled every ~10 s on the server; timetable in `data/timetable.json.gz` (rebuild with `tools/build_timetable.py` every few weeks) |
| Route shapes | BODS GTFS (Open Government Licence) | `data/routes.json.gz` |
| Scheduled positions | BODS GTFS | `data/scheduled.json.gz` |
| Bus stops | NaPTAN (DfT) | `public/stops.json` |
| Bus shelters | © OpenStreetMap contributors (ODbL) | `public/map/shelters.json`: codes of the stops mapped as having one |
| Aircraft | adsb.lol (ODbL) | free, no key |
| Weather | Open-Meteo (CC BY 4.0, attribution shown on the page) | cached 10 min |

## Bus positions

Reports are typically about 25 s old when they arrive. Once a bus has reported twice, the page estimates its speed and
moves it along the road to where it should be now (at most 40 s ahead), correcting at each new report
(`public/js/motion.js`). Where a bus can be matched to its timetabled trip (operator, line, first stop, start time), it is
moved along that trip's route shape, and clicking it draws the route; otherwise it follows the road network. Untick "snap buses to roads & predict movement" to see raw reports.

Click a bus and **Follow this bus** to ride in it: drag to look around, and press Esc or **Get off** to return to the map
(`public/js/ride.js`). On First Aberdeen double-deckers, told apart by fleet number, you sit at the front upstairs.

The **show** menu filters to one line: only its buses, with the routes they are on. Lines listed are those with a bus reporting now.

Stagecoach sends no live positions in Scotland, so its buses are shown where the timetable says they should be: pale and see-through,
with dashed number tags. They do not reflect delays or cancellations (`data/scheduled.json.gz`, built by
`tools/build_routes.py`; the operators are listed there in `SCHEDULED`).

## Rebuilding the data

```bash
pip install pyarrow shapely numpy
python3 -I tools/fetch_overture.py /tmp/overture                    # downloads Overture layers for Aberdeen
python3 -I tools/bake_map.py /tmp/overture data                     # writes the compact map files
gzip -kf9 data/*.bin && cp data/*.bin.gz data/*.json public/map/
# timetable: download the BODS Scotland GTFS zip, then
python3 -I tools/build_timetable.py scotland.zip public/stops.json data/timetable.json && gzip -kf9 data/timetable.json
```

Street names are baked separately: `python3 -I tools/bake_street_names.py <download_dir>` (needs `pyarrow` and `shapely`)
writes `public/map/streets.json`. Its test: `cd tools && python3 test_street_labels.py`.

Shops, food, hotels and landmarks: `python3 -I tools/bake_places.py <download_dir>` writes `public/map/places.json`.

Bus shelters: save the result of this query from https://overpass-api.de/api/interpreter (one request is enough), then
`python3 -I tools/bake_shelters.py overpass.json public/stops.json public/map/shelters.json`.

```
[out:json];(node[highway=bus_stop](57.0685,-2.3007,57.2319,-2.0579);
nwr[amenity=shelter][shelter_type=public_transport](57.0685,-2.3007,57.2319,-2.0579););out center;
```
Landmarks are a hand-picked list in that script. Test: `cd tools && python3 test_place_filter.py`.

## Keeping the timetable fresh (automatic)

`tools/refresh_timetable.sh` downloads the latest BODS Scotland timetable, rebuilds it and the route shapes
(`data/routes.json.gz`, `tools/build_routes.py`), checks it is sane and swaps it in
atomically (about 40 seconds, needs `curl` and `python3`). The running server notices the new file within 10 minutes, so no restart is needed.
If a download or build fails, the old timetable stays in place.

Run it weekly with cron (`crontab -e`), using your real folder path:

```
17 4 * * 1  cd /path/to/aberdeen-3d && ./tools/refresh_timetable.sh >> refresh.log 2>&1
```

No cron (for example on a hosting platform)? Use that platform's scheduled-job feature to run the same script, or run it
from a systemd timer.

## Public hosting notes

* The server shares one BODS request every ~8 s and one adsb.lol request every 5 s across all visitors, so traffic
  does not increase upstream load. Put it behind a reverse proxy/CDN (Cloudflare, nginx) for TLS and caching of `/map/*` and `/vendor/*`.
* BODS and adsb.lol terms apply to the data; keep the attribution line on the page.
* Third-party libraries are bundled (`public/vendor/three`, MIT licence): nothing is loaded from a CDN.
