/**
 * TMDB (The Movie Database) API helper.
 * Used when TMDB_API_KEY is configured.
 *
 * Docs: https://developer.themoviedb.org/docs
 */

const TMDB_API_KEY = (process.env.TMDB_API_KEY || '').trim();
const TMDB_BASE = 'https://api.themoviedb.org/3';
const TMDB_IMG = 'https://image.tmdb.org/t/p';
const TMDB_LANG = (process.env.TMDB_LANGUAGE || 'en-US').trim();

function isTmdbConfigured() {
  return Boolean(TMDB_API_KEY);
}

async function tmdbFetch(path, params = {}) {
  if (!isTmdbConfigured()) throw new Error('TMDB is not configured');
  const url = new URL(`${TMDB_BASE}${path}`);
  url.searchParams.set('api_key', TMDB_API_KEY);
  url.searchParams.set('language', TMDB_LANG);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  const res = await fetch(url.toString(), { headers: { Accept: 'application/json' } });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const msg = (data && (data.status_message || data.message)) || `TMDB error ${res.status}`;
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  return data;
}

function posterUrl(path, size = 'w500') {
  if (!path) return null;
  return `${TMDB_IMG}/${size}${path}`;
}

function backdropUrl(path, size = 'w1280') {
  if (!path) return null;
  return `${TMDB_IMG}/${size}${path}`;
}

/**
 * Search movie by title/year.
 */
async function searchMovie(query, year) {
  const data = await tmdbFetch('/search/movie', {
    query,
    year: year || undefined,
    include_adult: 'false',
    page: 1,
  });
  return (data && data.results) || [];
}

/**
 * Get movie details + videos.
 */
async function getMovieDetails(tmdbId) {
  return await tmdbFetch(`/movie/${tmdbId}`, { append_to_response: 'videos,credits' });
}

/**
 * Pick best YouTube trailer key.
 */
function pickTrailerKey(movieDetails) {
  const videos = (movieDetails && movieDetails.videos && movieDetails.videos.results) || [];
  const yt = videos.filter(v => v.site === 'YouTube' && v.key);
  // Prefer official trailer, then trailer, then teaser, then any YouTube video
  const score = (v) => {
    let s = 0;
    if (v.official) s += 10;
    if (v.type === 'Trailer') s += 5;
    if (v.type === 'Teaser') s += 2;
    if (String(v.name || '').toLowerCase().includes('official')) s += 2;
    return s;
  };
  yt.sort((a, b) => score(b) - score(a));
  return yt.length ? yt[0].key : null;
}

/**
 * Map TMDB movie details to our local movie fields (partial).
 */
function mapToLocalMovie(details) {
  const trailerKey = pickTrailerKey(details);
  const genres = (details.genres || []).map(g => g.name).filter(Boolean);
  const director = ((details.credits && details.credits.crew) || []).find(c => c.job === 'Director');
  const cast = ((details.credits && details.credits.cast) || []).slice(0, 5).map(c => c.name);
  return {
    tmdb_id: details.id,
    title: details.title || details.original_title || '',
    original_title: details.original_title || details.title || '',
    description: details.overview || '',
    poster_url: posterUrl(details.poster_path, 'w500'),
    backdrop_url: backdropUrl(details.backdrop_path, 'w1280'),
    genre: genres.join(', '),
    duration_minutes: details.runtime || null,
    year: details.release_date ? parseInt(String(details.release_date).slice(0, 4), 10) : null,
    rating: details.vote_average ? Number(Number(details.vote_average).toFixed(1)) : null,
    director: director ? director.name : null,
    cast: cast.join(', '),
    language: (details.original_language || '').toUpperCase(),
    country: (details.production_countries && details.production_countries[0] && details.production_countries[0].name) || null,
    trailer_key: trailerKey,
    trailer_url: trailerKey ? `https://www.youtube.com/embed/${trailerKey}` : null,
    trailer_watch_url: trailerKey ? `https://www.youtube.com/watch?v=${trailerKey}` : null,
  };
}

/**
 * Fetch popular movies from TMDB.
 */
async function getPopularMovies(page = 1) {
  const data = await tmdbFetch('/movie/popular', { page });
  return (data && data.results) || [];
}

/**
 * Fetch now playing movies from TMDB.
 */
async function getNowPlayingMovies(page = 1) {
  const data = await tmdbFetch('/movie/now_playing', { page, region: 'KG' });
  return (data && data.results) || [];
}

/**
 * Get a usable YouTube embed URL from a key.
 */
function youtubeEmbedUrl(key) {
  if (!key) return null;
  return `https://www.youtube.com/embed/${key}?rel=0&modestbranding=1`;
}

module.exports = {
  isTmdbConfigured,
  searchMovie,
  getMovieDetails,
  pickTrailerKey,
  mapToLocalMovie,
  getPopularMovies,
  getNowPlayingMovies,
  youtubeEmbedUrl,
  posterUrl,
};
