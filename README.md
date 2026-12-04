# Vinxa — Live Meeting Notes & AI Minutes

A **Next.js + TypeScript** web app built on **ScribaAI** (original project by Carles Melgarejo Vila) that supports both:

1. **Live Meeting Notes mode** — open a link, hit record (microphone and/or shared browser tab), watch a real-time timestamped transcript (`"You"` vs `"Them"`), highlight moments, and get automatic **summary, decisions, action items**, and a **shareable read-only link** the moment you stop.
2. **Batch mode (original ScribaAI)** — record or import audio → Opus archive → AssemblyAI batch diarization → optional LLM cleanup → detailed structured minutes.

Everything runs on **AssemblyAI** (Streaming v3 WebSockets, Batch Transcription + Diarization, and the AssemblyAI LLM Gateway). One provider, one server-side key.

> [!NOTE]
> **Attribution:** Original project by **Carles Melgarejo Vila**. This derivative adds live meeting transcription, tab-audio capture, auto-notes, read-only share links, demo/guest mode, bookmarks, Q&A, multi-language support, and action-item webhooks. See [`CHANGES.md`](./CHANGES.md), [`LICENSE.md`](./LICENSE.md), and [`NOTICE.md`](./NOTICE.md).

## Architecture (Jury Overview)

### 1. High-Level System Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser (Chrome / Edge)"]
    MIC["getUserMedia (Mic)"] -->|"PCM16 16kHz (AudioWorklet)"| WS1["WebSocket: You"]
    TAB["getDisplayMedia (Tab Audio)"] -->|"PCM16 16kHz (AudioWorklet)"| WS2["WebSocket: Them"]
    CLK["Shared performance.now() Clock"] -.->|"ms since start"| WS1
    CLK -.->|"ms since start"| WS2
  end

  subgraph Server["Next.js Standalone Server (Node + PM2)"]
    MW["middleware.ts (Auth / Demo / Share Guard)"]
    API["API Routes (/api/live/token, /api/meetings/*, /api/share/*)"]
    STORE["store.ts (SCRIBA_DATA_DIR/<user>/*.json, .opus, .md + shares.json)"]
    MW --> API --> STORE
  end

  subgraph External["AssemblyAI & Integrations"]
    AAI_STT["AssemblyAI Streaming v3 (wss://streaming.assemblyai.com/v3/ws)"]
    AAI_LLM["AssemblyAI LLM Gateway (Notes & Ask Meeting)"]
    HOOK["Optional Webhook (Generic / Jira / Azure DevOps)"]
  end

  API -->|"1. Mint short-lived token (key stays server-side)"| WS1
  API -->|"1. Mint short-lived token"| WS2
  WS1 <-->|"2. Live audio & partial/final turns"| AAI_STT
  WS2 <-->|"2. Live audio & partial/final turns"| AAI_STT
  Browser -->|"3. Batched finals + stop + bookmarks"| API
  API -->|"4. Generate notes / Q&A"| AAI_LLM
  API -->|"5. Optional export"| HOOK
```

**Why direct browser-to-AssemblyAI WebSockets with server-minted tokens?**
Next.js route handlers do not natively upgrade to WebSockets, and a custom WebSocket server would complicate `output: "standalone"` + PM2 deployment. Minting a short-lived token in `/api/live/token` keeps `ASSEMBLYAI_API_KEY` strictly on the server while giving the browser sub-2-second streaming latency.

### 2. Live Recording & Auto-Notes Sequence

```mermaid
sequenceDiagram
  actor User
  participant UI as Browser (LiveRecorder)
  participant API as Next.js API (Node)
  participant AAI as AssemblyAI Streaming v3
  participant LLM as AssemblyAI LLM Gateway

  User->>UI: Click Record (Mic + optional Tab)
  UI->>API: POST /api/meetings { mode: "live" }
  API-->>UI: { meeting.id }
  UI->>API: POST /api/live/token { language }
  API-->>UI: { token, model, language, sampleRate }
  UI->>AAI: Connect WebSocket(s) with short-lived token
  loop Every 100ms audio frame
    UI->>AAI: Binary PCM16 16kHz mono
    AAI-->>UI: Turn events (partials -> finals with words)
  end
  loop Every 3s
    UI->>API: POST /api/meetings/[id]/utterances (batched finals)
  end
  User->>UI: Click Stop (or Tab share ends)
  UI->>AAI: { type: "Terminate" }
  UI->>API: POST /api/meetings/[id]/stop (flush remaining)
  API->>LLM: Generate { summary, decisions, actionItems }
  LLM-->>API: Structured JSON notes
  API-->>UI: Saved meeting with notes + timestamped transcript
```

### 3. Auth, Demo Mode & Share Access Control

```mermaid
flowchart TD
  REQ["Incoming Request"] --> PUB{"Public Path? (/share/*, /api/share/*, /login, /api/login, /about)"}
  PUB -->|"Yes"| ALLOW["Allow (Share validates 32-byte token & non-revoked)"]
  PUB -->|"No"| COOKIE{"Valid acta_session HMAC cookie?"}
  COOKIE -->|"Yes"| USER["Proceed as userId / guest_*"]
  COOKIE -->|"No"| DEMO{"DEMO_MODE=true?"}
  DEMO -->|"Yes (page)"| GUEST["Issue signed guest_<hex> cookie + isolated folder"]
  DEMO -->|"No / API"| DENY["Redirect /login or 401 Unauthorized"]
```

## How it works

### Live mode
1. **Start** — Switch to **En directe**, optionally tick **Incloure àudio d'una pestanya («Them»)** and pick a language, then press record.
2. **Stream & highlight** — Partials appear immediately and commit as timestamped `"You"` / `"Them"` lines. Click **Destacar moment** anytime to bookmark key moments.
3. **Stop & share** — Pressing stop (or ending tab share) flushes remaining utterances, automatically generates **Summary, Decisions, and Action Items**, and lets you copy a read-only `/share/[token]` link (or revoke it anytime).

### Batch mode (original ScribaAI)
1. **Record → save audio.** Pick the max recording length (60 / 90 / 120 / 180 min) and, optionally, an **upper bound of participants**. Audio is transcoded to **Opus**.
2. **Transcribe.** AssemblyAI transcribes with `speaker_labels` (diarization), resumable if you close the tab.
3. **Generate minutes.** The **LLM Gateway** drafts detailed minutes and saves them as Markdown.

## Features

- **Dual-stream live transcription**: capture microphone (`"You"`) and shared browser tab (`"Them"`) with a shared `performance.now()` clock and automatic missing-tab-audio detection.
- **Sub-2s streaming & auto-reconnect**: `AudioWorklet` PCM16 16 kHz resampling, exponential backoff reconnection, and optional lag telemetry (`NEXT_PUBLIC_DEBUG_LAG=true` or `?debugLag=1`).
- **Automatic notes on stop**: generates `{ summary, decisions, actionItems }` in the meeting language without inventing owners or due dates.
- **Read-only share links**: `POST/DELETE /api/meetings/[id]/share` and public `/share/[token]` with `noindex` headers and zero leakage of owner IDs, costs, or file paths.
- **Demo / guest mode (`DEMO_MODE=true`)**: passwordless anonymous sessions (`guest_*`) with per-IP/session rate limiting, max meeting count, max live duration, and automatic TTL cleanup.
- **Stretch capabilities**: live bookmarks with audio-player seek & transcript scroll, **Ask a meeting** Q&A citing timestamps, multi-language live selector (disabling batch-only languages), and server-side **Action Items Webhook** (Generic JSON, Jira, Azure DevOps).
- **Original batch workflow preserved**: Opus archive, canvas waveform player, optional LLM transcript cleanup, cost estimates, light/dark theme, Markdown export, and multi-user password login.

> ⚠️ **While a step is running** (recording, saving, transcribing or generating the minutes) **do not close the app or let the device sleep** — the app keeps the screen awake via Wake Lock.

The AssemblyAI key lives strictly in the **server-side API routes**, never in browser bundles or network responses.

## Setup

```bash
npm install
cp .env.local.example .env.local   # add your ASSEMBLYAI_API_KEY
npm run dev                        # http://localhost:3000
```

### Verification & Tests

```bash
npm test        # unit tests (timestamps, notes JSON repair, share tokens, middleware)
npm run typecheck
npm run build
```

### Environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `ASSEMBLYAI_API_KEY` | — | **Required.** AssemblyAI API key. |
| `ASSEMBLYAI_LANGUAGE` | `en` | Transcription language. |
| `ASSEMBLYAI_LLM_MODEL` | `qwen3-32B` | LLM Gateway model for the minutes (e.g. `claude-sonnet-4-5-20250929`, `gemini-2.5-flash`, `gpt-5-mini`). |
| `AUTH_USERS_B64` | — | **Required (multi-user).** Base64-encoded JSON array of users, each `{ "id", "hashB64" }` — `id` is the user's data subfolder, `hashB64` the base64 bcrypt hash of that user's password. |
| `AUTH_PASSWORD_HASH_B64` | — | Single-user fallback, used **only** when `AUTH_USERS_B64` is not set (maps to a default user). |
| `AUTH_SECRET` | — | **Required.** Random secret used to sign the session cookie. |
| `SCRIBA_DATA_DIR` | `./data` | Root folder where meetings are stored, **one subfolder per user** (`<dir>/<user>/`, JSON + Markdown + Opus). In production point it outside `.next`. |
| `FFMPEG_PATH` | `ffmpeg` | Path to the ffmpeg binary used to transcode the audio to Opus. |
| `ASSEMBLYAI_STREAMING_MODEL` | `universal-3-6-pro` | AssemblyAI v3 streaming model used in Live mode. |
| `DEMO_MODE` | `false` | Set `true` to enable passwordless guest sessions with isolated data subfolders. |
| `GUEST_MAX_MINUTES` | `15` | Max live recording duration (minutes) for guest sessions. |
| `GUEST_MAX_MEETINGS` | `10` | Max stored meetings per guest session. |
| `GUEST_TTL_HOURS` | `24` | Hours of inactivity before expired guest folders are cleaned up. |
| `RATE_LIMIT_WINDOW_MS` | `60000` | Sliding window (ms) for token minting and meeting creation rate limits. |
| `RATE_LIMIT_TOKEN_MAX` | `20` | Max `/api/live/token` requests per window per session/IP. |
| `RATE_LIMIT_MEETING_MAX` | `10` | Max `/api/meetings` creations per window per session/IP. |
| `NEXT_PUBLIC_DEBUG_LAG` | `false` | Set `true` (or pass `?debugLag=1`) to display live transcription lag metrics. |
| `ACTION_WEBHOOK_URL` | — | Optional server-side webhook URL for sending action items (`generic`, `jira`, or `azure-devops` payload). |

### Login (password only, multi-user)

The app is protected by a **middleware** that blocks all access (pages and API routes) if you're not logged in. It only asks for a **password** — no usernames. Each configured password maps to a **user**, and the session (a signed cookie, `httpOnly`, `secure` in production) remembers who you are so that **each user only sees their own meeting history**, stored under its own subfolder in `SCRIBA_DATA_DIR`. Passwords are **never stored in plain text**: the server only holds their bcrypt *hash*.

Configure `AUTH_SECRET` and `AUTH_USERS_B64` in `.env.local`:

```bash
# One base64 bcrypt hash per user password (avoids the '$' that Next expands in .env files)
node -e "console.log(Buffer.from(require('bcryptjs').hashSync(process.argv[1],12)).toString('base64'))" 'A_USER_PASSWORD'

# Combine the users into AUTH_USERS_B64 (base64 of a JSON array)
node -e "console.log(Buffer.from(JSON.stringify([{id:'user-a',hashB64:'HASH_A'},{id:'user-b',hashB64:'HASH_B'}])).toString('base64'))"

# Random secret to sign the session cookie
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Each user's `id` is also the name of its data subfolder (`SCRIBA_DATA_DIR/<id>/`), created automatically on first use. To add or remove a user, or change a password, regenerate `AUTH_USERS_B64` and restart the app. The session lasts 7 days; the **Log out** button ends it.

> A single-user setup still works with `AUTH_PASSWORD_HASH_B64` alone — it's used as a fallback only when `AUTH_USERS_B64` is absent.

> The hashes are stored in **base64** on purpose: the bcrypt format (`$2a$...`) contains `$` characters that Next expands inside `.env` files, corrupting the value. Base64 has no conflicting characters.

### Getting the key and controlling costs

1. Create an account at [assemblyai.com](https://www.assemblyai.com) and open the **Dashboard**.
2. Copy your **API key** into `.env.local` as `ASSEMBLYAI_API_KEY`.
3. **Add a payment method** (pay-as-you-go). Transcription works on the free tier, but the **LLM Gateway** (used for the minutes) requires billing enabled — otherwise `/api/acta` returns a `401` "does not have access to LLM Gateway".
4. AssemblyAI works on **prepaid credit**: load a fixed amount (e.g. $10) and, when it runs out, calls stop — so there are no surprise bills (keep auto-refill off for a hard cap).
5. Extra control on the app side: the **duration selector** caps the minutes per meeting and therefore the cost.

Rough cost with `claude-haiku-4-5-20251001` for the minutes: **~$0.38 for a 2-hour meeting** — transcription + diarization is the bulk (~$0.34) and the minutes add only a few cents (~$0.04 for ~30k input + ~1.5k output tokens at $1 / $5 per 1M). With a cheaper model like `qwen3-32B` the minutes are a fraction of a cent (total ~$0.35).

## Structure

```
public/
  worklets/pcm-worklet.js   # AudioWorklet: Float32 -> PCM16 16 kHz mono
src/
  middleware.ts             # auth, DEMO_MODE guest sessions & /share exemptions
  app/
    page.tsx                # main flow: batch + live recorder + history + viewer
    login/page.tsx          # password login screen
    about/page.tsx          # attribution & credits page
    share/[token]/page.tsx  # public read-only shared notes page (noindex)
    layout.tsx  globals.css  robots.ts
    api/
      live/token/route.ts                # POST mint short-lived streaming token
      meetings/route.ts                  # GET list · POST audio or live meeting
      meetings/[id]/route.ts             # GET / DELETE meeting
      meetings/[id]/utterances/route.ts  # GET / POST batched live utterances
      meetings/[id]/stop/route.ts        # POST finalize + auto-generate notes
      meetings/[id]/share/route.ts       # POST create / DELETE revoke share link
      meetings/[id]/bookmarks/route.ts   # POST add live highlight bookmark
      meetings/[id]/ask/route.ts         # POST Q&A over transcript
      meetings/[id]/webhook/route.ts     # POST action items to Jira/ADO/webhook
      meetings/[id]/transcribe/route.ts  # POST start · GET check (batch)
      meetings/[id]/acta/route.ts        # POST generate minutes (batch)
      meetings/[id]/audio/route.ts       # stream Opus audio (Range/seek)
      share/[token]/route.ts             # GET public read-only JSON
      login/route.ts  logout/route.ts  me/route.ts
  components/
    LiveRecorder.tsx        # dual-stream mic + tab recorder, language & bookmarks
    LiveTranscript.tsx      # partial-in-place + timestamped finals
    Recorder.tsx            # toggle button + timer
    DurationSelector.tsx    # max-duration radios
    SpeakerSelector.tsx     # participant-count hint
    CollapsibleSection.tsx  # expand/collapse wrapper
    ActaView.tsx            # MeetingView: notes/acta, bookmarks, Q&A, webhook, share
    AudioPlayer.tsx         # custom canvas waveform player (seekable)
    HistorySidebar.tsx      # left history list with status
    ThemeToggle.tsx  ProcessingWarning.tsx
  hooks/
    useLiveTranscription.ts # AssemblyAI v3 WebSocket streaming + reconnect + lag
    useRecorder.ts          # batch MediaRecorder capture
    useWakeLock.ts          # keep screen awake during processing
  lib/
    assemblyai.ts           # streaming tokens, batch STT, LLM Gateway
    acta.ts                 # minutes/notes/Q&A prompts + JSON parsing/repair
    audio.ts                # ffmpeg -> Opus transcode + waveform peaks
    store.ts                # per-user storage + shares.json + guest TTL cleanup
    demo.ts                 # DEMO_MODE caps & sliding-window rate limiter
    languages.ts            # supported streaming languages
    utterances.ts           # utterance validation helpers
    pricing.ts              # per-meeting cost estimate (EUR)
    auth.ts                 # signed session cookie (HMAC-SHA256)
    api.ts                  # typed client fetch helpers
    types.ts  format.ts     # shared types, timestamps, Markdown, download
tests/
  core.test.ts              # unit tests for formatting, parsing, shares, middleware
```

## Deploying to a server (Node, e.g. CloudPanel)

The app is meant to run on a **long-running Node server** (not serverless). Each step is its own request: saving the audio, starting the transcription (returns quickly with a job id), polling `/api/meetings/[id]/transcribe` until AssemblyAI finishes, and generating the minutes. The audio is uploaded as a **raw binary body** (not multipart) to be robust with long recordings.

### Automatic deployment (GitHub Actions)

The repo ships a workflow at `.github/workflows/deploy.yml` that, on every push to `main` (or run manually via *Actions → Run workflow*), connects to the server over SSH and runs `deploy.sh`:

```yaml
git fetch --all
git reset --hard origin/main
bash deploy.sh
```

For this to work the server directory must be a **git checkout** of the repo (not files uploaded by SFTP), keeping `.env.local` and `data/` — both git-ignored — so config and history survive every deploy. Configure these **repository secrets** (Settings → Secrets and variables → Actions): `SSH_HOST` (server IP or bare domain, no `https://`), `SSH_USER`, `SSH_PORT`, `SSH_KEY` (a dedicated deploy private key whose public part is in the server's `~/.ssh/authorized_keys`) and `PROJECT_DIR`. The workflow itself contains **no secrets**, so it's safe in a public repo. See `DEPLOY.md` for the full step-by-step.

### Compact build (standalone output + PM2)

With `output: "standalone"` (already set in `next.config.mjs`), Next bundles only what's needed to run (~30 MB instead of the ~370 MB of `node_modules`).

```bash
npm install
npm run build
cp -r .next/static .next/standalone/.next/static
cp .env.local .next/standalone/.env.local
rm -rf node_modules .next/cache        # optional: free up space
pm2 start ecosystem.config.js          # starts the bundled server.js
pm2 save
```

`ecosystem.config.js` already points to `.next/standalone/server.js`, with `PORT=3000` (adjust it to the CloudPanel App Port) and `HOSTNAME=0.0.0.0`. Sensitive values (keys, hash, secret) are read from the `.env.local` you copied into `.next/standalone/`.

Things to configure:

- **HTTPS is mandatory.** Without a secure connection, browsers (especially Safari on iPhone) **block the microphone**. Add a certificate (e.g. Let's Encrypt).
- **Three body-size limits must all be raised** or large uploads (long recordings, imported files) get truncated or rejected:
  1. **nginx** reverse proxy — otherwise a big upload is rejected with `413`:

     ```nginx
     client_max_body_size 200M;
     proxy_read_timeout 300s;
     proxy_send_timeout 300s;
     ```
  2. **Next.js** — the request body passes through the auth middleware, which Next buffers with a **default 10 MB limit** that **silently truncates** the body (you get only the first 10 MB). Raised in `next.config.mjs`:

     ```js
     experimental: { proxyClientMaxBodySize: "200mb" }
     // Next < 16.2.12 uses `middlewareClientMaxBodySize`
     ```
  3. **PM2** `max_memory_restart` — a large upload is buffered in memory, so a low cap (e.g. `500M`) makes PM2 **restart the process mid-transcode**. Set to `1G` in `ecosystem.config.js`.

- Start it with PM2 using the bundled server (`pm2 start ecosystem.config.js`), ideally with boot persistence.

## Using it from an iPhone (Safari)

- Safari records in `mp4/aac` (not webm); the app handles it automatically (the server transcodes to Opus regardless).
- **Long recordings** are captured with a `timeslice` so the `MediaRecorder` flushes chunks every few seconds instead of buffering everything until you stop (a safeguard against the recorder's internal buffer on iOS). Note: the main cause of truncated long recordings/imports turned out to be the **server body-size limits** above (Next's 10 MB default), not the recorder.
- During any processing step the app requests a **Wake Lock** (acquired inside the button tap, as iOS requires) to keep the screen on, and re-acquires it when the tab becomes visible again (listening to the sentinel's `release` event). Even so, **do not lock the phone or switch apps** while recording or processing: iOS suspends the page, which can pause capture and drop the wake lock. Thanks to the three-step flow, if this happens the already-completed steps are safe, and the transcription step resumes on its own when you reopen the meeting.

## Notes and limits

- **Audio archive:** each meeting's audio is **always transcoded to Opus (mono, 16 kHz, 32 kbps)** and stored next to the minutes, playable/downloadable from the history. This requires **`ffmpeg`** on the server (`apt install ffmpeg`): the save endpoint transcodes on upload and, if ffmpeg is missing or the transcode fails, returns an error instead of storing a non-Opus file (the client can then retry). The local download used as a backup is the browser's native recording (webm or m4a/mp4, recorded at **48 kbps** to keep uploads small), which the **Import** button re-transcodes to Opus.
- **History persistence:** meetings are stored on disk under `SCRIBA_DATA_DIR`, in a **per-user subfolder** (`<dir>/<user>/`) created automatically on first use, so each user's history stays separate. In production (standalone build) point it **outside `.next`** or the history is wiped on every deploy. See `DEPLOY.md`.
- **Diarization** returns generic labels (`Speaker A`, `B`…). If someone says their name during the meeting, the LLM tries to map it to the real name. The participant selector is an **upper bound**, not an exact count — audio quality (mic distance, cross-talk) is the main driver of accuracy.
- Recording stops automatically when the chosen maximum duration is reached.
- The transcription step polls for up to 40 min and is **resumable**: closing the app doesn't lose it (the job runs on AssemblyAI; reopening the meeting picks up the result). In practice, 2 hours of audio are transcribed in a few minutes.
- **Cost figures are approximate**: transcription is estimated from the audio duration at the rates in `src/lib/pricing.ts` (adjust if your account's rates differ); the minutes cost uses the LLM's real token usage.

## License

This project is available under a custom noncommercial software license based on the principles of the PolyForm Noncommercial License 1.0.0.

You may:

- download and use the application for noncommercial purposes;
- inspect and study its source code;
- modify it;
- create forks and derivative works;
- redistribute original or modified versions for noncommercial purposes.

You may not:

- sell the application or a modified version;
- charge users for access to it;
- offer it as a paid hosted service;
- include it in a commercial product or service;
- otherwise exploit it commercially without prior written permission.

### Attribution requirement

All copies, forks, modifications, and derivative works must retain the following attribution:

> Original project by Carles Melgarejo Vila

This attribution must remain visible in the application’s **About section or equivalent credits page**.

Modified versions must clearly identify their changes and must not imply that they are official versions maintained or endorsed by the original author.

See [`LICENSE.md`](./LICENSE.md) and [`NOTICE.md`](./NOTICE.md) for the complete terms.

### Commercial licensing

Commercial use requires a separate written license from Carles Melgarejo Vila.

