import { NextRequest, NextResponse } from "next/server";
import { getMeeting } from "@/lib/store";
import { askMeeting } from "@/lib/acta";
import { displayUtterances } from "@/lib/types";
import { currentUserId } from "@/lib/currentUser";
import { VALID_MEETING_ID } from "@/lib/utterances";

export const runtime = "nodejs";
export const maxDuration = 120;

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  const { id } = await params;
  if (!VALID_MEETING_ID.test(id)) {
    return NextResponse.json({ error: "ID invàlid" }, { status: 400 });
  }
  const body = (await req.json().catch(() => null)) as {
    question?: unknown;
  } | null;
  const question =
    typeof body?.question === "string" ? body.question.trim() : "";
  if (!question || question.length > 500) {
    return NextResponse.json(
      { error: "Cal una pregunta vàlida (màx. 500 caràcters)" },
      { status: 400 }
    );
  }

  const uid = await currentUserId(req);
  const meeting = await getMeeting(uid, id);
  if (!meeting) {
    return NextResponse.json({ error: "Reunió no trobada" }, { status: 404 });
  }

  const utterances = displayUtterances(meeting);
  if (utterances.length === 0) {
    return NextResponse.json(
      { error: "La reunió encara no té transcripció" },
      { status: 400 }
    );
  }

  try {
    const { answer } = await askMeeting(utterances, question);
    return NextResponse.json({ answer });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error desconegut";
    return NextResponse.json(
      { error: `No s'ha pogut respondre la pregunta: ${message}` },
      { status: 500 }
    );
  }
}
