import { generateWithLLM, LANGUAGE } from "./assemblyai";
import { formatTimestamp } from "./format";
import type { Acta, LiveActionItem, LlmUsage, Notes, Utterance } from "./types";

const PROMPT = `Ets un assistent expert que redacta actes de reunió detallades en català a partir d'una transcripció amb interlocutors identificats (Interlocutor A, B, C...).

Instruccions:
- Analitza la transcripció de manera fidel i completa, sense inventar dades ni ometre temes rellevants.
- Si durant la reunió algú diu el seu nom, fes servir el nom real en comptes de l'etiqueta d'interlocutor (i mapa la resta de mencions d'aquell interlocutor al mateix nom).
- Atribueix les intervencions als interlocutors: als punts tractats, acords i tasques, indica QUI ho proposa, hi està d'acord o se n'encarrega, referenciant l'interlocutor o el seu nom.
- IMPORTANT: les etiquetes d'interlocutor poden ser imprecises en els canvis de torn ràpids (una mateixa intervenció pot aparèixer partida entre dos interlocutors, o una pregunta atribuïda a qui no la fa). Fes servir el context i la coherència del diàleg (preguntes i respostes, el fil de la conversa) per atribuir cada intervenció a l'interlocutor correcte, corregint mentalment aquests errors d'etiquetatge abans de redactar.
- El resum ha de ser substancial (2-4 paràgrafs): context de la reunió, temes principals, posicions dels interlocutors i conclusions.
- A "punts_tractats", detalla cada tema amb prou context (què s'ha dit, matisos, discrepàncies), no una sola frase telegràfica; menciona els interlocutors implicats.
- A "acords", recull les decisions preses i qui les impulsa.
- A "tasques", indica la tasca, el responsable (dedueix-lo de qui parla) i la data límit si es diu.
- Si algun camp no es pot determinar, deixa'l buit.

Respon NOMÉS amb un objecte JSON vàlid, sense text addicional, sense marcadors de codi i SENSE comes finals (trailing commas), amb aquesta forma exacta:
{
  "titol": "títol breu i descriptiu",
  "participants": ["Interlocutor A o nom", "..."],
  "resum": "resum executiu detallat de diversos paràgrafs",
  "punts_tractats": ["punt detallat amb context i interlocutors implicats", "..."],
  "acords": ["acord amb qui l'impulsa", "..."],
  "tasques": [{ "tasca": "descripció", "responsable": "nom o buit", "data_limit": "data o buit" }]
}`;

function labeledTranscript(utterances: Utterance[]): string {
  return utterances.map((u) => `${u.speaker}: ${u.text}`).join("\n");
}

export function extractJson(raw: string): unknown {
  let s = raw.trim().replace(/^```(?:json)?/i, "").replace(/```\s*$/, "");
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start === -1 || end === -1) return {};
  s = s.slice(start, end + 1);
  s = s.replace(/,(\s*[}\]])/g, "$1"); // comes finals
  try {
    return JSON.parse(s);
  } catch {
    try {
      return JSON.parse(s.replace(/,(\s*[\r\n]*\s*[}\]])/g, "$1"));
    } catch {
      return {};
    }
  }
}

function buildActa(raw: unknown): Acta {
  const o = (raw ?? {}) as Record<string, unknown>;
  const asStringList = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

  return {
    titol: typeof o.titol === "string" ? o.titol : "Acta de reunió",
    participants: asStringList(o.participants),
    resum: typeof o.resum === "string" ? o.resum : "",
    punts_tractats: asStringList(o.punts_tractats),
    acords: asStringList(o.acords),
    tasques: Array.isArray(o.tasques)
      ? o.tasques.map((t) => {
          const item = (t ?? {}) as Record<string, unknown>;
          return {
            tasca: typeof item.tasca === "string" ? item.tasca : "",
            responsable:
              typeof item.responsable === "string" ? item.responsable : "",
            data_limit:
              typeof item.data_limit === "string" ? item.data_limit : "",
          };
        })
      : [],
  };
}

/** Genera l'acta estructurada a partir de la transcripció per interlocutors. */
export async function generateActa(
  utterances: Utterance[]
): Promise<{ acta: Acta; usage: LlmUsage }> {
  const text = labeledTranscript(utterances);
  const result = await generateWithLLM(text, PROMPT);
  const acta = buildActa(extractJson(result.text));

  // Si l'acta ha tornat buida, la resposta del model no s'ha pogut interpretar
  // (sovint perquè s'ha truncat). Fem que falli de forma visible en comptes de
  // desar una acta buida que després sembla la transcripció.
  const isEmpty =
    !acta.resum &&
    acta.participants.length === 0 &&
    acta.punts_tractats.length === 0 &&
    acta.acords.length === 0 &&
    acta.tasques.length === 0;
  if (isEmpty) {
    const hint =
      result.finishReason === "length"
        ? "la resposta del model s'ha truncat (transcripció massa llarga)"
        : "no s'ha pogut interpretar la resposta del model";
    throw new Error(`L'acta ha tornat buida: ${hint}. Torna-ho a provar.`);
  }

  return {
    acta,
    usage: {
      model: result.model,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
    },
  };
}

function buildNotesPrompt(language: string): string {
  return `You are an expert meeting assistant. Produce concise, accurate meeting notes from the timestamped transcript below.

Rules:
- Write the notes in the meeting's language (default language code: "${language}"). If the transcript is clearly in another language, match the transcript's language.
- Be strictly faithful to the transcript. NEVER invent owners, due dates, or decisions that are not explicitly stated.
- If an action item has no clear owner, set "owner" to "Unassigned".
- If an action item has no explicit due date, set "due" to null.
- Keep "summary" clear and well-structured (1-3 paragraphs).
- List only actual decisions agreed upon in "decisions".

Respond ONLY with a valid JSON object, no extra text, no code fences, and NO trailing commas, with this exact shape:
{
  "summary": "string",
  "decisions": ["string"],
  "actionItems": [{ "owner": "string", "task": "string", "due": "string | null" }]
}`;
}

function timestampedTranscript(utterances: Utterance[]): string {
  return utterances
    .map((u) => {
      const ts =
        typeof u.startMs === "number" ? `[${formatTimestamp(u.startMs)}] ` : "";
      return `${ts}${u.speaker}: ${u.text}`;
    })
    .join("\n");
}

export function buildNotes(raw: unknown, language: string): Notes {
  const o = (raw ?? {}) as Record<string, unknown>;
  const asStringList = (v: unknown): string[] =>
    Array.isArray(v)
      ? v.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      : [];

  const actionItems: LiveActionItem[] = Array.isArray(o.actionItems)
    ? o.actionItems
        .map((t): LiveActionItem | null => {
          if (!t || typeof t !== "object") return null;
          const item = t as Record<string, unknown>;
          const task = typeof item.task === "string" ? item.task.trim() : "";
          if (!task) return null;
          const ownerRaw =
            typeof item.owner === "string" ? item.owner.trim() : "";
          const dueRaw =
            typeof item.due === "string" ? item.due.trim() : "";
          return {
            owner: ownerRaw || "Unassigned",
            task,
            due: dueRaw || null,
          };
        })
        .filter((x): x is LiveActionItem => x !== null)
    : [];

  return {
    summary: typeof o.summary === "string" ? o.summary.trim() : "",
    decisions: asStringList(o.decisions),
    actionItems,
    language,
    createdAt: new Date().toISOString(),
  };
}

/** Fallback extractiu estructurat si l'LLM Gateway no està disponible al compte. */
function buildExtractiveNotes(
  utterances: Utterance[],
  language: string
): Notes {
  const speakers = Array.from(new Set(utterances.map((u) => u.speaker)));
  const lastMs = utterances.reduce(
    (max, u) => Math.max(max, u.endMs ?? u.startMs ?? 0),
    0
  );
  const dur = lastMs > 0 ? formatTimestamp(lastMs) : null;

  const bySpeaker = new Map<string, string[]>();
  const questions: string[] = [];

  for (const u of utterances) {
    const t = u.text.trim();
    if (!t) continue;
    const list = bySpeaker.get(u.speaker) ?? [];
    list.push(t);
    bySpeaker.set(u.speaker, list);

    // Collect distinct questions raised during the call
    const qs = t
      .split(/(?<=[?])\s+/)
      .filter((s) => s.trim().endsWith("?"));
    for (const q of qs) {
      if (questions.length < 6) questions.push(`${u.speaker}: ${q.trim()}`);
    }
  }

  const lines: string[] = [
    `This ${dur ? `${dur} ` : ""}session included ${speakers.join(" and ")} across ${utterances.length} turns.`,
  ];

  if (questions.length > 0) {
    lines.push("", "Questions raised:");
    questions.forEach((q) => lines.push(`- ${q}`));
  }

  lines.push("", "Speaker overview:");
  for (const [spk, texts] of bySpeaker) {
    const combined = texts.join(" ");
    const preview =
      combined.length > 220 ? `${combined.slice(0, 217).trim()}…` : combined;
    lines.push(`- ${spk} (${texts.length} turns): ${preview}`);
  }

  const decisionRe =
    /\b(we decided|agreed to|we agreed|confirmed|approved|let's go with|final decision)\b/i;
  const actionRe =
    /\b(action item|todo|follow up|we need to|i will|i'll|we will|we'll|please send|remember to)\b/i;

  const decisions: string[] = [];
  const actionItems: LiveActionItem[] = [];

  for (const u of utterances) {
    const t = u.text.trim();
    if (!t) continue;
    if (decisionRe.test(t) && decisions.length < 5) {
      decisions.push(`${u.speaker}: ${t}`);
    }
    if (actionRe.test(t) && actionItems.length < 5) {
      actionItems.push({
        owner: u.speaker || "Unassigned",
        task: t,
        due: null,
      });
    }
  }

  return {
    summary: lines.join("\n"),
    decisions,
    actionItems,
    language,
    createdAt: new Date().toISOString(),
  };
}

/** Genera notes estructurades (resum, decisions, tasques) per a reunions en directe. */
export async function generateNotes(
  utterances: Utterance[],
  language = LANGUAGE
): Promise<{ notes: Notes; usage: LlmUsage }> {
  const text = timestampedTranscript(utterances);
  try {
    const result = await generateWithLLM(
      text,
      buildNotesPrompt(language),
      "Meeting transcript:\n\n"
    );
    const notes = buildNotes(extractJson(result.text), language);

    const isEmpty =
      !notes.summary &&
      notes.decisions.length === 0 &&
      notes.actionItems.length === 0;
    if (isEmpty) {
      return {
        notes: buildExtractiveNotes(utterances, language),
        usage: { model: "extractive-fallback", inputTokens: 0, outputTokens: 0 },
      };
    }

    return {
      notes,
      usage: {
        model: result.model,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
      },
    };
  } catch {
    return {
      notes: buildExtractiveNotes(utterances, language),
      usage: { model: "extractive-fallback", inputTokens: 0, outputTokens: 0 },
    };
  }
}

const ASK_PROMPT = `You answer questions about a meeting transcript.

Rules:
- Answer ONLY using facts explicitly present in the transcript.
- Cite relevant timestamps like [mm:ss] whenever timestamps are present in the transcript.
- If the question is not covered in the transcript, respond clearly that it was not discussed (e.g. "Not discussed in this meeting.").
- Be concise and direct.`;

/** Respon una pregunta concreta sobre la transcripció citant timestamps. */
export async function askMeeting(
  utterances: Utterance[],
  question: string
): Promise<{ answer: string; usage: LlmUsage }> {
  const text = timestampedTranscript(utterances);
  try {
    const result = await generateWithLLM(
      `${text}\n\nQuestion: ${question}`,
      ASK_PROMPT,
      "Meeting transcript:\n\n"
    );
    return {
      answer: result.text.trim() || "Not discussed in this meeting.",
      usage: {
        model: result.model,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
      },
    };
  } catch {
    const terms = question
      .toLowerCase()
      .split(/\W+/)
      .filter((w) => w.length >= 3);
    const matches = utterances.filter((u) => {
      const lower = u.text.toLowerCase();
      return terms.some((t) => lower.includes(t));
    });
    const answer = matches.length
      ? matches
          .slice(0, 4)
          .map((u) => {
            const ts =
              typeof u.startMs === "number"
                ? `[${formatTimestamp(u.startMs)}] `
                : "";
            return `${ts}${u.speaker}: ${u.text}`;
          })
          .join("\n")
      : "Not discussed in this meeting.";
    return {
      answer,
      usage: { model: "keyword-fallback", inputTokens: 0, outputTokens: 0 },
    };
  }
}
