import { checkPassword, clearCookie, currentAdmin, requireAdmin, sessionCookie } from "../../lib/auth.mjs";
import { q, tx } from "../../lib/db.mjs";
import { drawNumbers, gameState } from "../../lib/game.mjs";
import { housekeepAndNotify, publicOrder, squareLabel } from "../../lib/orders.mjs";
import { boardView, gameView, loadCore } from "../../lib/snapshot.mjs";
import { ADMINS, HOLD_HOURS, HttpError, cleanName, handle, json, readJson, siteUrl, venmoUsername } from "../../lib/util.mjs";

export default handle(async (req, context) => {
  const action = context.params.action;

  if (action === "login" && req.method === "POST") {
    const { user, password } = await readJson(req);
    const u = String(user || "").toLowerCase();
    if (!checkPassword(u, password)) throw new HttpError(401, "Wrong name or password.");
    return json({ ok: true, user: u }, 200, { "set-cookie": sessionCookie(u) });
  }
  if (action === "logout") return json({ ok: true }, 200, { "set-cookie": clearCookie });
  if (action === "me") {
    const u = currentAdmin(req);
    return json({ user: u, name: u ? ADMINS[u].name : null });
  }

  const me = requireAdmin(req);
  if (action === "state" && req.method === "GET") return json(await adminState(context, me));
  if (req.method !== "POST") throw new HttpError(405, "Use POST.");
  const body = await readJson(req);

  switch (action) {
    case "order": return json(await orderAction(me, body));
    case "venmo": return json(await venmoAction(me, body));
    case "board": return json(await boardAction(me, body));
    case "score": return json(await scoreAction(me, body));
    case "payout": return json(await payoutAction(me, body));
    case "waitlist": return json(await waitlistAction(me, body));
    default: throw new HttpError(404, "Unknown action.");
  }
});

export const config = { path: "/api/admin/:action" };

async function adminState(context, me) {
  await housekeepAndNotify(context);
  const { boards, orders, events } = await loadCore();
  const [recent, waitlist, venmo, sent] = await Promise.all([
    q(`SELECT * FROM orders WHERE status IN ('released','refunded') ORDER BY COALESCE(released_at, created_at) DESC LIMIT 50`),
    q(`SELECT * FROM waitlist WHERE status <> 'removed' ORDER BY created_at`),
    q(`SELECT * FROM venmo_payments ORDER BY received_at DESC LIMIT 200`),
    q(`SELECT board_id, event_id, sent_at, sent_by FROM payouts_sent`),
  ]);
  const fullOrder = (o) => ({ ...publicOrder(o), id: o.id, lastName: o.last_name, phone: o.phone, paidVia: o.paid_via, verifiedBy: o.verified_by, releasedReason: o.released_reason, releasedAt: o.released_at, notes: o.notes, remindedAt: o.reminded_at });
  return {
    me,
    admins: Object.fromEntries(Object.entries(ADMINS).map(([id, a]) => [id, { ...a, venmo: venmoUsername(id) || null }])),
    siteUrl: siteUrl(context),
    holdHours: HOLD_HOURS,
    boards: boards.map((b) => boardView(b, orders, events, { admin: true })),
    game: gameView(events),
    orders: orders.map(fullOrder),
    closedOrders: recent.map(fullOrder),
    waitlist: waitlist.map((w) => ({ id: w.id, firstName: w.first_name, lastName: w.last_name, phone: w.phone, squaresWanted: w.squares_wanted, seller: w.seller, status: w.status, createdAt: w.created_at, notifiedAt: w.notified_at })),
    venmo: venmo.map((v) => ({ id: v.id, admin: v.admin, receivedAt: v.received_at, payerName: v.payer_name, amountCents: v.amount_cents, subject: v.subject, status: v.status, issue: v.issue, matchedOrderIds: v.matched_order_ids, suggestedOrderId: v.suggested_order_id, matchedBy: v.matched_by })),
    payoutsSent: sent.map((s) => ({ boardId: s.board_id, eventId: s.event_id, sentAt: s.sent_at, sentBy: s.sent_by })),
  };
}

async function lockedCheck(c, boardId) {
  const b = (await c.query(`SELECT status, name FROM boards WHERE id = $1`, [boardId])).rows[0];
  if (b?.status === "locked") throw new HttpError(409, `${b.name}'s numbers are drawn, so its squares can't change.`);
}

/** Put a released order's squares back on hold for it, if nobody took them. */
async function reclaim(c, o) {
  await lockedCheck(c, o.board_id);
  const got = await c.query(
    `UPDATE squares SET order_id = $1 WHERE board_id = $2 AND idx = ANY($3::int[]) AND order_id IS NULL RETURNING idx`,
    [o.id, o.board_id, o.squares]
  );
  if (got.rowCount !== o.squares.length)
    throw new HttpError(409, `Some of ${o.code}'s squares were taken by someone else after the hold expired. Release it and have them pick again.`);
}

async function orderAction(me, { orderId, action, via, notes }) {
  return tx(async (c) => {
    const o = (await c.query(`SELECT * FROM orders WHERE id = $1 FOR UPDATE`, [orderId])).rows[0];
    if (!o) throw new HttpError(404, "No such order.");
    switch (action) {
      case "mark_paid": {
        if (o.status === "paid") return { ok: true };
        if (o.status !== "pending") await reclaim(c, o);
        const paidVia = via === "cash" ? "cash" : "venmo_manual";
        await c.query(
          `UPDATE orders SET status = 'paid', paid_at = NOW(), paid_via = $2, verified_by = $3, released_at = NULL, released_reason = NULL WHERE id = $1`,
          [o.id, paidVia, me]
        );
        return { ok: true };
      }
      case "unmark_paid": {
        if (o.status !== "paid") throw new HttpError(409, "That order isn't marked paid.");
        await lockedCheck(c, o.board_id);
        await c.query(
          `UPDATE orders SET status = 'pending', paid_at = NULL, paid_via = NULL, verified_by = NULL, expires_at = GREATEST(expires_at, NOW() + interval '24 hours') WHERE id = $1`,
          [o.id]
        );
        return { ok: true };
      }
      case "extend": {
        if (o.status !== "pending") throw new HttpError(409, "Only unpaid holds can be extended.");
        await c.query(`UPDATE orders SET expires_at = GREATEST(expires_at, NOW()) + make_interval(hours => $2) WHERE id = $1`, [o.id, HOLD_HOURS]);
        return { ok: true };
      }
      case "release":
      case "refund": {
        if (!["pending", "paid"].includes(o.status)) throw new HttpError(409, "That order isn't holding any squares.");
        if (o.status === "paid" && action !== "refund") throw new HttpError(409, "That order is paid. Use Refund instead.");
        await lockedCheck(c, o.board_id);
        await c.query(`UPDATE squares SET order_id = NULL WHERE order_id = $1`, [o.id]);
        await c.query(
          `UPDATE orders SET status = $2, released_at = NOW(), released_reason = $3 WHERE id = $1`,
          [o.id, action === "refund" ? "refunded" : "released", `${action === "refund" ? "refunded" : "released"} by ${me}`]
        );
        await c.query(`UPDATE boards SET full_notified = FALSE WHERE id = $1`, [o.board_id]);
        return { ok: true };
      }
      case "notes": {
        await c.query(`UPDATE orders SET notes = $2 WHERE id = $1`, [o.id, String(notes ?? "").slice(0, 500)]);
        return { ok: true };
      }
      case "reminded": {
        await c.query(`UPDATE orders SET reminded_at = NOW() WHERE id = $1`, [o.id]);
        return { ok: true };
      }
      default:
        throw new HttpError(400, "Unknown order action.");
    }
  });
}

async function venmoAction(me, { paymentId, action, orderIds }) {
  return tx(async (c) => {
    const p = (await c.query(`SELECT * FROM venmo_payments WHERE id = $1 FOR UPDATE`, [paymentId])).rows[0];
    if (!p) throw new HttpError(404, "No such payment.");
    if (action === "ignore") {
      await c.query(`UPDATE venmo_payments SET status = 'ignored', matched_by = $2 WHERE id = $1`, [p.id, me]);
      return { ok: true };
    }
    if (action === "unignore") {
      await c.query(`UPDATE venmo_payments SET status = 'unmatched' WHERE id = $1`, [p.id]);
      return { ok: true };
    }
    if (action === "apply") {
      const ids = (orderIds ?? []).map(Number).filter(Boolean);
      if (!ids.length) throw new HttpError(400, "Pick the order(s) this payment covers.");
      const orders = (await c.query(`SELECT * FROM orders WHERE id = ANY($1::int[]) FOR UPDATE`, [ids])).rows;
      for (const o of orders) {
        if (o.status === "paid") continue;
        if (o.status !== "pending") await reclaim(c, o);
        await c.query(
          `UPDATE orders SET status = 'paid', paid_at = NOW(), paid_via = 'venmo_manual', verified_by = $2, released_at = NULL, released_reason = NULL WHERE id = $1`,
          [o.id, `${me} (venmo:${p.admin})`]
        );
      }
      await c.query(
        `UPDATE venmo_payments SET status = 'matched', matched_order_ids = $2, matched_by = $3 WHERE id = $1`,
        [p.id, ids, me]
      );
      return { ok: true };
    }
    throw new HttpError(400, "Unknown payment action.");
  });
}

async function boardAction(me, { boardId, action, hours, afc, nfc, force }) {
  if (action === "teams") {
    const a = cleanName(afc) ?? null;
    const n = cleanName(nfc) ?? null;
    await q(`UPDATE boards SET afc_team = $1, nfc_team = $2`, [a, n]);
    return { ok: true };
  }
  return tx(async (c) => {
    const b = (await c.query(`SELECT * FROM boards WHERE id = $1 FOR UPDATE`, [boardId])).rows[0];
    if (!b) throw new HttpError(404, "No such board.");
    if (b.status === "locked" && action !== "draw") throw new HttpError(409, `${b.name}'s numbers are drawn. It can't reopen.`);
    switch (action) {
      case "open_waitlist": {
        const h = Math.min(168, Math.max(1, Number(hours) || 24));
        await c.query(`UPDATE boards SET status = 'priority', priority_until = NOW() + make_interval(hours => $2) WHERE id = $1`, [b.id, h]);
        return { ok: true };
      }
      case "open":
        await c.query(`UPDATE boards SET status = 'open', priority_until = NULL WHERE id = $1`, [b.id]);
        return { ok: true };
      case "close":
        await c.query(`UPDATE boards SET status = 'closed', priority_until = NULL WHERE id = $1`, [b.id]);
        return { ok: true };
      case "draw": {
        if (b.numbers) throw new HttpError(409, `${b.name}'s numbers were already drawn.`);
        const counts = (await c.query(
          `SELECT COUNT(*) FILTER (WHERE o.status = 'pending')::int AS pending,
                  COUNT(*) FILTER (WHERE s.order_id IS NULL)::int AS open
             FROM squares s LEFT JOIN orders o ON o.id = s.order_id WHERE s.board_id = $1`,
          [b.id]
        )).rows[0];
        if (counts.pending) throw new HttpError(409, `${counts.pending} square(s) on ${b.name} are still unpaid. Mark them paid or release them first.`);
        if (counts.open && !force) throw new HttpError(409, `${counts.open} square(s) on ${b.name} are unsold. Payouts will scale down. Draw anyway?`, { needsForce: true, open: counts.open });
        await c.query(
          `UPDATE boards SET numbers = $2, numbers_drawn_at = NOW(), numbers_drawn_by = $3, status = 'locked', priority_until = NULL WHERE id = $1`,
          [b.id, JSON.stringify(drawNumbers()), me]
        );
        return { ok: true };
      }
      default:
        throw new HttpError(400, "Unknown board action.");
    }
  });
}

const POINTS = new Set([1, 2, 3, 6]);

async function scoreAction(me, { action, team, points, label }) {
  return tx(async (c) => {
    await c.query(`LOCK TABLE score_events IN EXCLUSIVE MODE`);
    const events = (await c.query(`SELECT * FROM score_events WHERE NOT voided ORDER BY id`)).rows;
    const st = gameState(events);
    const add = (kind, quarter, afc, nfc, lbl) =>
      c.query(`INSERT INTO score_events (kind, quarter, afc, nfc, label, created_by) VALUES ($1,$2,$3,$4,$5,$6)`, [kind, quarter, afc, nfc, lbl ?? null, me]);

    switch (action) {
      case "start":
        if (st.started) throw new HttpError(409, "The game already started.");
        await add("start", 1, 0, 0, "Kickoff 0-0");
        return { ok: true };
      case "add": {
        if (!st.started) throw new HttpError(409, "Start the game first (that pays the 0-0 square).");
        if (st.finished) throw new HttpError(409, "The game is over.");
        const p = Number(points);
        if (!POINTS.has(p) || !["afc", "nfc"].includes(team)) throw new HttpError(400, "Bad score.");
        const afc = st.afc + (team === "afc" ? p : 0);
        const nfc = st.nfc + (team === "nfc" ? p : 0);
        await add("score", st.quarter, afc, nfc, String(label || "").slice(0, 60) || null);
        return { ok: true };
      }
      case "end_quarter": {
        if (!st.started || st.finished) throw new HttpError(409, "The game isn't in progress.");
        if (st.quarter >= 4) throw new HttpError(409, st.quarter === 4 ? "Use Final, or Start overtime if it's tied." : "Overtime ends with Final.");
        await add("quarter_end", st.quarter, st.afc, st.nfc, `End of Q${st.quarter}`);
        return { ok: true };
      }
      case "overtime": {
        if (st.quarter !== 4 || st.finished) throw new HttpError(409, "Overtime starts after Q4.");
        if (st.afc !== st.nfc) throw new HttpError(409, "It isn't tied.");
        await add("quarter_end", 4, st.afc, st.nfc, "End of regulation");
        return { ok: true };
      }
      case "final": {
        if (!st.started || st.finished) throw new HttpError(409, "The game isn't in progress.");
        if (st.quarter < 4) throw new HttpError(409, "The game isn't in Q4 yet.");
        await add("final", st.quarter, st.afc, st.nfc, "Final");
        return { ok: true };
      }
      case "undo": {
        const last = events[events.length - 1];
        if (!last) throw new HttpError(409, "Nothing to undo.");
        await c.query(`UPDATE score_events SET voided = TRUE WHERE id = $1`, [last.id]);
        await c.query(`DELETE FROM payouts_sent WHERE event_id = $1`, [last.id]);
        return { ok: true, undone: last.label || `${last.kind} ${last.afc}-${last.nfc}` };
      }
      default:
        throw new HttpError(400, "Unknown score action.");
    }
  });
}

async function payoutAction(me, { boardId, eventId, sent }) {
  if (sent) {
    await q(`INSERT INTO payouts_sent (board_id, event_id, sent_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [boardId, eventId, me]);
  } else {
    await q(`DELETE FROM payouts_sent WHERE board_id = $1 AND event_id = $2`, [boardId, eventId]);
  }
  return { ok: true };
}

async function waitlistAction(me, { id, action }) {
  const status = { notified: "notified", waiting: "waiting", remove: "removed" }[action];
  if (!status) throw new HttpError(400, "Unknown waitlist action.");
  await q(`UPDATE waitlist SET status = $2, notified_at = CASE WHEN $2 = 'notified' THEN NOW() ELSE notified_at END WHERE id = $1`, [id, status]);
  return { ok: true };
}

export { squareLabel };
