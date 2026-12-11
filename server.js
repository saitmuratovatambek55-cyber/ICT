/**
 * Asman Cinema — main server entry.
 * Express + EJS + SQLite (node:sqlite) + session auth.
 */
const path = require('path');
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');

const { db } = require('./src/db/database');
const { seedAll } = require('./src/db/seed');
const SqliteSessionStore = require('./src/middleware/sqliteSessionStore');

// ---------- Seed ----------
const seedResult = seedAll();
console.log('[seed]', JSON.stringify(seedResult));

const app = express();
const PORT = process.env.PORT || 3000;

// Behind the e2b preview proxy we need to trust the first proxy hop so
// secure cookies & req.protocol work as expected.
app.set('trust proxy', 1);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// ---------- Middleware ----------
app.use(express.urlencoded({ extended: false }));
app.use(express.json());
app.use('/public', express.static(path.join(__dirname, 'public'), {
  maxAge: '1h',
  etag: true,
}));

app.use(session({
  name: 'asman.sid',
  secret: process.env.SESSION_SECRET || 'asman-cinema-dev-secret-change-me',
  resave: false,
  saveUninitialized: false,
  store: new SqliteSessionStore(db),
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: 'auto',      // trust proxy decides
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
  },
}));

// Expose current user + helpers to all templates
app.use((req, res, next) => {
  res.locals.currentUser = req.session.user || null;
  res.locals.path = req.path;
  // Small helper for formatting KGS
  res.locals.formatKgs = (n) => Number(n).toLocaleString('en-US');
  // Today's date as YYYY-MM-DD (server local) for showtime filtering
  const now = new Date();
  const pad = (x) => String(x).padStart(2, '0');
  res.locals.today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  next();
});

// ---------- Auth gate ----------
// "When the present first tries they have to sign in" —
// unauthenticated visitors are redirected to /welcome (the sign-in/sign-up screen).
const PUBLIC_PATHS = new Set(['/welcome', '/login', '/register', '/favicon.ico']);
function isPublic(req) {
  if (PUBLIC_PATHS.has(req.path)) return true;
  if (req.path.startsWith('/public/')) return true;
  if (req.path === '/api/health') return true;
  return false;
}

app.use((req, res, next) => {
  if (isPublic(req)) return next();
  if (req.session && req.session.user) return next();
  // For API/AJAX requests return 401 JSON, otherwise redirect to welcome.
  if (req.path.startsWith('/api/') || req.xhr || (req.headers.accept || '').includes('application/json')) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  return res.redirect('/welcome');
});

// ---------- Helpers ----------
function requireAuth(req, res, next) {
  if (req.session && req.session.user) return next();
  return res.redirect('/welcome');
}

function sanitizeUser(row) {
  if (!row) return null;
  return { id: row.id, name: row.name, email: row.email, phone: row.phone, created_at: row.created_at };
}

function makeRef() {
  // Human-friendly transaction reference: ASM-YYYYMMDD-XXXXXX
  const d = new Date();
  const pad = (x) => String(x).padStart(2, '0');
  const date = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `ASM-${date}-${rand}`;
}

// Release seats from pending (unpaid) bookings older than 15 minutes.
function cleanupExpiredPendingBookings() {
  try {
    const expired = db.prepare(`
      SELECT id FROM bookings
      WHERE status = 'pending' AND created_at <= datetime('now', '-15 minutes')
    `).all();
    if (expired.length === 0) return 0;
    const removeSeats = db.prepare('DELETE FROM booking_seats WHERE booking_id = ?');
    const markExpired = db.prepare("UPDATE bookings SET status = 'expired' WHERE id = ?");
    const tx = db.transaction((rows) => {
      for (const row of rows) {
        removeSeats.run(row.id);
        markExpired.run(row.id);
      }
    });
    tx(expired);
    return expired.length;
  } catch (err) {
    console.error('Cleanup error:', err);
    return 0;
  }
}

// ---------- Auth routes ----------
app.get('/welcome', (req, res) => {
  if (req.session && req.session.user) return res.redirect('/');
  res.render('welcome', { error: null, form: {}, mode: 'login' });
});

app.get('/login', (req, res) => {
  if (req.session && req.session.user) return res.redirect('/');
  res.render('welcome', { error: null, form: {}, mode: 'login' });
});

app.get('/register', (req, res) => {
  if (req.session && req.session.user) return res.redirect('/');
  res.render('welcome', { error: null, form: {}, mode: 'register' });
});

app.post('/register', (req, res) => {
  try {
    const name = (req.body.name || '').trim();
    const email = (req.body.email || '').trim().toLowerCase();
    const phone = (req.body.phone || '').trim();
    const password = req.body.password || '';
    const confirm = req.body.confirm || '';

    const form = { name, email, phone };

    if (!name || name.length < 2) {
      return res.status(400).render('welcome', { error: 'Please enter your full name (at least 2 characters).', form, mode: 'register' });
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).render('welcome', { error: 'Please enter a valid email address.', form, mode: 'register' });
    }
    if (!password || password.length < 6) {
      return res.status(400).render('welcome', { error: 'Password must be at least 6 characters.', form, mode: 'register' });
    }
    if (password !== confirm) {
      return res.status(400).render('welcome', { error: 'Passwords do not match.', form, mode: 'register' });
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      return res.status(409).render('welcome', { error: 'An account with this email already exists. Please sign in.', form, mode: 'register' });
    }

    const hash = bcrypt.hashSync(password, 10);
    const info = db.prepare(
      'INSERT INTO users (name, email, phone, password_hash) VALUES (?, ?, ?, ?)'
    ).run(name, email, phone || null, hash);

    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
    req.session.user = sanitizeUser(user);
    return req.session.save(() => res.redirect('/'));
  } catch (err) {
    console.error('Register error:', err);
    return res.status(500).render('welcome', { error: 'Something went wrong. Please try again.', form: req.body, mode: 'register' });
  }
});

app.post('/login', (req, res) => {
  try {
    const email = (req.body.email || '').trim().toLowerCase();
    const password = req.body.password || '';
    const form = { email };

    if (!email || !password) {
      return res.status(400).render('welcome', { error: 'Please enter your email and password.', form, mode: 'login' });
    }

    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!user || !bcrypt.compareSync(password, user.password_hash)) {
      return res.status(401).render('welcome', { error: 'Incorrect email or password.', form, mode: 'login' });
    }

    req.session.user = sanitizeUser(user);
    return req.session.save(() => res.redirect('/'));
  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).render('welcome', { error: 'Something went wrong. Please try again.', form: { email: req.body.email }, mode: 'login' });
  }
});

app.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('asman.sid');
    res.redirect('/welcome');
  });
});

// ---------- Page routes ----------
app.get('/', (req, res) => {
  const featured = db.prepare(`
    SELECT * FROM movies WHERE is_now_showing = 1 ORDER BY is_featured DESC, rating DESC LIMIT 6
  `).all();
  const kyrgyz = db.prepare(`
    SELECT * FROM movies WHERE is_now_showing = 1 AND is_kyrgyz = 1 ORDER BY is_featured DESC, year DESC
  `).all();
  const topPicks = db.prepare(`
    SELECT rank, title, year, rating, poster_url, imdb_url, genres, director
    FROM top250 ORDER BY rank ASC LIMIT 10
  `).all().map(r => ({ ...r, genres: safeJson(r.genres, []) }));
  res.render('home', { featured, kyrgyz, topPicks });
});

app.get('/movies', (req, res) => {
  const filter = (req.query.filter || 'all').toLowerCase();
  const q = (req.query.q || '').trim();
  let sql = 'SELECT * FROM movies WHERE is_now_showing = 1';
  const params = [];

  if (filter === 'kyrgyz') { sql += ' AND is_kyrgyz = 1'; }
  else if (filter === 'international') { sql += ' AND is_kyrgyz = 0'; }

  if (q) {
    sql += ' AND (LOWER(title) LIKE ? OR LOWER(original_title) LIKE ? OR LOWER(genre) LIKE ? OR LOWER(director) LIKE ?)';
    const like = `%${q.toLowerCase()}%`;
    params.push(like, like, like, like);
  }

  sql += ' ORDER BY is_kyrgyz DESC, is_featured DESC, rating DESC';
  const movies = db.prepare(sql).all(...params);
  res.render('movies', { movies, filter, q });
});

app.get('/movies/:id', (req, res) => {
  cleanupExpiredPendingBookings();
  const movie = db.prepare('SELECT * FROM movies WHERE id = ?').get(req.params.id);
  if (!movie) return res.status(404).render('404', { message: 'Movie not found.' });

  const today = res.locals.today;
  const showtimes = db.prepare(`
    SELECT s.*, 
      (s.total_seats - COALESCE((SELECT COUNT(*) FROM booking_seats bs WHERE bs.showtime_id = s.id), 0)) AS seats_left
    FROM showtimes s
    WHERE s.movie_id = ? AND s.show_date >= ?
    ORDER BY s.show_date ASC, s.show_time ASC
  `).all(movie.id, today);

  // Group by date
  const byDate = {};
  for (const st of showtimes) {
    if (!byDate[st.show_date]) byDate[st.show_date] = [];
    byDate[st.show_date].push(st);
  }

  res.render('movie', { movie, byDate, showtimes });
});

function safeJson(str, fallback) {
  try { return JSON.parse(str); } catch { return fallback; }
}

app.get('/top250', (req, res) => {
  const q = (req.query.q || '').trim();
  const genre = (req.query.genre || '').trim();
  const sort = (req.query.sort || 'rank').trim();

  let sql = 'SELECT * FROM top250';
  const where = [];
  const params = [];

  if (q) {
    where.push('(LOWER(title) LIKE ? OR LOWER(director) LIKE ? OR LOWER("cast") LIKE ?)');
    const like = `%${q.toLowerCase()}%`;
    params.push(like, like, like);
  }
  if (genre) {
    where.push('LOWER(genres) LIKE ?');
    params.push(`%${genre.toLowerCase()}%`);
  }
  if (where.length) sql += ' WHERE ' + where.join(' AND ');

  const sortMap = {
    rank: 'rank ASC',
    rating: 'rating DESC, votes_count DESC',
    year: 'year DESC, rank ASC',
    votes: 'votes_count DESC',
    title: 'title ASC',
  };
  sql += ' ORDER BY ' + (sortMap[sort] || sortMap.rank);

  const movies = db.prepare(sql).all(...params).map(r => ({
    ...r,
    genres: safeJson(r.genres, []),
    cast: safeJson(r.cast, []),
  }));

  // Collect genres for filter dropdown
  const all = db.prepare('SELECT genres FROM top250').all();
  const genreSet = new Set();
  for (const row of all) {
    for (const g of safeJson(row.genres, [])) genreSet.add(g);
  }
  const genres = Array.from(genreSet).sort();

  res.render('top250', { movies, q, genre, sort, genres, total: movies.length });
});

// ---------- Booking flow ----------
app.get('/book/:showtimeId', requireAuth, (req, res) => {
  cleanupExpiredPendingBookings();
  const showtime = db.prepare(`
    SELECT s.*, m.title, m.original_title, m.poster_url, m.genre, m.duration_minutes, m.language, m.is_kyrgyz, m.year
    FROM showtimes s
    JOIN movies m ON m.id = s.movie_id
    WHERE s.id = ?
  `).get(req.params.showtimeId);
  if (!showtime) return res.status(404).render('404', { message: 'Showtime not found.' });

  const takenRows = db.prepare('SELECT seat_label FROM booking_seats WHERE showtime_id = ?').all(showtime.id);
  const taken = takenRows.map(r => r.seat_label);

  res.render('booking', { showtime, taken });
});

app.post('/api/bookings', requireAuth, (req, res) => {
  try {
    cleanupExpiredPendingBookings();
    const { showtimeId, seats } = req.body;
    if (!showtimeId || !Array.isArray(seats) || seats.length === 0) {
      return res.status(400).json({ error: 'Please select at least one seat.' });
    }
    if (seats.length > 10) {
      return res.status(400).json({ error: 'You can book up to 10 seats at a time.' });
    }

    // Validate seat labels (A-F rows, 1-8 cols)
    const valid = /^[A-F][1-8]$/;
    const uniqueSeats = [...new Set(seats.map(s => String(s).trim().toUpperCase()))];
    if (uniqueSeats.length !== seats.length) {
      return res.status(400).json({ error: 'Duplicate seats selected.' });
    }
    for (const s of uniqueSeats) {
      if (!valid.test(s)) return res.status(400).json({ error: `Invalid seat: ${s}` });
    }

    const showtime = db.prepare(`
      SELECT s.*, m.title FROM showtimes s JOIN movies m ON m.id = s.movie_id WHERE s.id = ?
    `).get(showtimeId);
    if (!showtime) return res.status(404).json({ error: 'Showtime not found.' });

    // Disallow booking past showtimes
    const now = new Date();
    const pad = (x) => String(x).padStart(2, '0');
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    if (showtime.show_date < today) {
      return res.status(400).json({ error: 'This showtime has already passed.' });
    }

    const totalPrice = showtime.price_kgs * uniqueSeats.length;
    const userId = req.session.user.id;

    const createBooking = db.transaction(() => {
      // Check availability inside transaction
      const taken = db.prepare('SELECT seat_label FROM booking_seats WHERE showtime_id = ?').all(showtimeId);
      const takenSet = new Set(taken.map(r => r.seat_label));
      const conflicts = uniqueSeats.filter(s => takenSet.has(s));
      if (conflicts.length > 0) {
        const err = new Error('Some seats were just taken: ' + conflicts.join(', '));
        err.code = 'SEAT_CONFLICT';
        err.conflicts = conflicts;
        throw err;
      }

      const info = db.prepare(`
        INSERT INTO bookings (user_id, showtime_id, seats, seat_count, total_price_kgs, status)
        VALUES (?, ?, ?, ?, ?, 'pending')
      `).run(userId, showtimeId, JSON.stringify(uniqueSeats), uniqueSeats.length, totalPrice);

      const bookingId = info.lastInsertRowid;
      const insertSeat = db.prepare(
        'INSERT INTO booking_seats (booking_id, showtime_id, seat_label) VALUES (?, ?, ?)'
      );
      for (const seat of uniqueSeats) {
        insertSeat.run(bookingId, showtimeId, seat);
      }
      return bookingId;
    });

    const bookingId = createBooking();
    return res.json({ ok: true, bookingId, redirect: `/checkout/${bookingId}` });
  } catch (err) {
    if (err && err.code === 'SEAT_CONFLICT') {
      return res.status(409).json({ error: err.message, conflicts: err.conflicts });
    }
    console.error('Booking error:', err);
    return res.status(500).json({ error: 'Could not create booking. Please try again.' });
  }
});

app.get('/checkout/:bookingId', requireAuth, (req, res) => {
  cleanupExpiredPendingBookings();
  const booking = db.prepare(`
    SELECT b.*, s.show_date, s.show_time, s.hall, s.price_kgs AS ticket_price,
           m.title, m.original_title, m.poster_url, m.duration_minutes, m.language
    FROM bookings b
    JOIN showtimes s ON s.id = b.showtime_id
    JOIN movies m ON m.id = s.movie_id
    WHERE b.id = ? AND b.user_id = ?
  `).get(req.params.bookingId, req.session.user.id);

  if (!booking) return res.status(404).render('404', { message: 'Booking not found.' });
  if (booking.status === 'confirmed') {
    return res.redirect(`/tickets/${booking.id}?paid=1`);
  }
  if (booking.status === 'expired') {
    return res.status(410).render('404', { message: 'This booking expired because payment was not completed in time. Please select your seats again.' });
  }
  booking.seats = safeJson(booking.seats, []);
  res.render('checkout', { booking, error: null });
});

app.post('/api/payments', requireAuth, (req, res) => {
  try {
    const { bookingId, cardName, cardNumber, expiry, cvv } = req.body;
    const userId = req.session.user.id;

    const booking = db.prepare(`
      SELECT b.*, s.show_date, s.show_time, m.title
      FROM bookings b
      JOIN showtimes s ON s.id = b.showtime_id
      JOIN movies m ON m.id = s.movie_id
      WHERE b.id = ? AND b.user_id = ?
    `).get(bookingId, userId);

    if (!booking) return res.status(404).json({ error: 'Booking not found.' });
    if (booking.status === 'confirmed') {
      return res.json({ ok: true, redirect: `/tickets/${booking.id}?paid=1` });
    }
    if (booking.status !== 'pending') {
      return res.status(400).json({ error: 'This booking can no longer be paid. Please start a new booking.' });
    }

    // Basic validation (demo payment)
    const name = (cardName || '').trim();
    const number = String(cardNumber || '').replace(/[\s-]/g, '');
    const exp = String(expiry || '').trim();
    const cvc = String(cvv || '').trim();

    if (name.length < 2) return res.status(400).json({ error: 'Please enter the cardholder name.' });
    if (!/^\d{16}$/.test(number)) return res.status(400).json({ error: 'Please enter a valid 16-digit card number.' });
    if (!/^(0[1-9]|1[0-2])\/?([0-9]{2})$/.test(exp)) return res.status(400).json({ error: 'Please enter a valid expiry date (MM/YY).' });
    if (!/^\d{3,4}$/.test(cvc)) return res.status(400).json({ error: 'Please enter a valid CVV.' });

    // Simple Luhn check for realism
    function luhn(num) {
      let sum = 0; let dbl = false;
      for (let i = num.length - 1; i >= 0; i--) {
        let d = parseInt(num[i], 10);
        if (dbl) { d *= 2; if (d > 9) d -= 9; }
        sum += d; dbl = !dbl;
      }
      return sum % 10 === 0;
    }
    if (!luhn(number)) return res.status(400).json({ error: 'Card number failed validation. Please check and try again.' });

    // Fake decline rule: cards ending in 0000 are declined (lets users test failure)
    if (number.endsWith('0000')) {
      return res.status(402).json({ error: 'Payment declined by the bank. Please try another card.' });
    }

    const ref = makeRef();
    const last4 = number.slice(-4);

    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO payments (booking_id, user_id, amount_kgs, method, card_holder, card_last4, status, transaction_ref)
        VALUES (?, ?, ?, 'card', ?, ?, 'paid', ?)
      `).run(booking.id, userId, booking.total_price_kgs, name, last4, ref);

      db.prepare(`UPDATE bookings SET status = 'confirmed' WHERE id = ?`).run(booking.id);
    });
    tx();

    return res.json({ ok: true, redirect: `/tickets/${booking.id}?paid=1`, reference: ref });
  } catch (err) {
    console.error('Payment error:', err);
    return res.status(500).json({ error: 'Payment could not be processed. Please try again.' });
  }
});

// ---------- Tickets / profile ----------
app.get('/tickets', requireAuth, (req, res) => {
  const tickets = db.prepare(`
    SELECT b.*, s.show_date, s.show_time, s.hall,
           m.title, m.original_title, m.poster_url, m.duration_minutes, m.language, m.is_kyrgyz,
           p.transaction_ref, p.card_last4, p.status AS payment_status
    FROM bookings b
    JOIN showtimes s ON s.id = b.showtime_id
    JOIN movies m ON m.id = s.movie_id
    LEFT JOIN payments p ON p.booking_id = b.id
    WHERE b.user_id = ? AND b.status != 'expired'
    ORDER BY b.created_at DESC
  `).all(req.session.user.id).map(t => ({ ...t, seats: safeJson(t.seats, []) }));

  res.render('tickets', { tickets, justPaid: req.query.paid === '1' });
});

app.get('/tickets/:bookingId', requireAuth, (req, res) => {
  const ticket = db.prepare(`
    SELECT b.*, s.show_date, s.show_time, s.hall,
           m.title, m.original_title, m.poster_url, m.duration_minutes, m.language, m.is_kyrgyz, m.year,
           p.transaction_ref, p.card_last4, p.status AS payment_status, p.created_at AS paid_at
    FROM bookings b
    JOIN showtimes s ON s.id = b.showtime_id
    JOIN movies m ON m.id = s.movie_id
    LEFT JOIN payments p ON p.booking_id = b.id
    WHERE b.id = ? AND b.user_id = ?
  `).get(req.params.bookingId, req.session.user.id);

  if (!ticket) return res.status(404).render('404', { message: 'Ticket not found.' });
  ticket.seats = safeJson(ticket.seats, []);
  res.render('ticket', { ticket, justPaid: req.query.paid === '1' });
});

app.get('/profile', requireAuth, (req, res) => {
  const user = db.prepare('SELECT id, name, email, phone, created_at FROM users WHERE id = ?').get(req.session.user.id);
  const stats = db.prepare(`
    SELECT 
      COUNT(*) AS total_bookings,
      COALESCE(SUM(CASE WHEN status = 'confirmed' THEN seat_count ELSE 0 END), 0) AS total_seats,
      COALESCE(SUM(CASE WHEN status = 'confirmed' THEN total_price_kgs ELSE 0 END), 0) AS total_spent
    FROM bookings WHERE user_id = ?
  `).get(req.session.user.id);
  res.render('profile', { user, stats });
});

// Health check
app.get('/api/health', (req, res) => {
  res.json({ ok: true, name: 'Asman Cinema', time: new Date().toISOString() });
});

// ---------- 404 ----------
app.use((req, res) => {
  res.status(404).render('404', { message: 'The page you are looking for does not exist.' });
});

// ---------- Error handler ----------
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  if (res.headersSent) return next(err);
  res.status(500).render('404', { message: 'Something went wrong. Please try again.' });
});

// Periodic cleanup for abandoned pending bookings.
setInterval(() => { cleanupExpiredPendingBookings(); }, 5 * 60 * 1000).unref();

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Asman Cinema running on http://0.0.0.0:${PORT}`);
});
