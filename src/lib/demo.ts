import type { NextRequest } from "next/server";

export function isDemoMode(): boolean {
  return process.env.DEMO_MODE === "true";
}

export function isGuestUid(uid: string | null | undefined): boolean {
  return !!uid && uid.startsWith("guest_");
}

function envInt(name: string, fallback: number, min = 1): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n >= min ? n : fallback;
}

export const GUEST_MAX_MINUTES = envInt("GUEST_MAX_MINUTES", 15, 1);
export const GUEST_MAX_MEETINGS = envInt("GUEST_MAX_MEETINGS", 10, 1);
export const GUEST_TTL_HOURS = envInt("GUEST_TTL_HOURS", 24, 1);
export const RATE_LIMIT_WINDOW_MS = envInt(
  "RATE_LIMIT_WINDOW_MS",
  60_000,
  5_000
);
export const RATE_LIMIT_TOKEN_MAX = envInt("RATE_LIMIT_TOKEN_MAX", 20, 1);
export const RATE_LIMIT_MEETING_MAX = envInt("RATE_LIMIT_MEETING_MAX", 10, 1);

const buckets = new Map<string, number[]>();

export function clientIp(req: NextRequest): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}

/** Limitador de freqüència en memòria per finestra lliscant. */
export function checkRateLimit(
  bucket: string,
  key: string,
  max: number,
  windowMs = RATE_LIMIT_WINDOW_MS
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  const fullKey = `${bucket}:${key}`;
  const list = (buckets.get(fullKey) ?? []).filter((ts) => ts > cutoff);

  if (list.length >= max) {
    buckets.set(fullKey, list);
    const oldest = list[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    return { allowed: false, retryAfterSec };
  }

  list.push(now);
  buckets.set(fullKey, list);

  if (buckets.size > 5000) {
    for (const [k, v] of buckets) {
      if (v.length === 0 || v[v.length - 1] <= cutoff) {
        buckets.delete(k);
      }
    }
  }

  return { allowed: true, retryAfterSec: 0 };
}
