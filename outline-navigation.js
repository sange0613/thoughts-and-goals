function outlineSearchResults(pages, query, limit = 60) {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/u).filter(Boolean);
  const results = [];
  const matches = text => terms.every(term => text.toLocaleLowerCase().includes(term));
  function add(result) { if (results.length < limit) results.push(result); }

  function visit(page, rows, parent = []) {
    for (const [index, row] of rows.entries()) {
      if (results.length === limit) return;
      const path = parent.concat(index);
      if (row.table) {
        const { title, cells } = row.table;
        if (title && matches(title)) add({ page, path, label: title, context: "表格" });
        for (const [y, line] of cells.entries()) {
          for (const [x, cell] of line.entries()) {
            if (results.length === limit) return;
            if (cell && matches(cell)) add({ page, path, label: cell, context: `${title || "表格"} · 第 ${y + 1} 行第 ${x + 1} 列`, cell: [y, x] });
          }
        }
      } else if (row.text && matches(row.text)) add({ page, path, label: row.text });
      visit(page, row.children, path);
    }
  }

  for (const page of pages) {
    if (results.length === limit) break;
    if (matches(page.title)) add({ page, path: [], label: page.title });
    if (terms.length) visit(page, page.rows);
  }
  return results;
}

function installOutlineSearch(pages, reveal) {
  const dialog = document.querySelector("#outline-search");
  const input = dialog.querySelector("input");
  const list = dialog.querySelector(".search-results");
  const trigger = document.querySelector("#open-outline-search");
  let results = [];
  let active = 0;

  function highlight(index, scroll = false) {
    active = index;
    for (const [position, item] of Array.from(list.querySelectorAll("button")).entries()) {
      item.toggleAttribute("data-highlight", position === active);
      item.setAttribute("aria-selected", String(position === active));
      if (scroll && position === active) item.scrollIntoView({ block: "nearest" });
    }
    if (results.length) input.setAttribute("aria-activedescendant", `outline-search-result-${active}`);
    else input.removeAttribute("aria-activedescendant");
  }

  function openResult(result) {
    if (!result) return;
    dialog.close();
    reveal(result);
  }

  function refresh() {
    results = outlineSearchResults(pages(), input.value);
    list.replaceChildren();
    for (const [index, result] of results.entries()) {
      const button = document.createElement("button");
      button.id = `outline-search-result-${index}`;
      button.type = "button";
      button.className = "search-result";
      button.setAttribute("role", "option");
      const label = document.createElement("span");
      label.textContent = result.label;
      button.append(label);
      if (result.path.length) {
        const context = document.createElement("small");
        context.textContent = [result.page.title, result.context].filter(Boolean).join(" · ");
        button.append(context);
      }
      button.addEventListener("click", () => openResult(result));
      list.append(button);
    }
    if (!results.length) list.textContent = "没有匹配的内容";
    highlight(0);
  }

  function open() {
    if (dialog.open || document.querySelector("dialog[open]") || trigger.disabled) return;
    refresh();
    dialog.showModal();
    input.focus();
    input.select();
  }

  trigger.addEventListener("click", open);
  input.addEventListener("input", refresh);
  dialog.querySelector(".search-close").addEventListener("click", () => dialog.close());
  input.addEventListener("keydown", event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter") {
      event.preventDefault();
      openResult(results[active]);
    } else if (results.length && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      const next = active + (event.key === "ArrowDown" ? 1 : -1);
      highlight((next + results.length) % results.length, true);
    }
  });
  document.addEventListener("keydown", event => {
    if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k") {
      event.preventDefault();
      open();
    }
  });
}

function createOutlineUndo() {
  const toast = document.querySelector("#outline-undo");
  const label = toast.querySelector("span");
  const button = toast.querySelector("button");
  let timeout;
  let pending;
  let revision = 0;

  function hide() {
    toast.hidden = true;
    pending = undefined;
  }

  button.addEventListener("click", async () => {
    const restore = pending;
    if (!restore) return;
    const current = revision;
    clearTimeout(timeout);
    pending = undefined;
    toast.hidden = true;
    let restored = false;
    try { restored = await restore(); } catch { /* Keep the failure visible below. */ }
    if (current !== revision) return;
    label.textContent = restored ? "已撤销删除" : "未能恢复，请检查该类目是否仍存在";
    button.hidden = true;
    toast.hidden = false;
    timeout = setTimeout(hide, 3500);
  });

  return (message, restore) => {
    revision++;
    clearTimeout(timeout);
    label.textContent = message;
    button.hidden = false;
    toast.hidden = false;
    pending = restore;
    timeout = setTimeout(hide, 12_000);
  };
}
