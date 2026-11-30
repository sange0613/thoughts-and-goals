class DocumentImportError extends Error {}

async function readImportBytes(file) {
  if (file.size > 20 * 1024 * 1024) throw new DocumentImportError("文件超过 20 MB，请拆分后导入。");
  return new Uint8Array(await file.arrayBuffer());
}

async function readDocumentOutline(file, makeRow, maxDepth) {
  const extension = file.name.split(".").pop().toLowerCase();
  if (!["docx", "md", "markdown", "txt", "json"].includes(extension)) {
    throw new DocumentImportError("请选择 Word（.docx）、Markdown（.md）、纯文本（.txt）或提纲（.json）文件。");
  }
  const bytes = await readImportBytes(file);
  if (extension === "json") return readJsonOutline(decodeDocumentText(bytes), maxDepth);
  const entries = extension === "docx" ? await readWordParagraphs(bytes) :
    readTextLines(decodeDocumentText(bytes), extension !== "txt");
  if (!entries.length) throw new DocumentImportError("文档里没有可导入的文字。");
  if (entries.length > 3000) throw new DocumentImportError("文字超过 3000 行，请拆分后导入。");

  const title = file.name.slice(0, -(extension.length + 1)).trim() || "导入文档";
  const roots = [];
  const headings = [];
  const list = [];
  let untitledSection;

  function addRow(entry, parent) {
    // Keep over-deep entries in order as siblings at the last supported level.
    if (parent?.depth === maxDepth) parent = parent.parent;
    const row = makeRow(entry.text);
    if (entry.done) row.done = true;
    (parent ? parent.row.children : roots).push(row);
    return { row, parent, depth: (parent?.depth ?? 0) + 1, level: entry.level };
  }

  for (const entry of entries) {
    if (entry.kind === "heading") {
      list.length = 0;
      while (headings.at(-1)?.level >= entry.level) headings.pop();
      headings.push(addRow(entry, headings.at(-1)));
      continue;
    }

    const section = headings.at(-1) ?? (untitledSection ??= addRow({ text: title }));
    if (entry.kind === "list") {
      while (list.at(-1)?.level >= entry.level) list.pop();
      list.push(addRow(entry, list.at(-1) ?? section));
    } else {
      list.length = 0;
      addRow(entry, section);
    }
  }
  return roots;
}

async function readXMindCategories(file, makeRow, maxDepth) {
  const bytes = await readImportBytes(file);
  let sheets;
  try {
    const content = await readZipEntry(bytes, "content.json", "XMind", ".xmind");
    sheets = JSON.parse(decodeDocumentText(content));
  } catch (error) {
    if (error instanceof DocumentImportError) throw error;
    throw new DocumentImportError("无法读取 XMind 文件。请用 XMind 重新保存后再导入。");
  }
  if (!Array.isArray(sheets) || !sheets.length) throw new DocumentImportError("XMind 文件没有可导入的分图。");

  let count = 0;
  function topics(topic, depth) {
    if (!topic || typeof topic.title !== "string") throw new DocumentImportError("XMind 文件中的主题格式有误。");
    if (depth > maxDepth) throw new DocumentImportError(`XMind 文件的分图超过 ${maxDepth} 层。`);
    if (++count > 12000) throw new DocumentImportError("XMind 文件超过 12000 个主题，请拆分后导入。");
    const children = Object.values(topic.children ?? {});
    if (children.some(group => !Array.isArray(group))) throw new DocumentImportError("XMind 文件中的分支格式有误。");
    const row = makeRow(topic.title.trim());
    row.children = children.flat().map(child => topics(child, depth + 1));
    return row;
  }

  const usedTitles = new Set();
  return sheets.map((sheet, index) => {
    const root = topics(sheet?.rootTopic, 0);
    const sheetTitle = typeof sheet.title === "string" ? sheet.title.trim() : "";
    const rootTitle = root.text.split("\n")[0].trim();
    const name = sheetTitle && !/^(?:画布|Sheet)\s*\d+$/iu.test(sheetTitle) ? sheetTitle : rootTitle;
    const base = (name || `分图 ${index + 1}`).replaceAll("\u0000", "").trim().slice(0, 60) || `分图 ${index + 1}`;
    let title = base;
    for (let n = 2; usedTitles.has(title); n++) {
      const suffix = `（${n}）`;
      title = base.slice(0, 60 - suffix.length) + suffix;
    }
    usedTitles.add(title);
    const rows = root.children;
    if (root.text && root.text !== base && root.text !== "中心主题") rows.unshift(makeRow(root.text));
    return { title, rows: rows.length ? rows : [makeRow()] };
  });
}

function readJsonOutline(text, maxDepth) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new DocumentImportError("这个文件不是有效的 JSON。");
  }
  if (data?.format !== "thoughts-goals-outline" || data.version !== 1 || !Array.isArray(data.rows)) {
    throw new DocumentImportError("这个 JSON 文件不是受支持的提纲格式。");
  }
  if (!data.rows.length) throw new DocumentImportError("提纲里没有可导入的内容。");

  let count = 0;
  function copyRows(rows, depth) {
    return rows.map(row => {
      if (typeof row?.text !== "string" || typeof row.done !== "boolean" || !Array.isArray(row.children)) {
        throw new DocumentImportError("提纲里的条目格式有误，文档未导入。");
      }
      if (depth > maxDepth) throw new DocumentImportError(`提纲超过 ${maxDepth} 层，文档未导入。`);
      if (++count > 3000) throw new DocumentImportError("提纲超过 3000 条，请拆分后导入。");
      const result = { text: row.text, done: row.done, children: copyRows(row.children, depth + 1) };
      if (row.table !== undefined) {
        if (row.children.length || !validOutlineTable(row.table)) throw new DocumentImportError("提纲中的表格格式有误，文档未导入。");
        result.table = row.table;
      }
      return result;
    });
  }
  return copyRows(data.rows, 1);
}

function decodeDocumentText(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("gb18030", { fatal: true }).decode(bytes);
  }
}

function readTextLines(text, markdown) {
  const entries = [];
  for (const line of text.split(/\r\n?|\n/u)) {
    if (!line.trim()) continue;
    const heading = markdown && line.match(/^ {0,3}(#{1,6})[\t ]+(.+)$/u);
    const bullet = line.match(/^([\t ]*)(?:[-+*•]|\d+[.)、])[\t ]+(.+)$/u);
    if (heading) {
      entries.push({ kind: "heading", level: heading[1].length, text: heading[2].replace(/\s+#+\s*$/u, "").trim() });
    } else if (bullet) {
      const task = markdown && bullet[2].match(/^\[([ xX])\][\t ]+(.+)$/u);
      entries.push({
        kind: "list",
        level: bullet[1].replace(/\t/gu, "    ").length,
        text: (task ? task[2] : bullet[2]).trim(),
        done: Boolean(task && task[1] !== " ")
      });
    } else {
      entries.push({ kind: "paragraph", text: line.trim() });
    }
  }
  return entries.filter(entry => entry.text);
}

async function readWordParagraphs(bytes) {
  const xml = await readZipEntry(bytes, "word/document.xml", "Word", ".docx");
  const documentXml = new DOMParser().parseFromString(decodeDocumentText(xml), "application/xml");
  const root = documentXml.documentElement;
  const namespace = root.namespaceURI;
  if (root.localName !== "document" || !namespace) throw new Error("Invalid Word document XML");

  function child(element, name) {
    if (!element) return undefined;
    return Array.from(element.children).find(node => node.namespaceURI === namespace && node.localName === name);
  }

  const body = child(root, "body");
  if (!body) throw new Error("Missing Word document body");

  const entries = [];
  for (const paragraph of body.getElementsByTagNameNS(namespace, "p")) {
    const runs = Array.from(paragraph.getElementsByTagNameNS(namespace, "r"));
    const text = runs.flatMap(run => Array.from(run.children, node => {
      if (node.namespaceURI !== namespace) return "";
      if (node.localName === "t") return node.textContent;
      if (node.localName === "tab") return "\t";
      if (node.localName === "br" || node.localName === "cr") return "\n";
      return "";
    })).join("").trim();
    if (!text) continue;

    const properties = child(paragraph, "pPr");
    const style = child(properties, "pStyle")?.getAttributeNS(namespace, "val") ?? "";
    const heading = style.match(/^(?:Heading|标题)\s*([1-9])$/iu);
    const outlineLevel = child(properties, "outlineLvl")?.getAttributeNS(namespace, "val");
    const numbering = child(properties, "numPr");
    if (/^[0-8]$/u.test(outlineLevel ?? "")) {
      entries.push({ kind: "heading", level: Number(outlineLevel) + 1, text });
    } else if (heading) {
      entries.push({ kind: "heading", level: Number(heading[1]), text });
    } else if (numbering) {
      const level = child(numbering, "ilvl")?.getAttributeNS(namespace, "val");
      entries.push({ kind: "list", level: Number(level) || 0, text });
    } else {
      entries.push({ kind: "paragraph", text });
    }
  }
  return entries;
}

async function readZipEntry(bytes, entryName, documentName, extension) {
  const zip = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const read16 = offset => zip.getUint16(offset, true);
  const read32 = offset => zip.getUint32(offset, true);
  const endRecordSize = 22;
  const firstEndOffset = Math.max(0, bytes.length - endRecordSize - 65535);
  const maxEntrySize = 8 * 1024 * 1024;

  // The central directory contains sizes even when an entry uses a data descriptor.
  let end = bytes.length - endRecordSize;
  while (end >= firstEndOffset &&
    (read32(end) !== 0x06054b50 || end + endRecordSize + read16(end + 20) !== bytes.length)) end--;
  if (end < firstEndOffset || read16(end + 4) || read16(end + 6)) throw new Error("Invalid ZIP directory");

  const count = read16(end + 10);
  let entry = read32(end + 16);
  const directoryEnd = entry + read32(end + 12);
  if (directoryEnd > end) throw new Error("Invalid ZIP directory bounds");
  const decoder = new TextDecoder();

  for (let index = 0; index < count && entry + 46 <= directoryEnd; index++) {
    if (read32(entry) !== 0x02014b50) break;
    const nameEnd = entry + 46 + read16(entry + 28);
    const next = nameEnd + read16(entry + 30) + read16(entry + 32);
    if (next > directoryEnd) break;
    const name = decoder.decode(bytes.subarray(entry + 46, nameEnd));
    if (name === entryName) {
      const method = read16(entry + 10);
      const size = read32(entry + 24);
      const header = read32(entry + 42);
      if (read16(entry + 8) & 1) throw new DocumentImportError(`请先解除 ${documentName} 文件的密码保护，再导入。`);
      if (size > maxEntrySize) throw new DocumentImportError(`${documentName} 文件内容过大，请拆分后导入。`);
      if (header + 30 > entry || read32(header) !== 0x04034b50) break;
      const start = header + 30 + read16(header + 26) + read16(header + 28);
      const dataEnd = start + read32(entry + 20);
      if (dataEnd > entry) break;
      const compressed = bytes.subarray(start, dataEnd);
      if (method === 0 && compressed.length === size) return compressed;
      if (method === 8) return inflateZipEntry(compressed, size, extension);
      break;
    }
    entry = next;
  }
  throw new Error("Missing or unsupported ZIP entry");
}

async function inflateZipEntry(compressed, size, extension) {
  let decompressor;
  try {
    decompressor = new DecompressionStream("deflate-raw");
  } catch {
    throw new DocumentImportError(`此浏览器不支持读取 ${extension}，请更新浏览器或转换文件格式。`);
  }

  const reader = new Blob([compressed]).stream().pipeThrough(decompressor).getReader();
  const output = new Uint8Array(size);
  let offset = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (offset + value.length > size) {
      await reader.cancel();
      throw new Error("ZIP entry exceeds its declared size");
    }
    output.set(value, offset);
    offset += value.length;
  }
  if (offset !== size) throw new Error("ZIP entry has an invalid size");
  return output;
}
