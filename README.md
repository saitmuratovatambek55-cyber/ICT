# Asman Cinema

Full-stack cinema web app for Bishkek, Kyrgyzstan (Node.js + Express + SQLite).

## Features
- **3 languages:** Kyrgyz (default), Russian, English
- **Light / Dark mode**
- **Auth:** Sign up / Sign in (local SQLite fallback) + **Supabase Auth** when configured (cross-device accounts)
- **Registration form:** Full Name, Email, Password (show/hide), Terms & Privacy note
- **Now showing / catalog:** Kyrgyz + international films, genre filters, free screenings
- **Movie details:** posters, synopsis, ratings, showtimes, embedded YouTube trailer player (TMDB trailer key support)
- **Free movie playback:** HTML5 `<video>` player for direct `.mp4/.m3u8` URLs (play/pause/fullscreen + error fallback)
- **Booking:** seat selection, demo card checkout, free bookings without card
- **Personal Library:** rented/purchased tickets, watchlist, watch history
- **IMDB Top 250** (local dataset)
- **Owner-only admin panel:** films + showtimes CRUD

## Run locally
```bash
npm install
cp .env.example .env
# edit .env (see below)
npm start
```
Open http://localhost:3000

## Where to paste API keys (.env)
Copy `.env.example` to `.env` and fill these:

```env
# Supabase (real cross-device auth)
SUPABASE_URL=https://YOUR_PROJECT_ID.supabase.co
SUPABASE_ANON_KEY=your-supabase-anon-key-here
SUPABASE_SERVICE_ROLE_KEY=your-supabase-service-role-key-here   # optional but recommended (server-side)

# TMDB (real movie posters/trailers/metadata)
TMDB_API_KEY=your-tmdb-api-key-here
TMDB_LANGUAGE=en-US
```

### Supabase setup (for cross-device login)
1. Create a project at https://supabase.com
2. In **Project Settings -> API** copy:
   - Project URL -> `SUPABASE_URL`
   - `anon` public key -> `SUPABASE_ANON_KEY`
   - `service_role` key -> `SUPABASE_SERVICE_ROLE_KEY` (server only)
3. In **SQL Editor** run `supabase-setup.sql` (included in this repo) to create the `profiles` table.
4. In **Authentication -> Providers -> Email** you can disable email confirmation for instant sign-in after sign-up (or keep it enabled; the app will show a "confirm your email" message).

When Supabase keys are set, sign-up/sign-in uses Supabase Auth and profile data is saved to Supabase `profiles` (and mirrored locally for bookings/watchlist).

### TMDB setup
1. Create an account at https://www.themoviedb.org
2. Create an API key (Settings -> API)
3. Paste into `TMDB_API_KEY`

When TMDB is configured, the app can enrich movie trailers/metadata using TMDB.

## Owner-only admin
Set these env vars (Render Environment / `.env`):
- `OWNER_EMAIL` — your email (only this account can open `/admin`)
- `ADMIN_PASSWORD` — password (local fallback / owner seeding)
- `ADMIN_NAME` — optional

## Cross-device persistence notes
- **Supabase Auth** persists accounts across devices.
- Cinema data (tickets/watchlist/history/sessions) is stored in local SQLite. On Render Free the filesystem is ephemeral, so set a persistent disk and:
  - `DATABASE_PATH=/var/data/cinema.db`

## Demo payment
Demo checkout only (no real money). Luhn-valid card works; card ending `0000` is declined. Free screenings/movies do not require a card.
