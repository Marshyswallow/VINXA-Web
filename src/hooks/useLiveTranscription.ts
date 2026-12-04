"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Utterance } from "@/lib/types";

export type LiveState =
  | "idle"
  | "connecting"
  | "live"
  | "reconnecting"
  | "error";

export interface LiveUtterance extends Utterance {
  id: string;
  source: "mic" | "tab";
  startMs: number;
  endMs: number;
}

interface TokenResponse {
  token: string;
  expiresInSeconds: number;
  model: string;
  language: string;
  sampleRate: number;
}

interface StreamingWord {
  text?: string;
  start?: number;
  end?: number;
}

interface StreamingTurn {
  type?: string;
  transcript?: string;
  end_of_turn?: boolean;
  speaker_label?: string;
  speaker?: string;
  words?: StreamingWord[];
  error?: string;
}

interface UseLiveTranscriptionOptions {
  source?: "mic" | "tab";
  speaker?: string;
  diarize?: boolean;
  maxSpeakers?: number;
  language?: string;
  getStream?: () => Promise<MediaStream>;
  onTrackEnded?: () => void;
  onFinal?: (utterance: LiveUtterance) => void;
}

interface StartOptions {
  originMs?: number;
  stream?: MediaStream;
}

const SAMPLE_RATE = 16000;
const FRAME_SAMPLES = 1600; // 100 ms
const BYTES_PER_MS = (SAMPLE_RATE * 2) / 1000;
const MAX_QUEUED_FRAMES = 100; // ~10 s de marge durant una reconnexió

function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `u_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
}

/**
 * Captura una font d'àudio (micròfon per defecte) en PCM16 16 kHz i la
 * transcriu en directe amb AssemblyAI streaming. Manté els finals encara que
 * la connexió caigui i reconecta amb backoff.
 */
export function useLiveTranscription(
  options: UseLiveTranscriptionOptions = {}
) {
  const source = options.source ?? "mic";
  const speaker = options.speaker ?? (source === "mic" ? "You" : "Them");
  const diarizeRef = useRef(!!options.diarize);
  diarizeRef.current = !!options.diarize;
  const maxSpeakersRef = useRef(options.maxSpeakers ?? 0);
  maxSpeakersRef.current = options.maxSpeakers ?? 0;
  const languageRef = useRef(options.language);
  languageRef.current = options.language;
  const getStream = options.getStream;
  const onTrackEndedRef = useRef(options.onTrackEnded);
  onTrackEndedRef.current = options.onTrackEnded;
  const onFinalRef = useRef(options.onFinal);
  onFinalRef.current = options.onFinal;

  const [state, setState] = useState<LiveState>("idle");
  const [partial, setPartial] = useState<string | null>(null);
  const [partialSpeaker, setPartialSpeaker] = useState<string>(speaker);
  const [finals, setFinals] = useState<LiveUtterance[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [lastLagMs, setLastLagMs] = useState<number | null>(null);
  const [avgLagMs, setAvgLagMs] = useState<number | null>(null);

  const finalsRef = useRef<LiveUtterance[]>([]);
  const lagSamplesRef = useRef<number[]>([]);
  const lastAudioSentAtRef = useRef<number | null>(null);
  const activeRef = useRef(false);
  const socketRef = useRef<WebSocket | null>(null);
  const connectRef = useRef<() => Promise<void>>(async () => {});
  const reconnectRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const queueRef = useRef<ArrayBuffer[]>([]);
  const queuedBytesRef = useRef(0);
  const contextRef = useRef<AudioContext | null>(null);
  const nodeRef = useRef<AudioWorkletNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const originRef = useRef(0);
  // ms de reunió corresponents al t=0 de la connexió de streaming actual.
  const anchorRef = useRef<number | null>(null);

  const appendFinal = useCallback((utterance: LiveUtterance) => {
    finalsRef.current = [...finalsRef.current, utterance];
    setFinals(finalsRef.current);
    onFinalRef.current?.(utterance);
  }, []);

  const teardownAudio = useCallback(() => {
    nodeRef.current?.port.close();
    nodeRef.current?.disconnect();
    nodeRef.current = null;
    streamRef.current?.getTracks().forEach((track) => {
      track.onended = null;
      track.stop();
    });
    streamRef.current = null;
    void contextRef.current?.close().catch(() => {});
    contextRef.current = null;
    queueRef.current = [];
    queuedBytesRef.current = 0;
  }, []);

  const sendAudio = useCallback((buffer: ArrayBuffer) => {
    const ws = socketRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      lastAudioSentAtRef.current = performance.now();
      ws.send(buffer);
      return;
    }
    if (queueRef.current.length >= MAX_QUEUED_FRAMES) {
      const dropped = queueRef.current.shift();
      if (dropped) queuedBytesRef.current -= dropped.byteLength;
    }
    queueRef.current.push(buffer);
    queuedBytesRef.current += buffer.byteLength;
  }, []);

  const flushQueue = useCallback(() => {
    const ws = socketRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (anchorRef.current === null) {
      // El primer àudio enviat és el t=0 del stream: ajustem l'origen restant
      // el temps que ha estat en cua perquè els timestamps no es desplacin.
      const queuedMs = queuedBytesRef.current / BYTES_PER_MS;
      anchorRef.current = Math.max(
        0,
        performance.now() - originRef.current - queuedMs
      );
    }
    const queued = queueRef.current;
    queueRef.current = [];
    queuedBytesRef.current = 0;
    for (const buffer of queued) ws.send(buffer);
  }, []);

  const resolveSpeaker = useCallback(
    (message: StreamingTurn): string => {
      if (!diarizeRef.current) return speaker;
      const raw = (message.speaker_label ?? message.speaker ?? "").trim();
      if (!raw) return speaker;
      if (source === "tab") {
        return raw.startsWith("Speaker") ? `Them (${raw})` : `Them (Speaker ${raw})`;
      }
      return raw.startsWith("Speaker") ? raw : `Speaker ${raw}`;
    },
    [source, speaker]
  );

  const handleTurn = useCallback(
    (message: StreamingTurn) => {
      const text =
        typeof message.transcript === "string" ? message.transcript.trim() : "";
      if (!text) return;

      const resolvedSpeaker = resolveSpeaker(message);

      if (!message.end_of_turn) {
        setPartialSpeaker(resolvedSpeaker);
        setPartial(text);
        return;
      }

      setPartial(null);
      setPartialSpeaker(speaker);
      const words = Array.isArray(message.words) ? message.words : [];
      const first = words.find((w) => typeof w.start === "number");
      const last = [...words].reverse().find((w) => typeof w.end === "number");
      const anchor = anchorRef.current ?? 0;
      const nowMs = Math.max(0, Math.round(performance.now() - originRef.current));

      const startMs = first
        ? Math.max(0, Math.round(anchor + (first.start as number)))
        : nowMs;
      const endMs = last
        ? Math.max(startMs, Math.round(anchor + (last.end as number)))
        : nowMs;

      if (lastAudioSentAtRef.current !== null) {
        const lag = Math.max(
          0,
          Math.round(performance.now() - lastAudioSentAtRef.current)
        );
        lagSamplesRef.current.push(lag);
        setLastLagMs(lag);
        const total = lagSamplesRef.current.reduce((a, b) => a + b, 0);
        setAvgLagMs(Math.round(total / lagSamplesRef.current.length));
      }

      appendFinal({
        id: newId(),
        source,
        speaker: resolvedSpeaker,
        startMs,
        endMs,
        text,
      });
    },
    [appendFinal, resolveSpeaker, source, speaker]
  );

  const scheduleReconnect = useCallback(() => {
    if (!activeRef.current || reconnectRef.current) return;
    const attempt = reconnectAttemptsRef.current++;
    const delay = Math.min(1000 * 2 ** Math.min(attempt, 3), 8000);
    reconnectRef.current = setTimeout(() => {
      reconnectRef.current = null;
      if (!activeRef.current) return;
      void connectRef.current().catch(() => scheduleReconnect());
    }, delay);
  }, []);

  const connectSocket = useCallback(async () => {
    const res = await fetch("/api/live/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        languageRef.current ? { language: languageRef.current } : {}
      ),
    });
    if (!res.ok) {
      throw new Error("Could not obtain live transcription token");
    }
    const config = (await res.json()) as TokenResponse;

    const params = new URLSearchParams({
      token: config.token,
      sample_rate: String(config.sampleRate || SAMPLE_RATE),
      encoding: "pcm_s16le",
      speech_model: config.model,
      mode: "balanced",
    });
    if (config.language) {
      params.set("language_codes", JSON.stringify([config.language]));
    }
    if (diarizeRef.current) {
      params.set("speaker_labels", "true");
      if (maxSpeakersRef.current >= 2 && maxSpeakersRef.current <= 10) {
        params.set("max_speakers", String(maxSpeakersRef.current));
      }
    }

    const ws = new WebSocket(
      `wss://streaming.assemblyai.com/v3/ws?${params.toString()}`
    );
    socketRef.current = ws;
    ws.binaryType = "arraybuffer";

    ws.onopen = () => {
      reconnectAttemptsRef.current = 0;
      anchorRef.current = null;
      setError(null);
      setState("live");
      flushQueue();
    };

    ws.onmessage = (event) => {
      if (typeof event.data !== "string") return;
      let message: StreamingTurn;
      try {
        message = JSON.parse(event.data) as StreamingTurn;
      } catch {
        return;
      }
      if (message.type === "Turn") {
        handleTurn(message);
      } else if (message.type === "Begin") {
        setState("live");
      } else if (message.type === "Error") {
        setError(message.error ?? "Live transcription error");
      }
    };

    ws.onerror = () => {
      // `onclose` s'encarrega de la reconnexió.
    };

    ws.onclose = () => {
      if (socketRef.current === ws) socketRef.current = null;
      setPartial(null);
      if (!activeRef.current) return;
      setState("reconnecting");
      scheduleReconnect();
    };
  }, [flushQueue, handleTurn, scheduleReconnect]);

  useEffect(() => {
    connectRef.current = connectSocket;
  }, [connectSocket]);

  const start = useCallback(
    async (startOptions?: StartOptions) => {
      if (activeRef.current) return;

      activeRef.current = true;
      setError(null);
      setPartial(null);
      finalsRef.current = [];
      setFinals([]);
      setLastLagMs(null);
      setAvgLagMs(null);
      lagSamplesRef.current = [];
      lastAudioSentAtRef.current = null;
      setState("connecting");
      originRef.current = startOptions?.originMs ?? performance.now();
      anchorRef.current = null;
      queuedBytesRef.current = 0;
      queueRef.current = [];
      reconnectAttemptsRef.current = 0;
      if (reconnectRef.current) {
        clearTimeout(reconnectRef.current);
        reconnectRef.current = null;
      }

      // Creem el context dins del gest de l'usuari (política d'autoplay).
      const context = new AudioContext();
      contextRef.current = context;

      try {
        const stream = startOptions?.stream
          ? startOptions.stream
          : getStream
            ? await getStream()
            : await navigator.mediaDevices.getUserMedia({
                audio: {
                  echoCancellation: true,
                  noiseSuppression: true,
                  autoGainControl: true,
                  channelCount: 1,
                },
              });
        streamRef.current = stream;

        for (const track of stream.getAudioTracks()) {
          track.onended = () => {
            if (activeRef.current) {
              onTrackEndedRef.current?.();
            }
          };
        }

        await context.audioWorklet.addModule("/worklets/pcm-worklet.js");
      if (context.state === "suspended") await context.resume();

      const sourceNode = context.createMediaStreamSource(stream);
      const worklet = new AudioWorkletNode(context, "pcm16", {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
        channelCountMode: "explicit",
        processorOptions: {
          targetSampleRate: SAMPLE_RATE,
          frameSamples: FRAME_SAMPLES,
        },
      });
      worklet.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
        sendAudio(event.data);
      };
      sourceNode.connect(worklet);
      // El worklet no escriu cap sortida (només envia PCM pel port), però el
      // connectem perquè el graf l'arrossegui de manera fiable a tots els
      // navegadors.
      worklet.connect(context.destination);
      nodeRef.current = worklet;

      await connectSocket();
    } catch (err) {
      activeRef.current = false;
      try {
        socketRef.current?.close();
      } catch {
        // ignora
      }
      socketRef.current = null;
      teardownAudio();
      setState("error");

      const name = err instanceof DOMException ? err.name : "";
      const message =
        name === "NotAllowedError" || name === "SecurityError"
          ? "Could not access microphone. Please check your browser permissions."
          : err instanceof Error
            ? err.message
            : "Could not start live transcription";
      setError(message);
    }
  }, [connectSocket, getStream, sendAudio, teardownAudio]);

  const stop = useCallback(async (): Promise<LiveUtterance[]> => {
    activeRef.current = false;
    if (reconnectRef.current) {
      clearTimeout(reconnectRef.current);
      reconnectRef.current = null;
    }

    const ws = socketRef.current;
    socketRef.current = null;
    if (ws && ws.readyState === WebSocket.OPEN) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          try {
            ws.close();
          } catch {
            // ignora
          }
          resolve();
        }, 1500);
        const previousOnClose = ws.onclose;
        ws.onclose = (event) => {
          previousOnClose?.call(ws, event);
          clearTimeout(timer);
          resolve();
        };
        try {
          ws.send(JSON.stringify({ type: "Terminate" }));
        } catch {
          clearTimeout(timer);
          try {
            ws.close();
          } catch {
            // ignora
          }
          resolve();
        }
      });
    } else {
      try {
        ws?.close();
      } catch {
        // ignora
      }
    }

    teardownAudio();
    setState("idle");
    setPartial(null);
    return finalsRef.current;
  }, [teardownAudio]);

  useEffect(() => {
    return () => {
      activeRef.current = false;
      if (reconnectRef.current) clearTimeout(reconnectRef.current);
      try {
        socketRef.current?.close();
      } catch {
        // ignora
      }
      socketRef.current = null;
      teardownAudio();
    };
  }, [teardownAudio]);

  return {
    state,
    partial,
    partialSpeaker,
    finals,
    error,
    lastLagMs,
    avgLagMs,
    start,
    stop,
  };
}
