/**
 * Supabase Auth adapter (server-side).
 * Used when SUPABASE_URL and SUPABASE_ANON_KEY are configured.
 * Falls back to local SQLite auth when not configured.
 *
 * Docs: https://supabase.com/docs/reference/auth
 */

const SUPABASE_URL = (process.env.SUPABASE_URL || '').trim().replace(/\/$/, '');
const SUPABASE_ANON_KEY = (process.env.SUPABASE_ANON_KEY || '').trim();
const SUPABASE_SERVICE_ROLE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

function isSupabaseConfigured() {
  return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
}

function headers({ token, useServiceRole = false, extra = {} } = {}) {
  const key = useServiceRole && SUPABASE_SERVICE_ROLE_KEY ? SUPABASE_SERVICE_ROLE_KEY : SUPABASE_ANON_KEY;
  const h = {
    apikey: key,
    'Content-Type': 'application/json',
    ...extra,
  };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

async function supabaseFetch(path, { method = 'GET', body, token, useServiceRole = false, extraHeaders = {} } = {}) {
  if (!isSupabaseConfigured()) {
    throw new Error('Supabase is not configured');
  }
  const res = await fetch(`${SUPABASE_URL}${path}`, {
    method,
    headers: headers({ token, useServiceRole, extra: extraHeaders }),
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  return { ok: res.ok, status: res.status, data };
}

function normalizeError(data, fallback) {
  if (!data) return fallback;
  return (
    data.error_description ||
    data.msg ||
    data.message ||
    data.error ||
    fallback
  );
}

/**
 * Sign up a new user with email/password and metadata.
 * Returns { user, session } on success.
 */
async function signUp({ email, password, fullName, phone }) {
  const { ok, data, status } = await supabaseFetch('/auth/v1/signup', {
    method: 'POST',
    body: {
      email,
      password,
      data: {
        full_name: fullName,
        phone: phone || null,
      },
    },
  });

  if (!ok) {
    const message = normalizeError(data, 'Could not create account.');
    const err = new Error(message);
    err.status = status;
    err.data = data;
    throw err;
  }

  // Supabase may return {user, session} or a user object depending on confirmation settings.
  const user = data?.user || (data?.id ? data : null);
  const session = data?.session || null;

  // Best-effort: upsert profile row (works when service role key is configured or RLS allows)
  if (user?.id) {
    try {
      await upsertProfile({
        id: user.id,
        email: email,
        full_name: fullName,
        phone: phone || null,
        accessToken: session?.access_token || null,
      });
    } catch (e) {
      console.warn('[supabase] profile upsert after signup failed:', e.message);
    }
  }

  return { user, session, raw: data };
}

/**
 * Sign in with email/password.
 * Returns { user, session }.
 */
async function signInWithPassword({ email, password }) {
  const { ok, data, status } = await supabaseFetch('/auth/v1/token?grant_type=password', {
    method: 'POST',
    body: { email, password },
  });

  if (!ok) {
    const message = normalizeError(data, 'Incorrect email or password.');
    const err = new Error(message);
    err.status = status;
    err.data = data;
    throw err;
  }

  const user = data?.user || null;
  const session = data?.access_token ? data : (data?.session || null);
  return { user, session, raw: data };
}

/**
 * Fetch user from access token.
 */
async function getUser(accessToken) {
  const { ok, data, status } = await supabaseFetch('/auth/v1/user', {
    method: 'GET',
    token: accessToken,
  });
  if (!ok) {
    const err = new Error(normalizeError(data, 'Could not fetch user.'));
    err.status = status;
    throw err;
  }
  return data;
}

/**
 * Sign out (invalidate refresh token / access token).
 */
async function signOut(accessToken) {
  if (!accessToken) return;
  try {
    await supabaseFetch('/auth/v1/logout', {
      method: 'POST',
      token: accessToken,
    });
  } catch (e) {
    console.warn('[supabase] sign out failed:', e.message);
  }
}

/**
 * Upsert profile row in public.profiles.
 * Prefers service role key (server-side). Falls back to user token.
 */
async function upsertProfile({ id, email, full_name, phone, accessToken }) {
  if (!isSupabaseConfigured() || !id) return null;

  const payload = {
    id,
    email: email || '',
    full_name: full_name || '',
    phone: phone || null,
    updated_at: new Date().toISOString(),
  };

  // Try with service role first (bypasses RLS, best for server-side)
  const useServiceRole = Boolean(SUPABASE_SERVICE_ROLE_KEY);
  const token = useServiceRole ? SUPABASE_SERVICE_ROLE_KEY : accessToken;

  const { ok, data, status } = await supabaseFetch('/rest/v1/profiles?on_conflict=id', {
    method: 'POST',
    token,
    useServiceRole,
    body: payload,
    extraHeaders: {
      Prefer: 'resolution=merge-duplicates,return=representation',
    },
  });

  if (!ok) {
    const message = normalizeError(data, `Profile upsert failed (${status})`);
    throw new Error(message);
  }
  return Array.isArray(data) ? data[0] : data;
}

module.exports = {
  isSupabaseConfigured,
  signUp,
  signInWithPassword,
  getUser,
  signOut,
  upsertProfile,
};
