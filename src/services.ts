import { db, inTransaction } from "./db";
import { isUniqueError, type JsonObject, text, validEmail, finiteNumber, type SafeUser } from "./http";
import { storeStickerImage, submitStickerForModeration } from "./media";

export class HttpError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
    this.name = "HttpError";
  }
}

function requireText(value: unknown, label: string, maxLength: number): string {
  const result = text(value);
  if (!result || result.length > maxLength) throw new HttpError(`${label} deve ter entre 1 e ${maxLength} caracteres.`);
  return result;
}

function getUserRow(id: number) {
  return db.query("SELECT id, username, email, bio, avatar FROM users WHERE id = ?").get(id) as SafeUser | null;
}

export function findUserForLogin(email: string) {
  return db.query("SELECT id, username, email, password_hash FROM users WHERE email = ? COLLATE NOCASE")
    .get(email) as { id: number; username: string; email: string; password_hash: string } | null;
}

export async function createUser(data: JsonObject): Promise<SafeUser> {
  const username = requireText(data.username, "Nome de usuário", 40);
  const email = text(data.email).toLowerCase();
  const password = typeof data.password === "string" ? data.password : "";
  if (!validEmail(email)) throw new HttpError("Informe um email válido.");
  if (password.length < 8 || password.length > 128) throw new HttpError("A senha deve ter entre 8 e 128 caracteres.");

  try {
    const existingEmail = db.query("SELECT id FROM users WHERE email = ? COLLATE NOCASE").get(email);
    if (existingEmail) throw new HttpError("Nome de usuário ou email já cadastrado.", 409);
    const passwordHash = await Bun.password.hash(password);
    const result = db.query(`
      INSERT INTO users (username, email, password_hash, created_at, updated_at)
      VALUES (?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    `).run(username, email, passwordHash);
    const user = getUserRow(Number(result.lastInsertRowid));
    if (!user) throw new HttpError("Não foi possível recuperar o usuário criado.", 500);
    return user;
  } catch (error) {
    if (isUniqueError(error)) throw new HttpError("Nome de usuário ou email já cadastrado.", 409);
    throw error;
  }
}

export function listUsersForDevelopment() {
  return db.query("SELECT id, username, bio, avatar FROM users ORDER BY id DESC LIMIT 100").all();
}

export async function replaceUser(id: number, data: JsonObject): Promise<SafeUser> {
  const username = requireText(data.username, "Nome de usuário", 40);
  const email = text(data.email).toLowerCase();
  const password = typeof data.password === "string" ? data.password : "";
  if (!validEmail(email)) throw new HttpError("Informe um email válido.");
  if (password.length < 8 || password.length > 128) {
    throw new HttpError("A senha deve ter entre 8 e 128 caracteres.");
  }
  return updateUser(id, { username, email, password });
}


export function getPublicUser(id: number) {
  return db.query("SELECT id, username, bio, avatar FROM users WHERE id = ?").get(id) as {
    id: number; username: string; bio: string; avatar: string | null;
  } | null;
}

export async function updateUser(id: number, data: JsonObject): Promise<SafeUser> {
  const existing = getUserRow(id);
  if (!existing) throw new HttpError("Usuário não encontrado.", 404);
  const fields: string[] = [];
  const values: (string | number | null)[] = [];

  if (data.username !== undefined) {
    fields.push("username = ?");
    values.push(requireText(data.username, "Nome de usuário", 40));
  }
  if (data.email !== undefined) {
    const email = text(data.email).toLowerCase();
    if (!validEmail(email)) throw new HttpError("Informe um email válido.");
    const emailOwner = db.query("SELECT id FROM users WHERE email = ? COLLATE NOCASE AND id <> ?").get(email, id);
    if (emailOwner) throw new HttpError("Este email já está em uso.", 409);
    fields.push("email = ?");
    values.push(email);
  }
  if (data.bio !== undefined) {
    const bio = typeof data.bio === "string" ? data.bio.trim() : "";
    if (bio.length > 300) throw new HttpError("A biografia deve ter no máximo 300 caracteres.");
    fields.push("bio = ?");
    values.push(bio);
  }
  if (data.avatar !== undefined) {
    const avatar = text(data.avatar);
    if (avatar.length > 500 || (avatar && !/^https:\/\//i.test(avatar))) {
      throw new HttpError("O avatar deve ser uma URL HTTPS válida de até 500 caracteres.");
    }
    fields.push("avatar = ?");
    values.push(avatar || null);
  }
  if (data.password !== undefined) {
    const password = typeof data.password === "string" ? data.password : "";
    if (password.length < 8 || password.length > 128) throw new HttpError("A senha deve ter entre 8 e 128 caracteres.");
    fields.push("password_hash = ?");
    values.push(await Bun.password.hash(password));
  }
  if (fields.length === 0) throw new HttpError("Informe ao menos um campo permitido para atualizar.");
  fields.push("updated_at = CURRENT_TIMESTAMP");
  values.push(id);

  try {
    db.query(`UPDATE users SET ${fields.join(", ")} WHERE id = ?`).run(...values);
  } catch (error) {
    if (isUniqueError(error)) throw new HttpError("Nome de usuário ou email já utilizado.", 409);
    throw error;
  }
  return getUserRow(id)!;
}

export function deleteUser(id: number): void {
  const result = db.query("DELETE FROM users WHERE id = ?").run(id);
  if (result.changes === 0) throw new HttpError("Usuário não encontrado.", 404);
}

function stickerIsVisible(row: { status: string; uploader_id: number | null; deleted_at: string | null }, viewerId: number | null): boolean {
  return row.deleted_at === null && (row.status === "APROVADO" || row.uploader_id === viewerId);
}

export function listStickers(viewerId: number | null, query: URLSearchParams) {
  const category = text(query.get("categoria"));
  const search = text(query.get("q"));
  const mine = query.get("mine") === "true" && viewerId !== null;
  const conditions: string[] = ["deleted_at IS NULL"];
  const values: (string | number)[] = [];

  if (mine) {
    conditions.push("uploader_id = ?");
    values.push(viewerId!);
  } else if (viewerId !== null) {
    conditions.push("(status = 'APROVADO' OR uploader_id = ?)");
    values.push(viewerId);
  } else {
    conditions.push("status = 'APROVADO'");
  }
  if (category) {
    conditions.push("categoria = ?");
    values.push(category);
  }
  if (search) {
    conditions.push("(nome LIKE ? OR categoria LIKE ?)");
    values.push(`%${search}%`, `%${search}%`);
  }

  return db.query(`
    SELECT id, uploader_id, nome, imagem, categoria, status, created_at, updated_at
    FROM stickers WHERE ${conditions.join(" AND ")} ORDER BY id DESC LIMIT 200
  `).all(...values);
}


function assertModerationRateLimit(userId: number): void {
  const recentRequests = db.query(`
    SELECT COUNT(*) AS total
    FROM sticker_moderation_requests r
    JOIN stickers s ON s.id = r.sticker_id
    WHERE s.uploader_id = ? AND r.created_at >= datetime('now', '-1 day')
  `).get(userId) as { total: number };
  if (recentRequests.total >= 10) throw new HttpError("Limite diário de 10 análises de sticker atingido.", 429);
}

export async function createSticker(userId: number, data: JsonObject) {
  const nome = requireText(data.nome, "Nome do sticker", 80);
  const categoria = requireText(data.categoria, "Categoria", 50);
  assertModerationRateLimit(userId);
  const storedImage = await storeStickerImage(data.imagemData);
  if (!storedImage) throw new HttpError("Envie uma imagem PNG, JPG ou WEBP válida, de até 2 MB.");

  const result = db.query(`
    INSERT INTO stickers (uploader_id, nome, imagem, categoria, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'PENDENTE', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
  `).run(userId, nome, storedImage.path, categoria);
  const id = Number(result.lastInsertRowid);
  const moderationRequestId = submitStickerForModeration(id);
  return {
    sticker: db.query("SELECT id, uploader_id, nome, imagem, categoria, status, created_at FROM stickers WHERE id = ?").get(id),
    moderationRequestId
  };
}

export function getSticker(id: number, viewerId: number | null) {
  const sticker = db.query(`
    SELECT id, uploader_id, nome, imagem, categoria, status, created_at, updated_at, deleted_at
    FROM stickers WHERE id = ?
  `).get(id) as {
    id: number; uploader_id: number | null; nome: string; imagem: string; categoria: string;
    status: string; created_at: string; updated_at: string; deleted_at: string | null;
  } | null;
  if (!sticker || !stickerIsVisible(sticker, viewerId)) return null;
  const { deleted_at: _deletedAt, ...safeSticker } = sticker;
  return safeSticker;
}

export async function updateSticker(id: number, userId: number, data: JsonObject) {
  const existing = db.query("SELECT id, uploader_id FROM stickers WHERE id = ? AND deleted_at IS NULL")
    .get(id) as { id: number; uploader_id: number | null } | null;
  if (!existing) throw new HttpError("Sticker não encontrado.", 404);
  if (existing.uploader_id !== userId) throw new HttpError("Você não tem permissão para editar este sticker.", 403);

  const fields: string[] = [];
  const values: (string | number)[] = [];
  if (data.nome !== undefined) {
    fields.push("nome = ?");
    values.push(requireText(data.nome, "Nome do sticker", 80));
  }
  if (data.categoria !== undefined) {
    fields.push("categoria = ?");
    values.push(requireText(data.categoria, "Categoria", 50));
  }
  let needsModeration = false;
  if (data.imagemData !== undefined) {
    assertModerationRateLimit(userId);
    const storedImage = await storeStickerImage(data.imagemData);
    if (!storedImage) throw new HttpError("Envie uma imagem PNG, JPG ou WEBP válida, de até 2 MB.");
    fields.push("imagem = ?", "status = 'PENDENTE'");
    values.push(storedImage.path);
    needsModeration = true;
  }
  if (fields.length === 0) throw new HttpError("Informe nome, categoria ou uma nova imagem.");
  fields.push("updated_at = CURRENT_TIMESTAMP");
  values.push(id);
  db.query(`UPDATE stickers SET ${fields.join(", ")} WHERE id = ?`).run(...values);
  let moderationRequestId: number | null = null;
  if (needsModeration) moderationRequestId = submitStickerForModeration(id);
  return { sticker: db.query("SELECT id, uploader_id, nome, imagem, categoria, status, updated_at FROM stickers WHERE id = ?").get(id), moderationRequestId };
}

export function deleteSticker(id: number, userId: number): void {
  const sticker = db.query("SELECT uploader_id FROM stickers WHERE id = ? AND deleted_at IS NULL").get(id) as { uploader_id: number | null } | null;
  if (!sticker) throw new HttpError("Sticker não encontrado.", 404);
  if (sticker.uploader_id !== userId) throw new HttpError("Você não tem permissão para excluir este sticker.", 403);
  db.query("UPDATE stickers SET deleted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(id);
}

function muralRow(id: number) {
  return db.query(`
    SELECT m.id, m.user_id, m.titulo, m.descricao, m.is_public, m.background,
           m.created_at, m.updated_at, u.username AS owner_username
    FROM murals m JOIN users u ON u.id = m.user_id WHERE m.id = ?
  `).get(id) as {
    id: number; user_id: number; titulo: string; descricao: string; is_public: number;
    background: string; created_at: string; updated_at: string; owner_username: string;
  } | null;
}

function requireMuralOwner(muralId: number, userId: number) {
  const mural = muralRow(muralId);
  if (!mural) throw new HttpError("Mural não encontrado.", 404);
  if (mural.user_id !== userId) throw new HttpError("Você não tem permissão para alterar este mural.", 403);
  return mural;
}

export function listMurals(viewerId: number | null, query: URLSearchParams) {
  const publicOnly = query.get("public") === "true";
  const requestedPage = Number(query.get("page") || 1);
  const requestedLimit = Number(query.get("limit") || 20);
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? Math.min(10000, requestedPage) : 1;
  const limit = Number.isSafeInteger(requestedLimit) && requestedLimit > 0 ? Math.min(50, requestedLimit) : 20;
  const offset = (page - 1) * limit;
  const search = text(query.get("q"));
  const order = query.get("order") === "popular"
    ? "like_count DESC, m.created_at DESC"
    : "m.created_at DESC";

  const conditions: string[] = [];
  const values: (string | number)[] = [];
  if (publicOnly || viewerId === null) {
    conditions.push("m.is_public = 1");
  } else {
    conditions.push("(m.is_public = 1 OR m.user_id = ?)");
    values.push(viewerId);
  }
  if (search) {
    conditions.push("(m.titulo LIKE ? OR m.descricao LIKE ?)");
    values.push(`%${search}%`, `%${search}%`);
  }

  const rows = db.query(`
    SELECT m.id, m.user_id, m.titulo, m.descricao, m.is_public, m.background, m.created_at,
           u.username AS owner_username,
           (SELECT COUNT(*) FROM mural_stickers ms WHERE ms.mural_id = m.id) AS sticker_count,
           (SELECT COUNT(*) FROM mural_interactions mi WHERE mi.mural_id = m.id AND mi.type = 'LIKE') AS like_count,
           CASE WHEN EXISTS (
             SELECT 1 FROM mural_interactions mine
             WHERE mine.mural_id = m.id AND mine.user_id = ? AND mine.type = 'LIKE'
           ) THEN 1 ELSE 0 END AS viewer_liked,
           CASE WHEN EXISTS (
             SELECT 1 FROM mural_interactions mine
             WHERE mine.mural_id = m.id AND mine.user_id = ? AND mine.type = 'SAVE'
           ) THEN 1 ELSE 0 END AS viewer_saved
    FROM murals m JOIN users u ON u.id = m.user_id
    WHERE ${conditions.join(" AND ")}
    ORDER BY ${order} LIMIT ? OFFSET ?
  `).all(viewerId ?? 0, viewerId ?? 0, ...values, limit, offset);

  return { page, limit, data: rows };
}

export function createMural(userId: number, data: JsonObject) {
  const titulo = requireText(data.titulo, "Título do mural", 80);
  const descricao = typeof data.descricao === "string" ? data.descricao.trim() : "";
  if (descricao.length > 500) throw new HttpError("A descrição deve ter no máximo 500 caracteres.");
  const background = data.background === undefined ? "#f4f1eb" : text(data.background);
  if (!/^#[0-9a-fA-F]{6}$/.test(background)) throw new HttpError("O fundo deve ser uma cor hexadecimal no formato #RRGGBB.");
  if (data.is_public !== undefined && ![true, false, 0, 1].includes(data.is_public as boolean | number)) {
    throw new HttpError("is_public deve ser booleano.");
  }
  const isPublic = data.is_public === true || data.is_public === 1 ? 1 : 0;
  const result = db.query(`
    INSERT INTO murals (user_id, titulo, descricao, is_public, background)
    VALUES (?, ?, ?, ?, ?)
  `).run(userId, titulo, descricao, isPublic, background);
  return muralRow(Number(result.lastInsertRowid));
}

export function getMural(id: number, viewerId: number | null) {
  const mural = muralRow(id);
  if (!mural) return null;
  if (mural.is_public !== 1 && mural.user_id !== viewerId) return null;
  const viewerLiked = viewerId !== null && Boolean(db.query(
    "SELECT 1 FROM mural_interactions WHERE user_id = ? AND mural_id = ? AND type = 'LIKE'"
  ).get(viewerId, id));
  const viewerSaved = viewerId !== null && Boolean(db.query(
    "SELECT 1 FROM mural_interactions WHERE user_id = ? AND mural_id = ? AND type = 'SAVE'"
  ).get(viewerId, id));
  return { ...mural, viewer_liked: viewerLiked ? 1 : 0, viewer_saved: viewerSaved ? 1 : 0 };
}

export function updateMural(id: number, userId: number, data: JsonObject) {
  requireMuralOwner(id, userId);
  const fields: string[] = [];
  const values: (string | number)[] = [];
  if (data.titulo !== undefined) {
    fields.push("titulo = ?");
    values.push(requireText(data.titulo, "Título do mural", 80));
  }
  if (data.descricao !== undefined) {
    const descricao = typeof data.descricao === "string" ? data.descricao.trim() : "";
    if (descricao.length > 500) throw new HttpError("A descrição deve ter no máximo 500 caracteres.");
    fields.push("descricao = ?");
    values.push(descricao);
  }
  if (data.background !== undefined) {
    const background = text(data.background);
    if (!/^#[0-9a-fA-F]{6}$/.test(background)) throw new HttpError("O fundo deve ser uma cor hexadecimal no formato #RRGGBB.");
    fields.push("background = ?");
    values.push(background);
  }
  if (data.is_public !== undefined) {
    if (![true, false, 0, 1].includes(data.is_public as boolean | number)) throw new HttpError("is_public deve ser booleano.");
    fields.push("is_public = ?");
    values.push(data.is_public === true || data.is_public === 1 ? 1 : 0);
  }
  if (fields.length === 0) throw new HttpError("Nenhum campo permitido foi enviado.");
  fields.push("updated_at = CURRENT_TIMESTAMP");
  values.push(id);
  db.query(`UPDATE murals SET ${fields.join(", ")} WHERE id = ?`).run(...values);
  return muralRow(id);
}

export function deleteMural(id: number, userId: number): void {
  requireMuralOwner(id, userId);
  inTransaction(() => {
    db.query("DELETE FROM mural_stickers WHERE mural_id = ?").run(id);
    db.query("DELETE FROM mural_interactions WHERE mural_id = ?").run(id);
    db.query("DELETE FROM murals WHERE id = ?").run(id);
  });
}

export function listUserMurals(profileUserId: number, viewerId: number | null) {
  if (!db.query("SELECT id FROM users WHERE id = ?").get(profileUserId)) {
    throw new HttpError("Usuário não encontrado.", 404);
  }
  const ownProfile = viewerId === profileUserId;
  return db.query(`
    SELECT m.id, m.user_id, m.titulo, m.descricao, m.is_public, m.background, m.created_at,
           u.username AS owner_username,
           COUNT(DISTINCT ms.id) AS sticker_count,
           COUNT(DISTINCT CASE WHEN mi.type = 'LIKE' THEN mi.id END) AS like_count,
           CASE WHEN EXISTS (
             SELECT 1 FROM mural_interactions own_like
             WHERE own_like.mural_id = m.id AND own_like.user_id = ? AND own_like.type = 'LIKE'
           ) THEN 1 ELSE 0 END AS viewer_liked,
           CASE WHEN EXISTS (
             SELECT 1 FROM mural_interactions own_save
             WHERE own_save.mural_id = m.id AND own_save.user_id = ? AND own_save.type = 'SAVE'
           ) THEN 1 ELSE 0 END AS viewer_saved
    FROM murals m
    JOIN users u ON u.id = m.user_id
    LEFT JOIN mural_stickers ms ON ms.mural_id = m.id
    LEFT JOIN mural_interactions mi ON mi.mural_id = m.id
    WHERE m.user_id = ? ${ownProfile ? "" : "AND m.is_public = 1"}
    GROUP BY m.id
    ORDER BY m.created_at DESC
  `).all(viewerId ?? 0, viewerId ?? 0, profileUserId);
}

export function addStickerToMural(muralId: number, userId: number, data: JsonObject) {
  requireMuralOwner(muralId, userId);
  const stickerId = Number(data.sticker_id);
  if (!Number.isSafeInteger(stickerId) || stickerId <= 0) throw new HttpError("sticker_id inválido.");
  const sticker = db.query("SELECT id FROM stickers WHERE id = ? AND status = 'APROVADO' AND deleted_at IS NULL").get(stickerId);
  if (!sticker) throw new HttpError("Somente stickers aprovados e disponíveis podem ser adicionados.", 409);
  const x = data.x === undefined ? 10 : finiteNumber(data.x);
  const y = data.y === undefined ? 10 : finiteNumber(data.y);
  const width = data.width === undefined ? 16 : finiteNumber(data.width);
  const height = data.height === undefined ? 16 : finiteNumber(data.height);
  const rotation = data.rotation === undefined ? 0 : finiteNumber(data.rotation);
  const zIndex = data.z_index === undefined ? 1 : finiteNumber(data.z_index);
  if (x === null || y === null || width === null || height === null || rotation === null || zIndex === null) throw new HttpError("Posição, tamanho, rotação e camada devem ser valores numéricos.");
  if (x < 0 || y < 0 || width < 2 || height < 2 || x + width > 100 || y + height > 100 || rotation < -180 || rotation > 180 || zIndex < 0 || zIndex > 1000 || !Number.isInteger(zIndex)) {
    throw new HttpError("Valores do posicionamento fora dos limites permitidos.");
  }
  const result = db.query(`
    INSERT INTO mural_stickers (mural_id, sticker_id, x, y, width, height, rotation, z_index)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(muralId, stickerId, x, y, width, height, rotation, zIndex);
  return db.query(`
    SELECT ms.id AS placement_id, ms.mural_id, ms.sticker_id, ms.x, ms.y, ms.width, ms.height,
           ms.rotation, ms.z_index, s.nome, s.imagem, s.categoria
    FROM mural_stickers ms JOIN stickers s ON s.id = ms.sticker_id WHERE ms.id = ?
  `).get(Number(result.lastInsertRowid));
}

export function listMuralStickers(muralId: number, viewerId: number | null) {
  const mural = getMural(muralId, viewerId);
  if (!mural) throw new HttpError("Mural não encontrado.", 404);
  return db.query(`
    SELECT ms.id AS placement_id, ms.mural_id, ms.sticker_id, ms.x, ms.y, ms.width, ms.height,
           ms.rotation, ms.z_index, s.nome, s.imagem, s.categoria
    FROM mural_stickers ms
    JOIN stickers s ON s.id = ms.sticker_id
    JOIN murals m ON m.id = ms.mural_id
    WHERE ms.mural_id = ?
      AND s.deleted_at IS NULL
      AND (m.user_id = ? OR s.status = 'APROVADO')
    ORDER BY ms.z_index ASC, ms.id ASC
  `).all(muralId, viewerId ?? 0);
}

export function updateMuralSticker(muralId: number, placementId: number, userId: number, data: JsonObject) {
  requireMuralOwner(muralId, userId);
  const existing = db.query("SELECT id, x, y, width, height FROM mural_stickers WHERE id = ? AND mural_id = ?")
    .get(placementId, muralId) as { id: number; x: number; y: number; width: number; height: number } | null;
  if (!existing) throw new HttpError("Sticker colocado não encontrado neste mural.", 404);
  const allowed: Record<string, { column: string; min: number; max: number; integer?: boolean }> = {
    x: { column: "x", min: 0, max: 100 },
    y: { column: "y", min: 0, max: 100 },
    width: { column: "width", min: 2, max: 100 },
    height: { column: "height", min: 2, max: 100 },
    rotation: { column: "rotation", min: -180, max: 180 },
    z_index: { column: "z_index", min: 0, max: 1000, integer: true }
  };
  const sets: string[] = [];
  const values: number[] = [];
  const next = {
    x: existing.x,
    y: existing.y,
    width: existing.width,
    height: existing.height
  };
  for (const [key, config] of Object.entries(allowed)) {
    if (data[key] === undefined) continue;
    const value = finiteNumber(data[key]);
    if (value === null || value < config.min || value > config.max || (config.integer && !Number.isInteger(value))) {
      throw new HttpError(`Valor inválido para ${key}.`);
    }
    sets.push(`${config.column} = ?`);
    values.push(value);
    if (key in next) next[key as keyof typeof next] = value;
  }
  if (sets.length === 0) throw new HttpError("Nenhuma transformação válida foi enviada.");
  const nextLeft = next.x;
  const nextTop = next.y;
  const nextWidth = next.width;
  const nextHeight = next.height;
  if (nextLeft + nextWidth > 100 || nextTop + nextHeight > 100) {
    throw new HttpError("O sticker precisa permanecer dentro dos limites do mural.");
  }
  sets.push("updated_at = CURRENT_TIMESTAMP");
  values.push(placementId, muralId);
  db.query(`UPDATE mural_stickers SET ${sets.join(", ")} WHERE id = ? AND mural_id = ?`).run(...values);
  return db.query("SELECT * FROM mural_stickers WHERE id = ?").get(placementId);
}

export function removeMuralSticker(muralId: number, placementId: number, userId: number): void {
  requireMuralOwner(muralId, userId);
  const result = db.query("DELETE FROM mural_stickers WHERE id = ? AND mural_id = ?").run(placementId, muralId);
  if (result.changes === 0) throw new HttpError("Sticker colocado não encontrado neste mural.", 404);
}

function collectionRow(id: number) {
  return db.query("SELECT id, user_id, nome, descricao, created_at, updated_at FROM collections WHERE id = ?").get(id) as {
    id: number; user_id: number; nome: string; descricao: string; created_at: string; updated_at: string;
  } | null;
}

function requireCollectionOwner(id: number, userId: number) {
  const collection = collectionRow(id);
  if (!collection) throw new HttpError("Coleção não encontrada.", 404);
  if (collection.user_id !== userId) throw new HttpError("Você não tem permissão para alterar esta coleção.", 403);
  return collection;
}

export function listCollections(userId: number) {
  return db.query(`
    SELECT c.id, c.nome, c.descricao, c.created_at, c.updated_at,
           COUNT(cs.sticker_id) AS sticker_count
    FROM collections c LEFT JOIN collection_stickers cs ON cs.collection_id = c.id
    WHERE c.user_id = ? GROUP BY c.id ORDER BY c.created_at DESC
  `).all(userId);
}

export function createCollection(userId: number, data: JsonObject) {
  const nome = requireText(data.nome, "Nome da coleção", 60);
  const descricao = typeof data.descricao === "string" ? data.descricao.trim() : "";
  if (descricao.length > 300) throw new HttpError("A descrição deve ter no máximo 300 caracteres.");
  try {
    const result = db.query("INSERT INTO collections (user_id, nome, descricao) VALUES (?, ?, ?)").run(userId, nome, descricao);
    return collectionRow(Number(result.lastInsertRowid));
  } catch (error) {
    if (isUniqueError(error)) throw new HttpError("Você já tem uma coleção com esse nome.", 409);
    throw error;
  }
}

export function getCollection(id: number, userId: number) {
  const collection = requireCollectionOwner(id, userId);
  const stickers = db.query(`
    SELECT s.id, s.nome, s.imagem, s.categoria, s.status, cs.added_at
    FROM collection_stickers cs JOIN stickers s ON s.id = cs.sticker_id
    WHERE cs.collection_id = ? AND s.deleted_at IS NULL AND s.status = 'APROVADO'
    ORDER BY cs.added_at DESC
  `).all(id);
  return { ...collection, stickers };
}

export function updateCollection(id: number, userId: number, data: JsonObject) {
  requireCollectionOwner(id, userId);
  const sets: string[] = [];
  const values: string[] = [];
  if (data.nome !== undefined) {
    sets.push("nome = ?");
    values.push(requireText(data.nome, "Nome da coleção", 60));
  }
  if (data.descricao !== undefined) {
    const descricao = typeof data.descricao === "string" ? data.descricao.trim() : "";
    if (descricao.length > 300) throw new HttpError("A descrição deve ter no máximo 300 caracteres.");
    sets.push("descricao = ?");
    values.push(descricao);
  }
  if (sets.length === 0) throw new HttpError("Informe nome ou descrição para atualizar.");
  sets.push("updated_at = CURRENT_TIMESTAMP");
  values.push(String(id));
  try {
    db.query(`UPDATE collections SET ${sets.join(", ")} WHERE id = ?`).run(...values);
  } catch (error) {
    if (isUniqueError(error)) throw new HttpError("Você já tem uma coleção com esse nome.", 409);
    throw error;
  }
  return collectionRow(id);
}

export function deleteCollection(id: number, userId: number): void {
  requireCollectionOwner(id, userId);
  db.query("DELETE FROM collections WHERE id = ?").run(id);
}

export function addStickerToCollection(collectionId: number, stickerId: number, userId: number): void {
  requireCollectionOwner(collectionId, userId);
  const sticker = db.query("SELECT id FROM stickers WHERE id = ? AND status = 'APROVADO' AND deleted_at IS NULL").get(stickerId);
  if (!sticker) throw new HttpError("Somente stickers aprovados podem entrar em coleções.", 409);
  try {
    db.query("INSERT INTO collection_stickers (collection_id, sticker_id) VALUES (?, ?)").run(collectionId, stickerId);
  } catch (error) {
    if (isUniqueError(error)) throw new HttpError("Este sticker já está nesta coleção.", 409);
    throw error;
  }
}

export function removeStickerFromCollection(collectionId: number, stickerId: number, userId: number): void {
  requireCollectionOwner(collectionId, userId);
  const result = db.query("DELETE FROM collection_stickers WHERE collection_id = ? AND sticker_id = ?").run(collectionId, stickerId);
  if (result.changes === 0) throw new HttpError("Sticker não encontrado nesta coleção.", 404);
}

export function setMuralInteraction(muralId: number, userId: number, type: "LIKE" | "SAVE", active: boolean): void {
  const mural = muralRow(muralId);
  if (!mural || mural.is_public !== 1) throw new HttpError("Mural não encontrado.", 404);
  if (mural.user_id === userId) throw new HttpError("Interações são destinadas a murais de outros usuários.", 403);
  if (active) {
    try {
      db.query("INSERT INTO mural_interactions (user_id, mural_id, type) VALUES (?, ?, ?)").run(userId, muralId, type);
    } catch (error) {
      if (isUniqueError(error)) return;
      throw error;
    }
  } else {
    db.query("DELETE FROM mural_interactions WHERE user_id = ? AND mural_id = ? AND type = ?").run(userId, muralId, type);
  }
}

export function listSavedMurals(userId: number) {
  return db.query(`
    SELECT m.id, m.user_id, m.titulo, m.descricao, m.background, m.created_at,
           u.username AS owner_username
    FROM mural_interactions mi
    JOIN murals m ON m.id = mi.mural_id
    JOIN users u ON u.id = m.user_id
    WHERE mi.user_id = ? AND mi.type = 'SAVE' AND m.is_public = 1
    ORDER BY mi.created_at DESC
  `).all(userId);
}

export function moderateStickerAsAdmin(requestId: number, decision: string, reason: string) {
  if (!Number.isSafeInteger(requestId) || requestId <= 0) throw new HttpError("ID de solicitação inválido.");
  if (decision !== "APPROVE" && decision !== "REJECT") throw new HttpError("Decisão deve ser APPROVE ou REJECT.");
  const request = db.query("SELECT id, sticker_id, status FROM sticker_moderation_requests WHERE id = ?").get(requestId) as { id: number; sticker_id: number; status: string } | null;
  if (!request) throw new HttpError("Solicitação de moderação não encontrada.", 404);
  if (!["PENDING", "REVIEW", "ERROR"].includes(request.status)) {
    throw new HttpError("Esta solicitação já recebeu uma decisão final.", 409);
  }
  const stickerStatus = decision === "APPROVE" ? "APROVADO" : "REJEITADO";
  const requestStatus = decision === "APPROVE" ? "APPROVED" : "REJECTED";
  inTransaction(() => {
    db.query(`UPDATE sticker_moderation_requests
              SET status = ?, reason = ?, reviewed_at = CURRENT_TIMESTAMP
              WHERE id = ?`).run(requestStatus, reason.slice(0, 500), requestId);
    db.query("UPDATE stickers SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
      .run(stickerStatus, request.sticker_id);
  });
  return { requestId, stickerId: request.sticker_id, status: stickerStatus };
}

export function getStickerModerationStatus(stickerId: number, userId: number) {
  const sticker = db.query("SELECT id FROM stickers WHERE id = ? AND uploader_id = ? AND deleted_at IS NULL").get(stickerId, userId);
  if (!sticker) throw new HttpError("Sticker não encontrado.", 404);
  return db.query(`
    SELECT id, status, ai_result, reason, created_at, reviewed_at
    FROM sticker_moderation_requests WHERE sticker_id = ? ORDER BY id DESC LIMIT 1
  `).get(stickerId);
}
