import { getDatabase } from "@netlify/database";

let db;
export function database() {
  db ??= getDatabase();
  return db;
}

/** Run fn(client) inside one transaction. */
export async function tx(fn) {
  const client = await database().pool.connect();
  try {
    await client.query("BEGIN");
    const out = await fn(client);
    await client.query("COMMIT");
    return out;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** Plain query helper on the pool. */
export async function q(text, params = []) {
  const res = await database().pool.query(text, params);
  return res.rows;
}

/**
 * Housekeeping that runs before reads and writes:
 * releases holds older than their expiry and opens boards whose
 * waitlist head start has ended. Returns the released orders.
 */
export async function housekeeping(client) {
  const run = (t, p) => (client ? client.query(t, p) : database().pool.query(t, p));
  const released = await run(
    `WITH exp AS (
       UPDATE orders SET status = 'released', released_at = NOW(), released_reason = 'expired'
        WHERE status = 'pending'
          AND board_id NOT IN (SELECT id FROM boards WHERE status = 'locked')
          AND (expires_at < NOW()
               OR EXISTS (SELECT 1 FROM boards b JOIN games g ON g.id = b.game_id
                           WHERE b.id = orders.board_id AND g.starts_at IS NOT NULL
                             AND NOW() >= g.starts_at - interval '48 hours'
                             AND orders.created_at < g.starts_at - interval '48 hours'))
       RETURNING id, code, board_id, first_name, last_name, squares
     ), freed AS (
       UPDATE squares SET order_id = NULL WHERE order_id IN (SELECT id FROM exp) RETURNING 1
     )
     SELECT * FROM exp`
  );
  await run(
    `UPDATE boards SET status = 'open', priority_until = NULL
      WHERE status = 'priority' AND priority_until < NOW()`
  );
  return released.rows;
}
