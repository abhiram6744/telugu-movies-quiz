export type Phase = 'LOBBY' | 'QUESTION_INTRO' | 'ANSWERING' | 'LEADERBOARD' | 'FINAL_PODIUM';
export type Settings = { category: string; source: string; count: number; difficulty: string; timerSeconds: number };
export type Session = { code: string; token: string; name: string; avatar: string };
export type Ack = { ok: boolean; error?: string; session?: Session; serverTime?: number; choice?: number; timedOut?: boolean };
export type Featured = { id: number; title: string; year: number; poster?: string };

export interface Player {
  id: string;
  name: string;
  avatar: string;
  host?: boolean;
}

export interface Rank extends Player {
  rank: number;
  score: number;
  change: number;
  correct: number;
  streak: number;
  bestStreak: number;
}

export interface GameQuestion {
  id: string;
  kind: string;
  prompt?: string;
  options?: string[];
  clue?: string;
  visual?: string;
  correctIndex?: number;
  trivia?: string;
  revealImage?: string;
  revealPoster?: string;
  featured?: Featured;
}

export interface GameState {
  code: string;
  phase: Phase;
  settings: Settings;
  loading: boolean;
  note?: string;
  error?: string;
  deadline?: number;
  startedAt?: number;
  serverTime: number;
  round: number;
  total: number;
  me: { id: string; name: string; host: boolean; score: number; streak: number; correct: number;
    bestStreak: number; rank?: number; choice?: number; points?: number };
  players: Player[];
  answeredCount: number;
  question?: GameQuestion;
  leaderboard: Rank[];
  featured: Featured[];
}
