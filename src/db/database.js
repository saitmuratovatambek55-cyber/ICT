/**
 * Database layer for Asman Cinema.
 * Uses Node's built-in node:sqlite (DatabaseSync) — no native npm deps required.
 * Responsible for: opening the DB, creating schema, and seeding initial data.
 */
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '../../data');
const DB_PATH = process.env.DATABASE_PATH || path.join(DATA_DIR, 'cinema.db');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');

// node:sqlite (DatabaseSync) doesn't provide better-sqlite3's db.transaction(fn) helper.
// Add a small compatible shim so the rest of the code can use the familiar pattern.
db.transaction = function transaction(fn) {
  return (...args) => {
    db.exec('BEGIN');
    try {
      const result = fn(...args);
      db.exec('COMMIT');
      return result;
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch (_) { /* ignore rollback errors */ }
      throw err;
    }
  };
};

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      phone TEXT,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      supabase_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS movies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tmdb_id INTEGER,
      title TEXT NOT NULL,
      original_title TEXT,
      description TEXT NOT NULL,
      poster_url TEXT NOT NULL,
      backdrop_url TEXT,
      genre TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL,
      year INTEGER NOT NULL,
      rating REAL,
      director TEXT,
      cast TEXT,
      language TEXT,
      country TEXT,
      trailer_url TEXT,
      trailer_key TEXT,
      video_url TEXT,
      is_free_watch INTEGER NOT NULL DEFAULT 0,
      is_kyrgyz INTEGER NOT NULL DEFAULT 0,
      is_featured INTEGER NOT NULL DEFAULT 0,
      is_now_showing INTEGER NOT NULL DEFAULT 1,
      price_kgs INTEGER NOT NULL DEFAULT 350,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS showtimes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      movie_id INTEGER NOT NULL,
      show_date TEXT NOT NULL,          -- YYYY-MM-DD
      show_time TEXT NOT NULL,          -- HH:MM
      hall TEXT NOT NULL DEFAULT 'Hall 1',
      price_kgs INTEGER NOT NULL,
      total_seats INTEGER NOT NULL DEFAULT 48,
      FOREIGN KEY (movie_id) REFERENCES movies(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS bookings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      showtime_id INTEGER NOT NULL,
      seats TEXT NOT NULL,              -- JSON array like ["A1","A2"]
      seat_count INTEGER NOT NULL,
      total_price_kgs INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'confirmed',  -- confirmed | cancelled
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (showtime_id) REFERENCES showtimes(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS booking_seats (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      booking_id INTEGER NOT NULL,
      showtime_id INTEGER NOT NULL,
      seat_label TEXT NOT NULL,
      FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
      FOREIGN KEY (showtime_id) REFERENCES showtimes(id) ON DELETE CASCADE,
      UNIQUE(showtime_id, seat_label)
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      booking_id INTEGER NOT NULL UNIQUE,
      user_id INTEGER NOT NULL,
      amount_kgs INTEGER NOT NULL,
      method TEXT NOT NULL DEFAULT 'card',
      card_holder TEXT,
      card_last4 TEXT,
      status TEXT NOT NULL DEFAULT 'paid', -- paid | failed | refunded
      transaction_ref TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS sessions (
      sid TEXT PRIMARY KEY,
      sess TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS watchlist (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      movie_id INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (movie_id) REFERENCES movies(id) ON DELETE CASCADE,
      UNIQUE(user_id, movie_id)
    );

    CREATE TABLE IF NOT EXISTS watch_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      movie_id INTEGER NOT NULL,
      watched_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (movie_id) REFERENCES movies(id) ON DELETE CASCADE,
      UNIQUE(user_id, movie_id)
    );

    CREATE TABLE IF NOT EXISTS top250 (
      rank INTEGER PRIMARY KEY,
      imdb_id TEXT,
      title TEXT NOT NULL,
      year INTEGER,
      duration TEXT,
      duration_minutes INTEGER,
      certificate TEXT,
      rating REAL,
      votes_display TEXT,
      votes_count INTEGER,
      imdb_url TEXT,
      poster_url TEXT,
      genres TEXT,        -- JSON array
      director TEXT,
      cast TEXT,          -- JSON array
      description TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_showtimes_movie ON showtimes(movie_id);
    CREATE INDEX IF NOT EXISTS idx_showtimes_date ON showtimes(show_date);
    CREATE INDEX IF NOT EXISTS idx_bookings_user ON bookings(user_id);
    CREATE INDEX IF NOT EXISTS idx_booking_seats_showtime ON booking_seats(showtime_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
    CREATE INDEX IF NOT EXISTS idx_watchlist_user ON watchlist(user_id);
    CREATE INDEX IF NOT EXISTS idx_watch_history_user ON watch_history(user_id);
  `);
}

initSchema();

// Lightweight migration for existing databases.
function ensureColumn(table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some(c => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}
ensureColumn('users', 'role', "TEXT NOT NULL DEFAULT 'user'");
ensureColumn('users', 'supabase_id', 'TEXT');
ensureColumn('movies', 'tmdb_id', 'INTEGER');
ensureColumn('movies', 'trailer_url', 'TEXT');
ensureColumn('movies', 'trailer_key', 'TEXT');
ensureColumn('movies', 'video_url', 'TEXT');
ensureColumn('movies', 'is_free_watch', 'INTEGER NOT NULL DEFAULT 0');

module.exports = { db, DB_PATH };
