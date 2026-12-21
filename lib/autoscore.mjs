// Keeps each linked game's score log in step with the free ESPN feed.
import { housekeeping, q, tx } from "./db.mjs";
import { drawNumbers } from "./game.mjs";
import { edgeNames, eventsFromFeed, fetchGame, gameTitle, isSuperBowl, topSideFor } from "./espn.mjs";
import { notifyAdmins } from "./notify.mjs";
import { boardView, loadCore } from "./snapshot.mjs";
import { siteUrl } from "./util.mjs";

const same = (x, y) => x.kind === y.kind && x.quarter === y.quarter && x.afc === y.afc && x.nfc === y.nfc;
const money = (c) => `$${(c / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

/** Games worth checking now: auto on, linked, kicked off (or about to), not final. */
async function dueGames() {
  return q(
    `SELECT g.* FROM games g
      WHERE g.auto_score AND g.espn_id IS NOT NULL
        AND g.starts_at < NOW() + interval '10 minutes'
        AND g.starts_at > NOW() - interval '2 days'
        AND NOT EXISTS (SELECT 1 FROM score_events e WHERE e.game_id = g.id AND e.kind = 'final' AND NOT e.voided)
        AND EXISTS (SELECT 1 FROM boards b WHERE b.game_id = g.id)`
  );
}

/**
 * Team names on the boards follow the feed until kickoff (a Super Bowl linked early
 * shows "TBD" until the conference championships are played). The Super Bowl keeps
 * the AFC team across the top.
 */
export async function refreshTeams(game, feed) {
  if (!feed?.away || !feed?.home || feed.state !== "pre") return;
  const sb = game.id === 1 || isSuperBowl(feed.note);
  const topSide = topSideFor(feed, sb);
  const edges = edgeNames(feed, topSide, sb);
  const title = game.id === 1 && !feed.away.abbr ? game.name : gameTitle(feed);
  await q(`UPDATE games SET top_side = $2, starts_at = COALESCE($3, starts_at), name = $4, note = $5, venue = $6 WHERE id = $1`,
    [game.id, topSide, feed.startsAt, title, feed.note, feed.venue]);
  await q(`UPDATE boards SET afc_team = $2, nfc_team = $3 WHERE game_id = $1 AND (afc_team IS DISTINCT FROM $2 OR nfc_team IS DISTINCT FROM $3)`, [game.id, edges.top, edges.side]);
  // Boards that took their name from the game follow the game's title ("Board 2" style names are kept).
  const boards = await q(`SELECT id, name FROM boards WHERE game_id = $1 AND NOT custom_name AND name NOT LIKE 'Board %' ORDER BY id`, [game.id]);
  for (const [n, b] of boards.entries()) {
    const name = `${title}${n ? ` #${n + 1}` : ""}`;
    if (b.name !== name) await q(`UPDATE boards SET name = $2 WHERE id = $1`, [b.id, name]);
  }
}

/** Linked games that haven't started: check teams and kickoff time about once an hour. */
async function refreshUpcoming() {
  const games = await q(
    `SELECT * FROM games WHERE espn_id IS NOT NULL AND starts_at > NOW() + interval '10 minutes'
        AND (last_synced_at IS NULL OR last_synced_at < NOW() - interval '1 hour')`
  );
  for (const g of games) {
    try {
      const feed = await fetchGame(g.espn_id);
      await refreshTeams(g, feed);
      await q(`UPDATE games SET last_synced_at = NOW() WHERE id = $1`, [g.id]);
    } catch (e) {
      console.error(`[autoscore] refresh game ${g.id}:`, e);
    }
  }
}

/**
 * Bring one game's log in line with the feed. Appends what's new; if the feed
 * dropped or changed a score (replay, penalty), voids ours from that point and
 * re-adds the feed's version. Returns the events it added.
 */
export async function syncGame(game, feed) {
  const { events: want, problem } = eventsFromFeed(feed, game.top_side);
  if (problem) {
    const first = game.sync_note !== `Feed problem: ${problem}`;
    await q(`UPDATE games SET last_synced_at = NOW(), sync_note = $2 WHERE id = $1`, [game.id, `Feed problem: ${problem}`]);
    return { added: [], problem, firstProblem: first };
  }
  return tx(async (c) => {
    await c.query(`LOCK TABLE score_events IN EXCLUSIVE MODE`);
    const g = (await c.query(`SELECT * FROM games WHERE id = $1 FOR UPDATE`, [game.id])).rows[0];
    if (!g?.auto_score) return { added: [] };
    const have = (await c.query(`SELECT * FROM score_events WHERE game_id = $1 AND NOT voided ORDER BY id`, [game.id])).rows;
    let i = 0;
    while (i < have.length && i < want.length && same(have[i], want[i])) i++;
    const stale = have.slice(i).map((e) => e.id);
    if (stale.length) {
      await c.query(`UPDATE score_events SET voided = TRUE WHERE id = ANY($1::int[])`, [stale]);
      await c.query(`DELETE FROM payouts_sent WHERE event_id = ANY($1::int[])`, [stale]);
    }
    const added = want.slice(i);
    for (const e of added) {
      await c.query(
        `INSERT INTO score_events (game_id, kind, quarter, afc, nfc, label, created_by) VALUES ($1,$2,$3,$4,$5,$6,'auto')`,
        [game.id, e.kind, e.quarter, e.afc, e.nfc, e.label]
      );
    }
    // At kickoff, lock any board of this game whose numbers aren't drawn yet.
    const drawn = [];
    if (want.length) {
      await housekeeping(c); // expired holds (kickoff is the latest any hold lasts) go back before the draw
      const undrawn = (await c.query(`SELECT * FROM boards WHERE game_id = $1 AND numbers IS NULL FOR UPDATE`, [game.id])).rows;
      for (const b of undrawn) {
        await c.query(
          `UPDATE boards SET numbers = $2, numbers_drawn_at = NOW(), numbers_drawn_by = 'auto (kickoff)', status = 'locked', priority_until = NULL WHERE id = $1`,
          [b.id, JSON.stringify(drawNumbers())]
        );
        drawn.push(b.name);
      }
    }
    await c.query(`UPDATE games SET last_synced_at = NOW(), sync_note = $2 WHERE id = $1`, [
      game.id,
      stale.length ? `Corrected ${stale.length} score(s) to match the feed` : null,
    ]);
    return { added, removed: stale.length, drawn };
  });
}

/** Run by the scheduled function. Checks every game that's due; never throws. */
export async function syncAll(context) {
  await refreshUpcoming().catch((e) => console.error("[autoscore]", e));
  let games = [];
  try { games = await dueGames(); } catch (e) { console.error("[autoscore]", e); return; }
  for (const game of games) {
    try {
      const feed = await fetchGame(game.espn_id);
      const r = await syncGame(game, feed);
      await tellAdmins(context, game, feed, r);
    } catch (e) {
      console.error(`[autoscore] game ${game.id}:`, e);
      await q(`UPDATE games SET last_synced_at = NOW(), sync_note = $2 WHERE id = $1`, [game.id, `Couldn't reach the score feed (${String(e.message).slice(0, 80)})`]).catch(() => {});
    }
  }
}

async function tellAdmins(context, game, feed, r) {
  const url = `${siteUrl(context)}/admin.html#game`;
  if (r.problem) {
    if (r.firstProblem)
      await notifyAdmins(`Auto score paused: ${game.name}`, `The free score feed doesn't add up (${r.problem}). Check the score and enter it on the Game day tab, or wait for the feed to fix itself.`, { url, tags: "warning" });
    return;
  }
  if (r.drawn?.length) await notifyAdmins(`Numbers drawn at kickoff`, `${r.drawn.join(", ")}: numbers were drawn automatically because the game started.`, { url, tags: "game_die" });
  if (r.removed) await notifyAdmins(`Score corrected: ${game.name}`, `${r.removed} score(s) were taken back by the feed (replay or penalty) and payouts were redone.`, { url, tags: "leftwards_arrow_with_hook" });
  const milestones = (r.added ?? []).filter((e) => e.kind === "quarter_end" || e.kind === "final");
  if (!milestones.length) return;
  // Winners for each milestone, on every board of this game.
  const { boards, orders, events } = await loadCore();
  const top = feed[game.top_side]?.abbr ?? "Top", side = feed[game.top_side === "away" ? "home" : "away"]?.abbr ?? "Side";
  for (const m of milestones) {
    const title = m.kind === "final" ? `Final: ${top} ${m.afc}, ${side} ${m.nfc}` : `${m.label}: ${top} ${m.afc}, ${side} ${m.nfc}`;
    const lines = boards.filter((b) => b.game_id === game.id).map((b) => {
      const v = boardView(b, orders, events);
      const hit = [...v.payouts.lines].reverse().find((l) => (l.type === "quarter" || l.type === "final") && l.quarter === m.quarter && l.type === (m.kind === "final" ? "final" : "quarter"));
      if (!hit) return null;
      return `${b.name}: ${hit.owner ? hit.owner.name : "unsold square (rolls to final)"} ${money(hit.amountCents)}`;
    }).filter(Boolean);
    await notifyAdmins(title, lines.join("\n") || "Scores updated.", { url, tags: m.kind === "final" ? "trophy" : "stopwatch" });
  }
}
