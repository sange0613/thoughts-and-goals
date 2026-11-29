const dashboardSyncKey = "project-suite-sync-code-v1";
const notebookSyncKey = "thoughts-goals-sync-v1";
const syncEncoder = new TextEncoder();

function normalizeNotebookSyncCode(value) {
  return String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/gu, "").slice(0, 24);
}

function bytesToHex(bytes) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

async function notebookRowHash(rows) {
  return bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", syncEncoder.encode(JSON.stringify(rows)))));
}

function notebookPageHash(page) {
  if (page.deleted) return "deleted";
  return notebookRowHash(page.rows);
}

function blankNotebookRows(rows) {
  return rows.length === 0 || (rows.length === 1 && !rows[0].text && !rows[0].done && !rows[0].children.length);
}

async function mergeNotebookPages(base, local, remote) {
  const localByTitle = new Map(local.map(page => [page.title, page]));
  const remoteByTitle = new Map(remote.map(page => [page.title, page]));
  const titles = new Set([...remoteByTitle.keys(), ...localByTitle.keys()]);
  const reservedTitles = new Set(titles);
  const pages = [];
  const hashes = new Map();

  for (const title of titles) {
    const left = localByTitle.get(title);
    const right = remoteByTitle.get(title);
    const [leftHash, rightHash] = await Promise.all([left && notebookPageHash(left), right && notebookPageHash(right)]);
    let page = right ?? left;
    let hash = rightHash ?? leftHash;
    let conflict;
    if (left && right && leftHash !== rightHash && leftHash !== base.get(title)) {
      if (rightHash === base.get(title) || left.deleted || (!right.deleted && !base.has(title) && blankNotebookRows(right.rows))) {
        page = left;
        hash = leftHash;
      } else if (!right.deleted && (base.has(title) || !blankNotebookRows(left.rows))) {
        // Keep both edits when devices changed the same page since their last sync.
        for (let attempt = 1; !conflict; attempt++) {
          const suffix = `（同步副本 ${leftHash.slice(0, 12)}${attempt > 1 ? `-${attempt}` : ""}）`;
          const copyTitle = title.slice(0, 60 - suffix.length) + suffix;
          if (!reservedTitles.has(copyTitle)) {
            reservedTitles.add(copyTitle);
            conflict = { title: copyTitle, rows: left.rows };
          } else if ([localByTitle.get(copyTitle), remoteByTitle.get(copyTitle)].some(copy =>
            copy && !copy.deleted && JSON.stringify(copy.rows) === JSON.stringify(left.rows))) {
            break;
          }
        }
      }
    }
    pages.push(page);
    hashes.set(title, hash);
    if (conflict) {
      pages.push(conflict);
      hashes.set(conflict.title, leftHash);
    }
  }
  return { pages: pages.filter(page => !page.deleted).concat(pages.filter(page => page.deleted)), hashes };
}

async function notebookCloudCredentials(code) {
  const material = await crypto.subtle.importKey("raw", syncEncoder.encode(code), "PBKDF2", false, ["deriveBits"]);
  const bytes = new Uint8Array(await crypto.subtle.deriveBits({
    name: "PBKDF2", hash: "SHA-256", salt: syncEncoder.encode("thoughts-and-goals:sync:v1"), iterations: 210000
  }, material, 352));
  const id = bytesToHex(bytes.subarray(0, 12));
  const key = await crypto.subtle.importKey("raw", bytes.subarray(12), "AES-GCM", false, ["encrypt", "decrypt"]);
  return { id, key };
}

function parseCloudNotebook(text) {
  const data = JSON.parse(text);
  const titles = new Set();
  function validRows(rows, depth = 1) {
    return Array.isArray(rows) && rows.every(row => depth <= 3 && typeof row?.text === "string" &&
      typeof row.done === "boolean" && validRows(row.children, depth + 1));
  }
  if (![1, 2].includes(data?.version) || !Array.isArray(data.pages) || !data.pages.every(page => {
    if (typeof page?.title !== "string" || !page.title || page.title.length > 60 || titles.has(page.title) || !validRows(page.rows)) return false;
    if (page.deleted !== undefined && (page.deleted !== true || page.rows.length)) return false;
    titles.add(page.title);
    return true;
  })) throw new Error("云端提纲格式有误，已保留本机内容。");
  return data;
}

async function openNotebookCloud(code, modules) {
  const [{ getApp, getApps, initializeApp }, { getAuth, signInAnonymously }, firestore, credentials] = await Promise.all([
    ...modules, notebookCloudCredentials(code)
  ]);
  const { Bytes, doc, getFirestore, runTransaction, serverTimestamp } = firestore;
  const name = "project-suite-sync";
  const app = getApps().some(item => item.name === name) ? getApp(name) : initializeApp({
    apiKey: "AIzaSyDbLCcDs-Gk6ev2zSUT4cdYAgvpqUzSUEY",
    authDomain: "daily-calorie-tracker-3ec47.firebaseapp.com",
    projectId: "daily-calorie-tracker-3ec47",
    storageBucket: "daily-calorie-tracker-3ec47.firebasestorage.app",
    messagingSenderId: "197589959166",
    appId: "1:197589959166:web:711ca2487ef48c9c42c0af"
  }, name);
  const auth = getAuth(app);
  await auth.authStateReady();
  if (!auth.currentUser) await signInAnonymously(auth);
  const db = getFirestore(app);
  const reference = doc(db, "syncSpaces", credentials.id);

  return (base, local) => runTransaction(db, async transaction => {
    const snapshot = await transaction.get(reference);
    let remote = { version: 1, pages: [] };
    if (snapshot.exists()) {
      const envelope = snapshot.data();
      if (envelope.kind !== "thoughts-and-goals-v1") throw new Error("云端同步空间格式不匹配。");
      const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: envelope.iv.toUint8Array() },
        credentials.key, envelope.notebook.toUint8Array());
      remote = parseCloudNotebook(new TextDecoder().decode(plaintext));
    }
    const merged = await mergeNotebookPages(base, local, remote.pages);
    if (JSON.stringify(merged.pages) !== JSON.stringify(remote.pages)) {
      const version = remote.version === 2 || merged.pages.some(page => page.deleted) ? 2 : 1;
      const plaintext = syncEncoder.encode(JSON.stringify({ version, pages: merged.pages }));
      if (plaintext.length > 1_000_000) throw new Error("提纲已超过云同步容量，内容仍保存在本机。");
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, credentials.key, plaintext);
      transaction.set(reference, { kind: "thoughts-and-goals-v1", iv: Bytes.fromUint8Array(iv),
        notebook: Bytes.fromUint8Array(new Uint8Array(ciphertext)), updatedAt: serverTimestamp() });
    }
    return merged;
  });
}

function createNotebookSync({ readPages, applyPages, readSettings, saveSettings }) {
  const form = document.querySelector("#sync-form");
  const codeInput = document.querySelector("#sync-code");
  const useDashboard = document.querySelector("#use-dashboard-code");
  const syncNow = document.querySelector("#sync-now");
  const disconnect = document.querySelector("#sync-disconnect");
  const message = document.querySelector("#sync-status");
  let settings = null;
  let dashboardCode = "";
  let exchange;
  let timer;
  let busy = false;
  let pending = false;
  let changing = false;

  function status(text, error = false) {
    message.textContent = text;
    message.toggleAttribute("data-error", error);
  }

  function showControls() {
    form.hidden = Boolean(settings);
    useDashboard.hidden = Boolean(settings) || dashboardCode.length < 12;
    syncNow.hidden = disconnect.hidden = !settings;
  }

  function readDashboardCode() {
    try { dashboardCode = normalizeNotebookSyncCode(localStorage.getItem(dashboardSyncKey)); } catch { /* The embedded tool can receive it from the dashboard. */ }
    showControls();
  }

  function schedule(delay = 1000) {
    if (!settings) return;
    clearTimeout(timer);
    timer = setTimeout(sync, delay);
  }

  async function sync() {
    if (!settings || changing) return;
    if (busy) { pending = true; return; }
    if (!navigator.onLine) { status("离线，内容已保存在本机"); return; }
    busy = true;
    syncNow.disabled = true;
    status("正在同步…");
    const connection = settings;
    try {
      exchange ??= await openNotebookCloud(connection.code, [
        import("https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js"),
        import("https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js"),
        import("https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js")
      ]);
      if (settings !== connection || changing) return;
      const local = readPages();
      const result = await exchange(new Map(connection.base), local);
      const isCurrent = () => settings === connection && !changing;
      if (!isCurrent()) return;
      const needsPush = await applyPages(local, result.pages, isCurrent);
      if (!isCurrent()) return;
      const next = { ...connection, base: Array.from(result.hashes) };
      await saveSettings(next);
      if (!isCurrent()) return;
      settings = next;
      status("已同步");
      if (needsPush) schedule();
    } catch (error) {
      if (settings === connection && !changing) {
        const text = error?.message;
        status(typeof text === "string" && /[\u3400-\u9fff]/u.test(text) ? text : "同步暂未完成，内容仍保存在本机。", true);
      }
    } finally {
      busy = false;
      if (settings !== connection && settings?.code !== connection.code) exchange = undefined;
      syncNow.disabled = false;
      if (pending) { pending = false; schedule(0); }
    }
  }

  async function configure(next) {
    if (changing) return;
    changing = true;
    clearTimeout(timer);
    try {
      await saveSettings(next);
      settings = next;
      exchange = undefined;
      codeInput.value = "";
      showControls();
      status(next ? "等待同步…" : "仅保存在此浏览器");
    } catch {
      status("未能保存同步设置。", true);
    } finally {
      changing = false;
      schedule(0);
    }
  }

  form.addEventListener("submit", event => {
    event.preventDefault();
    const code = normalizeNotebookSyncCode(codeInput.value);
    if (code.length < 12) { status("请输入至少 12 位字母或数字的同步码。", true); return; }
    configure({ code, base: [] });
  });
  useDashboard.addEventListener("click", () => configure({ code: dashboardCode, base: [] }));
  syncNow.addEventListener("click", () => schedule(0));
  disconnect.addEventListener("click", () => configure(null));
  window.addEventListener("online", () => schedule(0));
  window.addEventListener("storage", event => { if (event.key === dashboardSyncKey) readDashboardCode(); });
  window.addEventListener("message", event => {
    if (window.parent !== window && event.source === window.parent && event.origin === location.origin &&
      event.data?.type === "project-checkin-sync-code") {
      dashboardCode = normalizeNotebookSyncCode(event.data.code);
      showControls();
    }
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) schedule(0); });
  setInterval(() => { if (!document.hidden) schedule(0); }, 60_000);
  readDashboardCode();
  readSettings().then(value => {
    if (!settings && !changing && value?.code && Array.isArray(value.base)) {
      settings = value;
      showControls();
      schedule(0);
    }
  }).catch(() => {});
  return { changed: schedule };
}
