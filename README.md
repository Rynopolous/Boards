# Super Bowl Squares

Private site for Ryan and Brock to organize and run football squares boards. Nobody else has access: every page and API call that shows or changes data needs an admin login. Admins add people to squares, mark them paid, draw numbers, and score the game live. The site doesn't handle or track payment methods.

## Pieces
- `public/`: board page where admins add people (`index.html`) and admin page (`admin.html`). No build step.
- `netlify/functions/`: API (login, claim, boards, waitlist, admin, hourly cleanup, auto scoring).
- `netlify/database/migrations/`: Netlify Database (Postgres) schema.
- `lib/`: shared logic. `lib/game.mjs` has all payout rules.
- `tools/local-server.mjs`: run everything locally with an in-memory database.

## Environment variables (Netlify > Project configuration > Environment variables, scope Functions)
| Name | What |
|---|---|
| `SESSION_SECRET` | Long random string (signs admin logins) |
| `ADMIN_PASSWORD_RYAN`, `ADMIN_PASSWORD_BROCK` | Admin passwords (8+ characters) |
| `NTFY_TOPICS` | Comma-separated private ntfy topic names for push alerts |

## Links
- Boards: `https://SITE/`
- Admin: `https://SITE/admin.html`

## Payout rules (lib/game.mjs)
Every score change pays $100 (0-0 kickoff included, PATs and 2-pt tries count separately; "Undo last" removes overturned scores). End of Q1/Q2/Q3 pay $1,500/$2,000/$1,500. Final pays the rest of the pot. Overtime uses Q4 numbers; final is the score after OT. If a board isn't full, everything scales by squares sold / 100, and money an unsold square would win goes to the final.

## Local testing
```
npm install
node tools/local-server.mjs     # http://localhost:8888 (uses .env)
npm test                        # payout + parsing unit tests
node tests/api-flow.mjs         # full API walk-through against the local server
```
