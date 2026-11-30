function hasMindMapContent(row) {
  return Boolean(row.table || row.text.trim() || row.children.some(hasMindMapContent));
}

function renderOutlineMindMap(viewport, page, reveal, centerRoot) {
  const { scrollLeft, scrollTop } = viewport;
  const stage = document.createElement("div");
  stage.className = "mind-map-stage";
  const geometry = document.createElement("div");
  geometry.className = "mind-map-geometry";
  const tree = document.createElement("div");
  tree.className = "mind-map-branch";
  const root = document.createElement("div");
  root.className = "mind-map-node mind-map-root";
  root.textContent = page.title;
  tree.append(root);

  function addBranches(branch, rows, parent) {
    const list = document.createElement("ul");
    list.className = "mind-map-children";
    for (const [index, row] of rows.entries()) {
      if (!hasMindMapContent(row)) continue;
      const path = parent.concat(index);
      const item = document.createElement("li");
      item.className = "mind-map-branch";
      const node = document.createElement("button");
      node.type = "button";
      node.className = "mind-map-node";
      node.dataset.depth = String(path.length);
      node.toggleAttribute("data-done", row.done);
      const label = document.createElement("span");
      label.textContent = row.table ? row.table.title || "表格" : row.text.trim() || "未命名条目";
      node.title = label.textContent;
      node.append(label);
      if (row.table) {
        const shape = document.createElement("small");
        shape.textContent = `表格 · ${row.table.cells.length} 行 ${row.table.widths.length} 列`;
        node.append(shape);
      }
      node.addEventListener("click", () => reveal({ page, path, label: label.textContent }));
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
    empty.textContent = "还没有条目，切回提纲即可添加。";
    stage.append(empty);
  }
  if (centerRoot) {
    const offset = root.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop;
    const fitsAtTop = offset + root.offsetHeight <= viewport.clientHeight;
    viewport.scrollTo(0, fitsAtTop ? 0 : Math.max(0, offset - (viewport.clientHeight - root.offsetHeight) / 2));
  } else viewport.scrollTo(scrollLeft, scrollTop);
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
