import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import type { Ack, GameState, Session } from './types';

const socket = io({ autoConnect: false });
const activeKey = 'tollywood-active-room';
const sessionKey = (code: string) => 'tollywood-session-' + code;

export const tidyCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
export const codeFromUrl = () => tidyCode(new URLSearchParams(location.search).get('room') ?? '');

function readStorage(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

export function saveStorage(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch { /* Room membership still works for the open tab. */ }
}

function recall(code: string): Session | null {
  try { return JSON.parse(readStorage(sessionKey(code)) ?? 'null'); } catch { return null; }
}

export function inviteUrl(code: string) {
  const url = new URL('/', location.origin);
  url.searchParams.set('room', code);
  return url.toString();
}

function request(event: string, payload: object = {}, timeout = 6000): Promise<Ack> {
  if (!socket.connected) return Promise.resolve({ ok: false, error: 'Connecting to the quiz server. Try again in a moment.' });
  return new Promise(resolve => {
    socket.timeout(timeout).emit(event, payload, (error: Error | null, answer: Ack) => {
      resolve(error ? { ok: false, timedOut: true, error: 'The server did not respond. Try again when connected.' } : answer);
    });
  });
}

export function useRoom() {
  const [room, setRoom] = useState<GameState | null>(null);
  const [online, setOnline] = useState(socket.connected);
  const [error, setError] = useState('');
  const [clockOffset, setClockOffset] = useState(0);
  const [resuming, setResuming] = useState(false);
  const current = useRef<Session | null>(null);
  const lastLatency = useRef(Infinity);
  const latestRoom = useRef<GameState | null>(null);

  function applyRoom(next: GameState | null) {
    latestRoom.current = next;
    setRoom(next);
  }

  useEffect(() => {
    current.current = recall(codeFromUrl() || readStorage(activeKey) || '');
    let retry: number | undefined;
    async function syncClock() {
      const sent = Date.now();
      const reply = await request('clock:sync', {}, 2000);
      const received = Date.now();
      const latency = received - sent;
      if (reply.serverTime !== undefined && latency <= Math.max(30, lastLatency.current * 1.5)) {
        lastLatency.current = latency;
        setClockOffset(reply.serverTime - (sent + received) / 2);
      }
    }
    async function connected() {
      setOnline(true);
      lastLatency.current = Infinity;
      void syncClock();
      const session = current.current;
      if (!session) return;
      setResuming(true);
      const reply = await request('room:join', session, 5000);
      if (current.current !== session) return;
      if (!socket.connected) return;
      if (reply.timedOut) {
        retry = window.setTimeout(() => void connected(), 1500);
        return;
      }
      if (!reply.ok) {
        if (reply.error?.startsWith('Room not found') || reply.error?.includes('session has expired')) {
          saveStorage(activeKey, null);
          saveStorage(sessionKey(session.code), null);
          current.current = null;
          applyRoom(null);
        }
        setError(reply.error ?? 'Could not reconnect to the room.');
      }
      setResuming(false);
    }
    function disconnected() {
      window.clearTimeout(retry);
      setOnline(false);
      setResuming(false);
    }
    function stateChanged(next: GameState) {
      const previous = latestRoom.current;
      applyRoom(next);
      if (!previous || previous.phase !== next.phase || previous.round !== next.round || previous.loading !== next.loading) setError('');
    }
    function answerCount({ questionId, answeredCount }: { questionId: string; answeredCount: number }) {
      const active = latestRoom.current;
      if (active?.phase === 'ANSWERING' && active.question?.id === questionId) applyRoom({ ...active, answeredCount });
    }
    function foreground() {
      if (document.visibilityState !== 'visible') return;
      void syncClock();
      if (current.current) void request('room:sync');
    }
    function superseded() {
      current.current = null;
      applyRoom(null);
      setResuming(false);
      setError('This room is active in another tab.');
    }
    socket.on('connect', connected);
    socket.on('disconnect', disconnected);
    socket.on('room:state', stateChanged);
    socket.on('room:answers', answerCount);
    socket.on('room:superseded', superseded);
    document.addEventListener('visibilitychange', foreground);
    socket.connect();
    const interval = window.setInterval(() => void syncClock(), 12_000);
    return () => {
      window.clearInterval(interval);
      window.clearTimeout(retry);
      socket.off('connect', connected);
      socket.off('disconnect', disconnected);
      socket.off('room:state', stateChanged);
      socket.off('room:answers', answerCount);
      socket.off('room:superseded', superseded);
      document.removeEventListener('visibilitychange', foreground);
      socket.disconnect();
    };
  }, []);

  useEffect(() => {
    const deadline = room?.deadline;
    if (!online || (!deadline && !room?.loading)) return;
    let timer: number;
    let stopped = false;
    async function recover() {
      await request('room:sync', {}, 3000);
      if (!stopped) timer = window.setTimeout(() => void recover(), 2500);
    }
    const delay = deadline ? Math.max(0, deadline - Date.now() - clockOffset + 800) : 3500;
    timer = window.setTimeout(() => void recover(), delay);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [online, room?.deadline, room?.phase, room?.round, room?.loading, clockOffset]);

  async function enter(event: string, payload: object, code?: string) {
    setError('');
    const saved = code ? recall(code) : null;
    let reply = await request(event, saved ? { ...payload, token: saved.token } : payload, 7000);
    if (saved && !reply.ok && reply.error?.includes('session has expired')) {
      saveStorage(sessionKey(saved.code), null);
      reply = await request(event, payload, 7000);
    }
    if (reply.session) {
      current.current = reply.session;
      saveStorage(sessionKey(reply.session.code), JSON.stringify(reply.session));
      saveStorage(activeKey, reply.session.code);
      history.replaceState({}, '', inviteUrl(reply.session.code));
    } else if (!reply.ok) setError(reply.error ?? 'Could not enter the room.');
    return reply;
  }

  async function leave() {
    current.current = null;
    saveStorage(activeKey, null);
    if (socket.connected) await request('room:leave', {}, 2000);
    applyRoom(null);
    setError('');
    setResuming(false);
    history.replaceState({}, '', '/');
  }

  async function action(event: string, payload: { questionId?: string; option?: number } = {}) {
    setError('');
    const origin = latestRoom.current;
    let reply = await request(event, payload);
    if (reply.timedOut && socket.connected) {
      await request('room:sync', {}, 3000);
      const active = latestRoom.current;
      if (event === 'quiz:answer' && active?.phase === 'ANSWERING' && active.question?.id === payload.questionId &&
        active.me.choice === undefined) reply = await request(event, payload, 3000);
      if (active?.loading || (active && (active.phase !== origin?.phase || active.round !== origin?.round))) return { ok: true };
      if (event === 'quiz:answer' && active?.me.choice !== undefined) return { ok: true, choice: active.me.choice };
    }
    const active = latestRoom.current;
    if (reply.choice !== undefined && active?.phase === 'ANSWERING' && active.question?.id === payload.questionId) {
      applyRoom({ ...active, me: { ...active.me, choice: reply.choice } });
    }
    if (!reply.ok && socket.connected && active?.phase === origin?.phase && active?.round === origin?.round) {
      setError(reply.error ?? 'Could not complete the action.');
    }
    return reply;
  }

  return { room, online, error, clockOffset, resuming, enter, leave, action };
}
