import { q } from "./db.mjs";
import { computePayouts, gameState, sideOf } from "./game.mjs";
import { displayName } from "./util.mjs";

export async function loadCore() {
  const [boards, orders, events, games] = await Promise.all([
    q(`SELECT * FROM boards ORDER BY id`),
    q(`SELECT * FROM orders WHERE status IN ('pending','paid') ORDER BY id`),
    q(`SELECT * FROM score_events WHERE NOT voided ORDER BY id`),
    q(`SELECT * FROM games ORDER BY id`),
  ]);
  return { boards, orders, events, games };
}

/** Squares and payouts for one board. admin=true adds order ids. */
export function boardView(board, orders, allEvents, { admin = false } = {}) {
  const events = allEvents.filter((e) => e.game_id === board.game_id);
  const size = board.size ?? 100;
  const squares = Array.from({ length: 100 }, () => ({ s: "open" }));
  const owner = new Map();
  let paid = 0;
  let pending = 0;
  for (const o of orders) {
    if (o.board_id !== board.id) continue;
    for (const idx of o.squares) {
      const buyer = admin ? displayName(o.first_name, o.last_name) : String(o.first_name || "").trim();
      const co = o.co_names ?? [];
      const n = co.length ? `${buyer} +${co.length}` : buyer;
      const all = co.length ? [buyer, ...co].join(", ") : undefined;
      squares[idx] = admin ? { s: o.status, n, a: all, b: buyer, c: co.length || undefined, o: o.id } : { s: o.status, n, a: all, b: buyer, c: co.length || undefined };
      if (o.status === "paid") {
        paid++;
        owner.set(idx, { name: all ?? buyer, orderId: admin ? o.id : undefined });
      } else pending++;
    }
  }
  const payouts = computePayouts({
    events,
    numbers: board.numbers,
    soldCount: paid,
    ownerOf: (idx) => owner.get(idx) ?? null,
    size,
    priceCents: board.price_cents,
    perScoreCents: board.per_score_cents,
    quarterCents: board.quarter_cents,
  });
  return {
    id: board.id,
    name: board.name,
    status: board.status,
    priorityUntil: board.priority_until,
    priceCents: board.price_cents,
    teams: { afc: board.afc_team || "AFC", nfc: board.nfc_team || "NFC" },
    numbers: board.numbers,
    numbersDrawnAt: board.numbers_drawn_at,
    counts: { paid, pending, open: size - paid - pending },
    size,
    side: sideOf(size),
    gameId: board.game_id,
    hidden: board.hidden,
    rules: { perScoreCents: board.per_score_cents, quarterCents: board.quarter_cents, potCents: size * board.price_cents },
    squares,
    payouts,
  };
}

export function gameView(allEvents, game) {
  const events = game ? allEvents.filter((e) => e.game_id === game.id) : allEvents;
  return {
    id: game?.id ?? 1,
    name: game?.name ?? "Super Bowl",
    espnId: game?.espn_id ?? null,
    startsAt: game?.starts_at ?? null,
    note: game?.note ?? null,
    venue: game?.venue ?? null,
    auto: !!game?.auto_score,
    lastSyncedAt: game?.last_synced_at ?? null,
    syncNote: game?.sync_note ?? null,
    state: gameState(events),
    events: events.map((e) => ({
      id: e.id,
      kind: e.kind,
      quarter: e.quarter,
      afc: e.afc,
      nfc: e.nfc,
      label: e.label,
      at: e.created_at,
      by: e.created_by,
    })),
  };
}
