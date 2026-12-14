// Unit tests for Store's storage backend choice in js/store.js:
// a slow IndexedDB must not fall back to an empty localStorage store, and progress left in
// localStorage by an earlier fallback session is merged into IndexedDB and kept as a backup.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STORE_SRC = fs.readFileSync(path.join(__dirname, "..", "js", "store.js"), "utf8");
const NAME = "so-hoc-tieng-hoa";

// Minimal in-memory IndexedDB: enough of the API that js/store.js uses.
function fakeIndexedDB({ openDelayMs = 0, data = {} } = {}) {
  const stores = new Map(Object.entries(data).map(([s, rows]) => [s, new Map(Object.entries(rows))]));
  const later = (fn) => setTimeout(fn, 0);
  const db = {
    objectStoreNames: { contains: (s) => stores.has(s) },
    createObjectStore: (s) => { stores.set(s, new Map()); },
    close() {},
    transaction(storeName) {
      const t = { oncomplete: null, onerror: null, onabort: null, error: null };
      let pending = 0;
      let aborted = false;
      const finish = () => { if (!aborted && pending === 0) later(() => { if (!aborted && pending === 0 && t.oncomplete) t.oncomplete(); }); };
      const op = (fn) => {
        const req = { onsuccess: null, result: undefined };
        pending++;
        later(() => {
          if (aborted) return;
          req.result = fn();
          if (req.onsuccess) req.onsuccess({ target: req });
          pending--;
          finish();
        });
        return req;
      };
      t.abort = () => { aborted = true; if (t.onabort) later(() => t.onabort()); };
      const m = stores.get(storeName);
      t.objectStore = () => ({
        getAllKeys: () => op(() => [...m.keys()]),
        getAll: () => op(() => [...m.values()].map((v) => structuredClone(v))),
        get: (k) => op(() => (m.has(k) ? structuredClone(m.get(k)) : undefined)),
        put: (v, k) => op(() => { m.set(k, structuredClone(v)); }),
        delete: (k) => op(() => { m.delete(k); }),
        clear: () => op(() => { m.clear(); }),
      });
      later(() => finish());
      return t;
    },
  };
  return {
    stores,
    api: {
      open() {
        const req = { result: db, onsuccess: null, onerror: null, onupgradeneeded: null };
        setTimeout(() => {
          if (req.onupgradeneeded) req.onupgradeneeded();
          if (req.onsuccess) req.onsuccess();
        }, openDelayMs);
        return req;
      },
    },
  };
}

function createStore({ idb, local = {} } = {}) {
  const storage = new Map(Object.entries(local));
  const sandbox = {
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => { storage.set(k, String(v)); },
      removeItem: (k) => { storage.delete(k); },
    },
    indexedDB: idb ? idb.api : undefined,
    setTimeout,
    clearTimeout,
    structuredClone,
    console,
    crypto: { randomUUID: () => "device-test" },
  };
  vm.createContext(sandbox);
  return { Store: vm.runInContext(`${STORE_SRC}\nStore;`, sandbox), storage };
}

const card = (last, reps, extra = {}) => ({ state: "review", due: last + 86400000, ivl: 1, reps, lapses: 0, last, ...extra });

test("a slow IndexedDB (slower than the old 2.5 s cut-off) is still used, so saved progress shows up", async () => {
  const idb = fakeIndexedDB({ openDelayMs: 2700, data: { srs: { "t~學~rec": card(1000, 3) }, stats: {}, inbox: {}, kv: {} } });
  const { Store } = createStore({ idb });
  assert.equal(await Store.kind(), "indexeddb");
  const srs = await Store.all("srs");
  assert.equal(srs.get("t~學~rec").reps, 3);
});

test("without IndexedDB the store still works on localStorage", async () => {
  const { Store } = createStore();
  assert.equal(await Store.kind(), "localstorage");
  await Store.put("srs", "t~水~rec", card(5, 1));
  assert.equal((await Store.all("srs")).get("t~水~rec").reps, 1);
});

test("progress left in localStorage by a fallback session is merged into IndexedDB and kept as a backup", async () => {
  const idb = fakeIndexedDB({
    data: {
      srs: { "t~學~rec": card(1000, 3), "t~書~rec": card(9000, 7) },
      stats: { "2026-12-10": { reviews: 10, again: 1, newCards: 2 } },
      inbox: { w_書: { id: "w_書", w: "書", at: 1 } },
      kv: { settings: { newPerDay: 10, syncToken: "idb-secret" } },
    },
  });
  const fallbackSrs = { "t~學~rec": card(5000, 4), "t~水~rec": card(6000, 1), "t~書~rec": card(100, 1) };
  const local = {
    [`${NAME}:srs`]: JSON.stringify(fallbackSrs),
    [`${NAME}:stats`]: JSON.stringify({ "2026-12-14": { reviews: 5, again: 0, newCards: 1 } }),
    [`${NAME}:inbox`]: JSON.stringify({ w_水: { id: "w_水", w: "水", at: 2 } }),
    [`${NAME}:kv`]: JSON.stringify({ settings: { newPerDay: 10, syncToken: "ls-secret" } }),
  };
  const { Store, storage } = createStore({ idb, local });
  assert.equal(await Store.kind(), "indexeddb");

  const srs = await Store.all("srs");
  assert.equal(srs.get("t~學~rec").reps, 4, "newer card studied during fallback wins");
  assert.equal(srs.get("t~水~rec").reps, 1, "card first studied during fallback is kept");
  assert.equal(srs.get("t~書~rec").reps, 7, "older fallback copy does not overwrite newer IndexedDB card");
  const stats = await Store.all("stats");
  assert.equal(stats.get("2026-12-10").reviews, 10);
  assert.equal(stats.get("2026-12-14").reviews, 5);
  const inbox = await Store.all("inbox");
  assert.ok(inbox.has("w_書") && inbox.has("w_水"));
  assert.equal((await Store.get("kv", "settings")).syncToken, "idb-secret", "fallback copy never replaces the sync secret");

  for (const s of ["srs", "stats", "inbox", "kv"]) assert.equal(storage.has(`${NAME}:${s}`), false, `${s} moved out of the live fallback keys`);
  const backup = JSON.parse(storage.get(`${NAME}:fallback-backup`));
  assert.equal(backup.length, 1);
  assert.deepEqual(JSON.parse(backup[0].stores.srs), fallbackSrs, "original fallback data is kept as a backup");
});

test("rescue runs once: a second page load does not merge the old fallback copy again", async () => {
  const idb = fakeIndexedDB({ data: { srs: {}, stats: {}, inbox: {}, kv: {} } });
  const local = { [`${NAME}:inbox`]: JSON.stringify({ w_水: { id: "w_水", w: "水", note: "old" } }) };
  const first = createStore({ idb, local });
  assert.equal((await first.Store.all("inbox")).get("w_水").note, "old");
  await first.Store.put("inbox", "w_水", { id: "w_水", w: "水", note: "edited later" });

  const local2 = Object.fromEntries(first.storage);
  const second = createStore({ idb, local: local2 });
  assert.equal((await second.Store.all("inbox")).get("w_水").note, "edited later");
  assert.equal(JSON.parse(second.storage.get(`${NAME}:fallback-backup`)).length, 1);
});
