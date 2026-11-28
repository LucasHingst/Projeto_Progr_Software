const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();

if (!email) {
  console.error("Defina ADMIN_EMAIL com o e-mail da conta já cadastrada.");
  process.exitCode = 1;
} else {
  const { closeDatabase, db } = await import("../src/db");
  try {
    const user = db.query("SELECT id FROM users WHERE email = ? COLLATE NOCASE").get(email) as { id: number } | null;
    if (!user) throw new Error("Conta não encontrada. Cadastre a conta antes de promovê-la.");

    const result = db.query("UPDATE users SET role = 'ADMIN' WHERE id = ?").run(user.id);
    if (result.changes !== 1) throw new Error("Não foi possível confirmar a promoção administrativa.");
    console.log("Papel ADMIN atribuído à conta informada.");
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Falha ao promover administrador.");
    process.exitCode = 1;
  } finally {
    closeDatabase();
  }
}

export {};
