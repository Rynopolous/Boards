import { tx } from "../../lib/db.mjs";
import { openNextBoard, openedMessage } from "../../lib/queue.mjs";
import { notifyAdmins } from "../../lib/notify.mjs";
import { housekeepAndNotify, publicOrder, squareLabel } from "../../lib/orders.mjs";
import {
  ADMINS, HttpError, holdExpiry, MAX_PENDING_SQUARES_PER_PHONE, MAX_SQUARES_PER_ORDER,
  cleanName, cleanSplitNames, displayName, formatPhone, handle, json, newCode, normalizePhone, readJson, siteUrl,
} from "../../lib/util.mjs";

export default handle(async (req, context) => {
  const body = await readJson(req);
  const boardId = Number(body.boardId);
  const firstName = cleanName(body.firstName);
  const lastName = cleanName(body.lastName);
  const phone = normalizePhone(body.phone);
  const method = body.method === "cash" ? "cash" : body.method === "venmo" ? "venmo" : null;
  const seller = ADMINS[body.seller] ? body.seller : "ryan";
  const squares = [...new Set((body.squares ?? []).map(Number))].sort((a, b) => a - b);
  const coNames = cleanSplitNames(body.coNames);

  if (!firstName || !lastName) throw new HttpError(400, "Enter your first and last name.");
  if (!phone) throw new HttpError(400, "Enter a 10-digit US phone number.");
  if (!method) throw new HttpError(400, "Pick Venmo or cash.");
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

    if (board.status === "closed") throw new HttpError(409, `${board.name} isn't open yet. Join the waitlist and we'll text you.`);
    if (board.status === "locked") throw new HttpError(409, `${board.name} is closed. The numbers have been drawn.`);
    if (board.status === "priority") {
      const onList = await c.query(`SELECT 1 FROM waitlist WHERE board_id = $2 AND phone = $1 AND status <> 'removed'`, [phone, boardId]);
      if (!onList.rowCount)
        throw new HttpError(409, `${board.name} is open to the waitlist first. It opens to everyone soon.`);
    }

    const held = await c.query(
      `SELECT COALESCE(SUM(cardinality(squares)), 0)::int AS n FROM orders WHERE phone = $1 AND status = 'pending'`,
      [phone]
    );
    if (held.rows[0].n + squares.length > MAX_PENDING_SQUARES_PER_PHONE)
      throw new HttpError(409, `You already have ${held.rows[0].n} unpaid square(s). Pay for those first, or contact ${ADMINS[seller].name}.`);

    const game = (await c.query(`SELECT starts_at FROM games WHERE id = $1`, [board.game_id])).rows[0];
    if (game?.starts_at && new Date(game.starts_at) <= new Date()) throw new HttpError(409, `${board.name} has kicked off. Sales are closed.`);
    const expires = holdExpiry(game?.starts_at);
    let order;
    for (let attempt = 0; attempt < 5 && !order; attempt++) {
      const r = await c.query(
        `INSERT INTO orders (code, board_id, first_name, last_name, phone, seller, method, squares, amount_cents, expires_at, co_names)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (code) DO NOTHING RETURNING *`,
        [newCode(), boardId, firstName, lastName, phone, seller, method, squares, squares.length * board.price_cents, expires, coNames]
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

    if (board.status === "priority") {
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
  const how = order.method === "venmo" ? `Venmo to ${ADMINS[order.seller].name}` : `cash to ${ADMINS[order.seller].name}`;
  const sends = [
    notifyAdmins(
      `New pending: ${displayName(order.first_name, order.last_name)}`,
      `${order.first_name} ${order.last_name} ${formatPhone(order.phone)}\n${board.name}: ${order.squares.map(squareLabel).join(", ")} ($${order.amount_cents / 100})\nPaying ${how}. Code ${order.code}\n${open} squares left.`,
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
