// Free NFL data from ESPN's public site API (no key). Unofficial: it can change
// without notice, so everything here fails soft and the admin can always score by hand.

import { env } from "./util.mjs";

const BASE = "https://site.api.espn.com/apis/site/v2/sports/football/nfl";
const base = () => env("ESPN_BASE") || BASE; // ESPN_BASE only for local testing

async function getJson(url) {
  const res = await fetch(url, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`ESPN ${res.status}`);
  return res.json();
}

const ymd = (d) => d.toISOString().slice(0, 10).replaceAll("-", "");

function team(c) {
  return { abbr: c.team?.abbreviation ?? "", name: c.team?.shortDisplayName || c.team?.displayName || c.team?.abbreviation || "", homeAway: c.homeAway };
}

// ESPN files games by US Eastern date and takes a whole month as dates=YYYYMM (date ranges get a 400).
const eastern = (d) => new Date(d.getTime() - 5 * 36e5);
const ym = (d) => eastern(d).toISOString().slice(0, 7).replace("-", "");

/** Upcoming NFL games (not finished) over roughly the next two months, soonest first. */
export async function upcomingGames(days = 62, now = new Date()) {
  const months = [...new Set([0, 31, 62].filter((x) => x <= days + 31).map((x) => ym(new Date(now.getTime() + x * 864e5))))];
  const pages = await Promise.all(months.map((m) => getJson(`${base()}/scoreboard?dates=${m}&limit=300`)));
  const seen = new Set();
  const until = now.getTime() + days * 864e5;
  return pages.flatMap((p) => p.events ?? [])
    .filter((e) => !seen.has(e.id) && seen.add(e.id))
    .map((e) => {
      const comp = e.competitions?.[0] ?? {};
      const cs = (comp.competitors ?? []).map(team);
      const away = cs.find((c) => c.homeAway === "away");
      const home = cs.find((c) => c.homeAway === "home");
      return {
        espnId: String(e.id),
        name: e.shortName || e.name,
        longName: e.name,
        startsAt: e.date,
        state: e.status?.type?.state ?? "pre",
        week: e.week?.number ?? null,
        seasonType: e.season?.type ?? null, // 2 = regular season, 3 = playoffs
        note: comp.notes?.[0]?.headline ?? null, // e.g. "AFC Wild Card"
        away, home,
      };
    })
    .filter((g) => g.state !== "post" && g.away && g.home && new Date(g.startsAt).getTime() < until)
    .sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
}

/** One game's status, teams, quarter scores and scoring plays. */
export async function fetchGame(espnId) {
  const data = await getJson(`${base()}/summary?event=${encodeURIComponent(espnId)}`);
  const comp = data.header?.competitions?.[0] ?? {};
  const status = comp.status ?? {};
  const cs = (comp.competitors ?? []).map((c) => ({
    ...team(c),
    score: Number(c.score ?? 0),
    linescores: (c.linescores ?? []).map((l) => Number(l.displayValue ?? l.value ?? 0)),
  }));
  // The summary leaves the period out, so while a game is on, read the live period and
  // status (in progress / end of quarter / halftime) from the scoreboard instead.
  let live = null;
  if ((status.type?.state ?? "pre") === "in" && comp.date) {
    try {
      const d = eastern(new Date(comp.date));
      const sb = await getJson(`${base()}/scoreboard?dates=${ymd(d)}&limit=300`);
      const ev = (sb.events ?? []).find((e) => String(e.id) === String(espnId));
      if (ev?.status) live = { period: Number(ev.status.period ?? 0), name: ev.status.type?.name ?? "" };
    } catch {}
  }
  return {
    espnId: String(espnId),
    note: data.header?.gameNote || comp.notes?.[0]?.headline || null, // e.g. "Super Bowl LXI", "AFC Wild Card"
    venue: data.gameInfo?.venue?.fullName || null,
    startsAt: comp.date ?? null,
    state: status.type?.state ?? "pre",          // pre | in | post
    statusName: live?.name || status.type?.name || "", // STATUS_IN_PROGRESS, STATUS_END_PERIOD, STATUS_HALFTIME, STATUS_FINAL ...
    completed: !!status.type?.completed,
    // Finished games often leave status.period empty; the box score has one entry per period played.
    period: live?.period || Math.max(Number(status.period ?? 0), ...cs.map((c) => c.linescores.length), 0),
    periodKnown: !!live?.period || (status.type?.state ?? "pre") !== "in",
    away: cs.find((c) => c.homeAway === "away"),
    home: cs.find((c) => c.homeAway === "home"),
    plays: (data.scoringPlays ?? []).map((p) => ({
      period: Number(p.period?.number ?? 0),
      type: p.scoringType?.abbreviation ?? "",   // TD | FG | SF | ...
      text: p.text ?? "",
      away: Number(p.awayScore ?? 0),
      home: Number(p.homeScore ?? 0),
    })),
  };
}

/** Only playoff titles are worth showing ("Flex Game: 1/2 or 1/3" is not). */
export const titleNote = (note) => (note && /super bowl|wild card|divisional|championship|pro bowl/i.test(note) ? note : null);
export const isSuperBowl = (note) => /super bowl/i.test(note || "");
const known = (t) => t?.abbr && t.abbr !== "TBD";

/** "Super Bowl LXI" while the teams are TBD, "AFC Wild Card: BUF @ KC" in the playoffs, "NE @ KC" otherwise. */
export function gameTitle(feed) {
  const note = titleNote(feed.note);
  if (!known(feed.away) || !known(feed.home)) return note || "Teams TBD";
  const m = isSuperBowl(note) ? `${feed.away.abbr} vs ${feed.home.abbr}` : `${feed.away.abbr} @ ${feed.home.abbr}`;
  return note ? `${note}: ${m}` : m;
}

/**
 * Which team goes across the top (the board's "afc" side). Super Bowl boards put
 * the AFC team on top, like a paper Super Bowl board; other games put the away team there.
 */
export function topSideFor(feed, superBowl) {
  if (superBowl && known(feed.home) && AFC.has(feed.home.abbr) && !AFC.has(feed.away?.abbr)) return "home";
  return "away";
}

/** Team names for the board edges; "AFC" / "NFC" (or "TBD") until the teams are set. */
export function edgeNames(feed, topSide, superBowl) {
  const top = topSide === "home" ? feed.home : feed.away, side = topSide === "home" ? feed.away : feed.home;
  return {
    top: known(top) ? top.name : superBowl ? "AFC" : "TBD",
    side: known(side) ? side.name : superBowl ? "NFC" : "TBD",
  };
}

// AFC teams, so a linked Super Bowl puts the AFC team across the top like the board says.
export const AFC = new Set(["BUF", "MIA", "NE", "NYJ", "BAL", "CIN", "CLE", "PIT", "HOU", "IND", "JAX", "TEN", "DEN", "KC", "LV", "LAC"]);

/**
 * The score log the board should have, from the feed. Same shape as score_events:
 * { kind: start|score|quarter_end|final, quarter, afc, nfc, label }, where "afc" is
 * the team across the top (topSide) and "nfc" the team down the side.
 *
 * ESPN folds the extra point into the touchdown, so a 7-point TD play becomes
 * +6 then +1, and an 8-point one +6 then +2: each is its own score change.
 * Returns { events, problem } — problem is set when the feed doesn't add up,
 * in which case nothing should be written.
 */
export function eventsFromFeed(feed, topSide = "away") {
  if (!feed || feed.state === "pre") return { events: [] };
  const sideSide = topSide === "away" ? "home" : "away";
  const top = feed[topSide], side = feed[sideSide];
  const tName = top?.abbr || "Top", sName = side?.abbr || "Side";
  const events = [{ kind: "start", quarter: 1, afc: 0, nfc: 0, label: "Kickoff 0-0" }];
  let a = 0, n = 0, q = 1;

  const endQuarter = (upTo) => {
    while (q < upTo) {
      events.push({ kind: "quarter_end", quarter: q, afc: a, nfc: n, label: q === 4 ? "End of regulation" : `End of Q${q}` });
      q++;
    }
  };

  for (const p of feed.plays) {
    if (p.period > q) endQuarter(p.period);
    const na = p[topSide], nn = p[sideSide];
    const da = na - a, dn = nn - n;
    if (da < 0 || dn < 0) return { events: [], problem: "a score went down in the feed" };
    if (!da && !dn) continue;
    const who = da ? tName : sName;
    const d = da || dn;
    if (da && dn) {
      events.push({ kind: "score", quarter: q, afc: na, nfc: nn, label: `${tName} +${da}, ${sName} +${dn}` });
    } else if (p.type === "TD" && (d === 7 || d === 8)) {
      events.push({ kind: "score", quarter: q, afc: a + (da ? 6 : 0), nfc: n + (dn ? 6 : 0), label: `${who} TD` });
      events.push({ kind: "score", quarter: q, afc: na, nfc: nn, label: `${who} ${d === 7 ? "PAT" : "2-pt"}` });
    } else {
      const what = p.type === "TD" ? "TD" : p.type === "FG" ? "FG" : d === 2 ? "safety/2-pt" : `+${d}`;
      events.push({ kind: "score", quarter: q, afc: na, nfc: nn, label: `${who} ${what}` });
    }
    a = na; n = nn;
  }

  // Which quarters are over: all of them once final; otherwise the ones before
  // the current period, plus the current one during a break or halftime.
  const breakNow = ["STATUS_END_PERIOD", "STATUS_HALFTIME"].includes(feed.statusName);
  const done = feed.state === "post" || feed.completed;
  const lastPeriod = Math.max(feed.period || 1, q);
  const endedThrough = done ? lastPeriod - 1 : feed.periodKnown === false ? q - 1 : breakNow ? feed.period : feed.period - 1;
  endQuarter(endedThrough + 1);
  if (done) events.push({ kind: "final", quarter: q, afc: a, nfc: n, label: "Final" });

  // Cross-check against the box score so a missing play never pays the wrong square.
  const totals = (c, through) => (c?.linescores ?? []).slice(0, through).reduce((s, x) => s + x, 0);
  for (const e of events) {
    if (e.kind !== "quarter_end" || !top?.linescores?.length) continue;
    if (totals(top, e.quarter) !== e.afc || totals(side, e.quarter) !== e.nfc)
      return { events: [], problem: `scoring plays don't match the box score after Q${e.quarter}` };
  }
  if (done && (top?.score !== a || side?.score !== n)) return { events: [], problem: "scoring plays don't match the final score" };
  return { events };
}
