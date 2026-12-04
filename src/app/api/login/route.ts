import { NextRequest, NextResponse } from "next/server";
import { createSessionToken, COOKIE_NAME, SESSION_MAX_AGE } from "@/lib/auth";
import { findUserIdByPassword, getUsers } from "@/lib/users";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    const { password } = (await req.json()) as { password?: string };

    if (getUsers().length === 0) {
      return NextResponse.json(
        { error: "Login no configurat (falta AUTH_USERS_B64 o AUTH_PASSWORD_HASH_B64)" },
        { status: 500 }
      );
    }

    const uid = password ? await findUserIdByPassword(password) : null;
    if (!uid) {
      return NextResponse.json(
        { error: "Contrasenya incorrecta" },
        { status: 401 }
      );
    }

    const res = NextResponse.json({ ok: true });
    res.cookies.set(COOKIE_NAME, await createSessionToken(uid), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_MAX_AGE,
    });
    return res;
  } catch {
    return NextResponse.json({ error: "Error inesperat" }, { status: 500 });
  }
}
