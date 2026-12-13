import { randomInt, randomUUID } from 'node:crypto';
import config from '../shared/config.json' with { type: 'json' };

export const PHASE = Object.freeze({
  LOBBY: 'LOBBY', QUESTION_INTRO: 'QUESTION_INTRO', ANSWERING: 'ANSWERING',
  LEADERBOARD: 'LEADERBOARD', FINAL_PODIUM: 'FINAL_PODIUM',
});

export const timings = { intro: 2300, answer: 15000, reveal: 7500 };
const codeCharacters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const emptyTTL = 20 * 60_000;
const fail = error => ({ ok: false, error });
const nameKey = name => name.normalize('NFKC').toLocaleLowerCase('en');
const parsedName = name => typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : '';
const validName = name => name.length >= 2 && name.length <= 24 && !/[\p{Cc}\p{Cf}]/u.test(name);
const validAvatar = avatar => config.avatars.some(item => item.id === avatar);
const nicknameSort = new Intl.Collator('en', { sensitivity: 'base' });

export function calculateScore(elapsed, streak, duration = timings.answer) {
  const remaining = duration === 0 ? 1 : Math.min(1, Math.max(0, 1 - elapsed / duration));
  const multiplier = 1 + Math.min(Math.max(0, streak - 1), 3) * 0.1;
  return Math.round((500 + 500 * remaining) * multiplier);
}

function newPlayer(name, avatar, socketId) {
  return { id: randomUUID(), token: randomUUID(), name, avatar, socketId, score: 0,
    correct: 0, streak: 0, bestStreak: 0, totalCorrectTime: 0 };
}

function ranked(room, previousRanks = room.previousRanks) {
  return [...room.players.values()].sort((a, b) => b.score - a.score || b.correct - a.correct ||
    a.totalCorrectTime - b.totalCorrectTime || nicknameSort.compare(a.name, b.name) || a.id.localeCompare(b.id))
    .map((player, index) => ({
      id: player.id, name: player.name, avatar: player.avatar, score: player.score, rank: index + 1,
      correct: player.correct, streak: player.streak, bestStreak: player.bestStreak,
      change: previousRanks.has(player.id) ? previousRanks.get(player.id) - (index + 1) : 0,
    }));
}

export class GameRooms {
  constructor({ prepare, notify = () => {}, notifyAnswers = () => {}, supersede = () => {}, now = Date.now, durations = timings }) {
    this.rooms = new Map();
    this.memberships = new Map();
    this.prepare = prepare;
    this.notify = notify;
    this.notifyAnswers = notifyAnswers;
    this.supersede = supersede;
    this.now = now;
    this.durations = durations;
  }

  create(socketId, payload) {
    if (this.memberships.has(socketId)) return fail('Leave your current room first.');
    this.prune();
    if (this.rooms.size >= 100) return fail('The server is at room capacity. Try again shortly.');
    const name = parsedName(payload?.name);
    const settings = payload?.settings;
    const difficulty = settings?.difficulty ?? 'medium';
    const timerSeconds = settings?.timerSeconds ?? timings.answer / 1000;
    if (!validName(name) || !validAvatar(payload?.avatar)) return fail('Enter a 2–24 character name and choose an avatar.');
    if (!config.categories.some(item => item.id === settings?.category) ||
      !config.sources.some(item => item.id === settings?.source) || !config.counts.includes(settings?.count)) {
      return fail('Choose a category, question source, and question count.');
    }
    if (!config.difficulties.some(item => item.id === difficulty) || !config.timerSeconds.includes(timerSeconds)) {
      return fail('Choose a supported difficulty and answer timer.');
    }
    let code;
    do {
      code = Array.from({ length: 6 }, () => codeCharacters[randomInt(codeCharacters.length)]).join('');
    } while (this.rooms.has(code));
    const host = newPlayer(name, payload.avatar, socketId);
    const room = {
      code, hostId: host.id,
      settings: { category: settings.category, source: settings.source, count: settings.count, difficulty, timerSeconds },
      answerMs: settings.timerSeconds == null ? this.durations.answer : timerSeconds * 1000,
      players: new Map([[host.id, host]]), phase: PHASE.LOBBY, loading: false, timer: undefined,
      questions: [], previousIds: [], answers: new Map(), previousRanks: new Map(), scoreboard: [],
      index: -1, emptySince: null,
    };
    this.rooms.set(code, room);
    return this.bind(room, host, socketId);
  }

  join(socketId, payload) {
    const code = typeof payload?.code === 'string' ? payload.code.trim().toUpperCase() : '';
    const room = this.rooms.get(code);
    if (!room || (room.emptySince !== null && this.now() - room.emptySince >= emptyTTL)) return fail('Room not found. Check the six-character code.');
    const current = this.memberships.get(socketId);
    if (current) {
      if (current.room === room && current.player.token === payload?.token) {
        this.sync(socketId);
        return this.session(room, current.player);
      }
      return fail('Leave your current room first.');
    }
    const existing = typeof payload?.token === 'string' && [...room.players.values()].find(item => item.token === payload.token);
    if (existing) return this.bind(room, existing, socketId);
    if (payload?.token) return fail('This room session has expired. Join again from the home screen.');
    const name = parsedName(payload?.name);
    if (!validName(name) || !validAvatar(payload?.avatar)) return fail('Enter a 2–24 character name and choose an avatar.');
    if ([...room.players.values()].some(player => nameKey(player.name) === nameKey(name))) {
      return fail('That name is reserved. Reopen the room on your original browser to reconnect.');
    }
    if (room.phase !== PHASE.LOBBY || room.loading) return fail('This quiz has started. Rejoin with your saved session or wait for the next lobby.');
    if (room.players.size >= 40) return fail('This room is full.');
    const player = newPlayer(name, payload.avatar, socketId);
    room.players.set(player.id, player);
    return this.bind(room, player, socketId);
  }

  session(room, player) {
    return { ok: true, session: { code: room.code, token: player.token, name: player.name, avatar: player.avatar } };
  }

  bind(room, player, socketId) {
    if (player.socketId && player.socketId !== socketId) {
      this.memberships.delete(player.socketId);
      this.supersede(player.socketId);
    }
    player.socketId = socketId;
    room.emptySince = null;
    this.memberships.set(socketId, { room, player });
    this.publish(room);
    return this.session(room, player);
  }

  disconnect(socketId, explicit = false) {
    const member = this.memberships.get(socketId);
    if (!member) return { ok: true };
    this.memberships.delete(socketId);
    const { room, player } = member;
    if (player.socketId !== socketId) return { ok: true };
    player.socketId = null;
    if (explicit && room.phase === PHASE.LOBBY && !room.loading && player.id !== room.hostId) room.players.delete(player.id);
    if (![...room.players.values()].some(item => item.socketId)) room.emptySince = this.now();
    if (!this.finishIfAnswered(room)) this.publish(room);
    return { ok: true };
  }

  start(socketId, replay = false) {
    const member = this.memberships.get(socketId);
    if (!member || member.player.id !== member.room.hostId) return fail('Only the host can start the quiz.');
    const { room } = member;
    if (room.loading && room.phase === (replay ? PHASE.FINAL_PODIUM : PHASE.LOBBY)) return { ok: true };
    if (room.loading || room.phase !== (replay ? PHASE.FINAL_PODIUM : PHASE.LOBBY)) {
      return fail('The room is already preparing a quiz or playing.');
    }
    if (!replay && room.index === -1 && room.questions.length === room.settings.count) {
      this.next(room);
      return { ok: true };
    }
    room.loading = true;
    room.error = undefined;
    this.publish(room);
    void this.prepareMatch(room, replay);
    return { ok: true };
  }

  async prepareMatch(room, replay) {
    try {
      const { questions, note } = await this.prepare(room.settings, room.previousIds);
      if (questions.length !== room.settings.count) throw new Error('Insufficient distinct questions');
      if (this.rooms.get(room.code) !== room) return;
      room.questions = questions;
      const played = new Set(questions.map(question => question.id));
      room.previousIds = [...room.previousIds.filter(id => !played.has(id)), ...played].slice(-600);
      room.note = note;
      room.gameId = randomUUID();
      room.loading = false;
      for (const [id, player] of room.players) {
        if (!player.socketId && replay && id !== room.hostId) {
          room.players.delete(id);
          continue;
        }
        Object.assign(player, { score: 0, correct: 0, streak: 0, bestStreak: 0, totalCorrectTime: 0 });
      }
      room.previousRanks = new Map();
      room.scoreboard = [];
      room.answers = new Map();
      room.index = -1;
      if (replay) {
        room.phase = PHASE.LOBBY;
        room.deadline = undefined;
        this.publish(room);
      } else {
        this.next(room);
      }
    } catch {
      room.loading = false;
      room.error = 'The quiz could not be prepared. Try starting again.';
      this.publish(room);
    }
  }

  next(room) {
    if (room.index + 1 >= room.questions.length) {
      room.phase = PHASE.FINAL_PODIUM;
      room.deadline = undefined;
      this.publish(room);
      return;
    }
    room.index++;
    room.answers = new Map();
    room.phase = PHASE.QUESTION_INTRO;
    this.schedule(room, this.durations.intro, () => {
      room.phase = PHASE.ANSWERING;
      room.startedAt = this.now();
      if (room.answerMs) {
        this.schedule(room, room.answerMs, () => this.reveal(room), room.startedAt);
      } else {
        room.deadline = undefined;
        this.publish(room);
      }
    });
  }

  schedule(room, duration, callback, startsAt = this.now()) {
    clearTimeout(room.timer);
    room.deadline = startsAt + duration;
    room.timer = setTimeout(callback, Math.max(0, room.deadline - this.now()));
    room.timer.unref?.();
    this.publish(room);
  }

  questionKey(room) {
    return room.gameId + ':' + room.index;
  }

  answer(socketId, payload) {
    const member = this.memberships.get(socketId);
    const room = member?.room;
    if (!room || room.phase !== PHASE.ANSWERING || payload?.questionId !== this.questionKey(room)) return fail('This question is closed.');
    const now = this.now();
    if (room.deadline !== undefined && now >= room.deadline) {
      this.reveal(room);
      return fail('Time is up.');
    }
    const locked = room.answers.get(member.player.id);
    if (locked) return { ok: true, choice: locked.option };
    const option = payload?.option;
    if (!Number.isInteger(option) || option < 0 || option > 3) return fail('Choose one of the four answers.');
    room.answers.set(member.player.id, { option, elapsed: now - room.startedAt });
    if (!this.finishIfAnswered(room)) {
      const update = { questionId: this.questionKey(room), answeredCount: this.answeredCount(room) };
      for (const player of room.players.values()) {
        if (player.socketId) this.notifyAnswers(player.socketId, update);
      }
    }
    return { ok: true, choice: option };
  }

  revealUntimed(socketId, questionId) {
    const member = this.memberships.get(socketId);
    const room = member?.room;
    if (!room || member.player.id !== room.hostId) return fail('Only the host can reveal an untimed round.');
    if (room.answerMs || room.phase !== PHASE.ANSWERING || questionId !== this.questionKey(room)) {
      return fail('This question is closed or has a timer.');
    }
    this.reveal(room);
    return { ok: true };
  }

  finishIfAnswered(room) {
    if (room.phase !== PHASE.ANSWERING) return false;
    const connected = [...room.players.values()].filter(player => player.socketId);
    if (!connected.length || !connected.every(player => room.answers.has(player.id))) return false;
    this.reveal(room);
    return true;
  }

  reveal(room) {
    if (room.phase !== PHASE.ANSWERING) return;
    const { correctIndex } = room.questions[room.index];
    for (const player of room.players.values()) {
      const answer = room.answers.get(player.id);
      if (answer?.option !== correctIndex) {
        player.streak = 0;
        continue;
      }
      player.streak++;
      player.correct++;
      player.bestStreak = Math.max(player.bestStreak, player.streak);
      if (room.answerMs) player.totalCorrectTime += answer.elapsed;
      answer.points = calculateScore(answer.elapsed, player.streak, room.answerMs);
      player.score += answer.points;
    }
    room.scoreboard = ranked(room);
    room.previousRanks = new Map(room.scoreboard.map(row => [row.id, row.rank]));
    room.phase = PHASE.LEADERBOARD;
    this.schedule(room, this.durations.reveal, () => this.next(room));
  }

  publish(room) {
    for (const player of room.players.values()) {
      if (player.socketId) this.notify(player.socketId, this.snapshot(room, player));
    }
  }

  sync(socketId) {
    const member = this.memberships.get(socketId);
    if (!member) return fail('Rejoin the room to continue.');
    this.notify(socketId, this.snapshot(member.room, member.player));
    return { ok: true };
  }

  clue(code, id) {
    const room = this.rooms.get(code);
    if (!room || id !== this.questionKey(room) ||
      ![PHASE.QUESTION_INTRO, PHASE.ANSWERING, PHASE.LEADERBOARD].includes(room.phase)) return;
    return room.questions[room.index]?.visual;
  }

  answeredCount(room) {
    return [...room.players.values()].filter(item => item.socketId && room.answers.has(item.id)).length;
  }

  snapshot(room, player) {
    const question = room.questions[room.index];
    const isReveal = room.phase === PHASE.LEADERBOARD;
    const isFinal = room.phase === PHASE.FINAL_PODIUM;
    const isAnswering = room.phase === PHASE.ANSWERING;
    const isIntro = room.phase === PHASE.QUESTION_INTRO;
    const scoreboard = isReveal || isFinal ? room.scoreboard : [];
    const answer = room.answers.get(player.id);
    const id = this.questionKey(room);
    const visual = question?.visual ? '/api/clues/' + room.code + '/' + encodeURIComponent(id) : undefined;
    return {
      code: room.code, phase: room.phase, settings: room.settings, loading: room.loading,
      note: room.note, error: room.error, deadline: room.deadline, serverTime: this.now(),
      startedAt: isAnswering ? room.startedAt : undefined,
      round: room.index + 1, total: room.settings.count,
      me: { id: player.id, name: player.name, host: player.id === room.hostId, score: player.score, streak: player.streak,
        correct: player.correct, bestStreak: player.bestStreak, rank: scoreboard.find(row => row.id === player.id)?.rank,
        choice: isReveal || isAnswering ? answer?.option : undefined, points: isReveal ? answer?.points ?? 0 : undefined },
      players: [...room.players.values()].filter(item => item.socketId)
        .map(item => ({ id: item.id, name: item.name, avatar: item.avatar, host: item.id === room.hostId })),
      answeredCount: this.answeredCount(room),
      question: isIntro ? { id, kind: question.kind, visual } : isAnswering || isReveal ? {
        id, kind: question.kind, prompt: question.prompt, options: question.options,
        clue: question.clue, visual,
        ...(isReveal ? { correctIndex: question.correctIndex, trivia: question.trivia,
          revealImage: question.revealImage, revealPoster: question.revealPoster, featured: question.featured } : {}),
      } : undefined,
      leaderboard: scoreboard.slice(0, 5),
      featured: isFinal ? [...new Map(room.questions.filter(item => item.featured)
        .map(item => [item.featured.id, item.featured])).values()] : [],
    };
  }

  prune() {
    for (const [code, room] of this.rooms) {
      if (room.emptySince !== null && this.now() - room.emptySince >= emptyTTL) {
        clearTimeout(room.timer);
        this.rooms.delete(code);
      }
    }
  }

  close() {
    for (const room of this.rooms.values()) clearTimeout(room.timer);
    this.rooms.clear();
    this.memberships.clear();
  }
}
