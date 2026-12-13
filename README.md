# Tollywood Trivia

A live, room-based Telugu movies quiz for friends. The host plays alongside the other contestants and chooses the difficulty, answer timer, and 5, 10, 15, 20, 25, or 30 questions.

## Run locally on Windows

1. Extract the ZIP and open the **telugu-movies-quiz** folder in VS Code or PowerShell. Use Node.js **22.12 or later** with npm.
2. Install dependencies and create the local environment file.

   ```powershell
   npm install
   Copy-Item .env.example .env
   ```

3. For live questions, open your TMDB account’s [API settings](https://www.themoviedb.org/settings/api). Paste either the v3 API key or the API Read Access Token into `.env`.

   ```dotenv
   TMDB_API_KEY=your_v3_api_key
   TMDB_BEARER_TOKEN=
   ```

   You can leave both fields blank to play with curated questions. If you use an API Read Access Token, put it in `TMDB_BEARER_TOKEN` and leave the key field blank. Restart the server after changing `.env`.

4. Start the frontend and backend.

   ```powershell
   npm run dev
   ```

5. Open [http://localhost:5173](http://localhost:5173). Choose a category, source, and match length, enter a host name, then create the room. Open the invite link in a private window or another browser profile and join under a different display name. Click **Start Quiz** from the host window.

On macOS or Linux, use `cp .env.example .env` in step 2. If PowerShell blocks the npm script shim, run the same commands with `npm.cmd`.

### Play from another device

Connect both devices to the same Wi-Fi. On the host PC run `ipconfig` to find its Wi-Fi IPv4 address. Open `http://<host-ip>:5173` on the host browser, then copy the invite link from that address. Other devices can use that link with the host IP. Allow the dev server through Windows Firewall on private networks if Windows prompts you. A link containing `localhost` opens the server on the device that clicks it, so it works only on the host PC.

### Build and serve from one port

```powershell
npm run build
npm start
```

Express serves the compiled app and Socket.IO on [http://localhost:3001](http://localhost:3001) by default. Set `PORT` and `HOST` in `.env` if needed. For online play, deploy the Node process to a host with HTTPS and WebSocket support and share links from that address. Rooms and the TMDB cache are stored in memory in one server instance and reset on restart.

## How a match works

| Phase | What happens |
| --- | --- |
| Lobby | Share the six-character code or invite link. The host starts once players have joined. |
| Question intro | A brief countdown introduces the next question type. |
| Answering | Each choice locks when accepted by the server. Timed rounds share a deadline. Every round closes when all connected players answer, and the host can reveal an untimed round early. |
| Leaderboard | Everyone sees the answer and the top five, with rank movement after the opening round. TMDB rounds show artwork and an overview when available. |
| Final podium | The top three finishers appear alongside your rank, accuracy, and best streak. Featured TMDB films link to their movie pages. The host can prepare a fresh match in the same room. |

Choose 10, 15, 20, 30, 45, or 60 seconds per answer, or turn the timer off. Correct answers in timed games earn 500 base points plus a bonus of up to 500 that decreases over the answer window. Untimed games give 1,000 points per correct answer before streak bonuses. Consecutive correct answers add 10% at a streak of two, 20% at three, and 30% at four or more. A wrong or missed answer breaks the streak. Leaderboard ties use correct-answer count, then timed games use the total time spent on correct answers.

Easy favors familiar titles and straightforward clues. Medium adds a broader film selection and closer distractors. Hard includes obscure films, supporting roles, technical credits, and stronger artwork blur. Hard curated rounds use release ordering or paired clues.

The browser keeps a private room session token so a refresh or brief disconnect can restore your name, points, and any answer already submitted. Reopen the same invite in the same browser profile to resume a room. New players can join the lobby before preparation starts. The room remembers the last 600 question IDs and draws unseen questions first. A narrow category can reuse its oldest questions once its fresh pool runs short.

## TMDB data and fallbacks

- Discover filters original Telugu releases, applies the selected era, and requires at least 20 votes. Movie details append `credits,images` to fetch the movie, its cast and crew, and its artwork together. Release-year, director, actor and character, masked plot or tagline, and poster questions use nearby-era distractors where available. The exact answer and full artwork are sent only during reveal.
- The server caches API results and obscured images for six hours, coalesces overlapping requests, and backs off when TMDB rate-limits requests. Match preparation falls back after 12 seconds if live questions are still unavailable. Browsers cache the blurred clue separately, and answers send a small count update until the reveal. Credentials stay in the Node process.
- **Live TMDB + Curated Mix** aims for about half live questions and gives songs and dialogues room in era and all-time matches. **TMDB Only** prioritizes live questions. The curated bank fills gaps when credentials, service, or fresh catalog coverage are unavailable. **Iconic Dialogues** and **Songs & Music** always use the curated bank. **Cast & Crew Combos** supports live and curated pairings. In a **Visual Poster Round**, unavailable live artwork is replaced by written scene clues.
- Pairing questions cover hero and heroine combinations, and actress and director collaborations. Production questions cover credits, banners, and shared production houses. Editor and production design credits can appear at most once in a long Hard live round.
- Curated box-office questions state their metric and use estimates sourced from Sacnilk. [Worldwide totals](https://www.sacnilk.com/box-office-records/tollywood-1000cr-club-worldwide) · [India net and overseas breakdown](https://www.sacnilk.com/news/inside-the-1000-crore-club-what-indias-10-biggest-worldwide-grossers-have-in-common)

This product uses the TMDB API but is not endorsed or certified by TMDB. [TMDB attribution guidance](https://developer.themoviedb.org/docs/faq)

## Project layout

| Path | Contents |
| --- | --- |
| `.env.example` | Server configuration template |
| `package.json`, `tsconfig.json`, `vite.config.ts` | Dependencies, TypeScript, and dev proxy |
| `index.html`, `public/` | App entry, favicon, and cinema artwork |
| `shared/config.json` | Categories, sources, counts, and avatars |
| `server/index.mjs` | Express and Socket.IO event handlers |
| `server/rooms.mjs` | State machine, timing, reconnects, and scoring |
| `server/questions.mjs` | Curated and hybrid match assembly |
| `server/tmdb.mjs` | TMDB API, TTL cache, and question templates |
| `server/data/curated.json`, `server/data/fan-rounds.json` | Offline questions, soundtracks, dialogues, cast pairings, and collections |
| `src/App.tsx`, `src/Home.tsx`, `src/Game.tsx` | App shell, create and join forms, and gameplay screens |
| `src/useRoom.ts` | Socket transport, clock sync, and resume |
| `src/main.tsx`, `src/styles.css`, `src/types.ts` | Frontend entry, styling, and game-state types |
| `tests/core.test.mjs`, `tests/socket.test.mjs` | Core and multiplayer transport tests |

Run `npm test` after installing dependencies to exercise the mock TMDB integration, authoritative timer, duplicate rejection, reconnection, scoring, rematches, and Socket.IO event flow. The core suite can run with only Node via `node --test tests/core.test.mjs`.
