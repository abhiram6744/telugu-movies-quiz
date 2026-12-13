import { useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowRight, ChevronDown, Clapperboard, Film, Hourglass, LoaderCircle, Radio, Sparkles, Ticket, UsersRound } from 'lucide-react';
import { motion } from 'framer-motion';
import config from '../shared/config.json';
import { codeFromUrl, tidyCode } from './useRoom';
import type { Ack } from './types';

export function Avatar({ avatar, size = '' }: { avatar: string; size?: string }) {
  const badge = config.avatars.find(item => item.id === avatar) ?? config.avatars[0];
  return <span className={'avatar avatar-' + badge.color + ' ' + size} role="img" aria-label={badge.label}>{badge.emoji}</span>;
}

type Enter = (event: string, payload: object, code?: string) => Promise<Ack>;

export default function Home({ enter, online, error, resuming }: {
  enter: Enter; online: boolean; error: string; resuming: boolean;
}) {
  const [category, setCategory] = useState('all');
  const [source, setSource] = useState('mix');
  const [count, setCount] = useState(10);
  const [difficulty, setDifficulty] = useState('medium');
  const [timerSeconds, setTimerSeconds] = useState(15);
  const [code, setCode] = useState(codeFromUrl);
  const [avatar, setAvatar] = useState('star');
  const [pending, setPending] = useState<'host' | 'join' | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>, mode: 'host' | 'join') {
    event.preventDefault();
    if (pending || resuming) return;
    const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
    setPending(mode);
    try {
      if (mode === 'host') {
        await enter('room:create', { name, avatar: 'star', settings: { category, source, count, difficulty, timerSeconds } });
      } else {
        await enter('room:join', { code, name, avatar }, code);
      }
    } finally {
      setPending(null);
    }
  }

  return (
    <motion.main className="home page-width" initial={{ opacity: 0, y: 9 }} animate={{ opacity: 1, y: 0 }}>
      <section className="hero" aria-labelledby="hero-title">
        <div className="hero-content">
          <div className="hero-kicker"><Radio size={14} aria-hidden="true" /> LIVE MULTIPLAYER QUIZ</div>
          <p className="telugu-title" lang="te">తెలుగు సినిమా క్విజ్</p>
          <h1 id="hero-title">Tollywood<br /><span>Trivia</span></h1>
          <p className="hero-description">From iconic dialogues to blockbuster posters. Get your friends together and see who knows Telugu cinema best.</p>
          <div className="hero-features" aria-label="Game features">
            <span><UsersRound size={15} /> Real-time play</span>
            <span><Hourglass size={15} /> Adjustable timer</span>
            <span><Film size={15} /> {config.categories.length} categories</span>
          </div>
        </div>
      </section>

      {error && <p className="status-banner error-banner" role="alert">{error}</p>}
      {resuming && <p className="status-banner" role="status">Reconnecting to your room…</p>}
      <div className="setup-grid">
        <form className="panel setup-panel host-panel" onSubmit={event => void submit(event, 'host')}>
          <div className="panel-heading">
            <span className="large-icon gold-icon"><Clapperboard size={24} /></span>
            <div><h2>Host a Game</h2><p>Set the round and invite your friends.</p></div>
          </div>
          <div className="host-fields">
            <label className="field-label">Category
              <span className="select-wrap"><Film size={16} /><select value={category} onChange={event => setCategory(event.target.value)}>
                {config.categories.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
              </select><ChevronDown size={15} /></span>
            </label>
            <label className="field-label">Question source
              <span className="select-wrap"><Sparkles size={16} /><select value={source} onChange={event => setSource(event.target.value)}>
                {config.sources.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
              </select><ChevronDown size={15} /></span>
            </label>
          </div>
          <div className="host-fields">
            <label className="field-label">Difficulty
              <span className="select-wrap"><Sparkles size={16} /><select value={difficulty} onChange={event => setDifficulty(event.target.value)}>
                {config.difficulties.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
              </select><ChevronDown size={15} /></span>
            </label>
            <label className="field-label">Answer timer
              <span className="select-wrap"><Hourglass size={16} /><select value={timerSeconds} onChange={event => setTimerSeconds(Number(event.target.value))}>
                {config.timerSeconds.map(seconds => <option key={seconds} value={seconds}>{seconds ? seconds + ' seconds' : 'Off'}</option>)}
              </select><ChevronDown size={15} /></span>
            </label>
          </div>
          <div className="field-group" role="group" aria-label="Number of questions">
            <span className="field-label">Number of questions</span>
            <div className="question-counts">
              {config.counts.map(option => <button key={option} type="button" aria-pressed={count === option}
                className={count === option ? 'chosen' : ''} onClick={() => setCount(option)}>{option}</button>)}
            </div>
          </div>
          <label className="field-label">Your host name
            <input name="name" type="text" placeholder="e.g. Cinema Raja" autoComplete="nickname" required minLength={2} maxLength={24} />
          </label>
          <button className="button button-gold setup-button" disabled={pending !== null || resuming || !online}>
            {pending === 'host' ? <LoaderCircle className="spin" size={19} /> : <Clapperboard size={19} />}
            {pending === 'host' ? 'Creating room…' : 'Create Room'}<ArrowRight size={17} className="button-arrow" />
          </button>
        </form>

        <form className="panel setup-panel join-panel" onSubmit={event => void submit(event, 'join')}>
          <div className="panel-heading">
            <span className="large-icon violet-icon"><Ticket size={24} /></span>
            <div><h2>Join a Game</h2><p>Get a room code from your host.</p></div>
          </div>
          <label className="field-label">Room code
            <input className="room-code-input" name="code" type="text" placeholder="e.g. K4M9TX" autoComplete="off" spellCheck={false}
              required minLength={6} maxLength={6} pattern="[A-Z0-9]{6}" value={code} onChange={event => setCode(tidyCode(event.target.value))} />
          </label>
          <label className="field-label">Display name
            <input name="name" type="text" placeholder="e.g. Mass Maharaja" autoComplete="nickname" required minLength={2} maxLength={24} />
          </label>
          <div className="field-group" role="group" aria-label="Choose your avatar">
            <span className="field-label">Choose your avatar</span>
            <div className="avatar-options">
              {config.avatars.map(badge => <button key={badge.id} type="button" aria-label={badge.label} title={badge.label}
                aria-pressed={avatar === badge.id} className={avatar === badge.id ? 'selected-avatar' : ''} onClick={() => setAvatar(badge.id)}>
                <Avatar avatar={badge.id} />
              </button>)}
            </div>
          </div>
          <button className="button button-violet setup-button" disabled={pending !== null || resuming || !online}>
            {pending === 'join' ? <LoaderCircle className="spin" size={19} /> : <Ticket size={19} />}
            {pending === 'join' ? 'Joining room…' : 'Join Room'}<ArrowRight size={17} className="button-arrow" />
          </button>
        </form>
      </div>
    </motion.main>
  );
}
