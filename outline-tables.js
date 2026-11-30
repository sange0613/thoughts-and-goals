const outlineTableWidths = { narrow: 96, medium: 144, wide: 208 };
const outlineTableWidthLabels = { narrow: "窄", medium: "中", wide: "宽" };
const outlineTableLimits = { rows: 100, columns: 20 };
const outlineTableTemplatePrefix = "\u0000table:";

function isOutlineTableTemplate(page) {
  return page.title.startsWith(outlineTableTemplatePrefix);
}

function validOutlineTable(table) {
  return typeof table?.title === "string" && table.title.length <= 60 &&
    Array.isArray(table.widths) && table.widths.length > 0 && table.widths.length <= outlineTableLimits.columns &&
    table.widths.every(width => Object.hasOwn(outlineTableWidths, width)) &&
    Array.isArray(table.cells) && table.cells.length > 0 && table.cells.length <= outlineTableLimits.rows &&
    table.cells.every(row => Array.isArray(row) && row.length === table.widths.length && row.every(cell => typeof cell === "string"));
}

function resizeOutlineTable(table, rows, columns, width) {
  return {
    title: table?.title ?? "",
    widths: Array.from({ length: columns }, (_, index) => width || table?.widths[index] || "medium"),
    cells: Array.from({ length: rows }, (_, index) => Array.from({ length: columns }, (_, column) => table?.cells[index]?.[column] ?? ""))
  };
}

function tableResizeRemovesContent(table, rows, columns) {
  return table?.cells.some((row, index) => row.some((cell, column) => cell && (index >= rows || column >= columns)));
}

function insertOutlineTableLine(table, dimension, index) {
  if (dimension === "row") {
    table.cells.splice(index, 0, Array(table.widths.length).fill(""));
  } else {
    const width = table.widths[index] ?? table.widths.at(-1);
    table.widths.splice(index, 0, width);
    for (const row of table.cells) row.splice(index, 0, "");
  }
  return table;
}

function createOutlineTableBlock(table, { save, edit, template, remove }) {
  const block = document.createElement("div");
  block.className = "table-block";
  block.innerHTML = '<div class="table-tools"><input type="text" class="table-title" aria-label="表格标题" maxlength="60" placeholder="表格标题"><button type="button" class="utility-button table-edit">调整表格</button><button type="button" class="utility-button table-template">存为模板</button><button type="button" class="utility-button table-remove" aria-label="删除表格" title="删除表格">×</button></div><div class="table-scroll" tabindex="0" role="region" aria-label="表格区域"><table class="outline-grid"><colgroup></colgroup><thead><tr></tr></thead><tbody></tbody></table></div>';
  const title = block.querySelector(".table-title");
  const grid = block.querySelector("table");
  const colgroup = grid.querySelector("colgroup");
  const heading = grid.querySelector("thead tr");
  const body = grid.querySelector("tbody");
  title.value = table.title;
  grid.setAttribute("aria-label", table.title || "表格");
  title.addEventListener("input", () => {
    table.title = title.value;
    grid.setAttribute("aria-label", table.title || "表格");
    save();
  });
  block.querySelector(".table-edit").addEventListener("click", edit);
  block.querySelector(".table-template").addEventListener("click", template);
  block.querySelector(".table-remove").addEventListener("click", remove);

  function fitColumns() {
    const total = table.widths.reduce((sum, width) => sum + outlineTableWidths[width], 0);
    grid.style.width = `${total}px`;
  }

  for (const [index, width] of table.widths.entries()) {
    const column = document.createElement("col");
    column.style.width = `${outlineTableWidths[width]}px`;
    colgroup.append(column);
    const cell = document.createElement("th");
    cell.scope = "col";
    const label = document.createElement("span");
    label.textContent = `第 ${index + 1} 列`;
    const widths = document.createElement("select");
    widths.setAttribute("aria-label", `第 ${index + 1} 列宽度`);
    for (const [key, name] of Object.entries(outlineTableWidthLabels)) widths.add(new Option(name, key));
    widths.value = width;
    widths.addEventListener("change", () => {
      table.widths[index] = widths.value;
      column.style.width = `${outlineTableWidths[widths.value]}px`;
      fitColumns();
      save();
    });
    cell.append(label, widths);
    heading.append(cell);
  }
  fitColumns();

  function appendRow(row, index) {
    const line = body.insertRow();
    row.forEach((value, column) => {
      const cell = line.insertCell();
      const editor = document.createElement("input");
      editor.type = "text";
      editor.className = "table-cell";
      editor.value = value;
      editor.setAttribute("aria-label", `第 ${index + 1} 行第 ${column + 1} 列`);
      editor.addEventListener("input", () => {
        row[column] = editor.value;
        save();
      });
      editor.addEventListener("keydown", event => {
        if (event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.key === "Escape") {
          event.preventDefault();
          block.querySelector(".table-edit").focus();
          return;
        }
        const lastRow = index === table.cells.length - 1;
        const lastColumn = column === table.widths.length - 1;
        const append = lastRow && !event.shiftKey && (event.key === "Enter" || (event.key === "Tab" && lastColumn));
        if (append && table.cells.length < outlineTableLimits.rows) {
          event.preventDefault();
          insertOutlineTableLine(table, "row", table.cells.length);
          appendRow(table.cells.at(-1), table.cells.length - 1);
          const nextColumn = event.key === "Tab" ? 0 : column;
          body.rows[index + 1].cells[nextColumn].firstElementChild.focus();
          save();
        } else if (event.key === "Enter") {
          event.preventDefault();
          const nextRow = index + (event.shiftKey ? -1 : 1);
          body.rows[nextRow]?.cells[column].firstElementChild.focus();
        }
      });
      cell.append(editor);
    });
  }
  table.cells.forEach(appendRow);
  return block;
}

function createOutlineTableDialog({ templates, saveTemplate }) {
  const dialog = document.querySelector("#table-dialog");
  const title = dialog.querySelector("h2");
  const structure = document.querySelector("#table-structure-form");
  const template = document.querySelector("#table-template-form");
  const templateChoice = document.querySelector("#table-template-choice");
  const templateName = document.querySelector("#table-template-name");
  const rows = document.querySelector("#table-row-count");
  const columns = document.querySelector("#table-column-count");
  const widths = document.querySelector("#table-width");
  const message = document.querySelector("#table-dialog-status");
  const insertion = document.querySelector("#table-insertion");
  const dimension = document.querySelector("#table-insert-dimension");
  const position = document.querySelector("#table-insert-position");
  const insert = document.querySelector("#table-insert-line");
  let source;
  let accept;
  let available = [];
  let busy = false;

  rows.max = outlineTableLimits.rows;
  columns.max = outlineTableLimits.columns;
  for (const [key, name] of Object.entries(outlineTableWidthLabels)) widths.add(new Option(name, key));

  function showForm(form, label) {
    title.textContent = label;
    structure.hidden = form !== structure;
    template.hidden = form !== template;
    message.textContent = "";
    dialog.showModal();
    form.querySelector("input").focus();
  }

  function showDimensions(table) {
    rows.value = table?.cells.length ?? 3;
    columns.value = table?.widths.length ?? 3;
    widths.value = table ? "" : "medium";
  }

  function showInsertionPositions() {
    const addingRow = dimension.value === "row";
    const length = addingRow ? source.cells.length : source.widths.length;
    const limit = addingRow ? outlineTableLimits.rows : outlineTableLimits.columns;
    position.replaceChildren(...Array.from({ length: length }, (_, index) => new Option(`第 ${index + 1} ${addingRow ? "行" : "列"}前`, index)),
      new Option("末尾", length));
    position.value = String(length);
    position.disabled = insert.disabled = length >= limit;
  }

  async function submit(form, work) {
    if (busy) return;
    busy = true;
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    message.textContent = "";
    try {
      const result = await work();
      if (!result) {
        message.textContent = "未能保存，请再试一次。";
        return;
      }
      dialog.close();
      result.focus?.();
    } catch {
      message.textContent = "未能保存，请再试一次。";
    } finally {
      busy = false;
      button.disabled = false;
    }
  }

  dialog.querySelectorAll(".table-cancel").forEach(button => button.addEventListener("click", () => {
    if (!busy) dialog.close();
  }));
  dialog.addEventListener("cancel", event => { if (busy) event.preventDefault(); });

  templateChoice.addEventListener("change", () => {
    source = available.find(item => item.title === templateChoice.value)?.rows[0].table;
    showDimensions(source);
  });
  structure.addEventListener("submit", event => {
    event.preventDefault();
    const rowCount = rows.valueAsNumber;
    const columnCount = columns.valueAsNumber;
    if (tableResizeRemovesContent(source, rowCount, columnCount) && !window.confirm("缩小表格会移除超出范围的内容。继续调整？")) return;
    void submit(structure, () => accept(resizeOutlineTable(source, rowCount, columnCount, widths.value)));
  });
  dimension.addEventListener("change", showInsertionPositions);
  insert.addEventListener("click", () => {
    const table = insertOutlineTableLine(structuredClone(source), dimension.value, Number(position.value));
    void submit(structure, () => accept(table));
  });
  templateName.addEventListener("input", () => templateName.setCustomValidity(""));
  template.addEventListener("submit", event => {
    event.preventDefault();
    const name = templateName.value.trim();
    if (!name) {
      templateName.setCustomValidity("请输入模板名称。");
      templateName.reportValidity();
      return;
    }
    const existing = templates().find(item => item.rows[0].text === name);
    if (existing && !window.confirm(`更新模板「${name}」？已插入的表格会保留各自的内容。`)) return;
    void submit(template, () => saveTemplate(name, structuredClone(source), existing?.title));
  });

  return {
    open(table, onSave) {
      source = table;
      accept = onSave;
      available = templates();
      templateChoice.replaceChildren(new Option("空白表格", ""), ...available.map(item => new Option(item.rows[0].text, item.title)));
      templateChoice.parentElement.hidden = Boolean(table) || available.length === 0;
      showDimensions(table);
      insertion.hidden = !table;
      if (table) {
        dimension.value = "row";
        showInsertionPositions();
      }
      showForm(structure, table ? "调整表格" : "插入表格");
    },
    saveAsTemplate(table) {
      source = table;
      templateName.setCustomValidity("");
      templateName.value = table.title;
      showForm(template, "保存表格模板");
    }
  };
}
