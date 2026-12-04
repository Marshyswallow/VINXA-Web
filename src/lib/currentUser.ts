import type { NextRequest } from "next/server";
import { COOKIE_NAME, sessionUid } from "./auth";
import { DEFAULT_USER_ID } from "./users";

/** Id de l'usuari de la sessió actual (fallback a l'usuari per defecte). */
export async function currentUserId(req: NextRequest): Promise<string> {
  const uid = await sessionUid(req.cookies.get(COOKIE_NAME)?.value);
  return uid ?? DEFAULT_USER_ID;
}
