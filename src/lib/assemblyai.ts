import type { Utterance } from "./types";

const BASE = "https://api.assemblyai.com";
const STREAMING_BASE = "https://streaming.assemblyai.com";
const LLM_GATEWAY = "https://llm-gateway.assemblyai.com/v1/chat/completions";

export const LANGUAGE = process.env.ASSEMBLYAI_LANGUAGE ?? "en";
export const STREAMING_MODEL =
  process.env.ASSEMBLYAI_STREAMING_MODEL ?? "universal-3-6-pro";
export const STREAMING_SAMPLE_RATE = 16000;
export const LLM_MODEL = process.env.ASSEMBLYAI_LLM_MODEL ?? "qwen3-32B";

function apiKey(): string {
  const key = process.env.ASSEMBLYAI_API_KEY;
  if (!key) throw new Error("Missing ASSEMBLYAI_API_KEY environment variable");
  return key;
}

function headers(json = false): HeadersInit {
  const h: Record<string, string> = { authorization: apiKey() };
  if (json) h["content-type"] = "application/json";
  return h;
}

/** Puja bytes d'àudio i retorna la URL temporal d'AssemblyAI. */
async function uploadBytes(bytes: ArrayBuffer | Uint8Array): Promise<string> {
  const res = await fetch(`${BASE}/v2/upload`, {
    method: "POST",
    headers: headers(),
    body: bytes as BodyInit,
  });
  if (!res.ok) throw new Error(`Error pujant l'àudio (${res.status})`);
  const data = (await res.json()) as { upload_url: string };
  return data.upload_url;
}

interface TranscriptResult {
  status: string;
  text?: string;
  error?: string;
  utterances?: { speaker: string; text: string }[];
}

async function createTranscript(
  audioUrl: string,
  maxSpeakers?: number
): Promise<string> {
  const body: Record<string, unknown> = {
    audio_url: audioUrl,
    speaker_labels: true,
    language_code: LANGUAGE,
  };
  // Límit superior de participants (no un nombre exacte): acota la diarització
  // sense forçar el model a inventar interlocutors si no parlen tots.
  if (maxSpeakers && maxSpeakers >= 2) {
    body.speaker_options = { max_speakers_expected: maxSpeakers };
  }

  const res = await fetch(`${BASE}/v2/transcript`, {
    method: "POST",
    headers: headers(true),
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Error creant la transcripció (${res.status})`);
  const data = (await res.json()) as { id: string };
  return data.id;
}

export interface TranscriptionStatus {
  status: "queued" | "processing" | "completed" | "error";
  text: string;
  utterances: Utterance[];
  error?: string;
}

/** Puja bytes d'àudio i encua la transcripció; retorna l'id de la feina. */
export async function startTranscriptionFromBytes(
  bytes: Buffer,
  speakersExpected?: number
): Promise<string> {
  const audioUrl = await uploadBytes(bytes);
  return createTranscript(audioUrl, speakersExpected);
}

/** Consulta l'estat d'una transcripció i, si està llesta, retorna el resultat. */
export async function getTranscriptionStatus(
  id: string
): Promise<TranscriptionStatus> {
  const res = await fetch(`${BASE}/v2/transcript/${id}`, { headers: headers() });
  if (!res.ok) throw new Error(`Error consultant la transcripció (${res.status})`);
  const data = (await res.json()) as TranscriptResult;

  const utterances: Utterance[] = (data.utterances ?? []).map((u) => ({
    speaker: `Speaker ${u.speaker}`,
    text: u.text,
  }));

  return {
    status: data.status as TranscriptionStatus["status"],
    text: data.text ?? "",
    utterances,
    error: data.error,
  };
}

export interface LlmResult {
  text: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  finishReason: string;
}

/**
 * Genera text a partir d'un prompt i un text d'entrada amb l'LLM Gateway
 * d'AssemblyAI (compatible amb OpenAI, mateixa clau d'API). Retorna també l'ús
 * de tokens per calcular el cost.
 */
export async function generateWithLLM(
  inputText: string,
  prompt: string,
  userLabel = "Transcripció de la reunió:\n\n"
): Promise<LlmResult> {
  const res = await fetch(LLM_GATEWAY, {
    method: "POST",
    headers: headers(true),
    body: JSON.stringify({
      model: LLM_MODEL,
      // Prou marge perquè el JSON de l'acta d'una reunió llarga no es talli
      // (amb 2000 tokens es truncava i el JSON quedava invàlid → acta buida).
      max_tokens: 8000,
      messages: [
        { role: "system", content: prompt },
        { role: "user", content: `${userLabel}${inputText}` },
      ],
    }),
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`Error de l'LLM Gateway (${res.status}): ${detail}`);
  }
  const data = (await res.json()) as {
    choices?: {
      message?: { content?: string };
      finish_reason?: string;
    }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  return {
    text: data.choices?.[0]?.message?.content ?? "",
    model: LLM_MODEL,
    inputTokens: data.usage?.prompt_tokens ?? 0,
    outputTokens: data.usage?.completion_tokens ?? 0,
    finishReason: data.choices?.[0]?.finish_reason ?? "",
  };
}

export interface StreamingTokenResult {
  token: string;
  expiresInSeconds: number;
  model: string;
  language: string;
  sampleRate: number;
}

/** Genera un token temporal d'AssemblyAI v3 streaming (sense exposar la clau). */
export async function createStreamingToken(
  expiresInSeconds = 300,
  language = LANGUAGE
): Promise<StreamingTokenResult> {
  const ttl = Math.max(1, Math.min(600, Math.floor(expiresInSeconds)));
  const res = await fetch(
    `${STREAMING_BASE}/v3/token?expires_in_seconds=${ttl}`,
    {
      method: "GET",
      headers: headers(),
      cache: "no-store",
    }
  );
  if (!res.ok) {
    throw new Error(`Error creant el token de streaming (${res.status})`);
  }
  const data = (await res.json()) as {
    token: string;
    expires_in_seconds?: number;
  };
  return {
    token: data.token,
    expiresInSeconds: data.expires_in_seconds ?? ttl,
    model: STREAMING_MODEL,
    language,
    sampleRate: STREAMING_SAMPLE_RATE,
  };
}
