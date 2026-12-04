import { NextRequest, NextResponse } from "next/server";
import { appendMeetingUtterances, getMeeting } from "@/lib/store";
import { currentUserId } from "@/lib/currentUser";
import { sanitizeUtterances, VALID_MEETING_ID } from "@/lib/utterances";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  const { id } = await params;
  if (!VALID_MEETING_ID.test(id)) {
    return NextResponse.json({ error: "ID invàlid" }, { status: 400 });
  }
  const uid = await currentUserId(req);
  const meeting = await getMeeting(uid, id);
  if (!meeting) {
    return NextResponse.json({ error: "Reunió no trobada" }, { status: 404 });
  }
  return NextResponse.json({ utterances: meeting.utterances });
}

export async function POST(req: NextRequest, { params }: Params) {
  const { id } = await params;
  if (!VALID_MEETING_ID.test(id)) {
    return NextResponse.json({ error: "ID invàlid" }, { status: 400 });
  }
  const body = (await req.json().catch(() => null)) as {
    utterances?: unknown;
  } | null;
  const utterances = sanitizeUtterances(body?.utterances);
  if (!utterances) {
    return NextResponse.json(
      { error: "Cos invàlid: cal un array 'utterances'" },
      { status: 400 }
    );
  }
  const uid = await currentUserId(req);
  if (utterances.length === 0) {
    const meeting = await getMeeting(uid, id);
    if (!meeting) {
      return NextResponse.json({ error: "Reunió no trobada" }, { status: 404 });
    }
    return NextResponse.json({ meeting });
  }

  const updated = await appendMeetingUtterances(uid, id, utterances);
  if (!updated) {
    return NextResponse.json({ error: "Reunió no trobada" }, { status: 404 });
  }
  return NextResponse.json({ meeting: updated });
}
