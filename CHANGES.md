# Changes from Original ScribaAI

> Required Notice: Original project by Carles Melgarejo Vila. Copyright © 2026 Carles Melgarejo Vila.

This modified version extends **ScribaAI** into a live meeting notes web application while keeping the original batch record → upload → transcribe → minutes workflow intact. This is **not** an official version maintained or endorsed by the original author.

## Summary of New Features

1. **Live Mic & Tab Audio Streaming (Phases 1–2)**
   - Added `POST /api/live/token` (`src/app/api/live/token/route.ts` and `createStreamingToken` in `src/lib/assemblyai.ts`) to mint short-lived AssemblyAI v3 streaming tokens server-side.
   - Extended `useLiveTranscription` (`src/hooks/useLiveTranscription.ts`) and `LiveRecorder` (`src/components/LiveRecorder.tsx`) to support dual-stream capture (`getUserMedia` as `"You"` + `getDisplayMedia` tab audio as `"Them"`) synchronized to a shared `performance.now()` clock, missing-tab-audio detection, graceful `track.onended` stop, and optional lag debug readout (`NEXT_PUBLIC_DEBUG_LAG` / `?debugLag=1`).

2. **Incremental Persistence & Timestamps (Phase 3)**
   - Added `mode: "live"` meeting creation (`POST /api/meetings` JSON) and `GET/POST /api/meetings/[id]/utterances` (`src/app/api/meetings/[id]/utterances/route.ts`).
   - Updated `src/lib/format.ts` and `src/components/ActaView.tsx` to display and export `[mm:ss]` / `[hh:mm:ss]` timestamps.

3. **Automatic Notes on Stop (Phase 4)**
   - Added `POST /api/meetings/[id]/stop` (`src/app/api/meetings/[id]/stop/route.ts`) and `generateNotes` (`src/lib/acta.ts`) to automatically generate `{ summary, decisions, actionItems }` in the meeting's language without inventing owners or due dates.

4. **Read-Only Share Links (Phase 5)**
   - Added `POST/DELETE /api/meetings/[id]/share` (`src/app/api/meetings/[id]/share/route.ts`), `GET /api/share/[token]` (`src/app/api/share/[token]/route.ts`), and public read-only `/share/[token]` (`src/app/share/[token]/page.tsx`) with `noindex` headers and token-revocation support.

5. **Demo / Guest Mode & Hardening (Phases 6–7)**
   - Added `src/lib/demo.ts` and middleware guest session issuance when `DEMO_MODE=true`, with rate limiting, meeting caps, live duration caps, and automatic cleanup of expired guest data (`cleanupOldGuests` in `src/lib/store.ts`).
   - Added `/about` credits page (`src/app/about/page.tsx`) with required attribution and unit tests (`tests/core.test.ts`).
