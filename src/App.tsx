import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, Clapperboard, Volume2, VolumeX } from 'lucide-react';
import Home from './Home';
import { Intro, Lobby, Podium, Question, Reveal } from './Game';
import { saveStorage, useRoom } from './useRoom';
import type { Phase } from './types';

const logoUrl = 'https://www.themoviedb.org/assets/2/v4/logos/v2/blue_square_2-d537fb228cf3ded904ef09b136fe3fec72548ebc1fea3fbbd1ad9e36364db38b.svg';
const pattern: Partial<Record<Phase, number[]>> = {
  QUESTION_INTRO: [330], ANSWERING: [494, 660], LEADERBOARD: [554, 440], FINAL_PODIUM: [392, 494, 587, 784],
};

function sound(ctx: AudioContext, notes: number[]) {
  notes.forEach((frequency, index) => {
    const tone = ctx.createOscillator();
    const volume = ctx.createGain();
    const start = ctx.currentTime + index * 0.095;
    tone.type = 'triangle';
    tone.frequency.value = frequency;
    volume.gain.setValueAtTime(0.001, start);
    volume.gain.exponentialRampToValueAtTime(0.1, start + 0.018);
    volume.gain.exponentialRampToValueAtTime(0.001, start + 0.13);
    tone.connect(volume).connect(ctx.destination);
    tone.start(start);
    tone.stop(start + 0.135);
  });
}

export default function App() {
  const connection = useRoom();
  const { room, online, error, clockOffset, action, leave } = connection;
  const [soundOn, setSoundOn] = useState(() => {
    try { return localStorage.getItem('tollywood-sound') === 'true'; } catch { return false; }
  });
  const audio = useRef<AudioContext | null>(null);
  const previousPhase = useRef<Phase | undefined>(undefined);
  const phase = room?.phase;
  const viewKey = room ? room.phase + ':' + room.round : 'home';

  function toggleSound() {
    const next = !soundOn;
    setSoundOn(next);
    saveStorage('tollywood-sound', String(next));
    if (next && typeof AudioContext !== 'undefined') {
      audio.current ??= new AudioContext();
      const context = audio.current;
      void context.resume().then(() => sound(context, [440, 587])).catch(() => {});
    }
  }

  useEffect(() => {
    function unlock() {
      if (!soundOn || typeof AudioContext === 'undefined') return;
      audio.current ??= new AudioContext();
      void audio.current.resume().catch(() => {});
    }
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, [soundOn]);

  useEffect(() => {
    if (phase !== previousPhase.current && phase && soundOn && audio.current?.state === 'running') {
      const notes = pattern[phase];
      if (notes) sound(audio.current, notes);
    }
    previousPhase.current = phase;
  }, [phase, soundOn]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [viewKey]);

  return <>
    <header className="site-header">
      <div className="page-width site-header-inner">
        <div className="brand"><span className="brand-mark"><Clapperboard strokeWidth={2.15} size={23} /></span>
          <span>Tollywood <strong>Trivia</strong></span>
        </div>
        <div className="header-actions">
          <span className={'connection ' + (online ? 'connected' : '')} role="status"><i /> {online ? 'Online' : 'Connecting'}</span>
          <button type="button" className="sound-button" aria-pressed={soundOn} aria-label="Toggle sound effects"
            onClick={toggleSound}>{soundOn ? <Volume2 size={17} /> : <VolumeX size={17} />}
            <span>Sound {soundOn ? 'on' : 'off'}</span></button>
        </div>
      </div>
    </header>
    {!room ? <Home {...connection} /> :
      <main className="page-width game-main">
        <div className="game-nav"><button type="button" className="text-button" onClick={() => void leave()}><ArrowLeft size={17} /> Leave room</button>
          <span>Room <strong>{room.code}</strong></span><span className="game-score">{room.me.score.toLocaleString('en-IN')} pts</span></div>
        {!online && <p className="status-banner" role="status">Connection lost. Rejoining your room automatically…</p>}
        {(error || room.error) && <p className="status-banner error-banner" role="alert">{error || room.error}</p>}
        {room.note && <p className="status-banner" role="status">{room.note}</p>}
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={viewKey} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2 }}>
            {phase === 'LOBBY' && <Lobby room={room} online={online} action={action} />}
            {phase === 'QUESTION_INTRO' && <Intro room={room} offset={clockOffset} />}
            {phase === 'ANSWERING' && <Question room={room} online={online} action={action} offset={clockOffset} />}
            {phase === 'LEADERBOARD' && <Reveal room={room} offset={clockOffset} />}
            {phase === 'FINAL_PODIUM' && <Podium room={room} online={online} action={action} />}
          </motion.div>
        </AnimatePresence>
      </main>}
    <footer className="site-footer">
      <div className="page-width footer-inner">
        <span className="footer-brand"><Clapperboard size={17} /> Tollywood Trivia</span>
        <section className="attribution" aria-label="Credits">
          <a href="https://www.themoviedb.org" target="_blank" rel="noreferrer" aria-label="The Movie Database">
            <img src={logoUrl} alt="TMDB" width="38" height="28" />
          </a>
          <p>This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
        </section>
      </div>
    </footer>
  </>;
}
