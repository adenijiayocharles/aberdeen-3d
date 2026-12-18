// Helpers for the upstream feeds the server relays.

// One upstream request shared by all visitors. Data is reused for `ttl` ms. After a failure the upstream is left alone
// for `retry` ms, and the last good data is served meanwhile if it is younger than `staleFor` ms.
function shared(fetcher, { ttl, staleFor = 120000, retry = 10000, now = Date.now }) {
    let data, at = -Infinity, error, failedAt = -Infinity, inFlight = null;
    const fallback = () => {
        if (now() - at < staleFor) return data;
        throw error;
    };
    return async () => {
        if (now() - at < ttl) return data;
        if (now() - failedAt < retry) return fallback();
        if (!inFlight)
            inFlight = fetcher()
                .then(
                    (d) => { data = d; at = now(); failedAt = -Infinity; return d; },
                    (e) => { error = e; failedAt = now(); console.error(e.message); return fallback(); },
                )
                .finally(() => { inFlight = null; });
        return inFlight;
    };
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
// BODS names arrive XML-escaped, with underscores for spaces.
const cleanText = (s) =>
    s && s.replace(/&(amp|lt|gt|quot|apos);/g, (_, e) => ENTITIES[e]).replace(/[_\s]+/g, " ").trim();

module.exports = { shared, cleanText };
