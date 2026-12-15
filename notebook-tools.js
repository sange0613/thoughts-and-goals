function createVersionHistory() {
  const key = "outline-history-v1";
  let versions = [];
  let previous;
  let lastEditor;
  let lastTime = 0;
  let undoCount = 0;
  let persistence = Promise.resolve();

  function persist() {
    persistence = persistence.then(() => accessNotebookDatabase(JSON.stringify(versions), key))
      .catch(() => { importStatus.textContent = "历史版本暂时仅在本次打开期间可用。"; });
  }

  async function load() {
    try {
      versions = JSON.parse(await accessNotebookDatabase(undefined, key) || "[]");
    } catch { versions = []; }
    previous = JSON.stringify(notebook);
  }

  const undoButton = document.querySelector("#undo-change");
  function setUndoCount(count) {
    undoCount = count;
    undoButton.disabled = !count;
  }
  function record(serialized, local) {
    const before = previous;
    previous = serialized;
    if (!local) setUndoCount(0);
    if (!before || before === serialized) return;
    const old = JSON.parse(before);
    const next = JSON.parse(serialized);
    const editor = document.activeElement;
    const typing = editor?.matches("textarea, .table-cell, .table-title, .mind-map-editor");
    const now = Date.now();
    if (!local || JSON.stringify({...old, activeId: next.activeId}) === serialized) {
      lastEditor = null;
      return;
    }
    if (!typing || editor !== lastEditor || now - lastTime > 1200) {
      const title = old.pages.find(page => page.id === old.activeId)?.title || "笔记本";
      versions.unshift({ time: now, title, before });
      versions.length = Math.min(versions.length, 20);
      setUndoCount(Math.min(versions.length, undoCount + 1));
      persist();
    }
    lastTime = now;
    lastEditor = typing ? editor : null;
  }

  async function restore(version, undo) {
    if (!version || !versions.includes(version)) return;
    const snapshot = JSON.parse(version.before);
    const restored = readOutlineBackup(JSON.stringify(createOutlineBackup(snapshot)));
    const known = new Set([...restored.pages, ...restored.removedPages, ...restored.tableTemplates].map(p => p.title));
    for (const page of readSyncPages()) {
      if (!known.has(page.title)) restored.removedPages.push(categoryRemoval(page.title));
    }
    const remaining = undoCount - 1;
    if (!await save(restored, false)) return;
    if (undo) versions.shift();
    else versions.unshift({ time: Date.now(), title: "恢复前", before: JSON.stringify(notebook) });
    versions = versions.slice(0, 20);
    setUndoCount(undo ? Math.max(0, remaining) : 1);
    persist();
    notebook.tableTemplates = restored.tableTemplates;
    displayNotebookPages(restored.pages, restored.removedPages, restored.activeId);
    notebookSync?.changed();
    document.querySelector("#outline-undo").hidden = true;
  }

  undoButton.onclick = () => {
    categorySettings.open = false;
    if (undoCount) void commitNotebook(() => restore(versions[0], true));
  };
  const dialog = document.querySelector("#versions");
  document.querySelector("#show-versions").onclick = () => {
    const list = dialog.querySelector("section");
    list.textContent = versions.length ? "" : "编辑后会在这里保存历史版本。";
    for (const version of versions) {
      const button = document.createElement("button");
      button.className = "search-result";
      button.textContent = new Date(version.time).toLocaleString() + " · " + version.title;
      button.onclick = () => {
        if (!confirm("恢复整本笔记到这个时间点并同步？当前内容会保留在历史版本里。")) return;
        dialog.close();
        void commitNotebook(() => restore(version, false));
      };
      list.append(button);
    }
    dialog.showModal();
  };
  document.addEventListener("keydown", event => {
    if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "z" || event.shiftKey ||
        event.isComposing || event.target.closest("input,textarea,dialog,[contenteditable]") ||
        document.querySelector("dialog[open]") || !undoCount) return;
    event.preventDefault();
    if (!event.repeat && !workspace.inert) void commitNotebook(() => restore(versions[0], true));
  });
  return { load, record };
}

function installMapControls(viewport) {
  let source;
  let target;
  function clearTarget() {
    target?.removeAttribute("data-drop");
    target = null;
  }
  viewport.addEventListener("dragstart", event => {
    source = event.target.closest(".mind-map-label")?.closest(".mind-map-node");
    if (!source || !source.dataset.path) return;
    event.dataTransfer.setData("text/plain", source.textContent);
    event.dataTransfer.effectAllowed = "move";
  });
  viewport.addEventListener("dragover", event => {
    clearTarget();
    if (!source?.isConnected || !source.dataset.path) return;
    const node = event.target.closest(".mind-map-node");
    if (!node || source.parentElement.contains(node) || node.querySelector("small")) return;
    event.preventDefault();
    target = node;
    target.setAttribute("data-drop", "");
  });
  viewport.addEventListener("dragend", () => { source = null; clearTarget(); });
  viewport.addEventListener("drop", event => {
    if (!source || !target || !target.contains(event.target)) return;
    event.preventDefault();
    const from = JSON.parse(source.dataset.path);
    const to = JSON.parse(target.dataset.path || "[]");
    clearTarget();
    source = null;
    const page = currentPage();
    void commitNotebook(async () => {
      if (page !== currentPage()) return;
      const origin = mapOutlineLocation(page, from.slice(0, -1));
      const destination = mapOutlineLocation(page, to);
      if (!origin || !destination) return;
      const index = from.at(-1);
      const row = origin.rows[index];
      function depth(item) { return 1 + Math.max(0, ...item.children.map(depth)); }
      if (!row || destination.parents.some(parent => parent.row === row)) return;
      if (to.length + depth(row) > outlineMaxDepth) return alert("移动后会超过最大层级。");
      origin.rows.splice(index, 1);
      destination.rows.push(row);
      if (!await save()) {
        destination.rows.pop();
        origin.rows.splice(index, 0, row);
        return;
      }
      renderCategoryView(page, undefined, row);
    });
  });
  viewport.addEventListener("keydown", event => {
    const label = event.target.closest(".mind-map-label");
    if (!label || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    const branch = label.closest(".mind-map-branch");
    const list = branch.querySelector(":scope > ul");
    const path = label.parentElement.dataset.path;
    if (event.key === "Enter" && path) {
      event.preventDefault();
      event.stopPropagation();
      const indices = JSON.parse(path);
      if (!event.repeat) void addMindMapChild(currentPage().id, indices.slice(0,-1), indices.at(-1) + 1);
      return;
    }
    if (event.key === " ") {
      event.preventDefault();
      if (list && !event.repeat) {
        list.hidden = !list.hidden;
        label.setAttribute("aria-expanded", String(!list.hidden));
        if (mapFitted) fitOutlineMindMap(viewport, true);
      }
      return;
    }
    const directions = {
      ArrowUp: branch.previousElementSibling,
      ArrowDown: branch.nextElementSibling,
      ArrowLeft: branch.parentElement.closest(".mind-map-branch"),
      ArrowRight: list?.firstElementChild
    };
    if (!Object.hasOwn(directions, event.key)) return;
    event.preventDefault();
    if (event.key === "ArrowRight" && list?.hidden) {
      list.hidden = false;
      label.setAttribute("aria-expanded", "true");
    }
    const next = directions[event.key]?.querySelector(":scope > .mind-map-node .mind-map-label");
    if (next) {
      next.focus({preventScroll:true});
      mapNavigation.reveal(next);
    }
  }, true);
}

function createCategoryLayout() {
  const key = "category-layout-v1";
  let layout = [];
  try { layout = JSON.parse(localStorage.getItem(key) || "[]"); } catch { layout = []; }
  let dragged;
  function persist() {
    try { localStorage.setItem(key, JSON.stringify(layout)); }
    catch { importStatus.textContent = "类目布局仅在本次打开期间有效。"; }
  }
  function render() {
    const pages = new Map(notebook.pages.map(page => [page.id, page]));
    const present = new Set(layout.map(entry => entry.id));
    for (const page of pages.values()) {
      if (!present.has(page.id)) layout.push({id:page.id, folder:""});
    }
    pageList.replaceChildren();
    const groups = new Map();
    for (const entry of layout) {
      if (!pages.has(entry.id)) continue;
      if (!groups.has(entry.folder)) groups.set(entry.folder, []);
      groups.get(entry.folder).push(entry);
    }
    for (const [folder, entries] of groups) {
      if (folder) {
        const heading = document.createElement("li");
        const toggle = document.createElement("button");
        toggle.className = "utility-button folder-label";
        toggle.textContent = folder;
        toggle.setAttribute("aria-expanded", String(!entries[0].collapsed));
        toggle.onclick = () => {
          const collapsed = !entries[0].collapsed;
          for (const entry of layout) if (entry.folder === folder) entry.collapsed = collapsed;
          persist();
          render();
        };
        heading.append(toggle);
        heading.dataset.group = folder;
        pageList.append(heading);
      }
      for (const entry of entries) {
        const button = addPageLink(pages.get(entry.id));
        if (entry.id === notebook.activeId) button.setAttribute("aria-current","page");
        const item = button.parentElement;
        item.dataset.folder = folder;
        item.toggleAttribute("data-folded", !!entries[0].collapsed);
        button.draggable = true;
        button.ondragstart = event => {
          dragged = entry;
          event.dataTransfer.setData("text/plain", button.textContent);
          event.dataTransfer.effectAllowed = "move";
        };
        button.ondragend = () => { dragged = null; clearDrop(); };
        button.ondragover = event => {
          if (!dragged || dragged === entry) return;
          event.preventDefault();
          clearDrop();
          const bounds = button.getBoundingClientRect();
          item.dataset.dropPosition = event.clientY < bounds.top + bounds.height / 2 ? "before" : "after";
        };
        button.ondrop = event => {
          if (!dragged || dragged === entry) return;
          event.preventDefault();
          layout.splice(layout.indexOf(dragged), 1);
          dragged.folder = folder;
          dragged.collapsed = false;
          layout.splice(layout.indexOf(entry) + Number(item.dataset.dropPosition === "after"), 0, dragged);
          dragged = null;
          persist();
          render();
        };
      }
    }
    filterCategories();
  }
  function clearDrop() {
    pageList.querySelector("[data-drop-position]")?.removeAttribute("data-drop-position");
  }
  const dialog = document.querySelector("#folder-dialog");
  const field = dialog.querySelector("input");
  const choices = dialog.querySelector("datalist");
  document.querySelector("#choose-folder").onclick = () => {
    const entry = layout.find(item => item.id === notebook.activeId);
    if (!entry) return;
    field.value = entry.folder;
    choices.replaceChildren();
    for (const name of new Set(layout.map(item => item.folder).filter(Boolean))) {
      choices.append(new Option(name, name));
    }
    dialog.showModal();
    field.select();
  };
  dialog.querySelector("form").onsubmit = event => {
    event.preventDefault();
    const entry = layout.find(item => item.id === notebook.activeId);
    if (entry) {
      clearCategoryFilter();
      entry.folder = field.value.trim();
      for (const item of layout) if (item.folder === entry.folder) item.collapsed = false;
      persist();
      render();
    }
    dialog.close();
    categorySettings.open = false;
  };
  return render;
}
