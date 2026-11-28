import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { db, inTransaction } from "./db";
import { text } from "./http";

export const uploadDirectory = process.env.STICKER_MURAL_UPLOAD_DIR || join(process.cwd(), "public", "uploads");
const allowedMimeTypes = new Set(["image/png", "image/jpeg", "image/webp"]);
const maxImageBytes = 2 * 1024 * 1024;

export type StoredImage = { path: string; mimeType: string };

/** Recebe um Data URL do navegador e grava a imagem no diretório local de desenvolvimento. */
export async function storeStickerImage(dataUrlValue: unknown): Promise<StoredImage | null> {
  const dataUrl = text(dataUrlValue);
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!match) return null;

  const mimeType = match[1];
  const base64 = match[2];
  if (!allowedMimeTypes.has(mimeType)) return null;

  let bytes: Uint8Array;
  try {
    const binary = atob(base64);
    bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  } catch {
    return null;
  }
  if (bytes.byteLength === 0 || bytes.byteLength > maxImageBytes) return null;

  // Verificação simples de assinatura para evitar confiar apenas no MIME informado.
  const signature = Array.from(bytes.slice(0, 12));
  const validSignature = mimeType === "image/png"
    ? signature.slice(0, 8).join(",") === "137,80,78,71,13,10,26,10"
    : mimeType === "image/jpeg"
      ? signature[0] === 255 && signature[1] === 216 && signature[2] === 255
      : signature[0] === 82 && signature[1] === 73 && signature[2] === 70 && signature[3] === 70
        && signature[8] === 87 && signature[9] === 69 && signature[10] === 66 && signature[11] === 80;
  if (!validSignature) return null;

  await mkdir(uploadDirectory, { recursive: true });
  const extension = mimeType === "image/png" ? "png" : mimeType === "image/jpeg" ? "jpg" : "webp";
  const fileName = `${crypto.randomUUID()}.${extension}`;
  await Bun.write(join(uploadDirectory, fileName), bytes);
  return { path: `/uploads/${fileName}`, mimeType };
}

/**
 * Cria o registro de auditoria. A chamada externa é desacoplada do POST.
 * O provedor é uma decisão aberta no PDF; sem endpoint configurado, o sticker
 * permanece PENDENTE e nunca é aprovado por padrão.
 */
export function submitStickerForModeration(stickerId: number): number {
  const result = db.query(`
    INSERT INTO sticker_moderation_requests (sticker_id, status, reason)
    VALUES (?, 'PENDING', 'Aguardando configuração/execução do provedor de moderação.')
  `).run(stickerId);
  const requestId = Number(result.lastInsertRowid);
  void processModerationRequest(requestId);
  return requestId;
}

async function processModerationRequest(requestId: number): Promise<void> {
  const endpoint = process.env.MODERATION_API_URL;
  const apiKey = process.env.MODERATION_API_KEY;
  if (!endpoint) return;

  try {
    const row = db.query(`
      SELECT r.id AS request_id, r.sticker_id, s.nome, s.categoria, s.imagem
      FROM sticker_moderation_requests r
      JOIN stickers s ON s.id = r.sticker_id
      WHERE r.id = ? AND r.status = 'PENDING'
    `).get(requestId) as {
      request_id: number;
      sticker_id: number;
      nome: string;
      categoria: string;
      imagem: string;
    } | null;
    if (!row) return;

    let imageBase64: string | null = null;
    if (row.imagem.startsWith("/uploads/")) {
      const fileName = row.imagem.slice("/uploads/".length);
      if (!/^[a-f0-9-]+\.(png|jpg|webp)$/.test(fileName)) throw new Error("Caminho de imagem inválido.");
      const imageBytes = await Bun.file(join(uploadDirectory, fileName)).arrayBuffer();
      imageBase64 = Buffer.from(imageBytes).toString("base64");
    }

    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {})
      },
      body: JSON.stringify({
        task: "moderate_sticker",
        sticker: {
          id: row.sticker_id,
          name: row.nome,
          category: row.categoria,
          imageBase64
        },
        instructions: "Return JSON with decision APPROVE, REJECT or REVIEW and a short reason. If uncertain, return REVIEW."
      }),
      signal: AbortSignal.timeout(20_000)
    });

    if (!response.ok) throw new Error(`Provedor de moderação respondeu HTTP ${response.status}.`);
    const result = await response.json() as { decision?: unknown; reason?: unknown };
    const decision = typeof result.decision === "string" ? result.decision.toUpperCase() : "";
    const reason = typeof result.reason === "string" ? result.reason.slice(0, 500) : "Resultado sem justificativa.";
    if (!["APPROVE", "REJECT", "REVIEW"].includes(decision)) {
      throw new Error("Resposta da moderação possui decisão inválida.");
    }

    const requestStatus = decision === "APPROVE" ? "APPROVED" : decision === "REJECT" ? "REJECTED" : "REVIEW";
    const stickerStatus = decision === "APPROVE" ? "APROVADO" : decision === "REJECT" ? "REJEITADO" : "PENDENTE";
    inTransaction(() => {
      const updated = db.query(`UPDATE sticker_moderation_requests
                SET status = ?, ai_result = ?, reason = ?, reviewed_at = CURRENT_TIMESTAMP
                WHERE id = ? AND status = 'PENDING'`).run(requestStatus, JSON.stringify({ decision, reason }), reason, requestId);
      if (updated.changes === 1) {
        db.query("UPDATE stickers SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
          .run(stickerStatus, row.sticker_id);
      }
    });
  } catch {
    // Não persistir mensagens de fetch/URL: elas podem conter detalhes de infraestrutura.
    const reason = "Falha ao consultar o provedor de moderação. O sticker permanece pendente.";
    db.query(`UPDATE sticker_moderation_requests
              SET status = 'ERROR', reason = ?, reviewed_at = CURRENT_TIMESTAMP
              WHERE id = ? AND status = 'PENDING'`).run(reason, requestId);
    // Deliberadamente não altera o status do sticker para APROVADO em caso de falha.
    console.error("Falha na moderação do sticker. Verifique a configuração do provedor e os logs do servidor sem registrar credenciais.");
  }
}

export function moderationStatusForSticker(stickerId: number) {
  return db.query(`
    SELECT id, status, reason, created_at, reviewed_at
    FROM sticker_moderation_requests
    WHERE sticker_id = ?
    ORDER BY id DESC LIMIT 1
  `).get(stickerId);
}
