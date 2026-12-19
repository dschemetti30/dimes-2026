// Live and final player stat lines for the week from ESPN's public game summaries, scored for Yahoo half-PPR. No key. Cached 60s.
const TM = { LA: "LAR", WSH: "WAS", JAC: "JAX" };
const norm = (n) => (n || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/['.]/g, "").replace(/\b(jr|sr|ii|iii|iv|v)\b/g, "").replace(/[^a-z0-9]+/g, "");
const num = (x) => { const n = parseFloat(String(x).split("/")[0]); return isNaN(n) ? 0 : n; };
const frac = (x) => { const m = String(x).match(/^(\d+)\/(\d+)/); return m ? [parseInt(m[1], 10), parseInt(m[2], 10)] : [num(x), 0]; };
// Hogg Heaven: half PPR, 4-pt pass TD, +2 per 40+ yard completion, run or catch, +4 more when it is a touchdown, +3 for 300 passing / 100 rushing / 100 receiving. Big plays are counted from the play-by-play in ESPN's game summary when present; the box-score long is the fallback.
function scoreLine(l) { const big = l.pbp ? (l.p40 || 0) * 2 + (l.r40 || 0) * 2 + (l.c40 || 0) * 2 + ((l.ptd40 || 0) + (l.rtd40 || 0) + (l.rectd40 || 0)) * 4 : (l.long >= 40 ? 2 : 0) + (l.rlong >= 40 ? 2 : 0) + (l.clong >= 40 ? 2 : 0); return Math.round((l.py / 25 + l.ptd * 4 - l.int * 2 + l.ry / 10 + l.rtd * 6 + l.rec * 0.5 + l.recy / 10 + l.rectd * 6 - l.fl * 2 + l.fgpts + l.xp + big + (l.recy >= 100 ? 3 : 0) + (l.ry >= 100 ? 3 : 0) + (l.py >= 300 ? 3 : 0)) * 100) / 100; }
// Count 40+ yard plays per player from the drive-by-drive play text ("B.Purdy pass deep right to J.Jennings for 45 yards, TOUCHDOWN"). Returns true when any plays were readable.
function countBigPlays(s, players, TM) {
  const drives = [...(((s.drives || {}).previous) || []), ...(s.drives && s.drives.current ? [s.drives.current] : [])]; let any = false;
  const find = (abbr, tm) => { const m = (abbr || "").match(/^([A-Z])\.\s?(.+)$/); if (!m) return null; const ln = norm(m[2]); const ini = m[1].toLowerCase(); if (!ln) return null; const cands = Object.keys(players).filter((k) => players[k].team === tm && k.endsWith(ln)); return cands.find((k) => k.startsWith(ini)) || cands[0] || null; };
  const bump = (k, f) => { if (!k) return; players[k][f] = (players[k][f] || 0) + 1; players[k].pbp = true; };
  drives.forEach((d) => { const tm0 = (d.team && d.team.abbreviation) || ""; const tm = TM[tm0] || tm0; (d.plays || []).forEach((pl) => {
    const txt = pl.text || ""; if (/[A-Z]\.[A-Za-z'\-]+ (?:pass|left|right|up the middle|scrambles|rush|run)/.test(txt)) any = true; const yds = num(pl.statYardage); if (yds < 40 || /no play/i.test(txt) || /nullified/i.test(txt)) return;
    const td = !!pl.scoringPlay && /touchdown/i.test(txt); const name = "([A-Z]\\.[A-Za-z'\\-]+(?: (?:Jr|Sr|II|III|IV)\\.?)?)"; let m;
    if ((m = txt.match(new RegExp(name + " pass .*? to " + name)))) { const q = find(m[1], tm), r = find(m[2], tm); bump(q, "p40"); bump(r, "c40"); if (td) { bump(q, "ptd40"); bump(r, "rectd40"); } }
    else if ((m = txt.match(new RegExp(name + " (?:left|right|up the middle|middle|scrambles|rush|run)")))) { const r = find(m[1], tm); bump(r, "r40"); if (td) bump(r, "rtd40"); }
  }); });
  // Mark every player in a game with readable play-by-play, so the long-based fallback is not double counted for players with no big plays.
  if (any) Object.keys(players).forEach((k) => { const t = players[k].team; if (drives.some((d) => (TM[(d.team && d.team.abbreviation) || ""] || (d.team && d.team.abbreviation)) === t)) players[k].pbp = true; });
  return any;
}
module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*"); res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=60");
  if (req.method === "OPTIONS") return res.status(200).end();
  const week = parseInt((req.query || {}).week || "0", 10);
  try {
    const sb = await fetch(`https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?seasontype=2&dates=2026${week ? `&week=${week}` : ""}`); if (!sb.ok) throw new Error(`ESPN ${sb.status}`);
    const j = await sb.json(); const events = (j.events || []);
    const active = events.filter((e) => { const st = ((e.competitions || [])[0] || {}).status || e.status || {}; const t = st.type || {}; return t.state === "in" || t.completed; });
    const players = {}; const dst = {}; const games = [];
    await Promise.all(active.map(async (e) => {
      try {
        const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=${e.id}`); if (!r.ok) return; const s = await r.json();
        const comp = (e.competitions || [])[0] || {}; const home = (comp.competitors || []).find((x) => x.homeAway === "home") || {}, away = (comp.competitors || []).find((x) => x.homeAway === "away") || {};
        const ab = (x) => { const a = (x.team && x.team.abbreviation) || ""; return TM[a] || a; }; const H = ab(home), A = ab(away); const hs = parseInt(home.score || "0", 10), as = parseInt(away.score || "0", 10);
        const st = (comp.status || {}).type || {}; const live = st.state === "in", done = !!st.completed; const detail = st.shortDetail || "";
        games.push({ home: H, away: A, hs, as, live, done, detail });
        const teamDef = { [H]: { sack: 0, int: 0, fr: 0, td: 0, pa: as }, [A]: { sack: 0, int: 0, fr: 0, td: 0, pa: hs } };
        (s.boxscore && s.boxscore.players || []).forEach((tp) => { const T = TM[(tp.team && tp.team.abbreviation) || ""] || (tp.team && tp.team.abbreviation) || ""; (tp.statistics || []).forEach((cat) => { const labels = cat.labels || []; const idx = (l) => labels.indexOf(l);
          (cat.athletes || []).forEach((a) => { const name = a.athlete && a.athlete.displayName; if (!name) return; const k = norm(name); const st0 = a.stats || []; const g = (l) => (idx(l) >= 0 ? st0[idx(l)] : null);
            const rec = players[k] = players[k] || { name, team: T, py: 0, ptd: 0, int: 0, ry: 0, rtd: 0, rec: 0, recy: 0, rectd: 0, fl: 0, fgpts: 0, xp: 0, tgt: 0, car: 0, att: 0, live, done };
            if (cat.name === "passing") { const [c, at] = frac(g("C/ATT")); rec.att = at; rec.py = num(g("YDS")); rec.ptd = num(g("TD")); rec.int = num(g("INT")); rec.long = 0; }
            if (cat.name === "rushing") { rec.car = num(g("CAR")); rec.ry = num(g("YDS")); rec.rtd = num(g("TD")); rec.rlong = num(g("LONG")); }
            if (cat.name === "receiving") { rec.rec = num(g("REC")); rec.recy = num(g("YDS")); rec.rectd = num(g("TD")); rec.tgt = num(g("TGTS")); rec.clong = num(g("LONG")); if (num(g("LONG")) >= 40) { const qbKey = Object.keys(players).find((k) => players[k].team === T && players[k].att > 0); if (qbKey) players[qbKey].long = Math.max(players[qbKey].long || 0, num(g("LONG"))); } }
            if (cat.name === "fumbles") { rec.fl = num(g("LOST")); }
            if (cat.name === "kicking") { const [fm] = frac(g("FG")); const [xm] = frac(g("XP")); const long = num(g("LONG")); const [, fa] = frac(g("FG")); const [, xa] = frac(g("XP")); rec.fgpts = fm * 3 + (long >= 50 ? 2 : long >= 40 ? 1 : 0) - (fa - fm) * 2 - (xa - xm); rec.xp = xm; rec.fgm = fm; rec.long = long; }
            if (cat.name === "defensive" && teamDef[T]) { teamDef[T].sack += num(g("SACKS")); teamDef[T].td += num(g("TD")); }
            if (cat.name === "interceptions" && teamDef[T]) { teamDef[T].int += num(g("INT")); teamDef[T].td += num(g("TD")); }
            if (cat.name === "fumbles" && teamDef[T] && cat.name === "fumbles") { teamDef[T].fr += num(g("REC")); }
          }); }); });
        try { countBigPlays(s, players, TM); } catch (e2) { /* fall back to box-score longs */ }
        Object.keys(teamDef).forEach((t) => { const d = teamDef[t]; const pa = d.pa; const paPts = pa === 0 ? 14 : pa <= 6 ? 10 : pa <= 13 ? 7 : pa <= 20 ? 3 : pa <= 27 ? 0 : pa <= 34 ? -1 : -4; dst[t] = { ...d, pts: Math.round((d.sack + d.int * 2 + d.fr * 2 + d.td * 6 + paPts) * 100) / 100, live, done }; });
      } catch (err) { /* skip game */ }
    }));
    Object.keys(players).forEach((k) => { players[k].pts = scoreLine(players[k]); });
    res.status(200).json({ at: Date.now(), week: j.week && j.week.number, games, players, dst, note: "40+ plays and 40+ TDs counted from play-by-play when ESPN provides drives, else from box-score longs. Kicker distance tiers approximated from FG count and long; DEF fumble recoveries from the box score; safeties and blocked kicks not counted." });
  } catch (e) { res.status(500).json({ error: e.message }); }
};
