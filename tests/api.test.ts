import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";

const testDirectory = join(process.cwd(), ".test-runtime");
process.env.STICKER_MURAL_DB = join(testDirectory, "sticker-mural-test.sqlite");
process.env.STICKER_MURAL_UPLOAD_DIR = join(testDirectory, "uploads");
process.env.PORT = "0";
process.env.NODE_ENV = "test";
process.env.APP_ENV = "test";

let baseUrl = "";
let server: { stop(closeActive?: boolean): void } | null = null;
let closeDatabase: (() => void) | null = null;

beforeAll(async () => {
  await mkdir(testDirectory, { recursive: true });
  const app = await import("../src/index");
  const database = await import("../src/db");
  closeDatabase = database.closeDatabase;
  server = app.server;
  baseUrl = app.server.url.origin;
});

afterAll(async () => {
  await server?.stop(true);
  closeDatabase?.();
  await rm(testDirectory, { recursive: true, force: true });
});

async function request(path: string, options: {
  method?: string;
  body?: unknown;
  cookie?: string;
  headers?: Record<string, string>;
} = {}) {
  const headers = new Headers(options.headers || {});
  if (options.body !== undefined) headers.set("Content-Type", "application/json");
  if (options.cookie) headers.set("Cookie", options.cookie);
  if (["POST", "PUT", "PATCH", "DELETE"].includes((options.method || "GET").toUpperCase()) && !headers.has("Origin")) headers.set("Origin", baseUrl);
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method || "GET",
    headers,
    body: options.body === undefined ? undefined : typeof options.body === "string" ? options.body : JSON.stringify(options.body)
  });
  const payload = await response.json().catch(() => ({}));
  return { response, payload };
}

function cookieFrom(response: Response): string {
  const value = response.headers.get("set-cookie");
  if (!value) throw new Error("A resposta não criou cookie de sessão.");
  return value.split(";")[0];
}

test("fluxos principais, autorização, privacidade, stickers e interações", async () => {
  const health = await request("/health");
  expect(health.response.status).toBe(200);
  expect(health.payload.data.runtime).toBe("Bun");
  const { cookieForSession } = await import("../src/http");
  const previousNodeEnv = process.env.NODE_ENV;
  const previousAppEnv = process.env.APP_ENV;
  process.env.NODE_ENV = "production";
  process.env.APP_ENV = "production";
  const productionCookie = cookieForSession("token-de-teste", 3600);
  process.env.NODE_ENV = previousNodeEnv;
  process.env.APP_ENV = previousAppEnv;
  expect(productionCookie).toContain("HttpOnly");
  expect(productionCookie).toContain("Secure");
  expect(productionCookie).toContain("SameSite=Lax");
  expect(productionCookie).toContain("Path=/");
  process.env.NODE_ENV = "production";
  process.env.APP_ENV = "production";
  const productionTestPage = await request("/teste.html");
  const productionTestScript = await request("/teste.js");
  process.env.NODE_ENV = previousNodeEnv;
  process.env.APP_ENV = previousAppEnv;
  expect(productionTestPage.response.status).toBe(404);
  expect(productionTestScript.response.status).toBe(404);

  const invalidJson = await request("/auth/register", { method: "POST", body: "{" });
  expect(invalidJson.response.status).toBe(400);
  const csrfAttempt = await request("/auth/register", { method: "POST", headers: { Origin: "https://site-malicioso.example" }, body: { username: "csrf", email: "csrf@example.com", password: "SenhaForte123" } });
  expect(csrfAttempt.response.status).toBe(403);

  const invalidId = await request("/user/id-invalido");
  expect(invalidId.response.status).toBe(400);

  const registerA = await request("/auth/register", {
    method: "POST",
    body: { username: "usuario_a", email: "a@example.com", password: "SenhaForte123" }
  });
  expect(registerA.response.status).toBe(201);
  const cookieA = cookieFrom(registerA.response);
  const { db } = await import("../src/db");
  db.query("UPDATE users SET role = 'ADMIN' WHERE id = ?").run(registerA.payload.data.user.id);
  expect(registerA.payload.data.user.password_hash).toBeUndefined();
  expect(registerA.payload.data.user.role).toBeUndefined();
  const ownAccount = await request(`/user/${registerA.payload.data.user.id}`, { cookie: cookieA });
  expect(ownAccount.payload.data.user.email).toBe("a@example.com");
  expect(ownAccount.payload.data.user.role).toBeUndefined();
  const publicAccount = await request(`/user/${registerA.payload.data.user.id}`);
  expect(publicAccount.payload.data.user.email).toBeUndefined();
  const developmentUsers = await request("/user");
  expect(developmentUsers.payload.data.every((item: Record<string, unknown>) => !("email" in item) && !("password_hash" in item) && !("role" in item))).toBe(true);
  expect(developmentUsers.payload.data.some((item: { username: string }) => item.username === "csrf")).toBe(false);
  const ownAuthMe = await request("/auth/me", { cookie: cookieA });
  expect(ownAuthMe.payload.data.user.email).toBe("a@example.com");
  expect(ownAuthMe.payload.data.user.role).toBeUndefined();

  const forgedRole = await request(`/user/${registerA.payload.data.user.id}`, { method: "PATCH", cookie: cookieA, body: { role: "USER" } });
  expect(forgedRole.response.status).toBe(400);

  const duplicateEmail = await request("/auth/register", {
    method: "POST",
    body: { username: "usuario_a2", email: "A@example.com", password: "SenhaForte123" }
  });
  expect(duplicateEmail.response.status).toBe(409);

  const anonymousMural = await request("/mural", { method: "POST", body: { titulo: "Sem sessão" } });
  expect(anonymousMural.response.status).toBe(401);

  const createdMural = await request("/mural", {
    method: "POST", cookie: cookieA,
    body: { titulo: "Mural privado", descricao: "Teste de privacidade", background: "#f4f1eb", is_public: false }
  });
  expect(createdMural.response.status).toBe(201);
  const muralId = createdMural.payload.data.mural.id as number;

  const png1px = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/Xz8AAAAASUVORK5CYII=";
  const createdSticker = await request("/sticker", {
    method: "POST", cookie: cookieA,
    body: { nome: "Ponto", categoria: "Formas", imagemData: `data:image/png;base64,${png1px}` }
  });
  expect(createdSticker.response.status).toBe(201);
  const stickerId = createdSticker.payload.data.sticker.id as number;
  expect(createdSticker.payload.data.sticker.status).toBe("PENDENTE");

  const pendingPlacement = await request(`/mural/${muralId}/stickers`, {
    method: "POST", cookie: cookieA,
    body: { sticker_id: stickerId, x: 12, y: 15, width: 20, height: 20 }
  });
  expect(pendingPlacement.response.status).toBe(409);

  const attemptToChangeModeration = await request(`/sticker/${stickerId}`, {
    method: "PATCH", cookie: cookieA, body: { status: "APROVADO" }
  });
  expect(attemptToChangeModeration.response.status).toBe(400);

  const publicLibraryBeforeApproval = await request("/sticker");
  expect(publicLibraryBeforeApproval.payload.data.some((item: { id: number }) => item.id === stickerId)).toBe(false);

  const legacyAdminHeader = await request(`/admin/moderation/${createdSticker.payload.data.moderationRequestId}/decision`, { method: "POST", headers: { "x-admin-token": "anything" }, body: { decision: "APPROVE" } });
  expect(legacyAdminHeader.response.status).toBe(401);

  const invalidAdminDecision = await request(`/admin/moderation/${createdSticker.payload.data.moderationRequestId}/decision`, {
    method: "POST", cookie: cookieA, body: { decision: "REVIEW" }
  });
  expect(invalidAdminDecision.response.status).toBe(400);
  const oversizedAdminReason = await request(`/admin/moderation/${createdSticker.payload.data.moderationRequestId}/decision`, {
    method: "POST", cookie: cookieA, body: { decision: "APPROVE", reason: "x".repeat(501) }
  });
  expect(oversizedAdminReason.response.status).toBe(400);

  const approve = await request(`/admin/moderation/${createdSticker.payload.data.moderationRequestId}/decision`, {
    method: "POST", cookie: cookieA,
    body: { decision: "APPROVE", reason: "Aprovação controlada de teste." }
  });
  expect(approve.response.status).toBe(200);

  const addPlacement = await request(`/mural/${muralId}/stickers`, {
    method: "POST", cookie: cookieA,
    body: { sticker_id: stickerId, x: 12, y: 15, width: 20, height: 20, rotation: 5, z_index: 1 }
  });
  expect(addPlacement.response.status).toBe(201);
  const placementId = addPlacement.payload.data.placement_id as number;

  const placements = await request(`/mural/${muralId}/stickers`, { cookie: cookieA });
  expect(placements.payload.data.length).toBe(1);

  const invalidPosition = await request(`/mural/${muralId}/stickers/${placementId}`, {
    method: "PATCH", cookie: cookieA, body: { x: 90, width: 20 }
  });
  expect(invalidPosition.response.status).toBe(400);

  const updatePosition = await request(`/mural/${muralId}/stickers/${placementId}`, {
    method: "PATCH", cookie: cookieA, body: { x: 20, y: 25 }
  });
  expect(updatePosition.response.status).toBe(200);
  expect(updatePosition.payload.data.x).toBe(20);
  expect(updatePosition.payload.data.y).toBe(25);

  const deletePlacement = await request(`/mural/${muralId}/stickers/${placementId}`, {
    method: "DELETE", cookie: cookieA
  });
  expect(deletePlacement.response.status).toBe(200);
  const stickerStillExists = await request(`/sticker/${stickerId}`, { cookie: cookieA });
  expect(stickerStillExists.response.status).toBe(200);

  const registerB = await request("/auth/register", {
    method: "POST",
    body: { username: "usuario_b", email: "b@example.com", password: "SenhaForte456" }
  });
  expect(registerB.response.status).toBe(201);
  let cookieB = cookieFrom(registerB.response);
  const userRoleEscalation = await request(`/user/${registerB.payload.data.user.id}`, { method: "PATCH", cookie: cookieB, body: { role: "ADMIN" } });
  expect(userRoleEscalation.response.status).toBe(400);
  const deniedAdmin = await request(`/admin/moderation/${createdSticker.payload.data.moderationRequestId}/decision`, { method: "POST", cookie: cookieB, body: { decision: "APPROVE" } });
  expect(deniedAdmin.response.status).toBe(403);
  const oldCookieB = cookieB;

  const loginB = await request("/auth/login", {
    method: "POST", body: { email: "b@example.com", password: "SenhaForte456" }
  });
  expect(loginB.response.status).toBe(200);
  expect(loginB.payload.data.user.username).toBe("usuario_b");

  const replaceB = await request(`/user/${registerB.payload.data.user.id}`, {
    method: "PUT", cookie: cookieB,
    body: { username: "usuario_b", email: "b@example.com", password: "NovaSenha654" }
  });
  expect(replaceB.response.status).toBe(200);
  const oldPasswordAfterReplace = await request("/auth/login", {
    method: "POST", body: { email: "b@example.com", password: "SenhaForte456" }
  });
  expect(oldPasswordAfterReplace.response.status).toBe(401);
  const newPasswordAfterReplace = await request("/auth/login", {
    method: "POST", body: { email: "b@example.com", password: "NovaSenha654" }
  });
  expect(newPasswordAfterReplace.response.status).toBe(200);
  cookieB = cookieFrom(newPasswordAfterReplace.response);
  const revokedOldCookie = await request("/auth/me", { cookie: oldCookieB });
  expect(revokedOldCookie.response.status).toBe(401);

  const wrongPassword = await request("/auth/login", {
    method: "POST", body: { email: "b@example.com", password: "senha-errada" }
  });
  expect(wrongPassword.response.status).toBe(401);
  const fifthLoginAttempt = await request("/auth/login", { method: "POST", body: { email: "b@example.com", password: "incorreta" } });
  expect(fifthLoginAttempt.response.status).toBe(401);
  const rateLimitedLogin = await request("/auth/login", { method: "POST", body: { email: "b@example.com", password: "incorreta" } });
  expect(rateLimitedLogin.response.status).toBe(429);
  expect(Number(rateLimitedLogin.response.headers.get("Retry-After"))).toBeGreaterThan(0);

  const publicListBeforePublication = await request("/mural/public");
  expect(publicListBeforePublication.payload.data.data.some((item: { id: number }) => item.id === muralId)).toBe(false);

  const forbiddenStickerEdit = await request(`/sticker/${stickerId}`, {
    method: "PATCH", cookie: cookieB, body: { nome: "Nome alterado por outro usuário" }
  });
  expect(forbiddenStickerEdit.response.status).toBe(403);

  const forbiddenEdit = await request(`/mural/${muralId}`, {
    method: "PATCH", cookie: cookieB, body: { titulo: "Tentativa indevida" }
  });
  expect(forbiddenEdit.response.status).toBe(403);

  const privateMuralHidden = await request(`/mural/${muralId}`, { cookie: cookieB });
  expect(privateMuralHidden.response.status).toBe(404);

  const makePublic = await request(`/mural/${muralId}`, {
    method: "PATCH", cookie: cookieA, body: { is_public: true }
  });
  expect(makePublic.response.status).toBe(200);
  const publicMuralVisible = await request(`/mural/${muralId}`);
  expect(publicMuralVisible.response.status).toBe(200);
  const publicListAfterPublication = await request("/mural/public", { cookie: cookieB });
  const muralInExplore = publicListAfterPublication.payload.data.data.find((item: { id: number }) => item.id === muralId);
  expect(muralInExplore).toBeTruthy();
  expect(muralInExplore.viewer_liked).toBe(0);
  expect(muralInExplore.viewer_saved).toBe(0);

  const likeOne = await request(`/mural/${muralId}/like`, { method: "POST", cookie: cookieB });
  const likeDuplicate = await request(`/mural/${muralId}/like`, { method: "POST", cookie: cookieB });
  expect(likeOne.response.status).toBe(200);
  expect(likeDuplicate.response.status).toBe(200);
  const likedMural = await request(`/mural/${muralId}`, { cookie: cookieB });
  expect(likedMural.payload.data.viewer_liked).toBe(1);
  const likedInExplore = await request("/mural/public", { cookie: cookieB });
  expect(likedInExplore.payload.data.data.find((item: { id: number }) => item.id === muralId).viewer_liked).toBe(1);

  const save = await request(`/mural/${muralId}/save`, { method: "POST", cookie: cookieB });
  expect(save.response.status).toBe(200);
  const saved = await request("/user/me/saved-murals", { cookie: cookieB });
  expect(saved.payload.data.some((item: { id: number }) => item.id === muralId)).toBe(true);
  const likedMuralAfterSave = await request(`/mural/${muralId}`, { cookie: cookieB });
  expect(likedMuralAfterSave.payload.data.viewer_saved).toBe(1);

  const unlike = await request(`/mural/${muralId}/like`, { method: "DELETE", cookie: cookieB });
  const unsave = await request(`/mural/${muralId}/save`, { method: "DELETE", cookie: cookieB });
  expect(unlike.response.status).toBe(200);
  expect(unsave.response.status).toBe(200);
  const interactionState = await request(`/mural/${muralId}`, { cookie: cookieB });
  expect(interactionState.payload.data.viewer_liked).toBe(0);
  expect(interactionState.payload.data.viewer_saved).toBe(0);
  const exploreInteractionState = await request("/mural/public", { cookie: cookieB });
  const muralAfterRemoval = exploreInteractionState.payload.data.data.find((item: { id: number }) => item.id === muralId);
  expect(muralAfterRemoval.viewer_liked).toBe(0);
  expect(muralAfterRemoval.viewer_saved).toBe(0);

  const collection = await request("/collection", { method: "POST", cookie: cookieA, body: { nome: "Referências" } });
  expect(collection.response.status).toBe(201);
  const collectionId = collection.payload.data.collection.id as number;
  const addCollection = await request(`/collection/${collectionId}/stickers`, {
    method: "POST", cookie: cookieA, body: { sticker_id: stickerId }
  });
  expect(addCollection.response.status).toBe(201);
  const forbiddenCollection = await request(`/collection/${collectionId}`, { cookie: cookieB });
  expect(forbiddenCollection.response.status).toBe(403);
});
