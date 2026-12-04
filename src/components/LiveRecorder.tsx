"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  useLiveTranscription,
  type LiveUtterance,
} from "@/hooks/useLiveTranscription";
import {
  addBookmark,
  appendUtterances,
  createLiveMeeting,
  getMeeting,
  stopLiveMeeting,
} from "@/lib/api";
import { formatTimestamp } from "@/lib/format";
import { LIVE_LANGUAGES } from "@/lib/languages";
import type { Meeting } from "@/lib/types";
import { Recorder } from "./Recorder";
import { LiveTranscript } from "./LiveTranscript";

const STATUS_TEXT: Record<string, string> = {
  idle: "Live mode: press the button to transcribe in real time.",
  connecting: "Connecting to live transcription…",
  live: "Listening… final lines are saved automatically.",
  reconnecting: "Reconnecting… committed lines are preserved.",
};

const FLUSH_INTERVAL_MS = 3000;

interface LiveRecorderProps {
  maxMinutes?: number | null;
  onMeetingSaved?: (meeting: Meeting) => void;
}

export function LiveRecorder({
  maxMinutes = null,
  onMeetingSaved,
}: LiveRecorderProps) {
  const [includeTab, setIncludeTab] = useState(false);
  const [diarize, setDiarize] = useState(true);
  const [maxSpeakers, setMaxSpeakers] = useState(0);
  const [language, setLanguage] = useState("en");
  const [tabActive, setTabActive] = useState(false);
  const [generatingNotes, setGeneratingNotes] = useState(false);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [highlights, setHighlights] = useState<number[]>([]);
  const [debugLag, setDebugLag] = useState(
    process.env.NEXT_PUBLIC_DEBUG_LAG === "true"
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (new URLSearchParams(window.location.search).get("debugLag") === "1") {
      setDebugLag(true);
    }
  }, []);

  const stopRef = useRef<() => Promise<void>>(async () => {});
  const meetingIdRef = useRef<string | null>(null);
  const originMsRef = useRef<number>(0);
  const pendingRef = useRef<LiveUtterance[]>([]);
  const flushingRef = useRef(false);

  const flushPending = useCallback(async (): Promise<Meeting | null> => {
    const id = meetingIdRef.current;
    if (!id || flushingRef.current || pendingRef.current.length === 0) {
      return null;
    }
    flushingRef.current = true;
    const batch = pendingRef.current.splice(0, pendingRef.current.length);
    try {
      return await appendUtterances(id, batch);
    } catch {
      pendingRef.current = [...batch, ...pendingRef.current];
      return null;
    } finally {
      flushingRef.current = false;
    }
  }, []);

  const handleFinal = useCallback((utterance: LiveUtterance) => {
    pendingRef.current.push(utterance);
  }, []);

  const mic = useLiveTranscription({
    source: "mic",
    speaker: "You",
    diarize: diarize && !includeTab,
    maxSpeakers,
    language,
    onFinal: handleFinal,
  });
  const tab = useLiveTranscription({
    source: "tab",
    speaker: "Them",
    diarize: diarize && includeTab,
    maxSpeakers,
    language,
    onFinal: handleFinal,
    onTrackEnded: () => {
      void stopRef.current();
    },
  });

  const active =
    mic.state === "connecting" ||
    mic.state === "live" ||
    mic.state === "reconnecting" ||
    (tabActive &&
      (tab.state === "connecting" ||
        tab.state === "live" ||
        tab.state === "reconnecting"));

  useEffect(() => {
    if (!active) return;
    setSeconds(0);
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    const flusher = setInterval(() => {
      void flushPending();
    }, FLUSH_INTERVAL_MS);
    return () => {
      clearInterval(timer);
      clearInterval(flusher);
    };
  }, [active, flushPending]);

  const handleStop = useCallback(async () => {
    await Promise.all([mic.stop(), tab.stop()]);
    setTabActive(false);
    setSeconds(0);

    const id = meetingIdRef.current;
    meetingIdRef.current = null;
    if (!id) return;

    // Esperem un cicle curt si hi havia un flush en curs abans del darrer enviament.
    while (flushingRef.current) {
      await new Promise((r) => setTimeout(r, 50));
    }

    setGeneratingNotes(true);
    const remaining = pendingRef.current.splice(0, pendingRef.current.length);
    let saved: Meeting | null = null;
    try {
      saved = await stopLiveMeeting(id, remaining, language);
    } catch (err) {
      setSetupError(
        err instanceof Error ? err.message : "Could not generate notes."
      );
      saved = await getMeeting(id).catch(() => null);
    } finally {
      setGeneratingNotes(false);
    }
    if (saved) onMeetingSaved?.(saved);
  }, [mic, tab, onMeetingSaved]);

  useEffect(() => {
    stopRef.current = handleStop;
  }, [handleStop]);

  useEffect(() => {
    if (!active || !maxMinutes) return;
    if (seconds >= maxMinutes * 60) {
      void stopRef.current();
    }
  }, [active, maxMinutes, seconds]);

  const mergedFinals = useMemo<LiveUtterance[]>(() => {
    return [...mic.finals, ...tab.finals].sort(
      (a, b) => a.startMs - b.startMs || a.endMs - b.endMs
    );
  }, [mic.finals, tab.finals]);

  const partials = useMemo(() => {
    const list: { speaker: string; text: string }[] = [];
    if (mic.partial) {
      list.push({ speaker: mic.partialSpeaker, text: mic.partial });
    }
    if (tabActive && tab.partial) {
      list.push({ speaker: tab.partialSpeaker, text: tab.partial });
    }
    return list;
  }, [mic.partial, mic.partialSpeaker, tab.partial, tab.partialSpeaker, tabActive]);

  const busy =
    generatingNotes ||
    mic.state === "connecting" ||
    (tabActive && tab.state === "connecting");
  const recording =
    mic.state === "live" ||
    mic.state === "reconnecting" ||
    (tabActive && (tab.state === "live" || tab.state === "reconnecting"));
  const reconnecting =
    mic.state === "reconnecting" ||
    (tabActive && tab.state === "reconnecting");

  const effectiveError =
    setupError ??
    (mic.state === "error" ? mic.error : null) ??
    (tabActive && tab.state === "error" ? tab.error : null);

  const status = effectiveError
    ? effectiveError
    : generatingNotes
      ? "Generating notes…"
      : reconnecting
        ? STATUS_TEXT.reconnecting
        : busy
          ? STATUS_TEXT.connecting
          : recording
            ? STATUS_TEXT.live
            : STATUS_TEXT.idle;

  async function handleToggle() {
    if (recording) {
      await handleStop();
      return;
    }
    if (busy) return;

    setSetupError(null);
    pendingRef.current = [];
    let tabStream: MediaStream | undefined;

    if (includeTab) {
      try {
        const displayStream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: true,
        });
        displayStream.getVideoTracks().forEach((t) => t.stop());

        if (displayStream.getAudioTracks().length === 0) {
          displayStream.getTracks().forEach((t) => t.stop());
          setSetupError(
            "No tab audio detected. Try again and make sure \"Share tab audio\" is checked."
          );
          return;
        }
        tabStream = displayStream;
      } catch (err) {
        const name = err instanceof DOMException ? err.name : "";
        if (name === "NotAllowedError" || name === "AbortError") {
          setSetupError(
            "Tab sharing cancelled. Select a tab with audio or uncheck the option."
          );
        } else {
          setSetupError(
            err instanceof Error
              ? err.message
              : "Could not capture tab audio."
          );
        }
        return;
      }
    }

    let micStream: MediaStream;
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
    } catch (err) {
      tabStream?.getTracks().forEach((t) => t.stop());
      const name = err instanceof DOMException ? err.name : "";
      setSetupError(
        name === "NotAllowedError" || name === "SecurityError"
          ? "Microphone access denied. Please check your browser permissions."
          : err instanceof Error
            ? err.message
            : "Could not start the microphone."
      );
      return;
    }

    try {
      const created = await createLiveMeeting();
      meetingIdRef.current = created.id;
    } catch (err) {
      micStream.getTracks().forEach((t) => t.stop());
      tabStream?.getTracks().forEach((t) => t.stop());
      setSetupError(
        err instanceof Error
          ? err.message
          : "Could not create the meeting on the server."
      );
      return;
    }

    const originMs = performance.now();
    originMsRef.current = originMs;
    setHighlights([]);
    if (tabStream) {
      setTabActive(true);
      await Promise.all([
        mic.start({ originMs, stream: micStream }),
        tab.start({ originMs, stream: tabStream }),
      ]);
    } else {
      setTabActive(false);
      await mic.start({ originMs, stream: micStream });
    }
  }

  return (
    <div className="live-panel">
      <div className="live-header">
        <div className="live-badge">
          <span className={`live-dot${recording ? " on" : ""}`} />
          {includeTab
            ? "Mic (\"You\") + Tab (\"Them\")"
            : "Mic (\"You\")"}
          {maxMinutes ? ` · max ${maxMinutes} min` : ""}
        </div>

        <label className="live-tab-toggle">
          <input
            type="checkbox"
            checked={includeTab}
            disabled={active}
            onChange={(e) => {
              setIncludeTab(e.target.checked);
              setSetupError(null);
            }}
          />
          <span>Include tab audio (&ldquo;Them&rdquo;)</span>
        </label>

        <label className="live-tab-toggle">
          <input
            type="checkbox"
            checked={diarize}
            disabled={active}
            onChange={(e) => setDiarize(e.target.checked)}
          />
          <span>Identify speakers</span>
        </label>

        {diarize && (
          <select
            aria-label="Max speakers"
            className="live-lang-select"
            value={maxSpeakers}
            disabled={active}
            onChange={(e) => setMaxSpeakers(Number(e.target.value))}
          >
            <option value={0}>Speakers: Auto</option>
            <option value={2}>Max 2 speakers</option>
            <option value={3}>Max 3 speakers</option>
            <option value={4}>Max 4 speakers</option>
            <option value={5}>Max 5 speakers</option>
            <option value={6}>Max 6 speakers</option>
          </select>
        )}

        <select
          aria-label="Transcription language"
          className="live-lang-select"
          value={language}
          disabled={active}
          onChange={(e) => setLanguage(e.target.value)}
        >
          {LIVE_LANGUAGES.map((lang) => (
            <option
              key={lang.code}
              value={lang.code}
              disabled={!lang.streamingSupported}
            >
              {lang.label}
            </option>
          ))}
        </select>
      </div>

      <Recorder
        state={recording ? "recording" : "idle"}
        seconds={seconds}
        disabled={busy}
        onToggle={handleToggle}
      />

      {recording && (
        <div style={{ display: "flex", justifyContent: "center", marginTop: 10, gap: 10, alignItems: "center" }}>
          <button
            type="button"
            className="btn ghost"
            onClick={() => {
              const id = meetingIdRef.current;
              const atMs = Math.max(
                0,
                Math.round(performance.now() - originMsRef.current)
              );
              setHighlights((prev) => [...prev, atMs]);
              if (id) void addBookmark(id, atMs).catch(() => {});
            }}
          >
            Highlight moment
          </button>
          {highlights.length > 0 && (
            <span className="muted-note">
              {highlights.map((ms) => `[${formatTimestamp(ms)}]`).join(" ")}
            </span>
          )}
        </div>
      )}

      <div className={`status${effectiveError ? " error-text" : ""}`}>
        {busy || reconnecting ? (
          <span className="busy">
            <span className="spinner" />
            {status}
          </span>
        ) : (
          status
        )}
      </div>

      {includeTab && !active && (
        <p className="muted-note" style={{ textAlign: "center", marginTop: 6 }}>
          Tip: use headphones to avoid echo between your microphone and the
          shared tab.
        </p>
      )}

      {debugLag && (mic.lastLagMs !== null || tab.lastLagMs !== null) && (
        <p className="muted-note" style={{ textAlign: "center", marginTop: 6 }}>
          Lag debug · Mic: {mic.lastLagMs ?? "—"} ms (avg{" "}
          {mic.avgLagMs ?? "—"} ms)
          {tabActive
            ? ` · Tab: ${tab.lastLagMs ?? "—"} ms (avg ${tab.avgLagMs ?? "—"} ms)`
            : ""}
        </p>
      )}

      <LiveTranscript finals={mergedFinals} partials={partials} />
    </div>
  );
}
