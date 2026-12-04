import { promises as fs } from "fs";
import path from "path";
import crypto from "crypto";
import type {
  Acta,
  Bookmark,
  Meeting,
  MeetingSummary,
  PublicSharedMeeting,
  ShareInfo,
  Utterance,
} from "./types";
import { meetingStatus, displayUtterances } from "./types";
import { actaToMarkdown, notesToMarkdown } from "./format";
import { extractPeaks } from "./audio";

// Carpeta persistent de dades. En producció (standalone) cal apuntar-la
// FORA de .next amb SCRIBA_DATA_DIR perquè no es perdi en cada build.
// Cada usuari té el seu subdirectori: DATA_DIR/<userId>/.
const DATA_DIR =
  process.env.SCRIBA_DATA_DIR ?? path.join(process.cwd(), "data");

const safeId = (id: string) => /^[\w-]+$/.test(id);
const safeUser = (u: string) => /^[\w-]+$/.test(u);
const safeToken = (t: string) => /^[A-Za-z0-9_-]{32,128}$/.test(t);
const SHARES_INDEX = path.join(DATA_DIR, "shares.json");

/** Carpeta de dades d'un usuari. */
function userDir(userId: string): string {
  return path.join(DATA_DIR, safeUser(userId) ? userId : "carles");
}

async function ensureDir(userId: string): Promise<string> {
  const dir = userDir(userId);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

function newId(): string {
  const d = new Date();
  const stamp = d.toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const rand = Math.random().toString(36).slice(2, 7);
  return `${stamp}_${rand}`;
}

/** Normalitza una reunió llegida del disc (compatibilitat amb dades antigues). */
function normalize(raw: unknown): Meeting {
  const m = (raw ?? {}) as Partial<Meeting> & { acta?: Acta | null };
  return {
    id: m.id ?? "",
    mode: m.mode ?? "batch",
    createdAt: m.createdAt ?? new Date().toISOString(),
    title: m.title ?? m.acta?.titol ?? "",
    hasAudio: !!m.hasAudio,
    transcriptId: m.transcriptId,
    speakers: m.speakers,
    durationSec: m.durationSec,
    peaks: m.peaks,
    llm: m.llm,
    cleanLlm: m.cleanLlm,
    utterances: Array.isArray(m.utterances) ? m.utterances : [],
    cleanedUtterances: Array.isArray(m.cleanedUtterances)
      ? m.cleanedUtterances
      : undefined,
    acta: m.acta ?? null,
    notes: m.notes,
    bookmarks: Array.isArray(m.bookmarks) ? m.bookmarks : undefined,
    share: m.share ?? null,
  };
}

async function writeMeeting(userId: string, meeting: Meeting): Promise<void> {
  const dir = userDir(userId);
  await fs.writeFile(
    path.join(dir, `${meeting.id}.json`),
    JSON.stringify(meeting, null, 2),
    "utf8"
  );
  // Markdown conservable quan hi ha acta o notes.
  if (meeting.acta) {
    await fs.writeFile(
      path.join(dir, `${meeting.id}.md`),
      actaToMarkdown(meeting.acta, displayUtterances(meeting)),
      "utf8"
    );
  } else if (meeting.notes) {
    await fs.writeFile(
      path.join(dir, `${meeting.id}.md`),
      notesToMarkdown(
        meeting.notes,
        displayUtterances(meeting),
        meeting.title || undefined
      ),
      "utf8"
    );
  }
}

/** Crea una reunió amb només l'àudio (pas 1). */
export async function createAudioMeeting(
  userId: string,
  opus: Buffer,
  speakers?: number,
  durationSec?: number
): Promise<Meeting> {
  const dir = await ensureDir(userId);
  const id = newId();
  const hasAudio = opus.length > 0;
  let peaks: number[] | undefined;
  if (hasAudio) {
    await fs.writeFile(path.join(dir, `${id}.opus`), opus);
    peaks = (await extractPeaks(opus)) ?? undefined;
  }
  const meeting: Meeting = {
    id,
    mode: "batch",
    createdAt: new Date().toISOString(),
    title: "",
    hasAudio,
    speakers,
    durationSec,
    peaks,
    utterances: [],
    acta: null,
  };
  await writeMeeting(userId, meeting);
  return meeting;
}

/** Crea una reunió en directe buida (sense àudio previ). */
export async function createLiveMeeting(userId: string): Promise<Meeting> {
  await ensureDir(userId);
  const meeting: Meeting = {
    id: newId(),
    mode: "live",
    createdAt: new Date().toISOString(),
    title: "",
    hasAudio: false,
    utterances: [],
    acta: null,
  };
  await writeMeeting(userId, meeting);
  return meeting;
}

/** Afegeix intervencions en directe deduplicant per id i ordenant per startMs. */
export async function appendMeetingUtterances(
  userId: string,
  id: string,
  incoming: Utterance[]
): Promise<Meeting | null> {
  const current = await getMeeting(userId, id);
  if (!current) return null;

  const seen = new Set(
    current.utterances.map((u) => u.id).filter((v): v is string => !!v)
  );
  const merged = [...current.utterances];
  for (const u of incoming) {
    if (u.id && seen.has(u.id)) continue;
    if (u.id) seen.add(u.id);
    merged.push(u);
  }
  merged.sort(
    (a, b) =>
      (a.startMs ?? 0) - (b.startMs ?? 0) || (a.endMs ?? 0) - (b.endMs ?? 0)
  );

  const updated: Meeting = { ...current, utterances: merged };
  await writeMeeting(userId, updated);
  return updated;
}

/** Afegeix un marcador (highlight) ordenat cronològicament. */
export async function addMeetingBookmark(
  userId: string,
  id: string,
  bookmark: Bookmark
): Promise<Meeting | null> {
  const current = await getMeeting(userId, id);
  if (!current) return null;
  const existing = current.bookmarks ?? [];
  if (existing.some((b) => b.id === bookmark.id)) return current;
  const bookmarks = [...existing, bookmark].sort((a, b) => a.atMs - b.atMs);
  return updateMeeting(userId, id, { bookmarks });
}

export async function getMeeting(
  userId: string,
  id: string
): Promise<Meeting | null> {
  if (!safeId(id)) return null;
  try {
    const raw = await fs.readFile(
      path.join(userDir(userId), `${id}.json`),
      "utf8"
    );
    return normalize(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** Aplica canvis a una reunió i la torna a desar. */
export async function updateMeeting(
  userId: string,
  id: string,
  patch: Partial<Meeting>
): Promise<Meeting | null> {
  const current = await getMeeting(userId, id);
  if (!current) return null;
  const updated: Meeting = { ...current, ...patch };
  if (updated.acta && !patch.title && !current.title) {
    updated.title = updated.acta.titol;
  }
  await writeMeeting(userId, updated);
  return updated;
}

export async function listMeetings(userId: string): Promise<MeetingSummary[]> {
  const dir = await ensureDir(userId);
  const files = (await fs.readdir(dir)).filter((f) => f.endsWith(".json"));
  const meetings: MeetingSummary[] = [];
  for (const file of files) {
    try {
      const raw = await fs.readFile(path.join(dir, file), "utf8");
      const m = normalize(JSON.parse(raw));
      meetings.push({
        id: m.id,
        createdAt: m.createdAt,
        title: m.title || m.acta?.titol || "",
        status: meetingStatus(m),
        hasAudio: m.hasAudio,
      });
    } catch {
      // ignora fitxers malformats
    }
  }
  return meetings.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function deleteMeeting(
  userId: string,
  id: string
): Promise<boolean> {
  if (!safeId(id)) return false;
  const existing = await getMeeting(userId, id);
  if (existing?.share?.token) {
    await removeShareToken(existing.share.token);
  }
  const dir = userDir(userId);
  let removed = false;
  for (const ext of ["json", "md", "opus"]) {
    try {
      await fs.unlink(path.join(dir, `${id}.${ext}`));
      removed = true;
    } catch {
      // el fitxer pot no existir
    }
  }
  return removed;
}

/** Bytes de l'àudio d'una reunió (per pujar-lo a AssemblyAI). */
export async function readMeetingAudio(
  userId: string,
  id: string
): Promise<Buffer | null> {
  if (!safeId(id)) return null;
  try {
    return await fs.readFile(path.join(userDir(userId), `${id}.opus`));
  } catch {
    return null;
  }
}

/** Ruta del fitxer d'àudio d'una reunió, si existeix. */
export async function getMeetingAudioPath(
  userId: string,
  id: string
): Promise<string | null> {
  if (!safeId(id)) return null;
  const p = path.join(userDir(userId), `${id}.opus`);
  try {
    await fs.access(p);
    return p;
  } catch {
    return null;
  }
}

type ShareIndexEntry = { userId: string; meetingId: string };
type ShareIndex = Record<string, ShareIndexEntry>;

async function readSharesIndex(): Promise<ShareIndex> {
  try {
    const raw = await fs.readFile(SHARES_INDEX, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as ShareIndex) : {};
  } catch {
    return {};
  }
}

async function writeSharesIndex(index: ShareIndex): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(SHARES_INDEX, JSON.stringify(index, null, 2), "utf8");
}

async function removeShareToken(token: string): Promise<void> {
  const index = await readSharesIndex();
  if (token in index) {
    delete index[token];
    await writeSharesIndex(index);
  }
}

/** Crea (o retorna l'actiu) un enllaç públic de només lectura per a una reunió. */
export async function createShareLink(
  userId: string,
  meetingId: string
): Promise<ShareInfo | null> {
  const meeting = await getMeeting(userId, meetingId);
  if (!meeting) return null;

  if (meeting.share && !meeting.share.revoked && safeToken(meeting.share.token)) {
    return meeting.share;
  }

  const token = crypto.randomBytes(32).toString("base64url");
  const share: ShareInfo = {
    token,
    createdAt: new Date().toISOString(),
    revoked: false,
  };

  const index = await readSharesIndex();
  if (meeting.share?.token) {
    delete index[meeting.share.token];
  }
  index[token] = { userId: safeUser(userId) ? userId : "carles", meetingId };
  await writeSharesIndex(index);

  await updateMeeting(userId, meetingId, { share });
  return share;
}

/** Revoca l'enllaç públic d'una reunió (propietari). */
export async function revokeShareLink(
  userId: string,
  meetingId: string
): Promise<boolean> {
  const meeting = await getMeeting(userId, meetingId);
  if (!meeting) return false;

  if (meeting.share?.token) {
    await removeShareToken(meeting.share.token);
  }
  const share: ShareInfo | null = meeting.share
    ? { ...meeting.share, revoked: true }
    : null;
  await updateMeeting(userId, meetingId, { share });
  return true;
}

/** Cerca una reunió compartida per token; retorna només camps públics segurs. */
export async function getSharedMeetingByToken(
  token: string
): Promise<PublicSharedMeeting | null> {
  if (!safeToken(token)) return null;
  const index = await readSharesIndex();
  const entry = index[token];
  if (!entry || !safeUser(entry.userId) || !safeId(entry.meetingId)) {
    return null;
  }
  const meeting = await getMeeting(entry.userId, entry.meetingId);
  if (
    !meeting ||
    !meeting.share ||
    meeting.share.revoked ||
    meeting.share.token !== token
  ) {
    return null;
  }

  return {
    title: meeting.title || meeting.acta?.titol || "Meeting Notes",
    createdAt: meeting.createdAt,
    notes: meeting.notes ?? null,
    acta: meeting.acta ?? null,
    utterances: displayUtterances(meeting),
  };
}

let lastGuestCleanupAt = 0;

/** Elimina carpetes de convidats antics (`guest_*`) un cop superat el TTL. */
export async function cleanupOldGuests(ttlMs: number): Promise<void> {
  const now = Date.now();
  if (now - lastGuestCleanupAt < 10 * 60 * 1000) return;
  lastGuestCleanupAt = now;

  let entries: import("fs").Dirent[];
  try {
    entries = await fs.readdir(DATA_DIR, { withFileTypes: true });
  } catch {
    return;
  }

  const cutoff = now - ttlMs;
  const expiredUsers = new Set<string>();

  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith("guest_")) continue;
    const dir = path.join(DATA_DIR, entry.name);
    try {
      const files = await fs.readdir(dir);
      let newest = (await fs.stat(dir)).mtimeMs;
      for (const file of files) {
        const st = await fs.stat(path.join(dir, file));
        if (st.mtimeMs > newest) newest = st.mtimeMs;
      }
      if (newest < cutoff) {
        await fs.rm(dir, { recursive: true, force: true });
        expiredUsers.add(entry.name);
      }
    } catch {
      // ignora errors puntuals de lectura/esborrat
    }
  }

  if (expiredUsers.size > 0) {
    const index = await readSharesIndex();
    let changed = false;
    for (const [token, val] of Object.entries(index)) {
      if (expiredUsers.has(val.userId)) {
        delete index[token];
        changed = true;
      }
    }
    if (changed) await writeSharesIndex(index);
  }
}
