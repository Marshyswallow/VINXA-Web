import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { COOKIE_NAME, sessionUid } from "@/lib/auth";
import { GUEST_MAX_MINUTES, isGuestUid } from "@/lib/demo";

export const runtime = "nodejs";

/** Usuari de la sessió actual (per mostrar-lo a la interfície). */
export async function GET() {
  const token = (await cookies()).get(COOKIE_NAME)?.value;
  const uid = await sessionUid(token);
  const guest = isGuestUid(uid);
  return NextResponse.json({
    uid,
    isGuest: guest,
    guestMaxMinutes: guest ? GUEST_MAX_MINUTES : null,
  });
}
