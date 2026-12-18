// Serves the map page and proxies BODS live bus positions (keeps the BODS key server-side).
const http = require("http");
const fs = require("fs");
const path = require("path");
const { shared, cleanText } = require("./lib/feed");
const { matcher } = require("./lib/routes");
const { running } = require("./lib/scheduled");

const PORT = process.env.PORT || 4563;
const BODS_API_KEY = process.env.BODS_API_KEY;
// minLon,minLat,maxLon,maxLat around Aberdeen
const BBOX = process.env.BBOX || "-2.30,57.07,-2.00,57.23";

const tag = (s, t) => {
    const m = s.match(new RegExp(`<(?:\\w+:)?${t}>([^<]*)</(?:\\w+:)?${t}>`));
    return m ? m[1].trim() : null;
};

function parseSiri(xml) {
    const out = [];
    for (const block of xml.split(/<VehicleActivity>/).slice(1)) {
        const lon = parseFloat(tag(block, "Longitude"));
        const lat = parseFloat(tag(block, "Latitude"));
        if (isNaN(lon) || isNaN(lat)) continue;
        out.push({
            id: tag(block, "VehicleRef"),
            line: tag(block, "PublishedLineName") || tag(block, "LineRef"),
            operator: tag(block, "OperatorRef"),
            destination: cleanText(tag(block, "DestinationName")),
            bearing: parseFloat(tag(block, "Bearing")) || 0,
            recorded: tag(block, "RecordedAtTime"),
            originRef: tag(block, "OriginRef"),
            originTime: tag(block, "OriginAimedDepartureTime"),
            date: tag(block, "DataFrameRef"),
            lon,
            lat,
        });
    }
    return out;
}

// Visitors never hit BODS directly: this server polls it once per few seconds and shares the result.
const getBuses = shared(fetchBuses, { ttl: 8000 });
async function fetchBuses() {
    const url = `https://data.bus-data.dft.gov.uk/api/v1/datafeed/?boundingBox=${BBOX}&api_key=${BODS_API_KEY}`;
    let res;
    try {
        res = await fetch(url, { signal: AbortSignal.timeout(20000) });
    } catch (e) {
        const c = e.cause || e;
        throw new Error(
            `Cannot reach BODS: ${c.code || c.name} ${c.message || ""}`.trim(),
        );
    }
    if (!res.ok)
        throw new Error(`BODS responded ${res.status}`);   // not its reply: visitors see this, and it could repeat the key
    const maxAgeMs = (parseInt(process.env.MAX_AGE_MIN, 10) || 15) * 60000;
    const fresh = parseSiri(await res.text()).filter(
        (b) => !b.recorded || Date.now() - Date.parse(b.recorded) < maxAgeMs,
    );
    for (const b of fresh) {
        b.route = matchRoute(b);
        delete b.originRef, delete b.originTime, delete b.date; // only needed for matching
    }
    return fresh;
}

// Route shapes (data/routes.json.gz, built by tools/build_routes.py; optional: without it buses follow the road graph)
let ROUTES = { shapes: {} },
    matchRoute = () => null,
    routesStamp = 0;
const ROUTES_FILE = path.join(__dirname, "data", "routes.json.gz");
function loadRoutes() {
    try {
        const stamp = fs.statSync(ROUTES_FILE).mtimeMs;
        if (stamp === routesStamp) return;
        const next = JSON.parse(require("zlib").gunzipSync(fs.readFileSync(ROUTES_FILE)).toString("utf8"));
        matchRoute = matcher(next);
        ROUTES = next;
        routesStamp = stamp;
        console.log(`routes loaded: ${Object.keys(ROUTES.shapes).length} shapes`);
    } catch (e) {
        console.log("routes not (re)loaded (" + e.message + ")");
    }
}
loadRoutes();
setInterval(loadRoutes, Number(process.env.TT_CHECK_MS) || 10 * 60 * 1000).unref();

// Timetabled positions for operators with nothing in the live feed (data/scheduled.json.gz; optional)
let SCHEDULED = { services: [], trips: [] },
    scheduledStamp = 0;
const SCHEDULED_FILE = path.join(__dirname, "data", "scheduled.json.gz");
function loadScheduled() {
    try {
        const stamp = fs.statSync(SCHEDULED_FILE).mtimeMs;
        if (stamp === scheduledStamp) return;
        SCHEDULED = JSON.parse(require("zlib").gunzipSync(fs.readFileSync(SCHEDULED_FILE)).toString("utf8"));
        scheduledStamp = stamp;
        console.log(`scheduled trips loaded: ${SCHEDULED.trips.length}`);
    } catch (e) {
        console.log("scheduled trips not (re)loaded (" + e.message + ")");
    }
}
loadScheduled();
setInterval(loadScheduled, Number(process.env.TT_CHECK_MS) || 10 * 60 * 1000).unref();
async function getScheduled() {
    let live = [];
    try {
        live = await getBuses();
    } catch (e) {
        /* BODS unavailable: show the timetable for these operators anyway */
    }
    return running(SCHEDULED, new Date(), new Set(live.map((b) => b.operator)));
}

// Aircraft near Aberdeen (free adsb.lol feed; no key). Centre + radius in nautical miles.
const AIR_LAT = process.env.AIR_LAT || "57.15",
    AIR_LON = process.env.AIR_LON || "-2.10",
    AIR_NM = process.env.AIR_NM || "40";
const getAircraft = shared(fetchAircraft, { ttl: 5000 });
async function fetchAircraft() {
    let res;
    try {
        res = await fetch(
            `https://api.adsb.lol/v2/point/${AIR_LAT}/${AIR_LON}/${AIR_NM}`,
            { signal: AbortSignal.timeout(15000) },
        );
    } catch (e) {
        const c = e.cause || e;
        throw new Error(
            `Cannot reach adsb.lol: ${c.code || c.name} ${c.message || ""}`.trim(),
        );
    }
    if (!res.ok) throw new Error(`adsb.lol responded ${res.status}`);
    const j = await res.json();
    const data = (j.ac || [])
        .filter(
            (a) =>
                typeof a.lat === "number" &&
                typeof a.lon === "number" &&
                a.t !== "TWR",
        ) // drop ground stations
        .map((a) => ({
            hex: a.hex,
            callsign: (a.flight || "").trim() || a.r || a.hex,
            reg: a.r || null,
            type: a.t || null,
            lat: a.lat,
            lon: a.lon,
            altFt: typeof a.alt_baro === "number" ? a.alt_baro : 0,
            onGround: a.alt_baro === "ground",
            gs: typeof a.gs === "number" ? a.gs : 0, // knots
            track: typeof a.track === "number" ? a.track : 0,
        }));
    return data;
}

// ---- Scheduled departures (from data/timetable.json, built by tools/build_timetable.py) ----
let TT = null,
    ttStamp = 0;
const STOPS = new Map();
const TT_FILE = path.join(__dirname, "data", "timetable.json.gz"),
    TT_PLAIN = path.join(__dirname, "data", "timetable.json");
function loadTimetable() {
    try {
        const file = fs.existsSync(TT_FILE) ? TT_FILE : TT_PLAIN;
        const raw = fs.readFileSync(file),
            stamp = fs.statSync(file).mtimeMs;
        const next = JSON.parse(
            (file.endsWith(".gz")
                ? require("zlib").gunzipSync(raw)
                : raw
            ).toString("utf8"),
        );
        if (!STOPS.size)
            for (const f of JSON.parse(
                fs.readFileSync(
                    path.join(__dirname, "public", "stops.json"),
                    "utf8",
                ),
            ).features)
                STOPS.set(f.properties.code, f);
        TT = next;
        ttStamp = stamp; // swap in only once the new file has parsed fine
        console.log(
            `timetable loaded: ${TT.trips.length} trips, ${Object.keys(TT.stops).length} stops`,
        );
    } catch (e) {
        console.log(
            "timetable not (re)loaded (" +
                e.message +
                ")" +
                (TT
                    ? "; keeping the previous one"
                    : "; /api/departures disabled"),
        );
    }
}
loadTimetable();
// pick up a refreshed data/timetable.json.gz (see tools/refresh_timetable.sh) without restarting
setInterval(
    () => {
        try {
            if (fs.statSync(TT_FILE).mtimeMs !== ttStamp) loadTimetable();
        } catch (e) {
            /* file missing: keep current */
        }
    },
    Number(process.env.TT_CHECK_MS) || 10 * 60 * 1000,
).unref();

// Current date/time in the UK as { ymd: '20261218', dow: 0-6 (Mon=0), secs }
function ukClock(date) {
    const p = Object.fromEntries(
        new Intl.DateTimeFormat("en-GB", {
            timeZone: "Europe/London",
            hourCycle: "h23",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
        })
            .formatToParts(date)
            .map((x) => [x.type, x.value]),
    );
    return {
        y: +p.year,
        m: +p.month,
        d: +p.day,
        secs: +p.hour * 3600 + +p.minute * 60 + +p.second,
    };
}
function dayInfo(y, m, d, shift) {
    // the calendar day `shift` days from y-m-d
    const t = new Date(Date.UTC(y, m - 1, d + shift));
    return {
        ymd: `${t.getUTCFullYear()}${String(t.getUTCMonth() + 1).padStart(2, "0")}${String(t.getUTCDate()).padStart(2, "0")}`,
        dow: (t.getUTCDay() + 6) % 7,
    };
}
function serviceRuns(svc, day) {
    if (svc.r.includes(day.ymd)) return false;
    if (svc.a.includes(day.ymd)) return true;
    return svc.s <= day.ymd && day.ymd <= svc.e && svc.d[day.dow] === "1";
}
const hhmm = (secs) => {
    const t = ((secs % 86400) + 86400) % 86400;
    return `${String(Math.floor(t / 3600)).padStart(2, "0")}:${String(Math.floor((t % 3600) / 60)).padStart(2, "0")}`;
};
const metres = (aLon, aLat, bLon, bLat) =>
    Math.hypot((aLon - bLon) * Math.cos((aLat * Math.PI) / 180), aLat - bLat) *
    111320;

async function getDepartures(code, at) {
    const flat = TT.stops[code],
        stop = STOPS.get(code);
    if (!flat || !stop) return null;
    const now = ukClock(at),
        WINDOW = 3 * 3600,
        out = [];
    const running = {}; // service index -> bool, per day shift
    for (const shift of [-1, 0, 1]) {
        const day = dayInfo(now.y, now.m, now.d, shift);
        const offset = shift * 86400;
        for (let i = 0; i < flat.length; i += 2) {
            const when = flat[i] + offset;
            if (when < now.secs - 60 || when > now.secs + WINDOW) continue;
            const [line, dest, svc, ag] = TT.trips[flat[i + 1]];
            const key = shift + ":" + svc;
            if (running[key] === undefined)
                running[key] = serviceRuns(TT.services[svc], day);
            if (running[key])
                out.push({ when, line, dest, operator: TT.agencies[ag] });
        }
    }
    out.sort((a, b) => a.when - b.when);
    const seenDep = new Set();
    const list = out
        .filter((d) => {
            const k = `${d.when}|${d.line}|${d.dest}`;
            if (seenDep.has(k)) return false;
            seenDep.add(k);
            return true;
        })
        .slice(0, 12);
    // Nearest live bus on each line (soonest departure of the line only). Best effort: not matched to the exact trip.
    let live = [];
    try {
        live = await getBuses();
    } catch (e) {
        /* BODS unavailable: show schedule only */
    }
    const done = new Set();
    const [sLon, sLat] = stop.geometry.coordinates;
    return {
        stop: { code, ...stop.properties },
        generated: at.toISOString(),
        departures: list.map((d) => {
            const item = {
                line: d.line,
                dest: d.dest,
                operator: d.operator,
                time: hhmm(d.when),
                inMin: Math.max(0, Math.round((d.when - now.secs) / 60)),
            };
            if (!done.has(d.line)) {
                done.add(d.line);
                const near = live
                    .filter((b) => b.line === d.line)
                    .map((b) => metres(b.lon, b.lat, sLon, sLat))
                    .sort((a, b) => a - b)[0];
                if (near !== undefined && near < 4000)
                    item.nearestBusM = Math.round(near);
            }
            return item;
        }),
    };
}

// ---- Live weather (Open-Meteo, free, no key) ----
const getWeather = shared(fetchWeather, { ttl: 10 * 60000, staleFor: 60 * 60000 });
async function fetchWeather() {
    let res;
    try {
        res = await fetch(
            "https://api.open-meteo.com/v1/forecast?latitude=57.15&longitude=-2.09" +
                "&current=temperature_2m,weather_code,cloud_cover,wind_speed_10m,precipitation,is_day&timezone=UTC",
            { signal: AbortSignal.timeout(15000) },
        );
    } catch (e) {
        const c = e.cause || e;
        throw new Error(`Cannot reach Open-Meteo: ${c.code || c.name}`);
    }
    if (!res.ok) throw new Error(`Open-Meteo responded ${res.status}`);
    const c = (await res.json()).current;
    return {
        tempC: c.temperature_2m,
        code: c.weather_code,
        cloud: c.cloud_cover,
        windKmh: c.wind_speed_10m,
        precipMm: c.precipitation,
        isDay: !!c.is_day,
    };
}

const MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".json": "application/json",
    ".css": "text/css",
    ".woff2": "font/woff2",
    ".png": "image/png",
    ".svg": "image/svg+xml",
};
const PUBLIC = path.join(__dirname, "public");
const zlib = require("zlib");

function sendJson(req, res, obj, maxAge = 0) {
    const body = Buffer.from(JSON.stringify(obj));
    res.setHeader("Content-Type", "application/json");
    res.setHeader(
        "Cache-Control",
        maxAge ? `public, max-age=${maxAge}` : "no-cache",
    );
    if (
        /\bgzip\b/.test(req.headers["accept-encoding"] || "") &&
        body.length > 1024
    ) {
        res.setHeader("Content-Encoding", "gzip");
        return res.end(zlib.gzipSync(body));
    }
    res.end(body);
}

function serveStatic(req, res) {
    let rel = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (rel === "/") rel = "/index.html";
    const file = path.normalize(path.join(PUBLIC, rel));
    if (!file.startsWith(PUBLIC + path.sep)) {
        res.statusCode = 403;
        return res.end("forbidden");
    }
    const body = fs.readFileSync(file);
    if (file.endsWith(".bin.gz")) {
        // pre-compressed map data
        res.setHeader("Content-Type", "application/octet-stream");
        res.setHeader("Content-Encoding", "gzip");
    } else
        res.setHeader(
            "Content-Type",
            MIME[path.extname(file)] || "application/octet-stream",
        );
    res.setHeader(
        "Cache-Control",
        rel.startsWith("/map/") || rel.startsWith("/vendor/")
            ? "public, max-age=86400"
            : "no-cache",
    );
    res.end(body);
}

http.createServer(async (req, res) => {
    try {
        const url = req.url.split("?")[0];
        if (url === "/api/departures") {
            const u = new URL(req.url, "http://x");
            if (!TT)
                throw new Error(
                    "timetable not loaded: run tools/build_timetable.py",
                );
            const at = u.searchParams.get("at")
                ? new Date(u.searchParams.get("at"))
                : new Date(); // `at` is for testing
            const result = await getDepartures(u.searchParams.get("stop"), at);
            if (!result) {
                res.statusCode = 404;
                return sendJson(req, res, {
                    error: "no timetable for that stop",
                });
            }
            return sendJson(req, res, result);
        }
        if (url === "/api/shape") {
            const id = new URL(req.url, "http://x").searchParams.get("id");
            if (!Object.hasOwn(ROUTES.shapes, id)) {
                res.statusCode = 404;
                return sendJson(req, res, { error: "unknown route shape" });
            }
            return sendJson(req, res, ROUTES.shapes[id], 3600);
        }
        if (url === "/api/scheduled")
            return sendJson(req, res, await getScheduled());
        if (url === "/api/weather")
            return sendJson(req, res, await getWeather());
        if (url === "/api/aircraft")
            return sendJson(req, res, await getAircraft());
        if (url === "/api/buses") {
            if (!BODS_API_KEY) throw new Error("BODS_API_KEY is not set");
            return sendJson(req, res, await getBuses());
        }
        serveStatic(req, res);
    } catch (e) {
        console.error(e.message);
        res.statusCode = e.code === "ENOENT" ? 404 : 502;
        res.setHeader("Content-Type", "application/json");
        res.end(
            JSON.stringify({
                error: e.code === "ENOENT" ? "not found" : e.message,
            }),
        );
    }
}).listen(PORT, () => console.log(`http://localhost:${PORT}`));
