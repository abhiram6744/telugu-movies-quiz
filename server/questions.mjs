import config from '../shared/config.json' with { type: 'json' };
import bank from './data/curated.json' with { type: 'json' };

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

function curatedQuestions(category) {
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
    others: shuffled(catalogue).filter(movie => Math.abs(movie.year - year) <= 7).map(movie => movie.title),
    kind: 'Scene clue',
  }));
  const pool = category.id === 'dialogues' ? dialogue : category.id === 'visual' ? scenes :
    [...facts, ...dialogue, ...songs, ...scenes];
  return pool.filter(item => (!category.from || item.year >= category.from) && (!category.to || item.year <= category.to))
    .flatMap(item => {
      const options = choices(item.answer, item.others);
      if (!options) return [];
      return [{
        id: item.id, source: 'curated', kind: item.kind, prompt: item.prompt, clue: item.clue,
        options, correctIndex: options.indexOf(item.answer),
        trivia: item.answer === item.title ? item.title + ' (' + item.year + ')' :
          item.answer + ' · ' + item.title + ' (' + item.year + ')',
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
  const curated = curatedQuestions(category);
  const previous = new Set(previousIds);
  const { count, source } = settings;
  if (source === 'curated' || category.id === 'dialogues') {
    return {
      questions: takeFresh(curated, count, previous),
      note: category.id === 'dialogues' && source !== 'curated' ? 'Iconic dialogues are drawn from the curated bank.' :
        category.id === 'visual' ? 'Curated visual rounds use written scene clues.' : undefined,
    };
  }

  let live = [];
  try {
    live = await tmdb.generate(category, count, previous);
  } catch {
    // Network and upstream credential failures are recoverable through the curated bank.
  }
  const liveTarget = source === 'tmdb' || category.id === 'visual' ? count : Math.ceil(count * 0.7);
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
