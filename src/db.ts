import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { Database } from "bun:sqlite";

/**
 * Conexão SQLite central do Sticker Mural.
 * As migrações são aditivas: nenhuma tabela ou registro legado é apagado.
 */
const databasePath = process.env.STICKER_MURAL_DB || "database.sqlite";
if (databasePath !== ":memory:") {
  mkdirSync(dirname(resolve(databasePath)), { recursive: true });
}
export const db = new Database(databasePath);

db.exec(`
  PRAGMA foreign_keys = ON;
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
`);

// Estrutura original: mantida para compatibilidade com o src.zip recebido.
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS stickers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nome TEXT NOT NULL,
    imagem TEXT NOT NULL,
    categoria TEXT NOT NULL
  );
`);

function tableColumns(tableName: string): Set<string> {
  // tableName só é chamado com nomes constantes definidos neste arquivo.
  const rows = db.query(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
  return new Set(rows.map((row) => row.name));
}

function addColumnIfMissing(tableName: string, columnName: string, definition: string): void {
  if (!tableColumns(tableName).has(columnName)) {
    // Identificadores e definições são constantes internas, nunca dados do usuário.
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
  }
}

// Migração incremental das tabelas antigas.
addColumnIfMissing("users", "bio", "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing("users", "avatar", "TEXT");
addColumnIfMissing("users", "created_at", "TEXT");
addColumnIfMissing("users", "updated_at", "TEXT");
addColumnIfMissing("users", "role", "TEXT NOT NULL DEFAULT 'USER' CHECK (role IN ('USER', 'ADMIN'))");
addColumnIfMissing("stickers", "uploader_id", "INTEGER REFERENCES users(id) ON DELETE SET NULL");
addColumnIfMissing("stickers", "status", "TEXT NOT NULL DEFAULT 'APROVADO'");
addColumnIfMissing("stickers", "created_at", "TEXT");
addColumnIfMissing("stickers", "updated_at", "TEXT");
addColumnIfMissing("stickers", "deleted_at", "TEXT");

db.exec(`
  UPDATE users SET created_at = COALESCE(created_at, CURRENT_TIMESTAMP),
                    updated_at = COALESCE(updated_at, CURRENT_TIMESTAMP);
  UPDATE stickers SET created_at = COALESCE(created_at, CURRENT_TIMESTAMP),
                       updated_at = COALESCE(updated_at, CURRENT_TIMESTAMP),
                       status = COALESCE(status, 'APROVADO');

  CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS murals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    titulo TEXT NOT NULL,
    descricao TEXT NOT NULL DEFAULT '',
    is_public INTEGER NOT NULL DEFAULT 0 CHECK (is_public IN (0, 1)),
    background TEXT NOT NULL DEFAULT '#f4f1eb',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS mural_stickers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    mural_id INTEGER NOT NULL REFERENCES murals(id) ON DELETE CASCADE,
    sticker_id INTEGER NOT NULL REFERENCES stickers(id) ON DELETE RESTRICT,
    x REAL NOT NULL DEFAULT 10,
    y REAL NOT NULL DEFAULT 10,
    width REAL NOT NULL DEFAULT 16,
    height REAL NOT NULL DEFAULT 16,
    rotation REAL NOT NULL DEFAULT 0,
    z_index INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS collections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    nome TEXT NOT NULL,
    descricao TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, nome)
  );

  CREATE TABLE IF NOT EXISTS collection_stickers (
    collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
    sticker_id INTEGER NOT NULL REFERENCES stickers(id) ON DELETE RESTRICT,
    added_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (collection_id, sticker_id)
  );

  CREATE TABLE IF NOT EXISTS mural_interactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    mural_id INTEGER NOT NULL REFERENCES murals(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('LIKE', 'SAVE')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, mural_id, type)
  );

  CREATE TABLE IF NOT EXISTS sticker_moderation_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sticker_id INTEGER NOT NULL REFERENCES stickers(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'REVIEW', 'ERROR')),
    ai_result TEXT,
    reason TEXT,
    reviewed_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_expiration ON sessions(expires_at);
  CREATE INDEX IF NOT EXISTS idx_murals_owner ON murals(user_id);
  CREATE INDEX IF NOT EXISTS idx_murals_public ON murals(is_public, created_at);
  CREATE INDEX IF NOT EXISTS idx_mural_stickers_mural ON mural_stickers(mural_id);
  CREATE INDEX IF NOT EXISTS idx_stickers_status ON stickers(status, deleted_at);
  CREATE INDEX IF NOT EXISTS idx_stickers_category ON stickers(categoria);
  CREATE INDEX IF NOT EXISTS idx_stickers_uploader ON stickers(uploader_id);
  CREATE INDEX IF NOT EXISTS idx_mural_stickers_sticker ON mural_stickers(sticker_id);
  CREATE INDEX IF NOT EXISTS idx_collection_stickers_sticker ON collection_stickers(sticker_id);
  CREATE INDEX IF NOT EXISTS idx_collections_owner ON collections(user_id);
  CREATE INDEX IF NOT EXISTS idx_mural_interactions_mural ON mural_interactions(mural_id, type);
  CREATE INDEX IF NOT EXISTS idx_moderation_sticker ON sticker_moderation_requests(sticker_id);

  CREATE TRIGGER IF NOT EXISTS trg_stickers_status_insert
  BEFORE INSERT ON stickers
  WHEN NEW.status NOT IN ('PENDENTE', 'APROVADO', 'REJEITADO')
  BEGIN
    SELECT RAISE(ABORT, 'Status de sticker inválido');
  END;

  CREATE TRIGGER IF NOT EXISTS trg_stickers_status_update
  BEFORE UPDATE OF status ON stickers
  WHEN NEW.status NOT IN ('PENDENTE', 'APROVADO', 'REJEITADO')
  BEGIN
    SELECT RAISE(ABORT, 'Status de sticker inválido');
  END;
`);

// A aplicação normaliza emails novos. Este índice também protege logins/cadastros
// contra diferenças de maiúsculas/minúsculas quando não existem duplicatas legadas.
try {
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_nocase ON users(email COLLATE NOCASE)");
} catch (error) {
  console.warn("Não foi possível criar o índice case-insensitive de email. Verifique possíveis duplicatas legadas.", error);
}

export function inTransaction<T>(operation: () => T): T {
  const transaction = db.transaction(operation);
  return transaction();
}


/** Encerra a conexão; usado pelo encerramento do servidor e pelos testes. */
export function closeDatabase(): void {
  db.close();
}
