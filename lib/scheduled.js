// Where the timetable says a bus should be, for operators that send no live positions (data/scheduled.json.gz).
const { runs } = require("./routes");

const UK = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London", hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
});

// Trips on the road at `date`: [{ id, line, operator, destination, route, times: [seconds from now, metres, ...] }]
function running(data, date, live = new Set()) {
    const p = Object.fromEntries(UK.formatToParts(date).map((x) => [x.type, +x.value]));
    const today = Date.UTC(p.year, p.month - 1, p.day), secs = p.hour * 3600 + p.minute * 60 + p.second;
    const out = [], seen = new Set();
    for (const back of [0, 1]) {
        const day = new Date(today - back * 86400000), ymd = day.toISOString().slice(0, 10).replace(/-/g, "");
        const weekday = (day.getUTCDay() + 6) % 7, now = secs + back * 86400, active = [];
        data.trips.forEach(([service, shape, line, destination, operator, times], i) => {
            if (now < times[0] || now > times[times.length - 2] || live.has(operator)) return;
            const journey = `${operator}|${line}|${shape}|${times[0]}`;
            if (seen.has(journey)) return;
            active[service] ??= runs(data.services[service], ymd, weekday);
            if (!active[service]) return;
            seen.add(journey);
            out.push({ id: `${ymd}-${i}`, line, operator, destination, route: shape, times: times.map((v, k) => (k % 2 ? v : v - now)) });
        });
    }
    return out;
}

module.exports = { running };
