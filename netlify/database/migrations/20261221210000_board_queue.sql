-- Each waitlist entry is for one board (the board waiting to open). Existing entries were for Board 2.
ALTER TABLE waitlist ADD COLUMN board_id INTEGER REFERENCES boards(id);
UPDATE waitlist SET board_id = 2;
ALTER TABLE waitlist ALTER COLUMN board_id SET NOT NULL;
DROP INDEX waitlist_phone_active;
CREATE UNIQUE INDEX waitlist_board_phone_active ON waitlist(board_id, phone) WHERE status <> 'removed';

-- A later board for the same game waits ("not open yet") until the earlier one fills.
-- Applies to boards already made that nobody has claimed squares on yet.
UPDATE boards b SET status = 'closed', priority_until = NULL
 WHERE b.status = 'open' AND NOT b.hidden
   AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.board_id = b.id AND o.status IN ('pending', 'paid'))
   AND EXISTS (SELECT 1 FROM boards e WHERE e.game_id = b.game_id AND e.id < b.id AND NOT e.hidden AND e.status IN ('open', 'priority'));
