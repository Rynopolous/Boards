// End-to-end API walk-through against a running local server (node tools/local-server.mjs).
import assert from "node:assert/strict";
const B = process.env.BASE || "http://localhost:8888";
let cookie = "";
async function call(path, body, { method } = {}) {
  const res = await fetch(B + path, {
    method: method || (body ? "POST" : "GET"),
    headers: { ...(body ? { "content-type": "application/json" } : {}), cookie },
    body: body ? JSON.stringify(body) : undefined,
  });
  const sc = res.headers.get("set-cookie");
  if (sc) cookie = sc.split(";")[0];
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
const person = (i) => ({ firstName: `P${i}`, lastName: "Tester", phone: `612555${String(1000 + i)}` });

// Private: with no login, nothing but the login call works, and nothing leaks
let r;
const pending = { boardId: 1, squares: [0], ...person(1) };
for (const [path, body] of [["/api/boards"], ["/api/claim", pending], ["/api/waitlist", { ...person(1), boardId: 2 }], ["/api/admin/state"], ["/api/admin/games"],
  ["/api/admin/order", { orderId: 1, action: "mark_paid" }], ["/api/admin/board", { boardId: 1, action: "open" }], ["/api/admin/score", { action: "start" }]]) {
  r = await call(path, body);
  assert.equal(r.status, 401, `${path} must need a login`);
  assert.deepEqual(Object.keys(r.data), ["error"]);
}
cookie = "sb_admin=" + Buffer.from(JSON.stringify({ u: "ryan", exp: Date.now() + 1e9 })).toString("base64url") + ".forged";
assert.equal((await call("/api/boards")).status, 401, "forged cookie");
cookie = "";
for (const path of ["/api/venmo-email", "/api/order/ABCDEF", "/b/1/ryan", "/og.jpg"]) assert.equal((await call(path)).status, 404, `${path} is gone`);
r = await call("/api/login", { user: "ryan", password: "nope" });
assert.equal(r.status, 401);
r = await call("/api/login", { user: "ryan", password: "ryanpass123" });
assert.equal(r.status, 200);
console.log("✓ private: every endpoint needs a login, public pages and Venmo intake are gone");

// add people + conflict
r = await call("/api/claim", { boardId: 1, squares: [0, 1], ...person(1), seller: "ryan" });
assert.equal(r.status, 201, JSON.stringify(r.data));
const o1 = r.data.order;
assert.equal(o1.amountCents, 20000);
assert.ok(!/venmo/i.test(JSON.stringify(r.data)));
r = await call("/api/claim", { boardId: 1, squares: [1, 2], ...person(2), seller: "brock" });
assert.equal(r.status, 409); assert.deepEqual(r.data.taken, [1]);
r = await call("/api/claim", { boardId: 2, squares: [5], ...person(2), seller: "brock" });
assert.equal(r.status, 409, "board 2 closed");
r = await call("/api/claim", { boardId: 1, squares: [2], firstName: "x", lastName: "y", phone: "123" });
assert.equal(r.status, 400);
r = await call("/api/claim", { boardId: 1, squares: [2], firstName: "No", lastName: "Phone" });
assert.equal(r.status, 201, "phone is optional"); assert.equal(r.data.order.seller, "ryan", "defaults to whoever is logged in");
r = await call("/api/admin/order", { orderId: (await call("/api/admin/state")).data.orders.find((o) => o.code === o1.code).id, action: "mark_paid" });
assert.equal(r.status, 200);
console.log("✓ adding people, conflicts, optional phone");

// Concurrency: 5 people race for the same square
const race = await Promise.all([10, 11, 12, 13, 14].map((i) => call("/api/claim", { boardId: 1, squares: [50], ...person(i) })));
assert.equal(race.filter((x) => x.status === 201).length, 1, "exactly one wins the race");
console.log("✓ race for one square: one winner");

// Waitlist
r = await call("/api/waitlist", { ...person(20), squaresWanted: 2, seller: "brock" });
assert.equal(r.status, 201);

// Admin
r = await call("/api/admin/state");
assert.equal(r.status, 200);
const st = r.data;
assert.ok(!/venmo/i.test(JSON.stringify(st)));
assert.equal(st.waitlist.length, 1);

// Fill board 1: everyone else buys cash, admin marks paid.
const open = st.boards[0].squares.map((s, i) => (s.s === "open" ? i : -1)).filter((i) => i >= 0);
let n = 100;
for (let k = 0; k < open.length; k += 10) {
  const chunk = open.slice(k, k + 10);
  r = await call("/api/claim", { boardId: 1, squares: chunk, ...person(n++), seller: "brock" });
  assert.equal(r.status, 201, JSON.stringify(r.data));
}
r = await call("/api/admin/state");
assert.equal(r.data.boards[0].counts.open, 0);
r = await call("/api/admin/board", { boardId: 1, action: "draw" });
assert.equal(r.status, 409, "can't draw with unpaid");
for (const o of r.data && (await call("/api/admin/state")).data.orders.filter((o) => o.status === "pending")) {
  const x = await call("/api/admin/order", { orderId: o.id, action: "mark_paid" });
  assert.equal(x.status, 200);
}
r = await call("/api/admin/board", { boardId: 1, action: "draw" });
assert.equal(r.status, 200, JSON.stringify(r.data));
r = await call("/api/claim", { boardId: 1, squares: [3], ...person(999) });
assert.equal(r.status, 409);
console.log("✓ board filled, paid, numbers drawn & locked");

// Board 2: waitlist first
r = await call("/api/admin/board", { boardId: 2, action: "open_waitlist", hours: 24 });
assert.equal(r.status, 200);
r = await call("/api/claim", { boardId: 2, squares: [0, 1], ...person(20), seller: "brock" });
assert.equal(r.status, 201);
assert.equal((await call("/api/admin/state")).data.waitlist[0].status, "bought");
console.log("✓ board 2 waitlist priority");

// Game: 0-0, TD+PAT, end Q1, overturned FG, halftime, Q3 end, safety, final
const g = async (body) => { const x = await call("/api/admin/score", body); assert.equal(x.status, 200, JSON.stringify(x.data)); };
await g({ action: "start" });
await g({ action: "add", team: "afc", points: 6 });
await g({ action: "add", team: "afc", points: 1 });
await g({ action: "end_quarter" });
await g({ action: "add", team: "nfc", points: 3 });
await g({ action: "undo" }); // overturned
await g({ action: "add", team: "nfc", points: 3 });
await g({ action: "end_quarter" });
await g({ action: "end_quarter" });
await g({ action: "add", team: "nfc", points: 2 });
await g({ action: "final" });
r = await call("/api/boards");
const p = r.data.boards[0].payouts;
const total = p.lines.reduce((s, l) => s + l.amountCents, 0);
assert.equal(total, 1000000, "board 1 pays out exactly $10,000");
assert.equal(p.lines.filter((l) => l.type === "start" || l.type === "change").length, 5);
assert.equal(p.lines.find((l) => l.type === "final").amountCents, 1000000 - 500000 - 50000);
assert.ok(p.lines.every((l) => l.owner), "every square sold so every line has a winner");
console.log("✓ game: 5 score changes ($500), quarters $5,000, final $4,500 = $10,000");
assert.equal(r.data.boards[1].payouts.lines.every((l) => l.squareIdx === null), true, "board 2 undrawn → no winners");

// Housekeeping: expire a hold
r = await call("/api/admin/state");
console.log("✓ all API checks passed");
