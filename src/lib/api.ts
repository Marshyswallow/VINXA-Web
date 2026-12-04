import type { Meeting, MeetingSummary, ShareInfo, Utterance } from "./types";

async function jsonOrThrow<T>(res: Response, fallback: string): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? fallback);
  return data as T;
}

/** Pas 1: puja l'àudio gravat (cos binari cru) i el desa com a nova reunió. */
export async function saveAudioMeeting(
  blob: Blob,
  speakers?: number,
  durationSec?: number
): Promise<Meeting> {
  const params = new URLSearchParams();
  if (speakers && speakers >= 2) params.set("speakers", String(speakers));
  if (durationSec && durationSec > 0)
    params.set("duration", String(durationSec));
  const query = params.toString() ? `?${params.toString()}` : "";
  const res = await fetch(`/api/meetings${query}`, {
    method: "POST",
    headers: { "Content-Type": blob.type || "application/octet-stream" },
    body: blob,
  });
  const data = await jsonOrThrow<{ meeting: Meeting }>(
    res,
    "Could not save audio"
  );
  return data.meeting;
}

/** Pas 2 (inici): encua la transcripció. */
export async function startTranscription(id: string): Promise<Meeting> {
  const res = await fetch(`/api/meetings/${id}/transcribe`, { method: "POST" });
  const data = await jsonOrThrow<{ meeting: Meeting }>(
    res,
    "Could not start transcription"
  );
  return data.meeting;
}

/** Pas 2 (comprovació): consulta l'estat i, si està llest, desa la transcripció. */
export async function checkTranscription(
  id: string
): Promise<{ status: string; meeting: Meeting; error?: string }> {
  const res = await fetch(`/api/meetings/${id}/transcribe`);
  return jsonOrThrow(res, "Could not check transcription status");
}

/** Pas opcional: neteja/corregeix la transcripció amb l'LLM. */
export async function cleanTranscript(id: string): Promise<Meeting> {
  const res = await fetch(`/api/meetings/${id}/clean`, { method: "POST" });
  const data = await jsonOrThrow<{ meeting: Meeting }>(
    res,
    "No s'ha pogut netejar la transcripció"
  );
  return data.meeting;
}

/** Pas 3: genera l'acta a partir de la transcripció. */
export async function generateActa(id: string): Promise<Meeting> {
  const res = await fetch(`/api/meetings/${id}/acta`, { method: "POST" });
  const data = await jsonOrThrow<{ meeting: Meeting }>(
    res,
    "Could not generate minutes"
  );
  return data.meeting;
}

export async function listMeetings(): Promise<MeetingSummary[]> {
  const res = await fetch("/api/meetings");
  const data = await jsonOrThrow<{ meetings: MeetingSummary[] }>(
    res,
    "Error carregant l'històric"
  );
  return data.meetings;
}

export async function getMeeting(id: string): Promise<Meeting> {
  const res = await fetch(`/api/meetings/${id}`);
  const data = await jsonOrThrow<{ meeting: Meeting }>(res, "Reunió no trobada");
  return data.meeting;
}

export interface SessionInfo {
  uid: string | null;
  isGuest: boolean;
  guestMaxMinutes: number | null;
}

export async function getSessionInfo(): Promise<SessionInfo> {
  try {
    const res = await fetch("/api/me");
    if (!res.ok) return { uid: null, isGuest: false, guestMaxMinutes: null };
    return (await res.json()) as SessionInfo;
  } catch {
    return { uid: null, isGuest: false, guestMaxMinutes: null };
  }
}

/** Nom de l'usuari de la sessió (capitalitzat), o null si no n'hi ha. */
export async function getCurrentUser(): Promise<string | null> {
  const { uid, isGuest } = await getSessionInfo();
  if (!uid) return null;
  if (isGuest) return "Demo Guest";
  return uid.charAt(0).toUpperCase() + uid.slice(1);
}

export async function deleteMeeting(id: string): Promise<void> {
  const res = await fetch(`/api/meetings/${id}`, { method: "DELETE" });
  await jsonOrThrow(res, "No s'ha pogut esborrar");
}

/** Crea una reunió en directe buida per anar-hi desant intervencions. */
export async function createLiveMeeting(): Promise<Meeting> {
  const res = await fetch("/api/meetings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "live" }),
  });
  const data = await jsonOrThrow<{ meeting: Meeting }>(
    res,
    "Could not create live meeting"
  );
  return data.meeting;
}

/** Afegeix intervencions en directe a una reunió existent. */
export async function appendUtterances(
  id: string,
  utterances: Utterance[]
): Promise<Meeting> {
  const res = await fetch(`/api/meetings/${id}/utterances`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ utterances }),
  });
  const data = await jsonOrThrow<{ meeting: Meeting }>(
    res,
    "No s'han pogut desar les intervencions"
  );
  return data.meeting;
}

/** Finalitza una reunió en directe, desa les darreres intervencions i genera notes. */
export async function stopLiveMeeting(
  id: string,
  utterances: Utterance[] = [],
  language?: string
): Promise<Meeting> {
  const res = await fetch(`/api/meetings/${id}/stop`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ utterances, language }),
  });
  const data = await jsonOrThrow<{ meeting: Meeting }>(
    res,
    "Could not generate notes"
  );
  return data.meeting;
}

/** Crea (o recupera) l'enllaç públic de només lectura d'una reunió. */
export async function createShareLink(id: string): Promise<ShareInfo> {
  const res = await fetch(`/api/meetings/${id}/share`, { method: "POST" });
  const data = await jsonOrThrow<{ share: ShareInfo }>(
    res,
    "No s'ha pogut crear l'enllaç compartit"
  );
  return data.share;
}

/** Revoca l'enllaç públic d'una reunió. */
export async function revokeShareLink(id: string): Promise<void> {
  const res = await fetch(`/api/meetings/${id}/share`, { method: "DELETE" });
  await jsonOrThrow(res, "No s'ha pogut revocar l'enllaç");
}

/** Afegeix un marcador (highlight) a una reunió. */
export async function addBookmark(
  id: string,
  atMs: number,
  label?: string
): Promise<Meeting> {
  const res = await fetch(`/api/meetings/${id}/bookmarks`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ atMs, label }),
  });
  const data = await jsonOrThrow<{ meeting: Meeting }>(
    res,
    "No s'ha pogut desar el marcador"
  );
  return data.meeting;
}

/** Fa una pregunta sobre el contingut d'una reunió. */
export async function askMeetingQuestion(
  id: string,
  question: string
): Promise<string> {
  const res = await fetch(`/api/meetings/${id}/ask`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question }),
  });
  const data = await jsonOrThrow<{ answer: string }>(
    res,
    "No s'ha pogut respondre la pregunta"
  );
  return data.answer;
}

/** Envia les tasques de la reunió al webhook configurat al servidor. */
export async function sendActionItemsWebhook(
  id: string,
  target: "generic" | "jira" | "azure-devops" = "generic"
): Promise<{ count: number }> {
  const res = await fetch(`/api/meetings/${id}/webhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ target }),
  });
  return jsonOrThrow<{ count: number }>(
    res,
    "No s'han pogut enviar les tasques al webhook"
  );
}
