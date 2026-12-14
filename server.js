/**
 * Asman Cinema — main server entry.
 * Express + EJS + SQLite (node:sqlite) + session auth.
 */
const path = require('path');
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');

const { db } = require('./src/db/database');
const { seedAll, isOwnerEmail } = require('./src/db/seed');
const SqliteSessionStore = require('./src/middleware/sqliteSessionStore');
const { translations, t } = require('./src/i18n');
const supabaseAuth = require('./src/services/supabaseAuth');
const tmdb = require('./src/services/tmdb');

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

// Simple cookie parser (no dependency)
app.use((req, res, next) => {
  req.cookies = {};
  const header = req.headers.cookie || '';
  header.split(';').forEach(part => {
    const i = part.indexOf('=');
    if (i > -1) {
      const k = part.slice(0, i).trim();
      const v = part.slice(i + 1).trim();
      try { req.cookies[k] = decodeURIComponent(v); } catch { req.cookies[k] = v; }
    }
  });
  next();
});

// Language & theme
app.use((req, res, next) => {
  const supported = ['ky', 'ru', 'en'];
  let lang = req.query.lang || req.cookies.lang || 'ky';
  if (!supported.includes(lang)) lang = 'ky';
  if (req.query.lang && supported.includes(req.query.lang)) {
    res.cookie('lang', lang, { maxAge: 365 * 24 * 60 * 60 * 1000, sameSite: 'lax', httpOnly: false });
  }
  let theme = req.cookies.theme || 'dark';
  if (!['dark', 'light'].includes(theme)) theme = 'dark';
  if (req.query.theme && ['dark', 'light'].includes(req.query.theme)) {
    theme = req.query.theme;
    res.cookie('theme', theme, { maxAge: 365 * 24 * 60 * 60 * 1000, sameSite: 'lax', httpOnly: false });
  }
  res.locals.lang = lang;
  res.locals.theme = theme;
  res.locals.t = (key) => t(lang, key);
  res.locals.langs = [
    { code: 'ky', label: 'KG' },
    { code: 'ru', label: 'RU' },
    { code: 'en', label: 'EN' },
  ];
  res.locals.currentUrl = req.originalUrl || req.path;
  res.locals.urlWith = (params) => {
    const u = new URL(req.originalUrl || req.path, 'http://localhost');
    Object.entries(params).forEach(([k, v]) => u.searchParams.set(k, v));
    return u.pathname + (u.search ? u.search : '');
  };
  next();
});

// Expose current user + helpers to all templates
app.use((req, res, next) => {
  if (req.session && req.session.user && !req.session.user.role) {
    try {
      const row = db.prepare('SELECT role FROM users WHERE id = ?').get(req.session.user.id);
      if (row) req.session.user.role = row.role || 'user';
    } catch (_) {}
  }
  res.locals.currentUser = req.session.user || null;
  res.locals.path = req.path;
  // Small helper for formatting KGS
  res.locals.formatKgs = (n) => Number(n).toLocaleString('en-US');
  res.locals.formatPrice = (n) => {
    const num = Number(n);
    if (num === 0) return ({ky:'Акысыз',ru:'Бесплатно',en:'Free'}[res.locals.lang] || 'Free');
    return Number(num).toLocaleString('en-US') + ' ' + (res.locals.t ? res.locals.t('som') : 'som');
  };
  // Today's date as YYYY-MM-DD (server local) for showtime filtering
  const now = new Date();
  const pad = (x) => String(x).padStart(2, '0');
  res.locals.today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  next();
});

// ---------- Auth gate ----------
// Visitors must sign in/sign up before using the site.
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
  // Hide admin routes completely.
  if (req.path.startsWith('/admin')) {
    return res.status(404).render('404', { message: 'Page not found.' });
  }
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

function requireAdmin(req, res, next) {
  const user = req.session && req.session.user;
  if (!user) return res.status(404).render('404', { message: 'Page not found.' });
  if (user.role === 'admin') return next();
  // Fallback: refresh role from DB for older sessions / owner promotion.
  try {
    const row = db.prepare('SELECT role, email FROM users WHERE id = ?').get(user.id);
    if (row && row.role === 'admin') {
      req.session.user.role = 'admin';
      return next();
    }
    // Auto-promote the configured owner (env OWNER_EMAIL / ADMIN_EMAIL).
    if (row && isOwnerEmail(row.email)) {
      db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(user.id);
      req.session.user.role = 'admin';
      return next();
    }
  } catch (_) {}
  // Hide admin panel from everyone else.
  return res.status(404).render('404', { message: 'Page not found.' });
}

function sanitizeUser(row) {
  if (!row) return null;
  return { id: row.id, name: row.name, email: row.email, phone: row.phone, role: row.role || 'user', created_at: row.created_at };
}

async function enrichMovieWithTmdb(movie) {
  if (!tmdb.isTmdbConfigured() || !movie) return movie;
  // Skip if we already have a TMDB trailer key; still allow if tmdb_id missing but no key
  if (movie.trailer_key && movie.tmdb_id) return movie;
  try {
    let tmdbId = movie.tmdb_id;
    if (!tmdbId) {
      const results = await tmdb.searchMovie(movie.title, movie.year);
      const match = results && results[0];
      if (match) tmdbId = match.id;
    }
    if (!tmdbId) return movie;
    const details = await tmdb.getMovieDetails(tmdbId);
    const mapped = tmdb.mapToLocalMovie(details);
    db.prepare(`
      UPDATE movies SET
        tmdb_id = COALESCE(tmdb_id, @tmdb_id),
        trailer_key = COALESCE(@trailer_key, trailer_key),
        trailer_url = COALESCE(@trailer_url, trailer_url),
        poster_url = CASE WHEN poster_url IS NULL OR poster_url = '' THEN @poster_url ELSE poster_url END,
        backdrop_url = COALESCE(backdrop_url, @backdrop_url),
        description = CASE WHEN description IS NULL OR description = '' THEN @description ELSE description END
      WHERE id = @id
    `).run({
      id: movie.id,
      tmdb_id: mapped.tmdb_id || tmdbId,
      trailer_key: mapped.trailer_key || null,
      trailer_url: mapped.trailer_url || null,
      poster_url: mapped.poster_url || movie.poster_url,
      backdrop_url: mapped.backdrop_url || null,
      description: mapped.description || movie.description,
    });
    return db.prepare('SELECT * FROM movies WHERE id = ?').get(movie.id) || movie;
  } catch (e) {
    console.warn('[tmdb] enrich failed for movie', movie.id, e.message);
    return movie;
  }
}

function findOrCreateLocalUserFromSupabase({ supabaseId, email, name, phone }) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const safeName = (name || '').trim() || normalizedEmail.split('@')[0] || 'User';
  const role = isOwnerEmail(normalizedEmail) ? 'admin' : 'user';

  // 1) by supabase_id
  if (supabaseId) {
    const bySupabase = db.prepare('SELECT * FROM users WHERE supabase_id = ?').get(supabaseId);
    if (bySupabase) {
      // Keep profile fresh
      db.prepare('UPDATE users SET name = ?, email = ?, phone = COALESCE(?, phone), role = CASE WHEN role = \'admin\' THEN \'admin\' ELSE ? END WHERE id = ?')
        .run(safeName, normalizedEmail, phone || null, role, bySupabase.id);
      return db.prepare('SELECT * FROM users WHERE id = ?').get(bySupabase.id);
    }
  }

  // 2) by email (link existing local account to Supabase)
  const byEmail = db.prepare('SELECT * FROM users WHERE email = ?').get(normalizedEmail);
  if (byEmail) {
    db.prepare('UPDATE users SET name = ?, supabase_id = COALESCE(?, supabase_id), phone = COALESCE(?, phone), role = CASE WHEN role = \'admin\' THEN \'admin\' ELSE ? END WHERE id = ?')
      .run(safeName, supabaseId || null, phone || null, role, byEmail.id);
    return db.prepare('SELECT * FROM users WHERE id = ?').get(byEmail.id);
  }

  // 3) create new local mirror row
  const info = db.prepare(
    'INSERT INTO users (name, email, phone, password_hash, role, supabase_id) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(safeName, normalizedEmail, phone || null, '!supabase', role, supabaseId || null);
  return db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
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

app.post('/register', async (req, res) => {
  try {
    const name = (req.body.name || '').trim();
    const email = (req.body.email || '').trim().toLowerCase();
    const phone = (req.body.phone || '').trim();
    const password = req.body.password || '';
    const confirm = req.body.confirm || '';

    const form = { name, email, phone };

    if (!name || name.length < 2) {
      return res.status(400).render('welcome', { error: (res.locals.lang==='ky' ? 'Толук атыңызды жазыңыз (кеминде 2 белги).' : (res.locals.lang==='ru' ? 'Введите полное имя (минимум 2 символа).' : 'Please enter your full name (at least 2 characters).')), form, mode: 'register' });
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).render('welcome', { error: (res.locals.lang==='ky' ? 'Туура email дарегин жазыңыз.' : (res.locals.lang==='ru' ? 'Введите корректный email адрес.' : 'Please enter a valid email address.')), form, mode: 'register' });
    }
    if (!password || password.length < 6) {
      return res.status(400).render('welcome', { error: (res.locals.lang==='ky' ? 'Сырсөз кеминде 6 белгиден турушу керек.' : (res.locals.lang==='ru' ? 'Пароль должен быть не менее 6 символов.' : 'Password must be at least 6 characters.')), form, mode: 'register' });
    }
    // Confirm password is optional (field removed from UI). If provided, it must match.
    if (confirm && password !== confirm) {
      return res.status(400).render('welcome', { error: (res.locals.lang==='ky' ? 'Сырсөздөр дал келбейт.' : (res.locals.lang==='ru' ? 'Пароли не совпадают.' : 'Passwords do not match.')), form, mode: 'register' });
    }

    // --- Supabase Auth (primary when configured) ---
    if (supabaseAuth.isSupabaseConfigured()) {
      try {
        const { user: sbUser, session: sbSession } = await supabaseAuth.signUp({
          email,
          password,
          fullName: name,
          phone: phone || null,
        });

        if (!sbUser) {
          return res.status(500).render('welcome', { error: (res.locals.lang==='ky' ? 'Аккаунт түзүү мүмкүн болбоду. Кайра аракет кылыңыз.' : (res.locals.lang==='ru' ? 'Не удалось создать аккаунт. Попробуйте снова.' : 'Could not create account. Please try again.')), form, mode: 'register' });
        }

        // Mirror to local DB for cinema relations (bookings/watchlist/history)
        const localUser = findOrCreateLocalUserFromSupabase({
          supabaseId: sbUser.id,
          email,
          name,
          phone: phone || null,
        });

        // If email confirmation is enabled in Supabase, there may be no session.
        if (!sbSession || !sbSession.access_token) {
          return res.status(200).render('welcome', {
            error: (res.locals.lang==='ky'
              ? 'Аккаунт түзүлдү. Email почтаңызды тастыктап, анан кириңиз.'
              : (res.locals.lang==='ru'
                ? 'Аккаунт создан. Подтвердите email, затем войдите.'
                : 'Account created. Please confirm your email, then sign in.')),
            form: { email },
            mode: 'login'
          });
        }

        const safeUser = sanitizeUser(localUser);
        req.session.regenerate((regenErr) => {
          if (regenErr) console.error('Register session regenerate error:', regenErr);
          req.session.user = safeUser;
          req.session.supabase = {
            access_token: sbSession.access_token,
            refresh_token: sbSession.refresh_token || null,
            expires_at: sbSession.expires_at || null,
          };
          req.session.save((saveErr) => {
            if (saveErr) {
              console.error('Register session save error:', saveErr);
              return res.status(500).render('welcome', { error: (res.locals.lang==='ky' ? 'Аккаунт түзүлдү, бирок кирүү ишке ашкан жок. Кирип көрүңүз.' : (res.locals.lang==='ru' ? 'Аккаунт создан, но вход не выполнен. Пожалуйста, войдите.' : 'Account created, but sign-in failed. Please sign in.')), form: { email }, mode: 'login' });
            }
            return res.redirect('/');
          });
        });
        return;
      } catch (sbErr) {
        console.error('Supabase signUp error:', sbErr.message);
        const msg = String(sbErr.message || '').toLowerCase();
        // Real auth errors should be shown to the user (not silently fallen back)
        const isDuplicate = msg.includes('already') || msg.includes('exists') || msg.includes('registered');
        const isValidation = msg.includes('password') || msg.includes('email') || msg.includes('invalid');
        if (isDuplicate || isValidation || sbErr.status === 400 || sbErr.status === 422) {
          const userMsg = isDuplicate
            ? (res.locals.lang==='ky' ? 'Бул email менен аккаунт мурунтан бар. Кирип көрүңүз.' : (res.locals.lang==='ru' ? 'Аккаунт с таким email уже существует. Войдите.' : 'An account with this email already exists. Please sign in.'))
            : sbErr.message;
          return res.status(400).render('welcome', { error: userMsg, form, mode: 'register' });
        }
        // Network / config error: fall back to local auth so the app still works
        console.warn('[auth] Supabase unavailable, falling back to local auth');
      }
    }

    // --- Local auth fallback (SQLite) ---
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      return res.status(409).render('welcome', { error: (res.locals.lang==='ky' ? 'Бул email менен аккаунт мурунтан бар. Кирип көрүңүз.' : (res.locals.lang==='ru' ? 'Аккаунт с таким email уже существует. Войдите.' : 'An account with this email already exists. Please sign in.')), form, mode: 'register' });
    }

    const hash = bcrypt.hashSync(password, 10);
    const role = isOwnerEmail(email) ? 'admin' : 'user';
    const info = db.prepare(
      'INSERT INTO users (name, email, phone, password_hash, role) VALUES (?, ?, ?, ?, ?)'
    ).run(name, email, phone || null, hash, role);

    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
    const safeUser = sanitizeUser(user);
    req.session.regenerate((regenErr) => {
      if (regenErr) {
        console.error('Register session regenerate error:', regenErr);
        req.session.user = safeUser;
        return req.session.save((saveErr) => {
          if (saveErr) {
            console.error('Register session save error:', saveErr);
            return res.status(500).render('welcome', { error: (res.locals.lang==='ky' ? 'Аккаунт түзүлдү, бирок кирүү ишке ашкан жок. Кирип көрүңүз.' : (res.locals.lang==='ru' ? 'Аккаунт создан, но вход не выполнен. Пожалуйста, войдите.' : 'Account created, but sign-in failed. Please sign in.')), form: { email }, mode: 'login' });
          }
          return res.redirect('/');
        });
      }
      req.session.user = safeUser;
      req.session.save((saveErr) => {
        if (saveErr) {
          console.error('Register session save error:', saveErr);
          return res.status(500).render('welcome', { error: (res.locals.lang==='ky' ? 'Аккаунт түзүлдү, бирок кирүү ишке ашкан жок. Кирип көрүңүз.' : (res.locals.lang==='ru' ? 'Аккаунт создан, но вход не выполнен. Пожалуйста, войдите.' : 'Account created, but sign-in failed. Please sign in.')), form: { email }, mode: 'login' });
        }
        return res.redirect('/');
      });
    });
  } catch (err) {
    console.error('Register error:', err);
    return res.status(500).render('welcome', { error: (res.locals.lang==='ky' ? 'Бир нерсе туура болбоду. Кайра аракет кылыңыз.' : (res.locals.lang==='ru' ? 'Что-то пошло не так. Попробуйте снова.' : 'Something went wrong. Please try again.')), form: req.body, mode: 'register' });
  }
});

app.post('/login', async (req, res) => {
  try {
    const email = (req.body.email || '').trim().toLowerCase();
    const password = req.body.password || '';
    const form = { email };

    if (!email || !password) {
      return res.status(400).render('welcome', { error: (res.locals.lang==='ky' ? 'Email жана сырсөздү жазыңыз.' : (res.locals.lang==='ru' ? 'Введите email и пароль.' : 'Please enter your email and password.')), form, mode: 'login' });
    }

    // --- Supabase Auth (primary when configured) ---
    if (supabaseAuth.isSupabaseConfigured()) {
      try {
        const { user: sbUser, session: sbSession } = await supabaseAuth.signInWithPassword({ email, password });
        if (!sbUser || !sbSession) {
          return res.status(401).render('welcome', { error: (res.locals.lang==='ky' ? 'Email же сырсөз туура эмес.' : (res.locals.lang==='ru' ? 'Неверный email или пароль.' : 'Incorrect email or password.')), form, mode: 'login' });
        }

        const localUser = findOrCreateLocalUserFromSupabase({
          supabaseId: sbUser.id,
          email: sbUser.email || email,
          name: (sbUser.user_metadata && (sbUser.user_metadata.full_name || sbUser.user_metadata.name)) || email.split('@')[0],
          phone: (sbUser.user_metadata && sbUser.user_metadata.phone) || null,
        });

        // Auto-promote owner
        if (isOwnerEmail(email) && localUser.role !== 'admin') {
          db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(localUser.id);
          localUser.role = 'admin';
        }

        const safeUser = sanitizeUser(localUser);
        req.session.regenerate((regenErr) => {
          if (regenErr) console.error('Login session regenerate error:', regenErr);
          req.session.user = safeUser;
          req.session.supabase = {
            access_token: sbSession.access_token,
            refresh_token: sbSession.refresh_token || null,
            expires_at: sbSession.expires_at || null,
          };
          req.session.save((saveErr) => {
            if (saveErr) {
              console.error('Login session save error:', saveErr);
              return res.status(500).render('welcome', { error: (res.locals.lang==='ky' ? 'Сессия башталбады. Кайра аракет кылыңыз.' : (res.locals.lang==='ru' ? 'Не удалось начать сессию. Попробуйте снова.' : 'Could not start your session. Please try again.')), form, mode: 'login' });
            }
            return res.redirect('/');
          });
        });
        return;
      } catch (sbErr) {
        console.error('Supabase signIn error:', sbErr.message);
        const msg = String(sbErr.message || '').toLowerCase();
        const isAuthError = sbErr.status === 400 || sbErr.status === 401 || msg.includes('invalid') || msg.includes('credentials') || msg.includes('password') || msg.includes('email not confirmed');
        if (isAuthError) {
          const userMsg = msg.includes('email not confirmed')
            ? (res.locals.lang==='ky' ? 'Email тастыктала элек. Почтаңызды текшериңиз.' : (res.locals.lang==='ru' ? 'Email не подтверждён. Проверьте почту.' : 'Email is not confirmed. Please check your inbox.'))
            : (res.locals.lang==='ky' ? 'Email же сырсөз туура эмес.' : (res.locals.lang==='ru' ? 'Неверный email или пароль.' : 'Incorrect email or password.'));
          return res.status(401).render('welcome', { error: userMsg, form, mode: 'login' });
        }
        // Network/config error: fall back to local auth
        console.warn('[auth] Supabase unavailable, falling back to local auth');
      }
    }

    // --- Local auth fallback (SQLite) ---
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!user || !bcrypt.compareSync(password, user.password_hash)) {
      return res.status(401).render('welcome', { error: (res.locals.lang==='ky' ? 'Email же сырсөз туура эмес.' : (res.locals.lang==='ru' ? 'Неверный email или пароль.' : 'Incorrect email or password.')), form, mode: 'login' });
    }

    // Auto-promote the configured owner on login.
    if (isOwnerEmail(email) && user.role !== 'admin') {
      db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(user.id);
      user.role = 'admin';
    }

    const safeUser = sanitizeUser(user);
    req.session.regenerate((regenErr) => {
      if (regenErr) {
        console.error('Login session regenerate error:', regenErr);
        req.session.user = safeUser;
        return req.session.save((saveErr) => {
          if (saveErr) {
            console.error('Login session save error:', saveErr);
            return res.status(500).render('welcome', { error: (res.locals.lang==='ky' ? 'Сессия башталбады. Кайра аракет кылыңыз.' : (res.locals.lang==='ru' ? 'Не удалось начать сессию. Попробуйте снова.' : 'Could not start your session. Please try again.')), form, mode: 'login' });
          }
          return res.redirect('/');
        });
      }
      req.session.user = safeUser;
      req.session.save((saveErr) => {
        if (saveErr) {
          console.error('Login session save error:', saveErr);
          return res.status(500).render('welcome', { error: (res.locals.lang==='ky' ? 'Сессия башталбады. Кайра аракет кылыңыз.' : (res.locals.lang==='ru' ? 'Не удалось начать сессию. Попробуйте снова.' : 'Could not start your session. Please try again.')), form, mode: 'login' });
        }
        return res.redirect('/');
      });
    });
  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).render('welcome', { error: (res.locals.lang==='ky' ? 'Бир нерсе туура болбоду. Кайра аракет кылыңыз.' : (res.locals.lang==='ru' ? 'Что-то пошло не так. Попробуйте снова.' : 'Something went wrong. Please try again.')), form: { email: req.body.email }, mode: 'login' });
  }
});

app.post('/logout', async (req, res) => {
  try {
    const sbToken = req.session && req.session.supabase && req.session.supabase.access_token;
    if (sbToken && supabaseAuth.isSupabaseConfigured()) {
      await supabaseAuth.signOut(sbToken);
    }
  } catch (e) {
    console.warn('Supabase signOut warning:', e.message);
  }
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
  const genre = (req.query.genre || '').trim();
  let sql = 'SELECT * FROM movies WHERE is_now_showing = 1';
  const params = [];

  if (filter === 'kyrgyz') { sql += ' AND is_kyrgyz = 1'; }
  else if (filter === 'international') { sql += ' AND is_kyrgyz = 0'; }
  else if (filter === 'free') { sql += ' AND (is_free_watch = 1 OR price_kgs = 0)'; }

  if (genre) {
    sql += ' AND LOWER(genre) LIKE ?';
    params.push(`%${genre.toLowerCase()}%`);
  }

  if (q) {
    sql += ' AND (LOWER(title) LIKE ? OR LOWER(original_title) LIKE ? OR LOWER(genre) LIKE ? OR LOWER(director) LIKE ?)';
    const like = `%${q.toLowerCase()}%`;
    params.push(like, like, like, like);
  }

  sql += ' ORDER BY is_free_watch DESC, is_kyrgyz DESC, is_featured DESC, rating DESC';
  const movies = db.prepare(sql).all(...params);

  // Build genre list from all now-showing movies
  const genreRows = db.prepare('SELECT genre FROM movies WHERE is_now_showing = 1').all();
  const genreSet = new Set();
  genreRows.forEach(r => String(r.genre || '').split(',').map(g => g.trim()).filter(Boolean).forEach(g => genreSet.add(g)));
  const genres = Array.from(genreSet).sort((a,b) => a.localeCompare(b));

  res.render('movies', { movies, filter, q, genre, genres });
});

function extractYoutubeKey(url) {
  if (!url) return null;
  const s = String(url).trim();
  // already an embed
  let m = s.match(/youtube\.com\/embed\/([a-zA-Z0-9_-]{6,})/);
  if (m) return m[1];
  m = s.match(/[?&]v=([a-zA-Z0-9_-]{6,})/);
  if (m) return m[1];
  m = s.match(/youtu\.be\/([a-zA-Z0-9_-]{6,})/);
  if (m) return m[1];
  return null;
}

function youtubeEmbedUrl(keyOrUrl) {
  if (!keyOrUrl) return null;
  const key = extractYoutubeKey(keyOrUrl) || (/^[a-zA-Z0-9_-]{6,}$/.test(String(keyOrUrl)) ? String(keyOrUrl) : null);
  if (!key) return null;
  return `https://www.youtube.com/embed/${key}?rel=0&modestbranding=1&playsinline=1`;
}

function isDirectVideoUrl(url) {
  if (!url) return false;
  const s = String(url).toLowerCase();
  return s.includes('.mp4') || s.includes('.m3u8') || s.includes('.webm') || s.includes('/download/');
}

app.get('/movies/:id', async (req, res) => {
  cleanupExpiredPendingBookings();
  let movie = db.prepare('SELECT * FROM movies WHERE id = ?').get(req.params.id);
  if (!movie) return res.status(404).render('404', { message: 'Movie not found.' });

  // Enrich with TMDB when configured (best-effort)
  movie = await enrichMovieWithTmdb(movie);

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

  let inWatchlist = false;
  if (req.session && req.session.user) {
    inWatchlist = !!db.prepare('SELECT 1 FROM watchlist WHERE user_id = ? AND movie_id = ?').get(req.session.user.id, movie.id);
  }

  const trailerEmbed = youtubeEmbedUrl(movie.trailer_key) || youtubeEmbedUrl(movie.trailer_url);
  const watchIsDirectVideo = isDirectVideoUrl(movie.video_url);
  const watchEmbedUrl = (!watchIsDirectVideo && movie.video_url) ? movie.video_url : null;

  res.render('movie', { movie, byDate, showtimes, inWatchlist, trailerEmbed, watchIsDirectVideo, watchEmbedUrl });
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

    // Free booking: no card needed.
    if (Number(booking.total_price_kgs) === 0) {
      const ref = makeRef();
      const txFree = db.transaction(() => {
        db.prepare(`
          INSERT INTO payments (booking_id, user_id, amount_kgs, method, card_holder, card_last4, status, transaction_ref)
          VALUES (?, ?, 0, 'free', ?, NULL, 'paid', ?)
        `).run(booking.id, userId, (cardName || 'Guest').trim() || 'Guest', ref);
        db.prepare(`UPDATE bookings SET status = 'confirmed' WHERE id = ?`).run(booking.id);
      });
      txFree();
      return res.json({ ok: true, redirect: `/tickets/${booking.id}?paid=1`, reference: ref });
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

  const rented = db.prepare(`
    SELECT b.id AS booking_id, b.status, b.seat_count, b.total_price_kgs, b.created_at,
           s.show_date, s.show_time, s.hall,
           m.id AS movie_id, m.title, m.poster_url, m.year, m.genre, m.is_free_watch
    FROM bookings b
    JOIN showtimes s ON s.id = b.showtime_id
    JOIN movies m ON m.id = s.movie_id
    WHERE b.user_id = ?
    ORDER BY b.created_at DESC
    LIMIT 20
  `).all(req.session.user.id);

  const watchlist = db.prepare(`
    SELECT w.created_at, m.id AS movie_id, m.title, m.poster_url, m.year, m.genre, m.is_free_watch, m.price_kgs
    FROM watchlist w
    JOIN movies m ON m.id = w.movie_id
    WHERE w.user_id = ?
    ORDER BY w.created_at DESC
    LIMIT 30
  `).all(req.session.user.id);

  const history = db.prepare(`
    SELECT h.watched_at, m.id AS movie_id, m.title, m.poster_url, m.year, m.genre, m.is_free_watch
    FROM watch_history h
    JOIN movies m ON m.id = h.movie_id
    WHERE h.user_id = ?
    ORDER BY h.watched_at DESC
    LIMIT 30
  `).all(req.session.user.id);

  res.render('profile', { user, stats, rented, watchlist, history });
});

// Watchlist
app.post('/api/watchlist/toggle', requireAuth, (req, res) => {
  const movieId = Number(req.body.movieId);
  if (!movieId) return res.status(400).json({ error: 'Missing movieId' });
  const movie = db.prepare('SELECT id FROM movies WHERE id = ?').get(movieId);
  if (!movie) return res.status(404).json({ error: 'Movie not found' });

  const existing = db.prepare('SELECT id FROM watchlist WHERE user_id = ? AND movie_id = ?').get(req.session.user.id, movieId);
  if (existing) {
    db.prepare('DELETE FROM watchlist WHERE user_id = ? AND movie_id = ?').run(req.session.user.id, movieId);
    return res.json({ ok: true, saved: false });
  }
  db.prepare('INSERT OR IGNORE INTO watchlist (user_id, movie_id) VALUES (?, ?)').run(req.session.user.id, movieId);
  return res.json({ ok: true, saved: true });
});

// Watch history (mark as watched / opened)
app.post('/api/watch-history', requireAuth, (req, res) => {
  const movieId = Number(req.body.movieId);
  if (!movieId) return res.status(400).json({ error: 'Missing movieId' });
  const movie = db.prepare('SELECT id FROM movies WHERE id = ?').get(movieId);
  if (!movie) return res.status(404).json({ error: 'Movie not found' });

  const existing = db.prepare('SELECT id FROM watch_history WHERE user_id = ? AND movie_id = ?').get(req.session.user.id, movieId);
  if (existing) {
    db.prepare("UPDATE watch_history SET watched_at = datetime('now') WHERE id = ?").run(existing.id);
  } else {
    db.prepare('INSERT INTO watch_history (user_id, movie_id) VALUES (?, ?)').run(req.session.user.id, movieId);
  }
  return res.json({ ok: true });
});

// Health check
app.get('/api/health', (req, res) => {
  res.json({ ok: true, name: 'Asman Cinema', time: new Date().toISOString() });
});

// ---------- Admin ----------
app.get('/admin', requireAdmin, (req, res) => {
  const stats = {
    movies: db.prepare('SELECT COUNT(*) AS c FROM movies').get().c,
    showtimes: db.prepare('SELECT COUNT(*) AS c FROM showtimes').get().c,
    bookings: db.prepare('SELECT COUNT(*) AS c FROM bookings').get().c,
    users: db.prepare('SELECT COUNT(*) AS c FROM users').get().c,
    tickets_sold: db.prepare("SELECT COALESCE(SUM(seat_count),0) AS c FROM bookings WHERE status = 'confirmed'").get().c,
    revenue: db.prepare("SELECT COALESCE(SUM(total_price_kgs),0) AS c FROM bookings WHERE status = 'confirmed'").get().c,
  };
  const recentBookings = db.prepare(`
    SELECT b.id, b.seat_count, b.total_price_kgs, b.status, b.created_at,
           u.name AS customer_name,
           m.title AS movie_title,
           s.show_date, s.show_time,
           p.transaction_ref
    FROM bookings b
    JOIN users u ON u.id = b.user_id
    JOIN showtimes s ON s.id = b.showtime_id
    JOIN movies m ON m.id = s.movie_id
    LEFT JOIN payments p ON p.booking_id = b.id
    ORDER BY b.created_at DESC
    LIMIT 12
  `).all();
  res.render('admin/dashboard', { stats, recentBookings });
});

function parseMovieForm(body) {
  return {
    title: (body.title || '').trim(),
    original_title: (body.original_title || '').trim(),
    description: (body.description || '').trim(),
    poster_url: (body.poster_url || '').trim(),
    backdrop_url: (body.backdrop_url || '').trim() || null,
    genre: (body.genre || '').trim(),
    duration_minutes: parseInt(body.duration_minutes, 10),
    year: parseInt(body.year, 10),
    rating: body.rating === '' || body.rating === undefined ? null : parseFloat(body.rating),
    director: (body.director || '').trim(),
    cast: (body.cast || '').trim(),
    language: (body.language || '').trim(),
    country: (body.country || '').trim(),
    trailer_url: (body.trailer_url || '').trim() || null,
    video_url: (body.video_url || '').trim() || null,
    is_free_watch: body.is_free_watch ? 1 : 0,
    is_kyrgyz: body.is_kyrgyz ? 1 : 0,
    is_featured: body.is_featured ? 1 : 0,
    is_now_showing: body.is_now_showing ? 1 : 0,
    price_kgs: parseInt(body.price_kgs, 10),
  };
}

function validateMovie(m) {
  if (!m.title || m.title.length < 2) return 'Title is required.';
  if (!m.description) return 'Description is required.';
  if (!m.poster_url) return 'Poster URL is required.';
  if (!m.genre) return 'Genre is required.';
  if (!Number.isFinite(m.year) || m.year < 1900 || m.year > 2100) return 'Year must be valid.';
  if (!Number.isFinite(m.duration_minutes) || m.duration_minutes <= 0) return 'Duration must be a positive number.';
  if (!Number.isFinite(m.price_kgs) || m.price_kgs < 0) return 'Price must be 0 or more.';
  if (m.rating !== null && (!Number.isFinite(m.rating) || m.rating < 0 || m.rating > 10)) return 'Rating must be between 0 and 10.';
  return null;
}

app.get('/admin/movies', requireAdmin, (req, res) => {
  const movies = db.prepare('SELECT * FROM movies ORDER BY created_at DESC, id DESC').all();
  res.render('admin/movies', { movies, notice: req.query.notice || null });
});

app.get('/admin/movies/new', requireAdmin, (req, res) => {
  res.render('admin/movie_form', {
    movie: { is_now_showing: 1 },
    error: null,
    formAction: '/admin/movies',
    pageHeading: 'Add a new film.',
    submitLabel: 'Create film',
  });
});

app.post('/admin/movies', requireAdmin, (req, res) => {
  const movie = parseMovieForm(req.body);
  const err = validateMovie(movie);
  if (err) {
    return res.status(400).render('admin/movie_form', {
      movie,
      error: err,
      formAction: '/admin/movies',
      pageHeading: 'Add a new film.',
      submitLabel: 'Create film',
    });
  }
  const info = db.prepare(`
    INSERT INTO movies
      (title, original_title, description, poster_url, backdrop_url, genre, duration_minutes, year,
       rating, director, cast, language, country, trailer_url, video_url, is_free_watch, is_kyrgyz, is_featured, is_now_showing, price_kgs)
    VALUES
      (@title, @original_title, @description, @poster_url, @backdrop_url, @genre, @duration_minutes, @year,
       @rating, @director, @cast, @language, @country, @trailer_url, @video_url, @is_free_watch, @is_kyrgyz, @is_featured, @is_now_showing, @price_kgs)
  `).run(movie);
  return res.redirect('/admin/movies?notice=' + encodeURIComponent('Film created successfully.'));
});

app.get('/admin/movies/:id/edit', requireAdmin, (req, res) => {
  const movie = db.prepare('SELECT * FROM movies WHERE id = ?').get(req.params.id);
  if (!movie) return res.status(404).render('404', { message: 'Movie not found.' });
  res.render('admin/movie_form', {
    movie,
    error: null,
    formAction: `/admin/movies/${movie.id}`,
    pageHeading: 'Edit film.',
    submitLabel: 'Save changes',
  });
});

app.post('/admin/movies/:id', requireAdmin, (req, res) => {
  const existing = db.prepare('SELECT * FROM movies WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).render('404', { message: 'Movie not found.' });
  const movie = parseMovieForm(req.body);
  const err = validateMovie(movie);
  if (err) {
    return res.status(400).render('admin/movie_form', {
      movie: { ...movie, id: existing.id },
      error: err,
      formAction: `/admin/movies/${existing.id}`,
      pageHeading: 'Edit film.',
      submitLabel: 'Save changes',
    });
  }
  db.prepare(`
    UPDATE movies SET
      title=@title, original_title=@original_title, description=@description, poster_url=@poster_url,
      backdrop_url=@backdrop_url, genre=@genre, duration_minutes=@duration_minutes, year=@year,
      rating=@rating, director=@director, cast=@cast, language=@language, country=@country,
      trailer_url=@trailer_url, video_url=@video_url, is_free_watch=@is_free_watch, is_kyrgyz=@is_kyrgyz, is_featured=@is_featured, is_now_showing=@is_now_showing, price_kgs=@price_kgs
    WHERE id=@id
  `).run({ ...movie, id: existing.id });
  return res.redirect('/admin/movies?notice=' + encodeURIComponent('Film updated.'));
});

app.post('/admin/movies/:id/delete', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM movies WHERE id = ?').run(req.params.id);
  return res.redirect('/admin/movies?notice=' + encodeURIComponent('Film deleted.'));
});

app.get('/admin/showtimes', requireAdmin, (req, res) => {
  const selectedMovieId = req.query.movie_id || '';
  const movies = db.prepare('SELECT id, title, year FROM movies ORDER BY title ASC').all();
  let sql = `
    SELECT s.*, m.title AS movie_title,
      (s.total_seats - COALESCE((SELECT COUNT(*) FROM booking_seats bs WHERE bs.showtime_id = s.id), 0)) AS seats_left
    FROM showtimes s
    JOIN movies m ON m.id = s.movie_id
  `;
  const params = [];
  if (selectedMovieId) { sql += ' WHERE s.movie_id = ?'; params.push(selectedMovieId); }
  sql += ' ORDER BY s.show_date ASC, s.show_time ASC';
  const showtimes = db.prepare(sql).all(...params);
  res.render('admin/showtimes', { showtimes, movies, selectedMovieId, notice: req.query.notice || null });
});

app.get('/admin/showtimes/new', requireAdmin, (req, res) => {
  const movies = db.prepare('SELECT id, title, year, price_kgs FROM movies ORDER BY title ASC').all();
  res.render('admin/showtime_form', { movies, form: {}, error: null });
});

app.post('/admin/showtimes', requireAdmin, (req, res) => {
  const movies = db.prepare('SELECT id, title, year, price_kgs FROM movies ORDER BY title ASC').all();
  const form = {
    movie_id: req.body.movie_id,
    show_date: (req.body.show_date || '').trim(),
    show_time: (req.body.show_time || '').trim(),
    hall: (req.body.hall || '').trim(),
    price_kgs: req.body.price_kgs,
    total_seats: req.body.total_seats || 48,
  };

  const movie = db.prepare('SELECT id FROM movies WHERE id = ?').get(form.movie_id);
  if (!movie) return res.status(400).render('admin/showtime_form', { movies, form, error: 'Please select a valid film.' });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.show_date)) return res.status(400).render('admin/showtime_form', { movies, form, error: 'Please provide a valid date.' });
  if (!/^\d{2}:\d{2}$/.test(form.show_time)) return res.status(400).render('admin/showtime_form', { movies, form, error: 'Please provide a valid time.' });
  if (!form.hall) return res.status(400).render('admin/showtime_form', { movies, form, error: 'Hall is required.' });
  const price = parseInt(form.price_kgs, 10);
  const totalSeats = parseInt(form.total_seats, 10);
  if (!Number.isFinite(price) || price < 0) return res.status(400).render('admin/showtime_form', { movies, form, error: 'Price must be 0 or more.' });
  if (!Number.isFinite(totalSeats) || totalSeats < 1 || totalSeats > 200) return res.status(400).render('admin/showtime_form', { movies, form, error: 'Total seats must be between 1 and 200.' });

  db.prepare(`
    INSERT INTO showtimes (movie_id, show_date, show_time, hall, price_kgs, total_seats)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(form.movie_id, form.show_date, form.show_time, form.hall, price, totalSeats);

  return res.redirect('/admin/showtimes?notice=' + encodeURIComponent('Showtime created.'));
});

app.post('/admin/showtimes/:id/delete', requireAdmin, (req, res) => {
  const st = db.prepare('SELECT id FROM showtimes WHERE id = ?').get(req.params.id);
  if (st) {
    const tx = db.transaction(() => {
      db.prepare('DELETE FROM booking_seats WHERE showtime_id = ?').run(st.id);
      db.prepare('DELETE FROM payments WHERE booking_id IN (SELECT id FROM bookings WHERE showtime_id = ?)').run(st.id);
      db.prepare('DELETE FROM bookings WHERE showtime_id = ?').run(st.id);
      db.prepare('DELETE FROM showtimes WHERE id = ?').run(st.id);
    });
    tx();
  }
  return res.redirect('/admin/showtimes?notice=' + encodeURIComponent('Showtime deleted.'));
});


// ---------- 404 ----------
app.use((req, res) => {
  res.status(404).render('404', { message: 'The page you are looking for does not exist.' });
});

// ---------- Error handler ----------
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  if (res.headersSent) return next(err);
  res.status(500).render('404', { message: (res.locals.lang==='ky' ? 'Бир нерсе туура болбоду. Кайра аракет кылыңыз.' : (res.locals.lang==='ru' ? 'Что-то пошло не так. Попробуйте снова.' : 'Something went wrong. Please try again.')) });
});

// Periodic cleanup for abandoned pending bookings.
setInterval(() => { cleanupExpiredPendingBookings(); }, 5 * 60 * 1000).unref();

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Asman Cinema running on http://0.0.0.0:${PORT}`);
});
