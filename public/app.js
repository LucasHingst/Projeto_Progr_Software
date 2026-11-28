const $ = (selector, root = document) => root.querySelector(selector);
const content = $("#content");
const notice = $("#notice");
const state = {
  user: null,
  view: "dashboard",
  currentMural: null,
  placements: [],
  selectedPlacementId: null,
  currentCollection: null,
  profileTarget: null,
  librarySearch: "",
  libraryCategory: "",
  exploreSearch: ""
};

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function message(text, isError = false) {
  notice.textContent = text;
  notice.className = isError ? "notice error" : "notice";
  notice.hidden = !text;
  window.clearTimeout(message.timer);
  if (text) message.timer = window.setTimeout(() => { notice.hidden = true; }, 5000);
}

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body && !(options.body instanceof FormData)) headers["Content-Type"] = "application/json";
  const response = await fetch(path, { ...options, headers, credentials: "same-origin" });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.message || `Erro HTTP ${response.status}`);
  return payload.data;
}

async function runTask(task, successText) {
  try {
    const result = await task();
    if (successText) message(successText);
    return result;
  } catch (error) {
    message(error.message || "Não foi possível concluir a operação.", true);
    return null;
  }
}

function showApp() {
  $("#auth-panel").hidden = true;
  $("#app-panel").hidden = false;
  $("#logout-button").hidden = false;
  $("#user-label").textContent = `@${state.user.username}`;
  updateNav();
  renderView();
}

function showAuth() {
  $("#auth-panel").hidden = false;
  $("#app-panel").hidden = true;
  $("#logout-button").hidden = true;
  $("#user-label").textContent = "";
}

function updateNav() {
  document.querySelectorAll("[data-view]").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === state.view);
  });
}

function setView(view) {
  state.view = view;
  state.currentMural = null;
  state.placements = [];
  state.currentCollection = null;
  state.profileTarget = null;
  updateNav();
  renderView();
}

async function refreshUser() {
  try {
    const result = await api("/auth/me");
    state.user = result.user;
    showApp();
  } catch {
    state.user = null;
    showAuth();
  }
}

function emptyState(title, description) {
  return `<div class="empty-state"><strong>${escapeHTML(title)}</strong>${escapeHTML(description)}</div>`;
}

function muralCard(mural, { allowOpen = true, showSocial = true } = {}) {
  const owner = mural.user_id === state.user.id;
  const subtitle = owner ? (Number(mural.is_public) === 1 ? "Público" : "Privado") : `por @${mural.owner_username || "usuário"}`;
  return `
    <article class="mural-card">
      <div class="mural-preview" style="background:${escapeHTML(mural.background || "#eee9df")}">
        <span class="preview-glyph">✳</span>
      </div>
      <div class="mural-card-body">
        <h3>${escapeHTML(mural.titulo)}</h3>
        <p>${escapeHTML(mural.descricao || "Sem descrição.")}</p>
        <div class="card-meta"><span>${owner ? escapeHTML(subtitle) : `<button class="text-link" type="button" data-open-profile="${mural.user_id}">${escapeHTML(subtitle)}</button>`}</span><span>${Number(mural.sticker_count || 0)} stickers</span></div>
        <div class="card-actions">
          ${allowOpen ? `<button class="button button-secondary button-small" data-open-mural="${mural.id}">${owner ? "Editar mural" : "Visualizar"}</button>` : ""}
          ${!owner && showSocial ? `<button class="button button-quiet button-small" data-social="like" data-mural="${mural.id}" data-active="${Number(mural.viewer_liked) === 1}">${Number(mural.viewer_liked) === 1 ? "Curtido" : "Curtir"}</button>
            <button class="button button-quiet button-small" data-social="save" data-mural="${mural.id}" data-active="${Number(mural.viewer_saved) === 1}">${Number(mural.viewer_saved) === 1 ? "Salvo" : "Salvar"}</button>` : ""}
        </div>
      </div>
    </article>`;
}

async function renderView() {
  content.innerHTML = `<p class="loading">Carregando...</p>`;
  if (state.view === "dashboard") return renderDashboard();
  if (state.view === "explore") return renderExplore();
  if (state.view === "library") return renderLibrary();
  if (state.view === "collections") return renderCollections();
  if (state.view === "saved") return renderSaved();
  if (state.view === "profile") return renderProfile();
  if (state.view === "editor") return renderEditor();
  content.innerHTML = emptyState("Página não encontrada", "Escolha uma seção no menu.");
}

async function renderDashboard() {
  const result = await runTask(() => api("/mural?limit=50"));
  if (!result) return;
  const murals = result.data || [];
  content.innerHTML = `
    <div class="page-heading">
      <div><p class="eyebrow">SEU ESPAÇO CRIATIVO</p><h1>Meus murais</h1><p>Organize ideias, referências e imagens em composições visuais.</p></div>
    </div>
    <section class="form-card" style="margin-bottom:24px">
      <h2 class="section-title">Criar novo mural</h2>
      <form id="create-mural-form" class="form-grid">
        <label>Título<input name="titulo" maxlength="80" required placeholder="Ex.: Inspirações de arquitetura"></label>
        <label>Cor de fundo<input name="background" type="color" value="#f4f1eb"></label>
        <label class="full">Descrição<textarea name="descricao" maxlength="500" placeholder="O que você quer reunir neste mural?"></textarea></label>
        <label class="checkbox-line full"><input type="checkbox" name="is_public"> Publicar este mural para outras pessoas</label>
        <div class="full"><button class="button button-primary" type="submit">Criar mural</button></div>
      </form>
    </section>
    <h2 class="section-title">Seus espaços</h2>
    ${murals.length ? `<div class="card-grid">${murals.map(muralCard).join("")}</div>` : emptyState("Seu primeiro mural começa aqui", "Crie um mural e comece a compor com os stickers da biblioteca.")}
  `;
}

async function renderExplore() {
  const query = new URLSearchParams({ limit: "50" });
  if (state.exploreSearch) query.set("q", state.exploreSearch);
  const result = await runTask(() => api(`/mural/public?${query.toString()}`));
  if (!result) return;
  const murals = result.data || [];
  content.innerHTML = `
    <div class="page-heading"><div><p class="eyebrow">COMUNIDADE</p><h1>Explorar murais</h1><p>Descubra composições públicas de outras pessoas.</p></div></div>
    <form id="explore-search-form" class="toolbar-search" style="margin-bottom:22px"><input name="q" placeholder="Buscar por título ou descrição" value="${escapeHTML(state.exploreSearch)}"><button class="button button-secondary" type="submit">Buscar</button></form>
    ${murals.length ? `<div class="card-grid">${murals.map((mural) => muralCard(mural)).join("")}</div>` : emptyState("Nenhum mural encontrado", "Tente outro termo ou volte mais tarde.")}
  `;
}

function stickerCard(sticker) {
  const status = String(sticker.status || "APROVADO").toLowerCase();
  const statusLabel = status === "aprovado" ? "Aprovado" : status === "rejeitado" ? "Rejeitado" : status === "pendente" ? "Pendente" : status;
  const isOwner = Number(sticker.uploader_id) === Number(state.user.id);
  return `
    <article class="sticker-card">
      <div class="sticker-thumb"><img src="${escapeHTML(sticker.imagem)}" alt="${escapeHTML(sticker.nome)}" loading="lazy"></div>
      <h3>${escapeHTML(sticker.nome)}</h3>
      <p>${escapeHTML(sticker.categoria)}</p>
      <span class="status-pill ${escapeHTML(status)}">${escapeHTML(statusLabel)}</span>
      ${isOwner ? `<div class="card-actions">
        ${status !== "aprovado" ? `<button class="button button-quiet button-small" data-check-moderation="${sticker.id}">Ver análise</button>` : ""}
        <button class="button button-quiet button-small" data-edit-sticker="${sticker.id}" data-name="${escapeHTML(sticker.nome)}" data-category="${escapeHTML(sticker.categoria)}">Editar</button>
        <button class="button button-danger button-small" data-delete-sticker="${sticker.id}">Excluir</button>
      </div>` : ""}
    </article>`;
}

async function renderLibrary() {
  const query = new URLSearchParams();
  if (state.librarySearch) query.set("q", state.librarySearch);
  if (state.libraryCategory) query.set("categoria", state.libraryCategory);
  const [stickers, allStickers] = await Promise.all([
    runTask(() => api(`/sticker?${query.toString()}`)),
    runTask(() => api("/sticker"))
  ]);
  if (!stickers || !allStickers) return;
  const ownPending = stickers.filter((sticker) => Number(sticker.uploader_id) === Number(state.user.id) && sticker.status !== "APROVADO");
  const available = stickers.filter((sticker) => sticker.status === "APROVADO");
  const categories = [...new Set(allStickers.map((sticker) => sticker.categoria).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR"));
  content.innerHTML = `
    <div class="page-heading"><div><p class="eyebrow">BIBLIOTECA VISUAL</p><h1>Stickers</h1><p>Pesquise, filtre por categoria e envie novos elementos para análise.</p></div></div>
    <section class="form-card" style="margin-bottom:22px">
      <h2 class="section-title">Enviar sticker para aprovação</h2>
      <form id="upload-sticker-form" class="form-grid">
        <label>Nome<input name="nome" required maxlength="80" placeholder="Ex.: Flor azul"></label>
        <label>Categoria<input name="categoria" required maxlength="50" placeholder="Ex.: Natureza"></label>
        <label class="full">Imagem (PNG, JPG ou WEBP, até 2 MB)<input name="imagem" type="file" accept="image/png,image/jpeg,image/webp" required></label>
        <div class="full"><button class="button button-primary" type="submit">Enviar para análise</button></div>
      </form>
      <p class="form-hint" style="margin-top:10px">O sticker ficará pendente até a integração de moderação emitir uma decisão válida ou uma pessoa administradora revisar.</p>
    </section>
    <div class="page-heading" style="align-items:center"><div><h2 class="section-title">Biblioteca aprovada</h2></div>
      <form id="library-search-form" class="toolbar-search">
        <input name="q" placeholder="Buscar nome" value="${escapeHTML(state.librarySearch)}">
        <select name="categoria" aria-label="Filtrar por categoria"><option value="">Todas as categorias</option>${categories.map((category) => `<option value="${escapeHTML(category)}" ${category === state.libraryCategory ? "selected" : ""}>${escapeHTML(category)}</option>`).join("")}</select>
        <button class="button button-secondary" type="submit">Filtrar</button>
      </form>
    </div>
    ${available.length ? `<div class="sticker-grid">${available.map(stickerCard).join("")}</div>` : emptyState("Nenhum sticker encontrado", "Tente outra busca ou envie um sticker para análise.")}
    ${ownPending.length ? `<h2 class="section-title" style="margin-top:28px">Seus envios em análise</h2><div class="sticker-grid">${ownPending.map(stickerCard).join("")}</div>` : ""}
  `;
}

async function renderCollections() {
  const collections = await runTask(() => api("/collection"));
  if (!collections) return;
  content.innerHTML = `
    <div class="page-heading"><div><p class="eyebrow">ORGANIZAÇÃO</p><h1>Minhas coleções</h1><p>Agrupe stickers aprovados por tema ou projeto.</p></div></div>
    <section class="form-card" style="margin-bottom:22px">
      <form id="create-collection-form" class="form-grid">
        <label>Nome<input name="nome" maxlength="60" required placeholder="Ex.: Paleta de cores"></label>
        <label>Descrição<input name="descricao" maxlength="300" placeholder="Uma descrição curta"></label>
        <div class="full"><button class="button button-primary" type="submit">Criar coleção</button></div>
      </form>
    </section>
    ${collections.length ? `<div class="card-grid">${collections.map((collection) => `
      <article class="collection-card"><h3>${escapeHTML(collection.nome)}</h3><p>${escapeHTML(collection.descricao || "Sem descrição.")}</p><div class="card-meta"><span>${Number(collection.sticker_count)} stickers</span></div><div class="card-actions"><button class="button button-secondary button-small" data-open-collection="${collection.id}">Abrir coleção</button><button class="button button-quiet button-small" data-edit-collection="${collection.id}" data-name="${escapeHTML(collection.nome)}" data-description="${escapeHTML(collection.descricao || "")}">Editar</button><button class="button button-danger button-small" data-delete-collection="${collection.id}">Excluir</button></div></article>
    `).join("")}</div>` : emptyState("Nenhuma coleção criada", "Crie uma coleção para manter seus stickers organizados.")}
  `;
}

async function renderCollectionDetail(id) {
  const collection = await runTask(() => api(`/collection/${id}`));
  const stickers = await runTask(() => api("/sticker"));
  if (!collection || !stickers) return;
  state.currentCollection = collection;
  const available = stickers.filter((sticker) => sticker.status === "APROVADO");
  content.innerHTML = `
    <div class="page-heading"><div><button class="button button-quiet button-small" data-back-collections>← Coleções</button><p class="eyebrow" style="margin-top:14px">COLEÇÃO</p><h1>${escapeHTML(collection.nome)}</h1><p>${escapeHTML(collection.descricao)}</p></div></div>
    <section class="form-card" style="margin-bottom:20px"><form id="add-collection-sticker-form" class="form-row"><label style="flex:1">Adicionar sticker aprovado<select name="sticker_id" required><option value="">Selecione</option>${available.map((s) => `<option value="${s.id}">${escapeHTML(s.nome)} · ${escapeHTML(s.categoria)}</option>`).join("")}</select></label><button class="button button-primary" type="submit">Adicionar</button></form></section>
    ${collection.stickers.length ? `<div class="sticker-grid">${collection.stickers.map((sticker) => `${stickerCard(sticker)}<button class="button button-danger button-small" data-remove-collection-sticker="${sticker.id}">Remover</button>`).join("")}</div>` : emptyState("Coleção vazia", "Adicione stickers aprovados usando o seletor acima.")}
  `;
}

async function renderSaved() {
  const murals = await runTask(() => api("/user/me/saved-murals"));
  if (!murals) return;
  content.innerHTML = `
    <div class="page-heading"><div><p class="eyebrow">REFERÊNCIAS GUARDADAS</p><h1>Murais salvos</h1><p>Murais públicos que você guardou para consultar depois.</p></div></div>
    ${murals.length ? `<div class="card-grid">${murals.map((mural) => `<div class="saved-mural-item">${muralCard(mural, { showSocial: false })}<button class="button button-quiet button-small" data-unsave-mural="${mural.id}">Remover dos salvos</button></div>`).join("")}</div>` : emptyState("Nada salvo por enquanto", "Explore a comunidade e salve murais que chamarem sua atenção.")}
  `;
}

async function renderProfile() {
  if (state.profileTarget !== null) {
    const [profileResult, murals] = await Promise.all([
      runTask(() => api(`/user/${state.profileTarget}`)),
      runTask(() => api(`/user/${state.profileTarget}/murals`))
    ]);
    if (!profileResult || !murals) return;
    const profile = profileResult.user;
    content.innerHTML = `
      <div class="page-heading"><div><button class="button button-quiet button-small" data-back-dashboard>← Voltar</button><p class="eyebrow" style="margin-top:14px">PERFIL PÚBLICO</p><h1>@${escapeHTML(profile.username)}</h1><p>${escapeHTML(profile.bio || "Ainda não adicionou uma biografia.")}</p></div></div>
      ${profile.avatar ? `<img class="profile-avatar" src="${escapeHTML(profile.avatar)}" alt="Avatar de ${escapeHTML(profile.username)}">` : ""}
      <h2 class="section-title">Murais públicos</h2>
      ${murals.length ? `<div class="card-grid">${murals.map((mural) => muralCard(mural)).join("")}</div>` : emptyState("Nenhum mural público", "Este perfil ainda não publicou murais.")}
    `;
    return;
  }
  content.innerHTML = `
    <div class="page-heading"><div><p class="eyebrow">SUA CONTA</p><h1>Perfil</h1><p>Atualize as informações do seu perfil.</p></div></div>
    <section class="form-card profile-form"><form id="profile-form" class="stack-form">
      <label>Nome de usuário<input name="username" maxlength="40" required value="${escapeHTML(state.user.username)}"></label>
      <label>Email<input name="email" type="email" maxlength="254" required value="${escapeHTML(state.user.email)}"></label>
      <label>Biografia<textarea name="bio" maxlength="300">${escapeHTML(state.user.bio || "")}</textarea></label>
      <label>Avatar (URL HTTPS)<input name="avatar" type="url" maxlength="500" value="${escapeHTML(state.user.avatar || "")}" placeholder="https://..."></label>
      <button class="button button-primary" type="submit">Salvar perfil</button>
    </form></section>
  `;
}

async function openProfile(userId) {
  state.profileTarget = Number(userId);
  state.view = "profile";
  state.currentMural = null;
  state.placements = [];
  updateNav();
  await renderProfile();
}

async function openMural(id) {
  const mural = await api(`/mural/${id}`);
  const placements = await api(`/mural/${id}/stickers`);
  state.currentMural = mural;
  state.placements = placements;
  state.selectedPlacementId = null;
  state.view = "editor";
  updateNav();
  renderEditor();
}

async function renderEditor() {
  const mural = state.currentMural;
  if (!mural) return setView("dashboard");
  const editable = mural.user_id === state.user.id;
  const stickers = await runTask(() => api("/sticker"));
  if (!stickers) return;
  const approved = stickers.filter((sticker) => sticker.status === "APROVADO");
  const selected = state.placements.find((item) => item.placement_id === state.selectedPlacementId);
  content.innerHTML = `
    <div class="page-heading"><div><button class="button button-quiet button-small" data-back-dashboard>← Voltar</button><p class="eyebrow" style="margin-top:14px">${editable ? "SEU MURAL" : "MURAL DA COMUNIDADE"}</p><h1>${escapeHTML(mural.titulo)}</h1><p>${escapeHTML(mural.descricao || "")}</p></div>
      <div class="form-row">${!editable ? `<button class="button button-secondary" data-social="like" data-mural="${mural.id}" data-active="${Number(mural.viewer_liked) === 1}">${Number(mural.viewer_liked) === 1 ? "Curtido" : "Curtir"}</button><button class="button button-secondary" data-social="save" data-mural="${mural.id}" data-active="${Number(mural.viewer_saved) === 1}">${Number(mural.viewer_saved) === 1 ? "Salvo" : "Salvar"}</button>` : `<button class="button button-danger" data-delete-mural="${mural.id}">Excluir mural</button>`}</div>
    </div>
    <div class="editor-layout">
      <div class="editor-main">
        <div class="editor-toolbar"><span class="status-pill ${Number(mural.is_public) === 1 ? "approved" : "pending"}">${Number(mural.is_public) === 1 ? "Público" : "Privado"}</span><span class="form-hint">${editable ? "Arraste os stickers para reposicionar." : `Criado por @${escapeHTML(mural.owner_username)}`}</span></div>
        <div class="board" id="mural-board" style="background-color:${escapeHTML(mural.background)}">
          ${state.placements.map((placement) => `<img class="placed-sticker ${placement.placement_id === state.selectedPlacementId ? "selected" : ""}" draggable="false" data-placement="${placement.placement_id}" data-x="${placement.x}" data-y="${placement.y}" data-width="${placement.width}" data-height="${placement.height}" src="${escapeHTML(placement.imagem)}" alt="${escapeHTML(placement.nome)}" style="left:${placement.x}%;top:${placement.y}%;width:${placement.width}%;height:${placement.height}%;transform:rotate(${placement.rotation}deg);z-index:${placement.z_index}">`).join("")}
        </div>
        ${editable ? `<section class="form-card" style="margin-top:14px"><h2 class="section-title">Configurações do mural</h2><form id="mural-settings-form" class="form-grid">
          <label>Título<input name="titulo" maxlength="80" required value="${escapeHTML(mural.titulo)}"></label>
          <label>Fundo<input name="background" type="color" value="${escapeHTML(mural.background)}"></label>
          <label class="full">Descrição<textarea name="descricao" maxlength="500">${escapeHTML(mural.descricao || "")}</textarea></label>
          <label class="checkbox-line full"><input type="checkbox" name="is_public" ${Number(mural.is_public) === 1 ? "checked" : ""}> Tornar este mural público</label>
          <div class="full"><button class="button button-primary" type="submit">Salvar configurações</button></div>
        </form></section>` : ""}
      </div>
      <aside class="editor-sidebar">
        ${editable ? `<section class="sidebar-panel"><h3>Adicionar sticker</h3><div class="sidebar-list">${approved.length ? approved.map((sticker) => `<button class="sidebar-sticker" data-add-sticker="${sticker.id}"><img src="${escapeHTML(sticker.imagem)}" alt=""><span>${escapeHTML(sticker.nome)}</span><span>+</span></button>`).join("") : `<p class="form-hint">Não há stickers aprovados disponíveis.</p>`}</div></section>
        <section class="sidebar-panel"><h3>Transformar seleção</h3>${selected ? `<form id="placement-form" class="stack-form"><div class="inspector-grid">
          <label>X (%)<input name="x" type="number" min="0" max="100" step="0.5" value="${selected.x}"></label>
          <label>Y (%)<input name="y" type="number" min="0" max="100" step="0.5" value="${selected.y}"></label>
          <label>Largura (%)<input name="width" type="number" min="2" max="100" step="0.5" value="${selected.width}"></label>
          <label>Altura (%)<input name="height" type="number" min="2" max="100" step="0.5" value="${selected.height}"></label>
          <label>Rotação<input name="rotation" type="number" min="-180" max="180" value="${selected.rotation}"></label>
          <label>Camada<input name="z_index" type="number" min="0" max="1000" value="${selected.z_index}"></label>
        </div><button class="button button-primary" type="submit">Aplicar</button><button class="button button-danger button-small" type="button" data-remove-placement="${selected.placement_id}">Remover do mural</button></form>` : `<p class="form-hint">Selecione um sticker no mural para editar posição, tamanho, rotação e camada.</p>`}</section>` : `<section class="sidebar-panel"><h3>Sobre este mural</h3><p class="form-hint">Este mural é público. Você pode curtir ou salvá-lo na sua conta.</p></section>`}
      </aside>
    </div>
  `;
  if (editable) bindBoardDragging();
}

function bindBoardDragging() {
  const board = $("#mural-board");
  if (!board) return;
  board.addEventListener("pointerdown", (event) => {
    const image = event.target.closest("[data-placement]");
    if (!image) return;
    const placementId = Number(image.dataset.placement);
    state.selectedPlacementId = placementId;
    const rect = board.getBoundingClientRect();
    const startX = event.clientX;
    const startY = event.clientY;
    const initialX = Number(image.dataset.x);
    const initialY = Number(image.dataset.y);
    let moved = false;
    image.setPointerCapture(event.pointerId);

    const onMove = (moveEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
      if (!moved) return;
      const maxX = Math.max(0, 100 - Number(image.dataset.width || 0));
      const maxY = Math.max(0, 100 - Number(image.dataset.height || 0));
      const x = Math.min(maxX, Math.max(0, initialX + (dx / rect.width) * 100));
      const y = Math.min(maxY, Math.max(0, initialY + (dy / rect.height) * 100));
      image.style.left = `${x}%`;
      image.style.top = `${y}%`;
      image.dataset.newX = x.toFixed(2);
      image.dataset.newY = y.toFixed(2);
    };
    const onUp = async () => {
      image.removeEventListener("pointermove", onMove);
      image.removeEventListener("pointerup", onUp);
      image.removeEventListener("pointercancel", onUp);
      if (moved) {
        const x = Number(image.dataset.newX);
        const y = Number(image.dataset.newY);
        const result = await runTask(() => api(`/mural/${state.currentMural.id}/stickers/${placementId}`, {
          method: "PATCH", body: JSON.stringify({ x, y })
        }));
        if (result) {
          const placement = state.placements.find((item) => item.placement_id === placementId);
          if (placement) { placement.x = x; placement.y = y; }
          renderEditor();
        }
      } else {
        renderEditor();
      }
    };
    image.addEventListener("pointermove", onMove);
    image.addEventListener("pointerup", onUp, { once: true });
    image.addEventListener("pointercancel", onUp, { once: true });
  });
}

async function uploadSticker(form) {
  const file = form.elements.imagem.files[0];
  if (!file) throw new Error("Selecione uma imagem.");
  if (file.size > 2 * 1024 * 1024) throw new Error("A imagem deve ter no máximo 2 MB.");
  const allowed = ["image/png", "image/jpeg", "image/webp"];
  if (!allowed.includes(file.type)) throw new Error("Formato não suportado. Use PNG, JPG ou WEBP.");
  const imagemData = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Não foi possível ler a imagem."));
    reader.readAsDataURL(file);
  });
  return api("/sticker", {
    method: "POST",
    body: JSON.stringify({ nome: form.elements.nome.value, categoria: form.elements.categoria.value, imagemData })
  });
}

content.addEventListener("submit", async (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  event.preventDefault();

  if (form.id === "create-mural-form") {
    const payload = Object.fromEntries(new FormData(form).entries());
    payload.is_public = form.elements.is_public.checked;
    const created = await runTask(() => api("/mural", { method: "POST", body: JSON.stringify(payload) }), "Mural criado.");
    if (created?.mural) await openMural(created.mural.id);
  }

  if (form.id === "mural-settings-form") {
    const payload = Object.fromEntries(new FormData(form).entries());
    payload.is_public = form.elements.is_public.checked;
    const updated = await runTask(() => api(`/mural/${state.currentMural.id}`, { method: "PATCH", body: JSON.stringify(payload) }), "Configurações salvas.");
    if (updated) { state.currentMural = updated; renderEditor(); }
  }

  if (form.id === "placement-form") {
    const payload = Object.fromEntries(new FormData(form).entries());
    for (const key of Object.keys(payload)) payload[key] = Number(payload[key]);
    const updated = await runTask(() => api(`/mural/${state.currentMural.id}/stickers/${state.selectedPlacementId}`, { method: "PATCH", body: JSON.stringify(payload) }), "Transformação aplicada.");
    if (updated) {
      state.placements = await api(`/mural/${state.currentMural.id}/stickers`);
      renderEditor();
    }
  }

  if (form.id === "upload-sticker-form") {
    const result = await runTask(() => uploadSticker(form), "Sticker enviado. Ele está pendente de moderação.");
    if (result) { form.reset(); await renderLibrary(); }
  }

  if (form.id === "library-search-form") {
    const search = new FormData(form);
    state.librarySearch = String(search.get("q") || "").trim();
    state.libraryCategory = String(search.get("categoria") || "").trim();
    renderLibrary();
  }

  if (form.id === "explore-search-form") {
    state.exploreSearch = String(new FormData(form).get("q") || "").trim();
    renderExplore();
  }

  if (form.id === "create-collection-form") {
    const payload = Object.fromEntries(new FormData(form).entries());
    const result = await runTask(() => api("/collection", { method: "POST", body: JSON.stringify(payload) }), "Coleção criada.");
    if (result) renderCollections();
  }

  if (form.id === "add-collection-sticker-form") {
    const sticker_id = Number(new FormData(form).get("sticker_id"));
    const result = await runTask(() => api(`/collection/${state.currentCollection.id}/stickers`, { method: "POST", body: JSON.stringify({ sticker_id }) }), "Sticker adicionado à coleção.");
    if (result) renderCollectionDetail(state.currentCollection.id);
  }

  if (form.id === "profile-form") {
    const payload = Object.fromEntries(new FormData(form).entries());
    const result = await runTask(() => api(`/user/${state.user.id}`, { method: "PATCH", body: JSON.stringify(payload) }), "Perfil atualizado.");
    if (result?.user) {
      state.user = result.user;
      $("#user-label").textContent = `@${state.user.username}`;
      renderProfile();
    }
  }
});

content.addEventListener("click", async (event) => {
  const button = event.target.closest("button");
  if (!button) return;

  if (button.dataset.openMural) await runTask(() => openMural(Number(button.dataset.openMural)));
  if (button.hasAttribute("data-back-dashboard")) setView("dashboard");
  if (button.hasAttribute("data-back-collections")) renderCollections();

  if (button.dataset.addSticker) {
    const id = Number(button.dataset.addSticker);
    const offset = (state.placements.length * 4) % 50;
    const placement = await runTask(() => api(`/mural/${state.currentMural.id}/stickers`, {
      method: "POST", body: JSON.stringify({ sticker_id: id, x: 10 + offset, y: 10 + offset, width: 18, height: 18, rotation: 0, z_index: state.placements.length + 1 })
    }), "Sticker adicionado ao mural.");
    if (placement) {
      state.placements = await api(`/mural/${state.currentMural.id}/stickers`);
      renderEditor();
    }
  }

  if (button.dataset.removePlacement) {
    const id = Number(button.dataset.removePlacement);
    const result = await runTask(() => api(`/mural/${state.currentMural.id}/stickers/${id}`, { method: "DELETE" }), "Sticker removido do mural.");
    if (result) {
      state.placements = await api(`/mural/${state.currentMural.id}/stickers`);
      state.selectedPlacementId = null;
      renderEditor();
    }
  }

  if (button.dataset.deleteMural) {
    if (!window.confirm("Excluir este mural e as posições dos stickers?")) return;
    const result = await runTask(() => api(`/mural/${button.dataset.deleteMural}`, { method: "DELETE" }), "Mural excluído.");
    if (result) setView("dashboard");
  }

  if (button.dataset.social) {
    const type = button.dataset.social;
    const id = button.dataset.mural;
    const wasActive = button.dataset.active === "true";
    const action = wasActive ? "DELETE" : "POST";
    const result = await runTask(() => api(`/mural/${id}/${type}`, { method: action }), type === "like" ? (wasActive ? "Curtida removida." : "Mural curtido.") : (wasActive ? "Mural removido dos salvos." : "Mural salvo."));
    if (result) {
      button.dataset.active = String(!wasActive);
      button.textContent = type === "like" ? (!wasActive ? "Curtido" : "Curtir") : (!wasActive ? "Salvo" : "Salvar");
    }
  }

  if (button.dataset.openProfile) await runTask(() => openProfile(button.dataset.openProfile));

  if (button.dataset.unsaveMural) {
    const result = await runTask(() => api(`/mural/${button.dataset.unsaveMural}/save`, { method: "DELETE" }), "Mural removido dos salvos.");
    if (result) renderSaved();
  }

  if (button.dataset.openCollection) renderCollectionDetail(Number(button.dataset.openCollection));
  if (button.dataset.editCollection) {
    const nome = window.prompt("Nome da coleção:", button.dataset.name || "");
    if (nome === null) return;
    const descricao = window.prompt("Descrição da coleção:", button.dataset.description || "");
    if (descricao === null) return;
    const result = await runTask(() => api(`/collection/${button.dataset.editCollection}`, {
      method: "PATCH", body: JSON.stringify({ nome, descricao })
    }), "Coleção atualizada.");
    if (result) renderCollections();
  }
  if (button.dataset.deleteCollection) {
    if (!window.confirm("Excluir esta coleção? Os stickers da biblioteca não serão apagados.")) return;
    const result = await runTask(() => api(`/collection/${button.dataset.deleteCollection}`, { method: "DELETE" }), "Coleção excluída.");
    if (result) renderCollections();
  }
  if (button.dataset.removeCollectionSticker) {
    const result = await runTask(() => api(`/collection/${state.currentCollection.id}/stickers/${button.dataset.removeCollectionSticker}`, { method: "DELETE" }), "Sticker removido da coleção.");
    if (result) renderCollectionDetail(state.currentCollection.id);
  }
  if (button.dataset.editSticker) {
    const nome = window.prompt("Nome do sticker:", button.dataset.name || "");
    if (nome === null) return;
    const categoria = window.prompt("Categoria do sticker:", button.dataset.category || "");
    if (categoria === null) return;
    const result = await runTask(() => api(`/sticker/${button.dataset.editSticker}`, {
      method: "PATCH", body: JSON.stringify({ nome, categoria })
    }), "Sticker atualizado.");
    if (result) renderLibrary();
  }
  if (button.dataset.deleteSticker) {
    if (!window.confirm("Excluir este sticker da biblioteca? Ele não será apagado fisicamente do histórico.")) return;
    const result = await runTask(() => api(`/sticker/${button.dataset.deleteSticker}`, { method: "DELETE" }), "Sticker removido da biblioteca.");
    if (result) renderLibrary();
  }
  if (button.dataset.checkModeration) {
    const result = await runTask(() => api(`/sticker/${button.dataset.checkModeration}/moderation`));
    if (result) message(`Moderação: ${result.status}. ${result.reason || "Sem justificativa registrada."}`);
  }
});

document.querySelectorAll("[data-view]").forEach((button) => {
  button.addEventListener("click", () => setView(button.dataset.view));
});

document.querySelectorAll("[data-auth-tab]").forEach((button) => {
  button.addEventListener("click", () => {
    const isLogin = button.dataset.authTab === "login";
    document.querySelectorAll("[data-auth-tab]").forEach((item) => item.classList.toggle("active", item === button));
    $("#login-form").hidden = !isLogin;
    $("#register-form").hidden = isLogin;
  });
});

$("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const payload = Object.fromEntries(new FormData(event.currentTarget).entries());
  const result = await runTask(() => api("/auth/login", { method: "POST", body: JSON.stringify(payload) }));
  if (result?.user) { state.user = result.user; message("Login realizado."); showApp(); }
});

$("#register-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const payload = Object.fromEntries(new FormData(event.currentTarget).entries());
  const result = await runTask(() => api("/auth/register", { method: "POST", body: JSON.stringify(payload) }));
  if (result?.user) { state.user = result.user; message("Conta criada."); showApp(); }
});

$("#logout-button").addEventListener("click", async () => {
  const result = await runTask(() => api("/auth/logout", { method: "POST" }));
  if (result) { state.user = null; state.currentMural = null; showAuth(); message("Você saiu da conta."); }
});

refreshUser();
