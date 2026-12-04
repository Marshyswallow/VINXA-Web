import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getSharedMeetingByToken } from "@/lib/store";
import { actaHasContent, notesHasContent } from "@/lib/types";
import { formatTimestamp } from "@/lib/format";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Shared Meeting Notes — VINXA Web",
  robots: {
    index: false,
    follow: false,
    nocache: true,
  },
};

type Props = { params: Promise<{ token: string }> };

function formatSharedDate(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default async function SharedMeetingPage({ params }: Props) {
  const { token } = await params;
  const meeting = await getSharedMeetingByToken(token);
  if (!meeting) notFound();

  const { notes, acta, utterances } = meeting;

  return (
    <main className="page share-page">
      <div className="header">
        <div className="header-text">
          <h1 className="title">VINXA Web</h1>
          <p className="subtitle">Shared read-only meeting notes</p>
        </div>
      </div>

      <article className="card meeting-card">
        <div className="meeting-header">
          <div>
            <h2 className="meeting-title-main">{meeting.title}</h2>
            <p className="muted-note">{formatSharedDate(meeting.createdAt)}</p>
          </div>
        </div>

        {notesHasContent(notes) && (
          <section className="share-section">
            {notes.summary && (
              <div className="block">
                <h3>Summary</h3>
                <p className="acta-summary">{notes.summary}</p>
              </div>
            )}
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
              </div>
            )}
          </section>
        )}

        {actaHasContent(acta) && (
          <section className="share-section">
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
          </section>
        )}

        {utterances.length > 0 && (
          <section className="share-section">
            <h3>Transcript</h3>
            <div className="transcript">
              {utterances.map((u, i) => (
                <p className="utterance" key={u.id ?? i}>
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
          </section>
        )}
      </article>
    </main>
  );
}
