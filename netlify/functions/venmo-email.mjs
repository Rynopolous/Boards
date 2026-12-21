import { tx } from "../../lib/db.mjs";
import { notifyAdmins } from "../../lib/notify.mjs";
import { squareLabel } from "../../lib/orders.mjs";
import { ADMINS, HttpError, bad, displayName, env, handle, json, readJson, safeEqual, siteUrl } from "../../lib/util.mjs";
import { matchPayment, parseVenmoEmail } from "../../lib/venmo.mjs";

// Called by the Gmail Apps Script (tools/venmo-gmail.gs) for each Venmo "paid you" email.
export default handle(async (req, context) => {
  const body = await readJson(req);
  const admin = String(body.admin || "").toLowerCase();
  if (!ADMINS[admin]) return bad("Unknown admin.", 403);
  const secret = env(`VENMO_WEBHOOK_SECRET_${admin.toUpperCase()}`);
  const given = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (secret.length < 16 || !safeEqual(given, secret)) return bad("Not allowed.", 403);

  const messageId = String(body.messageId || "").slice(0, 200);
  if (!messageId) throw new HttpError(400, "messageId required.");
  const parsed = parseVenmoEmail(body.subject, body.body);
  if (!parsed) return json({ ok: true, ignored: "not a payment email" });

  const out = await tx(async (c) => {
    const ins = await c.query(
      `INSERT INTO venmo_payments (message_id, admin, received_at, payer_name, amount_cents, note, subject)
       VALUES ($1,$2,COALESCE($3::timestamptz, NOW()),$4,$5,$6,$7)
       ON CONFLICT (message_id) DO NOTHING RETURNING id`,
      [messageId, admin, body.receivedAt || null, parsed.payerName, parsed.amountCents,
        String(body.body || "").slice(0, 2000), String(body.subject || "").slice(0, 300)]
    );
    if (!ins.rowCount) return { duplicate: true };
    const paymentId = ins.rows[0].id;

    const orders = parsed.codes.length
      ? (await c.query(`SELECT * FROM orders WHERE code = ANY($1::text[]) ORDER BY id FOR UPDATE`, [parsed.codes])).rows
      : [];
    const m = matchPayment(parsed, orders);
    if (m.paidOrderIds.length) {
      await c.query(
        `UPDATE orders SET status = 'paid', paid_at = NOW(), paid_via = 'venmo_auto', verified_by = $2
          WHERE id = ANY($1::int[])`,
        [m.paidOrderIds, `venmo:${admin}`]
      );
      await c.query(
        `UPDATE venmo_payments SET status = 'matched', matched_order_ids = $2, matched_by = 'auto' WHERE id = $1`,
        [paymentId, m.paidOrderIds]
      );
    } else {
      await c.query(
        `UPDATE venmo_payments SET status = 'unmatched', issue = $2, suggested_order_id = $3 WHERE id = $1`,
        [paymentId, m.issue, m.suggestedOrderId]
      );
    }
    return { paymentId, matched: orders.filter((o) => m.paidOrderIds.includes(o.id)), issue: m.issue };
  });

  if (out.duplicate) return json({ ok: true, duplicate: true });

  const url = `${siteUrl(context)}/admin.html`;
  const who = ADMINS[admin].name;
  const send = out.matched.length
    ? notifyAdmins(
        `Paid: ${displayName(out.matched[0].first_name, out.matched[0].last_name)} $${parsed.amountCents / 100}`,
        out.matched.map((o) => `Board ${o.board_id}: ${o.squares.map(squareLabel).join(", ")} (${o.code})`).join("\n") + `\nVenmo to ${who}, verified automatically.`,
        { url, tags: "white_check_mark" }
      )
    : notifyAdmins(
        `Venmo payment needs a look`,
        `${parsed.payerName} paid ${who} $${(parsed.amountCents / 100).toFixed(2)}. ${out.issue}`,
        { url: `${url}#venmo`, tags: "warning" }
      );
  context.waitUntil ? context.waitUntil(send) : await send;

  return json({ ok: true, matched: out.matched.map((o) => o.code), issue: out.issue });
});

export const config = { path: "/api/venmo-email", method: "POST" };
