import { NextRequest, NextResponse } from "next/server";
import {
  appendMeetingUtterances,
  getMeeting,
  updateMeeting,
} from "@/lib/store";
import { generateNotes } from "@/lib/acta";
import { LANGUAGE } from "@/lib/assemblyai";
import { currentUserId } from "@/lib/currentUser";
import { sanitizeUtterances, VALID_MEETING_ID } from "@/lib/utterances";

export const runtime = "nodejs";
export const maxDuration = 300;

type Params = { params: Promise<{ id: string }> };

/** Finalitza una reunió en directe: desa les darreres intervencions, ordena
 *  mic + tab per startMs i genera les notes automàticament. */
export async function POST(req: NextRequest, { params }: Params) {
  const { id } = await params;
  if (!VALID_MEETING_ID.test(id)) {
    return NextResponse.json({ error: "ID invàlid" }, { status: 400 });
  }

  const uid = await currentUserId(req);
  const body = (await req.json().catch(() => null)) as {
    utterances?: unknown;
    language?: unknown;
  } | null;

  let meeting = await getMeeting(uid, id);
  if (!meeting) {
    return NextResponse.json({ error: "Reunió no trobada" }, { status: 404 });
  }

  if (body && body.utterances !== undefined) {
    const incoming = sanitizeUtterances(body.utterances);
    if (!incoming) {
      return NextResponse.json(
        { error: "Camp 'utterances' invàlid" },
        { status: 400 }
      );
    }
    if (incoming.length > 0) {
      meeting = (await appendMeetingUtterances(uid, id, incoming)) ?? meeting;
    }
  }

  if (meeting.utterances.length === 0) {
    return NextResponse.json({ meeting });
  }

  const language =
    typeof body?.language === "string" && body.language.trim()
      ? body.language.trim()
      : LANGUAGE;

  try {
    const { notes, usage } = await generateNotes(meeting.utterances, language);
    const updated = await updateMeeting(uid, id, {
      notes,
      llm: usage,
      title:
        meeting.title ||
        `Live · ${new Date(meeting.createdAt).toLocaleString()}`,
    });
    return NextResponse.json({ meeting: updated ?? meeting });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error desconegut";
    return NextResponse.json(
      {
        error: `Notes automàtiques fallides: ${message}`,
        meeting,
      },
      { status: 500 }
    );
  }
}
