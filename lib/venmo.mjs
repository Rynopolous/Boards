import { CODE_RE } from "./util.mjs";

/** Pull payer, amount and order codes out of a Venmo "X paid you $Y" email. */
export function parseVenmoEmail(subject = "", body = "") {
  const m = String(subject).match(/^\s*(?:fwd?:\s*)?(.+?)\s+paid you\s+\$\s*([\d,]+(?:\.\d{1,2})?)/i);
  if (!m) return null;
  const payerName = m[1].trim();
  const amountCents = Math.round(parseFloat(m[2].replace(/,/g, "")) * 100);
  const text = `${subject}\n${body}`.toUpperCase();
  const codes = [...new Set([...text.matchAll(CODE_RE)].map((x) => x[1]))];
  return { payerName, amountCents, codes };
}

/**
 * Decide what a payment pays for.
 * orders: rows whose code appeared in the email.
 * Returns { paidOrderIds, issue, suggestedOrderId }.
 */
export function matchPayment(parsed, orders) {
  if (!orders.length) return { paidOrderIds: [], issue: "No order code in the Venmo note.", suggestedOrderId: null };
  const pending = orders.filter((o) => o.status === "pending");
  const suggestedOrderId = (pending[0] ?? orders[0]).id;
  if (!pending.length) {
    const o = orders[0];
    const why = o.status === "paid" ? "is already marked paid" : o.status === "released" ? "had expired and its squares were released" : `is ${o.status}`;
    return { paidOrderIds: [], issue: `Order ${o.code} ${why}.`, suggestedOrderId };
  }
  const due = pending.reduce((s, o) => s + o.amount_cents, 0);
  if (due !== parsed.amountCents) {
    return {
      paidOrderIds: [],
      issue: `Paid $${(parsed.amountCents / 100).toFixed(2)} but ${pending.map((o) => o.code).join(" + ")} comes to $${(due / 100).toFixed(2)}.`,
      suggestedOrderId,
    };
  }
  return { paidOrderIds: pending.map((o) => o.id), issue: null, suggestedOrderId: null };
}
