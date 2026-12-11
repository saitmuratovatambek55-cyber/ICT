/**
 * Minimal SQLite-backed session store for express-session.
 * Stores sessions in the `sessions` table (created by database.js).
 */
const session = require('express-session');

class SqliteSessionStore extends session.Store {
  constructor(db) {
    super();
    this.db = db;
    this._get = db.prepare('SELECT sess, expires_at FROM sessions WHERE sid = ?');
    this._set = db.prepare(`
      INSERT INTO sessions (sid, sess, expires_at) VALUES (?, ?, ?)
      ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expires_at = excluded.expires_at
    `);
    this._destroy = db.prepare('DELETE FROM sessions WHERE sid = ?');
    this._touch = db.prepare('UPDATE sessions SET expires_at = ? WHERE sid = ?');
    this._cleanup = db.prepare('DELETE FROM sessions WHERE expires_at <= ?');

    // Clean expired sessions every 15 minutes.
    this._interval = setInterval(() => {
      try { this._cleanup.run(Date.now()); } catch (_) { /* ignore */ }
    }, 15 * 60 * 1000);
    // Don't keep the process alive just for cleanup.
    if (this._interval.unref) this._interval.unref();
  }

  get(sid, cb) {
    try {
      const row = this._get.get(sid);
      if (!row) return cb(null, null);
      if (row.expires_at <= Date.now()) {
        this._destroy.run(sid);
        return cb(null, null);
      }
      return cb(null, JSON.parse(row.sess));
    } catch (err) {
      return cb(err);
    }
  }

  set(sid, sessionData, cb) {
    try {
      const expires = sessionData.cookie && sessionData.cookie.expires
        ? new Date(sessionData.cookie.expires).getTime()
        : Date.now() + 7 * 24 * 60 * 60 * 1000;
      this._set.run(sid, JSON.stringify(sessionData), expires);
      if (cb) cb(null);
    } catch (err) {
      if (cb) cb(err);
    }
  }

  destroy(sid, cb) {
    try {
      this._destroy.run(sid);
      if (cb) cb(null);
    } catch (err) {
      if (cb) cb(err);
    }
  }

  touch(sid, sessionData, cb) {
    try {
      const expires = sessionData.cookie && sessionData.cookie.expires
        ? new Date(sessionData.cookie.expires).getTime()
        : Date.now() + 7 * 24 * 60 * 60 * 1000;
      this._touch.run(expires, sid);
      if (cb) cb(null);
    } catch (err) {
      if (cb) cb(err);
    }
  }
}

module.exports = SqliteSessionStore;
