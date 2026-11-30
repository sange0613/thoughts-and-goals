function hasMindMapContent(row, editingRow) {
  return Boolean(row === editingRow || row.table || row.text.trim() || row.children.some(child => hasMindMapContent(child, editingRow)));
}

function editableMindMapNode({ text, placeholder, label, multiline, limit, unfold, update, commit, addChild, remove }) {
  const node = document.createElement("div");
  node.className = "mind-map-node";
  const display = document.createElement("button");
  display.type = "button";
  display.className = "mind-map-label";
  display.setAttribute("aria-pressed", "false");
  const content = document.createElement("span");
  display.append(content);
  node.append(display);
  let value = text;
  let finishEditing;
  let adding = false;
  let removing = false;

  function select(focus = false) {
    const previous = node.closest(".mind-map-stage")?.querySelector('.mind-map-label[aria-pressed="true"]');
    if (previous && previous !== display) {
      previous.setAttribute("aria-pressed", "false");
      previous.closest(".mind-map-node").removeAttribute("data-selected");
    }
    display.setAttribute("aria-pressed", "true");
    node.setAttribute("data-selected", "");
    if (focus) display.focus({ preventScroll: true });
  }

  function showText() {
    const shown = value || placeholder;
    content.textContent = display.title = shown;
    display.setAttribute("aria-label", shown);
  }

  async function add() {
    if (adding) return;
    adding = true;
    try { if (!finishEditing || await finishEditing()) await addChild(); }
    finally { adding = false; }
  }

  function handleTab(event) {
    if (!addChild || event.key !== "Tab" || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey ||
      event.isComposing || event.keyCode === 229) return false;
    event.preventDefault();
    void add();
    return true;
  }

  function startEditing() {
    if (finishEditing) return;
    select();
    unfold();
    node.querySelector(".mind-map-edit-error")?.remove();
    const editor = document.createElement(multiline ? "textarea" : "input");
    editor.className = "mind-map-editor";
    editor.value = value;
    editor.setAttribute("aria-label", label);
    if (limit) editor.maxLength = limit;
    if (multiline) editor.rows = 1;
    display.hidden = true;
    node.setAttribute("data-editing", "");
    node.prepend(editor);

    function resize() {
      if (!multiline) return;
      editor.style.height = "0px";
      editor.style.height = `${editor.scrollHeight}px`;
    }

    let finishing;
    async function closeEditor({ cancel = false, focus = false } = {}) {
      const next = editor.value;
      editor.remove();
      node.removeAttribute("data-editing");
      display.hidden = false;
      if (focus) display.focus({ preventScroll: true });
      let result;
      try { result = cancel ? { text: value } : await commit(next); }
      catch { result = { error: "未能保存，请重试。" }; }
      if (result.error) {
        if (node.isConnected) {
          const message = document.createElement("small");
          message.className = "mind-map-edit-error";
          message.setAttribute("role", "status");
          node.append(message);
          message.textContent = result.error;
        }
      } else value = result.text;
      showText();
      finishEditing = undefined;
      return !result.error;
    }
    function finish(options) {
      if (!finishing) finishing = Promise.resolve().then(() => closeEditor(options));
      return finishing;
    }
    finishEditing = finish;

    editor.addEventListener("input", () => {
      if (update) {
        value = editor.value;
        update(value);
      }
      resize();
    });
    editor.addEventListener("blur", () => { void finish(); });
    editor.addEventListener("keydown", event => {
      if (event.isComposing || event.keyCode === 229) return;
      if (handleTab(event)) return;
      if (event.key === "Escape" || (event.key === "Enter" && (!multiline || event.metaKey || event.ctrlKey))) {
        event.preventDefault();
        event.stopPropagation();
        void finish({ cancel: event.key === "Escape" && !update, focus: true });
      }
    });
    resize();
    node.scrollIntoView({ block: "nearest", inline: "nearest" });
    editor.focus({ preventScroll: true });
    editor.setSelectionRange(editor.value.length, editor.value.length);
  }
  display.addEventListener("focus", () => select());
  display.addEventListener("click", () => select(true));
  display.addEventListener("dblclick", event => {
    event.preventDefault();
    startEditing();
  });
  display.addEventListener("keydown", async event => {
    if (event.isComposing || event.keyCode === 229 || handleTab(event)) return;
    if (event.key === "Enter" || event.key === "F2") {
      event.preventDefault();
      startEditing();
    } else if (remove && ["Delete", "Backspace"].includes(event.key) && !event.altKey && !event.ctrlKey && !event.metaKey &&
      display.getAttribute("aria-pressed") === "true") {
      event.preventDefault();
      if (event.repeat || removing) return;
      removing = true;
      try { await remove(); } finally { removing = false; }
    }
  });
  showText();
  return { node, display, startEditing, select };
}

function renderOutlineMindMap(viewport, page, actions, centerRoot) {
  const { scrollLeft, scrollTop } = viewport;
  const stage = document.createElement("div");
  stage.className = "mind-map-stage";
  const geometry = document.createElement("div");
  geometry.className = "mind-map-geometry";
  const tree = document.createElement("div");
  tree.className = "mind-map-branch";
  const { node: root, select: selectRoot } = editableMindMapNode({ text: page.title, label: "编辑类目名称", limit: 60,
    unfold: actions.unfold, commit: actions.rename, addChild: () => actions.add([]) });
  root.classList.add("mind-map-root");
  tree.append(root);

  let editorToOpen;
  let selectionToFocus;
  function addBranches(branch, rows, parent) {
    const list = document.createElement("ul");
    list.className = "mind-map-children";
    for (const [index, row] of rows.entries()) {
      if (!hasMindMapContent(row, actions.editingRow)) continue;
      const path = parent.concat(index);
      const item = document.createElement("li");
      item.className = "mind-map-branch";
      const { node, display, startEditing, select } = editableMindMapNode({ text: row.table ? row.table.title : row.text,
        placeholder: row.table ? "表格" : "未命名条目", label: row.table ? "编辑表格标题" : "编辑节点文字",
        multiline: !row.table, limit: row.table ? 60 : undefined, unfold: actions.unfold,
        update: value => actions.update(row, value), commit: value => actions.commit(row, value),
        addChild: !row.table && path.length < outlineMaxDepth ? () => actions.add(path) : undefined,
        remove: () => actions.remove(path, row) });
      if (row === actions.editingRow) editorToOpen = startEditing;
      if (row === actions.selectedRow) selectionToFocus = select;
      node.dataset.depth = String(path.length);
      node.toggleAttribute("data-done", row.done);
      if (row.table) {
        const shape = document.createElement("small");
        shape.textContent = `表格 · ${row.table.cells.length} 行 ${row.table.widths.length} 列`;
        display.append(shape);
      }
      item.append(node);
      addBranches(item, row.children, path);
      list.append(item);
    }
    if (list.childElementCount) branch.append(list);
  }

  addBranches(tree, page.rows, []);
  stage.append(tree);
  geometry.append(stage);
  viewport.replaceChildren(geometry);
  if (!tree.querySelector("ul")) {
    const empty = document.createElement("p");
    empty.className = "mind-map-empty";
    empty.textContent = "选中中心主题后按 Tab 添加一级分支。";
    stage.append(empty);
  }
  if (centerRoot) {
    const offset = root.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop;
    const fitsAtTop = offset + root.offsetHeight <= viewport.clientHeight;
    viewport.scrollTo(0, fitsAtTop ? 0 : Math.max(0, offset - (viewport.clientHeight - root.offsetHeight) / 2));
  } else viewport.scrollTo(scrollLeft, scrollTop);
  if (editorToOpen) editorToOpen();
  else if (actions.selectedRow !== undefined) (selectionToFocus ?? selectRoot)(true);
}

function fitOutlineMindMap(viewport, active) {
  const geometry = viewport.querySelector(".mind-map-geometry");
  const stage = geometry?.firstElementChild;
  if (!stage) return;
  geometry.classList.remove("is-fitted");
  geometry.style.removeProperty("width");
  geometry.style.removeProperty("height");
  stage.style.removeProperty("width");
  stage.style.removeProperty("transform");
  if (!active) return;

  const width = stage.offsetWidth;
  const height = stage.offsetHeight;
  if (!width || !height) return;
  const scale = Math.min(1, (viewport.clientWidth - 2) / width, (viewport.clientHeight - 2) / height);
  if (scale <= 0 || scale >= 1) return;
  stage.style.width = `${width}px`;
  stage.style.transform = `scale(${scale})`;
  geometry.style.width = `${Math.floor(width * scale)}px`;
  geometry.style.height = `${Math.floor(height * scale)}px`;
  geometry.classList.add("is-fitted");
  viewport.scrollTo(0, 0);
}
