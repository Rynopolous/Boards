// Boards for the same game sell one at a time: a later board stays "not open yet"
// until the one before it fills (or stops selling), then opens — to its waitlist
// first if anyone is on it.

/** Is there an earlier board for this game still selling? Then a new board should wait. */
export async function earlierSelling(c, gameId, beforeId = 2147483647) {
  const r = await c.query(
    `SELECT b.* FROM boards b
      WHERE b.game_id = $1 AND b.id < $2 AND NOT b.hidden AND b.status IN ('open', 'priority')
        AND EXISTS (SELECT 1 FROM squares s WHERE s.board_id = b.id AND s.order_id IS NULL)
      ORDER BY b.id LIMIT 1`,
    [gameId, beforeId]
  );
  return r.rows[0] ?? null;
}

/**
 * Open the next waiting board after `board`, if there is one. Waitlist first:
 * 24 hours of first pick (2 hours if kickoff is under 48 hours away, never past kickoff),
 * otherwise straight to open. Returns { next, waiting, priorityUntil } or null.
 */
export async function openNextBoard(c, board) {
  const next = (await c.query(
    `SELECT * FROM boards WHERE game_id = $1 AND id > $2 AND NOT hidden AND status = 'closed' ORDER BY id LIMIT 1 FOR UPDATE`,
    [board.game_id, board.id]
  )).rows[0];
  if (!next) return null;
  // Only if nothing earlier is still selling.
  if (await earlierSelling(c, next.game_id, next.id)) return null;
  const waiting = (await c.query(`SELECT COUNT(*)::int AS n FROM waitlist WHERE board_id = $1 AND status IN ('waiting', 'notified')`, [next.id])).rows[0].n;
  const game = (await c.query(`SELECT starts_at FROM games WHERE id = $1`, [next.game_id])).rows[0];
  const now = Date.now();
  const kick = game?.starts_at ? new Date(game.starts_at).getTime() : null;
  if (kick && kick <= now) return null; // game started: nothing more to sell
  let priorityUntil = null;
  if (waiting) {
    const hours = kick && kick - now < 48 * 36e5 ? 2 : 24;
    priorityUntil = new Date(Math.min(now + hours * 36e5, kick ?? Infinity));
    await c.query(`UPDATE boards SET status = 'priority', priority_until = $2 WHERE id = $1`, [next.id, priorityUntil]);
  } else {
    await c.query(`UPDATE boards SET status = 'open', priority_until = NULL WHERE id = $1`, [next.id]);
  }
  return { next, waiting, priorityUntil };
}

export function openedMessage(r) {
  if (!r) return null;
  return r.waiting
    ? { title: `${r.next.name} is open to the waitlist`, body: `${r.waiting} people on the ${r.next.name} waitlist get first pick until ${r.priorityUntil.toLocaleString("en-US", { timeZone: "America/Chicago", weekday: "short", hour: "numeric", minute: "2-digit" })} Central. Text them from the Waitlist tab.` }
    : { title: `${r.next.name} is open`, body: `${r.next.name} is now open to everyone. Nobody was on its waitlist.` };
}
