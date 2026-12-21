-- Boards: one row per 10x10 board.
CREATE TABLE boards (
  id              INTEGER PRIMARY KEY,
  name            TEXT NOT NULL,
  -- closed: waitlist only | priority: waitlist phones only | open: anyone | locked: numbers drawn, no more sales
  status          TEXT NOT NULL DEFAULT 'closed',
  priority_until  TIMESTAMPTZ,
  price_cents     INTEGER NOT NULL DEFAULT 10000,
  afc_team        TEXT,
  nfc_team        TEXT,
  numbers         JSONB,           -- {"1":{"afc":[..10],"nfc":[..10]}, "2":..., "3":..., "4":...}
  numbers_drawn_at TIMESTAMPTZ,
  numbers_drawn_by TEXT,
  full_notified   BOOLEAN NOT NULL DEFAULT FALSE
);

INSERT INTO boards (id, name, status) VALUES (1, 'Board 1', 'open'), (2, 'Board 2', 'closed');

-- Orders: one checkout (one or more squares) by one person.
CREATE TABLE orders (
  id            SERIAL PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,
  board_id      INTEGER NOT NULL REFERENCES boards(id),
  first_name    TEXT NOT NULL,
  last_name     TEXT NOT NULL,
  phone         TEXT NOT NULL,      -- 10 digits, US
  seller        TEXT NOT NULL,      -- admin id who sold it (ryan | brock)
  method        TEXT NOT NULL,      -- venmo | cash
  status        TEXT NOT NULL DEFAULT 'pending', -- pending | paid | released | refunded
  squares       INTEGER[] NOT NULL,
  amount_cents  INTEGER NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at    TIMESTAMPTZ NOT NULL,
  reminded_at   TIMESTAMPTZ,
  paid_at       TIMESTAMPTZ,
  paid_via      TEXT,               -- venmo_auto | venmo_manual | cash
  verified_by   TEXT,
  released_at   TIMESTAMPTZ,
  released_reason TEXT,
  notes         TEXT
);
CREATE INDEX orders_status_idx ON orders(status);
CREATE INDEX orders_phone_idx ON orders(phone);

-- Squares: 100 per board. order_id is set while pending or paid.
CREATE TABLE squares (
  board_id  INTEGER NOT NULL REFERENCES boards(id),
  idx       INTEGER NOT NULL CHECK (idx BETWEEN 0 AND 99),
  order_id  INTEGER REFERENCES orders(id),
  PRIMARY KEY (board_id, idx)
);
INSERT INTO squares (board_id, idx)
  SELECT b, i FROM generate_series(1, 2) AS b, generate_series(0, 99) AS i;

-- Board 2 waitlist.
CREATE TABLE waitlist (
  id             SERIAL PRIMARY KEY,
  first_name     TEXT NOT NULL,
  last_name      TEXT NOT NULL,
  phone          TEXT NOT NULL,
  squares_wanted INTEGER NOT NULL DEFAULT 1,
  seller         TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'waiting', -- waiting | notified | removed
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  notified_at    TIMESTAMPTZ
);
CREATE UNIQUE INDEX waitlist_phone_active ON waitlist(phone) WHERE status <> 'removed';

-- Venmo "paid you" emails forwarded by the Gmail script.
CREATE TABLE venmo_payments (
  id               SERIAL PRIMARY KEY,
  message_id       TEXT NOT NULL UNIQUE,
  admin            TEXT NOT NULL,     -- whose Venmo received it
  received_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  payer_name       TEXT,
  amount_cents     INTEGER,
  note             TEXT,
  subject          TEXT,
  status           TEXT NOT NULL DEFAULT 'unmatched', -- matched | unmatched | ignored
  matched_order_ids INTEGER[],       -- orders this payment paid for
  suggested_order_id INTEGER REFERENCES orders(id), -- code found but something didn't line up
  issue            TEXT,              -- why it needs review
  matched_by       TEXT
);

-- Game log shared by both boards. Undo marks an event voided.
CREATE TABLE score_events (
  id          SERIAL PRIMARY KEY,
  kind        TEXT NOT NULL,     -- start | score | quarter_end | final
  quarter     INTEGER NOT NULL,  -- 1-4, 5 = overtime
  afc         INTEGER NOT NULL,
  nfc         INTEGER NOT NULL,
  label       TEXT,
  voided      BOOLEAN NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by  TEXT
);

-- Which payouts have been sent to winners.
CREATE TABLE payouts_sent (
  board_id   INTEGER NOT NULL REFERENCES boards(id),
  event_id   INTEGER NOT NULL REFERENCES score_events(id),
  sent_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_by    TEXT,
  PRIMARY KEY (board_id, event_id)
);
