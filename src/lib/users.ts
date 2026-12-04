import bcrypt from "bcryptjs";

/** Un usuari de l'app. `id` s'usa com a nom de carpeta a data/<id>. */
export type AppUser = { id: string; hashB64: string };

/** Usuari per defecte (sessions antigues i config d'usuari únic). */
export const DEFAULT_USER_ID = "carles";

/**
 * Llista d'usuaris. Prioritza AUTH_USERS_B64 (JSON en base64:
 * [{"id":"carles","hashB64":"..."},{"id":"olga","hashB64":"..."}]).
 * Si no hi és, cau enrere a l'usuari únic (AUTH_PASSWORD_HASH_B64 → "carles").
 */
export function getUsers(): AppUser[] {
  const raw = process.env.AUTH_USERS_B64;
  if (raw) {
    try {
      const list = JSON.parse(Buffer.from(raw.trim(), "base64").toString("utf8"));
      if (Array.isArray(list)) {
        const users = list.filter(
          (u): u is AppUser =>
            !!u && typeof u.id === "string" && typeof u.hashB64 === "string"
        );
        if (users.length) return users;
      }
    } catch {
      // config malformada → ignora i prova el fallback
    }
  }
  const legacy = process.env.AUTH_PASSWORD_HASH_B64;
  if (legacy) return [{ id: DEFAULT_USER_ID, hashB64: legacy }];
  return [];
}

/** Retorna l'id de l'usuari amb aquesta contrasenya, o null si cap encaixa. */
export async function findUserIdByPassword(
  password: string
): Promise<string | null> {
  if (!password) return null;
  for (const user of getUsers()) {
    const hash = Buffer.from(user.hashB64.trim(), "base64").toString("utf8");
    if (await bcrypt.compare(password, hash)) return user.id;
  }
  return null;
}
