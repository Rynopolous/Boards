import { test } from "node:test";
import assert from "node:assert/strict";
import { computePayouts, drawNumbers, gameState, winningSquare } from "../lib/game.mjs";
import { matchPayment, parseVenmoEmail } from "../lib/venmo.mjs";
import { normalizePhone } from "../lib/util.mjs";

// Identity numbers: column digit = column index, row digit = row index.
const ident = () => ({ afc: [0,1,2,3,4,5,6,7,8,9], nfc: [0,1,2,3,4,5,6,7,8,9] });
const numbers = { 1: ident(), 2: ident(), 3: ident(), 4: ident() };
let id = 0;
const ev = (kind, quarter, afc, nfc, voided = false) => ({ id: ++id, kind, quarter, afc, nfc, voided });

test("draw gives each quarter a permutation of 0-9", () => {
  const n = drawNumbers();
  for (const q of [1, 2, 3, 4]) {
    assert.deepEqual([...n[q].afc].sort(), [0,1,2,3,4,5,6,7,8,9]);
    assert.deepEqual([...n[q].nfc].sort(), [0,1,2,3,4,5,6,7,8,9]);
  }
});

test("winning square uses last digits; OT uses Q4 numbers", () => {
  assert.equal(winningSquare(numbers, 1, 7, 3), 37);   // row 3 (NFC), col 7 (AFC)
  assert.equal(winningSquare(numbers, 2, 17, 10), 7);
  const n = { ...numbers, 4: { afc: [9,8,7,6,5,4,3,2,1,0], nfc: ident().nfc } };
  assert.equal(winningSquare(n, 5, 0, 0), 9);
});

test("full board: every change $100, quarters 1500/2000/1500, final is the rest", () => {
  const events = [
    ev("start", 1, 0, 0),
    ev("score", 1, 6, 0), ev("score", 1, 7, 0),        // TD + PAT = 2 changes
    ev("quarter_end", 1, 7, 0),
    ev("score", 2, 7, 3),
    ev("score", 2, 13, 3, true),                        // overturned: voided, doesn't count
    ev("quarter_end", 2, 7, 3),
    ev("quarter_end", 3, 7, 3),
    ev("score", 4, 7, 9), ev("score", 4, 7, 11),       // TD + 2-pt
    ev("final", 4, 7, 11),
  ];
  const r = computePayouts({ events, numbers, soldCount: 100, ownerOf: (i) => ({ name: `sq${i}` }) });
  const byType = (t) => r.lines.filter((l) => l.type === t);
  assert.equal(byType("start").length + byType("change").length, 6);
  assert.ok([...byType("start"), ...byType("change")].every((l) => l.amountCents === 10000));
  assert.deepEqual(byType("quarter").map((l) => l.amountCents), [150000, 200000, 150000]);
  assert.equal(byType("final")[0].amountCents, 1000000 - 500000 - 60000);
  const total = r.lines.reduce((s, l) => s + l.amountCents, 0);
  assert.equal(total, r.potCents, "pays out exactly the pot");
});

test("70 sold: payouts scale, unsold winners roll into the final", () => {
  const owned = new Set(Array.from({ length: 70 }, (_, i) => i + 30)); // squares 30-99 sold
  const events = [ev("start", 1, 0, 0), ev("score", 1, 3, 3), ev("quarter_end", 1, 3, 3), ev("final", 4, 3, 3)];
  const r = computePayouts({ events, numbers, soldCount: 70, ownerOf: (i) => (owned.has(i) ? { name: "x" } : null) });
  const [start, change, q1, fin] = r.lines;
  assert.equal(start.amountCents, 7000);               // $70
  assert.ok(start.unsold);                              // square 0 unsold
  assert.equal(change.squareIdx, 33);
  assert.equal(q1.amountCents, 105000);                 // $1,050
  assert.equal(r.potCents, 700000);
  assert.equal(fin.amountCents, 700000 - 7000 - 105000); // start's $70 rolled to final
  assert.equal(r.rolledToFinalCents, 7000);
});

test("game state follows quarters and overtime", () => {
  assert.equal(gameState([]).started, false);
  const s = gameState([ev("start", 1, 0, 0), ev("quarter_end", 1, 0, 0)]);
  assert.equal(s.quarter, 2);
  assert.equal(gameState([ev("quarter_end", 4, 10, 10)]).quarter, 5);
});

test("venmo email parsing and matching", () => {
  const p = parseVenmoEmail("Jane Doe paid you $200.00", "Board 1 K7Q2XM\nPayment ID 123");
  assert.equal(p.payerName, "Jane Doe");
  assert.equal(p.amountCents, 20000);
  assert.ok(p.codes.includes("K7Q2XM"));
  assert.equal(parseVenmoEmail("You paid Jane $5.00", ""), null);
  const order = { id: 1, code: "K7Q2XM", status: "pending", amount_cents: 20000 };
  assert.deepEqual(matchPayment(p, [order]).paidOrderIds, [1]);
  assert.match(matchPayment({ ...p, amountCents: 10000 }, [order]).issue, /comes to \$200/);
  assert.match(matchPayment(p, []).issue, /No order code/);
  const two = [order, { id: 2, code: "ABCDEF", status: "pending", amount_cents: 10000 }];
  assert.deepEqual(matchPayment({ ...p, amountCents: 30000 }, two).paidOrderIds, [1, 2]);
});

test("phone normalization", () => {
  assert.equal(normalizePhone("(612) 555-1234"), "6125551234");
  assert.equal(normalizePhone("+1 612 555 1234"), "6125551234");
  assert.equal(normalizePhone("555-1234"), null);
});
