# Super Bowl Squares

Two 10x10 boards, $100 a square. Buyers pick squares from a texted link, pay by Venmo or cash, and their squares stay held (48h) until paid. Admins (Ryan, Brock) get phone push notifications, verify payments, open Board 2 to the waitlist, draw numbers, and score the game live.

## Pieces
- `public/`: buyer page (`index.html`) and admin page (`admin.html`). No build step.
- `netlify/functions/`: API (claim, boards, order status, waitlist, admin, Venmo email intake, hourly cleanup).
- `netlify/database/migrations/`: Netlify Database (Postgres) schema.
- `lib/`: shared logic. `lib/game.mjs` has all payout rules.
- `tools/venmo-gmail.gs`: Google Apps Script each admin installs in the Gmail that gets Venmo emails.
- `tools/local-server.mjs`: run everything locally with an in-memory database.

## Environment variables (Netlify > Project configuration > Environment variables, scope Functions)
| Name | What |
|---|---|
| `SESSION_SECRET` | Long random string (signs admin logins) |
| `ADMIN_PASSWORD_RYAN`, `ADMIN_PASSWORD_BROCK` | Admin passwords (8+ characters) |
| `VENMO_USERNAME_RYAN`, `VENMO_USERNAME_BROCK` | Venmo usernames, without @ |
| `VENMO_WEBHOOK_SECRET_RYAN`, `VENMO_WEBHOOK_SECRET_BROCK` | Long random strings; each goes into that admin's Gmail script |
| `NTFY_TOPICS` | Comma-separated private ntfy topic names for push alerts |

## Links
- Ryan's selling link: `https://SITE/?s=ryan` · Brock's: `https://SITE/?s=brock`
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
