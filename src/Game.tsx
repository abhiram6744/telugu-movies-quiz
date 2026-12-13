import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowRight, Check, Circle, Clapperboard, Copy, Crown, Diamond, Film, Flame, Link2, LoaderCircle,
  Play, RotateCcw, Sparkles, Square, Timer, Triangle, Trophy, UsersRound, X } from 'lucide-react';
import config from '../shared/config.json';
import { Avatar } from './Home';
import { inviteUrl } from './useRoom';
import type { Ack, GameQuestion, GameState, Rank } from './types';

type Action = (event: string, payload?: { questionId?: string; option?: number }) => Promise<Ack>;
type RoomProps = { room: GameState; online: boolean; action: Action };
const number = (value: number) => new Intl.NumberFormat('en-IN').format(value);
const shapes = [Triangle, Diamond, Circle, Square];

async function copyText(value: string) {
  try {
    await navigator.clipboard.writeText(value);
  } catch {
    const field = document.createElement('textarea');
    field.value = value;
    field.style.cssText = 'position:fixed;top:0;left:-9999px;';
    document.body.append(field);
    field.select();
    const copied = document.execCommand('copy');
    field.remove();
    if (!copied) throw new Error('Clipboard unavailable');
  }
}

export function Lobby({ room, online, action }: RoomProps) {
  const [copied, setCopied] = useState('');
  async function copy(kind: 'code' | 'link') {
    try {
      await copyText(kind === 'code' ? room.code : inviteUrl(room.code));
      setCopied(kind === 'code' ? 'Room code copied.' : 'Invite link copied.');
    } catch {
      setCopied('Clipboard unavailable. Select the room code to copy it.');
    }
  }
  const category = config.categories.find(item => item.id === room.settings.category)?.label;
  const source = config.sources.find(item => item.id === room.settings.source)?.label;
  const difficulty = config.difficulties.find(item => item.id === room.settings.difficulty)?.label;
  const timerLabel = room.settings.timerSeconds ? room.settings.timerSeconds + ' seconds to answer' : 'Timer off';

  return <div className="game-stack">
    <section className="panel lobby-hero">
      <div>
        <p className="eyebrow"><UsersRound size={15} /> LIVE LOBBY</p>
        <h1>Game Lobby</h1>
        <p className="muted">{category} · {room.total} questions</p>
        <p className="source-text">{source} · {difficulty} · {timerLabel}</p>
      </div>
      <div className="invite-box">
        <span className="field-label">Room code</span>
        <div className="invite-code"><strong>{room.code}</strong>
          <button type="button" className="icon-button" aria-label="Copy room code" title="Copy room code" onClick={() => void copy('code')}><Copy size={18} /></button>
        </div>
        <button type="button" className="button button-quiet" onClick={() => void copy('link')}><Link2 size={17} /> Copy invite link</button>
        {copied && <small className="copy-status" role="status">{copied}</small>}
      </div>
    </section>
    <section className="panel game-panel">
      <div className="section-heading"><h2><UsersRound size={21} /> Players</h2><span>{room.players.length} connected</span></div>
      <motion.ul layout className="player-grid">
        {room.players.map(player => <motion.li layout key={player.id} initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }}>
          <Avatar avatar={player.avatar} /><span>{player.name}{player.id === room.me.id && <small> (you)</small>}</span>
          {player.host && <Crown size={17} aria-label="Host" className="gold-text" />}
        </motion.li>)}
      </motion.ul>
      <div className="game-actions">
        {room.me.host ? <button type="button" className="button button-gold" disabled={!online || room.loading}
          onClick={() => void action('quiz:start')}>
          {room.loading ? <LoaderCircle size={18} className="spin" /> : <Play size={18} />}
          {room.loading ? 'Preparing questions…' : 'Start Quiz'} {!room.loading && <ArrowRight size={17} />}
        </button> : <p className="muted" role="status">{room.loading ? 'The host is preparing questions…' :
          room.players.some(player => player.host) ? 'Waiting for the host to start…' : 'Waiting for the host to reconnect…'}</p>}
      </div>
    </section>
  </div>;
}

function useRemaining(deadline: number | undefined, offset: number) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!deadline) return;
    const update = () => setNow(Date.now());
    update();
    const timer = window.setInterval(update, 100);
    return () => window.clearInterval(timer);
  }, [deadline, offset]);
  return deadline ? Math.max(0, deadline - (now + offset)) : 0;
}

function Progress({ room, offset, answering }: { room: GameState; offset: number; answering: boolean }) {
  const remaining = useRemaining(room.deadline, offset);
  const seconds = Math.ceil(remaining / 1000);
  const maximum = room.startedAt !== undefined && room.deadline !== undefined ?
    Math.ceil((room.deadline - room.startedAt) / 1000) : room.settings.timerSeconds;
  const timed = answering && room.deadline !== undefined;
  const ratio = timed ? Math.min(1, remaining / (maximum * 1000)) : 0;
  return <div className="progress-block">
    <div className="progress-meta">
      <span>Question {room.round} / {room.total}</span>
      {answering ? <span className={timed && seconds <= 5 ? 'timer timer-urgent' : 'timer'}><Timer size={18} /> {timed ? seconds + 's' : 'Timer off'}</span> :
        <span className="timer"><Timer size={17} /> {room.round < room.total ? 'Next question' : 'Final podium'} in {seconds}s</span>}
    </div>
    {timed && <div className="progress-track" role="progressbar" aria-label="Time remaining"
      aria-valuemin={0} aria-valuemax={maximum} aria-valuenow={Math.min(maximum, seconds)}>
      <div className={seconds <= 5 ? 'progress-fill urgent-fill' : 'progress-fill'} style={{ transform: 'scaleX(' + ratio + ')' }} />
    </div>}
  </div>;
}

export function Intro({ room, offset }: { room: GameState; offset: number }) {
  const remaining = useRemaining(room.deadline, offset);
  const visual = room.question?.visual;
  useEffect(() => {
    if (visual) new Image().src = visual;
  }, [visual]);
  return <section className="panel intro-panel">
    <p className="eyebrow"><Clapperboard size={17} /> QUESTION {room.round} OF {room.total}</p>
    <h1>{room.question?.kind}</h1>
    <motion.div key={Math.ceil(remaining / 1000)} className="intro-count"
      initial={{ scale: 0.72, opacity: 0.35 }} animate={{ scale: 1, opacity: 1 }}>
      {Math.max(1, Math.min(3, Math.ceil(remaining / 1000)))}
    </motion.div>
    <p className="muted">Get ready to answer</p>
  </section>;
}

function Artwork({ question, reveal }: { question: GameQuestion; reveal: boolean }) {
  const [failed, setFailed] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const image = reveal ? question.revealImage ?? question.visual : question.visual;
  if (!image) return null;
  return <div className="artwork-group">
    <div className={reveal ? 'question-art reveal-art' : 'question-art'}>
      {failed ? <span className="art-unavailable"><Film size={28} /> Artwork unavailable</span> :
        <motion.img key={image} src={image} onError={() => setFailed(true)}
          alt={reveal ? 'Artwork for ' + (question.featured?.title ?? 'the featured movie') : 'Obscured movie frame'}
          initial={reveal ? { opacity: 0.45 } : false}
          animate={{ opacity: 1 }} transition={{ duration: 0.3 }} />}
    </div>
    {reveal && question.revealPoster && question.revealPoster !== image && !posterFailed &&
      <motion.img className="reveal-poster" src={question.revealPoster} alt={(question.featured?.title ?? 'Movie') + ' poster'}
        initial={{ opacity: 0, filter: 'blur(10px)' }} animate={{ opacity: 1, filter: 'blur(0px)' }}
        onError={() => setPosterFailed(true)} />}
  </div>;
}

export function Question({ room, online, action, offset }: RoomProps & { offset: number }) {
  const [sending, setSending] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const question = room.question!;
  const locked = room.me.choice !== undefined;

  async function submit(option: number) {
    if (sending || locked || !online) return;
    setSending(true);
    try { await action('quiz:answer', { questionId: question.id, option }); }
    finally { setSending(false); }
  }

  return <section className="panel game-panel question-panel">
    <Progress room={room} offset={offset} answering />
    <p className="eyebrow question-kind"><Film size={15} /> {question.kind}</p>
    <h1>{question.prompt}</h1>
    {question.clue && <blockquote>{question.clue}</blockquote>}
    <Artwork key={question.id} question={question} reveal={false} />
    <div className="answer-grid">
      {question.options?.map((text, index) => {
        const Shape = shapes[index];
        return <button key={index} className={'answer answer-' + index + (room.me.choice === index ? ' locked-answer' : '')}
          aria-pressed={room.me.choice === index} type="button" disabled={locked || sending || !online} onClick={() => void submit(index)}>
          <Shape size={20} aria-hidden="true" /><span>{text}</span>{room.me.choice === index && <Check size={19} />}
        </button>;
      })}
    </div>
    <div className="question-status"><span role="status">{locked ? 'Answer locked' : sending ? 'Locking your answer…' : 'Pick one answer'}</span>
      <span><UsersRound size={16} /> {room.answeredCount} / {room.players.length} answered</span>
    </div>
    {room.me.host && room.settings.timerSeconds === 0 && <div className="game-actions">
      <button type="button" className="button button-quiet" disabled={!online || revealing} onClick={async () => {
        setRevealing(true);
        try { await action('quiz:reveal', { questionId: question.id }); } finally { setRevealing(false); }
      }}>Reveal answers</button>
    </div>}
  </section>;
}

function Leaderboard({ entries, self }: { entries: Rank[]; self: string }) {
  return <ol className="leaderboard">
    {entries.map(entry => <motion.li layout key={entry.id} className={entry.id === self ? 'self-row' : ''}
      initial={{ x: 12, opacity: 0 }} animate={{ x: 0, opacity: 1 }}>
      <span className={'rank-number rank-' + entry.rank}>{entry.rank}</span>
      <Avatar avatar={entry.avatar} />
      <span className="rank-name">{entry.name}{entry.id === self && <small> (you)</small>}</span>
      {entry.change !== 0 && <span aria-label={entry.change > 0 ? 'Moved up' : 'Moved down'}
        className={entry.change > 0 ? 'rank-up' : 'rank-down'}>{entry.change > 0 ? '▲' : '▼'} {Math.abs(entry.change)}</span>}
      <strong>{number(entry.score)}</strong>
    </motion.li>)}
  </ol>;
}

export function Reveal({ room, offset }: { room: GameState; offset: number }) {
  const question = room.question!;
  const correct = room.me.choice === question.correctIndex;
  return <div className="game-stack">
    <section className="panel game-panel reveal-panel">
      <Progress room={room} offset={offset} answering={false} />
      <div className={correct ? 'result correct' : 'result incorrect'}>
        {correct ? <Check size={19} /> : <X size={19} />}
        <strong>{correct ? '+' + number(room.me.points ?? 0) + ' points' : room.me.choice === undefined ? 'No answer submitted' : 'Incorrect answer'}</strong>
        {room.me.streak > 1 && <span><Flame size={16} /> {room.me.streak} in a row</span>}
      </div>
      <p className="eyebrow">CORRECT ANSWER</p>
      <h1>{question.options?.[question.correctIndex ?? 0]}</h1>
      <Artwork key={question.id} question={question} reveal />
      {question.trivia && <p className="movie-trivia">{question.trivia}</p>}
    </section>
    <section className="panel game-panel">
      <div className="section-heading"><h2><Trophy size={21} /> Leaderboard</h2><span>Top 5</span></div>
      <Leaderboard entries={room.leaderboard} self={room.me.id} />
    </section>
  </div>;
}

export function Podium({ room, online, action }: RoomProps) {
  const top = [room.leaderboard[1], room.leaderboard[0], room.leaderboard[2]].filter(Boolean);
  return <div className="game-stack">
    <section className="panel podium-panel">
      <p className="eyebrow"><Sparkles size={17} /> QUIZ COMPLETE</p>
      <h1>Final Podium</h1>
      <div className="podium-places">
        {top.map(entry => <motion.div key={entry.id} className={'podium-place place-' + entry.rank}
          initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: (entry.rank - 1) * 0.18, type: 'spring' }}>
          {entry.rank === 1 && <Crown size={26} className="winner-crown" aria-label="Winner" />}
          <Avatar avatar={entry.avatar} size="large-avatar" />
          <h2>{entry.name}</h2><span>{number(entry.score)} pts</span>
          <div className="podium-pedestal">{entry.rank}</div>
        </motion.div>)}
      </div>
      <div className="match-stats">
        <div><strong>{room.me.rank ? '#' + room.me.rank : '—'}</strong><span>Your rank</span></div>
        <div><strong>{Math.round(room.me.correct / room.total * 100)}%</strong><span>Accuracy · {room.me.correct}/{room.total}</span></div>
        <div><strong>{room.me.bestStreak}</strong><span>Best streak</span></div>
      </div>
      <div className="game-actions">
        {room.me.host ? <button className="button button-gold" type="button" disabled={!online || room.loading} onClick={() => void action('quiz:replay')}>
          {room.loading ? <LoaderCircle size={18} className="spin" /> : <RotateCcw size={18} />}
          {room.loading ? 'Preparing the rematch…' : 'Play Again'}</button> :
          <p className="muted" role="status">{room.loading ? 'The host is preparing a rematch…' : 'The host can start a rematch in this room.'}</p>}
      </div>
    </section>
    {room.featured.length > 0 && <section className="panel game-panel">
      <div className="section-heading"><h2><Film size={21} /> Featured Movies</h2><span>TMDB</span></div>
      <div className="featured-grid">{room.featured.map(movie => <a key={movie.id} href={'https://www.themoviedb.org/movie/' + movie.id}
        target="_blank" rel="noreferrer" className="feature-card">
        {movie.poster ? <img src={movie.poster} alt="" loading="lazy" onError={event => { event.currentTarget.style.visibility = 'hidden'; }} /> : <Film size={30} />}
        <strong>{movie.title}</strong><span>{movie.year}</span>
      </a>)}</div>
    </section>}
  </div>;
}
