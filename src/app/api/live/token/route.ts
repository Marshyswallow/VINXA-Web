import { NextRequest, NextResponse } from "next/server";
import { createStreamingToken, LANGUAGE } from "@/lib/assemblyai";
import { currentUserId } from "@/lib/currentUser";
import { isStreamingLanguage } from "@/lib/languages";
import {
  checkRateLimit,
  clientIp,
  isGuestUid,
  RATE_LIMIT_TOKEN_MAX,
} from "@/lib/demo";

export const runtime = "nodejs";

/** Genera un token temporal d'AssemblyAI streaming per a l'usuari autenticat. */
export async function POST(req: NextRequest) {
  try {
    const uid = await currentUserId(req);
    const key = isGuestUid(uid) ? uid : clientIp(req);
    const limit = checkRateLimit("live-token", key, RATE_LIMIT_TOKEN_MAX);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many token requests. Please try again in a few seconds." },
        {
          status: 429,
          headers: { "Retry-After": String(limit.retryAfterSec) },
        }
      );
    }

    const body = (await req.json().catch(() => null)) as {
      language?: unknown;
    } | null;
    const reqLang =
      typeof body?.language === "string" ? body.language.trim() : "";
    if (reqLang && !isStreamingLanguage(reqLang)) {
      return NextResponse.json(
        { error: `Language not supported for live streaming: ${reqLang}` },
        { status: 400 }
      );
    }

    const result = await createStreamingToken(300, reqLang || LANGUAGE);
    return NextResponse.json(result, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json(
      { error: `Could not generate streaming token: ${message}` },
      { status: 500 }
    );
  }
}
