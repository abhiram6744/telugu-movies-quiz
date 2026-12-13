import config from '../shared/config.json' with { type: 'json' };
import bank from './data/curated.json' with { type: 'json' };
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

const catalogue = [...new Map(bank.facts.concat(bank.scenes).map(([year, title]) => [title, { year, title }])).values()];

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
  const dialogue = bank.dialogues.map(([year, title, prompt, ...others], index) => ({
    id: 'curated:dialogue:' + index, year, title, prompt, answer: title, others, kind: 'Iconic dialogue',
  }));
  const songs = bank.songs.map(([year, title, prompt, ...others], index) => ({
    id: 'curated:song:' + index, year, title, prompt, answer: title, others, kind: 'Songs & music',
  }));
  const scenes = bank.scenes.map(([year, title, clue], index) => ({
    id: 'curated:scene:' + index, year, title, clue, prompt: 'Which movie matches this scene?', answer: title,
    others: shuffled(catalogue).filter(movie => movie.title !== title && Math.abs(movie.year - year) <= (difficulty === 'easy' ? 10 : 7))
      .sort((a, b) => difficulty === 'hard' ? Math.abs(a.year - year) - Math.abs(b.year - year) : 0).map(movie => movie.title),
    kind: 'Scene clue',
  }));
  const inEra = item => (!category.from || item.year >= category.from) && (!category.to || item.year <= category.to);
  let pool = category.id === 'dialogues' ? dialogue : category.id === 'visual' ? scenes :
    [...facts, ...dialogue, ...songs, ...(difficulty === 'easy' ? [] : scenes)].filter(inEra);
  if (difficulty === 'hard') {
    if (category.id === 'dialogues' || category.id === 'visual') {
      pool = pairedClues(pool, category.id === 'dialogues' ? 'Dialogue double feature' : 'Scene double feature');
    } else {
      pool = [...chronology(catalogue.filter(inEra)), ...pairedClues([...dialogue, ...songs].filter(inEra), 'Double feature')];
    }
  }
  return pool
    .flatMap(item => {
      const options = choices(item.answer, item.others);
      if (!options) return [];
      return [{
        id: item.id, source: 'curated', kind: item.kind, prompt: item.prompt, clue: item.clue,
        options, correctIndex: options.indexOf(item.answer),
        trivia: item.trivia ?? (item.answer === item.title ? item.title + ' (' + item.year + ')' :
          item.answer + ' · ' + item.title + ' (' + item.year + ')'),
      }];
    });
}

function takeFresh(pool, count, previous) {
  const unique = [...new Map(pool.map(question => [question.id, question])).values()];
  return [
    ...shuffled(unique.filter(question => !previous.has(question.id))),
    ...shuffled(unique.filter(question => previous.has(question.id))),
  ].slice(0, count);
}

export async function prepareQuiz(settings, previousIds, tmdb) {
  const category = config.categories.find(item => item.id === settings.category);
  const { count, source, difficulty = 'medium' } = settings;
  const curated = curatedQuestions(category, difficulty);
  const previous = new Set(previousIds);
  if (source === 'curated' || category.id === 'dialogues') {
    return {
      questions: takeFresh(curated, count, previous),
      note: category.id === 'dialogues' && source !== 'curated' ? 'Iconic dialogues are drawn from the curated bank.' :
        category.id === 'visual' ? 'Curated visual rounds use written scene clues.' : undefined,
    };
  }

  const liveTarget = source === 'tmdb' || category.id === 'visual' ? count : Math.ceil(count * 0.7);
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
  const selected = takeFresh(live, liveTarget, previous);
  const fallbackCount = count - selected.length;
  let note;
  if (selected.length < liveTarget) {
    note = !tmdb.enabled ? 'TMDB credentials are missing. Playing from the curated bank.' :
      selected.length ? 'TMDB supplied fewer questions than needed. Curated questions fill the remaining slots.' :
        'TMDB is unavailable or has no playable questions here. Playing from the curated bank.';
  }
  if (category.id === 'visual' && fallbackCount) {
    note = [note, 'Curated visual questions use written scene clues.'].filter(Boolean).join(' ');
  }
  return { questions: shuffled([...selected, ...takeFresh(curated, fallbackCount, previous)]), note };
}
