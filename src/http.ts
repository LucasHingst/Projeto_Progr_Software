import { db } from "./db";

export type JsonObject = Record<string, unknown>;

export type SafeUser = {
  id: number;
  username: string;
  email?: string;
  bio: string;
  avatar: string | null;
};

export type AppRole = "USER" | "ADMIN";
export type AuthenticatedUser = SafeUser & { role: AppRole };

/** Serializa somente os campos de conta permitidos; nunca inclui role ou dados de sessão. */
export function serializeAccount(user: SafeUser): SafeUser {
  return { id: user.id, username: user.username, email: user.email, bio: user.bio, avatar: user.avatar };
}

export function errorResponse(message: string, status = 400): Response {
  return Response.json({ message }, { status });
}

export function successResponse<T>(data: T, status = 200): Response {
  return Response.json({ data }, { status });
}

export async function readBody(req: Request, maxBytes = 2_800_000): Promise<JsonObject | Response> {
  const declaredLength = Number(req.headers.get("content-length") || 0);
  if (declaredLength > maxBytes) return errorResponse("Corpo da requisição acima do limite permitido.", 413);

  let raw: string;
  try {
    raw = await req.text();
  } catch {
    return errorResponse("Não foi possível ler o corpo da requisição.");
  }

  if (new TextEncoder().encode(raw).byteLength > maxBytes) {
    return errorResponse("Corpo da requisição acima do limite permitido.", 413);
  }

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return errorResponse("O corpo da requisição deve conter JSON válido.");
  }

  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return errorResponse("O corpo da requisição deve ser um objeto JSON.");
  }
  return value as JsonObject;
}

export function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function validEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

export function idFromParam(value: string): number | null {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function finiteNumber(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value;
}

export function isUniqueError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("UNIQUE constraint failed") || message.includes("SQLITE_CONSTRAINT_UNIQUE");
}

export function getCookie(req: Request, name: string): string | null {
  const cookieHeader = req.headers.get("cookie");
  if (!cookieHeader) return null;
  for (const item of cookieHeader.split(";")) {
    const [key, ...rest] = item.trim().split("=");
    if (key === name) {
      try {
        return decodeURIComponent(rest.join("="));
      } catch {
        return null;
      }
    }
  }
  return null;
}

export async function sha256(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function currentUser(req: Request): Promise<AuthenticatedUser | null> {
  const token = getCookie(req, "sticker_mural_session");
  if (!token) return null;
  const tokenHash = await sha256(token);
  const now = new Date().toISOString();
  const user = db.query(`
    SELECT u.id, u.username, u.email, u.bio, u.avatar, u.role
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ?
  `).get(tokenHash, now) as AuthenticatedUser | null;
  return user ?? null;
}

export async function requireAuth(req: Request): Promise<AuthenticatedUser | Response> {
  const user = await currentUser(req);
  return user ?? errorResponse("Autenticação necessária.", 401);
}

export function userIsResponse(value: AuthenticatedUser | Response): value is Response {
  return value instanceof Response;
}

export function cookieForSession(token: string, maxAgeSeconds: number): string {
  const isProduction = process.env.NODE_ENV === "production" || process.env.APP_ENV === "production";
  const secure = isProduction ? "; Secure" : "";
  return `sticker_mural_session=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

export async function createSession(userId: number): Promise<string> {
  const random = new Uint8Array(32);
  crypto.getRandomValues(random);
  const token = Array.from(random, (byte) => byte.toString(16).padStart(2, "0")).join("");
  const tokenHash = await sha256(token);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  db.query("DELETE FROM sessions WHERE expires_at <= ?").run(new Date().toISOString());
  db.query("INSERT INTO sessions (user_id, token_hash, expires_at) VALUES (?, ?, ?)").run(userId, tokenHash, expiresAt);
  return token;
}

export function revokeAllUserSessions(userId: number): void {
  db.query("DELETE FROM sessions WHERE user_id = ?").run(userId);
}

export async function deleteSession(req: Request): Promise<void> {
  const token = getCookie(req, "sticker_mural_session");
  if (!token) return;
  const tokenHash = await sha256(token);
  db.query("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
}

export function withCookie(response: Response, cookie: string): Response {
  const headers = new Headers(response.headers);
  headers.append("Set-Cookie", cookie);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export function withoutSessionCookie(response: Response): Response {
  const isProduction = process.env.NODE_ENV === "production" || process.env.APP_ENV === "production";
  const secure = isProduction ? "; Secure" : "";
  const headers = new Headers(response.headers);
  headers.append("Set-Cookie", `sticker_mural_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secure}`);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export function publicUserById(id: number): SafeUser | null {
  return db.query("SELECT id, username, bio, avatar FROM users WHERE id = ?").get(id) as SafeUser | null;
}
