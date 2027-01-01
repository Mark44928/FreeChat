// Optional IndexedDB tier for saved chats (full-fidelity backup).
//
// localStorage stays the synchronous compact mirror (thumbnails, capped text)
// so boot is instant, existing storage stays compatible, and environments
// without IndexedDB (private mode, tests) keep working unchanged. IndexedDB
// holds the full attachments and the complete saved set, and is the spill
// target when the localStorage quota fills — chats are never dropped from the
// in-memory set on quota. Secret and shared chats are never persisted here
// (same invariant as storableChats()).
const DB_NAME = "freechat";
const DB_VERSION = 2;
const STORE = "chats";
const MINIAPP_STORE = "miniapps";
const MAX_SAVED = 60;

export function idbAvailable() {
  return typeof indexedDB !== "undefined" && indexedDB !== null;
}

// Full-fidelity records safe to structured-clone: images keep the original
// dataUrl AND the thumbnail, text keeps its full (already capped) body.
export function fullChatsForIdb(chats) {
  let list = (chats || []).filter(
    (c) => c && !c.secret && !c.shared && Array.isArray(c.messages) && c.messages.length > 0
  );
  if (list.length > MAX_SAVED) {
    const recent = new Set(
      list.slice().sort((a, b) => (b.updated || 0) - (a.updated || 0)).slice(0, MAX_SAVED)
    );
    list = list.filter((c) => recent.has(c));
  }
  return list
    .map((c) => ({
      ...c,
      messages: c.messages.map((m) => {
        if (!m || !Array.isArray(m.attachments)) return m;
        return {
          ...m,
          attachments: m.attachments.map((a) => {
            if (!a || typeof a !== "object") return a;
            if (a.kind === "image") {
              return {
                ...a,
                kind: "image",
                name: a.name,
                dataUrl: a.dataUrl || a.thumbDataUrl || "",
                thumbDataUrl: a.thumbDataUrl || a.dataUrl || "",
              };
            }
            if (a.kind === "text") return { ...a, kind: "text", name: a.name, text: String(a.text || "") };
            if (a.kind === "pdf") return { name: a.name, kind: "pdf" };
            return { name: a.name || "file", kind: "text", text: String(a.text || "") };
          }),
        };
      }),
    }));
}

function openDb(factory) {
  return new Promise((resolve, reject) => {
    let req;
    try {
      req = factory.open(DB_NAME, DB_VERSION);
    } catch (e) {
      reject(e);
      return;
    }
    req.onupgradeneeded = () => {
      try {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" });
        if (!db.objectStoreNames.contains(MINIAPP_STORE)) db.createObjectStore(MINIAPP_STORE, { keyPath: "id" });
      } catch (e) {
        reject(e);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("idb open failed"));
    req.onblocked = () => reject(new Error("idb blocked"));
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("idb tx failed"));
    tx.onabort = () => reject(tx.error || new Error("idb tx aborted"));
  });
}

// All saved chats, or null when IndexedDB is unavailable / failed (caller
// then treats the localStorage mirror as the whole store).
export async function loadFullChats(factory = globalThis.indexedDB) {
  if (!factory) return null;
  let db = null;
  try {
    db = await openDb(factory);
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).getAll();
    const rows = await new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error || new Error("idb getAll failed"));
    });
    return Array.isArray(rows) ? rows : [];
  } catch {
    return null;
  } finally {
    try {
      db?.close?.();
    } catch {
      /* no-op */
    }
  }
}

// Replace the stored set with `chats` (secret/shared/empty filtered out).
// True on commit; false when unavailable or failed (localStorage mirror holds).
// Writes are serialized so a fast sequence of saves can never land out of
// order; the snapshot is taken synchronously at call time.
let writeChain = Promise.resolve();
export function saveFullChats(chats, factory = globalThis.indexedDB) {
  if (!factory) return Promise.resolve(false);
  const rows = fullChatsForIdb(chats);
  const run = writeChain.then(
    () => writeRows(rows, factory),
    () => writeRows(rows, factory)
  );
  writeChain = run.catch(() => false);
  return run;
}

async function writeRows(rows, factory) {
  let db = null;
  try {
    db = await openDb(factory);
    const tx = db.transaction(STORE, "readwrite");
    const st = tx.objectStore(STORE);
    st.clear();
    for (const row of rows) st.put(row);
    await txDone(tx);
    return true;
  } catch {
    return false;
  } finally {
    try {
      db?.close?.();
    } catch {
      /* no-op */
    }
  }
}

export async function clearFullChats(factory = globalThis.indexedDB) {
  return saveFullChats([], factory);
}

// Mini Apps live in the same on-device DB so a full localStorage mirror can
// never lose them. Null when IndexedDB is unavailable or failed.
export async function loadSavedMiniApps(factory = globalThis.indexedDB) {
  if (!factory) return null;
  let db = null;
  try {
    db = await openDb(factory);
    const tx = db.transaction(MINIAPP_STORE, "readonly");
    const req = tx.objectStore(MINIAPP_STORE).getAll();
    const rows = await new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error || new Error("idb getAll failed"));
    });
    return Array.isArray(rows) ? rows : [];
  } catch {
    return null;
  } finally {
    try {
      db?.close?.();
    } catch {
      /* no-op */
    }
  }
}

let miniappWriteChain = Promise.resolve();
export function saveSavedMiniApps(list, factory = globalThis.indexedDB) {
  if (!factory) return Promise.resolve(false);
  const rows = (Array.isArray(list) ? list : []).filter((a) => a && a.id);
  const run = miniappWriteChain.then(
    () => writeMiniAppRows(rows, factory),
    () => writeMiniAppRows(rows, factory)
  );
  miniappWriteChain = run.catch(() => false);
  return run;
}

async function writeMiniAppRows(rows, factory) {
  let db = null;
  try {
    db = await openDb(factory);
    const tx = db.transaction(MINIAPP_STORE, "readwrite");
    const st = tx.objectStore(MINIAPP_STORE);
    st.clear();
    for (const row of rows) st.put(row);
    await txDone(tx);
    return true;
  } catch {
    return false;
  } finally {
    try {
      db?.close?.();
    } catch {
      /* no-op */
    }
  }
}
