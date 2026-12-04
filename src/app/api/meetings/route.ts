import { NextRequest, NextResponse } from "next/server";
import {
  listMeetings,
  createAudioMeeting,
  createLiveMeeting,
  cleanupOldGuests,
} from "@/lib/store";
import { transcodeToOpus } from "@/lib/audio";
import { currentUserId } from "@/lib/currentUser";
import {
  checkRateLimit,
  clientIp,
  GUEST_MAX_MEETINGS,
  GUEST_TTL_HOURS,
  isGuestUid,
  RATE_LIMIT_MEETING_MAX,
} from "@/lib/demo";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  try {
    const uid = await currentUserId(req);
    const meetings = await listMeetings(uid);
    return NextResponse.json({ meetings });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error desconegut";
    return NextResponse.json(
      { error: `No s'ha pogut llegir l'històric: ${message}` },
      { status: 500 }
    );
  }
}

/** Pas 1: desa l'àudio (transcodificat a Opus) com a nova reunió.
 *  El cos és l'àudio binari cru (evita el parser multipart, fràgil amb fitxers grans). */
export async function POST(req: NextRequest) {
  try {
    const uid = await currentUserId(req);
    const guest = isGuestUid(uid);
    const rateKey = guest ? uid : clientIp(req);
    const limit = checkRateLimit("meeting-create", rateKey, RATE_LIMIT_MEETING_MAX);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many meetings created recently. Please wait a few seconds." },
        {
          status: 429,
          headers: { "Retry-After": String(limit.retryAfterSec) },
        }
      );
    }

    if (guest) {
      void cleanupOldGuests(GUEST_TTL_HOURS * 3600 * 1000);
      const existing = await listMeetings(uid);
      if (existing.length >= GUEST_MAX_MEETINGS) {
        return NextResponse.json(
          {
            error: `Demo limit reached (${GUEST_MAX_MEETINGS} meetings). Delete one to continue.`,
          },
          { status: 429 }
        );
      }
    }

    const contentType = req.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const body = (await req.json().catch(() => null)) as {
        mode?: unknown;
      } | null;
      if (!body || body.mode !== "live") {
        return NextResponse.json(
          { error: "Invalid request: mode='live' is required" },
          { status: 400 }
        );
      }
      const meeting = await createLiveMeeting(uid);
      return NextResponse.json({ meeting }, { status: 201 });
    }

    const bytes = Buffer.from(await req.arrayBuffer());
    if (bytes.length === 0) {
      return NextResponse.json(
        { error: "No audio received" },
        { status: 400 }
      );
    }

    const speakersRaw = req.nextUrl.searchParams.get("speakers");
    const speakers = speakersRaw ? parseInt(speakersRaw, 10) : NaN;
    const durationRaw = req.nextUrl.searchParams.get("duration");
    const duration = durationRaw ? parseInt(durationRaw, 10) : NaN;

    // Transcode to Opus when ffmpeg is available; otherwise store the raw
    // browser audio so batch transcription and diarization still work.
    const opus = await transcodeToOpus(bytes);
    const audioToStore = opus ?? bytes;

    const meeting = await createAudioMeeting(
      uid,
      audioToStore,
      Number.isFinite(speakers) ? speakers : undefined,
      Number.isFinite(duration) ? duration : undefined
    );
    return NextResponse.json({ meeting });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json(
      { error: `Could not save audio: ${message}` },
      { status: 500 }
    );
  }
}
