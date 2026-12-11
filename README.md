# Asman Cinema

A full-stack local cinema website for **Asman Cinema** (Bishkek, Kyrgyzstan).  
Built with Node.js, Express, EJS, and SQLite (Node's built-in `node:sqlite`).

The app includes:
- **Authentication**: sign up, sign in, sign out (session-based, passwords hashed with bcryptjs). First-time visitors are asked to sign in before accessing the site.
- **Movies**: a curated "Now Showing" lineup with a strong focus on Kyrgyz cinema, plus international favourites.
- **Ticket booking**: pick a showtime, choose seats on an interactive seat map, and confirm your booking.
- **Payment**: a complete demo checkout flow (card form + validation + transaction record). No real money is charged.
- **My Tickets**: booking history and printable ticket confirmations.
- **IMDB Top 250**: a searchable/sortable list of the IMDB Top 250 movies (sourced from the IMDB chart data) with posters, ratings, genres, and directors.
- **Profile**: account info and booking stats.

## Tech stack

- **Backend**: Node.js + Express
- **Database**: SQLite via `node:sqlite` (`DatabaseSync`) — file stored at `data/cinema.db`
- **Views**: EJS templates
- **Auth**: `express-session` + a small custom SQLite session store
- **Styling**: hand-crafted CSS (cinematic dark/gold aesthetic, responsive)

## Project structure

```text
.
├── server.js                 # App entry point (routes, auth gate, server)
├── package.json
├── .gitignore
├── data/                     # SQLite DB (created at runtime, gitignored)
├── public/
│   ├── css/styles.css        # All styles
│   └── js/main.js            # Small UI helpers (nav, card preview)
├── src/
│   ├── db/
│   │   ├── database.js       # DB connection, schema, transaction helper
│   │   └── seed.js           # Seeds Top 250, movies, and showtimes
│   ├── data/
│   │   └── top250.json       # IMDB Top 250 source data
│   └── middleware/
│       └── sqliteSessionStore.js  # Express-session SQLite store
└── views/
    ├── partials/             # head, nav, footer
    ├── welcome.ejs           # Sign in / sign up (auth gate)
    ├── home.ejs
    ├── movies.ejs
    ├── movie.ejs
    ├── booking.ejs           # Seat selection
    ├── checkout.ejs          # Payment
    ├── tickets.ejs           # My tickets
    ├── ticket.ejs            # Single ticket confirmation
    ├── top250.ejs            # IMDB Top 250
    ├── profile.ejs
    └── 404.ejs
```

## Run locally

```bash
npm install
npm start
```

Then open http://localhost:3000

On first visit you'll be prompted to create an account (sign up) before entering the site.

## Notes

- **Database**: the schema is created automatically on startup, and the database is seeded with the IMDB Top 250, the cinema's movie lineup, and 7 days of showtimes.
- **Payments**: the checkout is a demo flow. Card numbers are validated with a Luhn check and only the last 4 digits are stored. Use any Luhn-valid 16-digit number (e.g. `4111 1111 1111 1111`). Numbers ending in `0000` simulate a declined payment.
- **Seats**: seats are reserved when a booking is created and confirmed on payment. Unpaid pending bookings expire automatically after 15 minutes.
