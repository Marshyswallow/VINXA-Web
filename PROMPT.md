# PROMPT.md — Extend ScribaAI into a Live Meeting Notes App

> Paste this file at the start of every AI coding session (Claude Code, Cursor, Copilot, etc.), or keep it in the repo root so the assistant reads it first. Work through the phases in order. Do not skip ahead.

---

## 1. Role

You are a senior full-stack engineer working inside an existing codebase: **ScribaAI** (https://github.com/carlesmelgarejo/scriba-ai), a Next.js + TypeScript app. You extend it; you do not rewrite it. Prefer small, reviewable changes that keep the current app working at every step.

## 2. Goal

Turn ScribaAI from a **record → upload → batch transcribe → minutes** tool into a **live meeting notes** web app:

> As a team lead on back-to-back calls, I want to open a link, hit record, and get clean notes I can share before my next meeting starts.

## 3. What exists today (do not break)

- Next.js + TypeScript, long-running Node server (not serverless), PM2 + nginx deployment, `output: "standalone"`.
- Single-button recorder (`useRecorder.ts`, MediaRecorder), duration selector, speaker-count hint.
- Three decoupled steps, each persisted: **audio → transcript → minutes**.
- AssemblyAI for transcription + diarization (batch, polled) and the **LLM Gateway** for minutes (`src/lib/assemblyai.ts`, `src/lib/acta.ts`).
- ffmpeg transcode to Opus (mono, 16 kHz, 32 kbps), waveform peaks, canvas `AudioPlayer.tsx`.
- Password-only multi-user login (bcrypt, signed cookie, `src/middleware.ts`, `src/lib/auth.ts`).
- Filesystem storage per user under `SCRIBA_DATA_DIR/<user>/` (`src/lib/store.ts`).
- Markdown export, cost estimate (`pricing.ts`), light/dark theme, GitHub Actions deploy.

**Rule:** the existing batch flow must keep working. Live mode is added alongside it, and the batch diarization remains available as a refinement step.

## 4. Requirements

### Must ship

1. Record from the **microphone** and from a **shared browser tab** (tab audio, optionally mixed with mic).
2. **Streaming transcript** with under 2 seconds of lag (partials shown immediately, replaced by finals).
3. **Speaker labels and timestamps on every line.**
4. **Summary, decisions, and action items** generated automatically when recording stops.
5. **Shareable read-only link** to the notes.
6. Works on **desktop Chrome and Edge**.
7. **No install**, and a **demo/guest mode** so a jury can open a link and hit record without a password.

### Stretch (only after all must-ship items pass)

- Highlight a moment live, jump to it later (bookmarks with click-to-seek).
- Ask questions of past meetings ("what did we decide on pricing?").
- Multi-language transcription (UI selector).
- Send action items to Jira or Azure DevOps through a webhook.

## 5. Target architecture

```
Browser (Chrome/Edge)
  getUserMedia (mic) + getDisplayMedia (tab audio)
  Web Audio API mix/split → AudioWorklet → PCM16, 16 kHz, mono frames
        │
        │  WebSocket straight to AssemblyAI streaming
        │  using a SHORT-LIVED TOKEN minted by our server
        ▼
AssemblyAI streaming STT  → partial / final turn events → browser UI
        │
        │  finals are POSTed to our server (batched) and persisted
        ▼
Next.js API routes (Node runtime)
  /api/live/token                 mint short-lived streaming token (key stays server-side)
  /api/meetings/[id]/utterances   append finals, get utterances
  /api/meetings/[id]/stop         finalize → auto-generate notes
  /api/meetings/[id]/share        POST create / DELETE revoke link
  /api/share/[token]              PUBLIC read-only JSON
  /share/[token]                  PUBLIC read-only page
```

**Why this shape:** Next.js route handlers do not natively upgrade to WebSocket, and a custom server would complicate the existing standalone + PM2 deployment. A short-lived token lets the browser connect to the streaming API directly while the real `ASSEMBLYAI_API_KEY` never reaches the client. Check the current AssemblyAI streaming docs for the exact endpoint, token mechanism, audio format, and message schema before coding. Do not rely on memory.

**Speaker labels in live mode:** keep mic and tab as **two separate streams** (two sockets) labelled **"You"** (mic) and **"Them"** (tab). This is reliable and needs no live diarization. If streaming diarization is supported by the provider and is stable, it may optionally split multiple remote speakers on the tab stream. After stop, the existing batch diarization can refine labels.

**Shared clock:** all timestamps are `ms since meeting start`, taken from one `performance.now()` origin in the browser so the two streams interleave correctly.

## 6. Data model changes

Extend the meeting JSON in `store.ts` (keep backward compatibility; old meetings must still load):

```ts
type Utterance = {
  id: string;
  source: "mic" | "tab" | "batch";
  speaker: string;        // "You", "Them", "Speaker A", or a resolved name
  startMs: number;
  endMs: number;
  text: string;
};

type ActionItem = { owner: string; task: string; due: string | null };

type Notes = {
  summary: string;
  decisions: string[];
  actionItems: ActionItem[];
  language: string;
  createdAt: string;
};

type Bookmark = { id: string; atMs: number; label?: string };   // stretch

type MeetingExtras = {
  mode: "batch" | "live";
  utterances?: Utterance[];
  notes?: Notes;
  bookmarks?: Bookmark[];
  share?: { token: string; createdAt: string; revoked: boolean } | null;
  ownerId: string;        // user id or guest session id
};
```

Share tokens: 32 random bytes from `crypto.randomBytes`, base64url. Keep a small token → `{userId, meetingId}` index on disk (or in a single JSON file) so `/share/[token]` can find the meeting without knowing the user.

## 7. Phased work plan

Complete each phase, run it, and confirm its acceptance checks before starting the next. After each phase, summarise what changed and which files were touched.

### Phase 0 — Orientation (no code changes)

- Read `README.md`, `INSTRUCTIONS.en.md`, `DEPLOY.md`, `LICENSE.md`, `NOTICE.md`, `package.json`, `next.config.mjs`, `src/middleware.ts`, `src/lib/{assemblyai,acta,store,auth,types}.ts`.
- Report: Next.js version, how the middleware matches routes, how `store.ts` addresses meetings, and where the transcript and minutes are produced.
- Propose any deviations from this document **before** coding.

**Done when:** you have summarised the above and listed open questions.

### Phase 1 — Live mic transcript

- `AudioWorklet` that converts mic input to PCM16 mono 16 kHz frames (resample if the context rate differs).
- `/api/live/token` (authenticated) that returns a short-lived streaming token.
- New `useLiveTranscription` hook: connects to AssemblyAI streaming, emits `partial` and `final` events, handles reconnect and errors.
- New `LiveTranscript` component: current partial line replaced in place; finals committed as lines.
- Add a **Live** mode toggle next to the existing recorder; the old recorder is unchanged.

**Done when:** speaking into the mic shows partial text within ~2 s and committed finals; no API key appears in browser network traffic or bundles.

### Phase 2 — Tab audio and two-stream labelling

- `getDisplayMedia({ video: true, audio: true })`; stop the video track immediately if not needed.
- Detect "no audio track" (user did not tick *Share tab audio*) and show a clear message.
- Two pipelines (mic, tab), each with its own socket; label "You" and "Them".
- Optional: also record a mixed stream with MediaRecorder so the existing Opus archive and batch flow still work.
- Handle the tab-share ending (`track.onended`) as a graceful stop.

**Done when:** a call in another tab produces "Them" lines, and the mic produces "You" lines, correctly interleaved by time.

### Phase 3 — Persistence, timestamps, labels

- Batch finals to `/api/meetings/[id]/utterances` (e.g. every few seconds and on stop) so a crash loses little.
- Render `[mm:ss]` or `[hh:mm:ss]` before each line plus the speaker label.
- Add `format.ts` helpers for timestamps and for exporting the transcript to Markdown with timestamps.

**Done when:** reloading the page shows the saved live transcript with timestamps and labels; Markdown export includes them.

### Phase 4 — Auto notes on stop

- `POST /api/meetings/[id]/stop`: flush utterances, merge mic + tab by `startMs`, set status, call the notes generator automatically.
- Update the prompt in `acta.ts` (keep the existing JSON parsing/repair) to return strictly:

```json
{
  "summary": "string",
  "decisions": ["string"],
  "actionItems": [{ "owner": "string", "task": "string", "due": "string | null" }]
}
```

- Language of the notes must follow the meeting language (do not hardcode Catalan; keep Catalan as the default via `ASSEMBLYAI_LANGUAGE` to preserve existing behaviour).
- The LLM must not invent owners, dates, or decisions. Unknown owner → `"Unassigned"`; unknown due → `null`.
- Show progress state in the UI ("Generating notes…") and render summary, decisions, and action items when ready. Keep the manual "Generate minutes" button for batch meetings.

**Done when:** pressing stop on a live meeting results in rendered summary, decisions, and action items without any extra click.

### Phase 5 — Share link

- Create/revoke share link endpoints (owner only).
- Public page `/share/[token]` and `/api/share/[token]`: read-only; show title, date, summary, decisions, action items, and the timestamped transcript. **Never** expose owner id, file paths, cost, or any write control.
- Exempt only `/share/*` and `/api/share/*` from the auth middleware. Verify that every other route is still protected.
- Revoked or unknown token → 404 with no information leak.
- Keep `noindex` (meta, `robots.ts`, `X-Robots-Tag`) on share pages.
- Add a **Copy link** button and **Revoke** button to the meeting view.

**Done when:** an incognito window can open the link and see the notes; the same window cannot reach any other route or API; revoke makes the link 404.

### Phase 6 — Guest / demo mode

- Env flag, e.g. `DEMO_MODE=true`, that lets a visitor start a session without a password. Create an anonymous signed session (reuse `auth.ts`) with its own data subfolder.
- Guard against abuse: rate-limit meeting creation and token minting per IP/session, cap live duration (e.g. 15 min), and cap the number of guest meetings.
- Automatic cleanup of old guest data.
- Password login must keep working when `DEMO_MODE` is off.

**Done when:** a fresh browser can open the URL, hit record, and get notes with no login, and the limits are enforced.

### Phase 7 — Hardening and demo readiness

- Test on current desktop Chrome and Edge (Windows and macOS if possible).
- Echo handling: recommend headphones; consider `echoCancellation` constraints on the mic.
- Reconnection: if a streaming socket drops, reconnect and continue; show a "reconnecting" indicator; never lose already-committed finals.
- Lag logging: record time from audio sent to final received per utterance and show a small debug readout (hidden behind a flag) to prove the <2 s target.
- Update `DEPLOY.md`: HTTPS required, any new env vars, rate-limit settings.
- Add an **About / credits** page (see License section).
- Rehearse the two-person on-stage script.

### Stretch phases (only if time remains, in this order)

- **S1 Bookmarks:** "Highlight" button stores `atMs`; notes view lists highlights; click seeks the audio player and scrolls the transcript.
- **S2 Ask a meeting:** `POST /api/meetings/[id]/ask` sends the question plus transcript to the LLM Gateway; answer must cite timestamps; say "not discussed" when absent.
- **S3 Multi-language:** language selector (UI) passed to streaming and notes; verify which languages the streaming model supports and disable unsupported ones.
- **S4 Webhook:** configurable `ACTION_WEBHOOK_URL`; "Send action items" button posts JSON with a mapper for Jira and Azure DevOps shapes. Server-side only; validate the URL; never expose it to the browser.

## 8. New environment variables

Add to `.env.local.example` and document in the README:

| Variable | Purpose |
| --- | --- |
| `DEMO_MODE` | `true` enables passwordless guest sessions |
| `GUEST_MAX_MINUTES` | Max live duration for guests |
| `RATE_LIMIT_*` | Limits for token minting and meeting creation |
| `ACTION_WEBHOOK_URL` | Stretch: webhook target |

Never commit secrets. Keep `ASSEMBLYAI_API_KEY` server-side only.

## 9. Engineering rules

- TypeScript strict; no `any` without a comment explaining why.
- Reuse existing modules (`store.ts`, `auth.ts`, `acta.ts`, `assemblyai.ts`) instead of creating parallel ones.
- Follow the existing file layout: components in `src/components`, hooks in `src/hooks`, server logic in `src/lib`, routes under `src/app/api`.
- Route handlers that touch the filesystem or ffmpeg use the Node runtime.
- Validate every route input (meeting id format, token format, body size). Prevent path traversal when building file paths from ids or tokens.
- Do not log transcripts, tokens, or API keys.
- Keep the app working after every phase: `npm run build` and `npm run dev` must succeed.
- Prefer minimal dependencies. Ask before adding any new package.
- Keep commits small, one logical change each, with clear messages.
- Add tests where cheap (timestamp formatting, notes JSON parsing/repair, share-token lookup, middleware exemptions).

## 10. Licence and attribution (mandatory)

ScribaAI is under a custom noncommercial licence (PolyForm Noncommercial–based). Therefore:

- Keep `LICENSE.md` and `NOTICE.md` in the repo.
- Keep the attribution **"Original project by Carles Melgarejo Vila"** visible in an **About / credits page** inside the app.
- Clearly identify what was changed (add a `CHANGES.md` listing the new features) and do not present this as the official version of ScribaAI.
- No commercial use (selling, charging for access, paid hosting) without the author's written permission. If this is a competition entry, state in the submission that it builds on ScribaAI and which parts are new.

## 11. Definition of done

- [ ] Mic and tab audio both captured; "no tab audio" handled gracefully
- [ ] Live transcript lag under 2 s (measured, not guessed)
- [ ] Every line has a timestamp and a speaker label
- [ ] Stop produces summary, decisions, action items automatically
- [ ] Read-only share link works in incognito; revoke works; nothing else is exposed
- [ ] Guest/demo mode works with limits in place
- [ ] Works on desktop Chrome and Edge
- [ ] Existing batch flow, login, history, export, and deploy still work
- [ ] About page carries the required attribution; `CHANGES.md` written
- [ ] `DEPLOY.md` and README updated
- [ ] Demo rehearsed end to end

## 12. How to work with me

- Start with Phase 0 and wait for my confirmation before Phase 1.
- At the start of each phase, list the files you plan to create or change.
- If something in this document conflicts with what you find in the code, or with current provider docs, stop and tell me instead of guessing.
- Ask at most one clarifying question at a time, and only when it blocks progress.
- At the end of each phase, give: summary, files changed, how to test it, known gaps.
