import { housekeeping } from "./db.mjs";
import { notifyAdmins } from "./notify.mjs";
import { ADMINS, displayName, siteUrl, venmoLink, venmoNote, venmoUsername } from "./util.mjs";

export function squareLabel(idx) {
  // Row letter + column number, e.g. "C7". Rows A-J top to bottom, columns 1-10.
  return `${"ABCDEFGHIJ"[Math.floor(idx / 10)]}${(idx % 10) + 1}`;
}

export function publicOrder(o) {
  return {
    code: o.code,
    boardId: o.board_id,
    firstName: o.first_name,
    coNames: o.co_names ?? [],
    name: displayName(o.first_name, o.last_name),
    squares: o.squares,
    squareLabels: o.squares.map(squareLabel),
    amountCents: o.amount_cents,
    method: o.method,
    seller: o.seller,
    sellerName: ADMINS[o.seller]?.name ?? o.seller,
    status: o.status,
    createdAt: o.created_at,
    expiresAt: o.expires_at,
    paidAt: o.paid_at,
    venmoLink: o.method === "venmo" ? venmoLink(o) : null,
    venmoUsername: o.method === "venmo" ? venmoUsername(o.seller) || null : null,
    venmoNote: venmoNote(o),
  };
}

/** Release expired holds and tell the admins which ones went back on the board. */
export async function housekeepAndNotify(context, client) {
  const released = await housekeeping(client);
  if (released.length) {
    const list = released
      .map((o) => `${displayName(o.first_name, o.last_name)} (Board ${o.board_id}: ${o.squares.map(squareLabel).join(", ")})`)
      .join("\n");
    const send = notifyAdmins(
      `${released.length} unpaid hold${released.length > 1 ? "s" : ""} released`,
      `Back on the board:\n${list}`,
      { url: `${siteUrl(context)}/admin.html`, tags: "hourglass" }
    );
    if (context?.waitUntil) context.waitUntil(send);
    else await send;
  }
  return released;
}
