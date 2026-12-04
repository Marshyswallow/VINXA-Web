export type UtteranceSource = "mic" | "tab" | "batch";

export interface Utterance {
  speaker: string;
  text: string;
  // Camps del mode en directe. Opcionals perquè les reunions antigues
  // (només speaker/text) segueixin carregant sense migració.
  id?: string;
  source?: UtteranceSource;
  startMs?: number;
  endMs?: number;
}

export interface ActionItem {
  tasca: string;
  responsable: string;
  data_limit: string;
}

export interface LiveActionItem {
  owner: string;
  task: string;
  due: string | null;
}

export interface Notes {
  summary: string;
  decisions: string[];
  actionItems: LiveActionItem[];
  language: string;
  createdAt: string;
}

export interface Acta {
  titol: string;
  participants: string[];
  resum: string;
  punts_tractats: string[];
  acords: string[];
  tasques: ActionItem[];
}

export interface TranscribeResponse {
  transcript: string;
  utterances: Utterance[];
}

export interface ActaResponse {
  acta: Acta;
}

export const DURATION_OPTIONS = [60, 90, 120, 180] as const;
export type DurationOption = (typeof DURATION_OPTIONS)[number];

// 0 = automàtic (deixa que el model ho dedueixi). La resta és un LÍMIT SUPERIOR
// de participants, no un nombre exacte (evita sobre-dividir si no parlen tots).
export const SPEAKER_OPTIONS = [0, 2, 3, 4, 5, 6, 8, 10, 15, 20] as const;
export type SpeakerOption = (typeof SPEAKER_OPTIONS)[number];

// Estats derivats (no es desen; es calculen segons què tingui la reunió):
// audio → només àudio; transcribing → transcripció en marxa; transcribed →
// transcripció feta; done → acta generada.
export type MeetingStatus = "audio" | "transcribing" | "transcribed" | "done";

export interface LlmUsage {
  model: string;
  inputTokens: number;
  outputTokens: number;
}

export interface ShareInfo {
  token: string;
  createdAt: string;
  revoked: boolean;
}

export interface Bookmark {
  id: string;
  atMs: number;
  label?: string;
}

export interface PublicSharedMeeting {
  title: string;
  createdAt: string;
  notes: Notes | null;
  acta: Acta | null;
  utterances: Utterance[];
}

export interface Meeting {
  id: string;
  mode?: "batch" | "live";
  createdAt: string;
  title: string; // etiqueta (data/hora) fins que hi ha acta
  hasAudio: boolean;
  transcriptId?: string; // id de la feina d'AssemblyAI durant la transcripció
  speakers?: number; // pista de participants triada en gravar
  durationSec?: number; // durada de l'àudio gravat (per calcular el cost)
  peaks?: number[]; // forma d'ona (envelope) per al reproductor
  llm?: LlmUsage; // ús de l'LLM en generar l'acta (per calcular el cost)
  cleanLlm?: LlmUsage; // ús de l'LLM en netejar la transcripció
  utterances: Utterance[]; // transcripció crua; buit fins que es transcriu
  cleanedUtterances?: Utterance[]; // transcripció corregida per l'LLM (opcional)
  acta: Acta | null; // null fins que es genera
  notes?: Notes; // notes automàtiques del mode en directe
  bookmarks?: Bookmark[]; // moments destacats durant el directe
  share?: ShareInfo | null; // enllaç públic de només lectura
}

export interface MeetingSummary {
  id: string;
  createdAt: string;
  title: string;
  status: MeetingStatus;
  hasAudio: boolean;
}

/** Transcripció a mostrar/usar: la corregida si existeix, si no la crua. */
export function displayUtterances(m: {
  utterances: Utterance[];
  cleanedUtterances?: Utterance[];
}): Utterance[] {
  return m.cleanedUtterances && m.cleanedUtterances.length
    ? m.cleanedUtterances
    : m.utterances;
}

/** Una acta té contingut real (no és un objecte buit d'un intent fallit). */
export function actaHasContent(a: Acta | null): a is Acta {
  return (
    !!a &&
    (!!a.resum ||
      a.participants.length > 0 ||
      a.punts_tractats.length > 0 ||
      a.acords.length > 0 ||
      a.tasques.length > 0)
  );
}

export function notesHasContent(n: Notes | null | undefined): n is Notes {
  return (
    !!n &&
    (!!n.summary || n.decisions.length > 0 || n.actionItems.length > 0)
  );
}

export function meetingStatus(m: {
  acta: Acta | null;
  notes?: Notes;
  utterances: Utterance[];
  transcriptId?: string;
}): MeetingStatus {
  if (actaHasContent(m.acta) || notesHasContent(m.notes)) return "done";
  if (m.utterances && m.utterances.length) return "transcribed";
  if (m.transcriptId) return "transcribing";
  return "audio";
}
