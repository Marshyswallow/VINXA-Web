import { NextRequest, NextResponse } from "next/server";
import { getSharedMeetingByToken } from "@/lib/store";

export const runtime = "nodejs";

type Params = { params: Promise<{ token: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  const { token } = await params;
  const meeting = await getSharedMeetingByToken(token);
  if (!meeting) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  return NextResponse.json(
    { meeting },
    {
      headers: {
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex, nofollow, noarchive",
      },
    }
  );
}
