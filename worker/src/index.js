// CarbonCloud API proxy (Cloudflare Worker)
// Holds the Electricity Maps key as a secret (env.EM_API_KEY) and returns
// the 12-month mean carbon intensity in ONE response.

const DEFAULT_BASE = "https://api.electricitymaps.com";
const ZONE_RE = /^[A-Z]{2}(-[A-Z0-9]{1,6}){0,3}$/;     // e.g. FR, US-MIDA-PJM, RU-AS
const LAUNCH_RE = /^(20\d\d)-(0[1-9]|1[0-2])$/;          // e.g. 2023-07
const MAX_ZONES = 3;                                       // Russia uses 3
const BATCH = 6;                                           // parallel calls to Electricity Maps
const DAY = 86400;

function reply(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...extra },
  });
}

async function fetchSample(base, key, zone, date) {
  const url = `${base}/v3/carbon-intensity/past?zone=${encodeURIComponent(zone)}` +
              `&datetime=${encodeURIComponent(date.toISOString())}&emissionFactorType=direct`;
  try {
    const res = await fetch(url, {
      headers: { "auth-token": key },
      // best-effort edge cache for successful answers only
      cf: { cacheEverything: true, cacheTtlByStatus: { "200-299": DAY, "300-599": 0 } },
    });
    let body = null;
    try { body = await res.json(); } catch (_) {}
    if (!res.ok) return { zone, date: date.toISOString(), ci: null, error: `HTTP ${res.status}: ${(body && (body.message || body.error)) || res.statusText || "request failed"}` };
    const ci = body && body.carbonIntensity;
    if (typeof ci !== "number" || !isFinite(ci)) return { zone, date: date.toISOString(), ci: null, error: "no carbonIntensity in response" };
    return { zone, date: date.toISOString(), ci };
  } catch (e) {
    return { zone, date: date.toISOString(), ci: null, error: "network error" };
  }
}

function sampleDates(launch, now = new Date()) {
  const [, y, m] = launch.match(LAUNCH_RE).map(Number);
  const out = [];
  for (let k = 0; k < 12; k++) {
    const d = new Date(Date.UTC(y, m - 1 + k, 15, 12));
    if (d <= now) out.push(d);
  }
  return out;
}

async function handleAverage(url, env) {
  const zones = (url.searchParams.get("zones") || "").split(",").filter(Boolean);
  const launch = url.searchParams.get("launch") || "";
  if (!zones.length || zones.length > MAX_ZONES || !zones.every(z => ZONE_RE.test(z)))
    return reply({ error: "invalid zones" }, 400);
  const lm = launch.match(LAUNCH_RE);
  if (!lm || +lm[1] < 2019) return reply({ error: "invalid launch (YYYY-MM, 2019 or later)" }, 400);

  const dates = sampleDates(launch);
  if (!dates.length) return reply({ error: "launch date is in the future" }, 400);

  const jobs = [];
  for (const d of dates) for (const z of zones) jobs.push([z, d]);
  const base = env.EM_API_BASE || DEFAULT_BASE;
  const samples = [];
  for (let i = 0; i < jobs.length; i += BATCH)
    samples.push(...await Promise.all(jobs.slice(i, i + BATCH).map(([z, d]) => fetchSample(base, env.EM_API_KEY, z, d))));

  const good = samples.filter(s => s.ci !== null);
  const bad = samples.filter(s => s.ci === null);
  const mean = good.length ? good.reduce((a, s) => a + s.ci, 0) / good.length : null;
  const status = 200;
  // cache in the browser only when the result is complete
  const cache = bad.length === 0 ? { "Cache-Control": `public, max-age=${DAY}` } : { "Cache-Control": "no-store" };
  return reply({
    zones, launch, requested: jobs.length, ok: good.length, failed: bad.length,
    mean, firstError: bad.length ? bad[0].error : null, samples,
  }, status, cache);
}

async function handleZones(env) {
  const base = env.EM_API_BASE || DEFAULT_BASE;
  try {
    const res = await fetch(`${base}/v3/zones`, { headers: { "auth-token": env.EM_API_KEY } });
    if (!res.ok) return reply({ error: `HTTP ${res.status}` }, 502, { "Cache-Control": "no-store" });
    const z = await res.json();
    return reply({ zones: Object.keys(z || {}) }, 200, { "Cache-Control": `public, max-age=${DAY}` });
  } catch (e) {
    return reply({ error: "network error" }, 502, { "Cache-Control": "no-store" });
  }
}

export default {
  async fetch(request, env) {
    const allowed = (env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
    const origin = request.headers.get("Origin");
    const cors = {};
    if (origin) {
      if (!allowed.includes(origin)) return reply({ error: "origin not allowed" }, 403);
      cors["Access-Control-Allow-Origin"] = origin;
      cors["Vary"] = "Origin";
    }
    if (request.method === "OPTIONS")
      return new Response(null, { status: 204, headers: { ...cors, "Access-Control-Allow-Methods": "GET", "Access-Control-Max-Age": "86400" } });
    if (request.method !== "GET") return reply({ error: "method not allowed" }, 405, cors);
    if (!env.EM_API_KEY) return reply({ error: "server not configured" }, 500, cors);

    const url = new URL(request.url);
    let res;
    if (url.pathname === "/average") res = await handleAverage(url, env);
    else if (url.pathname === "/zones") res = await handleZones(env);
    else if (url.pathname === "/health") res = reply({ ok: true });
    else res = reply({ error: "not found" }, 404);

    const h = new Headers(res.headers);
    for (const [k, v] of Object.entries(cors)) h.set(k, v);
    return new Response(res.body, { status: res.status, headers: h });
  },
};
