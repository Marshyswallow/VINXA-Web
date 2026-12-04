import { NextRequest, NextResponse } from "next/server";
import {
  getMeeting,
  deleteMeeting,
  updateMeeting,
  readMeetingAudio,
} from "@/lib/store";
import { extractPeaks } from "@/lib/audio";
import { currentUserId } from "@/lib/currentUser";

export const runtime = "nodejs";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const uid = await currentUserId(req);
  const { id } = await params;
  let meeting = await getMeeting(uid, id);
  if (!meeting) {
    return NextResponse.json({ error: "Reunió no trobada" }, { status: 404 });
  }

  // Backfill: si té àudio però no forma d'ona (reunions anteriors), la calcula i la desa.
  if (meeting.hasAudio && (!meeting.peaks || meeting.peaks.length === 0)) {
    try {
      const audio = await readMeetingAudio(uid, id);
      if (audio) {
        const peaks = await extractPeaks(audio);
        if (peaks) meeting = (await updateMeeting(uid, id, { peaks })) ?? meeting;
      }
    } catch {
      // si falla, es continua sense forma d'ona
    }
  }

  return NextResponse.json({ meeting });
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const uid = await currentUserId(req);
  const { id } = await params;
  const ok = await deleteMeeting(uid, id);
  if (!ok) {
    return NextResponse.json({ error: "Reunió no trobada" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
