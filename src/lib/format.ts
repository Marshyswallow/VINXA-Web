import type { Acta, Notes, Utterance } from "./types";

export function formatTime(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60)
    .toString()
    .padStart(2, "0");
  const s = (totalSeconds % 60).toString().padStart(2, "0");
  return `${m}:${s}`;
}

/** Timestamp d'una línia: `[mm:ss]` o `[hh:mm:ss]` si passa d'una hora. */
export function formatTimestamp(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60)
    .toString()
    .padStart(2, "0");
  const s = (total % 60).toString().padStart(2, "0");
  return h > 0 ? `${h}:${m}:${s}` : `${m}:${s}`;
}

function formatUtteranceMarkdown(u: Utterance): string {
  const prefix =
    typeof u.startMs === "number" ? `[${formatTimestamp(u.startMs)}] ` : "";
  return `${prefix}**${u.speaker}:** ${u.text}`;
}

/** Converteix una acta en Markdown per exportar-la. */
export function actaToMarkdown(acta: Acta, utterances: Utterance[]): string {
  const lines: string[] = [`# ${acta.titol}`, ""];

  if (acta.participants.length) {
    lines.push(`**Participants:** ${acta.participants.join(", ")}`, "");
  }
  if (acta.resum) {
    lines.push("## Resum", "", acta.resum, "");
  }
  if (acta.punts_tractats.length) {
    lines.push("## Punts tractats", "");
    acta.punts_tractats.forEach((p) => lines.push(`- ${p}`));
    lines.push("");
  }
  if (acta.acords.length) {
    lines.push("## Acords", "");
    acta.acords.forEach((a) => lines.push(`- ${a}`));
    lines.push("");
  }
  if (acta.tasques.length) {
    lines.push(
      "## Tasques",
      "",
      "| Tasca | Responsable | Data límit |",
      "| --- | --- | --- |"
    );
    acta.tasques.forEach((t) =>
      lines.push(
        `| ${t.tasca} | ${t.responsable || "—"} | ${t.data_limit || "—"} |`
      )
    );
    lines.push("");
  }

  lines.push("---", "", "## Transcripció completa", "");
  utterances.forEach((u) => lines.push(formatUtteranceMarkdown(u), ""));

  return lines.join("\n");
}

/** Converteix les notes en directe en Markdown per exportar-les. */
export function notesToMarkdown(
  notes: Notes,
  utterances: Utterance[],
  title = "Meeting Notes"
): string {
  const lines: string[] = [`# ${title}`, ""];

  if (notes.summary) {
    lines.push("## Summary", "", notes.summary, "");
  }
  if (notes.decisions.length) {
    lines.push("## Decisions", "");
    notes.decisions.forEach((d) => lines.push(`- ${d}`));
    lines.push("");
  }
  if (notes.actionItems.length) {
    lines.push(
      "## Action Items",
      "",
      "| Owner | Task | Due |",
      "| --- | --- | --- |"
    );
    notes.actionItems.forEach((item) =>
      lines.push(
        `| ${item.owner || "Unassigned"} | ${item.task} | ${item.due ?? "—"} |`
      )
    );
    lines.push("");
  }

  lines.push("---", "", "## Transcript", "");
  utterances.forEach((u) => lines.push(formatUtteranceMarkdown(u), ""));

  return lines.join("\n");
}

/** Converteix només la transcripció per interlocutors en Markdown. */
export function transcriptToMarkdown(
  utterances: Utterance[],
  title = "Transcripció"
): string {
  const lines: string[] = [`# ${title}`, ""];
  utterances.forEach((u) => lines.push(formatUtteranceMarkdown(u), ""));
  return lines.join("\n");
}

/** Genera un slug per als noms de fitxer. */
export function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "reunio"
  );
}

export function downloadText(filename: string, text: string): void {
  const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
