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
    unfold(node);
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
      display.draggable = true;
      node.dataset.path = JSON.stringify(path);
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

function setupMindMapNavigation(viewport, controls, leaveFit) {
  const [zoomOut, zoomIn] = controls.querySelectorAll("button");
  const pointers = new Map();
  const dragged = new Set();
  let lastDraggedPointer;
  let position;

  function origin() {
    const bounds = viewport.getBoundingClientRect();
    return { x: bounds.left + viewport.clientLeft, y: bounds.top + viewport.clientTop };
  }

  function readPosition() {
    if (position) return position;
    const stage = viewport.querySelector(".mind-map-stage");
    const bounds = stage.getBoundingClientRect();
    const start = origin();
    return { x: bounds.left - start.x, y: bounds.top - start.y, scale: bounds.width / stage.offsetWidth };
  }

  function move(next) {
    if (!position) {
      leaveFit();
      viewport.scrollTo(0, 0);
      viewport.setAttribute("data-map-position", "");
    }
    position = next;
    const { x, y, scale } = next;
    viewport.style.setProperty("--map-transform", `translate(${x}px, ${y}px) scale(${scale})`);
  }

  function zoom(factor, from, to = from) {
    const current = readPosition();
    const scale = Math.max(Math.min(0.15, current.scale), Math.min(3, current.scale * factor));
    const ratio = scale / current.scale;
    move({ x: to.x + (current.x - from.x) * ratio, y: to.y + (current.y - from.y) * ratio, scale });
  }

  function center() {
    return { x: viewport.clientWidth / 2, y: viewport.clientHeight / 2 };
  }

  zoomOut.addEventListener("click", () => zoom(1 / 1.25, center()));
  zoomIn.addEventListener("click", () => zoom(1.25, center()));
  viewport.addEventListener("keydown", event => {
    if (event.target !== viewport || event.ctrlKey || event.metaKey || event.altKey) return;
    const direction = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [1, 0], ArrowRight: [-1, 0] }[event.key];
    if (!Array.isArray(direction)) return;
    event.preventDefault();
    const current = readPosition();
    move({ x: current.x + direction[0] * 48, y: current.y + direction[1] * 48, scale: current.scale });
  });
  viewport.addEventListener("wheel", event => {
    if (event.target.closest(".mind-map-editor")) return;
    const speed = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1;
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      const start = origin();
      const delta = Math.max(-100, Math.min(100, event.deltaY * speed));
      zoom(Math.exp(-delta / 160), { x: event.clientX - start.x, y: event.clientY - start.y });
    } else if (position) {
      event.preventDefault();
      const dx = event.shiftKey && !event.deltaX ? event.deltaY : event.deltaX;
      const dy = event.shiftKey && !event.deltaX ? 0 : event.deltaY;
      move({ x: position.x - dx * speed, y: position.y - dy * speed, scale: position.scale });
    }
  }, { passive: false });

  viewport.addEventListener("pointerdown", event => {
    if (lastDraggedPointer === event.pointerId) lastDraggedPointer = undefined;
    const background = !event.target.closest(".mind-map-node");
    const middle = event.pointerType === "mouse" && event.button === 1;
    if (!middle && (event.button !== 0 || (!background && event.pointerType !== "touch") ||
        event.target.closest(".mind-map-editor"))) return;
    if (pointers.size >= 2) return;
    const canPan = middle || background;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, canPan, middle });
    if (canPan) viewport.setPointerCapture(event.pointerId);
    if (middle) {
      event.preventDefault();
      viewport.setAttribute("data-panning", "");
    }
  });

  viewport.addEventListener("pointermove", event => {
    const previous = pointers.get(event.pointerId);
    if (!previous) return;
    if (previous.middle && !(event.buttons & 4)) {
      endGesture(event);
      if (viewport.hasPointerCapture(event.pointerId)) viewport.releasePointerCapture(event.pointerId);
      return;
    }
    const dx = event.clientX - previous.x;
    const dy = event.clientY - previous.y;
    const other = Array.from(pointers).find(([id]) => id !== event.pointerId)?.[1];
    if (other) {
      const start = origin();
      const from = { x: (previous.x + other.x) / 2 - start.x, y: (previous.y + other.y) / 2 - start.y };
      const distance = Math.hypot(previous.x - other.x, previous.y - other.y);
      const nextDistance = Math.hypot(event.clientX - other.x, event.clientY - other.y);
      zoom(distance > 4 ? nextDistance / distance : 1, from, { x: from.x + dx / 2, y: from.y + dy / 2 });
      for (const id of pointers.keys()) dragged.add(id);
    } else {
      if (!dragged.has(event.pointerId) && (!previous.canPan || Math.hypot(dx, dy) < 5)) return;
      const current = readPosition();
      move({ x: current.x + dx, y: current.y + dy, scale: current.scale });
      dragged.add(event.pointerId);
    }
    pointers.set(event.pointerId, { ...previous, x: event.clientX, y: event.clientY });
    viewport.setAttribute("data-panning", "");
  });

  function endGesture(event) {
    pointers.delete(event.pointerId);
    if (dragged.delete(event.pointerId)) lastDraggedPointer = event.pointerId;
    if (!pointers.size) viewport.removeAttribute("data-panning");
  }
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) viewport.addEventListener(type, endGesture);
  viewport.addEventListener("click", event => {
    if (event.detail && event.pointerId === lastDraggedPointer) event.stopImmediatePropagation();
  }, true);
  viewport.addEventListener("auxclick", event => {
    if (event.button === 1) event.preventDefault();
  });

  return {
    remember(id, fitted) {
      const view = { position, fitted, top: viewport.scrollTop, left: viewport.scrollLeft };
      try { localStorage.setItem("outline-map-view:" + id, JSON.stringify(view)); } catch {}
    },
    restore(id) {
      let view;
      try { view = JSON.parse(localStorage.getItem("outline-map-view:" + id)); } catch { return; }
      if (!view) return;
      if (view.fitted) setMapFit(true);
      else if (view.position) move(view.position);
      else viewport.scrollTo(view.left, view.top);
    },
    reveal(label) {
      if (!position) return label.scrollIntoView({block:"nearest", inline:"nearest"});
      const rect = label.getBoundingClientRect();
      const box = viewport.getBoundingClientRect();
      const dx = Math.max(0, box.left - rect.left) - Math.max(0, rect.right - box.right);
      const dy = Math.max(0, box.top - rect.top) - Math.max(0, rect.bottom - box.bottom);
      if (dx || dy) move({...position, x:position.x + dx, y:position.y + dy});
    },
    reset() {
      if (!position) return;
      position = undefined;
      viewport.removeAttribute("data-map-position");
      viewport.style.removeProperty("--map-transform");
      viewport.scrollTo(0, 0);
    },
    prepareToEdit(node) {
      if (!position) return;
      const bounds = node.getBoundingClientRect();
      const start = origin();
      const point = { x: bounds.left - start.x, y: bounds.top - start.y };
      const outside = point.x < 0 || point.y < 0 ||
        point.x > viewport.clientWidth - 72 || point.y > viewport.clientHeight - 36;
      if (position.scale < 1 || outside) {
        const target = outside ? { x: 18, y: 18 } : point;
        zoom(Math.max(1, 1 / position.scale), point, target);
      }
    }
  };
}
