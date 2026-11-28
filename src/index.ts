import { join } from "node:path";
import { db } from "./db";
import { uploadDirectory } from "./media";
import {
  cookieForSession,
  createSession,
  currentUser,
  deleteSession,
  errorResponse,
  idFromParam,
  readBody,
  requireAuth,
  revokeAllUserSessions,
  serializeAccount,
  successResponse,
  userIsResponse,
  withCookie,
  withoutSessionCookie
} from "./http";
import {
  HttpError,
  addStickerToCollection,
  addStickerToMural,
  createCollection,
  createMural,
  createSticker,
  createUser,
  deleteCollection,
  deleteMural,
  deleteSticker,
  deleteUser,
  findUserForLogin,
  getCollection,
  getMural,
  getPublicUser,
  getSticker,
  getStickerModerationStatus,
  listCollections,
  listMurals,
  listSavedMurals,
  listStickers,
  listUserMurals,
  listUsersForDevelopment,
  moderateStickerAsAdmin,
  removeMuralSticker,
  removeStickerFromCollection,
  replaceUser,
  setMuralInteraction,
  updateCollection,
  updateMural,
  updateMuralSticker,
  updateSticker,
  updateUser,
  listMuralStickers
} from "./services";

const rawPort = process.env.PORT ?? "3000";
const port = Number(rawPort);
const isProduction = process.env.NODE_ENV === "production" || process.env.APP_ENV === "production";

if (!Number.isInteger(port) || port < 0 || port > 65535 || (port === 0 && !["test", "development"].includes(process.env.NODE_ENV || ""))) {
  throw new Error("PORT deve ser um inteiro entre 1 e 65535 (porta 0 somente em testes/desenvolvimento).");
}
if (process.env.APP_ORIGIN) {
  let configured: URL;
  try { configured = new URL(process.env.APP_ORIGIN); } catch { throw new Error("APP_ORIGIN inválida."); }
  if (configured.origin !== process.env.APP_ORIGIN) throw new Error("APP_ORIGIN deve conter somente a origem, sem caminho ou barra final.");
}
if (isProduction) {
  if (process.env.NODE_ENV !== "production" || process.env.APP_ENV !== "production") {
    throw new Error("Em produção, defina NODE_ENV=production e APP_ENV=production.");
  }
  const configuredOrigin = process.env.APP_ORIGIN;
  if (!configuredOrigin) throw new Error("APP_ORIGIN é obrigatório em produção.");
  let parsedOrigin: URL;
  try { parsedOrigin = new URL(configuredOrigin); } catch { throw new Error("APP_ORIGIN deve ser uma origem HTTPS válida."); }
  if (parsedOrigin.protocol !== "https:" || parsedOrigin.origin !== configuredOrigin) {
    throw new Error("APP_ORIGIN em produção deve ser HTTPS e conter somente a origem, sem caminho.");
  }
  if (process.env.MODERATION_API_URL) {
    let moderationUrl: URL;
    try { moderationUrl = new URL(process.env.MODERATION_API_URL); } catch { throw new Error("MODERATION_API_URL inválida."); }
    if (moderationUrl.protocol !== "https:") throw new Error("MODERATION_API_URL deve usar HTTPS em produção.");
  }
}

class RateLimitError extends HttpError {
  constructor(public retryAfter: number) { super("Muitas tentativas. Aguarde antes de tentar novamente.", 429); }
}

type RateLimitEntry = { count: number; resetAt: number };
const rateLimits = new Map<string, RateLimitEntry>();
const requestIpForRequest = new WeakMap<Request, string>();
function enforceRateLimit(key: string, limit: number, windowMs: number): void {
  const now = Date.now();
  for (const [entryKey, entry] of rateLimits) {
    if (entry.resetAt <= now) rateLimits.delete(entryKey);
  }
  // Limite defensivo para não permitir crescimento ilimitado por IPs descartáveis.
  while (rateLimits.size >= 10000 && !rateLimits.has(key)) {
    const oldestKey = rateLimits.keys().next().value;
    if (oldestKey === undefined) break;
    rateLimits.delete(oldestKey);
  }
  const current = rateLimits.get(key);
  if (!current || current.resetAt <= now) {
    rateLimits.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }
  if (current.count >= limit) throw new RateLimitError(Math.max(1, Math.ceil((current.resetAt - now) / 1000)));
  current.count += 1;
}

function hasTrustedOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  try {
    const received = new URL(origin).origin;
    const expected = process.env.APP_ORIGIN ? new URL(process.env.APP_ORIGIN).origin : new URL(req.url).origin;
    return received === expected;
  } catch { return false; }
}

async function authenticatedUser(req: Request) {
  const user = await requireAuth(req);
  if (userIsResponse(user)) throw new HttpError("Autenticação necessária.", 401);
  return user;
}

async function requireAdminUser(req: Request) {
  const user = await authenticatedUser(req);
  if (user.role !== "ADMIN") throw new HttpError("Permissão administrativa necessária.", 403);
  return user;
}

async function jsonBody(req: Request) {
  const body = await readBody(req);
  if (body instanceof Response) throw new HttpError((await body.json() as { message: string }).message, body.status);
  return body;
}

function pathId(value: string): number {
  const id = idFromParam(value);
  if (id === null) throw new HttpError("ID inválido.");
  return id;
}

function notFound() {
  return errorResponse("Rota não encontrada.", 404);
}

async function serveStatic(pathname: string): Promise<Response | null> {
  const isDevelopment = process.env.NODE_ENV !== "production" && process.env.APP_ENV !== "production";
  const staticFiles: Record<string, { file: string; type: string }> = {
    "/": { file: "public/index.html", type: "text/html; charset=utf-8" },
    "/app.js": { file: "public/app.js", type: "text/javascript; charset=utf-8" },
    "/styles.css": { file: "public/styles.css", type: "text/css; charset=utf-8" },
    ...(isDevelopment ? {
      "/teste.html": { file: "src/teste.html", type: "text/html; charset=utf-8" },
      "/teste.css": { file: "src/teste.css", type: "text/css; charset=utf-8" },
      "/teste.js": { file: "public/teste.js", type: "text/javascript; charset=utf-8" }
    } : {})
  };
  const item = staticFiles[pathname];
  if (item) {
    const file = Bun.file(join(process.cwd(), item.file));
    if (!(await file.exists())) return errorResponse("Arquivo estático não encontrado.", 404);
    return new Response(file, { headers: { "Content-Type": item.type, "Cache-Control": "no-cache" } });
  }

  const uploadMatch = /^\/uploads\/([a-f0-9-]+\.(?:png|jpg|webp))$/.exec(pathname);
  if (uploadMatch) {
    const file = Bun.file(join(uploadDirectory, uploadMatch[1]));
    if (!(await file.exists())) return errorResponse("Imagem não encontrada.", 404);
    const extension = uploadMatch[1].split(".").pop();
    const type = extension === "png" ? "image/png" : extension === "jpg" ? "image/jpeg" : "image/webp";
    return new Response(file, { headers: { "Content-Type": type, "Cache-Control": "public, max-age=86400" } });
  }
  return null;
}

async function handleRequest(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/$/, "") || "/";
  const method = req.method.toUpperCase();

  const staticResponse = method === "GET" ? await serveStatic(path) : null;
  if (staticResponse) return staticResponse;

  // Diagnóstico básico do servidor.
  if (path === "/health" && method === "GET") {
    return successResponse({ status: "ok", runtime: "Bun", database: "SQLite" });
  }

  // Autenticação.
  if (path === "/auth/register" && method === "POST") {
    const body = await jsonBody(req);
    const user = await createUser(body);
    const token = await createSession(user.id);
    return withCookie(successResponse({ user }, 201), cookieForSession(token, 7 * 24 * 60 * 60));
  }

  if (path === "/auth/login" && method === "POST") {
    const body = await jsonBody(req);
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!email || !password) throw new HttpError("Informe email e senha.");
    const user = findUserForLogin(email);
    if (!user || !(await Bun.password.verify(password, user.password_hash))) {
      throw new HttpError("Email ou senha incorretos.", 401);
    }
    const token = await createSession(user.id);
    const safeUser = { id: user.id, username: user.username, email: user.email };
    return withCookie(successResponse({ user: safeUser }), cookieForSession(token, 7 * 24 * 60 * 60));
  }

  if (path === "/auth/logout" && method === "POST") {
    await deleteSession(req);
    return withoutSessionCookie(successResponse({ message: "Sessão encerrada." }));
  }

  if (path === "/auth/me" && method === "GET") {
    const user = await authenticatedUser(req);
    return successResponse({ user: serializeAccount(user) });
  }

  // Compatibilidade com o CRUD de desenvolvimento que já existia.
  if (path === "/user" && method === "GET") {
    if (process.env.NODE_ENV === "production" || process.env.APP_ENV === "production") {
      throw new HttpError("Rota disponível apenas no ambiente de desenvolvimento.", 403);
    }
    return successResponse(listUsersForDevelopment());
  }

  if (path === "/user" && method === "POST") {
    const user = await createUser(await jsonBody(req));
    return successResponse({ user }, 201);
  }

  if (path === "/user/me/saved-murals" && method === "GET") {
    const user = await authenticatedUser(req);
    return successResponse(listSavedMurals(user.id));
  }

  const userMuralsMatch = /^\/user\/([^/]+)\/murals$/.exec(path);
  if (userMuralsMatch && method === "GET") {
    const viewer = await currentUser(req);
    return successResponse(listUserMurals(pathId(userMuralsMatch[1]), viewer?.id ?? null));
  }

  const userMatch = /^\/user\/([^/]+)$/.exec(path);
  if (userMatch) {
    const id = pathId(userMatch[1]);
    if (method === "GET") {
      const viewer = await currentUser(req);
      if (viewer?.id === id) return successResponse({ user: serializeAccount(viewer) });
      const user = getPublicUser(id);
      if (!user) throw new HttpError("Usuário não encontrado.", 404);
      return successResponse({ user });
    }
    if (method === "PUT") {
      const viewer = await authenticatedUser(req);
      if (viewer.id !== id) throw new HttpError("Você não pode editar outro usuário.", 403);
      const body = await jsonBody(req);
      const updated = await replaceUser(id, body);
      revokeAllUserSessions(id);
      return withoutSessionCookie(successResponse({ user: updated, message: "Senha atualizada. Entre novamente." }));
    }
    if (method === "PATCH") {
      const viewer = await authenticatedUser(req);
      if (viewer.id !== id) throw new HttpError("Você não pode editar outro usuário.", 403);
      const body = await jsonBody(req);
      const passwordChanged = body.password !== undefined;
      const updated = await updateUser(id, body);
      if (passwordChanged) {
        revokeAllUserSessions(id);
        return withoutSessionCookie(successResponse({ user: updated, message: "Senha atualizada. Entre novamente." }));
      }
      return successResponse({ user: updated });
    }
    if (method === "DELETE") {
      const viewer = await authenticatedUser(req);
      if (viewer.id !== id) throw new HttpError("Você não pode excluir outro usuário.", 403);
      await deleteSession(req);
      deleteUser(id);
      return withoutSessionCookie(successResponse({ message: "Conta e dados pessoais removidos." }));
    }
  }

  // Biblioteca e envio de stickers.
  if (path === "/sticker" && method === "GET") {
    const viewer = await currentUser(req);
    return successResponse(listStickers(viewer?.id ?? null, url.searchParams));
  }
  if (path === "/sticker" && method === "POST") {
    const user = await authenticatedUser(req);
    const clientIp = requestIpForRequest.get(req) ?? "unknown";
    enforceRateLimit(`sticker:${clientIp}:${user.id}`, 20, 60 * 60 * 1000);
    return successResponse(await createSticker(user.id, await jsonBody(req)), 201);
  }

  const moderationStatusMatch = /^\/sticker\/([^/]+)\/moderation$/.exec(path);
  if (moderationStatusMatch && method === "GET") {
    const user = await authenticatedUser(req);
    return successResponse(getStickerModerationStatus(pathId(moderationStatusMatch[1]), user.id));
  }

  const stickerMatch = /^\/sticker\/([^/]+)$/.exec(path);
  if (stickerMatch) {
    const id = pathId(stickerMatch[1]);
    if (method === "GET") {
      const viewer = await currentUser(req);
      const sticker = getSticker(id, viewer?.id ?? null);
      if (!sticker) throw new HttpError("Sticker não encontrado.", 404);
      return successResponse(sticker);
    }
    if (method === "PATCH") {
      const user = await authenticatedUser(req);
      return successResponse(await updateSticker(id, user.id, await jsonBody(req)));
    }
    if (method === "DELETE") {
      const user = await authenticatedUser(req);
      deleteSticker(id, user.id);
      return successResponse({ message: "Sticker removido da biblioteca. Histórico preservado." });
    }
  }

  // Explorar e administrar murais.
  if (path === "/mural/public" && method === "GET") {
    const params = new URLSearchParams(url.searchParams);
    params.set("public", "true");
    const viewer = await currentUser(req);
    return successResponse(listMurals(viewer?.id ?? null, params));
  }
  if (path === "/mural" && method === "GET") {
    const viewer = await currentUser(req);
    return successResponse(listMurals(viewer?.id ?? null, url.searchParams));
  }
  if (path === "/mural" && method === "POST") {
    const user = await authenticatedUser(req);
    return successResponse({ mural: createMural(user.id, await jsonBody(req)) }, 201);
  }

  const placementItemMatch = /^\/mural\/([^/]+)\/stickers\/([^/]+)$/.exec(path);
  if (placementItemMatch && (method === "PATCH" || method === "DELETE")) {
    const user = await authenticatedUser(req);
    const muralId = pathId(placementItemMatch[1]);
    const placementId = pathId(placementItemMatch[2]);
    if (method === "PATCH") return successResponse(updateMuralSticker(muralId, placementId, user.id, await jsonBody(req)));
    removeMuralSticker(muralId, placementId, user.id);
    return successResponse({ message: "Sticker removido deste mural." });
  }

  const muralStickersMatch = /^\/mural\/([^/]+)\/stickers$/.exec(path);
  if (muralStickersMatch) {
    const muralId = pathId(muralStickersMatch[1]);
    if (method === "GET") {
      const viewer = await currentUser(req);
      return successResponse(listMuralStickers(muralId, viewer?.id ?? null));
    }
    if (method === "POST") {
      const user = await authenticatedUser(req);
      return successResponse(addStickerToMural(muralId, user.id, await jsonBody(req)), 201);
    }
  }

  const muralInteractionMatch = /^\/mural\/([^/]+)\/(like|save)$/.exec(path);
  if (muralInteractionMatch && (method === "POST" || method === "DELETE")) {
    const user = await authenticatedUser(req);
    const muralId = pathId(muralInteractionMatch[1]);
    const type = muralInteractionMatch[2] === "like" ? "LIKE" : "SAVE";
    setMuralInteraction(muralId, user.id, type, method === "POST");
    return successResponse({ type, active: method === "POST" });
  }

  const muralMatch = /^\/mural\/([^/]+)$/.exec(path);
  if (muralMatch) {
    const id = pathId(muralMatch[1]);
    if (method === "GET") {
      const viewer = await currentUser(req);
      const mural = getMural(id, viewer?.id ?? null);
      if (!mural) throw new HttpError("Mural não encontrado.", 404);
      return successResponse(mural);
    }
    if (method === "PATCH") {
      const user = await authenticatedUser(req);
      return successResponse(updateMural(id, user.id, await jsonBody(req)));
    }
    if (method === "DELETE") {
      const user = await authenticatedUser(req);
      deleteMural(id, user.id);
      return successResponse({ message: "Mural excluído." });
    }
  }

  // Coleções pessoais.
  if (path === "/collection" && method === "GET") {
    const user = await authenticatedUser(req);
    return successResponse(listCollections(user.id));
  }
  if (path === "/collection" && method === "POST") {
    const user = await authenticatedUser(req);
    return successResponse({ collection: createCollection(user.id, await jsonBody(req)) }, 201);
  }

  const collectionStickerItemMatch = /^\/collection\/([^/]+)\/stickers\/([^/]+)$/.exec(path);
  if (collectionStickerItemMatch && method === "DELETE") {
    const user = await authenticatedUser(req);
    removeStickerFromCollection(pathId(collectionStickerItemMatch[1]), pathId(collectionStickerItemMatch[2]), user.id);
    return successResponse({ message: "Sticker removido da coleção." });
  }

  const collectionStickersMatch = /^\/collection\/([^/]+)\/stickers$/.exec(path);
  if (collectionStickersMatch && method === "POST") {
    const user = await authenticatedUser(req);
    const body = await jsonBody(req);
    const stickerId = pathId(String(body.sticker_id ?? ""));
    addStickerToCollection(pathId(collectionStickersMatch[1]), stickerId, user.id);
    return successResponse({ message: "Sticker adicionado à coleção." }, 201);
  }

  const collectionMatch = /^\/collection\/([^/]+)$/.exec(path);
  if (collectionMatch) {
    const id = pathId(collectionMatch[1]);
    const user = await authenticatedUser(req);
    if (method === "GET") return successResponse(getCollection(id, user.id));
    if (method === "PATCH") return successResponse(updateCollection(id, user.id, await jsonBody(req)));
    if (method === "DELETE") {
      deleteCollection(id, user.id);
      return successResponse({ message: "Coleção excluída." });
    }
  }

  // Revisão administrativa baseada em role persistida e sessão validada no servidor.
  const adminReviewMatch = /^\/admin\/moderation\/([^/]+)\/decision$/.exec(path);
  if (adminReviewMatch && method === "POST") {
    const admin = await requireAdminUser(req);
    const clientIp = requestIpForRequest.get(req) ?? "unknown";
    enforceRateLimit(`admin:${clientIp}:${admin.id}`, 10, 10 * 60 * 1000);
    const requestId = pathId(adminReviewMatch[1]);
    const body = await jsonBody(req);
    const decision = typeof body.decision === "string" ? body.decision.trim().toUpperCase() : "";
    if (body.reason !== undefined && typeof body.reason !== "string") throw new HttpError("A justificativa deve ser um texto.");
    const reason = typeof body.reason === "string" ? body.reason.trim() : "Revisão administrativa";
    if (!Number.isSafeInteger(requestId) || !["APPROVE", "REJECT"].includes(decision) || reason.length > 500) {
      throw new HttpError("Decisão, justificativa ou identificador de revisão inválido.");
    }
    return successResponse(moderateStickerAsAdmin(requestId, decision, reason));
  }

  return notFound();
}

function applySecurityHeaders(req: Request, response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Cross-Origin-Resource-Policy", "same-origin");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  const pathname = new URL(req.url).pathname;
  if (pathname.startsWith("/auth/") || pathname.startsWith("/user") || pathname.startsWith("/mural") || pathname.startsWith("/sticker") || pathname.startsWith("/collection") || pathname.startsWith("/admin")) {
    headers.set("Cache-Control", "no-store");
  }
  if (pathname === "/" || pathname.endsWith(".html")) {
    headers.set("Content-Security-Policy", "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'");
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

const server = Bun.serve({
  port,
  async fetch(req: Request, bunServer): Promise<Response> {
    try {
      const method = req.method.toUpperCase();
      const pathname = new URL(req.url).pathname;
      const clientIp = bunServer.requestIP(req)?.address ?? "unknown";
      requestIpForRequest.set(req, clientIp);
      if (["POST", "PUT", "PATCH", "DELETE"].includes(method) && !hasTrustedOrigin(req)) {
        return applySecurityHeaders(req, errorResponse("Origem da requisição não autorizada.", 403));
      }
      if (method === "POST" && pathname === "/auth/login") enforceRateLimit(`login:${clientIp}`, 5, 15 * 60 * 1000);
      if (method === "POST" && (pathname === "/auth/register" || pathname === "/user")) enforceRateLimit(`register:${clientIp}`, 5, 60 * 60 * 1000);
      const response = await handleRequest(req);
      return applySecurityHeaders(req, response);
    } catch (error) {
      if (error instanceof RateLimitError) {
        return applySecurityHeaders(req, new Response(JSON.stringify({ message: error.message }), {
          status: 429, headers: { "Content-Type": "application/json; charset=utf-8", "Retry-After": String(error.retryAfter) }
        }));
      }
      if (error instanceof HttpError) return applySecurityHeaders(req, errorResponse(error.message, error.status));
      console.error("Erro inesperado na API.");
      return applySecurityHeaders(req, errorResponse("Erro interno do servidor.", 500));
    }
  }
});

console.log(`Sticker Mural rodando em ${server.url}`);

// Export para facilitar smoke tests sem precisar abrir outro servidor.
export { server };
