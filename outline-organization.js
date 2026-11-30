function findOutlineBacklinks(pages, target) {
  const results = [];
  function visit(page, rows, parent = []) {
    for (const [index, row] of rows.entries()) {
      if (row.table) continue;
      const path = parent.concat(index);
      if (row.text.trim() === target.title) results.push({ page, path, label: row.text });
      visit(page, row.children, path);
    }
  }
  for (const page of pages) visit(page, page.rows);
  return results;
}

function outlinePositionLabel(row, index) {
  return (row.table?.title || row.text || (row.table ? "表格" : "空白条目")).trim().replace(/\s+/gu, " ").slice(0, 52) || `第 ${index + 1} 项`;
}

function installOutlineMoves(outline, locate, currentPage, pages, move) {
  const dialog = document.querySelector("#outline-move");
  const form = dialog.querySelector("form");
  const destination = dialog.querySelector("#outline-move-category");
  const position = dialog.querySelector("#outline-move-position");
  const status = dialog.querySelector("[role=status]");
  const submit = form.querySelector('[type="submit"]');
  let source;
  let drag;
  let drop;

  function clearDrop() {
    drop?.item.removeAttribute("data-drop-position");
    drop = undefined;
  }

  function destinationPage() {
    return pages().find(page => String(page.id) === destination.value);
  }

  function renderPositions() {
    const page = destinationPage();
    const siblings = page?.id === currentPage()?.id ? source.siblings.filter(row => row !== source.row) : (page?.rows ?? []);
    position.replaceChildren(...siblings.map((row, index) => new Option(`移到「${outlinePositionLabel(row, index)}」前`, index)),
      new Option("移到末尾", siblings.length));
    position.value = String(siblings.length);
  }

  destination.addEventListener("change", renderPositions);
  dialog.querySelector(".move-cancel").addEventListener("click", () => { if (!submit.disabled) dialog.close(); });
  dialog.addEventListener("cancel", event => { if (submit.disabled) event.preventDefault(); });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const page = destinationPage();
    if (!page || submit.disabled) return;
    submit.disabled = true;
    try {
      const result = await move(source, page, Number(position.value));
      if (result) {
        dialog.close();
        result.focus({ preventScroll: true });
        result.scrollIntoView({ block: "nearest" });
      } else status.textContent = "未能保存移动，请重试。";
    } finally { submit.disabled = false; }
  });

  function open(item) {
    source = locate(item);
    const active = currentPage();
    if (!source || !active) return;
    destination.replaceChildren(...pages().map(page => new Option(page.id === active.id ? `${page.title}（当前类目）` : page.title, String(page.id))));
    destination.value = String(active.id);
    renderPositions();
    status.textContent = "";
    dialog.showModal();
  }

  outline.addEventListener("click", event => {
    const trigger = event.target.closest(".move-outline-block");
    if (trigger) open(trigger.closest("li"));
  });
  outline.addEventListener("dragstart", event => {
    const trigger = event.target.closest(".move-outline-block");
    if (!trigger) return;
    drag = locate(trigger.closest("li"));
    if (!drag) return;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", "移动提纲条目");
  });
  outline.addEventListener("dragover", event => {
    if (!drag) return;
    const target = locate(event.target.closest("li"));
    if (!target || target.siblings !== drag.siblings || target.row === drag.row) { clearDrop(); return; }
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const line = target.item.firstElementChild.getBoundingClientRect();
    const after = event.clientY > line.top + line.height / 2;
    clearDrop();
    drop = { item: target.item, row: target.row, after };
    drop.item.dataset.dropPosition = after ? "after" : "before";
  });
  outline.addEventListener("drop", event => {
    if (!drag || !drop) return;
    event.preventDefault();
    const siblings = drag.siblings.filter(row => row !== drag.row);
    const index = siblings.indexOf(drop.row) + Number(drop.after);
    const page = currentPage();
    if (page) void move(drag, page, index);
    clearDrop();
    drag = undefined;
  });
  outline.addEventListener("dragend", () => { clearDrop(); drag = undefined; });
  outline.addEventListener("dragleave", event => {
    if (!(event.relatedTarget instanceof Node) || !outline.contains(event.relatedTarget)) clearDrop();
  });
}

function createOutlineBackup(notebook) {
  return { format: "thoughts-goals-notebook", version: 1, activeId: notebook.activeId,
    pages: notebook.pages, removedPages: notebook.removedPages, tableTemplates: notebook.tableTemplates };
}

function readOutlineBackup(text) {
  const backup = JSON.parse(text);
  if (backup?.format !== "thoughts-goals-notebook" || backup.version !== 1 ||
    ![backup.pages, backup.removedPages, backup.tableTemplates].every(Array.isArray)) throw new Error("请选择「思路与目标」整本备份文件。");
  const ids = new Set();
  for (const page of backup.pages) {
    if (!(Number.isSafeInteger(page?.id) || (typeof page?.id === "string" && /^[\w-]{1,64}$/u.test(page.id))) ||
      ids.has(String(page.id)) || page.deleted || typeof page.title !== "string" || isOutlineTableTemplate(page)) {
      throw new Error("备份中的类目格式有误。");
    }
    ids.add(String(page.id));
  }
  if (backup.removedPages.some(page => page?.deleted !== true) ||
    backup.tableTemplates.some(page => !page || typeof page.title !== "string" || !isOutlineTableTemplate(page) || page.deleted)) {
    throw new Error("备份中的类目或模板格式有误。");
  }
  const pages = backup.pages.map(({ title, rows }) => ({ title, rows })).concat(backup.tableTemplates, backup.removedPages);
  parseCloudNotebook(JSON.stringify({ version: 6, pages }));
  const activeId = backup.pages.some(page => page.id === backup.activeId) ? backup.activeId : backup.pages[0]?.id ?? null;
  return { activeId, pages: backup.pages, removedPages: backup.removedPages, tableTemplates: backup.tableTemplates };
}
