const output = document.querySelector("#output");
const statusBox = document.querySelector("#status");
const sessionStatus = document.querySelector("#sessionStatus");
let users = [];
let stickers = [];

function show(value) {
  output.textContent = typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

async function request(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body && !(options.body instanceof FormData)) headers["Content-Type"] = "application/json";
  try {
    const response = await fetch(path, { ...options, headers, credentials: "same-origin" });
    const payload = await response.json().catch(() => ({}));
    show({ status: response.status, sucesso: response.ok, resposta: payload });
    return { ok: response.ok, payload };
  } catch (error) {
    show(`Falha de conexão: ${error.message}`);
    statusBox.textContent = "Servidor desconectado";
    statusBox.className = "status offline";
    return { ok: false, payload: null };
  }
}

async function checkConnection() {
  const result = await request("/health");
  statusBox.textContent = result.ok ? "API conectada" : "API desconectada";
  statusBox.className = result.ok ? "status online" : "status offline";
}

async function refreshSession() {
  const result = await request("/auth/me");
  const user = result.ok ? result.payload?.data?.user : null;
  sessionStatus.textContent = user ? `Sessão ativa: @${user.username}` : "Nenhuma sessão ativa. Entre ou cadastre uma conta para enviar stickers.";
}

async function fileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Não foi possível ler o arquivo."));
    reader.readAsDataURL(file);
  });
}

function updateCounters() {
  document.querySelector("#userCount").textContent = String(users.length || 0);
  document.querySelector("#stickerCount").textContent = String(stickers.length || 0);
  document.querySelector("#approvedCount").textContent = String(stickers.filter((item) => item.status === "APROVADO").length);
  document.querySelector("#pendingCount").textContent = String(stickers.filter((item) => item.status !== "APROVADO").length);
}

function renderDataList(target, items, searchValue, kind) {
  const query = searchValue.trim().toLocaleLowerCase("pt-BR");
  const filtered = items.filter((item) => {
    const searchable = kind === "user" ? `${item.username} ${item.id}` : `${item.nome} ${item.categoria}`;
    return searchable.toLocaleLowerCase("pt-BR").includes(query);
  });
  target.replaceChildren();
  if (!filtered.length) {
    const empty = document.createElement("p");
    empty.className = "subtitle";
    empty.textContent = "Nenhum resultado encontrado.";
    target.append(empty);
    return;
  }
  for (const item of filtered) {
    const row = document.createElement("div");
    row.className = "data-row";
    const primary = document.createElement("strong");
    const secondary = document.createElement("small");
    primary.textContent = kind === "user" ? `@${item.username}` : item.nome;
    secondary.textContent = kind === "user" ? `ID ${item.id}` : `${item.categoria} · ${item.status || "APROVADO"}`;
    row.append(primary, secondary);
    target.append(row);
  }
}

async function loadUsers() {
  const result = await request("/user");
  if (!result.ok) return;
  users = Array.isArray(result.payload?.data) ? result.payload.data : [];
  updateCounters();
  renderDataList(document.querySelector("#userList"), users, document.querySelector("#searchUsers").value, "user");
}

async function loadStickers() {
  const result = await request("/sticker");
  if (!result.ok) return;
  stickers = Array.isArray(result.payload?.data) ? result.payload.data : [];
  updateCounters();
  renderDataList(document.querySelector("#stickerList"), stickers, document.querySelector("#searchStickers").value, "sticker");
}

document.querySelector("#loadUsers").addEventListener("click", loadUsers);
document.querySelector("#loadStickers").addEventListener("click", loadStickers);
document.querySelector("#searchUsers").addEventListener("input", (event) => renderDataList(document.querySelector("#userList"), users, event.currentTarget.value, "user"));
document.querySelector("#searchStickers").addEventListener("input", (event) => renderDataList(document.querySelector("#stickerList"), stickers, event.currentTarget.value, "sticker"));
document.querySelector("#clear").addEventListener("click", () => show("Os resultados aparecerão aqui."));

document.querySelector("#authForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const payload = Object.fromEntries(new FormData(event.currentTarget).entries());
  const result = await request("/auth/login", { method: "POST", body: JSON.stringify(payload) });
  if (result.ok) await refreshSession();
});

document.querySelector("#logout").addEventListener("click", async () => {
  await request("/auth/logout", { method: "POST" });
  await refreshSession();
});

document.querySelector("#userForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const payload = Object.fromEntries(new FormData(event.currentTarget).entries());
  const result = await request("/auth/register", { method: "POST", body: JSON.stringify(payload) });
  if (result.ok) {
    event.currentTarget.reset();
    await refreshSession();
  }
});

document.querySelector("#stickerForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const file = form.elements.imagem.files[0];
  if (!file) return show("Selecione uma imagem.");
  if (file.size > 2 * 1024 * 1024) return show("A imagem deve ter no máximo 2 MB.");
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) return show("Formato não suportado.");
  try {
    const payload = {
      nome: form.elements.nome.value,
      categoria: form.elements.categoria.value,
      imagemData: await fileAsDataUrl(file)
    };
    const result = await request("/sticker", { method: "POST", body: JSON.stringify(payload) });
    if (result.ok) form.reset();
  } catch (error) {
    show(error.message);
  }
});

checkConnection();
refreshSession();
