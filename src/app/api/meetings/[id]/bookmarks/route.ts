import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { addMeetingBookmark } from "@/lib/store";
import { currentUserId } from "@/lib/currentUser";
import { VALID_MEETING_ID } from "@/lib/utterances";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  const { id } = await params;
  if (!VALID_MEETING_ID.test(id)) {
    return NextResponse.json({ error: "ID invàlid" }, { status: 400 });
  }
  const body = (await req.json().catch(() => null)) as {
    atMs?: unknown;
    label?: unknown;
  } | null;
  if (
    !body ||
    typeof body.atMs !== "number" ||
    !Number.isFinite(body.atMs) ||
    body.atMs < 0
  ) {
    return NextResponse.json({ error: "atMs invàlid" }, { status: 400 });
  }
  const label =
    typeof body.label === "string" && body.label.trim()
      ? body.label.trim().slice(0, 120)
      : undefined;

  const uid = await currentUserId(req);
  const meeting = await addMeetingBookmark(uid, id, {
    id: crypto.randomUUID(),
    atMs: Math.round(body.atMs),
    label,
  });
  if (!meeting) {
    return NextResponse.json({ error: "Reunió no trobada" }, { status: 404 });
  }
  return NextResponse.json({ meeting });
}
