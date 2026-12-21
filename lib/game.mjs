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

/** Squares per side: 10 for a 100-square board, 5 for a 25-square board. */
export const sideOf = (size) => (size === 25 ? 5 : 10);

/**
 * Square index (row * 10 + col, on every board size). Columns carry the top
 * ("afc") team's digits, rows the side ("nfc") team's. On a 25-square board each
 * row and column covers two digits: numbers[q].afc[2c] and [2c+1] belong to column c.
 */
export function winningSquare(numbers, quarter, afc, nfc, size = 100) {
  const n = numbersForQuarter(numbers, quarter);
  if (!n) return null;
  const per = 10 / sideOf(size);
  const col = n.afc.indexOf(afc % 10);
  const row = n.nfc.indexOf(nfc % 10);
  if (col < 0 || row < 0) return null;
  return Math.floor(row / per) * 10 + Math.floor(col / per);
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
export function computePayouts({
  events, numbers, soldCount, ownerOf,
  size = 100,
  priceCents = 10000,
  perScoreCents = FULL_BOARD.scoreChange * 100,
  quarterCents = [FULL_BOARD.quarter[1] * 100, FULL_BOARD.quarter[2] * 100, FULL_BOARD.quarter[3] * 100],
}) {
  // Amounts are for a full board; a partly sold board scales them by squares sold / size.
  const scale = soldCount / size;
  const centsFor = (fullCents) => Math.round(fullCents * scale);
  const potCents = soldCount * priceCents;

  const lines = [];
  let prev = null;
  for (const e of events) {
    if (e.voided) continue;
    let type = null;
    let amountCents = 0;
    if (e.kind === "start") {
      if (perScoreCents > 0) {
        type = "start";
        amountCents = centsFor(perScoreCents);
      }
    } else if (e.kind === "score") {
      if (perScoreCents > 0 && (!prev || prev.afc !== e.afc || prev.nfc !== e.nfc)) {
        type = "change";
        amountCents = centsFor(perScoreCents);
      }
    } else if (e.kind === "quarter_end" && e.quarter <= 3 && quarterCents[e.quarter - 1] > 0) {
      type = "quarter";
      amountCents = centsFor(quarterCents[e.quarter - 1]);
    } else if (e.kind === "final") {
      type = "final";
    }
    if (e.kind === "start" || e.kind === "score") prev = e;
    if (!type) continue;

    const squareIdx = winningSquare(numbers, e.quarter, e.afc, e.nfc, size);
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
