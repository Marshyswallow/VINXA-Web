import { NextRequest, NextResponse } from "next/server";
import { getMeeting, updateMeeting, readMeetingAudio } from "@/lib/store";
import {
  startTranscriptionFromBytes,
  getTranscriptionStatus,
} from "@/lib/assemblyai";
import { currentUserId } from "@/lib/currentUser";

export const runtime = "nodejs";
export const maxDuration = 300;

/** Pas 2 (inici): encua la transcripció de l'àudio de la reunió. */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const uid = await currentUserId(req);
  const { id } = await params;
  try {
    const meeting = await getMeeting(uid, id);
    if (!meeting) {
      return NextResponse.json({ error: "Meeting not found" }, { status: 404 });
    }
    if (meeting.utterances.length) {
      return NextResponse.json({ meeting }); // already transcribed
    }

    const audio = await readMeetingAudio(uid, id);
    if (!audio) {
      return NextResponse.json(
        { error: "This meeting has no audio to transcribe" },
        { status: 400 }
      );
    }

    const transcriptId = await startTranscriptionFromBytes(
      audio,
      meeting.speakers
    );
    const updated = await updateMeeting(uid, id, { transcriptId });
    return NextResponse.json({ meeting: updated });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json(
      { error: `Could not start transcription: ${message}` },
      { status: 500 }
    );
  }
}

/** Pas 2 (comprovació/represa): consulta l'estat i, si està llest, el desa. */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const uid = await currentUserId(req);
  const { id } = await params;
  try {
    const meeting = await getMeeting(uid, id);
    if (!meeting) {
      return NextResponse.json({ error: "Meeting not found" }, { status: 404 });
    }
    if (meeting.utterances.length) {
      return NextResponse.json({ status: "completed", meeting });
    }
    if (!meeting.transcriptId) {
      return NextResponse.json({ status: "idle", meeting });
    }

    const result = await getTranscriptionStatus(meeting.transcriptId);
    if (result.status === "completed") {
      if (result.utterances.length === 0) {
        const updated = await updateMeeting(uid, id, { transcriptId: undefined });
        return NextResponse.json({
          status: "error",
          error:
            "No speech detected in audio. Make sure the recording has sound and try again.",
          meeting: updated,
        });
      }
      const updated = await updateMeeting(uid, id, {
        utterances: result.utterances,
      });
      return NextResponse.json({ status: "completed", meeting: updated });
    }
    if (result.status === "error") {
      const updated = await updateMeeting(uid, id, { transcriptId: undefined });
      return NextResponse.json({
        status: "error",
        error: result.error ?? "Transcription failed",
        meeting: updated,
      });
    }
    return NextResponse.json({ status: result.status, meeting });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json(
      { error: `Could not check transcription: ${message}` },
      { status: 500 }
    );
  }
}
