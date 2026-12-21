// Pure game / payout logic. No I/O, so it can be unit tested.
import { randomInt } from "node:crypto";

// Dollar amounts for a FULL board (100 squares). Everything scales by squares sold / 100.
export const FULL_BOARD = {
  scoreChange: 100,
  quarter: { 1: 1500, 2: 2000, 3: 1500 },
};

export const QUARTER_LABEL = { 1: "Q1", 2: "Q2", 3: "Q3", 4: "Q4", 5: "OT" };

/** Fisher-Yates shuffle of 0-9 with a cryptographic RNG. */
export function shuffledDigits() {
  const d = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  for (let i = d.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

/** A fresh set of numbers for all four quarters. Overtime uses Q4's numbers. */
export function drawNumbers() {
  const out = {};
  for (const q of [1, 2, 3, 4]) out[q] = { afc: shuffledDigits(), nfc: shuffledDigits() };
  return out;
}

export function numbersForQuarter(numbers, quarter) {
  if (!numbers) return null;
  return numbers[String(Math.min(quarter, 4))] ?? null;
}

/** Square index (row * 10 + col). Columns carry AFC digits, rows carry NFC digits. */
export function winningSquare(numbers, quarter, afc, nfc) {
  const n = numbersForQuarter(numbers, quarter);
  if (!n) return null;
  const col = n.afc.indexOf(afc % 10);
  const row = n.nfc.indexOf(nfc % 10);
  if (col < 0 || row < 0) return null;
  return row * 10 + col;
}

/**
 * Where the game stands, from the (non-voided, ordered) event log.
 * quarter is the quarter play is currently in.
 */
export function gameState(events) {
  const live = events.filter((e) => !e.voided);
  const last = live[live.length - 1];
  if (!last) return { started: false, finished: false, quarter: 1, afc: 0, nfc: 0 };
  const quarter = last.kind === "quarter_end" ? last.quarter + 1 : last.quarter;
  return {
    started: true,
    finished: last.kind === "final",
    quarter,
    afc: last.afc,
    nfc: last.nfc,
  };
}

/**
 * Payout lines for one board.
 *  events:    ordered score_events (voided ones are ignored)
 *  numbers:   the board's drawn numbers, or null
 *  soldCount: paid squares on the board
 *  ownerOf:   idx -> { name, orderId } | null (null = unsold)
 *
 * Rules:
 *  - 0-0 at kickoff and every score change pays (sold) dollars, i.e. $100 on a full board.
 *  - End of Q1/Q2/Q3 pay 15/20/15 x sold dollars ($1,500/$2,000/$1,500 full).
 *  - Final pays the pot minus everything paid to sold squares, so money a
 *    winning UNSOLD square would have won rolls into the final.
 *  - Each event uses its quarter's numbers; overtime uses Q4's.
 */
export function computePayouts({ events, numbers, soldCount, ownerOf }) {
  const scale = soldCount / 100; // dollars multiplier
  const centsFor = (fullDollars) => Math.round(fullDollars * scale * 100);
  const potCents = soldCount * 100 * 100; // $100 per sold square

  const lines = [];
  let prev = null;
  for (const e of events) {
    if (e.voided) continue;
    let type = null;
    let amountCents = 0;
    if (e.kind === "start") {
      type = "start";
      amountCents = centsFor(FULL_BOARD.scoreChange);
    } else if (e.kind === "score") {
      if (!prev || prev.afc !== e.afc || prev.nfc !== e.nfc) {
        type = "change";
        amountCents = centsFor(FULL_BOARD.scoreChange);
      }
    } else if (e.kind === "quarter_end" && FULL_BOARD.quarter[e.quarter]) {
      type = "quarter";
      amountCents = centsFor(FULL_BOARD.quarter[e.quarter]);
    } else if (e.kind === "final") {
      type = "final";
    }
    if (e.kind === "start" || e.kind === "score") prev = e;
    if (!type) continue;

    const squareIdx = winningSquare(numbers, e.quarter, e.afc, e.nfc);
    const owner = squareIdx == null ? null : ownerOf(squareIdx);
    lines.push({
      eventId: e.id,
      type,
      quarter: e.quarter,
      afc: e.afc,
      nfc: e.nfc,
      label: e.label ?? null,
      amountCents,
      squareIdx,
      owner,
      unsold: squareIdx != null && !owner,
    });
  }

  // Everything except the final that actually goes to someone.
  const paidBeforeFinal = lines
    .filter((l) => l.type !== "final" && l.owner)
    .reduce((s, l) => s + l.amountCents, 0);
  const finalCents = Math.max(0, potCents - paidBeforeFinal);
  for (const l of lines) if (l.type === "final") l.amountCents = finalCents;

  const rolledCents = lines
    .filter((l) => l.type !== "final" && l.unsold)
    .reduce((s, l) => s + l.amountCents, 0);

  return {
    lines,
    potCents,
    soldCount,
    // While the game is on, what the final would pay if it ended now.
    projectedFinalCents: finalCents,
    rolledToFinalCents: rolledCents,
  };
}
