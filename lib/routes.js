// Matches a live bus to its timetabled trip, to find the road it will take (data/routes.json.gz, tools/build_routes.py).

const UK = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London", hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
});

// seconds after midnight of the timetable day `date` (YYYY-MM-DD), in UK time; after-midnight trips exceed 24 h
function serviceSeconds(iso, date) {
    const p = Object.fromEntries(UK.formatToParts(new Date(iso)).map((x) => [x.type, +x.value]));
    const days = (Date.UTC(p.year, p.month - 1, p.day) - Date.parse(date)) / 86400000;
    return days * 86400 + p.hour * 3600 + p.minute * 60 + p.second;
}

function runs(service, ymd, weekday) {
    if (service.r.includes(ymd)) return false;
    if (service.a.includes(ymd)) return true;
    return service.s <= ymd && ymd <= service.e && service.d[weekday] === "1";
}

// returns match({ operator, line, originRef, originTime, date }) -> shape id or null
function matcher(data) {
    return ({ operator, line, originRef, originTime, date }) => {
        if (!originTime || !date) return null;
        const at = serviceSeconds(originTime, date);
        const ymd = date.replace(/-/g, ""), weekday = (new Date(date).getUTCDay() + 6) % 7;
        for (const slip of [0, -60, 60, -120, 120])
            for (const [service, shape] of data.trips[`${operator}|${line}|${originRef}|${at + slip}`] || [])
                if (runs(data.services[service], ymd, weekday)) return shape;
        return null;
    };
}

module.exports = { matcher, runs };
