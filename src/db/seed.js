/**
 * Seeds the database with:
 *  - IMDB Top 250 movies (from src/data/top250.json)
 *  - Asman Cinema's curated "Now Showing" lineup (Kyrgyz + international)
 *  - Showtimes for the next 7 days
 *
 * Safe to run multiple times (idempotent).
 */
const fs = require('fs');
const path = require('path');
const { db } = require('./database');

const TOP250_PATH = path.join(__dirname, '../data/top250.json');

function seedTop250() {
  const count = db.prepare('SELECT COUNT(*) AS c FROM top250').get().c;
  if (count > 0) return { seeded: false, count };

  const raw = JSON.parse(fs.readFileSync(TOP250_PATH, 'utf-8'));
  const insert = db.prepare(`
    INSERT OR REPLACE INTO top250
      (rank, imdb_id, title, year, duration, duration_minutes, certificate, rating,
       votes_display, votes_count, imdb_url, poster_url, genres, director, cast, description)
    VALUES
      (@rank, @imdb_id, @title, @year, @duration, @duration_minutes, @certificate, @rating,
       @votes_display, @votes_count, @imdb_url, @poster_url, @genres, @director, @cast, @description)
  `);

  const tx = db.transaction((rows) => {
    for (const r of rows) {
      insert.run({
        rank: r.rank,
        imdb_id: r.imdb_id || null,
        title: r.title,
        year: r.year || null,
        duration: r.duration || null,
        duration_minutes: r.duration_minutes || null,
        certificate: r.certificate || null,
        rating: r.rating || null,
        votes_display: r.votes_display || null,
        votes_count: r.votes_count || null,
        imdb_url: r.imdb_url || null,
        poster_url: r.poster_url || null,
        genres: JSON.stringify(r.genres || []),
        director: r.director || null,
        cast: JSON.stringify(r.cast || []),
        description: r.description || null,
      });
    }
  });

  tx(raw);
  return { seeded: true, count: raw.length };
}

const CINEMA_MOVIES = [
  {
    title: 'Kurmanjan Datka: Queen of the Mountains',
    original_title: 'Курманжан Датка',
    description: 'The sweeping true story of Kurmanjan Datka, the legendary "Alai Queen" who united the Kyrgyz tribes and steered her people through the storms of colonial conquest. A fierce, intimate epic about courage, sacrifice, and a woman who became a nation\'s spine.',
    poster_url: 'https://upload.wikimedia.org/wikipedia/en/c/c8/Queen_of_the_Mountains.jpg',
    backdrop_url: null,
    genre: 'Historical Drama, Epic',
    duration_minutes: 135,
    year: 2014,
    rating: 8.2,
    director: 'Sadyk Sher-Niyaz',
    cast: 'Elina Abai Kyzy, Nasira Mambetova, Jamal Seidakmatova, Aziz Muradillayev',
    language: 'Kyrgyz, Russian',
    country: 'Kyrgyzstan',
    is_kyrgyz: 1,
    is_featured: 1,
    is_now_showing: 1,
    price_kgs: 450,
  },
  {
    title: "Heaven Is Beneath Mother's Feet",
    original_title: 'Бейиш — эненин таманында',
    description: 'Adil, a 35-year-old man with an intellectual disability, lives with his 75-year-old mother Raikhan in a small town. When he learns that taking his mother to Mecca will grant her a place in heaven, he sets off on foot across Central Asia, pushing her in a wheelbarrow. A tender, devastating road movie about devotion that moves mountains.',
    poster_url: "https://upload.wikimedia.org/wikipedia/en/8/84/Heaven_is_Beneath_Mother%27s_Feet_poster.jpg",
    backdrop_url: null,
    genre: 'Drama, Adventure',
    duration_minutes: 140,
    year: 2024,
    rating: 8.4,
    director: 'Ruslan Akun',
    cast: 'Emil Esenaliev, Anarkul Nazarkulova, Bolot Tentimyshov',
    language: 'Kyrgyz',
    country: 'Kyrgyzstan',
    is_kyrgyz: 1,
    is_featured: 1,
    is_now_showing: 1,
    price_kgs: 400,
  },
  {
    title: 'Black Red Yellow',
    original_title: 'Кара Кызыл Сары',
    description: 'A master carpet weaver named Turdugul travels the high valleys of Kyrgyzstan, her craft binding together the lives of those she meets. When she falls for a married herder, a forbidden love blooms — one that echoes across decades. Winner of the Golden Goblet at the Shanghai International Film Festival.',
    poster_url: 'https://upload.wikimedia.org/wikipedia/en/f/fb/Black_Red_Yellow_film_poster.jpg',
    backdrop_url: null,
    genre: 'Drama, Romance',
    duration_minutes: 93,
    year: 2025,
    rating: 8.1,
    director: 'Aktan Arym Kubat',
    cast: 'Nargiza Mamatkulova, Aigul Busurmankulova, Mirlan Abdykalykov',
    language: 'Kyrgyz',
    country: 'Kyrgyzstan',
    is_kyrgyz: 1,
    is_featured: 1,
    is_now_showing: 1,
    price_kgs: 400,
  },
  {
    title: 'Centaur',
    original_title: 'Кентавр',
    description: 'In a quiet Kyrgyz village, a former film projectionist known as Centaur steals racehorses at night — not for money, but to set them free. Part myth, part moral reckoning, Aktan Arym Kubat\'s hypnotic drama asks what it means to remain free in a world that keeps trying to break you.',
    poster_url: 'https://upload.wikimedia.org/wikipedia/en/b/bc/Centaur_poster.jpg',
    backdrop_url: null,
    genre: 'Drama',
    duration_minutes: 99,
    year: 2017,
    rating: 7.8,
    director: 'Aktan Arym Kubat',
    cast: 'Aktan Arym Kubat, Nuraly Tursunkojoev, Zarema Asanalieva, Taalaikan Abazova',
    language: 'Kyrgyz',
    country: 'Kyrgyzstan',
    is_kyrgyz: 1,
    is_featured: 0,
    is_now_showing: 1,
    price_kgs: 350,
  },
  {
    title: 'Shambala',
    original_title: 'Шамбала',
    description: 'Inspired by Chingiz Aitmatov\'s "The White Ship", this luminous tale follows a young boy in a mountain forest who finds solace in his grandfather\'s legends of the Horned Mother Deer. As the adult world around him hardens, the boy\'s innocent faith becomes an act of quiet rebellion.',
    poster_url: 'https://m.media-amazon.com/images/M/MV5BMzQ1NDE4YzctOTVhZC00NDgzLTg3NDQtYzI2YTIzYmM4MDQ5XkEyXkFqcGc@._V1_FMjpg_UX1000_.jpg',
    backdrop_url: null,
    genre: 'Drama, Family',
    duration_minutes: 98,
    year: 2020,
    rating: 7.6,
    director: 'Artykpai Suyundukov',
    cast: 'Taalaikan Abazova, Nazbiike Aidarova, Artur Amanaliev, Nasreddin Dubashev',
    language: 'Kyrgyz',
    country: 'Kyrgyzstan',
    is_kyrgyz: 1,
    is_featured: 0,
    is_now_showing: 1,
    price_kgs: 300,
  },
  {
    title: 'Beshkempir the Adopted Son',
    original_title: 'Бешкемпир',
    description: 'In a Kyrgyz village, five grandmothers raise a foundling boy together. Years later, on the cusp of adolescence, Beshkempir discovers the truth of his origins — and the small, tender world he knew begins to shift. A landmark of Kyrgyz cinema, shot in luminous black and white.',
    poster_url: 'https://m.media-amazon.com/images/M/MV5BMTI5ODE3MTg2N15BMl5BanBnXkFtZTcwMTcyOTEyMQ@@._V1_FMjpg_UX1000_.jpg',
    backdrop_url: null,
    genre: 'Drama, Coming-of-age',
    duration_minutes: 81,
    year: 1998,
    rating: 7.9,
    director: 'Aktan Arym Kubat',
    cast: 'Mirlan Abdykalykov, Adir Abilkassimov, Mirlan Cinkozoev, Bakit Dzhylkychiev',
    language: 'Kyrgyz',
    country: 'Kyrgyzstan',
    is_kyrgyz: 1,
    is_featured: 0,
    is_now_showing: 1,
    price_kgs: 0,
  },
  {
    title: 'Running to the Sky',
    original_title: 'Жөө Күлүк',
    description: 'Twelve-year-old Jekshen is a gifted runner living in a remote mountain village with his alcoholic father. When a local teacher spots his talent, Jekshen is offered a chance to race in the city — and to outrun the life that was written for him.',
    poster_url: 'https://m.media-amazon.com/images/M/MV5BOGEzNmEwZTAtYmI2Yy00ZTM1LWJhMGMtZGJiZTljN2FkMjkwXkEyXkFqcGc@._V1_FMjpg_UX1000_.jpg',
    backdrop_url: null,
    genre: 'Drama, Sport',
    duration_minutes: 88,
    year: 2019,
    rating: 7.5,
    director: 'Mirlan Abdykalykov',
    cast: 'Temirlan Asankadyrov, Ruslan Orozakunov, Meerim Atantaeva, Ilim Kalmuratov',
    language: 'Kyrgyz',
    country: 'Kyrgyzstan',
    is_kyrgyz: 1,
    is_featured: 0,
    is_now_showing: 1,
    price_kgs: 0,
  },
  {
    title: 'Dune: Part Two',
    original_title: 'Dune: Part Two',
    description: 'Paul Atreides unites with the Fremen while on a warpath of revenge against the conspirators who destroyed his family. Facing a choice between the love of his life and the fate of the universe, he endeavors to prevent a terrible future only he can foresee.',
    poster_url: 'https://m.media-amazon.com/images/M/MV5BNTc0YmQxMjEtODI5MC00NjFiLTlkMWUtOGQ5NjFmYWUyZGJhXkEyXkFqcGc@._V1_FMjpg_UX1000_.jpg',
    backdrop_url: null,
    genre: 'Sci-Fi, Adventure',
    duration_minutes: 166,
    year: 2024,
    rating: 8.6,
    director: 'Denis Villeneuve',
    cast: 'Timothée Chalamet, Zendaya, Rebecca Ferguson, Josh Brolin, Austin Butler',
    language: 'English',
    country: 'USA',
    trailer_url: 'https://www.youtube.com/watch?v=Way9Dexny3w',
    is_kyrgyz: 0,
    is_featured: 0,
    is_now_showing: 1,
    price_kgs: 550,
  },
  {
    title: 'Interstellar',
    original_title: 'Interstellar',
    description: "When Earth becomes uninhabitable, a team of former NASA pilots is sent through a wormhole near Saturn to find a new home for mankind. A breathtaking voyage through love, time, and the infinite.",
    poster_url: 'https://m.media-amazon.com/images/M/MV5BYzdjMDAxZGItMjI2My00ODA1LTlkNzItOWFjMDU5ZDJlYWY3XkEyXkFqcGc@._V1_FMjpg_UX1000_.jpg',
    backdrop_url: null,
    genre: 'Sci-Fi, Drama',
    duration_minutes: 169,
    year: 2014,
    rating: 8.7,
    director: 'Christopher Nolan',
    cast: 'Matthew McConaughey, Anne Hathaway, Jessica Chastain, Michael Caine',
    language: 'English',
    country: 'USA',
    trailer_url: 'https://www.youtube.com/watch?v=zSWdZVtXT7E',
    is_kyrgyz: 0,
    is_featured: 0,
    is_now_showing: 1,
    price_kgs: 450,
  },
  {
    title: 'Spirited Away',
    original_title: '千と千尋の神隠し',
    description: "During her family's move to the suburbs, a sullen 10-year-old girl wanders into a world ruled by gods, witches, and spirits, where humans are transformed into beasts. Hayao Miyazaki's hand-drawn masterpiece about courage, identity, and growing up.",
    poster_url: 'https://m.media-amazon.com/images/M/MV5BNTEyNmEwOWUtYzkyOC00ZTQ4LTllZmUtMjk0Y2YwOGUzYjRiXkEyXkFqcGc@._V1_FMjpg_UX1000_.jpg',
    backdrop_url: null,
    genre: 'Animation, Fantasy',
    duration_minutes: 125,
    year: 2001,
    rating: 8.6,
    director: 'Hayao Miyazaki',
    cast: 'Rumi Hiiragi, Miyu Irino, Mari Natsuki, Takashi Naito',
    language: 'Japanese',
    country: 'Japan',
    trailer_url: 'https://www.youtube.com/watch?v=ByXuk9QqQkk',
    is_kyrgyz: 0,
    is_featured: 0,
    is_now_showing: 1,
    price_kgs: 350,
  },
  {
    title: 'Inception',
    original_title: 'Inception',
    description: 'A thief who steals corporate secrets through dream-sharing technology is given the inverse task of planting an idea into the mind of a C.E.O. A mind-bending blockbuster from Christopher Nolan.',
    poster_url: 'https://m.media-amazon.com/images/M/MV5BMjAxMzY3NjcxNF5BMl5BanBnXkFtZTcwNTI5OTM0Mw@@._V1_FMjpg_UX1000_.jpg',
    backdrop_url: null,
    genre: 'Sci-Fi, Thriller',
    duration_minutes: 148,
    year: 2010,
    rating: 8.8,
    director: 'Christopher Nolan',
    cast: 'Leonardo DiCaprio, Joseph Gordon-Levitt, Elliot Page, Tom Hardy',
    language: 'English',
    country: 'USA',
    trailer_url: 'https://www.youtube.com/watch?v=YoHD9XEInc0',
    is_kyrgyz: 0,
    is_featured: 0,
    is_now_showing: 1,
    price_kgs: 450,
  },
  {
    title: 'Parasite',
    original_title: '기생충',
    description: 'Greed and class discrimination threaten the newly formed symbiotic relationship between the wealthy Park family and the destitute Kim clan. A razor-sharp thriller from Bong Joon Ho.',
    poster_url: 'https://m.media-amazon.com/images/M/MV5BYjk1Y2U4MjQtY2ZiNS00OWQyLWI3MmYtZWUwNmRjYWRiNWNhXkEyXkFqcGc@._V1_FMjpg_UX1000_.jpg',
    backdrop_url: null,
    genre: 'Drama, Thriller',
    duration_minutes: 132,
    year: 2019,
    rating: 8.5,
    director: 'Bong Joon Ho',
    cast: 'Song Kang-ho, Lee Sun-kyun, Cho Yeo-jeong, Choi Woo-shik',
    language: 'Korean',
    country: 'South Korea',
    trailer_url: 'https://www.youtube.com/watch?v=5xH0HfJHsaY',
    is_kyrgyz: 0,
    is_featured: 0,
    is_now_showing: 1,
    price_kgs: 400,
  },
  {
    title: 'Coco',
    original_title: 'Coco',
    description: "Miguel, an aspiring young musician, enters the Land of the Dead to uncover the real story behind his family's history. A colourful, heartfelt Pixar adventure about memory, family, and music.",
    poster_url: 'https://m.media-amazon.com/images/M/MV5BMDIyM2E2NTAtMzlhNy00ZGUxLWI1NjgtZDY5MzhiMDc5NGU3XkEyXkFqcGc@._V1_FMjpg_UX1000_.jpg',
    backdrop_url: null,
    genre: 'Animation, Family, Adventure',
    duration_minutes: 105,
    year: 2017,
    rating: 8.4,
    director: 'Lee Unkrich, Adrian Molina',
    cast: "Anthony Gonzalez, Gael García Bernal, Benjamin Bratt",
    language: 'English / Spanish',
    country: 'USA',
    trailer_url: 'https://www.youtube.com/watch?v=Ga6RYejo6Hk',
    is_kyrgyz: 0,
    is_featured: 0,
    is_now_showing: 1,
    price_kgs: 0,
  },
  {
    title: 'Night of the Living Dead',
    original_title: 'Night of the Living Dead',
    description: 'A group of strangers barricade themselves in a rural farmhouse when the dead begin to rise and feed on the living. George A. Romero\'s groundbreaking independent horror classic that defined the zombie genre. Free to watch (public domain).',
    poster_url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/c/c5/Night_of_the_Living_Dead_%281968%29_theatrical_poster.jpg/500px-Night_of_the_Living_Dead_%281968%29_theatrical_poster.jpg',
    backdrop_url: null,
    genre: 'Horror, Thriller',
    duration_minutes: 96,
    year: 1968,
    rating: 7.8,
    director: 'George A. Romero',
    cast: 'Duane Jones, Judith O\'Dea, Karl Hardman, Marilyn Eastman',
    language: 'English',
    country: 'USA',
    trailer_url: null,
    video_url: 'https://archive.org/download/night_of_the_living_dead/night_of_the_living_dead_512kb.mp4',
    is_free_watch: 1,
    is_kyrgyz: 0,
    is_featured: 0,
    is_now_showing: 1,
    price_kgs: 0,
  },
  {
    title: 'His Girl Friday',
    original_title: 'His Girl Friday',
    description: 'A fast-talking newspaper editor tries to keep his ace reporter ex-wife from remarrying while covering a breaking execution story. Howard Hawks\' razor-sharp screwball comedy is one of the fastest, funniest films ever made. Free to watch (public domain).',
    poster_url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/1/1a/His_Girl_Friday_poster.jpg/500px-His_Girl_Friday_poster.jpg',
    backdrop_url: null,
    genre: 'Comedy, Romance, Drama',
    duration_minutes: 92,
    year: 1940,
    rating: 7.8,
    director: 'Howard Hawks',
    cast: 'Cary Grant, Rosalind Russell, Ralph Bellamy',
    language: 'English',
    country: 'USA',
    trailer_url: null,
    video_url: 'https://archive.org/download/his_girl_friday/his_girl_friday_512kb.mp4',
    is_free_watch: 1,
    is_kyrgyz: 0,
    is_featured: 0,
    is_now_showing: 1,
    price_kgs: 0,
  },
  {
    title: 'The General',
    original_title: 'The General',
    description: 'During the American Civil War, a railroad engineer pursues his stolen locomotive through enemy lines in one of the greatest action comedies ever filmed. Buster Keaton\'s silent masterpiece is packed with real stunts and timeless visual humor. Free to watch (public domain).',
    poster_url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/4/46/The_General_%281926%29_poster.jpg/500px-The_General_%281926%29_poster.jpg',
    backdrop_url: null,
    genre: 'Comedy, Action, Silent',
    duration_minutes: 79,
    year: 1926,
    rating: 8.1,
    director: 'Buster Keaton, Clyde Bruckman',
    cast: 'Buster Keaton, Marion Mack, Glen Cavender',
    language: 'Silent',
    country: 'USA',
    trailer_url: null,
    video_url: 'https://archive.org/download/TheGeneral1926/TheGeneral_512kb.mp4',
    is_free_watch: 1,
    is_kyrgyz: 0,
    is_featured: 0,
    is_now_showing: 1,
    price_kgs: 0,
  }
];

function seedMovies() {
  const count = db.prepare('SELECT COUNT(*) AS c FROM movies').get().c;
  if (count > 0) return { seeded: false, count };

  const insert = db.prepare(`
    INSERT INTO movies
      (title, original_title, description, poster_url, backdrop_url, genre, duration_minutes, year,
       rating, director, cast, language, country, trailer_url, trailer_key, video_url, is_free_watch, is_kyrgyz, is_featured, is_now_showing, price_kgs)
    VALUES
      (@title, @original_title, @description, @poster_url, @backdrop_url, @genre, @duration_minutes, @year,
       @rating, @director, @cast, @language, @country, @trailer_url, @trailer_key, @video_url, @is_free_watch, @is_kyrgyz, @is_featured, @is_now_showing, @price_kgs)
  `);

  const tx = db.transaction((rows) => {
    for (const r of rows) insert.run({ tmdb_id: null, trailer_url: null, trailer_key: null, video_url: null, is_free_watch: 0, ...r });
  });
  tx(CINEMA_MOVIES);
  return { seeded: true, count: CINEMA_MOVIES.length };
}

function pad(n) { return String(n).padStart(2, '0'); }
function formatDate(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function seedShowtimes() {
  const count = db.prepare('SELECT COUNT(*) AS c FROM showtimes').get().c;
  if (count > 0) return { seeded: false, count };

  const movies = db.prepare('SELECT id, price_kgs, is_kyrgyz, duration_minutes FROM movies WHERE is_now_showing = 1').all();
  if (movies.length === 0) return { seeded: false, count: 0 };

  const insert = db.prepare(`
    INSERT INTO showtimes (movie_id, show_date, show_time, hall, price_kgs, total_seats)
    VALUES (@movie_id, @show_date, @show_time, @hall, @price_kgs, @total_seats)
  `);

  // 4 time slots per day rotated across movies.
  const timeSlots = ['10:30', '13:00', '16:00', '19:00', '21:30'];
  const halls = ['Hall 1 — Grand', 'Hall 2 — Cozy', 'Hall 3 — IMAX'];

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const tx = db.transaction(() => {
    for (let dayOffset = 0; dayOffset < 7; dayOffset++) {
      const d = new Date(today);
      d.setDate(today.getDate() + dayOffset);
      const dateStr = formatDate(d);

      movies.forEach((movie, idx) => {
        // Each movie gets 2-3 showtimes per day, varying by day.
        const slotsForDay = [];
        // Always give a prime-time slot
        slotsForDay.push(timeSlots[(idx + dayOffset) % timeSlots.length]);
        // Add a second slot
        slotsForDay.push(timeSlots[(idx + dayOffset + 2) % timeSlots.length]);
        // Featured / Kyrgyz films get a third slot on weekends (Fri/Sat/Sun)
        const dayOfWeek = d.getDay(); // 0 Sun
        if (movie.is_kyrgyz && (dayOfWeek === 0 || dayOfWeek === 5 || dayOfWeek === 6)) {
          slotsForDay.push(timeSlots[(idx + dayOffset + 4) % timeSlots.length]);
        }

        const uniqueSlots = [...new Set(slotsForDay)].sort();
        uniqueSlots.forEach((time, i) => {
          const hall = halls[(idx + i) % halls.length];
          // Evening premium: +50 KGS after 18:00
          const hour = parseInt(time.split(':')[0], 10);
          const eveningPremium = hour >= 18 ? 50 : 0;
          const price = movie.price_kgs + eveningPremium;
          insert.run({
            movie_id: movie.id,
            show_date: dateStr,
            show_time: time,
            hall,
            price_kgs: price,
            total_seats: 48,
          });
        });
      });
    }
  });

  tx();
  const total = db.prepare('SELECT COUNT(*) AS c FROM showtimes').get().c;
  return { seeded: true, count: total };
}

function getOwnerEmail() {
  return (process.env.OWNER_EMAIL || process.env.ADMIN_EMAIL || '').toLowerCase().trim();
}

function isOwnerEmail(email) {
  const owner = getOwnerEmail();
  return !!owner && owner === String(email || '').toLowerCase().trim();
}

function seedAdmin() {
  const ownerEmail = getOwnerEmail();
  const password = process.env.ADMIN_PASSWORD || process.env.OWNER_PASSWORD || '';
  const name = (process.env.ADMIN_NAME || process.env.OWNER_NAME || 'Cinema Owner').trim();

  // Owner-only admin: no default public admin account is ever created.
  // Configure OWNER_EMAIL (+ ADMIN_PASSWORD) in environment variables.
  if (!ownerEmail) {
    // No owner configured => no admin access for anyone.
    db.prepare("UPDATE users SET role = 'user' WHERE role = 'admin'").run();
    return { seeded: false, promoted: false, email: null, configured: false };
  }

  // Safety: ensure only the configured owner is admin.
  db.prepare("UPDATE users SET role = 'user' WHERE role = 'admin' AND lower(email) != ?").run(ownerEmail);

  const bcrypt = require('bcryptjs');
  const existing = db.prepare('SELECT id, role FROM users WHERE email = ?').get(ownerEmail);
  if (existing) {
    if (existing.role !== 'admin') {
      db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(existing.id);
    }
    // Allow password reset via env (useful for first deploy / recovery).
    if (password) {
      const hash = bcrypt.hashSync(password, 10);
      db.prepare('UPDATE users SET password_hash = ?, name = ? WHERE id = ?').run(hash, name, existing.id);
    }
    return { seeded: false, promoted: true, email: ownerEmail, configured: true };
  }

  // Create the owner account only when a password is supplied.
  if (!password) {
    return { seeded: false, promoted: false, email: ownerEmail, configured: true, pending: true };
  }

  const hash = bcrypt.hashSync(password, 10);
  db.prepare(
    "INSERT INTO users (name, email, phone, password_hash, role) VALUES (?, ?, ?, ?, 'admin')"
  ).run(name, ownerEmail, '', hash);
  return { seeded: true, promoted: false, email: ownerEmail, configured: true };
}

function seedAll() {
  const top250 = seedTop250();
  const movies = seedMovies();
  const showtimes = seedShowtimes();
  const admin = seedAdmin();
  return { top250, movies, showtimes, admin };
}

// Run directly: `node src/db/seed.js`
if (require.main === module) {
  const result = seedAll();
  console.log('Seed complete:', JSON.stringify(result, null, 2));
}

module.exports = { seedAll, seedTop250, seedMovies, seedShowtimes, seedAdmin, getOwnerEmail, isOwnerEmail };
