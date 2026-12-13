import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { io } from 'socket.io-client';
import { createQuizServer } from '../server/index.mjs';
import sharp from 'sharp';

function expectState(socket, predicate) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off('room:state', listener);
      reject(new Error('Server state was not delivered'));
    }, 3000);
    function listener(state) {
      if (!predicate(state)) return;
      clearTimeout(timeout);
      socket.off('room:state', listener);
      resolve(state);
    }
    socket.on('room:state', listener);
  });
}

test('Socket.IO clients share room state and can rejoin after transport loss', async t => {
  const visual = await sharp({ create: { width: 12, height: 8, channels: 3, background: '#ffc24b' } }).webp().toBuffer();
  const prep = Promise.withResolvers();
  const { http, io: server } = createQuizServer({
    tmdb: { enabled: true, generate: () => prep.promise },
    durations: { intro: 30, answer: 2000, reveal: 100 },
  });
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  const address = 'http://127.0.0.1:' + http.address().port;
  const connect = () => io(address, { autoConnect: false, forceNew: true });
  const host = connect();
  const guest = connect();
  const returning = connect();
  t.after(async () => {
    host.disconnect();
    guest.disconnect();
    returning.disconnect();
    await server.close();
  });
  await Promise.all([host, guest].map(async socket => {
    const ready = once(socket, 'connect');
    socket.connect();
    await ready;
  }));
  assert.deepEqual(await (await fetch(address + '/api/health')).json(), { ok: true });
  const created = await host.timeout(2000).emitWithAck('room:create', {
    name: 'Host', avatar: 'star', settings: { count: 5, source: 'tmdb', category: 'visual' },
  });
  const roster = expectState(host, state => state.players.length === 2);
  const joined = await guest.timeout(2000).emitWithAck('room:join', {
    code: created.session.code, name: 'Guest', avatar: 'fire',
  });
  assert.ok(joined.ok);
  await roster;
  assert.equal((await guest.timeout(2000).emitWithAck('quiz:start', {})).ok, false);
  const hostQuestion = expectState(host, state => state.phase === 'ANSWERING');
  const guestQuestion = expectState(guest, state => state.phase === 'ANSWERING');
  const loading = expectState(host, state => state.loading);
  assert.ok((await host.timeout(2000).emitWithAck('quiz:start', {})).ok);
  await loading;
  prep.resolve(Array.from({ length: 5 }, (_, index) => ({
    id: 'test:' + index, kind: 'Poster reveal', prompt: 'Which movie is this?', options: ['RRR', 'Eega', 'Jersey', 'Athadu'],
    correctIndex: 0, visual, revealImage: 'https://image.tmdb.org/t/p/w780/reveal.jpg',
  })));
  const [a, b] = await Promise.all([hostQuestion, guestQuestion]);
  assert.equal(a.question.id, b.question.id);
  assert.equal(a.deadline, b.deadline);
  assert.equal(a.question.correctIndex, undefined);
  assert.equal(a.question.revealImage, undefined);
  assert.match(a.question.visual, /^\/api\/clues\//);
  const artwork = await fetch(address + a.question.visual);
  assert.equal(artwork.headers.get('content-type'), 'image/webp');
  assert.deepEqual(Buffer.from(await artwork.arrayBuffer()), visual);
  const synced = expectState(host, state => state.phase === 'ANSWERING');
  assert.ok((await host.timeout(2000).emitWithAck('room:sync', {})).ok);
  assert.equal((await synced).question.id, a.question.id);
  const answer = { questionId: a.question.id, option: 0 };
  const answerCount = once(host, 'room:answers');
  assert.deepEqual(await guest.timeout(2000).emitWithAck('quiz:answer', answer), { ok: true, choice: 0 });
  assert.deepEqual(await answerCount, [{ questionId: a.question.id, answeredCount: 1 }]);
  const disconnected = expectState(host, state => state.players.length === 1);
  guest.disconnect();
  await disconnected;
  const ready = once(returning, 'connect');
  returning.connect();
  await ready;
  const restored = expectState(returning, state => state.me.choice === 0);
  assert.ok((await returning.timeout(2000).emitWithAck('room:join', joined.session)).ok);
  await restored;
  assert.deepEqual(await returning.timeout(2000).emitWithAck('quiz:answer', { ...answer, option: 1 }), { ok: true, choice: 0 });
  const reveal = expectState(host, state => state.phase === 'LEADERBOARD');
  assert.ok((await host.timeout(2000).emitWithAck('quiz:answer', answer)).ok);
  assert.ok(Number.isInteger((await reveal).question.correctIndex));
});
