const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.ts'), 'utf8');
const database = new DatabaseSync(':memory:');
const blocks = [...source.matchAll(/db\.exec\(`([\s\S]*?)`\);/g)].map((match) => match[1]);
if (blocks.length !== 4) throw new Error(`Esperava quatro blocos SQL, encontrei ${blocks.length}`);

database.exec(blocks[0]);
database.exec(blocks[1]);

// Simula um banco antigo preenchido antes das migrações.
database.prepare('INSERT INTO users (username, email, password_hash) VALUES (?, ?, ?)')
  .run('usuario_legado', 'legado@example.com', 'hash-legado');
database.prepare('INSERT INTO stickers (nome, imagem, categoria) VALUES (?, ?, ?)')
  .run('Sticker antigo', 'https://example.com/antigo.png', 'Legado');

const addColumnIfMissing = (table, column, definition) => {
  const names = database.prepare(`PRAGMA table_info(${table})`).all().map((item) => item.name);
  if (!names.includes(column)) database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
};

addColumnIfMissing('users', 'bio', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('users', 'avatar', 'TEXT');
addColumnIfMissing('users', 'created_at', 'TEXT');
addColumnIfMissing('users', 'updated_at', 'TEXT');
addColumnIfMissing('users', 'role', "TEXT NOT NULL DEFAULT 'USER' CHECK (role IN ('USER', 'ADMIN'))");
addColumnIfMissing('stickers', 'uploader_id', 'INTEGER REFERENCES users(id) ON DELETE SET NULL');
addColumnIfMissing('stickers', 'status', "TEXT NOT NULL DEFAULT 'APROVADO'");
addColumnIfMissing('stickers', 'created_at', 'TEXT');
addColumnIfMissing('stickers', 'updated_at', 'TEXT');
addColumnIfMissing('stickers', 'deleted_at', 'TEXT');
database.exec(blocks[3]);
database.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_nocase ON users(email COLLATE NOCASE)");

const expected = [
  'users', 'stickers', 'sessions', 'murals', 'mural_stickers',
  'collections', 'collection_stickers', 'mural_interactions',
  'sticker_moderation_requests'
];
const tables = database.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
  .all().map((item) => item.name);
for (const name of expected) {
  if (!tables.includes(name)) throw new Error(`Tabela ausente: ${name}`);
}

const legacyUser = database.prepare("SELECT id, username, email, bio, created_at, role FROM users WHERE username = ?")
  .get('usuario_legado');
const legacySticker = database.prepare("SELECT id, nome, status, uploader_id, created_at FROM stickers WHERE nome = ?")
  .get('Sticker antigo');
if (!legacyUser || legacyUser.email !== 'legado@example.com' || !legacyUser.created_at || legacyUser.role !== 'USER') {
  throw new Error('A migração não preservou ou inicializou corretamente o usuário legado.');
}
if (!legacySticker || legacySticker.status !== 'APROVADO' || !legacySticker.created_at) {
  throw new Error('A migração não preservou ou classificou corretamente o sticker legado.');
}

const userId = Number(legacyUser.id);
database.prepare("UPDATE users SET role = 'ADMIN' WHERE id = ?").run(userId);
const promoted = database.prepare('SELECT role FROM users WHERE id = ?').get(userId);
if (!promoted || promoted.role !== 'ADMIN') throw new Error('A coluna role não permite promoção administrativa controlada.');
let invalidRoleRejected = false;
try { database.prepare("UPDATE users SET role = 'SUPERUSER' WHERE id = ?").run(userId); } catch { invalidRoleRejected = true; }
if (!invalidRoleRejected) throw new Error('A restrição CHECK aceitou um papel inválido.');

database.prepare('INSERT INTO stickers (uploader_id, nome, imagem, categoria, status) VALUES (?, ?, ?, ?, ?)')
  .run(userId, 'Sticker do usuário', '/uploads/teste.png', 'Teste', 'PENDENTE');
database.prepare('DELETE FROM users WHERE id = ?').run(userId);
const retainedSticker = database.prepare("SELECT uploader_id FROM stickers WHERE nome = ?").get('Sticker do usuário');
if (!retainedSticker || retainedSticker.uploader_id !== null) {
  throw new Error('A exclusão da conta não preservou o sticker com uploader_id nulo.');
}

const foreignKeyIssues = database.prepare('PRAGMA foreign_key_check').all();
if (foreignKeyIssues.length > 0) throw new Error(`Foram encontradas violações de chave estrangeira: ${JSON.stringify(foreignKeyIssues)}`);

console.log(`Schema SQLite OK: ${expected.join(', ')} + users.role. Dados legados preservados e papel USER aplicado por padrão.`);
database.close();
