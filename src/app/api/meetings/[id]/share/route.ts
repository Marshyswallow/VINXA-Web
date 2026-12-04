import { NextRequest, NextResponse } from "next/server";
import { createShareLink, revokeShareLink } from "@/lib/store";
import { currentUserId } from "@/lib/currentUser";
import { VALID_MEETING_ID } from "@/lib/utterances";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  const { id } = await params;
  if (!VALID_MEETING_ID.test(id)) {
    return NextResponse.json({ error: "ID invàlid" }, { status: 400 });
  }
  const uid = await currentUserId(req);
  const share = await createShareLink(uid, id);
  if (!share) {
    return NextResponse.json({ error: "Reunió no trobada" }, { status: 404 });
  }
  return NextResponse.json({ share });
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const { id } = await params;
  if (!VALID_MEETING_ID.test(id)) {
    return NextResponse.json({ error: "ID invàlid" }, { status: 400 });
  }
  const uid = await currentUserId(req);
  const ok = await revokeShareLink(uid, id);
  if (!ok) {
    return NextResponse.json({ error: "Reunió no trobada" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
