"use client";

interface InstructionsCardProps {
  onClose: () => void;
}

export function InstructionsCard({ onClose }: InstructionsCardProps) {
  return (
    <div className="card">
      <div className="meeting-header">
        <h2 className="meeting-title-main">Instructions</h2>
        <button
          type="button"
          className="icon-btn"
          onClick={onClose}
          aria-label="Close instructions"
          title="Close"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
            <path
              d="M6 6l12 12M18 6L6 18"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </svg>
        </button>
      </div>

      <p className="acta-summary">
        Use <strong>Live</strong> mode for real-time meeting notes from your
        microphone and/or a shared browser tab, or <strong>Record &amp; Transcribe</strong>{" "}
        for long recordings with batch speaker diarization.
      </p>

      <div className="block">
        <h4>Live mode (recommended for calls)</h4>
        <ol className="list">
          <li>
            Switch to the <strong>Live</strong> tab. Optionally tick{" "}
            <strong>Include tab audio (&ldquo;Them&rdquo;)</strong> and choose
            your meeting language.
          </li>
          <li>
            Press the record button. If capturing a tab, select the call tab and
            make sure <strong>Share tab audio</strong> is checked. Use
            headphones to prevent echo.
          </li>
          <li>
            Watch real-time lines appear as <strong>You</strong> and{" "}
            <strong>Them</strong>. Click <strong>Highlight</strong> anytime to
            bookmark key moments.
          </li>
          <li>
            Press stop (or stop sharing the tab) to automatically generate a
            summary, decisions, and action items, then click{" "}
            <strong>Share link</strong> to copy a read-only link.
          </li>
        </ol>
      </div>

      <div className="block">
        <h4>Batch mode (record or import audio)</h4>
        <ol className="list">
          <li>
            Choose max duration and an approximate participant count, then
            record or import an audio file (saved as Opus).
          </li>
          <li>
            Click <strong>Transcribe audio</strong> (resumable if you close the
            tab), optionally clean up the transcript, and click{" "}
            <strong>Generate minutes</strong>.
          </li>
          <li>
            Audio, transcripts, and minutes/notes can be exported as{" "}
            <code>.md</code> files anytime.
          </li>
        </ol>
      </div>
    </div>
  );
}
