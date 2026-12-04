import { NextRequest, NextResponse } from "next/server";
import { getMeeting } from "@/lib/store";
import { currentUserId } from "@/lib/currentUser";
import { VALID_MEETING_ID } from "@/lib/utterances";
import type { LiveActionItem } from "@/lib/types";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };
type WebhookTarget = "generic" | "jira" | "azure-devops";

function parseWebhookUrl(raw: string | undefined): URL | null {
  if (!raw) return null;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url;
  } catch {
    return null;
  }
}

function buildWebhookPayload(
  target: WebhookTarget,
  meetingId: string,
  title: string,
  items: LiveActionItem[]
) {
  if (target === "jira") {
    return {
      source: "scriba-ai",
      target: "jira",
      meetingId,
      title,
      issues: items.map((i) => ({
        summary: i.task,
        assignee: i.owner,
        duedate: i.due,
      })),
    };
  }
  if (target === "azure-devops") {
    return {
      source: "scriba-ai",
      target: "azure-devops",
      meetingId,
      title,
      workItems: items.map((i) => ({
        "System.Title": i.task,
        "System.AssignedTo": i.owner,
        "Microsoft.VSTS.Scheduling.DueDate": i.due,
      })),
    };
  }
  return {
    source: "scriba-ai",
    target: "generic",
    meetingId,
    title,
    actionItems: items,
  };
}

export async function POST(req: NextRequest, { params }: Params) {
  const { id } = await params;
  if (!VALID_MEETING_ID.test(id)) {
    return NextResponse.json({ error: "ID invàlid" }, { status: 400 });
  }

  const webhookUrl = parseWebhookUrl(process.env.ACTION_WEBHOOK_URL);
  if (!webhookUrl) {
    return NextResponse.json(
      { error: "ACTION_WEBHOOK_URL no està configurat o no és vàlid al servidor" },
      { status: 400 }
    );
  }

  const body = (await req.json().catch(() => null)) as {
    target?: unknown;
  } | null;
  const target: WebhookTarget =
    body?.target === "jira" || body?.target === "azure-devops"
      ? body.target
      : "generic";

  const uid = await currentUserId(req);
  const meeting = await getMeeting(uid, id);
  if (!meeting) {
    return NextResponse.json({ error: "Reunió no trobada" }, { status: 404 });
  }

  const items: LiveActionItem[] =
    meeting.notes?.actionItems ??
    meeting.acta?.tasques.map((t) => ({
      owner: t.responsable || "Unassigned",
      task: t.tasca,
      due: t.data_limit || null,
    })) ??
    [];

  if (items.length === 0) {
    return NextResponse.json(
      { error: "Aquesta reunió no té tasques per enviar" },
      { status: 400 }
    );
  }

  const title = meeting.title || meeting.acta?.titol || "Meeting Notes";
  const payload = buildWebhookPayload(target, meeting.id, title, items);

  try {
    const res = await fetch(webhookUrl.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return NextResponse.json(
        { error: `El webhook ha respost amb error (${res.status})` },
        { status: 502 }
      );
    }
    return NextResponse.json({ ok: true, count: items.length, target });
  } catch {
    return NextResponse.json(
      { error: "No s'ha pogut connectar amb el webhook" },
      { status: 502 }
    );
  }
}
