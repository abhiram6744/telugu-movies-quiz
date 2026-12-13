import config from '../shared/config.json' with { type: 'json' };
import bank from './data/curated.json' with { type: 'json' };
import fan from './data/fan-rounds.json' with { type: 'json' };
import { setTimeout as wait } from 'node:timers/promises';

export function shuffled(items) {
  const list = [...items];
  for (let index = list.length - 1; index > 0; index--) {
    const swap = Math.floor(Math.random() * (index + 1));
    [list[index], list[swap]] = [list[swap], list[index]];
  }
  return list;
}

function comparable(value) {
  return value.normalize('NFKC').toLocaleLowerCase('en').replace(/[\s\p{P}]+/gu, '');
}

export function choices(answer, distractors) {
  const seen = new Set([comparable(answer)]);
  const options = [answer];
  for (const value of distractors) {
    if (typeof value !== 'string' || !value.trim() || seen.has(comparable(value))) continue;
    seen.add(comparable(value));
    options.push(value);
    if (options.length === 4) return shuffled(options);
  }
  return null;
}

const catalogue = [...new Map([...bank.facts, ...bank.scenes, ...fan.scenes, ...fan.pairings, ...fan.soundtracks]
  .map(([year, title]) => [title, { year, title }])).values()];
const musicKinds = ['Song combo', 'Soundtrack match', 'Song title', 'Songs & music'];
const dialogueKinds = ['Dialogue double feature', 'Iconic dialogue'];

function albums(difficulty) {
  return fan.soundtracks.flatMap(([year, title, first, second]) => {
    const nearby = shuffled(fan.soundtracks.filter(row => row[1] !== title && Math.abs(year - row[0]) <= 8));
    const soundtrack = {
      id: 'album:' + title, year, title, kind: 'Soundtrack match',
      prompt: 'Which film features both “' + first + '” and “' + second + '”?',
      answer: title, others: nearby.map(row => row[1]),
    };
    if (difficulty === 'hard') return [soundtrack, {
      id: 'song-combo:' + title, year, title, kind: 'Song combo',
      prompt: 'Which other track shares the soundtrack with “' + first + '”?',
      answer: second, others: nearby.map(row => row[3]),
    }];
    return [soundtrack, {
      id: 'track:' + title, year, title, kind: 'Song title',
      prompt: 'Which track belongs to the ' + title + ' soundtrack?',
      answer: first, others: nearby.map(row => row[2]),
      trivia: 'The soundtrack includes “' + first + '” and “' + second + '”.',
    }];
  });
}

function castCombos(difficulty) {
  return fan.pairings.flatMap(([year, title, lead, actress, director]) => {
    const nearby = shuffled(fan.pairings.filter(row => row[1] !== title && Math.abs(year - row[0]) <= 9));
    const names = (first, second) => first + ' / ' + second;
    const partner = {
      id: 'lead-pair:' + title, year, title, kind: 'Lead pairing',
      prompt: 'Which hero and heroine shared the screen in ' + title + ' (' + year + ')?',
      answer: names(lead, actress),
      others: nearby.filter(row => row[2] !== lead || row[3] !== actress)
        .map(row => difficulty === 'hard' ? names(lead, row[3]) : names(row[2], row[3])),
    };
    const collaboration = {
      id: 'actress-director:' + title, year, title, kind: 'Actress and director',
      prompt: 'Which film paired ' + actress + ' with director ' + director + '?',
      answer: title, others: nearby.filter(row => row[3] !== actress || row[4] !== director).map(row => row[1]),
    };
    return [partner, collaboration];
  });
}

function chronology(films) {
  const questions = new Map();
  const format = order => order.map(movie => movie.title).join(' → ');
  for (const anchor of films) {
    const neighbours = shuffled(films.filter(movie => movie.year !== anchor.year && Math.abs(movie.year - anchor.year) <= 7));
    for (const second of neighbours.slice(0, 7)) {
      const third = neighbours.find(movie => movie.year !== second.year);
      const fourth = neighbours.find(movie => movie.year !== second.year && movie.year !== third?.year);
      if (!fourth) continue;
      const order = [anchor, second, third, fourth].sort((a, b) => a.year - b.year);
      const [a, b, c, d] = order;
      const answer = format(order);
      questions.set('curated:chronology:' + answer, {
        id: 'curated:chronology:' + answer, kind: 'Release chronology',
        prompt: 'Which order puts these four films from earliest to latest release?',
        answer, others: [format([b, a, c, d]), format([a, c, b, d]), format([a, b, d, c])],
        trivia: order.map(movie => movie.title + ' (' + movie.year + ')').join(' → '),
      });
    }
  }
  return [...questions.values()];
}

function pairedClues(items, kind) {
  return items.flatMap((first, index) => {
    const next = shuffled(items.filter(item => item.answer !== first.answer)).slice(0, 3);
    return next.map(second => {
      const firstWrong = shuffled(first.others).find(title => title !== second.answer);
      const secondWrong = shuffled(second.others).find(title => title !== first.answer && title !== firstWrong);
      const pair = (a, b) => a + ' / ' + b;
      return {
        id: 'curated:pair:' + index + ':' + second.id, kind,
        prompt: 'Which two films match the clues, in order?',
        clue: '1. ' + (first.clue ?? first.prompt) + '\n2. ' + (second.clue ?? second.prompt),
        answer: pair(first.answer, second.answer),
        others: [pair(firstWrong, second.answer), pair(first.answer, secondWrong), pair(firstWrong, secondWrong)],
        trivia: first.answer + ' (' + first.year + ') / ' + second.answer + ' (' + second.year + ')',
      };
    });
  });
}

function curatedQuestions(category, difficulty) {
  const facts = bank.facts.map(([year, title, prompt, answer, ...others], index) => ({
    id: 'curated:fact:' + index, year, title, prompt, answer, others, kind: 'Movie trivia',
  }));
  const dialogue = [...bank.dialogues, ...fan.dialogues].map(([year, title, prompt, ...others], index) => ({
    id: 'curated:dialogue:' + index, year, title, prompt, answer: title, others, kind: 'Iconic dialogue',
  }));
  const songs = bank.songs.map(([year, title, prompt, ...others], index) => ({
    id: 'curated:song:' + index, year, title, prompt, answer: title, others, kind: 'Songs & music',
  }));
  const scenes = [...bank.scenes, ...fan.scenes].map(([year, title, clue], index) => ({
    id: 'curated:scene:' + index, year, title, clue, prompt: 'Which movie matches this scene?', answer: title,
    others: shuffled(catalogue).filter(movie => movie.title !== title && Math.abs(movie.year - year) <= (difficulty === 'easy' ? 10 : 7))
      .sort((a, b) => difficulty === 'hard' ? Math.abs(a.year - year) - Math.abs(b.year - year) : 0).map(movie => movie.title),
    kind: 'Scene clue',
  }));
  const inEra = item => (!category.from || item.year >= category.from) && (!category.to || item.year <= category.to);
  const hard = difficulty === 'hard';
  const dialoguePool = hard ? pairedClues(dialogue.filter(inEra), 'Dialogue double feature') : dialogue;
  const scenePool = hard ? pairedClues(scenes, 'Scene double feature') : scenes;
  const music = [...albums(difficulty), ...songs];
  const songAndDialogue = dialogue.flatMap(item => {
    const [, , track] = fan.soundtracks.find(row => row[1] === item.title) ?? [];
    const line = item.prompt.match(/[“"]([^”"]+)[”"]/)?.[1];
    return track && line ? [{
      ...item, id: 'song-dialogue:' + item.id, kind: 'Song and dialogue',
      prompt: 'Which film features both of these clues?',
      clue: 'Song: “' + track + '”\nDialogue: “' + line + '”',
    }] : [];
  });
  const combos = castCombos(difficulty);
  const credits = fan.credits.map(([year, title, kind, answer, ...others]) => ({
    id: 'credit:' + kind + ':' + title, year, title, kind, answer, others,
    prompt: (kind === 'Producer' ? 'Who is among the credited producers of ' : 'Which banner produced ') + title + '?',
  }));
  const sharedBanners = credits.flatMap((first, index) =>
    first.kind !== 'Production house' || !inEra(first) ? [] : credits.slice(index + 1)
      .filter(second => second.kind === first.kind && second.answer === first.answer && inEra(second))
      .map(second => ({
        id: 'shared-banner:' + first.title + ':' + second.title, kind: 'Shared banner',
        prompt: 'Which production house backed both ' + first.title + ' and ' + second.title + '?',
        answer: first.answer, others: shuffled([...first.others, ...second.others]),
        trivia: first.answer + ' is credited on both films.',
      })));
  const collections = fan.boxOffice.map(([year, title, prompt, answer, a, b, c, trivia]) => ({
    id: 'collections:' + title, year, title, kind: 'Box office', answer, others: [a, b, c],
    prompt: 'According to Sacnilk’s estimates, ' + prompt[0].toLowerCase() + prompt.slice(1), trivia,
  }));
  let pool;
  switch (category.id) {
    case 'dialogues': pool = dialoguePool; break;
    case 'visual': pool = scenePool; break;
    case 'songs': pool = music; break;
    case 'combos': pool = combos; break;
    default:
      pool = [...dialoguePool, ...music, ...songAndDialogue, ...combos, ...credits, ...sharedBanners, ...collections,
        ...(hard ? chronology(catalogue.filter(inEra)) : [...facts, ...scenes])];
  }
  return pool.filter(item => item.year === undefined || inEra(item))
    .flatMap(item => {
      const options = choices(item.answer, item.others);
      if (!options) return [];
      return [{
        id: item.id, source: 'curated', kind: item.kind, prompt: item.prompt, clue: item.clue, film: item.title,
        options, correctIndex: options.indexOf(item.answer),
        trivia: item.trivia ?? (item.answer === item.title ? item.title + ' (' + item.year + ')' :
          item.answer + ' · ' + item.title + ' (' + item.year + ')'),
      }];
    });
}

function takeFresh(pool, count, previous, preferredKinds = []) {
  if (!count) return [];
  const unique = [...new Map(pool.map(question => [question.id, question])).values()];
  const groups = new Map();
  for (const question of shuffled(unique.filter(item => !previous.has(item.id)))) {
    const bucket = groups.get(question.kind) ?? [];
    bucket.push(question);
    groups.set(question.kind, bucket);
  }
  const buckets = [...groups].sort(([a], [b]) =>
    (preferredKinds.includes(a) ? preferredKinds.indexOf(a) : preferredKinds.length) -
    (preferredKinds.includes(b) ? preferredKinds.indexOf(b) : preferredKinds.length)).map(([, bucket]) => bucket);
  const selected = [];
  const later = [];
  const films = new Set();
  for (let i = 0; buckets.some(bucket => i < bucket.length); i++) {
    for (const bucket of buckets) {
      const question = bucket[i];
      if (!question) continue;
      const title = question.film ?? question.featured?.title;
      const film = title && comparable(title);
      if (film && films.has(film)) later.push(question);
      else {
        selected.push(question);
        if (film) films.add(film);
      }
    }
  }
  const order = new Map([...previous].map((id, index) => [id, index]));
  const seen = unique.filter(question => previous.has(question.id)).sort((a, b) => order.get(a.id) - order.get(b.id));
  return [...selected, ...later, ...seen].slice(0, count);
}

export async function prepareQuiz(settings, previousIds, tmdb) {
  const category = config.categories.find(item => item.id === settings.category);
  const { count, source, difficulty = 'medium' } = settings;
  const curated = curatedQuestions(category, difficulty);
  const previous = new Set(previousIds);
  const curatedOnly = ['dialogues', 'songs'].includes(category.id);
  if (source === 'curated' || curatedOnly) {
    return {
      questions: shuffled(takeFresh(curated, count, previous)),
      note: curatedOnly && source !== 'curated' ? category.label + ' uses the curated question bank.' :
        category.id === 'visual' ? 'Curated visual rounds use written scene clues.' : undefined,
    };
  }

  const liveTarget = source === 'tmdb' || category.id === 'visual' ? count : Math.ceil(count * 0.55);
  let live = [];
  if (tmdb.enabled) {
    const budget = new AbortController();
    try {
      live = await Promise.race([
        tmdb.generate(category, liveTarget, previous, difficulty, budget.signal),
        wait(12_000, [], { signal: budget.signal, ref: false }),
      ]);
    } catch {
      // Upstream failures are recoverable through the curated bank.
    } finally {
      budget.abort();
    }
  }
  const fanKinds = [...dialogueKinds, ...musicKinds];
  const priority = ['all', 'classics', 'tens', 'blockbusters'].includes(category.id) ? fanKinds : [];
  const selected = takeFresh(live.filter(question => !previous.has(question.id)), liveTarget, previous);
  const freshCurated = takeFresh(curated.filter(question => !previous.has(question.id)), count - selected.length, previous, priority);
  const repeats = takeFresh([...live, ...curated].filter(question => previous.has(question.id)),
    count - selected.length - freshCurated.length, previous);
  const liveCount = selected.length + repeats.filter(question => question.source === 'tmdb').length;
  const fallbackCount = count - liveCount;
  let note;
  if (liveCount < liveTarget) {
    note = !tmdb.enabled ? 'TMDB credentials are missing. Playing from the curated bank.' :
      liveCount ? 'TMDB supplied fewer fresh questions than needed. Curated questions fill the remaining slots.' :
        'TMDB is unavailable or has no playable questions here. Playing from the curated bank.';
  }
  if (category.id === 'visual' && fallbackCount) {
    note = [note, 'Curated visual questions use written scene clues.'].filter(Boolean).join(' ');
  }
  return { questions: shuffled([...selected, ...freshCurated, ...repeats]), note };
}
