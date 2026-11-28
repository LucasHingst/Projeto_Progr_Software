import { mkdir } from "node:fs/promises";
import { join } from "node:path";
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

