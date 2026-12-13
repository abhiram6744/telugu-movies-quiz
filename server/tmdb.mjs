import { choices, shuffled } from './questions.mjs';

const API = 'https://api.themoviedb.org/3';
const CDN = 'https://image.tmdb.org/t/p/w780';
const cacheDuration = 6 * 60 * 60 * 1000;
const yearOf = movie => Number(movie.release_date?.slice(0, 4));
const imagePath = value => typeof value === 'string' && /^\/[\w.-]+\.(jpg|jpeg|png|webp)$/i.test(value);
const imageUrl = value => imagePath(value) ? CDN + value : undefined;
const creditNames = (movie, job) => [...new Set((movie.credits?.crew ?? [])
  .filter(person => person.job === job && person.name).map(person => person.name))];
const actors = movie => (movie.credits?.cast ?? []).slice(0, 12).filter(person => person.name);
const clean = value => String(value ?? '').replace(/<[^>]*>/g, ' ').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();
const leadPair = movie => [
  actors(movie).slice(0, 5).find(person => person.gender === 2)?.name,
  actors(movie).slice(0, 5).find(person => person.gender === 1)?.name,
];
const companies = movie => (movie.production_companies ?? []).map(company => company.name).filter(Boolean);
const comboKinds = ['Lead pairing', 'Actress and director'];
const productionKinds = ['Producer', 'Production house'];
const nicheKinds = ['Editing', 'Production design'];
const specialistCredits = [
  ['Director of Photography', 'Cinematography', 'Who is credited as the cinematographer for '],
  ['Editor', 'Editing', 'Who is credited as the editor of '],
  ['Original Music Composer', 'Original score', 'Who is credited for the original score of '],
  ['Screenplay', 'Screenplay', 'Who is credited for the screenplay of '],
  ['Production Design', 'Production design', 'Who is credited for the production design of '],
];
const standardKinds = [...comboKinds, ...productionKinds, 'Director match', 'Cast match', 'Release year', 'Plot clue', 'Poster reveal'];
const hardKinds = [...comboKinds, ...productionKinds, ...specialistCredits.map(([, kind]) => kind), 'Supporting cast', 'Poster reveal'];

function maskClue(text, movie) {
  let clue = clean(text);
  const names = [movie.title, movie.original_title, ...(movie.credits?.cast ?? [])
    .flatMap(person => String(person.character ?? '').split(/\s*(?:\/|,|\(|\)|\baka\b)\s*/i))];
  const tokens = names.flatMap(name => name ? [name, ...(name.match(/[\p{L}]{3,}/gu) ?? [])] : []);
  for (const name of [...new Set(tokens)].filter(name => name.length >= 2).sort((a, b) => b.length - a.length)) {
    const escaped = name.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
    clue = clue.replace(new RegExp('(?<![\\p{L}\\p{N}])' + escaped + '(?![\\p{L}\\p{N}])', 'giu'), '[…]');
  }
  const limit = 310;
  return clue.length <= limit ? clue : clue.slice(0, limit).replace(/\s+\S*$/, '') + '…';
}

export function createTmdbService({ apiKey = process.env.TMDB_API_KEY, bearer = process.env.TMDB_BEARER_TOKEN,
  fetcher = fetch, now = Date.now, obscureImage } = {}) {
  const key = apiKey?.trim();
  const token = bearer?.trim().replace(/^Bearer\s+/i, '') ||
    (key?.split('.').length === 3 ? key.replace(/^Bearer\s+/i, '') : undefined);
  const enabled = Boolean(token || key);
  const cache = new Map();
  let cooledUntil = 0;

  function cached(id, load, ttl = cacheDuration) {
    const existing = cache.get(id);
    if (existing && (existing.pending || existing.expires > now())) {
      cache.delete(id);
      cache.set(id, existing);
      return existing.promise;
    }
    if (cache.size >= 450) {
      const oldest = [...cache].find(([, entry]) => !entry.pending);
      if (oldest) cache.delete(oldest[0]);
    }
    const entry = { pending: true, expires: 0 };
    cache.set(id, entry);
    entry.promise = Promise.resolve().then(load).then(value => {
      entry.pending = false;
      entry.expires = now() + ttl;
      return value;
    }).catch(error => {
      if (cache.get(id) === entry) cache.delete(id);
      throw error;
    });
    return entry.promise;
  }

  function request(path, args) {
    return cached(path + '?' + String(new URLSearchParams(args)), async () => {
      if (!enabled || now() < cooledUntil) throw new Error('TMDB temporarily unavailable');
      const url = new URL(API + path);
      for (const [name, value] of Object.entries(args)) url.searchParams.set(name, value);
      if (!token) url.searchParams.set('api_key', key);
      const response = await fetcher(url, {
        headers: token ? { Authorization: 'Bearer ' + token, accept: 'application/json' } : { accept: 'application/json' },
        signal: AbortSignal.timeout(3500),
      });
      if (!response.ok) {
        if (response.status === 429 || response.status === 401 || response.status === 403) {
          const retry = response.headers.get('retry-after');
          const seconds = retry ? Number(retry) : NaN;
          const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retry) - now();
          cooledUntil = now() + Math.max(1000, Number.isFinite(delay) ? delay : 60_000);
        }
        throw new Error('TMDB request failed');
      }
      return response.json();
    });
  }

  async function obscured(url, difficulty) {
    return cached('obscured:' + difficulty + ':' + url, async () => {
      if (obscureImage) return obscureImage(url, difficulty);
      const response = await fetcher(url, { signal: AbortSignal.timeout(2500) });
      if (!response.ok) throw new Error('Image unavailable');
      const { default: sharp } = await import('sharp');
      const blur = { easy: 1.6, medium: 2.5, hard: 4 }[difficulty];
      return sharp(Buffer.from(await response.arrayBuffer()), { limitInputPixels: 5_000_000 })
        .resize(144, 144, { fit: 'inside' }).blur(blur).webp({ quality: 60 }).toBuffer();
    });
  }

  async function discover(category) {
    const today = new Date(now()).toISOString().slice(0, 10);
    const endOfEra = category.to ? category.to + '-12-31' : today;
    const params = {
      with_original_language: 'te', 'vote_count.gte': '20', sort_by: 'popularity.desc', language: 'en-US',
      include_adult: 'false', 'primary_release_date.lte': endOfEra < today ? endOfEra : today,
      ...(category.from ? { 'primary_release_date.gte': category.from + '-01-01' } : {}),
    };
    const first = await request('/discover/movie', { ...params, page: '1' });
    const results = await Promise.allSettled(Array.from({ length: Math.min(4, Math.max(1, first.total_pages ?? 1)) - 1 },
      (_, index) => request('/discover/movie', { ...params, page: String(index + 2) })));
    const movies = [first, ...results.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])]
      .flatMap(page => page.results ?? []);
    return [...new Map(movies.filter(movie => movie.id && movie.title && movie.original_language === 'te' &&
      yearOf(movie) > 1900 && movie.release_date <= today &&
      (!category.from || yearOf(movie) >= category.from) && (!category.to || yearOf(movie) <= category.to))
      .map(movie => [movie.id, movie])).values()];
  }

  function templates(movie, movies, rich, difficulty, visualOnly) {
    const year = yearOf(movie);
    const hard = difficulty === 'hard';
    const genres = new Set(movie.genre_ids ?? movie.genres?.map(genre => genre.id) ?? []);
    const distance = other => Math.abs(yearOf(other) - year) -
      2 * (other.genre_ids ?? []).filter(id => genres.has(id)).length;
    const neighbours = shuffled(movies.filter(other => other.id !== movie.id &&
      Math.abs(yearOf(other) - year) <= (difficulty === 'easy' ? 10 : 6)));
    if (hard) neighbours.sort((a, b) => distance(a) - distance(b));
    const richNeighbours = neighbours.map(other => rich.get(other.id)).filter(Boolean);
    const title = movie.title;
    const titleOptions = neighbours.map(other => other.title);
    const poster = imageUrl(movie.images?.posters?.[0]?.file_path) || imageUrl(movie.poster_path);
    const backdrop = imageUrl(movie.images?.backdrops?.find(image => !image.iso_639_1)?.file_path) ||
      imageUrl(movie.backdrop_path) || poster;
    const featured = { id: movie.id, title, year, poster };
    const trivia = clean(movie.overview || movie.tagline) || title + ' (' + year + ')';
    const result = [];
    const add = (type, kind, prompt, answer, wrong, extra = {}) => {
      const options = choices(answer, wrong);
      if (options) result.push({
        id: 'tmdb:' + movie.id + ':' + type, kind, source: 'tmdb', prompt, options,
        correctIndex: options.indexOf(answer), featured, trivia, revealImage: poster || backdrop, ...extra,
      });
    };
    if (backdrop) add('poster', 'Poster reveal', 'Which Telugu movie is in this frame?', title, titleOptions,
      { visualSource: backdrop, revealImage: backdrop, revealPoster: poster });
    if (visualOnly) return result;

    const crew = hard ? specialistCredits : [['Director', 'Director match', 'Who directed ']];
    const knownCrew = new Set((movie.credits?.crew ?? []).map(person => person.name));
    const castNames = new Set((movie.credits?.cast ?? []).map(person => person.name));
    const [actor, actress] = leadPair(movie);
    const directors = creditNames(movie, 'Director');
    const pair = (first, second) => first + ' / ' + second;
    if (actor && actress) {
      const alternatives = richNeighbours.map(leadPair).filter(([him, her]) =>
        him && her && (!castNames.has(him) || !castNames.has(her)));
      const closePairs = alternatives.filter(([, her]) => !castNames.has(her)).map(([, her]) => pair(actor, her));
      add('lead-pair', 'Lead pairing', 'Which hero and heroine both appear in ' + title + ' (' + year + ')?',
        pair(actor, actress), [
          ...(hard ? closePairs : []), ...alternatives.map(([him, her]) => pair(him, her)), ...closePairs,
        ]);
    }
    if (actress && directors.length === 1) {
      const options = richNeighbours.flatMap(other => {
        const [, otherActress] = leadPair(other);
        return creditNames(other, 'Director').filter(name => otherActress &&
          (!directors.includes(name) || !castNames.has(otherActress))).map(name => pair(otherActress, name));
      });
      add('actress-director', 'Actress and director', 'Which actress and director worked together on ' + title + ' (' + year + ')?',
        pair(actress, directors[0]), options);
    }
    const producers = creditNames(movie, 'Producer');
    if (producers.length) add('producer', 'Producer', 'Who is among the credited producers of ' + title + ' (' + year + ')?',
      shuffled(producers)[0], richNeighbours.flatMap(other => creditNames(other, 'Producer')).filter(name => !knownCrew.has(name)));
    const studios = companies(movie);
    if (studios.length) add('studio', 'Production house', 'Which banner is listed as a production company for ' + title + ' (' + year + ')?',
      shuffled(studios)[0], richNeighbours.flatMap(companies).filter(name => !studios.includes(name)));
    for (const [job, kind, prompt] of crew) {
      const names = creditNames(movie, job);
      if (names.length !== 1) continue;
      add(job, kind, prompt + title + ' (' + year + ')?', names[0],
        richNeighbours.flatMap(other => creditNames(other, job)).filter(name => !knownCrew.has(name)));
    }
    const cast = actors(movie);
    const roles = cast.slice(hard ? 3 : 0).filter(person => {
      const character = clean(person.character);
      return character.length > 1 && character.length <= 45 && !/self|himself|herself|uncredited|cameo|voice|[\/()]/i.test(character) &&
        cast.filter(other => clean(other.character).toLowerCase() === character.toLowerCase()).length === 1;
    });
    const role = hard ? shuffled(roles)[0] : roles[0];
    if (role) {
      add(hard ? 'supporting' : 'cast', hard ? 'Supporting cast' : 'Cast match',
        'Who played “' + clean(role.character) + '” in ' + title + '?', role.name,
        richNeighbours.flatMap(other => actors(other).slice(hard ? 3 : 0)).map(person => person.name).filter(name => !castNames.has(name)));
    }
    if (hard) return result;
    const nearbyYears = [...new Set(neighbours.map(yearOf))].map(String);
    add('year', 'Release year', 'In which year was ' + title + ' first released?', String(year),
      [...nearbyYears, ...shuffled(difficulty === 'easy' ? [-9, -6, -3, 3, 6, 9] : [-4, -3, -2, -1, 1, 2, 3])
        .map(offset => year + offset).filter(option => option <= Number(new Date(now()).toISOString().slice(0, 4))).map(String)]);
    const rawClue = clean(movie.overview).length >= 50 ? movie.overview : movie.tagline;
    const clue = maskClue(rawClue, movie);
    if (clue.replace(/[…[\]\s]/g, '').length >= 24) add('plot', 'Plot clue', 'Which movie matches this clue?', title, titleOptions, { clue });
    return result;
  }

  async function generate(category, count, previous = new Set(), difficulty = 'medium', signal) {
    if (!enabled) return [];
    const catalogue = await discover(category);
    if (catalogue.length < 4 || signal?.aborted) return [];
    const visualOnly = category.id === 'visual';
    const popular = Math.max(count + 9, 30);
    const pool = difficulty === 'easy' ? catalogue.slice(0, popular) : catalogue;
    const candidates = shuffled(pool).filter(movie => !visualOnly || movie.poster_path || movie.backdrop_path);
    const priorMovies = new Set([...previous].map(id => Number(id.split(':')[1])));
    const deepCuts = new Set(catalogue.slice(Math.floor(catalogue.length / 3)).map(movie => movie.id));
    candidates.sort((a, b) => Number(priorMovies.has(a.id)) - Number(priorMovies.has(b.id)) ||
      (difficulty === 'hard' ? Number(deepCuts.has(b.id)) - Number(deepCuts.has(a.id)) : 0));
    const selected = candidates.slice(0, Math.max(20, count + 9));
    const rich = new Map();
    const details = async movie => {
      try {
        const data = await request('/movie/' + movie.id, {
          language: 'en-US', append_to_response: 'credits,images', include_image_language: 'te,en,null',
        });
        rich.set(movie.id, { ...movie, ...data, release_date: data.release_date || movie.release_date });
      } catch {
        rich.set(movie.id, movie);
      }
    };
    if (!visualOnly) {
      for (let index = 0; index < selected.length; index += 8) {
        if (signal?.aborted) return [];
        await Promise.all(selected.slice(index, index + 8).map(details));
      }
    }
    const matchKinds = category.id === 'combos' ? comboKinds : difficulty === 'hard' ? hardKinds : standardKinds;
    const nicheLimit = visualOnly || count < 20 ? 0 : 1;
    const eligible = selected.flatMap(movie => templates(rich.get(movie.id) ?? movie, pool, rich, difficulty, visualOnly))
      .filter(question => visualOnly || (matchKinds.includes(question.kind) && (nicheLimit || !nicheKinds.includes(question.kind))));
    const result = [];
    const usedMovies = new Set();
    const visuals = eligible.filter(question => question.visualSource);
    const roomForNiche = (item, questions) => !nicheKinds.includes(item.kind) ||
      questions.filter(question => nicheKinds.includes(question.kind)).length < nicheLimit;
    if (!visualOnly) {
      // Cycle templates across the match so silhouettes, people, years, and plots all get a turn.
      const kinds = [...shuffled(matchKinds.filter(kind => comboKinds.includes(kind) || productionKinds.includes(kind))),
        ...shuffled(matchKinds.filter(kind => !comboKinds.includes(kind) && !productionKinds.includes(kind) && !nicheKinds.includes(kind))),
        ...matchKinds.filter(kind => nicheKinds.includes(kind))];
      for (let pass = 0; pass < count && result.length < count; pass++) {
        for (const kind of kinds) {
          if (result.length >= count) break;
          const question = eligible.find(item => item.kind === kind && !usedMovies.has(item.featured.id) &&
            !previous.has(item.id) && roomForNiche(item, result) &&
            (item.visualSource ? result.filter(item => item.visualSource).length < 3 : true));
          if (!question) continue;
          result.push(question);
          usedMovies.add(question.featured.id);
        }
      }
      for (const question of eligible) {
        if (result.length >= count) break;
        if (usedMovies.has(question.featured.id) || question.visualSource || !roomForNiche(question, result)) continue;
        result.push(question);
        usedMovies.add(question.featured.id);
      }
    } else {
      result.push(...visuals.slice(0, count + 5));
    }
    const ready = await Promise.all(result.map(async question => {
      if (signal?.aborted) return null;
      if (!question.visualSource) return question;
      try {
        return { ...question, visual: await obscured(question.visualSource, difficulty) };
      } catch {
        return null;
      }
    }));
    const successful = ready.filter(Boolean);
    if (!visualOnly) {
      const used = new Set(successful.map(question => question.featured.id));
      for (const question of eligible) {
        if (successful.length >= count) break;
        if (!question.visualSource && !used.has(question.featured.id) && roomForNiche(question, successful)) {
          successful.push(question);
          used.add(question.featured.id);
        }
      }
    }
    return successful.slice(0, count);
  }

  return { enabled, generate };
}
