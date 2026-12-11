# Asman Cinema

Full-stack cinema web app for Bishkek, Kyrgyzstan (Node.js + Express + SQLite).

## Features
- **3 languages:** Kyrgyz (default), Russian, English (switcher in the header)
- **Light / Dark mode** (toggle in the header)
- **Account system:** register, sign in, sign out (bcrypt passwords, DB-backed sessions)
- **Auth gate:** visitors must sign in before using the site
- **Now showing:** real Kyrgyz and international films, with some free screenings
- **Movie details & showtimes:** 7-day schedule, halls, prices
- **Seat selection:** visual seat map (available / selected / taken)
- **Booking + payment:** demo card checkout; free screenings book without a card
- **My tickets / profile:** booking history and confirmed tickets (saved in DB)
- **IMDB Top 250:** searchable/sortable list sourced from IMDB-derived data
- **Owner-only admin panel:** add/edit/delete films and schedule/delete showtimes

## Run locally
```bash
npm install
cp .env.example .env   # edit values
npm start
```
Open http://localhost:3000

## Owner-only admin (important)
The admin panel (`/admin`) is **only for the owner**. No public demo admin account is created.

To enable admin access, set these environment variables:
- `OWNER_EMAIL` — your email (only this account can open `/admin`)
- `ADMIN_PASSWORD` — your password (used to create/reset the owner account on startup)
- `ADMIN_NAME` — optional display name

Then register/sign in with that same email. On Render, set these in **Environment**.

## Cross-device login & saved progress
Accounts, sessions, tickets, and bookings are stored in the SQLite database and login works by **email + password** on any device.

**Important for Render free tier:** Render's free web service uses an ephemeral filesystem, so the local SQLite file is reset on redeploy/restart/spin-down. That means accounts/tickets can be "forgotten" after a restart. To keep data permanently:
1. Add a **Render Persistent Disk** to your service (e.g. mount path `/var/data`).
2. Set env var `DATABASE_PATH=/var/data/cinema.db`.
3. Redeploy.

With a persistent disk, the same email+password and all progress (tickets/bookings) work across devices.

## Environment variables
See `.env.example`.

- `PORT` — server port (default 3000)
- `SESSION_SECRET` — long random secret
- `OWNER_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_NAME` — owner admin access
- `DATABASE_PATH` — optional SQLite path (use persistent disk in production)

## Demo payment
Checkout is a demo flow (no real money). Any Luhn-valid 16-digit card works; numbers ending `0000` are declined. Free screenings do not require a card.

## Tech
- Node.js (>=22), Express, EJS
- SQLite via `node:sqlite` (WAL mode)
- `bcryptjs` for password hashing
- `express-session` + custom SQLite session store
