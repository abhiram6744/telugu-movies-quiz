import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import config from '../shared/config.json' with { type: 'json' };
import { GameRooms, calculateScore, PHASE } from '../server/rooms.mjs';
import { createTmdbService } from '../server/tmdb.mjs';
import { prepareQuiz } from '../server/questions.mjs';

const settings = { category: 'all', source: 'curated', count: 5 };
const off = createTmdbService({ apiKey: '', bearer: '' });

async function until(predicate) {
  for (let attempt = 0; attempt < 180; attempt++) {
    if (predicate()) return;
    await wait(7);
  }
  assert.fail('Expected room state was not reached');
}

test('every curated category and difficulty supplies 30 distinct questions', async () => {
  for (const { id } of config.categories) {
    for (const { id: difficulty } of config.difficulties) {
      const { questions } = await prepareQuiz({ category: id, source: 'curated', count: 30, difficulty }, [], off);
      assert.equal(questions.length, 30, id + ' ' + difficulty);
      assert.equal(new Set(questions.map(item => item.id)).size, 30, id + ' ' + difficulty);
      assert.equal(new Set(questions.map(item => item.prompt + (item.clue ?? '') + item.options.toSorted().join('|'))).size, 30);
      for (const question of questions) {
        assert.equal(new Set(question.options).size, 4);
        assert.ok(question.options[question.correctIndex] && !question.options.some(option => option.includes('undefined')));
        assert.equal(question.source, 'curated');
        if (id === 'songs') assert.match(question.kind, /song|soundtrack/i);
        if (id === 'combos') assert.match(question.kind, /pairing|actress and director/i);
        if (id === 'dialogues' && difficulty === 'hard') assert.equal(question.kind, 'Dialogue double feature');
      }
    }
  }
});

test('the curated all-time pool rotates across multiple 30-question rematches', async () => {
  const history = new Set();
  const kinds = new Set();
  for (let round = 0; round < 3; round++) {
    const { questions } = await prepareQuiz({ category: 'all', source: 'mix', count: 30 }, [...history], off);
    assert.equal(questions.length, 30);
    for (const question of questions) {
      assert.ok(!history.has(question.id));
      history.add(question.id);
      kinds.add(question.kind);
    }
  }
  for (const kind of ['Lead pairing', 'Actress and director', 'Producer', 'Production house', 'Box office', 'Iconic dialogue', 'Soundtrack match', 'Song and dialogue']) {
    assert.ok(kinds.has(kind), kind);
  }
});

test('both live modes recover from unavailable TMDB and dialogue is category-aware', async () => {
  const broken = { enabled: true, async generate() { throw Error('offline'); } };
  for (const source of ['tmdb', 'mix']) {
    for (const tmdb of [off, broken]) {
      const { questions, note } = await prepareQuiz({ category: 'visual', source, count: 15 }, [], tmdb);
      assert.equal(questions.length, 15);
      assert.match(note, /written scene clues/);
      assert.ok(questions.every(item => item.source === 'curated' && item.clue));
    }
  }
  const result = await prepareQuiz({ category: 'dialogues', source: 'tmdb', count: 15 }, [], broken);
  assert.ok(result.questions.every(item => item.kind === 'Iconic dialogue'));
});

test('TMDB queries Telugu releases, coalesces fetches, masks clues and hides poster URLs before answering', async () => {
  const timestamp = Date.UTC(2026, 11, 12);
  let time = timestamp;
  const requests = [];
  const images = [];
  const catalogue = Array.from({ length: 45 }, (_, index) => ({
    id: index + 1, title: 'Telugu Film ' + (index + 1), original_language: 'te',
    release_date: (2010 + index % 10) + '-05-15',
    overview: 'Harsha Kumar leaves Telugu Film ' + (index + 1) + ' behind to find his lost brother and reunite their families.',
    poster_path: '/Poster' + index + '.jpg', backdrop_path: '/Image' + index + '.jpg',
  }));
  const tmdb = createTmdbService({
    bearer: 'server-only-token', now: () => time,
    obscureImage: async url => { images.push(url); return Buffer.from('test'); },
    fetcher: async (url, init) => {
      requests.push(url);
      assert.equal(init.headers.Authorization, 'Bearer server-only-token');
      if (url.pathname.endsWith('/discover/movie')) {
        assert.equal(url.searchParams.get('with_original_language'), 'te');
        assert.equal(url.searchParams.get('vote_count.gte'), '20');
        assert.equal(url.searchParams.get('primary_release_date.gte'), '2010-01-01');
        assert.equal(url.searchParams.get('primary_release_date.lte'), '2019-12-31');
        return Response.json({ results: catalogue, total_pages: 1 });
      }
      assert.equal(url.searchParams.get('append_to_response'), 'credits,images');
      const movie = catalogue[Number(url.pathname.split('/').at(-1)) - 1];
      return Response.json({
        ...movie, production_companies: [{ name: 'Banner ' + movie.id }], credits: {
          cast: [{ name: 'Actor ' + movie.id, character: 'Harsha Kumar', gender: 2 },
            { name: 'B' + movie.id, gender: 1 }, { name: 'C' + movie.id }, { name: 'D' + movie.id, character: 'Venu' }],
          crew: [{ job: 'Director', name: 'Director ' + movie.id },
            { job: 'Producer', name: 'Producer ' + movie.id }, { job: 'Editor', name: 'Editor ' + movie.id },
            { job: 'Production Design', name: 'PD ' + movie.id }, { job: 'Director of Photography', name: 'DP ' + movie.id }],
        },
        images: { backdrops: [{ file_path: movie.backdrop_path, iso_639_1: null }] },
      });
    },
  });
  const category = config.categories.find(item => item.id === 'tens');
  const [first, second] = await Promise.all([
    prepareQuiz({ category: 'tens', source: 'tmdb', count: 15 }, [], tmdb),
    tmdb.generate(category, 15),
  ]);
  assert.equal(requests.filter(url => url.pathname.endsWith('/discover/movie')).length, 1);
  assert.equal(new Set(requests.map(String)).size, requests.length);
  assert.equal(first.questions.length, 15);
  assert.equal(second.length, 15);
  assert.ok(first.questions.some(item => item.kind === 'Director match'));
  assert.ok(first.questions.some(item => item.kind === 'Cast match'));
  assert.ok(first.questions.some(item => item.kind === 'Poster reveal' && Buffer.isBuffer(item.visual)));
  assert.ok(first.questions.some(item => item.kind === 'Release year'));
  assert.ok(first.questions.some(item => item.kind === 'Plot clue'));
  for (const kind of ['Lead pairing', 'Actress and director', 'Producer', 'Production house']) {
    assert.ok(first.questions.some(item => item.kind === kind), kind);
  }
  assert.ok(first.questions.filter(item => item.clue).every(item => !/Harsha|Kumar|Telugu Film/i.test(item.clue)));
  assert.ok(images.every(url => new URL(url).hostname === 'image.tmdb.org'));
  assert.equal(new Set(images).size, images.length);
  const hard = await tmdb.generate(category, 15, new Set(), 'hard');
  assert.equal(hard.length, 15);
  assert.ok(hard.some(item => item.kind === 'Supporting cast'));
  assert.ok(hard.some(item => item.kind === 'Cinematography'));
  assert.ok(!hard.some(item => ['Editing', 'Production design'].includes(item.kind)));
  const longer = await tmdb.generate(category, 30, new Set(), 'hard');
  assert.equal(longer.length, 30);
  assert.ok(longer.filter(item => ['Editing', 'Production design'].includes(item.kind)).length <= 1);
  const combos = await tmdb.generate({ ...category, id: 'combos' }, 20);
  assert.equal(combos.length, 20);
  assert.ok(combos.every(item => ['Lead pairing', 'Actress and director'].includes(item.kind)));
  time += 6 * 60 * 60 * 1000 + 1;
  await tmdb.generate(category, 5);
  assert.equal(requests.filter(url => url.pathname.endsWith('/discover/movie')).length, 2);
});

test('TMDB API key stays server side and respects Retry-After', async () => {
  let calls = 0;
  let now = Date.UTC(2026, 11, 12);
  const service = createTmdbService({ apiKey: 'server-key', bearer: '', now: () => now, fetcher: async url => {
    calls++;
    assert.equal(url.searchParams.get('api_key'), 'server-key');
    return new Response('', { status: 429, headers: { 'retry-after': '5' } });
  } });
  await assert.rejects(service.generate({ id: 'all' }, 5));
  await assert.rejects(service.generate({ id: 'all' }, 5));
  assert.equal(calls, 1);
  now += 5001;
  await assert.rejects(service.generate({ id: 'all' }, 5));
  assert.equal(calls, 2);
});

test('two players progress together, duplicate answers lock, reconnect retains points, and rematch is fresh', async t => {
  const states = new Map();
  let prepares = 0;
  const rooms = new GameRooms({
    notify: (socket, state) => states.set(socket, state),
    prepare: async (chosen, previous) => {
      prepares++;
      return prepareQuiz(chosen, previous, off);
    },
    durations: { intro: 20, answer: 500, reveal: 45 },
  });
  t.after(() => rooms.close());
  const host = rooms.create('host', { name: 'Cinema Raja', avatar: 'star', settings });
  const code = host.session.code;
  assert.match(code, /^[A-Z2-9]{6}$/);
  const player = rooms.join('player', { code, name: 'Mass Hero', avatar: 'fire' });
  assert.ok(player.ok);
  assert.equal(states.get('host').players.length, 2);
  assert.equal(rooms.join('dup', { code, name: 'mass hero', avatar: 'fire' }).ok, false);
  assert.equal((await rooms.start('player')).ok, false);
  assert.ok((await rooms.start('host')).ok);
  await until(() => states.get('host').phase === PHASE.QUESTION_INTRO);
  assert.equal(states.get('host').question.options, undefined);
  await until(() => states.get('host').phase === PHASE.ANSWERING);
  const initial = states.get('host');
  assert.equal(initial.deadline, states.get('player').deadline);
  assert.equal(initial.deadline - initial.startedAt, 500);
  assert.equal(initial.question.correctIndex, undefined);
  assert.equal(initial.question.featured, undefined);
  assert.equal(initial.question.revealImage, undefined);
  const room = rooms.rooms.get(code);
  const previous = room.questions.map(item => item.id);
  const correct = room.questions[0].correctIndex;
  assert.ok(rooms.answer('player', { questionId: initial.question.id, option: correct }).ok);
  assert.equal(states.get('host').me.choice, undefined);
  assert.deepEqual(rooms.answer('player', { questionId: initial.question.id, option: (correct + 1) % 4 }), { ok: true, choice: correct });
  rooms.disconnect('player');
  assert.equal(states.get('host').players.length, 1);
  assert.ok(rooms.join('player2', player.session).ok);
  assert.equal(states.get('player2').me.choice, correct);
  assert.equal(rooms.answer('host', { questionId: 'stale', option: correct }).ok, false);
  assert.ok(rooms.answer('host', { questionId: initial.question.id, option: (correct + 1) % 4 }).ok);
  assert.equal(states.get('host').phase, PHASE.LEADERBOARD);
  assert.equal(states.get('host').question.correctIndex, correct);
  assert.ok(states.get('player2').me.score >= 500);
  for (let round = 2; round <= 5; round++) {
    await until(() => states.get('host').phase === PHASE.ANSWERING && states.get('host').round === round);
    const questionId = states.get('host').question.id;
    const correct = room.questions[round - 1].correctIndex;
    rooms.answer('host', { questionId, option: correct });
    rooms.answer('player2', { questionId, option: correct });
  }
  await until(() => states.get('host').phase === PHASE.FINAL_PODIUM);
  assert.equal(states.get('player2').me.correct, 5);
  assert.equal(states.get('player2').me.bestStreak, 5);
  assert.equal(states.get('host').me.correct, 4);
  assert.ok((await rooms.start('host', true)).ok);
  await until(() => states.get('host').phase === PHASE.LOBBY);
  assert.equal(states.get('host').me.score, 0);
  assert.ok(room.questions.every(item => !previous.includes(item.id)));
  await rooms.start('host');
  assert.equal(prepares, 2);
  assert.equal(states.get('host').phase, PHASE.QUESTION_INTRO);
});

test('timer advances with unanswered players and applies base score plus capped streak bonus', async t => {
  let state;
  const rooms = new GameRooms({
    notify: (_id, update) => { state = update; },
    prepare: (chosen, previous) => prepareQuiz(chosen, previous, off),
    durations: { intro: 10, answer: 40, reveal: 90 },
  });
  t.after(() => rooms.close());
  rooms.create('host', { name: 'Cinema Raja', avatar: 'star', settings });
  await rooms.start('host');
  await until(() => state.phase === PHASE.LEADERBOARD);
  assert.equal(state.me.score, 0);
  assert.equal(state.me.choice, undefined);
  assert.ok(Number.isInteger(state.question.correctIndex));
  assert.equal(calculateScore(0, 1), 1000);
  assert.equal(calculateScore(7_500, 1), 750);
  assert.equal(calculateScore(15_000, 1), 500);
  assert.equal(calculateScore(0, 5), 1300);
});

test('hosts can configure a deadline or reveal an untimed round, and untimed scoring ignores speed', async t => {
  const states = new Map();
  const rooms = new GameRooms({
    prepare: (chosen, previous) => prepareQuiz(chosen, previous, off),
    durations: { intro: 10, answer: 30, reveal: 250 },
    notify: (socketId, state) => states.set(socketId, state),
  });
  t.after(() => rooms.close());
  const create = (socketId, timerSeconds) => rooms.create(socketId, {
    name: 'Host', avatar: 'star', settings: { ...settings, difficulty: 'hard', timerSeconds },
  });
  assert.equal(create('invalid', -10).ok, false);
  assert.ok(create('timed', 30).ok);
  rooms.start('timed');
  await until(() => states.get('timed').phase === PHASE.ANSWERING);
  const timed = states.get('timed');
  assert.equal(timed.deadline - timed.startedAt, 30_000);
  assert.equal(rooms.revealUntimed('timed', timed.question.id).ok, false);

  const untimed = create('untimed', 0);
  rooms.join('guest', { code: untimed.session.code, name: 'Guest', avatar: 'fire' });
  rooms.start('untimed');
  await until(() => states.get('untimed').phase === PHASE.ANSWERING);
  const { deadline, question } = states.get('untimed');
  assert.equal(deadline, undefined);
  const { correctIndex } = rooms.rooms.get(untimed.session.code).questions[0];
  await wait(40);
  assert.equal(rooms.revealUntimed('guest', question.id).ok, false);
  assert.equal(states.get('untimed').phase, PHASE.ANSWERING);
  rooms.answer('untimed', { questionId: question.id, option: correctIndex });
  assert.equal(rooms.revealUntimed('untimed', question.id).ok, true);
  assert.equal(states.get('untimed').me.points, 1000);
  assert.equal(states.get('guest').me.points, 0);
});
