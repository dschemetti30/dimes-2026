// Injury Desk feed: the official NFL injury report for every position (defenders included), ESPN's injury table for teams the official feed has not published yet, plus Sleeper's
// intraday status tags, with one snapshot per day kept in KV so the practice ladder (Wed/Thu/Fri) builds itself.
//   GET /api/injuries            -> { at, week, days:[...], p:[{t,n,pos,inj,st,pr,lad:{date:pr}}], sl:{key:{inj,st}}, sources }
//   GET /api/injuries?week=17    -> force a week
// Env: KV_REST_API_URL + KV_REST_API_TOKEN (optional; without them the ladder only has today).
const INJ = "https://github.com/nflverse/nflverse-data/releases/download/injuries/injuries_2026.csv";
const SLEEPER = "https://api.sleeper.app/v1/players/nfl";
const ESPN = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/injuries";
const ESPN_ST = { Out: "O", Doubtful: "D", Questionable: "Q", "Injured Reserve": "IR", "Physically Unable to Perform": "IR", Suspension: "O" };
const NICK = { Cardinals: "ARI", Falcons: "ATL", Ravens: "BAL", Bills: "BUF", Panthers: "CAR", Bears: "CHI", Bengals: "CIN", Browns: "CLE", Cowboys: "DAL", Broncos: "DEN", Lions: "DET", Packers: "GB", Texans: "HOU", Colts: "IND", Jaguars: "JAX", Chiefs: "KC", Raiders: "LV", Chargers: "LAC", Rams: "LAR", Dolphins: "MIA", Vikings: "MIN", Patriots: "NE", Saints: "NO", Giants: "NYG", Jets: "NYJ", Eagles: "PHI", Steelers: "PIT", "49ers": "SF", Seahawks: "SEA", Buccaneers: "TB", Titans: "TEN", Commanders: "WAS" };
const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL; const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const TM = { LA: "LAR", WSH: "WAS", JAC: "JAX" };
const PR = { "Did Not Participate In Practice": "DNP", "Limited Participation in Practice": "LP", "Full Participation in Practice": "FP" };
const ST = { Out: "O", Doubtful: "D", Questionable: "Q" };
const norm = (n) => (n || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/['.]/g, "").replace(/\b(jr|sr|ii|iii|iv|v)\b/g, "").replace(/[^a-z0-9]+/g, "");
async function kv(cmd, body) { if (!URL_ || !TOKEN) return null; const r = await fetch(`${URL_}/${cmd}`, { method: body != null ? "POST" : "GET", headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" }, body: body != null ? body : undefined }); if (!r.ok) throw new Error(`store ${r.status}`); return r.json(); }
function parseCsv(text) { const rows = []; let row = [], field = "", q = false; for (let i = 0; i < text.length; i++) { const c = text[i]; if (q) { if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += c; } else if (c === '"') q = true; else if (c === ",") { row.push(field); field = ""; } else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; } else if (c !== "\r") field += c; } if (field.length || row.length) { row.push(field); rows.push(row); } const hdr = rows.shift(); return rows.filter((r) => r.length > 1).map((r) => Object.fromEntries(hdr.map((h, i) => [h, r[i]]))); }
// NFL days run on US Eastern time; the snapshot date follows it so a late Wednesday report is still "Wednesday".
const etDate = (ms) => new Date(ms - 5 * 3600e3).toISOString().slice(0, 10);
module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*"); res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "s-maxage=1800, stale-while-revalidate=900");
  if (req.method === "OPTIONS") return res.status(200).end();
  const out = { at: Date.now(), sources: [], p: [], days: [], sl: {} };
  let rows = [];
  try {
    const r = await fetch(INJ); if (!r.ok) throw new Error(`nflverse ${r.status}`);
    rows = parseCsv(await r.text()).filter((x) => x.season_type === "REG"); out.sources.push("NFL official injury report (nflverse)");
  } catch (e) { out.error = e.message; return res.status(200).json(out); }
  const wk = parseInt(req.query && req.query.week, 10) || Math.max(0, ...rows.map((x) => parseInt(x.week || "0", 10) || 0)); out.week = wk;
  const snap = {};
  rows.filter((x) => (parseInt(x.week || "0", 10) || 0) === wk).forEach((x) => {
    const t = TM[x.team] || x.team; const k = `${t}|${x.full_name}`; let inj = x.report_primary_injury || x.practice_primary_injury || ""; const sec = x.report_secondary_injury || x.practice_secondary_injury; if (sec) inj += `, ${sec}`;
    snap[k] = { t, n: x.full_name, pos: x.position, inj, st: ST[x.report_status] || x.report_status || "", pr: PR[x.practice_status] || x.practice_status || "", gsis: x.gsis_id };
  });
  // ESPN's injury table covers all 32 teams the same day (status and injury type, no practice column); it fills teams
  // the official feed has not published yet and never overrides an official row.
  try {
    const r = await fetch(ESPN, { headers: { "User-Agent": "Mozilla/5.0" } }); if (r.ok) { const j = await r.json(); let added = 0;
      (j.injuries || []).forEach((team) => { const t0 = team.abbreviation || (team.team && team.team.abbreviation) || NICK[(team.displayName || "").split(" ").pop()] || ""; const t = TM[t0] || t0; if (!t) return;
        (team.injuries || []).forEach((x) => { const a = x.athlete || {}; const n = a.displayName || a.fullName; if (!n) return; const k = `${t}|${n}`; if (snap[k]) return; const d = x.details || {}; const st = ESPN_ST[x.status] || ""; if (!st && !/day-to-day/i.test(x.status || "")) return;
          snap[k] = { t, n, pos: (a.position && a.position.abbreviation) || "", inj: [d.type, d.detail].filter(Boolean).join(" ").trim() || (x.type && x.type.description) || "", st, pr: "", espn: true, dtd: /day-to-day/i.test(x.status || "") || undefined, ret: d.returnDate || undefined }; added++; }); });
      out.sources.push(`ESPN injury table (${added} rows)`); }
  } catch (e) { out.espnError = e.message; }
  // daily snapshots -> ladder
  const today = etDate(Date.now()); const key = `dimes:inj:w${wk}`; let hist = {};
  try { const j = await kv(`get/${key}`); if (j && j.result) hist = typeof j.result === "string" ? JSON.parse(j.result) : j.result; } catch (e) { out.kvError = e.message; }
  hist[today] = Object.fromEntries(Object.entries(snap).map(([k, v]) => [k, v.pr || (v.st ? `-${v.st}` : "")]));
  try { await kv(`set/${key}`, JSON.stringify(hist)); } catch (e) { out.kvError = e.message; }
  const days = Object.keys(hist).sort(); out.days = days;
  const ladOf = (k) => { const o = {}; days.forEach((d) => { if (hist[d] && hist[d][k] != null) o[d] = hist[d][k]; }); return o; };
  out.p = Object.values(snap).map((v) => ({ ...v, lad: ladOf(`${v.t}|${v.n}`) }));
  // players who were on the report earlier this week and cleared off it today
  const seen = new Set(Object.keys(snap));
  days.forEach((d) => { Object.keys(hist[d] || {}).forEach((k) => { if (seen.has(k)) return; seen.add(k); const [t, n] = k.split("|"); out.p.push({ t, n, pos: "", inj: "", st: "", pr: "", gone: true, lad: ladOf(k) }); }); });
  // Sleeper overlay: intraday tags (Out, IR, Doubtful, Questionable) for everyone, keyed by team|name so defenders match too
  try {
    const r = await fetch(SLEEPER); if (r.ok) { const all = await r.json(); const want = new Set(out.p.map((x) => `${x.t}|${norm(x.n)}`));
      Object.keys(all).forEach((id) => { const p = all[id]; if (!p || !p.team) return; const t = TM[p.team] || p.team; const k = `${t}|${norm(p.full_name || `${p.first_name} ${p.last_name}`)}`; const tagged = p.injury_status || (p.status && !/^Active/i.test(p.status)); if (!want.has(k) && !tagged) return; if (!tagged && !want.has(k)) return; out.sl[k] = { inj: p.injury_status || null, st: p.status || null, part: p.injury_body_part || null, pos: p.position || null, name: p.full_name || null, nu: p.news_updated || null }; });
      out.sources.push("Sleeper status tags"); }
  } catch (e) { out.sleeperError = e.message; }
  res.status(200).json(out);
};
