// Sessió signada amb HMAC-SHA256 (Web Crypto), vàlida a Node i al middleware (Edge).

export const COOKIE_NAME = "acta_session";
const SESSION_DAYS = 7;

const encoder = new TextEncoder();

function secret(): string {
  const value = process.env.AUTH_SECRET;
  if (!value) throw new Error("Falta la variable d'entorn AUTH_SECRET");
  return value;
}

function toB64url(bytes: Uint8Array): string {
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(str: string): Uint8Array<ArrayBuffer> {
  const bin = atob(str.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function hmacKey(): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

type SessionData = { exp: number; uid?: string };

/** Crea un token de sessió signat, amb l'usuari i la caducitat. */
export async function createSessionToken(uid: string): Promise<string> {
  const exp = Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000;
  const payload = toB64url(encoder.encode(JSON.stringify({ exp, uid })));
  const sig = new Uint8Array(
    await crypto.subtle.sign("HMAC", await hmacKey(), encoder.encode(payload))
  );
  return `${payload}.${toB64url(sig)}`;
}

/** Verifica signatura i caducitat i, si són vàlides, retorna el payload. */
async function readValidPayload(token: string): Promise<SessionData | null> {
  try {
    const [payload, sig] = token.split(".");
    if (!payload || !sig) return null;

    const valid = await crypto.subtle.verify(
      "HMAC",
      await hmacKey(),
      fromB64url(sig),
      encoder.encode(payload)
    );
    if (!valid) return null;

    const data = JSON.parse(
      new TextDecoder().decode(fromB64url(payload))
    ) as SessionData;
    if (typeof data.exp !== "number" || data.exp <= Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

/** Verifica la signatura i la caducitat del token. */
export async function verifySessionToken(token: string): Promise<boolean> {
  return (await readValidPayload(token)) !== null;
}

/** Id de l'usuari del token si és vàlid; null altrament. */
export async function sessionUid(
  token: string | undefined
): Promise<string | null> {
  if (!token) return null;
  const data = await readValidPayload(token);
  return data?.uid ?? null;
}

export const SESSION_MAX_AGE = SESSION_DAYS * 24 * 60 * 60;
