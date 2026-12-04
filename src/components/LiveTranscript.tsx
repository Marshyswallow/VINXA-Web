"use client";

import { useEffect, useRef } from "react";
import { formatTimestamp } from "@/lib/format";
import type { LiveUtterance } from "@/hooks/useLiveTranscription";

interface PartialItem {
  speaker: string;
  text: string;
}

interface LiveTranscriptProps {
  finals: LiveUtterance[];
  partial?: string | null;
  speaker?: string;
  partials?: PartialItem[];
}

export function LiveTranscript({
  finals,
  partial,
  speaker = "You",
  partials,
}: LiveTranscriptProps) {
  const boxRef = useRef<HTMLDivElement>(null);

  const activePartials: PartialItem[] =
    partials ?? (partial ? [{ speaker, text: partial }] : []);

  useEffect(() => {
    const box = boxRef.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [finals.length, partial, activePartials.length]);

  if (finals.length === 0 && activePartials.length === 0) {
    return (
      <div className="live-transcript empty" ref={boxRef}>
        <p className="muted-note">
          No transcript yet. Start speaking and lines will appear here in real
          time.
        </p>
      </div>
    );
  }

  return (
    <div className="live-transcript" ref={boxRef} aria-live="polite">
      {finals.map((utterance) => (
        <p className="live-line" key={utterance.id}>
          <span className="live-time">
            [{formatTimestamp(utterance.startMs)}]
          </span>
          <span className={`speaker ${utterance.source ?? "mic"}`}>
            {utterance.speaker}
          </span>
          {utterance.text}
        </p>
      ))}
      {activePartials.map((p) => (
        <p className="live-line partial" key={`partial-${p.speaker}`}>
          <span className="live-time">[…]</span>
          <span className="speaker">{p.speaker}</span>
          {p.text}
        </p>
      ))}
    </div>
  );
}
