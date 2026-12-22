import { requireAdmin } from "../../lib/auth.mjs";
import { tx } from "../../lib/db.mjs";
import { openNextBoard, openedMessage } from "../../lib/queue.mjs";
import { notifyAdmins } from "../../lib/notify.mjs";
import { housekeepAndNotify, publicOrder, squareLabel } from "../../lib/orders.mjs";
import {
  ADMINS, HttpError, holdExpiry, MAX_SQUARES_PER_ORDER,
  cleanName, cleanSplitNames, displayName, handle, json, newCode, normalizePhone, readJson, siteUrl,
} from "../../lib/util.mjs";

export default handle(async (req, context) => {
  const me = requireAdmin(req);
  const body = await readJson(req);
  const boardId = Number(body.boardId);
  const firstName = cleanName(body.firstName);
  const lastName = cleanName(body.lastName);
  const rawPhone = String(body.phone ?? "").trim();
  const phone = rawPhone ? normalizePhone(rawPhone) : ""; // optional
  const seller = ADMINS[body.seller] ? body.seller : me;
  const squares = [...new Set((body.squares ?? []).map(Number))].sort((a, b) => a - b);
  const coNames = cleanSplitNames(body.coNames);

  if (!firstName || !lastName) throw new HttpError(400, "Enter a first and last name.");
  if (phone === null) throw new HttpError(400, "Enter a 10-digit US phone number, or leave it blank.");
  if (!squares.length) throw new HttpError(400, "Pick at least one square.");
  if (squares.length > MAX_SQUARES_PER_ORDER) throw new HttpError(400, `At most ${MAX_SQUARES_PER_ORDER} squares at a time.`);
  if (squares.some((i) => !Number.isInteger(i) || i < 0 || i > 99)) throw new HttpError(400, "Unknown square.");

  const result = await tx(async (c) => {
    await housekeepAndNotify(context, c);
    const board = (await c.query(`SELECT * FROM boards WHERE id = $1 FOR UPDATE`, [boardId])).rows[0];
    if (!board) throw new HttpError(404, "That board doesn't exist.");
    if (board.hidden) throw new HttpError(409, `${board.name} is closed.`);
    const side = board.size === 25 ? 5 : 10;
    if (squares.some((i) => Math.floor(i / 10) >= side || i % 10 >= side)) throw new HttpError(400, "Unknown square.");

    if (board.status === "closed") throw new HttpError(409, `${board.name} isn't open. Open it on the Boards tab first.`);
    if (board.status === "locked") throw new HttpError(409, `${board.name} is closed. The numbers have been drawn.`);
    const game = (await c.query(`SELECT starts_at FROM games WHERE id = $1`, [board.game_id])).rows[0];
    if (game?.starts_at && new Date(game.starts_at) <= new Date()) throw new HttpError(409, `${board.name} has kicked off. Sales are closed.`);
    const expires = holdExpiry(game?.starts_at);
    let order;
    for (let attempt = 0; attempt < 5 && !order; attempt++) {
      const r = await c.query(
        `INSERT INTO orders (code, board_id, first_name, last_name, phone, seller, squares, amount_cents, expires_at, co_names)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT (code) DO NOTHING RETURNING *`,
        [newCode(), boardId, firstName, lastName, phone, seller, squares, squares.length * board.price_cents, expires, coNames]
      );
      order = r.rows[0];
    }
    if (!order) throw new HttpError(500, "Couldn't create the order. Try again.");

    const got = await c.query(
      `UPDATE squares SET order_id = $1 WHERE board_id = $2 AND idx = ANY($3::int[]) AND order_id IS NULL RETURNING idx`,
      [order.id, boardId, squares]
    );
    if (got.rowCount !== squares.length) {
      const mine = new Set(got.rows.map((r) => r.idx));
      const taken = squares.filter((i) => !mine.has(i));
      throw new HttpError(409, `Someone just took ${taken.map(squareLabel).join(", ")}. Pick another square.`, { taken });
    }

    if (phone && ["open", "priority"].includes(board.status)) {
      await c.query(`UPDATE waitlist SET status = 'bought' WHERE board_id = $2 AND phone = $1 AND status <> 'removed'`, [phone, boardId]);
    }

    const open = (await c.query(`SELECT COUNT(*)::int AS n FROM squares WHERE board_id = $1 AND order_id IS NULL`, [boardId])).rows[0].n;
    let justFilled = false;
    if (open === 0 && !board.full_notified) {
      await c.query(`UPDATE boards SET full_notified = TRUE WHERE id = $1`, [boardId]);
      justFilled = true;
    }
    const opened = open === 0 ? await openNextBoard(c, board) : null;
    return { order, board, justFilled, open, opened };
  });

  const { order, board, justFilled, open, opened } = result;
  const url = `${siteUrl(context)}/admin.html`;
  const sends = [
    notifyAdmins(
      `Added by ${ADMINS[me].name}: ${displayName(order.first_name, order.last_name)}`,
      `${order.first_name} ${order.last_name}\n${board.name}: ${order.squares.map(squareLabel).join(", ")} ($${order.amount_cents / 100})\n${ADMINS[order.seller].name} is collecting. Code ${order.code}\n${open} squares left.`,
      { url }
    ),
  ];
  if (justFilled) {
    sends.push(notifyAdmins(`${board.name} is full!`, `Every square on ${board.name} is taken. Collect any unpaid squares.`, { url, tags: "tada" }));
  }
  const om = openedMessage(opened);
  if (om) sends.push(notifyAdmins(om.title, om.body, { url: `${url}#waitlist`, tags: "rotating_light" }));
  context.waitUntil ? context.waitUntil(Promise.all(sends)) : await Promise.all(sends);

  return json({ order: publicOrder(order) }, 201);
});

export const config = {
  path: "/api/claim",
  method: "POST",
  rateLimit: { action: "rate_limit", aggregateBy: ["ip", "domain"], windowSize: 60, windowLimit: 10 },
};
