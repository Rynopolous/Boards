import { test } from "node:test";
import assert from "node:assert/strict";
import { eventsFromFeed } from "../lib/espn.mjs";
import { computePayouts, winningSquare } from "../lib/game.mjs";

const feed = (over) => ({
  state: "post", statusName: "STATUS_FINAL", completed: true, period: 4,
  away: { abbr: "NE", score: 0, linescores: [] }, home: { abbr: "KC", score: 0, linescores: [] }, plays: [], ...over,
});

test("feed: TD+PAT splits into two score changes; quarters and final line up", () => {
  const f = feed({
    away: { abbr: "NE", score: 10, linescores: [7, 0, 3, 0] },
    home: { abbr: "KC", score: 8, linescores: [0, 8, 0, 0] },
    plays: [
      { period: 1, type: "TD", away: 7, home: 0 },
      { period: 2, type: "TD", away: 7, home: 8 },     // TD + 2-pt
      { period: 3, type: "FG", away: 10, home: 8 },
    ],
  });
  const { events, problem } = eventsFromFeed(f, "away");
  assert.equal(problem, undefined);
  assert.deepEqual(events.map((e) => [e.kind, e.quarter, e.afc, e.nfc]), [
    ["start", 1, 0, 0],
    ["score", 1, 6, 0], ["score", 1, 7, 0],
    ["quarter_end", 1, 7, 0],
    ["score", 2, 7, 6], ["score", 2, 7, 8],
    ["quarter_end", 2, 7, 8],
    ["score", 3, 10, 8],
    ["quarter_end", 3, 10, 8],
    ["final", 4, 10, 8],
  ]);
});

test("feed: real BAL @ PIT 13-13 OT game (Dec 2026)", () => {
  const f = feed({
    period: 5,
    away: { abbr: "BAL", score: 13, linescores: [0, 7, 0, 6, 0] },
    home: { abbr: "PIT", score: 13, linescores: [0, 10, 0, 3, 0] },
    plays: [
      { period: 2, type: "FG", away: 0, home: 3 },
      { period: 2, type: "TD", away: 7, home: 3 },
      { period: 2, type: "TD", away: 7, home: 10 },
      { period: 4, type: "FG", away: 10, home: 10 },
      { period: 4, type: "FG", away: 10, home: 13 },
      { period: 4, type: "FG", away: 13, home: 13 },
    ],
  });
  const { events, problem } = eventsFromFeed(f, "away");
  assert.equal(problem, undefined);
  const q = events.filter((e) => e.kind !== "score").map((e) => [e.kind, e.quarter, e.afc, e.nfc]);
  assert.deepEqual(q, [["start", 1, 0, 0], ["quarter_end", 1, 0, 0], ["quarter_end", 2, 7, 10], ["quarter_end", 3, 7, 10], ["quarter_end", 4, 13, 13], ["final", 5, 13, 13]]);
  assert.equal(events.filter((e) => e.kind === "score").length, 8); // FG, TD, PAT, TD, PAT, FG, FG, FG
});

test("feed: in progress, halftime ends Q2 but not Q3; mismatch with box score stops it", () => {
  const live = feed({ state: "in", completed: false, statusName: "STATUS_HALFTIME", period: 2,
    away: { abbr: "NE", score: 3, linescores: [3, 0] }, home: { abbr: "KC", score: 0, linescores: [0, 0] },
    plays: [{ period: 1, type: "FG", away: 3, home: 0 }] });
  const r = eventsFromFeed(live, "away");
  assert.deepEqual(r.events.filter((e) => e.kind === "quarter_end").map((e) => e.quarter), [1, 2]);
  assert.ok(!r.events.some((e) => e.kind === "final"));
  const bad = { ...live, away: { ...live.away, linescores: [0, 3] } };
  assert.ok(eventsFromFeed(bad, "away").problem);
  assert.deepEqual(eventsFromFeed(feed({ state: "pre" })).events, []);
});

test("25-square board: two digits per row/column, quarter-percent payouts", () => {
  const ident = { afc: [0,1,2,3,4,5,6,7,8,9], nfc: [0,1,2,3,4,5,6,7,8,9] };
  const numbers = { 1: ident, 2: ident, 3: ident, 4: ident };
  assert.equal(winningSquare(numbers, 1, 7, 3, 25), 1 * 10 + 3);   // nfc 3 -> row 1, afc 7 -> col 3
  assert.equal(winningSquare(numbers, 1, 0, 9, 25), 4 * 10 + 0);
  let id = 0;
  const ev = (kind, quarter, afc, nfc) => ({ id: ++id, kind, quarter, afc, nfc });
  const r = computePayouts({
    events: [ev("start", 1, 0, 0), ev("score", 1, 7, 0), ev("quarter_end", 1, 7, 0), ev("quarter_end", 2, 7, 0), ev("quarter_end", 3, 7, 0), ev("final", 4, 7, 0)],
    numbers, soldCount: 25, ownerOf: () => ({ name: "x" }), size: 25, priceCents: 2000, perScoreCents: 0, quarterCents: [10000, 15000, 10000],
  });
  assert.deepEqual(r.lines.map((l) => [l.type, l.amountCents]), [["quarter", 10000], ["quarter", 15000], ["quarter", 10000], ["final", 15000]]);
  assert.equal(r.potCents, 50000);
});

test("hold rule: 48h, cut off 48h before kickoff, 2h after that, never past kickoff", async () => {
  const { holdExpiry } = await import("../lib/util.mjs");
  const H = 36e5, now = new Date("2027-01-01T12:00:00Z");
  const at = (h) => new Date(now.getTime() + h * H).toISOString();
  const hrs = (d) => (d.getTime() - now.getTime()) / H;
  assert.equal(hrs(holdExpiry(null, now)), 48);
  assert.equal(hrs(holdExpiry(at(200), now)), 48);       // kickoff far off
  assert.equal(hrs(holdExpiry(at(60), now)), 12);        // cut off at kickoff - 48h
  assert.equal(hrs(holdExpiry(at(30), now)), 2);         // inside the last 48h
  assert.equal(hrs(holdExpiry(at(1), now)), 1);          // never past kickoff
});
