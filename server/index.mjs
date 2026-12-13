import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import express from 'express';
import { Server } from 'socket.io';
import { GameRooms } from './rooms.mjs';
import { prepareQuiz } from './questions.mjs';
import { createTmdbService } from './tmdb.mjs';

export function createQuizServer({ tmdb = createTmdbService(), durations } = {}) {
  const app = express();
  app.disable('x-powered-by');
  const http = createServer(app);
  const io = new Server(http, { maxHttpBufferSize: 16_384, serveClient: false });
  const rooms = new GameRooms({
    durations,
    prepare: (settings, previous) => prepareQuiz(settings, previous, tmdb),
    notify: (socketId, state) => io.sockets.sockets.get(socketId)?.emit('room:state', state),
    notifyAnswers: (socketId, update) => io.sockets.sockets.get(socketId)?.emit('room:answers', update),
    supersede: socketId => io.sockets.sockets.get(socketId)?.emit('room:superseded'),
  });
  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.get('/api/clues/:code/:id', (req, res) => {
    const artwork = rooms.clue(req.params.code, req.params.id);
    if (!artwork) return res.set('Cache-Control', 'no-store').sendStatus(404);
    res.set('Cache-Control', 'public, max-age=3600, immutable').type('webp').send(artwork);
  });
  const dist = fileURLToPath(new URL('../dist/', import.meta.url));
  if (existsSync(join(dist, 'index.html'))) {
    app.use(express.static(dist));
    app.get('/', (_req, res) => res.sendFile(join(dist, 'index.html')));
  }

  io.on('connection', socket => {
    let windowStart = Date.now();
    let actions = 0;
    function handle(event, action) {
      socket.on(event, async (payload, ack) => {
        if (typeof ack !== 'function') return;
        const now = Date.now();
        if (now - windowStart > 10_000) {
          windowStart = now;
          actions = 0;
        }
        if (++actions > 45) return ack({ ok: false, error: 'Too many requests. Try again in a few seconds.' });
        try {
          ack(await action(payload));
        } catch {
          ack({ ok: false, error: 'Something went wrong. Try again.' });
        }
      });
    }
    handle('room:create', payload => rooms.create(socket.id, payload));
    handle('room:join', payload => rooms.join(socket.id, payload));
    handle('room:leave', () => rooms.disconnect(socket.id, true));
    handle('room:sync', () => rooms.sync(socket.id));
    handle('quiz:start', () => rooms.start(socket.id));
    handle('quiz:replay', () => rooms.start(socket.id, true));
    handle('quiz:answer', payload => rooms.answer(socket.id, payload));
    handle('quiz:reveal', payload => rooms.revealUntimed(socket.id, payload?.questionId));
    handle('clock:sync', () => ({ ok: true, serverTime: Date.now() }));
    socket.on('disconnect', () => rooms.disconnect(socket.id));
  });

  const housekeeper = setInterval(() => rooms.prune(), 60_000);
  housekeeper.unref();
  http.once('close', () => {
    clearInterval(housekeeper);
    rooms.close();
  });
  return { http, io, rooms };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.PORT || 3001);
  const host = process.env.HOST || '0.0.0.0';
  createQuizServer().http.listen(port, host, () => console.log('Quiz server listening on port ' + port));
}
