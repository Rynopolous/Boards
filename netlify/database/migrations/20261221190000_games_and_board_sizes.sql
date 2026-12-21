-- Games: each board belongs to one game. Game 1 is the Super Bowl (both 100-square boards).
CREATE TABLE games (
  id              SERIAL PRIMARY KEY,
  name            TEXT NOT NULL,
  espn_id         TEXT UNIQUE,          -- ESPN event id when the game is linked to the free score feed
  starts_at       TIMESTAMPTZ,
  top_side        TEXT NOT NULL DEFAULT 'away', -- which ESPN team goes across the top (the board's "afc" side): away | home
  auto_score      BOOLEAN NOT NULL DEFAULT FALSE,
  last_synced_at  TIMESTAMPTZ,
  sync_note       TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO games (id, name) VALUES (1, 'Super Bowl');
SELECT setval('games_id_seq', 1);

-- Boards: size, payout settings (full-board amounts in cents; the final gets whatever is left), game, hidden.
ALTER TABLE boards ADD COLUMN game_id INTEGER REFERENCES games(id);
UPDATE boards SET game_id = 1;
ALTER TABLE boards ALTER COLUMN game_id SET NOT NULL;
ALTER TABLE boards ADD COLUMN size INTEGER NOT NULL DEFAULT 100 CHECK (size IN (25, 100));
ALTER TABLE boards ADD COLUMN per_score_cents INTEGER NOT NULL DEFAULT 10000;
ALTER TABLE boards ADD COLUMN quarter_cents INTEGER[] NOT NULL DEFAULT '{150000,200000,150000}';
ALTER TABLE boards ADD COLUMN hidden BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE boards ADD COLUMN created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- Score log is per game now.
ALTER TABLE score_events ADD COLUMN game_id INTEGER REFERENCES games(id);
UPDATE score_events SET game_id = 1;
ALTER TABLE score_events ALTER COLUMN game_id SET NOT NULL;
CREATE INDEX score_events_game_idx ON score_events(game_id);
