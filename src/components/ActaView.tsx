"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Meeting } from "@/lib/types";
import {
  meetingStatus,
  actaHasContent,
  notesHasContent,
  displayUtterances,
} from "@/lib/types";
import {
  actaToMarkdown,
  notesToMarkdown,
  transcriptToMarkdown,
  downloadText,
  formatTimestamp,
  slugify,
} from "@/lib/format";
import { meetingCost, formatEur } from "@/lib/pricing";
import {
  startTranscription,
  checkTranscription,
  cleanTranscript,
  generateActa,
  createShareLink,
  revokeShareLink,
  askMeetingQuestion,
  sendActionItemsWebhook,
  stopLiveMeeting,
} from "@/lib/api";
import { useWakeLock } from "@/hooks/useWakeLock";
import { CollapsibleSection } from "./CollapsibleSection";
import { ProcessingWarning } from "./ProcessingWarning";
import { AudioPlayer } from "./AudioPlayer";

interface MeetingViewProps {
  meeting: Meeting;
  onClose?: () => void;
  onUpdated: (m: Meeting) => void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("ca-ES", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function DownloadIcon() {
  return (
    <svg width="30" height="30" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M7 18.5a4.2 4.2 0 0 1-.8-8.32 5.2 5.2 0 0 1 10.1-1.03A3.8 3.8 0 0 1 16.8 18.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M12 11v6m0 0l-2.3-2.3M12 17l2.3-2.3"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ExportButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      className="icon-download"
      title="Descarrega"
      aria-label="Descarrega"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      <DownloadIcon />
    </button>
  );
}

export function MeetingView({ meeting, onClose, onUpdated }: MeetingViewProps) {
  const wake = useWakeLock();
  const [working, setWorking] = useState<
    null | "transcribing" | "cleaning" | "generating"
  >(null);
  const [shareBusy, setShareBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [seekSignal, setSeekSignal] = useState<{
    sec: number;
    seq: number;
  } | null>(null);
  const [highlightIdx, setHighlightIdx] = useState<number | null>(null);
  const [askInput, setAskInput] = useState("");
  const [askAnswer, setAskAnswer] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [webhookTarget, setWebhookTarget] = useState<
    "generic" | "jira" | "azure-devops"
  >("generic");
  const [webhookBusy, setWebhookBusy] = useState(false);
  const [webhookStatus, setWebhookStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pollingRef = useRef(false);
  const transcriptRef = useRef<HTMLDivElement>(null);

  const status = meetingStatus(meeting);
  const { acta, notes } = meeting;
  const transcript = displayUtterances(meeting);
  const isCleaned = !!(
    meeting.cleanedUtterances && meeting.cleanedUtterances.length
  );
  const title = meeting.title || acta?.titol || formatDateTime(meeting.createdAt);
  const slug = slugify(title);
  const audioUrl = meeting.hasAudio
    ? `/api/meetings/${meeting.id}/audio`
    : undefined;

  const poll = useCallback(
    async (id: string) => {
      const deadline = Date.now() + 40 * 60 * 1000;
      while (Date.now() < deadline) {
        await sleep(5000);
        const res = await checkTranscription(id);
        if (res.status === "completed") {
          onUpdated(res.meeting);
          return;
        }
        if (res.status === "error") {
          // El servidor ja ha netejat el transcriptId: apliquem el meeting
          // actualitzat perquè l'estat deixi de ser "transcribing" (si no, el
          // spinner i l'avís es quedaven encallats tot i mostrar l'error).
          onUpdated(res.meeting);
          throw new Error(res.error ?? "La transcripció ha fallat");
        }
      }
      throw new Error("La transcripció ha excedit el temps màxim d'espera");
    },
    [onUpdated]
  );

  // Represa automàtica: si tornem a una reunió que estava transcrivint, continua.
  useEffect(() => {
    if (status === "transcribing" && working === null && !pollingRef.current) {
      pollingRef.current = true;
      poll(meeting.id)
        .catch((e) =>
          setError(e instanceof Error ? e.message : "Error en la transcripció")
        )
        .finally(() => (pollingRef.current = false));
    }
  }, [status, working, meeting.id, poll]);

  async function handleTranscribe() {
    setError(null);
    setWorking("transcribing");
    await wake.acquire();
    try {
      const started = await startTranscription(meeting.id);
      onUpdated(started);
      await poll(meeting.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error en la transcripció");
    } finally {
      await wake.release();
      setWorking(null);
    }
  }

  async function handleClean() {
    setError(null);
    setWorking("cleaning");
    await wake.acquire();
    try {
      const updated = await cleanTranscript(meeting.id);
      onUpdated(updated);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error netejant la transcripció");
    } finally {
      await wake.release();
      setWorking(null);
    }
  }

  async function handleActa() {
    setError(null);
    setWorking("generating");
    await wake.acquire();
    try {
      const updated = await generateActa(meeting.id);
      onUpdated(updated);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error generant l'acta");
    } finally {
      await wake.release();
      setWorking(null);
    }
  }

  const activeShare =
    meeting.share && !meeting.share.revoked ? meeting.share : null;

  async function handleCopyShare() {
    setError(null);
    setShareBusy(true);
    try {
      const share = activeShare ?? (await createShareLink(meeting.id));
      if (!activeShare) {
        onUpdated({ ...meeting, share });
      }
      const url = `${window.location.origin}/share/${share.token}`;
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not copy link"
      );
    } finally {
      setShareBusy(false);
    }
  }

  async function handleRevokeShare() {
    setError(null);
    setShareBusy(true);
    try {
      await revokeShareLink(meeting.id);
      onUpdated({
        ...meeting,
        share: meeting.share ? { ...meeting.share, revoked: true } : null,
      });
      setCopied(false);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not revoke link"
      );
    } finally {
      setShareBusy(false);
    }
  }

  async function handleGenerateNotes() {
    setError(null);
    setWorking("generating");
    await wake.acquire();
    try {
      const updated = await stopLiveMeeting(meeting.id);
      onUpdated(updated);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not generate summary");
    } finally {
      await wake.release();
      setWorking(null);
    }
  }

  async function handleSendWebhook() {
    setError(null);
    setWebhookStatus(null);
    setWebhookBusy(true);
    try {
      const { count } = await sendActionItemsWebhook(meeting.id, webhookTarget);
      setWebhookStatus(`${count} action items sent (${webhookTarget}).`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to send webhook"
      );
    } finally {
      setWebhookBusy(false);
    }
  }

  async function handleAsk(e: React.FormEvent) {
    e.preventDefault();
    const q = askInput.trim();
    if (!q || asking) return;
    setError(null);
    setAsking(true);
    try {
      const answer = await askMeetingQuestion(meeting.id, q);
      setAskAnswer(answer);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not answer question"
      );
    } finally {
      setAsking(false);
    }
  }

  function jumpToMs(atMs: number) {
    setSeekSignal((prev) => ({
      sec: atMs / 1000,
      seq: (prev?.seq ?? 0) + 1,
    }));
    if (transcript.length === 0) return;
    let bestIdx = 0;
    let bestDiff = Infinity;
    transcript.forEach((u, i) => {
      if (typeof u.startMs !== "number") return;
      const diff = Math.abs(u.startMs - atMs);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = i;
      }
    });
    setHighlightIdx(bestIdx);
    const el = transcriptRef.current?.querySelector<HTMLElement>(
      `[data-utterance-idx="${bestIdx}"]`
    );
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    setTimeout(() => setHighlightIdx((cur) => (cur === bestIdx ? null : cur)), 2000);
  }

  const exportActa = () =>
    acta && downloadText(`acta-${slug}.md`, actaToMarkdown(acta, transcript));
  const exportNotes = () =>
    notes &&
    downloadText(`notes-${slug}.md`, notesToMarkdown(notes, transcript, title));
  const exportTranscript = () =>
    downloadText(
      `transcripcio-${slug}.md`,
      transcriptToMarkdown(transcript, title)
    );

  const transcribing = status === "transcribing" || working === "transcribing";
  const cost = meetingCost(meeting);

  return (
    <section className="card meeting-card">
      <div className="meeting-header">
        <h2 className="meeting-title-main">{title}</h2>
        <div className="meeting-header-actions">
          <button
            type="button"
            className="btn ghost"
            disabled={shareBusy}
            onClick={handleCopyShare}
          >
            {copied
              ? "Link copied"
              : activeShare
                ? "Copy link"
                : "Share link"}
          </button>
          {activeShare && (
            <button
              type="button"
              className="btn ghost danger"
              disabled={shareBusy}
              onClick={handleRevokeShare}
            >
              Revoke
            </button>
          )}
          {onClose && (
            <button
              type="button"
              className="icon-btn close-btn"
              onClick={onClose}
              aria-label="Close"
              title="Close"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                <path
                  d="M6 6l12 12M18 6L6 18"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          )}
        </div>
      </div>

      {audioUrl && (
        <div className="audio-block">
          <AudioPlayer src={audioUrl} peaks={meeting.peaks} seekSignal={seekSignal} />
          <a
            className="icon-download"
            href={audioUrl}
            download={`audio-${slug}.opus`}
            title="Descarrega"
            aria-label="Descarrega"
          >
            <DownloadIcon />
          </a>
        </div>
      )}

      {cost && cost.totalEur > 0 && (
        <p className="meeting-cost" title="Estimated processing cost">
          Estimated cost: <strong>{formatEur(cost.totalEur)}</strong>
          <span className="cost-breakdown">
            {" "}
            (transcription {formatEur(cost.transcriptionEur)} · notes{" "}
            {formatEur(cost.llmEur)})
          </span>
        </p>
      )}

      {/* Step 2: transcribe */}
      {status === "audio" && !transcribing && (
        <div className="step-action">
          <button type="button" className="btn primary" onClick={handleTranscribe}>
            Transcribe audio
          </button>
        </div>
      )}

      {transcribing && (
        <div className="step-status">
          <span className="spinner" /> Transcribing and identifying speakers…
          you can close this tab; it will be saved automatically.
        </div>
      )}

      {/* Generate summary & notes if missing on a live/transcribed meeting */}
      {transcript.length > 0 &&
        !notesHasContent(notes) &&
        !actaHasContent(acta) && (
          <div className="step-action">
            {working === "generating" ? (
              <span className="step-status">
                <span className="spinner" /> Generating summary…
              </span>
            ) : (
              <button
                type="button"
                className="btn primary"
                onClick={handleGenerateNotes}
              >
                Generate summary &amp; notes
              </button>
            )}
          </div>
        )}

      {/* Notes en directe (si tenen contingut real) */}
      {notesHasContent(notes) && (
        <CollapsibleSection
          title="Notes"
          card={false}
          defaultOpen
          actions={<ExportButton onClick={exportNotes} />}
        >
          {notes.summary && <p className="acta-summary">{notes.summary}</p>}
          {notes.decisions.length > 0 && (
            <div className="block">
              <h4>Decisions</h4>
              <ul className="list">
                {notes.decisions.map((d, i) => (
                  <li key={i}>{d}</li>
                ))}
              </ul>
            </div>
          )}
          {notes.actionItems.length > 0 && (
            <div className="block">
              <h4>Action items</h4>
              <div className="tasks">
                {notes.actionItems.map((item, i) => (
                  <div className="task" key={i}>
                    <span className="task-name">{item.task}</span>
                    <span className="tag">{item.owner || "Unassigned"}</span>
                    {item.due && <span className="tag date">{item.due}</span>}
                  </div>
                ))}
              </div>
              <div className="webhook-bar">
                <select
                  aria-label="Webhook format"
                  className="live-lang-select"
                  value={webhookTarget}
                  disabled={webhookBusy}
                  onChange={(e) =>
                    setWebhookTarget(
                      e.target.value as "generic" | "jira" | "azure-devops"
                    )
                  }
                >
                  <option value="generic">Webhook JSON</option>
                  <option value="jira">Jira</option>
                  <option value="azure-devops">Azure DevOps</option>
                </select>
                <button
                  type="button"
                  className="btn ghost"
                  disabled={webhookBusy}
                  onClick={handleSendWebhook}
                >
                  {webhookBusy ? "Sending…" : "Send action items"}
                </button>
                {webhookStatus && (
                  <span className="muted-note">{webhookStatus}</span>
                )}
              </div>
            </div>
          )}
        </CollapsibleSection>
      )}

      {/* Acta (si té contingut real) */}
      {actaHasContent(acta) && (
        <CollapsibleSection
          title="Acta"
          card={false}
          defaultOpen
          actions={<ExportButton onClick={exportActa} />}
        >
          {acta.participants.length > 0 && (
            <div className="participants">
              {acta.participants.map((p, i) => (
                <span className="tag" key={i}>
                  {p}
                </span>
              ))}
            </div>
          )}
          {acta.resum && <p className="acta-summary">{acta.resum}</p>}
          {acta.punts_tractats.length > 0 && (
            <div className="block">
              <h4>Punts tractats</h4>
              <ul className="list">
                {acta.punts_tractats.map((p, i) => (
                  <li key={i}>{p}</li>
                ))}
              </ul>
            </div>
          )}
          {acta.acords.length > 0 && (
            <div className="block">
              <h4>Acords</h4>
              <ul className="list">
                {acta.acords.map((a, i) => (
                  <li key={i}>{a}</li>
                ))}
              </ul>
            </div>
          )}
          {acta.tasques.length > 0 && (
            <div className="block">
              <h4>Tasques</h4>
              <div className="tasks">
                {acta.tasques.map((t, i) => (
                  <div className="task" key={i}>
                    <span className="task-name">{t.tasca}</span>
                    {t.responsable && <span className="tag">{t.responsable}</span>}
                    {t.data_limit && (
                      <span className="tag date">{t.data_limit}</span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </CollapsibleSection>
      )}

      {/* Highlights (bookmarks) */}
      {meeting.bookmarks && meeting.bookmarks.length > 0 && (
        <CollapsibleSection title="Highlights" card={false} defaultOpen>
          <div className="participants">
            {meeting.bookmarks.map((bm) => (
              <button
                key={bm.id}
                type="button"
                className="tag"
                style={{ cursor: "pointer" }}
                onClick={() => jumpToMs(bm.atMs)}
              >
                [{formatTimestamp(bm.atMs)}]
                {bm.label ? ` ${bm.label}` : ""}
              </button>
            ))}
          </div>
        </CollapsibleSection>
      )}

      {/* Ask this meeting (S2) */}
      {transcript.length > 0 && (
        <CollapsibleSection title="Ask this meeting" card={false}>
          <form onSubmit={handleAsk} className="ask-form">
            <input
              type="text"
              className="ask-input"
              placeholder="What did we decide on pricing?"
              value={askInput}
              disabled={asking}
              onChange={(e) => setAskInput(e.target.value)}
            />
            <button
              type="submit"
              className="btn ghost"
              disabled={asking || !askInput.trim()}
            >
              {asking ? "Searching…" : "Ask"}
            </button>
          </form>
          {askAnswer && <p className="ask-answer">{askAnswer}</p>}
        </CollapsibleSection>
      )}

      {/* Transcript */}
      {transcript.length > 0 && (
        <CollapsibleSection
          title={isCleaned ? "Transcript (cleaned)" : "Transcript"}
          card={false}
          actions={<ExportButton onClick={exportTranscript} />}
        >
          <div className="transcript" ref={transcriptRef}>
            {transcript.map((u, i) => (
              <p
                className={`utterance${highlightIdx === i ? " highlighted" : ""}`}
                key={u.id ?? i}
                data-utterance-idx={i}
              >
                {typeof u.startMs === "number" && (
                  <span className="live-time">
                    [{formatTimestamp(u.startMs)}]
                  </span>
                )}
                <span className={`speaker${u.source ? ` ${u.source}` : ""}`}>
                  {u.speaker}
                </span>
                {u.text}
              </p>
            ))}
          </div>
        </CollapsibleSection>
      )}

      {/* Optional step: clean up transcript */}
      {status === "transcribed" && !isCleaned && (
        <div className="step-action">
          {working === "cleaning" ? (
            <span className="step-status">
              <span className="spinner" /> Cleaning transcript…
            </span>
          ) : (
            <button type="button" className="btn ghost" onClick={handleClean}>
              Clean transcript (optional)
            </button>
          )}
        </div>
      )}

      {/* Step 3: generate minutes */}
      {status === "transcribed" && working !== "cleaning" && (
        <div className="step-action">
          {working === "generating" ? (
            <span className="step-status">
              <span className="spinner" /> Generating minutes…
            </span>
          ) : (
            <button type="button" className="btn primary" onClick={handleActa}>
              Generate minutes
            </button>
          )}
        </div>
      )}

      {(transcribing ||
        working === "cleaning" ||
        working === "generating") && <ProcessingWarning />}

      {error && <div className="error">{error}</div>}
    </section>
  );
}
