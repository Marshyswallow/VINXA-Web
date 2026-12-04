import type { Utterance, UtteranceSource } from "./types";

const VALID_SOURCES = new Set<UtteranceSource>(["mic", "tab", "batch"]);
const MAX_BATCH = 500;

export const VALID_MEETING_ID = /^[\w-]+$/;

/** Valida i normalitza un lot d'intervencions rebudes del client. */
export function sanitizeUtterances(raw: unknown): Utterance[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_BATCH) return null;
  const out: Utterance[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") return null;
    const r = item as Record<string, unknown>;
    const text = typeof r.text === "string" ? r.text.trim() : "";
    const speaker = typeof r.speaker === "string" ? r.speaker.trim() : "";
    if (!text || !speaker) return null;

    const u: Utterance = { speaker, text };
    if (typeof r.id === "string" && r.id.length > 0 && r.id.length <= 128) {
      u.id = r.id;
    }
    if (
      typeof r.source === "string" &&
      VALID_SOURCES.has(r.source as UtteranceSource)
    ) {
      u.source = r.source as UtteranceSource;
    }
    if (typeof r.startMs === "number" && Number.isFinite(r.startMs)) {
      u.startMs = Math.max(0, Math.round(r.startMs));
    }
    if (typeof r.endMs === "number" && Number.isFinite(r.endMs)) {
      u.endMs = Math.max(u.startMs ?? 0, Math.round(r.endMs));
    }
    out.push(u);
  }
  return out;
}
