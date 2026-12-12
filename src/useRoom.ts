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

function request(event: string, payload: object = {}, timeout = 35_000): Promise<Ack> {
  if (!socket.connected) return Promise.resolve({ ok: false, error: 'Connecting to the quiz server. Try again in a moment.' });
  return new Promise(resolve => {
    socket.timeout(timeout).emit(event, payload, (error: Error | null, answer: Ack) => {
      resolve(error ? { ok: false, error: 'The server did not respond. Check your connection and try again.' } : answer);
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

  useEffect(() => {
    current.current = recall(codeFromUrl() || readStorage(activeKey) || '');
    async function syncClock() {
      const sent = Date.now();
      const reply = await request('clock:sync', {}, 2000);
      const received = Date.now();
      const latency = received - sent;
      if (reply.serverTime !== undefined && latency <= lastLatency.current * 1.5) {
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
      if (!reply.ok && socket.connected) {
        saveStorage(activeKey, null);
        if (reply.error?.startsWith('Room not found') || reply.error?.includes('session has expired')) {
          saveStorage(sessionKey(session.code), null);
          current.current = null;
          setRoom(null);
        }
        setError(reply.error ?? 'Could not reconnect to the room.');
      }
      setResuming(false);
    }
    function disconnected() { setOnline(false); setResuming(false); }
    function stateChanged(next: GameState) { setRoom(next); }
    function superseded() {
      current.current = null;
      setRoom(null);
      setResuming(false);
      setError('This room is active in another tab.');
    }
    socket.on('connect', connected);
    socket.on('disconnect', disconnected);
    socket.on('room:state', stateChanged);
    socket.on('room:superseded', superseded);
    socket.connect();
    const interval = window.setInterval(() => void syncClock(), 12_000);
    return () => {
      window.clearInterval(interval);
      socket.off('connect', connected);
      socket.off('disconnect', disconnected);
      socket.off('room:state', stateChanged);
      socket.off('room:superseded', superseded);
      socket.disconnect();
    };
  }, []);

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
    setRoom(null);
    setError('');
    setResuming(false);
    history.replaceState({}, '', '/');
  }

  async function action(event: string, payload: object = {}, timeout?: number) {
    setError('');
    const reply = await request(event, payload, timeout);
    if (!reply.ok) setError(reply.error ?? 'Could not complete the action.');
    return reply;
  }

  return { room, online, error, clockOffset, resuming, enter, leave, action };
}
